/** Keeps the texts of dimensions off each other. Only those that nobody placed by hand give way. */
import type { SketchDetail, Vec2 } from '../types';
import { add2, dimGraphics, dimShape, dimTextAt, dist2, hiddenPoints, isDriven, norm2, shownDims, sub2, type DimShape } from './sketchGeom';

type Box = { x: number; y: number; w: number; h: number };
const meet = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

/** Other places for a text, the nearest first. */
function* places(s: DimShape, at: Vec2, px: number): Generator<Vec2> {
  yield at;
  if (s.kind === 'diameter' || (s.kind === 'radius' && dist2(at, s.c) > s.r)) {
    const [d, a] = [dist2(at, s.c), Math.atan2(at[1] - s.c[1], at[0] - s.c[0])];
    for (const out of [0, 30 * px]) for (const deg of [20, -20, 40, -40, 60, -60, 90, -90]) yield add2(s.c, [Math.cos(a + (deg * Math.PI) / 180), Math.sin(a + (deg * Math.PI) / 180)], d + out);
    return;
  }
  const middle: Vec2 = s.kind === 'linear' ? [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2] : s.kind === 'angle' ? s.at : s.c;
  let way: Vec2 = s.kind === 'linear' ? [-s.u[1], s.u[0]] : dist2(at, middle) > 1e-9 ? norm2(sub2(at, middle)) : [1, 0];
  if (s.kind === 'linear' && (at[0] - middle[0]) * way[0] + (at[1] - middle[1]) * way[1] < 0) way = [-way[0], -way[1]];
  // Beside each other, texts take more room than above each other.
  const step = (Math.abs(way[0]) > 0.7 ? 30 : 21) * px;
  for (let k = 1; k <= 8; k++) yield add2(at, way, k * step);
}

const boxOf = (s: DimShape, at: Vec2, px: number, driven = false): Box => ({ x: at[0], y: at[1], w: (dimGraphics(s, at, px, undefined, driven).label.length * 4.7 + 3) * px, h: 9 * px });
/** Points that show; their dots are not to be written over. */
function dotsOf(detail: SketchDetail, px: number): Box[] {
  const hidden = hiddenPoints(detail);
  return (detail.points || []).flatMap((p) => (p.at && !hidden.has(String(p.id)) && (!p.link || p.used) ? [{ x: p.at[0], y: p.at[1], w: 4 * px, h: 4 * px }] : []));
}
/** The line of a dimension along what it measures: which way it runs, how far to the side it lies, from where to where. */
type Rail = { u: Vec2; off: number; from: number; to: number };
function railOf(s: DimShape, at: Vec2): Rail | null {
  if (s.kind !== 'linear') return null;
  const u: Vec2 = s.u[0] < -1e-9 || (Math.abs(s.u[0]) < 1e-9 && s.u[1] < 0) ? [-s.u[0], -s.u[1]] : s.u;
  const along = [s.a, s.b].map((p) => p[0] * u[0] + p[1] * u[1]);
  return { u, off: at[1] * u[0] - at[0] * u[1], from: Math.min(...along), to: Math.max(...along) };
}
const cross = (a: Rail, b: Rail, px: number) =>
  Math.abs(a.u[0] * b.u[1] - a.u[1] * b.u[0]) < 1e-3 && Math.abs(a.off - b.off) < 12 * px && Math.min(a.to, b.to) - Math.max(a.from, b.from) > px;

const free = (s: DimShape, at: Vec2, px: number, taken: Box[], rails: Rail[], driven?: boolean): Vec2 => {
  let near: Vec2 | null = null;
  for (const p of places(s, at, px)) {
    const b = boxOf(s, p, px, driven);
    if (taken.some((t) => meet(t, b))) continue;
    const r = railOf(s, p);
    if (!r || !rails.some((x) => cross(x, r, px))) return p;
    near ??= p;
  }
  return near ?? at;
};

let last: { detail: SketchDetail; px: number; texts: Map<string, Vec2> } | null = null;
/** Where the texts of all dimensions of a sketch go. `px` is one CSS pixel in millimetres. */
export function dimTexts(detail: SketchDetail, px: number): Map<string, Vec2> {
  if (last && last.detail === detail && last.px === px) return last.texts;
  const texts = new Map<string, Vec2>();
  const taken: Box[] = [];
  const rails: Rail[] = [];
  const put = (d: { id: string; s: DimShape; driven: boolean }, at: Vec2) => {
    texts.set(d.id, at);
    taken.push(boxOf(d.s, at, px, d.driven));
    const r = railOf(d.s, at);
    if (r) rails.push(r);
  };
  const all = shownDims(detail).flatMap((k) => {
    const s = dimShape(detail, k);
    return s ? [{ id: String(k.id), s, driven: isDriven(k), at: dimTextAt(detail, k, s, px), fixed: Boolean(detail.dimText?.[String(k.id)]) }] : [];
  });
  for (const d of all) {
    if (d.fixed) put(d, d.at);
  }
  if (all.length > taken.length) taken.push(...dotsOf(detail, px));
  // Short ones go first and stay close, long ones go around them.
  const size = (s: DimShape) => (s.kind === 'linear' ? s.value : 0);
  for (const d of all.filter((d) => !d.fixed).sort((a, b) => size(a.s) - size(b.s))) put(d, free(d.s, d.at, px, taken, rails, d.driven));
  last = { detail, px, texts };
  return texts;
}

/** Where a text for a new dimension covers nothing, as near as possible to `at`. */
export function clearPlace(detail: SketchDetail, s: DimShape, at: Vec2, px: number): Vec2 {
  const texts = dimTexts(detail, px);
  const others = shownDims(detail).flatMap((k) => {
    const [o, p] = [dimShape(detail, k), texts.get(String(k.id))];
    return o && p ? [boxOf(o, p, px, isDriven(k))] : [];
  });
  return free(s, at, px, [...others, ...dotsOf(detail, px)], []);
}
