/**
 * Features that take the engine long, such as a pattern with a great many copies, and that a window works out
 * again when something before them changes. Built with their old numbers first, the user would wait for nothing. So
 * they are set aside with the change and come back with their new numbers, or as they were when nothing about them
 * has changed. The windows and the files never see them as suppressed.
 *
 * Where a lot comes after the first feature that is worked out again, all of it waits: the model stays rolled back to
 * that feature, then to the next one, and what comes after them is built once instead of once for each.
 */
import { apart, at, desk, later, thisDesk } from '../desks.mjs';
import { activeTab, tm } from './base.mjs';
import { lookAfter, withHelpers } from './shapes.mjs';
import { collectFullState, noteGesture } from './state.mjs';
import { depthOf } from './steps.mjs';
import { broadcast } from './windows.mjs';

/** Milliseconds from which on it is worth it. */
const SLOW = Number(process.env.SOLIDSHAPE_HOLD ?? 250);
/** Milliseconds that what comes after takes, from which on it waits. */
const LONG = Number(process.env.SOLIDSHAPE_PARK ?? 1000);
/** For when the window that works them out is gone. */
const WAIT = Number(process.env.SOLIDSHAPE_HOLD_WAIT ?? 20000);

const suppress = (features, suppressed) => ['timeline.suppress', { features, suppressed }];

/** What a window knows to follow changes. Files from before this was noted don't say. */
export function learn(ids) {
  for (const id of Array.isArray(ids) ? ids : []) if (Number.isInteger(id)) tm().follows[id] = true;
}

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
  return (await configured()) ? [] : found.map((t) => t.id);
}
const configured = async () => Boolean((await desk.bridge.ask([['config.table', {}]]))[0]?.active);

/** The place of a feature in the list, counted from the first of its hidden steps. */
const placeOf = (line, id) => Math.min(...withHelpers([id]).map((x) => line.findIndex((t) => t.id === x)).filter((i) => i >= 0));
const barAt = (line) => line.findIndex((t) => t.rolled_back);
const rollTo = (position) => desk.bridge.execute('timeline.roll_to', { position }, { also: lookAfter('feature') });
/** Lets everything from the first feature on that follows a change at `after` wait, if that is worth it. `slow` are set aside already. */
export async function park(gesture, after, slow = []) {
  if (!gesture || !(LONG >= 0) || activeTab().type !== 'part-studio' || tm().held?.parked) return;
  const design = await desk.bridge.inspect();
  const line = design?.timeline || [];
  if (design.active_sketch != null || barAt(line) >= 0) return;
  const aside = new Set(withHelpers(slow));
  const first = line.slice(after + 1).find((t) => tm().follows[t.id] && !t.suppressed && !t.error && !aside.has(t.id));
  if (!first) return;
  const place = placeOf(line, first.id);
  const ms = line.slice(place).reduce((sum, t) => sum + (aside.has(t.id) ? 0 : tm().took[t.id] || 0), 0);
  if (place <= after || ms < LONG || (await configured())) return;
  tm().held = { ids: [], all: [], ...tm().held, gesture, parked: true, names: (design.bodies || []).map((b) => b.name) };
  await rollTo(place);
  watch();
}
/** The change itself is done, and those that follow it are next. When one of them can't, the others still wait. */
export function going() {
  if (!tm().held?.parked) return false;
  watch();
  return (tm().held.going = true);
}
/** The model goes on to right before a feature that is worked out now, or right after it. Tells whether it stands there. */
export async function comeTo(id, past = false) {
  const { held } = tm();
  if (!held) return false;
  const design = await desk.bridge.inspect();
  const line = design.timeline;
  const at = line.findIndex((t) => t.id === id);
  if (at < 0) return false;
  if (!past) await release(at);
  const bar = barAt(line);
  const place = past ? at + 1 : placeOf(line, id);
  if (!held.parked || bar < 0 || bar > place) return false;
  if (bar < place) await rollTo(place);
  if (bar < place && !past) {
    const now = depthOf(await desk.bridge.inspect());
    noteGesture('release', held.gesture, tm().undoDepth, now);
    tm().undoDepth = now;
  }
  watch();
  return true;
}
/** What sets them aside, to be done in one go with the change. */
export const asideStep = (ids) => (ids.length ? [suppress(withHelpers(ids), true)] : []);
/** They are aside now. */
export function noteHeld(gesture, ids) {
  if (!ids.length) return;
  const was = tm().held;
  tm().held = { ...was, gesture, ids: [...(was?.ids ?? []), ...ids], all: [...(was?.all ?? []), ...withHelpers(ids)] };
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
  if (!held.ids.length && !held.parked) tm().held = null;
}

/** Those that are still aside or wait come back as they are, or only those aside before a place in the feature list. Tells whether there were any. */
export async function release(before = Infinity) {
  const { held } = tm();
  if (!held) return false;
  const design = await desk.bridge.inspect();
  const ids = held.ids.filter((id) => design.timeline.findIndex((t) => t.id === id) < before);
  const parked = held.parked && before === Infinity;
  if (!ids.length && !parked) return false;
  const depth = depthOf(design);
  if (ids.length) await bringBack(ids.length === held.ids.length ? held.all : withHelpers(ids));
  if (parked) {
    // Parts have fewer faces before all of it is built, as above.
    desk.faceCount.clear();
    if (barAt(design.timeline) >= 0) await desk.bridge.execute('timeline.roll_to', { position: 'end' }, { also: lookAfter('feature') });
    held.parked = false;
    desk.rolled = new Set();
    desk.makers = new Set(((await desk.bridge.inspect()).bodies || []).map((b) => b.feature));
  }
  for (const id of ids) forget(id);
  if (!held.ids.length && !held.parked) tm().held = null;
  const now = depthOf(await desk.bridge.inspect());
  // It belongs to the change that set them aside.
  noteGesture('release', held.gesture, depth, now);
  tm().undoDepth = now;
  return true;
}
