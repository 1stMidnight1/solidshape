import * as THREE from 'three';
import { legText } from './modify';
import { middleOfAll, sourceOf } from './pattern';
import { splinePoints } from './spline';
import type { Frame, SketchCurve, SketchDetail, Vec2, Vec3 } from '../types';
import { toThree } from './rig';

export const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const add2 = (a: Vec2, b: Vec2, k = 1): Vec2 => [a[0] + b[0] * k, a[1] + b[1] * k];
export const dot2 = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
export const len2 = (a: Vec2) => Math.hypot(a[0], a[1]);
export const dist2 = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const norm2 = (a: Vec2): Vec2 => {
  const l = len2(a) || 1;
  return [a[0] / l, a[1] / l];
};

/** A sketch or plane frame ready for three.js. */
export class Basis {
  readonly o: THREE.Vector3;
  readonly x: THREE.Vector3;
  readonly y: THREE.Vector3;
  readonly n: THREE.Vector3;
  constructor(frame: Frame) {
    this.o = toThree(frame.origin);
    this.x = toThree(frame.x_dir).normalize();
    this.y = toThree(frame.y_dir).normalize();
    this.n = new THREE.Vector3().crossVectors(this.x, this.y).normalize();
  }
  to3(p: Vec2, lift = 0): THREE.Vector3 {
    return this.o.clone().addScaledVector(this.x, p[0]).addScaledVector(this.y, p[1]).addScaledVector(this.n, lift);
  }
  to2(p: THREE.Vector3): Vec2 {
    const r = p.clone().sub(this.o);
    return [r.dot(this.x), r.dot(this.y)];
  }
  hit(ray: THREE.Ray): Vec2 | null {
    // Seen from its edge the plane has no place under the cursor, only ones endlessly far away.
    if (Math.abs(ray.direction.dot(this.n)) < 1e-3) return null;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.n, this.o);
    const p = ray.intersectPlane(plane, new THREE.Vector3());
    return p ? this.to2(p) : null;
  }
  matrix(lift = 0): THREE.Matrix4 {
    return new THREE.Matrix4()
      .makeBasis(this.x, this.y, this.n)
      .setPosition(this.o.clone().addScaledVector(this.n, lift));
  }
}

export const DEFAULT_FRAMES: Record<string, Frame> = {
  Top: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 1, 0] },
  Front: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 0, 1] },
  Right: { origin: [0, 0, 0], x_dir: [0, 1, 0], y_dir: [0, 0, 1] },
};

export function frameNormal(f: Frame): Vec3 {
  const [a, b] = [f.x_dir, f.y_dir];
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function sketchFrame(detail: SketchDetail | null | undefined): Frame | null {
  const p = detail?.world_plane ?? detail?.plane;
  if (p && typeof p === 'object' && p.origin && p.x_dir && p.y_dir) return p as Frame;
  return null;
}

/** Curves that belong to the drawing. Imprinted face outlines come in as linked, fixed curves. */
export const isImprint = (c: SketchCurve) => Boolean(c.link) && Boolean(c.fixed) && !c.used;
/** Drawn by hand: neither imprinted nor added by the engine to hold a shape together. */
export const isDrawn = (c: SketchCurve) => !c.helper && !isImprint(c);

/** Drawn with the Bezier tool: its control points are there to be moved. */
export const isPulled = (c: SketchCurve) => Boolean(c.control) && !c.link && !c.offset && !isRound(c);
/** A piece of an ellipse, which the engine keeps as a weighted spline. */
export const isRound = (c: SketchCurve) => Boolean(c.weights?.some((w) => Math.abs(w - 1) > 1e-9));

/** A round end with a centre of its own stays this close to where the curve inside it ends, as a share of its radius. */
export const NEAR_END = 0.005;

const hiddenCache = new WeakMap<SketchDetail, Set<string>>();

/** Points that only belong to curves nobody sees, like the ends of the axes that hold an ellipse. */
export function hiddenPoints(detail: SketchDetail): Set<string> {
  const cached = hiddenCache.get(detail);
  if (cached) return cached;
  const of = (list: SketchCurve[]) => list.flatMap((c) => [c.start, c.end, c.center, ...(c.type === 'spline' ? c.points || [] : [])].filter(Boolean).map(String));
  const curves = detail.curves || [];
  const shown = new Set(of(curves.filter(isDrawn)));
  // The sharp corner that a fillet left behind, held on the two lines it rounds.
  for (const k of detail.constraints || []) {
    const id = k.type === 'point_on_curve' && !k.helper && detail.points?.[k.p as number]?.id;
    if (id) shown.add(String(id));
  }
  const hidden = new Set(of(curves.filter((c) => c.helper)).filter((id) => !shown.has(id)));
  // A spline taken from the model comes with control points nobody can pull, and so does the side of an offset.
  for (const c of curves) if ((c.control && (c.link || isRound(c))) || (c.offset && c.type === 'spline')) for (const id of (c.points || []).slice(1, -1).map(String)) hidden.add(id);
  // The round end of a slot may turn about a point of its own, just where the curve inside it ends.
  for (const c of curves) {
    if (c.type !== 'arc' || !c.offset || !c.center || curves.some((o) => o !== c && [o.start, o.end, o.center].includes(c.center))) continue;
    if (curves.some((o) => o !== c && !o.offset && [o.start_at, o.end_at].some((p) => p && dist2(p, c.center_at!) < c.radius! * NEAR_END))) hidden.add(String(c.center));
  }
  for (const p of detail.points || []) if (p.helper) hidden.add(String(p.id));
  hiddenCache.set(detail, hidden);
  return hidden;
}

export function arcSweep(c: SketchCurve): { a0: number; sweep: number } {
  const [cx, cy] = c.center_at!;
  const a0 = Math.atan2(c.start_at![1] - cy, c.start_at![0] - cx);
  const a1 = Math.atan2(c.end_at![1] - cy, c.end_at![0] - cx);
  let sweep = a1 - a0;
  while (sweep <= 1e-9) sweep += Math.PI * 2;
  return { a0, sweep };
}

/** Pieces of a turn: 96, and more where that would show. `px` is one pixel in millimetres. */
const pieces = (r: number, px?: number) => (px ? Math.min(2048, Math.max(96, Math.ceil(Math.PI / Math.sqrt((0.3 * px) / r)))) : 96);
/** From this radius in pixels on, 96 pieces show. */
export const COARSE = 0.3 * (96 / Math.PI) ** 2;

export function curvePoints(c: SketchCurve, px?: number): Vec2[] {
  if (c.type === 'circle' && c.center_at && c.radius) {
    const n = pieces(c.radius, px);
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = ((i % n) / n) * Math.PI * 2;
      return [c.center_at![0] + Math.cos(a) * c.radius!, c.center_at![1] + Math.sin(a) * c.radius!] as Vec2;
    });
  }
  if (c.type === 'arc' && c.center_at && c.start_at && c.end_at && c.radius) {
    const { a0, sweep } = arcSweep(c);
    const n = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * pieces(c.radius, px)));
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const a = a0 + (sweep * i) / n;
      return [c.center_at![0] + Math.cos(a) * c.radius!, c.center_at![1] + Math.sin(a) * c.radius!] as Vec2;
    });
    pts[0] = c.start_at;
    pts[n] = c.end_at;
    return pts;
  }
  if (c.type === 'ellipse' && c.center_at && c.major_at && c.minor_radius) {
    const u = sub2(c.major_at as Vec2, c.center_at);
    const n = norm2(u);
    const b = Number(c.minor_radius);
    const m = pieces(Math.hypot(...u), px);
    return Array.from({ length: m + 1 }, (_, i) => {
      const a = ((i % m) / m) * Math.PI * 2;
      return add2(add2(c.center_at!, u, Math.cos(a)), [-n[1], n[0]], Math.sin(a) * b);
    });
  }
  if (c.type === 'spline' && c.points_at) return splinePoints(c);
  if (c.type === 'conic' && c.start_at && c.end_at && c.apex_at) {
    const rho = Number(c.rho ?? 0.5);
    const w = rho / (1 - rho);
    // Letters are made of many short ones.
    const n = c.link ? 8 : 48;
    return Array.from({ length: n + 1 }, (_, i): Vec2 => {
      const t = i / n;
      const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t) * w, t * t];
      const k = p + q + r;
      return [(c.start_at![0] * p + c.apex_at![0] * q + c.end_at![0] * r) / k, (c.start_at![1] * p + c.apex_at![1] * q + c.end_at![1] * r) / k];
    });
  }
  if (Array.isArray(c.points) && c.points.length >= 2 && Array.isArray(c.points[0])) return c.points as Vec2[];
  if (c.start_at && c.end_at) return [c.start_at, c.end_at];
  return [];
}

