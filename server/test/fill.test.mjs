import assert from 'node:assert/strict';
import test from 'node:test';
import { fillGrid, hull } from '../../web/src/features/fill.ts';

const loop = (pts) => pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);
const rect = (x0, y0, x1, y1) => loop([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const circle = (x, y, r, n = 48) => Array.from({ length: n }, (_, i) => [x + r * Math.cos((2 * Math.PI * i) / n), y + r * Math.sin((2 * Math.PI * i) / n)]);

/** Counted one by one: circles of radius r whose edge stays `gap` clear of a rectangle's. */
function count(w, h, cx, cy, r, a, b, gap) {
  let n = 0;
  for (let i = -99; i <= 99; i++)
    for (let j = -99; j <= 99; j++) {
      const [x, y] = [cx + i * a[0] + j * b[0], cy + i * a[1] + j * b[1]];
      if (Math.min(x, y, w - x, h - y) >= r + gap - 1e-9) n++;
    }
  return n;
}

test('a plate fills up to the border', () => {
  const hex = [5, 5 * Math.sqrt(3)];
  for (const [b, gap] of [[[0, 10], 2], [hex, 2], [hex, 0], [hex, 7.5]]) {
    const seed = circle(50, 30, 3);
    const r = fillGrid([...rect(0, 0, 100, 60), ...loop(seed)], [hull(seed)], [10, 0], b, gap);
    assert.equal(r.total, count(100, 60, 50, 30, 3, [10, 0], b, gap));
    assert.equal(r.total + r.skip.length, r.counts[0] * r.counts[1]);
    assert.ok(!r.skip.includes(1) && new Set(r.skip).size === r.skip.length);
  }
});

test('copies keep clear of other holes, and small ones are not swallowed', () => {
  const seed = circle(50, 50, 4);
  const plate = [...rect(0, 0, 100, 100), ...loop(seed)];
  const free = fillGrid(plate, [hull(seed)], [10, 0], [0, 10], 1);
  const one = fillGrid([...plate, ...loop(circle(70, 50, 0.5))], [hull(seed)], [10, 0], [0, 10], 1);
  assert.equal(one.total, free.total - 1);
  // Two steps along the first way: place 3 of it, times the second way's count.
  assert.deepEqual(one.skip.filter((n) => !free.skip.includes(n)), [3 * free.counts[1] + 1]);
});

test('a bent outline is followed', () => {
  const seed = circle(10, 10, 2);
  const l = loop([[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]]);
  assert.equal(fillGrid([...l, ...loop(seed)], [hull(seed)], [10, 0], [0, 10], 1).total, 9 + 8);
});

test('what cannot be filled is said', () => {
  const seed = circle(10, 10, 4);
  assert.match(fillGrid(rect(0, 0, 20, 20), [hull(seed)], [10, 0], [0, 10], 1), /No copy fits/);
  assert.match(fillGrid(rect(0, 0, 900, 900), [hull(circle(10, 10, 0.1))], [1, 0], [0, 1], 0), /too many|the most/);
});
