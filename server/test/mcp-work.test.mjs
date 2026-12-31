/** What the tools for AI assistants promise, and what they tell of the model. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open } from '../bench/mcp.mjs';

let s;
/** Works in the document that was made last, unless another one is given. */
let use;
before(async () => {
  s = await open();
  use = (await s.chat()).use;
});
after(() => s.stop());

test('keeps apart chats that do not tell which one they are', async () => {
  const [one, two] = ['One', 'Two'];
  const id = {};
  for (const name of [one, two]) id[name] = /Document id: ([\w-]+)/.exec(await use('create_document', { name }))[1];
  await assert.rejects(use('get_overview', { document: '' }), /Give the document/);
  await use('variables', { document: one, set: [{ name: 'a', value: 1 }] });
  assert.match(String(await use('get_overview', { document: id[one] })), /^One — [^]*#a = 1 mm/);
  assert.doesNotMatch(String(await use('get_overview', { document: two })), /#a/);
});

test('variables are written with # everywhere', async () => {
  await use('create_document', { name: 'Signs' });
  await use('variables', { set: [{ name: 'wall', value: 4 }, { name: 'depth', value: '#wall * 2 + 1 mm' }, { name: 'tilt', value: '30 deg' }] });
  assert.match(String(await use('variables')), /#depth = wall \* 2 \+ 1 mm \(9 mm\)/);
  await assert.rejects(use('variables', { set: [{ name: 'x', value: '#nothing * 2' }] }), /no variable “nothing” in this tab\. It has: wall, depth, tilt/);
});

test('the overview has the sizes of features, sketches and joints', async () => {
  await use('create_document', { name: 'Sizes' });
  await use('variables', { set: [{ name: 'high', value: 6 }] });
  await use('add_feature', { type: 'plane', name: 'Lifted', options: { dist: 10 }, selections: { base: 'Top' } });
  const made = String(await use('create_sketch', { on: 'Lifted', name: 'Base', steps: [{ op: 'rectangle', id: 'r', center: 'origin', width: 40, height: 20 }, { op: 'circle', center: [40, 0], diameter: 9 }] }));
  assert.match(made, /point:Base\//);
  await use('add_feature', { type: 'extrude', name: 'Plate', options: { depth: '#high' }, selections: { profiles: 'Base' } });
  const text = String(await use('get_overview'));
  assert.match(text, /Base — sketch on plane:Lifted[^\n]*= 40 mm/);
  assert.match(text, /Plate — extrude \| [^\n]*depth: (#?high)/);
  // The box of a round part is as large as the part, not as what is drawn of it.
  assert.match(text, /box \(35\.5, -4\.5, 10\) to \(44\.5, 4\.5, 16\)/);
  // A name given in the dialog of a feature is carried to what is built on it.
  await use('edit_feature', { feature: 'Lifted', name: 'Raised' });
  assert.match(String(await use('get_overview')), /Base — sketch on plane:Raised/);
  await use('undo');
  assert.match(String(await use('get_overview')), /Base — sketch on plane:Lifted/);
  // What was edited is told with its new settings.
  assert.match(String(await use('edit_feature', { feature: 'Plate', options: { depth: 7 } })), /Now: Plate — extrude \| [^\n]*depth: 7/);
  assert.match(String(await use('find_geometry', { kind: 'edge', shape: 'circle', most: '+z' })), /circle, radius 4\.5, axis \(0, 0, 1\), length 28\.274, center \(40, 0, 17\)/);
  assert.match(String(await use('find_geometry', { surface: 'cylinder' })), /axis goes through \(40, 0, 13\.5\)/);
});

test('sketches take the names the steps promise, and no arc without a center', async () => {
  await use('create_document', { name: 'Names' });
  const sides = String(await use('create_sketch', { on: 'Top', name: 'R', steps: [{ op: 'rectangle', id: 'r', corner: [10, 20], width: 40, height: 20 }, { op: 'dimension', items: ['origin', 'r[1].start'], orientation: 'horizontal', value: 10 }, { op: 'dimension', items: ['origin', 'r.bottom_left'], orientation: 'vertical', value: 20 }] }));
  assert.match(sides, /^R — fully defined/);
  await assert.rejects(use('create_sketch', { on: 'Top', steps: [{ op: 'arc', start: [10, 0], end: [0, 12], center: [0, 0] }] }), /start is 10 mm from the center and end 12 mm/);
  const point = /(p\d+)/.exec(sides)[1];
  await assert.rejects(use('measure', { items: [`${point}`] }), new RegExp(`point:R/${point}`));
});

test('parts come into an assembly as one or each by itself, and a joint is followed on its way', async () => {
  await use('create_document', { name: 'Row' });
  await use('create_sketch', { on: 'Top', name: 'A', steps: [{ op: 'rectangle', corner: [0, 0], width: 20, height: 10 }, { op: 'rectangle', corner: [60, 0], width: 5, height: 10 }, { op: 'rectangle', corner: [22, 2], width: 6, height: 6 }] });
  await use('add_feature', { type: 'extrude', options: { depth: 5 }, selections: { profiles: 'A' } });
  await use('tabs', { action: 'create', type: 'assembly' });
  assert.equal(String(await use('edit_assembly', { steps: [{ do: 'insert', from: 'Part Studio 1' }] })).match(/New: #/g).length, 1);
  await use('undo');
  const parts = String(await use('edit_assembly', { steps: [{ do: 'insert', from: 'Part Studio 1', separate: true }] }));
  assert.equal(parts.match(/New: #/g).length, 3);
  for (const box of ['(0, 0, 0) to (20, 10, 5)', '(60, 0, 0) to (65, 10, 5)', '(22, 2, 0) to (28, 8, 5)']) assert.ok(parts.includes(box), box);
  const face = (part, direction) => ({ kind: 'face', part, direction });
  await use('add_feature', { type: 'joint', name: 'Fast', options: { offset: 40 }, selections: { a: face('Part 1', '+x'), b: face('Part 2', '-x') } });
  await use('add_feature', { type: 'joint', name: 'Slide', options: { type: 'slider', offset: 2 }, selections: { a: face('Part 1', '+x'), b: face('Part 3', '-x') } });
  assert.match(String(await use('interference', { joint: 'Slide', from: 0, to: 60 })), /at (31\.99|32) mm Part 3:1 meets Part 2:1/);
  assert.match(String(await use('interference', { joint: 'Slide', from: 0, to: 30 })), /nothing runs into anything/);
  await assert.rejects(use('interference', { joint: 'Slide' }), /Give from and to/);
  assert.match(String(await use('get_overview')), /Slide — slider, [^\n]*now at distance 0 mm, offset 2 mm/);
  // A name of one's own stays, one that was given by itself goes by the type.
  await use('edit_feature', { feature: 'Slide', options: { type: 'cylindrical' } });
  assert.match(String(await use('get_overview')), /Slide — cylindrical/);
  await use('undo', { steps: 4 });
  assert.doesNotMatch(String(await use('get_overview')), /Part 1:1/);
});

test('tells of pieces that hang on to nothing, but not of hollows', async () => {
  await use('create_document', { name: 'Pieces' });
  await use('create_sketch', { on: 'Top', name: 'Block', steps: [{ op: 'rectangle', center: 'origin', width: 40, height: 40 }] });
  await use('add_feature', { type: 'extrude', name: 'Block', options: { depth: 40 }, selections: { profiles: 'Block' } });
  await use('add_feature', { type: 'shell', name: 'Hollow', options: { hollow: true, thick: 3 }, selections: { seeds: 'Part 1' } });
  assert.doesNotMatch(String(await use('get_overview')), /PIECES/);
  await use('create_sketch', { on: 'Top', name: 'Far', steps: [{ op: 'rectangle', corner: [60, 0], width: 10, height: 10 }] });
  await use('add_feature', { type: 'extrude', name: 'Lost', options: { op: 'add', depth: 5 }, selections: { profiles: 'Far', scope: 'Part 1' } });
  assert.match(String(await use('get_overview')), /part:Part 1 — in 2 SEPARATE PIECES/);
  await use('change_parts', { parts: ['Part 1'], material: 'Pine', density: 0.5 });
  assert.match(String(await use('mass_properties')), /mass [\d.]+ g/);
  await assert.rejects(use('change_parts', { parts: ['Part 1'], material: 'Balsa' }), /There is no material “Balsa”[^]*density/);
});
