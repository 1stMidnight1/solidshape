/** Names an AI uses for what a person clicks on, and how they are found again. */
import * as THREE from 'three';
import { isSketch, rowItem } from '../app/rows';
import type { AppState, SelectionItem, SketchDetail, Vec2, Vec3 } from '../types';
import { bodyItem, bodyModel, edgeItem, faceItem, featureName, ownerFeature, splitTopLevel, vertexItem, type BodyModel, type EdgeModel } from '../viewer/bodyModel';
import { ORIGIN_ITEM, planeItem, regionItem, sketchCurveItem, sketchPointItem } from '../viewer/pick';
import { toCad, toThree } from '../viewer/rig';
import { Basis, curvePoints, hiddenPoints, insideRegion, isDrawn, linePair, ownRegions, sketchFrame, sketchRegions } from '../viewer/sketchGeom';

export interface Query {
  kind?: 'face' | 'edge' | 'vertex' | 'curve' | 'point' | 'region';
  part?: string;
  feature?: string;
  sketch?: string;
  of?: string | string[];
  surface?: string;
  shape?: 'line' | 'circle' | 'arc' | 'other';
  direction?: string | Vec3;
  radius?: number;
  length?: number;
  near?: Vec3;
  within?: number;
  most?: string | Vec3;
  limit?: number;
}
export type Ref = string | Query;

export const round = (x: number, digits = 3) => Number(x.toFixed(digits)) || 0;
export const at = (p: number[] | null | undefined) => (p ? `(${p.map((x) => round(x)).join(', ')})` : '');

/* ------------------------------------------------------------------ names */

/** Names of faces that went through many features are long: these stand for them. */
function short(name: string): string {
  if (name.length <= 60) return name;
  let h = 5381n;
  for (const c of name) h = (h * 33n + BigInt(c.codePointAt(0)!)) & 0xffffffffffn;
  return `~${h.toString(36)}`;
}
const edgeName = (m: BodyModel, e: EdgeModel) => {
  const same = m.edges.filter((x) => x.info.name === e.info.name);
  return `${short(e.info.name)}${same.length > 1 ? `#${same.indexOf(e) + 1}` : ''}`;
};
const sketchName = (s: AppState, id: number | undefined) => s.timeline.find((t) => t.id === id)?.name ?? s.sketches.find((k) => Number(k.id) === id)?.name ?? String(id);

/** What an AI calls something. */
export function refOf(i: SelectionItem, s: AppState): string {
  const m = i.body ? s.bodies.find((b) => b.name === i.body) : undefined;
  if (i.kind === 'face') return `face:${i.body}/${short(i.ref ?? String(i.index))}`;
  if (i.kind === 'edge') {
    const e = m && bodyModel(m).edges.find((x) => x.info.index === i.index && x.info.name === i.ref);
    return `edge:${i.body}/${e ? edgeName(bodyModel(m), e) : short(i.ref ?? String(i.index))}`;
  }
  if (i.kind === 'vertex') return `vertex:${i.id}`;
  if (i.kind === 'sketchCurve') return `curve:${sketchName(s, i.sketch)}/${i.ref}`;
  if (i.kind === 'sketchPoint') return `point:${sketchName(s, i.sketch)}/${i.ref}`;
  if (i.kind === 'region') return `region:${sketchName(s, i.sketch)}@${i.regionPoint?.map((x) => round(x)).join(',')}`;
  if (i.kind === 'body') return `part:${i.id}`;
  if (i.kind === 'origin') return 'origin';
  return `${i.kind}:${i.kind === 'sketch' ? i.label : i.id}`;
}

/* ------------------------------------------------------------------ sketches */

