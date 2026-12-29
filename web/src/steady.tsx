import React, { memo, useRef } from 'react';
import { useKeys } from './ownkeys';

/** The same, also when it was put together anew: lists, sets and plain objects of the same things. */
function same(a: unknown, b: unknown, deep = 2): boolean {
  if (Object.is(a, b)) return true;
  if (!deep || typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((x) => b.has(x));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i], deep - 1));
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => same(x[k], y[k], deep - 1));
}

/**
 * Leaves a component alone until something it shows changes. Its handlers always run the newest version,
 * so new ones are no reason to draw it again.
 */
export function steady<P extends object>(C: React.FC<P>): React.FC<P> {
  const Still = memo(
    (p: P) => {
      useKeys();
      return C(p);
    },
    (a, b) => same(a, b, 3)
  ) as unknown as React.FC<P>;
  return function Steady(props: P) {
    const live = useRef(props);
    live.current = props;
    const handlers = useRef<Record<string, unknown>>({});
    const next = { ...props } as Record<string, unknown>;
    for (const [k, v] of Object.entries(props)) {
      if (typeof v !== 'function') continue;
      next[k] = handlers.current[k] ??= (...a: unknown[]) => (live.current as Record<string, (...a: unknown[]) => unknown>)[k](...a);
    }
    return <Still {...(next as unknown as P)} />;
  };
}
