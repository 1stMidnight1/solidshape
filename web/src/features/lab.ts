/** The experimental features: they show in the menus once they are switched on in the settings. */
import type { FaceInfo, SelectionItem, Vec3 } from '../types';
import { corners, eachPoint } from '../mesh';
import { ownerFeature } from '../viewer/bodyModel';
import { Basis, sketchFrame, sketchRegions } from '../viewer/sketchGeom';
import { toCad } from '../viewer/rig';
import { approx, bodyNames, count, detailOf, direction, patternFields, seedBox, seeds, type Build, type Ctx, type FeatureDef, type Field, type Option, type Sels, type Values } from './common';
import { BELT } from './beltDialog';
import { autoLayout } from './layout';
import { byParts, grower, pickedFaces, type FaceGroup } from './faceCopies';
import { fillGrid, hull, type Line, type P } from './fill';
import { ISO, UNIFIED, inch, major } from './more';
import { add, bodyOf, cross, dot, size, sub, unit, wallOf } from './shape';
import { isSimple, row, simpleField, simplified } from './simple';
import { SPUR_GEAR } from './spurGear';

/* ---------------------------------------------------------------- fill pattern */

/** The target's border in its own plane, and the plane. */
function targetOf(c: Ctx, s: SelectionItem): { border: Line[]; flat: (p: Vec3) => P; normal: Vec3; axes: [Vec3, Vec3]; face?: { body: string; index: number } } | null {
  if (s.kind === 'region') {
    const detail = detailOf(c, s.sketch);
    const frame = sketchFrame(detail);
    const r = detail && sketchRegions(detail).find((x) => x.key === s.regionKey);
    if (!frame || !r) return null;
    const b = new Basis(frame);
    const [o, x, y] = [toCad(b.to3([0, 0])), sub(toCad(b.to3([1, 0])), toCad(b.to3([0, 0]))), sub(toCad(b.to3([0, 1])), toCad(b.to3([0, 0])))];
    const round = (l: P[]): Line[] => l.map((p, i) => [p, l[(i + 1) % l.length]]);
    return { border: [r.outer, ...r.holes].flatMap((l) => round(l as P[])), flat: (p) => [dot(sub(p, o), x), dot(sub(p, o), y)], normal: cross(x, y), axes: [x, y] };
  }
  const b = bodyOf(c, s.body);
  const f = b?.faces.find((k) => k.name === s.ref) ?? b?.faces.find((k) => k.index === s.index);
  if (!b || !f?.plane_normal) return null;
  const normal = unit(f.plane_normal);
  const x = unit(cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const y = cross(normal, x);
  const o = f.centroid ?? s.point!;
  const flat = (p: Vec3): P => [dot(sub(p, o), x), dot(sub(p, o), y)];
  const m = b.mesh;
  const at = (i: number): Vec3 => [m.points[i * 3], m.points[i * 3 + 1], m.points[i * 3 + 2]];
  const border: Line[] = [];
  for (let i = 0; i < m.sides.length; i += 4) if ((m.sides[i + 2] === f.index) !== (m.sides[i + 3] === f.index)) border.push([flat(at(m.sides[i])), flat(at(m.sides[i + 1]))]);
  return { border, flat, normal, axes: [x, y], face: { body: b.name, index: f.index } };
}
type Target = NonNullable<ReturnType<typeof targetOf>>;
/** Along the longest straight piece of the border. */
function longest({ border, axes: [x, y] }: Target): Vec3 {
  let [u, v, most] = [1, 0, 0];
  for (const [p, q] of border) {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d > most * 1.001) [u, v, most] = [q[0] - p[0], q[1] - p[1], d];
  }
  // The same line can run either way round the border.
  if (u < -1e-9 || (Math.abs(u) <= 1e-9 && v < 0)) [u, v] = [-u, -v];
  return unit(add(add([0, 0, 0], x, u), y, v));
}
/**
 * What picked faces stand for: the hole, pocket or boss around each of them, as far as one feature made it. A hole
 * drawn along with its plate is one with the whole plate, so there only the picked faces count.
 */