export interface Drawn {
  id: number;
  name: string;
  detail: SketchDetail;
  basis: Basis;
}
export function drawnSketch(s: AppState, id: number): Drawn | null {
  const detail = s.sketches.find((k) => Number(k.id) === id)?.detail;
  const frame = sketchFrame(detail);
  return detail ? { id, name: sketchName(s, id), detail, basis: new Basis(frame ?? { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 1, 0] }) } : null;
}
export function sketchNamed(s: AppState, name: string): Drawn {
  const t = s.timeline.find((x) => !x.auto && s.sketches.some((k) => Number(k.id) === x.id) && (x.name === name || String(x.id) === name)) ?? s.timeline.find((x) => s.sketches.some((k) => Number(k.id) === x.id) && x.name.toLowerCase() === name.toLowerCase());
  const d = t && drawnSketch(s, t.id);
  if (!d) throw new Error(`There is no sketch “${name}”. There are: ${s.timeline.filter((x) => !x.auto && isSketch(x)).map((x) => x.name).join(', ') || 'none'}.`);
  return d;
}

/* ------------------------------------------------------------------ finding */

const AXES: Record<string, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
/** `sign`: it has to point that way, not just run along it. */
export function wayOf(d: string | Vec3): { v: Vec3; sign: boolean } {
  if (Array.isArray(d)) {
    const n = Math.hypot(...d);
    if (d.length !== 3 || !(n > 0)) throw new Error('A direction is three numbers like [0, 0, 1], or x, y, z, +x, -x and so on.');
    return { v: d.map((x) => x / n) as Vec3, sign: true };
  }
  const m = /^([+-]?)([xyz])$/i.exec(d.trim());
  if (!m) throw new Error(`“${d}” is no direction. Use x, y or z for a line either way, +x or -x for one way, or three numbers.`);
  return { v: AXES[m[2].toLowerCase()].map((x) => (m[1] === '-' ? -x : x)) as Vec3, sign: Boolean(m[1]) };
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Vec3 | null | undefined, d: { v: Vec3; sign: boolean }, signed: boolean) => {
  if (!a) return false;
  const c = dot(a, d.v) / (Math.hypot(...a) || 1);
  return (d.sign && signed ? c : Math.abs(c)) > 0.9999;
};

export interface Found {
  item: SelectionItem;
  shape: string;
  /** The way a flat face looks, or a line or an axis runs. */
  dir?: Vec3 | null;
  radius?: number;
  length?: number;
  area?: number;
  middle: Vec3;
  /** Of something round: its center, or for a cylinder or cone a point its axis goes through. */
  center?: Vec3;
  owner?: string | null;
  distance: (p: Vec3) => number;
  /** How far it reaches, for the one furthest out. */
  reach: (v: Vec3) => number;
}

/** The place on an axis beside a point. */
function onAxis(origin: Vec3, dir: Vec3, p: Vec3 | undefined): Vec3 {
  const n = Math.hypot(...dir) || 1;
  const t = p ? dot(p.map((x, k) => x - origin[k]) as Vec3, dir) / (n * n) : 0;
  return origin.map((x, k) => x + dir[k] * t) as Vec3;
}

