import * as THREE from 'three';
import { corners, edgePoints, type Mesh } from '../mesh';
import type { Axis, BodySnapshot, Copies, EdgeInfo, FaceInfo, SelectionItem, TimelineItem, Vec3 } from '../types';
import { creased } from './creases';
import { drawCopies, type Added } from './copies';
import { toCad, toThree } from './rig';

export interface EdgeModel {
  info: EdgeInfo;
  /** Consecutive pairs of points, three.js space. */
  segs: THREE.Vector3[];
  /** Direction, when the edge is straight. */
  dir: Vec3 | null;
  /** Centre line, when the edge is circular. */
  axis: Axis | null;
  /** The space it takes up, once asked for. */
  box?: THREE.Box3;
}

/** A body prepared for drawing and picking. */
export interface BodyModel {
  snap: BodySnapshot;
  geometry: THREE.BufferGeometry;
  /** Face index of each triangle. Below -1 it belongs to a copy that is only drawn (see `seedOf`). */
  faceOf: Int32Array;
  /** The space each run of `RUN` triangles takes up, so that a ray skips most of them. */
  runs: THREE.Box3[];
  faces: Map<number, FaceInfo>;
  edges: EdgeModel[];
  /** Every visible edge as segment pairs. */
  outline: Float32Array;
  /** Tells for each segment of the outline whether the faces beside it run into each other smoothly. */
  smooth: () => boolean[];
  threads: Float32Array;
  verts: THREE.Vector3[];
  box: THREE.Box3;
  /** The simplified pattern of each stretch at the end of the outline. */
  by?: Int32Array;
  /** Of each simplified pattern, how many copies are drawn and how many have no place in it; and what they add to its volume. */
  copied?: number[];
  missed?: number[];
  added?: Added;
}

/** Triangles to a run. */
export const RUN = 64;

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

const [E1, E2, H, Q] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
/** Where a ray meets a triangle, from either side. A hair wider than the triangle, so that nothing slips through where two of them meet. */
export function meets(ray: THREE.Ray, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, out: THREE.Vector3): boolean {
  const HAIR = 1e-5;
  E1.subVectors(b, a);
  E2.subVectors(c, a);
  H.crossVectors(ray.direction, E2);
  const det = E1.dot(H);
  if (Math.abs(det) < 1e-12) return false;
  Q.subVectors(ray.origin, a);
  const u = Q.dot(H) / det;
  if (u < -HAIR || u > 1 + HAIR) return false;
  Q.cross(E1);
  const v = ray.direction.dot(Q) / det;
  if (v < -HAIR || u + v > 1 + HAIR) return false;
  const t = E2.dot(Q) / det;
  if (t < 0) return false;
  ray.at(t, out);
  return true;
}

