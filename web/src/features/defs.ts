import type {
  Accept,
  AppState,
  BodySnapshot,
  Callout,
  DialogKind,
  PreviewArrow,
  PreviewOp,
  SelectionItem,
  SketchDetail,
  Vec2,
  Vec3,
} from '../types';
import * as THREE from 'three';
import { bodyModel, splitTopLevel } from '../viewer/bodyModel';
import { throughAll } from '../viewer/pick';
import { toCad } from '../viewer/rig';
import { Basis, DEFAULT_FRAMES, frameNormal, linePair, ownRegions, sketchFrame, sketchRegions } from '../viewer/sketchGeom';

export type Values = Record<string, any>;
export type Sels = Record<string, SelectionItem[]>;

export interface Option {
  id: string;
  label: string;
  /** Why it cannot be used; grays it out. */
  off?: string;
}
export type Field =
  | { t: 'tabs'; key: string; options: Option[]; tight?: boolean }
  | { t: 'box'; key: string; label: string; accept: Accept; max?: number; optional?: boolean; clock?: boolean; flip?: string; whole?: boolean; off?: string; /** Items as expandable rows in an order that can be changed; the caption of what is inside one. */ list?: string }
  | { t: 'select'; key: string; options: Option[]; label?: string; flip?: string; /** Caption above a full-width list. */ stack?: boolean; /** Caption right-aligned next to a fixed-width list. */ right?: boolean; /** A drawing instead of a caption. */ icon?: string }
  | { t: 'num'; key: string; label: string; unit?: 'mm' | 'deg' | ''; flip?: string; turn?: boolean; plusMinus?: boolean; /** A drawing instead of the caption, which becomes its tooltip. */ icon?: string; off?: string }
  | { t: 'group'; key: string; label: string; kids: Field[] }
  | { t: 'check'; key: string; label: string; off?: string; kids?: Field[]; expand?: boolean };

export interface Ctx {
  state: AppState;
  /** The model the feature works on: before it, when editing. */
  bodies: BodySnapshot[];
  editing: boolean;
}

export interface Build {
  command: string;
  params: Record<string, any>;
  op: PreviewOp;
  arrow?: PreviewArrow | null;
  /** A note drawn next to the feature, lying in the sketch plane. */
  callout?: Callout | null;
  /** The number the arrow drags, and which way is positive. */
  drag?: string;
  flip?: string;
  /** Sketches the feature uses up: hidden once it is accepted. */
  consumes: number[];
}

export interface FeatureDef {
  title: string;
  icon: string;
  defaults: Values;
  fields: (v: Values, s: Sels, c: Ctx) => Field[];
  build: (v: Values, s: Sels, c: Ctx) => Build | string | null;
  /** Reacts to a first selection, the way Onshape switches New to Add. */
  adapt?: (v: Values, s: Sels, c: Ctx, touched: Set<string>) => Values;
  /** Title that follows the values. */
  autoTitle?: (v: Values) => string;
}

/* ---------------------------------------------------------------- values */

