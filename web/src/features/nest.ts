/** Lays flat parts onto sheets: their outlines as seen from above, and where each goes. No randomness, so the same parts always lie the same way. */
import type { Mesh } from '../mesh';

export type V3 = [number, number, number];
/** x and y of both ends with the material on the left, and how far the true curve bulges out over it. */
export type Seg = [number, number, number, number, number];
interface Body {
  mesh: Mesh;
  faces: Array<{ index: number; plane_normal?: number[] | null; centroid?: number[]; point?: number[] }>;
}

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]): V3 => {
  const l = Math.hypot(...a);
  // A normal that is out by rounding alone is straight.
  return a.map((x) => (Math.abs(x / l) < 1e-12 ? 0 : x / l)) as V3;
};
const pointOf = (m: Mesh, i: number): V3 => [m.points[i * 3], m.points[i * 3 + 1], m.points[i * 3 + 2]];

/** Square to a triangle, and as long as twice its area. */
function normalOf(m: Mesh, i: number): V3 {
  const [p, q, r] = [0, 1, 2].map((k) => pointOf(m, m.tris[i * 3 + k]));
  return cross([q[0] - p[0], q[1] - p[1], q[2] - p[2]], [r[0] - p[0], r[1] - p[1], r[2] - p[2]]);
}
const doubled = (m: Mesh, i: number) => Math.hypot(...normalOf(m, i));

/* ---------------------------------------------------------------- flat parts */

/** How exactly a part has to have the thickness, in mm. */
export const SLACK = 0.01;

/** The ways flat faces look, the one with the most area first, each given once for both sides. */
function waysOf(b: Body): Array<{ n: V3; area: number; faces: Set<number> }> {
  const areas = new Map<number, number>();
  b.mesh.faceOf.forEach((f, i) => {
    areas.set(f, (areas.get(f) ?? 0) + doubled(b.mesh, i));
  });
  const ways: ReturnType<typeof waysOf> = [];
  for (const f of b.faces) {
    if (!f.plane_normal) continue;
    const n = unit(f.plane_normal);
    const area = areas.get(f.index) ?? 0;
    const way = ways.find((w) => Math.hypot(...cross(w.n, n)) < 1e-5) ?? (ways.push({ n, area: 0, faces: new Set() }), ways[ways.length - 1]);
    way.area += area;
    way.faces.add(f.index);
  }
  // Equal ones go by where they look, not by the order the engine gives them in.
  return ways.sort((a, z) => (Math.abs(z.area - a.area) > 1e-6 * z.area ? z.area - a.area : Math.abs(z.n[2]) - Math.abs(a.n[2]) || Math.abs(z.n[1]) - Math.abs(a.n[1])));
}
/** How far a part goes along a direction, both ways. */
function reach({ mesh: m, faces }: Body, n: V3): [number, number] {
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < m.points.length; i += 3) {
    const h = m.points[i] * n[0] + m.points[i + 1] * n[1] + m.points[i + 2] * n[2];
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  // The points of the triangles are rounded, those of the faces are not.
  for (const f of faces) {
    const p = f.centroid ?? f.point;
    if (!p || !f.plane_normal || Math.hypot(...cross(unit(f.plane_normal), n)) > 1e-5) continue;
    const h = dot(p, n);
    if (Math.abs(h - lo) < 1e-3) lo = h;
    if (Math.abs(h - hi) < 1e-3) hi = h;
  }
  return [lo, hi];
}
/** The thickness of a part across its largest flat sides, or null for one that has none. */
export function thicknessOf(b: Body): number | null {
  const way = waysOf(b)[0];
  if (!way) return null;
  const [lo, hi] = reach(b, way.n);
  return hi - lo;
}

export interface Flat {
  /** Turns the part so that it lies on the ground; the rows of the turn, and how far up it then goes. */
  turn: [V3, V3, V3];
  lift: number;
  segs: Seg[];
}
/**
 * The part laid down, or its thickness when that is another one. `any`: not only across its largest sides.
 * `down`: the normal of the face that goes to the bottom. Otherwise that is the side with more flat area, so that pockets look up.
 */