/** Halfway along a curve. */
export const middleAt = (c: SketchCurve): Vec2 => {
  const p = curvePoints(c);
  return p[p.length >> 1];
};

export interface Region {
  outer: Vec2[];
  holes: Vec2[][];
  /** Curves on the outer boundary, sorted: identifies the region while the sketch changes size. */
  key: string;
  /** A point strictly inside. */
  point: Vec2;
  area: number;
}

const signedArea = (p: Vec2[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return a / 2;
};

export function insidePolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const insideRegion = (p: Vec2, r: Region) => insidePolygon(p, r.outer) && !r.holes.some((h) => insidePolygon(p, h));

/** Where curves only touch: ends that lie on a round curve, and points of tangency. The straight pieces drawn for a round curve miss them. */
function touches(curves: SketchCurve[]): Vec2[] {
  const TOUCH = 1e-5;
  const at: Vec2[] = [];
  const rounds = curves.filter((c) => (c.type === 'circle' || c.type === 'arc') && c.center_at && c.radius);
  for (const c of curves) if (c.start_at && c.end_at) at.push(c.start_at, c.end_at);
  rounds.forEach((c, i) => {
    const [o, r] = [c.center_at!, c.radius!];
    for (const l of curves) {
      if (l.type !== 'line' || !l.start_at || !l.end_at) continue;
      const d = sub2(l.end_at, l.start_at);
      const u = dot2(sub2(o, l.start_at), d) / (dot2(d, d) || 1);
      const foot = add2(l.start_at, d, u);
      if (u > 0 && u < 1 && Math.abs(dist2(foot, o) - r) < TOUCH) at.push(foot);
    }
    for (const k of rounds.slice(i + 1)) {
      const e = sub2(k.center_at!, o);
      const m = len2(e);
      if (m < TOUCH) continue;
      if (Math.abs(m - r - k.radius!) < TOUCH || Math.abs(m - r + k.radius!) < TOUCH) at.push(add2(o, e, r / m));
      else if (Math.abs(m + r - k.radius!) < TOUCH) at.push(add2(o, e, -r / m));
    }
  });
  return at;
}

/** The points a curve is drawn with, and those where others touch it. */
function touchedPoints(c: SketchCurve, touch: Vec2[]): Vec2[] {
  const pts = curvePoints(c);
  const [o, r] = [c.center_at, c.radius];
  if (c.type === 'line') {
    const d = sub2(pts[1], pts[0]);
    const l = len2(d);
    if (l < 1e-7) return pts;
    const on = touch.flatMap((p) => {
      const w = sub2(p, pts[0]);
      const u = dot2(w, d) / (l * l);
      return u > 0 && u < 1 && Math.abs(w[0] * d[1] - w[1] * d[0]) / l < 1e-5 ? [{ u, p }] : [];
    });
    return [pts[0], ...on.sort((a, b) => a.u - b.u).map((x) => x.p), pts[1]];
  }
  if ((c.type !== 'circle' && c.type !== 'arc') || !o || !r) return pts;
  const { a0, sweep } = c.type === 'arc' ? arcSweep(c) : { a0: 0, sweep: Math.PI * 2 };
  const n = pts.length - 1;
  const on = touch.flatMap((p) => {
    if (Math.abs(dist2(p, o) - r) > 1e-5) return [];
    let a = (Math.atan2(p[1] - o[1], p[0] - o[0]) - a0) % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    return a < sweep ? [{ u: (a / sweep) * n, p }] : [];
  });
  if (!on.length) return pts;
  // A point drawn right beside a touching one would only leave a sliver.
  const drawn = pts.flatMap((p, i) => (i > 0 && i < n && on.some((x) => dist2(x.p, p) < 1e-3) ? [] : [{ u: i, p }]));
  return [...drawn, ...on].sort((a, b) => a.u - b.u).map((x) => x.p);
}

/** Of circles that lie on one another only one bounds anything: a drawn one, when there is any. */
function single(curves: SketchCurve[]): SketchCurve[] {
  const kept: SketchCurve[] = [];
  for (const c of [...curves].sort((a, b) => Number(isImprint(a)) - Number(isImprint(b)))) {
    const same = c.type === 'circle' && c.center_at && kept.some((k) => k.type === 'circle' && k.center_at && dist2(k.center_at, c.center_at!) < 1e-6 && Math.abs(k.radius! - c.radius!) < 1e-6);
    if (!same) kept.push(c);
  }
  return kept;
}

const regionCache = new WeakMap<SketchDetail, Region[]>();

/**
 * Every bounded region the sketch's curves divide the plane into: split all curves where they cross,
 * walk the faces of the resulting planar graph, then give each face the loops lying inside it as holes.
 */
export function sketchRegions(detail: SketchDetail | null | undefined): Region[] {
  if (!detail) return [];
  const cached = regionCache.get(detail);
  if (cached) return cached;

  const segs: Array<{ a: Vec2; b: Vec2; id: string; cuts: number[] }> = [];
  const bounds = single((detail.curves || []).filter((c) => !c.construction));
  const touch = touches(bounds);
  /** Where the pieces of each curve start and end in the list, and the box around them. */
  const spans: Array<{ from: number; to: number; box: [number, number, number, number] }> = [];
  for (const c of bounds) {
    const from = segs.length;
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    const pts = touchedPoints(c, touch);
    for (let i = 0; i + 1 < pts.length; i++) {
      if (dist2(pts[i], pts[i + 1]) > 1e-7) segs.push({ a: pts[i], b: pts[i + 1], id: String(c.id), cuts: [0, 1] });
    }
    for (const s of segs.slice(from)) for (const [x, y] of [s.a, s.b]) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
    if (segs.length > from) spans.push({ from, to: segs.length, box });
  }
  const EPS = 1e-6;
  // Curves apart from one another are not compared piece by piece.
  const apart = (p: number[], q: number[]) => p[2] < q[0] - EPS || p[0] > q[2] + EPS || p[3] < q[1] - EPS || p[1] > q[3] + EPS;
  const cross = (i: number, from: number, to: number) => {
    const s = segs[i];
    const d = sub2(s.b, s.a);
    const l = len2(d);
    for (let j = from; j < to; j++) {
      const t = segs[j];
      if (Math.max(s.a[0], s.b[0]) < Math.min(t.a[0], t.b[0]) - EPS || Math.min(s.a[0], s.b[0]) > Math.max(t.a[0], t.b[0]) + EPS) continue;
      if (Math.max(s.a[1], s.b[1]) < Math.min(t.a[1], t.b[1]) - EPS || Math.min(s.a[1], s.b[1]) > Math.max(t.a[1], t.b[1]) + EPS) continue;
      const e = sub2(t.b, t.a);
      const m = len2(e);
      const w = sub2(t.a, s.a);
      const det = d[0] * e[1] - d[1] * e[0];
      if (Math.abs(det) > 1e-9 * l * m) {
        const u = (w[0] * e[1] - w[1] * e[0]) / det;
        const v = (w[0] * d[1] - w[1] * d[0]) / det;
        if (u > -EPS / l && u < 1 + EPS / l && v > -EPS / m && v < 1 + EPS / m) {
          s.cuts.push(Math.min(1, Math.max(0, u)));
          t.cuts.push(Math.min(1, Math.max(0, v)));
        }
      } else if (Math.abs(w[0] * d[1] - w[1] * d[0]) / l < EPS) {
        for (const p of [t.a, t.b]) {
          const u = dot2(sub2(p, s.a), d) / (l * l);
          if (u > 0 && u < 1) s.cuts.push(u);
        }
        for (const p of [s.a, s.b]) {
          const v = dot2(sub2(p, t.a), e) / (m * m);
          if (v > 0 && v < 1) t.cuts.push(v);
        }
      }
    }
  };
  spans.forEach((s, n) => {
    const near = spans.slice(n + 1).filter((t) => !apart(s.box, t.box));
    for (let i = s.from; i < s.to; i++) {
      cross(i, i + 1, s.to);
      for (const t of near) cross(i, t.from, t.to);
    }
  });

  const verts: Vec2[] = [];
  /** The points by the square of 0.1 µm they lie in; a number can stand for more than one square. */
  const index = new Map<number, Array<{ x: number; y: number; id: number }>>();
  const slot = (x: number, y: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) | 0;
  const vid = (p: Vec2) => {
    const gx = Math.round(p[0] * 1e4);
    const gy = Math.round(p[1] * 1e4);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const list = index.get(slot(gx + dx, gy + dy));
        if (list) for (const v of list) if (v.x === gx + dx && v.y === gy + dy) return v.id;
      }
    const here = slot(gx, gy);
    const list = index.get(here);
    if (list) list.push({ x: gx, y: gy, id: verts.length });
    else index.set(here, [{ x: gx, y: gy, id: verts.length }]);
    return verts.push(p) - 1;
  };
  const edges = new Map<string, { a: number; b: number; ids: Set<string> }>();
  for (const s of segs) {
    const cuts = [...s.cuts].sort((a, b) => a - b);
    let prev = vid(s.a);
    for (const u of cuts.slice(1)) {
      const next = vid([s.a[0] + (s.b[0] - s.a[0]) * u, s.a[1] + (s.b[1] - s.a[1]) * u]);
      if (next === prev) continue;
      const k = prev < next ? `${prev}:${next}` : `${next}:${prev}`;
      const have = edges.get(k);
      if (have) have.ids.add(s.id);
      else edges.set(k, { a: prev, b: next, ids: new Set([s.id]) });
      prev = next;
    }
  }

  // Dangling ends bound nothing.
  const degree = new Map<number, number>();
  for (const e of edges.values()) for (const v of [e.a, e.b]) degree.set(v, (degree.get(v) || 0) + 1);
  for (let again = true; again; ) {
    again = false;
    for (const [k, e] of edges) {
      if (degree.get(e.a) === 1 || degree.get(e.b) === 1) {
        edges.delete(k);
        degree.set(e.a, degree.get(e.a)! - 1);
        degree.set(e.b, degree.get(e.b)! - 1);
        again = true;
      }
    }
  }

  const out = new Map<number, Array<{ to: number; ang: number; ids: Set<string> }>>();
  const link = (a: number, b: number, ids: Set<string>) => {
    const list = out.get(a) || [];
    list.push({ to: b, ang: Math.atan2(verts[b][1] - verts[a][1], verts[b][0] - verts[a][0]), ids });
    out.set(a, list);
  };
  for (const e of edges.values()) {
    link(e.a, e.b, e.ids);
    link(e.b, e.a, e.ids);
  }
  for (const list of out.values()) list.sort((a, b) => a.ang - b.ang);

  const used = new Set<string>();
  const loops: Array<{ pts: Vec2[]; ids: Set<string>; area: number }> = [];
  for (const [start, list] of out) {
    for (const first of list) {
      if (used.has(`${start}>${first.to}`)) continue;
      const pts: Vec2[] = [];
      const ids = new Set<string>();
      let from = start;
      let step = first;
      for (let guard = 0; guard < 100000; guard++) {
        used.add(`${from}>${step.to}`);
        pts.push(verts[from]);
        step.ids.forEach((id) => ids.add(id));
        const next = out.get(step.to)!;
        const back = next.findIndex((n) => n.to === from);
        const turn = next[(back - 1 + next.length) % next.length];
        from = step.to;
        step = turn;
        if (from === start && step.to === first.to) break;
      }
      loops.push({ pts, ids, area: signedArea(pts) });
    }
  }

  const bounded = loops.filter((l) => l.area > 1e-6);
  const outers = loops.filter((l) => l.area < -1e-6);
  const holesOf = new Map<(typeof loops)[number], Vec2[][]>();
  for (const h of outers) {
    let best: (typeof loops)[number] | null = null;
    for (const b of bounded) {
      if (b.area <= -h.area + 1e-6 || (best && b.area >= best.area)) continue;
      if (h.pts.every((p) => insidePolygon(p, b.pts))) best = b;
    }
    if (best) holesOf.set(best, [...(holesOf.get(best) || []), [...h.pts].reverse()]);
  }

  const seen = new Map<string, number>();
  const regions = bounded.map((b) => {
    const holes = holesOf.get(b) || [];
    const base = [...b.ids].sort().join('+');
    const nth = seen.get(base) || 0;
    seen.set(base, nth + 1);
    return {
      outer: b.pts,
      holes,
      key: nth ? `${base}#${nth}` : base,
      point: interiorPoint(b.pts, holes),
      area: b.area - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0),
    };
  });
  regionCache.set(detail, regions);
  return regions;
}

