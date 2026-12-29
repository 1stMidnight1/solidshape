/** The outline of a spur gear: involute teeth as a rack cutter with rounded tips makes them, undercut where there are few. */
export type P = [number, number];
/** Arcs run counter-clockwise round the center; `cubic` holds Bézier curves in a row, equally long in their parameter: 1 + 3 points each. */
export type Curve = { arc: [P, P] } | { line: [P, P] } | { cubic: P[] } | { circle: number };

export interface GearSize {
  teeth: number;
  /** In mm, as everything else; angles are in radians. */
  module: number;
  pressure: number;
  /** How far the teeth reach below the pitch circle, in modules. */
  dedendum: number;
  /** Radius of the root fillet in modules. More than fits makes the root one round. */
  fillet: number;
  /** Taken off the thickness of each tooth, on the pitch circle. */
  backlash: number;
  /** Added to the diameters. */
  root: number;
  tip: number;
  /** Turns the teeth; without it the first one points along x. */
  turn: number;
}
export interface Gear {
  /** Diameters. */
  pitch: number;
  base: number;
  root: number;
  tip: number;
  /** Counter-clockwise all the way round. */
  outline: Curve[];
}

export const FEWEST = 4;
export const MOST = 250;

const turned = ([x, y]: P, a: number): P => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const mirrored = ([x, y]: P): P => [x, -y];
const inv = (a: number) => Math.tan(a) - a;

const cubicAt = (c: P[], t: number): P => {
  const w = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
  return [c.reduce((s, p, i) => s + w[i] * p[0], 0), c.reduce((s, p, i) => s + w[i] * p[1], 0)];
};
/** Follows a smooth curve from 0 to 1 with as few pieces as stay within `near` of it. */
function follow(f: (t: number) => P, near: number): P[] {
  const speed = (t: number): P => {
    const [a, b] = [f(t - 1e-4), f(t + 1e-4)];
    return [(b[0] - a[0]) / 2e-4, (b[1] - a[1]) / 2e-4];
  };
  for (let n = 1; ; n++) {
    const out: P[] = [f(0)];
    let off = 0;
    for (let i = 0; i < n; i++) {
      const [p, q, u, v] = [f(i / n), f((i + 1) / n), speed(i / n), speed((i + 1) / n)];
      const c: P[] = [p, [p[0] + u[0] / n / 3, p[1] + u[1] / n / 3], [q[0] - v[0] / n / 3, q[1] - v[1] / n / 3], q];
      out.push(...c.slice(1));
      for (const t of [0.25, 0.5, 0.75]) {
        const [x, y, d] = [cubicAt(c, t), f((i + t) / n), speed((i + t) / n)];
        off = Math.max(off, Math.abs((x[0] - y[0]) * d[1] - (x[1] - y[1]) * d[0]) / Math.hypot(...d));
      }
    }
    if (off <= near || n === 12) return out;
  }
}

