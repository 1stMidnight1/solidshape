/** Where the copies of a fill pattern go: the grid through the seed, and which of its places keep clear of the border. */
export type P = [number, number];
export type Line = [P, P];

export function hull(points: P[]): P[] {
  const s = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: P[]) => {
    const out: P[] = [];
    for (const p of list) {
      while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 1e-9) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return s.length < 3 ? s : [...half(s), ...half([...s].reverse())];
}
const turn = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function pointToLine(p: P, [a, b]: Line): number {
  const [x, y] = [b[0] - a[0], b[1] - a[1]];
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)));
  return Math.hypot(p[0] - a[0] - k * x, p[1] - a[1] - k * y);
}
const cross = ([a, b]: Line, [c, d]: Line) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
/** Even-odd, so holes count as outside. */
const inside = (p: P, lines: Line[]) => lines.reduce((n, [a, b]) => (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !n : n), false);
const within = (p: P, shape: P[], slack: number) => shape.length > 2 && shape.every((a, i) => turn(a, shape[(i + 1) % shape.length], p) >= -slack * Math.hypot(shape[(i + 1) % shape.length][0] - a[0], shape[(i + 1) % shape.length][1] - a[1]));

export const MOST = 2000;
export interface Filled {
  /** Copies each way, the seed in the middle. */
  counts: [number, number];
  /** Places left out, by the engine's numbers. */
  skip: number[];
  /** What is there in the end, with the seed. */
  total: number;
}

/**
 * `border`: the outline of the target and of the holes in it. `seeds`: outlines of what is copied. `a` and `b`: one step each way.
 * Copies keep `gap` from every border; what the seed itself left in the target does not count as one.
 */
export function fillGrid(border: Line[], seeds: P[][], a: P, b: P, gap: number): Filled | string {
  const own = (l: Line) => seeds.some((s) => l.every((p) => within(p, s, 1e-2)));
  const lines = border.filter((l) => !own(l));
  const all = seeds.flat();
  const mid: P = [(Math.min(...all.map((p) => p[0])) + Math.max(...all.map((p) => p[0]))) / 2, (Math.min(...all.map((p) => p[1])) + Math.max(...all.map((p) => p[1]))) / 2];
  const far = Math.max(...all.map((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1])));
  const det = a[0] * b[1] - a[1] * b[0];
  let [n, m] = [0, 0];
  for (const [p] of lines) {
    const [x, y] = [p[0] - mid[0], p[1] - mid[1]];
    n = Math.max(n, Math.floor(Math.abs((x * b[1] - y * b[0]) / det)));
    m = Math.max(m, Math.floor(Math.abs((a[0] * y - a[1] * x) / det)));
  }
  const counts: [number, number] = [2 * n + 1, 2 * m + 1];
  if (counts[0] * counts[1] > 50 * MOST) return 'That is too many copies. Use a larger distance.';
  // Never touching: that would leave walls without thickness.
  const need = Math.max(gap - 1e-6, 1e-4);
  const fits = (by: P) => {
    const at: P = [mid[0] + by[0], mid[1] + by[1]];
    const near = lines.filter((l) => pointToLine(at, l) < far + need + 1e-3);
    return seeds.every((s) => {
      const shape = s.map((p): P => [p[0] + by[0], p[1] + by[1]]);
      const sides = shape.map((p, i): Line => [p, shape[(i + 1) % shape.length]]);
      return (
        inside(shape[0], lines) &&
        near.every((l) => !within(l[0], shape, 0) && sides.every((e) => !cross(e, l) && pointToLine(e[0], l) >= need && pointToLine(l[0], e) >= need && pointToLine(l[1], e) >= need))
      );
    });
  };
  // The engine counts outwards from the seed: 0, 1, -1, 2, -2, …
  const place = (k: number) => (k > 0 ? 2 * k - 1 : -2 * k);
  const skip: number[] = [];
  let total = 1;
  for (let i = -n; i <= n; i++)
    for (let j = -m; j <= m; j++) {
      if (!i && !j) continue;
      if (fits([i * a[0] + j * b[0], i * a[1] + j * b[1]])) total++;
      else skip.push(place(i) * counts[1] + place(j) + 1);
    }
  if (total === 1) return 'No copy fits. Use a smaller distance or border.';
  if (total > MOST) return `That makes ${total} copies. Use a larger distance; ${MOST} is the most.`;
  return { counts, skip: skip.sort((x, y) => x - y), total };
}
