import type { SketchCurve, Vec2 } from '../types';

/**
 * Splines the way the engine lays them: cubics through the points, spaced by their distance, natural at
 * open ends. Tangent handles are Bezier handles over the average of the two spans beside the point.
 */

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const len = (v: Vec2) => Math.hypot(v[0], v[1]);

function solve(m: number[][], b: number[]): number[] {
  const n = b.length;
  const a = m.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    for (let r = 0; r < n; r++) {
      const f = r === i ? 0 : a[r][i] / a[i][i];
      if (f) for (let k = i; k <= n; k++) a[r][k] -= f * a[i][k];
    }
  }
  return a.map((r, i) => r[n] / r[i]);
}

/** Lengths of the spans; a closed spline repeats its first point at the end. */
const spans = (p: Vec2[]) => p.slice(1).map((q, i) => Math.max(1e-9, len(sub(q, p[i]))));

/** Direction and speed at every point. Given ends are kept, open ones run out straight. */
function slopes(p: Vec2[], h: number[], closed: boolean, first?: Vec2, last?: Vec2): Vec2[] {
  const n = closed ? p.length - 1 : p.length;
  if (p.length === 2 && !first && !last) return [0, 1].map((): Vec2 => [(p[1][0] - p[0][0]) / h[0], (p[1][1] - p[0][1]) / h[0]]);
  const m = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const rhs: [number[], number[]] = [new Array(n).fill(0), new Array(n).fill(0)];
  const at = (i: number) => p[(i + n) % n];
  for (let i = 0; i < n; i++) {
    const end = !closed && (i === 0 || i === n - 1);
    if (end) {
      const given = i ? last : first;
      const s = i ? n - 2 : 0;
      m[i][i] = given ? 1 : 2;
      if (!given) m[i][i ? n - 2 : 1] = 1;
      for (const k of [0, 1]) rhs[k][i] = given ? given[k] : (3 * (p[s + 1][k] - p[s][k])) / h[s];
      continue;
    }
    const a = h[(i - 1 + h.length) % h.length];
    const b = h[i];
    m[i][(i - 1 + n) % n] += b;
    m[i][i] += 2 * (a + b);
    m[i][(i + 1) % n] += a;
    for (const k of [0, 1]) rhs[k][i] = 3 * ((b * (at(i)[k] - at(i - 1)[k])) / a + (a * (at(i + 1)[k] - at(i)[k])) / b);
  }
  const [x, y] = [solve(m, rhs[0]), solve(m, rhs[1])];
  const d = x.map((v, i): Vec2 => [v, y[i]]);
  return closed ? [...d, d[0]] : d;
}

/** The part of the curve a handle at point `i` stands for. */
const reach = (h: number[], i: number, closed: boolean) => {
  const before = i ? h[i - 1] : closed ? h[h.length - 1] : h[0];
  const after = i < h.length ? h[i] : closed ? h[0] : h[h.length - 1];
  return (before + after) / 2 / 3;
};

/** Handles, seen from their points, of a curve through these points with its ends as given. */
export function naturalHandles(p: Vec2[], closed = false, first?: Vec2, last?: Vec2): Vec2[] {
  const h = spans(p);
  const end = p.length - 1;
  const speed = (v: Vec2 | undefined, i: number): Vec2 | undefined => v && [v[0] / reach(h, i, closed), v[1] / reach(h, i, closed)];
  return slopes(p, h, closed, speed(first, 0), speed(last, end)).map((d, i): Vec2 => [d[0] * reach(h, i, closed), d[1] * reach(h, i, closed)]);
}

export function throughPoints(p: Vec2[], closed = false, handles: Vec2[] = naturalHandles(p, closed)): Vec2[] {
  if (p.length === 2 && !closed && len(sub(handles[0], [(p[1][0] - p[0][0]) / 3, (p[1][1] - p[0][1]) / 3])) < 1e-9) return p;
  const h = spans(p);
  const out: Vec2[] = [p[0]];
  for (let i = 0; i < h.length; i++) {
    const [a, b] = [h[i] / 3 / reach(h, i, closed), h[i] / 3 / reach(h, i + 1, closed)];
    const u = handles[i];
    const v = handles[i + 1] ?? handles[0];
    const c: Vec2[] = [p[i], [p[i][0] + u[0] * a, p[i][1] + u[1] * a], [p[i + 1][0] - v[0] * b, p[i + 1][1] - v[1] * b], p[i + 1]];
    for (let k = 1; k <= 24; k++) out.push(bezier(c, k / 24));
  }
  return out;
}

function bezier(c: Vec2[], t: number): Vec2 {
  let p = c;
  while (p.length > 1) p = p.slice(1).map((q, i): Vec2 => [p[i][0] + (q[0] - p[i][0]) * t, p[i][1] + (q[1] - p[i][1]) * t]);
  return p[0];
}

export const MAX_DEGREE = 9;

/** A curve pulled towards its control points, clamped at both ends. Weights make round pieces exact. */
export function byControl(c: Vec2[], degree = Math.min(MAX_DEGREE, c.length - 1), knots?: number[], weights?: number[]): Vec2[] {
  const n = c.length;
  if (n < 3) return c;
  const d = Math.min(degree, n - 1);
  const given = knots?.length === n + d + 1 ? knots : null;
  const knot = (i: number) => (given ? given[i] : Math.max(0, Math.min(n - d, i - d)));
  const out: Vec2[] = [];
  for (let s = d; s < n; s++) {
    const [t0, t1] = [knot(s), knot(s + 1)];
    if (t1 - t0 < 1e-12) continue;
    for (let k = out.length ? 1 : 0; k <= 48; k++) {
      const t = t0 + ((t1 - t0) * k) / 48;
      const p = c.slice(s - d, s + 1).map(([x, y], i) => {
        const w = weights?.[s - d + i] ?? 1;
        return [x * w, y * w, w];
      });
      for (let r = 1; r <= d; r++)
        for (let j = d; j >= r; j--) {
          const lo = knot(j + s - d);
          const u = (t - lo) / (knot(j + 1 + s - r) - lo);
          p[j] = p[j].map((v, i) => p[j - 1][i] * (1 - u) + v * u);
        }
      out.push([p[d][0] / p[d][2], p[d][1] / p[d][2]]);
    }
  }
  return out;
}

/** The same curve with one control point more. */
export const elevated = (p: Vec2[]): Vec2[] => {
  const n = p.length;
  return Array.from({ length: n + 1 }, (_, i): Vec2 => {
    const a = p[Math.max(0, i - 1)];
    const b = p[Math.min(n - 1, i)];
    return [(a[0] * i + b[0] * (n - i)) / n, (a[1] * i + b[1] * (n - i)) / n];
  });
};

const cache = new WeakMap<SketchCurve, Vec2[]>();

export function splinePoints(c: SketchCurve): Vec2[] {
  const known = cache.get(c);
  if (known) return known;
  const p = c.points_at!;
  const made = p.length < 2 ? p : c.control ? byControl(p, c.degree, c.knots, c.weights) : throughPoints(p, c.periodic, handlesOf(c));
  cache.set(c, made);
  return made;
}

/** The engine names its handles in the order of the points; at the last point of an open curve it sits before it. */
export function handlesOf(c: SketchCurve): Vec2[] | undefined {
  const p = c.points_at!;
  const t = c.tangent_handles;
  if (!t?.length) return undefined;
  const last = c.periodic ? -1 : p.length - 1;
  return t.map((k, i) => (i === last ? sub(p[i], k.at) : sub(k.at, p[i])));
}
