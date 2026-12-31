/** Patterns that are only drawn: the engine has the first hole, pocket or boss, and the copies are put into the picture. */
import * as THREE from 'three';
import type { Copies, FaceInfo, Layout, Vec3 } from '../types';
import type { BodyModel } from './bodyModel';
import { areaOf, triangulate, type Loop } from './holes';

type P = [number, number];
/** Three.js space for the axes of the model. */
const VIEW = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
const BACK = VIEW.clone().transpose();

/** How many steps from the first one the copy at a place in the row is. Out of the middle they go to either side in turn. */
const stepsTo = (i: number, both: boolean) => (!both ? i : i % 2 ? (i + 1) / 2 : -i / 2);

/** Where the copies go, in the axes of the model, without the first one, which is there already. */
export function placesOf(l: Layout): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = [];
  const skip = new Set(l.skip);
  if ('axis' in l) {
    const { origin: o, dir } = l.axis;
    const axis = new THREE.Vector3(...dir).normalize();
    for (let i = 1; i < l.n; i++) {
      if (skip.has(i + 1)) continue;
      const m = new THREE.Matrix4().makeRotationAxis(axis, l.turn * stepsTo(i, l.both));
      out.push(new THREE.Matrix4().makeTranslation(...o).multiply(m).multiply(new THREE.Matrix4().makeTranslation(-o[0], -o[1], -o[2])));
    }
    return out;
  }
  const [a, b] = [l.rows[0], l.rows[1] ?? { step: [0, 0, 0], n: 1, both: false }];
  for (let i = 0; i < a.n; i++) {
    for (let j = 0; j < b.n; j++) {
      if ((!i && !j) || skip.has(i * b.n + j + 1)) continue;
      const [s, t] = [stepsTo(i, a.both), stepsTo(j, b.both)];
      out.push(new THREE.Matrix4().makeTranslation(...(a.step.map((x, k) => x * s + b.step[k] * t) as Vec3)));
    }
  }
  return out;
}

const vec = (p: Vec3) => new THREE.Vector3(...p);
/**
 * What the names of faces end with in the part a pattern was made on ('') and in later copies of that part.
 * A copy of the hole alone has none of the other faces with that ending.
 */
export function endings(c: Copies, faces: FaceInfo[], isSeed: IsSeed): string[] {
  const marks = new Set(c.at?.filter((a) => !isSeed(c, a.name)).map((a) => a.name));
  const found = new Map<string, number>();
  const seeds = new Set<string>();
  for (const { name } of faces) {
    if (isSeed(c, name)) seeds.add('');
    for (let i = name.indexOf('@'); i > 0; i = name.indexOf('@', i + 1)) {
      const [own, end] = [name.slice(0, i), name.slice(i)];
      if (marks.has(own)) found.set(end, (found.get(end) ?? 0) + 1);
      else if (isSeed(c, own)) seeds.add(end);
    }
  }
  return [...seeds].filter((end) => !end || (found.has(end) && !c.without?.includes(end)));
}
export type IsSeed = (c: Copies, face: string) => boolean;

