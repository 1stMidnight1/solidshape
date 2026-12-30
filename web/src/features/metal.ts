import type { Accept, BodySnapshot, DialogKind, EdgeInfo, SelectionItem, Vec3 } from '../types';
import { corners } from '../mesh';
import { splitTopLevel } from '../viewer/bodyModel';
import { sketchFrame, frameNormal } from '../viewer/sketchGeom';
import { amountRef, approx, centroidOf, detailOf, direction, nextPart, profile, signed, type Build, type Ctx, type Sels, type FeatureDef, type Field, type Step, type Values } from './common';
import { SIZES } from './frameSizes';
import { curvesOf, flat, nextSurface, sketchesOf, WAY } from './more';
import { add, bodyOf, cross, dot, edgesOf, facesBeside, normalAt, rayHit, size, sub, unit } from './shape';
import { tracesOf } from './trace';

/** Frames and sheet metal. */

const LINES: Accept = { kinds: ['sketchCurve', 'edge'] };
const modify = (command: string, params: Record<string, any>, more: Partial<Build> = {}): Build => ({ command, params, op: 'modify', consumes: [], ...more });
const onePart = (list: SelectionItem[]) => list.every((x) => x.body === list[0].body);
const face = (f: SelectionItem) => ({ face: f.point, body: f.body, index: f.index });

/* ---------------------------------------------------------------- frames */

const FAMILIES = [
  { id: 'SHS', label: 'Square tube' },
  { id: 'RHS', label: 'Rectangular tube' },
  { id: 'CHS', label: 'Round tube' },
  { id: 'RSA', label: 'Angle' },
  { id: 'PFC', label: 'Channel' },
  { id: 'RSC', label: 'Tapered channel' },
  { id: 'rect_tube', label: 'Rectangular tube, own size' },
  { id: 'round_tube', label: 'Round tube, own size' },
  { id: 'bar', label: 'Flat bar' },
  { id: 'round_bar', label: 'Round bar' },
  { id: 'i_beam', label: 'I-beam' },
];
const DIMS: Record<string, [string, string, string][]> = {
  rect_tube: [['width', 'Width', '40 mm'], ['height', 'Height', '40 mm'], ['wall', 'Wall thickness', '3 mm']],
  round_tube: [['diameter', 'Diameter', '42.4 mm'], ['wall', 'Wall thickness', '3.2 mm']],
  bar: [['width', 'Width', '40 mm'], ['height', 'Height', '10 mm']],
  round_bar: [['diameter', 'Diameter', '20 mm']],
  i_beam: [['height', 'Height', '100 mm'], ['width', 'Width', '50 mm'], ['web', 'Web thickness', '4.5 mm'], ['flange', 'Flange thickness', '7 mm']],
};
const dimKey = (family: string, k: string) => `${family}.${k}`;
const DIM_DEFAULTS = Object.fromEntries(Object.entries(DIMS).flatMap(([f, list]) => list.map(([k, , v]) => [dimKey(f, k), v])));

/** What a frame is made of, in words. */
export function profileName(v: Values): string {
  const label = FAMILIES.find((f) => f.id === v.family)?.label.replace(', own size', '') ?? v.family;
  return `${label} ${SIZES[v.family] ? String(v.size).replace(/x/g, ' x ') : (DIMS[v.family] ?? []).map(([k]) => v[dimKey(v.family, k)]).join(' x ')}`;
}

/* ---------------------------------------------------------------- sheet metal */

