/** Which feature the engine is at while it builds many, see `orderFor`. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderFor } from '../src/solidcraft-bridge.mjs';

const timeline = [1, 2, 3, 4, 5].map((id) => ({ id }));
test('the places the engine tells belong to the features as they stand after the change', () => {
  assert.deepEqual(orderFor(timeline, [['timeline.edit', { feature: 2 }]]), [1, 2, 3, 4, 5]);
  assert.deepEqual(orderFor(timeline, [['timeline.delete', { features: [2, 3] }]]), [1, 4, 5]);
  assert.deepEqual(orderFor(timeline, [['timeline.move_many', { features: [1, 2], after: 4 }]]), [3, 4, 1, 2, 5]);
  assert.deepEqual(orderFor(timeline, [['timeline.move_many', { features: [5], after: null }]]), [5, 1, 2, 3, 4]);
  // Of another design nothing is known.
  assert.deepEqual(orderFor(timeline, [['doc.open', { path: 'other.sc' }]]), []);
});
