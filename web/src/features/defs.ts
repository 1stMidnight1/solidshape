import type { Accept, AppState, Callout, DialogKind, SelectionItem, TabItem, Vec3 } from '../types';
import { eachPoint, isEmpty } from '../mesh';
import { bodyModel } from '../viewer/bodyModel';
import { throughAll } from '../viewer/pick';
import { toCad } from '../viewer/rig';
import { Basis, frameNormal, sketchFrame } from '../viewer/sketchGeom';
import { skipping } from './faceCopies';
import { type Values, type Option, type Field, type Ctx, type FeatureDef, approx, signed, eachPart, count, countRef, amount, amountRef, detailOf, planeRef, planeFrame, bodyNames, type Profile, profile, centroidOf, along, operation, adaptOp, LOFT_ENDS, BODY_TABS, isoField, isoOf, OP_TABS, PROFILES, PLANAR, AXIS, scope, opOf, axisRef, patternFields, seedBox, seeds, facePoints, edgeRefs, edgeMid, inTurns, edgeArrow, direction, lineRef, pointRef, type Build, type Sels, type Step } from './common';
import { curvesOf, flat, MORE, nextSurface, pathOf, sketchesOf, skipField, skipped, surface, WAY } from './more';
import { CURVE_FEATURES, connectorAt, shifted } from './curves';
import { JOINT } from './joints';
import { MESH_TOOLS } from './meshTools';
import { METAL_FEATURES } from './metal';
import { LAB } from './lab';
import { isSimple, ring, row, seedsOf, simpleField, simplified } from './simple';
import { bodyOf, dot, facesBeside, edgesOf, isSurface, normalAt, rayHit, tangentFaces, size, sub, unit } from './shape';
import { SIZES } from './sizes';
import { mmIn } from './sums';
import { at, inOrder, tracesOf } from './trace';

export * from './common';

/* ---------------------------------------------------------------- features */

/** Curves of one sketch that become walls: picked ones, or all of a sketch. */
function wallCurves(list: SelectionItem[] | undefined, c: Ctx): Profile | string | null {
  if (!list?.length) return null;
  if (list.some((x) => x.kind === 'region' || x.kind === 'face')) return list.every((x) => x.kind === 'region' || x.kind === 'face') ? profile(list, c) : 'Regions and curves cannot be combined in one feature.';
  const id = list[0].sketch!;
  if (list.some((x) => x.sketch !== id)) return 'All curves must come from the same sketch.';
  const frame = sketchFrame(detailOf(c, id));
  const curves = [...new Set(list.flatMap((x) => curvesOf(c, x)))];
  if (!frame || !curves.length) return curves.length ? null : 'The sketch has no curves.';
  const at = tracesOf(c, list[0])[0]?.pts;
  return { params: { sketch: id, curves }, consumes: [id], origin: at?.[at.length >> 1] ?? frame.origin, normal: frameNormal(frame) };
}
/** Faces sorted into patches that hang together. */
function patchesOf(faces: SelectionItem[], c: Ctx): SelectionItem[][] {
  const left = [...faces];
  const out: SelectionItem[][] = [];
  while (left.length) {
    const patch = [left.shift()!];
    const b = bodyOf(c, patch[0].body);
    for (const f of patch) {
      const near = new Set(b ? edgesOf(b, f.ref).flatMap((e) => facesBeside(b, e).map((x) => x.name)) : []);
      for (let i = left.length - 1; i >= 0; i--) if (left[i].body === f.body && near.has(left[i].ref!)) patch.push(...left.splice(i, 1));
    }
    out.push(patch);
  }
  return out;
}
/** A mate connector, or anything that makes one by itself: a hole's edge, a corner, the middle of a face. */
const CONNECTOR: Accept = { kinds: ['sketchCurve', 'edge', 'face', 'vertex', 'sketchPoint', 'origin', 'plane'] };
const NOT_MOVED = (key: string) => ({ [`${key}Move`]: false, [`${key}X`]: '0 mm', [`${key}Y`]: '0 mm', [`${key}Z`]: '0 mm', [`${key}About`]: 'z', [`${key}Angle`]: '0 deg' });
const moveConnector = (key: 'from' | 'to'): Field => ({
  t: 'check', key: `${key}Move`, label: key === 'from' ? 'Move from connector' : 'Move to connector',
  kids: [
    { t: 'num', key: `${key}X`, label: 'X', unit: 'mm' },
    { t: 'num', key: `${key}Y`, label: 'Y', unit: 'mm' },
    { t: 'num', key: `${key}Z`, label: 'Z', unit: 'mm' },
    { t: 'select', key: `${key}About`, label: 'Rotate about', options: ['x', 'y', 'z'].map((id) => ({ id, label: id.toUpperCase() })) },
    { t: 'num', key: `${key}Angle`, label: 'Rotation angle', unit: 'deg' },
  ],
});

const WALLS: Accept = { kinds: ['sketchCurve', 'region'], flat: true };
const wallBox = (v: Values, verb: string): Field =>
  v.body === 'solid'
    ? { t: 'box', key: 'profiles', label: `Faces and sketch regions to ${verb}`, accept: PROFILES, whole: true }
    : { t: 'box', key: 'profiles', label: v.body === 'thin' ? `Faces and sketch curves to ${verb}` : `Edges and sketch curves to ${verb}`, accept: WALLS, whole: true };
const thinFields = (v: Values): Field[] =>
  v.body !== 'thin'
    ? []
    : [
        { t: 'check', key: 'mid', label: 'Mid plane' },
        { t: 'num', key: 'thick', label: v.mid ? 'Thickness' : 'Thickness 1', unit: 'mm', flip: v.mid ? undefined : 'thinFlip' },
        ...(v.mid ? [] : [{ t: 'num', key: 'thick2', label: 'Thickness 2', unit: 'mm' } as Field]),
      ];
const THIN = { mid: false, thick: '5 mm', thick2: '0 mm', thinFlip: false };
const opTabs = (v: Values): Field[] => (v.body === 'surface' ? [{ ...OP_TABS, options: OP_TABS.t === 'tabs' ? OP_TABS.options.filter((o) => o.id === 'new' || o.id === 'add') : [] } as Field] : [OP_TABS]);
/** The walls of a surface feature, or those made thick. */
function walls(v: Values, s: Sels, c: Ctx, command: string, params: Record<string, any>, more: Partial<Build>): Build | string {
  if (v.body === 'surface') return surface(v.op === 'add' ? v : { ...v, op: 'new' }, s, c, command, params, more);
  const tmp = nextSurface(c);
  const first = [...(more.before || []), { command, params: { ...params, body_name: tmp } }];
  if (!v.mid && approx(v.thick2, c) > 0) {
    // Each side grows from the walls by itself.
    if (v.op === 'intersect') return 'Intersect takes one thickness. Set Thickness 2 to 0.';
    const side = (thickness: string, op: Record<string, any>) => ({ command: 'surface.thicken', params: { bodies: [tmp], thickness, ...op } });
    const [out, back] = [signed(v.thick, v.thinFlip), signed(v.thick2, !v.thinFlip)];
    const drop = { command: 'solid.remove', params: { bodies: [tmp] } };
    const rest = { op: 'modify' as const, consumes: more.consumes || [] };
    if (v.op !== 'new') return { ...more, before: [...first, side(out, operation(v, s, c)), side(back, operation(v, s, c))], ...drop, ...rest };
    return {
      ...more,
      before: [...first, side(out, { operation: 'new_body', body_name: 'Thin side 1' }), side(back, { operation: 'new_body', body_name: 'Thin side 2' }), drop],
      command: 'solid.combine',
      params: { target: 'Thin side 1', tools: ['Thin side 2'], operation: 'join' },
      ...rest,
    };
  }
  return {
    ...more,
    before: [
      ...first,
      { command: 'surface.thicken', params: { bodies: [tmp], thickness: signed(v.thick, v.thinFlip && !v.mid), symmetric: v.mid || undefined, ...operation(v, s, c) } },
    ],
    command: 'solid.remove',
    params: { bodies: [tmp] },
    op: 'modify',
    consumes: more.consumes || [],
  };
}
/** What goes with an end condition of a loft. */
const endFields = (v: Values, key: 'start' | 'end', name: string): Field[] =>
  v[`${key}End`] === 'none'
    ? []
    : [
        ...(v[`${key}End`] === 'angle' ? [{ t: 'num', key: `${key}Angle`, label: `${name} angle`, unit: 'deg' } as Field] : []),
        ...(v[`${key}End`] === 'angle' || v.body !== 'solid' ? [{ t: 'num', key: `${key}Mag`, label: `${name} magnitude`, unit: '' } as Field] : []),
      ];
/** How an extrude or a second side ends on something. */
function endOn(to: SelectionItem | undefined, c: Ctx): unknown {
  if (!to) return null;
  if (to.kind === 'plane') return planeRef(c, to);
  if (to.kind === 'sketchPoint' && !to.space) return { sketch: to.sketch, point: to.ref };
  return to.point;
}
const END_FACE: Accept = { kinds: ['face', 'plane'] };
const END_POINT: Accept = { kinds: ['vertex', 'sketchPoint', 'origin'] };

const EXTRUDE_END: Option[] = [
  { id: 'blind', label: 'Blind' },
  { id: 'next', label: 'Up to next' },
  { id: 'face', label: 'Up to face' },
  { id: 'part', label: 'Up to part' },
  { id: 'vertex', label: 'Up to vertex' },
  { id: 'all', label: 'Through all' },
];

/** The first thing a profile meets on its way, or the first place on one part. */
function meets(p: Profile, way: Vec3, c: Ctx, body?: string): Vec3 | null {
  const hits = c.bodies.filter((b) => (body ? b.name === body : b.visible)).map((b) => rayHit(b, p.origin, way)).filter((q): q is Vec3 => Boolean(q));
  const far = (q: Vec3) => size(sub(q, p.origin));
  return hits.length ? hits.reduce((a, b) => (far(b) < far(a) ? b : a)) : null;
}
/** How far it has to go to leave every part behind; `k` is what a step along the way counts along the normal. */
function pastAll(p: Profile, k: number, c: Ctx): number {
  let most = 1;
  for (const b of c.bodies) eachPoint(b, (q) => (most = Math.max(most, dot(sub(q, p.origin), p.normal) / k)));
  return most * 1.01 + 1;
}
const NOTHING_MET = 'The extrusion does not meet a part there. Try the other direction.';

/** An extrusion that leans: the profile moves along a helper line without turning. */
function slanted(v: Values, s: Sels, c: Ctx, p: Profile, d: Vec3): Build | string | null {
  if (v.startOn) return 'A starting offset works along the normal of the profile only.';
  if (v.draft) return 'Draft works along the normal of the profile only.';
  if (Array.isArray(p.params.faces)) return 'Along a slanted direction, extrude one face at a time.';
  const lean = dot(d, p.normal);
  /** How far along the direction one side goes: a length to work with, or the reason there is none. */
  const reach = (end: string, depth: string, to: SelectionItem | undefined, way: number): string | number | null => {
    if (end === 'blind') return depth;
    if (end === 'all') return pastAll(p, way * lean, c);
    let spot: Vec3 | null | undefined;
    if (end === 'next' || end === 'part') {
      if (end === 'part' && !to) return null;
      spot = meets(p, along([0, 0, 0], d, way), c, to?.body);
      if (!spot) return -1;
    } else {
      if (!to) return null;
      const f = to.kind === 'plane' || to.kind === 'face' ? flat(c, to) : null;
      if (f && Math.abs(Math.abs(dot(f.normal, p.normal)) - 1) > 1e-6) return -2;
      spot = f?.origin ?? to.point;
      if (!spot) return null;
    }
    return (way * dot(sub(spot, p.origin), p.normal)) / lean;
  };
  const sym = v.symmetric && (v.end === 'blind' || v.end === 'all');
  const one = reach(v.end, v.depth, s.to?.[0], 1);
  const two = sym ? one : v.second ? reach(v.end2, v.depth2, s.to2?.[0], -1) : 0;
  if (one == null || two == null) return null;
  if (one === -2 || two === -2) return 'Along a slanted direction, the extrusion can only end on a face parallel to the profile.';
  if ((typeof one === 'number' && one <= 0) || (typeof two === 'number' && two < 0)) return NOTHING_MET;
  const gap = v.gap && ['next', 'face', 'part', 'vertex'].includes(v.end) ? signed(v.gapDist, !v.gapFlip) : null;
  const text = (l: string | number) => (typeof l === 'number' ? `${Number(l.toFixed(6))} mm` : l);
  const half = sym && v.end === 'blind' ? 0.5 : 1;
  const end = (l: string, way: number) => p.origin.map((o, i) => `${Number(o.toFixed(6))} mm + (${l}) * ${Number((d[i] * way * half).toFixed(9))}`);
  const helper: Step = {
    command: 'sketch.create3d', params: {},
    draw: [{ command: 'sketch.line3d', params: { points: [two === 0 ? p.origin : end(text(two), -1), end(gap ? `${text(one)} + (${gap})` : text(one), 1)] } }],
  };
  const params = { ...p.params, path_sketch: '@0', path: ['@0*'], orientation: 'parallel' };
  const show: Partial<Build> = {
    before: [helper],
    arrow: { origin: along(p.origin, d, v.end === 'blind' ? approx(v.depth, c, 25) * half : 0), dir: d },
    drag: v.end === 'blind' ? 'depth' : undefined,
    flip: 'flip',
    consumes: p.consumes,
  };
  if (v.body !== 'solid') return walls(v, s, c, 'surface.sweep', params, show);
  return { command: 'solid.sweep', params: { ...params, ...operation(v, s, c) }, op: opOf(v), consumes: p.consumes, ...show };
}

