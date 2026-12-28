import type { SketchCurve, Vec2 } from '../types';
import { moved, turned } from './pattern';
import { add2, dist2, dot2, sub2 } from './sketchGeom';

/** The Transform tool: how far the picked curves were moved, turned and scaled so far. */
export interface Shift {
  move: Vec2;
  /** Radians, counterclockwise. */
  angle: number;
  scale: number;
}
export type ShiftGrip = 'x' | 'y' | 'turn' | 'free' | 'scale';
export const STILL: Shift = { move: [0, 0], angle: 0, scale: 1 };

/** Where the handles sit in pixels from the widget's origin, along its own axes. */
export const GRIPS: Record<ShiftGrip, Vec2> = { x: [99, 0], y: [0, 99], turn: [108, 0], free: [33, 33], scale: [66, 64] };

export const shifted = (curves: SketchCurve[], s: Shift, origin: Vec2): SketchCurve[] =>
  curves.map((c) => ({
    ...moved(c, (p) => add2(add2(origin, s.move), turned(sub2(p, origin), [0, 0], s.angle), s.scale)),
    radius: c.radius && c.radius * s.scale,
    minor_radius: c.minor_radius == null ? undefined : Number(c.minor_radius) * s.scale,
  }));

/** The widget's axes. */
export const axesOf = (s: Shift): [Vec2, Vec2] => [
  [Math.cos(s.angle), Math.sin(s.angle)],
  [-Math.sin(s.angle), Math.cos(s.angle)],
];

/** One handle dragged from one place to another, seen from where things stood before; `value` is what its box says. */
export function dragged(base: Shift, grip: ShiftGrip, origin: Vec2, from: Vec2, to: Vec2): { now: Shift; value: number } {
  const at = add2(origin, base.move);
  if (grip === 'free') return { now: { ...base, move: add2(base.move, sub2(to, from)) }, value: dist2(from, to) };
  let value: number;
  if (grip === 'turn') {
    const a = (p: Vec2) => Math.atan2(p[1] - at[1], p[0] - at[0]);
    value = ((((a(to) - a(from)) * 180) / Math.PI + 540) % 360) - 180;
  } else if (grip === 'scale') value = Math.max(0.01, dist2(to, at) / (dist2(from, at) || 1));
  else value = dot2(sub2(to, from), axesOf(base)[grip === 'x' ? 0 : 1]);
  return { now: applied(base, grip, value), value };
}

/** One handle set to a typed value. */
export function applied(base: Shift, grip: ShiftGrip, value: number): Shift {
  if (grip === 'turn') return { ...base, angle: base.angle + (value * Math.PI) / 180 };
  if (grip === 'scale') return { ...base, scale: base.scale * value };
  return { ...base, move: add2(base.move, axesOf(base)[grip === 'y' ? 1 : 0], value) };
}