/** "Faces of Sketch 2": what was drawn, not what is left over of the face it was drawn on. */
export function ownRegions(detail: SketchDetail | null | undefined): Region[] {
  const drawn = new Map((detail?.curves || []).filter(isDrawn).map((c) => [String(c.id), c]));
  const all = sketchRegions(detail).filter((r) => r.key.split('#')[0].split('+').some((id) => drawn.has(id)));
  // The inside of a letter stays open, but not what stands in it again.
  const letter = (r: Region) => r.key.split('#')[0].split('+').every((id) => drawn.get(id)?.link);
  const letters = all.filter(letter);
  return all.filter((r) => !letters.includes(r) || letters.filter((o) => o !== r && o.holes.some((h) => insidePolygon(r.point, h))).length % 2 === 0);
}

const shapeCache = new WeakMap<SketchDetail, Region[]>();
/** What can be picked while the sketch is open: only what drawn curves close off, not the rest of the face it lies on. */
export function drawnRegions(detail: SketchDetail): Region[] {
  let shapes = shapeCache.get(detail);
  if (!shapes) {
    const all = sketchRegions(detail);
    const drawn = (detail.curves || []).filter(isDrawn);
    const own = drawn.length === detail.curves?.length ? null : sketchRegions({ ...detail, curves: drawn });
    // Most are the same in both.
    const same = new Map(own?.map((o) => [o.key, o]));
    const within = (r: Region) => {
      const o = same.get(r.key);
      return (o && insideRegion(r.point, o)) || own!.some((x) => insideRegion(r.point, x));
    };
    shapeCache.set(detail, (shapes = own ? all.filter(within) : all));
  }
  return shapes;
}

