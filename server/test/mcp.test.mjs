/** Working through the Model Context Protocol, as AI assistants do. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { stl, tube } from './mesh.mjs';
import { startServer } from './run.mjs';

let s;
let token;
before(async () => {
  s = await startServer();
  token = (await s.post('/api/account/connect', { name: 'Assistant' })).token;
});
after(() => s.stop());

const post = (message, { headers = {}, as = token } = {}) =>
  fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(as && { authorization: `Bearer ${as}` }), ...headers }, body: JSON.stringify(message) });
let n = 0;
let chat = {};
const ask = async (method, params = {}, how = {}) => (await post({ jsonrpc: '2.0', id: ++n, method, params }, { ...how, headers: { ...chat, ...how.headers } })).json();
/** The text a tool answers with. It works in the document that was opened last. */
let open;
let inside;
const use = async (name, args = {}, how) => {
  inside ??= new Set((await ask('tools/list')).result.tools.filter((t) => t.inputSchema.required?.includes('document') && t.name !== 'open_document').map((t) => t.name));
  if (open && inside.has(name)) args = { document: open, ...args };
  const { result, error } = await ask('tools/call', { name, arguments: args }, how);
  assert.ok(result, JSON.stringify(error));
  const text = result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (result.isError) throw new Error(text);
  open = /^Document id: ([\w-]+)/.exec(text)?.[1] ?? open;
  return Object.assign(new String(text), { content: result.content });
};

test('says hello to clients of the earlier versions', async () => {
  const r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  chat = { 'mcp-session-id': r.headers.get('mcp-session-id') };
  const { result } = await r.json();
  assert.equal(result.protocolVersion, '2025-06-18');
  assert.equal(result.serverInfo.name, 'solidshape');
  assert.match(result.instructions, /create_document/);
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.deepEqual((await ask('ping')).result, {});
  assert.equal((await ask('initialize', { protocolVersion: '2020-01-01' })).result.protocolVersion, '2025-11-25');
  const { tools } = (await ask('tools/list')).result;
  for (const t of tools) assert.ok(/^[a-z_]{1,64}$/.test(t.name) && t.description && t.inputSchema.type === 'object', t.name);
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  assert.equal((await ask('nothing/here')).error.code, -32601);
  assert.equal((await ask('tools/call', { name: 'nothing' })).error.code, -32602);
  assert.equal((await fetch(`${s.base}/mcp`, { headers: { authorization: `Bearer ${token}` } })).status, 405);
  assert.equal((await fetch(`${s.base}/.well-known/oauth-protected-resource`)).status, 404);
});

test('serves clients in whose version every request stands on its own', async () => {
  const version = '2026-07-28';
  const say = (method, params = {}, { headers, meta } = {}) =>
    post({ jsonrpc: '2.0', id: 5, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {}, ...meta } } }, { headers: { 'mcp-protocol-version': version, 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }), ...headers } });
  const found = (await (await say('server/discover')).json()).result;
  assert.ok(found.supportedVersions.includes(version) && found.resultType === 'complete' && found.ttlMs > 0);
  assert.ok((await (await say('tools/list')).json()).result.tools.length > 25);
  assert.equal((await (await say('tools/call', { name: 'list_documents', arguments: {} })).json()).result.resultType, 'complete');
  const refused = async (r, status, code) => {
    assert.equal(r.status, status);
    assert.equal((await r.json()).error.code, code);
  };
  await refused(await say('tools/list', {}, { headers: { 'mcp-method': 'ping' } }), 400, -32020);
  await refused(await say('tools/list', {}, { headers: { 'mcp-protocol-version': '2025-06-18' } }), 400, -32020);
  await refused(await say('tools/call', { name: 'list_documents' }, { headers: { 'mcp-name': 'undo' } }), 400, -32020);
  await refused(await say('tools/list', {}, { headers: { 'mcp-protocol-version': '2031-01-01' }, meta: { 'io.modelcontextprotocol/protocolVersion': '2031-01-01' } }), 400, -32022);
  await refused(await say('nothing/here'), 404, -32601);
  await refused(await post({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }, { headers: { 'mcp-protocol-version': version } }), 400, -32602);
});