/** How a part, or its copy with that ending, was moved, turned or mirrored since `at` was noted. Null when its faces do not agree. */
export function motionOf(at: Copies['at'], faces: Iterable<FaceInfo>, end = ''): THREE.Matrix4 | null {
  if (!at?.length) return null;
  const now = new Map([...faces].map((f) => [f.name, f]));
  // Only a face of the same size is sure to be the same one, elsewhere.
  const pairs = at.flatMap((a) => {
    const f = now.get(a.name + end);
    return f?.centroid && f.area != null && Math.abs(f.area - a.area) <= 1e-6 * a.area + 1e-9 ? [{ a, f, p: vec(a.centroid), q: vec(f.centroid) }] : [];
  });
  const still = ({ a, f, p, q }: (typeof pairs)[number]) => p.distanceTo(q) < 1e-5 && (!a.normal || !f.plane_normal || vec(a.normal).distanceTo(vec(f.plane_normal)) < 1e-7);
  if (!pairs.length) return null;
  if (pairs.every(still)) return new THREE.Matrix4();
  const [{ p: p0, q: q0 }] = pairs;
  const ways = pairs.flatMap(({ a, f, p, q }): [THREE.Vector3, THREE.Vector3][] => [
    ...(a.normal && f.plane_normal ? [[vec(a.normal).normalize(), vec(f.plane_normal).normalize()] as [THREE.Vector3, THREE.Vector3]] : []),
    ...(p.distanceTo(p0) > 1e-2 ? [[p.clone().sub(p0).normalize(), q.clone().sub(q0).normalize()] as [THREE.Vector3, THREE.Vector3]] : []),
  ]);
  if (!ways.length) return null;
  const [d, e] = ways[0];
  const across = ways.reduce((best, w) => (w[0].clone().cross(d).lengthSq() > best[0].clone().cross(d).lengthSq() ? w : best));
  const turns: THREE.Matrix4[] = [];
  if (across[0].clone().cross(d).length() > 1e-2 && across[1].clone().cross(e).length() > 1e-2) {
    const frame = (x: THREE.Vector3, y: THREE.Vector3, side = 1) => {
      const z = x.clone().cross(y).normalize();
      return new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z.multiplyScalar(side));
    };
    const back = frame(d, across[0]).transpose();
    for (const side of [1, -1]) turns.push(frame(e, across[1], side).multiply(back));
  } else turns.push(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(d, e)));
  return (
    turns
      .map((turn) => new THREE.Matrix4().makeTranslation(q0).multiply(turn).multiply(new THREE.Matrix4().makeTranslation(-p0.x, -p0.y, -p0.z)))
      .find((m) => pairs.every(({ p, q }) => p.clone().applyMatrix4(m).distanceTo(q) < 1e-3) && ways.every(([a, b]) => a.clone().transformDirection(m).distanceTo(b) < 1e-4)) ?? null
  );
}

/** Whether two stretches meet, touching counted. */
function meet([a, b]: [P, P], [c, d]: [P, P]): boolean {
  const side = (p: P, q: P, r: P) => {
    const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return Math.abs(v) < 1e-7 * (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1])) ? 0 : Math.sign(v);
  };
  const near = (k: 0 | 1) => Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <= Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k])) + 1e-6;
  return near(0) && near(1) && side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
}
const stretches = (l: Loop): [P, P][] => l.map((p, i) => [p, l[(i + 1) % l.length]]);
const within = ([x, y]: P, l: Loop) => {
  let on = false;
  for (const [p, q] of stretches(l)) if (p[1] > y !== q[1] > y && x < p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1])) on = !on;
  return on;
};
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const boxOf = (l: Loop): Box => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of l) [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, x), Math.min(b.y0, y), Math.max(b.x1, x), Math.max(b.y1, y)];
  return b;
};

