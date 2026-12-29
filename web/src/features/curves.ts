import type { Accept, BodySnapshot, DialogKind, SelectionItem, Vec3 } from '../types';
import { bodyModel } from '../viewer/bodyModel';
import { toCad } from '../viewer/rig';
import { frameNormal, sketchFrame } from '../viewer/sketchGeom';
import { AXIS, GAP, approx, centroidOf, count, detailOf, direction, planeFrame, type Build, type Ctx, type FeatureDef, type Field, type Option, type Step, type Values } from './common';
import { across, add, bodyOf, cross, dot, isSurface, size, sub, unit } from './shape';
import { at, bezier, circleOf, classify, drawn, endOf, far, inOrder, lengthOf, part, smooth, tracesOf, type Trace } from './trace';

/** Features that draw curves in space. Each is a sketch in space for the engine. */

const CURVES: Accept = { kinds: ['edge', 'sketchCurve'] };
const WAY: Accept = { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true };
const POINTS: Accept = { kinds: ['vertex', 'sketchPoint', 'origin'] };
const APPROXIMATE: Field = { t: 'check', key: 'approx', label: 'Approximate', off: 'SolidCraft fits curves by itself' };

const curve = (steps: Step[], consumes: number[] = []): Build => ({ command: 'sketch.create3d', params: {}, steps, op: 'new', consumes });
const spline = (points: Vec3[]): Step => ({ command: 'sketch.spline3d', params: { points } });
const line = (a: Vec3, b: Vec3): Step => ({ command: 'sketch.line3d', params: { points: [a, b] } });
const rad = (v: unknown, c: Ctx) => (approx(v, c, 0) * Math.PI) / 180;

/** Turns `v` about a unit axis. */
const turn = (v: Vec3, axis: Vec3, a: number): Vec3 => add(add(v.map((x) => x * Math.cos(a)) as Vec3, cross(axis, v), Math.sin(a)), axis, dot(axis, v) * (1 - Math.cos(a)));

/** Where a round face begins and ends along its axis, and how wide it is there. */
function roundExtent(b: BodySnapshot | undefined, f: SelectionItem): { base: Vec3; dir: Vec3; height: number; r0: number; r1: number } | null {
  const face = b?.faces.find((x) => x.name === f.ref) ?? b?.faces.find((x) => x.index === f.index);
  if (!b || !face) return null;
  const pts = b.triangles.filter((_, i) => b.triFaceIds[i] === face.index).flatMap((t) => t.map((k) => b.positions[k]));
  if (!pts.length) return null;
  let axis = f.axis ?? null;
  if (!axis) {
    // A cone: its round edges share the axis.
    const e = bodyModel(b).edges.find((x) => x.axis && String(x.info.name).includes(String(face.name)));
    axis = e?.axis ?? null;
  }
  if (!axis) return null;
  const dir = unit(axis.dir);
  const h = pts.map((p) => dot(sub(p, axis!.origin), dir));
  const [lo, hi] = [Math.min(...h), Math.max(...h)];
  const wide = (k: number) => {
    const near = pts.filter((_, i) => Math.abs(h[i] - k) < 1e-3 + (hi - lo) * 1e-3);
    return near.reduce((s, p) => s + size(cross(sub(p, axis!.origin), dir)), 0) / (near.length || 1);
  };
  return { base: add(axis.origin, dir, lo), dir, height: hi - lo, r0: wide(lo), r1: wide(hi) };
}

function helix(v: Values, s: Record<string, SelectionItem[]>, c: Ctx): Build | string | null {
  let base: Vec3;
  let dir: Vec3;
  let height = approx(v.height, c, 25);
  let r0: number;
  let r1: number;
  if (v.type === 'face') {
    const f = s.face?.[0];
    if (!f) return null;
    const e = roundExtent(bodyOf(c, f.body), f);
    if (!e) return 'Pick a cylindrical or conical face.';
    ({ base, dir, r0, r1 } = e);
    if (v.input !== 'both') height = e.height;
  } else {
    const a = (v.type === 'axis' ? s.axis : s.circle)?.[0];
    if (!a) return null;
    const own = a.axis ?? (a.dir && a.ends ? { origin: a.ends[0], dir: a.dir } : null);
    if (!own) return 'Pick something with an axis.';
    dir = unit(own.dir);
    base = own.origin;
    if (v.type === 'circle') {
      const t = tracesOf(c, a)[0];
      const k = t?.kind === 'arc' ? circleOf(t.pts[0], t.pts[Math.round((t.pts.length - 1) / 3)], t.pts[Math.round((2 * (t.pts.length - 1)) / 3)]) : null;
      if (!k) return 'Pick a circular edge.';
      base = k.center;
      r0 = r1 = k.radius;
    } else {
      r0 = approx(v.radius, c, 25);
      r1 = v.endRadiusOn ? approx(v.endRadius, c, r0) : r0;
    }
  }
  if (v.flip) {
    if (v.type === 'face') {
      base = add(base, dir, height);
      [r0, r1] = [r1, r0];
    }
    dir = dir.map((k) => -k) as Vec3;
  }
  const n = approx(v.turns, c, 4);
  const pitch = approx(v.pitch, c, 25);
  let turns = n;
  if (v.input === 'pitch') turns = height / (pitch || 1);
  if (v.input === 'both') {
    const full = height;
    height = turns * pitch;
    if (v.type === 'face') r1 = r0 + ((r1 - r0) * height) / (full || 1);
  }
  if (!(turns > 0) || !(height >= 0)) return 'The number of turns must be positive.';
  if (turns > 124) return 'A helix can have 124 turns at most.';
  if (r0 < 1e-6 && r1 < 1e-6) return 'The radius must be positive.';
  const sign = v.way === 'ccw' ? -1 : 1;
  const x = across(dir);
  let a0 = rad(v.start, c);
  if (v.startOn === 'point') {
    const p = s.startPoint?.[0]?.point;
    if (!p) return null;
    const q = sub(p, base);
    a0 = Math.atan2(dot(q, cross(dir, x)), dot(q, x));
  }
  if (v.endOn === 'point') {
    const p = s.endPoint?.[0]?.point;
    if (!p) return null;
    const q = sub(p, base);
    const h = dot(q, dir);
    if (h <= 0) return 'The end point lies behind the start of the helix.';
    r1 = r0 + ((r1 - r0) * h) / (height || 1);
    height = h;
    if (v.input === 'pitch') turns = height / (pitch || 1);
    // The nearest number of turns that comes out at the point.
    const rest = ((((sign * (Math.atan2(dot(q, cross(dir, x)), dot(q, x)) - a0)) / (Math.PI * 2)) % 1) + 1) % 1;
    turns = Math.max(rest || 1, Math.round(turns - rest) + rest);
  }
  const per = Math.max(12, Math.min(32, Math.floor(1500 / turns)));
  const m = Math.max(8, Math.ceil(turns * per));
  const pts = Array.from({ length: m + 1 }, (_, i) => {
    const t = i / m;
    return add(add(base, dir, height * t), turn(x, dir, a0 + sign * t * turns * Math.PI * 2), r0 + (r1 - r0) * t);
  });
  return { ...curve([spline(pts)]), flip: 'flip' };
}

