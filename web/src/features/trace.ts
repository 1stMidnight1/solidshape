import type { SelectionItem, SketchDetail, Vec3 } from '../types';
import { bodyModel, findEdge } from '../viewer/bodyModel';
import { toCad } from '../viewer/rig';
import { Basis, curvePoints, isDrawn, linePair, sketchFrame } from '../viewer/sketchGeom';
import { detailOf, type Ctx, type Step } from './common';
import { add, cross, dot, size, sub, unit } from './shape';

/** Edges and curves as lists of points, and the ways to draw such lists again as curves in space. */

export interface Trace {
  pts: Vec3[];
  kind: 'line' | 'arc' | 'free';
  closed: boolean;
  /** Which curve it is. */
  ref?: { sketch: number; curve: string };
}

const lerp = (a: Vec3, b: Vec3, t: number) => add(a, sub(b, a), t);
export const far = (a: Vec3, b: Vec3) => size(sub(a, b));

/** The circle through three points. */
export function circleOf(a: Vec3, b: Vec3, c: Vec3): { center: Vec3; radius: number; normal: Vec3 } | null {
  const [u, v] = [sub(b, a), sub(c, a)];
  const n = cross(u, v);
  const k = 2 * dot(n, n);
  if (k < 1e-12 * dot(u, u) * dot(v, v) || k === 0) return null;
  const center = add(a, add(cross(cross(u, v), u).map((x) => (x * dot(v, v)) / k) as Vec3, cross(v, cross(u, v)).map((x) => (x * dot(u, u)) / k) as Vec3));
  return { center, radius: far(center, a), normal: unit(n) };
}

export function classify(pts: Vec3[]): Trace {
  const [a, z] = [pts[0], pts[pts.length - 1]];
  const long = pts.reduce((s, p, i) => (i ? s + far(p, pts[i - 1]) : 0), 0);
  const closed = pts.length > 3 && far(a, z) < Math.max(1e-6, long * 1e-7);
  if (!closed) {
    const d = unit(sub(z, a));
    if (pts.every((p) => size(cross(sub(p, a), d)) < 1e-6 + long * 1e-7)) return { pts: [a, z], kind: 'line', closed: false };
  }
  if (pts.length > 4) {
    const n = pts.length - 1;
    const k = circleOf(a, pts[Math.round(n / 3)], pts[Math.round((2 * n) / 3)]);
    if (k && pts.every((p) => Math.abs(far(p, k.center) - k.radius) < 1e-5 * k.radius + 1e-6 && Math.abs(dot(sub(p, k.center), k.normal)) < 1e-5 * k.radius + 1e-6)) return { pts, kind: 'arc', closed };
  }
  return { pts, kind: 'free', closed };
}

export function tracesOfDetail(d: SketchDetail | null, only?: string): Trace[] {
  if (!d) return [];
  const frame = sketchFrame(d);
  const basis = frame && new Basis(frame);
  const out: Trace[] = [];
  for (const k of d.curves || []) {
    if (only ? String(k.id) !== only : !isDrawn(k) || k.construction) continue;
    if (!basis) continue;
    const l = linePair(k);
    out.push({ ...classify((l ?? curvePoints(k)).map((p) => toCad(basis.to3(p)))), ref: { sketch: Number(d.id ?? d.sketch), curve: String(k.id) } });
  }
  for (const w of d.wires || []) if (only ? w.id === only : !w.construction) out.push({ ...classify(w.pts || [w.start, w.end]), ref: { sketch: Number(d.id ?? d.sketch), curve: w.id } });
  return out.filter((t) => t.pts.length > 1);
}

/** What a picked edge, curve or whole sketch runs through. */
export function tracesOf(c: Ctx, s: SelectionItem): Trace[] {
  if (s.kind === 'edge') {
    const hit = findEdge(c.bodies.map(bodyModel), s);
    if (!hit) return [];
    const segs = hit.e.segs.map(toCad);
    if (!segs.length) return [];
    // Pairs of points, end to end but not always in order.
    const left = segs.flatMap((p, i) => (i % 2 ? [[segs[i - 1], p] as [Vec3, Vec3]] : []));
    const pts = [...left.shift()!];
    const same = (a: Vec3, b: Vec3) => far(a, b) < 1e-4;
    for (let moved = true; moved && left.length; ) {
      moved = false;
      for (let i = 0; i < left.length; i++) {
        const [a, b] = left[i];
        const [head, tail] = [pts[0], pts[pts.length - 1]];
        if (same(tail, a)) pts.push(b);
        else if (same(tail, b)) pts.push(a);
        else if (same(head, b)) pts.unshift(a);
        else if (same(head, a)) pts.unshift(b);
        else continue;
        left.splice(i--, 1);
        moved = true;
      }
    }
    return [classify(pts)];
  }
  return tracesOfDetail(detailOf(c, s.sketch), s.kind === 'sketch' ? undefined : s.ref);
}