const [A, B, C, Q] = [0, 1, 2, 3].map(() => new THREE.Vector3());
const TRI = new THREE.Triangle(A, B, C);
function faces(m: BodyModel, s: AppState): Found[] {
  const pos = m.geometry.getAttribute('position');
  const each = (face: number, fn: () => void) => m.faceOf.forEach((f, i) => f === face && (A.fromBufferAttribute(pos, i * 3), B.fromBufferAttribute(pos, i * 3 + 1), C.fromBufferAttribute(pos, i * 3 + 2), fn()));
  return [...m.faces.values()].map((f): Found => {
    const item = faceItem(m, f.index, s.timeline);
    const [size] = [f.cylinder?.radius ?? f.sphere?.radius ?? f.torus?.minor];
    return {
      item,
      shape: f.surface_type ?? 'other',
      dir: f.plane_normal ?? f.cylinder?.axis ?? f.cone?.axis ?? f.torus?.axis,
      radius: size,
      area: f.area,
      middle: f.centroid ?? f.point ?? [0, 0, 0],
      center: f.sphere?.center ?? f.torus?.center ?? f.cone?.apex ?? (f.cylinder && onAxis(f.cylinder.origin, f.cylinder.axis, f.centroid ?? f.point)),
      owner: featureName(s.timeline, ownerFeature(f.name)),
      distance: (p) => {
        const at = toThree(p);
        let best = Infinity;
        each(f.index, () => (best = Math.min(best, TRI.closestPointToPoint(at, Q).distanceTo(at))));
        return best;
      },
      // Its middle counts as well: of a flat top and the walls that reach up to it, the top is meant.
      reach: (v) => {
        const w = toThree(v);
        let far = -Infinity;
        let near = Infinity;
        each(f.index, () => [A, B, C].forEach((p) => ((far = Math.max(far, p.dot(w))), (near = Math.min(near, p.dot(w))))));
        return (far + near) / 2;
      },
    };
  });
}
const radiusOf = (axis: { origin: Vec3; dir: Vec3 } | null | undefined, on: Vec3 | undefined) => (axis && on ? toThree(on).distanceTo(toThree(axis.origin)) : undefined);
function edges(m: BodyModel, s: AppState): Found[] {
  return m.edges.map((e): Found => {
    const segs = e.segs;
    const whole = segs.length && e.info.start && e.info.end && toThree(e.info.start).distanceTo(toThree(e.info.end)) < 1e-4;
    return {
      item: edgeItem(m, e, s.timeline),
      shape: e.dir ? 'line' : e.axis ? (whole ? 'circle' : 'arc') : 'other',
      dir: e.dir ?? e.axis?.dir,
      radius: radiusOf(e.axis, toCad(segs[0])),
      length: e.info.length,
      middle: e.info.mid ?? toCad(segs[0]),
      center: e.axis?.origin,
      owner: featureName(s.timeline, ownerFeature(e.info.name)),
      distance: (p) => {
        const at = toThree(p);
        let best = Infinity;
        for (let i = 0; i < segs.length; i += 2) best = Math.min(best, new THREE.Line3(segs[i], segs[i + 1]).closestPointToPoint(at, true, Q).distanceTo(at));
        return best;
      },
      reach: (v) => {
        const all = segs.map((p) => p.dot(toThree(v)));
        return (Math.max(...all) + Math.min(...all)) / 2;
      },
    };
  });
}
const spot = (item: SelectionItem, shape = 'point'): Found => {
  const p = item.point ?? [0, 0, 0];
  return { item, shape, middle: p, distance: (q) => Math.hypot(...p.map((x, i) => x - q[i])), reach: (v) => dot(p, v) };
};
const polyline = (pts: THREE.Vector3[]): Pick<Found, 'length' | 'distance' | 'reach'> => ({
  length: pts.slice(1).reduce((n, p, i) => n + p.distanceTo(pts[i]), 0),
  distance: (p) => Math.min(...pts.slice(1).map((q, i) => new THREE.Line3(pts[i], q).closestPointToPoint(toThree(p), true, Q).distanceTo(toThree(p)))),
  reach: (v) => pts.reduce((n, p) => n + p.dot(toThree(v)), 0) / pts.length,
});
function curves(k: Drawn): Found[] {
  return [
    ...(k.detail.curves || []).filter(isDrawn).map((c): Found => {
      const item = sketchCurveItem(k, String(c.id));
      const pts = curvePoints(c).map((p) => k.basis.to3(p));
      const line = linePair(c);
      return {
        item,
        shape: line ? 'line' : c.type === 'circle' ? 'circle' : c.type === 'arc' ? 'arc' : 'other',
        dir: item.dir ?? item.axis?.dir,
        radius: c.radius,
        middle: item.point ?? toCad(pts[pts.length >> 1]),
        center: c.center_at ? toCad(k.basis.to3(c.center_at)) : undefined,
        owner: k.name,
        ...polyline(pts),
      };
    }),
    ...(k.detail.wires || []).map((w): Found => {
      const item = sketchCurveItem(k, w.id);
      const pts = (w.pts?.length ? w.pts : [w.start, w.end]).map(toThree);
      const middle = toCad(pts.length === 2 ? pts[0].clone().lerp(pts[1], 0.5) : pts[pts.length >> 1]);
      return { item, shape: item.dir ? 'line' : item.axis ? 'arc' : 'other', dir: item.dir ?? item.axis?.dir, middle, owner: k.name, ...polyline(pts) };
    }),
  ];
}
function points(k: Drawn): Found[] {
  const hidden = hiddenPoints(k.detail);
  return (k.detail.points || []).filter((p) => p.at && !hidden.has(String(p.id))).map((p) => ({ ...spot(sketchPointItem(k, String(p.id))), owner: k.name }));
}
function regions(k: Drawn): Found[] {
  return ownRegions(k.detail).map((r) => {
    const item = regionItem(k, r.key, r.point);
    const p = toCad(k.basis.to3(r.point));
    return { ...spot({ ...item, point: p }, 'region'), item, area: r.area, dir: toCad(k.basis.n), owner: k.name, distance: (q: Vec3) => (insideRegion(k.basis.to2(toThree(q)), r) ? 0 : Math.hypot(...p.map((x, i) => x - q[i]))) };
  });
}

