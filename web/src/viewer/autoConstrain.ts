/** Auto constrain: gives a sketch the constraints and dimensions it still needs. The engine does it, but for slots. */
import type { SketchCurve, SketchDetail, Vec2 } from '../types';
import { LENGTH, closestOnCurve, dist2, linePair, middleAt, slotCap } from './sketchGeom';

export interface AutoOptions {
  /** The point dimensions start from; the origin if none is given. */
  datum?: string;
  /** False: constraints only. */
  dimensions?: boolean;
}
interface Host {
  run: (command: string, params: Record<string, unknown>) => Promise<{ result: Record<string, any> }>;
  detail: () => SketchDetail;
}
type Constraint = Record<string, unknown>;

/** The slots of a sketch: the curves each was made around, its sides and the arcs at its ends. */
function slotsOf(detail: SketchDetail) {
  const curves = detail.curves || [];
  const sizes = ((detail.constraints || []) as Constraint[]).filter((k) => slotCap(detail, k));
  return [...new Set(sizes.map((k) => k.param))].map((param) => {
    const own = sizes.filter((k) => k.param === param);
    const r = Number(own[0].value);
    const sides = curves.filter((c) => own.some((k) => String(k.output) === String(c.id)));
    // Of a chain only the first curve carries the size.
    for (const s of sides) for (const c of curves) if (c.offset && !sides.includes(c) && [s.start, s.end].some((p) => p != null && [c.start, c.end].includes(p))) sides.push(c);
    const touches = (c: SketchCurve, at?: Vec2 | null) => Boolean(at && [c.start_at, c.end_at].some((p) => p && dist2(p, at) < 1e-4));
    const caps = curves.filter((c) => c.type === 'arc' && !sides.includes(c) && Math.abs(c.radius! - r) < 1e-4 && sides.some((s) => touches(s, c.start_at)) && sides.some((s) => touches(s, c.end_at)));
    const middle = curves.filter((c) => !sides.includes(c) && !caps.includes(c) && sides.some((s) => s.type === c.type && Math.abs((closestOnCurve(c, middleAt(s)!)?.d ?? 0) - r) < 1e-4));
    return { middle, sides, caps };
  });
}
const dofOf = (d: SketchDetail) => d.planar_dof ?? d.dof ?? 0;

/** Does it for the open sketch and tells what was added. */
export async function autoConstrain({ run, detail }: Host, { datum, dimensions = true }: AutoOptions = {}): Promise<string> {
  const before = new Set((detail().constraints || []).map((k) => String(k.id)));
  const free = dofOf(detail());
  /** Keeps something only if the sketch is freer without it. */
  const attempt = async (command: string, params: Record<string, unknown>) => {
    const [dof, had] = [dofOf(detail()), new Set((detail().constraints || []).map((k) => String(k.id)))];
    if (!dof) return;
    await run(command, params).catch(() => {});
    if (dofOf(detail()) < dof) return;
    const made = (detail().constraints || []).map((k) => String(k.id)).filter((id) => !had.has(id));
    if (made.length) await run('sketch.delete', { entities: made });
  };

  // The ends of a slot run smoothly into its sides by themselves. The engine takes that for something still to be
  // held, after which the slot can neither be moved nor be given a length. So slots get their sizes first.
  for (const { middle } of free ? slotsOf(detail()) : [])
    for (const { id } of middle) {
      const now = () => detail().curves!.find((c) => c.id === id)!;
      const line = linePair(now());
      const flat = line && Math.abs(line[1][0] - line[0][0]) >= Math.abs(line[1][1] - line[0][1]);
      if (line) {
        const [dx, dy] = [Math.abs(line[1][0] - line[0][0]), Math.abs(line[1][1] - line[0][1])];
        if (Math.min(dx, dy) < Math.max(dx, dy) * Math.tan(Math.PI / 180)) await attempt(`sketch.constraint.${flat ? 'horizontal' : 'vertical'}`, { line: id });
      }
      if (!dimensions) continue;
      const measure = async (entities: string[], value: number, more = {}) => {
        // The engine has no dimension of nothing.
        if (value > 1e-6) await attempt('sketch.dimension', { entities, value: `${Number((value / LENGTH.mm).toFixed(9))} ${LENGTH.name}`, ...more });
      };
      const c = now();
      const ends = linePair(c);
      if (ends) await measure([String(id)], dist2(...ends));
      else if (c.radius) await measure([String(id)], c.radius, { type: 'radius' });
      const at = (ref: string): Vec2 => (ref === 'origin' ? [0, 0] : detail().points!.find((p) => String(p.id) === ref)?.at ?? [0, 0]);
      const from = datum ?? 'origin';
      for (const p of [c.center, c.start, c.end].filter((p): p is string => Boolean(p) && String(p) !== from).map(String)) {
        // How far a flat line rises tells its slope better than how far it goes.
        for (const way of flat ? [1, 0] : [0, 1]) await measure([from, p], Math.abs(at(p)[way] - at(from)[way]), { orientation: way ? 'vertical' : 'horizontal' });
      }
    }

  if (dofOf(detail())) {
    const ask = { dimensions, ...(datum ? { datum } : {}) };
    // Lines that are a little off are pulled straight. Where that would break something, such as an offset, they stay as drawn.
    await run('sketch.auto_constrain', ask).catch(() => run('sketch.auto_constrain', { ...ask, angle_tolerance: 0.001 }));
    const { curves = [], constraints = [] } = detail();
    const slots = slotsOf(detail());
    const joins = (k: Constraint) => {
      const [a, b] = [k.a, k.b].map((i) => curves[Number(i)]);
      return slots.some((s) => (s.sides.includes(a) && s.caps.includes(b)) || (s.sides.includes(b) && s.caps.includes(a)));
    };
    const extra = (constraints as Constraint[]).filter((k) => k.type === 'tangent' && !before.has(String(k.id)) && joins(k)).map((k) => k.id);
    if (extra.length) await run('sketch.delete', { entities: extra });
  }

  const added = ((detail().constraints || []) as Constraint[]).filter((k) => !before.has(String(k.id)));
  const left = dofOf(detail());
  if (!added.length) return left ? 'No constraints could be added.' : 'The sketch is already fully defined.';
  const sizes = added.filter((k) => k.param != null).length;
  const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : []);
  return `Added ${[...count(added.length - sizes, 'constraint'), ...count(sizes, 'dimension')].join(' and ')}.${left ? ' The sketch is not fully defined yet.' : ''}`;
}
