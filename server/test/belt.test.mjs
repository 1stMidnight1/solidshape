import assert from 'node:assert/strict';
import test from 'node:test';
import { beltAround, drawBelt } from '../../web/src/features/belt.ts';
import { startServer } from './run.mjs';

const near = (a, b, slack = 1e-9) => assert.ok(Math.abs(a - b) <= slack * Math.max(1, Math.abs(b)), `${a} is not ${b}`);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const TURN = 2 * Math.PI;

/** Every piece begins where the last one ends, in the same direction, and arcs lie round their pulley. */
function check(belt, pulleys, t, offset = 0) {
  assert.equal(typeof belt, 'object', belt);
  const ends = belt.pieces.map((p) => {
    if (p.line) {
      const d = [p.line[1][0] - p.line[0][0], p.line[1][1] - p.line[0][1]].map((x) => x / dist(...p.line));
      return { a: p.line[0], b: p.line[1], out: d, in: d, long: dist(...p.line) };
    }
    const r = dist(p.center, p.start);
    near(r, pulleys.find((k) => dist(k.at, p.center) < 1e-9).r + offset + t / 2);
    const u = Math.atan2(p.start[1] - p.center[1], p.start[0] - p.center[0]);
    const way = (a) => [-Math.sin(a), Math.cos(a)].map((x) => x * Math.sign(p.sweep));
    return { a: p.start, b: [p.center[0] + r * Math.cos(u + p.sweep), p.center[1] + r * Math.sin(u + p.sweep)], in: way(u), out: way(u + p.sweep), long: r * Math.abs(p.sweep) };
  });
  ends.forEach((e, i) => {
    const next = ends[(i + 1) % ends.length];
    assert.ok(dist(e.b, next.a) < 1e-9 && dist(e.out, next.in) < 1e-7, `piece ${i} does not go on smoothly`);
  });
  near(ends.reduce((s, e) => s + e.long, 0), belt.length);
}
const two = (r1, r2, d, flip) => [{ at: [0, 0], r: r1 }, { at: [d * 0.6, d * 0.8], r: r2, flip }];

test('two pulleys: open and crossed belts are as long as the formulas say', () => {
  for (const [r1, r2, d, t, off] of [[20, 20, 100, 2, 0], [20, 45, 120, 3, 0], [45, 8, 60, 1, 0.5], [10, 30, 200, 4, -1]]) {
    const [a, b] = [r1 + off + t / 2, r2 + off + t / 2];
    const open = beltAround(two(r1, r2, d), t, off);
    check(open, two(r1, r2, d), t, off);
    near(open.length, 2 * Math.sqrt(d * d - (b - a) ** 2) + Math.PI * (a + b) + 2 * (b - a) * Math.asin((b - a) / d));
    assert.equal(open.crossings, 0);
    const crossed = beltAround(two(r1, r2, d, true), t, off);
    check(crossed, two(r1, r2, d), t, off);
    near(crossed.length, 2 * Math.sqrt(d * d - (a + b) ** 2) + (a + b) * (Math.PI + 2 * Math.asin((a + b) / d)));
    assert.equal(crossed.crossings, 1);
  }
});

test('three pulleys, picked either way round', () => {
  const list = [{ at: [0, 0], r: 10 }, { at: [100, 0], r: 10 }, { at: [50, 80], r: 10 }];
  const sides = 100 + 2 * Math.hypot(50, 80);
  for (const l of [list, [...list].reverse()]) {
    const b = beltAround(l, 2);
    check(b, l, 2);
    near(b.length, sides + TURN * 11);
  }
  const mixed = [{ at: [0, 0], r: 25 }, { at: [100, 0], r: 10 }, { at: [50, 80], r: 5 }];
  check(beltAround(mixed, 2), mixed, 2);
});