const inFeature = (f: Found, s: AppState, id: number) => {
  const own = f.item.feature === id;
  return own || (f.item.ref ? [...f.item.ref.matchAll(/F(\d+)/g)].some((m) => Number(m[1]) === id) && ownerFeature(f.item.ref) === id : false) || f.owner === s.timeline.find((t) => t.id === id)?.name;
};

/** Everything a question fits. */
export function find(q: Query, s: AppState): Found[] {
  const kind = q.kind ?? (q.sketch ? 'region' : 'face');
  if (!['face', 'edge', 'vertex', 'curve', 'point', 'region'].includes(kind)) throw new Error(`“${kind}” is no kind. Use face, edge, vertex, curve, point or region.`);
  const part = q.part?.replace(/^part:/, '');
  if (part && !s.bodies.some((b) => b.name === part)) throw new Error(`There is no part “${part}”. ${partList(s)}`);
  const sketch = q.sketch?.replace(/^sketch:/, '');
  const feature = q.feature ? featureNamed(s, q.feature.replace(/^feature:/, '')).id : null;
  let list: Found[];
  if (kind === 'face' || kind === 'edge' || kind === 'vertex') {
    const models = s.bodies.filter((b) => (part ? b.name === part : true)).map(bodyModel);
    list = models.flatMap((m) => (kind === 'face' ? faces(m, s) : kind === 'edge' ? edges(m, s) : m.verts.map((v) => spot(vertexItem(m, v)))));
  } else {
    const all = sketch ? [sketchNamed(s, sketch)] : s.timeline.filter((t) => !t.auto && !t.suppressed && (feature == null || t.id === feature)).map((t) => drawnSketch(s, t.id)).filter((k): k is Drawn => Boolean(k));
    list = all.flatMap((k) => (kind === 'curve' ? curves(k) : kind === 'point' ? points(k) : regions(k)));
  }
  if (q.of) {
    const of = [q.of].flat().map((r) => resolve(r, s)[0]);
    list = list.filter((f) =>
      of.every((o) => {
        if (o.kind === 'body') return f.item.body === o.id;
        if (o.body !== f.item.body) return false;
        const [a, b] = [f.item, o].map((i) => i.ref ?? '');
        if (kind === 'edge') return splitTopLevel(a).includes(b);
        if (kind === 'face') return splitTopLevel(b).includes(a);
        return a.split(' + ').some((e) => e === b || splitTopLevel(e).includes(b));
      })
    );
  }
  if (feature != null && kind !== 'vertex') list = list.filter((f) => inFeature(f, s, feature));
  if (q.surface) list = list.filter((f) => f.shape === q.surface);
  if (q.shape) list = list.filter((f) => f.shape === q.shape);
  if (q.direction) {
    const d = wayOf(q.direction);
    // The way a flat face looks or a line runs is meant, not the axis something goes round, unless that is asked for.
    const plain = !q.shape && !q.surface && q.radius == null;
    list = list.filter((f) => (!plain || !['face', 'edge', 'curve'].includes(kind) || f.shape === 'plane' || f.shape === 'line') && along(f.dir, d, f.shape === 'plane'));
  }
  if (q.radius != null) list = list.filter((f) => f.radius != null && Math.abs(f.radius - q.radius!) < 1e-3 + 1e-4 * q.radius!);
  if (q.length != null) list = list.filter((f) => f.length != null && Math.abs(f.length - q.length!) < 1e-3 + 1e-4 * q.length!);
  if (q.most) {
    const d = wayOf(q.most).v;
    const far = list.map((f) => f.reach(d));
    const top = Math.max(...far);
    list = list.filter((_, i) => far[i] > top - 1e-3);
  }
  if (q.near) {
    const p = q.near;
    if (!Array.isArray(p) || p.length !== 3) throw new Error('near is a point: three numbers in mm.');
    const all = list.map((f) => ({ f, d: f.distance(p) })).filter((x) => q.within == null || x.d <= q.within);
    list = all.sort((a, b) => a.d - b.d).map((x) => x.f);
    // The nearest is meant, unless more of them are asked for.
    if (q.within == null && q.limit == null) list = list.slice(0, 1);
  }
  return q.limit != null ? list.slice(0, q.limit) : list;
}
/* ------------------------------------------------------------------ from a name to the thing */