function shapesOf(list: SelectionItem[], c: Ctx, t: Target): FaceGroup[] {
  const out: FaceGroup[] = [];
  const wide = (pts: P[]) => [0, 1].map((k) => pts.reduce((m, p) => Math.max(m, p[k]), -Infinity) - pts.reduce((m, p) => Math.min(m, p[k]), Infinity));
  const whole = wide(t.border.flat());
  for (const { b, picked } of pickedFaces(list, c)) {
    const grow = grower(b);
    const done = new Set<FaceInfo>();
    for (const f of picked) {
      if (done.has(f)) continue;
      const maker = ownerFeature(f.name);
      let faces = maker == null ? [] : grow(f, (x) => ownerFeature(x.name) === maker && !(t.face?.body === b.name && t.face.index === x.index));
      const size = wide(faces.flatMap((x) => corners(b, x.index).flat().map(t.flat)));
      if (!faces.length || size.some((d, k) => d > whole[k] - 1e-3)) faces = grow(f, (x) => picked.includes(x));
      faces.forEach((x) => done.add(x));
      out.push({ body: b.name, faces });
    }
  }
  return out;
}
/** The features that made these faces and nothing else, by name; null where one of them made more. */
function makersOf(list: FaceGroup[], c: Ctx): string[] | null {
  const mine = list.flatMap((x) => x.faces);
  const ids = new Set(mine.map((f) => ownerFeature(f.name)));
  if (ids.has(null) || c.bodies.some((b) => b.faces.some((f) => ids.has(ownerFeature(f.name)) && !mine.includes(f)))) return null;
  return c.state.timeline.filter((x) => ids.has(x.id)).map((x) => x.name);
}
/** The outlines of what is copied, as seen on the target. */
function outlines(v: Values, s: Sels, c: Ctx, flat: (p: Vec3) => P, picked: FaceGroup[]): P[][] {
  if (v.type === 'part')
    return bodyNames(s.seeds).flatMap((name) => {
      const pts: P[] = [];
      const b = bodyOf(c, name);
      if (b) eachPoint(b, (p) => pts.push(flat(p)));
      return pts.length ? [hull(pts)] : [];
    });
  // A feature's hidden steps make faces of their own.
  if (v.type === 'face') return picked.map(({ body, faces }) => hull(faces.flatMap((f) => corners(bodyOf(c, body)!, f.index).flat().map(flat))));
  const steps = (s.features || []).map((f) => c.state.timeline.filter((t) => t.id === f.feature || t.partOf === f.feature).map((t) => t.id));
  return steps.flatMap((ids) => {
    const pts = c.bodies.flatMap((b) => b.faces.filter((f) => ids.includes(ownerFeature(f.name) as number)).flatMap((f) => corners(b, f.index).flat().map(flat)));
    return pts.length ? [hull(pts)] : [];
  });
}

/* ---------------------------------------------------------------- threads */

