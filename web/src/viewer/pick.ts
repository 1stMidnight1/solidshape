import * as THREE from 'three';
import type { Accept, SelectionItem, SelectionKind, TimelineItem, Vec3 } from '../types';
import { bodyItem, edgeItem, faceItem, featureName, meets, nearRay, vertexItem, type BodyModel, type EdgeModel } from './bodyModel';
import { boxed } from './box';
import { patternOf } from './copies';
import type { Box } from './SketchTools';
import type { CameraRig } from './rig';
import { toCad, toThree } from './rig';
import type { Cut, PlaneDraw, SketchDraw } from './scene';
import { cutsOf, planeCorners, wiresOf } from './scene';
import { Basis, closestOnCurve, curvePoints, drawnRegions, hiddenPoints, insideRegion, isDrawn, linePair, norm2, sketchRegions, sub2 } from './sketchGeom';

export interface PickWorld {
  rig: CameraRig;
  models: BodyModel[];
  planes: PlaneDraw[];
  sketches: SketchDraw[];
  timeline: TimelineItem[];
  originVisible: boolean;
  cut: Cut;
  /** The sketch being drawn: it shows through the parts, so nothing covers it. */
  open?: number;
}

export const ORIGIN_ITEM: SelectionItem = { kind: 'origin', id: 'Origin', label: 'Origin', point: [0, 0, 0] };

const POINT_PX = 8;
const CURVE_PX = 6;

export interface FaceHit {
  m: BodyModel;
  face: number;
  at: THREE.Vector3;
  t: number;
  /** The inside of a part that a section view cut open: it covers what lies behind, but is no face. */
  inside?: boolean;
}

export function hitFace(ray: THREE.Ray, models: BodyModel[], cut: Cut): FaceHit | null {
  let best: FaceHit | null = null;
  const out = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const m of models) {
    if (!ray.intersectsBox(m.box)) continue;
    const cuts = cutsOf(cut, m);
    // How far along the ray the last of the planes lets something be seen.
    const open = cuts.length && m.snap.volumeMm3 != null ? Math.max(...cuts.map((p) => (p.normal.dot(ray.direction) > 1e-9 ? -p.distanceToPoint(ray.origin) / p.normal.dot(ray.direction) : -Infinity))) : 0;
    const found: FaceHit[] = [];
    let back = false;
    nearRay(m, ray, (a, b, c, i) => {
      if (!meets(ray, a, b, c, out)) return;
      if (cuts.some((p) => p.distanceToPoint(out) < 0)) return;
      const t = out.clone().sub(ray.origin).dot(ray.direction);
      if (found[0] && t >= found[0].t) return;
      found[0] = { m, face: m.faceOf[i], at: out.clone(), t };
      back = n.crossVectors(b.sub(a), c.sub(a)).dot(ray.direction) > 0;
    });
    let near = found[0];
    if (!near) continue;
    // Coming out of the part before going into it: the plane has cut it open here.
    if (back && open && Number.isFinite(open)) near = { m, face: -1, at: ray.at(open, new THREE.Vector3()), t: open, inside: true };
    if (!best || near.t < best.t) best = near;
  }
  return best;
}

/** How far a line through a point runs until it has left every body, on the side with more material. */
export function throughAll(p: THREE.Vector3, normal: THREE.Vector3, models: BodyModel[]): number {
  let far = 0;
  for (const side of [-1, 1]) {
    const ray = new THREE.Ray(p.clone(), normal.clone().multiplyScalar(side));
    const out = new THREE.Vector3();
    for (const m of models) {
      nearRay(m, ray, (a, b, c) => {
        if (meets(ray, a, b, c, out)) far = Math.max(far, out.distanceTo(p));
      });
    }
  }
  return far;
}

/** Faces that go round an axis. */
export const turned = (surface?: string | null) => surface === 'cylinder' || surface === 'cone';

/** Nothing nearer to the eye covers this model point. */
export function isVisible(w: PickWorld, p: THREE.Vector3): boolean {
  const s = w.rig.project(p);
  const ray = w.rig.ray(s.x, s.y).ray;
  const hit = hitFace(ray, w.models, w.cut);
  if (!hit) return true;
  const t = p.clone().sub(ray.origin).dot(ray.direction);
  return hit.t > t - Math.max(0.02, 1.5 / w.rig.pose.ppm);
}

