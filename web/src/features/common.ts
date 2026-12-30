/** What the feature dialogs are made of: fields, values and selections as the engine takes them. */
import { mmIn, namedIn, valueOf, worth } from './sums';
import { corners } from '../mesh';
import type {
  Accept,
  AppState,
  BodySnapshot,
  Callout,
  PreviewArrow,
  PreviewOp,
  SelectionItem,
  SketchDetail,
  Vec2,
  Vec3,
  Copies,
} from '../types';
import { splitTopLevel } from '../viewer/bodyModel';
import { toCad } from '../viewer/rig';
import { Basis, DEFAULT_FRAMES, frameNormal, linePair, ownRegions, sketchFrame, sketchRegions } from '../viewer/sketchGeom';

export type Values = Record<string, any>;
export type Sels = Record<string, SelectionItem[]>;

export interface Option {
  id: string;
  label: string;
}
export type Field =
  | { t: 'tabs'; key: string; options: Option[]; tight?: boolean }
  | { t: 'box'; key: string; label: string; accept: Accept; max?: number; optional?: boolean; clock?: boolean; flip?: string; whole?: boolean; /** Items as expandable rows in an order that can be changed; the caption of what is inside one. */ list?: string; /** Items have a button that turns them over; its tooltip. */ turns?: string; /** Each item with a quantity. */ counts?: boolean }
  | { t: 'select'; key: string; options: Option[]; label?: string; flip?: string; /** Caption above a full-width list. */ stack?: boolean; /** Caption right-aligned next to a fixed-width list. */ right?: boolean; /** A drawing instead of a caption. */ icon?: string }
  | { t: 'num'; key: string; label: string; unit?: 'mm' | 'deg' | ''; flip?: string; turn?: boolean; /** A drawing instead of the caption, which becomes its tooltip. */ icon?: string; /** Shown until something is typed. */ preset?: string }
  /** Two buttons for how one mate connector sits on another: turned over, and turned round by quarters. */
  | { t: 'facing'; key: string; quarter: string }
  | { t: 'text'; key: string; label: string; hint?: string }
  /** Something that was worked out. */
  | { t: 'info'; key: string; label: string; text: string; tip?: string }
  | { t: 'file'; key: string; label: string; types: string }
  | { t: 'group'; key: string; label: string; kids: Field[] }
  | { t: 'check'; key: string; label: string; kids?: Field[]; expand?: boolean };

export interface Ctx {
  state: AppState;
  /** The model the feature works on: before it, when editing. */
  bodies: BodySnapshot[];
  editing: boolean;
}

export interface Step {
  command: string;
  params: Record<string, any>;
  /** One of several of which some may come to nothing. */
  may?: boolean;
  /** Makes it a hidden sketch with these curves; later steps know it as "@0" and its curves as "@0*". */
  draw?: Step[];
}

export interface Build {
  /** Kept by the studio, not built by the engine: what is sent to /api/meta. `command` is empty then. */
  keep?: Record<string, unknown>;
  command: string;
  params: Record<string, any>;
  op: PreviewOp;
  /** Commands that go before it and belong to the same feature. */
  before?: Step[];
  /** Tried when the engine refuses `command`. */
  or?: Step;
  /** Of a simplified pattern: how the whole of it is built, for when that is needed, and what is drawn until then. */
  full?: Step & { before?: Step[]; or?: Step; copies: Copies };
  /** Commands that prepare the engine and make no feature. */
  setup?: Step[];
  /** Drawn into a sketch in space instead of running `command`. */
  steps?: Step[];
  arrow?: PreviewArrow | null;
  /** A note drawn next to the feature, lying in the sketch plane. */
  callout?: Callout | null;
  /** The number the arrow drags, and which way is positive. */
  drag?: string;
  flip?: string;
  /** Lines its preview shows besides the parts. */
  outline?: Vec3[][];
  /** Isoparametric curves to show on its faces: how many each way. */
  iso?: number;
  /** How many instances a pattern makes, for a question first when there are very many. */
  copies?: number;
  /** Sketches the feature uses up: hidden once it is accepted. */
  consumes: number[];
}

export interface FeatureDef {
  title: string;
  icon: string;
  defaults: Values;
  fields: (v: Values, s: Sels, c: Ctx) => Field[];
  build: (v: Values, s: Sels, c: Ctx) => Build | string | null;
  /** The engine refused what was built: values to try instead, if any. */
  mend?: (v: Values, s: Sels, c: Ctx, error: string) => Values | null;
  /** Reacts to a first selection, the way Onshape switches New to Add. */
  adapt?: (v: Values, s: Sels, c: Ctx, touched: Set<string>) => Values;
  /** Title that follows the values. */
  autoTitle?: (v: Values, c: Ctx, now: string) => string;
}