export function triangulate(outer: Vec2[], holes: Vec2[][]): { pts: Vec2[]; tris: number[][] } {
  const v = (p: Vec2) => new THREE.Vector2(p[0], p[1]);
  const tris = THREE.ShapeUtils.triangulateShape(outer.map(v), holes.map((h) => h.map(v)));
  return { pts: [...outer, ...holes.flat()], tris };
}

/** The middle of the longest way across along a few level lines; triangles take long with many holes. */
function widest(outer: Vec2[], holes: Vec2[][]): Vec2 {
  const ys = outer.map((p) => p[1]);
  const [low, high] = [ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))];
  let best: Vec2 = outer[0];
  let most = -1;
  for (let k = 1; k < 100; k++) {
    // Uneven, so that no line runs along the drawn ones.
    const y = low + ((high - low) * (k + 0.137)) / 100.5;
    const at: number[] = [];
    for (const l of [outer, ...holes])
      for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i][1] > y !== l[j][1] > y) at.push(((l[j][0] - l[i][0]) * (y - l[i][1])) / (l[j][1] - l[i][1]) + l[i][0]);
    at.sort((a, b) => a - b);
    for (let i = 0; i + 1 < at.length; i += 2) if (at[i + 1] - at[i] > most) [most, best] = [at[i + 1] - at[i], [(at[i] + at[i + 1]) / 2, y]];
  }
  return best;
}

function interiorPoint(outer: Vec2[], holes: Vec2[][]): Vec2 {
  if (holes.length > 100) return widest(outer, holes);
  const { pts, tris } = triangulate(outer, holes);
  let best: Vec2 = outer[0];
  let area = -1;
  for (const [i, j, k] of tris) {
    const a = Math.abs(signedArea([pts[i], pts[j], pts[k]]));
    if (a > area) {
      area = a;
      best = [(pts[i][0] + pts[j][0] + pts[k][0]) / 3, (pts[i][1] + pts[j][1] + pts[k][1]) / 3];
    }
  }
  return best;
}