/** The studios that parts can be taken from: not from one that has parts of this one. */
export function sources({ tabs, activeTabId }: AppState) {
  const here = tabs.find((t) => t.id === activeTabId)!.key;
  const uses = (t: TabItem): boolean => t.from.some((k) => k === here || tabs.some((x) => x.key === k && uses(x)));
  return tabs.filter((t) => t.key !== here && (t.type === 'part-studio' || t.type === 'assembly') && !uses(t));
}

/**
 * SolidCraft takes the regions of one sketch, or the faces in one plane of a part, at a time. Picks from several of them
 * become more steps of the same feature, all along the first one's normal.
 */
const parted = (build: FeatureDef['build']): FeatureDef['build'] => (v, s, c) => {
  const groups = new Map<string, SelectionItem[]>();
  for (const x of s.profiles || []) {
    const n = x.kind === 'face' && x.normal;
    const key = n ? `${x.body} ${n.map((q) => q.toFixed(4))} ${dot(n, x.point!).toFixed(3)}` : String(x.sketch ?? x.body);
    groups.set(key, [...(groups.get(key) || []), x]);
  }
  if (groups.size < 2) return build(v, s, c);
  let front: Vec3 | null = null;
  const made: Build[] = [];
  for (const profiles of groups.values()) {
    const p = v.body === 'solid' ? profile(profiles, c) : wallCurves(profiles, c);
    if (!p || typeof p === 'string') return p;
    const more: Values = front && !v.dir ? { ...v, dir: true, start: signed(v.start ?? '0 mm', dot(front, p.normal) < 0) } : v;
    const b = build(more, front && !v.dir ? { ...s, profiles, way: [{ ...profiles[0], dir: front }] } : { ...s, profiles }, c);
    if (!b || typeof b === 'string') return b;
    if (front) delete b.params.body_name;
    // Its hidden steps come after those of the others.
    const ahead = made.reduce((n, m) => n + (m.before?.length ?? 0) + 1, 0);
    if (ahead && b.before) Object.assign(b, JSON.parse(JSON.stringify({ before: b.before, params: b.params }).replace(/"@(\d+)(!?\*?)"/g, (_, n, what) => `"@${Number(n) + ahead}${what}"`)));
    front ??= p.normal;
    made.push(b);
  }
  const last = made.pop()!;
  return {
    ...made[0],
    command: last.command,
    params: last.params,
    op: v.op === 'new' ? 'new' : 'modify',
    before: [...made.flatMap((b) => [...(b.before || []), { command: b.command, params: b.params }]), ...(last.before || [])],
    consumes: [...new Set([...made, last].flatMap((b) => b.consumes))],
  };
};

