import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stride } from '../src/pace.mjs';

/** Goes all the way, where the look at each place takes `cost(place)`. */
function walk(span, time, cost) {
  let [gone, spent, looked, widest] = [0, cost(0), 1, 0];
  while (gone < span) {
    const far = stride({ span, left: span - gone, looked, spent, time });
    assert.ok(far > 0);
    gone = far === span - gone ? span : gone + far;
    widest = Math.max(widest, far);
    spent += cost(gone / span);
    looked++;
  }
  return { spent, looked, widest };
}

test('a way is looked at closely when that is quick', () => {
  for (const cost of [0, 1, 100]) {
    const w = walk(360, 30000, () => cost);
    assert.ok(w.looked >= 120 && w.looked <= 122, String(w.looked));
    assert.ok(Math.abs(w.widest - 3) < 0.05);
  }
});

test('its end is reached in time when looks take longer, or longer on the way', () => {
  assert.ok(walk(180, 30000, () => 430).spent <= 31000);
  assert.ok(walk(180, 30000, (at) => (at ? 430 : 100)).spent <= 31000);
  assert.ok(walk(180, 30000, (at) => (at < 0.5 ? 100 : 900)).spent <= 34000);
});

test('it is never looked at less than twelve times', () => {
  const w = walk(50, 1000, () => 5000);
  assert.ok(w.looked >= 13 && w.looked <= 14, String(w.looked));
});
