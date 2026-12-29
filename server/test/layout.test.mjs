import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { layFlat, matrixOf, nest, thicknessOf } from '../../web/src/features/nest.ts';
import { startServer } from './run.mjs';

const s = await startServer();
after(() => s.stop());

/** The parts, once their real faces and edges are there. */
const parts = async () => {
  let st = await s.state();
  while (st.bodies.some((b) => b.rough)) st = await new Promise((r) => setTimeout(r, 50)).then(s.state);
  return st.bodies.map((b) => ({ ...(typeof b.shape === 'number' ? st.shapes[b.shape] : b.shape), name: b.name, volume: b.volumeMm3 }));
};
const boxOf = (b) => [0, 1, 2].map((k) => {
  const at = b.mesh.points.filter((_, i) => i % 3 === k);
  return [Math.min(...at), Math.max(...at)];
});
const near = (a, b, by = 1e-3) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('parts in any orientation are laid flat onto sheets as copies', async () => {
  await s.create('Layout');
  // A plate with a hole and a pocket on what is its underside, a disc, a bar with a round end, and a block that is too thick.
  await s.run('solid.box', { length: 120, width: 80, height: 6, corner: [0, 0, 0] });
  await s.run('solid.cylinder', { base: [30, 40, 0], diameter: 30, height: 6, operation: 'cut' });
  await s.run('solid.box', { length: 30, width: 30, height: 2, corner: [70, 20, 0], operation: 'cut' });
  await s.run('solid.cylinder', { base: [300, 0, 0], diameter: 90, height: 6, operation: 'new_body' });
  await s.run('solid.box', { length: 150, width: 30, height: 6, corner: [0, 200, 0], operation: 'new_body' });
  await s.run('solid.cylinder', { base: [150, 215, 0], diameter: 30, height: 6, operation: 'join' });
  await s.run('solid.box', { length: 50, width: 50, height: 20, corner: [0, 400, 0], operation: 'new_body' });
  const [plate, disc, bar, block] = (await parts()).map((b) => b.name);
  await s.run('solid.move', { bodies: [plate], axis: [1, 2, 3], angle: 77, origin: [0, 0, 0], translate: [10, 20, 300] });
  await s.run('solid.move', { bodies: [disc], axis: [0, 1, 0], angle: 90, origin: [0, 0, 0] });
  await s.run('solid.move', { bodies: [bar], axis: [1, 1, 0], angle: 33, origin: [0, 0, 0] });

  const model = await parts();
  model.slice(0, 3).forEach((b) => near(thicknessOf(b), 6, 1e-6));
  near(layFlat(model[3], 6), 20, 1e-6);
  // A face picked to lie down does.
  const [, , up] = layFlat(model[0], 6).turn;
  layFlat(model[0], 6, { down: up }).turn[2].forEach((x, k) => near(x, -up[k], 1e-9));
  const items = model.slice(0, 3).map((b) => ({ name: b.name, volume: b.volume, flat: layFlat(b, 6), count: 3 })).map((x) => ({ ...x, segs: x.flat.segs }));
  const sheet = { width: 260, length: 300, gap: 5, edge: 10 };
  const places = nest(items, sheet, 4);
  assert.equal(places.length, 9);
  const at = (p) => 1000 + p.sheet * 400;
  const moves = places.map((p) => ({ command: 'solid.move', params: { bodies: [items[p.item].name], copy: true, matrix: matrixOf(items[p.item].flat, p, at(p), 0) } }));
  const outline = { command: 'sketch.create', params: { plane: 'XY' }, draw: [{ command: 'sketch.rectangle.two_point', params: { p0: [1000, 0], p1: [1260, 300] } }] };
  const ui = { kind: 'autoLayout', values: { showSheets: true }, sels: {} };
  const r = await s.feature(moves[8].command, moves[8].params, { name: 'Auto layout 1', before: [outline, ...moves.slice(0, 8)], ui });
  assert.equal(r.state.sketches.length, 1, 'the outline of the sheets is shown');

  const all = await parts();
  assert.deepEqual(all.slice(0, 4).map((b) => [b.name, boxOf(b)]), model.map((b) => [b.name, boxOf(b)]), 'the originals stay');
  const copies = all.slice(4);
  assert.equal(copies.length, 9);
  copies.forEach((b, i) => {
    near(b.volume, items[places[i].item].volume, 1e-4 * b.volume);
    const [x, y, z] = boxOf(b);
    near(z[0], 0);
    near(z[1], 6);
    assert.ok(x[0] >= at(places[i]) + 10 - 1e-3 && x[1] <= at(places[i]) + 250 + 1e-3 && y[0] >= 10 - 1e-3 && y[1] <= 290 + 1e-3, `${b.name} is on its sheet`);
  });
  // The engine measures the parts themselves, not their triangles.
  for (let i = 0; i < 9; i++)
    for (let j = 0; j < i; j++) {
      if (places[i].sheet !== places[j].sheet) continue;
      const { result } = await s.run('inspect.measure', { items: [{ type: 'body', name: copies[i].name }, { type: 'body', name: copies[j].name }] });
      assert.ok(result.distance_mm >= 5 - 1e-3, `${copies[i].name} and ${copies[j].name} are ${result.distance_mm} mm apart`);
    }
  // The larger flat side is below, so the pocket looks up.
  const pocket = copies[0].faces.filter((f) => f.plane_normal && Math.abs(f.plane_normal[2]) > 0.99 && f.centroid[2] > 1 && f.centroid[2] < 5);
  assert.equal(pocket.length, 1);
  near(pocket[0].centroid[2], 4);

  // Edited: one copy less, then taken back, each as one step.
  const less = await s.feature(moves[7].command, moves[7].params, { name: 'Auto layout 1', before: [outline, ...moves.slice(0, 7)], ui, editing: r.result.feature });
  assert.deepEqual([less.state.bodies.length, less.state.sketches.length], [12, 1]);
  await s.run('edit.undo');
  assert.equal((await parts()).length, 13);
  await s.run('edit.undo');
  assert.equal((await parts()).length, 4);
});
