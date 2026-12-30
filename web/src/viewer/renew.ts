import { chainOf, chainsOf } from './modify';
import { NEAR_END, closestOnCurve, curvePoints, dist2 } from './sketchGeom';
import type { SketchCurve, SketchDetail, Vec2 } from '../types';

/** An offset or a slot, with all it takes to make it again. */
export interface Laid {
  sides: string[];
  /** The round ends of a slot. */
  caps: string[];
  /** The curves it was made from. */
  chain: SketchCurve[];
  /** To both sides, like a slot. */
  both: boolean;
  text: string;
  /** A place on the side it lies on. */
  at: Vec2;
  /** Where the size stands, if it was moved there. */
  label?: Vec2;
  construction: boolean;
  /** The engine holds its sides, and gives up when they need more or fewer pieces than before. */
  held: boolean;
}

const middle = (c: SketchCurve): Vec2 => {
  const p = curvePoints(c);
  return p[p.length >> 1];
};

interface Group {
  sizes: Array<Record<string, unknown>>;
  value: number;
  sides: Set<SketchCurve>;
  caps: SketchCurve[];
}

/** Every offset and slot: its sides, and the arcs that close it. */
function groups(detail: SketchDetail): Group[] {
  const curves = (detail.curves || []).filter((c) => !c.helper);
  const byParam = new Map<string, Group['sizes']>();
  for (const k of detail.constraints || []) if (k.type === 'offset_distance') byParam.set(String(k.param), [...(byParam.get(String(k.param)) ?? []), k]);
  return [...byParam.values()].flatMap((sizes) => {
    const value = Math.abs(Number(sizes[0].value));
    if (sizes.length > 2 || !(value > 0)) return [];
    // An arc round the end of a single curve closes a slot; one round a corner belongs to the side.
    const on = (c: SketchCurve, at: Vec2) => [c.start_at, c.end_at].some((p) => p && dist2(p, at) < value * NEAR_END);
    const capping = (c: SketchCurve) => sizes.length === 2 && c.type === 'arc' && Math.abs(c.radius! - value) < 1e-3 && curves.filter((o) => o !== c && on(o, c.center_at!)).length === 1;
    const sides = new Set(curves.filter((c) => sizes.some((k) => String(k.output) === String(c.id))));
    const ends = new Set([...sides].flatMap((c) => [c.start, c.end]).filter(Boolean));
    for (let grew = true; grew; ) {
      grew = false;
      for (const c of curves) {
        if (sides.has(c) || ![c.start, c.end].some((p) => p && ends.has(p)) || capping(c)) continue;
        sides.add(c);
        for (const p of [c.start, c.end]) if (p) ends.add(p);
        grew = true;
      }
    }
    const caps = curves.filter((c) => !sides.has(c) && ends.has(c.start) && ends.has(c.end) && capping(c));
    return sides.size ? [{ sizes, value, sides, caps }] : [];
  });
}

/**
 * Round ends that turn about the very end of the curve in the middle of their slot, though the engine holds
 * the sides they join: so they hold that curve as well. With a centre of their own and tangent to a side they
 * stay just as closed and it is free again.
 */
export function stiffCaps(detail: SketchDetail): Array<{ cap: string; point: string; side: string }> {
  const curves = detail.curves || [];
  const constraints = (detail.constraints || []) as Array<Record<string, unknown>>;
  return groups(detail).flatMap(({ sides, caps }) =>
    caps.flatMap((c) => {
      const side = [...sides].find((s) => s.start === c.start || s.end === c.start);
      const shared = curves.some((o) => o !== c && c.center && (o.start === c.center || o.end === c.center));
      const tangent = constraints.some((k) => k.type === 'tangent' && refs(detail, k).has(String(c.id)));
      return side && shared && !tangent ? [{ cap: String(c.id), point: String(c.center), side: String(side.id) }] : [];
    })
  );
}

