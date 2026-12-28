import type { SelectionItem } from '../types';

/** What a constraint sees in a pick. A plane or a straight edge counts as a line, a round edge as an arc. */
export type Shape = 'point' | 'line' | 'round' | 'ellipse' | 'spline';
export interface Held {
  item: SelectionItem;
  shape: Shape;
  /** Drawn in this sketch, not taken from the model. */
  own: boolean;
}

/** One engine command; the picks in it are given by their place in the list. */
export type Step =
  | { do: 'constrain'; command: string; refs: Record<string, number>; extra?: Record<string, unknown> }
  | { do: 'list'; command: string; key: string; refs: number[]; extra?: Record<string, unknown> }
  /** The middle of a round pick, on the other one. */
  | { do: 'center'; round: number; on: number }
  /** A point where something outside the sketch runs through its plane. */
  | { do: 'pierce'; point: number; curve: number }
  | { do: 'middle'; a: number; b: number; point: number }
  /** Square to a spline where the line ends on it. */
  | { do: 'square'; line: number; spline: number };

const WRONG = 'This constraint cannot be applied to the selected entities.';
const pair = (command: string, a: number, b: number, extra?: Record<string, unknown>): Step => ({ do: 'constrain', command, refs: { a, b }, extra });

/** The steps that make a constraint, null while a pick is still missing. Every entity is tied to the first. */
export function planConstraint(command: string, held: Held[]): Step[] | null | { error: string } {
  const at = (...shapes: Shape[]) => held.flatMap((h, i) => (shapes.includes(h.shape) ? [i] : []));
  const points = at('point');
  const lines = at('line');
  const rounds = at('round');
  const curves = at('line', 'round', 'ellipse', 'spline');
  const each = (list: number[], make: (first: number, other: number) => Step) => list.slice(1).map((i) => make(list[0], i));
  const only = (list: number[]) => list.length === held.length;
  /** Things of the model go first: they are the ones that stay. */
  const fixedFirst = (list: number[]) => [...list].sort((a, b) => Number(held[a].own) - Number(held[b].own));
  const bad = { error: WRONG };

  switch (command) {
    case 'coincident': {
      if (held.length < 2) return null;
      if (points.length) {
        if (curves.length) return curves.length > 1 && points.length > 1 ? bad : curves.flatMap((c) => points.map((p) => pair(command, p, c)));
        return each(fixedFirst(points), (a, b) => pair(command, a, b));
      }
      return only(lines) || only(rounds) ? each(fixedFirst(curves), (a, b) => pair(command, a, b)) : bad;
    }
    case 'concentric': {
      const list = fixedFirst(at('round', 'ellipse', 'point'));
      if (!only(list)) return bad;
      if (held.length < 2) return null;
      return points.length > 1 && !rounds.length ? bad : each(list, (a, b) => pair(command, a, b));
    }
    case 'parallel':
      return !only(lines) ? bad : held.length < 2 ? null : each(fixedFirst(lines), (a, b) => pair(command, a, b));
    case 'perpendicular':
      if (held.length < 2) return points.length ? bad : null;
      if (only(lines)) return each(fixedFirst(lines), (a, b) => pair(command, a, b));
      return lines.length === 1 && only([...lines, ...rounds]) ? rounds.map((round) => ({ do: 'center', round, on: lines[0] })) : bad;
    case 'normal': {
      if (points.length) return bad;
      if (held.length < 2) return null;
      if (only(lines)) return each(fixedFirst(lines), (a, b) => pair('perpendicular', a, b));
      if (lines.length !== 1 || held.length !== 2) return bad;
      if (rounds.length) return [{ do: 'center', round: rounds[0], on: lines[0] }];
      return held[curves.find((i) => i !== lines[0])!].shape === 'spline' ? [{ do: 'square', line: lines[0], spline: curves.find((i) => i !== lines[0])! }] : bad;
    }
    case 'tangent':
      if (points.length || (held.length > 1 && only(lines))) return bad;
      return held.length < 2 ? null : each(fixedFirst(curves), (a, b) => pair(command, a, b));
    case 'curvature':
      if (points.length || held.length > 2) return bad;
      return held.length < 2 ? null : [pair(command, 0, 1)];
    case 'horizontal':
    case 'vertical':
      if (!only([...points, ...lines])) return bad;
      if (!lines.length && points.length < 2) return null;
      return [
        ...lines.map((line): Step => ({ do: 'constrain', command, refs: { line } })),
        ...(points.length > 1 ? [{ do: 'list', command, key: 'points', refs: fixedFirst(points) } as Step] : []),
      ];
    case 'equal': {
      if (points.length) return bad;
      if (held.length < 2) return null;
      return only(lines) || only(rounds) || only(at('ellipse')) ? [{ do: 'list', command, key: 'curves', refs: fixedFirst(curves) }] : bad;
    }
    case 'midpoint': {
      const ends = at('line', 'round');
      if (!only([...points, ...ends]) || ends.length > 1) return bad;
      if (ends.length && points.length) return points.map((point): Step => ({ do: 'constrain', command, refs: { point, line: ends[0] } }));
      // Two points and the one halfway between them.
      return points.length === 3 ? [{ do: 'middle', a: points[0], b: points[1], point: points[2] }] : points.length > 3 ? bad : null;
    }
    case 'pierce': {
      // An edge square to the sketch looks like a point in it, but it is what runs through the plane.
      const outside = held.flatMap((h, i) => (!h.own && (h.item.kind === 'edge' || h.item.kind === 'sketchCurve') ? [i] : []));
      const ends = points.filter((i) => !outside.includes(i));
      if (outside.length > 1 || ends.length > 1 || outside.length + ends.length < held.length) return bad;
      return ends.length && outside.length ? [{ do: 'pierce', point: ends[0], curve: outside[0] }] : null;
    }
    case 'symmetric':
    case 'symmetry': {
      if (held.length < 3) return null;
      // The line of symmetry comes last; with two points it may come at any time.
      const line = held[held.length - 1].shape === 'line' ? held.length - 1 : lines.length === 1 ? lines[0] : -1;
      const rest = held.map((_, i) => i).filter((i) => i !== line);
      if (line < 0 || rest.length !== 2 || held[rest[0]].shape !== held[rest[1]].shape) return bad;
      const [a, b] = rest;
      const shape = held[a].shape;
      return [
        { do: 'constrain', command: 'symmetry', refs: { a, b, line }, extra: shape === 'line' ? { mode: 'lines' } : undefined },
        ...(shape === 'round' ? [{ do: 'list', command: 'equal', key: 'curves', refs: [a, b] } as Step] : []),
      ];
    }
    case 'fix':
      return held.length ? [{ do: 'list', command, key: 'entities', refs: held.map((_, i) => i), extra: { fixed: true } }] : null;
  }
  return bad;
}
