import { readable } from '../wording';
import * as THREE from 'three';
import { api, tabHere } from '../api';
import type { AppState, DialogKind, FeatureUi, SelectionItem, TimelineItem, Vec3 } from '../types';
import { bodyModel, edgeItem, faceItem, findEdge, findFace, vertexItem, type BodyModel } from '../viewer/bodyModel';
import { sketchCurveItem } from '../viewer/pick';
import { toCad, toThree } from '../viewer/rig';
import { Basis, sketchFrame } from '../viewer/sketchGeom';
import type { Build, Ctx, Sels, Values } from './common';
import { CURVE_FEATURES } from './curves';
import { FEATURES } from './defs';

/**
 * Some features are worked out here from what was picked: a helix from the cylinder it runs round, a move
 * from the line it follows. The engine only knows the numbers that came out, so when something earlier
 * changes they are worked out again.
 */
const WORKED_OUT = new Set<DialogKind>([
  ...(Object.keys(CURVE_FEATURES) as DialogKind[]),
  'transform', 'moveFace', 'enclose', 'plane', 'mutualTrim', 'thread', 'bodyDraft', 'deleteFace', 'linearPattern', 'circularPattern', 'curvePattern', 'draft', 'jog', 'faceBlend', 'replaceFace', 'fillPattern', 'advancedThread', 'belt', 'autoLayout', 'spurGear',
]);
export const isWorkedOut = (kind: DialogKind, v: Values, s: Sels = {}) =>
  WORKED_OUT.has(kind) ||
  ((kind === 'flange' || kind === 'bend') && ((v.end && v.end !== 'blind') || (v.angleType && v.angleType !== 'angle') || ['centre', 'inner', 'middle'].includes(v.align))) ||
  (kind === 'sheetMetal' && v.type === 'extrude' && v.end !== 'blind') ||
  (kind === 'hole' && v.end === 'next') ||
  (kind === 'loft' && (v.startEnd !== 'none' || v.endEnd !== 'none')) ||
  (kind === 'sweep' && ['direction', 'faces'].includes(v.keep)) ||
  (kind === 'split' && v.type === 'part' && !v.both) ||
  (kind === 'offsetSurface' && Boolean(s.faces?.some((x) => x.kind === 'region' || x.kind === 'sketch'))) ||
  (kind === 'ruledSurface' && v.type !== 'normal') ||
  (kind === 'extendSurface' && v.end === 'vertex') ||
  // Round a circle of a sketch, for which the engine has no axis.
  (kind === 'revolve' && s.axis?.[0]?.kind === 'sketchCurve' && Boolean(s.axis[0].axis && !s.axis[0].dir)) ||
  (kind === 'gusset' && v.shape === 'rectangle') ||
  (kind === 'endCap' && v.shape && v.shape !== 'match') ||
  (kind === 'extrude' && (v.dir || v.end === 'part' || (v.end === 'next' && v.gap) || (v.second && ['next', 'part'].includes(v.end2)) || (v.body === 'surface' && ((v.startOn && v.startType === 'entity') || v.end === 'all' || (v.second && v.end2 === 'all')))));

/** What a feature was built from, in short; it changes when the geometry it was worked out from does. */
export function signature(b: Build): string {
  const { body_name, ...params } = b.params;
  void body_name;
  const text = JSON.stringify([b.command, params, b.before, b.steps, ...(b.full ? [b.full] : [])], (_k, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 || 0 : v));
  let [a, c] = [5381, 52711];
  for (let i = 0; i < text.length; i++) {
    a = (a * 33) ^ text.charCodeAt(i);
    c = (c * 33) ^ text.charCodeAt(text.length - 1 - i);
  }
  return `${(a >>> 0).toString(36)}${(c >>> 0).toString(36)}`;
}