/** Tells whether something in this box can be within a few pixels of the ray. Most parts and edges are not, and need no closer look. */
function around(rig: CameraRig, ray: THREE.Ray, px: number): (box: THREE.Box3) => boolean {
  const wide = new THREE.Box3();
  const c = new THREE.Vector3();
  const each = 1 / rig.pose.ppm;
  const eye = rig.perspective ? rig.persp : null;
  const angle = eye ? (2 * Math.tan(THREE.MathUtils.degToRad(eye.fov / 2))) / rig.height : 0;
  return (box) => {
    // In perspective a pixel is wider the further away it is; the factor is for the corners of the view.
    const mm = eye ? angle * (eye.position.distanceTo(box.getCenter(c)) + box.min.distanceTo(box.max) / 2) * 1.5 : each;
    return ray.intersectsBox(wide.copy(box).expandByScalar(px * mm + 1e-3));
  };
}
const boxOf = (e: EdgeModel) => (e.box ??= new THREE.Box3().setFromPoints(e.segs));

function segDistance(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(a.x + dx * u - x, a.y + dy * u - y), u };
}

/** The axis of points that lie on a circle. */
function roundAxis(p: THREE.Vector3[]): { origin: Vec3; dir: Vec3 } | undefined {
  if (p.length < 5) return undefined;
  const n = p.length - 1;
  const [a, b, c] = [p[0], p[Math.round(n / 3)], p[Math.round((2 * n) / 3)]];
  const [u, v] = [b.clone().sub(a), c.clone().sub(a)];
  const w = u.clone().cross(v);
  const k = 2 * w.lengthSq();
  if (k < 1e-9) return undefined;
  const center = a.clone().add(w.clone().cross(u).multiplyScalar(v.lengthSq() / k)).add(v.clone().cross(w).multiplyScalar(u.lengthSq() / k));
  const r = center.distanceTo(a);
  w.normalize();
  if (p.some((q) => Math.abs(q.distanceTo(center) - r) > 1e-4 * r || Math.abs(q.clone().sub(center).dot(w)) > 1e-4 * r)) return undefined;
  return { origin: toCad(center), dir: toCad(w) };
}

export function sketchPointItem(s: SketchDraw, id: string): SelectionItem {
  const at = (s.detail.points || []).find((p) => String(p.id) === id)?.at;
  return { kind: 'sketchPoint', id: `${s.id}:${id}`, label: `Vertex of ${s.name}`, sketch: s.id, ref: id, point: at && toCad(s.basis.to3(at)), feature: s.id };
}