test('lets nobody in without a token, and an app no further than documents', async () => {
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { as: null })).status, 401);
  const r = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { as: 'x'.repeat(43) });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /^Bearer/);
  // The sign-in of a browser is not for apps.
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { as: s.cookie().split('=')[1] })).status, 401);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { origin: 'https://elsewhere.example' } })).status, 403);
  const cookie = `${s.cookie().split('=')[0]}=${token}`;
  const at = async (method, url) => (await fetch(s.base + url, { method, headers: { cookie, 'content-type': 'application/json' }, ...(method === 'POST' && { body: '{}' }) })).status;
  assert.equal(await at('GET', '/api/library'), 200);
  for (const [method, url] of [['POST', '/api/account/connect'], ['POST', '/api/account/devices'], ['POST', '/api/account/password'], ['GET', '/api/users'], ['POST', '/api/users/invite'], ['GET', '/api/host'], ['POST', '/api/host/set'], ['POST', '/api/host/restart'], ['POST', '/api/hosts/drop'], ['POST', '/api/library/share'], ['POST', '/api/library/destroy'], ['POST', '/api/prefs'], ['GET', '/api/people'], ['GET', '/api/host/folders']])
    assert.equal(await at(method, url), 403, url);
});

test('builds a part from variables, a sketch and features', async () => {
  await assert.rejects(use('get_overview'), /Give the document/);
  assert.match(String(await use('create_document', { name: 'Bracket' })), /Document id: [\w-]+/);
  await use('variables', { set: [{ name: 'width', value: 60 }] });
  const sketch = await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: '#width', height: 40, id: 'base' }, { op: 'circle', center: 'origin', diameter: 10 }] });
  assert.match(sketch.toString(), /fully defined/i);
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 8 }, selections: { profiles: 'region:Base@20,0' } });
  const volume = async () => Number(/volume ([\d.]+)/.exec(await use('mass_properties'))[1]);
  assert.ok(Math.abs((await volume()) - (60 * 40 - Math.PI * 25) * 8) < 0.5);
  assert.match(String(await use('find_geometry', { kind: 'edge', part: 'Part 1', direction: 'z' })), /(edge:.*\n?){4}/);
  await use('add_feature', { type: 'fillet', options: { radius: 5 }, selections: { edges: { kind: 'edge', part: 'Part 1', direction: 'z', shape: 'line' } } });
  await use('variables', { set: [{ name: 'width', value: 80 }] });
  assert.ok(Math.abs((await volume()) - (80 * 40 - (4 - Math.PI) * 25 - Math.PI * 25) * 8) < 0.5);
  const { content } = await use('view_model', { view: 'iso', width: 400, height: 300 });
  assert.equal(Buffer.from(content[0].data, 'base64').toString('latin1', 1, 4), 'PNG');
  await use('undo');
  assert.ok(Math.abs((await volume()) - (60 * 40 - (4 - Math.PI) * 25 - Math.PI * 25) * 8) < 0.5);
  await assert.rejects(use('add_feature', { type: 'fillet', options: { radius: 5 } }), /Still needed: edges/);
  await assert.rejects(use('create_drawing', { parts: ['Part 1'] }), /There is no “parts”\. There are: document, of, part,/);
  await assert.rejects(use('create_sketch', { on: 'Top', steps: [{ op: 'circle', center: 'origin', size: 5 }] }), /There is no “size” in steps\[0\]/);
  // Others see who did it.
  s.turn(/\/d\/([\w-]+)/.exec(await use('open_document', { document: 'bracket' }))[1]);
  const by = async () => (await s.get('/api/history')).entries.flatMap((e) => e.by ?? []);
  for (let i = 0; i < 100 && !(await by()).length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([...new Set(await by())], ['owner (Assistant)']);
});

