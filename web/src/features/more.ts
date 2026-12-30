import type { Accept, BodySnapshot, DialogKind, SelectionItem, Vec3 } from '../types';
import { corners } from '../mesh';
import {
  NEW_ADD,
  OP_TABS,
  approx,
  bodyNames,
  centroidOf,
  count,
  countRef,
  detailOf,
  direction,
  eachPart,
  edgeRefs,
  isoField,
  isoOf,
  nextPart,
  operation,
  opOf,
  planeFrame,
  planeRef,
  profile,
  scope,
  seedBox,
  seeds,
  signed,
  patternFields,
  type Build,
  type Ctx,
  type FeatureDef,
  type Field,
  type Option,
  type Sels,
  type Step,
  type Values,
} from './common';
import { skipping } from './faceCopies';
import { across, add, bodyOf, closes, cross, dot, edgesOf, facesBeside, insidePoint, isSurface, pointBeside, reachOf, rimOf, roundFace, size, sub, unit, wallOf } from './shape';
import { frameNormal, isDrawn } from '../viewer/sketchGeom';
import { inOrder, tracesOf } from './trace';

/* ---------------------------------------------------------------- pieces */

export const CURVES: Accept = { kinds: ['edge', 'sketchCurve'] };
export const WAY: Accept = { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true };
const BODIES: Accept = { kinds: ['body'] };
const FACES: Accept = { kinds: ['face'] };

export const nextSurface = (c: Ctx, skip = 0) => {
  const used = new Set(c.bodies.map((b) => b.name));
  let n = 1;
  for (; used.has(`Surface ${n}`) || skip-- > 0; n++);
  return `Surface ${n}`;
};
/** Ids of what a sketch draws, curves in space included. */
export function curvesOf(c: Ctx, s: SelectionItem): string[] {
  if (s.kind !== 'sketch') return [s.ref!];
  const d = detailOf(c, s.sketch);
  return [...(d?.curves || []).filter((k) => isDrawn(k) && !k.construction).map((k) => String(k.id)), ...(d?.wires || []).map((w) => w.id)];
}
/** Picked curves from one end to the other, as a path takes them. */
export function pathOf(c: Ctx, list: SelectionItem[]): Record<string, any> {
  if (list[0].kind === 'edge') return { path_body: list[0].body, path_edges: list.map((e) => e.point) };
  const refs = inOrder(list.flatMap((s) => tracesOf(c, s).map((t) => ({ ...t, ref: { sketch: s.sketch!, curve: t.ref!.curve } })))).map((t) => t.ref!);
  const one = refs.every((r) => r.sketch === refs[0].sketch);
  return { path_sketch: refs[0]?.sketch ?? list[0].sketch, path: one ? refs.map((r) => r.curve) : refs };
}
/** One picked edge, sketch curve or whole sketch as the engine takes a chain. */
export const chainRef = (c: Ctx, s: SelectionItem) => (s.kind === 'edge' ? { body: s.body, edges: [s.point] } : { sketch: s.sketch, curves: curvesOf(c, s) });
export const sketchesOf = (list: SelectionItem[] = []) => [...new Set(list.filter((s) => s.sketch != null).map((s) => s.sketch!))];
/** A plane or flat face as an origin and a normal. */
export function flat(c: Ctx, s: SelectionItem): { origin: Vec3; normal: Vec3 } | null {
  if (s.kind === 'face') return s.normal ? { origin: centroidOf(s, c) ?? s.point!, normal: s.normal } : null;
  const f = planeFrame(c, s);
  return f && { origin: f.origin, normal: frameNormal(f) };
}
const planeOrFace = (c: Ctx, s: SelectionItem) => (s.kind === 'face' ? { origin: s.point, normal: s.normal } : planeRef(c, s));

/** A new surface, sewn onto the merge scope when the dialog says Add. */
export function surface(v: Values, s: Sels, c: Ctx, command: string, params: Record<string, any>, more: Partial<Build> = {}): Build {
  const body_name = nextSurface(c);
  if (v.op !== 'add') return { command, params: { ...params, ...(c.editing ? {} : { body_name }) }, op: 'new', consumes: [], ...more };
  const targets = v.mergeAll ? c.bodies.filter(isSurface).map((b) => b.name) : bodyNames(s.scope);
  return {
    before: [...(more.before || []), { command, params: { ...params, body_name } }],
    command: 'surface.stitch',
    params: { bodies: [...targets, body_name], allow_open: true },
    op: 'modify',
    consumes: more.consumes || [],
    arrow: more.arrow,
    drag: more.drag,
    flip: more.flip,
    iso: more.iso,
  };
}

/* ---------------------------------------------------------------- threads */