const SIDE: Option[] = [
  { id: 'g0', label: 'Match position' },
  { id: 'g1', label: 'Match tangent' },
  { id: 'g2', label: 'Match curvature' },
  { id: 'g3', label: 'Match flow (G3)' },
];

/** Cuts faces in two along curves drawn on them. Open curves are carried on to the border. */
const splitAlong = (draw: Step[], faces: Array<{ point?: Vec3 }>, body: string): Build => ({
  before: [{ command: 'sketch.create3d', params: {}, draw }],
  command: 'solid.split_face',
  params: { faces: faces.map((f) => f.point), body, sketch: '@0', wires: ['@0*'] },
  op: 'modify',
  consumes: [],
});

/** The end of a picked curve that a bridge starts at: the one nearer the other pick, or the other one. */
function bridgeEnd(c: Ctx, s: SelectionItem, other: SelectionItem, flip: boolean) {
  if (s.kind === 'vertex' || s.kind === 'sketchPoint') {
    const p = s.point!;
    const near = (t: Trace) => (far(t.pts[0], p) < 1e-3 ? endOf(t, false) : far(t.pts[t.pts.length - 1], p) < 1e-3 ? endOf(t, true) : null);
    const list =
      s.kind === 'vertex'
        ? bodyModel(bodyOf(c, s.body)!).edges.filter((e) => [e.segs[0], e.segs[e.segs.length - 1]].some((q) => q && far(toCad(q), p) < 1e-3)).flatMap((e) => tracesOf(c, { kind: 'edge', id: '', label: '', body: s.body, ref: e.info.name, index: e.info.index, point: e.info.mid }))
        : tracesOf(c, { kind: 'sketch', id: '', label: '', sketch: s.sketch });
    const ends = list.map(near).filter((e): e is NonNullable<typeof e> => Boolean(e));
    return ends[flip ? 1 : 0] ?? ends[0] ?? { p, out: [0, 0, 0] as Vec3, bend: [0, 0, 0] as Vec3 };
  }
  const t = tracesOf(c, s)[0];
  if (!t) return null;
  const goal = other.point ?? (other.ends && other.ends[0]);
  const [a, b] = [endOf(t, false), endOf(t, true)];
  const first = !goal || far(a.p, goal) <= far(b.p, goal);
  return first !== flip ? a : b;
}

/** The curve a bridge starts from, turned so that it ends there. */
function traceAt(c: Ctx, s: SelectionItem, p: Vec3): Trace | null {
  if (s.kind === 'vertex' || s.kind === 'sketchPoint') return null;
  const t = tracesOf(c, s)[0];
  if (!t || t.closed) return null;
  return far(t.pts[0], p) < far(t.pts[t.pts.length - 1], p) ? { ...t, pts: [...t.pts].reverse() } : t;
}

export interface ConnectorFrame {
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
}
/** A mate connector is a small triad of lines: its frame, read back from them. */
export function connectorFrame(c: Ctx, s: SelectionItem | undefined): ConnectorFrame | null {
  const t = c.state.timeline.find((k) => k.id === (s?.sketch ?? s?.feature));
  if (t?.ui?.kind !== 'mateConnector') return null;
  const w = detailOf(c, t.id)?.wires || [];
  if (w.length < 3) return null;
  const [x, y, z] = w.slice(0, 3).map((k) => unit(sub(k.end, k.start)));
  return { origin: w[0].start, x, y, z };
}

/** How far a mate connector is moved and turned from where it was put, in its own directions. */
export interface Shift {
  dx: string;
  dy: string;
  dz: string;
  about: 'x' | 'y' | 'z';
  angle: string;
}
export function shifted(c: Ctx, f: ConnectorFrame, v: Shift): ConnectorFrame {
  const origin = add(add(add(f.origin, f.x, approx(v.dx, c, 0)), f.y, approx(v.dy, c, 0)), f.z, approx(v.dz, c, 0));
  const [x, y, z] = [f.x, f.y, f.z].map((d) => turn(d, f[v.about], rad(v.angle, c)));
  return { origin, x, y, z };
}

/** A mate connector that was picked, or the one that anything else on the model makes by itself. */
export const connectorAt = (c: Ctx, s: SelectionItem | undefined): ConnectorFrame | null => (s ? connectorFrame(c, s) ?? frameOn(c, s) : null);