/** A region with its round sides as fine as `px` asks for, to be drawn. */
export function finer(r: Region, curves: SketchCurve[], px: number): Region {
  const round = curves.flatMap((c) => (c.center_at && c.radius && c.radius / px > COARSE ? [{ c: c.center_at, r: c.radius }] : []));
  if (!round.length) return r;
  const loop = (l: Vec2[]) =>
    l.flatMap((p, i) => {
      const q = l[(i + 1) % l.length];
      const on = round.find((o) => dist2(p, q) < o.r * 0.1 && Math.abs(dist2(p, o.c) - o.r) < o.r * 1e-6 && Math.abs(dist2(q, o.c) - o.r) < o.r * 1e-6);
      if (!on) return [p];
      const a0 = Math.atan2(p[1] - on.c[1], p[0] - on.c[0]);
      const turn = Math.atan2(q[1] - on.c[1], q[0] - on.c[0]) - a0;
      const sweep = Math.atan2(Math.sin(turn), Math.cos(turn));
      const n = Math.max(1, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * pieces(on.r, px)));
      return [p, ...Array.from({ length: n - 1 }, (_, k): Vec2 => [on.c[0] + Math.cos(a0 + (sweep * (k + 1)) / n) * on.r, on.c[1] + Math.sin(a0 + (sweep * (k + 1)) / n) * on.r])];
    });
  return { ...r, outer: loop(r.outer), holes: r.holes.map(loop) };
}

export function regionGeometry(r: Region, basis: Basis, lift: number): THREE.BufferGeometry {
  const { pts, tris } = triangulate(r.outer, r.holes);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((p) => basis.to3(p, lift).toArray()), 3));
  g.setIndex(tris.flat());
  return g;
}