test('fills a face with a hole that was drawn along with the plate', async () => {
  await use('create_document', { name: 'Sieve' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 100, height: 60 }, { op: 'circle', center: 'origin', diameter: 8 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@20,0' } });
  const holes = async () => (60000 - Number(/volume ([\d.]+)/.exec(await use('mass_properties'))[1])) / (Math.PI * 160);
  const near = (n, want) => assert.ok(Math.abs(n - want) < 0.01, `${n} holes, not ${want}`);
  await use('add_feature', { type: 'fillPattern', name: 'Sieve', options: { dist: 10 }, selections: { faces: { part: 'Part 1', shape: 'cylinder' }, target: { part: 'Part 1', direction: '+z' } } });
  near(await holes(), 43);
  for (const [dist, want] of [[15, 17], [9, 67]]) {
    await use('edit_feature', { feature: 'Sieve', options: { dist } });
    near(await holes(), want);
  }
  await use('undo', { steps: 2 });
  near(await holes(), 43);
});

test('patterns of faces leave copies out', async () => {
  await use('create_document', { name: 'Holes' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 100, height: 100 }, { op: 'circle', center: [-30, 0], diameter: 8 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@20,20' } });
  await use('create_sketch', { on: 'Top', name: 'Way', steps: [{ op: 'line', from: [-30, 0], to: [30, 0] }, { op: 'circle', center: [0, 0], diameter: 2 }] });
  const holes = async () => Math.round((100000 - Number(/volume ([\d.]+)/.exec(await use('mass_properties'))[1])) / (Math.PI * 16)) / 10;
  const faces = { part: 'Part 1', shape: 'cylinder' };
  const rows = [
    ['linearPattern', { type: 'face', dist: 15, n: 5, flip: true, skip: true, skipped: '2, 4' }, { dir: { kind: 'edge', part: 'Part 1', near: [0, 50, 10] } }, 3],
    ['circularPattern', { type: 'face', n: 8, skip: true, skipped: '3 7' }, { axis: { kind: 'curve', sketch: 'Way', shape: 'circle' } }, 6],
    ['curvePattern', { type: 'face', n: 5 }, { path: { kind: 'curve', sketch: 'Way', shape: 'line' } }, 5],
    ['curvePattern', { type: 'face', n: 5, skip: true, skipped: '3' }, { path: { kind: 'curve', sketch: 'Way', shape: 'line' } }, 4],
  ];
  for (const [type, options, selections, want] of rows) {
    await use('add_feature', { type, name: 'Copies', options, selections: { faces, ...selections } });
    assert.equal(await holes(), want, type);
    if (options.skip) {
      await use('edit_feature', { feature: 'Copies', options: { skipped: '2' } });
      assert.equal(await holes(), options.n - 1, type);
      await use('undo');
      assert.equal(await holes(), want, type);
    }
    await use('undo');
    assert.equal(await holes(), 1, type);
  }
});

test('undo takes back whole clicks after more steps than the engine remembers', async () => {
  await use('create_document', { name: 'Long' });
  await use('create_sketch', { on: 'Top', name: 'Two', steps: [0, 20].map((x) => ({ op: 'rectangle', corner: [x, 0], width: 10, height: 10 })) });
  for (let i = 1; i <= 200; i++) await use('variables', { set: [{ name: 'v', value: i }] });
  await use('add_feature', { type: 'extrude', name: 'Blocks', options: { depth: 5 }, selections: { profiles: 'region:Two' } });
  await use('add_feature', { type: 'autoLayout', name: 'Sheets', options: { quantity: 3 } });
  const features = async () => /in order:\n([^]*?)\n\n/.exec(await use('get_overview'))[1].split('\n').map((l) => l.trim().split(' ')[0]);
  assert.deepEqual(await features(), ['Two', 'Blocks', 'Sheets']);
  await use('undo');
  assert.deepEqual(await features(), ['Two', 'Blocks']);
  await use('undo');
  assert.deepEqual(await features(), ['Two']);
  await use('undo', { redo: true, steps: 2 });
  assert.deepEqual(await features(), ['Two', 'Blocks', 'Sheets']);
});

test('sizes are configured and faces colored by name', async () => {
  await use('create_document', { name: 'Sizes' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 20, height: 10 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 5 }, selections: { profiles: 'region:Base@0,0' } });
  await assert.rejects(use('configurations', { configure: ['Plate Width'] }), /It has: Depth \(5 mm\)/);
  await use('configurations', { configure: ['Plate Depth', 'Base Length 1'], rows: [{ name: 'Big', values: { 'Plate Depth': 8, 'Base Length 1': 40 } }], show: 'Big' });
  assert.match(String(await use('mass_properties', { parts: ['Part 1'] })), /volume 3200 /);
  await use('change_parts', { faces: [{ kind: 'face', part: 'Part 1', near: [0, 0, 8] }], color: '#ff0000' });
});

test('what was measured follows variables, configurations and sketches, and is undone with them', async () => {
  await use('create_document', { name: 'Follows' });
  await use('variables', { set: [{ name: 'width', value: 60 }, { name: 'off', value: 5 }] });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: '#width', height: 40 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@0,0' } });
  // As far as the plate is wide.
  await use('add_feature', { type: 'transform', name: 'Move', options: { type: 'line' }, selections: { seeds: 'Part 1', line: { kind: 'edge', part: 'Part 1', near: [0, 20, 10] } } });
  const at = async () => Math.abs(Math.round(Number(/center of mass[^\d-]*(-?[\d.]+)/i.exec(await use('mass_properties', { parts: ['Part 1'] }))[1])));
  assert.equal(await at(), 60);
  await use('variables', { set: [{ name: 'width', value: 80 }] });
  assert.equal(await at(), 80);
  await use('undo');
  assert.equal(await at(), 60);
  await use('configurations', { configure: ['width'], rows: [{ name: 'Wide', values: { width: 100 } }] });
  await use('configurations', { show: 'Wide' });
  assert.equal(await at(), 100);
  await use('undo');
  assert.equal(await at(), 60);

  await use('create_sketch', { on: 'Top', name: 'Ring', steps: [{ op: 'circle', center: [5, 0], diameter: 10, id: 'c' }, { op: 'constrain', type: 'horizontal', items: ['origin', 'c.center'] }, { op: 'dimension', items: ['origin', 'c.center'], value: '#off' }] });
  await use('create_sketch', { on: 'Front', name: 'Profile', steps: [{ op: 'rectangle', corner: [130, 0], width: 5, height: 5 }] });
  await use('add_feature', { type: 'revolve', name: 'Hoop', selections: { profiles: 'region:Profile@132,2', axis: { kind: 'curve', sketch: 'Ring', shape: 'circle' } } });
  const hoop = async () => Number(/volume ([\d.]+)/.exec(await use('mass_properties', { parts: ['Part 2'] }))[1]) / (2 * Math.PI * 25);
  assert.ok(Math.abs((await hoop()) - 127.5) < 0.01);
  await use('variables', { set: [{ name: 'off', value: 25 }] });
  assert.ok(Math.abs((await hoop()) - 107.5) < 0.01);
  await use('undo');
  assert.ok(Math.abs((await hoop()) - 127.5) < 0.01);
});

test('what is worked out from other features also follows changes in other tabs', async () => {
  await use('create_document', { name: 'Shares' });
  await use('tabs', { action: 'create', type: 'variable-studio', name: 'Sizes' });
  await use('variables', { set: [{ name: 'width', value: 60 }] });
  await use('tabs', { action: 'open', tab: 'Part Studio 1' });
  await use('variables', { insert: 'Sizes' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: '#width', height: 40 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@0,0' } });
  await use('add_feature', { type: 'transform', name: 'Move', options: { type: 'line' }, selections: { seeds: 'Part 1', line: { kind: 'edge', part: 'Part 1', near: [0, 20, 10] } } });
  const at = async () => Math.abs(Math.round(Number(/center of mass[^\d-]*(-?[\d.]+)/i.exec(await use('mass_properties', { parts: ['Part 1'] }))[1])));
  assert.equal(await at(), 60);
  await use('tabs', { action: 'open', tab: 'Sizes' });
  await use('variables', { set: [{ name: 'width', value: 80 }] });
  await use('tabs', { action: 'open', tab: 'Part Studio 1' });
  assert.equal(await at(), 80);
  // A drawing shows what the studio holds, which has to be opened for the rest to follow.
  const drawing = 'Sheets';
  await use('create_drawing', { of: 'Part Studio 1', name: drawing });
  const change = async (value) => {
    await use('tabs', { action: 'open', tab: 'Sizes' });
    await use('variables', { set: [{ name: 'width', value }] });
  };
  await change(60);
  assert.match(String(await use('tabs', { action: 'open', tab: drawing })), /Open Part Studio 1 to finish updating Sheets/);
  await use('tabs', { action: 'open', tab: 'Part Studio 1' });
  assert.equal(await at(), 60);
  assert.doesNotMatch(String(await use('tabs', { action: 'open', tab: drawing })), /to finish updating/);
  await use('open_document', { document: 'Follows' });
});

test('takes in files and gives them out', async () => {
  const link = String(await use('export', { format: 'step', name: 'Plate' })).match(/http\S+/)[0];
  const step = Buffer.from(await (await fetch(link)).arrayBuffer());
  assert.match(step.toString('latin1', 0, 20), /ISO-10303/);
  const dxf = String(await use('export', { format: 'dxf', what: 'face', of: { part: 'Part 1', direction: '+z' } })).match(/http\S+/)[0];
  assert.match(await (await fetch(dxf)).text(), /ENTITIES/);
  // A large one goes to a link, as curl does it.
  const [, to, handle] = /(http\S+)\n.*?(file-[\w-]{32})/s.exec(await use('send_file', { name: 'plate.step' }));
  await assert.rejects(use('create_document', { file: handle }), /not arrived/);
  assert.equal((await fetch(`${to}plate.step`, { method: 'PUT', body: step })).status, 200);
  assert.equal((await fetch(to, { method: 'PUT', body: step })).status, 409);
  assert.match(String(await use('create_document', { file: handle, name: 'From STEP' })), /Part/);
  // A small one comes along: a picture twice as wide as it is high.
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><path d="M0 0H20V10H0Z"/></svg>').toString('base64');
  const picture = /file-[\w-]{32}/.exec(await use('send_file', { name: 'logo.svg', data: svg }))[0];
  await use('create_sketch', { on: 'Top', name: 'Logo', steps: [{ op: 'image', file: picture, at: [0, 0], width: 40 }] });
  assert.match(String(await use('list_documents')), /From STEP[\s\S]*Bracket/);
  await use('manage_documents', { action: 'trash', documents: ['From STEP'] });
  assert.match(String(await use('list_documents', { trash: true })), /From STEP/);
});

test('reaches no files of the host', async () => {
  await use('open_document', { document: 'Bracket' });
  const outside = path.join(s.dir, 'outside.sc');
  for (const [command, params] of [['component.save_part', { path: outside }], ['file.save_as', { path: outside }], ['canvas.create', { path: path.join(s.dir, 'history', 'accounts.json') }]]) await assert.rejects(use('run_command', { command, params }), command);
  await assert.rejects(use('export', { format: 'step', folder: s.dir }), /not available/);
  assert.ok(!fs.existsSync(outside));
});

test('finishes the constraints of a sketch', async () => {
  await use('create_document', { name: 'Constraints' });
  const draw = async (name, ...steps) => String(await use('create_sketch', { on: 'Top', name, steps: [...steps, { op: 'auto_constrain' }] }));
  const plate = await draw('Plate', { op: 'line', points: [[5, 5], [45, 5.2], [45, 30], [5, 30]], closed: true, infer: false }, { op: 'circle', center: [15, 15], radius: 4 });
  assert.match(plate, /^Plate — fully defined/);
  assert.match(plate, /auto_constrain: Added 4 constraints and 6 dimensions\./);
  assert.match(plate, /horizontal: l1/);
  assert.match(String(await use('edit_sketch', { sketch: 'Plate', steps: [{ op: 'auto_constrain' }] })), /already fully defined/);
  // The ends of a slot stay free to move with it: it gets a length and can take another.
  const slot = await draw('Slot', { op: 'slot', from: [0, 0], to: [40, 0], width: 10 });
  assert.match(slot, /length = 40 mm/);
  assert.equal(slot.match(/tangent/g).length, 4);
  const size = /(k\d+) length = 40 mm/.exec(slot)[1];
  assert.match(String(await use('edit_sketch', { sketch: 'Slot', steps: [{ op: 'set_dimension', dimension: size, value: 25 }] })), /l1 line .*\(0, 0\) to \(25, 0\)/);
  const open = String(await use('create_sketch', { on: 'Top', name: 'Loose', steps: [{ op: 'rectangle', corner: [5, 5], opposite: [20, 20] }, { op: 'auto_constrain', dimensions: false }] }));
  assert.match(open, /^Loose — 4 degrees of freedom left/);
});

test('rounds off a slot along an arc', async () => {
  const text = String(await use('create_sketch', { on: 'Top', name: 'Bent', steps: [{ op: 'arc', start: [0, 20], end: [40, 20], through: [20, 30], id: 'm' }, { op: 'slot', along: ['m'], width: 6 }] }));
  assert.equal(text.match(/arc .* radius 3 /g)?.length, 2);
  // Its round ends take nothing away: it has as many degrees of freedom as the arc and can be dimensioned.
  assert.match(text, /5 degrees of freedom/);
  assert.match(String(await use('edit_sketch', { sketch: 'Bent', steps: [{ op: 'dimension', items: ['a1.start', 'a1.end'], value: 45 }] })), /4 degrees of freedom/);
});

test('a slot along a tight spline moves and changes its width', async () => {
  const points = [[-40, 0], [-10, 20], [20, -10], [45, 10]];
  const free = Number(/(\d+) degrees of freedom/.exec(await use('create_sketch', { on: 'Top', name: 'Bare', steps: [{ op: 'spline', points }] }))[1]);
  const text = String(await use('create_sketch', { on: 'Top', name: 'Wave', steps: [{ op: 'spline', points, id: 's' }, { op: 'slot', along: ['s'], width: 20 }] }));
  assert.match(text, new RegExp(`${free} degrees of freedom`));
  const size = /(k\d+) offset distance/.exec(text)[1];
  // Its sides need fewer pieces when it is narrower.
  const thin = String(await use('edit_sketch', { sketch: 'Wave', steps: [{ op: 'set_dimension', dimension: size, value: 6 }] }));
  assert.equal(thin.match(/arc .* radius 3 /g)?.length, 2);
});

test('counts can be worked out and follow variables', async () => {
  await use('create_document', { name: 'Counts' });
  await use('variables', { set: [{ name: 'n', value: 3 }, { name: 'turn', value: '20 deg' }] });
  await use('create_sketch', { on: 'Top', name: 'Dot', steps: [{ op: 'circle', center: [40, 0], radius: 2 }] });
  await use('add_feature', { type: 'extrude', name: 'Pin', options: { depth: 10 }, selections: { profiles: 'region:Dot@40,0' } });
  const parts = async () => String(await use('get_overview')).match(/^ +part:Part/gm).length;
  await use('add_feature', { type: 'linearPattern', name: 'Row', options: { n: '2*2', dist: '10' }, selections: { seeds: 'Part 1', dir: 'Front' } });
  assert.equal(await parts(), 4);
  await use('undo');
  await use('add_feature', { type: 'circularPattern', name: 'Ring', options: { n: '#n+1', equal: false, angle: '#turn' }, selections: { seeds: 'Part 1', axis: { kind: 'curve', sketch: 'Dot', shape: 'circle' } } });
  assert.equal(await parts(), 4);
  await use('variables', { set: [{ name: 'n', value: 5 }] });
  assert.equal(await parts(), 6);
});

test('sizes of features that were made in another program', async () => {
  await s.create('Elsewhere');
  await s.run('parameters.add', { name: 'w', expression: '12 mm' });
  await s.run('solid.box', { length: 40, width: 20, height: 'w', corner: [0, 0, 0], name: 'Slab', body_name: 'Slab' });
  await s.run('solid.cylinder', { diameter: '6 mm', height: 30, base: [10, 10, -5], operation: 'cut', name: 'Bore' });
  await use('open_document', { document: 'Elsewhere' });
  const size = async () => Number(/volume ([\d.]+)/.exec(await use('mass_properties', {}))[1]);
  const is = async (l, d) => assert.ok(Math.abs((await size()) - (l * 20 - (Math.PI * d * d) / 4) * 12) < 0.5);
  await is(40, 6);
  // The variable stays; a diameter shows as one.
  const box = String(await use('get_feature', { feature: 'Slab' }));
  assert.match(box, /height: Height, length — w/);
  assert.match(box, /corner@0: Corner X, length — 0 mm/);
  assert.match(String(await use('get_feature', { feature: 'Bore' })), /radius: Diameter, length — 6 mm/);
  await use('edit_feature', { feature: 'Slab', options: { length: 50, 'corner@0': -10 } });
  await is(50, 6);
  await use('edit_feature', { feature: 'Bore', options: { radius: '8 mm' } });
  await is(50, 8);
  const { info, ui } = await s.post('/api/feature/inspect', { feature: (await s.state()).timeline.find((x) => x.name === 'Slab').id });
  assert.equal(info.definition.height, 'w');
  assert.deepEqual(info.definition.corner.map(parseFloat), [-10, 0, 0]);
  assert.equal(ui, null);
  await use('undo');
  await is(50, 6);
  await assert.rejects(use('edit_feature', { feature: 'Slab', options: { length: 0 } }));
  await is(50, 6);
});

test('a pick on a face that falls into two goes on with the piece where it was', async () => {
  await use('create_document', { name: 'Split' });
  await use('variables', { set: [{ name: 'h', value: 40 }] });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', from: [-50, -30], to: [50, 30] }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@0,0' } });
  await use('create_sketch', { on: 'Top', name: 'Gap', steps: [{ op: 'rectangle', center: [35, 0], width: 10, height: '#h' }] });
  await use('add_feature', { type: 'extrude', name: 'Slot', options: { op: 'remove', depth: 5, flip: false }, selections: { profiles: 'region:Gap@35,0' } });
  await use('add_feature', { type: 'transform', name: 'Move', options: { type: 'line' }, selections: { seeds: 'Part 1', line: { kind: 'edge', part: 'Part 1', near: [0, 30, 0] } } });
  const along = async () => Math.abs(Number(/center of mass[^\d-]*(-?[\d.]+)/i.exec(String(await use('mass_properties', { parts: ['Part 1'] })))[1]));
  assert.ok(Math.abs((await along()) - 100) < 5, String(await along()));
  // Now it cuts through the edge: 80 mm of it are where it was picked.
  await use('variables', { set: [{ name: 'h', value: 80 }] });
  const moved = await along();
  assert.ok(Math.abs(moved - 80) < 3, `${moved}`);
});

test('a fillet keeps its edge when a later size splits it, and one undo takes that back', async () => {
  await use('create_document', { name: 'Keep' });
  await use('variables', { set: [{ name: 'h', value: 40 }] });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', from: [-50, -30], to: [50, 30] }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@0,0' } });
  await use('create_sketch', { on: 'Top', name: 'Gap', steps: [{ op: 'rectangle', center: [35, 0], width: 10, height: '#h' }] });
  await use('add_feature', { type: 'extrude', name: 'Slot', options: { op: 'remove', depth: 5, flip: false }, selections: { profiles: 'region:Gap@35,0' } });
  await use('add_feature', { type: 'fillet', name: 'Round', options: { radius: 2 }, selections: { edges: { kind: 'edge', part: 'Part 1', near: [0, 30, 0] } } });
  const volume = async () => Number(/volume ([\d.]+)/.exec(String(await use('mass_properties', { parts: ['Part 1'] })))[1]);
  // What a fillet of 2 mm takes away along 1 mm.
  const cut = 4 - Math.PI;
  assert.ok(Math.abs((await volume()) - (60000 - 10 * 40 * 5 - cut * 100)) < 1, String(await volume()));
  const said = String(await use('variables', { set: [{ name: 'h', value: 80 }] }));
  assert.ok(!/no longer exists|reselect/.test(said), said);
  // The slot goes through the edge, and the longer piece is where it was picked.
  assert.ok(Math.abs((await volume()) - (60000 - 10 * 60 * 5 - cut * 80)) < 1, String(await volume()));
  await use('undo');
  assert.ok(Math.abs((await volume()) - (60000 - 10 * 40 * 5 - cut * 100)) < 1, String(await volume()));
});

