/** Simplified patterns: what is drawn has to be what the engine builds when all of it is needed. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer } from './run.mjs';

let s;
let token;
before(async () => {
  s = await startServer();
  token = (await s.post('/api/account/connect', { name: 'Assistant' })).token;
});
after(() => s.stop());

let n = 0;
let chat = {};
let doc;
const use = async (name, args = {}) => {
  if (name !== 'create_document') args = { document: doc, ...args };
  const r = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...chat }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) });
  const { result } = await r.json();
  const text = result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (result.isError) throw new Error(text);
  doc = /^Document id: ([\w-]+)/.exec(text)?.[1] ?? doc;
  return text;
};
/** Volume, area and centre of mass, as drawn or as built. */
const sizes = async (built = false) => {
  const text = await use('mass_properties', { approximate: !built });
  const at = /center of mass \(?([-\d., ]+)/.exec(text)[1].split(',').map(Number);
  return { volume: Number(/volume ([\d.]+)/.exec(text)[1]), area: Number(/area ([\d.]+)/.exec(text)[1]), at, drawn: /simplified/.test(text) };
};
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} and ${b}`);
/** Drawn, built in full for its size, and as a usual pattern it is the same. `one`: the size of a copy. */
async function agrees(name, one, copies, sign) {
  const [drawn, built] = [await sizes(), await sizes(true)];
  assert.ok(drawn.drawn && !built.drawn);
  await use('edit_feature', { feature: name, options: { simple: false } });
  const usual = await sizes(true);
  // Circles are drawn with corners, small ones with few.
  const by = 0.03 * one * copies + 0.5;
  near(built.volume, usual.volume, 0.01, `${name}, volume`);
  near(drawn.volume, usual.volume, by, `${name}, drawn volume`);
  near(drawn.area, usual.area, 0.01 * usual.area, `${name}, drawn area`);
  for (const k of [0, 1, 2]) near(drawn.at[k], usual.at[k], 0.03, `${name}, centre ${'xyz'[k]}`);
  await use('edit_feature', { feature: name, options: { simple: true } });
  near((await sizes()).volume, drawn.volume, 1e-6, 'drawn again');
  return { drawn, usual, sign };
}

test('holes, pockets and bosses in rows', async () => {
  chat = { 'mcp-session-id': (await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) })).headers.get('mcp-session-id') };
  await use('create_document', { name: 'Simple' });
  await use('variables', { set: [{ name: 'pitch', value: 10 }] });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', from: 'origin', to: [120, 80] }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 8 }, selections: { profiles: 'region:Base@20,20' } });
  await use('create_sketch', { on: 'Top', name: 'Round', steps: [{ op: 'circle', center: [10, 10], diameter: 6 }] });
  await use('add_feature', { type: 'extrude', name: 'Hole', options: { depth: 20, op: 'remove', flip: false }, selections: { profiles: 'region:Round@10,10' } });
  const alone = await sizes(true);
  await use('add_feature', { type: 'linear pattern', name: 'Rows', options: { type: 'feature', dist: '#pitch', n: 6, second: true, dist2: 12, n2: 5, flip2: true, simple: true, skip: true, skipped: '7, 12' }, selections: { features: 'feature:Hole', dir: 'Right', dir2: 'Front' } });
  const hole = Math.PI * 9 * 8;
  const { drawn } = await agrees('Rows', hole, 27);
  near(alone.volume - drawn.volume, 27 * hole, 0.02 * 27 * hole, 'number of holes');
  // It follows a variable, and undo.
  await use('variables', { set: [{ name: 'pitch', value: 15 }] });
  const wide = await sizes();
  assert.ok(wide.at[0] < drawn.at[0] - 0.05);
  await agrees('Rows', hole, 27);
  await use('undo', { steps: 2 });
  await use('undo');
  near((await sizes()).at[0], drawn.at[0], 1e-6, 'after undo');
  // What does not fit is said, and nothing is made.
  await assert.rejects(use('edit_feature', { feature: 'Rows', options: { n: 20 } }), /do not fit/);
  await assert.rejects(use('edit_feature', { feature: 'Rows', options: { dist: 5 } }), /overlap/);
  await assert.rejects(use('add_feature', { type: 'mirror', options: { type: 'feature' }, selections: { features: 'feature:Rows', plane: 'Front' } }), /Rows is simplified/);
  await use('change_features', { action: 'suppress', features: ['Rows'] });
  near((await sizes(true)).volume, alone.volume, 0.01, 'suppressed');
  await use('change_features', { action: 'unsuppress', features: ['Rows'] });
  near((await sizes()).volume, drawn.volume, 1e-6, 'back again');

  // Exports have all of it.
  await use('export', { format: 'step', name: 'whole' }).then((t) => assert.match(t, /http/));
  const { content } = JSON.parse(JSON.stringify({ content: await use('export', { format: 'dxf', what: 'face', of: (await use('find_geometry', { kind: 'face', part: 'Part 1', direction: '+z', most: '+z' })).split(' — ')[0] }) }));
  const dxf = await (await fetch(/https?:\/\/\S+/.exec(content)[0].replace(/^https?:\/\/[^/]+/, s.base))).text();
  assert.equal(dxf.split(/\r?\nCIRCLE\r?\n/).length - 1, 28);
});

test('copies of the part have them too', async () => {
  const mirror = (plane, op) => ({ type: 'mirror', options: { type: 'part', ...(op && { op }) }, selections: { seeds: 'part:Part 1', plane } });
  const ways = [
    { type: 'transform', options: { type: 'xyz', x: 150, copy: true }, selections: { seeds: 'part:Part 1' } },
    { type: 'linear pattern', options: { type: 'part', dist: 200, n: 3 }, selections: { seeds: 'part:Part 1', dir: 'Right' } },
    mirror('Right'),
    // Across one of its own sides the halves share most of their faces.
    mirror({ kind: 'face', part: 'Part 1', direction: '-x', most: '-x' }, 'add'),
  ];
  await use('create_document', { name: 'Copies' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', from: [10, 5], to: [130, 85] }, { op: 'circle', center: [20, 15], diameter: 6 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 8 }, selections: { profiles: ['region:Base@60,20', 'region:Base@20,15'] } });
  await use('add_feature', { type: 'extrude', name: 'Hole', options: { depth: 3, op: 'remove', flip: false }, selections: { profiles: 'region:Base@20,15' } });
  // One that was there before gets none.
  await use('add_feature', { ...ways[0], name: 'Before', options: { ...ways[0].options, x: 0, y: 300 } });
  const hole = Math.PI * 9 * 3;
  await use('add_feature', { type: 'linear pattern', name: 'Rows', options: { type: 'feature', dist: 10, n: 6, second: true, dist2: 12, n2: 5, flip2: true, simple: true, skip: true, skipped: '7, 12' }, selections: { features: 'feature:Hole', dir: 'Right', dir2: 'Front' } });
  await agrees('Rows', hole, 27);
  for (const [i, way] of ways.entries()) {
    await use('add_feature', { ...way, name: 'Again' });
    await agrees('Rows', hole, 27 * (i === 1 ? 3 : 2));
    assert.doesNotMatch(await use('get_overview'), /ERROR/);
    await use('change_features', { action: 'delete', features: ['Again'] });
  }
});

test('to both sides, and faces that were picked', async () => {
  await use('create_document', { name: 'Both' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', from: 'origin', to: [120, 80] }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 8 }, selections: { profiles: 'region:Base@20,20' } });
  const top = { kind: 'face', part: 'Part 1', direction: '+z', most: '+z' };
  await use('create_sketch', { on: top, name: 'Square', steps: [{ op: 'rectangle', from: [55, 40], to: [60, 47] }] });
  await use('add_feature', { type: 'extrude', name: 'Boss', options: { depth: 5, op: 'add' }, selections: { profiles: 'region:Square@57,42' } });
  await use('add_feature', { type: 'linear pattern', name: 'Middle', options: { type: 'feature', dist: 12, n: 4, centered: true, flip: true, simple: true }, selections: { features: 'feature:Boss', dir: 'Right' } });
  await agrees('Middle', 5 * 7 * 5, 3);
});

test('round an axis, on one face and on several', async () => {
  await use('create_document', { name: 'Round' });
  await use('create_sketch', { on: 'Top', name: 'Disc', steps: [{ op: 'polygon', center: 'origin', sides: 6, radius: 40 }] });
  await use('add_feature', { type: 'extrude', name: 'Body', options: { depth: 20 }, selections: { profiles: 'region:Disc@1,1' } });
  await use('create_sketch', { on: 'Top', name: 'Center', steps: [{ op: 'circle', center: 'origin', diameter: 8 }] });
  await use('add_feature', { type: 'extrude', name: 'Bore', options: { depth: 30, op: 'remove', flip: false }, selections: { profiles: 'region:Center@1,1' } });
  await use('create_sketch', { on: 'Top', name: 'Off', steps: [{ op: 'circle', center: [22, 3], diameter: 5 }] });
  await use('add_feature', { type: 'extrude', name: 'Pin', options: { depth: 12, op: 'remove', flip: false }, selections: { profiles: 'region:Off@22,3' } });
  const axis = { kind: 'face', part: 'Part 1', shape: 'cylinder', near: [0, 0, 10] };
  const one = Math.PI * 6.25 * 12;
  await use('add_feature', { type: 'circular pattern', name: 'Ring', options: { type: 'feature', n: 7, simple: true }, selections: { features: 'feature:Pin', axis } });
  await agrees('Ring', one, 6);
  await use('edit_feature', { feature: 'Ring', options: { angle: 130, n: 4 } });
  await agrees('Ring', one, 3);
  await use('edit_feature', { feature: 'Ring', options: { flip: true } });
  await agrees('Ring', one, 3);
  await use('edit_feature', { feature: 'Ring', options: { flip: false, centered: true, equal: false, angle: 40 } });
  await agrees('Ring', one, 3);

  // Moved and turned later on, the part takes them along.
  const lines = (await use('find_geometry', { kind: 'edge', part: 'Part 1', shape: 'line' })).split('\n').map((l) => l.split(' — ')[0]);
  const [topEdge, sideEdge] = [lines.find((l) => /:side:[^|]*[|].*:top/.test(l)), lines.find((l) => /:side:.*[|].*:side:/.test(l))];
  const spin = (name, axis, angle) => use('add_feature', { type: 'transform', name, options: { type: 'rotate', angle }, selections: { seeds: 'part:Part 1', axis } });
  await use('add_feature', { type: 'transform', name: 'Aside', options: { type: 'xyz', x: 9, y: -4, z: 2.5 }, selections: { seeds: 'part:Part 1' } });
  await agrees('Ring', one, 3);
  await spin('Turned', sideEdge, 90);
  await agrees('Ring', one, 3);
  await spin('Tilted', topEdge, 37);
  await agrees('Ring', one, 3);
  await use('add_feature', { type: 'linear pattern', name: 'Row', options: { type: 'feature', dist: 0.5, n: 2, simple: true }, selections: { features: 'feature:Pin', dir: 'Right' } }).then(() => assert.fail('overlaps'), (e) => assert.match(e.message, /overlap|whole hole/));
  // Where a later change leaves no place for them, the pattern says so.
  assert.doesNotMatch(await use('get_overview'), /ERROR/);
  const rim = (await use('find_geometry', { kind: 'edge', part: 'Part 1' })).split('\n').find((l) => /by Pin/.test(l)).split(' — ')[0];
  await use('add_feature', { type: 'fillet', name: 'Soft', options: { radius: 0.5 }, selections: { edges: rim } });
  assert.match(await use('get_overview'), /Ring — .*ERROR: .*Turn off Simplified/);
  await use('undo');
  assert.doesNotMatch(await use('get_overview'), /ERROR/);
});

test('through a face on every side of a part', async () => {
  await use('create_document', { name: 'Nut' });
  await use('create_sketch', { on: 'Top', name: 'Hexagon', steps: [{ op: 'polygon', center: 'origin', sides: 6, radius: 40 }, { op: 'circle', center: 'origin', diameter: 8 }] });
  await use('add_feature', { type: 'extrude', name: 'Body', options: { depth: 20 }, selections: { profiles: 'region:Hexagon@20,1' } });
  const side = (await use('find_geometry', { kind: 'face', part: 'Part 1', shape: 'plane' })).split('\n').find((l) => !/facing \(?0, 0,/.test(l)).split(' — ')[0];
  await use('create_sketch', { on: side, name: 'Dimple', steps: [{ op: 'circle', center: [0, 10], diameter: 4 }] });
  const region = /region:Dimple@[-\d.,]+/.exec(await use('find_geometry', { sketch: 'Dimple', kind: 'region' }))[0];
  await use('add_feature', { type: 'extrude', name: 'Pocket', options: { depth: 3, op: 'remove' }, selections: { profiles: region } });
  const faces = (await use('find_geometry', { kind: 'face', part: 'Part 1' })).split('\n').filter((l) => /by Pocket/.test(l)).map((l) => l.split(' — ')[0]);
  await use('add_feature', { type: 'circular pattern', name: 'Around', options: { type: 'face', n: 6, simple: true }, selections: { faces, axis: { kind: 'face', part: 'Part 1', shape: 'cylinder', near: [0, 0, 10] } } });
  await agrees('Around', Math.PI * 4 * 3, 5);
});

test('fills a face, and gives drawings, assemblies and other studios all of it', async () => {
  await use('create_document', { name: 'Sieve' });
  await use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 100, height: 60 }, { op: 'circle', center: 'origin', diameter: 8 }] });
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: 10 }, selections: { profiles: 'region:Base@20,0' } });
  await use('add_feature', { type: 'fillPattern', name: 'Sieve', options: { dist: 10, simple: true }, selections: { faces: { part: 'Part 1', shape: 'cylinder' }, target: { part: 'Part 1', direction: '+z' } } });
  const holes = ({ volume }) => Math.round((60000 - volume) / (Math.PI * 160) * 10) / 10;
  assert.equal(Math.round(holes(await sizes())), 43);
  await agrees('Sieve', Math.PI * 160, 42);
  await use('tabs', { action: 'create', type: 'assembly', name: 'All' });
  await use('edit_assembly', { steps: [{ do: 'insert', from: 'Part Studio 1' }] });
  assert.equal(holes(await sizes(true)), 43);
  // A change of the pattern gets there too.
  await use('tabs', { action: 'open', tab: 'Part Studio 1' });
  await use('edit_feature', { feature: 'Sieve', options: { dist: 15 } });
  await use('tabs', { action: 'open', tab: 'All' });
  assert.equal(holes(await sizes(true)), 17);
  await use('tabs', { action: 'create', type: 'part-studio', name: 'Second' });
  await use('add_feature', { type: 'derived', name: 'Taken', options: { studio: 'Part Studio 1' } });
  assert.equal(holes(await sizes(true)), 17);
  await use('create_drawing', { of: 'Part Studio 1' });
  assert.match(await use('get_overview'), /view/i);
});