export function closestOnCurve(c: SketchCurve, p: Vec2): { at: Vec2; d: number } | null {
  if ((c.type === 'circle' || (c.type === 'arc' && c.start_at && c.end_at)) && c.center_at && c.radius) {
    const v = sub2(p, c.center_at);
    const { a0, sweep } = c.type === 'arc' ? arcSweep(c) : { a0: 0, sweep: Math.PI * 2 };
    const past = (((Math.atan2(v[1], v[0]) - a0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const at = past <= sweep ? add2(c.center_at, [Math.cos(a0 + past), Math.sin(a0 + past)], c.radius) : dist2(p, c.start_at!) < dist2(p, c.end_at!) ? c.start_at! : c.end_at!;
    return { at, d: dist2(at, p) };
  }
  const pts = curvePoints(c);
  let best: { at: Vec2; d: number } | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const e = sub2(pts[i + 1], pts[i]);
    const u = Math.max(0, Math.min(1, dot2(sub2(p, pts[i]), e) / (dot2(e, e) || 1)));
    const at = add2(pts[i], e, u);
    const d = dist2(at, p);
    if (!best || d < best.d) best = { at, d };
  }
  return best;
}

/** Trims a length to at most three decimals, the way Onshape shows one. */
/** The document's unit of length; the engine itself counts in millimetres. */
export const LENGTH = { name: 'mm', mm: 1 };
export const setLength = (unit: string) => Object.assign(LENGTH, unit === 'in' ? { name: 'in', mm: 25.4 } : { name: 'mm', mm: 1 });
/** Millimetres as a number of the document's unit, without and with its name. */
export const bare = (mm: number, digits = 3) => fmt(mm / LENGTH.mm, digits);
export const len = (mm: number, digits = LENGTH.name === 'in' ? 5 : 3) => `${bare(mm, digits)} ${LENGTH.name}`;

export const fmt = (v: number, digits = 3) => {
  const s = digits ? v.toFixed(digits).replace(/\.?0+$/, '') : v.toFixed();
  return s === '-0' ? '0' : s;
};

/* ---------------------------------------------------------------- dimensions */

/** What a dimension measures, resolved to sketch coordinates. */
export type DimShape =
  | { kind: 'linear'; a: Vec2; b: Vec2; /** measuring direction */ u: Vec2; value: number }
  | { kind: 'diameter' | 'radius'; c: Vec2; r: number; value: number; /** From an arc's centre to its middle. */ mid?: Vec2 }
  /** `reach`: how far the lines themselves go from the corner along the two sides. */
  | { kind: 'angle'; at: Vec2; d0: Vec2; d1: Vec2; reach: [number, number]; value: number; /** Seen from the side where neither line goes: the long way round. */ reflex: boolean };

export interface DimGraphics {
  lines: Array<[Vec2, Vec2]>;
  arcs: Array<{ c: Vec2; r: number; a0: number; a1: number }>;
  arrows: Array<{ at: Vec2; dir: Vec2 }>;
  text: Vec2;
  label: string;
}

export function linePair(c: SketchCurve): [Vec2, Vec2] | null {
  return c.type === 'line' && c.start_at && c.end_at ? [c.start_at, c.end_at] : null;
}

export function dimShape(detail: SketchDetail, k: Record<string, unknown>): DimShape | null {
  const pt = (i: unknown): Vec2 | null => (typeof i === 'number' ? detail.points?.[i]?.at ?? null : null);
  const cv = (i: unknown): SketchCurve | null => (typeof i === 'number' ? detail.curves?.[i] ?? null : null);
  const value = Number(k.value);
  const line = cv(k.l) && linePair(cv(k.l)!);
  switch (k.type) {
    case 'length':
      return line ? { kind: 'linear', a: line[0], b: line[1], u: norm2(sub2(line[1], line[0])), value } : null;
    case 'distance_x':
    case 'distance_y':
    case 'distance': {
      const a = pt(k.p);
      const b = pt(k.q);
      if (!a || !b) return null;
      const u: Vec2 = k.type === 'distance_x' ? [1, 0] : k.type === 'distance_y' ? [0, 1] : norm2(sub2(b, a));
      return { kind: 'linear', a, b, u, value };
    }
    case 'point_line_distance': {
      const p = pt(k.p);
      return p && line ? pointLine(p, line, value) : null;
    }
    case 'diameter':
    case 'radius': {
      const c = cv(k.c ?? k.a ?? k.l);
      if (!c?.center_at || !c.radius) return null;
      const { a0, sweep } = c.type === 'arc' ? arcSweep(c) : { a0: 0, sweep: 0 };
      const mid: Vec2 | undefined = sweep ? [Math.cos(a0 + sweep / 2), Math.sin(a0 + sweep / 2)] : undefined;
      return { kind: k.type as 'diameter' | 'radius', c: c.center_at, r: c.radius, value, mid };
    }
    case 'angle': {
      const [a, b] = [cv(k.a), cv(k.b)].map((c) => c && linePair(c));
      return a && b ? lineAngle(a, b, detail.dimText?.[String(k.id)], (value * 180) / Math.PI) : null;
    }
    case 'circle_circle_distance':
    case 'line_circle_distance':
    case 'point_circle_distance': {
      const [a, b] = [cv(k.c ?? k.a), cv(k.b)];
      const to = k.type === 'point_circle_distance' ? pt(k.p) : k.type === 'line_circle_distance' ? line : b?.center_at && b.radius ? { c: b.center_at, r: b.radius } : null;
      return a?.center_at && a.radius && to ? roundGap({ c: a.center_at, r: a.radius }, to, value, k.axis === 'horizontal' ? [1, 0] : k.axis === 'vertical' ? [0, 1] : undefined) : null;
    }
    case 'pattern_spacing': {
      const p = detail.patterns?.find((x) => x.id === k.pattern || x.rows === k.pattern);
      const a = p && middleOfAll(sourceOf(detail, p));
      if (!a) return null;
      const way = k.second ? 1 : 0;
      const u: Vec2 = way ? [0, 1] : [1, 0];
      return { kind: 'linear', a, b: add2(a, u, p.steps[way]), u, value: Math.abs(value) };
    }
    case 'offset_distance': {
      const out = (detail.curves || []).find((c) => String(c.id) === String(k.output));
      const cap = slotCap(detail, k);
      if (cap) return { kind: 'diameter', c: cap.center_at!, r: cap.radius!, value: value * 2 };
      return out ? offsetShape(detail, out, value) : null;
    }
    default: {
      const other = cv(k.m) && linePair(cv(k.m)!);
      return line && other ? pointLine(other[0], line, value) : null;
    }
  }
}

/** A slot is an offset to both sides, closed by arcs: the arc at one end, when this is one. */
export function slotCap(detail: SketchDetail, k: Record<string, unknown>): SketchCurve | null {
  if (k.type !== 'offset_distance') return null;
  const all = detail.constraints as Array<Record<string, unknown>>;
  if (!all.some((o) => o.id !== k.id && o.type === k.type && o.param === k.param)) return null;
  const out = (detail.curves || []).find((c) => String(c.id) === String(k.output));
  if (!out?.start_at || !out.end_at) return null;
  const ends = [out.start_at, out.end_at];
  const caps = (detail.curves || []).filter(
    (c) =>
      c.type === 'arc' && c.id !== out.id && c.start_at && c.end_at && Math.abs(c.radius! - Number(k.value)) < 1e-4 &&
      ends.some((e) => dist2(e, c.start_at!) < 1e-4 || dist2(e, c.end_at!) < 1e-4)
  );
  return caps.find((c) => ends[0] && (dist2(ends[0], c.start_at!) < 1e-4 || dist2(ends[0], c.end_at!) < 1e-4)) ?? caps[0] ?? null;
}

/** The curve an offset was made from is the one lying alongside it at that distance. */
function offsetShape(detail: SketchDetail, out: SketchCurve, value: number): DimShape | null {
  const line = linePair(out);
  const near = (d: number) => Math.abs(Math.abs(d) - value) < 1e-4;
  let best: { d: number; shape: DimShape } | null = null;
  for (const c of detail.curves || []) {
    if (c === out || c.helper) continue;
    let a: Vec2;
    let u: Vec2;
    const own = linePair(c);
    if (line && own) {
      const e = norm2(sub2(own[1], own[0]));
      const f = norm2(sub2(line[1], line[0]));
      if (Math.abs(e[0] * f[1] - e[1] * f[0]) > 1e-6) continue;
      const n: Vec2 = [-e[1], e[0]];
      const h = dot2(sub2(line[0], own[0]), n);
      if (!near(h)) continue;
      a = [(own[0][0] + own[1][0]) / 2, (own[0][1] + own[1][1]) / 2];
      u = h < 0 ? [-n[0], -n[1]] : n;
    } else if (out.center_at && c.center_at && out.radius && c.radius && dist2(out.center_at, c.center_at) < 1e-4) {
      if (!near(out.radius - c.radius)) continue;
      const { a0, sweep } = c.type === 'arc' ? arcSweep(c) : { a0: Math.PI / 2, sweep: 0 };
      const w: Vec2 = [Math.cos(a0 + sweep / 2), Math.sin(a0 + sweep / 2)];
      a = add2(c.center_at, w, c.radius);
      u = out.radius < c.radius ? [-w[0], -w[1]] : w;
    } else continue;
    const b = add2(a, u, value);
    const d = closestOnCurve(out, b)?.d ?? Infinity;
    if (!best || d < best.d) best = { d, shape: { kind: 'linear', a, b, u, value } };
  }
  return best?.shape ?? null;
}

/** Where a dimension's text is: placed by hand, or where its kind goes by itself. */
export function dimTextAt(detail: SketchDetail, k: Record<string, unknown>, s: DimShape, px: number): Vec2 {
  const placed = detail.dimText?.[String(k.id)];
  if (placed) return placed;
  if (k.type === 'offset_distance' && s.kind === 'diameter') return [s.c[0], s.c[1] + s.r + 94 * px];
  if (k.type === 'offset_distance' && s.kind === 'linear') return [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
  if (k.type === 'pattern_spacing' && s.kind === 'linear') return spacingText(s.a, s.b, Boolean(k.second), px);
  if (s.kind === 'linear') {
    const legs = chamferLegs(detail, k);
    if (legs) return legText(s.a, s.b, legs, px);
  }
  return defaultDimText(detail, s, px);
}

/** The spacing of a pattern is written well clear of it: below, or to the left. */
export const spacingText = (a: Vec2, b: Vec2, upright: boolean, px: number): Vec2 =>
  upright ? [a[0] - 100 * px, (a[1] + b[1]) / 2] : [(a[0] + b[0]) / 2, a[1] - 100 * px];

const isLeg = (detail: SketchDetail, k: Record<string, unknown>) =>
  k.type === 'distance' && typeof k.p === 'number' && /^corner/.test(String(detail.points?.[k.p]?.id)) && /^chamfer_/.test(String(k.param));

/** For one size of a chamfer, where the other one ends. */
function chamferLegs(detail: SketchDetail, k: Record<string, unknown>): Vec2 | null {
  if (!isLeg(detail, k)) return null;
  const twin = (detail.constraints as Array<Record<string, unknown>>).find((c) => c !== k && c.id !== k.id && c.p === k.p && isLeg(detail, c));
  return (twin && detail.points?.[twin.q as number]?.at) || null;
}

/** Slots have one size for both sides; chamfers made together share their sizes, which are shown on the first one only. */
export function shownDims(detail: SketchDetail) {
  const seen = new Set<unknown>();
  return (detail.constraints || []).filter((k) => {
    if (k.helper || !/Dimension$/.test(String(k.name))) return false;
    if (!isLeg(detail, k) && k.type !== 'offset_distance') return true;
    if (seen.has(k.param)) return false;
    seen.add(k.param);
    return true;
  });
}

export function pointLine(p: Vec2, line: [Vec2, Vec2], value?: number): DimShape {
  const e = norm2(sub2(line[1], line[0]));
  const foot = add2(line[0], e, dot2(sub2(p, line[0]), e));
  const d = dist2(p, foot);
  const u: Vec2 = d > 1e-9 ? norm2(sub2(foot, p)) : [-e[1], e[0]];
  return { kind: 'linear', a: p, b: foot, u, value: value ?? d };
}

type Round = { c: Vec2; r: number };
/** The gap between a circle or arc and a point, a line or another one, as narrow as it is or along an axis. */
export function roundGap(k: Round, to: Vec2 | [Vec2, Vec2] | Round, value?: number, axis?: Vec2): DimShape {
  const gap = (p: Vec2, q: Vec2, spare: Vec2): DimShape => {
    const d = dist2(p, q);
    return { kind: 'linear', a: p, b: q, u: axis ?? (d > 1e-9 ? norm2(sub2(q, p)) : spare), value: value ?? d };
  };
  const towards = (at: Vec2, spare: Vec2 = [1, 0]): Vec2 => {
    const v = sub2(at, k.c);
    if (axis) return dot2(v, axis) < 0 ? [-axis[0], -axis[1]] : axis;
    return len2(v) > 1e-9 ? norm2(v) : spare;
  };
  if ('c' in to) {
    const w = towards(to.c);
    // Side by side the near edges count, one inside the other those on the side where they are closest.
    if (dist2(k.c, to.c) > Math.abs(k.r - to.r)) return gap(add2(k.c, w, k.r), add2(to.c, w, -to.r), w);
    const s = k.r > to.r ? 1 : -1;
    return gap(add2(k.c, w, s * k.r), add2(to.c, w, s * to.r), w);
  }
  if (typeof to[0] === 'number') return gap(add2(k.c, towards(to as Vec2), k.r), to as Vec2, towards(to as Vec2));
  const line = to as [Vec2, Vec2];
  const e = norm2(sub2(line[1], line[0]));
  const foot = add2(line[0], e, dot2(sub2(k.c, line[0]), e));
  const w = towards(foot, [-e[1], e[0]]);
  return gap(add2(k.c, w, k.r), foot, w);
}

/** The angle between two lines, on the side of their crossing where the text is. */
export function lineAngle(l: [Vec2, Vec2], m: [Vec2, Vec2], text?: Vec2 | null, value?: number): DimShape | null {
  const d = sub2(l[1], l[0]);
  const e = sub2(m[1], m[0]);
  const det = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(det) < 1e-9) return null;
  const w = sub2(m[0], l[0]);
  const at = add2(l[0], d, (w[0] * e[1] - w[1] * e[0]) / det);
  const away = (a: Vec2, b: Vec2) => norm2(sub2(dist2(a, at) > dist2(b, at) ? a : b, at));
  let d0 = away(...l);
  let d1 = away(...m);
  const between = () => (Math.acos(Math.max(-1, Math.min(1, dot2(d0, d1)))) * 180) / Math.PI;
  if (text && dist2(text, at) > 1e-6) {
    const t = sub2(text, at);
    const k = d0[0] * d1[1] - d0[1] * d1[0];
    if ((t[0] * d1[1] - t[1] * d1[0]) / k < 0) d0 = [-d0[0], -d0[1]];
    if ((d0[0] * t[1] - d0[1] * t[0]) / (d0[0] * d1[1] - d0[1] * d1[0]) < 0) d1 = [-d1[0], -d1[1]];
  }
  if (value != null && Math.abs(between() - value) > Math.abs(180 - between() - value)) d1 = [-d1[0], -d1[1]];
  const reach = (line: [Vec2, Vec2], u: Vec2) => Math.max(...line.map((p) => dot2(sub2(p, at), u)));
  const far: [number, number] = [reach(l, d0), reach(m, d1)];
  const reflex = far[0] < 1e-6 && far[1] < 1e-6;
  if (reflex) [d0, d1, far[0], far[1]] = [[-d0[0], -d0[1]], [-d1[0], -d1[1]], reach(l, [-d0[0], -d0[1]]), reach(m, [-d1[0], -d1[1]])];
  const v = value ?? between();
  return { kind: 'angle', at, d0, d1, reach: far, value: reflex ? 360 - v : v, reflex };
}

/** Where a dimension's text goes when nobody placed it: outside the drawing, 45 px off the entity. */
export function defaultDimText(detail: SketchDetail | null, s: DimShape, px: number): Vec2 {
  if (s.kind === 'linear') {
    const own = (detail?.curves || []).filter((c) => isDrawn(c) && !c.construction).flatMap(curvePoints);
    const mid: Vec2 = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    const n: Vec2 = [-s.u[1], s.u[0]];
    const c: Vec2 = own.length ? [own.reduce((t, p) => t + p[0], 0) / own.length, own.reduce((t, p) => t + p[1], 0) / own.length] : [0, 0];
    const lean = dot2(sub2(mid, c), n);
    // On the drawing's own axis there is no outside: go below, or left.
    const side = Math.abs(lean) > px ? Math.sign(lean) : n[1] < -0.5 || n[0] < -0.5 ? 1 : -1;
    const hs = [dot2(s.a, n), dot2(s.b, n)];
    const h = side > 0 ? Math.max(...hs) : Math.min(...hs);
    return add2(add2(mid, n, h - dot2(mid, n)), n, side * (Math.abs(s.u[1]) > 0.7 ? 41 : 26) * px);
  }
  if (s.kind === 'angle') return add2(s.at, norm2(add2(s.d0, s.d1)), 60 * px);
  if (s.kind === 'radius' && s.mid) return add2(s.c, s.mid, 1e-6);
  return [s.c[0] - s.r - 48 * px, s.c[1]];
}

/** Lays a dimension out in sketch coordinates. `px` is one CSS pixel in millimetres. */
/** A size that only measures: the engine gives it no parameter. */
export const isDriven = (k: Record<string, unknown>) => k.value != null && k.param == null && k.expression == null;

export function dimGraphics(s: DimShape, text: Vec2, px: number, written?: string, driven?: boolean): DimGraphics {
  const v = s.kind === 'angle' ? fmt(s.value) : bare(s.value);
  const label = written ?? (s.kind === 'diameter' ? `Ø${v}` : s.kind === 'radius' ? `R${v}` : s.kind === 'angle' ? `${v}°` : v);
  const g: DimGraphics = {
    lines: [],
    arcs: [],
    arrows: [],
    text,
    label: driven ? `(${label})` : label,
  };
  if (s.kind === 'linear') {
    const n: Vec2 = [-s.u[1], s.u[0]];
    const h = dot2(text, n);
    const foot = (p: Vec2) => add2(p, n, h - dot2(p, n));
    const A = foot(s.a);
    const B = foot(s.b);
    for (const [p, q] of [[s.a, A], [s.b, B]] as Array<[Vec2, Vec2]>) {
      const d = dist2(p, q);
      if (d > 5 * px) {
        const w = norm2(sub2(q, p));
        g.lines.push([add2(p, w, 4 * px), add2(q, w, 5 * px)]);
      }
    }
    const ta = dot2(A, s.u);
    const tb = dot2(B, s.u);
    const lo = Math.min(ta, tb);
    const hi = Math.max(ta, tb);
    const tt = dot2(text, s.u);
    const at = (t: number): Vec2 => add2(A, s.u, t - ta);
    const half = (Math.abs(s.u[0]) * (g.label.length * 4.9 + 5) + Math.abs(s.u[1]) * 13) * px;
    const roomy = hi - lo > 32 * px || tt < lo || tt > hi;
    const span: Array<[number, number]> = [];
    if (tt > lo && tt < hi) span.push([lo, tt - half], [tt + half, hi]);
    else if (tt <= lo) span.push([tt + half, hi]);
    else span.push([lo, tt - half]);
    for (const [p, q] of span) if (q > p) g.lines.push([at(p), at(q)]);
    const out = roomy ? 1 : -1;
    g.arrows.push({ at: at(lo), dir: [-s.u[0] * out, -s.u[1] * out] }, { at: at(hi), dir: [s.u[0] * out, s.u[1] * out] });
    if (!roomy) g.lines.push([at(lo - 18 * px), at(lo)], [at(hi), at(hi + 18 * px)]);
  } else if (s.kind === 'angle') {
    const r = Math.max(12 * px, dist2(text, s.at));
    let a0 = Math.atan2(s.d0[1], s.d0[0]);
    let a1 = Math.atan2(s.d1[1], s.d1[0]);
    if (((a1 - a0 + Math.PI * 4) % (Math.PI * 2)) > Math.PI) [a0, a1] = [a1, a0];
    if (s.reflex) [a0, a1] = [a1, a0];
    while (a1 < a0) a1 += Math.PI * 2;
    // The arc leaves room for the text and has its arrows inside, or outside when it is short.
    let at = Math.atan2(text[1] - s.at[1], text[0] - s.at[0]);
    while (at < a0) at += Math.PI * 2;
    const pad = ((Math.abs(Math.sin(at)) * (g.label.length * 4 + 10) + Math.abs(Math.cos(at)) * 13) * px) / r;
    const roomy = (a1 - a0) * r > 2 * pad * r + 32 * px;
    if (roomy) g.arcs.push({ c: s.at, r, a0, a1: Math.max(a0, at - pad) }, { c: s.at, r, a0: Math.min(a1, at + pad), a1 });
    else g.arcs.push({ c: s.at, r, a0: a0 - (18 * px) / r, a1: a0 }, { c: s.at, r, a0: a1, a1: a1 + (18 * px) / r });
    const on = (a: number): Vec2 => add2(s.at, [Math.cos(a), Math.sin(a)], r);
    const out = roomy ? 1 : -1;
    // The heads are straight; tilted by half their length they stay on the arc.
    const tilt = ((7.5 * px) / r) * out;
    const along = (a: number, k: number): Vec2 => [-Math.sin(a) * k, Math.cos(a) * k];
    g.arrows.push({ at: on(a0), dir: along(a0 + tilt, -out) }, { at: on(a1), dir: along(a1 - tilt, out) });
    // A line that ends short of the arc is carried on to it.
    [s.d0, s.d1].forEach((u, i) => {
      if (s.reach[i] < r - 5 * px) g.lines.push([add2(s.at, u, s.reach[i] + 4 * px), add2(s.at, u, r + 5 * px)]);
    });
  } else {
    const w = sub2(text, s.c);
    const d = len2(w);
    const dir: Vec2 = d > 1e-9 ? norm2(w) : [1, 0];
    const rim = add2(s.c, dir, s.r);
    const pad = (Math.abs(dir[0]) * (g.label.length * 4 + 10) + Math.abs(dir[1]) * 11 + 4) * px;
    if (d > s.r) {
      if (d - pad > s.r) g.lines.push([rim, add2(s.c, dir, d - pad)]);
      g.arrows.push({ at: rim, dir: [-dir[0], -dir[1]] });
    } else {
      if (d + pad < s.r) g.lines.push([add2(s.c, dir, d + pad), rim]);
      g.arrows.push({ at: rim, dir });
    }
  }
  return g;
}
