import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyBodyGeometry, sizeOfMesh } from '../src/geometry.mjs';

/** A 10 mm cube as the engine hands it over: triangles face after face, and what it says of each face and edge. */
function cube() {
  const positions = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1, (i >> 1) & 1, i >> 2].map((x) => 10 * x));
  const rings = { bottom: [0, 2, 3, 1], top: [4, 5, 7, 6], front: [0, 1, 5, 4], back: [2, 6, 7, 3], left: [0, 4, 6, 2], right: [1, 3, 7, 5] };
  const normals = { bottom: [0, 0, -1], top: [0, 0, 1], front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0] };
  const names = Object.keys(rings);
  const triangles = names.flatMap((n) => [[0, 1, 2], [0, 2, 3]].map((t) => t.map((k) => rings[n][k])));
  const faces = names.map((name, index) => ({ index, name, surface_type: 'plane', plane_normal: normals[name], point: positions[rings[name][0]], area: 100 }));
  const edges = names.flatMap((a, i) =>
    names.slice(i + 1).flatMap((b) => {
      const [start, end] = rings[a].filter((p) => rings[b].includes(p)).map((p) => positions[p]);
      return end ? [{ name: `${a}|${b}`, start, end, mid: start.map((x, k) => (x + end[k]) / 2), length: 10 }] : [];
    })
  );
  return { positions, triangles, faces, edges };
}
const inOrder = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5];

test('triangles go to the faces they belong to', () => {
  const { positions, triangles, faces, edges } = cube();
  const r = classifyBodyGeometry(positions, triangles, faces, edges);
  assert.deepEqual(r.triFaceIds, inOrder);
  assert.equal(edges.length, 12);
  assert.ok(r.lines.every((l) => l.length === 1));
});

test('a face whose area does not fit spoils no other', () => {
  const { positions, triangles, faces, edges } = cube();
  faces[2].area = 45;
  assert.deepEqual(classifyBodyGeometry(positions, triangles, faces, edges).triFaceIds, inOrder);
});

test('a face without triangles is passed over', () => {
  const { positions, triangles, faces, edges } = cube();
  const thin = { index: 3, name: 'thin', surface_type: 'plane', plane_normal: [0, 1, 0], point: [0, 5, 0], area: 1e-4 };
  const list = [...faces.slice(0, 3), thin, ...faces.slice(3).map((f) => ({ ...f, index: f.index + 1 }))];
  assert.deepEqual(classifyBodyGeometry(positions, triangles, list, edges).triFaceIds, [0, 0, 1, 1, 2, 2, 4, 4, 5, 5, 6, 6]);
});

test('size of a part from its triangles', () => {
  const { positions, triangles } = cube();
  const s = sizeOfMesh(positions, triangles);
  assert.ok(Math.abs(Math.abs(s.volume_mm3) - 1000) < 1e-9 && s.closed);
  assert.equal(s.area_mm2, 600);
  assert.deepEqual(s.bbox, { min: [0, 0, 0], max: [10, 10, 10] });
  assert.equal(sizeOfMesh(positions, triangles.slice(1)).closed, false);
});