/** Picked entities as they are now: the model may have changed since they were picked. */
export function asNow(sels: Sels, models: BodyModel[], state: AppState): Sels {
  const drawn = (id: number | undefined) => {
    const s = state.sketches.find((k) => Number(k.id) === id);
    const frame = sketchFrame(s?.detail);
    return s?.detail && frame ? { id: Number(s.id), name: s.name ?? '', detail: s.detail, basis: new Basis(frame) } : null;
  };
  const now = (s: SelectionItem): SelectionItem => {
    if (s.kind === 'face') {
      const f = findFace(models, s);
      const n = f && faceItem(f.m, f.face, state.timeline);
      return n ? { ...n, point: n.point ?? s.point } : s;
    }
    if (s.kind === 'edge') {
      const e = findEdge(models, s);
      const n = e && edgeItem(e.m, e.e, state.timeline);
      // Where nothing says which way a round edge faces, it goes on facing the way it did.
      if (n?.axis && s.axis && !(n.axis.sure && s.axis.sure)) {
        const { origin, dir } = n.axis;
        const back = dir.reduce((sum, x, i) => sum + x * s.axis!.dir[i], 0) < 0;
        return { ...n, axis: { origin, dir: back ? (dir.map((x) => -x) as Vec3) : dir } };
      }
      return n || s;
    }
    if (s.kind === 'vertex') {
      const m = models.find((x) => x.snap.name === s.body);
      const names = s.ref?.split(' + ');
      if (!m || !names || !s.point) return s;
      const old = toThree(s.point);
      const meets = (v: THREE.Vector3) => m.edges.filter((e) => names.includes(e.info.name ?? '') && [e.info.start, e.info.end].some((p) => p && toThree(p).distanceTo(v) < 1e-3)).length;
      const best = m.verts.map((v) => ({ v, n: meets(v), d: v.distanceTo(old) })).sort((a, b) => b.n - a.n || a.d - b.d)[0];
      return best?.n ? vertexItem(m, best.v) : s;
    }
    if (s.kind === 'sketchCurve') {
      const k = drawn(s.sketch);
      if (!k || !s.ref) return s;
      const wire = k.detail.wires?.find((w) => w.id === s.ref);
      if (!wire && !k.detail.curves?.some((c) => c.id === s.ref)) return s;
      // The place it was picked at decides which end is meant.
      const at = s.point && wire?.pts?.map(toThree).sort((a, b) => a.distanceTo(toThree(s.point!)) - b.distanceTo(toThree(s.point!)))[0];
      const n = sketchCurveItem(k, s.ref, at || undefined);
      return s.space && at && s.point && at.distanceTo(toThree(s.point)) < size(wire!.pts!) ? { ...n, point: s.point } : n;
    }
    if (s.kind === 'sketchPoint') {
      const k = drawn(s.sketch);
      const [curve, end] = (s.ref || '').split('.');
      const wire = k?.detail.wires?.find((w) => w.id === curve);
      if (wire && (end === 'start' || end === 'end')) return { ...s, point: wire[end] };
      const p = k?.detail.points?.find((q) => String(q.id) === s.ref);
      return k && p?.at ? { ...s, point: toCad(k.basis.to3(p.at)) } : s;
    }
    return s;
  };
  return Object.fromEntries(Object.entries(sels).map(([k, list]) => [k, list.map((s) => (s.flip ? { ...now(s), flip: true } : now(s)))]));
}
/** The longest step between the points of a curve. */
const size = (pts: number[][]) => Math.max(...pts.slice(1).map((p, i) => Math.hypot(...p.map((x, k) => x - pts[i][k]))));

/** These look at no other parts than those with something picked on them. */
const LOOK_AT_PICKS: DialogKind[] = ['transform', 'moveFace', 'deleteFace', 'replaceFace', 'faceBlend', 'draft', 'bodyDraft', 'plane', 'linearPattern', 'circularPattern', 'curvePattern'];
/** The parts whose faces and edges a feature is worked out from, or nothing when it can be any. */
const lookedAt = ({ kind, sels, values }: FeatureUi) =>
  !LOOK_AT_PICKS.includes(kind) || values?.simple ? undefined : [...new Set(Object.values(sels).flat().filter((s) => s.body && !(kind === 'transform' && s.kind === 'body')).map((s) => s.body!))];

/** The place of the last feature that is not rolled back. */
export const barAt = (timeline: TimelineItem[]) => Math.max(0, ...timeline.filter((t) => !t.rolled_back).map((t) => t.pos));

/** The window is about to go to another tab. What follows is worked out there later, so that it does not have to wait. */
let stops = 0;
export const stopFollowing = () => void stops++;

/** The server was at another tab already. */
const elsewhere = (e: unknown) => (e as { status?: number }).status === 409;

/** Does a change that features have to follow. Where the window is closed before they did, the next one at this tab sees to it. */
export async function changing<T>(work: () => Promise<T>): Promise<T> {
  const tab = tabHere();
  const closed = () => void api.follow({ again: tab });
  window.addEventListener('pagehide', closed);
  try {
    return await work();
  } finally {
    window.removeEventListener('pagehide', closed);
  }
}
/** Tells which feature is being brought up to date, by its name. */
let tellUpdating: (name: string | null) => void = () => {};
export const onUpdating = (f: (name: string | null) => void) => {
  tellUpdating = f;
  return () => void (tellUpdating = () => {});
};