const inches = (rows: Record<string, number>) => Object.fromEntries(Object.entries(rows).map(([k, n]) => [k, [n]]));
/** ISO 2904: the usual pitch first. */
const TRAPEZOIDAL: Record<string, number[]> = {
  '8': [1.5], '9': [2, 1.5], '10': [2, 1.5], '11': [2, 3], '12': [3, 2], '14': [3, 2], '16': [4, 2], '18': [4, 2], '20': [4, 2], '22': [5, 8, 3], '24': [5, 8, 3], '26': [5, 8, 3], '28': [5, 8, 3],
  '30': [6, 10, 3], '32': [6, 10, 3], '34': [6, 10, 3], '36': [6, 10, 3], '38': [7, 10, 3], '40': [7, 10, 3], '42': [7, 10, 3], '44': [7, 12, 3], '46': [8, 12, 3], '48': [8, 12, 3], '50': [8, 12, 3],
  '52': [8, 12, 3], '55': [9, 14, 3], '60': [9, 14, 3], '65': [10, 16, 4], '70': [10, 16, 4], '75': [10, 16, 4], '80': [10, 16, 4], '85': [12, 18, 4], '90': [12, 18, 4], '95': [12, 18, 4], '100': [12, 20, 4],
};
const ACME = inches({
  '1/4': 16, '5/16': 14, '3/8': 12, '7/16': 12, '1/2': 10, '5/8': 8, '3/4': 6, '7/8': 6, '1': 5, '1 1/8': 5, '1 1/4': 5, '1 3/8': 4, '1 1/2': 4, '1 3/4': 4, '2': 4, '2 1/4': 3, '2 1/2': 3, '2 3/4': 3, '3': 2,
});
/** BSW, then BSF. */
const WHITWORTH: Record<string, number[]> = {
  '1/8': [40], '3/16': [24, 32], '1/4': [20, 26], '5/16': [18, 22], '3/8': [16, 20], '7/16': [14, 18], '1/2': [12, 16], '9/16': [12, 16], '5/8': [11, 14], '3/4': [10, 12], '7/8': [9, 11], '1': [8, 10],
  '1 1/8': [7, 9], '1 1/4': [7, 9], '1 1/2': [6, 8], '1 3/4': [5, 7], '2': [4.5, 7],
};
/** Outside diameters of pipe threads, in mm. */
const NPT: Record<string, number> = { '1/16': 7.938, '1/8': 10.287, '1/4': 13.716, '3/8': 17.145, '1/2': 21.336, '3/4': 26.67, '1': 33.401, '1 1/4': 42.164, '1 1/2': 48.26, '2': 60.325, '2 1/2': 73.025, '3': 88.9, '4': 114.3 };
const BSP: Record<string, number> = { '1/16': 7.723, '1/8': 9.728, '1/4': 13.157, '3/8': 16.662, '1/2': 20.955, '3/4': 26.441, '1': 33.249, '1 1/4': 41.91, '1 1/2': 47.803, '2': 59.614, '2 1/2': 75.184, '3': 87.884, '4': 113.03 };
const NPT_TPI = (id: string) => ({ '1/16': 27, '1/8': 27, '1/4': 18, '3/8': 18, '1/2': 14, '3/4': 14, '2 1/2': 8, '3': 8, '4': 8 } as Record<string, number>)[id] ?? 11.5;

interface Standard {
  label: string;
  /** Pitches in mm, or threads per inch, of each size. */
  sizes?: Record<string, number[]>;
  metric?: boolean;
  /** The outside diameter in mm. */
  major: (size: string) => number;
  /** As the engine reads it. */
  name: (size: string, pitch: number, inside: boolean) => string;
  /** Runs to a cone: one start, right-handed, no clearance. */
  taper?: boolean;
}
const dash = (s: string) => s.replace(' ', '-');
const STANDARDS: Record<string, Standard> = {
  iso: { label: 'ISO metric', sizes: ISO, metric: true, major, name: (s, p) => `${s}x${p}` },
  unified: { label: 'Unified (UTS)', sizes: UNIFIED, major, name: (s, p) => `${dash(s)}-${p} ${UNIFIED[s]?.[0] === p ? 'UNC' : 'UNF'}` },
  trapezoidal: { label: 'ISO trapezoidal', sizes: TRAPEZOIDAL, metric: true, major: Number, name: (s, p) => `Tr ${s}x${p}` },
  acme: { label: 'ACME', sizes: ACME, major: (s) => inch(s) * 25.4, name: (s, p) => `${s}-${p} ACME` },
  whitworth: { label: 'Whitworth', sizes: WHITWORTH, major: (s) => inch(s) * 25.4, name: (s, p) => `${dash(s)} ${WHITWORTH[s]?.[0] === p ? 'BSW' : 'BSF'}` },
  bspp: { label: 'BSPP (G)', sizes: Object.fromEntries(Object.keys(BSP).map((k) => [k, []])), major: (s) => BSP[s], name: (s) => `G ${s}` },
  bspt: { label: 'BSPT (R)', sizes: Object.fromEntries(Object.keys(BSP).map((k) => [k, []])), major: (s) => BSP[s], name: (s, _p, inside) => `${inside ? 'Rc' : 'R'} ${s}`, taper: true },
  npt: { label: 'NPT', sizes: Object.fromEntries(Object.keys(NPT).map((k) => [k, []])), major: (s) => NPT[s], name: (s) => `${dash(s)} NPT`, taper: true },
  custom: { label: 'Custom', major: () => 0, name: () => '' },
};
const PROFILES: Option[] = [
  { id: 'v', label: 'V' },
  { id: 'Tr', label: 'Trapezoidal 30°' },
  { id: 'Acme', label: 'ACME 29°' },
  { id: 'S', label: 'Buttress 3°/30°' },
  { id: 'Butt', label: 'Buttress 7°/45°' },
  { id: 'Square', label: 'Square' },
];
const pitchOf = (std: Standard, id: string, p: number) => (std === STANDARDS.npt ? 25.4 / NPT_TPI(id) : std.metric ? p : p ? 25.4 / p : 0);