export const reversed = (t: Trace): Trace => ({ ...t, pts: [...t.pts].reverse() });

/** Curves that meet, one after the other and all running the same way. */
export function inOrder(list: Trace[]): Trace[] {
  const left = [...list];
  const out: Trace[] = [];
  const same = (a: Vec3, b: Vec3) => far(a, b) < 1e-3;
  while (left.length) {
    // Begin at a loose end where there is one.
    let at = left.findIndex((t) => [t.pts[0], t.pts[t.pts.length - 1]].some((p) => !left.some((o) => o !== t && [o.pts[0], o.pts[o.pts.length - 1]].some((q) => same(p, q)))));
    if (at < 0) at = 0;
    let [t] = left.splice(at, 1);
    if (left.some((o) => [o.pts[0], o.pts[o.pts.length - 1]].some((q) => same(t.pts[0], q))) && !left.some((o) => [o.pts[0], o.pts[o.pts.length - 1]].some((q) => same(t.pts[t.pts.length - 1], q)))) t = reversed(t);
    out.push(t);
    for (;;) {
      const tail: Vec3 = out[out.length - 1].pts[out[out.length - 1].pts.length - 1];
      const i = left.findIndex((o) => same(o.pts[0], tail) || same(o.pts[o.pts.length - 1], tail));
      if (i < 0) break;
      const [next] = left.splice(i, 1);
      out.push(same(next.pts[0], tail) ? next : reversed(next));
    }
  }
  return out;
}

/** Draws a trace as one curve in space, exactly where it is a line or part of a circle. */
export function drawn(t: Trace): Step[] {
  const n = t.pts.length - 1;
  if (t.kind === 'line') return [{ command: 'sketch.line3d', params: { points: [t.pts[0], t.pts[n]] } }];
  if (t.kind === 'arc') {
    const arc = (i: number, j: number) => ({ command: 'sketch.arc3d', params: { start: t.pts[i], through: t.pts[Math.round((i + j) / 2)], end: t.pts[j] } });
    return t.closed ? [arc(0, Math.round(n / 2)), arc(Math.round(n / 2), n)] : [arc(0, n)];
  }
  return [{ command: 'sketch.spline3d', params: { points: thin(t.pts) } }];
}
/** The engine lays a smooth curve through at most this many points. */
const thin = (pts: Vec3[], most = 400) => (pts.length <= most ? pts : Array.from({ length: most }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (most - 1))]));

/** An end of a trace: where it is, the way out of it, and how it curves there (towards the centre, 1/r long). */
export function endOf(t: Trace, last: boolean): { p: Vec3; out: Vec3; bend: Vec3 } {
  const pts = last ? t.pts : [...t.pts].reverse();
  const n = pts.length - 1;
  const p = pts[n];
  if (t.kind === 'line' || n < 2) return { p, out: unit(sub(p, pts[0])), bend: [0, 0, 0] };
  const k = t.kind === 'arc' ? circleOf(pts[0], pts[Math.round(n / 3)], pts[Math.round((2 * n) / 3)]) : circleOf(pts[n - 2], pts[n - 1], p);
  if (!k) return { p, out: unit(sub(p, pts[n - 1])), bend: [0, 0, 0] };
  const inward = sub(k.center, p);
  let out = unit(cross(k.normal, inward));
  if (dot(out, sub(p, pts[n - 1])) < 0) out = out.map((x) => -x) as Vec3;
  return { p, out, bend: inward.map((x) => x / k.radius ** 2) as Vec3 };
}