/** A flat face with its outlines, and the outlines of the copies in it. */
class Flat {
  readonly u: THREE.Vector3;
  readonly v: THREE.Vector3;
  readonly at: number;
  readonly outer: Loop;
  readonly holes: Loop[];
  private readonly boxes: Box[];
  /** What stands in each square of a grid, so that a new outline is compared with its neighbours only. */
  private readonly grid = new Map<string, Loop[]>();
  private readonly cell: number;
  readonly added: { flat: Loop; at: THREE.Vector3[] }[] = [];
  constructor(readonly face: number, readonly n: THREE.Vector3, private readonly corners: THREE.Vector3[][]) {
    this.u = new THREE.Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize();
    this.v = n.clone().cross(this.u);
    this.at = n.dot(corners[0][0]);
    const loops = corners.map((l) => l.map(this.flat));
    // The largest outline is the one around it all.
    const order = loops.map((l, i) => ({ l, i, a: Math.abs(areaOf(l)) })).sort((p, q) => q.a - p.a);
    this.corners = order.map((x) => corners[x.i]);
    this.holes = order.slice(1).map((x) => x.l);
    this.outer = order[0].l;
    this.boxes = this.holes.map(boxOf);
    const all = boxOf(this.outer);
    this.cell = Math.max(all.x1 - all.x0, all.y1 - all.y0) / Math.max(8, Math.min(200, Math.sqrt(loops.length) * 4)) || 1;
    for (const l of loops) this.note(l, stretches(l));
  }
  readonly flat = (p: THREE.Vector3): P => [p.dot(this.u), p.dot(this.v)];
  private each(b: Box, each: (key: string) => void) {
    const k = (x: number) => Math.floor(x / this.cell);
    for (let i = k(b.x0 - 1e-6); i <= k(b.x1 + 1e-6); i++) for (let j = k(b.y0 - 1e-6); j <= k(b.y1 + 1e-6); j++) each(`${i},${j}`);
  }
  /** Long stretches are noted one by one: the space around the whole outline of a plate is all of it. */
  private note(l: Loop, by: [P, P][]) {
    for (const s of by) this.each(boxOf(s), (key) => {
      const list = this.grid.get(key);
      if (!list) this.grid.set(key, [l]);
      else if (list[list.length - 1] !== l) list.push(l);
    });
  }
  /** Whether an outline lies in the face and clear of everything in it. */
  takes(l: Loop): boolean {
    if (!within(l[0], this.outer)) return false;
    const b = boxOf(l);
    const near = new Set<Loop>();
    this.each(b, (key) => this.grid.get(key)?.forEach((x) => near.add(x)));
    const mine = stretches(l);
    for (const o of near) {
      const there = stretches(o).filter(([p, q]) => Math.min(p[0], q[0]) <= b.x1 + 1e-6 && Math.max(p[0], q[0]) >= b.x0 - 1e-6 && Math.min(p[1], q[1]) <= b.y1 + 1e-6 && Math.max(p[1], q[1]) >= b.y0 - 1e-6);
      if (there.some((s) => mine.some((t) => meet(s, t)))) return false;
      if (o !== this.outer && (within(l[0], o) || within(o[0], l))) return false;
    }
    // Inside a hole that is larger than the squares, nothing of it is near.
    return !this.holes.some((h, i) => !near.has(h) && this.boxes[i].x0 < b.x0 && this.boxes[i].x1 > b.x1 && this.boxes[i].y0 < b.y0 && this.boxes[i].y1 > b.y1 && within(l[0], h));
  }
  add(flat: Loop, at: THREE.Vector3[]) {
    this.added.push({ flat, at });
    this.note(flat, stretches(flat));
  }
  /** The corners of its triangles, in three.js space. */
  triangles(): Float32Array {
    const at = [...this.corners, ...this.added.map((x) => x.at)].flat();
    const t = triangulate(this.outer, [...this.holes, ...this.added.map((x) => x.flat)]);
    const out = new Float32Array(t.length * 3);
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [at[t[i]], at[t[i + 1]], at[t[i + 2]]];
      const [p, q, r] = [a, b, c].map(this.flat);
      const right = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
      (right ? [a, b, c] : [a, c, b]).forEach((x, k) => out.set([x.x, x.z, -x.y], (i + k) * 3));
    }
    return out;
  }
}

