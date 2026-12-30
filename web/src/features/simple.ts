/** Simplified patterns: the engine keeps the first instance, and the copies are only drawn until something needs them. */
import type { AppState, BodySnapshot, Copies, Layout, SelectionItem, TimelineItem, Vec3 } from '../types';
import { bodyModel, isSeed } from '../viewer/bodyModel';
import { endings } from '../viewer/copies';
import { approx, type Build, type Ctx, type Field, type Sels, type Values } from './common';
import { pickedFaces } from './faceCopies';
import { unit } from './shape';

export const simpleField = (v: Values): Field[] => (v.type === 'part' ? [] : [{ t: 'check', key: 'simple', label: 'Simplified' }]);
export const isSimple = (v: Values) => Boolean(v.simple) && v.type !== 'part';

export const row = (dir: Vec3, step: number, n: number, back: unknown, both: unknown) => {
  const d = unit(dir);
  return { step: d.map((x) => x * step * (back ? -1 : 1)) as Vec3, n, both: Boolean(both) };
};
/** The axis a circular pattern goes round. */
export const axisOf = (s: SelectionItem): { origin: Vec3; dir: Vec3 } | null =>
  s.dir ? (s.point ? { origin: s.point, dir: s.dir } : null) : s.axis ? { origin: s.axis.origin, dir: s.axis.dir } : null;
export function ring(v: Values, s: SelectionItem, c: Ctx, n: number, skip: number[]): Layout | null {
  const axis = axisOf(s);
  if (!axis) return null;
  const angle = approx(v.angle, c, 30);
  // A full turn is shared evenly all round; any other angle runs from the first instance to the last.
  const whole = Math.abs(Math.abs(angle) - 360) < 1e-7;
  const step = !v.equal ? angle : whole ? angle / n : n > 1 ? angle / (n - 1) : 0;
  // The last one of a full turn would sit on the first.
  const round = !v.equal && n > 2 && Math.abs(Math.abs(angle * (n - 1)) - 360) < 1e-6;
  return { axis, turn: ((step * Math.PI) / 180) * (v.flip ? -1 : 1), n: round ? n - 1 : n, both: Boolean(v.centered), skip };
}
/** What the dialog of a pattern copies. */
export const seedsOf = (v: Values, s: Sels, c: Ctx): Omit<Copies, 'layouts'> =>
  v.type === 'feature'
    ? { features: (s.features ?? []).map((f) => f.feature!) }
    : { faces: pickedFaces(s.faces ?? [], c).flatMap((x) => x.picked.map((f) => f.name)) };

/** Turns a pattern into one that is only drawn. */
export function simplified(build: Build | string | null, seeds: Omit<Copies, 'layouts'>, layouts: Layout[], c: Ctx): Build | string | null {
  if (!build || typeof build === 'string') return build;
  const copies: Copies = { ...seeds, layouts };
  const part = c.bodies.find((b) => has(b, copies));
  if (!part) return 'A simplified pattern needs a hole, pocket or boss on a flat face. Turn off Simplified for this pattern.';
  if (layouts.some((l) => ('rows' in l ? l.rows.reduce((n, r) => n * r.n, 1) : l.n) > 10000)) return 'A pattern can have at most 10,000 instances.';
  copies.at = landmarks(part, copies);
  const there = c.bodies.flatMap((b) => endings(copies, b.faces, isSeed)).filter(Boolean);
  if (there.length) copies.without = [...new Set(there)];
  const { command, params, before, or, op, consumes } = build;
  const full = { command, params, ...(before?.length ? { before } : {}), ...(or ? { or } : {}), copies };
  let n = 7;
  for (const k of JSON.stringify(full)) n = (n * 31 + k.charCodeAt(0)) % 999983;
  // It leaves the part where it is. The number makes each change a step that can be undone.
  return { command: 'solid.move', params: { bodies: [part.name], translate: [`0*${n + 1}`, 0, 0] }, op, consumes, copies: build.copies, full };
}

