import type { SketchCurve, SketchDetail, SketchPattern, Vec2 } from '../types';
import { LENGTH, add2, curvePoints, dist2, norm2, sub2 } from './sketchGeom';

/** Sketch patterns: where the copies go, and the labels that belong to a finished one. */

export interface PatternDraft {
  /** How many in each direction; a circular pattern only uses the first. */
  counts: [number, number];
  /** To the right and up; negative goes the other way. */
  steps: [number, number];
  center: { at: Vec2; ref: string | Vec2 };
  /** Clockwise to the last copy, in radians; null spreads them evenly over a full turn. */
  sweep: number | null;
}
export const newPattern = (step = LENGTH.name === 'in' ? 25.4 : 25): PatternDraft => ({ counts: [3, 1], steps: [step, step], center: { at: [0, 0], ref: 'origin' }, sweep: null });

/** The middle of the box around some curves. */
export function middleOfAll(curves: SketchCurve[]): Vec2 | null {
  const p = curves.flatMap(curvePoints);
  if (!p.length) return null;
  const mid = (k: 0 | 1) => (Math.min(...p.map((q) => q[k])) + Math.max(...p.map((q) => q[k]))) / 2;
  return [mid(0), mid(1)];
}

export function moved(c: SketchCurve, f: (p: Vec2) => Vec2): SketchCurve {
  const at = (p: Vec2 | undefined) => p && f(p);
  return {
    type: c.type,
    radius: c.radius,
    minor_radius: c.minor_radius,
    control: c.control,
    degree: c.degree,
    knots: c.knots,
    weights: c.weights,
    rho: c.rho,
    apex_at: at(c.apex_at),
    periodic: c.periodic,
    start_at: at(c.start_at),
    end_at: at(c.end_at),
    center_at: at(c.center_at),
    major_at: at(c.major_at as Vec2 | undefined),
    points_at: c.points_at?.map(f),
    tangent_handles: c.tangent_handles?.map((h) => ({ ...h, at: f(h.at) })),
  };
}

export const turned = (p: Vec2, c: Vec2, angle: number): Vec2 => {
  const [x, y] = sub2(p, c);
  return [c[0] + x * Math.cos(angle) - y * Math.sin(angle), c[1] + x * Math.sin(angle) + y * Math.cos(angle)];
};

/** Clockwise from the original to the last copy. */
export const sweepOf = (d: PatternDraft) => d.sweep ?? (Math.PI * 2 * (d.counts[0] - 1)) / d.counts[0];

export function copies(curves: SketchCurve[], circular: boolean, d: PatternDraft): SketchCurve[] {
  const [n, m] = d.counts;
  const out: SketchCurve[] = [];
  if (circular) {
    const step = n > 1 ? sweepOf(d) / (n - 1) : 0;
    for (let i = 1; i < n; i++) out.push(...curves.map((c) => moved(c, (p) => turned(p, d.center.at, -i * step))));
    return out;
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) if (i || j) out.push(...curves.map((c) => moved(c, (p) => [p[0] + i * d.steps[0], p[1] + j * d.steps[1]])));
  return out;
}

/** "3x" with an arrow to what it counts. */
export interface CountLabel {
  id: string;
  /** Which of the two directions. */
  way: 0 | 1;
  count: number;
  tip: Vec2;
  at: Vec2;
}

export function countLabels(circular: boolean, counts: [number, number], steps: [number, number], from: Vec2, center: Vec2 | null, px: number, id: string): CountLabel[] {
  if (circular) {
    const c = center ?? [0, 0];
    const out: Vec2 = dist2(from, c) > 1e-6 ? norm2(sub2(from, c)) : [0, 1];
    return [{ id, way: 0, count: counts[0], tip: from, at: add2(from, out, 70 * px) }];
  }
  const right: Vec2 = [from[0] + steps[0], from[1]];
  const up: Vec2 = [from[0], from[1] + steps[1]];
  return [
    { id, way: 0, count: counts[0], tip: right, at: [right[0] + 100 * px, right[1] - 100 * px] },
    { id: `${id}:2`, way: 1, count: counts[1], tip: up, at: [up[0] - 100 * px, up[1] + 100 * px] },
  ];
}

export const sourceOf = (detail: SketchDetail, p: SketchPattern) => (detail.curves || []).filter((c) => p.source.includes(String(c.id)));

/** What stays visible of the patterns in a sketch: their counts and the line along each direction. */
export function patternNotes(detail: SketchDetail, px: number): Array<{ pattern: SketchPattern; labels: CountLabel[]; axes: SketchCurve[] }> {
  return (detail.patterns || []).flatMap((pattern) => {
    const from = middleOfAll(sourceOf(detail, pattern));
    if (!from) return [];
    const labels = countLabels(pattern.kind === 'circular', pattern.counts, pattern.steps, from, pattern.center, px, pattern.id).filter((l) => l.count > 1);
    return [
      {
        pattern,
        labels: labels.map((l) => ({ ...l, at: detail.dimText?.[l.id] ?? l.at })),
        axes: pattern.kind === 'circular' ? [] : labels.map((l) => ({ type: 'line', start_at: from, end_at: l.tip, construction: true })),
      },
    ];
  });
}
