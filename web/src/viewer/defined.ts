import type { SketchCurve, SketchDetail } from '../types';
import { heldSides } from './sketchGeom';

type Row = Map<number, number>;

/**
 * Curves whose position is settled. The engine counts a line only once both of its ends are, but
 * like Onshape a level or upright line is already settled when it can only slide along itself.
 * Every constraint that is linear in the points' coordinates takes part; the others are left out,
 * so a line may show as free a little longer than it is, never the other way round.
 */
export function definedCurves(detail: SketchDetail): Set<string> {
  const curves = detail.curves || [];
  const points = detail.points || [];
  // Letters are as settled as the line they stand on.
  const texts = new Map((detail.links || []).filter((l) => l.kind === 'text').map((l) => [l.id, String(l.source.style?.path)]));
  const letter = (c: SketchCurve) => (c.link ? texts.get(c.link) : undefined);
  const done = new Set(curves.filter((c) => c.fully_constrained && !letter(c)).map((c) => String(c.id)));
  // The engine holds the sides of an offset; they are only as settled as what they follow.
  const sides = heldSides(detail);
  if (curves.some((c) => !done.has(String(c.id)))) for (const id of sides) done.delete(id);
  if (detail.fully_constrained || done.size === curves.length) return new Set(curves.map((c) => String(c.id)));

  const index = new Map(points.map((p, i) => [String(p.id), i]));
  const end = (l: number, which: 'start' | 'end') => index.get(String(curves[l]?.[which] ?? `${curves[l]?.id}.${which}`));
  const constraints = (detail.constraints || []) as Array<Record<string, unknown> & { type?: string }>;
  const num = (v: unknown) => (typeof v === 'number' ? v : -1);

  /** Line index -> the axis it runs along: 0 for level lines, 1 for upright ones. */
  const along = new Map<number, 0 | 1>();
  for (const k of constraints) {
    if (k.type === 'horizontal') along.set(num(k.l), 0);
    if (k.type === 'vertical') along.set(num(k.l), 1);
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const k of constraints) {
      if (k.type !== 'parallel' && k.type !== 'collinear' && k.type !== 'perpendicular') continue;
      for (const [a, b] of [[num(k.a), num(k.b)], [num(k.b), num(k.a)]]) {
        const axis = along.get(a);
        if (axis == null || b < 0 || along.has(b)) continue;
        along.set(b, k.type !== 'perpendicular' ? axis : axis ? 0 : 1);
        grew = true;
      }
    }
  }

  // Unknowns are the coordinates, 2 * point + axis. Only the left-hand sides matter.
  const rows: Row[] = [];
  const row = (...terms: Array<[number | undefined, number, number]>) => {
    const r: Row = new Map();
    for (const [p, axis, f] of terms) {
      if (p == null || p < 0) return;
      const key = 2 * p + axis;
      r.set(key, (r.get(key) || 0) + f);
    }
    rows.push(r);
  };
  points.forEach((p, i) => {
    if (p.link && texts.has(p.link)) return;
    if (p.fixed || p.fully_constrained) for (const axis of [0, 1]) row([i, axis, 1]);
  });
  for (const [l, axis] of along) row([end(l, 'start'), 1 - axis, 1], [end(l, 'end'), 1 - axis, -1]);
  for (const k of constraints) {
    const p = num(k.p);
    const q = num(k.q);
    const l = num(k.l);
    const axis = along.get(l);
    if (k.type === 'coincident' && p >= 0 && q >= 0) for (const a of [0, 1]) row([p, a, 1], [q, a, -1]);
    else if (k.type === 'midpoint') for (const a of [0, 1]) row([p, a, 2], [end(l, 'start'), a, -1], [end(l, 'end'), a, -1]);
    else if (k.type === 'vertical_points' || k.type === 'distance_x') row([p, 0, 1], [q, 0, -1]);
    else if (k.type === 'horizontal_points' || k.type === 'distance_y') row([p, 1, 1], [q, 1, -1]);
    else if (k.type === 'length' && axis != null) row([end(l, 'start'), axis, 1], [end(l, 'end'), axis, -1]);
    else if (k.type === 'point_line_distance' && axis != null) row([p, 1 - axis, 1], [end(l, 'start'), 1 - axis, -1]);
    else if (k.type === 'equal') {
      const [a, b] = [num(k.a), num(k.b)];
      const [u, v] = [along.get(a), along.get(b)];
      if (u == null || v == null) continue;
      const way = (i: number, x: 0 | 1) => Math.sign((curves[i].end_at?.[x] ?? 0) - (curves[i].start_at?.[x] ?? 0)) || 1;
      row([end(a, 'end'), u, way(a, u)], [end(a, 'start'), u, -way(a, u)], [end(b, 'end'), v, -way(b, v)], [end(b, 'start'), v, way(b, v)]);
    }
  }

  const known = settled(rows);
  const has = (p: number | undefined, axis: number) => p != null && known.has(2 * p + axis);
  curves.forEach((c, l) => {
    if (c.type !== 'line' || letter(c) || done.has(String(c.id))) return;
    const [s, e] = [end(l, 'start'), end(l, 'end')];
    const axis = along.get(l);
    const both = [0, 1].every((a) => has(s, a) && has(e, a));
    if (both || (axis != null && has(s, 1 - axis))) done.add(String(c.id));
  });
  for (const c of curves) if (done.has(letter(c) ?? '')) done.add(String(c.id));
  return done;
}

/** Gauss-Jordan elimination: an unknown is settled when its row ends up holding nothing else. */
function settled(rows: Row[]): Set<number> {
  const solved = new Map<number, Row>();
  const subtract = (from: Row, r: Row, f: number) => {
    for (const [k, v] of r) {
      const n = (from.get(k) || 0) - f * v;
      if (Math.abs(n) < 1e-9) from.delete(k);
      else from.set(k, n);
    }
  };
  for (const r of rows) {
    for (const [k, v] of [...r]) {
      if (solved.has(k)) subtract(r, solved.get(k)!, v);
      else if (Math.abs(v) < 1e-9) r.delete(k);
    }
    const pivot = r.keys().next().value;
    if (pivot == null) continue;
    const f = r.get(pivot)!;
    for (const [k, v] of r) r.set(k, v / f);
    for (const other of solved.values()) {
      const v = other.get(pivot);
      if (v) subtract(other, r, v);
    }
    solved.set(pivot, r);
  }
  return new Set([...solved].filter(([, r]) => r.size === 1).map(([k]) => k));
}