export function gear(g: GearSize): Gear | string {
  const { teeth: z, module: m, pressure: a, backlash } = g;
  if (!Number.isInteger(z)) return 'The number of teeth must be a whole number.';
  if (z < FEWEST || z > MOST) return `The number of teeth must be from ${FEWEST} to ${MOST}.`;
  if (!(m > 0)) return 'The size of the teeth must be more than 0.';
  if (!(a >= (5 * Math.PI) / 180 && a <= (35 * Math.PI) / 180)) return 'The pressure angle must be from 5 to 35 degrees.';
  const r = (z * m) / 2;
  const rb = r * Math.cos(a);
  const ra = r + m + g.tip / 2;
  const depth = g.dedendum * m - g.root / 2;
  const rf = r - depth;
  if (!(ra > r)) return 'The tip diameter must be larger than the pitch circle.';
  if (!(rf < r)) return 'The root diameter must be smaller than the pitch circle.';
  if (!(rf > 0)) return 'The root diameter must be more than 0.';

  // The cutter: half as wide as this where the pitch line crosses it, narrower towards its tip.
  const wide = (Math.PI * m) / 4 + backlash / 2;
  if (Math.abs(backlash) >= (Math.PI * m) / 2) return 'The backlash is larger than a tooth.';
  const flat = wide - depth * Math.tan(a);
  if (!(flat > 0)) return 'There is no room for the root between the teeth. Use a smaller pressure angle or dedendum.';
  const round = Math.min(g.fillet * m, (flat * Math.cos(a)) / (1 - Math.sin(a)), depth);
  // Center of the rounding at its corner: how far below the pitch line and from the middle.
  const low = depth - round;
  const side = Math.max(0, wide - low * Math.tan(a) - round / Math.cos(a));
  /** What the rounded corner leaves of the gear, from the root circle up to where the flank of the cutter takes over. */
  const fillet = (k: number): P => {
    // The gear rolls along the cutter; the two touch where the line from the pitch point is square to both.
    const lean = low * k;
    const l = Math.hypot(low, lean) || 1;
    return turned([r - low - (round * low) / l, lean + (round * lean) / l], -(lean - side) / r);
  };
  const end = 1 / Math.tan(a);
  /** Half the space between two teeth at a radius, as an angle. */
  const space = (q: number) => wide / r - inv(a) + inv(Math.acos(Math.min(1, rb / q)));
  if (Math.PI / z - space(ra) < 1e-3 / z) return 'The teeth are pointed before they reach the tip diameter. Use a smaller tip diameter, or more teeth.';

  let top = end;
  const reach = low + round * Math.sin(a);
  if (reach > r * Math.sin(a) ** 2 + 1e-9 * m) {
    // The corner cuts into the involute: find where it comes out again.
    const over = (k: number) => {
      const p = fillet(k);
      const q = Math.hypot(...p);
      return q <= rb || Math.atan2(p[1], p[0]) > space(q);
    };
    let from = 0;
    for (let i = 0; i <= 200; i++) if (over((end * i) / 200)) from = (end * i) / 200;
    let to = Math.min(end, from + end / 200);
    for (let i = 0; i < 60; i++) {
      const mid = (from + to) / 2;
      if (over(mid)) from = mid;
      else to = mid;
    }
    top = to;
  }
  const start = Math.hypot(...fillet(top));
  if (start >= ra) return 'Nothing is left of the flanks of the teeth. Use more teeth or a larger pressure angle.';
  for (let i = 0; i <= 100; i++) {
    const p = fillet((top * i) / 100);
    if (Math.PI / z - Math.atan2(p[1], p[0]) < 0.02 / z) return 'The teeth are cut off at their root. Use more teeth, a larger pressure angle or a smaller dedendum.';
  }

  const roll = (q: number) => Math.sqrt(Math.max(0, (q / rb) ** 2 - 1));
  const zero = wide / r - inv(a);
  const flank = (t: number) => turned([rb, -rb * t], t + zero);
  const [t0, t1] = [roll(start), roll(ra)];
  // From the middle of one space to that of the next: up one flank, over the tooth, down the other.
  const spread = Math.asinh(top);
  const first = follow((t) => fillet(Math.sinh(spread * t)), 2e-4 * m);
  const up = [first, [first[first.length - 1], ...follow((t) => flank(t0 + (t1 - t0) * t), 2e-5 * m).slice(1)]];
  const step = (2 * Math.PI) / z;
  const down = up.map((c) => c.map((p) => turned(mirrored(p), step)).reverse()).reverse();
  const outline: Curve[] = [];
  for (let i = 0; i < z; i++) {
    const at = (p: P) => turned(p, g.turn + (i - 0.5) * step);
    if (side > 1e-6 * m) outline.push({ arc: [at(mirrored(up[0][0])), at(up[0][0])] });
    outline.push(...up.map((c) => ({ cubic: c.map(at) })), { arc: [at(up[1][up[1].length - 1]), at(down[0][0])] }, ...down.map((c) => ({ cubic: c.map(at) })));
  }
  return { pitch: 2 * r, base: 2 * rb, root: 2 * rf, tip: 2 * ra, outline };
}