export function sketchCurveItem(s: SketchDraw, id: string, at?: THREE.Vector3): SelectionItem {
  const wire = s.detail.wires?.find((w) => w.id === id);
  if (wire) {
    const straight = wire.pts?.length === 2;
    const axis = straight ? undefined : roundAxis((wire.pts || []).map(toThree));
    const d = toThree(wire.end).sub(toThree(wire.start));
    return {
      kind: 'sketchCurve',
      id: `${s.id}:${id}`,
      label: `Edge of ${s.name}`,
      sketch: s.id,
      ref: id,
      point: at ? toCad(at) : wire.start,
      ends: [wire.start, wire.end],
      dir: straight && d.length() > 1e-9 ? toCad(d.normalize()) : undefined,
      axis,
      rim: axis && wire.start,
      space: true,
      feature: s.id,
    };
  }
  const c = (s.detail.curves || []).find((k) => k.id === id);
  const line = c && linePair(c);
  const mid = line ? ([(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2] as [number, number]) : c?.center_at;
  let dir;
  if (line) {
    const e = norm2(sub2(line[1], line[0]));
    dir = toCad(s.basis.x.clone().multiplyScalar(e[0]).addScaledVector(s.basis.y, e[1]));
  }
  return {
    kind: 'sketchCurve',
    id: `${s.id}:${id}`,
    label: `Edge of ${s.name}`,
    sketch: s.id,
    ref: id,
    point: mid ? toCad(s.basis.to3(mid)) : undefined,
    ends: line ? [toCad(s.basis.to3(line[0])), toCad(s.basis.to3(line[1]))] : undefined,
    rim: c && !line && c.center_at && c.radius ? toCad(s.basis.to3([c.center_at[0] + c.radius, c.center_at[1]])) : undefined,
    dir,
    axis: c && !line && c.center_at ? { origin: toCad(s.basis.to3(c.center_at)), dir: toCad(s.basis.n) } : undefined,
    feature: s.id,
  };
}

/** The simplified pattern a drawn copy belongs to. */
function patternItem(m: BodyModel, face: number, timeline: PickWorld['timeline']): SelectionItem | null {
  const id = m.snap.copies?.[patternOf(face)]?.feature;
  const name = featureName(timeline, id ?? null);
  return id != null && name ? { kind: 'feature', id: name, label: name, feature: id } : null;
}

/** The best entity under the cursor that `accept` allows. Points win over edges, edges over faces, planes come last. */
export function pickAt(w: PickWorld, x: number, y: number, accept: Accept | null): SelectionItem | null {
  const { rig } = w;
  const kinds = accept ? new Set<SelectionKind>(accept.kinds) : null;
  const want = (k: SelectionKind) => (kinds ? kinds.has(k) : k !== 'body' && k !== 'feature' && k !== 'sketch');

  const ray = rig.ray(x, y).ray;
  const depth = (p: THREE.Vector3) => (p.x - ray.origin.x) * ray.direction.x + (p.y - ray.origin.y) * ray.direction.y + (p.z - ray.origin.z) * ray.direction.z;
  // Of things that lie behind each other on the screen the front one counts.
  const TIE = 0.25;
  const before = (a: { d: number; p: THREE.Vector3 }, b: { d: number; p: THREE.Vector3 }) => (Math.abs(a.d - b.d) < TIE ? depth(a.p) < depth(b.p) - 1e-6 : a.d < b.d);

  const close = around(rig, ray, POINT_PX);
  const models = w.models.filter((m) => close(m.box));

  // Points
  let best: { d: number; p: THREE.Vector3; item: () => SelectionItem } | null = null;
  const near = (p: THREE.Vector3, item: () => SelectionItem, open = false) => {
    const s = rig.project(p);
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < POINT_PX && (!best || before({ d, p }, best)) && (open || isVisible(w, p))) best = { d, p, item };
  };
  if (want('origin') && w.originVisible) {
    const s = rig.project(new THREE.Vector3());
    if (Math.hypot(s.x - x, s.y - y) < POINT_PX) return ORIGIN_ITEM;
  }
  if (want('sketchPoint')) {
    for (const s of w.sketches) {
      const hidden = hiddenPoints(s.detail);
      for (const pt of s.detail.points || []) {
        if (!pt.at || hidden.has(String(pt.id))) continue;
        near(s.basis.to3(pt.at), () => sketchPointItem(s, String(pt.id)), s.id === w.open);
      }
    }
  }
  if (want('sketchPoint')) {
    for (const s of w.sketches) {
      for (const c of s.detail.wires || []) {
        for (const end of ['start', 'end'] as const) {
          near(toThree(c[end]), () => ({ kind: 'sketchPoint', id: `${s.id}:${c.id}.${end}`, label: `Vertex of ${s.name}`, sketch: s.id, ref: `${c.id}.${end}`, point: c[end], space: true, feature: s.id }));
        }
      }
    }
  }
  const gone = (m: BodyModel, p: THREE.Vector3) => cutsOf(w.cut, m).some((c) => c.distanceToPoint(p) < -1e-6);
  if (want('vertex')) for (const m of models) for (const v of m.verts) if (!gone(m, v)) near(v, () => vertexItem(m, v));
  if (best) return (best as { item: () => SelectionItem }).item();

  // Edges and sketch curves
  const lines: Array<{ d: number; p: THREE.Vector3; item: () => SelectionItem; open?: boolean }> = [];
  if (want('edge')) {
    for (const m of models) {
      for (const e of m.edges) {
        if (!close(boxOf(e))) continue;
        if (accept?.straight && !e.dir) continue;
        if (accept?.axial && !e.dir && !e.axis) continue;
        if (accept?.round && !e.axis) continue;
        let hit: { d: number; p: THREE.Vector3 } | null = null;
        for (let i = 0; i < e.segs.length; i += 2) {
          const r = segDistance(x, y, rig.project(e.segs[i]), rig.project(e.segs[i + 1]));
          if (r.d < CURVE_PX && (!hit || r.d < hit.d)) hit = { d: r.d, p: e.segs[i].clone().lerp(e.segs[i + 1], r.u) };
        }
        if (hit && !gone(m, hit.p)) lines.push({ ...hit, item: () => edgeItem(m, e, w.timeline) });
      }
    }
  }
  if (want('sketchCurve')) {
    for (const s of w.sketches) {
      for (const c of accept?.flat ? [] : wiresOf(s)) {
        if (accept?.straight && c.pts.length !== 2) continue;
        let hit: { d: number; p: THREE.Vector3 } | null = null;
        for (let i = 1; i < c.pts.length; i++) {
          const r = segDistance(x, y, rig.project(c.pts[i - 1]), rig.project(c.pts[i]));
          if (r.d < CURVE_PX && (!hit || r.d < hit.d)) hit = { d: r.d, p: c.pts[i - 1].clone().lerp(c.pts[i], r.u) };
        }
        if (hit) lines.push({ d: hit.d - 0.5, p: hit.p, item: () => sketchCurveItem(s, c.id, hit!.p) });
      }
      const at = s.basis.hit(rig.ray(x, y).ray);
      if (!at) continue;
      for (const c of s.detail.curves || []) {
        if (!isDrawn(c)) continue;
        if (accept?.straight && c.type !== 'line') continue;
        if (accept?.round && c.type !== 'circle' && c.type !== 'arc') continue;
        const q = closestOnCurve(c, at);
        if (!q) continue;
        const p = s.basis.to3(q.at);
        const scr = rig.project(p);
        const d = Math.hypot(scr.x - x, scr.y - y);
        if (d < CURVE_PX) lines.push({ d: d - 0.5, p, item: () => sketchCurveItem(s, String(c.id)), open: s.id === w.open });
      }
    }
  }
  lines.sort((a, b) => a.d - b.d);
  const shows = (l: (typeof lines)[number]) => l.open || isVisible(w, l.p);
  const seen = lines.findIndex(shows);
  if (seen >= 0) {
    let line = lines[seen];
    for (const l of lines.slice(seen + 1)) if (l.d < lines[seen].d + TIE && depth(l.p) < depth(line.p) - 1e-6 && shows(l)) line = l;
    return line.item();
  }

  // Faces and sketch regions
  const face = hitFace(ray, w.models, w.cut);
  let surface: { t: number; item: SelectionItem } | null = null;
  if (face && !face.inside) {
    const info = face.m.faces.get(face.face);
    // The copies of a simplified pattern have no faces to pick; they stand for the pattern.
    const pattern = !kinds || kinds.has('feature') ? patternItem(face.m, face.face, w.timeline) : null;
    if (pattern) surface = { t: face.t, item: pattern };
    if (want('face') && face.face >= 0) {
      const planar = info?.surface_type === 'plane';
      const ok = !(accept?.planar && !planar) && !(accept?.axial && !info?.cylinder) && !(accept?.round && !turned(info?.surface_type));
      if (ok) surface = { t: face.t, item: faceItem(face.m, face.face, w.timeline, face.at) };
    }
    if (!surface && face.face >= 0 && kinds?.has('feature')) {
      const f = faceItem(face.m, face.face, w.timeline);
      const name = featureName(w.timeline, f.feature ?? null);
      if (name) surface = { t: face.t, item: { kind: 'feature', id: name, label: name, feature: f.feature } };
    }
    if (!surface && kinds?.has('body')) surface = { t: face.t, item: bodyItem(face.m.snap.name) };
  }
  if (want('region')) {
    for (const s of w.sketches) {
      const at = s.basis.hit(ray);
      if (!at) continue;
      const t = s.basis.to3(at).sub(ray.origin).dot(ray.direction);
      // A region drawn on a face wins over that face.
      const eps = Math.max(0.05, 1 / rig.pose.ppm);
      if (face && t > face.t + eps) continue;
      if (surface && t > surface.t + eps) continue;
      for (const r of s.id === w.open ? drawnRegions(s.detail) : sketchRegions(s.detail)) {
        if (!insideRegion(at, r)) continue;
        surface = { t: t - eps, item: regionItem(s, r.key, r.point) };
        break;
      }
    }
  }
  if (surface) return surface.item;

  if (want('plane')) {
    let plane: { t: number; name: string } | null = null;
    for (const p of accept?.borders ? [] : w.planes) {
      const b = new Basis(p.frame);
      const at = b.hit(ray);
      if (at && Math.abs(b.n.dot(ray.direction)) > 0.02 && Math.abs(at[0]) <= p.half && Math.abs(at[1]) <= p.half) {
        const t = b.to3(at).sub(ray.origin).dot(ray.direction);
        if (!plane || t < plane.t) plane = { t, name: p.name };
      }
    }
    // Borders win: they are how you pick a plane that is seen edge-on or lies behind another.
    for (const p of w.planes) {
      const c = planeCorners(new Basis(p.frame), p.half).map((v) => rig.project(v));
      if (c.some((v, i) => segDistance(x, y, v, c[(i + 1) % 4]).d < 4)) plane = { t: 0, name: p.name };
    }
    if (plane && !(face && !kinds)) return planeItem(plane.name);
  }
  return null;
}

