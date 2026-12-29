import { useSyncExternalStore } from 'react';

/* What somebody changed, by id; an empty list switches a key off. It goes with the account, so that every device has
   the same keys, and is kept in the browser, so that they are there from the first moment. */
export type OwnKeys = Record<string, string[]>;
const STORE = 'solidshape.keys';
let own: OwnKeys = {};
try {
  own = JSON.parse(localStorage.getItem(STORE) || '{}');
} catch {
  // Kept as Onshape has them.
}
const watchers = new Set<() => void>();
export const ownKeys = (): OwnKeys => own;
export function setOwnKeys(next: OwnKeys) {
  if (JSON.stringify(next) === JSON.stringify(own)) return;
  own = next;
  try {
    localStorage.setItem(STORE, JSON.stringify(own));
  } catch {
    // Private windows keep nothing.
  }
  for (const w of watchers) w();
}
/** Draws a component again when keys change. */
export const useKeys = (): OwnKeys =>
  useSyncExternalStore((w) => {
    watchers.add(w);
    return () => watchers.delete(w);
  }, ownKeys);
