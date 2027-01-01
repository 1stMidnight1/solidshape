/**
 * How far to go until the next look on a way of `span` of which `left` is left, so that its end is reached in
 * `time`, going by what the `looked` looks so far took (`spent`). Between 12 and 120 looks for all of it.
 */
export function stride({ span, left, looked, spent, time }) {
  const more = Math.max(1, Math.floor((time - spent) / (spent / looked || 1)));
  const far = Math.min(span / 12, Math.max(span / 120, left / more));
  return left <= far * 1.01 ? left : far;
}
