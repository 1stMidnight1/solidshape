/** Triangles for flat faces with thousands of holes. */
import { ShapeUtils, Vector2 } from 'three';

export type Loop = [number, number][];

interface Node {
  i: number;
  x: number;
  y: number;
  prev: Node;
  next: Node;
}
const turn = (p: Node, q: Node, r: Node) => (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
/** Whether the way from `a` to `b` starts inside the outline. */
const starts = (a: Node, b: Node) =>
  turn(a.prev, a, a.next) < 0 ? turn(a, b, a.next) >= 0 && turn(a, a.prev, b) >= 0 : turn(a, b, a.prev) < 0 || turn(a, a.next, b) < 0;
export const areaOf = (l: Loop) => l.reduce((s, [x, y], i) => s + x * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * y, 0) / 2;

/**
 * Three point numbers to a triangle; the points count through `outer` and then the holes. The usual way looks through
 * everything for each hole and then through one outline that runs round all of them, which takes a minute for ten
 * thousand. Here each hole is tied to what is on its left and on its right, which leaves many small outlines.
 */
export function triangulate(outer: Loop, holes: Loop[]): number[] {
  const loops = [outer, ...holes];
  const nodes: Node[] = [];
  for (const [k, loop] of loops.entries()) {
    const from = nodes.length;
    const mine = loop.map(([x, y], j) => ({ i: from + j, x, y }) as Node);
    for (const p of mine) nodes.push(p);
    // The outline runs one way round, the holes the other.
    if (areaOf(loop) > 0 === k > 0) mine.reverse();
    mine.forEach((p, j) => {
      p.next = mine[(j + 1) % mine.length];
      p.next.prev = p;
    });
  }
  const [low, high] = nodes.reduce(([a, b], { y }) => [Math.min(a, y), Math.max(b, y)], [Infinity, -Infinity]);
  const bands = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt(nodes.length))));
  const band = (y: number) => Math.max(0, Math.min(bands - 1, Math.floor(((y - low) / (high - low || 1)) * bands)));
  /** By height: the stretches and the points. */
  const sides: [Node, Node][][] = Array.from({ length: bands }, () => []);
  const spots: Node[][] = Array.from({ length: bands }, () => []);
  const wall = (p: Node, q: Node) => {
    for (let b = band(Math.min(p.y, q.y)); b <= band(Math.max(p.y, q.y)); b++) sides[b].push([p, q]);
  };
  /** A point that is tied to others is there several times. */
  const twins = nodes.map((p) => [p]);
  for (const p of nodes) {
    spots[band(p.y)].push(p);
    wall(p, p.next);
  }
  /** Ties a point to what it sees on its left (1) or right (-1). */
  const tie = (h: Node, s: 1 | -1) => {
    let at = -Infinity;
    let m: Node | null = null;
    const x = h.x * s;
    for (const [p, q] of sides[band(h.y)]) {
      if (p.i === h.i || q.i === h.i || p.y === q.y || Math.min(p.y, q.y) > h.y || Math.max(p.y, q.y) < h.y) continue;
      const there = s * (p.x + ((h.y - p.y) * (q.x - p.x)) / (q.y - p.y));
      const end = p.x * s < q.x * s ? p : q;
      if (there > x || there < at || (there === at && m && end.x * s <= m.x * s)) continue;
      at = there;
      m = end;
    }
    if (!m) return false;
    // A corner in the way is nearer still.
    if (at < x) {
      const [tx, ty] = [m.x * s, m.y];
      const [y0, y1] = [Math.min(h.y, ty), Math.max(h.y, ty)];
      let best = Infinity;
      for (let b = band(y0); b <= band(y1); b++)
        for (const p of spots[b]) {
          const px = p.x * s;
          if (p.y < y0 || p.y > y1 || px < tx || px >= x) continue;
          // Within the triangle of the point, the place on the stretch and its end.
          const k = ty === h.y ? 0 : (p.y - h.y) / (ty - h.y);
          if (px < at + k * (tx - at) - 1e-12 || px > x + k * (tx - x) + 1e-12) continue;
          const steep = Math.abs(h.y - p.y) / (x - px);
          if ((steep < best || (steep === best && px > m.x * s)) && twins[p.i].some((t) => starts(t, h))) {
            best = steep;
            m = p;
          }
        }
    }
    const a = twins[m.i].find((t) => starts(t, h));
    const from = a && twins[h.i].find((t) => starts(t, a));
    if (!a || !from || a.next === from || a.prev === from) return false;
    // There and back along the same line.
    const [a2, h2] = [{ ...a }, { ...from }];
    a2.next.prev = a2;
    h2.prev.next = h2;
    a.next = from;
    from.prev = a;
    h2.next = a2;
    a2.prev = h2;
    twins[a.i].push(a2);
    twins[from.i].push(h2);
    wall(nodes[a.i], nodes[from.i]);
    return true;
  };
  let n = outer.length;
  const reach = holes.map((l) => {
    const mine = nodes.slice(n, (n += l.length));
    const far = (s: 1 | -1) => mine.reduce((p, q) => (q.x * s < p.x * s || (q.x === p.x && q.y < p.y) ? q : p));
    return [far(1), far(-1)];
  });
  for (const [h] of reach.sort(([a], [b]) => a.x - b.x || a.y - b.y)) if (!tie(h, 1)) throw new Error('A hole lies outside its face.');
  for (const [, h] of reach) tie(h, -1);

  const out: number[] = [];
  const seen = new Set<Node>();
  for (const p of twins.flat()) {
    if (seen.has(p)) continue;
    const chain: Node[] = [];
    for (let q = p; !seen.has(q); q = q.next) {
      seen.add(q);
      chain.push(q);
    }
    for (const t of ShapeUtils.triangulateShape(chain.map((q) => new Vector2(q.x, q.y)), [])) out.push(chain[t[0]].i, chain[t[1]].i, chain[t[2]].i);
  }
  return out;
}
