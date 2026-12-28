import * as THREE from 'three';
import type { BodySnapshot, EdgeInfo, FaceInfo, SelectionItem, TimelineItem, Vec3 } from '../types';
import { toCad, toThree } from './rig';

export interface EdgeModel {
  info: EdgeInfo;
  /** Consecutive pairs of points, three.js space. */
  segs: THREE.Vector3[];
  /** Direction, when the edge is straight. */
  dir: Vec3 | null;
  /** Centre line, when the edge is circular. */
  axis: { origin: Vec3; dir: Vec3 } | null;
}

/** A body prepared for drawing and picking. */
export interface BodyModel {
  snap: BodySnapshot;
  geometry: THREE.BufferGeometry;
  /** Face index of each triangle. */
  faceOf: number[];
  /** The space each run of `RUN` triangles takes up, so that a ray skips most of them. */
  runs: THREE.Box3[];
  faces: Map<number, FaceInfo>;
  edges: EdgeModel[];
  /** Every visible edge as segment pairs. */
  outline: number[];
  threads: number[];
  verts: THREE.Vector3[];
  box: THREE.Box3;
}

const RUN = 64;

/** Calls `each` with the corners of every triangle near the ray; the corners are only good until the next call. */
export function nearRay(m: BodyModel, ray: THREE.Ray, each: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, i: number) => void) {
  const pos = m.geometry.getAttribute('position');
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  m.runs.forEach((box, r) => {
    if (!ray.intersectsBox(box)) return;
    const end = Math.min(m.faceOf.length, (r + 1) * RUN);
    for (let i = r * RUN; i < end; i++) {
      a.fromBufferAttribute(pos, i * 3);
      b.fromBufferAttribute(pos, i * 3 + 1);
      c.fromBufferAttribute(pos, i * 3 + 2);
      each(a, b, c, i);
    }
  });
}

/** Boxes a hair larger than the triangles in them, since a flat one is easily missed. */
function runBoxes(pos: number[]): THREE.Box3[] {
  const out: THREE.Box3[] = [];
  for (let i = 0; i < pos.length; i += RUN * 9) out.push(new THREE.Box3().setFromArray(pos.slice(i, i + RUN * 9)).expandByScalar(1e-3));
  return out;
}

