import type { Box } from './SketchTools';

type P = { x: number; y: number };

/** Whether a run of points on the screen lies in a box, or, when it was drawn to the left, touches it. */
export function boxed(p: P[], b: Box, pairs = false): boolean {
  const [x0, x1, y0, y1] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
  const inside = (q: P) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
  if (!p.length) return false;
  if (b.x1 >= b.x0) return p.every(inside);
  if (p.some(inside)) return true;
  for (let i = 0; i + 1 < p.length; i += pairs ? 2 : 1) if (crosses(p[i], p[i + 1], x0, x1, y0, y1)) return true;
  return false;
}

/** A piece of line runs through a box although both its ends are outside: it is cut down side by side. */
function crosses(a: P, b: P, x0: number, x1: number, y0: number, y1: number): boolean {
  let [from, to] = [0, 1];
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, x0, x1], [a.y, b.y - a.y, y0, y1]]) {
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return false;
      continue;
    }
    const [s, t] = [(lo - p) / d, (hi - p) / d];
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
  }
  return from <= to;
}
