/** Imported meshes: what the server does with them, and what the dialogs work out from their triangles. */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { creased } from '../../web/src/viewer/creases.ts';
import { stl, tube } from './mesh.mjs';
import { startServer } from './run.mjs';

const s = await startServer();
after(() => s.stop());

const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** The parts with their faces, once those are known. */
const parts = async () => {
  let st = await s.state();
  while (st.bodies.some((b) => b.rough)) st = await new Promise((r) => setTimeout(r, 50)).then(s.state);
  return Object.fromEntries(st.bodies.map((b) => [b.name, { ...st.shapes[b.shape], ...b }]));
};
const edit = (id, command, params, name) => s.feature(command, params, { name, editing: id });

test('a mesh is named after its file and becomes a solid with round faces', async () => {
  await s.bring('Bottle cap.stl', stl(tube(10, 20)));
  let all = await parts();
  assert.deepEqual(Object.keys(all), ['Bottle cap']);
  assert.equal(all['Bottle cap'].isMesh, true);
  await assert.rejects(s.feature('solid.shell', { body: 'Bottle cap', thickness: 1, faces: [[0, 0, 20]] }), /mesh bod/);

  const made = await s.feature('mesh.convert', { body: 'Bottle cap', method: 'reconstruct', tolerance: '0.05 mm', replace_source: true }, { name: 'Convert mesh 1' });
  const id = made.result.feature;
  all = await parts();
  assert.deepEqual(Object.keys(all), ['Bottle cap']);
  assert.equal(all['Bottle cap'].isMesh, false);
  assert.deepEqual(all['Bottle cap'].faces.map((f) => f.surface_type).sort(), ['cylinder', 'plane', 'plane']);

  // Keeping the mesh gives the solid a name of its own, and back.
  await edit(id, 'mesh.convert', { body: 'Bottle cap', method: 'standard', tolerance: '0.1 mm', replace_source: false }, 'Convert mesh 1');
  all = await parts();
  assert.deepEqual(Object.fromEntries(Object.entries(all).map(([n, b]) => [n, b.isMesh])), { 'Bottle cap': true, 'Bottle cap Solid': false });
  const st = (await edit(id, 'mesh.convert', { body: 'Bottle cap', method: 'reconstruct', tolerance: '0.05 mm', replace_source: true }, 'Convert mesh 1')).state;
  assert.deepEqual(st.bodies.map((b) => b.name), ['Bottle cap']);
  assert.equal(st.timeline.filter((t) => t.type === 'MeshConvertFeature').length, 1);
});

test('a mesh is reduced, by percentage and by count', async () => {
  await s.bring('ring.stl', stl(tube(10, 20, 96, 12)));
  const had = (await parts()).ring.mesh.faceOf.length;
  const { result } = await s.feature('mesh.reduce', { body: 'ring', percentage: 50, replace_source: true }, { name: 'Reduce mesh 1' });
  let ring = (await parts()).ring;
  near(ring.mesh.faceOf.length, had / 2, 4);
  assert.equal(ring.isMesh, true);
  await edit(result.feature, 'mesh.reduce', { body: 'ring', triangle_count: 600, replace_source: false }, 'Reduce mesh 1');
  const all = await parts();
  assert.equal(all.ring.mesh.faceOf.length, had);
  near(all['ring Reduced'].mesh.faceOf.length, 600, 4);
});

test('a section stack is one step that leaves ordinary sketches and extrudes', async () => {
  await s.bring('post.stl', stl(tube(10, 20)));
  const params = { body: 'post', plane: 'XY', spacing: '5 mm', extrude: true };
  const seen = await s.post('/api/preview', { command: 'mesh.section_stack', params });
  assert.equal(seen.created.length, 4);
  assert.equal((await s.state()).bodies.length, 1);
  const { state } = await s.feature('mesh.section_stack', params, { name: 'Section stack 1' });
  assert.deepEqual(state.folders.map((f) => f.name), ['Section stack 1']);
  assert.equal(state.sketches.length, 5);
  assert.ok(state.sketches.every((k) => k.hidden));
  assert.equal(state.bodies.length, 5);
  const back = (await s.run('edit.undo')).state;
  assert.deepEqual([back.bodies.length, back.sketches.length, back.folders.length], [1, 0, 0]);
});

test('a sketch gets a circle where it cuts a round mesh', async () => {
  await s.bring('pin.stl', stl(tube(10, 20)));
  await s.run('sketch.create', { plane: 'XY', offset: '7 mm' });
  const { state } = await s.run('sketch.fit_curves_to_section', { body: 'pin' });
  const [c, ...more] = state.activeSketchDetail.curves;
  assert.equal(more.length, 0);
  assert.equal(c.type, 'circle');
  near(c.radius, 10, 0.02);
});

test('edges of a mesh stay sharp and its round sides smooth', () => {
  const tris = tube(10, 20);
  const pos = new Float32Array(tris.flatMap((t) => t.flat()));
  const { nor, lines } = creased(pos);
  // Around the top and the bottom, and nowhere else.
  assert.equal(lines.length / 6, 2 * 96);
  for (let i = 0; i < pos.length; i += 3) {
    const flat = Math.abs(nor[i + 2]);
    assert.ok(flat > 0.999 || flat < 1e-3);
    if (flat < 0.5) near(nor[i] * pos[i] + nor[i + 1] * pos[i + 1], 10, 0.01);
  }
  // A hole is shown by its border.
  assert.equal(creased(pos.slice(9)).lines.length / 6, 2 * 96 + 2);
});