/** Boxes a hair larger than the triangles in them, since a flat one is easily missed. */
function runBoxes(pos: Float32Array): THREE.Box3[] {
  const out: THREE.Box3[] = [];
  for (let i = 0; i < pos.length; i += RUN * 9) out.push(new THREE.Box3().setFromArray(pos.subarray(i, i + RUN * 9)).expandByScalar(1e-3));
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

/**
 * The corners and normals of every triangle, in three.js space. Plain numbers throughout: a part can have tens of
 * thousands of triangles, and this runs for every preview of it.
 */
function shape(snap: BodySnapshot, faces: Map<number, FaceInfo>) {
  const { points: P, tris: T, faceOf } = snap.mesh;
  const count = faceOf.length;
  const pos = new Float32Array(count * 9);
  const nor = new Float32Array(count * 9);
  // Points in the same place count as one, whichever triangle they came with.
  const same = new Int32Array(P.length / 3).fill(-1);
  const places = new Map<string, number>();
  const place = (k: number) => {
    if (same[k] >= 0) return same[k];
    const id = `${Math.round(P[k * 3] * 1e3)},${Math.round(P[k * 3 + 1] * 1e3)},${Math.round(P[k * 3 + 2] * 1e3)}`;
    let at = places.get(id);
    if (at === undefined) places.set(id, (at = places.size));
    return (same[k] = at);
  };
  // Curved faces without an analytic normal: add up the triangle normals around each point, per face.
  const slots = new Map<number, number>();
  const sums: number[] = [];
  const corner = new Int32Array(count * 3).fill(-1);

  let known: number | null = null;
  let info: FaceInfo | undefined;
  let round = false;
  let ox = 0, oy = 0, oz = 0, dx = 0, dy = 0, dz = 0;
  const put = (at: number, x: number, y: number, z: number) => {
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    nor[at] = x / l;
    nor[at + 1] = y / l;
    nor[at + 2] = z / l;
  };
  for (let i = 0; i < count; i++) {
    const f = faceOf[i];
    if (f !== known) {
      known = f;
      info = faces.get(f);
      round = info?.surface_type === 'cylinder' && Boolean(info.cylinder);
      if (info?.cylinder) {
        const [o, d] = [info.cylinder.origin, info.cylinder.axis];
        const l = Math.hypot(d[0], d[1], d[2]) || 1;
        [ox, oy, oz, dx, dy, dz] = [o[0], o[2], -o[1], d[0] / l, d[2] / l, -d[1] / l];
      }
    }
    const a = T[i * 3] * 3, b = T[i * 3 + 1] * 3, c = T[i * 3 + 2] * 3;
    const ax = P[a], ay = P[a + 2], az = -P[a + 1];
    const ux = P[b] - ax, uy = P[b + 2] - ay, uz = -P[b + 1] - az;
    const vx = P[c] - ax, vy = P[c + 2] - ay, vz = -P[c + 1] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      const at = i * 9 + k * 3;
      const x = P[p], y = P[p + 2], z = -P[p + 1];
      pos[at] = x;
      pos[at + 1] = y;
      pos[at + 2] = z;
      if (round) {
        const rx = x - ox, ry = y - oy, rz = z - oz;
        const along = rx * dx + ry * dy + rz * dz;
        const qx = rx - along * dx, qy = ry - along * dy, qz = rz - along * dz;
        const way = qx * nx + qy * ny + qz * nz < 0 ? -1 : 1;
        put(at, way * qx, way * qy, way * qz);
      } else {
        put(at, nx, ny, nz);
        if (!info || info.surface_type === 'plane') continue;
        const key = place(T[i * 3 + k]) * 65536 + f;
        let s = slots.get(key);
        if (s === undefined) {
          slots.set(key, (s = sums.length));
          sums.push(0, 0, 0);
        }
        sums[s] += nx;
        sums[s + 1] += ny;
        sums[s + 2] += nz;
        corner[i * 3 + k] = s;
      }
    }
  }
  for (let i = 0; i < corner.length; i++) {
    const s = corner[i];
    if (s >= 0) put(i * 3, sums[s], sums[s + 1], sums[s + 2]);
  }
  return { pos, nor };
}

const cache = new WeakMap<BodySnapshot, BodyModel>();
/** By its points: another name or colour leaves the shape as it is. */
const byShape = new WeakMap<Mesh, BodyModel>();

export function bodyModel(snap: BodySnapshot): BodyModel {
  const hit = cache.get(snap);
  if (hit) return hit;
  const plain = asDrawn(snap);
  const drawn = snap.copies?.length ? withCopies(plain, snap.copies) : plain;
  const m = snap.place ? placed(drawn, snap, snap.place) : drawn.snap === snap ? drawn : { ...drawn, snap };
  cache.set(snap, m);
  return m;
}

/** Whether a face belongs to what a simplified pattern copies. */
export const isSeed = (c: Copies, face: string) => (c.features ? c.features.includes(ownerFeature(face) as number) : Boolean(c.faces?.includes(face)));
const copied = new WeakMap<BodyModel, { key: string; m: BodyModel }>();
/** The same part with the copies of its simplified patterns. */
function withCopies(m: BodyModel, copies: Copies[]): BodyModel {
  const key = JSON.stringify(copies);
  const hit = copied.get(m);
  if (hit?.key === key) return hit.m;
  const d = drawCopies(m, copies, isSeed);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(d.pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(d.nor, 3));
  const outline = new Float32Array(m.outline.length + d.outline.length);
  outline.set(m.outline);
  outline.set(d.outline, m.outline.length);
  const made: BodyModel = {
    ...m, geometry, faceOf: d.faceOf, runs: runBoxes(d.pos), outline, box: new THREE.Box3().setFromArray(d.pos), copied: d.copied, missed: d.missed, added: d.added, by: d.by,
    smooth: once(() => {
      const own = m.smooth();
      return [...own, ...Array.from(d.like, (i) => own[i])];
    }),
  };
  copied.set(m, { key, m: made });
  return made;
}

