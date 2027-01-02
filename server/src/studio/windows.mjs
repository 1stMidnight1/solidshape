/** The windows that look at the document, and what they are told. */
import { encode } from '../cache.mjs';
import { apart, at, desks, later, thisDesk } from '../desks.mjs';
import { PATIENCE } from '../solidcraft-bridge.mjs';
import { metaState } from './base.mjs';
import { keepView } from './front.mjs';
import { collectFullState, listTabs } from './state.mjs';
import { touch } from './steps.mjs';

/** Window -> { browser, desk, person, sockets, open: the dialog on its screen, before: its tab before it went to an older state }. */
export const seats = new Map();
export function seatOf(browser) {
  const name = browser ?? '';
  if (!seats.has(name)) seats.set(name, { browser: name, desk: null, person: null, sockets: new Set(), open: null, before: null, preview: 0 });
  return seats.get(name);
}
/** The windows at a desk. */
export const present = (d) => [...seats.values()].filter((s) => s.desk === d && s.sockets.size);
export const deskOf = (seat) => (desks.includes(seat.desk) ? seat.desk : lead());
/** The desk with the tab that is written into the document's own file; the others are written next to it. */
let leading = null;
export const leadWith = (d) => (leading = d);
export function lead() {
  if (!desks.includes(leading) || leading.old) leading = desks.find((d) => !d.old && d.tab) ?? desks.find((d) => !d.old) ?? desks[0];
  return leading;
}

export const send = (ws, payload) => ws.readyState === 1 && ws.send(encode(payload, ws.browser), { compress: !ws.near });
/** Tells the windows of a seat, or all of them. */
export const tell = (payload, to = [...seats.values()]) => {
  for (const s of to) for (const ws of s.sockets) send(ws, payload);
};
const waitingFor = (d) => [...seats.values()].filter((s) => s.sockets.size && (s.desk ?? d) === d);
/** After how many milliseconds a window wants to be asked whether to go on waiting. */
const limitOf = (s) => (s.patience == null ? PATIENCE : s.patience || Infinity);
/** How long it is from `took` milliseconds on until the next of them does; null when nobody waits. */
export function nextAsk(d, took) {
  const limits = waitingFor(d).map(limitOf);
  return limits.length ? Math.min(...limits.filter((ms) => ms > took)) - took : null;
}
/** Asks whoever waits for a desk whose engine takes very long whether to go on. Tells whether anybody does; what goes on by itself is in nobody's way. */
export function askWhether(d, to = waitingFor(d)) {
  if (!to.length || (!d.asked && to.every((s) => s.desk))) return false;
  const since = Math.min(...[d.bridge, d.copy].filter((br) => br.late).map((br) => br.since));
  const took = Date.now() - since;
  // Who wanted to go on is asked again after twice as long.
  const due = to.filter((s) => took >= limitOf(s) - 20 && !(s.told?.since === since && took < 1.9 * s.told.took));
  for (const s of due) s.told = { since, took };
  tell({ type: 'late', desk: d.n }, due);
  return true;
}
/** A window says after how many seconds it wants to be asked: 0 for never, null for the usual time. */
export function setPatience(seat, seconds) {
  const ms = Number(seconds) * 1000;
  seat.patience = seconds == null || !(ms >= 0) ? null : ms && Math.max(1000, Math.min(ms, 3600000));
  for (const d of desks) if ((seat.desk ?? d) === d) for (const br of [d.bridge, d.copy]) br.reset();
}
export const askNoMore = (d) => !d.bridge.late && !d.copy.late && tell({ type: 'late', desk: null }, waitingFor(d));
/** Tells the windows at a desk which feature the engine is building there, and with null that it is done. */
export function tellBuilding(d, id) {
  // One that is a step of another feature is not in their list.
  for (let owner = id; owner != null; ) {
    id = owner;
    owner = [...d.helpersOf].find(([, list]) => list.includes(id))?.[0] ?? null;
  }
  const to = id == null ? d.hearing ?? [] : present(d);
  d.hearing = id == null ? null : [...new Set([...(d.hearing ?? []), ...to])];
  tell({ type: 'building', feature: id }, to);
}
/** Somebody does not want to wait any longer. `alone`: the window that says so, if it only speaks for itself. */
export function stopWaiting(n, alone = null) {
  const d = desks.find((x) => x.n === n);
  if (!d?.bridge.late && !d?.copy.late) return;
  if (alone && waitingFor(d).some((s) => s !== alone)) return;
  // The copy does the same as the main engine, only later.
  if (d.bridge.late) d.bridge.stop();
  d.copy.stop();
}
/** What the windows at every desk show of the document. */
const common = () => ({ tabs: listTabs(metaState.tabs), name: metaState.displayName, path: metaState.currentFilePath, outside: metaState.outside });
let toldCommon = null;
/** Tells the windows at the other desks, if any of it changed. */
export function tellCommon(everyone = false) {
  const now = common();
  const json = JSON.stringify(now);
  if (json === toldCommon && !everyone) return;
  toldCommon = json;
  tell({ type: 'doc', ...now }, [...seats.values()].filter((s) => s.desk && !s.desk.old && (everyone || s.desk !== thisDesk())));
}

/** Tells the windows that look at this tab its new state. The one that asked for a change gets it with its answer. With `closer` it is the same model, only read more closely. */
export function broadcast(payload, answer = null, { closer = false } = {}) {
  if (payload.type !== 'state') return tell(payload);
  if (!closer) touch();
  keepView(payload.state);
  tell(payload, present(thisDesk()).filter((s) => !answer?.browser || answer.browser !== s.browser));
  tellCommon();
}
/** Reads the state at a desk and shows it to everyone there. */
export const refresh = (d) => apart(d, async () => broadcast({ type: 'state', state: await at(d, () => collectFullState()) })).catch((e) => console.warn('[State]', e.message));

let peopleTimer = null;
/** Shows everybody their tab anew, but for one desk. */
export async function refreshAll(but) {
  for (const d of desks) if (d !== but && present(d).length) await refresh(d);
}
/** Tells every window who is there, at which tab and with what open. */
export function tellPeople() {
  peopleTimer ??= later(() => {
    peopleTimer = null;
    const people = [...seats.values()].filter((s) => s.sockets.size && s.desk && s.person).map((s) => ({ window: s.browser, ...s.person, tab: s.desk.old ? null : s.desk.tab?.key ?? null, open: s.open }));
    tell({ type: 'present', people });
  }, 30);
}

/** Whether a request comes from this very computer. */
// The front server names the sender of what comes from elsewhere.
export const isNear = (req) => !req.headers['x-forwarded-for'];