/** A point at `u` (0…1 along the points, past the ends too for lines and arcs). */
export function at(t: Trace, u: number): Vec3 {
  const n = t.pts.length - 1;
  if (t.kind === 'line') return lerp(t.pts[0], t.pts[n], u);
  if (t.kind === 'arc') {
    const k = circleOf(t.pts[0], t.pts[Math.round(n / 3)], t.pts[Math.round((2 * n) / 3)])!;
    const x = unit(sub(t.pts[0], k.center));
    const y = cross(k.normal, x);
    const e = sub(t.pts[n], k.center);
    let sweep = t.closed ? Math.PI * 2 : Math.atan2(dot(e, y), dot(e, x));
    if (sweep <= 0) sweep += Math.PI * 2;
    return add(add(k.center, x, Math.cos(sweep * u) * k.radius), y, Math.sin(sweep * u) * k.radius);
  }
  const s = Math.max(0, Math.min(n - 1e-9, u * n));
  const i = Math.floor(s);
  return lerp(t.pts[i], t.pts[i + 1], s - i);
}
/** The part of a trace between two places on it. */
export function part(t: Trace, u0: number, u1: number): Trace {
  if (t.kind === 'line') return { ...t, pts: [at(t, u0), at(t, u1)] };
  const n = Math.max(12, Math.ceil((t.pts.length - 1) * Math.abs(u1 - u0)));
  if (t.kind === 'arc') return { kind: 'arc', closed: Math.abs(u1 - u0) >= 1 - 1e-9 && t.closed, pts: Array.from({ length: n + 1 }, (_, i) => at(t, u0 + ((u1 - u0) * i) / n)) };
  const m = t.pts.length - 1;
  const inside = t.pts.filter((_, i) => i / m > u0 + 1e-6 && i / m < u1 - 1e-6);
  return { kind: 'free', closed: false, pts: [at(t, u0), ...inside, at(t, u1)] };
}
export const lengthOf = (t: Trace) => {
  const pts = t.kind === 'line' ? t.pts : Array.from({ length: 201 }, (_, i) => at(t, i / 200));
  return pts.reduce((s, p, i) => (i ? s + far(p, pts[i - 1]) : 0), 0);
};

/** A smooth curve through points, with the ways it starts and ends when they are given, as many points of it. */
export function smooth(points: Vec3[], o: { closed?: boolean; start?: Vec3; end?: Vec3 } = {}): Vec3[] {
  const P = o.closed ? [...points, points[0]] : points;
  const n = P.length - 1;
  const h = Array.from({ length: n }, (_, i) => far(P[i], P[i + 1]) || 1e-6);
  // Slopes at the points, from a small system of equations.
  const N = o.closed ? n : n + 1;
  const A = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  const B = Array.from({ length: N }, () => [0, 0, 0] as Vec3);
  for (let i = 0; i < N; i++) {
    if (!o.closed && (i === 0 || i === n)) {
      const given = i ? o.end : o.start;
      const j = i ? n - 1 : 0;
      if (given) {
        A[i][i] = 1;
        B[i] = given;
      } else {
        A[i][i] = 2;
        A[i][i ? n - 1 : 1] = 1;
        B[i] = sub(P[j + 1], P[j]).map((x) => (3 * x) / h[j]) as Vec3;
      }
      continue;
    }
    const [a, b] = [(i - 1 + n) % n, i % n];
    A[i][(i - 1 + N) % N] += 1 / h[a];
    A[i][i] += 2 / h[a] + 2 / h[b];
    A[i][(i + 1) % N] += 1 / h[b];
    B[i] = add(sub(P[a + 1], P[a]).map((x) => (3 * x) / h[a] ** 2) as Vec3, sub(P[b + 1], P[b]).map((x) => (3 * x) / h[b] ** 2) as Vec3);
  }
  for (let i = 0; i < N; i++) {
    let best = i;
    for (let r = i + 1; r < N; r++) if (Math.abs(A[r][i]) > Math.abs(A[best][i])) best = r;
    [A[i], A[best]] = [A[best], A[i]];
    [B[i], B[best]] = [B[best], B[i]];
    for (let r = i + 1; r < N; r++) {
      const f = A[r][i] / A[i][i];
      if (!f) continue;
      for (let k = i; k < N; k++) A[r][k] -= f * A[i][k];
      B[r] = add(B[r], B[i], -f);
    }
  }
  const M: Vec3[] = new Array(N);
  for (let i = N - 1; i >= 0; i--) {
    let v = B[i];
    for (let k = i + 1; k < N; k++) v = add(v, M[k], -A[i][k]);
    M[i] = v.map((x) => x / A[i][i]) as Vec3;
  }
  const each = Math.max(6, Math.min(24, Math.floor(390 / n)));
  const out: Vec3[] = [P[0]];
  for (let i = 0; i < n; i++) {
    const [m0, m1] = [M[i], M[(i + 1) % N]];
    for (let k = 1; k <= each; k++) {
      const t = k / each;
      const [a, b, c, d] = [2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2];
      out.push([0, 1, 2].map((q) => a * P[i][q] + b * h[i] * m0[q] + c * P[i + 1][q] + d * h[i] * m1[q]) as Vec3);
    }
  }
  return out;
}

export const bezier = (P: Vec3[], n = 48): Vec3[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    let q = P;
    while (q.length > 1) q = q.slice(1).map((p, k) => lerp(q[k], p, i / n));
    return q[0];
  });