/** The same part where an instance of it stands. */
function placed(m: BodyModel, snap: BodySnapshot, place: number[]): BodyModel {
  const at = new THREE.Matrix4().fromArray(place);
  // From the model's axes to those of the view and back.
  const turn = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
  const view = turn.clone().multiply(at).multiply(turn.clone().transpose());
  const v = new THREE.Vector3();
  const point = <T extends Vec3 | null | undefined>(p: T): T => (p ? (v.set(...(p as Vec3)).applyMatrix4(at).toArray() as T) : p);
  const way = <T extends Vec3 | null | undefined>(p: T): T => (p ? (v.set(...(p as Vec3)).transformDirection(at).toArray() as T) : p);
  const line = (p: Float32Array) => {
    const out = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(view).toArray(out, i);
    return out;
  };
  const geometry = m.geometry.clone().applyMatrix4(view);
  const pos = geometry.getAttribute('position').array as Float32Array;
  return {
    ...m,
    snap,
    geometry,
    runs: runBoxes(pos),
    faces: new Map([...m.faces].map(([k, f]) => [k, { ...f, centroid: point(f.centroid), point: point(f.point), plane_normal: way(f.plane_normal), ...(f.cylinder ? { cylinder: { ...f.cylinder, origin: point(f.cylinder.origin), axis: way(f.cylinder.axis) } } : {}) }])),
    edges: m.edges.map((e) => ({
      info: { ...e.info, start: point(e.info.start), end: point(e.info.end), mid: point(e.info.mid) },
      segs: e.segs.map((p) => p.clone().applyMatrix4(view)),
      dir: way(e.dir),
      axis: e.axis && { ...e.axis, origin: point(e.axis.origin), dir: way(e.axis.dir) },
    })),
    outline: line(m.outline),
    threads: line(m.threads),
    verts: m.verts.map((p) => p.clone().applyMatrix4(view)),
    box: new THREE.Box3().setFromArray(pos),
  };
}

function asDrawn(snap: BodySnapshot): BodyModel {
  const twin = byShape.get(snap.mesh);
  if (twin && twin.snap.faces === snap.faces) return twin;

  const faces = new Map(snap.faces.map((f) => [f.index, f]));
  const named = new Map(snap.faces.map((f) => [f.name, f]));
  const { mesh } = snap;
  const { pos, nor: plain } = shape(snap, faces);
  const meshed = snap.isMesh ? creased(pos) : null;
  const nor = meshed?.nor ?? plain;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));

  let rim: ReturnType<typeof openRim> | null = null;
  const edges: EdgeModel[] = [];
  const vmap = new Map<string, THREE.Vector3>();
  for (const [n, info] of snap.edges.entries()) {
    // A name with one face in it is the seam of a closed surface, not an edge anyone drew.
    const segs = edgePoints(mesh, info, n).map(toThree);
    if (!segs.length || (splitTopLevel(info.name || '').length < 2 && !(rim ??= openRim(snap))(segs))) continue;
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
    edges.push({ info, segs, dir, axis: dir ? null : exactAxis(info, circleAxis(segs), named) });
  }

  const model: BodyModel = {
    snap,
    threads: new Float32Array((snap.threads || []).flatMap(threadLine)),
    geometry,
    faceOf: mesh.faceOf,
    runs: runBoxes(pos),
    faces,
    edges,
    outline: meshed?.lines ?? outlineOf(mesh),
    smooth: once(() => (meshed ? new Array(meshed.lines.length / 6).fill(false) : smoothEdges(snap, faces, nor))),
    verts: [...vmap.values()],
    box: new THREE.Box3().setFromArray(pos),
  };
  byShape.set(snap.mesh, model);
  return model;
}

function outlineOf({ points: P, sides }: Mesh): Float32Array {
  const out = new Float32Array((sides.length / 4) * 6);
  for (let i = 0, at = 0; i < sides.length; i += 4) {
    for (const p of [sides[i] * 3, sides[i + 1] * 3]) {
      out[at++] = P[p];
      out[at++] = P[p + 2];
      out[at++] = -P[p + 1];
    }
  }
  return out;
}

function once<T>(make: () => T): () => T {
  let made: T | undefined;
  return () => (made ??= make());
}

/** The exact normal of a face at a point on it, pointing to either side; null where only the triangles tell. */
function normalAt(f: FaceInfo | undefined, at: Vec3): THREE.Vector3 | null {
  if (!f) return null;
  if (f.plane_normal) return new THREE.Vector3(...f.plane_normal).normalize();
  const p = new THREE.Vector3(...at);
  if (f.sphere) return p.sub(new THREE.Vector3(...f.sphere.center)).normalize();
  const round = f.cylinder ? { from: f.cylinder.origin, axis: f.cylinder.axis } : f.cone ? { from: f.cone.apex, axis: f.cone.axis } : f.torus && { from: f.torus.center, axis: f.torus.axis };
  if (!round) return null;
  const axis = new THREE.Vector3(...round.axis).normalize();
  p.sub(new THREE.Vector3(...round.from));
  const out = p.clone().addScaledVector(axis, -p.dot(axis)).normalize();
  if (f.torus) return p.addScaledVector(out, -f.torus.major).normalize();
  if (f.cone) {
    const half = THREE.MathUtils.degToRad(f.cone.half_angle_deg);
    return out.multiplyScalar(Math.cos(half)).addScaledVector(axis, -Math.sin(half));
  }
  return out;
}