export const inch = (t: string) => t.split(' ').reduce((n, p) => n + (p.includes('/') ? Number(p.split('/')[0]) / Number(p.split('/')[1]) : Number(p)), 0);
/** Threads per inch, coarse then fine. */
export const UNIFIED: Record<string, number[]> = {
  '#2': [56, 64], '#4': [40, 48], '#5': [40, 44], '#6': [32, 40], '#8': [32, 36], '#10': [24, 32], '#12': [24, 28],
  '1/4': [20, 28], '5/16': [18, 24], '3/8': [16, 24], '7/16': [14, 20], '1/2': [13, 20], '9/16': [12, 18], '5/8': [11, 18], '3/4': [10, 16], '7/8': [9, 14], '1': [8, 12],
  '1 1/8': [7, 12], '1 1/4': [7, 12], '1 3/8': [6, 12], '1 1/2': [6, 12],
};
export const ISO: Record<string, number[]> = {
  'M1.6': [0.35], M2: [0.4], 'M2.5': [0.45], M3: [0.5, 0.35], M4: [0.7, 0.5], M5: [0.8, 0.5], M6: [1, 0.75], M8: [1.25, 1, 0.75], M10: [1.5, 1.25, 1], M12: [1.75, 1.5, 1.25], M14: [2, 1.5],
  M16: [2, 1.5], M18: [2.5, 2, 1.5], M20: [2.5, 2, 1.5], M22: [2.5, 2, 1.5], M24: [3, 2, 1.5], M27: [3, 2], M30: [3.5, 2], M33: [3.5, 2], M36: [4, 3], M39: [4, 3], M42: [4.5, 3], M45: [4.5, 3], M48: [5, 3],
  M52: [5, 4], M56: [5.5, 4], M60: [5.5, 4], M64: [6, 4],
};
export const major = (id: string) => (id[0] === 'M' ? Number(id.slice(1)) : id[0] === '#' ? (0.06 + 0.013 * Number(id.slice(1))) * 25.4 : inch(id) * 25.4);
const sizesFor = (v: Values) => (v.standard === 'iso' ? ISO : UNIFIED);
const pitchLabel = (v: Values, p: number) => (v.standard === 'iso' ? `${p} mm` : `${p} tpi`);
/** Standard sizes follow the shaft. */
function threadFit(v: Values, s: Sels, c: Ctx, touched: Set<string>): Values {
  const table = sizesFor(v);
  const r = s.edges?.[0] && roundFace(c, s.edges[0])?.cylinder?.radius;
  let out: Values = {};
  if (r && !touched.has('size')) {
    const size = Object.keys(table).reduce((a, b) => (Math.abs(major(b) - 2 * r) < Math.abs(major(a) - 2 * r) ? b : a));
    if (size !== v.size) out = { size };
  }
  const now = { ...v, ...out };
  if (!table[now.size]) out = { ...out, size: v.standard === 'iso' ? 'M5' : '1/4' };
  const pitches = table[out.size ?? now.size];
  if (!pitches.map(String).includes(String(v.pitch))) out = { ...out, pitch: String(pitches[0]) };
  return out;
}

const designationOf = (v: Values) => (v.standard === 'iso' ? `${v.size}x${v.pitch}` : `${String(v.size).replace(' ', '-')}-${v.pitch} ${UNIFIED[v.size]?.[0] === Number(v.pitch) ? 'UNC' : 'UNF'}`);
/** What an undercut measures until something else is typed: 0.015 in less than the thread's inner diameter, and two turns long. */
function undercut(v: Values) {
  const p = v.standard === 'iso' ? Number(v.pitch) : 25.4 / Number(v.pitch);
  const text = (mm: number) => (v.standard === 'iso' ? `${Number(mm.toFixed(2))} mm` : `${Number((mm / 25.4).toFixed(3))} in`);
  return { dia: text(major(String(v.size)) - 1.226869 * p - 0.381), length: text(2 * p) };
}
/** The thread stops at a groove, which takes the end of its length. */
function withUndercut(v: Values, list: SelectionItem[], c: Ctx): Build | string {
  const auto = undercut(v);
  const [dia, wide] = [approx(v.underDia ?? auto.dia, c), approx(v.underLen ?? auto.length, c)];
  const steps: Step[] = [];
  for (const x of list) {
    const w = wallOf(c, x);
    if (!w || w.inside) return 'An undercut needs the outside of a cylinder.';
    if (!(dia > 0 && dia < 2 * w.r)) return 'The undercut must be thinner than the shaft.';
    const near = x.point ?? w.ends[0];
    const [from, to] = size(sub(near, w.ends[0])) <= size(sub(near, w.ends[1])) ? w.ends : [w.ends[1], w.ends[0]];
    const whole = size(sub(to, from));
    const length = v.end === 'blind' ? Math.min(approx(v.length, c), whole) : whole;
    if (!(wide > 0 && wide < length)) return 'The undercut must be shorter than the thread.';
    const way = unit(sub(to, from));
    const side = across(way);
    const at = steps.filter((k) => k.draw).length;
    steps.push(
      { command: 'sketch.create', params: { plane: { origin: add(from, way, length - wide), x_dir: side, y_dir: cross(way, side) } }, draw: [w.r * 1.5, dia / 2].map((radius) => ({ command: 'sketch.circle.center', params: { center: [0, 0], radius } })) },
      { command: 'solid.extrude', params: { sketch: `@${at}`, distance: wide, operation: 'cut', targets: [x.body] } },
      {
        command: 'solid.thread',
        params: {
          faces: [{ body: x.body, point: add(add(from, way, (length - wide) / 2), side, w.r) }], from, designation: designationOf(v), extent: 'full', modeled: v.cut,
          ...(v.chamfer ? { tip: 'start', chamfer_angle: v.chAngle, chamfer_depth: v.chWidth } : {}),
        },
      }
    );
  }
  return { before: steps.slice(0, -1), ...steps[steps.length - 1], op: 'modify', consumes: [] };
}

/* ---------------------------------------------------------------- features */

const CONTINUITY: Option[] = [
  { id: 'g0', label: 'Match position' },
  { id: 'g1', label: 'Match tangent' },
  { id: 'g2', label: 'Match curvature' },
];
const extendEnds: Option[] = [
  { id: 'blind', label: 'Blind' },
  { id: 'face', label: 'Up to face' },
  { id: 'part', label: 'Up to part/surface' },
  { id: 'vertex', label: 'Up to vertex' },
];

/** The two faces a fillet runs between: they share its longest edges. */
function besideBlend(b: BodySnapshot, face: SelectionItem): string[] {
  const name = b.faces.find((f) => f.name === face.ref || f.index === face.index)?.name;
  if (!name) return [];
  const sides = new Map<string, number>();
  for (const e of edgesOf(b, name)) for (const f of facesBeside(b, e)) if (f.name !== name) sides.set(f.name, (sides.get(f.name) ?? 0) + (e.length ?? 0));
  return [...sides].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([n]) => n);
}