/** The wall of the flange that lines up with the edge. The ids are the engine's: which corner of the bend sits there. */
const ALIGN = [
  { id: 'material_outside', label: 'Inner' },
  { id: 'inside', label: 'Outer' },
  { id: 'centre', label: 'Middle' },
  { id: 'outside', label: 'Hold line' },
];
const BEND_AT = [
  { id: 'centerline', label: 'Bend line' },
  { id: 'start', label: 'Hold line' },
  { id: 'end', label: 'Hold other line' },
  { id: 'mould', label: 'Outer' },
  { id: 'inner', label: 'Inner' },
  { id: 'middle', label: 'Middle' },
];
const radiusFields = (v: Values): Field[] => [
  { t: 'check', key: 'modelRadius', label: 'Use model bend radius' },
  ...(v.modelRadius ? [] : [{ t: 'num', key: 'radius', label: 'Bend radius', unit: 'mm' } as Field]),
];
const bendRadius = (v: Values) => (v.modelRadius ? {} : { radius: v.radius });
const angleFields = (v: Values, flip?: string): Field[] => [
  { t: 'select', key: 'angleType', options: [{ id: 'angle', label: 'Bend angle' }, { id: 'geometry', label: 'Align to geometry' }, { id: 'direction', label: 'Angle from direction' }] },
  ...(v.angleType === 'geometry' ? [{ t: 'box', key: 'parallel', label: 'Parallel to', accept: WAY, max: 1 } as Field] : []),
  ...(v.angleType === 'direction' ? [{ t: 'box', key: 'fromDir', label: 'Direction', accept: WAY, max: 1 } as Field] : []),
  ...(v.angleType === 'geometry' ? [] : [{ t: 'num', key: 'angle', label: v.angleType === 'direction' ? 'Angle' : 'Bend angle', unit: 'deg', flip } as Field]),
];
/** A sheet where it bends: along the part that turns, up to the side it turns to, and how thick it is. */
interface Fold {
  out: Vec3;
  up: Vec3;
  thick: number;
}
/** The angle a bend is asked to have: as typed, or worked out from something it has to be parallel to. */
function bendAngle(v: Values, s: Sels, c: Ctx, f: Fold | null): string | number | null {
  if (v.angleType === 'angle' || !v.angleType) return v.angle;
  const to = v.angleType === 'geometry' ? s.parallel?.[0] : s.fromDir?.[0];
  if (!to || !f) return null;
  const wall = v.angleType === 'geometry' && (to.kind === 'face' || to.kind === 'plane') ? flat(c, to)?.normal : null;
  const d = wall ? null : direction(to, c);
  if (!wall && !d) return null;
  const a = wall ? Math.atan2(-dot(f.out, wall), dot(f.up, wall)) : Math.atan2(dot(d!, f.up), dot(d!, f.out));
  const deg = (((((a * 180) / Math.PI + (v.angleType === 'direction' ? approx(v.angle, c, 0) : 0)) % 180) + 180) % 180);
  return deg < 0.05 || deg > 179.95 ? -1 : Number(deg.toFixed(6));
}
const NO_BEND = 'That runs along the sheet, so there is nothing to bend.';
const asAngle = (a: string | number) => (typeof a === 'number' ? `${a} deg` : a);
/** The bend radius that applies: the dialog's own, or the one of the sheet metal model. */
function radiusOf(v: Values, c: Ctx, body: string | undefined): number {
  if (!v.modelRadius) return approx(v.radius, c, 0);
  const names = (bodyOf(c, body)?.faces || []).map((f) => String(f.name)).join(' ');
  const model = c.state.timeline.find((t) => t.ui?.kind === 'sheetMetal' && new RegExp(`F${t.id}\\b`).test(names)) ?? c.state.timeline.find((t) => t.ui?.kind === 'sheetMetal');
  return approx((model?.ui?.values as Values | undefined)?.radius, c, 2.75);
}
/** The sheet next to an edge that gets a flange. */
function flangeAt(v: Values, c: Ctx, e: SelectionItem): (Fold & { corner: Vec3 }) | null {
  const b = bodyOf(c, e.body);
  const info = b?.edges.find((x) => x.index === e.index);
  const two = b && info ? facesBeside(b, info) : [];
  if (!b || two.length !== 2 || !e.point) return null;
  // The narrow face is the side of the sheet.
  const [side, big] = (two[0].area ?? 0) < (two[1].area ?? 0) ? two : [two[1], two[0]];
  const [out, n] = [normalAt(b, side, e.point), normalAt(b, big, e.point)];
  const under = rayHit(b, add(add(e.point, out, -1e-2), n, -1e-3), n.map((x) => -x) as Vec3);
  if (!under) return null;
  const thick = Math.abs(dot(sub(under, e.point), n));
  // Bent towards the picked side, the outer wall starts at the far side of the sheet.
  return v.flip ? { out, up: n.map((x) => -x) as Vec3, thick, corner: e.point } : { out, up: n, thick, corner: add(e.point, n, -thick) };
}
/** The sheet at a bend line. The moving part lies left of the line, or right of it, as seen on the sheet's top. */
function foldAt(v: Values, s: Sels, c: Ctx): (Fold & { ends: [Vec3, Vec3]; top: Vec3 }) | null {
  const [l, f] = [s.line?.[0], s.face?.[0]];
  const b = bodyOf(c, f?.body);
  if (!l?.ends || !f?.normal || !b) return null;
  const n = unit(f.normal);
  const top = (/bottom/.test(String(f.ref)) ? n.map((x) => -x) : n) as Vec3;
  const left = cross(top, unit(sub(l.ends[1], l.ends[0])));
  const middle = l.ends[0].map((x, i) => (x + l.ends![1][i]) / 2) as Vec3;
  const on = add(middle, n, dot(sub(f.point!, middle), n) - 1e-3);
  const under = rayHit(b, on, n.map((x) => -x) as Vec3);
  return { ends: l.ends, top, out: left.map((x) => (v.other ? x : -x)) as Vec3, up: top.map((x) => (v.flip ? -x : x)) as Vec3, thick: under ? size(sub(under, on)) + 1e-3 : 1 };
}
const LINE_BOX: Field = { t: 'box', key: 'line', label: 'Bend line', accept: { kinds: ['sketchCurve'], straight: true, flat: true }, max: 1 };
/** Which side of a bend line stays put: the one that was picked on the face. */
const lineOf = (s: SelectionItem) => ({ sketch: s.sketch, curve: s.ref });
const UP_TO: Accept = { kinds: ['face', 'plane', 'vertex', 'sketchPoint', 'origin'] };
/** How far from a point along a direction something lies. */
function reachTo(c: Ctx, from: Vec3, way: Vec3, to: SelectionItem): number | null {
  const f = to.kind === 'face' || to.kind === 'plane' ? flat(c, to) : null;
  if (!f) return dot(sub(to.point ?? [0, 0, 0], from), way);
  const lean = dot(way, f.normal);
  return Math.abs(lean) < 1e-6 ? null : dot(sub(f.origin, from), f.normal) / lean;
}