/* ---------------------------------------------------------------- values */

/** What a number box is worth here: in mm, or in degrees. `fallback` when it is empty or says nothing. */
export function approx(text: unknown, c: Ctx, fallback = 0): number {
  return worth(String(text ?? ''), namedIn(c.state.params), mmIn(c.state.doc.units)) ?? fallback;
}
/** The sizes a dialog starts with, as round numbers of the document's unit: 25 mm becomes 1 in. Holes and threads have sizes of their own. */
export function startIn(defaults: Values, kind: string, unit: string): Values {
  if (unit !== 'in' || /hole|thread/i.test(kind)) return defaults;
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, typeof v === 'string' && /^[\d.]+ mm$/.test(v) ? `${Number((parseFloat(v) / 25).toFixed(4))} in` : v]));
}
export { tidy } from './sums';
export const neg = (e: string) => {
  const m = e.match(/^-\s*([\d.]+\s*\w*)$/);
  if (m) return m[1];
  return /^[\d.]+\s*\w*$/.test(e) ? `-${e}` : `-(${e})`;
};
export const signed = (e: string, minus: boolean) => (minus ? neg(e) : e);
const plainly = (text: unknown, c: Ctx) => valueOf(String(text ?? ''), namedIn(c.state.params), mmIn(c.state.doc.units));
/** What a box without a unit is worth. A variable that is just 3 is a length to the engine; here it is the number. */
export function amount(text: unknown, c: Ctx, fallback = 0): number {
  const n = plainly(text, c);
  return n ? n[0] / mmIn(c.state.doc.units) ** n[1] : fallback;
}
/** The same for the engine: what is worked out from variables goes on following them. */
export const amountRef = (text: unknown, c: Ctx) => (plainly(text, c)?.[1] === 1 ? `(${text})/(1 ${c.state.doc.units})` : String(text));
export const count = (v: unknown, c: Ctx) => Math.max(1, Math.round(amount(v, c, 1)));
export const countRef = (v: unknown, c: Ctx): number | string => (/[a-z]/i.test(String(v)) ? amountRef(v, c) : count(v, c));

/* ---------------------------------------------------------------- selections */

export function detailOf(c: Ctx, id: number | undefined): SketchDetail | null {
  return c.state.sketches.find((s) => Number(s.id) === id)?.detail ?? null;
}
export function planeRef(c: Ctx, s: SelectionItem): unknown {
  if (s.kind === 'face') return { face: s.point, body: s.body, index: s.index };
  return ({ Top: 'XY', Front: 'XZ', Right: 'YZ' } as Record<string, string>)[s.id] ?? s.id;
}
export function planeFrame(c: Ctx, s: SelectionItem) {
  return DEFAULT_FRAMES[s.id] ?? c.state.planes.find((p) => p.name === s.id)?.frame ?? null;
}
export const bodyNames = (list: SelectionItem[] | undefined) => (list || []).map((s) => s.body!).filter(Boolean);
export const nextPart = (c: Ctx) => {
  const used = new Set(c.bodies.map((b) => b.name));
  let n = 1;
  while (used.has(`Part ${n}`)) n++;
  return `Part ${n}`;
};