/** Sizes follow the first face, as long as none was chosen. */
function threadFit(v: Values, s: Sels, c: Ctx, touched: Set<string>): Values {
  const std = STANDARDS[v.standard] ?? STANDARDS.iso;
  const w = s.faces?.[0] && wallOf(c, s.faces[0]);
  if (!std.sizes) {
    const wide = w && 2 * w.r + (w.inside ? 1.0825 * approx(v.customPitch, c, 1.5) : 0);
    return wide && !touched.has('diameter') ? { diameter: c.state.doc.units === 'in' ? `${Number((wide / 25.4).toFixed(4))} in` : `${Number(wide.toFixed(3))} mm` } : {};
  }
  const out: Values = {};
  const ids = Object.keys(std.sizes);
  if (w && (!touched.has('size') || !ids.includes(v.size))) {
    // A hole is drilled to the inner diameter, or drawn at the size itself; a smaller thread does not reach its wall.
    const off = (id: string) => (w.inside && std.major(id) < 2 * w.r - 0.05 ? 1e6 - std.major(id) : Math.min(Math.abs(std.major(id) - 2 * w.r), w.inside ? Math.abs(std.major(id) - 1.0825 * pitchOf(std, id, std.sizes![id][0]) - 2 * w.r) : Infinity));
    out.size = ids.reduce((a, b) => (off(b) < off(a) ? b : a));
  } else if (!ids.includes(v.size)) out.size = ids[Math.floor(ids.length / 4)];
  const pitches = std.sizes[out.size ?? v.size].map(String);
  if (pitches.length && (!touched.has('pitch') || !pitches.includes(String(v.pitch)))) out.pitch = pitches[0];
  return out;
}

/* ---------------------------------------------------------------- features */