const UNITS: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
/** A number to place previews with; the engine evaluates the expression itself. */
export function approx(text: unknown, c: Ctx, fallback = 0): number {
  const t = String(text ?? '').trim();
  const m = t.match(/^([-+]?[\d.]+)\s*([a-z"°]*)$/i);
  if (m) return Number(m[1]) * (UNITS[m[2].toLowerCase()] ?? 1);
  const p = c.state.params.find((x) => x.name === t.replace(/^#/, ''));
  return p?.value ?? fallback;
}
/** Finishes what was typed: a bare number gets its unit. Null: not something that can be evaluated. */
export function tidy(text: string, unit: string): string | null {
  const t = text.trim().replace(/#/g, '');
  if (!t) return null;
  if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return unit ? `${Number(t)} ${unit}` : String(Number(t));
  if (/^[-+]?(\d+\.?\d*|\.\d+)\s*(mm|cm|m|in|ft|deg|rad|°|")$/.test(t)) return t.replace(/^([-+]?[\d.]+)\s*/, '$1 ').replace('°', 'deg').replace('"', 'in');
  return /^[\w\s.+\-*/()^,]+$/.test(t) && /[a-z0-9)]$/i.test(t) ? t : null;
}
const neg = (e: string) => {
  const m = e.match(/^-\s*([\d.]+\s*\w*)$/);
  if (m) return m[1];
  return /^[\d.]+\s*\w*$/.test(e) ? `-${e}` : `-(${e})`;
};
const signed = (e: string, minus: boolean) => (minus ? neg(e) : e);
const count = (v: unknown) => Math.max(1, Math.round(Number(String(v).match(/[\d.]+/)?.[0] ?? 1)));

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
const bodyNames = (list: SelectionItem[] | undefined) => (list || []).map((s) => s.body!).filter(Boolean);
export const nextPart = (c: Ctx) => {
  const used = new Set(c.bodies.map((b) => b.name));
  let n = 1;
  while (used.has(`Part ${n}`)) n++;
  return `Part ${n}`;
};

interface Profile {
  params: Record<string, any>;
  consumes: number[];
  origin: Vec3;
  normal: Vec3;
}
/** Sketch regions, a whole sketch or planar faces, as the engine's profile arguments. */
function profile(list: SelectionItem[] | undefined, c: Ctx): Profile | string | null {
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
function middle(p: Vec2[]): Vec2 {
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
function centroidOf(s: SelectionItem, c: Ctx): Vec3 | null {
  const b = c.bodies.find((x) => x.name === s.body);
  return b?.faces.find((f) => f.name === s.ref || f.index === s.index)?.centroid ?? null;
}
const along = (o: Vec3, n: Vec3, k: number): Vec3 => [o[0] + n[0] * k, o[1] + n[1] * k, o[2] + n[2] * k];

/** The part a profile sits on, which Add and Remove work on by default. */
function hostBody(list: SelectionItem[] | undefined, c: Ctx): string | null {
  const s = list?.[0];
  if (!s) return null;
  if (s.kind === 'face') return s.body ?? null;
  const t = c.state.timeline.find((x) => x.id === s.sketch);
  const plane = t?.ui?.sels?.plane?.[0];
  return plane?.kind === 'face' && c.bodies.some((b) => b.name === plane.body) ? plane.body! : null;
}

const OPS: Record<string, string> = { new: 'new_body', add: 'join', remove: 'cut', intersect: 'intersect' };
function operation(v: Values, s: Sels, c: Ctx): Record<string, any> {
  if (v.op === 'new') return { operation: OPS.new, ...(c.editing ? {} : { body_name: nextPart(c) }) };
  const scope = v.mergeAll ? c.bodies.map((b) => b.name) : bodyNames(s.scope);
  return { operation: OPS[v.op], ...(scope.length ? { targets: scope } : {}) };
}
/** New becomes Add for a profile that sits on a part, with that part as the scope. */
function adaptOp(v: Values, s: Sels, c: Ctx, touched: Set<string>): Values {
  const host = hostBody(s.profiles, c);
  return touched.has('op') ? {} : { op: host ? 'add' : 'new' };
}

/* ---------------------------------------------------------------- field pieces */

const GAP = 'Not available in SolidCraft';
const LOFT_MAGNITUDE = 'SolidCraft has one fixed magnitude';
const LOFT_ENDS: Option[] = [
  { id: 'none', label: 'None' },
  { id: 'normal', label: 'Normal to profile' },
  { id: 'tangent', label: 'Tangent to profile', off: GAP },
  { id: 'matchTangent', label: 'Match tangent', off: GAP },
  { id: 'matchCurvature', label: 'Match curvature', off: GAP },
  { id: 'normalDir', label: 'Normal direction', off: GAP },
  { id: 'tangentDir', label: 'Tangent direction', off: GAP },
];
const bodyTabs = (...off: string[]): Field => ({
  t: 'tabs',
  key: 'body',
  options: [
    { id: 'solid', label: 'Solid' },
    { id: 'surface', label: 'Surface', off: off.includes('surface') ? GAP : undefined },
    { id: 'thin', label: 'Thin', off: off.includes('thin') ? GAP : undefined },
  ],
});
const OP_TABS: Field = {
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
const PROFILES: Accept = { kinds: ['region', 'face'], planar: true };
const PLANAR: Accept = { kinds: ['plane', 'face'], planar: true };
const AXIS: Accept = { kinds: ['edge', 'sketchCurve', 'face'], axial: true };
const scope = (v: Values): Field[] =>
  v.op === 'new'
    ? []
    : [
        { t: 'check', key: 'mergeAll', label: 'Merge with all' },
        ...(v.mergeAll ? [] : [{ t: 'box', key: 'scope', label: 'Merge scope', accept: { kinds: ['body'] } } as Field]),
      ];
const opOf = (v: Values): PreviewOp => (v.op === 'new' ? 'new' : v.op);

/** An axis pick as the engine takes it. */
function axisRef(s: SelectionItem): unknown {
  if (s.kind === 'sketchCurve') return { sketch: s.sketch, curve: s.ref };
  return { [s.kind]: s.point, body: s.body };
}

const patternFields = (what: string): Field[] => [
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
const seedBox = (v: Values, verb: string): Field[] =>
  v.type === 'part'
    ? [OP_TABS, { t: 'box', key: 'seeds', label: `Entities to ${verb}`, accept: { kinds: ['body'] } }]
    : v.type === 'feature'
    ? [{ t: 'box', key: 'features', label: `Features to ${verb}`, accept: { kinds: ['feature'] } }]
    : [{ t: 'box', key: 'faces', label: `Faces to ${verb}`, accept: { kinds: ['face'] } }];
function seeds(v: Values, s: Sels): Record<string, any> | null {
  if (v.type === 'part') return s.seeds?.length ? { bodies: bodyNames(s.seeds), join: v.op === 'add' } : null;
  if (v.type === 'feature') return s.features?.length ? { features: s.features.map((f) => f.id) } : null;
  return s.faces?.length ? { faces: s.faces.map((f) => f.point), body: s.faces[0].body } : null;
}

const facePoints = (list: SelectionItem[]) => list.map((f) => f.point);
/** Edges, with a face standing for all the edges around it. */
function edgeRefs(list: SelectionItem[] | undefined, c: Ctx): Array<{ body: string; index: number }> {
  const out: Array<{ body: string; index: number }> = [];
  for (const s of list || []) {
    if (s.kind === 'edge') out.push({ body: s.body!, index: s.index! });
    else {
      const b = c.bodies.find((x) => x.name === s.body);
      for (const e of b?.edges || []) {
        const sides = String(e.name).split('|');
        if (sides.length > 1 && s.ref && String(e.name).includes(s.ref) && b!.edgeSegments.length) out.push({ body: b!.name, index: e.index });
      }
    }
  }
  return out.filter((e, i) => out.findIndex((x) => x.body === e.body && x.index === e.index) === i);
}
/** The fillet and chamfer arrow starts at an edge and leans into the part's corner. */
function edgeArrow(s: SelectionItem | undefined, c: Ctx): PreviewArrow | null {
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
function outward(b: BodySnapshot, face: number | undefined, at: Vec3): { n: Vec3; t: Vec3 } | null {
  let best = Infinity;
  let out: { n: Vec3; t: Vec3 } | null = null;
  b.triangles.forEach((tri, i) => {
    if (b.triFaceIds[i] !== face) return;
    const [x, y, z] = tri.map((k) => b.positions[k]);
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

/* ---------------------------------------------------------------- features */

const extrudeEnd = (key: string, scopeOff: boolean): Option[] => [
  { id: 'blind', label: 'Blind' },
  { id: 'next', label: 'Up to next', off: key === 'end2' ? GAP : undefined },
  { id: 'face', label: 'Up to face' },
  { id: 'part', label: 'Up to part', off: scopeOff ? GAP : undefined },
  { id: 'vertex', label: 'Up to vertex' },
  { id: 'all', label: 'Through all' },
];

export const FEATURES: Partial<Record<DialogKind, FeatureDef>> = {
  extrude: {
    title: 'Extrude',
    icon: 'extrude',
    defaults: {
      body: 'solid', op: 'new', end: 'blind', flip: false, depth: '25 mm', startOn: false, start: '0 mm', symmetric: false,
      draft: false, draftAngle: '3 deg', draftFlip: false, second: false, end2: 'blind', depth2: '25 mm', mergeAll: false, thick: '1 mm',
    },
    adapt: adaptOp,
    fields: (v) => [
      bodyTabs(),
      ...(v.body === 'surface' ? [] : [OP_TABS]),
      v.body === 'surface' || v.body === 'thin'
        ? { t: 'box', key: 'profiles', label: v.body === 'thin' ? 'Faces and sketch curves to extrude' : 'Edges and sketch curves to extrude', accept: v.body === 'thin' ? { kinds: ['region', 'face', 'sketchCurve'], planar: true } : { kinds: ['sketchCurve', 'region'] }, whole: true }
        : { t: 'box', key: 'profiles', label: 'Faces and sketch regions to extrude', accept: PROFILES, whole: true },
      ...(v.body === 'thin' ? [{ t: 'num', key: 'thick', label: 'Thickness', unit: 'mm' } as Field] : []),
      { t: 'select', key: 'end', options: extrudeEnd('end', true), flip: 'flip' },
      ...(v.end === 'blind' ? [{ t: 'num', key: 'depth', label: 'Depth', unit: 'mm', plusMinus: true } as Field] : []),
      ...(v.end === 'face' ? [{ t: 'box', key: 'to', label: 'Up to face', accept: { kinds: ['face', 'plane'] }, max: 1 } as Field] : []),
      ...(v.end === 'vertex' ? [{ t: 'box', key: 'to', label: 'Up to vertex', accept: { kinds: ['vertex', 'sketchPoint'] }, max: 1 } as Field] : []),
      ...(['next', 'face', 'vertex'].includes(v.end) ? [{ t: 'check', key: 'gap', label: 'Offset distance', off: 'Planned' } as Field] : []),
      { t: 'check', key: 'dir', label: 'Direction', off: 'SolidCraft extrudes along the sketch normal only', expand: true },
      { t: 'check', key: 'startOn', label: 'Starting offset', expand: true, kids: [{ t: 'num', key: 'start', label: 'Distance', unit: 'mm' }] },
      ...(v.end === 'blind' || v.end === 'all' ? [{ t: 'check', key: 'symmetric', label: 'Symmetric' } as Field] : []),
      { t: 'check', key: 'draft', label: 'Draft', kids: [{ t: 'num', key: 'draftAngle', label: 'Draft angle', unit: 'deg', flip: 'draftFlip' }] },
      ...(v.symmetric
        ? []
        : [
            {
              t: 'check', key: 'second', label: 'Second end position', expand: true,
              kids: [
                { t: 'select', key: 'end2', options: extrudeEnd('end2', true).filter((o) => ['blind', 'all'].includes(o.id)) },
                ...(v.end2 === 'blind' ? [{ t: 'num', key: 'depth2', label: 'Depth', unit: 'mm' }] : []),
              ],
            } as Field,
          ]),
      ...(v.body === 'surface' ? [] : scope(v)),
    ],
    build: (v, s, c) => {
      const curves = (s.profiles || []).filter((x) => x.kind === 'sketchCurve');
      let p: Profile | string | null;
      if (curves.length) {
        const frame = sketchFrame(detailOf(c, curves[0].sketch));
        p = frame
          ? { params: { sketch: curves[0].sketch, curves: curves.map((x) => x.ref) }, consumes: [curves[0].sketch!], origin: curves[0].point!, normal: frameNormal(frame) }
          : null;
      } else p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      const params: Record<string, any> = { ...p.params };
      const sign = v.flip ? -1 : 1;
      let reach = approx(v.depth, c, 25);
      if (v.end === 'blind') params.distance = v.depth;
      else if (v.end === 'next') params.to_next = true;
      else if (v.end === 'all') params.through_all = true;
      else {
        const to = s.to?.[0];
        if (!to) return null;
        if (to.kind === 'plane') return 'SolidCraft extrudes up to part faces; pick a face instead of a plane.';
        params.to = to.point;
        if (v.end === 'face') params.extend_to_face = true;
      }
      params.direction = v.symmetric && (v.end === 'blind' || v.end === 'all') ? 'symmetric' : v.flip ? 'negative' : 'positive';
      if (v.symmetric) reach /= 2;
      if (v.second && !v.symmetric) {
        if (v.end2 === 'all') params.through_all2 = true;
        else params.distance2 = v.depth2;
      }
      if (v.startOn) params.start_offset = v.start;
      if (v.draft) params.taper = signed(v.draftAngle, !v.draftFlip);
      if (v.body === 'thin') Object.assign(params, { thin: true, thickness: v.thick });
      if (v.body !== 'surface') Object.assign(params, operation(v, s, c));
      return {
        command: v.body === 'surface' ? 'surface.extrude' : 'solid.extrude',
        params,
        op: v.body === 'surface' ? 'new' : opOf(v),
        arrow: { origin: along(p.origin, p.normal, v.end === 'blind' ? reach * sign : 0), dir: along([0, 0, 0], p.normal, sign) },
        drag: v.end === 'blind' ? 'depth' : undefined,
        flip: 'flip',
        consumes: p.consumes,
      };
    },
  },

  revolve: {
    title: 'Revolve',
    icon: 'revolve',
    defaults: { body: 'solid', op: 'new', full: true, type: 'one', flip: false, angle: '30 deg', angle2: '30 deg', mergeAll: false },
    adapt: adaptOp,
    fields: (v) => [
      bodyTabs('thin'),
      ...(v.body === 'surface' ? [] : [OP_TABS]),
      { t: 'box', key: 'profiles', label: 'Faces and sketch regions to revolve', accept: PROFILES, whole: true },
      { t: 'box', key: 'axis', label: 'Revolve axis', accept: AXIS, max: 1, clock: true },
      { t: 'check', key: 'full', label: 'Full revolve' },
      ...(v.full
        ? []
        : ([
            {
              t: 'select', key: 'type', flip: 'flip',
              options: [
                { id: 'one', label: 'One direction' },
                { id: 'sym', label: 'Symmetric' },
                { id: 'two', label: 'Two directions' },
              ],
            },
            { t: 'num', key: 'angle', label: 'Revolve angle', unit: 'deg' },
            ...(v.type === 'two' ? [{ t: 'num', key: 'angle2', label: 'Second angle', unit: 'deg' }] : []),
          ] as Field[])),
      ...(v.body === 'surface' ? [] : scope(v)),
    ],
    build: (v, s, c) => {
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      if (!s.axis?.length) return null;
      const params: Record<string, any> = { ...p.params, axis: axisRef(s.axis[0]), angle: v.full ? '360 deg' : signed(v.angle, v.flip) };
      if (!v.full && v.type === 'sym') params.direction = 'symmetric';
      if (!v.full && v.type === 'two') params.angle2 = v.angle2;
      if (v.body !== 'surface') Object.assign(params, operation(v, s, c));
      return { command: v.body === 'surface' ? 'surface.revolve' : 'solid.revolve', params, op: v.body === 'surface' ? 'new' : opOf(v), flip: 'flip', consumes: p.consumes };
    },
  },

  sweep: {
    title: 'Sweep',
    icon: 'sweep',
    defaults: { body: 'solid', op: 'new', keep: 'perpendicular', twistOn: false, twist: '0 deg', mergeAll: false },
    adapt: adaptOp,
    fields: (v) => [
      bodyTabs('surface', 'thin'),
      OP_TABS,
      { t: 'box', key: 'profiles', label: 'Faces and sketch regions to sweep', accept: PROFILES, whole: true },
      { t: 'box', key: 'path', label: 'Sweep path', accept: { kinds: ['sketchCurve', 'edge'] }, whole: true },
      {
        t: 'select', key: 'keep', label: 'Profile control',
        options: [
          { id: 'perpendicular', label: 'None' },
          { id: 'parallel', label: 'Keep profile orientation' },
        ],
      },
      { t: 'check', key: 'twistOn', label: 'Twist', kids: [{ t: 'num', key: 'twist', label: 'Twist angle', unit: 'deg' }] },
      ...scope(v),
    ],
    build: (v, s, c) => {
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      const path = s.path || [];
      if (!path.length) return null;
      const params: Record<string, any> = { ...p.params, orientation: v.keep, ...operation(v, s, c) };
      const consumes = [...p.consumes];
      if (path[0].kind === 'edge') Object.assign(params, { path_body: path[0].body, path_edges: path.map((e) => e.point) });
      else if (path[0].kind === 'sketch') {
        const d = detailOf(c, path[0].sketch);
        Object.assign(params, { path_sketch: path[0].sketch, path: (d?.curves || []).filter((k) => !k.construction).map((k) => k.id) });
        consumes.push(path[0].sketch!);
      } else {
        Object.assign(params, { path_sketch: path[0].sketch, path: path.map((e) => ({ sketch: e.sketch, curve: e.ref })) });
        consumes.push(...new Set(path.map((e) => e.sketch!)));
      }
      if (v.twistOn) params.twist = v.twist;
      return { command: 'solid.sweep', params, op: opOf(v), consumes };
    },
  },

  loft: {
    title: 'Loft',
    icon: 'loft',
    defaults: { body: 'solid', op: 'new', startEnd: 'none', startMag: '1', endEnd: 'none', endMag: '1', mergeAll: false },
    fields: (v) => [
      bodyTabs('surface', 'thin'),
      OP_TABS,
      { t: 'box', key: 'profiles', label: 'Profiles', accept: { kinds: ['region', 'face', 'sketchPoint'], planar: true }, whole: true, list: 'Faces and sketch regions' },
      {
        t: 'group', key: 'ends', label: 'End conditions',
        kids: [
          { t: 'select', key: 'startEnd', label: 'Start profile condition', stack: true, options: LOFT_ENDS },
          ...(v.startEnd === 'normal' ? [{ t: 'num', key: 'startMag', label: 'Start magnitude', unit: '', off: LOFT_MAGNITUDE } as Field] : []),
          { t: 'select', key: 'endEnd', label: 'End profile condition', stack: true, options: LOFT_ENDS },
          ...(v.endEnd === 'normal' ? [{ t: 'num', key: 'endMag', label: 'End magnitude', unit: '', off: LOFT_MAGNITUDE } as Field] : []),
        ],
      },
      { t: 'check', key: 'guides', label: 'Guides and continuity', kids: [{ t: 'box', key: 'rails', label: 'Guides', accept: { kinds: ['sketchCurve'] } }] },
      { t: 'check', key: 'path', label: 'Path', off: GAP },
      { t: 'check', key: 'connections', label: 'Connections', off: 'Planned: SolidCraft supports connectors', expand: true },
      { t: 'check', key: 'iso', label: 'Show isocurves', off: GAP },
      ...scope(v),
    ],
    build: (v, s, c) => {
      const list = s.profiles || [];
      if (list.length < 2) return null;
      const consumes = new Set<number>();
      const sections = list.map((x) => {
        if (x.kind === 'face') return { face: x.point, body: x.body };
        consumes.add(x.sketch!);
        if (x.kind === 'sketchPoint') return { sketch: x.sketch, point: x.ref };
        const p = profile([x], c);
        return p && typeof p !== 'string' ? { sketch: x.sketch, ...(p.params.profiles ? { profiles: p.params.profiles } : {}) } : { sketch: x.sketch };
      });
      const params: Record<string, any> = { sections, exact_regions: true, ...operation(v, s, c) };
      const ends = [v.startEnd, v.endEnd].map((x) => (x === 'normal' ? 'g1' : 'g0'));
      if (ends.includes('g1')) {
        if (v.guides && s.rails?.length) return 'SolidCraft cannot combine guides with end conditions.';
        params.continuity = ends;
      }
      if (v.guides && s.rails?.length) {
        const bySketch = new Map<number, string[]>();
        for (const r of s.rails) bySketch.set(r.sketch!, [...(bySketch.get(r.sketch!) || []), r.ref!]);
        params.rails = [...bySketch].map(([sketch, curves]) => ({ sketch, curves }));
        for (const k of bySketch.keys()) consumes.add(k);
      }
      return { command: 'solid.loft', params, op: opOf(v), consumes: [...consumes] };
    },
  },

  thicken: {
    title: 'Thicken',
    icon: 'thicken',
    defaults: { op: 'new', thick: '5 mm', flip: false, both: false, mergeAll: false },
    fields: (v) => [
      OP_TABS,
      { t: 'box', key: 'seeds', label: 'Surfaces to thicken', accept: { kinds: ['body'] } },
      { t: 'check', key: 'both', label: 'Symmetric' },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm', flip: 'flip' },
      ...scope(v),
    ],
    build: (v, s, c) =>
      s.seeds?.length
        ? {
            command: 'surface.thicken',
            params: { bodies: bodyNames(s.seeds), thickness: signed(v.thick, v.flip), symmetric: v.both || undefined, ...operation(v, s, c) },
            op: opOf(v),
            flip: 'flip',
            consumes: [],
          }
        : null,
  },

  fillet: {
    title: 'Fillet',
    icon: 'fillet',
    defaults: { type: 'edge', tangent: true, measure: 'radius', control: 'distance', radius: '2.5 mm', overflow: true, smooth: false },
    fields: () => [
      { t: 'tabs', key: 'type', options: [{ id: 'edge', label: 'Edge' }, { id: 'full', label: 'Full round', off: GAP }] },
      { t: 'box', key: 'edges', label: 'Entities to fillet', accept: { kinds: ['edge', 'face'] } },
      { t: 'check', key: 'tangent', label: 'Tangent propagation' },
      { t: 'select', key: 'measure', label: 'Measurement', options: [{ id: 'radius', label: 'Radius' }, { id: 'width', label: 'Width', off: GAP }] },
      {
        t: 'select', key: 'control', label: 'Control',
        options: [{ id: 'distance', label: 'Distance' }, { id: 'conic', label: 'Conic', off: GAP }, { id: 'curvature', label: 'Curvature', off: GAP }],
      },
      { t: 'num', key: 'radius', label: 'Radius', unit: 'mm', plusMinus: true },
      { t: 'check', key: 'asym', label: 'Asymmetric', off: GAP },
      { t: 'check', key: 'partial', label: 'Partial fillet', off: GAP, expand: true },
      { t: 'check', key: 'variable', label: 'Variable fillet', off: 'Planned: SolidCraft supports variable radii', expand: true },
      { t: 'check', key: 'overflow', label: 'Allow edge overflow', expand: true },
      { t: 'check', key: 'smooth', label: 'Smooth fillet corners', expand: true },
    ],
    build: (v, s, c) => {
      const edges = edgeRefs(s.edges, c);
      if (!edges.length) return null;
      return {
        command: 'solid.fillet',
        params: { edges, radius: v.radius, tangent_chain: v.tangent, overflow: v.overflow ? 'keep_edges' : 'rolling_ball', ...(v.smooth ? { smooth: true } : {}) },
        op: 'modify',
        arrow: edgeArrow(s.edges[0], c),
        drag: 'radius',
        consumes: [],
      };
    },
  },

  chamfer: {
    title: 'Chamfer',
    icon: 'chamfer',
    defaults: { measure: 'offset', type: 'two', d1: '5 mm', d2: '5 mm', angle: '45 deg', flip: false, tangent: true },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Entities to chamfer', accept: { kinds: ['edge', 'face'] } },
      { t: 'select', key: 'measure', label: 'Measurement', options: [{ id: 'offset', label: 'Offset' }, { id: 'tangent', label: 'Tangent', off: GAP }] },
      {
        t: 'select', key: 'type', label: 'Chamfer type', stack: true,
        options: [{ id: 'equal', label: 'Equal distance' }, { id: 'two', label: 'Two distances' }, { id: 'angle', label: 'Distance and angle' }],
      },
      { t: 'num', key: 'd1', label: v.type === 'two' ? 'Distance 1' : 'Distance', unit: 'mm', plusMinus: true, flip: v.type === 'equal' ? undefined : 'flip' },
      ...(v.type === 'two' ? [{ t: 'num', key: 'd2', label: 'Distance 2', unit: 'mm', plusMinus: true } as Field] : []),
      ...(v.type === 'angle' ? [{ t: 'num', key: 'angle', label: 'Angle', unit: 'deg', plusMinus: true } as Field] : []),
      ...(v.type === 'equal' ? [] : [{ t: 'box', key: 'overrides', label: 'Direction overrides', accept: { kinds: ['edge'] }, optional: true, off: GAP } as Field]),
      { t: 'check', key: 'tangent', label: 'Tangent propagation' },
    ],
    build: (v, s, c) => {
      const edges = edgeRefs(s.edges, c);
      if (!edges.length) return null;
      return {
        command: 'solid.chamfer',
        params: {
          edges, distance: v.d1, tangent_chain: v.tangent,
          ...(v.type === 'two' ? { distance2: v.d2, flip: v.flip } : {}),
          ...(v.type === 'angle' ? { angle: v.angle, flip: v.flip } : {}),
        },
        op: 'modify',
        arrow: edgeArrow(s.edges[0], c),
        drag: 'd1',
        flip: 'flip',
        consumes: [],
      };
    },
  },

  draft: {
    title: 'Draft',
    icon: 'draft',
    defaults: { angle: '3 deg', flip: false, tangent: true },
    fields: () => [
      { t: 'box', key: 'neutral', label: 'Neutral plane', accept: PLANAR, max: 1 },
      { t: 'box', key: 'faces', label: 'Faces to draft', accept: { kinds: ['face'] } },
      { t: 'num', key: 'angle', label: 'Draft angle', unit: 'deg', flip: 'flip' },
      { t: 'check', key: 'tangent', label: 'Tangent propagation', off: 'SolidCraft drafts the picked faces only' },
    ],
    build: (v, s, c) => {
      if (!s.neutral?.length || !s.faces?.length) return null;
      const n = s.neutral[0];
      return {
        command: 'solid.draft',
        params: {
          faces: facePoints(s.faces), body: s.faces[0].body, angle: signed(v.angle, v.flip),
          neutral: n.kind === 'face' ? { origin: n.point, normal: n.normal } : planeRef(c, n),
        },
        op: 'modify',
        flip: 'flip',
        consumes: [],
      };
    },
  },

  rib: {
    title: 'Rib',
    icon: 'rib',
    defaults: { thick: '5 mm', dir: 'in_plane', flip: false, extend: true, merge: true },
    fields: () => [
      { t: 'box', key: 'curves', label: 'Sketch profiles', accept: { kinds: ['sketchCurve'] }, whole: true },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm' },
      {
        t: 'select', key: 'dir', flip: 'flip',
        options: [{ id: 'in_plane', label: 'Parallel to sketch plane' }, { id: 'normal', label: 'Normal to sketch plane' }],
      },
      { t: 'check', key: 'extend', label: 'Extend profiles up to part' },
      { t: 'check', key: 'merge', label: 'Merge ribs' },
    ],
    build: (v, s, c) => {
      const list = s.curves || [];
      if (!list.length) return null;
      const id = list[0].sketch!;
      const curves = list[0].kind === 'sketch' ? (detailOf(c, id)?.curves || []).filter((k) => !k.construction && !k.fixed).map((k) => k.id) : list.map((x) => x.ref);
      return {
        command: 'solid.rib',
        params: { sketch: id, curves, thickness: v.thick, direction: v.dir, flip: v.flip, extend: v.extend, operation: v.merge ? 'join' : 'new' },
        op: v.merge ? 'modify' : 'new',
        flip: 'flip',
        consumes: [id],
      };
    },
  },

  shell: {
    title: 'Shell',
    icon: 'shell',
    defaults: { hollow: false, thick: '2.5 mm', out: false },
    fields: (v) => [
      { t: 'check', key: 'hollow', label: 'Hollow' },
      v.hollow
        ? { t: 'box', key: 'seeds', label: 'Parts to hollow', accept: { kinds: ['body'] }, max: 1 }
        : { t: 'box', key: 'faces', label: 'Faces to remove', accept: { kinds: ['face'] } },
      { t: 'num', key: 'thick', label: 'Shell thickness', unit: 'mm', flip: 'out' },
    ],
    build: (v, s) => {
      const faces = s.faces || [];
      if (v.hollow ? !s.seeds?.length : !faces.length) return null;
      return {
        command: 'solid.shell',
        params: {
          faces: v.hollow ? [] : facePoints(faces), body: v.hollow ? s.seeds[0].body : faces[0].body, thickness: v.thick,
          ...(v.out ? { direction: 'outside' } : {}),
        },
        op: 'modify',
        arrow: !v.hollow && faces[0]?.point ? null : null,
        flip: 'out',
        consumes: [],
      };
    },
  },

  hole: {
    title: 'Hole',
    icon: 'hole',
    defaults: {
      standard: 'metric', style: 'simple', type: 'drilled', tap: 'straight', threadClass: false, size: '5', dia: '5 mm', start: 'part', end: 'blind', flip: false, depth: '12 mm',
      bolt: 'M5', fit: 'close', pitch: '0.8', tapAll: true, tapDepth: '10 mm', tip: '118 deg', cbDia: '10 mm', cbDepth: '5 mm', csDia: '10 mm', csAngle: '90 deg',
    },
    autoTitle: (v) => {
      const mm = (t: string) => String(t).replace(/\s+/g, ' ').trim();
      const size = v.type === 'tapped' ? threadName(v, 2) : `Ø ${mm(v.dia)}`;
      return `${size} ${v.end === 'all' ? 'THRU' : `↧ ${mm(v.depth)}`}`;
    },
    fields: (v) => [
      { t: 'tabs', key: 'standard', options: [{ id: 'inch', label: 'Inch' }, { id: 'metric', label: 'Metric' }] },
      { t: 'tabs', key: 'style', tight: true, options: [{ id: 'simple', label: 'Simple' }, { id: 'counterbore', label: 'Counterbore' }, { id: 'countersink', label: 'Countersink' }] },
      { t: 'box', key: 'points', label: 'Sketch points to place holes', accept: { kinds: ['sketchPoint'] }, clock: true },
      { t: 'box', key: 'scope', label: 'Merge scope', accept: { kinds: ['body'] } },
      {
        t: 'select', key: 'type', label: 'Hole type', right: true,
        options: [
          { id: 'drilled', label: 'Drilled' },
          { id: 'clearance', label: 'Clearance', off: v.standard === 'inch' ? 'Metric sizes only for now' : undefined },
          { id: 'tapped', label: 'Tapped', off: v.standard === 'inch' ? 'Metric sizes only for now' : undefined },
        ],
      },
      ...(v.type === 'drilled'
        ? ([{ t: 'select', key: 'size', label: 'Drill size', right: true, options: DRILLS[v.standard === 'inch' ? 'inch' : 'metric'] }] as Field[])
        : v.type === 'clearance'
        ? ([
            { t: 'select', key: 'bolt', label: 'Size', right: true, options: BOLTS },
            { t: 'select', key: 'fit', label: 'Fastener fit', right: true, options: [{ id: 'close', label: 'Close' }, { id: 'normal', label: 'Normal' }, { id: 'loose', label: 'Loose' }] },
          ] as Field[])
        : ([
            { t: 'select', key: 'tap', label: 'Tap type', right: true, options: [{ id: 'straight', label: 'Straight tap' }, { id: 'tapered', label: 'Tapered pipe tap', off: 'Planned' }] },
            { t: 'select', key: 'bolt', label: 'Size', right: true, options: BOLTS },
            { t: 'select', key: 'pitch', label: 'Pitch', right: true, options: (METRIC[v.bolt] ?? METRIC.M5).pitch.map((p, i) => ({ id: String(p), label: `${p.toFixed(2)} mm (${i ? 'Fine' : 'Coarse'})` })) },
            { t: 'check', key: 'threadClass', label: 'Thread class', off: 'Planned', expand: true },
          ] as Field[])),
      { t: 'num', key: 'dia', label: v.type === 'tapped' ? 'Tap drill diameter' : 'Hole diameter', unit: 'mm', plusMinus: true, icon: v.type === 'tapped' ? 'holeTap' : 'holeDiameter' },
      ...(v.style === 'counterbore' ? ([{ t: 'num', key: 'cbDia', label: 'Counterbore diameter', unit: 'mm', plusMinus: true, icon: 'cboreDiameter' }, { t: 'num', key: 'cbDepth', label: 'Counterbore depth', unit: 'mm', plusMinus: true, icon: 'cboreDepth' }] as Field[]) : []),
      ...(v.style === 'countersink' ? ([{ t: 'num', key: 'csDia', label: 'Countersink diameter', unit: 'mm', plusMinus: true, icon: 'csinkDiameter' }, { t: 'num', key: 'csAngle', label: 'Countersink angle', unit: 'deg', plusMinus: true, icon: 'csinkAngle' }] as Field[]) : []),
      { t: 'select', key: 'start', label: 'Start plane', options: [{ id: 'part', label: 'Start from part' }, { id: 'sketch', label: 'Start from sketch plane', off: GAP }] },
      {
        t: 'select', key: 'end', label: 'Termination', flip: 'flip',
        options: [{ id: 'blind', label: 'Blind' }, { id: 'next', label: 'Up to next', off: GAP }, { id: 'entity', label: 'Up to entity', off: GAP }, { id: 'all', label: 'Through all' }],
      },
      ...(v.end === 'all' ? [] : ([{ t: 'num', key: 'depth', label: 'Hole depth', unit: 'mm', plusMinus: true, icon: 'holeDepth' }, { t: 'select', key: 'tip', label: 'Tip angle', icon: 'holeTip', options: TIPS }] as Field[])),
      ...(v.type !== 'tapped' ? [] : ([{ t: 'check', key: 'tapAll', label: v.end === 'all' ? 'Tap through all' : 'Tap full depth' }, ...(v.tapAll ? [] : [{ t: 'num', key: 'tapDepth', label: 'Tapped depth', unit: 'mm' }])] as Field[])),
    ],
    build: (v, s, c) => {
      const pts = s.points || [];
      if (!pts.length) return null;
      const id = pts[0].sketch!;
      if (pts.some((p) => p.sketch !== id)) return 'All points must come from the same sketch.';
      const refs = pts[0].kind === 'sketch' ? (detailOf(c, id)?.points || []).filter((p) => /^p\d+$/.test(String(p.id)) && !p.link).map((p) => p.id) : pts.map((p) => p.ref);
      const params: Record<string, any> = { sketch: id, points: refs, diameter: v.dia };
      if (s.scope?.length) params.targets = bodyNames(s.scope);
      if (v.flip) params.flip = true;
      if (v.type === 'tapped') Object.assign(params, { thread: threadName(v), ...(v.tapAll ? {} : { thread_depth: v.tapDepth }) });
      if (v.end === 'blind') Object.assign(params, { depth: v.depth, type: v.style === 'simple' ? 'drilled' : v.style, tip_angle: v.tip });
      else if (v.style !== 'simple') params.type = v.style;
      if (v.style === 'counterbore') Object.assign(params, { cb_diameter: v.cbDia, cb_depth: v.cbDepth });
      if (v.style === 'countersink') Object.assign(params, { cs_diameter: v.csDia, cs_angle: v.csAngle });
      return { command: 'solid.hole', params, op: 'remove', flip: 'flip', consumes: [id], callout: holeCallout(v, pts, id, c) };
    },
  },

  linearPattern: {
    title: 'Linear pattern',
    icon: 'patternLinear',
    defaults: { type: 'part', op: 'new', dist: '25 mm', n: '2', flip: false, centered: false, second: false, dist2: '25 mm', n2: '2', flip2: false, centered2: false, reapply: false },
    fields: (v) => [
      ...patternFields('pattern'),
      ...seedBox(v, 'pattern'),
      { t: 'box', key: 'dir', label: 'Direction', accept: { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true }, max: 1 },
      { t: 'num', key: 'dist', label: 'Distance', unit: 'mm' },
      { t: 'num', key: 'n', label: 'Instance count', unit: '', flip: 'flip' },
      { t: 'check', key: 'centered', label: 'Centered' },
      {
        t: 'check', key: 'second', label: 'Second direction', expand: true,
        kids: [
          { t: 'box', key: 'dir2', label: 'Direction', accept: { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true }, max: 1 },
          { t: 'num', key: 'dist2', label: 'Distance', unit: 'mm' },
          { t: 'num', key: 'n2', label: 'Instance count', unit: '', flip: 'flip2' },
          { t: 'check', key: 'centered2', label: 'Centered' },
        ],
      },
      ...(v.type === 'feature' ? [{ t: 'check', key: 'reapply', label: 'Reapply features', off: 'SolidCraft always rebuilds the feature at each instance' } as Field] : []),
      { t: 'check', key: 'skip', label: 'Skip instances', off: 'Planned: SolidCraft supports skipping', expand: true },
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      const dir = s.dir?.[0] && direction(s.dir[0], c);
      if (!seed || !dir) return null;
      const params: Record<string, any> = {
        ...seed, dir1: dir, spacing1: v.dist, count1: count(v.n), reversed: v.flip,
        alignment: v.centered ? 'center' : undefined,
      };
      if (v.second) {
        const d2 = s.dir2?.[0] && direction(s.dir2[0], c);
        if (!d2) return null;
        Object.assign(params, { dir2: d2, spacing2: v.dist2, count2: count(v.n2), reversed2: v.flip2, alignment2: v.centered2 ? 'center' : undefined });
      }
      return { command: 'solid.pattern.rectangular', params, op: v.type === 'part' ? 'new' : 'modify', flip: 'flip', consumes: [] };
    },
  },

  circularPattern: {
    title: 'Circular pattern',
    icon: 'patternCircular',
    defaults: { type: 'part', op: 'new', angle: '360 deg', n: '4', flip: false, equal: true, centered: false, reapply: false },
    fields: (v) => [
      ...patternFields('pattern'),
      ...seedBox(v, 'pattern'),
      { t: 'box', key: 'axis', label: 'Axis of pattern', accept: AXIS, max: 1, clock: true },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      { t: 'num', key: 'n', label: 'Instance count', unit: '', flip: 'flip', turn: true },
      { t: 'check', key: 'equal', label: 'Equal spacing' },
      { t: 'check', key: 'centered', label: 'Centered' },
      ...(v.type === 'feature' ? [{ t: 'check', key: 'reapply', label: 'Reapply features', off: 'SolidCraft always rebuilds the feature at each instance' } as Field] : []),
      { t: 'check', key: 'skip', label: 'Skip instances', off: 'Planned: SolidCraft supports skipping', expand: true },
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      const a = s.axis?.[0];
      if (!seed || !a) return null;
      const n = count(v.n);
      // Without equal spacing the angle is between neighbours; the engine wants the whole turn.
      const angle = v.equal || n < 2 ? v.angle : `${approx(v.angle, c, 30) * (n - 1)} deg`;
      return {
        command: 'solid.pattern.circular',
        params: { ...seed, axis: axisRef(a), angle, count: n, reversed: v.flip, alignment: v.centered ? 'center' : undefined },
        op: v.type === 'part' ? 'new' : 'modify',
        flip: 'flip',
        consumes: [],
      };
    },
  },

  mirror: {
    title: 'Mirror',
    icon: 'mirror',
    defaults: { type: 'part', op: 'new', reapply: false },
    fields: (v) => [
      ...patternFields('mirror'),
      ...seedBox(v, 'mirror'),
      { t: 'box', key: 'plane', label: 'Mirror plane', accept: PLANAR, max: 1, clock: true },
      ...(v.type === 'feature' ? [{ t: 'check', key: 'reapply', label: 'Reapply features', off: 'SolidCraft always rebuilds the mirrored feature' } as Field] : []),
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      if (!seed || !s.plane?.length) return null;
      const { join, ...rest } = seed;
      const p = s.plane[0];
      return {
        command: 'solid.mirror',
        params: { ...rest, plane: p.kind === 'face' ? { face: p.point, body: p.body } : planeRef(c, p), ...(v.type === 'part' ? { combine: Boolean(join) } : {}) },
        op: v.type === 'part' ? 'new' : 'modify',
        consumes: [],
      };
    },
  },

  boolean: {
    title: 'Boolean',
    icon: 'boolean',
    defaults: { op: 'union', keep: false },
    fields: (v) => [
      { t: 'tabs', key: 'op', options: [{ id: 'union', label: 'Union' }, { id: 'cut', label: 'Subtract' }, { id: 'intersect', label: 'Intersect' }] },
      { t: 'box', key: 'tools', label: 'Tools', accept: { kinds: ['body'] } },
      ...(v.op === 'cut' ? [{ t: 'box', key: 'target', label: 'Targets', accept: { kinds: ['body'] }, max: 1 } as Field, { t: 'check', key: 'keep', label: 'Keep tools' } as Field] : []),
    ],
    build: (v, s) => {
      const tools = bodyNames(s.tools);
      const target = v.op === 'cut' ? bodyNames(s.target)[0] : tools[0];
      const rest = v.op === 'cut' ? tools.filter((t) => t !== target) : tools.slice(1);
      if (!target || !rest.length) return null;
      return {
        command: 'solid.combine',
        params: { target, tools: rest, operation: v.op === 'union' ? 'join' : v.op, keep_tools: v.op === 'cut' && v.keep },
        op: 'modify',
        consumes: [],
      };
    },
  },

  split: {
    title: 'Split',
    icon: 'split',
    defaults: { type: 'part' },
    fields: () => [
      { t: 'tabs', key: 'type', options: [{ id: 'part', label: 'Part' }, { id: 'face', label: 'Face', off: 'Planned: SolidCraft supports face splits' }] },
      { t: 'box', key: 'seeds', label: 'Parts, surfaces, or curves to split', accept: { kinds: ['body'] }, max: 1 },
      { t: 'box', key: 'tool', label: 'Entity to split with', accept: { kinds: ['plane', 'face'] }, max: 1 },
    ],
    build: (_v, s, c) => {
      const t = s.tool?.[0];
      if (!s.seeds?.length || !t) return null;
      return {
        command: 'solid.split_body',
        params: { body: s.seeds[0].body, ...(t.kind === 'face' ? { tool: { body: t.body, point: t.point } } : { plane: planeRef(c, t) }) },
        op: 'modify',
        consumes: [],
      };
    },
  },

  transform: {
    title: 'Transform',
    icon: 'transform',
    defaults: { type: 'xyz', x: '0 mm', y: '0 mm', z: '0 mm', angle: '90 deg', flip: false, copy: false },
    fields: (v) => [
      { t: 'box', key: 'seeds', label: 'Parts to transform', accept: { kinds: ['body'] } },
      { t: 'select', key: 'type', options: [{ id: 'xyz', label: 'Translate by XYZ' }, { id: 'rotate', label: 'Rotate' }] },
      ...(v.type === 'xyz'
        ? ([{ t: 'num', key: 'x', label: 'X', unit: 'mm' }, { t: 'num', key: 'y', label: 'Y', unit: 'mm' }, { t: 'num', key: 'z', label: 'Z', unit: 'mm' }] as Field[])
        : ([{ t: 'box', key: 'axis', label: 'Axis of rotation', accept: AXIS, max: 1 }, { t: 'num', key: 'angle', label: 'Angle', unit: 'deg', flip: 'flip' }] as Field[])),
      { t: 'check', key: 'copy', label: 'Copy part' },
    ],
    build: (v, s) => {
      if (!s.seeds?.length) return null;
      const params: Record<string, any> = { bodies: bodyNames(s.seeds), copy: v.copy };
      if (v.type === 'xyz') params.translate = [v.x, v.y, v.z];
      else {
        const a = s.axis?.[0];
        if (!a) return null;
        const line = a.axis ?? (a.dir && a.point ? { origin: a.point, dir: a.dir } : null);
        if (!line) return null;
        Object.assign(params, { origin: line.origin, axis: line.dir, angle: signed(v.angle, v.flip) });
      }
      return { command: 'solid.move', params, op: 'modify', flip: 'flip', consumes: [] };
    },
  },

  deletePart: {
    title: 'Delete part',
    icon: 'deletePart',
    defaults: {},
    fields: () => [{ t: 'box', key: 'seeds', label: 'Entities to delete', accept: { kinds: ['body'] } }],
    build: (_v, s) => (s.seeds?.length ? { command: 'solid.remove', params: { bodies: bodyNames(s.seeds) }, op: 'modify', consumes: [] } : null),
  },

  moveFace: {
    title: 'Move face',
    icon: 'modifyFillet',
    defaults: { type: 'offset', dist: '5 mm', flip: false },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces to move', accept: { kinds: ['face'] } },
      { t: 'select', key: 'type', options: [{ id: 'offset', label: 'Offset' }, { id: 'translate', label: 'Translate', off: GAP }, { id: 'rotate', label: 'Rotate', off: GAP }] },
      { t: 'num', key: 'dist', label: 'Offset distance', unit: 'mm', flip: 'flip' },
    ],
    build: (v, s) => {
      const f = s.faces?.[0];
      if (!f) return null;
      const k = v.flip ? -1 : 1;
      return {
        command: 'solid.offset_face',
        params: { faces: facePoints(s.faces), body: f.body, distance: signed(v.dist, v.flip) },
        op: 'modify',
        arrow: f.point && f.normal ? { origin: f.point, dir: along([0, 0, 0], f.normal, k) } : null,
        drag: 'dist',
        flip: 'flip',
        consumes: [],
      };
    },
  },

  deleteFace: {
    title: 'Delete face',
    icon: 'trash',
    defaults: { type: 'heal' },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces to delete', accept: { kinds: ['face'] } },
      { t: 'select', key: 'type', options: [{ id: 'heal', label: 'Heal' }, { id: 'open', label: 'Leave open' }, { id: 'cap', label: 'Cap', off: GAP }] },
    ],
    build: (v, s) =>
      s.faces?.length
        ? { command: 'face.delete', params: { faces: facePoints(s.faces), body: s.faces[0].body, heal: v.type === 'heal' }, op: 'modify', consumes: [] }
        : null,
  },

  plane: {
    title: 'Plane',
    icon: 'plane',
    defaults: { type: 'offset', dist: '25 mm', flip: false, flipNormal: false },
    fields: () => [
      { t: 'box', key: 'base', label: 'Entities', accept: PLANAR, max: 1 },
      {
        t: 'select', key: 'type',
        options: [
          { id: 'offset', label: 'Offset' },
          { id: 'pp', label: 'Plane Point', off: 'Planned' },
          { id: 'la', label: 'Line Angle', off: 'Planned' },
          { id: 'pn', label: 'Point Normal', off: 'Planned' },
          { id: '3p', label: 'Three Point', off: 'Planned' },
          { id: 'mid', label: 'Mid Plane', off: 'Planned' },
          { id: 'cp', label: 'Curve Point', off: 'Planned' },
        ],
      },
      { t: 'num', key: 'dist', label: 'Offset distance', unit: 'mm', flip: 'flip' },
      { t: 'check', key: 'flipNormal', label: 'Flip normal', off: 'SolidCraft keeps the base plane\u2019s normal' },
    ],
    build: (v, s, c) => {
      const b = s.base?.[0];
      if (!b) return null;
      const frame = b.kind === 'plane' ? planeFrame(c, b) : null;
      const n = b.kind === 'face' ? b.normal : frame && frameNormal(frame);
      const o = b.kind === 'face' ? centroidOf(b, c) ?? b.point : frame?.origin;
      if (!n || !o) return null;
      const k = v.flip ? -1 : 1;
      // The engine's own Front plane faces the other way from Onshape's.
      const against = b.id === 'Front' ? !v.flip : v.flip;
      return {
        command: 'construct.plane.offset',
        params: { base: b.kind === 'face' ? { face: b.point, body: b.body, index: b.index } : planeRef(c, b), offset: signed(v.dist, against) },
        op: 'modify',
        arrow: { origin: along(o, n, approx(v.dist, c, 25) * k), dir: along([0, 0, 0], n, k) },
        drag: 'dist',
        flip: 'flip',
        consumes: [],
      };
    },
  },
};

/** A direction from an edge, a sketch line, or the normal of something flat. */
function direction(s: SelectionItem, c: Ctx): Vec3 | null {
  if (s.dir) return s.dir;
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

/** What Onshape writes next to a hole while its dialog is open. */
function holeCallout(v: Values, pts: SelectionItem[], sketch: number, c: Ctx): Callout | null {
  const d = detailOf(c, sketch);
  const frame = sketchFrame(d);
  const last = pts[pts.length - 1];
  const at = d?.points?.find((p) => (last.kind === 'sketch' ? /^p\d+$/.test(String(p.id)) && !p.link : p.id === last.ref))?.at;
  if (!frame || !at) return null;
  const dia = approx(v.dia, c, 5);
  const depth = approx(v.depth, c, 0);
  const b = new Basis(frame);
  const reach = throughAll(b.to3(at), b.n, c.bodies.filter((x) => x.visible && x.triangles.length).map(bodyModel));
  const thru = v.end === 'all' || (reach > 0 && depth >= reach - 1e-6);
  return { text: `${v.type === 'tapped' ? threadName(v, 2) : `Ø${round(dia, 3)}`} ${thru ? 'THRU' : `↧ ${round(depth, 3)}`}`, frame, at, r: dia / 2 };
}
const round = (n: number, digits: number) => Number(n.toFixed(digits));
const fraction = (t: string) => {
  const [a, b] = t.split('/').map(Number);
  return a / (b || 1);
};
const drill = (list: string[]) => list.map((d) => ({ id: d, label: d }));
const DRILLS = {
  metric: drill(['1', '1.5', '2', '2.5', '3', '3.3', '4', '4.2', '5', '6', '6.8', '8', '8.5', '10', '10.2', '12', '14', '16', '18', '20', '25']),
  inch: ['1/16', '3/32', '1/8', '5/32', '3/16', '7/32', '1/4', '5/16', '3/8', '7/16', '1/2', '5/8', '3/4', '1'].map((id) => ({ id, label: id.includes('/') ? `${id} (${round(fraction(id), 4)})` : id })),
};
const TIPS: Option[] = ['90 deg', '118 deg', '120 deg', '130 deg', '135 deg', '140 deg'].map((id) => ({ id, label: id }));
/** ISO metric screws: clearance holes close, normal and loose (ISO 273), thread pitches with the coarse one first, and their tap drills. */
const METRIC: Record<string, { hole: number[]; pitch: number[]; drill: number[] }> = {
  'M1.6': { hole: [1.7, 1.8, 2], pitch: [0.35], drill: [1.25] },
  M2: { hole: [2.2, 2.4, 2.6], pitch: [0.4], drill: [1.6] },
  'M2.5': { hole: [2.7, 2.9, 3.1], pitch: [0.45], drill: [2.05] },
  M3: { hole: [3.2, 3.4, 3.6], pitch: [0.5], drill: [2.5] },
  M4: { hole: [4.3, 4.5, 4.8], pitch: [0.7], drill: [3.3] },
  M5: { hole: [5.3, 5.5, 5.8], pitch: [0.8], drill: [4.2] },
  M6: { hole: [6.4, 6.6, 7], pitch: [1], drill: [5] },
  M8: { hole: [8.4, 9, 10], pitch: [1.25, 1], drill: [6.8, 7] },
  M10: { hole: [10.5, 11, 12], pitch: [1.5, 1.25, 1], drill: [8.5, 8.8, 9] },
  M12: { hole: [13, 13.5, 14.5], pitch: [1.75, 1.5, 1.25], drill: [10.2, 10.5, 10.8] },
  M14: { hole: [15, 15.5, 16.5], pitch: [2, 1.5], drill: [12, 12.5] },
  M16: { hole: [17, 17.5, 18.5], pitch: [2, 1.5], drill: [14, 14.5] },
  M20: { hole: [21, 22, 24], pitch: [2.5, 1.5], drill: [17.5, 18.5] },
  M24: { hole: [25, 26, 28], pitch: [3, 2], drill: [21, 22] },
};
const BOLTS: Option[] = Object.keys(METRIC).map((id) => ({ id, label: id }));
const threadName = (v: Values, digits = 0) => `${v.bolt}x${digits ? Number(v.pitch).toFixed(digits) : Number(v.pitch)}`;
/** The diameter that follows from the chosen kind and size of hole. */
export function holeSize(v: Values, changed: string): Values {
  if (changed === 'standard') return v.standard === 'inch' ? { type: 'drilled', size: '1/4', dia: '6.35 mm' } : { size: '5', dia: '5 mm' };
  if (v.type === 'drilled') return { dia: drillDiameter(String(v.size)) };
  const m = METRIC[v.bolt] ?? METRIC.M5;
  if (v.type === 'clearance') return { dia: `${m.hole[['close', 'normal', 'loose'].indexOf(v.fit)] ?? m.hole[0]} mm` };
  const pitch = m.pitch.includes(Number(v.pitch)) ? Number(v.pitch) : m.pitch[0];
  return { pitch: String(pitch), dia: `${m.drill[m.pitch.indexOf(pitch)]} mm` };
}
/** A drill size as a diameter expression. */
function drillDiameter(size: string): string {
  return `${size.includes('/') || size === '1' ? round(fraction(size) * 25.4, 4) : size} mm`;
}

/** Boxes that must hold something before the feature means anything. */
export function requiredBoxes(fields: Field[], v: Values): Array<Extract<Field, { t: 'box' }>> {
  return fields.flatMap((f) => {
    if (f.t === 'box') return f.optional || f.key === 'scope' ? [] : [f];
    if (f.t === 'group' || (f.t === 'check' && f.kids && v[f.key] && !f.off)) return requiredBoxes(f.kids!, v);
    return [];
  });
}
export function allFields(fields: Field[], v: Values): Field[] {
  return fields.flatMap((f) => (f.t === 'group' || (f.t === 'check' && f.kids && v[f.key]) ? [f, ...allFields(f.kids!, v)] : [f]));
}
export { hostBody };
