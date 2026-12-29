import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyBodyGeometry } from '../src/geometry.mjs';
import { packMesh } from '../src/pack.mjs';
import { restSorting, sortApart } from '../src/sorting.mjs';

test('a part sorted in its own thread comes out the same', async () => {
  const positions = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [10, 0, 5.25], [10, 10, 5.25]];
  const triangles = [[0, 1, 2], [0, 2, 3], [1, 4, 5], [1, 5, 2]];
  const faces = [
    { type: 'plane', origin: [0, 0, 0], normal: [0, 0, -1], area_mm2: 100, center: [5, 5, 0] },
    { type: 'plane', origin: [10, 0, 0], normal: [1, 0, 0], area_mm2: 52.5, center: [10, 5, 2.625] },
  ];
  const edges = [{ type: 'line', start: [10, 0, 0], mid: [10, 5, 0], end: [10, 10, 0] }];
  const here = packMesh({ positions, triangles, ...classifyBodyGeometry(positions, triangles, faces, edges) });
  assert.deepEqual(await sortApart({ positions, triangles }, faces, edges), here);
  await assert.rejects(sortApart({ positions, triangles: [[0, 1, 99]] }, faces, edges));
  // It goes on after an error, and after it was let go.
  restSorting();
  assert.deepEqual(await Promise.all([1, 2].map(() => sortApart({ positions, triangles }, faces, edges))), [here, here]);
  restSorting();
});
