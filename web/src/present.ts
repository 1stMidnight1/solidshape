/** Who else has this document open, where they are, and what they have open there. */
import { useSyncExternalStore } from 'react';
import type { Person } from './session';

export interface Open {
  kind: 'feature' | 'sketch' | 'new';
  id: number | null;
  name: string;
}
export interface Present extends Person {
  window: string;
  /** Key of the tab; null while they look at an older state. */
  tab: string | null;
  open: Open | null;
}

const NOBODY: Present[] = [];
let now = NOBODY;
const watchers = new Set<() => void>();
export function setPresent(list: Present[]) {
  if (JSON.stringify(list) === JSON.stringify(now)) return;
  now = list.length ? list : NOBODY;
  for (const w of watchers) w();
}
/** Everyone, the windows of the one who asks included. */
export const usePresent = () =>
  useSyncExternalStore(
    (w) => {
      watchers.add(w);
      return () => void watchers.delete(w);
    },
    () => now
  );

/** Each person once, wherever they have the most to show. */
export const persons = (list: Present[]) => [...new Map([...list].sort((a, b) => Number(Boolean(a.open)) - Number(Boolean(b.open))).map((p) => [p.id, p])).values()];
/** "Anna", "Anna and Ben", "Anna, Ben and Cleo". */
export const names = (list: Person[]) => {
  const all = [...new Set(list.map((p) => p.display))];
  return all.length < 2 ? all[0] ?? '' : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
};