/** Only asked for when tangent edges are to look different, as it goes through every triangle. */
function smoothEdges({ mesh }: BodySnapshot, faces: Map<number, FaceInfo>, nor: Float32Array): boolean[] {
  const pointAt = (k: number): Vec3 => [mesh.points[k * 3], mesh.points[k * 3 + 1], mesh.points[k * 3 + 2]];
  const sides = Array.from({ length: mesh.sides.length / 4 }, (_, i) => {
    const [a, b, fa, fb] = mesh.sides.subarray(i * 4, i * 4 + 4);
    return [pointAt(a), pointAt(b), fa, fb] as const;
  });
  const key = (p: Vec3, face: number) => `${Math.round(p[0] * 1e3)},${Math.round(p[1] * 1e3)},${Math.round(p[2] * 1e3)},${face}`;
  /** Where the normal of a face at a point of its border is to be found. */
  const at = new Map<string, number>();
  for (const [a, b, fa, fb] of sides) for (const p of [a, b]) for (const f of [fa, fb]) at.set(key(p, f), -1);
  mesh.tris.forEach((p, i) => {
    const id = key(pointAt(p), mesh.faceOf[Math.floor(i / 3)]);
    if (at.has(id)) at.set(id, i * 3);
  });
  return sides.map(([a, b, fa, fb]) => {
    if (fa < 0 || fb < 0) return false;
    return [a, b].every((p) => {
      const [m, n] = [fa, fb].map((f) => {
        const i = at.get(key(p, f))!;
        const drawn = i < 0 ? null : toCadVector(nor[i], nor[i + 1], nor[i + 2]);
        const exact = normalAt(faces.get(f), p);
        // The triangles know which side is out.
        if (exact && drawn && exact.dot(drawn) < 0) exact.negate();
        return { v: exact ?? drawn, exact: Boolean(exact) };
      });
      // Normals taken from triangles lean a little at the border of a face.
      return Boolean(m.v && n.v) && m.v!.dot(n.v!) > Math.cos(THREE.MathUtils.degToRad(m.exact && n.exact ? 2 : 14));
    });
  });
}
const toCadVector = (x: number, y: number, z: number) => new THREE.Vector3(x, -z, y);

const parted = new WeakMap<Float32Array, { sharp: Float32Array; tangent: Float32Array }>();
/** The outline in two: the edges one can feel, and those where a face runs smoothly into the next. */
export function partOutline(m: BodyModel): { sharp: Float32Array; tangent: Float32Array } {
  let out = parted.get(m.outline);
  if (!out) {
    const smooth = m.smooth();
    const of = (on: boolean) => m.outline.filter((_, i) => smooth[Math.floor(i / 6)] === on);
    parted.set(m.outline, (out = { sharp: of(false), tangent: of(true) }));
  }
  return out;
}

