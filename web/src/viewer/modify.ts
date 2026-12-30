import type { SketchCurve, SketchDetail, Vec2 } from '../types';
import { LENGTH, add2, arcSweep, curvePoints, dist2, dot2, insideRegion, isImprint, norm2, sketchRegions, sub2 } from './sketchGeom';

/** Geometry behind the tools that change existing curves: corners, offsets, extensions. */

const NEAR = 1e-5;
export const editable = (c: SketchCurve) => !c.helper && !isImprint(c);

/** Unit direction leaving `end` into the curve. */
function inward(c: SketchCurve, atStart: boolean): Vec2 {
  const p = curvePoints(c);
  const [at, next] = atStart ? [p[0], p[1]] : [p[p.length - 1], p[p.length - 2]];
  const u = norm2(sub2(next, at));
  if (c.type !== 'arc' || !c.center_at) return u;
  // An arc is drawn in short straight pieces; the way it really leaves is square to its radius.
  const r = norm2(sub2(at, c.center_at));
  return r[0] * u[1] - r[1] * u[0] > 0 ? [-r[1], r[0]] : [r[1], -r[0]];
}

/* ---------------------------------------------------------------- corners */

export interface Corner {
  at: Vec2;
  /** What the engine gets. */
  target: string | { a: string; b: string };
  /** The two curves, the more level one first, and unit directions along them away from the corner. */
  pair: { a: string; b: string };
  dirs: [Vec2, Vec2];
  /** Both are straight. */
  lines: boolean;
  /** Curves that run on past the corner, and where on them the part to keep was clicked. */
  cuts?: Array<{ ref: string; keep: Vec2 }>;
  /** On a circle: the side to keep. */
  side?: Vec2;
}

/** The corner at a point, when exactly two curves end there at an angle. */
export function cornerAt(detail: SketchDetail, at: Vec2): Corner | null {
  const ends: Array<{ c: SketchCurve; id: unknown; dir: Vec2 }> = [];
  for (const c of detail.curves || []) {
    if (!editable(c) || !c.start_at || !c.end_at) continue;
    if (dist2(c.start_at, at) < NEAR) ends.push({ c, id: c.start, dir: inward(c, true) });
    if (dist2(c.end_at, at) < NEAR) ends.push({ c, id: c.end, dir: inward(c, false) });
  }
  if (ends.length !== 2 || ends[0].c === ends[1].c) return null;
  const [a, b] = ends.sort((p, q) => Math.abs(p.dir[1]) - Math.abs(q.dir[1]));
  if (Math.abs(a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0]) < 1e-3) return null;
  // The diagonals of a rectangle drawn from its middle end there too: then the engine wants the two sides named.
  const crowded = (detail.curves || []).some((c) => !editable(c) && a.id != null && (c.start === a.id || c.end === a.id));
  const shared = a.id != null && a.id === b.id && !crowded;
  const pair = { a: String(a.c.id), b: String(b.c.id) };
  return { at, target: shared ? String(a.id) : pair, pair, dirs: [a.dir, b.dir], lines: a.c.type === 'line' && b.c.type === 'line' };
}

/** How far along its curve a place is, from 0 at the start to 1 at the end; outside of that it is past an end. */
function along(c: SketchCurve, at: Vec2): number {
  if (c.type === 'line') {
    const d = sub2(c.end_at!, c.start_at!);
    return dot2(sub2(at, c.start_at!), d) / dot2(d, d);
  }
  const { a0, sweep } = arcSweep(c);
  let a = Math.atan2(at[1] - c.center_at![1], at[0] - c.center_at![0]) - a0;
  const turn = 2 * Math.PI;
  a = ((a % turn) + turn) % turn;
  // Past the end or before the start, whichever is closer.
  if (a > sweep && a - sweep > turn - a) a -= turn;
  return a / sweep;
}