test('an idler on the back of the belt', () => {
  const l = [{ at: [0, 0], r: 20 }, { at: [60, 32], r: 10, flip: true }, { at: [120, 0], r: 20 }];
  const b = beltAround(l, 2);
  check(b, l, 2);
  assert.equal(b.crossings, 0);
  // The big pulleys are 68 from the idler, and the lines between them are tangent to circles of 21 and 11 on opposite sides.
  const lean = Math.asin(32 / 68) - Math.atan(32 / 60);
  near(b.length, 120 + 2 * Math.sqrt(68 ** 2 - 32 ** 2) + 2 * 21 * (Math.PI + lean) + 2 * 11 * lean);
});

test('a pulley the belt only just touches', () => {
  const l = [{ at: [0, 0], r: 10 }, { at: [50, 0], r: 10 }, { at: [100, 0], r: 10 }];
  const b = beltAround(l, 2);
  check(b, l, 2);
  near(b.length, 200 + TURN * 11);
});

test('what no belt can go round is said', () => {
  const at = (...list) => beltAround(list.map(([x, y, r, flip]) => ({ at: [x, y], r, flip })), 2);
  assert.equal(at([0, 0, 20], [25, 0, 10]), 'Pulleys 1 and 2 overlap.');
  assert.equal(at([0, 0, 20], [5, 0, 10]), 'Pulley 2 is inside pulley 1.');
  assert.equal(at([0, 0, 10], [0, 0, 10]), 'Pulley 2 is inside pulley 1.');
  assert.equal(at([0, 0, 20], [41, 0, 20, true]), 'The belt does not fit between pulleys 1 and 2.');
  assert.match(at([0, 0, 20], [60, 10, 5], [120, 0, 20], [60, 100, 20]), /Pulley 2 is on the other side/);
  assert.match(at([0, 0, 10], [100, 100, 10], [100, 0, 10], [0, 100, 10]), /in this order/);
  assert.match(at([0, 0, 10], [100, 0, 10], [100, 100, 10], [50, -10, 5, true]), /runs into pulley/);
  assert.match(beltAround(two(20, 20, 100), 0), /Thickness/);
  assert.match(beltAround(two(20, 20, 100), 2, -20), /offset/);
  assert.equal(typeof at([0, 0, 20], [40, 0, 20]), 'object');
});

test('the engine makes them', async () => {
  const s = await startServer();
  try {
    await s.create('Belts');
    const make = async (name, pulleys, t = 2, w = 12) => {
      const belt = beltAround(pulleys, t);
      const before = [{ command: 'sketch.create', params: { plane: { origin: [5, 6, 7], x_dir: [0, 1, 0], y_dir: [0, 0, 1] } }, draw: drawBelt(belt) }];
      await s.feature('solid.extrude', { sketch: '@0', curves: ['@0*'], thin: true, thickness: `${t} mm`, side: 'center', distance: `${w} mm`, direction: 'symmetric', operation: 'new_body' }, { name, before });
      return { belt, body: (await s.state()).bodies.at(-1) };
    };
    const open = await make('Open', [{ at: [0, 0], r: 20 }, { at: [100, 0], r: 35 }]);
    near(open.body.volumeMm3, open.belt.length * 24, 1e-7);
    near(open.body.bounds.min[0], -1);
    near(open.body.bounds.max[0], 11);
    near(open.body.bounds.min[1], 6 - 22);
    near(open.body.bounds.max[1], 6 + 137);
    const idler = await make('Idler', [{ at: [0, 0], r: 20 }, { at: [60, 32], r: 10, flip: true }, { at: [120, 0], r: 20 }]);
    near(idler.body.volumeMm3, idler.belt.length * 24, 1e-7);
    // Where a crossed belt meets itself it is there only once.
    const crossed = await make('Crossed', two(20, 30, 100, true));
    near(crossed.body.volumeMm3, (crossed.belt.length * 2 - 4 / Math.sin(2 * Math.asin(52 / 100))) * 12, 1e-7);
  } finally {
    await s.stop();
  }
});