export interface Profile {
  params: Record<string, any>;
  consumes: number[];
  origin: Vec3;
  normal: Vec3;
}
/** Sketch regions, a whole sketch or planar faces, as the engine's profile arguments. */
export function profile(list: SelectionItem[] | undefined, c: Ctx): Profile | string | null {
  if (!list?.length) return null;
  const faces = list.filter((s) => s.kind === 'face');
  if (faces.length) {
    if (faces.length !== list.length) return 'Part faces and sketch regions cannot be combined in one feature.';
    const f = faces[0];
    return {
      params: faces.length === 1 ? { face: f.point, face_body: f.body } : { faces: faces.map((x) => x.point), face_body: f.body },
      consumes: [],
      origin: centroidOf(f, c) ?? f.point!,
      normal: f.normal ?? [0, 0, 1],
    };
  }
  const id = list[0].sketch!;
  if (list.some((s) => s.sketch !== id)) return 'All regions must come from the same sketch.';
  const detail = detailOf(c, id);
  const frame = sketchFrame(detail);
  if (!detail || !frame) return null;
  const regions = sketchRegions(detail);
  const params: Record<string, any> = { sketch: id };
  const whole = list.some((s) => s.kind === 'sketch');
  const own = ownRegions(detail);
  let first = whole ? own[0] : regions[0];
  // Asked for the whole sketch, the engine leaves out regions with nothing but edges taken from the model.
  const linked = new Set((detail.curves || []).filter((x) => x.link).map((x) => String(x.id)));
  const passedOver = own.some((r) => r.key.split('#')[0].split('+').every((x) => linked.has(x)));
  if (!whole || passedOver || (own.length && own.length < regions.length)) {
    const picks = whole ? own : list.map((s) => regions.find((r) => r.key === s.regionKey));
    if (picks.some((r) => !r)) return 'A selected region no longer exists in the sketch.';
    first = picks[0]!;
    params.exact_regions = true;
    params.profiles = picks.map((r) => {
      const curves = r!.key.split('#')[0].split('+');
      const same = regions.filter((x) => x.key.split('#')[0] === r!.key.split('#')[0]).length;
      return same === 1 ? { curves } : { point: r!.point };
    });
  }
  if (!first) return `${detail.name ?? 'The sketch'} has no closed region.`;
  const basis = new Basis(frame);
  return { params, consumes: [id], origin: toCad(basis.to3(middle(first.outer))), normal: frameNormal(frame) };
}
export function middle(p: Vec2[]): Vec2 {
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
export function centroidOf(s: SelectionItem, c: Ctx): Vec3 | null {
  const b = c.bodies.find((x) => x.name === s.body);
  return b?.faces.find((f) => f.name === s.ref || f.index === s.index)?.centroid ?? null;
}
export const along = (o: Vec3, n: Vec3, k: number): Vec3 => [o[0] + n[0] * k, o[1] + n[1] * k, o[2] + n[2] * k];

/** The part a profile sits on, which Add and Remove work on by default. */
export function hostBody(list: SelectionItem[] | undefined, c: Ctx): string | null {
  const s = list?.[0];
  if (!s) return null;
  if (s.kind === 'face') return s.body ?? null;
  const t = c.state.timeline.find((x) => x.id === s.sketch);
  const plane = t?.ui?.sels?.plane?.[0];
  return plane?.kind === 'face' && c.bodies.some((b) => b.name === plane.body) ? plane.body! : null;
}

export const OPS: Record<string, string> = { new: 'new_body', add: 'join', remove: 'cut', intersect: 'intersect' };
export function operation(v: Values, s: Sels, c: Ctx): Record<string, any> {
  if (v.op === 'new') return { operation: OPS.new, ...(c.editing ? {} : { body_name: nextPart(c) }) };
  const scope = v.mergeAll ? c.bodies.map((b) => b.name) : bodyNames(s.scope);
  return { operation: OPS[v.op], ...(scope.length ? { targets: scope } : {}) };
}
/** New becomes Add for a profile that sits on a part, with that part as the scope. */
export function adaptOp(v: Values, s: Sels, c: Ctx, touched: Set<string>): Values {
  const host = hostBody(s.profiles, c);
  return touched.has('op') ? {} : { op: host ? 'add' : 'new' };
}

/* ---------------------------------------------------------------- field pieces */

export const LOFT_ENDS: Option[] = [
  { id: 'none', label: 'None' },
  { id: 'normal', label: 'Normal to profile' },
  { id: 'matchTangent', label: 'Match tangent' },
  { id: 'matchCurvature', label: 'Match curvature' },
  { id: 'angle', label: 'At an angle' },
];
/** "Show isocurves", with how many each way. */
export const isoField = (label = 'Show isocurves'): Field => ({ t: 'check', key: 'iso', label, kids: [{ t: 'num', key: 'isoN', label: 'Count', unit: '' }] });
export const isoOf = (v: Values, c: Ctx): { iso?: number } => (v.iso ? { iso: Math.min(100, count(v.isoN, c)) } : {});
export const BODY_TABS: Field = {
  t: 'tabs',
  key: 'body',
  options: [
    { id: 'solid', label: 'Solid' },
    { id: 'surface', label: 'Surface' },
    { id: 'thin', label: 'Thin' },
  ],
};
export const OP_TABS: Field = {
  t: 'tabs',
  key: 'op',
  tight: true,
  options: [
    { id: 'new', label: 'New' },
    { id: 'add', label: 'Add' },
    { id: 'remove', label: 'Remove' },
    { id: 'intersect', label: 'Intersect' },
  ],
};
export const NEW_ADD: Field = { t: 'tabs', key: 'op', tight: true, options: [{ id: 'new', label: 'New' }, { id: 'add', label: 'Add' }] };
export const PROFILES: Accept = { kinds: ['region', 'face'], planar: true };
export const PLANAR: Accept = { kinds: ['plane', 'face'], planar: true };
export const AXIS: Accept = { kinds: ['edge', 'sketchCurve', 'face'], axial: true };
export const scope = (v: Values): Field[] =>
  v.op === 'new'
    ? []
    : [
        { t: 'check', key: 'mergeAll', label: 'Merge with all' },
        ...(v.mergeAll ? [] : [{ t: 'box', key: 'scope', label: 'Merge scope', accept: { kinds: ['body'] } } as Field]),
      ];
export const opOf = (v: Values): PreviewOp => (v.op === 'new' ? 'new' : v.op);

/** An axis pick as the engine takes it. */
export function axisRef(s: SelectionItem): unknown {
  // Of sketch curves the engine takes lines only.
  if (s.kind === 'sketchCurve') return s.axis && !s.dir ? { ...s.axis } : { sketch: s.sketch, curve: s.ref };
  return { [s.kind]: s.point, body: s.body };
}

export const patternFields = (what: string): Field[] => [
  {
    t: 'select',
    key: 'type',
    options: [
      { id: 'part', label: `Part ${what}` },
      { id: 'feature', label: `Feature ${what}` },
      { id: 'face', label: `Face ${what}` },
    ],
  },
];
export const seedBox = (v: Values, verb: string): Field[] =>
  v.type === 'part'
    ? [NEW_ADD, { t: 'box', key: 'seeds', label: `Entities to ${verb}`, accept: { kinds: ['body'] } }]
    : v.type === 'feature'
    ? [{ t: 'box', key: 'features', label: `Features to ${verb}`, accept: { kinds: ['feature'] } }]
    : [{ t: 'box', key: 'faces', label: `Faces to ${verb}`, accept: { kinds: ['face'] } }];
export function seeds(v: Values, s: Sels): Record<string, any> | null {
  if (v.type === 'part') return s.seeds?.length ? { bodies: bodyNames(s.seeds), join: v.op === 'add' } : null;
  if (v.type === 'feature') return s.features?.length ? { features: s.features.map((f) => f.id) } : null;
  return s.faces?.length ? { faces: s.faces.map((f) => f.point), body: s.faces[0].body } : null;
}

/** A point pick as the engine follows it. */
export function pointRef(s: SelectionItem): Record<string, any> {
  if (s.kind === 'vertex') return { vertex: s.point, body: s.body };
  if (s.kind === 'sketchPoint' && !s.space) return { sketch: s.sketch, point: s.ref };
  return { point: s.point ?? [0, 0, 0] };
}
/** An edge or curve pick as construction commands take it. */
export const lineRef = (s: SelectionItem): Record<string, any> => (s.kind === 'edge' ? { edge: s.point, body: s.body } : s.kind === 'sketchCurve' ? { sketch: s.sketch, curve: s.ref } : { face: s.point, body: s.body });

export const facePoints = (list: SelectionItem[]) => list.map((f) => f.point);
/** The engine works on the faces of one part at a time: a step for each part. */
export function eachPart(faces: SelectionItem[], step: (own: SelectionItem[], body: string) => Step): Step & { before?: Step[] } {
  const steps = [...new Set(faces.map((f) => f.body!))].map((body) => step(faces.filter((f) => f.body === body), body));
  return { ...steps[steps.length - 1], ...(steps.length > 1 ? { before: steps.slice(0, -1) } : {}) };
}
/** Edges, with a face standing for all the edges around it. */
export function edgeRefs(list: SelectionItem[] | undefined, c: Ctx): Array<{ body: string; index: number }> {
  const out: Array<{ body: string; index: number }> = [];
  for (const s of list || []) {
    if (s.kind === 'edge') out.push({ body: s.body!, index: s.index! });
    else {
      const b = c.bodies.find((x) => x.name === s.body);
      for (const e of b?.edges || []) {
        const sides = String(e.name).split('|');
        if (sides.length > 1 && s.ref && String(e.name).includes(s.ref) && b!.mesh.sides.length) out.push({ body: b!.name, index: e.index });
      }
    }
  }
  return out.filter((e, i) => out.findIndex((x) => x.body === e.body && x.index === e.index) === i);
}
/**
 * Edges that are worked on in turns, one turn after the other: what each step takes. A step gives the edges of its part
 * new numbers, so later steps find theirs by place, one part at a time.
 */
export function inTurns(turns: Array<Array<{ body: string; index: number }>>, c: Ctx): Array<{ turn: number; edges: unknown[]; body?: string }> {
  const changed = new Set<string>();
  const out: Array<{ turn: number; edges: unknown[]; body?: string }> = [];
  for (const [turn, list] of turns.entries()) {
    const names = [...new Set(list.map((e) => e.body))];
    for (const body of names.filter((n) => changed.has(n))) out.push({ turn, body, edges: list.filter((e) => e.body === body).map((e) => edgeMid(e, c)).filter(Boolean) });
    const rest = list.filter((e) => !changed.has(e.body));
    if (rest.length) out.push({ turn, edges: rest });
    names.forEach((n) => changed.add(n));
  }
  return out;
}
export const edgeMid = (e: { body: string; index: number }, c: Ctx): Vec3 | undefined => c.bodies.find((b) => b.name === e.body)?.edges.find((x) => x.index === e.index)?.mid;
/** The fillet and chamfer arrow starts at an edge and leans into the part's corner. */
export function edgeArrow(s: SelectionItem | undefined, c: Ctx): PreviewArrow | null {
  if (!s?.point) return null;
  const b = c.bodies.find((x) => x.name === s.body);
  const e = b?.edges.find((x) => x.index === s.index);
  if (s.kind === 'face') return null;
  if (!b || !e) return null;
  const at = (e.mid ?? s.point) as Vec3;
  const sides = splitTopLevel(e.name || '').map((n) => outward(b, b.faces.find((f) => f.name === n)?.index, at));
  const [p, q] = sides;
  if (!p || !q) return null;
  const sum: Vec3 = [p.n[0] + q.n[0], p.n[1] + q.n[1], p.n[2] + q.n[2]];
  const len = Math.hypot(...sum);
  if (len < 1e-6) return null;
  // Into the material at an outside corner, out of it at an inside one.
  const inside = p.n[0] * q.t[0] + p.n[1] * q.t[1] + p.n[2] * q.t[2] > 1e-3;
  const k = (inside ? 1 : -1) / len;
  return { origin: at, dir: [sum[0] * k, sum[1] * k, sum[2] * k] };
}
/** Normal of a face next to a point on its rim, and the way from there into the face. */
export function outward(b: BodySnapshot, face: number | undefined, at: Vec3): { n: Vec3; t: Vec3 } | null {
  let best = Infinity;
  let out: { n: Vec3; t: Vec3 } | null = null;
  if (face === undefined) return null;
  corners(b, face).forEach(([x, y, z]) => {
    const mid: Vec3 = [(x[0] + y[0] + z[0]) / 3, (x[1] + y[1] + z[1]) / 3, (x[2] + y[2] + z[2]) / 3];
    const near = (u: Vec3, v: Vec3) => Math.hypot((u[0] + v[0]) / 2 - at[0], (u[1] + v[1]) / 2 - at[1], (u[2] + v[2]) / 2 - at[2]);
    const d = Math.min(near(x, y), near(y, z), near(z, x), ...[x, y, z].map((v) => Math.hypot(v[0] - at[0], v[1] - at[1], v[2] - at[2])));
    if (d >= best) return;
    const u: Vec3 = [y[0] - x[0], y[1] - x[1], y[2] - x[2]];
    const w: Vec3 = [z[0] - x[0], z[1] - x[1], z[2] - x[2]];
    const n: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n);
    if (l < 1e-9) return;
    best = d;
    out = { n: [n[0] / l, n[1] / l, n[2] / l], t: [mid[0] - at[0], mid[1] - at[1], mid[2] - at[2]] };
  });
  return out;
}

/** A direction from an edge, a sketch line, or the normal of something flat. */
export function direction(s: SelectionItem, c: Ctx): Vec3 | null {
  if (s.dir) return s.dir;
  if (s.kind === 'face' && s.surfaceType !== 'plane' && s.axis) return s.axis.dir;
  if (s.kind === 'plane') {
    const f = planeFrame(c, s);
    return f && frameNormal(f);
  }
  if (s.kind === 'sketchCurve') {
    const d = detailOf(c, s.sketch);
    const k = d?.curves?.find((x) => x.id === s.ref);
    const frame = sketchFrame(d);
    const l = k && linePair(k);
    if (!l || !frame) return null;
    const b = new Basis(frame);
    return toCad(b.to3(l[1]).sub(b.to3(l[0])).normalize());
  }
  return s.normal ?? null;
}