export const MORE: Partial<Record<DialogKind, FeatureDef>> = {
  enclose: {
    title: 'Enclose',
    icon: 'enclose',
    defaults: { op: 'new', keep: false, mergeAll: false },
    fields: (v) => [OP_TABS, { t: 'box', key: 'seeds', label: 'Entities', accept: { kinds: ['body', 'plane', 'face'], planar: true } }, { t: 'check', key: 'keep', label: 'Keep tools' }, ...scope(v)],
    build: (v, s, c) => {
      const list = (s.seeds || []).map((x) => bodyOf(c, x.body)).filter((b): b is BodySnapshot => Boolean(b));
      const planes = (s.seeds || []).filter((x) => x.kind !== 'body');
      const flats = planes.map((x) => flat(c, x)).filter((f): f is { origin: Vec3; normal: Vec3 } => Boolean(f));
      if (!list.length && !flats.length) return null;
      if (list.some((b) => !isSurface(b))) return 'Pick surfaces, planes and flat faces. Of a part, pick the faces.';
      if (v.op !== 'new' && !mergedWith(v, s, c).length) return 'Pick parts for the merge scope.';
      const names = list.map((b) => b.name);
      const part = nextPart(c);
      const before: Step[] = [];
      let made: { command: string; params: Record<string, any> };
      if (!flats.length && closes(list)) {
        // Copies are sewn, so that the surfaces can stay.
        if (v.keep) before.push({ command: 'solid.move', params: { bodies: names, translate: [0, 0, 0], copy: true } });
        made = { command: 'surface.stitch', params: { bodies: v.keep ? names.map((n) => `${n} (2)`) : names, body_name: part } };
        if (v.op === 'new') return { ...made, before, op: 'modify', consumes: [] };
        return { ...combine(v, s, c, part, [...before, made]), op: 'modify', consumes: [] };
      }
      const at = insidePoint(list, flats);
      if (!at) return 'These do not shut in a space yet.';
      // Otherwise a block around them all is cut down by every face of every surface.
      const reach = reachOf(list, flats);
      const [lo, hi] = [reach.lo.map((x) => x - 1), reach.hi.map((x) => x + 1)];
      before.push({ command: 'solid.box', params: { length: hi[0] - lo[0], width: hi[1] - lo[1], height: hi[2] - lo[2], corner: lo, body_name: part } });
      const rest: string[] = [];
      for (const b of list) {
        for (const f of b.faces) {
          rest.push(`${part} (1)${"'".repeat(rest.length)}`);
          before.push({ command: 'solid.split_body', params: { body: part, tool: { body: b.name, point: f.point ?? f.centroid }, keep_name_at: at } });
        }
      }
      for (const x of planes) {
        rest.push(`${part} (1)${"'".repeat(rest.length)}`);
        before.push({ command: 'solid.split_body', params: { body: part, plane: planeOrFace(c, x), keep_name_at: at } });
      }
      const gone = [...rest, ...(v.keep ? [] : names)];
      const clear = { command: 'solid.remove', params: { bodies: gone } };
      if (v.op === 'new') return { ...clear, before, op: 'modify', consumes: [] };
      return { ...combine(v, s, c, part, [...before, clear]), op: 'modify', consumes: [] };
    },
  },

  faceBlend: {
    title: 'Face blend',
    icon: 'faceBlend',
    defaults: { measure: 'radius', radius: '5 mm', asym: false, radius2: '5 mm', flip: false, control: 'circular', trim: 'walls', isoN: '10' },
    fields: () => [
      { t: 'box', key: 'side1', label: 'Side 1', accept: FACES, max: 1 },
      { t: 'box', key: 'side2', label: 'Side 2', accept: FACES, max: 1 },
      { t: 'select', key: 'measure', label: 'Measurement', options: [{ id: 'radius', label: 'Radius' }, { id: 'width', label: 'Width' }] },
      { t: 'num', key: 'radius', label: 'Radius', unit: 'mm' },
      { t: 'check', key: 'asym', label: 'Asymmetric', kids: [{ t: 'num', key: 'radius2', label: 'Second radius', unit: 'mm', flip: 'flip' }] },
      {
        t: 'select', key: 'control', label: 'Control',
        options: [{ id: 'circular', label: 'Circular' }, { id: 'curvature', label: 'Curvature' }, { id: 'chamfer', label: 'Chamfer' }],
      },
      { t: 'select', key: 'trim', label: 'Trim type', options: [{ id: 'walls', label: 'Walls' }, { id: 'none', label: 'No trim' }] },
      { t: 'check', key: 'detach', label: 'Detached' },
      isoField(),
    ],
    build: (v, s, c) => {
      const [a, b] = [s.side1?.[0], s.side2?.[0]];
      if (!a || !b) return null;
      const type = v.measure === 'width' ? 'chord' : v.control === 'curvature' ? 'curvature' : undefined;
      const [ba, bb] = [bodyOf(c, a.body), bodyOf(c, b.body)];
      const alone = v.detach || v.trim === 'none';
      if (a.body !== b.body || alone) {
        if (v.asym && v.control !== 'chamfer') return 'Asymmetric needs two faces of one part.';
        if (a.body !== b.body && !isSurface(ba) && !isSurface(bb)) return 'Both sides must be on the same part, or one of them on a surface.';
        const blend = (p: { body?: string; point?: Vec3 }, q: { body?: string; point?: Vec3 }, trim: string) =>
          v.control === 'chamfer'
            ? { command: 'surface.chamfer', params: { a: p, b: q, distance: v.radius, ...(v.asym ? { distance2: v.radius2, flip: v.flip } : {}), trim } }
            : { command: 'surface.fillet', params: { a: p, b: q, radius: v.radius, type, trim } };
        const own = (x: SelectionItem) => ({ body: x.body, point: x.point });
        if (a.body !== b.body) return { ...blend(own(a), own(b), alone ? 'none' : 'both'), op: alone ? 'new' : 'modify', consumes: [], ...isoOf(v, c) };
        // Copies of the two faces are blended, and only the blend stays.
        const names = [nextSurface(c), nextSurface(c, 1)];
        const copy = (x: SelectionItem, body_name: string) => ({ command: 'surface.offset', params: { faces: [x.point], body: x.body, distance: 0, body_name } });
        return {
          before: [copy(a, names[0]), copy(b, names[1]), blend({ body: names[0], point: a.point }, { body: names[1], point: b.point }, 'none')],
          command: 'solid.remove', params: { bodies: names }, op: 'modify', consumes: [], ...isoOf(v, c),
        };
      }
      if (v.control === 'chamfer') {
        const edges = ba ? edgesOf(ba, a.ref).filter((e) => facesBeside(ba, e).some((f) => f.name === b.ref)) : [];
        if (!edges.length) return 'Pick two faces that share an edge.';
        return { command: 'solid.chamfer', params: { edges: edges.map((e) => ({ body: a.body, index: e.index })), distance: v.radius, tangent_chain: false, ...(v.asym ? { distance2: v.radius2, flip: v.flip } : {}) }, op: 'modify', flip: 'flip', consumes: [] };
      }
      if (v.asym) {
        if (type) return 'Use only one of Width, Curvature and Asymmetric.';
        return { command: 'solid.fillet', params: { between_faces: [a.point, b.point], body: a.body, type: 'two_distance', distance: v.radius, distance2: v.radius2, flip: v.flip }, op: 'modify', flip: 'flip', consumes: [], ...isoOf(v, c) };
      }
      return { command: 'solid.fillet', params: { between_faces: [a.point, b.point], body: a.body, radius: v.radius, type }, op: 'modify', consumes: [], ...isoOf(v, c) };
    },
  },

  bodyDraft: {
    title: 'Body draft',
    icon: 'bodyDraft',
    defaults: { scope: 'parts', angle: '3 deg', flip: false, both: true, keep: true },
    fields: (v) => [
      { t: 'select', key: 'scope', label: 'Draft scope', options: [{ id: 'parts', label: 'Parts to draft' }, { id: 'faces', label: 'Faces to draft' }] },
      ...((v.scope === 'faces'
        ? [{ t: 'box', key: 'only', label: 'Faces', accept: FACES }]
        : [
            { t: 'box', key: 'seeds', label: 'Parts', accept: BODIES, max: 1 },
            { t: 'box', key: 'skip', label: 'Faces to exclude', accept: FACES, optional: true },
          ]) as Field[]),
      { t: 'box', key: 'pull', label: 'Pull direction', accept: WAY, max: 1, optional: true },
      { t: 'box', key: 'parting', label: 'Parting entity', accept: { kinds: ['plane', 'face'], planar: true }, max: 1 },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      { t: 'check', key: 'both', label: 'Symmetric' },
      { t: 'check', key: 'keep', label: 'Keep material' },
    ],
    build: (v, s, c) => {
      const p = s.parting?.[0] && flat(c, s.parting[0]);
      const body = (v.scope === 'faces' ? s.only : s.seeds)?.[0]?.body;
      if (!p || !body) return null;
      if (v.scope === 'faces' && s.only.some((f) => f.body !== body)) return 'Pick faces of one part.';
      // The engine drafts a whole part, but for the walls it is told to leave.
      const left = v.scope === 'faces' ? (bodyOf(c, body)?.faces || []).filter((f) => !s.only.some((o) => o.ref === f.name) && !(f.plane_normal && Math.abs(dot(f.plane_normal, p.normal)) > 0.9999)).map((f) => f.point ?? f.centroid) : (s.skip || []).map((f) => f.point);
      const pull = s.pull?.[0] ? direction(s.pull[0], c) : null;
      if (pull && Math.abs(dot(pull, p.normal)) < 0.9999) return 'Pick a pull direction square to the parting entity.';
      return {
        command: 'solid.parting_draft',
        params: {
          plane: { origin: p.origin, normal: pull ?? p.normal }, body, angle: v.angle, ...(v.both ? {} : { angle2: '0.01 deg' }),
          method: v.keep ? 'enlarge' : 'shrink', ...(left.length ? { exclude: left } : {}),
        },
        op: 'modify',
        consumes: [],
      };
    },
  },

  thread: {
    title: 'External thread',
    icon: 'thread',
    defaults: { standard: 'iso', size: 'M5', pitch: '0.8', end: 'blind', length: '10 mm', chamfer: false, chWidth: '1 mm', chAngle: '45 deg', cut: false },
    adapt: threadFit,
    fields: (v) => {
      const table = sizesFor(v);
      return [
        { t: 'box', key: 'edges', label: 'Cylinder edges', accept: { kinds: ['edge', 'face'], axial: true, round: true } },
        { t: 'select', key: 'standard', label: 'Standard', right: true, options: [{ id: 'ansi', label: 'ANSI' }, { id: 'iso', label: 'ISO' }] },
        { t: 'select', key: 'size', label: 'Size', right: true, options: Object.keys(table).map((id) => ({ id, label: id })) },
        { t: 'select', key: 'pitch', label: v.standard === 'iso' ? 'Pitch' : 'Threads/inch', right: true, options: (table[v.size] || []).map((p) => ({ id: String(p), label: pitchLabel(v, p) })) },
        { t: 'select', key: 'end', options: [{ id: 'blind', label: 'Blind' }, { id: 'next', label: 'Up to next' }] },
        ...(v.end === 'blind' ? [{ t: 'num', key: 'length', label: 'Length', unit: 'mm' } as Field] : []),
        {
          t: 'check', key: 'chamfer', label: 'Add chamfer',
          kids: [{ t: 'num', key: 'chWidth', label: 'Chamfer width', unit: 'mm' }, { t: 'num', key: 'chAngle', label: 'Chamfer angle', unit: 'deg' }],
        },
        {
          t: 'check', key: 'under', label: 'Add undercut',
          kids: [{ t: 'num', key: 'underDia', label: 'Diameter', unit: 'mm', preset: undercut(v).dia }, { t: 'num', key: 'underLen', label: 'Length', unit: 'mm', preset: undercut(v).length }],
        },
        { t: 'check', key: 'cut', label: 'Cut the thread into the part' },
      ];
    },
    build: (v, s, c) => {
      const list = s.edges || [];
      const faces = list.map((x) => ({ x, f: roundFace(c, x) }));
      if (!faces.length || faces.some(({ f }) => !f?.cylinder)) return faces.length ? 'Pick round edges at the end of a cylinder.' : null;
      if (v.under) return withUndercut(v, list, c);
      const first = faces[0];
      return {
        command: 'solid.thread',
        params: {
          faces: faces.map(({ x, f }) => ({ body: x.body, point: f!.point ?? f!.centroid })),
          designation: designationOf(v),
          ...(first.x.kind === 'edge' ? { from: first.x.point } : {}),
          ...(v.end === 'blind' ? { extent: 'length', length: v.length } : { extent: 'full' }),
          ...(v.chamfer ? { tip: 'start', chamfer_angle: v.chAngle, chamfer_depth: v.chWidth } : {}),
          modeled: v.cut,
        },
        op: 'modify',
        consumes: [],
      };
    },
  },

  curvePattern: {
    title: 'Curve pattern',
    icon: 'patternCurve',
    defaults: { type: 'part', op: 'new', spacing: 'equal', dist: '25 mm', n: '2', flip: false, orient: 'path' },
    fields: (v) => [
      ...patternFields('pattern'),
      ...seedBox(v, 'pattern'),
      { t: 'box', key: 'path', label: 'Path to pattern along', accept: CURVES, whole: true },
      { t: 'select', key: 'spacing', options: [{ id: 'equal', label: 'Equal spacing' }, { id: 'distance', label: 'Distance' }] },
      ...(v.spacing === 'distance' ? [{ t: 'num', key: 'dist', label: 'Distance', unit: 'mm' } as Field] : []),
      { t: 'num', key: 'n', label: 'Instance count', unit: '', flip: 'flip' },
      { t: 'select', key: 'orient', label: 'Orientation', options: [{ id: 'path', label: 'Tangent to curve' }, { id: 'identical', label: 'Locked' }] },
      skipField(v),
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      const path = s.path || [];
      if (!seed || !path.length) return null;
      const { join, ...rest } = seed;
      const params: Record<string, any> = { ...rest, count: countRef(v.n, c), orientation: v.orient, flip: v.flip, ...skipped(v) };
      Object.assign(params, pathOf(c, path));
      Object.assign(params, v.spacing === 'equal' ? { even_spacing: true } : { spacing: v.dist });
      const b: Build = { command: 'solid.pattern.path', params, op: v.type === 'part' ? 'new' : 'modify', flip: 'flip', consumes: sketchesOf(path) };
      if (!join) return skipping(v, s, c, b, true);
      const seedsAt = bodyNames(s.seeds);
      const copies = seedsAt.flatMap((n) => Array.from({ length: count(v.n, c) - 1 }, (_, i) => `${n} (${i + 2})`));
      return { ...b, before: [{ command: b.command, params }], command: 'solid.combine', params: { target: seedsAt[0], tools: [...seedsAt.slice(1), ...copies], operation: 'join' }, op: 'modify' };
    },
  },

  wrap: {
    title: 'Wrap',
    icon: 'wrap',
    defaults: { op: 'add', thick: '2.5 mm', dx: '0 mm', dy: '0 mm', turn: '0 deg', anchor: false },
    fields: () => [
      { t: 'tabs', key: 'op', tight: true, options: [{ id: 'new', label: 'New' }, { id: 'add', label: 'Add' }, { id: 'remove', label: 'Remove' }, { id: 'intersect', label: 'Intersect' }] },
      { t: 'box', key: 'profiles', label: 'Tools', accept: { kinds: ['region'] }, whole: true },
      { t: 'box', key: 'target', label: 'Target', accept: FACES, max: 1 },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm' },
      {
        t: 'check', key: 'anchor', label: 'Specify anchor points',
        kids: [{ t: 'num', key: 'dx', label: 'Shift across', unit: 'mm' }, { t: 'num', key: 'dy', label: 'Shift up', unit: 'mm' }, { t: 'num', key: 'turn', label: 'Angle', unit: 'deg' }],
      },
    ],
    build: (v, s, c) => {
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      const f = s.target?.[0];
      if (!f) return null;
      const { exact_regions, ...picks } = p.params;
      const params = {
        ...picks, depth: v.thick, mode: v.op === 'remove' || v.op === 'intersect' ? 'deboss' : 'emboss', face: f.point, targets: [f.body],
        ...(v.anchor ? { offset_x: v.dx, offset_y: v.dy, angle: v.turn } : {}),
      };
      if (v.op !== 'new' && v.op !== 'intersect') return { command: 'solid.emboss', params, op: 'modify', consumes: p.consumes };
      // On a copy of the target, which is then taken away again. What is cut out of the copy is what both have in common.
      const copy = `${f.body} (2)`;
      const both = v.op === 'intersect';
      return {
        before: [
          { command: 'solid.move', params: { bodies: [f.body], translate: [0, 0, 0], copy: true } },
          { command: 'solid.emboss', params: { ...params, targets: [copy] } },
        ],
        command: 'solid.combine',
        params: { target: both ? f.body : copy, tools: [both ? copy : f.body], operation: 'cut', keep_tools: !both },
        op: 'modify',
        consumes: p.consumes,
      };
    },
  },

  modifyFillet: {
    title: 'Modify fillet',
    icon: 'modifyFillet',
    defaults: { type: 'radius', radius: '5 mm' },
    fields: (v) => [
      { t: 'box', key: 'faces', label: 'Fillet faces to modify', accept: FACES },
      { t: 'select', key: 'type', options: [{ id: 'radius', label: 'Change radius' }, { id: 'remove', label: 'Remove fillet' }] },
      ...(v.type === 'radius' ? [{ t: 'num', key: 'radius', label: 'Radius', unit: 'mm' } as Field] : []),
    ],
    build: (v, s, c) => {
      const list = s.faces || [];
      const b = bodyOf(c, list[0]?.body);
      if (!b) return null;
      if (list.some((f) => f.surfaceType === 'plane')) return 'Pick the round faces of a fillet.';
      const remove = { command: 'face.delete', params: { faces: list.map((f) => f.point), body: b.name, heal: true } };
      if (v.type === 'remove') return { ...remove, op: 'modify', consumes: [] };
      const pairs = list.map((f) => besideBlend(b, f));
      if (pairs.some((p) => p.length < 2)) return 'The faces next to this fillet could not be found.';
      const again = pairs.map((p) => ({ command: 'solid.fillet', params: { between_faces: p, body: b.name, radius: v.radius } }));
      return { before: [remove, ...again.slice(0, -1)], ...again[again.length - 1], op: 'modify', consumes: [] };
    },
  },

  replaceFace: {
    title: 'Replace face',
    icon: 'replaceFace',
    defaults: { offset: '0 mm', flip: false },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces to replace', accept: { kinds: ['face'], planar: true } },
      { t: 'box', key: 'with', label: 'Faces to replace with', accept: { kinds: ['face', 'plane'], planar: true }, max: 1 },
      { t: 'num', key: 'offset', label: 'Offset distance', unit: 'mm', flip: 'flip' },
    ],
    build: (v, s, c) => {
      const p = s.with?.[0] && flat(c, s.with[0]);
      if (!s.faces?.length || !p) return null;
      const k = approx(v.offset, c, 0) * (v.flip ? -1 : 1);
      const origin = p.origin.map((o, i) => o + p.normal[i] * k) as Vec3;
      return { ...eachPart(s.faces, (own, body) => ({ command: 'solid.replace_face', params: { faces: own.map((f) => f.point), body, target: { origin, normal: p.normal } } })), op: 'modify', flip: 'flip', consumes: [] };
    },
  },

  offsetSurface: {
    title: 'Offset surface',
    icon: 'offsetSurface',
    defaults: { dist: '0.1 mm', flip: false },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces, surfaces, and sketch regions to offset', accept: { kinds: ['face', 'body', 'region'] }, whole: true },
      { t: 'num', key: 'dist', label: 'Offset distance', unit: 'mm', flip: 'flip' },
    ],
    build: (v, s, c) => {
      const list = s.faces || [];
      if (!list.length) return null;
      const regions = list.filter((x) => x.kind === 'region' || x.kind === 'sketch');
      if (regions.length) {
        if (regions.length !== list.length) return 'Sketch regions and faces need an offset surface each.';
        const p = profile(regions, c);
        if (!p || typeof p === 'string') return p;
        const { exact_regions, ...picks } = p.params;
        const k = approx(v.dist, c, 0) * (v.flip ? -1 : 1);
        const body_name = nextSurface(c);
        return {
          before: [{ command: 'surface.patch', params: { ...picks, body_name } }],
          command: 'solid.move',
          params: { bodies: [body_name], translate: p.normal.map((n) => n * k) },
          op: 'new',
          flip: 'flip',
          consumes: p.consumes,
        };
      }
      const faces = list.flatMap((x) => (x.kind === 'body' ? (bodyOf(c, x.body)?.faces || []).map((f) => f.point ?? f.centroid) : [x.point]));
      const owners = new Set(list.map((x) => x.body));
      const f = list[0];
      return {
        command: 'surface.offset',
        params: { faces, ...(owners.size === 1 ? { body: f.body } : {}), distance: signed(v.dist, v.flip), ...(c.editing ? {} : { body_name: nextSurface(c) }) },
        op: 'new',
        arrow: f.normal && f.point ? { origin: f.point, dir: v.flip ? (f.normal.map((n) => -n) as Vec3) : f.normal } : null,
        drag: 'dist',
        flip: 'flip',
        consumes: [],
      };
    },
  },

  boundarySurface: {
    title: 'Boundary surface',
    icon: 'boundarySurface',
    defaults: { op: 'new', mergeAll: false, cont: 'g0', isoN: '10' },
    fields: (v) => [
      NEW_ADD,
      { t: 'box', key: 'u', label: 'U profiles', accept: CURVES, whole: true, list: 'Edges and curves' },
      { t: 'box', key: 'w', label: 'V profiles', accept: CURVES, whole: true, optional: true, list: 'Edges and curves' },
      isoField(),
      ...scope(v),
    ],
    build: (v, s, c) => {
      const [u, w] = [(s.u || []).map((x) => chainRef(c, x)), (s.w || []).map((x) => chainRef(c, x))];
      const consumes = sketchesOf([...(s.u || []), ...(s.w || [])]);
      if (u.length + w.length < 2) return null;
      if (u.length === 1 || (!u.length && w.length < 2)) return 'Pick at least two U profiles.';
      return surface(v, s, c, 'surface.boundary', { u: u.length ? u : w, ...(u.length && w.length ? { v: w } : {}) }, { consumes, ...isoOf(v, c) });
    },
  },

  fill: {
    title: 'Fill',
    icon: 'fill',
    defaults: { op: 'new', mergeAll: false, cont: 'g0', guides: false, isoN: '10' },
    fields: (v) => [
      NEW_ADD,
      { t: 'box', key: 'edges', label: 'Edges', accept: CURVES, whole: true },
      { t: 'select', key: 'cont', label: 'Continuity', options: CONTINUITY },
      { t: 'check', key: 'guides', label: 'Guides', kids: [{ t: 'box', key: 'pts', label: 'Vertices', accept: { kinds: ['vertex', 'sketchPoint', 'origin'] } }] },
      isoField(),
      ...scope(v),
    ],
    build: (v, s, c) => {
      const list = s.edges || [];
      if (!list.length) return null;
      const drawn = list.filter((x) => x.kind !== 'edge');
      if (drawn.length && drawn.length !== list.length) {
        if (list.length < 3 || list.length > 4) return 'Edges and sketch curves together fill loops of three or four sides.';
        // Opposite sides pair up.
        const at = list.map((x) => chainRef(c, x));
        return surface(v, s, c, 'surface.boundary', { u: [at[0], at[2]], v: [at[1], ...(at[3] ? [at[3]] : [])] }, { consumes: sketchesOf(drawn), ...isoOf(v, c) });
      }
      if (drawn.length) {
        const ids = sketchesOf(drawn);
        if (ids.length > 1) return 'All curves must come from the same sketch.';
        const curves = drawn.flatMap((x) => curvesOf(c, x));
        const inSpace = curves.some((k) => /^w/.test(k));
        if (inSpace) return surface(v, s, c, 'surface.patch', { sketch: ids[0], profiles_3d: [0] }, { consumes: ids, ...isoOf(v, c) });
        return surface(v, s, c, 'surface.patch', { sketch: ids[0], profiles: [{ curves }] }, { consumes: ids, ...isoOf(v, c) });
      }
      const points = v.guides ? (s.pts || []).map((p) => p.point) : [];
      return surface(v, s, c, 'surface.patch', { body: list[0].body, edges: list.map((e) => e.point), ...(v.cont === 'g0' ? {} : { continuity: v.cont }), ...(points.length ? { points } : {}) }, isoOf(v, c));
    },
  },

  extendSurface: {
    title: 'Move boundary',
    icon: 'extendSurface',
    defaults: { end: 'blind', dist: '25 mm', curvature: false, tangent: true },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Surface or boundary edges', accept: { kinds: ['edge', 'body'] } },
      { t: 'check', key: 'tangent', label: 'Tangent propagation' },
      { t: 'select', key: 'end', options: extendEnds },
      ...(v.end === 'blind' ? [{ t: 'num', key: 'dist', label: 'Distance', unit: 'mm' } as Field] : []),
      ...(v.end === 'face' ? [{ t: 'box', key: 'to', label: 'Up to face', accept: { kinds: ['face', 'plane'] }, max: 1 } as Field] : []),
      ...(v.end === 'part' ? [{ t: 'box', key: 'to', label: 'Up to surface or part', accept: BODIES, max: 1 } as Field] : []),
      ...(v.end === 'vertex' ? [{ t: 'box', key: 'to', label: 'Up to vertex', accept: { kinds: ['vertex', 'sketchPoint'] }, max: 1 } as Field] : []),
      { t: 'check', key: 'curvature', label: 'Maintain curvature' },
    ],
    build: (v, s, c) => {
      const list = s.edges || [];
      const b = bodyOf(c, list[0]?.body);
      if (!b) return null;
      if (!isSurface(b)) return 'Only the boundary of a surface can be moved.';
      const picked = list.filter((x) => x.body === b.name);
      const rim = rimOf(b).map((e) => e.info);
      const edges = picked.some((x) => x.kind === 'body') ? rim.map((e) => e.mid) : picked.map((e) => e.point);
      const params: Record<string, any> = { body: b.name, edges, mode: v.curvature ? 'natural' : 'tangent' };
      const e = picked.find((x) => x.kind === 'edge') ?? (rim[0] && ({ point: rim[0].mid } as SelectionItem));
      const way = e?.point && outOf(b, e.point);
      if (v.end === 'blind') params.distance = v.dist;
      else {
        const to = s.to?.[0];
        if (!to) return null;
        if (to.kind === 'face') params.up_to = { body: to.body, point: to.point };
        else if (to.kind === 'body') params.up_to = { body: to.body };
        else if (to.kind === 'plane') params.up_to = planeRef(c, to);
        else {
          if (!way || !e?.point) return null;
          const d = dot(sub(to.point!, e.point), way);
          if (d <= 0) return 'The vertex lies on the other side of the edge.';
          params.distance = d;
        }
      }
      return { command: 'surface.extend', params, or: { command: 'surface.extend', params: { ...params, mode: 'law' } }, op: 'modify', arrow: way && v.end === 'blind' ? { origin: e!.point!.map((p, i) => p + way[i] * approx(v.dist, c, 25)) as Vec3, dir: way } : null, drag: v.end === 'blind' ? 'dist' : undefined, consumes: [] };
    },
  },

  ruledSurface: {
    title: 'Ruled surface',
    icon: 'ruledSurface',
    defaults: { op: 'new', type: 'normal', angle: '0 deg', dist: '25 mm', flip: false, corner: 'round', mergeAll: false, isoN: '10' },
    fields: (v) => [
      NEW_ADD,
      { t: 'box', key: 'edges', label: 'Edges and curves for ruled surface path', accept: { kinds: ['edge'] } },
      {
        t: 'select', key: 'type', label: 'Ruled surface type', stack: true,
        options: [{ id: 'normal', label: 'Normal' }, { id: 'tangent', label: 'Tangent' }, { id: 'direction', label: 'Aligned with direction' }, { id: 'angle', label: 'Angle from direction' }],
      },
      ...(v.type === 'direction' || v.type === 'angle' ? [{ t: 'box', key: 'dir', label: 'Direction', accept: WAY, max: 1 } as Field] : []),
      ...(v.type === 'direction' ? [] : [{ t: 'num', key: 'angle', label: 'Angle', unit: 'deg' } as Field]),
      { t: 'num', key: 'dist', label: 'Distance', unit: 'mm', flip: 'flip' },
      { t: 'box', key: 'faces', label: 'Reference faces', accept: FACES, max: 1, optional: true },
      isoField('Show ruled lines'),
      { t: 'select', key: 'corner', label: 'Corner type', options: [{ id: 'round', label: 'Spun corner' }, { id: 'mitre', label: 'Extended corner' }, { id: 'none', label: 'No corner' }] },
      ...scope(v),
    ],
    build: (v, s, c) => {
      const list = s.edges || [];
      if (!list.length) return null;
      const params: Record<string, any> = { body: list[0].body, edges: list.map((e) => e.point), distance: v.dist, flip: v.flip, corners: v.corner };
      const turn = approx(v.angle, c, 0);
      if (v.type === 'direction' || v.type === 'angle') {
        const d = s.dir?.[0] && direction(s.dir[0], c);
        if (!d) return null;
        Object.assign(params, { mode: v.type, direction: d, ...(v.type === 'angle' ? { angle: v.angle } : {}) });
      } else if (!turn) params.mode = v.type;
      else Object.assign(params, { mode: 'angle', angle: v.type === 'normal' ? v.angle : `90 deg + ${v.angle}` });
      if (s.faces?.length) params.face = s.faces[0].point;
      if (v.corner === 'none') {
        // A strip along each edge by itself.
        const strips = list.map((e, i) => ({ command: 'surface.ruled', params: { ...params, corners: 'mitre', body: e.body, edges: [e.point], body_name: nextSurface(c, i) } }));
        if (strips.length > 1 && v.op === 'add') return 'Without corners the strips do not hang together. Use New.';
        if (strips.length > 1) return { before: strips.slice(0, -1), ...strips[strips.length - 1], op: 'modify', flip: 'flip', consumes: [], ...isoOf(v, c) };
        params.corners = 'mitre';
      }
      return surface(v, s, c, 'surface.ruled', params, { flip: 'flip', ...isoOf(v, c) });
    },
  },

  mutualTrim: {
    title: 'Mutual trim',
    icon: 'mutualTrim',
    defaults: { flip1: false, flip2: false, merge: true },
    fields: () => [
      { t: 'box', key: 'a', label: 'First set of surfaces', accept: BODIES, max: 1, flip: 'flip1' },
      { t: 'box', key: 'b', label: 'Second set of surfaces', accept: BODIES, max: 1, flip: 'flip2' },
      { t: 'check', key: 'merge', label: 'Merge' },
    ],
    build: (v, s, c) => {
      const [a, b] = [bodyOf(c, s.a?.[0]?.body), bodyOf(c, s.b?.[0]?.body)];
      if (!a || !b) return null;
      if (!isSurface(a) || !isSurface(b)) return 'Pick two surfaces.';
      const [keep, keepWith] = [pointBeside(a, b, !v.flip1), pointBeside(b, a, !v.flip2)];
      if (!keep || !keepWith) return 'The surfaces do not cross each other.';
      return { command: 'surface.trim', params: { body: a.name, with: b.name, keep, keep_with: keepWith, stitch: v.merge }, op: 'modify', consumes: [] };
    },
  },
};

