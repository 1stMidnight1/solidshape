import * as THREE from 'three';
import type { Accept, SelectionItem, SelectionKind, TimelineItem } from '../types';
import { bodyItem, edgeItem, faceItem, featureName, vertexItem, type BodyModel } from './bodyModel';
import type { CameraRig } from './rig';
import { toCad } from './rig';
import type { PlaneDraw, SketchDraw } from './scene';
import { planeCorners } from './scene';
import { Basis, closestOnCurve, hiddenPoints, insideRegion, isDrawn, linePair, norm2, sketchRegions, sub2 } from './sketchGeom';

export interface PickWorld {
  rig: CameraRig;
  models: BodyModel[];
  planes: PlaneDraw[];
  sketches: SketchDraw[];
  timeline: TimelineItem[];
  originVisible: boolean;
  clip: THREE.Plane | null;
}

export const ORIGIN_ITEM: SelectionItem = { kind: 'origin', id: 'Origin', label: 'Origin', point: [0, 0, 0] };

const POINT_PX = 8;
const CURVE_PX = 6;

export interface FaceHit {
  m: BodyModel;
  face: number;
  at: THREE.Vector3;
  t: number;
}

export function hitFace(ray: THREE.Ray, models: BodyModel[], clip: THREE.Plane | null): FaceHit | null {
  let best: FaceHit | null = null;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (const m of models) {
    if (!ray.intersectsBox(m.box)) continue;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < m.faceOf.length; i++) {
      a.fromBufferAttribute(pos, i * 3);
      b.fromBufferAttribute(pos, i * 3 + 1);
      c.fromBufferAttribute(pos, i * 3 + 2);
      if (!ray.intersectTriangle(a, b, c, false, out)) continue;
      if (clip && clip.distanceToPoint(out) < 0) continue;
      const t = out.clone().sub(ray.origin).dot(ray.direction);
      if (!best || t < best.t) best = { m, face: m.faceOf[i], at: out.clone(), t };
    }
  }
  return best;
}

/** How far a line through a point runs until it has left every body, on the side with more material. */
export function throughAll(p: THREE.Vector3, normal: THREE.Vector3, models: BodyModel[]): number {
  let far = 0;
  for (const side of [-1, 1]) {
    const ray = new THREE.Ray(p.clone(), normal.clone().multiplyScalar(side));
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const out = new THREE.Vector3();
    for (const m of models) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < m.faceOf.length; i++) {
        v.forEach((q, k) => q.fromBufferAttribute(pos, i * 3 + k));
        if (ray.intersectTriangle(v[0], v[1], v[2], false, out)) far = Math.max(far, out.distanceTo(p));
      }
    }
  }
  return far;
}

/** Nothing nearer to the eye covers this model point. */
export function isVisible(w: PickWorld, p: THREE.Vector3): boolean {
  if (w.clip && w.clip.distanceToPoint(p) < -1e-6) return false;
  const s = w.rig.project(p);
  const ray = w.rig.ray(s.x, s.y).ray;
  const hit = hitFace(ray, w.models, w.clip);
  if (!hit) return true;
  const t = p.clone().sub(ray.origin).dot(ray.direction);
  return hit.t > t - Math.max(0.02, 1.5 / w.rig.pose.ppm);
}

function segDistance(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(a.x + dx * u - x, a.y + dy * u - y), u };
}

export function sketchCurveItem(s: SketchDraw, id: string): SelectionItem {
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

/** The best entity under the cursor that `accept` allows. Points win over edges, edges over faces, planes come last. */
export function pickAt(w: PickWorld, x: number, y: number, accept: Accept | null): SelectionItem | null {
  const { rig } = w;
  const kinds = accept ? new Set<SelectionKind>(accept.kinds) : null;
  const want = (k: SelectionKind) => (kinds ? kinds.has(k) : k !== 'body' && k !== 'feature' && k !== 'sketch');

  // Points
  let best: { d: number; p: THREE.Vector3; item: () => SelectionItem } | null = null;
  const near = (p: THREE.Vector3, item: () => SelectionItem) => {
    const s = rig.project(p);
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < POINT_PX && (!best || d < best.d) && isVisible(w, p)) best = { d, p, item };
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
        near(s.basis.to3(pt.at), () => ({
          kind: 'sketchPoint',
          id: `${s.id}:${pt.id}`,
          label: `Vertex of ${s.name}`,
          sketch: s.id,
          ref: String(pt.id),
          point: toCad(s.basis.to3(pt.at!)),
          feature: s.id,
        }));
      }
    }
  }
  if (want('vertex')) for (const m of w.models) for (const v of m.verts) near(v, () => vertexItem(m, v));
  if (best) return (best as { item: () => SelectionItem }).item();

  // Edges and sketch curves
  const lines: Array<{ d: number; p: THREE.Vector3; item: () => SelectionItem }> = [];
  if (want('edge')) {
    for (const m of w.models) {
      for (const e of m.edges) {
        if (accept?.straight && !e.dir) continue;
        if (accept?.axial && !e.dir && !e.axis) continue;
        let hit: { d: number; p: THREE.Vector3 } | null = null;
        for (let i = 0; i < e.segs.length; i += 2) {
          const r = segDistance(x, y, rig.project(e.segs[i]), rig.project(e.segs[i + 1]));
          if (r.d < CURVE_PX && (!hit || r.d < hit.d)) hit = { d: r.d, p: e.segs[i].clone().lerp(e.segs[i + 1], r.u) };
        }
        if (hit) lines.push({ ...hit, item: () => edgeItem(m, e, w.timeline) });
      }
    }
  }
  if (want('sketchCurve')) {
    for (const s of w.sketches) {
      const at = s.basis.hit(rig.ray(x, y).ray);
      if (!at) continue;
      for (const c of s.detail.curves || []) {
        if (!isDrawn(c)) continue;
        if (accept?.straight && c.type !== 'line') continue;
        const q = closestOnCurve(c, at);
        if (!q) continue;
        const p = s.basis.to3(q.at);
        const scr = rig.project(p);
        const d = Math.hypot(scr.x - x, scr.y - y);
        if (d < CURVE_PX) lines.push({ d: d - 0.5, p, item: () => sketchCurveItem(s, String(c.id)) });
      }
    }
  }
  lines.sort((a, b) => a.d - b.d);
  for (const l of lines) if (isVisible(w, l.p)) return l.item();

  // Faces and sketch regions
  const ray = rig.ray(x, y).ray;
  const face = hitFace(ray, w.models, w.clip);
  let surface: { t: number; item: SelectionItem } | null = null;
  if (face) {
    const info = face.m.faces.get(face.face);
    if (want('face')) {
      const planar = info?.surface_type === 'plane';
      const ok = !(accept?.planar && !planar) && !(accept?.axial && !info?.cylinder);
      if (ok) surface = { t: face.t, item: faceItem(face.m, face.face, w.timeline, face.at) };
    }
    if (!surface && kinds?.has('feature')) {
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
      for (const r of sketchRegions(s.detail)) {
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