export const LAB: { fillPattern: FeatureDef; advancedThread: FeatureDef; belt: FeatureDef; autoLayout: FeatureDef; spurGear: FeatureDef } = {
  belt: BELT,
  autoLayout,
  spurGear: SPUR_GEAR,
  fillPattern: {
    title: 'Fill pattern',
    icon: 'patternFill',
    defaults: { type: 'face', op: 'new', shape: 'hex', dist: '10 mm', gap: '2 mm' },
    fields: (v) => [
      ...patternFields('pattern'),
      ...seedBox(v, 'pattern'),
      { t: 'box', key: 'target', label: 'Face or sketch region to fill', accept: { kinds: ['face', 'region'], planar: true }, max: 1 },
      { t: 'box', key: 'dir', label: 'Direction', accept: { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true }, max: 1, optional: true },
      { t: 'select', key: 'shape', label: 'Pattern', right: true, options: [{ id: 'hex', label: 'Hexagonal' }, { id: 'square', label: 'Square' }] },
      { t: 'num', key: 'dist', label: 'Distance', unit: 'mm' },
      { t: 'num', key: 'gap', label: 'Border', unit: 'mm' },
      ...simpleField(v),
    ],
    build: (v, s, c) => {
      const face = v.type === 'face';
      const t = s.target?.[0] && targetOf(c, s.target[0]);
      if (!t) return null;
      const picked = face && s.faces?.length ? shapesOf(s.faces, c, t) : [];
      if (picked.some((x) => x.body !== picked[0].body)) return 'Pick faces of one part.';
      const makers = makersOf(picked, c);
      const seed = !face ? seeds(v, s) : !picked.length ? null : makers?.length ? { features: makers } : { faces: true };
      const d = s.dir?.[0] ? direction(s.dir[0], c) : longest(t);
      if (!seed || !d) return null;
      const lie = sub(d, add([0, 0, 0], t.normal, dot(d, t.normal)));
      if (size(lie) < 1e-3) return 'Pick a direction that runs along the face to fill.';
      const one = unit(lie);
      const side = cross(t.normal, one);
      const two = v.shape === 'hex' ? add(add([0, 0, 0], one, 0.5), side, Math.sqrt(3) / 2) : side;
      const step = approx(v.dist, c);
      if (!(step > 0)) return 'Distance must be more than 0.';
      // Picked by mistake instead of the wall of a hole in it.
      if (t.face && picked.some((x) => x.body === t.face!.body && x.faces.some((f) => f.index === t.face!.index))) return 'Faces to pattern: pick the walls of the hole or boss, not the face to fill.';
      const shapes = outlines(v, s, c, t.flat, picked);
      if (!shapes.length) return 'What to pattern leaves no faces to go by.';
      const zero = t.flat([0, 0, 0]);
      const way = (x: Vec3): P => {
        const p = t.flat(x);
        return [(p[0] - zero[0]) * step, (p[1] - zero[1]) * step];
      };
      const grid = fillGrid(t.border, shapes, way(one), way(two), approx(v.gap, c));
      if (typeof grid === 'string') return grid;
      const turned = (d: Vec3, way?: 1 | -1): Vec3 => (way === -1 ? [-d[0], -d[1], -d[2]] : d);
      const layouts = grid.grids.map(({ counts, way, skip }) => ({
        dir1: turned(one, way?.[0]), spacing1: v.dist, count1: counts[0], dir2: turned(two, way?.[1]), spacing2: v.dist, count2: counts[1],
        ...(way ? {} : { alignment: 'center', alignment2: 'center' }),
        ...(skip.length ? { skip } : {}),
      }));
      const copies = grid.total * Math.max(1, picked.length);
      const seen = (build: Build) => {
        if (!isSimple(v)) return build;
        const names = 'faces' in seed ? null : (seed.features as string[]);
        const what = names ? { features: c.state.timeline.filter((x) => names.includes(x.name)).map((x) => x.id) } : { body: picked[0].body, faces: picked.flatMap((x) => x.faces.map((f) => f.name)) };
        return simplified(build, what, layouts.map((l) => ({ rows: [row(l.dir1, step, l.count1, false, 'alignment' in l), row(l.dir2, step, l.count2, false, 'alignment2' in l)], skip: l.skip ?? [] })), c);
      };
      if ('faces' in seed) return seen({ ...byParts(picked, c, 'solid.pattern.rectangular', ...layouts), copies });
      const steps = layouts.map((l) => ({ command: 'solid.pattern.rectangular', params: { ...seed, ...l } }));
      const last = steps.pop()!;
      return seen({ ...last, ...(steps.length ? { before: steps } : {}), op: v.type === 'part' ? 'new' : 'modify', consumes: [], copies });
    },
  },

  advancedThread: {
    title: 'Advanced thread',
    icon: 'threadPlus',
    defaults: {
      type: 'modeled', standard: 'iso', size: 'M10', pitch: '1.5', profile: 'v', diameter: '10 mm', customPitch: '1.5 mm', angle: '60 deg', starts: '1', right: true,
      end: 'full', length: '10 mm', flip: false, fade: false, chamfer: false, chEnds: 'start', chWidth: '1 mm', chAngle: '45 deg', offsets: false, outer: '0.1 mm', inner: '0.1 mm',
    },
    adapt: threadFit,
    fields: (v) => {
      const std = STANDARDS[v.standard] ?? STANDARDS.iso;
      const modeled = v.type === 'modeled';
      const pitches = std.sizes?.[v.size] ?? [];
      return [
        { t: 'tabs', key: 'type', options: [{ id: 'modeled', label: 'Modeled' }, { id: 'cosmetic', label: 'Cosmetic' }] },
        { t: 'box', key: 'faces', label: 'Cylindrical faces', accept: { kinds: ['face', 'edge'], round: true } },
        { t: 'select', key: 'standard', label: 'Standard', right: true, options: Object.entries(STANDARDS).map(([id, x]) => ({ id, label: x.label })) },
        ...((std.sizes
          ? [
              { t: 'select', key: 'size', label: 'Size', right: true, options: Object.keys(std.sizes).map((id) => ({ id, label: std === STANDARDS.trapezoidal ? `Tr ${id}` : id })) },
              ...(pitches.length ? [{ t: 'select', key: 'pitch', label: std.metric ? 'Pitch' : 'Threads/inch', right: true, options: pitches.map((p) => ({ id: String(p), label: std.metric ? `${p} mm` : `${p} tpi` })) }] : []),
            ]
          : [
              { t: 'select', key: 'profile', label: 'Profile', right: true, options: PROFILES },
              { t: 'num', key: 'diameter', label: 'Diameter', unit: 'mm' },
              { t: 'num', key: 'customPitch', label: 'Pitch', unit: 'mm' },
              ...(v.profile === 'v' ? [{ t: 'num', key: 'angle', label: 'Thread angle', unit: 'deg' }] : []),
            ]) as Field[]),
        ...(std.taper ? [] : ([{ t: 'num', key: 'starts', label: 'Starts', unit: '' }, { t: 'check', key: 'right', label: 'Right-handed' }] as Field[])),
        { t: 'select', key: 'end', options: [{ id: 'full', label: 'Full length' }, { id: 'blind', label: 'Blind' }], ...(v.end === 'full' ? { flip: 'flip' } : {}) },
        ...(v.end === 'blind' ? [{ t: 'num', key: 'length', label: 'Length', unit: 'mm', flip: 'flip' } as Field] : []),
        ...(modeled ? [{ t: 'check', key: 'fade', label: 'Fade out at the end' } as Field] : []),
        {
          t: 'check', key: 'chamfer', label: 'Chamfer', expand: true,
          kids: [
            { t: 'select', key: 'chEnds', label: 'Ends', right: true, options: [{ id: 'start', label: 'Start' }, { id: 'both', label: 'Both' }] },
            { t: 'num', key: 'chWidth', label: 'Distance', unit: 'mm' },
            { t: 'num', key: 'chAngle', label: 'Angle', unit: 'deg' },
          ],
        },
        ...(modeled && !std.taper
          ? [{ t: 'check', key: 'offsets', label: 'Offset for clearance', expand: true, kids: [{ t: 'num', key: 'outer', label: 'External offset', unit: 'mm' }, { t: 'num', key: 'inner', label: 'Internal offset', unit: 'mm' }] } as Field]
          : []),
      ];
    },
    build: (v, s, c) => {
      const std = STANDARDS[v.standard] ?? STANDARDS.iso;
      const picks = (s.faces || []).map((x) => ({ x, w: wallOf(c, x) }));
      if (!picks.length) return null;
      if (picks.some(({ w }) => !w)) return 'Pick round faces, or the round edges at their ends.';
      const modeled = v.type === 'modeled';
      const num = (x: unknown) => Number(approx(x, c).toFixed(6));
      if (!std.sizes && !(num(v.diameter) > 0 && num(v.customPitch) > 0)) return 'Diameter and pitch must be more than 0.';
      const outside = std.sizes ? std.major(v.size) : num(v.diameter);
      if (!std.taper && picks.some(({ w }) => w!.inside && outside < 2 * w!.r - 0.05)) return 'The hole is larger than the thread.';
      const custom = `Custom ${v.profile === 'v' ? '' : v.profile}${num(v.diameter)}x${num(v.customPitch)}${v.profile === 'v' ? `x${num(v.angle)}` : ''}`;
      const steps = picks.map(({ x, w }) => {
        const near = x.point ?? w!.ends[0];
        const [a, b] = w!.ends;
        const first = size(sub(near, a)) <= size(sub(near, b)) ? a : b;
        const start = v.flip ? (first === a ? b : a) : first;
        const clear = w!.inside ? v.inner : v.outer;
        return {
          command: 'solid.thread',
          params: {
            faces: [{ body: x.body, point: w!.face.point ?? w!.face.centroid }],
            from: start,
            designation: std.sizes ? std.name(v.size, Number(v.pitch), w!.inside) : custom,
            modeled,
            ...(v.end === 'blind' ? { extent: 'length', length: v.length } : { extent: 'full' }),
            ...(std.taper ? {} : { starts: count(v.starts, c), hand: v.right ? 'right' : 'left' }),
            ...(v.chamfer ? { tip: v.chEnds, chamfer_angle: v.chAngle, chamfer_depth: v.chWidth } : {}),
            ...(modeled && v.fade ? { ease_out: 'standard' } : {}),
            ...(modeled && v.offsets && !std.taper && approx(clear, c) ? { clearance: clear } : {}),
          },
        };
      });
      return { ...steps[steps.length - 1], before: steps.slice(0, -1), op: 'modify', consumes: [] };
    },
  },
};