/** The outline points of a face. */
const pointsOf = (b: BodySnapshot, index: number | undefined): Vec3[] => (index === undefined ? [] : corners(b, index).flat());
const span = (pts: Vec3[], d: Vec3): [number, number] => pts.reduce<[number, number]>(([lo, hi], p) => [Math.min(lo, dot(p, d)), Math.max(hi, dot(p, d))], [Infinity, -Infinity]);
/** A block in the corner between two faces: as long along each as asked, and as thick as asked along the joint. */
function blockGusset(v: Values, faces: SelectionItem[], c: Ctx): Build | string | null {
  const [f, g] = faces;
  const [a, b] = [bodyOf(c, f.body), bodyOf(c, g.body)];
  if (!a || !b || !f.normal || !g.normal) return null;
  const [m, n] = [unit(f.normal), unit(g.normal)];
  const k = dot(m, n);
  if (Math.abs(k) > 0.999) return 'The faces must lean against each other.';
  const joint = unit(cross(m, n));
  // From the joint outwards, along each face.
  const [u, w] = [unit(add(n, m, -k)), unit(add(m, n, -k))];
  const [pa, pb] = [span(pointsOf(a, f.index), joint), span(pointsOf(b, g.index), joint)];
  const [lo, hi] = [Math.max(pa[0], pb[0]), Math.min(pa[1], pb[1])];
  if (hi - lo < 1e-6) return 'The faces do not meet beside each other.';
  const [da, db] = [dot(f.point!, m), dot(g.point!, n)];
  const [ka, kb] = [(da - k * db) / (1 - k * k), (db - k * da) / (1 - k * k)];
  const t = approx(v.thick, c, 25);
  const at = (lo + hi) / 2 + approx(v.offset, c, 0) + (v.place === 'positive' ? 0 : -t / 2) - (v.place === 'positive' && v.flip ? t : 0);
  const origin = [0, 1, 2].map((i) => m[i] * ka + n[i] * kb + joint[i] * at) as Vec3;
  const y = cross(joint, u);
  const l = approx(v.length, c, 25);
  const [x1, y1] = [dot(w, u) * l, dot(w, y) * l];
  return {
    before: [{ command: 'sketch.create', params: { plane: { origin, x_dir: u, y_dir: y } }, draw: [{ command: 'sketch.line', params: { points: [[0, 0], [l, 0], [l + x1, y1], [x1, y1], [0, 0]] } }] }],
    command: 'solid.extrude',
    params: { sketch: '@0', distance: v.thick, operation: 'new_body', ...(c.editing ? {} : { body_name: nextPart(c) }) },
    op: 'new', flip: 'flip', consumes: [],
  };
}
/** End caps that are not the outline of the profile: a rectangle or circle round it, or a plug inside it. */
function shapedCaps(v: Values, faces: SelectionItem[], c: Ctx): Build | string | null {
  const steps: Step[] = [];
  const inset = approx(v.offset, c, 0);
  for (const f of faces) {
    const b = bodyOf(c, f.body);
    if (!b || !f.normal) return null;
    const n = unit(f.normal);
    const name = b.faces.find((x) => x.name === f.ref || x.index === f.index)?.name;
    const rim = edgesOf(b, name);
    if (v.shape === 'internal') {
      const loops = loopsOf(rim);
      if (loops.length < 2) return 'An internal cap needs a hollow profile.';
      // The outline is the loop that reaches furthest.
      const far = (l: typeof rim) => Math.max(...l.map((e) => (e.mid ? size(sub(e.mid, f.point!)) + (e.length ?? 0) : 0)));
      const inner = loops.sort((p, q) => far(q) - far(p)).slice(1);
      for (const l of inner) {
        const tmp = nextSurface(c, steps.length);
        steps.push(
          { command: 'surface.patch', params: { body: b.name, edges: l.map((e) => e.mid), body_name: tmp } },
          ...(inset ? [{ command: 'solid.move', params: { bodies: [tmp], translate: n.map((x) => -x * inset) } }] : []),
          { command: 'surface.thicken', params: { bodies: [tmp], thickness: signed(v.thick, true), operation: 'new_body', body_name: `${b.name} End Cap` } },
          { command: 'solid.remove', params: { bodies: [tmp] } }
        );
      }
      continue;
    }
    const pts = pointsOf(b, f.index);
    const long = rim.filter((e) => e.start && e.end && e.length && Math.abs(size(sub(e.end, e.start)) - e.length) < 1e-6).sort((p, q) => q.length! - p.length!)[0];
    const x = long ? unit(sub(long.end!, long.start!)) : unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
    const y = cross(n, x);
    const [sx, sy] = [span(pts, x), span(pts, y)];
    const [mx, my] = [(sx[0] + sx[1]) / 2, (sy[0] + sy[1]) / 2];
    const origin = add(add(n.map((q) => q * dot(f.point!, n)) as Vec3, x, mx), y, my);
    const [hx, hy] = [(sx[1] - sx[0]) / 2 - inset, (sy[1] - sy[0]) / 2 - inset];
    const r = Math.max(...pts.map((p) => size(sub(p, origin)))) - inset;
    if (Math.min(hx, hy, r) <= 0) return 'The offset leaves nothing of the cap.';
    steps.push(
      {
        command: 'sketch.create', params: { plane: { origin, x_dir: x, y_dir: y } },
        draw: [v.shape === 'circle' ? { command: 'sketch.circle.center', params: { center: [0, 0], radius: r } } : { command: 'sketch.rectangle.two_point', params: { p0: [-hx, -hy], p1: [hx, hy] } }],
      },
      { command: 'solid.extrude', params: { sketch: `@${steps.length}`, distance: v.thick, operation: 'new_body', body_name: `${b.name} End Cap` } }
    );
  }
  return { before: steps.slice(0, -1), ...steps[steps.length - 1], op: 'modify', consumes: [] };
}
/** Edges sorted into the loops they make. */
function loopsOf(edges: EdgeInfo[]): EdgeInfo[][] {
  const loops: EdgeInfo[][] = [];
  for (const e of edges) {
    const own = loops.filter((l) => l.some((o) => [o.start, o.end].some((p) => p && [e.start, e.end].some((q) => q && size(sub(p, q)) < 1e-3))));
    for (const l of own) loops.splice(loops.indexOf(l), 1);
    loops.push([...own.flat(), e]);
  }
  return loops;
}

/** The name the engine knows a flange by: the edge between its bend and its wall. */
function wallName(c: Ctx, s: SelectionItem): string | null {
  const b = bodyOf(c, s.body);
  const names = s.kind === 'edge' ? splitTopLevel(b?.edges.find((e) => e.index === s.index)?.name ?? '') : [s.ref ?? ''];
  for (const n of names) {
    const [, id, rim] = n.match(/^F(\d+):(?:bottom|top|far|end\d|past\d|bend\.\w+):(.+?)(?:~\d+)?$/) ?? [];
    const at = rim && b?.edges.find((e) => {
      const two = splitTopLevel(e.name);
      return two.length === 2 && two.includes(`F${id}:bend.inner:${rim}`) && two.some((x) => x === `F${id}:top:${rim}` || x === `F${id}:bottom:${rim}`);
    });
    if (at) return at.name;
  }
  return null;
}

