import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { readZip } from '../src/scfile.mjs';
import { findEngine } from '../src/engine.mjs';
import { SolidCraftBridge } from '../src/solidcraft-bridge.mjs';
import { startServer } from './run.mjs';

let s;
before(async () => (s = await startServer()));
after(() => s?.stop());

const volume = (state) => state.bodies.reduce((v, b) => v + b.volumeMm3, 0);
const near = (a, b, tolerance = 1e-3) => assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} is not ${b}`);

async function plate(width = 40) {
  await s.run('sketch.create', { plane: 'XY' });
  await s.run('sketch.rectangle.two_point', { p0: [0, 0], p1: [width, 20] });
  await s.run('sketch.finish');
  return s.feature('solid.extrude', { distance: '5 mm', operation: 'new' }, { name: 'Extrude 1' });
}

test('models, edits and undoes', async () => {
  await s.create('Bracket');
  const made = await plate();
  near(volume(made.state), 40 * 20 * 5);
  const hole = await s.feature('solid.hole', { position: [10, 10, 5], diameter: '4 mm' }, { name: 'Hole 1' });
  near(volume(hole.state), 4000 - Math.PI * 4 * 5);
  const round = await s.feature('solid.fillet', { edges: [[0, 0, 2.5]], radius: '3 mm' }, { name: 'Fillet 1' });
  assert.ok(volume(round.state) < volume(hole.state));
  await s.run('edit.undo');
  near(volume(await s.state()), volume(hole.state), 1e-9);
  await s.run('edit.redo');
  near(volume(await s.state()), volume(round.state), 1e-9);
  // The dialog goes along with the model.
  const id = hole.result.feature;
  const shown = async () => (await s.post('/api/feature/inspect', { feature: id })).ui?.values.diameter;
  const drill = (diameter) => s.feature('solid.hole', { position: [10, 10, 5], diameter }, { name: 'Hole 1', editing: id, ui: { kind: 'hole', values: { diameter }, sels: {} } });
  await drill('5 mm');
  await drill('6 mm');
  assert.equal(await shown(), '6 mm');
  await s.run('edit.undo');
  assert.equal(await shown(), '5 mm');
  await s.run('edit.redo');
  assert.equal(await shown(), '6 mm');
});

test('previews without changing the document', async () => {
  const was = await s.state();
  const p = await s.post('/api/preview', { command: 'solid.box', params: { length: 10, width: 10, height: 10, corner: [100, 0, 0], operation: 'new' } });
  assert.ok(p);
  near(volume(await s.state()), volume(was), 1e-9);
});

test('a refused feature leaves the part alone', async () => {
  const was = volume(await s.state());
  await assert.rejects(s.feature('solid.fillet', { edges: [[20, 0, 5]], radius: '500 mm' }));
  near(volume(await s.state()), was, 1e-9);
});

test('tabs keep their own parts', async () => {
  const first = await s.state();
  await s.post('/api/tabs/create', { type: 'part-studio' });
  await s.feature('solid.cylinder', { diameter: 10, height: 10, operation: 'new' }, { name: 'Cylinder' });
  near(volume(await s.state()), Math.PI * 25 * 10);
  await s.post('/api/tabs/switch', { id: first.activeTabId });
  near(volume(await s.state()), volume(first), 1e-9);
  assert.equal((await s.state()).tabs.length, 2);
});

test('assemblies and drawings', async () => {
  const part = (await s.state()).tabs[0];
  const a = await s.post('/api/tabs/create', { type: 'assembly', name: 'Assembly 1' });
  assert.equal(a.state.tabs.find((t) => t.id === a.state.activeTabId).type, 'assembly');
  const put = await s.post('/api/assembly/insert', { studio: part.key });
  assert.equal(put.state.assembly.instances.length, 1);
  assert.equal((await s.post('/api/assembly/insert', { occurrence: put.state.assembly.instances[0].id })).state.assembly.instances.length, 2);
  const d = await s.post('/api/drawing/create', { source: part.key });
  assert.ok(d.state.drawing);
});

test('saves, opens and exports', async () => {
  const file = path.join(s.projects, 'Bracket.sc');
  const tabs = (await s.state()).tabs.map((t) => t.name);
  await s.post('/api/tabs/switch', { id: (await s.state()).tabs[0].id });
  const was = volume(await s.state());
  const bracket = (await s.list()).docs[0].id;
  await s.post('/api/library/close', { ids: [bracket] });
  assert.ok(fs.existsSync(file));
  await s.create('Other');
  assert.equal((await s.state()).bodies.length, 0);
  s.turn(bracket);
  // It opens at the tab that was changed last.
  const back = (await s.post('/api/tabs/switch', { id: (await s.state()).tabs[0].id })).state;
  near(volume(back), was, 1e-9);
  assert.deepEqual(back.tabs.map((t) => t.name), tabs);
  await s.post('/api/file/export', { format: 'step', name: 'Bracket', bodies: [], folder: s.projects, quality: 'medium', unit: 'mm' });
  assert.ok(fs.existsSync(path.join(s.projects, 'Bracket.step')));
});

test('the history brings an earlier state back', async () => {
  const was = volume(await s.state());
  await new Promise((r) => setTimeout(r, process.env.CI ? 5000 : 1500));
  const before = (await s.get('/api/history')).entries.at(-1).id;
  await s.feature('solid.box', { length: 5, width: 5, height: 5, corner: [200, 0, 0], operation: 'new' }, { name: 'Box' });
  near(volume(await s.state()), was + 125, 1e-6);
  await new Promise((r) => setTimeout(r, process.env.CI ? 5000 : 1500));
  const back = await s.post('/api/history/restore', { id: before });
  near(volume(back.state), was, 1e-6);
});

test('refuses damaged files and keeps what is open', async () => {
  const was = await s.state();
  await assert.rejects(s.bring('Damaged.sc', 'this is no design'), /not a SolidCraft file/);
  await assert.rejects(s.bring('Damaged.step', 'this is no design'), /could not be read/);
  assert.ok(!(await s.list()).docs.some((d) => d.name.startsWith('Damaged')));
  const now = await s.state();
  assert.equal(now.doc.name, was.doc.name);
  near(volume(now), volume(was), 1e-9);
});

test('opens STEP files as new documents', async () => {
  await s.bring('Bracket.step', fs.readFileSync(path.join(s.projects, 'Bracket.step')));
  const state = await s.state();
  assert.ok(state.bodies.length >= 1);
  assert.equal(state.doc.name, 'Bracket (2)');
});

test('faces get colors of their own', async () => {
  await s.create('Faces');
  await s.run('solid.box', { length: 10, width: 10, height: 10, name: 'Box' });
  const look = async () => { const t = await s.state(); const [b] = t.bodies; return { ...(typeof b.shape === 'number' ? t.shapes[b.shape] : b.shape), ...b }; };
  const { name: body, faces } = await look();
  const paint = (list, color, gesture) => s.post('/api/appearance', { faces: list.map((f) => ({ body, name: f.name, point: f.point })), color, gesture });
  await paint(faces.slice(0, 2), '#00ff00');
  assert.deepEqual((await look()).faceColors, { [faces[0].index]: '#00ff00', [faces[1].index]: '#00ff00' });
  await paint(faces.slice(0, 1), null, 'edit');
  await paint(faces.slice(1, 2), '#0000ff', 'edit');
  assert.deepEqual((await look()).faceColors, { [faces[1].index]: '#0000ff' });
  await s.run('edit.undo');
  assert.deepEqual(Object.values((await look()).faceColors), ['#00ff00', '#00ff00']);
});

test('sizes of features differ between configurations', async () => {
  await s.create('Sizes');
  const box = (height, editing = null) => s.feature('solid.box', { length: 10, width: 10, height, corner: [0, 0, 0], operation: 'new' }, { name: 'Box', ui: { kind: 'extrude', values: { depth: height }, sels: {} }, editing });
  await box('7 mm');
  const item = async () => (await s.state()).timeline.find((t) => t.name === 'Box');
  const { id, inputs } = await item();
  const { param } = inputs.find((x) => x.expression === '7 mm');
  const key = `param:${param}`;
  const now = async () => { const t = await s.state(); return [t.configs.active, ...t.configs.rows.map((r) => r.values[key]), t.timeline.find((x) => x.id === id).ui.values.depth, Math.round(t.bodies[0].volumeMm3)]; };
  await s.post('/api/meta', { configured: { [param]: { feature: id, key: 'depth', label: 'Depth' } } });
  await s.run('config.configure', { params: [param] });
  const [column] = (await s.state()).configs.columns;
  assert.deepEqual([column.label, column.size, column.of], ['Box Depth', 'Depth', id]);
  const first = (await s.state()).configs.active;
  await s.run('config.row', { name: 'Tall', values: { [key]: '30 mm' } });
  assert.deepEqual(await now(), [first, '7 mm', '30 mm', '7 mm', 700]);
  // The dialog says what the configuration on screen has.
  await s.run('config.activate', { row: 'Tall' });
  assert.deepEqual(await now(), ['Tall', '7 mm', '30 mm', '30 mm', 3000]);
  // What is changed there belongs to that configuration.
  await box('40 mm', id);
  assert.deepEqual(await now(), ['Tall', '7 mm', '40 mm', '40 mm', 4000]);
  await s.run('edit.undo');
  assert.deepEqual(await now(), ['Tall', '7 mm', '30 mm', '30 mm', 3000]);
  await s.run('config.activate', { row: first });
  assert.deepEqual(await now(), [first, '7 mm', '30 mm', '7 mm', 700]);
  await s.run('timeline.delete', { features: [id] });
  assert.deepEqual((await s.state()).configs.columns, []);
  await s.run('edit.undo');
  assert.equal((await s.state()).configs.columns.length, 1);
});

test('variables have a type and an order', async () => {
  await s.create('Variables');
  const set = (x) => s.post('/api/parameters', x);
  await set({ action: 'add', name: 'n', expression: '3', unit: '' });
  await set({ action: 'add', name: 'w', expression: '5 mm' });
  const list = async () => (await s.state()).params.map((p) => [p.name, p.expression, p.unit ?? '']);
  assert.deepEqual(await list(), [['n', '3', ''], ['w', '5 mm', 'mm']]);
  await set({ action: 'move', name: 'w', before: 'n' });
  await set({ action: 'change', name: 'n', expression: '3 deg', unit: 'deg' });
  assert.deepEqual(await list(), [['w', '5 mm', 'mm'], ['n', '3 deg', 'deg']]);
});

test('colors belong to the design', async () => {
  await s.create('Colored');
  await s.run('solid.box', { length: 10, width: 10, height: 10, name: 'Box' });
  const [part] = (await s.state()).bodies.map((b) => b.name);
  const look = async () => { const b = (await s.state()).bodies.find((b) => b.name === part); return [b.color, b.opacity, b.faceColors]; };
  await s.post('/api/appearance', { bodies: [part], color: '#ff8800', opacity: 0.5 });
  assert.deepEqual(await look(), ['#ff8800', 0.5, undefined]);
  const file = path.join(s.projects, 'Colored.sc');
  await s.post('/api/file/save');
  assert.deepEqual(JSON.parse(readZip(file).get('document.json')().toString()).appearances.bodies[part].color, [255, 136, 0]);
  await s.run('appearance.assign', { body: part, faces: [[5, 5, 10]], color: '#00ff00' });
  assert.deepEqual(Object.values((await look())[2]), ['#00ff00']);
  await s.run('edit.undo');
  await s.post('/api/appearance', { bodies: [part] });
  assert.deepEqual(await look(), [null, 1, undefined]);
  await s.run('edit.undo');
  assert.deepEqual(await look(), ['#ff8800', 0.5, undefined]);
  await s.run('edit.undo');
  assert.deepEqual(await look(), [null, 1, undefined]);
});

test('a document that SolidCraft saved keeps its tabs and dialogs', async () => {
  const two = await s.create('Two');
  await s.feature('solid.box', { length: 10, width: 10, height: 10 }, { name: 'Base', ui: { values: { note: 1 }, picks: {} } });
  await s.post('/api/tabs/create', { name: 'Second' });
  await s.feature('solid.box', { length: 5, width: 5, height: 5 }, { name: 'Small', ui: { values: { note: 2 }, picks: {} } });
  await s.feature('solid.box', { length: 6, width: 6, height: 6, corner: [30, 0, 0], operation: 'new' }, { name: 'Other', ui: { values: { note: 3 }, picks: {} } });
  const file = path.join(s.projects, 'Two.sc');
  await s.post('/api/library/close', { ids: [two] });
  const away = new SolidCraftBridge(findEngine(), [s.dir]);
  await away.start();
  await away.execute('doc.open', { path: file });
  await away.execute('timeline.edit', { feature: 'Other', set: { height: '9' } });
  await away.execute('file.save_as', { path: file, overwrite: true });
  await away.close();
  assert.equal(readZip(file).has('solidshape.json'), false);
  const state = await s.state();
  assert.deepEqual(state.tabs.map((t) => t.name), ['Part Studio 1', 'Second']);
  const ui = Object.fromEntries(state.timeline.map((t) => [t.name, t.ui?.values?.note]));
  assert.equal(ui.Small, 2);
  assert.equal(ui.Other, undefined);
  near(volume(state), 125 + 6 * 6 * 9);
  const first = (await s.post('/api/tabs/switch', { id: state.tabs[0].id })).state;
  near(volume(first), 1000);
  assert.equal(first.timeline.find((t) => t.name === 'Base').ui?.values?.note, 1);
});

test('a sketch opened and cancelled as it was leaves nothing to undo', async () => {
  await s.create('Untouched');
  const { state } = await plate();
  const { id: sketch } = state.timeline.find((t) => /sketch/i.test(t.type));
  await s.run('sketch.edit', { sketch });
  const left = await s.run('sketch.cancel');
  assert.equal(left.result.unchanged, true);
  assert.equal(left.state.activeSketch, null);
  assert.equal(left.state.doc.undo, state.doc.undo);
  await s.run('sketch.edit', { sketch });
  assert.equal((await s.run('sketch.finish')).result.unchanged, true);
  await s.run('sketch.edit', { sketch });
  await s.run('sketch.circle.center', { center: [10, 10], radius: 3 });
  const undone = await s.run('sketch.cancel');
  assert.equal(undone.result.unchanged, undefined);
  await s.run('sketch.edit', { sketch });
  await s.run('sketch.circle.center', { center: [10, 10], radius: 3 });
  assert.equal((await s.run('sketch.finish')).result.unchanged, undefined);
  await s.run('edit.undo');
  near(volume(undone.state), 4000);
});

test('undo with nothing left to undo keeps what can be redone', async () => {
  await s.create('Too far');
  // Both ways wait for the history to note each state, as it does while someone works.
  const rest = (ms = 1500) => new Promise((r) => setTimeout(r, ms));
  for (const i of [1, 2, 3]) {
    await s.run('solid.box', { length: 10, width: 10, height: 10, corner: [20 * i, 0, 0], operation: 'new' });
    await rest();
  }
  await Promise.all([1, 2, 3].map(() => s.run('edit.undo')));
  assert.equal((await s.state()).doc.canUndo, false);
  for (let i = 0; i < 2; i++) await assert.rejects(s.run('edit.undo'), /Nothing to undo/);
  for (let i = 0; i < 3; i++) await s.run('edit.redo');
  near(volume(await s.state()), 3000);
  await assert.rejects(s.run('edit.redo'), /Nothing to redo/);
  near(volume(await s.state()), 3000);
});

test('a click with several steps is redone at once after another was undone', async () => {
  await s.create('Replaced');
  await s.run('sketch.create', { plane: 'XY' });
  const circle = (x, gesture) => s.post('/api/execute', { command: 'sketch.circle.center', params: { center: [x, 0], radius: 3 }, gesture });
  const count = (state) => state.activeSketchDetail.curves.length;
  await circle(0, 'alone');
  assert.equal(count((await s.run('edit.undo')).state), 0);
  for (const x of [0, 10, 20]) await circle(x, 'together');
  assert.equal(count((await s.run('edit.undo')).state), 0);
  assert.equal(count((await s.run('edit.redo')).state), 3);
});

test('limits on a drawing go along with the size', async () => {
  await s.create('Limits');
  await plate();
  const part = (await s.state()).tabs[0];
  const { state } = await s.post('/api/drawing/create', { source: part.key, template: 'iso-a3-part', projection: 'third', views: true, dimensions: true });
  const drawing = state.tabs.find((t) => t.type === 'drawing');
  const sheet = state.drawing.sheet;
  const dimension = (await s.run('drawing.scene', { sheet })).result.dimensions[0].dimension;
  const look = async () => (await s.run('drawing.dimension.inspect', { dimension })).result;
  assert.equal((await look()).value, 5);
  await s.run('drawing.dimension.edit', { dimension, set: { tolerance: { upper: 5.2, lower: 4.9 } } });
  for (const [size, upper, lower] of [[8, 8.2, 7.9], [6.5, 6.7, 6.4]]) {
    await s.post('/api/tabs/switch', { id: part.id });
    const { result } = await s.run('parameters.list');
    await s.run('parameters.change', { name: result.parameters.find((p) => p.input === 'Distance').name, expression: `${size} mm` });
    await s.post('/api/tabs/switch', { id: drawing.id });
    const now = await look();
    assert.equal(now.value, size);
    assert.deepEqual([now.record.tolerance.upper, now.record.tolerance.lower], [upper, lower]);
  }
});

test('a feature on a face takes its hidden sketch along', async () => {
  await s.create('Outline');
  await plate();
  const names = (state) => state.timeline.map((t) => (t.auto ? '*' : t.name));
  const cut = (distance, more) => s.feature('solid.extrude', { faces: [[10, 10, 5]], distance, operation: 'join' }, { name: 'Extrude 2', ...more });
  const { result, state } = await cut('10 mm');
  assert.deepEqual(names(state).slice(2), ['*', 'Extrude 2']);
  const changed = await cut('12 mm', { editing: result.feature });
  assert.deepEqual(names(changed.state), names(state));
  near(volume(changed.state), 40 * 20 * 17);
  assert.deepEqual(names((await s.run('edit.undo')).state), names(state));
  assert.equal((await s.run('timeline.delete', { features: [result.feature] })).state.timeline.length, 2);
  // The same where a hidden step is what stands on the face.
  const joined = (distance, more) =>
    s.feature('solid.combine', { target: 'Part 1', tools: ['Block'], operation: 'join' }, { name: 'Extrude 3', before: [{ command: 'solid.extrude', params: { faces: [[10, 10, 5]], distance, operation: 'new_body', body_name: 'Block' } }], ...more });
  const made = await joined('10 mm');
  assert.deepEqual(names(made.state).slice(2), ['*', '*', 'Extrude 3']);
  const again = await joined('12 mm', { editing: made.result.feature });
  assert.deepEqual(names(again.state), names(made.state));
  assert.equal((await s.run('timeline.delete', { features: [made.result.feature] })).state.timeline.length, 2);
});

test('what goes wrong in a hidden step shows on its feature', async () => {
  await s.create('Hidden step');
  await plate();
  const { state } = await s.run('solid.box', { length: 10, width: 10, height: 10, corner: [100, 0, 0], operation: 'new' });
  const before = [
    { command: 'surface.offset', params: { faces: [[10, 10, 5]], body: 'Part 1', distance: 0, body_name: 'Skin' } },
    { command: 'surface.thicken', params: { bodies: ['Skin'], thickness: '2 mm', operation: 'join', targets: ['Part 1', state.bodies[1].name] } },
  ];
  await s.feature('solid.remove', { bodies: ['Skin'] }, { name: 'Thicken 1', before });
  const off = await s.run('timeline.suppress', { features: [state.timeline.at(-1).id], suppressed: true });
  assert.match(off.state.timeline.find((t) => t.name === 'Thicken 1').error, /unknown body/);
});

test('the rollback bar stays where it is while an earlier feature is changed', async () => {
  await s.create('Bar');
  await plate();
  const block = (distance, more) =>
    s.feature('solid.combine', { target: 'Part 1', tools: ['Block'], operation: 'join' }, { name: 'Extrude 3', before: [{ command: 'solid.extrude', params: { faces: [[10, 10, 5]], distance, operation: 'new_body', body_name: 'Block' } }], ...more });
  const made = await block('10 mm');
  const flat = await s.feature('solid.combine', { target: 'Part 1', tools: ['Slab'], operation: 'join' }, { name: 'Two steps', before: [{ command: 'solid.box', params: { length: 5, width: 5, height: 5, corner: [40, 0, 0], operation: 'new', body_name: 'Slab' } }] });
  await s.run('solid.box', { length: 10, width: 10, height: 10, corner: [100, 0, 0], operation: 'new' });
  await s.run('timeline.roll_to', { position: flat.state.timeline.length });
  const rolled = (state) => state.timeline.map((t) => Boolean(t.rolled_back));
  const was = rolled(await s.state());
  assert.deepEqual(was.slice(-2), [false, true]);
  const again = await block('12 mm', { editing: made.result.feature });
  assert.deepEqual(rolled(again.state), was);
  near(volume(again.state), 40 * 20 * 17 + 125);
  // One that is made in another way has other steps.
  const other = await s.feature('solid.box', { length: 40, width: 20, height: 12, corner: [0, 0, 5], operation: 'join' }, { name: 'Extrude 3', editing: made.result.feature });
  assert.deepEqual(rolled(other.state).slice(-2), [false, true]);
  near(volume(other.state), 40 * 20 * 17 + 125);
});

test('rolling forward tells when features have yet to follow a change', async () => {
  await s.create('Behind');
  await plate();
  const box = (x) => s.run('solid.box', { length: 5, width: 5, height: 5, corner: [x, 0, 0], operation: 'new' });
  const roll = async (position) => Boolean((await s.run('timeline.roll_to', { position })).result.behind);
  await box(100);
  await box(200);
  const all = (await box(300)).state.timeline.length;
  assert.equal(await roll(all - 3), false);
  assert.equal(await roll(all), false);
  await roll(all - 3);
  const now = (await box(400)).state.timeline.length;
  assert.equal(now, all + 1);
  assert.equal(await roll(now - 1), true);
  assert.equal(await roll(now), true);
  assert.equal(await roll(now - 1), false);
  assert.equal(await roll(now), false);
});

test('a refused feature leaves nothing behind, a refused change neither', async () => {
  await s.create('Refused');
  await plate();
  const slab = (height, radius, more) =>
    s.feature('solid.fillet', { edges: [[0, 0, 2.5]], radius }, { name: 'Fillet 1', before: [{ command: 'solid.box', params: { length: 5, width: 5, height, corner: [100, 0, 0], operation: 'new', body_name: 'Slab' } }], ...more });
  const shown = ({ doc, timeline, bodies }) => [doc.undo, doc.canUndo, doc.canRedo, timeline.map((t) => t.name), bodies.map((b) => [b.name, Math.round(b.volumeMm3)])];
  const start = shown(await s.state());
  await assert.rejects(slab('5 mm', '500 mm'));
  assert.deepEqual(shown(await s.state()), start);
  await assert.rejects(s.run('edit.redo'), /Nothing to redo/);
  const made = await slab('5 mm', '2 mm');
  const then = shown(await s.state());
  await assert.rejects(slab('6 mm', '500 mm', { editing: made.result.feature }));
  assert.deepEqual(shown(await s.state()), then);
  // What is undone from there can be redone up to there.
  await s.run('edit.undo');
  assert.deepEqual(shown(await s.state()).toSpliced(2, 1), start.toSpliced(2, 1));
  assert.equal((await s.state()).doc.canRedo, true);
  await s.run('edit.redo');
  assert.deepEqual(shown(await s.state()), then);
});