/** The natural frame of what a mate connector is put on. */
function frameOn(c: Ctx, s: SelectionItem): ConnectorFrame | null {
  let z: Vec3 = [0, 0, 1];
  let x: Vec3 | null = null;
  let origin = s.point ?? ([0, 0, 0] as Vec3);
  if (s.kind === 'face') {
    if (s.axis) {
      const e = roundExtent(bodyOf(c, s.body), s);
      origin = e ? add(e.base, e.dir, e.height) : s.axis.origin;
      z = unit(s.axis.dir);
    } else {
      origin = centroidOf(s, c) ?? origin;
      z = s.normal ? unit(s.normal) : z;
    }
  } else if (s.kind === 'plane') {
    const f = planeFrame(c, s);
    if (!f) return null;
    origin = f.origin;
    z = frameNormal(f);
    x = f.x_dir;
  } else if (s.axis) {
    origin = s.axis.origin;
    z = unit(s.axis.dir);
  } else if (s.dir) {
    origin = s.ends ? (s.ends[0].map((p, i) => (p + s.ends![1][i]) / 2) as Vec3) : origin;
    z = unit(s.dir);
  } else if (s.sketch != null) {
    const f = sketchFrame(detailOf(c, s.sketch));
    if (f && !s.space) {
      z = frameNormal(f);
      x = f.x_dir;
    }
  }
  if (!x) {
    const flat = add([1, 0, 0], z, -z[0]);
    x = size(flat) > 0.1 ? unit(flat) : across(z);
  }
  return { origin, x, y: cross(z, x), z };
}

/** Lines on faces where they lean by the same angle towards a direction. */
function isoclines(b: BodySnapshot, faces: SelectionItem[], d: Vec3, angle: number): Trace[] {
  const m = bodyModel(b);
  const want = new Set(faces.map((f) => (b.faces.find((x) => x.name === f.ref) ?? b.faces.find((x) => x.index === f.index))?.index));
  const [pos, nor] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('normal')];
  const segs: [Vec3, Vec3][] = [];
  const level = Math.sin(angle);
  const read = (a: typeof pos, i: number): Vec3 => {
    const v: Vec3 = [a.getX(i), -a.getZ(i), a.getY(i)];
    return v;
  };
  m.faceOf.forEach((f, t) => {
    if (!want.has(f)) return;
    const P = [0, 1, 2].map((k) => read(pos, t * 3 + k));
    const V = [0, 1, 2].map((k) => dot(unit(read(nor, t * 3 + k)), d) - level);
    const cut: Vec3[] = [];
    for (let k = 0; k < 3; k++) {
      const [u, w] = [V[k], V[(k + 1) % 3]];
      if ((u < 0) === (w < 0)) continue;
      cut.push(add(P[k], sub(P[(k + 1) % 3], P[k]), u / (u - w)));
    }
    if (cut.length === 2 && far(cut[0], cut[1]) > 1e-6) segs.push([cut[0], cut[1]]);
  });
  const out: Vec3[][] = [];
  while (segs.length) {
    const pts: Vec3[] = [...segs.pop()!];
    for (let i = 0; i < segs.length; i++) {
      const [a, z] = segs[i];
      const [head, tail] = [pts[0], pts[pts.length - 1]];
      if (far(tail, a) < 1e-4) pts.push(z);
      else if (far(tail, z) < 1e-4) pts.push(a);
      else if (far(head, a) < 1e-4) pts.unshift(z);
      else if (far(head, z) < 1e-4) pts.unshift(a);
      else continue;
      segs.splice(i, 1);
      i = -1;
    }
    out.push(pts);
  }
  return out.map(classify).filter((t) => lengthOf(t) > 1e-3);
}

const facesOf = (c: Ctx, list: SelectionItem[] = []) =>
  list.flatMap((s) => (s.kind === 'body' ? (bodyOf(c, s.body)?.faces || []).map((f) => ({ body: s.body!, point: (f.point ?? f.centroid)! })) : [{ body: s.body!, point: s.point! }]));
const curveRefs = (c: Ctx, list: SelectionItem[] = []) =>
  list.flatMap((s) => {
    if (s.kind !== 'sketch') return [{ sketch: s.sketch!, curve: s.ref! }];
    const d = detailOf(c, s.sketch);
    return [...(d?.curves || []).filter((k) => !k.construction && !k.helper && !(k.link && k.fixed && !k.used)).map((k) => String(k.id)), ...(d?.wires || []).map((w) => w.id)].map((id) => ({ sketch: s.sketch!, curve: id }));
  });
const sketchIds = (list: SelectionItem[] = []) => [...new Set(list.map((s) => s.sketch).filter((k): k is number => k != null))];