/** The offsets and slots of a sketch that nothing else hangs on, so they can be taken away and made again. */
export function laidOffsets(detail: SketchDetail): Laid[] {
  const curves = (detail.curves || []).filter((c) => !c.helper);
  return groups(detail).flatMap(({ sizes, value, sides, caps }) => {
    const chain = sourceOf(curves.filter((c) => !sides.has(c) && !caps.includes(c)), [...sides], caps, value);
    const mine = new Set([...sides, ...caps].map((c) => String(c.id)));
    if (!chain || (sizes.length === 2 && caps.length !== 2 && chain[0].start_at && !chain[0].periodic)) return [];
    if (hangsOn(detail, mine, new Set(chain.map((c) => String(c.id))))) return [];
    const first = [...sides][0];
    return [
      {
        sides: [...sides].map((c) => String(c.id)),
        caps: caps.map((c) => String(c.id)),
        chain,
        both: sizes.length === 2,
        text: String(sizes[0].expression ?? `${value} mm`),
        at: middle(first),
        label: sizes.map((k) => detail.dimText?.[String(k.id)]).find(Boolean),
        construction: Boolean(first.construction),
        held: [...sides].some((c) => c.type === 'spline'),
      },
    ];
  });
}

/** What a constraint is about: curves by their id, points by theirs. */
function refs(detail: SketchDetail, k: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const [key, v] of Object.entries(k)) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || key === 'value') continue;
    const id = /^[pq]/.test(key) ? detail.points?.[v]?.id : detail.curves?.[v]?.id;
    if (id != null) out.add(String(id));
  }
  return out;
}

/** Something else in the sketch is held on these curves: a size, a constraint, a pattern, another curve. */
function hangsOn(detail: SketchDetail, mine: Set<string>, source: Set<string>): boolean {
  const curves = detail.curves || [];
  const inside = (id: string) => mine.has(id);
  const points = new Set(curves.filter((c) => inside(String(c.id))).flatMap((c) => [c.start, c.end, ...(c.points || [])]).filter(Boolean).map(String));
  if (curves.some((c) => !inside(String(c.id)) && [c.start, c.end, c.center, ...(c.points || [])].some((p) => p && points.has(String(p))))) return true;
  if (detail.patterns?.some((p) => p.source.some(inside))) return true;
  return (detail.constraints || []).some((k) => {
    if (k.type === 'offset_distance') return false;
    const all = [...refs(detail, k)];
    const own = all.filter((id) => inside(id) || points.has(id));
    // A round end is tangent to its sides and a side parallel to its line; that is made again with them.
    const usual = (k.type === 'tangent' && own.length === all.length) || (k.type === 'parallel' && all.every((id) => inside(id) || source.has(id)));
    return own.length > 0 && !usual;
  });
}

/** The curves that run beside the sides at this distance. */
function sourceOf(curves: SketchCurve[], sides: SketchCurve[], caps: SketchCurve[], value: number): SketchCurve[] | null {
  const slack = Math.max(1e-3, value * 0.01);
  const samples = sides.flatMap((c) => {
    const p = curvePoints(c);
    const step = Math.max(1, Math.floor(p.length / 12));
    return p.filter((_, i) => i % step === 0);
  });
  const fits = (list: SketchCurve[]) =>
    samples.every((p) => Math.abs(Math.min(...list.map((c) => closestOnCurve(c, p)?.d ?? Infinity)) - value) < slack) &&
    list.every((c) => sides.some((s) => Math.abs((closestOnCurve(s, middle(c))?.d ?? Infinity) - value) < slack * 5));
  const drawn = curves.filter((c) => !c.link || c.used);
  if (caps.length === 2) {
    const [from, to] = caps.map((c) => c.center_at!);
    const way = path(drawn, from, to, value * NEAR_END);
    return way && fits(way) ? way : null;
  }
  const single = drawn.find((c) => fits([c]));
  if (single) return [single];
  return chainsOf(drawn.filter((c) => c.start_at && c.end_at)).map((run) => run.map((r) => r.c)).find((list) => list.length > 1 && fits(list)) ?? null;
}

/** The curves that lead from one point to another. */
function path(curves: SketchCurve[], from: Vec2, to: Vec2, near: number): SketchCurve[] | null {
  const queue: Array<{ at: Vec2; way: SketchCurve[] }> = [{ at: from, way: [] }];
  const seen = new Set<SketchCurve>();
  while (queue.length) {
    const { at, way } = queue.shift()!;
    if (way.length && dist2(at, to) < near) return chainOf(way) && way;
    for (const c of curves) {
      if (seen.has(c) || !c.start_at || !c.end_at) continue;
      const next = dist2(c.start_at, at) < near ? c.end_at : dist2(c.end_at, at) < near ? c.start_at : null;
      if (!next) continue;
      seen.add(c);
      queue.push({ at: next, way: [...way, c] });
    }
  }
  return null;
}