/** The largest faces of a part and two of those that are copied. */
function landmarks(b: BodySnapshot, c: Copies): Copies['at'] {
  const mine = b.faces.filter((f) => isSeed(c, f.name)).slice(0, 2);
  const large = b.faces.filter((f) => !mine.includes(f)).sort((p, q) => (q.area ?? 0) - (p.area ?? 0));
  return [...large.slice(0, 10), ...mine].flatMap((f) => (f.centroid && f.area ? [{ name: f.name, area: f.area, centroid: f.centroid, ...(f.plane_normal ? { normal: f.plane_normal } : {}) }] : []));
}
const has = (b: BodySnapshot, c: Copies) => endings(c, b.faces, isSeed).length > 0;

const dressed = new WeakMap<BodySnapshot, { key: string; snap: BodySnapshot }>();
/** Parts with the copies that are drawn on them. */
export function dress(bodies: BodySnapshot[], all: Copies[]): BodySnapshot[] {
  if (!all.length) return bodies;
  return bodies.map((b) => {
    const copies = all.filter((c) => has(b, c));
    if (!copies.length) return b;
    const key = JSON.stringify(copies);
    const old = dressed.get(b);
    if (old?.key === key) return old.snap;
    const snap = { ...b, copies };
    dressed.set(b, { key, snap });
    return snap;
  });
}
/** The copies of the simplified patterns that are in effect. `upTo`: only those before this place in the timeline. */
export const copiesIn = (timeline: TimelineItem[], { upTo = Infinity, without, rolled = false }: { upTo?: number; without?: number; rolled?: boolean } = {}): Copies[] =>
  timeline.flatMap((t) => (t.copies && !t.suppressed && !t.error && (rolled || !t.rolled_back) && t.pos < upTo && t.id !== without ? [t.copies] : []));

/** A part as it is drawn, for its sizes; without simplified patterns that is the part itself. */
export function drawnSize(state: AppState, name: string): { volume: number; area: number; of: (face: number) => number } | null {
  const [b] = dress(state.bodies.filter((x) => x.name === name), copiesIn(state.timeline));
  const m = b?.copies && bodyModel(b);
  return m?.added ? { ...m.added, of: (face) => m.added!.faces.get(face) ?? 0 } : null;
}
/** Why a pattern cannot be drawn, if so. */
export function undrawn(copies: Copies, c: Ctx, editing: { id: number; featurePos: number } | null): string | null {
  return notDrawn(c.bodies, [...copiesIn(c.state.timeline, { upTo: editing?.featurePos, without: editing?.id }), copies], copies);
}
/** What became of patterns that could be drawn when they were made: a later change may have left some without a place. */
export function outOfPlace(state: AppState): Map<number, string> {
  const all = copiesIn(state.timeline);
  // Without their faces it cannot be told yet.
  if (!all.length || state.bodies.some((b) => b.rough)) return new Map();
  return new Map(state.timeline.flatMap((t) => {
    const why = t.copies && all.includes(t.copies) ? notDrawn(state.bodies, all, t.copies) : null;
    return why ? [[t.id, why]] : [];
  }));
}
function notDrawn(bodies: BodySnapshot[], all: Copies[], copies: Copies): string | null {
  let missed = 0;
  let n = 0;
  for (const b of dress(bodies, all)) {
    const at = b.copies?.indexOf(copies) ?? -1;
    if (at < 0) continue;
    const m = bodyModel(b);
    n += m.copied?.[at] ?? 0;
    missed += m.missed?.[at] ?? 0;
  }
  if (!missed) return null;
  if (!n) return 'A simplified pattern needs a whole hole, pocket or boss on a flat face. Turn off Simplified for this pattern.';
  return `${missed === 1 ? '1 instance does' : `${missed.toLocaleString()} instances do`} not fit on the face or overlap${missed === 1 ? 's' : ''} another. Change the pattern or turn off Simplified.`;
}