export const FEATURES: Partial<Record<DialogKind, FeatureDef>> = {
  extrude: {
    title: 'Extrude',
    icon: 'extrude',
    defaults: {
      body: 'solid', op: 'new', end: 'blind', flip: false, depth: '25 mm', startOn: false, start: '0 mm', symmetric: false,
      draft: false, draftAngle: '3 deg', draftFlip: false, second: false, end2: 'blind', depth2: '25 mm', mergeAll: false, ...THIN,
      gap: false, gapDist: '0 mm', gapFlip: false, startType: 'blind', dir: false,
    },
    adapt: adaptOp,
    fields: (v) => [
      BODY_TABS,
      ...opTabs(v),
      wallBox(v, 'extrude'),
      ...thinFields(v),
      { t: 'select', key: 'end', options: EXTRUDE_END, flip: 'flip' },
      ...(v.end === 'blind' ? [{ t: 'num', key: 'depth', label: 'Depth', unit: 'mm' } as Field] : []),
      ...(v.end === 'face' ? [{ t: 'box', key: 'to', label: 'Up to face', accept: END_FACE, max: 1 } as Field] : []),
      ...(v.end === 'part' ? [{ t: 'box', key: 'to', label: 'Up to surface or part', accept: { kinds: ['body'] }, max: 1 } as Field] : []),
      ...(v.end === 'vertex' ? [{ t: 'box', key: 'to', label: 'Up to vertex', accept: END_POINT, max: 1 } as Field] : []),
      ...(['next', 'face', 'part', 'vertex'].includes(v.end)
        ? [{ t: 'check', key: 'gap', label: 'Offset distance', kids: [{ t: 'num', key: 'gapDist', label: 'Offset distance', unit: 'mm', flip: 'gapFlip' }] } as Field]
        : []),
      { t: 'check', key: 'dir', label: 'Direction', expand: true, kids: [{ t: 'box', key: 'way', label: 'Extrude direction', accept: WAY, max: 1 }] },
      { t: 'check', key: 'startOn', label: 'Starting offset', expand: true, kids: [
        { t: 'select', key: 'startType', options: [{ id: 'blind', label: 'Blind' }, { id: 'entity', label: 'Entity' }] },
        v.startType === 'entity' ? { t: 'box', key: 'from', label: 'Start entity', accept: { kinds: ['face', 'plane', 'vertex', 'sketchPoint'] }, max: 1 } : { t: 'num', key: 'start', label: 'Distance', unit: 'mm' },
      ] },
      ...(v.end === 'blind' || v.end === 'all' ? [{ t: 'check', key: 'symmetric', label: 'Symmetric' } as Field] : []),
      { t: 'check', key: 'draft', label: 'Draft', kids: [{ t: 'num', key: 'draftAngle', label: 'Draft angle', unit: 'deg', flip: 'draftFlip' }] },
      ...(v.symmetric && (v.end === 'blind' || v.end === 'all')
        ? []
        : [
            {
              t: 'check', key: 'second', label: 'Second end position', expand: true,
              kids: [
                { t: 'select', key: 'end2', options: EXTRUDE_END },
                ...(v.end2 === 'blind' ? [{ t: 'num', key: 'depth2', label: 'Depth', unit: 'mm' }] : []),
                ...(v.end2 === 'face' ? [{ t: 'box', key: 'to2', label: 'Up to face', accept: END_FACE, max: 1 }] : []),
                ...(v.end2 === 'part' ? [{ t: 'box', key: 'to2', label: 'Up to surface or part', accept: { kinds: ['body'] }, max: 1 }] : []),
                ...(v.end2 === 'vertex' ? [{ t: 'box', key: 'to2', label: 'Up to vertex', accept: END_POINT, max: 1 }] : []),
              ],
            } as Field,
          ]),
      ...scope(v),
    ],
    build: parted((v, s, c) => {
      const p = v.body === 'solid' ? profile(s.profiles, c) : wallCurves(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      const params: Record<string, any> = { ...p.params };
      let flip = Boolean(v.flip);
      if (v.dir) {
        const way = s.way?.[0] && direction(s.way[0], c);
        if (!way) return null;
        const d = unit(way);
        const lean = dot(d, p.normal);
        if (Math.abs(lean) < 1e-4) return 'The direction lies in the plane of the profile.';
        if (Math.abs(lean) < 1 - 1e-9) return slanted(v, s, c, p, along([0, 0, 0], d, flip ? -1 : 1));
        // Along the normal, a direction only says which side is the front.
        flip = flip !== lean < 0;
      }
      const sign = flip ? -1 : 1;
      const symmetric = v.symmetric && (v.end === 'blind' || v.end === 'all');
      let reach = approx(v.depth, c, 25);
      if (v.end === 'blind') params.distance = v.depth;
      else if (v.end === 'next' && !v.gap) params.to_next = true;
      else if (v.end === 'all' && v.body === 'surface') params.distance = symmetric ? 2 * Math.max(pastAll(p, 1, c), pastAll(p, -1, c)) : pastAll(p, sign, c);
      else if (v.end === 'all') params.through_all = true;
      else {
        const to = s.to?.[0];
        if (!to && v.end !== 'next') return null;
        if (v.end === 'part' || v.end === 'next') {
          params.to = meets(p, along([0, 0, 0], p.normal, sign), c, v.end === 'part' ? to!.body : undefined);
          if (!params.to) return NOTHING_MET;
        } else params.to = endOn(to, c);
        if (v.end !== 'vertex' && v.body !== 'surface' && to?.kind !== 'plane') params.extend_to_face = true;
        if (v.gap) params.to_offset = signed(v.gapDist, !v.gapFlip);
      }
      params.direction = symmetric ? 'symmetric' : flip ? 'negative' : 'positive';
      if (symmetric) reach /= 2;
      if (v.second && !symmetric) {
        if (v.end2 === 'all') Object.assign(params, v.body === 'surface' ? { distance2: pastAll(p, -sign, c) } : { through_all2: true });
        else if (v.end2 === 'blind') params.distance2 = v.depth2;
        else if (v.body === 'surface') return 'The second end of a surface can only be Blind or Through all.';
        else if (v.end2 === 'next' || v.end2 === 'part') {
          if (v.end2 === 'part' && !s.to2?.length) return null;
          params.to2 = meets(p, along([0, 0, 0], p.normal, -sign), c, v.end2 === 'part' ? s.to2[0].body : undefined);
          if (!params.to2) return NOTHING_MET;
        } else if (!s.to2?.length) return null;
        else params.to2 = endOn(s.to2[0], c);
      }
      if (v.startOn && v.startType === 'entity') {
        if (!s.from?.length) return null;
        const from = s.from[0];
        if (v.body === 'surface') {
          const spot = from.kind === 'plane' ? planeFrame(c, from)?.origin : from.point;
          if (!spot) return null;
          params.start_offset = `${Number(dot(sub(spot, p.origin), p.normal).toFixed(6))} mm`;
        } else params.from = endOn(from, c);
      } else if (v.startOn) params.start_offset = v.start;
      if (v.draft) params.taper = signed(v.draftAngle, !v.draftFlip);
      if (v.body === 'thin') {
        const [near, away] = v.thinFlip ? [v.thick, v.thick2] : [v.thick2, v.thick];
        const none = (t: string) => approx(t, c, 1) === 0;
        Object.assign(params, { thin: true }, v.mid ? { thickness: v.thick } : none(near) ? { thickness: away, side: 'outside' } : none(away) ? { thickness: near, side: 'inside' } : { thickness: near, thickness2: away, side: 'two_sides' });
      }
      const show: Partial<Build> = {
        arrow: { origin: along(p.origin, p.normal, v.end === 'blind' ? reach * sign : 0), dir: along([0, 0, 0], p.normal, sign) },
        drag: v.end === 'blind' ? 'depth' : undefined,
        flip: 'flip',
        consumes: p.consumes,
      };
      if (v.body === 'surface') return walls(v, s, c, 'surface.extrude', params, show);
      Object.assign(params, operation(v, s, c));
      return {
        command: 'solid.extrude',
        params,
        op: opOf(v),
        arrow: { origin: along(p.origin, p.normal, v.end === 'blind' ? reach * sign : 0), dir: along([0, 0, 0], p.normal, sign) },
        drag: v.end === 'blind' ? 'depth' : undefined,
        flip: 'flip',
        consumes: p.consumes,
      };
    }),
  },

  revolve: {
    title: 'Revolve',
    icon: 'revolve',
    defaults: { body: 'solid', op: 'new', full: true, type: 'one', flip: false, angle: '30 deg', angle2: '30 deg', mergeAll: false, ...THIN },
    adapt: adaptOp,
    fields: (v) => [
      BODY_TABS,
      ...opTabs(v),
      wallBox(v, 'revolve'),
      ...thinFields(v),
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
      ...scope(v),
    ],
    build: parted((v, s, c) => {
      const p = v.body === 'solid' ? profile(s.profiles, c) : wallCurves(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      if (!s.axis?.length) return null;
      const params: Record<string, any> = { ...p.params, axis: axisRef(s.axis[0]), angle: v.full ? '360 deg' : signed(v.angle, v.flip) };
      if (!v.full && v.type === 'sym') Object.assign(params, v.body === 'solid' ? { direction: 'symmetric' } : { symmetric: true });
      if (!v.full && v.type === 'two') params.angle2 = signed(v.angle2, v.flip);
      if (v.body !== 'solid') return walls(v, s, c, 'surface.revolve', params, { flip: 'flip', consumes: p.consumes });
      return { command: 'solid.revolve', params: { ...params, ...operation(v, s, c) }, op: opOf(v), flip: 'flip', consumes: p.consumes };
    }),
  },

  sweep: {
    title: 'Sweep',
    icon: 'sweep',
    defaults: { body: 'solid', op: 'new', keep: 'perpendicular', fullPath: true, twistOn: false, twist: '0 deg', scaleOn: false, scale: '1', mergeAll: false, ...THIN },
    adapt: adaptOp,
    fields: (v) => [
      BODY_TABS,
      ...opTabs(v),
      wallBox(v, 'sweep'),
      ...thinFields(v),
      { t: 'box', key: 'path', label: 'Sweep path', accept: { kinds: ['sketchCurve', 'edge'] }, whole: true },
      {
        t: 'select', key: 'keep', label: 'Profile control',
        options: [
          { id: 'perpendicular', label: 'None' },
          { id: 'parallel', label: 'Keep profile orientation' },
          { id: 'faces', label: 'Lock profile faces' },
          { id: 'direction', label: 'Lock profile direction' },
        ],
      },
      ...(v.keep === 'direction' ? [{ t: 'box', key: 'lock', label: 'Direction', accept: { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true }, max: 1 } as Field] : []),
      ...(v.keep === 'faces' ? [{ t: 'box', key: 'lockFaces', label: 'Faces to lock', accept: { kinds: ['face'], planar: true }, max: 1 } as Field] : []),
      { t: 'check', key: 'twistOn', label: 'Twist', kids: [{ t: 'num', key: 'twist', label: 'Twist angle', unit: 'deg' }] },
      { t: 'check', key: 'scaleOn', label: 'Scale', kids: [{ t: 'num', key: 'scale', label: 'End scale', unit: '' }] },
      ...scope(v),
    ],
    build: (v, s, c) => {
      const p = v.body === 'solid' ? profile(s.profiles, c) : wallCurves(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      const path = s.path || [];
      if (!path.length) return null;
      if (path.some((e) => (e.kind === 'edge') !== (path[0].kind === 'edge'))) return 'Edges and curves cannot be combined in one path. Join them with a composite curve.';
      let orientation: unknown = v.keep;
      if (v.keep === 'direction' || v.keep === 'faces') {
        // Along a flat face, keeping to it is keeping to its normal.
        orientation = v.keep === 'faces' ? s.lockFaces?.[0]?.normal : s.lock?.[0] && direction(s.lock[0], c);
        if (!orientation) return null;
      }
      const params: Record<string, any> = { ...p.params, orientation, ...pathOf(c, path) };
      const consumes = [...p.consumes, ...sketchesOf(path)];
      if (v.twistOn) params.twist = v.twist;
      if (v.scaleOn) params.scale = amountRef(v.scale, c);
      if (v.body !== 'solid') return walls(v, s, c, 'surface.sweep', params, { consumes });
      return { command: 'solid.sweep', params: { ...params, ...operation(v, s, c) }, op: opOf(v), consumes };
    },
  },

  loft: {
    title: 'Loft',
    icon: 'loft',
    defaults: { body: 'solid', op: 'new', startEnd: 'none', startMag: '1', startAngle: '0 deg', endEnd: 'none', endMag: '1', endAngle: '0 deg', isoN: '10', mergeAll: false, ...THIN },
    fields: (v) => [
      BODY_TABS,
      ...opTabs(v),
      v.body === 'solid'
        ? { t: 'box', key: 'profiles', label: 'Profiles', accept: { kinds: ['region', 'face', 'sketchPoint'], planar: true }, whole: true, list: 'Faces and sketch regions' }
        : { t: 'box', key: 'profiles', label: 'Profiles', accept: { kinds: ['region', 'sketchCurve', 'edge'] }, whole: true, list: 'Edges and sketch curves' },
      ...thinFields(v),
      {
        t: 'group', key: 'ends', label: 'End conditions',
        kids: [
          { t: 'select', key: 'startEnd', label: 'Start profile condition', stack: true, options: LOFT_ENDS },
          ...endFields(v, 'start', 'Start'),
          { t: 'select', key: 'endEnd', label: 'End profile condition', stack: true, options: LOFT_ENDS },
          ...endFields(v, 'end', 'End'),
        ],
      },
      { t: 'check', key: 'guides', label: 'Guides and continuity', kids: [{ t: 'box', key: 'rails', label: 'Guides', accept: { kinds: ['sketchCurve'] }, whole: true }] },
      { t: 'check', key: 'path', label: 'Path', kids: [{ t: 'box', key: 'center', label: 'Path', accept: { kinds: ['sketchCurve'] }, whole: true }] },
      { t: 'check', key: 'connections', label: 'Connections', expand: true, kids: [{ t: 'box', key: 'joins', label: 'Vertices, one on each profile in turn', accept: { kinds: ['sketchPoint'] } }] },
      isoField(),
      ...scope(v),
    ],
    build: (v, s, c) => {
      const list = s.profiles || [];
      if (list.length < 2) return null;
      const consumes = new Set<number>();
      const sections = list.map((x) => {
        if (x.kind === 'face') return { face: x.point, body: x.body };
        if (x.kind === 'edge') return { body: x.body, edges: [x.point] };
        consumes.add(x.sketch!);
        if (x.kind === 'sketchPoint') return { sketch: x.sketch, point: x.ref };
        if (v.body !== 'solid' && x.kind !== 'region') return { sketch: x.sketch, curves: curvesOf(c, x) };
        const p = profile([x], c);
        return p && typeof p !== 'string' ? { sketch: x.sketch, ...(p.params.profiles ? { profiles: p.params.profiles } : {}) } : { sketch: x.sketch };
      });
      const params: Record<string, any> = { sections };
      const how = [v.startEnd, v.endEnd] as string[];
      for (const [i, item] of [list[0], list[list.length - 1]].entries()) {
        const on = item.kind === 'face' || item.kind === 'edge';
        if (/^match/.test(how[i])) {
          if (!on) return 'Match tangent and Match curvature need a face or edge of a part as the profile.';
          const b = bodyOf(c, item.body);
          const f = item.kind === 'face' && b?.faces.find((x) => x.name === item.ref || x.index === item.index);
          const walls = b && f ? edgesOf(b, f.name).flatMap((e) => (e.mid ? facesBeside(b, e).filter((x) => x.name !== f.name).map((x) => normalAt(b, x, e.mid!)) : [])) : [];
          if (walls.some((n) => Math.abs(dot(n, item.normal!)) > 0.02)) return 'Match conditions need walls that are square to the profile.';
        } else if (how[i] === 'normal' && item.kind === 'edge') return 'For edges of a part, use Match tangent.';
      }
      const ends = how.map((x) => (x === 'matchCurvature' ? 'g2' : x === 'normal' || x === 'matchTangent' ? 'g1' : 'g0'));
      const smoothEnds = ends.some((x) => x !== 'g0');
      if (how.includes('angle')) {
        if (smoothEnds) return 'At an angle cannot be combined with another end condition.';
        params.leave = (['start', 'end'] as const).map((k, i) => (how[i] === 'angle' ? { angle: approx(v[`${k}Angle`], c, 0), strength: Math.min(2.99, Math.max(0.01, amount(v[`${k}Mag`], c, 1))) } : null));
      }
      if (smoothEnds || params.leave) {
        if (v.guides && s.rails?.length) return 'Guides cannot be combined with end conditions.';
        if (smoothEnds) params.continuity = ends;
        const crown = [v.startMag, v.endMag].map((m, i) => (ends[i] === 'g0' ? 0 : Math.min(3, Math.max(-0.9, amount(m, c, 1) - 1))));
        if (smoothEnds && v.body !== 'solid' && crown.some(Boolean)) params.crown = crown;
      }
      if (v.guides && s.rails?.length) {
        // Curves that meet make one guide together.
        const chains: Array<{ sketch: number; curves: string[]; tail: Vec3 }> = [];
        for (const t of inOrder(s.rails.flatMap((r) => tracesOf(c, r).map((k) => ({ ...k, ref: { sketch: r.sketch!, curve: k.ref!.curve } }))))) {
          const last = chains[chains.length - 1];
          const tail = t.pts[t.pts.length - 1];
          if (last && last.sketch === t.ref!.sketch && size(sub(last.tail, t.pts[0])) < 1e-3) {
            last.curves.push(t.ref!.curve);
            last.tail = tail;
          } else chains.push({ sketch: t.ref!.sketch, curves: [t.ref!.curve], tail });
        }
        params.rails = chains.map(({ sketch, curves }) => ({ sketch, curves }));
        for (const k of chains) consumes.add(k.sketch);
      }
      if (v.path) {
        if (!s.center?.length) return null;
        if (params.rails || params.continuity || params.leave) return 'A path cannot be combined with guides or end conditions.';
        const p = pathOf(c, s.center);
        if (p.path.some((x: unknown) => typeof x !== 'string')) return 'The path must come from one sketch.';
        params.centerline = { sketch: p.path_sketch, curves: p.path };
        consumes.add(p.path_sketch);
      }
      if (v.connections && s.joins?.length) {
        const n = list.length;
        if (s.joins.length % n) return `Pick one vertex on each of the ${n} profiles.`;
        const rows: Array<Array<{ curve: string; at: number }>> = [];
        for (let i = 0; i < s.joins.length; i += n) {
          const row = list.map((x) => {
            const j = s.joins.slice(i, i + n).find((q) => q.sketch === x.sketch);
            const k = j && (detailOf(c, j.sketch)?.curves || []).find((q) => q.start === j.ref || q.end === j.ref);
            return k ? { curve: String(k.id), at: k.start === j!.ref ? 0 : 1 } : null;
          });
          if (row.some((q) => !q)) return 'Pick one corner on each profile, in turn.';
          rows.push(row as Array<{ curve: string; at: number }>);
        }
        params.connectors = rows;
      }
      // While it is changed, the engine keeps those of these it is not told about.
      if (c.editing) Object.assign(params, { continuity: ends, connectors: [], leave: [null, null], ...params });
      if (v.body !== 'solid') return walls(v, s, c, 'surface.loft', params, { consumes: [...consumes], ...isoOf(v, c) });
      return { command: 'solid.loft', params: { ...params, exact_regions: true, ...operation(v, s, c) }, op: opOf(v), consumes: [...consumes], ...isoOf(v, c) };
    },
  },

  thicken: {
    title: 'Thicken',
    icon: 'thicken',
    defaults: { op: 'new', thick: '5 mm', thick2: '0 mm', flip: false, both: false, keep: false, mergeAll: false },
    // Growing out of a part adds to it, growing into it takes away.
    adapt: (v, s, c, touched) => {
      if (approx(v.thick2, c) > 0 || !s.seeds?.some((x) => x.kind === 'face' && !isSurface(bodyOf(c, x.body)))) return {};
      if (!touched.has('op')) return { op: v.flip ? 'remove' : 'add' };
      return touched.has('flip') ? {} : { flip: v.op === 'remove' };
    },
    fields: (v) => [
      OP_TABS,
      { t: 'box', key: 'seeds', label: 'Faces and surfaces to thicken', accept: { kinds: ['face', 'body'] } },
      { t: 'check', key: 'both', label: 'Mid plane' },
      { t: 'num', key: 'thick', label: v.both ? 'Thickness' : 'Thickness 1', unit: 'mm', flip: v.both ? undefined : 'flip' },
      ...(v.both ? [] : [{ t: 'num', key: 'thick2', label: 'Thickness 2', unit: 'mm' } as Field]),
      { t: 'check', key: 'keep', label: 'Keep tools' },
      ...scope(v),
    ],
    build: (v, s, c) => {
      if (!s.seeds?.length) return null;
      const whole = bodyNames(s.seeds.filter((x) => x.kind === 'body'));
      if (whole.some((n) => !isSurface(bodyOf(c, n)))) return 'Pick surfaces, or faces of parts.';
      // Faces are thickened through copies, one for each connected patch.
      const patches = patchesOf(s.seeds.filter((x) => x.kind === 'face'), c);
      const copies = patches.map((_, i) => nextSurface(c, i));
      const copy = patches.map((p, i) => ({ command: 'surface.offset', params: { faces: facePoints(p), body: p[0].body, distance: 0, body_name: copies[i] } }));
      const from = [...copies, ...whole];
      const gone = v.keep ? copies : from;
      const drop = gone.length ? [{ command: 'solid.remove', params: { bodies: gone } }] : [];
      const f = s.seeds.find((x) => x.kind === 'face');
      const rest = {
        op: drop.length ? ('modify' as const) : opOf(v),
        arrow: f?.normal && f.point && !v.both ? { origin: f.point, dir: v.flip ? (f.normal.map((n) => -n) as Vec3) : f.normal } : null,
        drag: 'thick',
        flip: 'flip',
        consumes: [],
      };
      const [t1, t2] = [approx(v.thick, c), v.both ? 0 : approx(v.thick2, c)];
      const out = signed(v.thick, !v.both && v.flip);
      const back = signed(v.thick2, !v.flip);
      const side = (bodies: string[], thickness: string, op: Record<string, any>) => ({ command: 'surface.thicken', params: { bodies, thickness, symmetric: v.both || undefined, ...op } });
      let steps: Step[];
      if (t2 <= 0 || t1 <= 0) steps = [side(from, t2 <= 0 ? out : back, operation(v, s, c))];
      else if (v.op === 'intersect') return 'Intersect takes one thickness. Set Thickness 2 to 0.';
      else if (v.op !== 'new') steps = [side(from, out, operation(v, s, c)), side(from, back, operation(v, s, c))];
      else
        steps = from.flatMap((b, i) => {
          const [one, two] = [`Thin side ${2 * i + 1}`, `Thin side ${2 * i + 2}`];
          return [
            side([b], out, { operation: 'new_body', body_name: one }),
            side([b], back, { operation: 'new_body', body_name: two }),
            { command: 'solid.combine', params: { target: one, tools: [two], operation: 'join' } },
          ];
        });
      const all = [...copy, ...steps, ...drop];
      return { before: all.slice(0, -1), ...all[all.length - 1], ...rest };
    },
  },

  fillet: {
    title: 'Fillet',
    icon: 'fillet',
    defaults: { type: 'edge', tangent: true, measure: 'radius', control: 'distance', radius: '2.5 mm', overflow: true, smooth: false, asym: false, radius2: '2.5 mm', flip: false, variable: false, endRadius: '2.5 mm', varFlip: false, transition: true, mids: '' },
    fields: (v) => v.type === 'full' ? [
      { t: 'tabs', key: 'type', options: [{ id: 'edge', label: 'Edge' }, { id: 'full', label: 'Full round' }] },
      { t: 'box', key: 'side1', label: 'First side face', accept: { kinds: ['face'] }, max: 1 },
      { t: 'box', key: 'side2', label: 'Second side face', accept: { kinds: ['face'] }, max: 1 },
      { t: 'box', key: 'round', label: 'Faces to round', accept: { kinds: ['face'] }, max: 1 },
    ] : [
      { t: 'tabs', key: 'type', options: [{ id: 'edge', label: 'Edge' }, { id: 'full', label: 'Full round' }] },
      { t: 'box', key: 'edges', label: 'Entities to fillet', accept: { kinds: ['edge', 'face'] } },
      { t: 'check', key: 'tangent', label: 'Tangent propagation' },
      { t: 'select', key: 'measure', label: 'Measurement', options: [{ id: 'radius', label: 'Radius' }, { id: 'width', label: 'Width' }] },
      {
        t: 'select', key: 'control', label: 'Control',
        options: [{ id: 'distance', label: 'Distance' }, { id: 'curvature', label: 'Curvature' }],
      },
      { t: 'num', key: 'radius', label: v.measure === 'width' ? 'Width' : 'Radius', unit: 'mm' },
      { t: 'check', key: 'asym', label: 'Asymmetric', kids: [{ t: 'num', key: 'radius2', label: 'Second radius', unit: 'mm', flip: 'flip' }] },
      {
        t: 'check', key: 'variable', label: 'Variable fillet', expand: true,
        kids: [
          { t: 'num', key: 'endRadius', label: 'End radius', unit: 'mm', flip: 'varFlip' },
          { t: 'text', key: 'mids', label: 'Points on edges', hint: 'Position: radius, such as 0.5: 3 mm' },
          { t: 'check', key: 'transition', label: 'Smooth transition' },
        ],
      },
      { t: 'check', key: 'overflow', label: 'Allow edge overflow', expand: true },
      { t: 'check', key: 'smooth', label: 'Smooth fillet corners', expand: true },
    ],
    build: (v, s, c) => {
      if (v.type === 'full') {
        const three = [s.side1?.[0], s.round?.[0], s.side2?.[0]];
        if (three.some((f) => !f)) return null;
        if (new Set(three.map((f) => f!.body)).size > 1) return 'The faces must be on the same part.';
        return { command: 'solid.fillet', params: { type: 'full_round', faces: three.map((f) => f!.point), body: three[0]!.body }, op: 'modify', consumes: [] };
      }
      const edges = edgeRefs(s.edges, c);
      if (!edges.length) return null;
      const params: Record<string, any> = { edges, radius: v.radius, tangent_chain: v.tangent, overflow: v.overflow ? 'keep_edges' : 'roll_past', ...(v.smooth ? { corner: 'g2' } : {}) };
      if ([v.asym, v.variable, v.measure === 'width', v.control === 'curvature'].filter(Boolean).length > 1) return 'Use only one of Width, Curvature, Asymmetric and Variable.';
      if (v.measure === 'width') params.type = 'chord';
      if (v.control === 'curvature') params.type = 'curvature';
      if (v.asym) {
        const { radius, ...rest } = params;
        return { command: 'solid.fillet', params: { ...rest, type: 'two_distance', distance: radius, distance2: v.radius2, flip: v.flip }, op: 'modify', arrow: edgeArrow(s.edges[0], c), drag: 'radius', flip: 'flip', consumes: [] };
      }
      if (v.variable) {
        const b = c.bodies.find((x) => x.name === edges[0].body);
        const e = b?.edges.find((x) => x.index === edges[0].index);
        const from = v.varFlip ? e?.end : e?.start;
        // "0.5: 3 mm, 0.75: 4 mm"
        const typed = String(v.mids || '').split(/[,;]/).filter((t) => t.trim()).map((t) => t.match(/^\s*(0?\.\d+)\s*[:=]\s*(.+?)\s*$/));
        if (typed.includes(null)) return 'Points on edges are a position between 0 and 1 and a radius, such as 0.5: 3 mm.';
        const mid = typed.map((m) => [Number(m![1]), /^[\d.]+$/.test(m![2]) ? `${m![2]} ${c.state.doc.units}` : m![2]]);
        Object.assign(params, { type: 'variable', radius2: v.endRadius, smooth: v.transition, ...(from ? { start: from } : {}), ...(mid.length ? { mid } : {}) });
      }
      // Rounds that run past the end of a short edge only build before the edges beside them are rounded.
      const ahead = new Set(v.ahead as string[] | undefined);
      const early = params.type || !ahead.size ? [] : edges.filter((e) => ahead.has(edgeKey(e, c)));
      const steps: Step[] = early.length
        ? inTurns([early, edges.filter((e) => !early.includes(e))], c).map(({ edges, body }) => ({ command: 'solid.fillet', params: { ...params, edges, ...(body ? { body } : {}) } }))
        : [{ command: 'solid.fillet', params }];
      return {
        ...steps[steps.length - 1],
        ...(steps.length > 1 ? { before: steps.slice(0, -1) } : {}),
        op: 'modify',
        arrow: edgeArrow(s.edges[0], c),
        drag: 'radius',
        consumes: [],
      };
    },
    mend: (v, s, c, error) => {
      const at = /leaves the face it rolls on/.test(error) && error.match(/at the edge at \(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/)?.slice(1).map(Number);
      const ahead = (v.ahead as string[] | undefined) ?? [];
      if (!at || v.type === 'full' || ahead.length >= 40) return null;
      const edges = edgeRefs(s.edges, c);
      const e = edges.find((x) => Math.hypot(...(edgeMid(x, c) ?? [Infinity]).map((n, i) => n - at[i])) < 0.01);
      // Its like elsewhere, such as the other side of a pocket, would be refused next.
      const more = e ? edges.filter((x) => alike(x, e, c)).map((x) => edgeKey(x, c)).filter((k) => !ahead.includes(k)) : [];
      return !more.length || ahead.length + more.length >= edges.length ? null : { ahead: [...ahead, ...more] };
    },
  },

  chamfer: {
    title: 'Chamfer',
    icon: 'chamfer',
    defaults: { measure: 'offset', type: 'two', d1: '5 mm', d2: '5 mm', angle: '45 deg', flip: false, tangent: true },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Entities to chamfer', accept: { kinds: ['edge', 'face'] } },
      { t: 'select', key: 'measure', label: 'Measurement', options: [{ id: 'offset', label: 'Offset' }, { id: 'tangent', label: 'Tangent' }] },
      {
        t: 'select', key: 'type', label: 'Chamfer type', stack: true,
        options: [{ id: 'equal', label: 'Equal distance' }, { id: 'two', label: 'Two distances' }, { id: 'angle', label: 'Distance and angle' }],
      },
      { t: 'num', key: 'd1', label: v.type === 'two' ? 'Distance 1' : 'Distance', unit: 'mm', flip: v.type === 'equal' ? undefined : 'flip' },
      ...(v.type === 'two' ? [{ t: 'num', key: 'd2', label: 'Distance 2', unit: 'mm' } as Field] : []),
      ...(v.type === 'angle' ? [{ t: 'num', key: 'angle', label: 'Angle', unit: 'deg' } as Field] : []),
      ...(v.type === 'equal' ? [] : [{ t: 'box', key: 'overrides', label: 'Direction overrides', accept: { kinds: ['edge'] }, optional: true } as Field]),
      { t: 'check', key: 'tangent', label: 'Tangent propagation' },
    ],
    build: (v, s, c) => {
      const edges = edgeRefs(s.edges, c);
      if (!edges.length) return null;
      if (v.measure === 'tangent') {
        // Next to flat faces, and faces that run straight up to the edge, both come to the same.
        for (const x of s.edges.filter((q) => q.kind === 'edge')) {
          const b = bodyOf(c, x.body);
          const e = b?.edges.find((q) => q.index === x.index);
          const bent = b && e ? facesBeside(b, e).some((f) => f.surface_type !== 'plane' && !(x.axis && /cylinder|cone/.test(String(f.surface_type)))) : false;
          if (bent) return 'Next to a rounded face, use Offset.';
        }
      }
      const cut = (list: unknown[], flip: boolean, body?: string): Step => ({
        command: 'solid.chamfer',
        params: {
          edges: list, ...(body ? { body } : {}), distance: v.d1, tangent_chain: v.tangent,
          ...(v.type === 'two' ? { distance2: v.d2, flip } : {}),
          ...(v.type === 'angle' ? { angle: v.angle, flip } : {}),
        },
      });
      const same = (a: { body: string; index: number }, b: { body: string; index: number }) => a.body === b.body && a.index === b.index;
      const other = v.type === 'equal' ? [] : edgeRefs(s.overrides || [], c);
      const rest = edges.filter((e) => !other.some((o) => same(o, e)));
      const steps = inTurns([rest, other], c).map(({ turn, edges, body }) => cut(edges, turn ? !v.flip : v.flip, body));
      return {
        ...steps[steps.length - 1],
        ...(steps.length > 1 ? { before: steps.slice(0, -1) } : {}),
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
      { t: 'box', key: 'faces', label: 'Entities to draft', accept: { kinds: ['face'] } },
      { t: 'num', key: 'angle', label: 'Draft angle', unit: 'deg', flip: 'flip' },
      { t: 'check', key: 'tangent', label: 'Tangent propagation' },
    ],
    build: (v, s, c) => {
      if (!s.neutral?.length || !s.faces?.length) return null;
      const n = s.neutral[0];
      return {
        ...eachPart(s.faces, (own, body) => {
          const b = bodyOf(c, body);
          return {
            command: 'solid.draft',
            params: {
              faces: v.tangent && b ? tangentFaces(b, own.map((f) => f.ref!)).map((f) => f.point ?? f.centroid) : facePoints(own), body, angle: signed(v.angle, v.flip),
              neutral: n.kind === 'face' ? { origin: n.point, normal: n.normal } : planeRef(c, n),
            },
          };
        }),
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
      { t: 'box', key: 'curves', label: 'Sketch profiles', accept: { kinds: ['sketchCurve'], flat: true }, whole: true },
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
        ...eachPart(v.hollow ? s.seeds : faces, (own, body) => ({
          command: 'solid.shell',
          params: { faces: v.hollow ? [] : facePoints(own), body, thickness: v.thick, ...(v.out ? { direction: 'outside' } : {}) },
        })),
        op: 'modify',
        arrow: null,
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
      bolt: 'M5', fit: 'close', pitch: '0.8', cls: '6H', tapAll: true, tapDepth: '10 mm', tip: '118 deg', cbDia: '10 mm', cbDepth: '5 mm', csDia: '10 mm', csAngle: '90 deg',
    },
    autoTitle: (v) => {
      const mm = (t: string) => String(t).replace(/\s+/g, ' ').trim();
      const size = v.type === 'tapped' ? threadName(v, 2) : `Ø ${mm(v.dia)}`;
      return v.end === 'all' ? `${size} THRU` : v.end === 'blind' ? `${size} ↧ ${mm(v.depth)}` : size;
    },
    fields: (v) => [
      { t: 'tabs', key: 'standard', options: [{ id: 'inch', label: 'Inch' }, { id: 'metric', label: 'Metric' }] },
      { t: 'tabs', key: 'style', tight: true, options: [{ id: 'simple', label: 'Simple' }, { id: 'counterbore', label: 'Counterbore' }, { id: 'countersink', label: 'Countersink' }] },
      { t: 'box', key: 'points', label: 'Sketch points to place holes', accept: { kinds: ['sketchPoint'] }, clock: true, whole: true },
      { t: 'box', key: 'scope', label: 'Merge scope', accept: { kinds: ['body'] } },
      {
        t: 'select', key: 'type', label: 'Hole type', right: true,
        options: [
          { id: 'drilled', label: 'Drilled' },
          { id: 'clearance', label: 'Clearance' },
          { id: 'tapped', label: 'Tapped' },
        ],
      },
      ...(v.type === 'drilled'
        ? ([{ t: 'select', key: 'size', label: 'Drill size', right: true, options: DRILLS[v.standard === 'inch' ? 'inch' : 'metric'] }] as Field[])
        : v.type === 'clearance'
        ? ([
            { t: 'select', key: 'bolt', label: 'Size', right: true, options: boltsFor(v) },
            { t: 'select', key: 'fit', label: 'Fastener fit', right: true, options: fitsFor(v) },
          ] as Field[])
        : ([
            { t: 'select', key: 'tap', label: 'Tap type', right: true, options: [{ id: 'straight', label: 'Straight tap' }, ...(v.standard === 'inch' ? [{ id: 'tapered', label: 'Tapered pipe tap' }] : [])] },
            { t: 'select', key: 'bolt', label: 'Size', right: true, options: boltsFor(v) },
            { t: 'select', key: 'pitch', label: v.standard === 'inch' ? 'Threads/inch' : 'Pitch', right: true, options: pitchesFor(v) },
            ...(isPipe(v) ? [] : [{ t: 'check', key: 'threadClass', label: 'Thread class', expand: true, kids: [{ t: 'select', key: 'cls', label: 'Class', right: true, options: classesFor(v) }] }]),
          ] as Field[])),
      { t: 'num', key: 'dia', label: v.type === 'tapped' ? 'Tap drill diameter' : 'Hole diameter', unit: 'mm', icon: v.type === 'tapped' ? 'holeTap' : 'holeDiameter' },
      ...(v.style === 'counterbore' ? ([{ t: 'num', key: 'cbDia', label: 'Counterbore diameter', unit: 'mm', icon: 'cboreDiameter' }, { t: 'num', key: 'cbDepth', label: 'Counterbore depth', unit: 'mm', icon: 'cboreDepth' }] as Field[]) : []),
      ...(v.style === 'countersink' ? ([{ t: 'num', key: 'csDia', label: 'Countersink diameter', unit: 'mm', icon: 'csinkDiameter' }, { t: 'num', key: 'csAngle', label: 'Countersink angle', unit: 'deg', icon: 'csinkAngle' }] as Field[]) : []),
      { t: 'select', key: 'start', label: 'Start plane', options: [{ id: 'part', label: 'Start from part' }, { id: 'sketch', label: 'Start from sketch plane' }] },
      {
        t: 'select', key: 'end', label: 'Termination', flip: 'flip',
        options: [{ id: 'blind', label: 'Blind' }, { id: 'next', label: 'Up to next' }, { id: 'entity', label: 'Up to entity' }, { id: 'all', label: 'Through all' }],
      },
      ...(v.end === 'entity' ? [{ t: 'box', key: 'to', label: 'Up to entity', accept: { kinds: ['face', 'plane', 'vertex', 'sketchPoint'] }, max: 1 } as Field] : []),
      ...(v.end !== 'blind' ? [] : ([{ t: 'num', key: 'depth', label: 'Hole depth', unit: 'mm', icon: 'holeDepth' }, { t: 'select', key: 'tip', label: 'Tip angle', icon: 'holeTip', options: TIPS }] as Field[])),
      ...(v.type !== 'tapped' ? [] : ([{ t: 'check', key: 'tapAll', label: v.end === 'all' ? 'Tap through all' : 'Tap full depth' }, ...(v.tapAll ? [] : [{ t: 'num', key: 'tapDepth', label: 'Tapped depth', unit: 'mm' }])] as Field[])),
    ],
    build: (v, s, c) => {
      const pts = s.points || [];
      if (!pts.length) return null;
      const id = pts[0].sketch!;
      if (pts.some((p) => p.sketch !== id)) return 'All points must come from the same sketch.';
      const d = detailOf(c, id);
      const ends = new Set((d?.curves || []).flatMap((k) => [k.start, k.end, k.center, ...(k.points || [])]));
      // Of a whole sketch, only the points drawn as points.
      const refs = pts[0].kind === 'sketch' ? (d?.points || []).filter((p) => /^p\d+$/.test(String(p.id)) && !p.link && !ends.has(p.id)).map((p) => p.id) : pts.map((p) => p.ref);
      if (!refs.length) return 'The sketch has no points of its own.';
      const params: Record<string, any> = { sketch: id, points: refs, diameter: v.dia };
      if (s.scope?.length) params.targets = bodyNames(s.scope);
      if (v.flip) params.flip = true;
      if (v.start === 'sketch') params.measure_from = 'position';
      if (v.end === 'entity') {
        if (!s.to?.length) return null;
        params.to = endOn(s.to[0], c);
      }
      let singly: Step[] = [];
      if (v.end === 'next') {
        const stops = refs.map((r) => holeEnd(c, id, String(r), v.flip, bodyNames(s.scope)));
        if (stops.some((q) => !q)) return 'A hole does not come out of a part there. Use Through all.';
        const frame = frameNormal(sketchFrame(d)!);
        const level = stops.every((q) => Math.abs(dot(sub(q!, stops[0]!), frame)) < 1e-3);
        params.to = stops[0];
        // Walls of different depths take a hole each.
        if (!level) singly = refs.map((r, i) => ({ command: 'solid.hole', params: { points: [r], to: stops[i] } }));
      }
      if (v.type === 'tapped') Object.assign(params, { thread: threadName(v), ...(v.threadClass && !isPipe(v) ? { thread_class: v.cls } : {}), ...(v.tapAll ? {} : { thread_depth: v.tapDepth }) });
      // The drill that belongs to an inch thread is the engine's own.
      if (v.type === 'tapped' && v.standard === 'inch' && Math.abs(approx(v.dia, c, 0) - tapDrill(v)) < 1e-3) delete params.diameter;
      if (v.end === 'blind') Object.assign(params, { depth: v.depth, type: v.style === 'simple' ? 'drilled' : v.style, tip_angle: v.tip });
      else if (v.style !== 'simple') params.type = v.style;
      if (v.style === 'counterbore') Object.assign(params, { cb_diameter: v.cbDia, cb_depth: v.cbDepth });
      if (v.style === 'countersink') Object.assign(params, { cs_diameter: v.csDia, cs_angle: v.csAngle });
      const each = singly.map((x) => ({ ...x, params: { ...params, ...x.params } }));
      return { command: 'solid.hole', params, ...(each.length ? { before: each.slice(0, -1), ...each[each.length - 1] } : {}), op: 'remove', flip: 'flip', consumes: [id], callout: holeCallout(v, pts, id, c) };
    },
  },

  linearPattern: {
    title: 'Linear pattern',
    icon: 'patternLinear',
    defaults: { type: 'part', op: 'new', dist: '25 mm', n: '2', flip: false, centered: false, second: false, dist2: '25 mm', n2: '2', flip2: false, centered2: false, reapply: true },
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
      skipField(v),
      ...simpleField(v),
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      const dir = s.dir?.[0] && direction(s.dir[0], c);
      if (!seed || !dir) return null;
      const params: Record<string, any> = {
        ...seed, dir1: dir, spacing1: v.dist, count1: countRef(v.n, c), reversed: v.flip,
        alignment: v.centered ? 'center' : undefined, ...skipped(v),
      };
      if (v.second) {
        const d2 = s.dir2?.[0] && direction(s.dir2[0], c);
        if (!d2) return null;
        Object.assign(params, { dir2: d2, spacing2: v.dist2, count2: countRef(v.n2, c), reversed2: v.flip2, alignment2: v.centered2 ? 'center' : undefined });
      }
      const build = skipping(v, s, c, { command: 'solid.pattern.rectangular', params, op: v.type === 'part' ? 'new' : 'modify', flip: 'flip', consumes: [] });
      if (!isSimple(v)) return build;
      const rows = [row(dir, approx(v.dist, c), count(v.n, c), v.flip, v.centered), ...(v.second ? [row(params.dir2, approx(v.dist2, c), count(v.n2, c), v.flip2, v.centered2)] : [])];
      return simplified(build, seedsOf(v, s, c), [{ rows, skip: params.skip ?? [] }], c);
    },
  },

  circularPattern: {
    title: 'Circular pattern',
    icon: 'patternCircular',
    defaults: { type: 'part', op: 'new', angle: '360 deg', n: '4', flip: false, equal: true, centered: false, reapply: true },
    fields: (v) => [
      ...patternFields('pattern'),
      ...seedBox(v, 'pattern'),
      { t: 'box', key: 'axis', label: 'Axis of pattern', accept: AXIS, max: 1, clock: true },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      { t: 'num', key: 'n', label: 'Instance count', unit: '', flip: 'flip', turn: true },
      { t: 'check', key: 'equal', label: 'Equal spacing' },
      { t: 'check', key: 'centered', label: 'Centered' },
      skipField(v),
      ...simpleField(v),
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      const a = s.axis?.[0];
      if (!seed || !a) return null;
      const n = count(v.n, c);
      const all = approx(v.angle, c, 30) * (n - 1);
      // The last one of a full turn would sit on the first, and the engine spreads what is between them over the turn.
      const full = !v.equal && n > 2 && Math.abs(Math.abs(all) - 360) < 1e-6;
      // Without equal spacing the angle is between neighbours; the engine wants the whole turn.
      const angle = full ? `${Math.sign(all) * 360} deg` : v.equal || n < 2 ? v.angle : /[a-z]/i.test(`${v.n}${v.angle}`.replace(/\b(deg|rad)\b/g, '')) ? `(${v.angle})*(${countRef(v.n, c)}-1)` : `${all} deg`;
      const build = skipping(v, s, c, {
        command: 'solid.pattern.circular',
        params: { ...seed, axis: axisRef(a), angle, count: full ? n - 1 : countRef(v.n, c), reversed: v.flip, alignment: v.centered ? 'center' : undefined, ...skipped(v) },
        op: v.type === 'part' ? 'new' : 'modify',
        flip: 'flip',
        consumes: [],
      });
      const round = isSimple(v) && ring(v, a, c, n, skipped(v).skip ?? []);
      return round ? simplified(build, seedsOf(v, s, c), [round], c) : build;
    },
  },

  mirror: {
    title: 'Mirror',
    icon: 'mirror',
    defaults: { type: 'part', op: 'new', reapply: true },
    fields: (v) => [
      ...patternFields('mirror'),
      ...seedBox(v, 'mirror'),
      { t: 'box', key: 'plane', label: 'Mirror plane', accept: PLANAR, max: 1, clock: true },
    ],
    build: (v, s, c) => {
      const seed = seeds(v, s);
      if (!seed || !s.plane?.length) return null;
      const { join, ...rest } = seed;
      const p = s.plane[0];
      return skipping(v, s, c, {
        command: 'solid.mirror',
        params: { ...rest, plane: planeRef(c, p), ...(v.type === 'part' ? { combine: Boolean(join) } : {}) },
        op: v.type === 'part' ? 'new' : 'modify',
        consumes: [],
      }, true);
    },
  },

  boolean: {
    title: 'Boolean',
    icon: 'boolean',
    defaults: { op: 'union', keep: false },
    fields: (v) => [
      { t: 'tabs', key: 'op', options: [{ id: 'union', label: 'Union' }, { id: 'cut', label: 'Subtract' }, { id: 'intersect', label: 'Intersect' }] },
      { t: 'box', key: 'tools', label: 'Tools', accept: { kinds: ['body'] } },
      ...(v.op === 'cut' ? [{ t: 'box', key: 'target', label: 'Targets', accept: { kinds: ['body'] } } as Field] : []),
      { t: 'check', key: 'keep', label: 'Keep tools' },
    ],
    build: (v, s) => {
      const tools = bodyNames(s.tools);
      const targets = v.op === 'cut' ? bodyNames(s.target) : tools.slice(0, 1);
      const rest = v.op === 'cut' ? tools.filter((t) => !targets.includes(t)) : tools.slice(1);
      if (!targets.length || !rest.length) return null;
      if (v.op !== 'cut') {
        // Where a tool stays, a copy of the first takes the others in.
        const copy: Step[] = v.keep ? [{ command: 'solid.move', params: { bodies: [targets[0]], translate: [0, 0, 0], copy: true } }] : [];
        const step = (list: string[]) => ({ command: 'solid.combine', params: { target: v.keep ? `${targets[0]} (2)` : targets[0], tools: list, operation: v.op === 'union' ? 'join' : v.op, keep_tools: v.keep } });
        // What all have in common is found one by one: together, the tools would count as one.
        const each = v.op === 'union' ? [step(rest)] : rest.map((t) => step([t]));
        return { before: [...copy, ...each.slice(0, -1)], ...each[each.length - 1], op: 'modify', consumes: [] };
      }
      return {
        before: targets.slice(0, -1).map((target) => ({ command: 'solid.combine', params: { target, tools: rest, operation: 'cut', keep_tools: true } })),
        command: 'solid.combine',
        params: { target: targets[targets.length - 1], tools: rest, operation: 'cut', keep_tools: v.keep },
        op: 'modify',
        consumes: [],
      };
    },
  },

  split: {
    title: 'Split',
    icon: 'split',
    defaults: { type: 'part', keep: false, trim: false, both: true, flip: false },
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'part', label: 'Part' }, { id: 'face', label: 'Face' }] },
      v.type === 'face'
        ? { t: 'box', key: 'faces', label: 'Faces to split', accept: { kinds: ['face'] } }
        : { t: 'box', key: 'seeds', label: 'Parts, surfaces, or curves to split', accept: { kinds: ['body'] } },
      { t: 'box', key: 'tool', label: 'Entity to split with', accept: { kinds: v.type === 'face' ? ['plane', 'face', 'sketchCurve'] : ['plane', 'face', 'body', 'sketchCurve'] }, whole: true, ...(v.type === 'part' ? { max: 1 } : {}) },
      ...(v.type === 'part'
        ? ([
            { t: 'check', key: 'keep', label: 'Keep tools' },
            { t: 'check', key: 'trim', label: 'Trim to face boundaries' },
            { t: 'check', key: 'both', label: 'Keep both sides' },
            ...(v.both ? [] : [{ t: 'check', key: 'flip', label: 'Keep the other side' }]),
          ] as Field[])
        : []),
    ],
    build: (v, s, c) => {
      const t = s.tool?.[0];
      if (!t) return null;
      if (v.type === 'face') {
        if (!s.faces?.length) return null;
        const params: Record<string, any> = { faces: facePoints(s.faces), face_bodies: s.faces.map((f) => f.body) };
        if (t.kind === 'plane') params.plane = planeRef(c, t);
        else if (t.kind === 'face') params.tool = { body: t.body, point: t.point };
        else {
          params.sketch = t.sketch;
          const wires = s.tool.flatMap((x) => curvesOf(c, x)).filter((k) => /^w/.test(k));
          if (wires.length) params.wires = wires;
          else if (tracesOf(c, { ...t, kind: 'sketch' }).length > 1) params.loops = true;
          return { command: 'solid.split_face', params, op: 'modify', consumes: [t.sketch!] };
        }
        return { command: 'solid.split_face', params, op: 'modify', consumes: [] };
      }
      const names = bodyNames(s.seeds);
      if (!names.length) return null;
      let by: Record<string, any>;
      const consumes: number[] = [];
      if (t.kind === 'plane') by = { plane: planeRef(c, t) };
      else if (t.kind === 'face') by = { tool: { body: t.body, point: t.point }, ...(v.trim ? { tool_sheet: 'faces' } : {}) };
      else if (t.kind === 'body') {
        if (names.includes(t.body!)) return 'A part cannot split itself.';
        const f = bodyOf(c, t.body)?.faces[0];
        by = { tool: { body: t.body, point: f?.point ?? f?.centroid }, tool_sheet: 'body' };
      } else {
        by = { sketch: t.sketch, curves: curvesOf(c, t) };
        consumes.push(t.sketch!);
      }
      if (!v.both) {
        const p = flat(c, t);
        if (!p) return 'One side can be left out when the part is split by a plane or flat face.';
        by = { trim_planes: [t.kind === 'plane' ? planeRef(c, t) : { origin: p.origin, normal: p.normal }], trim_piece: { sides: [!v.flip] } };
      }
      const steps: Step[] = names.map((body) => ({ command: 'solid.split_body', params: { body, ...by } }));
      if (t.kind === 'body' && !v.keep && isSurface(bodyOf(c, t.body))) steps.push({ command: 'solid.remove', params: { bodies: [t.body] } });
      return { before: steps.slice(0, -1), ...steps[steps.length - 1], op: 'modify', consumes };
    },
  },

  transform: {
    title: 'Transform',
    icon: 'transform',
    defaults: {
      type: 'line', x: '0 mm', y: '0 mm', z: '0 mm', dist: '25 mm', angle: '30 deg', flip: false, uniform: true, scale: '1', sx: '1', sy: '1', sz: '1', copy: false,
      quarter: '0', ...NOT_MOVED('from'), ...NOT_MOVED('to'),
    },
    fields: (v, s) => [
      { t: 'box', key: 'seeds', label: 'Entities to transform or copy', accept: { kinds: ['body'] } },
      {
        t: 'select', key: 'type',
        options: [
          { id: 'line', label: 'Translate by line' },
          { id: 'distance', label: 'Translate by distance' },
          { id: 'xyz', label: 'Translate by XYZ' },
          { id: 'mate', label: 'Transform by mate connectors' },
          { id: 'rotate', label: 'Rotate' },
          { id: 'copy', label: 'Copy in place' },
          { id: 'scale', label: 'Scale' },
        ],
      },
      ...(v.type === 'line' ? ([{ t: 'box', key: 'line', label: 'Line or points', accept: { kinds: ['edge', 'sketchCurve', 'vertex', 'sketchPoint', 'origin'], straight: true }, max: 2, flip: 'flip' }] as Field[]) : []),
      ...(v.type === 'distance'
        ? ([{ t: 'box', key: 'dir', label: 'Direction', accept: { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true }, max: 1, flip: 'flip' }, { t: 'num', key: 'dist', label: 'Distance', unit: 'mm' }] as Field[])
        : []),
      ...(v.type === 'xyz' ? ([{ t: 'num', key: 'x', label: 'dx', unit: 'mm' }, { t: 'num', key: 'y', label: 'dy', unit: 'mm' }, { t: 'num', key: 'z', label: 'dz', unit: 'mm' }] as Field[]) : []),
      ...(v.type === 'mate'
        ? ([
            { t: 'box', key: 'from', label: 'From mate connector', accept: CONNECTOR, whole: true, max: 1 },
            ...(s?.from?.length ? [moveConnector('from')] : []),
            { t: 'box', key: 'to', label: 'To mate connector', accept: CONNECTOR, whole: true, max: 1 },
            ...(s?.to?.length ? [moveConnector('to')] : []),
            { t: 'facing', key: 'flip', quarter: 'quarter' },
          ] as Field[])
        : []),
      ...(v.type === 'rotate' ? ([{ t: 'box', key: 'axis', label: 'Axis of rotation', accept: AXIS, max: 1 }, { t: 'num', key: 'angle', label: 'Angle', unit: 'deg', flip: 'flip' }] as Field[]) : []),
      ...(v.type === 'scale'
        ? ([
            { t: 'check', key: 'uniform', label: 'Scale uniformly' },
            ...(v.uniform ? [{ t: 'num', key: 'scale', label: 'Scale', unit: '' }] : [{ t: 'num', key: 'sx', label: 'X scale', unit: '' }, { t: 'num', key: 'sy', label: 'Y scale', unit: '' }, { t: 'num', key: 'sz', label: 'Z scale', unit: '' }]),
            { t: 'box', key: 'point', label: 'Point or mate connector', accept: { kinds: ['vertex', 'sketchPoint', 'origin'] }, max: 1 },
          ] as Field[])
        : []),
      ...(v.type === 'copy' ? [] : [{ t: 'check', key: 'copy', label: 'Copy part' } as Field]),
    ],
    build: (v, s, c) => {
      if (!s.seeds?.length) return null;
      const bodies = bodyNames(s.seeds);
      const params: Record<string, any> = { bodies, copy: v.type === 'copy' || v.copy };
      const k = v.flip ? -1 : 1;
      const done: Pick<Build, 'op' | 'flip' | 'consumes'> = { op: 'modify', flip: 'flip', consumes: [] };
      if (v.type === 'copy') params.translate = [0, 0, 0];
      else if (v.type === 'xyz') params.translate = [v.x, v.y, v.z];
      else if (v.type === 'line') {
        const list = s.line || [];
        const ends = list[0]?.ends ?? (list.length === 2 ? [list[0].point!, list[1].point!] : null);
        if (!ends) return list.length ? 'Pick a straight edge, or a second point.' : null;
        params.translate = sub(ends[1], ends[0]).map((x) => x * k);
      } else if (v.type === 'distance') {
        const d = s.dir?.[0] && direction(s.dir[0], c);
        if (!d) return null;
        params.translate = unit(d).map((x) => (Math.abs(x) < 1e-12 ? 0 : `(${v.dist}) * ${Number((x * k).toFixed(12))}`));
      } else if (v.type === 'mate') {
        if (!s.from?.length || !s.to?.length) return null;
        const at = (key: 'from' | 'to') => {
          const f = connectorAt(c, s[key][0]);
          return f && v[`${key}Move`] ? shifted(c, f, { dx: v[`${key}X`], dy: v[`${key}Y`], dz: v[`${key}Z`], about: v[`${key}About`], angle: v[`${key}Angle`] }) : f;
        };
        const [a, b] = [at('from'), at('to')];
        if (!a || !b) return 'Pick two mate connectors.';
        // Turned half round about its x when flipped, then round its z by quarters.
        const [y1, z] = v.flip ? [a.y.map((x) => -x), a.z.map((x) => -x)] : [a.y, a.z];
        const q = Number(v.quarter || 0) / 90;
        const [co, si] = [[1, 0, -1, 0][q], [0, 1, 0, -1][q]];
        const x = a.x.map((p, i) => co * p + si * y1[i]);
        const y = a.x.map((p, i) => co * y1[i] - si * p);
        const r = [0, 1, 2].map((i) => [0, 1, 2].map((j) => b.x[i] * x[j] + b.y[i] * y[j] + b.z[i] * z[j]));
        params.matrix = r.flatMap((row, i) => [...row, b.origin[i] - dot(row as Vec3, a.origin)]);
      } else if (v.type === 'rotate') {
        const a = s.axis?.[0];
        if (!a) return null;
        const line = a.axis ?? (a.dir && a.point ? { origin: a.point, dir: a.dir } : null);
        if (!line) return null;
        Object.assign(params, { origin: line.origin, axis: line.dir, angle: signed(v.angle, v.flip) });
      } else {
        const p = s.point?.[0];
        if (!p) return null;
        const size = v.uniform ? { factor: amountRef(v.scale, c) } : { factors: [v.sx, v.sy, v.sz].map((x) => amountRef(x, c)) };
        const at = p.point ?? [0, 0, 0];
        if (!v.copy) return { command: 'solid.scale', params: { bodies, ...size, origin: at }, ...done };
        return { before: [{ command: 'solid.move', params: { bodies, translate: [0, 0, 0], copy: true } }], command: 'solid.scale', params: { bodies: bodies.map((n) => `${n} (2)`), ...size, origin: at }, ...done };
      }
      return { command: 'solid.move', params, ...done };
    },
  },

  deletePart: {
    title: 'Delete part',
    icon: 'deletePart',
    defaults: {},
    fields: () => [{ t: 'box', key: 'seeds', label: 'Entities to delete', accept: { kinds: ['body'] } }],
    build: (_v, s) => (s.seeds?.length ? { command: 'solid.remove', params: { bodies: bodyNames(s.seeds) }, op: 'modify', consumes: [] } : null),
  },

  compositePart: {
    title: 'Composite part',
    icon: 'compositePart',
    defaults: { closed: true, id: null },
    fields: () => [
      { t: 'box', key: 'parts', label: 'Entities', accept: { kinds: ['body'] } },
      { t: 'check', key: 'closed', label: 'Closed' },
    ],
    build: (v, s, c) => {
      const bodies = bodyNames(s.parts);
      if (!bodies.length) return null;
      const taken = v.closed && c.state.composites.find((x) => x.closed && x.id !== v.id && x.bodies.some((n) => bodies.includes(n)));
      if (taken) return `${taken.bodies.find((n: string) => bodies.includes(n))} is already in ${taken.name}, which is closed.`;
      return { command: '', params: {}, op: 'modify', consumes: [], keep: { id: v.id ?? undefined, closed: v.closed, bodies } };
    },
  },

  joint: JOINT,

  derived: {
    title: 'Derived',
    icon: 'derived',
    defaults: { studio: '', config: '', take: 'all' },
    adapt: (v, _s, c) => (!v.studio && sources(c.state).length === 1 ? { studio: sources(c.state)[0].key } : {}),
    fields: (v, _s, c) => {
      const from = sources(c.state);
      const { vars = [], configs = [], parts } = from.find((t) => t.key === v.studio) ?? {};
      return [
        { t: 'select', key: 'studio', label: 'Part Studio', stack: true, options: from.length ? from.map((t) => ({ id: t.key, label: t.name })) : [{ id: '', label: 'There is no other Part Studio' }] },
        ...(parts && parts.length > 1 ? [{ t: 'select', key: 'take', label: 'Parts', options: [{ id: 'all', label: 'All parts' }, { id: 'some', label: 'Chosen parts' }] } as Field] : []),
        ...(parts && parts.length > 1 && v.take === 'some' ? parts.map((n) => ({ t: 'check', key: `part:${n}`, label: n }) as Field) : []),
        ...(configs.length ? [{ t: 'select', key: 'config', label: 'Configuration', options: [{ id: '', label: 'The one shown there' }, ...configs.map((r) => ({ id: String(r.id), label: r.name }))] } as Field] : []),
        ...(vars.length ? [{ t: 'group', key: 'vars', label: 'Variables', kids: vars.map((x) => ({ t: 'num', key: `set:${x.name}`, label: `#${x.name}`, unit: /deg|rad/.test(x.unit ?? '') ? 'deg' : x.unit ? 'mm' : '', preset: x.expression })) } as Field] : []),
      ];
    },
    build: (v, _s, c) => {
      const from = sources(c.state).find((t) => t.key === v.studio);
      if (!from) return v.studio ? 'This Part Studio was deleted.' : null;
      const own = from.vars.filter((x) => v[`set:${x.name}`] != null && v[`set:${x.name}`] !== x.expression).map((x) => [x.name, v[`set:${x.name}`]]);
      const config = from.configs.find((r) => String(r.id) === v.config) ?? null;
      const some = v.take === 'some' && from.parts && from.parts.length > 1;
      const parts = some ? from.parts!.filter((n) => v[`part:${n}`]) : null;
      if (parts && !parts.length) return null;
      return { command: 'component.insert_design', params: { path: `@studio:${from.key}`, ...(parts ? { parts } : {}), ...(config ? { configuration: config.id } : {}), ...(own.length ? { parameters: Object.fromEntries(own) } : {}) }, op: 'new', consumes: [] };
    },
  },

  moveFace: {
    title: 'Move face',
    icon: 'modifyFillet',
    defaults: { type: 'offset', end: 'blind', dist: '5 mm', angle: '0 deg', flip: false, refillet: true },
    fields: (v) => [
      { t: 'box', key: 'faces', label: 'Faces to move', accept: { kinds: ['face'] } },
      { t: 'select', key: 'type', options: [{ id: 'offset', label: 'Offset' }, { id: 'translate', label: 'Translate' }, { id: 'rotate', label: 'Rotate' }] },
      ...(v.type === 'translate' ? [{ t: 'box', key: 'dir', label: 'Direction', accept: { kinds: ['edge', 'sketchCurve', 'face', 'plane'], straight: true }, max: 1 } as Field] : []),
      ...(v.type === 'rotate' ? ([{ t: 'box', key: 'axis', label: 'Axis', accept: AXIS, max: 1 }, { t: 'num', key: 'angle', label: 'Angle', unit: 'deg', flip: 'flip' }] as Field[]) : []),
      ...(v.type === 'rotate'
        ? []
        : ([
            { t: 'select', key: 'end', label: 'End type', options: [{ id: 'blind', label: 'Blind' }, { id: 'to', label: 'Up to entity' }] },
            v.end === 'blind' ? { t: 'num', key: 'dist', label: v.type === 'offset' ? 'Offset distance' : 'Distance', unit: 'mm', flip: 'flip' } : { t: 'box', key: 'to', label: 'Up to entity', accept: { kinds: ['face', 'plane', 'vertex', 'sketchPoint', 'origin'], planar: true }, max: 1 },
          ] as Field[])),
    ],
    build: (v, s, c) => {
      const f = s.faces?.[0];
      if (!f) return null;
      const k = v.flip ? -1 : 1;
      const way = v.type === 'translate' ? s.dir?.[0] && direction(s.dir[0], c) : f.normal;
      if (v.type === 'translate' && !way) return null;
      let far: number | null = null;
      if (v.type !== 'rotate' && v.end === 'to') {
        const to = s.to?.[0];
        if (!to) return null;
        if (!way || !f.normal) return 'Only flat faces can be moved up to something.';
        const p = to.kind === 'plane' || to.kind === 'face' ? flat(c, to) : { origin: to.point ?? ([0, 0, 0] as Vec3), normal: f.normal };
        if (!p) return null;
        if (Math.abs(dot(unit(p.normal), unit(f.normal))) < 0.9999) return 'The face must be parallel to what it is moved up to.';
        const d = unit(way);
        const lean = dot(d, f.normal);
        if (Math.abs(lean) < 1e-6) return 'The direction runs along the face.';
        far = dot(sub(p.origin, f.point!), f.normal) / (v.type === 'offset' ? 1 : lean);
        if (Math.abs(far) < 1e-9) return 'The face is there already.';
      }
      if (v.type === 'offset') {
        return {
          ...eachPart(s.faces, (own, body) => ({ command: 'solid.offset_face', params: { faces: facePoints(own), body, distance: far ?? signed(v.dist, v.flip) } })),
          op: 'modify',
          arrow: far == null && f.point && f.normal ? { origin: f.point, dir: along([0, 0, 0], f.normal, k) } : null,
          drag: 'dist',
          flip: 'flip',
          consumes: [],
        };
      }
      let how: Record<string, any>;
      if (v.type === 'translate') {
        const d = unit(way as Vec3);
        how = { translate: d.map((x) => x * (far ?? approx(v.dist, c, 5) * k)) };
      } else {
        const a = s.axis?.[0];
        const line = a && (a.axis ?? (a.dir && a.point ? { origin: a.point, dir: a.dir } : null));
        if (!line) return null;
        if (!approx(v.angle, c, 0)) return 'Type an angle.';
        how = { axis: line.dir, origin: line.origin, angle: signed(v.angle, v.flip) };
      }
      const steps = s.faces.map((x) => ({ command: 'solid.transform_face', params: { face: x.ref ?? x.point, body: x.body, ...how } }));
      return { before: steps.slice(0, -1), ...steps[steps.length - 1], op: 'modify', flip: 'flip', consumes: [] };
    },
  },

  deleteFace: {
    title: 'Delete face',
    icon: 'trash',
    defaults: { type: 'heal' },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces to delete', accept: { kinds: ['face'] } },
      { t: 'select', key: 'type', options: [{ id: 'heal', label: 'Heal' }, { id: 'cap', label: 'Cap' }, { id: 'open', label: 'Leave open' }] },
    ],
    build: (v, s, c) => {
      if (!s.faces?.length) return null;
      const remove = eachPart(s.faces, (own, body) => ({ command: 'face.delete', params: { faces: facePoints(own), body, heal: v.type === 'heal' } }));
      if (v.type !== 'cap') return { ...remove, op: 'modify', consumes: [] };
      if (remove.before) return 'Pick faces of one part.';
      const b = bodyOf(c, s.faces[0].body);
      if (!b) return null;
      // Every loop left open gets a face of its own.
      const names = new Set(s.faces.map((f) => f.ref));
      const rim = [...new Set(s.faces.flatMap((f) => edgesOf(b, f.ref)))].filter((e) => {
        const gone = facesBeside(b, e).filter((f) => names.has(f.name)).length;
        return gone === 1 && facesBeside(b, e).length === 2;
      });
      const loops: Array<typeof rim> = [];
      for (const e of rim) {
        const meets = (o: (typeof rim)[number]) => [o.start, o.end].some((p) => p && [e.start, e.end].some((q) => q && size(sub(p, q)) < 1e-3));
        const own = loops.filter((l) => l.some(meets));
        for (const l of own) loops.splice(loops.indexOf(l), 1);
        loops.push([...own.flat(), e]);
      }
      if (!loops.length) return 'There is nothing to cap.';
      const caps = loops.map((_, i) => nextSurface(c, i));
      return {
        before: [remove, ...loops.map((l, i) => ({ command: 'surface.patch', params: { body: b.name, edges: l.map((e) => e.mid), body_name: caps[i] } }))],
        command: 'surface.stitch',
        params: { bodies: [b.name, ...caps], allow_open: true },
        op: 'modify',
        consumes: [],
      };
    },
  },

  ...MORE,
  ...CURVE_FEATURES,
  ...METAL_FEATURES,
  ...MESH_TOOLS,
  ...LAB,
  sizes: SIZES,

  plane: {
    title: 'Plane',
    icon: 'plane',
    defaults: { type: 'offset', dist: '25 mm', angle: '30 deg', flip: false, flipNormal: false, other: false, at: '0' },
    // Planes from before `upright` keep facing the way they do, with the sketches on them.
    adapt: (v, s, _c, touched) => ({ upright: true, ...(touched.has('type') ? {} : { type: planeType(s.base || []) ?? v.type }) }),
    fields: (v) => [
      { t: 'box', key: 'base', label: 'Entities', accept: { kinds: ['plane', 'face', 'edge', 'sketchCurve', 'vertex', 'sketchPoint', 'origin'] } },
      {
        t: 'select', key: 'type',
        options: [
          { id: 'offset', label: 'Offset' },
          { id: 'pp', label: 'Plane point' },
          { id: 'la', label: 'Line angle' },
          { id: 'pn', label: 'Point normal' },
          { id: '3p', label: 'Three point' },
          { id: 'mid', label: 'Mid plane' },
          { id: 'cp', label: 'Curve point' },
          { id: 'tangent', label: 'Tangent' },
        ],
      },
      ...(v.type === 'offset' ? [{ t: 'num', key: 'dist', label: 'Offset distance', unit: 'mm', flip: 'flip' } as Field] : []),
      ...(v.type === 'la' ? [{ t: 'num', key: 'angle', label: 'Angle', unit: 'deg', flip: 'flip' } as Field] : []),
      ...(v.type === 'mid' || v.type === 'tangent' ? [{ t: 'check', key: 'other', label: 'Flip alignment' } as Field] : []),
      { t: 'check', key: 'flipNormal', label: 'Flip normal' },
    ],
    build: (v, s, c) => {
      const list = s.base || [];
      const planes = list.filter((x) => x.kind === 'plane' || (x.kind === 'face' && x.surfaceType === 'plane'));
      const lines = list.filter((x) => (x.kind === 'edge' || x.kind === 'sketchCurve') && x.dir);
      const curves = list.filter((x) => x.kind === 'edge' || x.kind === 'sketchCurve');
      const points = list.filter((x) => ['vertex', 'sketchPoint', 'origin'].includes(x.kind));
      const round = list.filter((x) => x.kind === 'face' && x.surfaceType !== 'plane');
      const ref = (x: SelectionItem) => (x.kind === 'face' ? { face: x.point, body: x.body, index: x.index } : planeRef(c, x));
      // The engine's own Front plane faces the other way from Onshape's, and so does what is made from it.
      const turned = Boolean(v.upright) && planes[0]?.id === 'Front' && ['offset', 'pp', 'la', 'mid'].includes(v.type);
      const make = (command: string, params: Record<string, any>, more: Partial<Build> = {}): Build => ({ command: `construct.plane.${command}`, params: { ...params, ...(Boolean(v.flipNormal) !== turned ? { reverse: true } : {}) }, op: 'modify', consumes: [], ...more });
      if (!list.length) return null;
      switch (v.type) {
        case 'offset': {
          const b = planes[0];
          if (!b || list.length !== 1) return 'Pick one plane or flat face.';
          const frame = b.kind === 'plane' ? planeFrame(c, b) : null;
          const n = b.kind === 'face' ? b.normal : frame && frameNormal(frame);
          const o = b.kind === 'face' ? centroidOf(b, c) ?? b.point : frame?.origin;
          if (!n || !o) return null;
          const k = v.flip ? -1 : 1;
          const against = b.id === 'Front' ? !v.flip : v.flip;
          return make('offset', { base: ref(b), offset: signed(v.dist, against) }, { arrow: { origin: along(o, n, approx(v.dist, c, 25) * k), dir: along([0, 0, 0], n, k) }, drag: 'dist', flip: 'flip' });
        }
        case 'pp':
          return planes.length === 1 && points.length === 1 ? make('offset', { base: ref(planes[0]), through: pointRef(points[0]) }) : 'Pick a plane and a point.';
        case 'la': {
          const axis = lines[0] ?? round.find((x) => x.axis);
          if (!axis) return 'Pick a line, and a plane to measure the angle from.';
          return make('at_angle', { axis: lineRef(axis), ...(planes[0] ? { base: ref(planes[0]), through_axis: true } : {}), angle: signed(v.angle, v.flip) }, { flip: 'flip' });
        }
        case 'pn':
          return lines.length === 1 && points.length === 1 ? make('square_to_line', { line: lineRef(lines[0]), point: pointRef(points[0]) }) : 'Pick a line and a point.';
        case '3p': {
          if (points.length === 3) return make('three_points', { a: pointRef(points[0]), b: pointRef(points[1]), c: pointRef(points[2]) });
          if (points.length === 1 && lines.length === 1) return make('axis_point', { axis: lineRef(lines[0]), point: pointRef(points[0]) });
          return 'Pick three points, or a line and a point.';
        }
        case 'mid': {
          if (planes.length === 2) return make('midplane', { a: ref(planes[0]), b: ref(planes[1]), ...(v.other ? { other_bisector: true } : {}) });
          if (points.length === 2) {
            const [a, b] = points.map((p) => p.point ?? ([0, 0, 0] as Vec3));
            const d = size(sub(b, a));
            if (d < 1e-9) return 'The points are in the same place.';
            return make('offset', { base: { origin: a.map((x, i) => (x + b[i]) / 2), normal: unit(sub(b, a)) }, offset: 0 });
          }
          return 'Pick two planes or flat faces, or two points.';
        }
        case 'cp': {
          const [k, p] = [curves[0], points[0]];
          if (!k || !p) return 'Pick a curve and a point on it.';
          const t = tracesOf(c, k)[0];
          if (!t) return null;
          const at = p.point ?? ([0, 0, 0] as Vec3);
          const n = 4000;
          let best = { u: 0, d: Infinity };
          for (let i = 0; i <= n; i++) {
            const d = size(sub(along3(t, i / n), at));
            if (d < best.d) best = { u: i / n, d };
          }
          if (best.d > 0.05) return 'The point must lie on the curve.';
          return make('along_path', { path: lineRef(k), t: best.u });
        }
        case 'tangent': {
          const f = round[0];
          if (!f) return 'Pick a round face, and a point on it or a plane to be parallel to.';
          if (points[0]) return make('tangent', { face: { face: f.point, body: f.body }, point: pointRef(points[0]) });
          const at = v.other && f.axis ? mirrored(f.point!, f.axis) : f.point;
          return make('tangent', { face: { face: f.point, body: f.body }, at, ...(planes[0] ? { reference: ref(planes[0]) } : {}) });
        }
      }
      return null;
    },
  },
};