/** The corner two clicked curves make, also when they stop short of each other or run on past it: the sides clicked on stay. */
export function cornerOf(p: SketchCurve, atP: Vec2, q: SketchCurve, atQ: Vec2): Corner | null {
  const round = (c: SketchCurve) => ['line', 'arc', 'circle'].includes(c.type ?? '');
  if (!round(p) || !round(q)) return null;
  const at = meet(p, q, [(atP[0] + atQ[0]) / 2, (atP[1] + atQ[1]) / 2]);
  if (!at) return null;
  const cuts: NonNullable<Corner['cuts']> = [];
  let side: Vec2 | undefined;
  const leave = (c: SketchCurve, keep: Vec2): Vec2 => {
    if (c.type === 'circle') side = keep;
    else {
      const t = along(c, at);
      if (dist2(c.start_at!, at) > NEAR && dist2(c.end_at!, at) > NEAR && t > 0 && t < 1) cuts.push({ ref: String(c.id), keep });
    }
    if (c.type === 'line') return norm2(sub2(keep, at));
    const r = sub2(at, c.center_at!);
    const u = norm2([-r[1], r[0]]);
    return dot2(u, sub2(keep, at)) < 0 ? [-u[0], -u[1]] : u;
  };
  const ends = [
    { c: p, dir: leave(p, atP) },
    { c: q, dir: leave(q, atQ) },
  ].sort((a, b) => Math.abs(a.dir[1]) - Math.abs(b.dir[1]));
  const [a, b] = ends;
  if (Math.abs(a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0]) < 1e-3) return null;
  const pair = { a: String(a.c.id), b: String(b.c.id) };
  return { at, target: pair, pair, dirs: [a.dir, b.dir], lines: p.type === 'line' && q.type === 'line', cuts, side };
}

/** A place on the piece of a curve to take away, at its far end, or null when nothing is left past the corner. */
export function beyond(c: SketchCurve, at: Vec2, keep: Vec2): Vec2 | null {
  const t = along(c, at);
  const first = along(c, keep) > t;
  if (dist2(first ? c.start_at! : c.end_at!, at) < NEAR || t <= 0 || t >= 1) return null;
  const p = curvePoints(c);
  const [end, next] = first ? [p[0], p[1]] : [p[p.length - 1], p[p.length - 2]];
  const near = c.type === 'line' ? at : next;
  return add2(end, sub2(near, end), 0.001);
}

/** Where the lines beside a rounded corner would have met. */
export function sharpCorners(detail: SketchDetail): Array<{ at: Vec2; on: [string, string] }> {
  const lines = (detail.curves || []).filter((c) => c.type === 'line' && editable(c) && c.start_at && c.end_at);
  return (detail.curves || []).flatMap((arc) => {
    if (arc.type !== 'arc' || arc.offset || !editable(arc) || !arc.start_at || !arc.end_at) return [];
    const beside = (at: Vec2) =>
      lines.find((l) => {
        if (dist2(l.start_at!, at) > NEAR && dist2(l.end_at!, at) > NEAR) return false;
        const u = norm2(sub2(l.end_at!, l.start_at!));
        return Math.abs(dot2(u, norm2(sub2(at, arc.center_at!)))) < 1e-4;
      });
    const [p, q] = [beside(arc.start_at), beside(arc.end_at)];
    const at = p && q && p !== q && arcSweep(arc).sweep < Math.PI - 1e-3 ? meet(p, q, arc.start_at) : null;
    return at ? [{ at, on: [String(p!.id), String(q!.id)] as [string, string] }] : [];
  });
}

export interface CornerCut {
  curve: SketchCurve;
  /** Into the corner, and where the cut meets that direction. */
  dir: Vec2;
  mid: Vec2;
  /** How far `mid` moves per millimetre of size. */
  rate: number;
  /** Where the size is written, and which way its arrow points. */
  tip: Vec2;
  up: Vec2;
}

/** Middle of a chamfer's size text: well outside, across from the other leg. */
export function legText(at: Vec2, leg: Vec2, other: Vec2, px: number): Vec2 {
  const u = norm2(sub2(leg, at));
  const w = sub2(other, at);
  const n = norm2(add2(w, u, -dot2(w, u)));
  return add2([(at[0] + leg[0]) / 2, (at[1] + leg[1]) / 2], n, -61 * px);
}

/** What a fillet of this size will look like. */
export function cornerCut(k: Corner, size: number): CornerCut {
  const dir = norm2(add2(k.dirs[0], k.dirs[1]));
  const cos = Math.max(-1, Math.min(1, dot2(k.dirs[0], k.dirs[1])));
  const half = Math.acos(cos) / 2;
  const rate = 1 / Math.sin(half) - 1;
  const center = add2(k.at, dir, size / Math.sin(half));
  const [p, q] = k.dirs.map((d) => add2(k.at, d, size / Math.tan(half)));
  const curve: SketchCurve = { type: 'arc', center_at: center, radius: size, start_at: p, end_at: q };
  if (arcSweep(curve).sweep > Math.PI) [curve.start_at, curve.end_at] = [q, p];
  const tip = p[1] > q[1] ? p : q;
  return { curve, dir, mid: add2(k.at, dir, size * rate), rate, tip, up: norm2(sub2(tip, center)) };
}