/** Works out again what comes after a change. `from` is the place in the timeline of what changed. */
export async function followAll(...how: Parameters<typeof followEach>) {
  try {
    return await followEach(...how);
  } finally {
    tellUpdating(null);
  }
}
const follows = (t: TimelineItem) => Boolean(t.ui?.values && FEATURES[t.ui.kind] && isWorkedOut(t.ui.kind, t.ui.values as Values, t.ui.sels));
/** The features that are worked out here, for the server to let what comes after them wait. Older files don't say. */
export const followers = (timeline: TimelineItem[]) => timeline.filter(follows).map((t) => t.id);
async function followEach(start: AppState, from: number, gesture: string, onState: (s: AppState) => void, onError: (m: string) => void) {
  let state = start;
  // Ids mean other features in another tab. The rest is done when a window is back here.
  const was = stops;
  const left = () => tabHere() !== start.activeTabId || was !== stops;
  const leave = () => api.follow({ again: start.activeTabId }).then(() => state, () => state);
  const due = (t: TimelineItem) => t.pos > from && !t.suppressed && !t.rolled_back && follows(t);
  for (const { id } of start.timeline.filter(due)) {
    if (left()) return leave();
    const t = state.timeline.find((x) => x.id === id);
    if (!t || !due(t)) continue;
    tellUpdating(t.name);
    const r = await api.inspectFeature(id, lookedAt(t.ui!)).catch((e) => {
      if (!left() && !elsewhere(e)) throw e;
    });
    if (!r || left()) return leave();
    if (r.state) state = r.state;
    if (!r.ui || !r.sig) continue;
    const d = FEATURES[r.ui.kind]!;
    let values = { ...d.defaults, ...r.ui.values } as Values;
    const sels = asNow(r.ui.sels, r.baseBodies.map(bodyModel), state);
    const c: Ctx = { state, bodies: r.baseBodies, editing: true };
    // What was filled in by itself follows too.
    if (values.auto && d.adapt) values = { ...values, ...d.adapt(values, sels, c, new Set()) };
    const built = d.build(values, sels, c);
    if (typeof built === 'string') onError(`${t.name} could not follow the change: ${built}`);
    if (!built || typeof built === 'string') continue;
    const sig = signature(built);
    if (sig === r.sig) continue;
    try {
      state = (
        await api.commitFeature({
          command: built.command, params: built.params, name: t.name, ui: { kind: r.ui.kind, values, sels }, consumes: [],
          before: built.before, or: built.or, full: built.full, steps: built.steps, setup: built.setup, editing: id, gesture, sig, follows: true,
        })
      ).state;
      onState(state);
    } catch (e) {
      if (left() || elsewhere(e)) return leave();
      onError(`${t.name} could not follow the change: ${readable(e)}`);
    }
  }
  // Slow ones that nothing has changed about come back as they were, and the rest is built.
  const held = state.timeline.find((t) => t.held);
  if (!held && !state.parked) return pickAgain(state, from, gesture, onState, left);
  if (left()) return leave();
  if (held) tellUpdating(held.name);
  const r = await api.follow({ through: gesture }).catch((e) => {
    if (!left() && !elsewhere(e)) throw e;
  });
  if (!r?.state) return leave();
  onState((state = r.state));
  return pickAgain(state, from, gesture, onState, left);
}

/** What the engine says of a feature whose edge or face fell into several pieces, or is called something else now. */
const LOST = /no longer exists as it was picked/;
/** Features that lost what they were made on get the pieces that are where it was. Those for which there are none keep their error. */
async function pickAgain(state: AppState, from: number, gesture: string, onState: (s: AppState) => void, left: () => boolean) {
  const tried = new Set<number>();
  const next = () => state.timeline.find((t) => t.pos > from && !tried.has(t.id) && LOST.test(t.error ?? '') && t.ui?.values && FEATURES[t.ui.kind]);
  for (let t = next(); t && !left(); t = next()) {
    tried.add(t.id);
    tellUpdating(t.name);
    try {
      const on = [...new Set(Object.values(t.ui!.sels).flat().filter((s) => s.body).map((s) => s.body!))];
      const r = await api.inspectFeature(t.id, on);
      if (left() || !r.ui) break;
      const models = r.baseBodies.map(bodyModel);
      const there = (s: SelectionItem) => (s.kind === 'face' ? findFace(models, s) : s.kind === 'edge' ? findEdge(models, s) : true);
      if (!Object.values(r.ui.sels).flat().every(there)) continue;
      const d = FEATURES[r.ui.kind]!;
      const values = { ...d.defaults, ...r.ui.values } as Values;
      const sels = asNow(r.ui.sels, models, state);
      const built = d.build(values, sels, { state, bodies: r.baseBodies, editing: true });
      if (!built || typeof built === 'string') continue;
      state = (
        await api.commitFeature({
          command: built.command, params: built.params, name: t.name, ui: { kind: r.ui.kind, values, sels }, consumes: [],
          before: built.before, or: built.or, full: built.full, steps: built.steps, setup: built.setup, editing: t.id, gesture, sig: signature(built), follows: isWorkedOut(r.ui.kind, values, sels),
        })
      ).state;
      onState(state);
    } catch {
      // The feature says itself what is wrong with it.
    }
  }
  return state;
}

/** Lets the features of this tab follow what other tabs changed, unless another window does. */
export async function catchUp(state: AppState, onState: (s: AppState) => void, onError: (m: string) => void) {
  if (!(await api.follow()).due) return;
  const gesture = `follow-${Date.now()}`;
  await changing(() => followAll(state, 0, gesture, onState, onError));
  if (tabHere() !== state.activeTabId) return;
  const r = await api.follow({ done: gesture });
  if (r.state) onState(r.state);
}
