/** Features that take long are set aside while something before them changes. Here all that are worked out count as slow. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer } from './run.mjs';
import { until } from './window.mjs';

let s;
let token;
/** The document as a window has it that does not work anything out. */
const w = { state: null };
w.post = async (url, body) => {
  const r = await s.post(url, body);
  w.state = await s.state();
  return r;
};
w.run = (command, params = {}) => w.post('/api/execute', { command, params });
let chat = {};
let n = 0;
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
/** How large the plate is without its holes, and how many it has. Right after a change parts are only read as triangles, and holes have corners. */
let plate = [100, 60];
const holes = (state = w.state) => Math.round(((plate[0] * plate[1] * 10 - state.bodies.find((b) => b.name === 'Part 1').volumeMm3) / (Math.PI * 160)));
const now = async () => (w.state = await s.state());
const row = (name) => w.state.timeline.find((t) => t.name === name);

before(async () => {
  s = await startServer({ env: { SOLIDSHAPE_HOLD: '0', SOLIDSHAPE_HOLD_WAIT: '1500' } });
  token = (await s.post('/api/account/connect', { name: 'Assistant' })).token;
  chat = { 'mcp-session-id': (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).headers.get('mcp-session-id') };
  await use('create_document', { name: 'Sieve' });
  await use('variables', { set: [{ name: 'w', value: 100 }] });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: '#w', height: 60, id: 'r' }, { op: 'circle', center: 'origin', diameter: 8 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@20,0' } });
  await use('add_feature', { type: 'fillPattern', name: 'Sieve', options: { dist: 10 }, selections: { faces: { part: 'Part 1', shape: 'cylinder' }, target: { part: 'Part 1', direction: '+z' } } });
  // It counts the holes, and takes what comes before it for its place.
  await use('create_sketch', { on: 'Top', name: 'Slot', steps: [{ op: 'rectangle', from: [-60, 40], to: [-55, 45] }] });
  await use('add_feature', { type: 'extrude', name: 'Block', options: { depth: 5 }, selections: { profiles: 'region:Slot@-57,42' } });
  const lib = await s.get('/api/library');
  const documents = lib.documents ?? lib.docs ?? assert.fail(JSON.stringify(lib).slice(0, 500));
  s.turn(documents.find((d) => d.name === 'Sieve').id);
});
after(() => s?.stop());

const settled = () => {
  assert.ok(!w.state.timeline.some((t) => t.held || t.suppressed || t.error), JSON.stringify(w.state.timeline.map((t) => [t.name, t.held, t.suppressed, t.error])));
};

test('a fill follows a variable, a sketch and the feature before it, and one undo takes that back', async () => {
  await now();
  assert.equal(holes(), 43);
  await use('variables', { set: [{ name: 'w', value: 150 }] });
  await now();
  plate = [150, 60];
  settled();
  const wide = holes();
  assert.ok(wide > 60, `${wide} holes`);
  await w.run('edit.undo');
  plate = [100, 60];
  assert.equal(holes(), 43);
  settled();
  await w.run('edit.redo');
  plate = [150, 60];
  assert.equal(holes(), wide);
  settled();
  await w.run('edit.undo');
  plate = [100, 60];
  // The thickness changes nothing about the places.
  await use('edit_feature', { feature: 'Plate', options: { depth: 20 } });
  await now();
  settled();
  plate = [100, 120];
  assert.equal(Math.round(holes() / 2), 43);
  await w.run('edit.undo');
  plate = [100, 60];
  assert.equal(holes(), 43);
  settled();
});

test('a sketch that was edited in several steps goes back at once, with what follows it', async () => {
  await now();
  const was = JSON.stringify(w.state.timeline.map((t) => [t.name, t.suppressed]));
  await use('edit_sketch', { sketch: 'Base', steps: [{ op: 'circle', center: [44, 24], diameter: 2, construction: true }, { op: 'circle', center: [-44, 24], diameter: 2 }, { op: 'circle', center: [-44, -24], diameter: 2 }] });
  await now();
  settled();
  const less = holes();
  await w.run('edit.undo');
  settled();
  assert.equal(JSON.stringify(w.state.timeline.map((t) => [t.name, t.suppressed])), was);
  assert.equal(holes(), 43);
  await w.run('edit.redo');
  settled();
  assert.equal(holes(), less);
  await w.run('edit.undo');
});

test('a window that goes away in the middle leaves nothing behind', async () => {
  const finish = async (d, gesture) => {
    await w.run('sketch.edit', { sketch: row('Base').id });
    const size = w.state.activeSketchDetail.constraints.find((k) => k.param && k.value > 5.5 && k.value < 8.5);
    await w.post('/api/parameters', { action: 'change', name: size.param, expression: `${d} mm` });
    assert.ok(!w.state.timeline.some((t) => t.held));
    await w.post('/api/execute', { command: 'sketch.finish', params: {}, gesture });
  };
  await finish(7, 'gone-1');
  assert.ok(row('Sieve').held && !row('Sieve').suppressed);
  assert.ok(!w.state.timeline.some((t) => t.error));
  await until(async () => (await now(), !row('Sieve').held));
  settled();
  const small = holes();
  await finish(6, 'gone-2');
  // Another change does not wait for it, and neither does a file.
  await w.run('timeline.rename', { feature: row('Block').id, name: 'Brick' });
  settled();
  // Smaller holes take less away.
  assert.ok(holes() < small);
  await finish(7, 'gone-3');
  assert.ok(row('Sieve').held);
  await w.post('/api/tabs/duplicate', { id: w.state.activeTabId });
  await now();
  settled();
});

test('what cannot follow is said, and nothing stays aside', async () => {
  await w.run('edit.undo').catch(() => {});
  await assert.rejects(w.post('/api/feature/commit', { command: 'solid.extrude', params: { sketch: 999, distance: 1 }, editing: row('Plate').id, name: 'Plate', consumes: [], gesture: 'wrong' }));
  await now();
  settled();
});