export const CURVE_FEATURES: Partial<Record<DialogKind, FeatureDef>> = {
  helix: {
    title: 'Helix',
    icon: 'helix',
    defaults: { type: 'face', input: 'turns', startOn: 'angle', start: '0 deg', endOn: 'height', turns: '4', pitch: '25 mm', way: 'cw', flip: false, radius: '25 mm', height: '25 mm', endRadiusOn: false, endRadius: '25 mm' },
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'face', label: 'Cylinder/Cone' }, { id: 'axis', label: 'Axis' }, { id: 'circle', label: 'Circle' }] },
      v.type === 'face'
        ? { t: 'box', key: 'face', label: 'Conical or cylindrical face', accept: { kinds: ['face'] }, max: 1 }
        : v.type === 'axis'
        ? { t: 'box', key: 'axis', label: 'Helix axis', accept: AXIS, max: 1 }
        : { t: 'box', key: 'circle', label: 'Circular edge', accept: { kinds: ['edge', 'sketchCurve'], axial: true }, max: 1 },
      { t: 'select', key: 'input', label: 'Input type', options: [{ id: 'turns', label: 'Turns' }, { id: 'pitch', label: 'Pitch' }, { id: 'both', label: 'Turns and pitch' }] },
      ...(v.type === 'axis'
        ? ([
            { t: 'num', key: 'radius', label: 'Start radius', unit: 'mm' },
            { t: 'check', key: 'endRadiusOn', label: 'End radius', kids: [{ t: 'num', key: 'endRadius', label: 'End radius', unit: 'mm' }] },
          ] as Field[])
        : []),
      { t: 'select', key: 'startOn', label: 'Start condition', options: [{ id: 'angle', label: 'Start angle' }, { id: 'point', label: 'Start point' }] },
      v.startOn === 'angle' ? { t: 'num', key: 'start', label: 'Start angle', unit: 'deg', flip: 'flip' } : { t: 'box', key: 'startPoint', label: 'Start point', accept: POINTS, max: 1 },
      { t: 'select', key: 'endOn', label: 'End condition', options: [{ id: 'height', label: 'Height' }, { id: 'point', label: 'End point' }] },
      ...(v.endOn === 'point' ? [{ t: 'box', key: 'endPoint', label: 'End point', accept: POINTS, max: 1 } as Field] : v.type !== 'face' && v.input !== 'both' ? [{ t: 'num', key: 'height', label: 'Height', unit: 'mm' } as Field] : []),
      ...(v.input !== 'pitch' ? [{ t: 'num', key: 'turns', label: 'Revolutions', unit: '' } as Field] : []),
      ...(v.input !== 'turns' ? [{ t: 'num', key: 'pitch', label: 'Helical pitch', unit: 'mm' } as Field] : []),
      { t: 'select', key: 'way', options: [{ id: 'cw', label: 'Clockwise' }, { id: 'ccw', label: 'Counterclockwise' }] },
      { t: 'check', key: 'profiles', label: 'Show start and end profiles', off: GAP },
    ],
    build: helix,
  },

  fitSpline: {
    title: '3D fit spline',
    icon: 'fitSpline',
    defaults: { type: 'points', closed: false, m0: '1', m1: '1', flip0: false, flip1: false },
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'points', label: 'Vertices' }, { id: 'edges', label: 'Edges' }] },
      ...(v.type === 'points'
        ? ([
            { t: 'box', key: 'points', label: 'Vertices', accept: POINTS },
            { t: 'check', key: 'closed', label: 'Closed spline' },
            ...(v.closed
              ? []
              : [
                  { t: 'box', key: 'd0', label: 'Start direction', accept: WAY, max: 1, optional: true, flip: 'flip0' },
                  { t: 'num', key: 'm0', label: 'Start magnitude', unit: '' },
                  { t: 'check', key: 'k0', label: 'Match curvature at start', off: GAP },
                  { t: 'box', key: 'd1', label: 'End direction', accept: WAY, max: 1, optional: true, flip: 'flip1' },
                  { t: 'num', key: 'm1', label: 'End magnitude', unit: '' },
                  { t: 'check', key: 'k1', label: 'Match curvature at end', off: GAP },
                ]),
          ] as Field[])
        : [{ t: 'box', key: 'edges', label: 'Edges', accept: CURVES, whole: true } as Field]),
      APPROXIMATE,
    ],
    build: (v, s, c) => {
      if (v.type === 'edges') {
        const list = inOrder((s.edges || []).flatMap((e) => tracesOf(c, e)));
        if (!list.length) return null;
        const pts: Vec3[] = [];
        for (const t of list) {
          const own = t.kind === 'line' ? Array.from({ length: 9 }, (_, i) => at(t, i / 8)) : t.pts;
          if (pts.length && far(pts[pts.length - 1], own[0]) > 1e-3) return 'The edges must follow each other.';
          pts.push(...own.slice(pts.length ? 1 : 0));
        }
        return curve([spline(pts)], sketchIds(s.edges));
      }
      const pts = (s.points || []).map((p) => p.point ?? ([0, 0, 0] as Vec3));
      if (pts.length < 2) return pts.length ? 'Pick at least two points.' : null;
      if (v.closed) return pts.length < 3 ? 'A closed spline needs three points.' : curve([spline(smooth(pts, { closed: true }))]);
      const way = (box: string, flip: boolean, m: unknown) => {
        const d = s[box]?.[0] && direction(s[box][0], c);
        return d ? (unit(d).map((k) => k * (flip ? -1 : 1) * approx(m, c, 1)) as Vec3) : undefined;
      };
      const [start, end] = [way('d0', v.flip0, v.m0), way('d1', v.flip1, v.m1)];
      return curve([spline(start || end ? smooth(pts, { start, end }) : pts)]);
    },
  },

  projectedCurve: {
    title: 'Projected curve',
    icon: 'projectedCurve',
    defaults: { type: 'two', way: 'direction' },
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'two', label: 'Two sketches' }, { id: 'face', label: 'Curve to face' }] },
      ...(v.type === 'two'
        ? ([
            { t: 'box', key: 'a', label: 'First sketch', accept: { kinds: ['sketchCurve'], flat: true }, whole: true },
            { t: 'box', key: 'b', label: 'Second sketch', accept: { kinds: ['sketchCurve'], flat: true }, whole: true },
          ] as Field[])
        : ([
            { t: 'box', key: 'edges', label: 'Edges', accept: { kinds: ['sketchCurve'], flat: true }, whole: true },
            { t: 'select', key: 'way', options: [{ id: 'direction', label: 'Direction' }, { id: 'normal', label: 'Normal to target', off: GAP }] },
            { t: 'box', key: 'dir', label: 'Direction', accept: WAY, max: 1, optional: true },
            { t: 'box', key: 'targets', label: 'Targets', accept: { kinds: ['face', 'body'] } },
          ] as Field[])),
      APPROXIMATE,
    ],
    build: (v, s, c) => {
      if (v.type === 'two') {
        const [a, b] = [curveRefs(c, s.a), curveRefs(c, s.b)];
        if (!a.length || !b.length) return null;
        if (a.some((x) => b.some((y) => x.sketch === y.sketch))) return 'Pick curves of two different sketches.';
        return curve(a.flatMap((x) => b.map((y) => ({ command: 'sketch.intersection_curve', params: { a: x, b: y }, may: true }))), [...sketchIds(s.a), ...sketchIds(s.b)]);
      }
      const curves = curveRefs(c, s.edges);
      const targets = facesOf(c, s.targets);
      if (!curves.length || !targets.length) return null;
      const d = s.dir?.[0] && direction(s.dir[0], c);
      if (d && sketchIds(s.edges).some((id) => Math.abs(dot(unit(d), frameNormal(sketchFrame(detailOf(c, id))!))) < 0.9999)) return 'SolidCraft projects square to the sketch only.';
      return curve(targets.map((t) => ({ command: 'sketch.project_to_surface', params: { curves, face: t.point, body: t.body, direction: 'curve' }, may: true })), sketchIds(s.edges));
    },
  },

  bridgingCurve: {
    title: 'Bridging curve',
    icon: 'bridgingCurve',
    defaults: { cont0: 'g1', cont1: 'g1', flip0: false, flip1: false, method: 'magnitude', m0: '1', m1: '1' },
    fields: () => [
      { t: 'box', key: 'a', label: 'Start', accept: { kinds: ['edge', 'sketchCurve', 'vertex', 'sketchPoint'] }, max: 1, flip: 'flip0' },
      { t: 'select', key: 'cont0', label: 'Start continuity', options: SIDE },
      { t: 'box', key: 'b', label: 'End', accept: { kinds: ['edge', 'sketchCurve', 'vertex', 'sketchPoint'] }, max: 1, flip: 'flip1' },
      { t: 'select', key: 'cont1', label: 'End continuity', options: SIDE },
      { t: 'select', key: 'method', label: 'Method', options: [{ id: 'magnitude', label: 'Magnitude/bias' }, { id: 'points', label: 'Control points', off: GAP }] },
      { t: 'num', key: 'm0', label: 'Start magnitude', unit: '' },
      { t: 'num', key: 'm1', label: 'End magnitude', unit: '' },
    ],
    build: (v, s, c) => {
      const [i, j] = [s.a?.[0], s.b?.[0]];
      if (!i || !j) return null;
      const [a, b] = [bridgeEnd(c, i, j, v.flip0), bridgeEnd(c, j, i, v.flip1)];
      if (!a || !b) return null;
      const d = far(a.p, b.p);
      if (d < 1e-6) return 'These ends already meet.';
      if (v.cont0 === 'g3' || v.cont1 === 'g3') {
        if (v.cont0 !== v.cont1) return 'SolidCraft matches flow at both ends or at neither.';
        // Between copies of the two curves, which go again. Each copy is found by the end the bridge starts at.
        const [ta, tb] = [traceAt(c, i, a.p), traceAt(c, j, b.p)];
        if (!ta || !tb) return 'Match flow needs a curve at both ends.';
        return curve([
          ...drawn(ta), ...drawn(tb),
          { command: 'sketch.blend_curve3d', params: { a: `$${drawn(ta).length - 1}.end`, b: `$${drawn(ta).length + drawn(tb).length - 1}.end`, continuity: 'g3' } },
          { command: 'sketch.delete', params: { entities: [...drawn(ta), ...drawn(tb)].map((_, k) => `$${k}*`) } },
        ]);
      }
      const chord = unit(sub(b.p, a.p));
      const lead = (e: typeof a, cont: string, straight: Vec3) => (cont === 'g0' || size(e.out) < 0.5 ? straight : e.out);
      const [ta, tb] = [lead(a, v.cont0, chord), lead(b, v.cont1, chord.map((x) => -x) as Vec3)];
      const [la, lb] = [d * approx(v.m0, c, 1), d * approx(v.m1, c, 1)];
      if (v.cont0 !== 'g2' && v.cont1 !== 'g2') return curve([{ command: 'sketch.spline3d.control_point', params: { points: [a.p, add(a.p, ta, la / 3), add(b.p, tb, lb / 3), b.p] } }]);
      const inner = (e: typeof a, t: Vec3, l: number, cont: string) => {
        const p1 = add(e.p, t, l / 5);
        return [p1, add(add(p1, t, l / 5), cont === 'g2' ? e.bend : [0, 0, 0], (l * l) / 20)];
      };
      const [p1, p2] = inner(a, ta, la, v.cont0);
      const [q1, q2] = inner(b, tb, lb, v.cont1);
      return curve([spline(bezier([a.p, p1, p2, q2, q1, b.p]))]);
    },
  },

  compositeCurve: {
    title: 'Composite curve',
    icon: 'compositeCurve',
    defaults: {},
    fields: () => [{ t: 'box', key: 'edges', label: 'Edges', accept: CURVES, whole: true }, APPROXIMATE],
    build: (_v, s, c) => {
      const list = inOrder((s.edges || []).flatMap((e) => tracesOf(c, e)));
      return list.length ? curve(list.flatMap(drawn), sketchIds(s.edges)) : null;
    },
  },

  intersectionCurve: {
    title: 'Intersection curve',
    icon: 'intersectionCurve',
    defaults: {},
    fields: () => [
      { t: 'box', key: 'a', label: 'Group 1', accept: { kinds: ['face', 'body'] } },
      { t: 'box', key: 'b', label: 'Group 2', accept: { kinds: ['face', 'body'] } },
      APPROXIMATE,
    ],
    build: (_v, s) => {
      if (!s.a?.length || !s.b?.length) return null;
      const ref = (x: SelectionItem) => (x.kind === 'body' ? { body: x.body } : { face: x.point, body: x.body });
      return curve(s.a.flatMap((x) => s.b.map((y) => ({ command: 'sketch.intersection_curve', params: { a: ref(x), b: ref(y) }, may: true }))));
    },
  },

  trimCurve: {
    title: 'Trim curve',
    icon: 'trimCurve',
    defaults: { op: 'extend', end: 'blind', dist: '25 mm', shape: 'curvature', flip: false },
    fields: (v) => [
      { t: 'tabs', key: 'op', options: [{ id: 'trim', label: 'Trim' }, { id: 'extend', label: 'Extend' }] },
      { t: 'box', key: 'curves', label: 'Curves to adjust', accept: CURVES, flip: 'flip' },
      { t: 'select', key: 'end', options: [{ id: 'blind', label: 'Blind' }, { id: 'to', label: 'Up to entity' }] },
      v.end === 'blind' ? { t: 'num', key: 'dist', label: 'Distance', unit: 'mm' } : { t: 'box', key: 'to', label: 'Up to entity', accept: { kinds: ['plane', 'face', 'vertex', 'sketchPoint', 'origin'], planar: true }, max: 1 },
      ...(v.op === 'extend' ? [{ t: 'select', key: 'shape', options: [{ id: 'curvature', label: 'Curvature' }, { id: 'tangent', label: 'Tangent' }] } as Field] : []),
    ],
    build: (v, s, c) => {
      if (!s.curves?.length) return null;
      const to = s.to?.[0];
      if (v.end === 'to' && !to) return null;
      let goal: ((p: Vec3) => number) | null = null;
      if (to) {
        const f = to.kind === 'plane' ? planeFrame(c, to) : null;
        const n = f ? frameNormal(f) : to.kind === 'face' ? to.normal : null;
        const o = f?.origin ?? to.point ?? ([0, 0, 0] as Vec3);
        goal = n ? (p) => dot(sub(p, o), n) : null;
      }
      const spot = to?.point ?? ([0, 0, 0] as Vec3);
      const steps: Step[] = [];
      for (const item of s.curves) {
        for (const whole of tracesOf(c, item)) {
          if (whole.closed) return 'A closed curve has no ends to move.';
          // The end that moves is the last one.
          const t: Trace = v.flip ? { ...whole, pts: [...whole.pts].reverse() } : whole;
          const reach = (len: number, from: Trace, outward: boolean): number | null => {
            // How far along `from` (0…, in lengths of it) the end goes.
            if (v.end === 'blind') return approx(v.dist, c, 25) / len;
            const most = outward ? (from.kind === 'arc' ? 0.999 * (Math.PI * 2 * endRadius(from)) / len : 1e4 / len) : 1;
            if (!goal) {
              let best = { u: 0, d: Infinity };
              for (let i = 0; i <= 4000; i++) {
                const u = (outward && from.kind === 'line' ? Math.min(most, 100) : most) * (i / 4000);
                const d = far(at(from, u), spot);
                if (d < best.d) best = { u, d };
              }
              return best.u || null;
            }
            let prev = goal(at(from, 0));
            const N = 4000;
            if (from.kind === 'line') {
              const step = goal(at(from, 1)) - prev;
              const u = -prev / step;
              return Number.isFinite(u) && u > 1e-9 && u <= most ? u : null;
            }
            for (let i = 1; i <= N; i++) {
              const u = (most * i) / N;
              const now = goal(at(from, u));
              if ((now < 0) !== (prev < 0) && Math.abs(prev) > 1e-9) {
                let [lo, hi] = [(most * (i - 1)) / N, u];
                for (let k = 0; k < 40; k++) {
                  const mid = (lo + hi) / 2;
                  if ((goal(at(from, mid)) < 0) === (prev < 0)) lo = mid;
                  else hi = mid;
                }
                return hi;
              }
              prev = now;
            }
            return null;
          };
          if (v.op === 'trim') {
            const back: Trace = { ...t, pts: [...t.pts].reverse() };
            const u = reach(lengthOf(t), back, false);
            if (u == null) return 'The curve does not reach that entity.';
            if (u >= 1) return 'Nothing of the curve would be left.';
            steps.push(...drawn(part(t, 0, 1 - u)));
            continue;
          }
          const e = endOf(t, true);
          const bent = v.shape === 'curvature' && size(e.bend) > 1e-9;
          let on: Trace;
          if (bent) {
            const r = 1 / size(e.bend);
            const center = add(e.p, unit(e.bend), r);
            const arc = (a: number) => add(add(center, unit(e.bend), -r * Math.cos(a)), e.out, r * Math.sin(a));
            on = { kind: 'arc', closed: false, pts: Array.from({ length: 13 }, (_, i) => arc((i / 12) * 1)) };
          } else on = { kind: 'line', closed: false, pts: [e.p, add(e.p, e.out)] };
          const u = reach(lengthOf(on), on, true);
          if (u == null) return 'The curve does not reach that entity.';
          const more = part(on, 0, u);
          if (t.kind === on.kind) {
            // One longer line or arc.
            if (t.kind === 'line') steps.push(line(t.pts[0], more.pts[1]));
            else {
              const pts = [...t.pts, ...more.pts.slice(1)];
              steps.push(...drawn({ kind: 'arc', closed: false, pts: [pts[0], ...pts.slice(1)] }));
            }
          } else steps.push(...drawn(t), ...drawn(more));
        }
      }
      return { ...curve(steps, sketchIds(s.curves)), flip: 'flip' };
    },
  },

  isocline: {
    title: 'Isocline',
    icon: 'isocline',
    defaults: { angle: '3 deg', flip: false },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces', accept: { kinds: ['face', 'body'] } },
      { t: 'box', key: 'dir', label: 'Direction', accept: WAY, max: 1, flip: 'flip' },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      { t: 'check', key: 'split', label: 'Split faces' },
    ],
    build: (v, s, c) => {
      const d = s.dir?.[0] && direction(s.dir[0], c);
      if (!s.faces?.length || !d) return null;
      const way = unit(d).map((x) => (v.flip ? -x : x)) as Vec3;
      const out: Trace[] = [];
      for (const name of new Set(s.faces.map((f) => f.body))) {
        const b = bodyOf(c, name);
        if (!b) continue;
        const own = s.faces.filter((f) => f.body === name);
        const faces = own.some((f) => f.kind === 'body') ? b.faces.filter((f) => f.surface_type !== 'plane').map((f) => ({ ref: f.name, index: f.index } as SelectionItem)) : own;
        out.push(...isoclines(b, faces, way, rad(v.angle, c)));
      }
      if (!out.length) return 'These faces do not lean by that angle anywhere.';
      if (!v.split) return curve(out.flatMap(drawn));
      const first = s.faces[0].body;
      if (s.faces.some((f) => f.body !== first)) return 'Split the faces of one part at a time.';
      return splitAlong(out.flatMap(drawn), facesOf(c, s.faces), first!);
    },
  },

  offsetCurve: {
    title: 'Offset curve',
    icon: 'offsetCurve',
    defaults: { dist: '25 mm', flip: false, type: 'geodesic', gap: 'linear', mode: 'offset' },
    fields: () => [
      { t: 'box', key: 'edges', label: 'Edges', accept: CURVES, whole: true },
      { t: 'num', key: 'dist', label: 'Distance', unit: 'mm', flip: 'flip' },
      { t: 'select', key: 'type', label: 'Offset type', options: [{ id: 'geodesic', label: 'Geodesic' }, { id: 'euclidean', label: 'Euclidean', off: GAP }] },
      { t: 'select', key: 'gap', label: 'Gap fill', options: [{ id: 'linear', label: 'Linear' }, { id: 'round', label: 'Round', off: GAP }] },
      { t: 'select', key: 'mode', options: [{ id: 'offset', label: 'Offset' }, { id: 'extend', label: 'Offset and extend', off: GAP }, { id: 'split', label: 'Offset, extend, and split' }] },
      { t: 'box', key: 'targets', label: 'Targets', accept: { kinds: ['face'] }, max: 1 },
      APPROXIMATE,
    ],
    build: (v, s, c) => {
      const f = s.targets?.[0];
      if (!s.edges?.length || !f) return null;
      const steps = s.edges.flatMap((e): Step[] =>
        e.kind === 'edge'
          ? [{ command: 'surface.offset_curve', params: { face: f.point, body: f.body, from: { edge: e.point }, distance: approx(v.dist, c, 25) } }]
          : curveRefs(c, [e]).map((r) => ({ command: 'surface.offset_curve', params: { face: f.point, body: f.body, from: r, distance: approx(v.dist, c, 25), flip: v.flip } }))
      );
      if (v.mode === 'split') return { ...splitAlong(steps, [f], f.body!), flip: 'flip', consumes: sketchIds(s.edges) };
      return { ...curve(steps, sketchIds(s.edges)), flip: 'flip' };
    },
  },

  isoparametricCurve: {
    title: 'Isoparametric curve',
    icon: 'isoparametricCurve',
    defaults: { way: 'u', equal: false, n: '1', pos: '0.5' },
    fields: (v) => [
      { t: 'box', key: 'face', label: 'Select face', accept: { kinds: ['face'] }, max: 1 },
      { t: 'select', key: 'way', label: 'Direction', options: [{ id: 'u', label: 'U' }, { id: 'v', label: 'V' }] },
      { t: 'check', key: 'equal', label: 'Equal spacing' },
      v.equal ? { t: 'num', key: 'n', label: 'Number of curves', unit: '' } : { t: 'text', key: 'pos', label: 'Positions' },
    ],
    build: (v, s) => {
      const f = s.face?.[0];
      if (!f) return null;
      const n = count(v.n);
      const list = v.equal ? Array.from({ length: n }, (_, i) => (i + 1) / (n + 1)) : (String(v.pos).match(/\d*\.?\d+/g) || []).map(Number);
      if (!list.length) return 'Type positions between 0 and 1, such as 0.25, 0.5.';
      if (list.some((t) => t < 0 || t > 1)) return 'Positions run from 0 to 1.';
      // A first curve across the face finds the places the others go through, and goes again.
      return curve([
        { command: 'sketch.isoparametric_curve', params: { face: f.point, body: f.body, direction: v.way === 'u' ? 'v' : 'u' } },
        ...list.map((t) => ({ command: 'sketch.isoparametric_curve', params: { face: { along: '$0', t: Math.min(0.999, Math.max(0.001, t)) }, body: f.body, direction: v.way } })),
        { command: 'sketch.delete', params: { entities: ['$0*'] } },
      ]);
    },
  },

  routingCurve: {
    title: 'Routing curve',
    icon: 'routingCurve',
    defaults: { type: 'points', shape: 'spline', closed: false, bend: '0 mm' },
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'points', label: 'Points' }, { id: 'segments', label: 'Segments', off: GAP }] },
      { t: 'select', key: 'shape', options: [{ id: 'spline', label: 'Interpolated spline' }, { id: 'line', label: 'Polyline' }] },
      { t: 'box', key: 'points', label: 'Vertices', accept: POINTS },
      { t: 'check', key: 'closed', label: 'Closed' },
      ...(v.shape === 'line' ? [{ t: 'num', key: 'bend', label: 'Bend radius', unit: 'mm' } as Field] : []),
    ],
    build: (v, s, c) => {
      const pts = (s.points || []).map((p) => p.point ?? ([0, 0, 0] as Vec3));
      if (pts.length < 2) return pts.length ? 'Pick at least two points.' : null;
      if (v.closed && pts.length < 3) return 'A closed route needs three points.';
      if (v.shape === 'spline') return curve([spline(v.closed ? smooth(pts, { closed: true }) : pts)]);
      const r = approx(v.bend, c, 0);
      const n = pts.length;
      // Corners become arcs; the lines run between their ends.
      const corner = pts.map((p, i) => {
        if (!r || (!v.closed && (i === 0 || i === n - 1))) return { in: p, out: p, arc: null as null | [Vec3, Vec3, Vec3] };
        const [u, w] = [unit(sub(pts[(i - 1 + n) % n], p)), unit(sub(pts[(i + 1) % n], p))];
        const half = Math.acos(Math.max(-1, Math.min(1, dot(u, w)))) / 2;
        if (half > Math.PI / 2 - 1e-6 || half < 1e-6) return { in: p, out: p, arc: null };
        const back = r / Math.tan(half);
        const m = unit(add(u, w));
        const a = add(p, u, back);
        const b = add(p, w, back);
        return { in: a, out: b, arc: [a, add(p, m, r / Math.sin(half) - r), b] as [Vec3, Vec3, Vec3], back };
      });
      const steps: Step[] = [];
      for (let i = 0; i < (v.closed ? n : n - 1); i++) {
        const [a, b] = [corner[i], corner[(i + 1) % n]];
        const room = far(pts[i], pts[(i + 1) % n]) - ((a as { back?: number }).back ?? 0) - ((b as { back?: number }).back ?? 0);
        if (room < -1e-6) return 'The bend radius is too large for these points.';
        if (room > 1e-6) steps.push(line(a.out, b.in));
        if (b.arc) steps.push({ command: 'sketch.arc3d', params: { start: b.arc[0], through: b.arc[1], end: b.arc[2] } });
      }
      return curve(steps);
    },
  },

  mateConnector: {
    title: 'Mate connector',
    icon: 'mateConnector',
    defaults: { type: 'on', flip: false, quarter: '0', move: false, dx: '0 mm', dy: '0 mm', dz: '0 mm', about: 'z', angle: '0 deg', realign: false },
    fields: (v) => [
      { t: 'select', key: 'type', label: 'Origin type', options: [{ id: 'on', label: 'On entity' }, { id: 'between', label: 'Between entities' }] },
      { t: 'box', key: 'on', label: 'Origin entity', accept: { kinds: ['face', 'edge', 'vertex', 'sketchCurve', 'sketchPoint', 'origin', 'plane'] }, max: 1, flip: 'flip' },
      ...(v.type === 'between' ? [{ t: 'box', key: 'other', label: 'Between entity', accept: { kinds: ['face', 'edge', 'vertex', 'sketchPoint', 'origin'] }, max: 1 } as Field] : []),
      { t: 'select', key: 'quarter', label: 'Secondary axis', options: ['0', '90', '180', '270'].map((id) => ({ id, label: `${id}°` })) },
      {
        t: 'check', key: 'realign', label: 'Realign',
        kids: [
          { t: 'box', key: 'zdir', label: 'Primary axis entity', accept: WAY, max: 1, optional: true },
          { t: 'box', key: 'xdir', label: 'Secondary axis entity', accept: WAY, max: 1, optional: true },
        ],
      },
      {
        t: 'check', key: 'move', label: 'Move',
        kids: [
          { t: 'num', key: 'dx', label: 'X', unit: 'mm' },
          { t: 'num', key: 'dy', label: 'Y', unit: 'mm' },
          { t: 'num', key: 'dz', label: 'Z', unit: 'mm' },
          { t: 'select', key: 'about', label: 'Rotate about', options: ['x', 'y', 'z'].map((id) => ({ id, label: id.toUpperCase() })) },
          { t: 'num', key: 'angle', label: 'Rotation angle', unit: 'deg' },
        ],
      },
      { t: 'check', key: 'owner', label: 'Owner entity', off: 'Mate connectors belong to the Part Studio here' },
    ],
    build: (v, s, c) => {
      const f = s.on?.[0] && frameOn(c, s.on[0]);
      if (!f) return null;
      let { origin, x, z } = f;
      if (v.type === 'between') {
        const g = s.other?.[0] && frameOn(c, s.other[0]);
        if (!g) return null;
        origin = origin.map((p, i) => (p + g.origin[i]) / 2) as Vec3;
      }
      if (v.realign) {
        const [zd, xd] = [s.zdir?.[0] && direction(s.zdir[0], c), s.xdir?.[0] && direction(s.xdir[0], c)];
        if (zd) z = unit(zd);
        if (xd) x = xd;
        const flat = add(x, z, -dot(x, z));
        x = size(flat) > 1e-6 ? unit(flat) : across(z);
      }
      if (v.flip) z = z.map((k) => -k) as Vec3;
      x = turn(x, z, (Number(v.quarter) * Math.PI) / 180);
      let y = cross(z, x);
      if (v.move) ({ origin, x, y, z } = shifted(c, { origin, x, y, z }, v as Shift));
      // Large enough to see and pick next to the parts.
      const pts = c.bodies.filter((b) => b.visible && !isSurface(b)).flatMap((b) => b.positions);
      const span = pts.length ? Math.max(...[0, 1, 2].map((k) => pts.reduce((m, p) => Math.max(m, p[k]), -Infinity) - pts.reduce((m, p) => Math.min(m, p[k]), Infinity))) : 50;
      const l = Math.max(2, span * 0.08);
      return { ...curve([line(origin, add(origin, x, l)), line(origin, add(origin, y, l)), line(origin, add(origin, z, l * 1.4))]), flip: 'flip' };
    },
  },
};

const endRadius = (t: Trace) => circleOf(t.pts[0], t.pts[Math.round((t.pts.length - 1) / 3)], t.pts[Math.round((2 * (t.pts.length - 1)) / 3)])?.radius ?? 1;