export const METAL_FEATURES: Partial<Record<DialogKind, FeatureDef>> = {
  decal: {
    title: 'Decal',
    icon: 'decal',
    defaults: { file: null, angle: '0 deg', u: '0 mm', v: '0 mm', aspect: true, by: 'width', width: '25 mm', height: '25 mm' },
    fields: (v) => [
      { t: 'file', key: 'file', label: 'Choose a picture…', types: 'image/png,image/jpeg,image/svg+xml' },
      { t: 'box', key: 'face', label: 'Face', accept: { kinds: ['face'], planar: true }, max: 1 },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      { t: 'num', key: 'u', label: 'U shift', unit: 'mm' },
      { t: 'num', key: 'v', label: 'V shift', unit: 'mm' },
      { t: 'check', key: 'aspect', label: 'Maintain aspect ratio' },
      ...((v.aspect
        ? [
            { t: 'select', key: 'by', options: [{ id: 'width', label: 'Width' }, { id: 'height', label: 'Height' }] },
            { t: 'num', key: 'width', label: v.by === 'width' ? 'Width' : 'Height', unit: 'mm' },
          ]
        : [
            { t: 'num', key: 'width', label: 'Width', unit: 'mm' },
            { t: 'num', key: 'height', label: 'Height', unit: 'mm' },
          ]) as Field[]),
    ],
    build: (v, s, c) => {
      const f = s.face?.[0];
      if (!f?.point || !f.normal) return null;
      if (!v.file) return 'Choose a picture.';
      const n = unit(f.normal);
      const x = Math.abs(n[2]) > 0.999 ? ([1, 0, 0] as Vec3) : unit(cross([0, 0, 1], n));
      const middle = centroidOf(f, c) ?? f.point;
      const at = add(add(middle, x, approx(v.u, c, 0)), cross(n, x), approx(v.v, c, 0));
      const size = approx(v.width, c, 25);
      return modify('canvas.decal', { path: v.file.path, face: at, width: v.by === 'width' || !v.aspect ? size : size / (v.file.ratio || 1), ...(v.aspect ? {} : { height: approx(v.height, c, 25) }), angle: approx(v.angle, c, 0) });
    },
  },

  frame: {
    title: 'Frame',
    icon: 'frame',
    defaults: { family: 'SHS', size: '40x40x3.2', corner: 'mitre', overrides: false, cornerType: 'butt', cornerFlip: false, angle: '0 deg', flip: false, tangent: true, fit: false, anchor: 'center', ...DIM_DEFAULTS },
    adapt: (v) => (SIZES[v.family] && !SIZES[v.family].includes(v.size) ? { size: SIZES[v.family][0] } : {}),
    fields: (v) => [
      { t: 'select', key: 'family', label: 'Profile', stack: true, options: FAMILIES },
      ...(SIZES[v.family]
        ? [{ t: 'select', key: 'size', label: 'Size', options: SIZES[v.family].map((id) => ({ id, label: id.replace(/x/g, ' x ') })) } as Field]
        : (DIMS[v.family] || []).map(([k, label]) => ({ t: 'num', key: dimKey(v.family, k), label, unit: 'mm' } as Field))),
      { t: 'box', key: 'lines', label: 'Selections', accept: LINES, whole: true },
      { t: 'check', key: 'tangent', label: 'Merge tangent segments' },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      {
        t: 'select', key: 'anchor', label: 'Profile point on the line', stack: true,
        options: [['center', 'Center'], ['centroid', 'Centroid'], ['top_left', 'Top left'], ['top', 'Top'], ['top_right', 'Top right'], ['left', 'Left'], ['right', 'Right'], ['bottom_left', 'Bottom left'], ['bottom', 'Bottom'], ['bottom_right', 'Bottom right']].map(([id, label]) => ({ id, label })),
      },
      { t: 'select', key: 'corner', label: 'Default corner type', stack: true, flip: v.corner === 'butt' || v.corner === 'coped' ? 'flip' : undefined, options: [{ id: 'mitre', label: 'Miter' }, { id: 'butt', label: 'Butt' }, { id: 'coped', label: 'Coped butt' }, { id: 'none', label: 'None' }] },
      {
        t: 'check', key: 'overrides', label: 'Corner overrides', expand: true,
        kids: [
          { t: 'box', key: 'corners', label: 'Corners', accept: { kinds: ['sketchPoint'] } },
          { t: 'select', key: 'cornerType', label: 'Corner type', stack: true, options: [{ id: 'mitre', label: 'Miter' }, { id: 'butt', label: 'Butt' }, { id: 'none', label: 'None' }], flip: v.cornerType === 'butt' ? 'cornerFlip' : undefined },
        ],
      },
      { t: 'check', key: 'fit', label: 'Limit frame ends' },
    ],
    build: (v, s, c) => {
      const list = s.lines || [];
      if (!list.length) return null;
      const sketches = sketchesOf(list);
      if (sketches.length > 1) return 'The lines of one frame must come from the same sketch. Add another frame for the rest.';
      const params: Record<string, any> = {
        profile: SIZES[v.family] ? { size: `${v.family} ${v.size}` } : { kind: v.family, ...Object.fromEntries(DIMS[v.family].map(([k]) => [k, v[dimKey(v.family, k)]])) },
        anchor: v.anchor,
        angle: v.angle,
      };
      const drawn = list.filter((x) => x.kind !== 'edge');
      let bent = false;
      if (drawn.length) {
        const ids = drawn.flatMap((x) => curvesOf(c, x));
        const traces = drawn.flatMap((x) => tracesOf(c, x));
        bent = traces.some((t) => t.kind !== 'line');
        if (traces.some((t) => t.kind === 'free')) return 'Frames follow lines and arcs only.';
        if (traces.some((t) => t.closed)) return 'Frames cannot follow a full circle. Use arcs instead.';
        Object.assign(params, { sketch: sketches[0], lines: ids });
      }
      if (v.overrides && s.corners?.length && !bent) {
        const traces = drawn.flatMap((x) => tracesOf(c, x));
        const corners = s.corners.map((p) => ({
          members: [...new Set(traces.filter((t) => [t.pts[0], t.pts[t.pts.length - 1]].some((q) => size(sub(q, p.point!)) < 1e-3)).map((t) => t.ref!.curve))],
          kind: v.cornerType,
        }));
        if (corners.some((k) => k.members.length < 2)) return 'Pick points where two lines of the frame meet.';
        params.corners = corners.map((k) => (v.cornerFlip && k.kind === 'butt' ? { ...k, members: [k.members[1], k.members[0], ...k.members.slice(2)] } : k));
      }
      const edges = list.filter((x) => x.kind === 'edge');
      if (edges.length) {
        if (bent) return 'Edges and arcs need a frame each.';
        if (edges.some((e) => !e.ends)) return 'Frames follow straight edges only.';
        params.pairs = edges.map((e) => ({ a: { vertex: e.ends![0] }, b: { vertex: e.ends![1] } }));
      }
      if (bent) {
        if (!v.tangent) return 'Arcs need Merge tangent segments.';
        Object.assign(params, { continuous: true, corner: 'none' });
      } else Object.assign(params, { corner: v.corner === 'coped' ? 'butt' : v.corner, ...(v.corner === 'coped' ? { coped: true } : {}), ...(v.flip && v.corner !== 'mitre' ? { flip: true } : {}), ...(v.fit ? { fit_ends: true } : {}) });
      return { command: 'frame.member', params, op: 'new', flip: 'flip', consumes: sketches };
    },
  },

  frameTrim: {
    title: 'Frame trim',
    icon: 'frameTrim',
    defaults: { gap: '0 mm' },
    fields: () => [
      { t: 'box', key: 'members', label: 'Frames to trim', accept: { kinds: ['body'] } },
      { t: 'box', key: 'to', label: 'Trim to', accept: { kinds: ['body', 'face', 'plane'] } },
      { t: 'num', key: 'gap', label: 'Gap', unit: 'mm' },
    ],
    build: (v, s, c) => {
      if (!s.members?.length || !s.to?.length) return null;
      const frames = new Set(c.state.timeline.filter((t) => t.ui?.kind === 'frame').map((t) => t.id));
      const own = (name: string | undefined) => bodyOf(c, name)?.faces.some((f) => frames.has(Number(String(f.name).match(/^F(\d+)/)?.[1])));
      if (s.members.some((m) => !own(m.body))) return 'Pick frame members to trim.';
      const to = s.to.map((t) => (t.kind === 'body' ? (own(t.body) ? { member: t.body } : { body: t.body }) : t.kind === 'plane' ? { plane: ({ Top: 'XY', Front: 'XZ', Right: 'YZ' } as Record<string, string>)[t.id] ?? t.id } : { plane: { face: t.point } }));
      return modify('frame.trim', { members: s.members.map((m) => m.body), to, ...(approx(v.gap, c, 0) ? { gap: v.gap } : {}) });
    },
  },

  gusset: {
    title: 'Gusset',
    icon: 'gusset',
    defaults: { shape: 'triangle', length: '25 mm', thick: '25 mm', place: 'center', offset: '0 mm', flip: false },
    fields: (v) => [
      { t: 'box', key: 'faces', label: 'Two faces that meet at the edge', accept: { kinds: ['face'], planar: true }, max: 2 },
      { t: 'select', key: 'shape', options: [{ id: 'triangle', label: 'Triangle' }, { id: 'rectangle', label: 'Rectangle' }] },
      { t: 'num', key: 'length', label: 'Length', unit: 'mm' },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm' },
      { t: 'select', key: 'place', options: [{ id: 'center', label: 'Centered' }, { id: 'positive', label: 'Aligned' }], flip: v.place === 'positive' ? 'flip' : undefined },
      { t: 'num', key: 'offset', label: 'Offset', unit: 'mm' },
    ],
    build: (v, s, c) =>
      s.faces?.length === 2 && v.shape === 'rectangle'
        ? blockGusset(v, s.faces, c)
        : s.faces?.length === 2
        ? { command: 'frame.gusset', params: { supports: s.faces.map(face), leg1: v.length, leg2: v.length, thickness: v.thick, offset: v.offset, placement: v.place === 'positive' && v.flip ? 'negative' : v.place }, op: 'new', flip: 'flip', consumes: [] }
        : s.faces?.length
        ? 'Pick the second face.'
        : null,
  },

  endCap: {
    title: 'End cap',
    icon: 'endCap',
    defaults: { shape: 'match', thick: '5 mm', offset: '0 mm', inward: false },
    fields: (v) => [
      { t: 'box', key: 'faces', label: 'Faces', accept: { kinds: ['face'], planar: true } },
      { t: 'select', key: 'shape', options: [{ id: 'match', label: 'Match profile' }, { id: 'rect', label: 'Rectangle' }, { id: 'circle', label: 'Circle' }, { id: 'internal', label: 'Internal' }] },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm', flip: v.shape === 'match' ? 'inward' : undefined },
      { t: 'num', key: 'offset', label: 'Offset', unit: 'mm' },
    ],
    build: (v, s, c) => (s.faces?.length && v.shape !== 'match' ? shapedCaps(v, s.faces, c) : s.faces?.length ? { command: 'frame.end_cap', params: { faces: s.faces.map(face), thickness: v.thick, offset: v.offset, direction: v.inward ? 'inward' : 'outward' }, op: 'new', flip: 'inward', consumes: [] } : null),
  },

  sheetMetal: {
    title: 'Sheet metal model',
    icon: 'sheetMetal',
    defaults: { type: 'convert', thick: '1.5 mm', radius: '2.75 mm', k: '0.44', gap: '1 mm', flip: false, keep: false, end: 'blind', depth: '25 mm', symmetric: false, side: 'side1', corner: 'round', cornerSize: '5 mm', bend: 'rectangular' },
    adapt: (v, _s, c) => {
      if (v.rule) return {};
      // One of its own: under a name that is in use the sizes of that other model would change.
      const taken = c.state.timeline.map((t) => t.ui?.kind === 'sheetMetal' && t.ui.values.rule);
      let n = 1;
      while (taken.includes(`Sheet metal ${n}`)) n++;
      return { rule: `Sheet metal ${n}` };
    },
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'convert', label: 'Convert' }, { id: 'extrude', label: 'Extrude' }, { id: 'thicken', label: 'Thicken' }] },
      ...((v.type === 'convert'
        ? [
            { t: 'box', key: 'seeds', label: 'Parts and surfaces to convert', accept: { kinds: ['body'] }, max: 1 },
            { t: 'box', key: 'skip', label: 'Faces to exclude', accept: { kinds: ['face'] }, optional: true },
            { t: 'box', key: 'bends', label: 'Edges or cylinders to bend', accept: { kinds: ['edge', 'face'] }, optional: true },
            { t: 'check', key: 'keep', label: 'Keep input parts' },
          ]
        : v.type === 'extrude'
        ? [
            { t: 'box', key: 'curves', label: 'Sketch curves to extrude', accept: { kinds: ['sketchCurve'], flat: true }, whole: true },
            { t: 'select', key: 'end', options: [{ id: 'blind', label: 'Blind' }, { id: 'next', label: 'Up to next' }, { id: 'face', label: 'Up to face' }, { id: 'part', label: 'Up to part' }, { id: 'vertex', label: 'Up to vertex' }], flip: v.end === 'blind' ? undefined : 'reverse' },
            ...(v.end === 'blind' ? [{ t: 'num', key: 'depth', label: 'Depth', unit: 'mm', flip: 'reverse' }, { t: 'check', key: 'symmetric', label: 'Symmetric' }] : []),
            ...(v.end === 'face' || v.end === 'part' || v.end === 'vertex' ? [{ t: 'box', key: 'to', label: `Up to ${v.end}`, accept: v.end === 'face' ? { kinds: ['face', 'plane'] } : v.end === 'part' ? { kinds: ['body'] } : { kinds: ['vertex', 'sketchPoint', 'origin'] }, max: 1 }] : []),
          ]
        : [{ t: 'box', key: 'profiles', label: 'Sketch regions to thicken', accept: { kinds: ['region'] }, whole: true }]) as Field[]),
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm', flip: 'flip' },
      { t: 'num', key: 'radius', label: 'Bend radius', unit: 'mm' },
      { t: 'num', key: 'k', label: 'K Factor', unit: '' },
      { t: 'num', key: 'gap', label: 'Minimal gap', unit: 'mm' },
      {
        t: 'select', key: 'corner', label: 'Corner relief', stack: true,
        options: [{ id: 'rectangular', label: 'Square - Sized' }, { id: 'round', label: 'Round - Sized' }, { id: 'notch', label: 'Simple' }, { id: 'tear', label: 'Closed' }],
      },
      ...(v.corner === 'rectangular' || v.corner === 'round' ? [{ t: 'num', key: 'cornerSize', label: 'Relief size', unit: 'mm' } as Field] : []),
      { t: 'select', key: 'bend', label: 'Bend relief', stack: true, options: [{ id: 'rectangular', label: 'Rectangle' }, { id: 'obround', label: 'Obround' }, { id: 'tear', label: 'Tear' }] },
    ],
    build: (v, s, c) => {
      const rule = v.rule ?? 'Sheet metal 1';
      const setup: Step[] = [
        {
          command: 'sheet.manage_rules',
          params: {
            name: rule, thickness: v.thick, bend_radius: v.radius, k_factor: amountRef(v.k, c), gap: v.gap, corner_relief_shape: v.corner, bend_relief_shape: v.bend, active: true,
            ...(v.corner === 'rectangular' || v.corner === 'round' ? { corner_relief: v.cornerSize } : {}),
          },
        },
      ];
      if (v.type === 'convert') {
        const b = bodyOf(c, s.seeds?.[0]?.body);
        if (!b) return null;
        if (!s.bends?.length) return 'Pick the edges to bend.';
        return {
          setup, command: 'sheet.convert',
          params: { body: b.name, rule, bends: (s.bends || []).map((e) => e.point), ...(s.skip?.length ? { skip: s.skip.map((f) => f.point) } : {}), keep_body: v.keep, direction: v.flip ? 'outside' : 'inside' },
          op: 'modify', flip: 'flip', consumes: [],
        };
      }
      if (v.type === 'extrude') {
        const ids = sketchesOf(s.curves);
        if (!ids.length) return null;
        if (ids.length > 1) return 'All curves must come from the same sketch.';
        const curves = s.curves.flatMap((x) => curvesOf(c, x));
        let depth = v.depth;
        if (v.end !== 'blind') {
          const frame = sketchFrame(detailOf(c, ids[0]));
          const pts = tracesOf(c, s.curves[0])[0]?.pts;
          if (!frame || !pts) return null;
          const way = frameNormal(frame).map((x) => (v.reverse ? -x : x)) as Vec3;
          const from = pts[pts.length >> 1];
          const to = s.to?.[0];
          if (v.end !== 'next' && !to) return null;
          const hits = v.end === 'next' || v.end === 'part' ? c.bodies.filter((b) => (to ? b.name === to.body : b.visible)).map((b) => rayHit(b, from, way)).filter((q): q is Vec3 => Boolean(q)).map((q) => size(sub(q, from))) : [];
          const far = v.end === 'next' || v.end === 'part' ? (hits.length ? Math.min(...hits) : null) : reachTo(c, from, way, to!);
          if (far == null || far <= 1e-6) return 'The sheet does not meet that on its way. Try the other direction.';
          depth = `${Number(far.toFixed(6))} mm`;
        }
        const symmetric = v.symmetric && v.end === 'blind';
        // A symmetric contour takes the distance each way.
        return {
          setup, command: 'sheet.flange',
          params: { type: 'contour', sketch: ids[0], curves, distance: symmetric ? `(${v.depth}) / 2` : depth, symmetric: symmetric || undefined, orientation: v.flip ? 'side2' : 'side1', reverse: v.reverse || undefined, rule },
          op: 'new', flip: 'flip', consumes: ids,
        };
      }
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      if (!p.params.sketch) return 'Pick sketch regions.';
      const { exact_regions, ...picks } = p.params;
      return { setup, command: 'sheet.flange', params: { type: 'base', ...picks, rule, flip: v.flip }, op: 'new', flip: 'flip', consumes: p.consumes };
    },
  },

  flange: {
    title: 'Flange',
    icon: 'flange',
    defaults: { align: 'material_outside', end: 'blind', dist: '25 mm', gap: '0 mm', gapFlip: false, angleType: 'angle', angle: '90 deg', flip: false, miter: true, modelRadius: true, radius: '2.75 mm', partial: false, from: '0 mm', to: '0 mm' },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Edges or side faces to flange', accept: { kinds: ['edge'] } },
      { t: 'select', key: 'align', label: 'Flange alignment', stack: true, options: ALIGN },
      { t: 'select', key: 'end', options: [{ id: 'blind', label: 'Blind' }, { id: 'to', label: 'Up to entity' }, { id: 'offset', label: 'Up to entity with offset' }], flip: v.end === 'blind' ? undefined : 'flip' },
      ...(v.end === 'blind' ? [{ t: 'num', key: 'dist', label: 'Distance', unit: 'mm', flip: 'flip' } as Field] : [{ t: 'box', key: 'to', label: 'Up to entity', accept: UP_TO, max: 1 } as Field]),
      ...(v.end === 'offset' ? [{ t: 'num', key: 'gap', label: 'Offset distance', unit: 'mm', flip: 'gapFlip' } as Field] : []),
      ...angleFields(v),
      ...radiusFields(v),
      { t: 'check', key: 'partial', label: 'Partial flange', kids: [{ t: 'num', key: 'from', label: 'Start offset', unit: 'mm' }, { t: 'num', key: 'to', label: 'End offset', unit: 'mm' }] },
    ],
    build: (v, s, c) => {
      if (!s.edges?.length) return null;
      if (!onePart(s.edges)) return 'Pick edges of one part.';
      const to = s.to?.[0];
      if (v.end !== 'blind' && !to) return null;
      const plain = v.end === 'blind' && (v.angleType === 'angle' || !v.angleType);
      const edges: unknown[] = [];
      let [height, angle, offset] = [v.dist as string, v.angle as string, 0];
      for (const e of s.edges) {
        if (plain && v.align !== 'centre') {
          edges.push(e.point);
          continue;
        }
        const f = flangeAt(v, c, e);
        if (!f) return 'Pick an edge of the sheet.';
        const a = bendAngle(v, s, c, f);
        if (a == null) return null;
        if (a === -1) return NO_BEND;
        const rad = ((typeof a === 'number' ? a : approx(a, c, 90)) * Math.PI) / 180;
        const lean = Math.tan(rad / 2);
        const past = { material_outside: f.thick, centre: f.thick / 2, outside: f.thick + radiusOf(v, c, e.body), middle: (f.thick + radiusOf(v, c, e.body)) / 2 }[v.align as string] ?? 0;
        if (v.align === 'centre') offset = past * lean;
        let own = v.dist;
        if (v.end !== 'blind') {
          const way = add(f.out.map((x) => x * Math.cos(rad)) as Vec3, f.up, Math.sin(rad));
          const far = reachTo(c, add(f.corner, f.out, past * lean), way, to!);
          if (far == null || far <= 0) return 'The flange does not reach that. Try the other direction or another angle.';
          own = v.end === 'offset' ? `${Number(far.toFixed(6))} mm + (${signed(v.gap, !v.gapFlip)})` : `${Number(far.toFixed(6))} mm`;
        }
        [height, angle] = [own, asAngle(a)];
        edges.push({ point: e.point, angle, height });
      }
      return modify('sheet.flange', {
        type: 'edge', body: s.edges[0].body, edges, height, angle, position: v.align === 'centre' ? 'inside' : v.align, ...(offset ? { offset } : {}), flip: v.flip, ...bendRadius(v),
        ...(v.partial ? { start_setback: v.from, end_setback: v.to } : {}),
      }, { flip: 'flip' });
    },
  },

  hem: {
    title: 'Hem',
    icon: 'hem',
    defaults: { flat: true, length: '12.5 mm', gap: '1 mm', flip: false },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Edges to hem', accept: { kinds: ['edge'] } },
      { t: 'check', key: 'flat', label: 'Flattened' },
      ...(v.flat ? [] : [{ t: 'num', key: 'gap', label: 'Gap', unit: 'mm' } as Field]),
      { t: 'num', key: 'length', label: 'Total length', unit: 'mm', flip: 'flip' },
    ],
    build: (v, s) => (!s.edges?.length ? null : !onePart(s.edges) ? 'Pick edges of one part.' : modify('sheet.hem', { edges: s.edges.map((e) => e.point), body: s.edges[0].body, length: v.length, flip: v.flip, ...(v.flat ? {} : { gap: v.gap }) }, { flip: 'flip' })),
  },

  tab: {
    title: 'Tab',
    icon: 'tab',
    defaults: {},
    fields: () => [
      { t: 'box', key: 'profiles', label: 'Tab profile', accept: { kinds: ['region'] }, whole: true },
      { t: 'box', key: 'merge', label: 'Flange to merge', accept: { kinds: ['face', 'body'] }, max: 1, optional: true },
    ],
    build: (_v, s, c) => {
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      if (!p.params.sketch) return 'Pick sketch regions.';
      return modify('sheet.tab', { ...p.params, ...(s.merge?.[0] ? { body: s.merge[0].body } : {}) }, { consumes: p.consumes });
    },
  },

  bend: {
    title: 'Bend',
    icon: 'bend',
    defaults: { align: 'centerline', angleType: 'angle', angle: '90 deg', flip: false, other: false, modelRadius: true, radius: '2.75 mm' },
    fields: (v) => [
      LINE_BOX,
      { t: 'box', key: 'face', label: 'Sheet metal face', accept: { kinds: ['face'], planar: true }, max: 1, flip: 'other' },
      { t: 'select', key: 'align', label: 'Bend alignment', stack: true, options: BEND_AT },
      ...angleFields(v, 'flip'),
      ...radiusFields(v),
    ],
    build: (v, s, c) => {
      if (!s.line?.[0] || !s.face?.[0]) return null;
      const f = foldAt(v, s, c);
      const a = bendAngle(v, s, c, f);
      if (a == null) return null;
      if (a === -1) return NO_BEND;
      const body = s.face[0].body;
      const more = { flip: 'flip', consumes: [s.line[0].sketch!] };
      if ((v.align === 'inner' || v.align === 'middle') && f) {
        // The engine lines up the outer wall; the line moves on by what the sheet is thick.
        const lean = Math.tan((((typeof a === 'number' ? a : approx(a, c, 90)) * Math.PI) / 180) / 2);
        const by = f.thick * lean * (v.align === 'inner' ? 1 : 0.5);
        const middle = f.ends[0].map((x, i) => (x + f.ends[1][i]) / 2) as Vec3;
        return modify('sheet.fold', { points: f.ends.map((p) => add(p, f.out, by)), fixed: add(middle, f.out, -1e-2), body, angle: asAngle(a), position: 'mould', flip: v.flip, ...bendRadius(v) }, more);
      }
      return modify('sheet.fold', { ...lineOf(s.line[0]), body, angle: asAngle(a), position: v.align, stays: v.other ? 'right' : 'left', flip: v.flip, ...bendRadius(v) }, more);
    },
  },

  cornerBreak: {
    title: 'Corner break',
    icon: 'cornerBreak',
    defaults: { shape: 'fillet', size: '5 mm' },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Corners to break', accept: { kinds: ['edge'], straight: true } },
      { t: 'select', key: 'shape', label: 'Corner break type', stack: true, options: [{ id: 'fillet', label: 'Fillet' }, { id: 'chamfer', label: 'Chamfer' }] },
      { t: 'num', key: 'size', label: v.shape === 'fillet' ? 'Radius' : 'Distance', unit: 'mm' },
    ],
    build: (v, s, c) => {
      const list = s.edges || [];
      if (!list.length) return null;
      const metal = new Set(c.state.timeline.filter((t) => t.ui?.kind === 'sheetMetal').map((t) => t.id));
      const own = (x: SelectionItem) => bodyOf(c, x.body)?.faces.some((f) => metal.has(Number(String(f.name).match(/^F(\d+)/)?.[1])));
      if (list.some((x) => !own(x))) return 'Pick short edges at the corners of a sheet metal part.';
      const edges = list.map((x) => ({ body: x.body, index: x.index }));
      return v.shape === 'fillet' ? modify('solid.fillet', { edges, radius: v.size, tangent_chain: false }) : modify('solid.chamfer', { edges, distance: v.size, tangent_chain: false });
    },
  },

  makeJoint: {
    title: 'Make joint',
    icon: 'makeJoint',
    defaults: { style: 'edge', overlap: '1 mm', modelGap: true, gap: '0.5 mm' },
    fields: (v) => [
      { t: 'box', key: 'walls', label: 'Faces or edges of two walls', accept: { kinds: ['face', 'edge'] }, max: 2 },
      {
        t: 'select', key: 'style', label: 'Joint style', stack: true,
        options: [{ id: 'edge', label: 'Edge joint' }, { id: 'one', label: 'Butt joint - Direction 1' }, { id: 'two', label: 'Butt joint - Direction 2' }, { id: 'part', label: 'Partial overlap' }],
      },
      ...(v.style === 'part' ? [{ t: 'num', key: 'overlap', label: 'Overlap', unit: 'mm' } as Field] : []),
      { t: 'check', key: 'modelGap', label: 'Use model gap' },
      ...(v.modelGap ? [] : [{ t: 'num', key: 'gap', label: 'Gap', unit: 'mm' } as Field]),
    ],
    build: (v, s, c) => {
      const list = s.walls || [];
      if (list.length < 2) return null;
      const walls = list.map((x) => wallName(c, x));
      if (walls.some((w) => !w) || list[0].body !== list[1].body) return 'Pick two flanges of one sheet metal part that meet at a corner.';
      if (walls[0] === walls[1]) return 'Both picks are on the same wall.';
      const [a, b] = v.style === 'two' ? [walls[1], walls[0]] : walls;
      return modify('sheet.corner_join', {
        body: list[0].body, covering: a, covered: b, kind: { edge: 'butt', part: 'partial_overlap' }[v.style as string] ?? 'full_overlap',
        ...(v.style === 'part' ? { overlap: v.overlap } : {}), ...(v.modelGap ? {} : { gap: v.gap }),
      });
    },
  },

  jog: {
    title: 'Jog',
    icon: 'jog',
    defaults: { align: 'start', end: 'blind', dist: '10 mm', measure: 'outside', angleType: 'angle', angle: '90 deg', flip: false, other: false, modelRadius: true, radius: '2.75 mm', preserve: true },
    fields: (v) => [
      LINE_BOX,
      { t: 'box', key: 'face', label: 'Sheet metal face', accept: { kinds: ['face'], planar: true }, max: 1, flip: 'other' },
      { t: 'select', key: 'align', label: 'Bend alignment', stack: true, options: [{ id: 'start', label: 'Hold line' }, { id: 'middle', label: 'Middle' }, { id: 'end', label: 'Hold other line' }] },
      { t: 'select', key: 'end', label: 'Bounding type', options: [{ id: 'blind', label: 'Blind' }, { id: 'to', label: 'Up to entity' }, { id: 'thickness', label: 'Thickness' }], flip: v.end === 'blind' || !v.end ? undefined : 'flip' },
      ...(v.end === 'to' ? [{ t: 'box', key: 'to', label: 'Up to entity', accept: UP_TO, max: 1 } as Field] : v.end === 'thickness' ? [] : [{ t: 'num', key: 'dist', label: 'Jog offset', unit: 'mm', flip: 'flip' } as Field]),
      ...(v.end === 'to' ? [] : [{ t: 'select', key: 'measure', label: 'Jog offset anchor', stack: true, options: [{ id: 'inside', label: 'Inside' }, { id: 'faces', label: 'Nominal' }, { id: 'outside', label: 'Outside' }] } as Field]),
      ...angleFields(v),
      ...radiusFields(v),
    ],
    build: (v, s, c) => {
      if (!s.line?.[0] || !s.face?.[0]) return null;
      const f = foldAt(v, s, c);
      const a = bendAngle(v, s, c, f);
      if (a == null) return null;
      if (a === -1) return NO_BEND;
      let [offset, measure] = [v.dist, v.measure];
      if (v.end === 'thickness' && f) offset = f.thick;
      if (v.end === 'to') {
        const to = s.to?.[0];
        if (!to || !f) return null;
        const goal = to.kind === 'face' || to.kind === 'plane' ? flat(c, to) : null;
        if (goal && Math.abs(dot(goal.normal, f.top)) < 0.9999) return 'A jog ends on something parallel to the sheet.';
        const far = reachTo(c, s.face[0].point!, f.up, to);
        if (far == null || far <= 0) return 'That lies on the other side of the sheet. Turn the direction round.';
        [offset, measure] = [far, 'faces'];
      }
      return modify('sheet.jog', { ...lineOf(s.line[0]), body: s.face[0].body, offset, measure, angle: asAngle(a), position: v.align, stays: v.other ? 'right' : 'left', flip: v.flip, ...bendRadius(v) }, { flip: 'flip', consumes: [s.line[0].sketch!] });
    },
  },
};