/** The kind of plane that fits what is picked. */
function planeType(list: SelectionItem[]): string | null {
  const n = (f: (x: SelectionItem) => boolean) => list.filter(f).length;
  const planes = n((x) => x.kind === 'plane' || (x.kind === 'face' && x.surfaceType === 'plane'));
  const round = n((x) => x.kind === 'face' && x.surfaceType !== 'plane');
  const lines = n((x) => (x.kind === 'edge' || x.kind === 'sketchCurve') && Boolean(x.dir));
  const bent = n((x) => (x.kind === 'edge' || x.kind === 'sketchCurve') && !x.dir);
  const points = n((x) => ['vertex', 'sketchPoint', 'origin'].includes(x.kind));
  if (round) return 'tangent';
  if (planes === 2) return 'mid';
  if (planes && points) return 'pp';
  if (lines && planes) return 'la';
  if (lines && points) return 'pn';
  if (bent && points) return 'cp';
  if (points === 2) return 'mid';
  if (points === 3) return '3p';
  if (lines) return 'la';
  return planes === 1 ? 'offset' : null;
}
const along3 = at;
/** The point of a cylinder opposite another one. */
function mirrored(p: Vec3, axis: { origin: Vec3; dir: Vec3 }): Vec3 {
  const d = unit(axis.dir);
  const foot = along(axis.origin, d, dot(sub(p, axis.origin), d));
  return foot.map((x, i) => 2 * x - p[i]) as Vec3;
}