/** The size to start with: the usual one, or a smaller round one where the curves have no room for it. */
export function startSize(corners: Corner[], curve: (ref: string) => SketchCurve | undefined, round: boolean, usual: number): number {
  const need = new Map<string, { rate: number; room: number }>();
  for (const k of corners) {
    const cos = Math.max(-1, Math.min(1, dot2(k.dirs[0], k.dirs[1])));
    const rate = round ? 1 / Math.tan(Math.acos(cos) / 2) : 1;
    for (const ref of [k.pair.a, k.pair.b]) {
      const c = curve(ref);
      if (!c?.start_at || !c.end_at) continue;
      const room = c.type === 'line' ? Math.max(dist2(k.at, c.start_at), dist2(k.at, c.end_at)) : c.type === 'arc' ? c.radius! * arcSweep(c).sweep : Infinity;
      const n = need.get(ref);
      need.set(ref, { rate: rate + (n?.rate ?? 0), room: Math.min(room, n?.room ?? Infinity) });
    }
  }
  const most = 0.95 * Math.min(...[...need.values()].map((n) => n.room / n.rate));
  if (!(most < usual) || most <= 0) return usual;
  const own = most / LENGTH.mm;
  const ten = 10 ** Math.floor(Math.log10(own));
  return Number(((own >= 5 * ten ? 5 : own >= 2 * ten ? 2 : 1) * ten).toPrecision(1)) * LENGTH.mm;
}

/* ---------------------------------------------------------------- offset */

export interface Run {
  c: SketchCurve;
  a: Vec2;
  b: Vec2;
  /** An arc walked against its own direction. */
  back: boolean;
}

/** The curves one after another, or null when they are not one chain. */
export function chainOf(curves: SketchCurve[]): Run[] | null {
  if (!curves.length) return null;
  if (curves.some((c) => !c.start_at || !c.end_at)) {
    return curves.length === 1 ? [{ c: curves[0], a: [0, 0], b: [0, 0], back: false }] : null;
  }
  const run = (c: SketchCurve, back: boolean): Run => ({ c, back, a: back ? c.end_at! : c.start_at!, b: back ? c.start_at! : c.end_at! });
  const out = [run(curves[0], false)];
  const rest = curves.slice(1);
  for (let grown = true; grown && rest.length; ) {
    grown = false;
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i];
      const tail = out[out.length - 1].b;
      const head = out[0].a;
      if (dist2(c.start_at!, tail) < NEAR) out.push(run(c, false));
      else if (dist2(c.end_at!, tail) < NEAR) out.push(run(c, true));
      else if (dist2(c.end_at!, head) < NEAR) out.unshift(run(c, false));
      else if (dist2(c.start_at!, head) < NEAR) out.unshift(run(c, true));
      else continue;
      rest.splice(i, 1);
      grown = true;
      break;
    }
  }
  return rest.length ? null : out;
}

/** Connected curves together, in as many chains as they form. */
export function chainsOf(curves: SketchCurve[]): Run[][] {
  const rest = [...curves];
  const out: Run[][] = [];
  while (rest.length) {
    const group = [rest.shift()!];
    for (let i = 0; i < rest.length; i++) {
      if (!group[0].start_at || !chainOf([...group, rest[i]])) continue;
      group.push(...rest.splice(i, 1));
      i = -1;
    }
    out.push(chainOf(group)!);
  }
  return out;
}

/** The round ends of a slot along a chain, each running from its right side to its left. */
export function slotCaps(chain: Run[], r: number): Array<{ curve: SketchCurve; center: string }> {
  const first = chain[0];
  const last = chain[chain.length - 1];
  if (!first.c.start_at || dist2(first.a, last.b) < NEAR) return [];
  return [
    { run: first, at: first.a, start: !first.back },
    { run: last, at: last.b, start: last.back },
  ].map(({ run, at, start }) => {
    const u = inward(run.c, start);
    const n: Vec2 = [u[1], -u[0]];
    return {
      center: String(run.c[start ? 'start' : 'end'] ?? `${run.c.id}.${start ? 'start' : 'end'}`),
      curve: { type: 'arc', center_at: at, radius: r, start_at: add2(at, n, -r), end_at: add2(at, n, r) } as SketchCurve,
    };
  });
}