export function layFlat(b: Body, thickness: number, { any = false, down }: { any?: boolean; down?: number[] } = {}): Flat | number | null {
  if (down) {
    const n = unit(down);
    const [lo, hi] = reach(b, n);
    return Math.abs(hi - lo - thickness) > SLACK ? hi - lo : settled(b, n.map((x) => 0 - x) as V3);
  }
  const ways = waysOf(b);
  let first: number | null = null;
  for (const { n, faces } of any ? ways : ways.slice(0, 1)) {
    const [lo, hi] = reach(b, n);
    first ??= hi - lo;
    if (Math.abs(hi - lo - thickness) > SLACK) continue;
    let [low, high] = [0, 0];
    b.mesh.faceOf.forEach((f, i) => {
      if (!faces.has(f)) return;
      const h = dot(pointOf(b.mesh, b.mesh.tris[i * 3]), n);
      if (h < lo + SLACK) low += doubled(b.mesh, i);
      else if (h > hi - SLACK) high += doubled(b.mesh, i);
    });
    if (!low && !high) continue;
    // Two equal sides: it stays the way up it is.
    const same = Math.abs(low - high) < 1e-3 * (low + high);
    const up = same ? [n[2], n[1], n[0]].find((x) => Math.abs(x) > 1e-6)! > 0 : low > high;
    return settled(b, up ? n : (n.map((x) => 0 - x) as V3));
  }
  return first;
}
/** `w`: what looks up afterwards. */
function settled(b: Body, w: V3): Flat {
  const side: V3 = Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(side.map((x, k) => x - w[k] * dot(side, w)));
  const v = cross(w, u);
  return { turn: [u, v, w], lift: 0 - reach(b, w)[0], segs: outline(b.mesh, u, v, w) };
}

/**
 * What the part covers seen from above: the border of all that looks up. Where edges at different heights lie over each other
 * without matching, both stay; the number of turns round a point still tells whether it is covered.
 */