/** What Onshape writes next to a hole while its dialog is open. */
/** Where a hole at a sketch point first comes out of the part it goes into. */
function holeEnd(c: Ctx, sketch: number, ref: string, flip: boolean, scope: string[]): Vec3 | null {
  const d = detailOf(c, sketch);
  const frame = sketchFrame(d);
  const at = d?.points?.find((p) => String(p.id) === ref);
  if (!frame || !at?.at) return null;
  const from = toCad(new Basis(frame).to3(at.at));
  const n = frameNormal(frame);
  let best: { near: number; out: Vec3 } | null = null;
  // Into the material, on whichever side of the sketch it is.
  for (const k of [-1, 1]) {
    const way = n.map((x) => x * k * (flip ? -1 : 1)) as Vec3;
    for (const b of c.bodies.filter((x) => (scope.length ? scope.includes(x.name) : x.visible) && !isSurface(x))) {
      const hits: Vec3[] = [];
      for (let p: Vec3 | null = along(from, way, 1e-4); p && hits.length < 200; ) {
        const h = rayHit(b, p, way);
        if (h) hits.push(h);
        p = h && along(h, way, 1e-4);
      }
      const inside = hits.length % 2 === 1;
      const out = hits[inside ? 0 : 1];
      if (!out) continue;
      const near = inside ? 0 : size(sub(hits[0], from));
      if (!best || near < best.near - 1e-6) best = { near, out };
    }
    if (best) break;
  }
  return best?.out ?? null;
}
/** Whether two edges run the same way and are as long. */
const alike = (a: { body: string; index: number }, b: { body: string; index: number }, c: Ctx) => {
  const way = (e: typeof a) => {
    const x = c.bodies.find((q) => q.name === e.body)?.edges.find((q) => q.index === e.index);
    return x?.start && x.end ? x.end.map((n, i) => n - x.start![i]) : null;
  };
  const [p, q] = [way(a), way(b)];
  return (a.body === b.body && a.index === b.index) || Boolean(p && q && (Math.hypot(...p.map((n, i) => n - q[i])) < 0.01 || Math.hypot(...p.map((n, i) => n + q[i])) < 0.01));
};
/** An edge by the faces it lies between, which stay the same when sizes change. */
const edgeKey = (e: { body: string; index: number }, c: Ctx) => `${e.body}/${c.bodies.find((b) => b.name === e.body)?.edges.find((x) => x.index === e.index)?.name}`;
function holeCallout(v: Values, pts: SelectionItem[], sketch: number, c: Ctx): Callout | null {
  const d = detailOf(c, sketch);
  const frame = sketchFrame(d);
  const last = pts[pts.length - 1];
  const at = d?.points?.find((p) => (last.kind === 'sketch' ? /^p\d+$/.test(String(p.id)) && !p.link : p.id === last.ref))?.at;
  if (!frame || !at) return null;
  const dia = approx(v.dia, c, 5);
  const depth = approx(v.depth, c, 0);
  const shown = (mm: number) => round(mm / mmIn(c.state.doc.units), 3);
  const b = new Basis(frame);
  const reach = throughAll(b.to3(at), b.n, c.bodies.filter((x) => x.visible && !isEmpty(x)).map(bodyModel));
  const thru = v.end === 'all' || (reach > 0 && depth >= reach - 1e-6);
  return { text: `${v.type === 'tapped' ? threadName(v, 2) : `Ø${shown(dia)}`} ${thru ? 'THRU' : `↧ ${shown(depth)}`}`, frame, at, r: dia / 2 };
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
/** Inch screws: threads per inch, coarse then fine, and their tap drills. */
const INCH: Record<string, { tpi: number[]; drill: number[] }> = {
  '#1': { tpi: [64, 72], drill: [1.5113, 1.5113] }, '#2': { tpi: [56, 64], drill: [1.778, 1.778] }, '#3': { tpi: [48, 56], drill: [1.9939, 2.0828] },
  '#4': { tpi: [40, 48], drill: [2.2606, 2.3749] }, '#5': { tpi: [40, 44], drill: [2.5781, 2.6416] }, '#6': { tpi: [32, 40], drill: [2.7051, 2.8702] },
  '#8': { tpi: [32, 36], drill: [3.4544, 3.4544] }, '#10': { tpi: [24, 32], drill: [3.7973, 4.0386] }, '#12': { tpi: [24, 28], drill: [4.4958, 4.6228] },
  '1/4': { tpi: [20, 28], drill: [5.1054, 5.4102] }, '5/16': { tpi: [18, 24], drill: [6.5278, 6.9088] }, '3/8': { tpi: [16, 24], drill: [7.9375, 8.4328] },
  '7/16': { tpi: [14, 20], drill: [9.1288, 9.9212] }, '1/2': { tpi: [13, 20], drill: [10.7163, 11.5087] }, '9/16': { tpi: [12, 18], drill: [12.3038, 12.8575] },
  '5/8': { tpi: [11, 18], drill: [13.4925, 14.445] }, '3/4': { tpi: [10, 16], drill: [16.6675, 17.4625] }, '7/8': { tpi: [9, 14], drill: [19.4462, 20.381] },
  '1': { tpi: [8, 12], drill: [22.225, 23.4163] }, '1 1/8': { tpi: [7, 12], drill: [25.0038, 26.5913] }, '1 1/4': { tpi: [7, 12], drill: [27.7825, 29.7663] },
  '1 3/8': { tpi: [6, 12], drill: [30.9575, 32.9413] }, '1 1/2': { tpi: [6, 12], drill: [33.7337, 36.1163] },
};
/** Tapered pipe threads (NPT). */
const PIPE: Record<string, { tpi: number[]; drill: number[] }> = {
  '1/16': { tpi: [27], drill: [5.975] }, '1/8': { tpi: [27], drill: [8.318] }, '1/4': { tpi: [18], drill: [10.721] }, '3/8': { tpi: [18], drill: [14.15] },
  '1/2': { tpi: [14], drill: [17.473] }, '3/4': { tpi: [14], drill: [22.8] }, '1': { tpi: [11.5], drill: [28.61] }, '1 1/4': { tpi: [11.5], drill: [37.329] },
  '1 1/2': { tpi: [11.5], drill: [43.372] }, '2': { tpi: [11.5], drill: [55.357] }, '2 1/2': { tpi: [8], drill: [65.813] }, '3': { tpi: [8], drill: [81.623] }, '4': { tpi: [8], drill: [106.829] },
};
/** Clearance holes in inches: close, free, then ASME B18.2.8 close, normal and loose where it lists the size. */
const CLEAR: Record<string, number[]> = {
  '#1': [0.076, 0.081, 0.081, 0.089, 0.104], '#2': [0.089, 0.096, 0.094, 0.102, 0.116], '#3': [0.104, 0.11, 0.106, 0.116, 0.128], '#4': [0.116, 0.1285, 0.12, 0.128, 0.144],
  '#5': [0.1285, 0.136, 0.141, 0.156, 0.172], '#6': [0.144, 0.1495, 0.154, 0.17, 0.185], '#8': [0.1695, 0.177, 0.18, 0.194, 0.213], '#10': [0.196, 0.201, 0.206, 0.221, 0.238],
  '#12': [0.221, 0.228], '1/4': [0.257, 0.266, 0.266, 0.281, 0.297], '5/16': [0.323, 0.332, 0.328, 0.344, 0.359], '3/8': [0.386, 0.397, 0.391, 0.406, 0.422],
  '7/16': [0.4531, 0.4687, 0.453, 0.469, 0.484], '1/2': [0.5156, 0.5312, 0.531, 0.562, 0.609], '9/16': [0.5781, 0.5938], '5/8': [0.6406, 0.6562, 0.656, 0.688, 0.734],
  '11/16': [0.7031, 0.7188], '3/4': [0.7656, 0.7812, 0.781, 0.812, 0.906], '13/16': [0.8281, 0.8438], '7/8': [0.8906, 0.9062, 0.906, 0.938, 1.031], '15/16': [0.9531, 0.9688],
  '1': [1.0156, 1.0313, 1.031, 1.094, 1.156], '1 1/8': [1.1406, 1.1562, 1.156, 1.219, 1.312], '1 1/4': [1.2656, 1.2812, 1.281, 1.344, 1.438],
  '1 3/8': [1.3906, 1.4062, 1.438, 1.5, 1.609], '1 1/2': [1.5156, 1.5312, 1.562, 1.625, 1.734],
};
const FITS: Option[] = [{ id: 'close', label: 'Close' }, { id: 'free', label: 'Free' }, { id: 'aclose', label: 'Close (ASME)' }, { id: 'anormal', label: 'Normal (ASME)' }, { id: 'aloose', label: 'Loose (ASME)' }];
const isPipe = (v: Values) => v.standard === 'inch' && v.tap === 'tapered';
const tapsOf = (v: Values) => (isPipe(v) ? PIPE : INCH);
const boltsFor = (v: Values): Option[] => (v.standard === 'inch' ? Object.keys(v.type === 'clearance' ? CLEAR : tapsOf(v)).map((id) => ({ id, label: id })) : BOLTS);
const fitsFor = (v: Values): Option[] => (v.standard === 'inch' ? FITS.slice(0, CLEAR[v.bolt]?.length ?? 2) : [{ id: 'close', label: 'Close' }, { id: 'normal', label: 'Normal' }, { id: 'loose', label: 'Loose' }]);
const pitchesFor = (v: Values): Option[] =>
  v.standard === 'inch'
    ? (tapsOf(v)[v.bolt]?.tpi ?? []).map((n, i) => ({ id: String(n), label: `${n} tpi${isPipe(v) ? '' : i ? ' (UNF)' : ' (UNC)'}` }))
    : (METRIC[v.bolt] ?? METRIC.M5).pitch.map((p, i) => ({ id: String(p), label: `${p.toFixed(2)} mm (${i ? 'Fine' : 'Coarse'})` }));
const classesFor = (v: Values): Option[] =>
  (v.standard === 'inch' ? (/^#/.test(v.bolt) ? ['2B', '3B'] : ['1B', '2B', '3B']) : Number(v.bolt.slice(1)) < 3 ? ['4H', '5G', '5H', '6G', '6H'] : ['4H', '5G', '5H', '6G', '6H', '7G', '7H']).map((id) => ({ id, label: id }));
const tapDrill = (v: Values) => {
  const t = tapsOf(v)[v.bolt];
  return t ? t.drill[Math.max(0, t.tpi.indexOf(Number(v.pitch)))] : 0;
};
const threadName = (v: Values, digits = 0) => (v.standard === 'inch' ? inchThread(v) : `${v.bolt}x${digits ? Number(v.pitch).toFixed(digits) : Number(v.pitch)}`);
const inchThread = (v: Values) => `${String(v.bolt).replace(' ', '-')}-${v.pitch} ${isPipe(v) ? 'NPT' : INCH[v.bolt]?.tpi[0] === Number(v.pitch) ? 'UNC' : 'UNF'}`;
/** The diameter that follows from the chosen kind and size of hole. */
export function holeSize(v: Values, changed: string): Values {
  if (changed === 'standard') {
    const inch = v.standard === 'inch';
    const fresh = { ...v, size: inch ? '1/4' : '5', bolt: inch ? '1/4' : 'M5', pitch: inch ? '20' : '0.8', fit: 'close', cls: inch ? '2B' : '6H', tap: 'straight' };
    return { size: fresh.size, bolt: fresh.bolt, pitch: fresh.pitch, fit: fresh.fit, cls: fresh.cls, tap: fresh.tap, ...holeSize(fresh, 'type') };
  }
  if (v.type === 'drilled') return { dia: v.standard === 'inch' ? `${round(fraction(String(v.size)), 5)} in` : `${v.size} mm` };
  if (v.standard === 'inch') {
    const list = v.type === 'clearance' ? CLEAR : tapsOf(v);
    const now: Values = { ...v, bolt: list[v.bolt] ? v.bolt : '1/4' };
    if (v.type === 'clearance') {
      const at = Math.max(0, fitsFor(now).findIndex((f) => f.id === v.fit));
      return { bolt: now.bolt, fit: FITS[at].id, dia: `${CLEAR[now.bolt][at]} in` };
    }
    const tpi = tapsOf(v)[now.bolt].tpi;
    now.pitch = String(tpi.includes(Number(v.pitch)) ? v.pitch : tpi[0]);
    const kinds = classesFor(now).map((k) => k.id);
    return { bolt: now.bolt, pitch: now.pitch, cls: kinds.includes(v.cls) ? v.cls : '2B', dia: `${round(tapDrill(now) / 25.4, 5)} in` };
  }
  const m = METRIC[v.bolt] ?? METRIC.M5;
  if (v.type === 'clearance') return { dia: `${m.hole[['close', 'normal', 'loose'].indexOf(v.fit)] ?? m.hole[0]} mm` };
  const pitch = m.pitch.includes(Number(v.pitch)) ? Number(v.pitch) : m.pitch[0];
  return { pitch: String(pitch), ...(classesFor(v).some((k) => k.id === v.cls) ? {} : { cls: '6H' }), dia: `${m.drill[m.pitch.indexOf(pitch)]} mm` };
}

/** Boxes that must hold something before the feature means anything. */
export function requiredBoxes(fields: Field[], v: Values): Array<Extract<Field, { t: 'box' }>> {
  return fields.flatMap((f) => {
    if (f.t === 'box') return f.optional || f.key === 'scope' ? [] : [f];
    if (f.t === 'group' || (f.t === 'check' && f.kids && v[f.key])) return requiredBoxes(f.kids!, v);
    return [];
  });
}
export function allFields(fields: Field[], v: Values): Field[] {
  return fields.flatMap((f) => (f.t === 'group' || (f.t === 'check' && f.kids && v[f.key]) ? [f, ...allFields(f.kids!, v)] : [f]));
}