/** Two curves that share an end and run on into each other there, at least one of them round. */
export function smooth(a: SketchCurve, b: SketchCurve): boolean {
  if (!a.center_at && !b.center_at) return false;
  const at = [a.start_at, a.end_at].find((p) => p && [b.start_at, b.end_at].some((q) => q && dist2(p, q) < NEAR));
  if (!at) return false;
  const along = (c: SketchCurve): Vec2 => {
    if (!c.center_at) return norm2(sub2(c.end_at!, c.start_at!));
    const r = norm2(sub2(at, c.center_at));
    return [-r[1], r[0]];
  };
  const [u, v] = [along(a), along(b)];
  return Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-4;
}

/** Direction in which a curve leaves the sketch at one of its ends. */
export function outward(detail: SketchDetail, at: Vec2): { dir: Vec2; ref: string; curve: string } | null {
  // Of a drawn curve and a construction line that end here the drawn one counts.
  for (const c of [...(detail.curves || [])].sort((a, b) => Number(Boolean(a.construction)) - Number(Boolean(b.construction)))) {
    if (c.helper || !c.start_at || !c.end_at) continue;
    for (const end of ['start', 'end'] as const) {
      if (dist2(c[`${end}_at`] as Vec2, at) > NEAR) continue;
      const u = inward(c, end === 'start');
      return { dir: [-u[0], -u[1]], ref: String(c[end] ?? `${c.id}.${end}`), curve: String(c.id) };
    }
  }
  return null;
}

export function tangentArc(from: Vec2, dir: Vec2, to: Vec2): SketchCurve | null {
  const w = sub2(to, from);
  const n: Vec2 = [-dir[1], dir[0]];
  const h = dot2(w, n);
  if (Math.abs(h) < 1e-6) return null;
  const k = dot2(w, w) / (2 * h);
  const arc = { type: 'arc', center_at: add2(from, n, k), radius: Math.abs(k) };
  return k > 0 ? { ...arc, start_at: from, end_at: to } : { ...arc, start_at: to, end_at: from };
}

/** Middle of a curve and the unit normal on the left of its own direction. */
export function middleOf(c: SketchCurve): { at: Vec2; left: Vec2 } {
  if (c.type === 'circle') return { at: add2(c.center_at!, [0, 1], c.radius!), left: [0, -1] };
  if (c.type === 'arc') {
    const { a0, sweep } = arcSweep(c);
    const u: Vec2 = [Math.cos(a0 + sweep / 2), Math.sin(a0 + sweep / 2)];
    return { at: add2(c.center_at!, u, c.radius!), left: [-u[0], -u[1]] };
  }
  if (c.type !== 'line') {
    const p = curvePoints(c);
    if (p.length < 2) return { at: p[0] ?? [0, 0], left: [0, 1] };
    const i = p.length >> 1;
    const u = norm2(sub2(p[i + 1] ?? p[i], p[i - 1]));
    return { at: p.length > 2 ? p[i] : [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2], left: [-u[1], u[0]] };
  }
  const u = norm2(sub2(c.end_at!, c.start_at!));
  return { at: [(c.start_at![0] + c.end_at![0]) / 2, (c.start_at![1] + c.end_at![1]) / 2], left: [-u[1], u[0]] };
}

/** Offsets start on the outside of a closed shape, otherwise on the cursor's side. +1 is left of the curve. */
export function outerSide(detail: SketchDetail, c: SketchCurve, cursor: Vec2 | null): 1 | -1 {
  const { at, left } = middleOf(c);
  const regions = sketchRegions(detail);
  const inside = (k: number) => regions.some((r) => insideRegion(add2(at, left, k), r));
  const [l, r] = [inside(0.01), inside(-0.01)];
  if (l !== r) return l ? -1 : 1;
  return cursor && dot2(sub2(cursor, at), left) < 0 ? -1 : 1;
}