const mergedWith = (v: Values, s: Sels, c: Ctx) => (v.mergeAll ? c.bodies.filter((b) => !isSurface(b)).map((b) => b.name) : bodyNames(s.scope));
/** What was enclosed joins all parts of the merge scope, or is taken from each of them. */
function combine(v: Values, s: Sels, c: Ctx, tool: string, before: Step[]): Step & { before: Step[] } {
  const targets = mergedWith(v, s, c);
  const step = (target: string, tools: string[], operation: string, more = {}) => ({ command: 'solid.combine', params: { target, tools, operation, ...more } });
  if (v.op === 'add') return { before, ...step(targets[0], [tool, ...targets.slice(1)], 'join') };
  const each = targets.map((t, i) => step(t, [tool], v.op === 'remove' ? 'cut' : 'intersect', i < targets.length - 1 ? { keep_tools: true } : {}));
  return { before: [...before, ...each.slice(0, -1)], ...each[each.length - 1] };
}

/** The way out of a surface over its border. */
function outOf(b: BodySnapshot, at: Vec3): Vec3 | null {
  const e = rimOf(b).find((x) => x.info.mid && size(sub(x.info.mid, at)) < 1e-3);
  if (!e) return null;
  const [p, q] = [e.segs[Math.floor(e.segs.length / 4) * 2], e.segs[Math.floor(e.segs.length / 4) * 2 + 1]];
  const along = sub(q, p);
  let best = Infinity;
  let out: Vec3 | null = null;
  corners(b).forEach((t) => {
    const mid = [0, 1, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3) as Vec3;
    const near = Math.min(...t.map((x) => size(sub(x, p)) + size(sub(x, q))));
    const d = near + size(sub(mid, p)) * 1e-3;
    if (d >= best) return;
    const into = sub(mid, p);
    const k = dot(into, along) / (dot(along, along) || 1);
    const w = sub(into, along.map((x) => x * k) as Vec3);
    if (size(w) < 1e-9) return;
    best = d;
    out = w.map((x) => -x / size(w)) as Vec3;
  });
  return out;
}

/** "Skip instances": numbers, as patterns in SolidCraft count them. */
export const skipField = (v: Values): Field => ({ t: 'check', key: 'skip', label: 'Skip instances', expand: true, kids: v.skip ? [{ t: 'text', key: 'skipped', label: 'Instances to skip' }] : [] });
export const skipped = (v: Values): Record<string, any> => {
  const list = v.skip ? [...new Set(String(v.skipped ?? '').match(/\d+/g)?.map(Number))].filter((n) => n > 1) : [];
  return list.length ? { skip: list } : {};
};
export { edgeRefs, operation, opOf };
