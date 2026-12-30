/**
 * Features that take the engine seconds, such as a pattern with a great many copies, and that a window works out
 * again when something before them changes. Built with their old numbers first, the user would wait for nothing. So
 * they are set aside with the change and come back with their new numbers, or as they were when nothing about them
 * has changed. The windows and the files never see them as suppressed.
 */
import { apart, at, desk, later, thisDesk } from '../desks.mjs';
import { activeTab, tm } from './base.mjs';
import { lookAfter, withHelpers } from './shapes.mjs';
import { collectFullState, noteGesture } from './state.mjs';
import { depthOf } from './steps.mjs';
import { broadcast } from './windows.mjs';

/** Milliseconds from which on it is worth it. */
const SLOW = Number(process.env.SOLIDSHAPE_HOLD ?? 700);
/** For when the window that works them out is gone. */
const WAIT = Number(process.env.SOLIDSHAPE_HOLD_WAIT ?? 20000);

const suppress = (features, suppressed) => ['timeline.suppress', { features, suppressed }];

/** The slow features after a place in the feature list, where a change with this mark is about to be made. */
export async function slowOnes(gesture, after) {
  if (!gesture || !(SLOW >= 0) || activeTab().type !== 'part-studio') return [];
  const design = await desk.bridge.inspect();
  const line = design?.timeline || [];
  const found = line.slice(after + 1).filter((t) => {
    if (!tm().follows[t.id] || t.suppressed || desk.rolled.has(t.id) || t.error) return false;
    const all = withHelpers([t.id]);
    // Parts they make would lose their names and looks.
    return all.reduce((ms, id) => ms + (tm().took[id] || 0), 0) >= SLOW && !all.some((id) => desk.makers.has(id));
  });
  if (!found.length) return [];
  // A configuration would take it for its own that they are suppressed.
  const [table] = await desk.bridge.ask([['config.table', {}]]);
  return table?.active ? [] : found.map((t) => t.id);
}
/** What sets them aside, to be done in one go with the change. */
export const asideStep = (ids) => (ids.length ? [suppress(withHelpers(ids), true)] : []);
/** They are aside now. */
export function noteHeld(gesture, ids) {
  if (!ids.length) return;
  const was = tm().held;
  tm().held = { gesture, ids: [...(was?.ids ?? []), ...ids], all: [...(was?.all ?? []), ...withHelpers(ids)] };
  watch();
}
/** Its window is still at it. */
export function watch() {
  const d = thisDesk();
  clearTimeout(d.heldTimer);
  if (!tm().held) return;
  d.heldTimer = later(
    () =>
      apart(d, () =>
        at(d, async () => {
          if (await release()) broadcast({ type: 'state', state: await collectFullState() });
        }).catch((e) => console.warn('[Held]', e.message))
      ),
    WAIT
  );
}

export const isHeld = (id) => Boolean(tm().held?.ids.includes(id));
/** A feature comes back, or what it is made of. */
export async function bringBack(ids) {
  const off = new Set((await desk.bridge.inspect()).timeline.filter((t) => t.suppressed).map((t) => t.id));
  const these = ids.filter((id) => off.has(id));
  if (!these.length) return;
  // Parts have far fewer faces while they are aside, which says nothing about how long reading them takes afterwards.
  desk.faceCount.clear();
  await desk.bridge.execute(...suppress(these, false), { also: lookAfter('timeline.suppress') });
}
export function forget(id) {
  const { held } = tm();
  if (!held) return;
  held.ids = held.ids.filter((x) => x !== id);
  if (!held.ids.length) tm().held = null;
}

/** Those that are still aside come back as they are, or only those before a place in the feature list. Tells whether there were any. */
export async function release(before = Infinity) {
  const { held } = tm();
  if (!held) return false;
  const design = await desk.bridge.inspect();
  const ids = held.ids.filter((id) => design.timeline.findIndex((t) => t.id === id) < before);
  if (!ids.length) return false;
  const depth = depthOf(design);
  await bringBack(ids.length === held.ids.length ? held.all : withHelpers(ids));
  for (const id of ids) forget(id);
  const now = depthOf(await desk.bridge.inspect());
  // It belongs to the change that set them aside.
  noteGesture('release', held.gesture, depth, now);
  tm().undoDepth = now;
  return true;
}