/** What a box is drawn around, or touches when it was drawn to the left. Only what can be seen counts. */
export function pickBox(w: PickWorld, b: Box, accept: Accept | null): SelectionItem[] {
  const kinds = accept ? new Set<SelectionKind>(accept.kinds) : null;
  const want = (k: SelectionKind) => (kinds ? kinds.has(k) : k === 'edge' || k === 'face' || k === 'vertex' || k === 'sketchCurve');
  const flat = (p: THREE.Vector3) => w.rig.project(p);
  const found: SelectionItem[] = [];
  const v = new THREE.Vector3();
  for (const m of w.models) {
    if (want('vertex')) for (const p of m.verts) if (boxed([flat(p)], b) && isVisible(w, p)) found.push(vertexItem(m, p));
    if (want('edge')) {
      for (const e of m.edges) {
        if ((accept?.straight && !e.dir) || (accept?.axial && !e.dir && !e.axis) || (accept?.round && !e.axis)) continue;
        if (!boxed(e.segs.map(flat), b, true)) continue;
        const i = (e.segs.length >> 2) * 2;
        if (isVisible(w, e.segs[i].clone().lerp(e.segs[i + 1], 0.5))) found.push(edgeItem(m, e, w.timeline));
      }
    }
    if (!want('face') && !want('body')) continue;
    const pos = m.geometry.getAttribute('position');
    const whole = b.x1 >= b.x0;
    const faces = new Map<number, boolean>();
    const seen = new Map<number, THREE.Vector3>();
    m.faceOf.forEach((f, i) => {
      const now = faces.get(f);
      if (now === !whole) return;
      const corners = [0, 1, 2].map((k) => v.fromBufferAttribute(pos, i * 3 + k).clone());
      if (!seen.has(f)) seen.set(f, corners[0].clone().add(corners[1]).add(corners[2]).divideScalar(3));
      const p = corners.map(flat);
      faces.set(f, boxed([...p, p[0]], b));
    });
    if (want('body')) {
      const all = [...faces.values()];
      if (whole ? all.every(Boolean) : all.some(Boolean)) found.push(bodyItem(m.snap.name));
      continue;
    }
    for (const [f, on] of faces) {
      if (f < 0) continue;
      const info = m.faces.get(f);
      if (!on || (accept?.planar && info?.surface_type !== 'plane') || (accept?.axial && !info?.cylinder) || (accept?.round && !turned(info?.surface_type)) || !isVisible(w, seen.get(f)!)) continue;
      found.push(faceItem(m, f, w.timeline, seen.get(f)));
    }
  }
  if (want('sketchCurve') && !accept?.flat) {
    for (const s of w.sketches) {
      for (const c of s.detail.curves || []) {
        if (!isDrawn(c) || (accept?.straight && c.type !== 'line')) continue;
        if (boxed(curvePoints(c).map((p) => flat(s.basis.to3(p))), b)) found.push(sketchCurveItem(s, String(c.id)));
      }
    }
  }
  return found;
}

