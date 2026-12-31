/** Linear patterns of a sketch with more copies than the engine takes in one. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer } from './run.mjs';

let s;
before(async () => {
  s = await startServer();
  await s.create('Grid');
});
after(() => s?.stop());

const sketch = (state) => state.activeSketchDetail;
const circles = (state) => sketch(state).curves.filter((c) => c.type === 'circle').length;
const only = (state) => {
  assert.equal(sketch(state).patterns.length, 1);
  return sketch(state).patterns[0];
};
/** Everything is held: what is left is the size of the circle. */
const whole = (state, n, m) => {
  assert.equal(circles(state), n * m);
  assert.deepEqual(only(state).counts, [n, m]);
  assert.equal(sketch(state).dof, 1);
};
const pattern = async (params) => s.run('sketch.pattern.rectangular', params);

test('a pattern of 900 is one pattern, and one step to undo', async () => {
  await s.run('sketch.create', { plane: 'XY' });
  await s.run('sketch.circle.center', { center: [0, 0], radius: 1 });
  let { result, state } = await pattern({ entities: ['c1'], count: 30, spacing: 5, count2: 30, spacing2: '2*3', reversed2: true });
  whole(state, 30, 30);
  assert.equal(result.created.curves.length, 899);
  assert.equal(result.created.dimensions.length, 2);
  assert.deepEqual(only(state).steps, [5, -6]);
  assert.equal(result.pattern, only(state).id);

  ({ state } = await s.run('edit.undo'));
  assert.equal(circles(state), 1);
  assert.equal(sketch(state).patterns.length, 0);
  ({ state } = await s.run('edit.redo'));
  whole(state, 30, 30);
});

test('its counts change in both directions, below 500 and back', async () => {
  const id = only(await s.state()).id;
  for (const [change, n, m] of [[{ count2: 20 }, 30, 20], [{ count: 40 }, 40, 20], [{ count: 5 }, 5, 20], [{ count2: 200 }, 5, 200]]) {
    const { state } = await pattern({ pattern: id, ...change });
    whole(state, n, m);
    assert.deepEqual(only(state).steps, [5, -6]);
    assert.equal(only(state).id, id);
  }
  let { state } = await s.run('edit.undo');
  whole(state, 5, 20);
  ({ state } = await s.run('edit.undo'));
  whole(state, 40, 20);
  ({ state } = await s.run('edit.redo'));
  whole(state, 5, 20);
  // The size of the second direction is still the expression it was.
  const far = sketch(state).constraints.find((k) => k.type === 'pattern_spacing' && k.second);
  assert.equal(far.expression, '2*3');
});

test('a small pattern of a line grows past 500', async () => {
  await s.run('sketch.finish');
  await s.run('sketch.create', { plane: 'XY' });
  await s.run('sketch.line', { points: [[0, 0], [2, 0]] });
  const line = sketch(await s.state()).curves[0].id;
  // It starts at the origin: its other end is free.
  let { state } = await pattern({ entities: [line], count: 20, spacing: 5, count2: 20, spacing2: 5 });
  const id = only(state).id;
  ({ state } = await pattern({ pattern: id, count: 30 }));
  assert.equal(sketch(state).curves.length, 600);
  assert.deepEqual(only(state).counts, [30, 20]);
  assert.equal(sketch(state).dof, 2);
});

test('too many are refused and leave nothing behind', async () => {
  await s.run('sketch.finish');
  await s.run('sketch.create', { plane: 'XY' });
  await s.run('sketch.circle.center', { center: [0, 0], radius: 1 });
  await assert.rejects(pattern({ entities: ['c1'], count: 40, spacing: 5, count2: 40, spacing2: 5 }), /solver takes at once/);
  assert.equal(circles(await s.state()), 1);
  const { state: made } = await pattern({ entities: ['c1'], count: 30, spacing: 5, count2: 20, spacing2: 5 });
  const id = only(made).id;
  await assert.rejects(pattern({ pattern: id, count: 90 }), /solver takes at once/);
  await assert.rejects(pattern({ pattern: id, count: 501 }), /500/);
  whole(await s.state(), 30, 20);
});

