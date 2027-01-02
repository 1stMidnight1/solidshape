/** Which features are being built or brought up to date right now. The feature list shows a moving bar beside them. */
import { useSyncExternalStore } from 'react';

/** The row of a feature that is not in the timeline yet. */
export const NEW = -1;
/** Most is done before anyone could see it. */
const AFTER = 400;
/** What starts right after something that was shown goes on with it. */
const NEXT = 50;

/** Jobs under way, each with the feature it is at and whether it has taken long enough to be shown. */
const jobs = new Set<{ id: number | null; long: boolean }>();
const watchers = new Set<() => void>();
let shown = -Infinity;
const tell = () => {
  for (const w of watchers) w();
};

export interface Work {
  /** It is at another feature now. */
  at: (id: number | null) => void;
  done: () => void;
}
export function startWork(id: number | null = null): Work {
  const job = { id, long: performance.now() - shown < NEXT };
  jobs.add(job);
  // Where nobody watches, as in the server, there is nothing to wait for.
  const clock = job.long || !watchers.size ? undefined : setTimeout(() => ((job.long = true), tell()), AFTER);
  if (job.long) tell();
  return {
    at: (id) => {
      job.id = id;
      if (job.long) tell();
    },
    done: () => {
      clearTimeout(clock);
      if (!jobs.delete(job) || !job.long) return;
      shown = performance.now();
      tell();
    },
  };
}
/** The same for as long as something takes. */
export async function working<T>(id: number | null, job: () => Promise<T>): Promise<T> {
  const work = startWork(id);
  try {
    return await job();
  } finally {
    work.done();
  }
}

const watch = (w: () => void) => {
  watchers.add(w);
  return () => void watchers.delete(w);
};
/** The feature the engine says it is building. It knows better than the jobs, which only know what was changed. */
let building: number | null = null;
export function engineAt(id: number | null) {
  if (id === building) return;
  building = id;
  tell();
}
/** The one of these features that is being worked on, once that takes a while. Without a list, any. */
export const useWorking = (of?: number[]): number | null =>
  useSyncExternalStore(watch, () => {
    const at = building != null ? [building] : [...jobs].flatMap(({ id, long }) => (long && id != null ? [id] : []));
    return at.find((id) => !of || of.includes(id)) ?? null;
  });