/** Everything under the cursor, nearest first, whether or not something covers it. */
export function pickAll(w: PickWorld, x: number, y: number): SelectionItem[] {
  const { rig } = w;
  const ray = rig.ray(x, y).ray;
  const found: Array<{ t: number; item: SelectionItem }> = [];
  const at = (p: THREE.Vector3) => p.clone().sub(ray.origin).dot(ray.direction);
  const close = (p: THREE.Vector3, px: number) => {
    const s = rig.project(p);
    return Math.hypot(s.x - x, s.y - y) < px;
  };
  const along = (pts: THREE.Vector3[], step: number) => {
    let hit: { d: number; p: THREE.Vector3 } | null = null;
    for (let i = 0; i + 1 < pts.length; i += step) {
      const r = segDistance(x, y, rig.project(pts[i]), rig.project(pts[i + 1]));
      if (r.d < CURVE_PX && (!hit || r.d < hit.d)) hit = { d: r.d, p: pts[i].clone().lerp(pts[i + 1], r.u) };
    }
    return hit?.p;
  };
  const out = new THREE.Vector3();
  const reach = around(rig, ray, POINT_PX);
  for (const m of w.models) {
    if (!reach(m.box)) continue;
    const cuts = cutsOf(w.cut, m);
    const gone = (p: THREE.Vector3) => cuts.some((k) => k.distanceToPoint(p) < -1e-6);
    const faces = new Map<number, THREE.Vector3>();
    nearRay(m, ray, (a, b, c, i) => {
      if (!ray.intersectTriangle(a, b, c, false, out) || gone(out)) return;
      const old = faces.get(m.faceOf[i]);
      if (!old || at(out) < at(old)) faces.set(m.faceOf[i], out.clone());
    });
    for (const [f, p] of faces) {
      const item = f >= 0 ? faceItem(m, f, w.timeline, p) : patternItem(m, f, w.timeline);
      if (item && !found.some((x) => item.kind === 'feature' && x.item.id === item.id)) found.push({ t: at(p), item });
    }
    if (faces.size) found.push({ t: Math.min(...[...faces.values()].map(at)) + 1e-3, item: bodyItem(m.snap.name) });
    for (const e of m.edges) {
      const p = reach(boxOf(e)) && along(e.segs, 2);
      if (p && !gone(p)) found.push({ t: at(p) - 0.01, item: edgeItem(m, e, w.timeline) });
    }
    for (const v of m.verts) if (close(v, POINT_PX) && !gone(v)) found.push({ t: at(v) - 0.02, item: vertexItem(m, v) });
  }
  for (const s of w.sketches) {
    for (const k of s.detail.curves || []) {
      const p = isDrawn(k) && along(curvePoints(k).map((q) => s.basis.to3(q)), 1);
      if (p) found.push({ t: at(p) - 0.01, item: sketchCurveItem(s, String(k.id)) });
    }
    const hidden = hiddenPoints(s.detail);
    for (const k of s.detail.points || []) {
      const p = k.at && !hidden.has(String(k.id)) && s.basis.to3(k.at);
      if (p && close(p, POINT_PX)) found.push({ t: at(p) - 0.02, item: sketchPointItem(s, String(k.id)) });
    }
    for (const k of wiresOf(s)) {
      const p = along(k.pts, 1);
      if (p) found.push({ t: at(p) - 0.01, item: sketchCurveItem(s, k.id, p) });
    }
    const on = s.basis.hit(ray);
    const r = on && (s.id === w.open ? drawnRegions(s.detail) : sketchRegions(s.detail)).find((k) => insideRegion(on, k));
    if (r) found.push({ t: at(s.basis.to3(on!)) - 0.005, item: regionItem(s, r.key, r.point) });
  }
  for (const p of w.planes) {
    const basis = new Basis(p.frame);
    const on = basis.hit(ray);
    const edge = planeCorners(basis, p.half).map((v) => rig.project(v)).some((v, i, all) => segDistance(x, y, v, all[(i + 1) % 4]).d < 4);
    if ((on && Math.abs(on[0]) <= p.half && Math.abs(on[1]) <= p.half) || edge) found.push({ t: on ? at(basis.to3(on)) : 0, item: planeItem(p.name) });
  }
  if (w.originVisible && close(new THREE.Vector3(), POINT_PX)) found.push({ t: at(new THREE.Vector3()), item: ORIGIN_ITEM });
  return found.sort((p, q) => p.t - q.t).map((f) => f.item);
}

export const planeItem = (name: string): SelectionItem => ({
  kind: 'plane',
  id: name,
  label: ['Top', 'Front', 'Right'].includes(name) ? `${name} plane` : name,
});

export const regionItem = (s: { id: number; name: string }, key: string, point: [number, number]): SelectionItem => ({
  kind: 'region',
  id: `${s.id}:${key}`,
  label: `Face of ${s.name}`,
  sketch: s.id,
  regionKey: key,
  regionPoint: point,
  feature: s.id,
});