test('what is kept in common goes the way the part is', async () => {
  await use('create_document', { name: 'Common' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', from: [0, 0], to: [100, 100] }] });
  await use('add_feature', { type: 'extrude', name: 'Block', options: { depth: 50 }, selections: { profiles: 'Base' } });
  await use('create_sketch', { on: 'Top', name: 'Core', steps: [{ op: 'rectangle', from: [20, 20], to: [60, 60] }] });
  const made = { type: 'extrude', name: 'Keep', selections: { profiles: 'Core' } };
  // Asked for the empty side, it stays an error.
  await assert.rejects(use('add_feature', { ...made, options: { op: 'intersect', depth: 20, flip: true } }), /intersection is empty/);
  const said = String(await use('add_feature', { ...made, options: { op: 'intersect', depth: 20 } }));
  assert.match(said, /volume 32000 mm³/);
  assert.match(said, /other direction \(flip: false\)/);
});

test('a new part does not take the name of a deleted one', async () => {
  await use('create_document', { name: 'Names' });
  const box = async (name, x) => {
    await use('create_sketch', { on: 'Top', name: `${name} outline`, steps: [{ op: 'rectangle', from: [x, 0], to: [x + 100, 100] }] });
    return /New: part:(Part \d+)/.exec(String(await use('add_feature', { type: 'extrude', name, options: { depth: 10 }, selections: { profiles: `${name} outline` } })))[1];
  };
  const first = await box('A', 10);
  await use('add_feature', { type: 'boolean', name: 'Join', options: { op: 'union' }, selections: { tools: [first, await box('B', 60)] } });
  const gone = await box('C', 400);
  await use('add_feature', { type: 'deletePart', name: 'Gone', selections: { seeds: [gone] } });
  const made = /New: part:(Part \d+)/.exec(String(await use('add_feature', { type: 'mirror', name: 'Other side', selections: { seeds: first, plane: 'Right' } })))[1];
  assert.ok(made !== gone && made !== first, made);
  // The deleted one stays deleted.
  assert.equal(String(await use('get_overview')).match(/^ {2}part:/gm).length, 2);
});

test('a cut that misses its part tries the other ones', async () => {
  await use('create_document', { name: 'Lid' });
  const block = async (name, z, h) => {
    if (z) await use('add_feature', { type: 'plane', name: 'Up', options: { dist: z }, selections: { base: 'Top' } });
    await use('create_sketch', { on: z ? 'Up' : 'Top', name, steps: [{ op: 'rectangle', center: 'origin', width: 40, height: 40 }] });
    await use('add_feature', { type: 'extrude', options: { depth: h }, selections: { profiles: `sketch:${name}` } });
  };
  await block('Low', 0, 20);
  await use('add_feature', { type: 'shell', options: { thick: 2 }, selections: { faces: { direction: '+z', most: '+z' } } });
  await block('High', 20, 3);
  await use('create_sketch', { on: 'Up', name: 'Dot', steps: [{ op: 'circle', center: [10, 0], diameter: 4 }] });
  const said = String(await use('add_feature', { type: 'extrude', options: { op: 'remove', depth: 3 }, selections: { profiles: 'sketch:Dot' } }));
  assert.match(said, /mergeAll/);
  assert.ok(!/NOTHING WAS CUT/.test(said), said);
});

test('a mesh is told apart from a solid, and made one', async () => {
  const id = await s.bring('knob.stl', stl(tube(10, 20)));
  await use('open_document', { document: id });
  assert.match(String(await use('get_overview')), /part:knob — .*a MESH of 384 triangles/);
  await use('create_sketch', { on: 'Top', name: 'Cut', steps: [{ op: 'mesh_section', items: ['part:knob'] }] });
  assert.match(String(await use('get_sketch', { sketch: 'Cut' })), /circle/);
  await use('add_feature', { type: 'sectionStack', options: { spacing: 4, extrude: true }, selections: { mesh: 'part:knob', plane: 'Top' } });
  assert.match(String(await use('get_overview')), /knob slab 5/);
  await use('undo');
  await use('add_feature', { type: 'convertMesh', selections: { mesh: 'part:knob' } });
  assert.match(String(await use('get_overview')), /part:knob — .*3 faces/);
  await assert.rejects(use('add_feature', { type: 'reduceMesh', selections: { mesh: 'part:knob' } }), /knob is already a solid/);
});

test('ends with the connection', async () => {
  const { devices } = await s.post('/api/account/devices');
  const app = devices.find((d) => d.app);
  assert.equal(app.device, 'Assistant');
  // Signing out other devices leaves apps alone.
  await s.post('/api/account/signoutdevice', {});
  assert.ok((await ask('ping')).result);
  await s.post('/api/account/signoutdevice', { id: app.id });
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
});
