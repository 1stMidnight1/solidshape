/** What comes after features that follow a change waits for them and is built once. Here that is done for any length. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer } from './run.mjs';
import { until } from './window.mjs';

let s;
let token;
let chat = {};
let n = 0;
let state = null;
const ask = (method, params) => fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...chat }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
let doc;
const use = async (name, args = {}) => {
  if (name !== 'create_document') args = { document: doc, ...args };
  const { result } = await (await ask('tools/call', { name, arguments: args })).json();
  const text = result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (result.isError) throw new Error(text);
  doc = /^Document id: ([\w-]+)/.exec(text)?.[1] ?? doc;
  return text;
};
const now = async () => (state = await s.state());
/** As a window does it that works nothing out. */
const post = async (url, body) => (await s.post(url, body), now());
const row = (name) => state.timeline.find((t) => t.name === name);
/** Where a part begins and ends. */
const at = (name) => ['min', 'max'].map((k) => state.bodies.find((b) => b.name === name).bounds[k].map((x) => Math.round(x * 100) / 100));
const settled = () => {
  assert.ok(!state.parked);
  assert.ok(!state.timeline.some((t) => t.held || t.rolled_back || t.error), JSON.stringify(state.timeline.map((t) => [t.name, t.held, t.rolled_back, t.error])));
  assert.deepEqual(state.bodies.map((b) => b.name).sort(), ['Part 1', 'Part 2']);
};

before(async () => {
  s = await startServer({ env: { SOLIDSHAPE_PARK: '0', SOLIDSHAPE_HOLD: '-1', SOLIDSHAPE_HOLD_WAIT: '1500' } });
  token = (await s.post('/api/account/connect', { name: 'Assistant' })).token;
  chat = { 'mcp-session-id': (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).headers.get('mcp-session-id') };
  await use('create_document', { name: 'Walk' });
  await use('variables', { set: [{ name: 'w', value: 100 }] });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: '#w', height: 60, id: 'r' }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'sketch:Base' } });
  // Each goes as far as an edge of the plate is long, the second along the plate as the first has left it.
  await use('add_feature', { type: 'transform', name: 'Up', options: { type: 'line' }, selections: { seeds: 'Part 1', line: { kind: 'edge', part: 'Part 1', near: [50, 30, 5] } } });
  await use('create_sketch', { on: 'Top', name: 'Far', steps: [{ op: 'rectangle', from: [300, 0], to: [310, 10] }] });
  await use('add_feature', { type: 'extrude', name: 'Post', options: { depth: 5 }, selections: { profiles: 'sketch:Far' } });
  const lib = await s.get('/api/library');
  s.turn((lib.documents ?? lib.docs).find((d) => d.name === 'Walk').id);
  await now();
  const [low, high] = at('Part 1');
  await use('add_feature', { type: 'transform', name: 'Along', options: { type: 'line' }, selections: { seeds: 'Part 1', line: { kind: 'edge', part: 'Part 1', near: [0, high[1], low[2]] } } });
});
after(() => s?.stop());

test('one after the other they follow a variable and a feature, and one undo takes it back', async () => {
  await now();
  settled();
  const was = at('Part 1');
  assert.equal(was[1][0] - was[0][0], 100);
  assert.equal(Math.abs(was[0][0] + 50), 100, JSON.stringify(was));
  assert.equal(Math.abs(was[0][2]), 10);
  await use('variables', { set: [{ name: 'w', value: 150 }] });
  await now();
  settled();
  const wide = at('Part 1');
  assert.equal(wide[1][0] - wide[0][0], 150);
  assert.equal(Math.abs(wide[0][0] + 75), 150, JSON.stringify(wide));
  await use('edit_feature', { feature: 'Plate', options: { depth: 20 } });
  await now();
  settled();
  const thick = at('Part 1');
  assert.equal(thick[1][2] - thick[0][2], 20);
  assert.equal(Math.abs(thick[0][2]), 20);
  await post('/api/execute', { command: 'edit.undo', params: {} });
  settled();
  assert.deepEqual(at('Part 1'), wide);
  await post('/api/execute', { command: 'edit.redo', params: {} });
  settled();
  assert.deepEqual(at('Part 1'), thick);
  for (let i = 0; i < 2; i++) await post('/api/execute', { command: 'edit.undo', params: {} });
  settled();
  assert.deepEqual(at('Part 1'), was);
});

test('a sketch that was changed is followed as well', async () => {
  const was = at('Part 1');
  await use('edit_sketch', { sketch: 'Base', steps: [{ op: 'circle', center: 'origin', diameter: 8 }] });
  await now();
  settled();
  assert.deepEqual(at('Part 1'), was);
  await post('/api/execute', { command: 'edit.undo', params: {} });
  settled();
  assert.equal(row('Base') != null, true);
});

test('a window that goes away in the middle leaves nothing rolled back', async () => {
  const change = (value, gesture) => post('/api/parameters', { action: 'change', name: 'w', expression: `${value} mm`, gesture });
  await change(120, 'gone-1');
  // The list looks as ever, only the parts after it are not there yet.
  assert.ok(state.parked && row('Up').held && row('Post').held && !row('Post').rolled_back && !row('Plate').held);
  assert.deepEqual(state.bodies.map((b) => b.name), ['Part 1']);
  await until(async () => !(await now()).parked);
  settled();
  await change(130, 'gone-2');
  assert.ok(state.parked);
  // Another change does not wait for it.
  await post('/api/execute', { command: 'timeline.rename', params: { feature: row('Post').id, name: 'Pole' } });
  settled();
  await change(110, 'gone-3');
  assert.ok(state.parked);
  await post('/api/follow', { through: 'gone-3' });
  settled();
});

test('what fails is taken back, and those after it still follow', async () => {
  const wrong = (editing, gesture) => s.post('/api/feature/commit', { command: 'solid.extrude', params: { sketch: 999, distance: 1 }, editing, name: 'x', consumes: [], gesture });
  await assert.rejects(wrong(row('Plate').id, 'wrong-1'));
  await now();
  settled();
  await post('/api/parameters', { action: 'change', name: 'w', expression: '140 mm', gesture: 'wrong-2' });
  await s.post('/api/feature/inspect', { feature: row('Up').id });
  await assert.rejects(wrong(row('Up').id, 'wrong-2'));
  await now();
  assert.ok(state.parked && row('Along').held);
  const r = await s.post('/api/feature/inspect', { feature: row('Along').id });
  assert.ok(r.baseBodies.some((b) => b.name === 'Part 2'));
  await post('/api/follow', { through: 'wrong-2' });
  settled();
  await post('/api/execute', { command: 'edit.undo', params: {} });
  settled();
  assert.equal(at('Part 1')[1][0] - at('Part 1')[0][0], 110);
});
