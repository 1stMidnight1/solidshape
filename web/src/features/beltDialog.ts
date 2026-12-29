/** The experimental feature Belt. How it runs round its pulleys is in belt.ts. */
import type { SelectionItem, Vec3 } from '../types';
import { beltAround, drawBelt, type Belt, type P } from './belt';
import { OP_TABS, approx, direction, opOf, operation, planeFrame, scope, type Ctx, type FeatureDef, type Field, type Sels, type Values } from './common';
import { across, add, cross, dot, size, sub, unit, wallOf } from './shape';

/** A circle in space, and how far the pulley reaches along its axis. */
interface Round {
  center: Vec3;
  axis: Vec3;
  r: number;
  ends: [Vec3, Vec3];
}
function roundOf(c: Ctx, s: SelectionItem): Round | null {
  const w = s.kind === 'sketchCurve' ? null : wallOf(c, s);
  const wall = w && { center: w.ends[0], axis: unit(w.face.cylinder!.axis), r: w.r, ends: w.ends };
  if (s.kind === 'face' || !s.axis || !s.rim) return wall;
  const axis = unit(s.axis.dir);
  const r = size(cross(sub(s.rim, s.axis.origin), axis));
  // An edge stands for the cylinder it is an end of.
  return wall && Math.abs(wall.r - r) < 1e-3 && size(cross(axis, wall.axis)) < 1e-6 ? wall : { center: s.axis.origin, axis, r, ends: [s.axis.origin, s.axis.origin] };
}

interface Laid {
  belt: Belt;
  /** Where the belt starts or has its middle, and the way it is extruded. */
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  normal: Vec3;
}
function lay(v: Values, s: Sels, c: Ctx): Laid | string | null {
  const list = (s.pulleys || []).map((x) => ({ x, round: roundOf(c, x) }));
  if (list.length < 2) return null;
  if (list.some(({ round }) => !round)) return 'Pick cylindrical faces, circular edges or sketch circles.';
  const rounds = list.map(({ round }) => round!);
  const [first] = rounds;
  // The same way whichever way the axis was drawn, so that the belt does not jump to the other side.
  const main = first.axis.reduce((a, x, i) => (Math.abs(x) > Math.abs(first.axis[a]) + 1e-6 ? i : a), 0);
  const normal = first.axis[main] < 0 ? (first.axis.map((k) => -k) as Vec3) : first.axis;
  const slanted = rounds.findIndex((k) => size(cross(k.axis, normal)) > 1e-5);
  if (slanted > 0) return `The axes of pulleys 1 and ${slanted + 1} are not parallel.`;
  const x = across(normal);
  const y = cross(normal, x);
  const belt = beltAround(
    list.map(({ x: item, round }) => {
      const d = sub(round!.center, first.center);
      return { at: [dot(d, x), dot(d, y)] as P, r: round!.r, flip: item.flip };
    }),
    approx(v.thick, c),
    approx(v.offset, c)
  );
  if (typeof belt === 'string') return belt;
  const [a, b] = first.ends.map((p) => dot(sub(p, first.center), normal)).sort((p, q) => p - q);
  let at = v.place === 'side' ? (v.flip ? b : a) : (a + b) / 2;
  if (v.place === 'plane') {
    const m = s.mid?.[0];
    if (!m) return null;
    const flat = m.kind === 'plane' || m.kind === 'face';
    const way = flat && direction(m, c);
    if (flat && (!way || size(cross(unit(way), normal)) > 1e-5)) return 'The mid plane must be square to the axes of the pulleys.';
    const spot = m.kind === 'plane' ? planeFrame(c, m)?.origin : m.point;
    if (!spot) return null;
    at = dot(sub(spot as Vec3, first.center), normal);
  }
  return { belt, origin: add(first.center, normal, at), x, y, normal };
}

export const BELT: FeatureDef = {
  title: 'Belt',
  icon: 'belt',
  defaults: { op: 'new', width: '10 mm', thick: '2 mm', offset: '0 mm', place: 'center', flip: false },
  fields: (v, s, c) => {
    const laid = lay(v, s, c);
    const inch = c.state.doc.units === 'in';
    return [
      OP_TABS,
      { t: 'box', key: 'pulleys', label: 'Pulleys in order', accept: { kinds: ['face', 'edge', 'sketchCurve'], round: true }, list: 'Face, edge or circle', turns: 'Run the belt along the other side' },
      { t: 'num', key: 'width', label: 'Width', unit: 'mm' },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm' },
      { t: 'num', key: 'offset', label: 'Offset from pulleys', unit: 'mm' },
      { t: 'select', key: 'place', label: 'Position', right: true, options: [{ id: 'center', label: 'Centered' }, { id: 'side', label: 'One side' }, { id: 'plane', label: 'Mid plane' }], ...(v.place === 'side' ? { flip: 'flip' } : {}) },
      ...(v.place === 'plane' ? [{ t: 'box', key: 'mid', label: 'Mid plane', accept: { kinds: ['plane', 'face', 'vertex', 'sketchPoint'], planar: true }, max: 1 } as Field] : []),
      ...(laid && typeof laid === 'object' ? [{ t: 'info', key: 'length', label: 'Belt length', tip: 'Along the middle of its thickness', text: `${(laid.belt.length / (inch ? 25.4 : 1)).toFixed(3)} ${inch ? 'in' : 'mm'}` } as Field] : []),
      ...scope(v),
    ];
  },
  build: (v, s, c) => {
    const laid = lay(v, s, c);
    if (!laid || typeof laid === 'string') return laid;
    const { belt, origin, x, y, normal } = laid;
    const side = v.place === 'side';
    const sign = v.flip ? -1 : 1;
    return {
      before: [{ command: 'sketch.create', params: { plane: { origin, x_dir: x, y_dir: y } }, draw: drawBelt(belt) }],
      command: 'solid.extrude',
      params: {
        sketch: '@0', curves: ['@0*'], thin: true, thickness: v.thick, side: 'center', distance: v.width, direction: side ? (v.flip ? 'negative' : 'positive') : 'symmetric',
        ...operation(v, s, c),
      },
      op: opOf(v),
      ...(side ? { arrow: { origin: add(origin, normal, sign * approx(v.width, c)), dir: add([0, 0, 0], normal, sign) }, drag: 'width', flip: 'flip' } : {}),
      consumes: [],
    };
  },
};