/** Stretches one after the other, as closed outlines; null where they do not close. */
function chain(list: [THREE.Vector3, THREE.Vector3][]): THREE.Vector3[][] | null {
  const key = (p: THREE.Vector3) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`;
  const next = new Map<string, { to: string; at: THREE.Vector3; used?: boolean }[]>();
  for (const [a, b] of list) {
    const [p, q] = [key(a), key(b)];
    if (p === q) continue;
    for (const [from, to, at] of [[p, q, b], [q, p, a]] as const) (next.get(from) ?? next.set(from, []).get(from)!).push({ to, at });
  }
  const out: THREE.Vector3[][] = [];
  for (const [start, ways] of next) {
    // Outlines that touch in a point are not told apart.
    if (ways.length !== 2) return null;
    if (ways.some((w) => w.used)) continue;
    const loop: THREE.Vector3[] = [];
    for (let k = start, from = ''; ; ) {
      const w = next.get(k)!.find((x) => !x.used && x.to !== from) ?? null;
      if (!w) return null;
      w.used = true;
      const back = next.get(w.to)!.find((x) => !x.used && x.to === k);
      if (back) back.used = true;
      loop.push(w.at);
      [from, k] = [k, w.to];
      if (k === start) break;
    }
    if (loop.length < 3) return null;
    out.push(loop);
  }
  return out;
}

/** What copies add to the size of a part, and to that of the flat faces they are in. */
export interface Added {
  volume: number;
  area: number;
  faces: Map<number, number>;
}
export interface Drawn {
  pos: Float32Array;
  nor: Float32Array;
  faceOf: Int32Array;
  /** Added to the outline, and for each stretch the one it is a copy of. */
  outline: Float32Array;
  like: Int32Array;
  /** The pattern each of these stretches belongs to. */
  by: Int32Array;
  added: Added;
  /** For each pattern: the copies that are drawn, and those that have no place in a flat face of their own. */
  copied: number[];
  missed: number[];
}
/** The number of a triangle of a copy holds the face it is a copy of and, above that, which pattern made it. */
const FACES = 1 << 20;
/** The face a triangle of a copy goes by; the others go by their own. */
export const seedOf = (face: number) => (face < -1 ? (-2 - face) % FACES : face);
/** The place of its pattern among those of the part; none for what is really there. */
export const patternOf = (face: number) => (face < -1 ? Math.floor((-2 - face) / FACES) : -1);

/** A body with the copies of its holes, pockets and bosses. `isSeed` tells what faces are copied. */
export function drawCopies(m: BodyModel, all: Copies[], isSeed: IsSeed): Drawn {
  const { mesh } = m.snap;
  const { points: X, sides } = mesh;
  const pointAt = (k: number) => new THREE.Vector3(X[k * 3], X[k * 3 + 1], X[k * 3 + 2]);
  const [pos, nor] = [m.geometry.getAttribute('position').array as Float32Array, m.geometry.getAttribute('normal').array as Float32Array];
  const total = m.faceOf.length;

  const trianglesOf = new Map<number, number[]>();
  m.faceOf.forEach((f, i) => (trianglesOf.get(f) ?? trianglesOf.set(f, []).get(f)!).push(i));
  const sidesOf = new Map<number, number[]>();
  for (let i = 0; i < sides.length / 4; i++) {
    const [p, q] = [sides[i * 4 + 2], sides[i * 4 + 3]];
    if (p === q) continue;
    for (const f of [p, q]) (sidesOf.get(f) ?? sidesOf.set(f, []).get(f)!).push(i);
  }
  const segment = (i: number): [THREE.Vector3, THREE.Vector3] => [pointAt(sides[i * 4]), pointAt(sides[i * 4 + 1])];
  const flats = new Map<number, Flat | null>();
  const flatOf = (face: number): Flat | null => {
    let f = flats.get(face);
    if (f !== undefined) return f;
    f = null;
    const info = m.faces.get(face);
    const list = trianglesOf.get(face);
    if (info?.surface_type === 'plane' && list) {
      const i = list[0] * 9;
      const n = new THREE.Vector3(nor[i], -nor[i + 2], nor[i + 1]);
      if (info.plane_normal) {
        const exact = new THREE.Vector3(...info.plane_normal).normalize();
        n.copy(exact.dot(n) < 0 ? exact.negate() : exact);
      }
      const loops = chain((sidesOf.get(face) ?? []).map(segment));
      if (loops?.length) f = new Flat(face, n, loops);
    }
    flats.set(face, f);
    return f;
  };
  /** Flat faces that lie in a plane. Thousands of copies share a few planes. */
  const planes = new Map<string, Flat[]>();
  const inPlane = (n: THREE.Vector3, at: number): Flat[] => {
    const key = [n.x, n.y, n.z, at].map((x) => Math.round(x * 1e5)).join();
    let list = planes.get(key);
    if (!list) {
      list = [];
      for (const f of m.faces.values()) {
        const p = f.plane_normal;
        if (!p || Math.abs(Math.abs(p[0] * n.x + p[1] * n.y + p[2] * n.z) / Math.hypot(...p) - 1) > 1e-8) continue;
        const flat = flatOf(f.index);
        if (flat && flat.n.dot(n) > 0 && Math.abs(flat.at - at) < 1e-4) list.push(flat);
      }
      planes.set(key, list);
    }
    return list;
  };

  const copied: { which: number; area: number; list: number[]; lines: number[]; places: THREE.Matrix4[] }[] = [];
  const [fine, missed]: number[][] = [all.map(() => 0), all.map(() => 0)];
  const infos = [...m.faces.values()];
  for (const [which, c, end] of all.flatMap((c, i) => endings(c, infos, isSeed).map((end) => [i, c, end] as const))) {
    const seeds = new Set(infos.filter((f) => f.name.endsWith(end) && isSeed(c, end ? f.name.slice(0, -end.length) : f.name)).map((f) => f.index));
    const moved = motionOf(c.at, infos, end);
    const back = moved?.clone().invert();
    const places = c.layouts.flatMap(placesOf).map((p) => (moved ? moved.clone().multiply(p).multiply(back!) : p));
    // A copy of the part whose place is not known.
    if (end && !moved) {
      missed[which] += places.length;
      continue;
    }
    const rims = new Map<number, [THREE.Vector3, THREE.Vector3][]>();
    const lines: number[] = [];
    for (let i = 0; i < sides.length / 4; i++) {
      const [p, q] = [sides[i * 4 + 2], sides[i * 4 + 3]];
      const [mine, yours] = [seeds.has(p), seeds.has(q)];
      if (!mine && !yours) continue;
      lines.push(i);
      if (mine === yours) continue;
      const other = mine ? q : p;
      (rims.get(other) ?? rims.set(other, []).get(other)!).push(segment(i));
    }
    const loops: { from: Flat; at: THREE.Vector3[] }[] = [];
    let fits = rims.size > 0;
    for (const [face, list] of rims) {
      const from = flatOf(face);
      const closed = from && chain(list);
      // Around the outside of a face there is nothing to cut a copy into.
      if (!from || !closed || closed.some((l) => Math.abs(Math.abs(areaOf(l.map(from.flat))) - Math.abs(areaOf(from.outer))) < 1e-9)) {
        fits = false;
        break;
      }
      for (const at of closed) loops.push({ from, at });
    }
    if (!fits) {
      missed[which] += places.length;
      continue;
    }
    const good: THREE.Matrix4[] = [];
    for (const place of places) {
      const into = loops.map(({ from, at }) => {
        const n = from.n.clone().transformDirection(place);
        const there = at.map((p) => p.clone().applyMatrix4(place));
        for (const flat of inPlane(n, n.dot(there[0]))) {
          const l = there.map(flat.flat);
          if (flat.takes(l)) return { flat, l, there };
        }
        return null;
      });
      if (into.some((x) => !x)) {
        missed[which]++;
        continue;
      }
      for (const x of into) x!.flat.add(x!.l, x!.there);
      good.push(place);
      fine[which]++;
    }
    copied.push({ which, area: [...seeds].reduce((n, f) => n + (m.faces.get(f)?.area ?? 0), 0), list: [...seeds].flatMap((f) => trianglesOf.get(f) ?? []), lines, places: good });
  }
  const changed = [...flats.values()].filter((f): f is Flat => Boolean(f?.added.length));
  if (!changed.length) return { pos, nor, faceOf: m.faceOf, outline: new Float32Array(0), like: new Int32Array(0), by: new Int32Array(0), added: { volume: 0, area: 0, faces: new Map() }, copied: fine, missed };

  const anew = new Map(changed.map((f) => [f.face, f.triangles()]));
  const kept: number[] = [];
  m.faceOf.forEach((f, i) => !anew.has(f) && kept.push(i));
  const count = kept.length + [...anew.values()].reduce((n, t) => n + t.length / 9, 0) + copied.reduce((n, c) => n + c.list.length * c.places.length, 0);
  const out: Drawn = {
    pos: new Float32Array(count * 9), nor: new Float32Array(count * 9), faceOf: new Int32Array(count),
    outline: new Float32Array(copied.reduce((n, c) => n + c.lines.length * c.places.length, 0) * 6), like: new Int32Array(copied.reduce((n, c) => n + c.lines.length * c.places.length, 0)),
    by: new Int32Array(copied.reduce((n, c) => n + c.lines.length * c.places.length, 0)),
    added: { volume: 0, area: 0, faces: new Map(changed.map((f) => [f.face, -f.added.reduce((n, x) => n + Math.abs(areaOf(x.flat)), 0)])) }, copied: fine, missed,
  };
  let at = 0;
  for (let i = 0; i < total; ) {
    // Whole runs of triangles at a time.
    if (anew.has(m.faceOf[i])) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < total && !anew.has(m.faceOf[j])) j++;
    out.pos.set(pos.subarray(i * 9, j * 9), at * 9);
    out.nor.set(nor.subarray(i * 9, j * 9), at * 9);
    out.faceOf.set(m.faceOf.subarray(i, j), at);
    at += j - i;
    i = j;
  }
  for (const [face, t] of anew) {
    const { n } = flats.get(face)!;
    out.pos.set(t, at * 9);
    for (let k = at * 9; k < at * 9 + t.length; k += 3) [out.nor[k], out.nor[k + 1], out.nor[k + 2]] = [n.x, n.z, -n.y];
    out.faceOf.fill(face, at, at + t.length / 9);
    at += t.length / 9;
  }
  let line = 0;
  for (const { which, list, lines, places } of copied) {
    for (const place of places) {
      const e = VIEW.clone().multiply(place).multiply(BACK).elements;
      const move = (src: Float32Array, i: number, dst: Float32Array, k: number, w: number) => {
        const [x, y, z] = [src[i], src[i + 1], src[i + 2]];
        dst[k] = e[0] * x + e[4] * y + e[8] * z + w * e[12];
        dst[k + 1] = e[1] * x + e[5] * y + e[9] * z + w * e[13];
        dst[k + 2] = e[2] * x + e[6] * y + e[10] * z + w * e[14];
      };
      for (const t of list) {
        for (let k = 0; k < 9; k += 3) {
          move(pos, t * 9 + k, out.pos, at * 9 + k, 1);
          move(nor, t * 9 + k, out.nor, at * 9 + k, 0);
        }
        out.faceOf[at++] = -2 - m.faceOf[t] - which * FACES;
      }
      for (const i of lines) {
        move(m.outline, i * 6, out.outline, line * 6, 1);
        move(m.outline, i * 6 + 3, out.outline, line * 6 + 3, 1);
        out.by[line] = which;
        out.like[line++] = i;
      }
    }
  }
  out.added.volume = volumeOf(out.pos) - volumeOf(pos);
  out.added.area = [...out.added.faces.values()].reduce((n, a) => n + a, 0) + copied.reduce((n, c) => n + c.places.length * c.area, 0);
  return out;
}

function volumeOf(p: Float32Array): number {
  let six = 0;
  for (let i = 0; i < p.length; i += 9)
    six += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
  return six / 6;
}
