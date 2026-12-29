/** The way of a belt round its pulleys: tangent lines and arcs along the middle of its thickness, all in the plane of the belt. */
export type P = [number, number];

export interface Pulley {
  at: P;
  r: number;
  /** The belt runs along its other side, as on an idler that presses on the back of the belt. */
  flip?: boolean;
}
/** `sweep` in radians, positive anticlockwise. */
export type Piece = { line: [P, P] } | { center: P; start: P; sweep: number };
export interface Belt {
  /** One after the other, each beginning where the last one ends. */
  pieces: Piece[];
  length: number;
  /** How often it crosses itself. */
  crossings: number;
}

const TURN = 2 * Math.PI;
const EPS = 1e-6;
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const far = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angle = (a: P) => Math.atan2(a[1], a[0]);
/** From 0 up to a full turn; what is a hair less than one is nothing. */
const round = (a: number) => {
  const b = ((a % TURN) + TURN) % TURN;
  return b > TURN - 1e-7 ? 0 : b;
};
const meet = ([a, b]: [P, P], [c, d]: [P, P]) => cross(sub(b, a), sub(c, a)) * cross(sub(b, a), sub(d, a)) < 0 && cross(sub(d, c), sub(a, c)) * cross(sub(d, c), sub(b, c)) < 0;
function near(p: P, [a, b]: [P, P]): P {
  const d = sub(b, a);
  const k = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
  return [a[0] + k * d[0], a[1] + k * d[1]];
}

/** The way with `turns[i]` = 1 where it goes anticlockwise round pulley i, else -1. `radii` are those of the middle of the belt. */
function run(at: P[], radii: number[], turns: number[]) {
  const n = at.length;
  const lines = at.map((a, i): [P, P] => {
    const j = (i + 1) % n;
    const d = sub(at[j], a);
    const l = Math.hypot(...d);
    const u: P = [d[0] / l, d[1] / l];
    // The normal on the left of the way; the center of a pulley it goes round anticlockwise is on that side.
    const q = (turns[j] * radii[j] - turns[i] * radii[i]) / l;
    const h = Math.sqrt(Math.max(0, 1 - q * q));
    const left: P = [u[0] * q - u[1] * h, u[1] * q + u[0] * h];
    const spot = (k: number): P => [at[k][0] - turns[k] * radii[k] * left[0], at[k][1] - turns[k] * radii[k] * left[1]];
    return [spot(i), spot(j)];
  });
  const wraps = at.map((c, i) => {
    const [from, to] = [lines[(i - 1 + n) % n][1], lines[i][0]];
    return round(turns[i] * (angle(sub(to, c)) - angle(sub(from, c))));
  });
  const length = lines.reduce((s, [a, b]) => s + far(a, b), 0) + wraps.reduce((s, w, i) => s + w * radii[i], 0);
  let crossings = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (meet(lines[i], lines[j])) crossings++;
  return { lines, wraps, length, crossings, turns, rounds: Math.abs(Math.round(wraps.reduce((s, w, i) => s + turns[i] * w, 0) / TURN)) };
}
type Run = ReturnType<typeof run>;

/** Whether the belt lies on pulley i in the direction of `p`. */
function covers(r: Run, at: P[], i: number, p: P) {
  const from = r.lines[(i - 1 + at.length) % at.length][1];
  return round(r.turns[i] * (angle(sub(p, at[i])) - angle(sub(from, at[i])))) <= r.wraps[i];
}

/** `offset`: how far the belt stays off the pulleys. A text says why there is no such belt. */
export function beltAround(pulleys: Pulley[], thickness: number, offset = 0): Belt | string {
  if (!(thickness > 0)) return 'Thickness must be more than 0.';
  const n = pulleys.length;
  const at = pulleys.map((p) => p.at);
  const radii = pulleys.map((p) => p.r + offset + thickness / 2);
  if (pulleys.some((p) => p.r + offset <= EPS)) return 'The offset is larger than a pulley.';
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const [a, b, d] = [pulleys[i].r, pulleys[j].r, far(at[i], at[j])];
      if (d <= Math.abs(a - b) + EPS) return a < b ? `Pulley ${i + 1} is inside pulley ${j + 1}.` : `Pulley ${j + 1} is inside pulley ${i + 1}.`;
      if (d < a + b - EPS) return `Pulleys ${i + 1} and ${j + 1} overlap.`;
      const beside = j === i + 1 || (i === 0 && j === n - 1);
      if (beside && Boolean(pulleys[i].flip) !== Boolean(pulleys[j].flip) && d < radii[i] + radii[j] - EPS) return `The belt does not fit between pulleys ${i + 1} and ${j + 1}.`;
    }

  /** Why it cannot run like this. */
  const wrong = (r: Run): string | null => {
    // More than one time round: somewhere it makes a loop of its own.
    if (r.rounds > 1) {
      const other = pulleys.findIndex((_, i) => {
        const x = run(at, radii, r.turns.map((t, k) => (k === i ? -t : t)));
        return x.rounds === 1 && !x.crossings;
      });
      return other < 0 ? 'The belt cannot run round the pulleys in this order.' : `Pulley ${other + 1} is on the other side of the belt. Flip it or change the order.`;
    }
    for (const [k, l] of r.lines.entries())
      for (let i = 0; i < n; i++) {
        if (i === k || i === (k + 1) % n) continue;
        const p = near(at[i], l);
        const d = far(p, at[i]);
        if (d < pulleys[i].r + thickness / 2 - EPS || (d < radii[i] + thickness / 2 - EPS && covers(r, at, i, p))) return `The belt runs into pulley ${i + 1}. Flip it or change the order.`;
      }
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) if (far(at[i], at[j]) < radii[i] + radii[j] + thickness - EPS && covers(r, at, i, at[j]) && covers(r, at, j, at[i])) return `The belt does not fit between pulleys ${i + 1} and ${j + 1}.`;
    return null;
  };
  // Pulleys can be picked either way round. The way with fewer crossings is the one that was meant.
  const ways = [1, -1].map((s) => {
    const r = run(at, radii, pulleys.map((p) => (p.flip ? -s : s)));
    const error = wrong(r);
    return { r, error, rank: [r.crossings, r.rounds, error ? 1 : 0, r.length] };
  });
  const worse = ways[0].rank.map((x, i) => x - ways[1].rank[i]).find((x) => Math.abs(x) > EPS) ?? 0;
  const { r, error } = ways[worse > 0 ? 1 : 0];
  if (error) return error;

  const pieces: Piece[] = [];
  let from = r.lines[n - 1][1];
  for (let i = 0; i < n; i++) {
    // Where it hardly bends there is no arc, and the lines meet.
    if (r.wraps[i] * radii[i] > 1e-4) {
      pieces.push({ center: at[i], start: from, sweep: r.turns[i] * r.wraps[i] });
      from = r.lines[i][0];
    }
    pieces.push({ line: [from, i === n - 1 && 'line' in pieces[0] ? pieces[0].line[0] : r.lines[i][1]] });
    from = r.lines[i][1];
  }
  return { pieces, length: r.length, crossings: r.crossings };
}

/** Draws it in a sketch. */
export const drawBelt = (belt: Belt) =>
  belt.pieces.map((p) =>
    'line' in p ? { command: 'sketch.line', params: { points: p.line } } : { command: 'sketch.arc.center_point', params: { center: p.center, start: p.start, sweep: (p.sweep * 180) / Math.PI } }
  );