/** Crossing of two carriers (endless lines, full circles) nearest to `near`. */
function meet(p: SketchCurve, q: SketchCurve, near: Vec2, counts: (x: Vec2) => boolean = () => true): Vec2 | null {
  const found: Vec2[] = [];
  const lineCircle = (l: SketchCurve, o: SketchCurve) => {
    const u = norm2(sub2(l.end_at!, l.start_at!));
    const w = sub2(o.center_at!, l.start_at!);
    const t = dot2(w, u);
    const foot = add2(l.start_at!, u, t);
    const h = o.radius! ** 2 - dist2(foot, o.center_at!) ** 2;
    if (h >= 0) found.push(add2(foot, u, Math.sqrt(h)), add2(foot, u, -Math.sqrt(h)));
  };
  if (p.center_at && q.center_at) {
    const d = dist2(p.center_at, q.center_at);
    if (d < 1e-9) return null;
    const x = (d * d + p.radius! ** 2 - q.radius! ** 2) / (2 * d);
    const h = p.radius! ** 2 - x * x;
    if (h < 0) return null;
    const u = norm2(sub2(q.center_at, p.center_at));
    const m = add2(p.center_at, u, x);
    found.push(add2(m, [-u[1], u[0]], Math.sqrt(h)), add2(m, [-u[1], u[0]], -Math.sqrt(h)));
  } else if (p.center_at) lineCircle(q, p);
  else if (q.center_at) lineCircle(p, q);
  else {
    const d = sub2(p.end_at!, p.start_at!);
    const e = sub2(q.end_at!, q.start_at!);
    const det = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(det) < 1e-9) return null;
    const w = sub2(q.start_at!, p.start_at!);
    found.push(add2(p.start_at!, d, (w[0] * e[1] - w[1] * e[0]) / det));
  }
  return found.filter(counts).sort((a, b) => dist2(a, near) - dist2(b, near))[0] ?? null;
}

/** The chain moved sideways; `side` is measured on `lead`, +1 being left of its own direction. */
export function offsetPreview(chain: Run[], lead: SketchCurve, side: 1 | -1, size: number): SketchCurve[] {
  const flip = chain.find((r) => r.c === lead)?.back ? -1 : 1;
  const moved = chain.flatMap((r) => {
    const left = side * flip * (r.back ? -1 : 1) * size;
    const { c } = r;
    if (c.center_at && c.radius) {
      const radius = c.radius - left;
      if (radius <= 1e-6) return [];
      const at = (p?: Vec2) => p && add2(c.center_at!, norm2(sub2(p, c.center_at!)), radius);
      return [{ r, k: { type: c.type, center_at: c.center_at, radius, start_at: at(c.start_at), end_at: at(c.end_at) } as SketchCurve }];
    }
    if (['spline', 'conic', 'ellipse'].includes(c.type ?? '')) {
      const p = curvePoints(c);
      const n = p.length - 1;
      const shut = dist2(p[0], p[n]) < NEAR;
      const points = p.map((q, i) => {
        const u = norm2(sub2(p[i + 1] ?? (shut ? p[1] : q), p[i - 1] ?? (shut ? p[n - 1] : q)));
        return add2(q, [-u[1], u[0]], left);
      });
      return [{ r, k: { type: 'path', points } as SketchCurve }];
    }
    if (c.type !== 'line') return [];
    const n = middleOf(c).left;
    return [{ r, k: { type: 'line', start_at: add2(c.start_at!, n, left), end_at: add2(c.end_at!, n, left) } as SketchCurve }];
  });
  const join = (p: (typeof moved)[0], q: (typeof moved)[0]) => {
    if (dist2(p.r.b, q.r.a) > NEAR || p.k.type === 'path' || q.k.type === 'path') return;
    const x = meet(p.k, q.k, p.r.b);
    if (!x) return;
    p.k[p.r.back ? 'start_at' : 'end_at'] = x;
    q.k[q.r.back ? 'end_at' : 'start_at'] = x;
  };
  const before = moved.map((m) => ({ s: m.k.start_at, e: m.k.end_at }));
  for (let i = 0; i + 1 < moved.length; i++) {
    const p = before[i][moved[i].r.back ? 's' : 'e'];
    const q = before[i + 1][moved[i + 1].r.back ? 'e' : 's'];
    // Tangent neighbours still meet.
    if (!p || !q || dist2(p, q) > NEAR) join(moved[i], moved[i + 1]);
  }
  if (moved.length > 1) join(moved[moved.length - 1], moved[0]);
  return moved.map((m) => m.k);
}

/* ---------------------------------------------------------------- extend */

export interface FreeEnd {
  curve: SketchCurve;
  end: 'start' | 'end';
  ref: string;
  at: Vec2;
}

