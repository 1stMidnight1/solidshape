/** Joints of an assembly: what holds two instances together, and the ways it lets them move. */
import type { AppState, JointItem, SelectionItem } from '../types';
import { approx, type Ctx, type Field, type FeatureDef, type Values } from './common';

export interface JointType {
  id: string;
  label: string;
  icon: string;
  /** What can move, in the engine's order. */
  moves: Array<{ label: string; unit: 'deg' | 'mm' }>;
}
const TURN = { label: 'Angle', unit: 'deg' } as const;
const SLIDE = { label: 'Distance', unit: 'mm' } as const;
export const JOINT_TYPES: JointType[] = [
  { id: 'rigid', label: 'Rigid', icon: 'jointRigid', moves: [] },
  { id: 'revolute', label: 'Revolute', icon: 'jointRevolute', moves: [TURN] },
  { id: 'slider', label: 'Slider', icon: 'jointSlider', moves: [SLIDE] },
  { id: 'cylindrical', label: 'Cylindrical', icon: 'jointCylindrical', moves: [TURN, SLIDE] },
  { id: 'pin_slot', label: 'Pin slot', icon: 'jointPinSlot', moves: [TURN, SLIDE] },
  { id: 'planar', label: 'Planar', icon: 'jointPlanar', moves: [{ label: 'X', unit: 'mm' }, { label: 'Y', unit: 'mm' }, TURN] },
  { id: 'ball', label: 'Ball', icon: 'jointBall', moves: [] },
];
export const jointType = (id: string) => JOINT_TYPES.find((t) => t.id === id);

/** Where a joint takes hold of an instance, as the engine takes it. */
function origin(s: SelectionItem | undefined, c: Ctx) {
  const occurrence = c.bodies.find((b) => b.name === s?.body)?.instance;
  if (!s || occurrence == null || !s.point) return null;
  const by = s.kind === 'face' ? 'face' : s.kind === 'vertex' ? 'point' : s.axis ? 'circle' : 'edge';
  return { occurrence, [by]: s.rim ?? s.point };
}

export const JOINT: FeatureDef = {
  title: 'Joint',
  icon: 'jointRevolute',
  defaults: { type: 'rigid', flip: false, offset: '0 mm', angle: '0 deg', limit: false },
  autoTitle: (v, c, now) => {
    const label = jointType(v.type)?.label ?? 'Joint';
    if (now.startsWith(`${label} `)) return now;
    const taken = (c.state.assembly?.joints ?? []).map((j) => Number(j.name.match(new RegExp(`^${label} (\\d+)$`))?.[1] ?? 0));
    return `${label} ${Math.max(0, ...taken) + 1}`;
  },
  fields: (v, _s, c) => {
    const moves = jointType(v.type)?.moves ?? [];
    const accept = { kinds: ['face', 'edge', 'vertex'] as SelectionItem['kind'][] };
    // One that was made in SolidCraft itself keeps the places it has until others are picked.
    const optional = c.editing;
    return [
      { t: 'select', key: 'type', label: 'Joint type', options: JOINT_TYPES },
      { t: 'box', key: 'a', label: 'First origin', accept, max: 1, optional },
      { t: 'box', key: 'b', label: 'Second origin', accept, max: 1, optional },
      { t: 'num', key: 'offset', label: 'Offset', unit: 'mm', flip: 'flip' },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      ...(moves.length
        ? [{ t: 'check', key: 'limit', label: 'Limits', kids: moves.flatMap((m, i) => (['min', 'max'] as const).map((k): Field => ({ t: 'num', key: `${k}${m.unit}${i}`, label: `${m.label} ${k === 'min' ? 'minimum' : 'maximum'}`, unit: m.unit, preset: `${k === 'min' ? 0 : m.unit === 'deg' ? 90 : 25} ${m.unit}` }))) } as Field]
        : []),
    ];
  },
  build: (v, s, c) => {
    const [a, b] = [origin(s.a?.[0], c), origin(s.b?.[0], c)];
    if (!c.editing && (!a || !b)) return null;
    if (a && b && a.occurrence === b.occurrence) return 'Both origins are on the same instance. Pick the second one on another.';
    const moves = jointType(v.type)?.moves ?? [];
    const limits = moves.map((m, i) => (v.limit ? [v[`min${m.unit}${i}`] ?? `0 ${m.unit}`, v[`max${m.unit}${i}`] ?? (m.unit === 'deg' ? '90 deg' : '25 mm')] : null));
    return {
      command: 'joint.create',
      params: { type: v.type, ...(a ? { a } : {}), ...(b ? { b } : {}), flip: Boolean(v.flip), offset: v.offset, angle: v.angle, ...(limits.length && (v.limit || c.editing) ? { limits } : {}) },
      op: 'modify',
      consumes: [],
    };
  },
};

/** What the dialog of a joint that is there starts with. What was typed stays, unless the joint has another size by now. */
export function jointValues(j: JointItem, state: AppState): Values {
  const was = (j.ui?.values ?? {}) as Values;
  const typed = (key: string, now: number | null | undefined, unit: string) =>
    was[key] != null && Math.abs(approx(was[key], { state, bodies: [], editing: true }, NaN) - (now ?? 0)) < 1e-6 ? was[key] : `${Number((now ?? 0).toFixed(6))} ${unit}`;
  const values: Values = { type: j.type, flip: j.flip, offset: typed('offset', j.offset, 'mm'), angle: typed('angle', j.angle, 'deg'), limit: j.values.some((x) => x.limits) };
  j.values.forEach((x, i) => {
    if (!x.limits) return;
    for (const [k, key] of [`min${x.unit}${i}`, `max${x.unit}${i}`].entries()) values[key] = typed(key, x.limits[k], x.unit);
  });
  return values;
}
