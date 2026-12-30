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

/** The most places the engine takes in one pattern. */
export const MOST = 10000;
export interface Grid {
  /** Copies each way. */
  counts: [number, number];
  /** Which way from the seed; without it the seed is in the middle. */
  way?: [1 | -1, 1 | -1];
  /** Places left out, by the engine's numbers. */
  skip: number[];
}
export interface Filled {
  /** One pattern, or one for each quarter where the places are too many for one. */
  grids: Grid[];
  /** What is there in the end, with the seed. */
  total: number;
}

/**
 * `border`: the outline of the target and of the holes in it. `seeds`: outlines of what is copied. `a` and `b`: one step each way.
 * Copies keep `gap` from every border; what the seed itself left in the target does not count as one.
 */
export function fillGrid(border: Line[], seeds: P[][], a: P, b: P, gap: number): Filled | string {
  // Its circle in a sketch has other corners than its wall in the part, so there is some play.
  const play = seeds.map((s) => Math.max(1e-2, 0.03 * Math.max(...[0, 1].map((k) => Math.max(...s.map((p) => p[k])) - Math.min(...s.map((p) => p[k]))))));
  const own = (l: Line) => seeds.some((s, i) => l.every((p) => within(p, s, play[i])));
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
  const quarters = counts[0] * counts[1] > MOST;
  if (quarters && (n + 1) * (m + 1) > MOST) return 'That is too many copies for one pattern. Use a larger distance, or fill a smaller region.';
  // The lines by height, so that each place looks only at those beside it.
  const [low, high] = lines.reduce(([p, q], [a, b]) => [Math.min(p, a[1], b[1]), Math.max(q, a[1], b[1])], [Infinity, -Infinity]);
  const tall = Math.max((high - low) / 400, 1e-9);
  const bands: Line[][] = Array.from({ length: 402 }, () => []);
  const band = (y: number) => Math.max(0, Math.min(401, Math.floor((y - low) / tall)));
  for (const l of lines) for (let k = band(Math.min(l[0][1], l[1][1])); k <= band(Math.max(l[0][1], l[1][1])); k++) bands[k].push(l);
  // Never touching: that would leave walls without thickness.
  const need = Math.max(gap - 1e-6, 1e-4);
  const fits = (by: P) => {
    const at: P = [mid[0] + by[0], mid[1] + by[1]];
    const reach = far + need + 1e-3;
    const near: Line[] = [];
    for (let k = band(at[1] - reach); k <= band(at[1] + reach); k++) for (const l of bands[k]) if (pointToLine(at, l) < reach && !near.includes(l)) near.push(l);
    return seeds.every((s) => {
      const shape = s.map((p): P => [p[0] + by[0], p[1] + by[1]]);
      const sides = shape.map((p, i): Line => [p, shape[(i + 1) % shape.length]]);
      return (
        shape[0][1] >= low && shape[0][1] <= high && inside(shape[0], bands[band(shape[0][1])]) &&
        near.every((l) => !within(l[0], shape, 0) && sides.every((e) => !cross(e, l) && pointToLine(e[0], l) >= need && pointToLine(l[0], e) >= need && pointToLine(l[1], e) >= need))
      );
    });
  };
  const here = new Set<string>();
  for (let i = -n; i <= n; i++) for (let j = -m; j <= m; j++) if ((!i && !j) || fits([i * a[0] + j * b[0], i * a[1] + j * b[1]])) here.add(`${i},${j}`);
  const total = here.size;
  if (total === 1) return 'No copy fits. Use a smaller distance or border.';
  if (!quarters) {
    // The engine counts outwards from the seed: 0, 1, -1, 2, -2, …
    const place = (k: number) => (k > 0 ? 2 * k - 1 : -2 * k);
    const skip: number[] = [];
    for (let i = -n; i <= n; i++) for (let j = -m; j <= m; j++) if (!here.has(`${i},${j}`)) skip.push(place(i) * counts[1] + place(j) + 1);
    return { grids: [{ counts, skip: skip.sort((x, y) => x - y) }], total };
  }
  // Each quarter starts at the seed. The rows between two quarters belong to one of them.
  const grids = ([[1, 1], [-1, 1], [1, -1], [-1, -1]] as Array<[1 | -1, 1 | -1]>).flatMap((way): Grid[] => {
    const skip: number[] = [];
    let some = false;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= m; j++) {
        if (!i && !j) continue;
        const mine = (i || way[0] > 0) && (j || way[1] > 0) && here.has(`${i * way[0]},${j * way[1]}`);
        if (mine) some = true;
        else skip.push(i * (m + 1) + j + 1);
      }
    return some ? [{ counts: [n + 1, m + 1], way, skip }] : [];
  });
  return { grids, total };
}
