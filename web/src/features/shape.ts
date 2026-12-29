import type { BodySnapshot, EdgeInfo, SelectionItem, Vec3 } from '../types';
import { corners, eachPoint } from '../mesh';
import { bodyModel, splitTopLevel } from '../viewer/bodyModel';
import { toCad } from '../viewer/rig';
import type { Ctx } from './common';

/** Questions about the meshes of parts and surfaces that dialogs need answered before the engine can work. */

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const size = (a: Vec3) => Math.hypot(...a);
export const unit = (a: Vec3): Vec3 => {
  const l = size(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** Any direction square to another. */
export const across = (d: Vec3): Vec3 => unit(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));

export const bodyOf = (c: Ctx, name: string | undefined) => c.bodies.find((b) => b.name === name);
export const isSurface = (b: BodySnapshot | undefined) => Boolean(b) && b!.volumeMm3 == null;

/** The faces on both sides of an edge. */
export function facesBeside(b: BodySnapshot, e: EdgeInfo) {
  return splitTopLevel(e.name || '').flatMap((n) => b.faces.filter((f) => f.name === n));
}
export function edgesOf(b: BodySnapshot, face: string | undefined): EdgeInfo[] {
  return bodyModel(b)
    .edges.map((e) => e.info)
    .filter((e) => face && splitTopLevel(e.name || '').some((n) => n === face || n.replace(/~\d+$/, '') === face));
}
/** The round face an edge is the end of. */
export function roundFace(c: Ctx, s: SelectionItem) {
  const b = bodyOf(c, s.body);
  if (s.kind === 'face') return b?.faces.find((f) => f.name === s.ref || f.index === s.index);
  const e = b?.edges.find((x) => x.index === s.index);
  return b && e && facesBeside(b, e).find((f) => f.cylinder);
}

/** The two ends of a round face, on its axis, and whether it is the wall of a hole. */
export function wallOf(c: Ctx, s: SelectionItem) {
  const f = roundFace(c, s);
  const b = bodyOf(c, s.body);
  if (!b || !f?.cylinder) return null;
  const axis = unit(f.cylinder.axis);
  const o = f.cylinder.origin;
  let [low, high, out] = [Infinity, -Infinity, 0];
  for (const [p, q, r] of corners(b, f.index)) {
    for (const x of [p, q, r]) {
      const k = dot(sub(x, o), axis);
      [low, high] = [Math.min(low, k), Math.max(high, k)];
    }
    // The triangles turn anticlockwise seen from outside the part.
    const from = sub(p, o);
    out += dot(cross(sub(q, p), sub(r, p)), sub(from, add([0, 0, 0], axis, dot(from, axis))));
  }
  return { face: f, r: f.cylinder.radius, ends: [add(o, axis, low), add(o, axis, high)] as [Vec3, Vec3], inside: out < 0 };
}

/** Which way a face looks at a point on its border. */
export function normalAt(b: BodySnapshot, face: BodySnapshot['faces'][number], p: Vec3): Vec3 {
  if (face.plane_normal) return unit(face.plane_normal as Vec3);
  let best = Infinity;
  let n: Vec3 = [0, 0, 1];
  trisOf(b).forEach((t, i) => {
    if (b.mesh.faceOf[i] !== face.index) return;
    for (const [u, w] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
      const d = sub(w, u);
      const k = Math.max(0, Math.min(1, dot(sub(p, u), d) / (dot(d, d) || 1)));
      const far = size(sub(p, add(u, d, k)));
      if (far < best - 1e-9) [best, n] = [far, t.n];
    }
  });
  const c = face.cylinder;
  if (c) {
    const out = sub(p, c.origin as Vec3);
    const r = unit(sub(out, c.axis.map((x) => x * dot(out, unit(c.axis as Vec3))) as Vec3));
    return dot(r, n) < 0 ? (r.map((x) => -x) as Vec3) : r;
  }
  return n;
}
/** Picked faces and every face that carries on smoothly from them. */
export function tangentFaces(b: BodySnapshot, names: string[]): BodySnapshot['faces'] {
  const own = new Set(names);
  const edges = bodyModel(b).edges.map((e) => e.info);
  for (let more = true; more; ) {
    more = false;
    for (const e of edges) {
      const two = facesBeside(b, e);
      if (two.length !== 2 || own.has(two[0].name) === own.has(two[1].name) || !e.mid) continue;
      if (dot(normalAt(b, two[0], e.mid), normalAt(b, two[1], e.mid)) < 0.97) continue;
      two.forEach((f) => own.add(f.name));
      more = true;
    }
  }
  return b.faces.filter((f) => own.has(f.name));
}

interface Tri {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  mid: Vec3;
  n: Vec3;
  area: number;
}
const cache = new WeakMap<BodySnapshot, Tri[]>();
export function trisOf(b: BodySnapshot): Tri[] {
  let list = cache.get(b);
  if (!list) {
    list = corners(b).map(([p, q, r]) => {
      const n = cross(sub(q, p), sub(r, p));
      return { a: p, b: q, c: r, mid: [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3], n: unit(n), area: size(n) / 2 };
    });
    cache.set(b, list);
  }
  return list;
}

/** Border edges of a surface: the ones with a face on one side only. */
export const rimOf = (b: BodySnapshot) =>
  bodyModel(b)
    .edges.filter((e) => splitTopLevel(e.info.name || '').length < 2)
    .map((e) => ({ info: e.info, segs: e.segs.map(toCad) }));

/** Whether surfaces meet along all of their borders, so that sewing them makes a solid. */
export function closes(list: BodySnapshot[]): boolean {
  const rims = list.map((b) => rimOf(b).flatMap((e) => e.segs.flatMap((p, i) => (i % 2 ? [[e.segs[i - 1], p] as const] : []))));
  const near = (p: Vec3, [a, b]: readonly [Vec3, Vec3]) => {
    const d = sub(b, a);
    const u = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
    return size(sub(p, add(a, d, u)));
  };
  return rims.every((rim, i) =>
    rim.every(([a, b]) => {
      const mid = add(a, sub(b, a), 0.5);
      const slack = Math.max(0.05, size(sub(b, a)) * 0.08);
      return rims.some((other, k) => k !== i && other.some((s) => near(mid, s) < slack));
    })
  );
}

function hits(o: Vec3, d: Vec3, t: Tri): number | null {
  const [e1, e2] = [sub(t.b, t.a), sub(t.c, t.a)];
  const p = cross(d, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return null;
  const s = sub(o, t.a);
  const u = dot(s, p) / det;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const q = cross(s, e1);
  const v = dot(d, q) / det;
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const k = dot(e2, q) / det;
  return k > 1e-6 ? k : null;
}
/** Where a ray first meets a body. */
export function rayHit(b: BodySnapshot, o: Vec3, d: Vec3): Vec3 | null {
  let near = Infinity;
  for (const t of trisOf(b)) near = Math.min(near, hits(o, d, t) ?? Infinity);
  return near === Infinity ? null : add(o, d, near);
}
const WAYS: Vec3[] = [[1, 0.013, 0.007], [-1, 0.011, -0.009], [0.012, 1, 0.008], [0.009, -1, -0.011], [0.007, 0.012, 1], [-0.01, 0.008, -1]];
export interface Flat {
  origin: Vec3;
  normal: Vec3;
}
/** The room taken up by surfaces and by the corners where planes meet. */
export function reachOf(list: BodySnapshot[], flats: Flat[]): { lo: Vec3; hi: Vec3 } {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const take = (p: number[]) => p.forEach((v, k) => ((lo[k] = Math.min(lo[k], v)), (hi[k] = Math.max(hi[k], v))));
  for (const b of list) eachPoint(b, take);
  for (let i = 0; i < flats.length; i++)
    for (let j = i + 1; j < flats.length; j++)
      for (let k = j + 1; k < flats.length; k++) {
        const [a, b, c] = [flats[i], flats[j], flats[k]];
        const bc = cross(b.normal, c.normal);
        const det = dot(a.normal, bc);
        if (Math.abs(det) < 1e-6) continue;
        const [ca, ab] = [cross(c.normal, a.normal), cross(a.normal, b.normal)];
        const [da, db, dc] = [a, b, c].map((f) => dot(f.origin, f.normal));
        take([0, 1, 2].map((n) => (bc[n] * da + ca[n] * db + ab[n] * dc) / det));
      }
  return { lo, hi };
}
/** The roomiest point that is shut in by surfaces on every side. */
export function insidePoint(list: BodySnapshot[], flats: Flat[] = []): Vec3 | null {
  const tris = list.flatMap(trisOf);
  const { lo, hi } = reachOf(list, flats);
  if (!Number.isFinite(lo[0])) return null;
  const hitFlat = (p: Vec3, d: Vec3, f: Flat) => {
    const way = dot(d, f.normal);
    const t = Math.abs(way) < 1e-9 ? -1 : dot(sub(f.origin, p), f.normal) / way;
    return t > 1e-9 ? t : null;
  };
  let best: { r: number; p: Vec3 } | null = null;
  const N = 9;
  for (let i = 0; i < N ** 3; i++) {
    const at = [i % N, Math.floor(i / N) % N, Math.floor(i / N / N)];
    // A little off the middle, so that no point lands on a surface.
    const p = at.map((v, k) => lo[k] + ((v + 0.4713 + 0.0191 * k) / N) * (hi[k] - lo[k])) as Vec3;
    let r = Infinity;
    for (const d of WAYS) {
      let near = Infinity;
      for (const t of tris) near = Math.min(near, hits(p, d, t) ?? Infinity);
      for (const f of flats) near = Math.min(near, hitFlat(p, d, f) ?? Infinity);
      r = Math.min(r, near);
      if (r === Infinity || (best && r <= best.r)) break;
    }
    if (Number.isFinite(r) && (!best || r > best.r)) best = { r, p };
  }
  return best?.p ?? null;
}

/** A point of `a` well on one side of `b`: the side `b` faces, or the other one. */
export function pointBeside(a: BodySnapshot, b: BodySnapshot, front: boolean): Vec3 | null {
  const other = trisOf(b);
  let best: { d: number; p: Vec3 } | null = null;
  // Flat surfaces have few, large triangles: look all over them.
  const own = trisOf(a);
  const N = own.length < 50 ? 12 : own.length < 1000 ? 4 : 1;
  const spots = own.flatMap((t) => {
    const out: Vec3[] = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N - i; j++) out.push(add(add(t.a, sub(t.b, t.a), (i + 1 / 3) / N), sub(t.c, t.a), (j + 1 / 3) / N));
    return out;
  });
  for (const mid of spots) {
    let near: { d: number; side: number } | null = null;
    for (const o of other) {
      const d = size(sub(mid, o.mid));
      if (!near || d < near.d) near = { d, side: dot(sub(mid, o.a), o.n) };
    }
    if (!near || near.side > 0 !== front || Math.abs(near.side) < 1e-6) continue;
    const d = Math.abs(near.side);
    if (!best || d > best.d) best = { d, p: mid };
  }
  return best?.p ?? null;
}
