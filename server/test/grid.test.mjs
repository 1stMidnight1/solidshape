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