export const partList = (s: AppState) => (s.bodies.length ? `There are: ${s.bodies.slice(0, 40).map((b) => b.name).join(', ')}${s.bodies.length > 40 ? ' …' : ''}.` : 'There are no parts yet.');
export function featureNamed(s: AppState, name: string) {
  const mine = s.timeline.filter((t) => !t.auto && t.partOf == null);
  const hit = mine.filter((t) => t.name === name);
  const t = hit.length === 1 ? hit[0] : mine.find((x) => `#${x.id}` === name || String(x.id) === name) ?? hit[0] ?? mine.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (hit.length > 1 && t === hit[0]) throw new Error(`${hit.length} features are called “${name}”. Use one of these instead: ${hit.map((x) => `#${x.id}`).join(', ')}.`);
  if (!t) throw new Error(`There is no feature “${name}”. There are: ${mine.map((x) => x.name).join(', ') || 'none'}.`);
  return t;
}
export function bodyNamed(s: AppState, name: string) {
  const b = s.bodies.find((x) => x.name === name) ?? s.bodies.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!b) throw new Error(`There is no part “${name}”. ${partList(s)}`);
  return b;
}
const PLANES = ['Top', 'Front', 'Right'];
const planeNamed = (s: AppState, name: string) => [...PLANES, ...s.planes.map((p) => p.name)].find((n) => n.toLowerCase() === name.toLowerCase().replace(/ plane$/, '')) ?? s.planes.find((p) => p.name.toLowerCase() === name.toLowerCase())?.name;