/** Where the circles are round the origin, in degrees, and that they are all as far apart. */
const spread = (state, n, turn, full = true) => {
  const d = sketch(state);
  const at = new Map(d.points.map((p) => [p.id, p.at]));
  const all = d.curves.filter((c) => c.type === 'circle').map((c) => at.get(c.center) ?? c.center_at);
  assert.equal(all.length, n);
  for (const [x, y] of all) assert.ok(Math.abs(Math.hypot(x, y) - 100) < 1e-6);
  const angles = all.map(([x, y]) => ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360).map((a) => (a > 359.9999 ? 0 : a)).sort((a, b) => a - b);
  const gaps = angles.slice(1).map((a, i) => a - angles[i]).sort((a, b) => a - b);
  assert.ok(Math.abs(gaps[0] - turn) < 1e-4, `${gaps[0]} for ${turn}`);
  assert.ok(Math.abs((full ? gaps.at(-1) : gaps.at(-2)) - turn) < 1e-4, `${gaps.at(-1)} for ${turn}`);
  assert.deepEqual(only(state).counts, [n, 1]);
  assert.equal(d.dof, 3);
};
const round = async (params) => s.run('sketch.pattern.circular', params);
const ring = async (d = 0.2) => {
  await s.run('sketch.finish');
  await s.run('sketch.create', { plane: 'XY' });
  await s.run('sketch.circle.center', { center: [100, 0], radius: d / 2 });
};

test('round a center there can be more than 500 as well, any number of them', async () => {
  await ring();
  // As a multiple, a prime number, and with two left over.
  for (const n of [600, 601, 1100]) {
    const { result, state } = await round({ entities: ['c1'], center: 'origin', count: n, angle: 360, reversed: true });
    spread(state, n, 360 / n);
    assert.equal(result.created.curves.length, n - 1);
    const { state: back } = await s.run('edit.undo');
    assert.equal(circles(back), 1);
    assert.equal(sketch(back).patterns.length, 0);
  }
  const { state } = await round({ entities: ['c1'], center: 'origin', count: 601, angle: 90 });
  spread(state, 601, 90 / 600, false);
  await s.run('edit.undo');
});

test('its count goes past 500 and back, with the same sweep', async () => {
  for (const [angle, reversed] of [[360, true], [90, false]]) {
    await ring();
    const step = (n) => (angle === 360 ? 360 / n : angle / (n - 1));
    let { state } = await round({ entities: ['c1'], center: 'origin', count: 20, angle, reversed });
    spread(state, 20, step(20), angle === 360);
    for (const n of [700, 503, 30, 550, 8]) {
      ({ state } = await round({ pattern: only(state).id, count: n }));
      spread(state, n, step(n), angle === 360);
      const { max, min } = { max: Math.max(...sketch(state).points.map((p) => p.at[1])), min: Math.min(...sketch(state).points.map((p) => p.at[1])) };
      if (angle === 90) assert.ok(max > 99 && min > -1);
    }
    for (const n of [550, 30]) {
      ({ state } = await s.run('edit.undo'));
      spread(state, n, step(n), angle === 360);
    }
    ({ state } = await round({ pattern: only(state).id, count: 40 }));
    spread(state, 40, step(40), angle === 360);
  }
  await assert.rejects(round({ pattern: only(await s.state()).id, count: 1900 }), /solver takes at once/);
  assert.equal(circles(await s.state()), 40);
});

test('a line goes round as well', async () => {
  await s.run('sketch.finish');
  await s.run('sketch.create', { plane: 'XY' });
  await s.run('sketch.line', { points: [[100, 0], [110, 0]] });
  const line = sketch(await s.state()).curves[0].id;
  let { state } = await round({ entities: [line], center: 'origin', count: 520 });
  assert.deepEqual(only(state).counts, [520, 1]);
  assert.equal(sketch(state).curves.length, 520);
  ({ state } = await round({ pattern: only(state).id, count: 12 }));
  assert.equal(sketch(state).curves.length, 12);
  assert.equal(sketch(state).points.filter((p) => !p.origin).length <= 26, true);
});
