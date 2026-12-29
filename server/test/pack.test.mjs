import assert from 'node:assert/strict';
import test from 'node:test';
import { edgePoints, readMesh } from '../../web/src/mesh.ts';
import { packMesh } from '../src/pack.mjs';

test('a mesh comes out the way it went in', () => {
  const mesh = {
    positions: [[0, 0, 0], [36.5, 0, 0], [36.5, 12.345678, 0], [0, 12.345678, -4000.25]],
    triangles: [[0, 1, 2], [2, 3, 0], [3, 1, 0]],
    triFaceIds: [4, 4, -1],
    sides: [[0, 1, 4, -1], [2, 3, 4, 300]],
    lines: [[1, 0], 0, 1, 2, [1]],
  };
  const m = readMesh(packMesh(mesh));
  mesh.positions.flat().forEach((x, i) => assert.ok(Math.abs(m.points[i] - x) < 1e-3, `${m.points[i]} for ${x}`));
  assert.equal(m.points[3], 36.5);
  assert.deepEqual([...m.tris], mesh.triangles.flat());
  assert.deepEqual([...m.faceOf], mesh.triFaceIds);
  assert.deepEqual([...m.sides], mesh.sides.flat());
  assert.deepEqual(m.lines.map((l) => (typeof l === 'number' ? l : [...l])), mesh.lines);
  const [a, b, c] = [[1, 1, 1], [2, 2, 2], [3, 3, 3]];
  const edge = { start: a, mid: b, end: c };
  assert.deepEqual([1, 2, 3].map((n) => edgePoints(m, edge, n)), [[], [a, c], [a, b, b, c]]);
  assert.equal(edgePoints(m, edge, 0).length, 4);
});

test('an empty mesh and a very small one', () => {
  assert.equal(readMesh(packMesh({ positions: [], triangles: [], triFaceIds: [], sides: [], lines: [] })).points.length, 0);
  const tiny = readMesh(packMesh({ positions: [[1e4, 0, 0], [1e4 + 1e-3, 0, 0], [1e4, 1e-3, 0]], triangles: [[0, 1, 2]], triFaceIds: [0], sides: [], lines: [] }));
  assert.ok(Math.abs(tiny.points[3] - tiny.points[0] - 1e-3) < 1e-8);
});