export function splitTopLevel(name: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < name.length; i++) {
    if (name[i] === '(') depth++;
    else if (name[i] === ')') depth--;
    else if (name[i] === '|' && depth === 0) {
      parts.push(name.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(name.slice(start));
  return parts;
}

/** The crest of a thread, as a line wound round the face it stands on. */
function threadLine(t: NonNullable<BodySnapshot['threads']>[number]): number[] {
  const TURN = 32;
  const axis = toThree(t.axis).normalize();
  const x = new THREE.Vector3(Math.abs(axis.x) < 0.9 ? 1 : 0, Math.abs(axis.x) < 0.9 ? 0 : 1, 0).cross(axis).normalize();
  const y = axis.clone().cross(x).multiplyScalar(t.hand === 'left' ? -1 : 1);
  const o = toThree(t.axis_point);
  const [from, long] = [Math.min(t.start, t.end), Math.abs(t.end - t.start)];
  const n = Math.min(Math.floor((long / t.pitch) * TURN), 400 * TURN);
  // Clear of the flat facets the face is drawn with.
  const r = t.radius * (t.internal ? 0.985 : 1.004);
  const at = (i: number) => {
    const a = (i / TURN) * Math.PI * 2;
    return o.clone().addScaledVector(axis, from + (i / TURN) * t.pitch).addScaledVector(x, r * Math.cos(a)).addScaledVector(y, r * Math.sin(a));
  };
  const out: number[] = [];
  let p = at(0);
  for (let i = 1; i <= n; i++) {
    const q = at(i);
    out.push(p.x, p.y, p.z, q.x, q.y, q.z);
    p = q;
  }
  return out;
}

const cache = new WeakMap<BodySnapshot, BodyModel>();
/** By its points: another name or colour leaves the shape as it is. */
const byShape = new WeakMap<Vec3[], BodyModel>();

export function bodyModel(snap: BodySnapshot): BodyModel {
  const hit = cache.get(snap);
  if (hit) return hit;
  const twin = byShape.get(snap.positions);
  if (twin && twin.snap.faces === snap.faces) {
    const m = { ...twin, snap };
    cache.set(snap, m);
    return m;
  }

  const P = snap.positions.map(toThree);
  const faces = new Map(snap.faces.map((f) => [f.index, f]));
  const pos: number[] = [];
  const nor: number[] = [];
  const faceOf: number[] = [];

  // Curved faces without an analytic normal: average the triangle normals around each vertex, per face.
  const sums = new Map<string, THREE.Vector3>();
  const keyOf = (f: number, p: THREE.Vector3) => `${f}|${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)},${Math.round(p.z * 1e3)}`;
  const triNormal: THREE.Vector3[] = [];
  snap.triangles.forEach((t, i) => {
    const [a, b, c] = t.map((k) => P[k]);
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
    const f = snap.triFaceIds[i] ?? -1;
    if (faces.get(f)?.surface_type !== 'plane') {
      for (const p of [a, b, c]) {
        const k = keyOf(f, p);
        const s = sums.get(k);
        if (s) s.add(n);
        else sums.set(k, n.clone());
      }
    }
    triNormal.push(n.clone().normalize());
  });

  snap.triangles.forEach((t, i) => {
    const f = snap.triFaceIds[i] ?? -1;
    const info = faces.get(f);
    const n = triNormal[i];
    faceOf.push(f);
    for (const k of t) {
      const p = P[k];
      pos.push(p.x, p.y, p.z);
      let v = n;
      if (info?.surface_type === 'cylinder' && info.cylinder) {
        const o = toThree(info.cylinder.origin);
        const d = toThree(info.cylinder.axis).normalize();
        const r = p.clone().sub(o);
        v = r.addScaledVector(d, -r.dot(d)).normalize();
        if (v.dot(n) < 0) v.negate();
      } else if (info && info.surface_type !== 'plane') {
        v = (sums.get(keyOf(f, p)) || n).clone().normalize();
      }
      nor.push(v.x, v.y, v.z);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));

  const rim = openRim(snap);
  const edges: EdgeModel[] = [];
  const vmap = new Map<string, THREE.Vector3>();
  const polyByIndex = new Map(snap.edgePolylines.map((e) => [e.index, e.segments]));
  for (const info of snap.edges) {
    // A name with one face in it is the seam of a closed surface, not an edge anyone drew.
    const segs = (polyByIndex.get(info.index) || []).flatMap(([a, b]) => [toThree(a), toThree(b)]);
    if (!segs.length || (splitTopLevel(info.name || '').length < 2 && !rim(segs))) continue;
    let total = 0;
    for (let i = 0; i < segs.length; i += 2) total += segs[i].distanceTo(segs[i + 1]);
    let dir: Vec3 | null = null;
    if (info.start && info.end) {
      const s = toThree(info.start);
      const e = toThree(info.end);
      const chord = s.distanceTo(e);
      if (chord > 1e-4 && Math.abs(chord - (info.length ?? total)) < chord * 1e-4 + 1e-4) {
        dir = toCad(e.clone().sub(s).normalize());
      }
      for (const v of [s, e]) {
        if (chord < 1e-4) continue;
        vmap.set(`${Math.round(v.x * 1e3)},${Math.round(v.y * 1e3)},${Math.round(v.z * 1e3)}`, v);
      }
    }
    edges.push({ info, segs, dir, axis: dir ? null : circleAxis(segs) });
  }

  const model: BodyModel = {
    snap,
    threads: (snap.threads || []).flatMap(threadLine),
    geometry,
    faceOf,
    runs: runBoxes(pos),
    faces,
    edges,
    outline: snap.edgeSegments.flatMap(([a, b]) => [...toThree(a).toArray(), ...toThree(b).toArray()]),
    verts: [...vmap.values()],
    box: new THREE.Box3().setFromPoints(P),
  };
  cache.set(snap, model);
  byShape.set(snap.positions, model);
  return model;
}

/** Tells the open border of a surface, where the mesh has a triangle on one side only. */
function openRim(snap: BodySnapshot): (segs: THREE.Vector3[]) => boolean {
  if (snap.volumeMm3 != null) return () => false;
  const key = (p: Vec3) => p.map((c) => Math.round(c * 1e3)).join(',');
  const sides = new Map<string, [THREE.Vector3, THREE.Vector3] | null>();
  for (const t of snap.triangles) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [snap.positions[t[k]], snap.positions[t[(k + 1) % 3]]];
      const id = [key(a), key(b)].sort().join('|');
      sides.set(id, sides.has(id) ? null : [toThree(a), toThree(b)]);
    }
  }
  const open = [...sides.values()].filter((s): s is [THREE.Vector3, THREE.Vector3] => Boolean(s)).map(([a, b]) => new THREE.Line3(a, b));
  const near = new THREE.Vector3();
  return (segs) => {
    const i = Math.floor(segs.length / 4) * 2;
    const mid = segs[i].clone().lerp(segs[i + 1], 0.5);
    const slack = segs[i].distanceTo(segs[i + 1]) * 0.1 + 0.02;
    return open.some((l) => l.closestPointToPoint(mid, true, near).distanceTo(mid) < slack);
  };
}

function circleAxis(segs: THREE.Vector3[]): { origin: Vec3; dir: Vec3 } | null {
  if (segs.length < 6) return null;
  const a = segs[0];
  const b = segs[Math.floor(segs.length / 3)];
  const c = segs[Math.floor((segs.length * 2) / 3)];
  const ab = b.clone().sub(a);
  const ac = c.clone().sub(a);
  const n = new THREE.Vector3().crossVectors(ab, ac);
  const nn = n.lengthSq();
  if (nn < 1e-10) return null;
  const center = a
    .clone()
    .add(
      new THREE.Vector3()
        .crossVectors(n, ab)
        .multiplyScalar(ac.lengthSq())
        .add(new THREE.Vector3().crossVectors(ac, n).multiplyScalar(ab.lengthSq()))
        .divideScalar(2 * nn)
    );
  const r = center.distanceTo(a);
  for (const p of segs) if (Math.abs(p.distanceTo(center) - r) > r * 0.01 + 1e-3) return null;
  return { origin: toCad(center), dir: toCad(n.normalize()) };
}

/** Topology names embed the features that made them; the latest one owns the entity. */
export function ownerFeature(name: string | undefined): number | null {
  let best: number | null = null;
  for (const m of String(name || '').matchAll(/F(\d+)/g)) best = Math.max(best ?? 0, Number(m[1]));
  return best;
}

export function featureName(timeline: TimelineItem[], id: number | null): string | null {
  return timeline.find((t) => t.id === id)?.name ?? null;
}

/* ---------------------------------------------------------------- selection items */

export function faceItem(m: BodyModel, face: number, timeline: TimelineItem[], at?: THREE.Vector3): SelectionItem {
  const f = m.faces.get(face);
  const cyl = f?.cylinder;
  return {
    kind: 'face',
    id: `${m.snap.name}/${f?.name ?? face}`,
    label: `Face of ${featureName(timeline, ownerFeature(f?.name)) ?? m.snap.name}`,
    body: m.snap.name,
    index: face,
    ref: f?.name,
    normal: f?.plane_normal ?? undefined,
    point: at ? toCad(at) : f?.point ?? f?.centroid,
    surfaceType: f?.surface_type,
    axis: cyl ? { origin: cyl.origin, dir: cyl.axis } : undefined,
    feature: ownerFeature(f?.name) ?? undefined,
  };
}

export function edgeItem(m: BodyModel, e: EdgeModel, timeline: TimelineItem[]): SelectionItem {
  return {
    kind: 'edge',
    id: `${m.snap.name}/${e.info.name}#${e.info.index}`,
    label: `Edge of ${featureName(timeline, ownerFeature(e.info.name)) ?? m.snap.name}`,
    body: m.snap.name,
    index: e.info.index,
    ref: e.info.name,
    point: e.info.mid,
    dir: e.dir ?? undefined,
    axis: e.axis ?? undefined,
    ends: e.dir && e.info.start && e.info.end ? [e.info.start, e.info.end] : undefined,
    rim: e.axis ? e.info.mid : undefined,
    feature: ownerFeature(e.info.name) ?? undefined,
  };
}

export function vertexItem(m: BodyModel, v: THREE.Vector3): SelectionItem {
  const at = toCad(v);
  return {
    kind: 'vertex',
    id: `${m.snap.name}@${at.map((c) => c.toFixed(3)).join(',')}`,
    label: `Vertex of ${m.snap.name}`,
    body: m.snap.name,
    // The edges that meet there tell it apart when the part changes.
    ref: m.edges.filter((e) => [e.info.start, e.info.end].some((p) => p && toThree(p).distanceTo(v) < 1e-3)).map((e) => e.info.name).join(' + '),
    point: at,
  };
}

export const bodyItem = (name: string): SelectionItem => ({ kind: 'body', id: name, label: name, body: name });

/** A selected face or edge as it is now: indices move between rebuilds, names mostly do not. */
export function findFace(models: BodyModel[], s: SelectionItem): { m: BodyModel; face: number } | null {
  const m = models.find((x) => x.snap.name === s.body);
  if (!m) return null;
  for (const f of m.faces.values()) if (f.name === s.ref) return { m, face: f.index };
  return s.index != null && m.faces.has(s.index) ? { m, face: s.index } : null;
}
export function findEdge(models: BodyModel[], s: SelectionItem): { m: BodyModel; e: EdgeModel } | null {
  const m = models.find((x) => x.snap.name === s.body);
  if (!m) return null;
  const named = m.edges.filter((e) => e.info.name === s.ref);
  // Two edges can share a name (both sides of a slot): the one nearest the old pick is meant.
  const near = (e: EdgeModel) => (s.point && e.info.mid ? toThree(e.info.mid).distanceTo(toThree(s.point)) : 0);
  named.sort((a, b) => near(a) - near(b));
  const e = named[0] ?? m.edges.find((x) => x.info.index === s.index);
  return e ? { m, e } : null;
}