/** Tells the open border of a surface, where the mesh has a triangle on one side only. */
function openRim(snap: BodySnapshot): (segs: THREE.Vector3[]) => boolean {
  if (snap.volumeMm3 != null) return () => false;
  const key = (p: Vec3) => p.map((c) => Math.round(c * 1e3)).join(',');
  const sides = new Map<string, [THREE.Vector3, THREE.Vector3] | null>();
  for (const t of corners(snap)) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [t[k], t[(k + 1) % 3]];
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
  // The segments come in any order: the point furthest from the first, then the one furthest from both.
  const a = segs[0];
  const furthest = (far: (p: THREE.Vector3) => number) => segs.reduce((best, p) => (far(p) > far(best) ? p : best));
  const b = furthest((p) => p.distanceToSquared(a));
  const c = furthest((p) => Math.min(p.distanceToSquared(a), p.distanceToSquared(b)));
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

/** The axis from the engine's own numbers: what is drawn is rounded, and parts placed by it would be off a little. */
function exactAxis(info: EdgeInfo, drawn: Axis | null, named: Map<string, FaceInfo>): Axis | null {
  if (!drawn || !info.start || !info.end || !info.mid) return drawn;
  const [a, m, b] = [info.start, info.mid, info.end].map(toThree);
  const whole = a.distanceTo(b) <= 1e-6;
  const center = whole ? a.clone().add(m).multiplyScalar(0.5) : null;
  const k = center ? { origin: toCad(center), dir: drawn.dir } : circleAxis([a, a, m, m, b, b]);
  if (!k || (center && center.distanceTo(toThree(drawn.origin)) > 1e-2)) return drawn;
  // Which way it faces, the flat face beside it tells, or else the round one: the order it is drawn in changes.
  const d = toThree(k.dir);
  const names = splitTopLevel(info.name || '');
  const beside = names.flatMap((n) => named.get(n) ?? []);
  for (const n of [...beside.map((f) => f.plane_normal), ...beside.map((f) => f.cylinder?.axis)]) {
    const way = n && toThree(n).normalize();
    if (way && Math.abs(way.dot(d)) > 0.9999) return { origin: k.origin, dir: toCad(center ? way : way.dot(d) < 0 ? d.negate() : d), sure: true };
  }
  return k;
}

/** Hidden step -> the feature it belongs to. */
let steps = new Map<number, number>();
export function noteSteps(timeline: TimelineItem[]) {
  steps = new Map(timeline.flatMap((t) => (t.partOf == null ? [] : [[t.id, t.partOf]])));
}

/** Topology names embed the features that made them; the latest one owns the entity, or the feature it is a hidden step of. */
export function ownerFeature(name: string | undefined): number | null {
  let best: number | null = null;
  for (const m of String(name || '').matchAll(/F(\d+)/g)) best = Math.max(best ?? 0, Number(m[1]));
  return best == null ? null : (steps.get(best) ?? best);
}

export function featureName(timeline: TimelineItem[], id: number | null): string | null {
  return timeline.find((t) => t.id === id)?.name ?? null;
}

/* ---------------------------------------------------------------- selection items */

/** What a face or edge is named after: the feature that made it, in an assembly the instance. */
const owner = (m: BodyModel, name: string | undefined, timeline: TimelineItem[]) => (m.snap.instance == null && featureName(timeline, ownerFeature(name))) || m.snap.name;

export function faceItem(m: BodyModel, face: number, timeline: TimelineItem[], at?: THREE.Vector3): SelectionItem {
  const f = m.faces.get(face);
  const cyl = f?.cylinder;
  return {
    kind: 'face',
    id: `${m.snap.name}/${f?.name ?? face}`,
    label: `Face of ${owner(m, f?.name, timeline)}`,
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
    label: `Edge of ${owner(m, e.info.name, timeline)}`,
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

/** Names without the numbers that tell several of one name apart, and then without the neighbours that are named for the same reason. */
const LOOSER = [(name: string) => name, (name: string) => name.replace(/#\d+(?=\||$)/g, ''), (name: string) => name.replace(/#\[[^\]]*\]/g, '').replace(/#\d+(?=\||$)/g, '')];
/**
 * What a pick means now: indices move between rebuilds, names mostly do not. A face that falls into two gets a number
 * for each, so the one nearest to the old pick is meant. The index only counts for something that lies where it was.
 */
function meant<T>(list: T[], s: SelectionItem, nameOf: (x: T) => string | undefined, at: (x: T) => Vec3 | null | undefined, indexOf: (x: T) => number): T | null {
  const far = (x: T) => {
    const p = at(x);
    return s.point && p ? Math.hypot(...p.map((v, i) => v - s.point![i])) : null;
  };
  if (s.ref)
    for (const looser of LOOSER) {
      const ref = looser(s.ref);
      const named = list.filter((x) => looser(nameOf(x) ?? '') === ref);
      if (named.length) return named.length > 1 ? named.map((x) => ({ x, d: far(x) ?? 0 })).sort((a, b) => a.d - b.d)[0].x : named[0];
    }
  const same = s.index == null ? undefined : list.find((x) => indexOf(x) === s.index);
  if (!same) return null;
  return !s.ref || !nameOf(same) || (far(same) ?? 0) < 1e-2 ? same : null;
}
export function findFace(models: BodyModel[], s: SelectionItem): { m: BodyModel; face: number } | null {
  const m = models.find((x) => x.snap.name === s.body);
  const f = m && meant([...m.faces.values()], s, (x) => x.name, (x) => x.point ?? x.centroid, (x) => x.index);
  return f ? { m, face: f.index } : null;
}
export function findEdge(models: BodyModel[], s: SelectionItem): { m: BodyModel; e: EdgeModel } | null {
  const m = models.find((x) => x.snap.name === s.body);
  // Two edges can share a name, such as both sides of a slot.
  const e = m && meant(m.edges, s, (x) => x.info.name, (x) => x.info.mid, (x) => x.info.index);
  return e ? { m, e } : null;
}