/** One or more things, by the name they have here or by what they are like. */
export function resolve(ref: Ref, s: AppState): SelectionItem[] {
  if (ref && typeof ref === 'object') {
    const list = find(ref, s);
    if (!list.length) throw new Error(`Nothing fits ${JSON.stringify(ref)}. Use find_geometry to see what there is.`);
    return list.map((f) => f.item);
  }
  const text = String(ref ?? '').trim();
  if (/^origin$/i.test(text)) return [ORIGIN_ITEM];
  const m = /^(face|edge|vertex|curve|point|region|part|plane|sketch|feature|joint):(.*)$/s.exec(text);
  if (!m) {
    const plane = planeNamed(s, text);
    if (plane) return [planeItem(plane)];
    const body = s.bodies.find((b) => b.name === text);
    if (body) return [bodyItem(body.name)];
    const t = s.timeline.find((x) => !x.auto && x.partOf == null && (x.name === text || `#${x.id}` === text));
    if (t) return [rowItem(t)];
    const group = s.composites.find((c) => c.name === text);
    if (group) return group.bodies.map(bodyItem);
    // A name from inside of a sketch says nothing without the sketch.
    const own = text.split('.')[0];
    const inside = s.timeline.filter((x) => !x.auto).flatMap((x) => drawnSketch(s, x.id) ?? []).flatMap((k) => (k.detail.curves?.some((c) => String(c.id) === own) ? [`${text.includes('.') ? 'point' : 'curve'}:${k.name}/${text}`] : k.detail.points?.some((p) => String(p.id) === text) ? [`point:${k.name}/${text}`] : []));
    if (inside.length) throw new Error(`“${text}” is a name inside of a sketch. Here the sketch belongs to it: ${inside.slice(0, 8).join(' or ')}.`);
    throw new Error(`“${text}” is not known here. Give a name from get_overview or find_geometry, such as “Top”, “Part 1”, “Sketch 1” or “face:Part 1/F1:+z”, or describe it: {"kind": "face", "part": "Part 1", "direction": "+z"}.`);
  }
  const [, kind, rest] = m;
  if (kind === 'part') return [bodyItem(bodyNamed(s, rest).name)];
  if (kind === 'plane') {
    const name = planeNamed(s, rest);
    if (!name) throw new Error(`There is no plane “${rest}”. There are: ${[...PLANES, ...s.planes.map((p) => p.name)].join(', ')}.`);
    return [planeItem(name)];
  }
  if (kind === 'sketch' || kind === 'feature') {
    const item = rowItem(featureNamed(s, rest));
    if (kind === 'sketch' && item.kind !== 'sketch') throw new Error(`${rest} is no sketch.`);
    return [item];
  }
  if (kind === 'joint') {
    const j = s.assembly?.joints.find((x) => x.name === rest || String(x.id) === rest);
    if (!j) throw new Error(`There is no joint “${rest}”.`);
    return [{ kind: 'joint', id: String(j.id), label: j.name, point: j.at?.origin }];
  }
  if (kind === 'region') {
    const cut = rest.lastIndexOf('@');
    const k = sketchNamed(s, cut < 0 ? rest : rest.slice(0, cut));
    const all = ownRegions(k.detail);
    if (!all.length) throw new Error(`${k.name} has no closed regions.`);
    if (cut < 0) return all.map((r) => regionItem(k, r.key, r.point));
    const p = rest.slice(cut + 1).split(',').map(Number) as Vec2;
    if (p.length !== 2 || p.some(Number.isNaN)) throw new Error('A region is given as region:Sketch 1@x,y with a point inside it, in the sketch’s own coordinates.');
    const r = all.find((x) => insideRegion(p, x)) ?? sketchRegions(k.detail).find((x) => insideRegion(p, x));
    if (!r) throw new Error(`No region of ${k.name} holds the point ${p.join(', ')}. There are: ${all.map((x) => `@${x.point.map((n) => round(n)).join(',')}`).join(' ')}.`);
    return [regionItem(k, r.key, r.point)];
  }
  if (kind === 'curve' || kind === 'point') {
    const cut = rest.lastIndexOf('/');
    if (cut < 0) throw new Error(`Give the sketch as well: ${kind}:Sketch 1/${rest}.`);
    const k = sketchNamed(s, rest.slice(0, cut));
    const id = rest.slice(cut + 1);
    if (kind === 'curve') {
      if (!k.detail.curves?.some((c) => String(c.id) === id) && !k.detail.wires?.some((w) => w.id === id)) throw new Error(`${k.name} has no curve ${id}. There are: ${[...(k.detail.curves || []).filter(isDrawn), ...(k.detail.wires || [])].map((c) => c.id).join(', ')}.`);
      return [sketchCurveItem(k, id)];
    }
    const [curve, end] = id.split('.');
    const wire = k.detail.wires?.find((w) => w.id === curve);
    if (wire && (end === 'start' || end === 'end')) return [{ kind: 'sketchPoint', id: `${k.id}:${id}`, label: `Vertex of ${k.name}`, sketch: k.id, ref: id, point: wire[end], space: true, feature: k.id }];
    // The end or the middle of a curve is a point with a name of its own.
    const own = k.detail.curves?.find((c) => String(c.id) === curve);
    const known = own && end ? String((own as Record<string, unknown>)[end] ?? '') : id;
    if (!k.detail.points?.some((p) => String(p.id) === known)) throw new Error(`${k.name} has no point ${id}.`);
    return [sketchPointItem(k, known)];
  }
  if (kind === 'vertex') {
    const cut = rest.lastIndexOf('@');
    const model = bodyModel(bodyNamed(s, cut < 0 ? rest : rest.slice(0, cut)));
    const p = toThree(rest.slice(cut + 1).split(',').map(Number) as Vec3);
    const v = [...model.verts].sort((a, b) => a.distanceTo(p) - b.distanceTo(p))[0];
    if (!v || !(v.distanceTo(p) < 0.01)) throw new Error(`There is no corner of ${model.snap.name} at ${rest.slice(cut + 1)}.${v ? ` The nearest is at ${at(toCad(v))}.` : ''}`);
    return [vertexItem(model, v)];
  }
  // Names of parts may hold a slash themselves.
  const b = [...s.bodies].sort((x, y) => y.name.length - x.name.length).find((x) => rest.startsWith(`${x.name}/`));
  if (!b) throw new Error(`“${text}” names no part that is there. ${partList(s)}`);
  const model = bodyModel(b);
  const name = rest.slice(b.name.length + 1);
  if (kind === 'face') {
    const f = [...model.faces.values()].find((x) => x.name === name || short(x.name) === name);
    if (f) return [faceItem(model, f.index, s.timeline)];
  } else {
    const e = model.edges.find((x) => edgeName(model, x) === name) ?? model.edges.find((x) => x.info.name === name.replace(/#\d+$/, ''));
    if (e) return [edgeItem(model, e, s.timeline)];
  }
  throw new Error(`${b.name} has no ${kind} “${name}” in this tab. Names of faces, edges and corners hold for one tab and can change with the model; use find_geometry again.`);
}
export const resolveAll = (refs: Ref | Ref[] | null | undefined, s: AppState): SelectionItem[] => {
  const seen = new Set<string>();
  return (refs == null ? [] : Array.isArray(refs) ? refs : [refs]).flatMap((r) => resolve(r, s)).filter((i) => !seen.has(`${i.kind}:${i.id}`) && Boolean(seen.add(`${i.kind}:${i.id}`)));
};

/** One line about something that was found. */
export function tell(f: Found, s: AppState): string {
  const bits = [f.shape === 'point' ? '' : f.shape, f.radius != null ? `radius ${round(f.radius)}` : '', f.dir ? `${f.shape === 'plane' || f.shape === 'region' ? 'facing' : f.shape === 'line' ? 'along' : 'axis'} ${at(f.dir)}` : '', f.length != null ? `length ${round(f.length)}` : '', f.area != null ? (f.item.kind === 'region' ? `area about ${Number(f.area.toPrecision(4))}` : `area ${round(f.area)}`) : '', f.center ? `${f.shape === 'cylinder' ? 'axis goes through' : f.shape === 'cone' ? 'tip' : 'center'} ${at(f.center)}` : '', `${f.shape === 'point' ? 'at' : f.shape === 'circle' ? 'a point on it' : 'middle'} ${at(f.middle)}`, !s.assembly && f.owner && f.item.kind !== 'region' && f.item.kind !== 'sketchCurve' ? `by ${f.owner}` : ''];
  return `${refOf(f.item, s)} — ${bits.filter(Boolean).join(', ')}`;
}