/** The end of a curve nearest to `near` that no other curve shares. */
export function freeEnd(detail: SketchDetail, c: SketchCurve, near: Vec2): FreeEnd | null {
  if (!c.start_at || !c.end_at || !['line', 'arc'].includes(String(c.type))) return null;
  const others = (detail.curves || []).filter((o) => o !== c && !o.helper);
  const free = (p: Vec2) => !others.some((o) => [o.start_at, o.end_at].some((q) => q && dist2(p, q) < NEAR));
  return (
    (['start', 'end'] as const)
      .map((end): FreeEnd => ({ curve: c, end, ref: String(c[end] ?? `${c.id}.${end}`), at: c[`${end}_at`] as Vec2 }))
      .filter((e) => free(e.at))
      .sort((a, b) => dist2(a.at, near) - dist2(b.at, near))[0] ?? null
  );
}

/** The piece added when an end is carried on to the cursor, or to where it meets `target`. */
export function extension(e: FreeEnd, cursor: Vec2, target: SketchCurve | null): { to: Vec2; piece: SketchCurve; met: boolean } | null {
  const { curve: c } = e;
  let to: Vec2 | null = null;
  if (target && ['line', 'arc', 'circle'].includes(String(target.type))) to = meet(c, target, cursor);
  // The crossing has to lie on the target itself, not on its extension.
  if (to && target && !onCurve(target, to)) to = null;
  const met = Boolean(to);
  if (c.type === 'line') {
    const other = e.end === 'end' ? c.start_at! : c.end_at!;
    const u = norm2(sub2(e.at, other));
    to ??= add2(e.at, u, dot2(sub2(cursor, e.at), u));
    if (dot2(sub2(to, e.at), u) <= NEAR) return null;
    return { to, met, piece: { type: 'line', start_at: e.at, end_at: to } };
  }
  to ??= add2(c.center_at!, norm2(sub2(cursor, c.center_at!)), c.radius!);
  if (dist2(to, e.at) < NEAR) return null;
  const piece: SketchCurve = { type: 'arc', center_at: c.center_at, radius: c.radius, start_at: e.end === 'end' ? e.at : to, end_at: e.end === 'end' ? to : e.at };
  return arcSweep(piece).sweep + arcSweep(c).sweep < Math.PI * 2 ? { to, piece, met } : null;
}

/** Where two curves cross nearest to `near`: worked out for lines, circles and arcs, `exact` being false for the rest. */
export function crossingOf(p: SketchCurve, q: SketchCurve, near: Vec2): { at: Vec2; exact: boolean } | null {
  const plain = (c: SketchCurve) => (c.type === 'line' ? Boolean(c.start_at && c.end_at) : (c.type === 'circle' || c.type === 'arc') && Boolean(c.center_at && c.radius));
  if (plain(p) && plain(q)) {
    const at = meet(p, q, near, (x) => onCurve(p, x) && onCurve(q, x));
    return at && { at, exact: true };
  }
  const [a, b] = [curvePoints(p), curvePoints(q)];
  let best: Vec2 | null = null;
  for (let i = 0; i + 1 < a.length; i++) {
    const d = sub2(a[i + 1], a[i]);
    for (let j = 0; j + 1 < b.length; j++) {
      const e = sub2(b[j + 1], b[j]);
      const det = d[0] * e[1] - d[1] * e[0];
      if (Math.abs(det) < 1e-12) continue;
      const w = sub2(b[j], a[i]);
      const t = (w[0] * e[1] - w[1] * e[0]) / det;
      const u = (w[0] * d[1] - w[1] * d[0]) / det;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const at = add2(a[i], d, t);
      if (!best || dist2(at, near) < dist2(best, near)) best = at;
    }
  }
  return best && { at: best, exact: false };
}

function onCurve(c: SketchCurve, p: Vec2): boolean {
  if (c.type === 'circle') return true;
  if (c.type === 'arc') {
    const { a0, sweep } = arcSweep(c);
    const a = (Math.atan2(p[1] - c.center_at![1], p[0] - c.center_at![0]) - a0 + Math.PI * 4) % (Math.PI * 2);
    return a <= sweep + 1e-6 || a > Math.PI * 2 - 1e-6;
  }
  const d = sub2(c.end_at!, c.start_at!);
  const t = dot2(sub2(p, c.start_at!), d) / (dot2(d, d) || 1);
  return t > -1e-6 && t < 1 + 1e-6;
}