function outline(m: Mesh, u: V3, v: V3, w: V3): Seg[] {
  const flat = new Array<[number, number]>(m.points.length / 3);
  const ids = new Int32Array(flat.length);
  const known = new Map<string, number>();
  const at: Array<[number, number]> = [];
  for (let i = 0; i < flat.length; i++) {
    const p = pointOf(m, i);
    const q: [number, number] = [dot(p, u), dot(p, v)];
    const key = `${Math.round(q[0] * 1e4)},${Math.round(q[1] * 1e4)}`;
    let id = known.get(key);
    if (id === undefined) known.set(key, (id = at.push(q) - 1));
    ids[i] = id;
  }
  const bulges = curvesOf(m);
  const sides = new Map<string, { a: number; b: number; n: number; curve?: { far: number; r: number } }>();
  for (let i = 0; i < m.faceOf.length; i++) {
    const t = [m.tris[i * 3], m.tris[i * 3 + 1], m.tris[i * 3 + 2]];
    const n = normalOf(m, i);
    if (dot(n, w) <= 1e-6 * Math.hypot(...n)) continue;
    for (let k = 0; k < 3; k++) {
      const [i0, i1] = [t[k], t[(k + 1) % 3]];
      const [a, b] = [ids[i0], ids[i1]];
      if (a === b) continue;
      const back = sides.get(`${b},${a}`);
      if (back?.n) {
        back.n--;
        continue;
      }
      const same = sides.get(`${a},${b}`);
      const curve = bulges.get(i0 < i1 ? `${i0},${i1}` : `${i1},${i0}`);
      if (same) (same.n++, (same.curve ??= curve));
      else sides.set(`${a},${b}`, { a, b, n: 1, curve });
    }
  }
  const all = [...sides.values()].flatMap(({ a, b, n, curve }): Seg[] => {
    if (!n) return [];
    const [p, q] = [at[a], at[b]];
    let r = 0;
    if (curve) {
      const f = at[ids[curve.far]];
      if ((q[0] - p[0]) * (f[1] - p[1]) - (q[1] - p[1]) * (f[0] - p[0]) > 0) r = curve.r;
    }
    return Array.from({ length: n }, () => [p[0], p[1], q[0], q[1], r]);
  });
  if (all.length > 3000) return all;
  // Edges of pockets and steps, with the part on both sides, are not needed.
  return all.filter(([x0, y0, x1, y1]) => {
    const l = Math.hypot(x1 - x0, y1 - y0);
    return !covers(all, (x0 + x1) / 2 + ((y1 - y0) / l) * 1e-3, (y0 + y1) / 2 - ((x1 - x0) / l) * 1e-3);
  });
}
/** The pieces of curved edges, by their two points: a point further along the curve, and how far it bulges out from the piece. */
function curvesOf(m: Mesh): Map<string, { far: number; r: number }> {
  const out = new Map<string, { far: number; r: number }>();
  for (const line of m.lines) {
    if (typeof line !== 'object' || line.length < 2) continue;
    const ends = Array.from(line, (k) => [m.sides[k * 4], m.sides[k * 4 + 1]]);
    const meet = new Map<number, number[]>();
    ends.forEach((e, i) => e.forEach((p) => meet.set(p, [...(meet.get(p) ?? []), i])));
    ends.forEach(([a, b], i) => {
      const [p, q] = [pointOf(m, a), pointOf(m, b)];
      const d = unit([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
      let [most, far] = [1e-4, -1];
      for (const [near, j] of [a, b].flatMap((e) => meet.get(e)!.filter((x) => x !== i).map((x) => [e, x]))) {
        const other = ends[j][0] === near ? ends[j][1] : ends[j][0];
        const [s, t] = [pointOf(m, near), pointOf(m, other)];
        const bend = Math.asin(Math.min(1, Math.hypot(...cross(d, unit([t[0] - s[0], t[1] - s[1], t[2] - s[2]])))));
        if (bend > most) [most, far] = [bend, other];
      }
      if (far >= 0) out.set(a < b ? `${a},${b}` : `${b},${a}`, { far, r: (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / 2) * Math.tan(Math.min(most, 1) / 4) });
    });
  }
  return out;
}
/** Whether a point lies in the material. */
export function covers(segs: Seg[], x: number, y: number): boolean {
  let n = 0;
  for (const [x0, y0, x1, y1] of segs) {
    if (y0 <= y === y1 <= y) continue;
    if (x0 + ((y - y0) / (y1 - y0)) * (x1 - x0) > x) n += y1 > y0 ? 1 : -1;
  }
  return n > 0;
}

/* ---------------------------------------------------------------- outlines at an angle */

/** An outline turned one way, with the lower left corner of its box at zero. */
interface Way {
  id: number;
  cos: number;
  sin: number;
  /** What the box was moved by to get there. */
  dx: number;
  dy: number;
  /** Width and height. */
  size: [number, number];
  /** Five numbers for each piece; the second list has x and y exchanged. */
  segs: [Float64Array, Float64Array];
  /** It fills its box. */
  full: boolean;
  area: number;
  mask?: Mask;
}
function boxOf(segs: Seg[]): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const take = (x: number, y: number) => {
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
  };
  for (const [x0, y0, x1, y1, r] of segs) {
    take(x0, y0);
    take(x1, y1);
    const l = Math.hypot(x1 - x0, y1 - y0);
    if (r) take((x0 + x1) / 2 + ((y1 - y0) / l) * r, (y0 + y1) / 2 - ((x1 - x0) / l) * r);
  }
  return box;
}
const spin = (segs: Seg[], c: number, s: number): Seg[] => segs.map(([a, b, d, e, r]) => [c * a - s * b, s * a + c * b, c * d - s * e, s * d + c * e, r]);

/** The turn that gives the smallest box, with its long side along that of the sheet. As it is, if turning gains nothing. */
function straight(segs: Seg[], tall: boolean): [number, number] {
  const points = segs.map((s): [number, number] => [s[0], s[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Array<[number, number]>) => {
    const out: Array<[number, number]> = [];
    for (const p of list) {
      for (let [a, b] = out.slice(-2); out.length > 1 && (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 1e-9; [a, b] = out.slice(-2)) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const hull = [...half(points), ...half([...points].reverse())];
  let best = { area: Infinity, c: 1, s: 0, w: 0, h: 0 };
  hull.forEach((p, i) => {
    const q = hull[(i + 1) % hull.length];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    // The first is no turn at all, the others put one side of the hull level, by an eighth of a circle at most.
    const tries: Array<[number, number]> = i ? [] : [[1, 0]];
    if (l > 1e-6) {
      let [c, s] = [(q[0] - p[0]) / l, (p[1] - q[1]) / l];
      while (c < Math.abs(s) - 1e-12) [c, s] = [s, -c];
      tries.push([c, s]);
    }
    for (const [c, s] of tries) {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of hull) {
        const [a, b] = [c * x - s * y, s * x + c * y];
        [x0, y0, x1, y1] = [Math.min(x0, a), Math.min(y0, b), Math.max(x1, a), Math.max(y1, b)];
      }
      const area = (x1 - x0) * (y1 - y0);
      if (area < best.area * 0.999) best = { area, c, s, w: x1 - x0, h: y1 - y0 };
    }
  });
  const across = tall ? best.w > best.h * 1.001 : best.h > best.w * 1.001;
  return across ? [-best.s, best.c] : [best.c, best.s];
}

/** Every way an outline may lie, each only once. */
function waysToLie(segs: Seg[], turns: number, tall: boolean, seen: Map<string, Way>): Way[] {
  const [bc, bs] = straight(segs, tall);
  const out: Way[] = [];
  for (let k = 0; k < turns; k++) {
    const angle = (2 * Math.PI * k) / turns;
    const [kc, ks] = (4 * k) % turns ? [Math.cos(angle), Math.sin(angle)] : ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[(4 * k) / turns];
    const [cos, sin] = [bc * kc - bs * ks, bs * kc + bc * ks];
    const now = spin(segs, cos, sin);
    const [x0, y0, x1, y1] = boxOf(now);
    const own = now.map((s): Seg => [s[0] - x0, s[1] - y0, s[2] - x0, s[3] - y0, s[4]]);
    const key = own.map((s) => s.map((x) => Math.round(x * 100) || 0).join()).sort().join(';');
    const was = seen.get(key);
    if (was && out.some((w) => w.id === was.id)) continue;
    const area = own.reduce((n, s) => n + (s[0] * s[3] - s[2] * s[1]) / 2, 0);
    const size: [number, number] = [x1 - x0, y1 - y0];
    const way: Way = {
      id: was?.id ?? seen.size, cos, sin, dx: -x0, dy: -y0, size, area, full: area > 0.995 * size[0] * size[1],
      segs: [Float64Array.from(own.flat()), Float64Array.from(own.flatMap(([a, b, c, d, r]) => [b, a, d, c, r]))],
    };
    if (!was) seen.set(key, way);
    out.push(way);
  }
  // Where it makes no difference a part is turned as little as possible.
  return out.sort((a, b) => (Math.abs(b.cos - a.cos) > 1e-9 ? b.cos - a.cos : b.sin - a.sin));
}

/* ---------------------------------------------------------------- placing */

interface Put {
  way: Way;
  at: [number, number];
}
/** What is covered, in squares: one bit each. */
interface Mask {
  rows: number;
  words: number;
  bits: Int32Array;
  /** The square its first bit stands for. */
  x: number;
  y: number;
}
interface Sheet {
  puts: Put[];
  /** Squares that are taken, and by how many of the parts so far. */
  taken: Int32Array | null;
  noted: number;
  /** Where the search for each outline got to: what was taken before stays taken. */
  from: Map<number, number>;
  /** Outlines there is no room for any more. */
  no: Set<number>;
}
export interface SheetSize {
  width: number;
  length: number;
  gap: number;
  edge: number;
}
/** A part on a sheet: it is turned by `cos` and `sin`, then moved. */
export interface Place {
  item: number;
  sheet: number;
  cos: number;
  sin: number;
  x: number;
  y: number;
}
/** About as many steps as go into a tenth of a second. */
const EFFORT = 2e7;
const TINY = 1e-6;

/**
 * Puts every item on a sheet as often as it is asked for, or gives the number of one that is too large for it.
 * `turns`: how many ways round a part may lie, evenly spread.
 */
export function nest(items: Array<{ segs: Seg[]; count: number }>, sheet: SheetSize, turns: number): Place[] | number {
  const room: [number, number] = [sheet.width - 2 * sheet.edge, sheet.length - 2 * sheet.edge];
  const gap = Math.max(sheet.gap, 1e-3);
  const seen = new Map<string, Way>();
  const kinds = items.map((x) => waysToLie(x.segs, turns, sheet.length >= sheet.width, seen).filter((w) => w.size.every((s, k) => s <= room[k] + TINY)));
  const large = kinds.findIndex((k) => !k.length);
  if (large >= 0) return large;

  const square = Math.sqrt((room[0] * room[1]) / 30000);
  const [cols, rows] = [Math.ceil(room[0] / square), Math.ceil(room[1] / square)];
  // Outlines reach over the border of the sheet by half the spacing.
  const pad = Math.ceil((gap / 2 + Math.max(...items.flatMap((x) => x.segs.map((s) => s[4])))) / square) + 3;
  const words = Math.ceil((cols + 2 * pad) / 32) + 1;
  let effort = 0;

  /** The squares an outline touches, half the spacing around it included. */
  const cover = (way: Way, x: number, y: number): Mask => {
    const wide = Math.max(...Array.from({ length: way.segs[0].length / 5 }, (_, i) => way.segs[0][i * 5 + 4])) + gap / 2 + square * 0.70711;
    const [x0, y0] = [Math.floor((x - wide) / square), Math.floor((y - wide) / square)];
    const [n, m] = [Math.ceil((x + way.size[0] + wide) / square) - x0 + 1, Math.ceil((y + way.size[1] + wide) / square) - y0 + 1];
    const mask: Mask = { rows: m, words: Math.ceil(n / 32), bits: new Int32Array(m * Math.ceil(n / 32)), x: x0, y: y0 };
    const set = (i: number, j: number) => (mask.bits[j * mask.words + (i >> 5)] |= 1 << (i & 31));
    const crossings: Array<Array<[number, number]>> = Array.from({ length: m }, () => []);
    const s = way.segs[0];
    for (let k = 0; k < s.length; k += 5) {
      // In squares from the corner of the mask; the middle of the first one is at 0.
      const [ax, ay, bx, by] = [(s[k] + x) / square - x0 - 0.5, (s[k + 1] + y) / square - y0 - 0.5, (s[k + 2] + x) / square - x0 - 0.5, (s[k + 3] + y) / square - y0 - 0.5];
      const near = (s[k + 4] + gap / 2) / square + 0.70711;
      const [dx, dy] = [bx - ax, by - ay];
      const l2 = dx * dx + dy * dy || 1;
      for (let j = Math.max(0, Math.ceil(Math.min(ay, by) - near)); j <= Math.min(m - 1, Math.floor(Math.max(ay, by) + near)); j++)
        for (let i = Math.max(0, Math.ceil(Math.min(ax, bx) - near)); i <= Math.min(n - 1, Math.floor(Math.max(ax, bx) + near)); i++) {
          const t = Math.max(0, Math.min(1, ((i - ax) * dx + (j - ay) * dy) / l2));
          if ((ax + t * dx - i) ** 2 + (ay + t * dy - j) ** 2 <= near * near) set(i, j);
        }
      for (let j = Math.max(0, Math.ceil(Math.min(ay, by))); j < Math.max(ay, by) && j < m; j++) crossings[j].push([ax + ((j - ay) / dy) * dx, dy < 0 ? 1 : -1]);
    }
    crossings.forEach((list, j) => {
      list.sort((a, b) => a[0] - b[0]);
      let inside = 0;
      list.forEach(([from, step], i) => {
        inside += step;
        if (inside > 0 && list[i + 1]) for (let q = Math.max(0, Math.ceil(from)); q <= Math.min(n - 1, list[i + 1][0]); q++) set(q, j);
      });
    });
    effort += (s.length / 5) * (n + m) + n * m;
    return mask;
  };
  const note = (sh: Sheet) => {
    sh.taken ??= new Int32Array((rows + 2 * pad) * words);
    for (; sh.noted < sh.puts.length; sh.noted++) {
      const p = sh.puts[sh.noted];
      const mask = cover(p.way, p.at[0], p.at[1]);
      const shift = (mask.x + pad) & 31;
      const word = (mask.x + pad) >> 5;
      for (let j = 0; j < mask.rows; j++) {
        const row = mask.y + pad + j;
        if (row < 0 || row >= rows + 2 * pad) continue;
        for (let k = 0; k < mask.words; k++) {
          const bits = mask.bits[j * mask.words + k];
          const to = row * words + word + k;
          if (word + k < words) sh.taken[to] |= bits << shift;
          if (shift && word + k + 1 < words) sh.taken[to + 1] |= bits >>> (32 - shift);
        }
      }
    }
    return sh.taken;
  };

  /** The lowest place on the squares, and there the one furthest left. */
  const search = (sh: Sheet, way: Way, top: number): [number, number] | null => {
    const taken = note(sh);
    const mask = (way.mask ??= cover(way, 0, 0));
    const [n, m] = [Math.floor((room[0] - way.size[0] + TINY) / square) + 1, Math.floor((room[1] - way.size[1] + TINY) / square) + 1];
    const start = sh.from.get(way.id) ?? 0;
    for (let spot = start; spot < n * m; spot++) {
      const [i, j] = [spot % n, Math.floor(spot / n)];
      if (j * square + way.size[1] >= top) {
        sh.from.set(way.id, spot);
        return null;
      }
      const shift = (mask.x + pad + i) & 31;
      const word = (mask.x + pad + i) >> 5;
      let free = true;
      for (let q = 0, bit = 0; free && q < mask.rows; q++) {
        const row = (mask.y + pad + j + q) * words + word;
        if (row >= taken.length) break;
        for (let k = 0; k < mask.words; k++, bit++) {
          const bits = mask.bits[bit];
          if ((taken[row + k] & (bits << shift)) | (shift && taken[row + k + 1] & (bits >>> (32 - shift)))) {
            free = false;
            break;
          }
        }
        effort += mask.words;
      }
      if (free) {
        sh.from.set(way.id, spot);
        return [i * square, j * square];
      }
    }
    sh.from.set(way.id, n * m);
    return null;
  };

  /** The lowest corner between the boxes of the others, which packs rectangles without any loss. */
  const corner = (sh: Sheet, way: Way, top: number): [number, number] | null => {
    const spots = (k: number) => [...new Set([0, ...sh.puts.map((p) => p.at[k] + p.way.size[k] + gap)])].filter((x) => x + way.size[k] <= room[k] + TINY).sort((a, b) => a - b);
    const xs = spots(0);
    for (const y of spots(1)) {
      if (y + way.size[1] >= top) return null;
      const beside = sh.puts.filter((p) => p.at[1] < y + way.size[1] + gap - TINY && p.at[1] + p.way.size[1] > y - gap + TINY);
      effort += sh.puts.length + xs.length * beside.length;
      for (const x of xs) if (beside.every((p) => p.at[0] >= x + way.size[0] + gap - TINY || p.at[0] + p.way.size[0] <= x - gap + TINY)) return [x, y];
    }
    return null;
  };

  /** Moves a part down (`k` 1) or left (0) as far as nothing is in the way. */
  const push = (sh: Sheet, way: Way, at: [number, number], k: 0 | 1) => {
    const [still, now] = [at[1 - k], at[k]];
    const a = way.segs[1 - k];
    let limit = 0;
    for (const p of sh.puts) {
      const [ps, pn] = [p.at[1 - k], p.at[k]];
      if (ps >= still + way.size[1 - k] + gap || ps + p.way.size[1 - k] + gap <= still || pn >= now + way.size[k] || pn + p.way.size[k] + gap <= limit) continue;
      const b = p.way.segs[1 - k];
      effort += (a.length * b.length) / 25;
      for (let j = 0; j < b.length; j += 5) {
        const [bx0, by0, bx1, by1] = [b[j] + ps, b[j + 1] + pn, b[j + 2] + ps, b[j + 3] + pn];
        const [low, high, up] = [Math.min(bx0, bx1), Math.max(bx0, bx1), Math.max(by0, by1)];
        for (let i = 0; i < a.length; i += 5) {
          const s = gap + a[i + 4] + b[j + 4] - 1e-7;
          const [ax0, ay0, ax1, ay1] = [a[i], a[i + 1], a[i + 2], a[i + 3]];
          if (still <= low - Math.max(ax0, ax1) - s || still >= high - Math.min(ax0, ax1) + s || up - Math.min(ay0, ay1) + s <= limit) continue;
          // One piece is closer than `s` to the other while the part is within `s` of this four-sided figure.
          const x = [bx0 - ax0, bx1 - ax0, bx1 - ax1, bx0 - ax1];
          const y = [by0 - ay0, by1 - ay0, by1 - ay1, by0 - ay1];
          let [lo, hi] = [Infinity, -Infinity];
          for (let q = 0; q < 4; q++) {
            const e = (q + 1) & 3;
            const d = still - x[q];
            if (Math.abs(d) < s) {
              const h = Math.sqrt(s * s - d * d);
              lo = Math.min(lo, y[q] - h);
              hi = Math.max(hi, y[q] + h);
            }
            const [ex, ey] = [x[e] - x[q], y[e] - y[q]];
            if (Math.abs(ex) < 1e-9) continue;
            const l = Math.hypot(ex, ey);
            for (const side of [s / l, -s / l]) {
              const t = (still - (x[q] - ey * side)) / ex;
              if (t < 0 || t > 1) continue;
              const h = y[q] + ex * side + t * ey;
              lo = Math.min(lo, h);
              hi = Math.max(hi, h);
            }
          }
          if (hi <= limit || lo >= now) continue;
          if (hi > now) return now;
          limit = hi;
        }
      }
    }
    return Math.min(limit, now);
  };
  const settle = (sh: Sheet, way: Way, at: [number, number]): [number, number] => {
    let now = at;
    for (let round = 0; round < 6; round++) {
      const y = push(sh, way, now, 1);
      const x = push(sh, way, [now[0], y], 0);
      const still = now[1] - y + (now[0] - x) < 1e-3;
      now = [x, y];
      if (still) break;
    }
    return now;
  };

  const place = (sh: Sheet, ways: Way[]): Put | null => {
    let best: Put | null = null;
    let top = Infinity;
    for (const way of ways) {
      if (sh.no.has(way.id)) continue;
      const plain = way.full && sh.puts.every((p) => p.way.full);
      const spots = [corner(sh, way, top), !sh.puts.length || plain || effort > 4 * EFFORT ? null : search(sh, way, top)].filter((s) => s != null);
      if (!spots.length && top === Infinity) sh.no.add(way.id);
      for (const s of spots) {
        const at = settle(sh, way, s);
        const now = at[1] + way.size[1];
        if (best && (now > top + 1e-3 || (now > top - 1e-3 && at[0] >= best.at[0] - 1e-3))) continue;
        [best, top] = [{ way, at }, now];
      }
    }
    return best;
  };

  const pieces = items.flatMap((x, item) => Array.from({ length: x.count }, () => item));
  const largest = [(w: Way) => w.area, (w: Way) => Math.max(...w.size), (w: Way) => Math.min(...w.size)];
  let best: { sheets: Sheet[]; places: Place[]; top: number } | null = null;
  for (const by of largest) {
    if (best && effort > EFFORT) break;
    const order = [...pieces].sort((a, b) => by(kinds[b][0]) - by(kinds[a][0]) || kinds[b][0].area - kinds[a][0].area || a - b);
    const sheets: Sheet[] = [];
    const places: Place[] = [];
    for (const item of order) {
      for (let k = 0; ; k++) {
        const sh = (sheets[k] ??= { puts: [], taken: null, noted: 0, from: new Map(), no: new Set() });
        const put = place(sh, kinds[item]);
        if (!put) continue;
        sh.puts.push(put);
        const { way, at } = put;
        // Outlines that are the same share a number, but each part has its own way there.
        places.push({ item, sheet: k, cos: way.cos, sin: way.sin, x: at[0] + way.dx + sheet.edge, y: at[1] + way.dy + sheet.edge });
        break;
      }
    }
    const top = Math.max(...sheets[sheets.length - 1].puts.map((p) => p.at[1] + p.way.size[1]));
    if (!best || sheets.length < best.sheets.length || (sheets.length === best.sheets.length && top < best.top - 1e-3)) best = { sheets, places, top };
  }
  return (best?.places ?? []).sort((a, b) => a.item - b.item || a.sheet - b.sheet || a.y - b.y || a.x - b.x);
}

/** Where a laid down part goes: the matrix the engine moves the copy by. `x` and `y`: the corner of its sheet. */
export const matrixOf = ({ turn: [u, v, w], lift }: Flat, p: Place, x: number, y: number): number[][] => [
  [...u.map((a, k) => p.cos * a - p.sin * v[k]), p.x + x],
  [...u.map((a, k) => p.sin * a + p.cos * v[k]), p.y + y],
  [...w, lift],
  [0, 0, 0, 1],
];