/** A round hole in the middle, with a keyway if it has a width. The keyway points along y; its depth counts from the top of the hole. */
export function bore(diameter: number, key?: { width: number; depth: number }): Curve[] | string {
  const r = diameter / 2;
  if (!(r > 0)) return 'The bore diameter must be more than 0.';
  if (!key) return [{ circle: r }];
  const [x, y] = [key.width / 2, r + key.depth];
  if (!(x > 0 && key.depth > 0)) return 'The keyway needs a width and a depth.';
  if (x >= r) return 'The keyway is wider than the bore.';
  const low = Math.sqrt(r * r - x * x);
  return [{ arc: [[-x, low], [x, low]] }, { line: [[x, low], [x, y]] }, { line: [[x, y], [-x, y]] }, { line: [[-x, y], [-x, low]] }];
}
/** How far from the center the hole reaches. */
export const boreReach = (diameter: number, key?: { width: number; depth: number }) => (key ? Math.hypot(key.width / 2, diameter / 2 + key.depth) : diameter / 2);

/** The curves as a DXF drawing, which the engine takes in one go; one by one a gear takes it many seconds. */
export function dxf(curves: Curve[]): string {
  const n = (x: number) => String(Number(x.toFixed(9)));
  const angle = ([x, y]: P) => n(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
  const out: Array<string | number> = [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES'];
  for (const c of curves) {
    if ('circle' in c) out.push(0, 'CIRCLE', 8, 0, 10, 0, 20, 0, 40, n(c.circle));
    else if ('arc' in c) out.push(0, 'ARC', 8, 0, 10, 0, 20, 0, 40, n(Math.hypot(...c.arc[0])), 50, angle(c.arc[0]), 51, angle(c.arc[1]));
    else if ('line' in c) out.push(0, 'LINE', 8, 0, 10, n(c.line[0][0]), 20, n(c.line[0][1]), 11, n(c.line[1][0]), 21, n(c.line[1][1]));
    else {
      // One smooth spline: where two pieces meet needs no point of its own.
      const pieces = (c.cubic.length - 1) / 3;
      const points = c.cubic.filter((_, i) => i % 3 || !i || i === 3 * pieces);
      const knots = [0, 0, 0, 0, ...Array.from({ length: pieces - 1 }, (_, i) => [(i + 1) / pieces, (i + 1) / pieces]).flat(), 1, 1, 1, 1];
      out.push(0, 'SPLINE', 8, 0, 70, 8, 71, 3, 72, knots.length, 73, points.length, ...knots.flatMap((k) => [40, n(k)]), ...points.flatMap(([x, y]) => [10, n(x), 20, n(y), 30, 0]));
    }
  }
  return [...out, 0, 'ENDSEC', 0, 'EOF'].join('\n');
}

/** Points along the curves, `n` on each piece. */
export function points(curves: Curve[], n: number): P[] {
  const along = (f: (t: number) => P) => Array.from({ length: n }, (_, i) => f(i / n));
  return curves.flatMap((c): P[] => {
    if ('cubic' in c) return Array.from({ length: (c.cubic.length - 1) / 3 }, (_, i) => along((t) => cubicAt(c.cubic.slice(3 * i, 3 * i + 4), t))).flat();
    if ('line' in c) return along((t) => [0, 1].map((k) => c.line[0][k] + (c.line[1][k] - c.line[0][k]) * t) as P);
    const [p, q]: P[] = 'circle' in c ? [[c.circle, 0], [c.circle, 0]] : c.arc;
    const a = Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1]);
    return along((t) => turned(p, ('circle' in c || a < 0 ? a + 2 * Math.PI : a) * t));
  });
}
