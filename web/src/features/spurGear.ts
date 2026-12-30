/** Spur gear, one of the experimental features. `gear.ts` works out the teeth. */
import type { SelectionItem, Vec3 } from '../types';
import { frameNormal, sketchFrame } from '../viewer/sketchGeom';
import { OP_TABS, PLANAR, amount, approx, bodyNames, detailOf, nextPart, opOf, operation, scope, type Build, type Ctx, type FeatureDef, type Field, type Sels, type Step, type Values } from './common';
import { bore, boreReach, dxf, gear, type Gear } from './gear';
import { flat } from './more';
import { add, cross, dot, sub, unit } from './shape';

/** The ways to say how large the teeth are, and what each makes of a module in mm. The pitch diameter does it too, with the number of teeth. */
const SIZES: Record<string, { label: string; unit: 'mm' | ''; swap: (x: number) => number }> = {
  module: { label: 'Module', unit: 'mm', swap: (x) => x },
  diametral: { label: 'Diametral pitch', unit: '', swap: (x) => 25.4 / x },
  circular: { label: 'Circular pitch', unit: 'mm', swap: (x) => x * Math.PI },
};
const FILLETS: Record<string, number> = { none: 0, quarter: 1 / 4, third: 1 / 3, full: Infinity };
const RAD = Math.PI / 180;

const teethOf = (v: Values, c: Ctx) => Number(amount(v.teeth, c).toFixed(9));
/** `by` is the size that was typed last; the others follow from it. */
function moduleOf(v: Values, c: Ctx): number {
  const x = approx(v[v.by], c);
  return v.by === 'pitch' ? x / teethOf(v, c) : v.by === 'circular' ? x / Math.PI : SIZES[v.by].swap(x);
}
/** A size that follows from another, as its box shows it. */
function shown(x: number, unit: string, c: Ctx): string {
  if (!Number.isFinite(x)) return '';
  const inches = unit === 'mm' && c.state.doc.units === 'in';
  return `${Number((inches ? x / 25.4 : x).toFixed(unit && !inches ? 3 : 4))}${unit && ` ${inches ? 'in' : unit}`}`;
}

function gearOf(v: Values, c: Ctx): Gear | string {
  const more = (key: string) => (v.offsets ? approx(v[key], c) : 0);
  return gear({
    teeth: teethOf(v, c),
    module: moduleOf(v, c),
    pressure: approx(v.pressure, c) * RAD,
    dedendum: v.offsets ? Number(v.dedendum) : 1.25,
    fillet: FILLETS[v.fillet],
    backlash: more('backlash'),
    root: more('root'),
    tip: more('tip'),
    turn: more('clocking') * RAD,
  });
}

/** Where the gear stands: its center, a direction in its plane, and its axis. */
function placeOf(s: Sels, c: Ctx): { origin: Vec3; x: Vec3; axis: Vec3 } | null {
  const [at, on] = [s.center?.[0], s.on?.[0]];
  const plane = on && flat(c, on);
  if (on && !plane) return null;
  const axis = unit(plane ? plane.normal : at ? axisOf(at, c) : [0, 0, 1]);
  let origin = at ? at.axis?.origin ?? at.point : plane?.origin ?? ([0, 0, 0] as Vec3);
  if (!origin) return null;
  if (plane) origin = add(origin, axis, dot(sub(plane.origin, origin), axis));
  const way: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return { origin, x: unit(add(way, axis, -dot(way, axis))), axis };
}
/** Without a plane of its own the gear lies in that of the sketch or circle its center is taken from. */
function axisOf(at: SelectionItem, c: Ctx): Vec3 {
  const frame = at.kind === 'sketchPoint' && !at.space ? sketchFrame(detailOf(c, at.sketch)) : null;
  return frame ? frameNormal(frame) : at.axis?.dir ?? [0, 0, 1];
}

export const SPUR_GEAR: FeatureDef = {
  title: 'Spur gear',
  icon: 'spurGear',
  defaults: {
    op: 'new', teeth: '25', size: 'module', by: 'module', module: '1 mm', diametral: null, circular: null, pitch: null, pressure: '20 deg', fillet: 'third',
    chamfer: false, chType: 'equal', chDist: '0.25 mm', chAngle: '45 deg', chFlip: false,
    bore: false, boreDia: '10 mm', key: false, keyWidth: '3 mm', keyDepth: '1.4 mm',
    offsets: false, backlash: '0 mm', dedendum: '1.25', root: '0 mm', tip: '0 mm', clocking: '0 deg',
    helical: false, helix: '15 deg', right: true, double: false,
    depth: '10 mm', flip: false, symmetric: false, mergeAll: false,
  },
  adapt: (v, _s, c, touched) => {
    if (c.state.doc.units === 'in' && !c.editing && !touched.size) return { size: 'diametral', by: 'diametral', module: null, diametral: '24' };
    const by = [...Object.keys(SIZES), 'pitch'].find((k) => k !== v.by && v[k] != null);
    return by ? { by, [v.by]: null } : {};
  },
  fields: (v, _s, c) => {
    const m = moduleOf(v, c);
    const kind = SIZES[v.size];
    return [
      OP_TABS,
      { t: 'num', key: 'teeth', label: 'Number of teeth', unit: '' },
      { t: 'select', key: 'size', options: Object.entries(SIZES).map(([id, x]) => ({ id, label: x.label })) },
      { t: 'num', key: v.size, label: kind.label, unit: kind.unit, preset: shown(kind.swap(m), kind.unit, c) },
      { t: 'num', key: 'pitch', label: 'Pitch circle diameter', unit: 'mm', preset: shown(m * teethOf(v, c), 'mm', c) },
      { t: 'num', key: 'pressure', label: 'Pressure angle', unit: 'deg' },
      { t: 'select', key: 'fillet', label: 'Root fillet', right: true, options: [{ id: 'none', label: 'None' }, { id: 'quarter', label: '1/4 × module' }, { id: 'third', label: '1/3 × module' }, { id: 'full', label: 'Full' }] },
      {
        t: 'check', key: 'chamfer', label: 'Chamfer', expand: true,
        kids: [
          { t: 'select', key: 'chType', options: [{ id: 'equal', label: 'Equal distance' }, { id: 'angle', label: 'Distance and angle' }] },
          { t: 'num', key: 'chDist', label: 'Distance', unit: 'mm', flip: v.chType === 'angle' ? 'chFlip' : undefined },
          ...(v.chType === 'angle' ? [{ t: 'num', key: 'chAngle', label: 'Angle', unit: 'deg' } as Field] : []),
        ],
      },
      {
        t: 'check', key: 'bore', label: 'Center bore', expand: true,
        kids: [
          { t: 'num', key: 'boreDia', label: 'Bore diameter', unit: 'mm' },
          { t: 'check', key: 'key', label: 'Keyway', kids: [{ t: 'num', key: 'keyWidth', label: 'Keyway width', unit: 'mm' }, { t: 'num', key: 'keyDepth', label: 'Keyway depth', unit: 'mm' }] },
        ],
      },
      {
        t: 'check', key: 'offsets', label: 'Profile offsets', expand: true,
        kids: [
          { t: 'num', key: 'backlash', label: 'Backlash', unit: 'mm' },
          { t: 'select', key: 'dedendum', label: 'Dedendum', right: true, options: ['1.157', '1.2', '1.25'].map((id) => ({ id, label: `${id} × module` })) },
          { t: 'num', key: 'root', label: 'Root diameter offset', unit: 'mm' },
          { t: 'num', key: 'tip', label: 'Tip diameter offset', unit: 'mm' },
          { t: 'num', key: 'clocking', label: 'Clocking angle', unit: 'deg' },
        ],
      },
      {
        t: 'check', key: 'helical', label: 'Helical', expand: true,
        kids: [{ t: 'num', key: 'helix', label: 'Helix angle', unit: 'deg' }, { t: 'check', key: 'right', label: 'Right-handed' }, { t: 'check', key: 'double', label: 'Double helix' }],
      },
      { t: 'box', key: 'center', label: 'Center point', accept: { kinds: ['sketchPoint', 'vertex', 'origin', 'edge'], round: true }, max: 1, optional: true },
      { t: 'box', key: 'on', label: 'Plane or face', accept: PLANAR, max: 1, optional: true },
      { t: 'num', key: 'depth', label: 'Depth', unit: 'mm', flip: v.symmetric ? undefined : 'flip' },
      { t: 'check', key: 'symmetric', label: 'Symmetric' },
      ...scope(v),
    ];
  },
  build: (v, s, c) => {
    const g = gearOf(v, c);
    if (typeof g === 'string') return g;
    const depth = approx(v.depth, c);
    if (!(depth > 0)) return 'Depth must be more than 0.';
    const place = placeOf(s, c);
    if (!place) return null;
    const { origin, x, axis } = place;

    const key = v.key ? { width: approx(v.keyWidth, c), depth: approx(v.keyDepth, c) } : undefined;
    const hole = v.bore ? bore(approx(v.boreDia, c), key) : [];
    if (typeof hole === 'string') return hole;
    if (v.bore && 2 * boreReach(approx(v.boreDia, c), key) >= g.root) return 'The bore reaches the teeth. Use a smaller bore, or more or larger teeth.';

    const flip = v.flip && !v.symmetric;
    const way = add([0, 0, 0], axis, flip ? -1 : 1);
    const start = v.symmetric ? add(origin, axis, -depth / 2) : origin;
    const twist = v.helical ? (Math.tan(approx(v.helix, c) * RAD) * depth * (v.double ? 0.5 : 1)) / (g.pitch / 2) / RAD : 0;
    if (v.helical && Math.abs(approx(v.helix, c)) > 60) return 'The helix angle must be from -60 to 60 degrees.';
    if (Math.abs(twist) > 1440) return 'The teeth wind round more than four times. Use a smaller helix angle or depth.';

    const show: Pick<Build, 'arrow' | 'drag' | 'flip' | 'consumes'> = { arrow: { origin: add(start, way, depth), dir: way }, drag: 'depth', flip: 'flip', consumes: [] };
    const outline = (from: Vec3): Step => ({ command: 'sketch.create', params: { plane: { origin: from, x_dir: x, y_dir: cross(axis, x) } }, draw: [{ command: 'sketch.insert_dxf', params: { text: dxf([...g.outline, ...hole]) } }] });
    if (!twist && !v.chamfer)
      return { before: [outline(origin)], command: 'solid.extrude', params: { sketch: '@0', distance: v.depth, direction: v.symmetric ? 'symmetric' : flip ? 'negative' : 'positive', ...operation(v, s, c) }, op: opOf(v), ...show };

    // Otherwise the gear is made as a part of its own first.
    const steps: Step[] = [outline(start)];
    const made = { operation: 'new_body', ...(c.editing ? {} : { body_name: nextPart(c) }) };
    let body = '@1!';
    if (twist) {
      const half = v.double ? depth / 2 : depth;
      steps.push(
        { command: 'sketch.create3d', params: {}, draw: [{ command: 'sketch.line3d', params: { points: [start, add(start, way, half)] } }] },
        { command: 'solid.sweep', params: { sketch: '@0', path_sketch: '@1', path: ['@1*'], twist: v.right ? twist : -twist, ...made } }
      );
      body = '@2!';
      if (v.double) steps.push({ command: 'solid.mirror', params: { bodies: [body], plane: { origin: add(start, way, half), normal: axis }, combine: true } });
    } else steps.push({ command: 'solid.extrude', params: { sketch: '@0', distance: depth, direction: flip ? 'negative' : 'positive', ...made } });
    if (v.chamfer) {
      const rings = chamferOf(v, c, g, depth);
      if (typeof rings === 'string') return rings;
      steps.push(
        { command: 'sketch.create', params: { plane: { origin: start, x_dir: x, y_dir: way } }, draw: rings.map((points) => ({ command: 'sketch.line', params: { points } })) },
        { command: 'solid.revolve', params: { sketch: `@${steps.length}`, axis: { origin: start, dir: axis }, operation: 'cut', targets: [body] } }
      );
    }
    if (v.op !== 'new') {
      const targets = v.mergeAll ? c.bodies.filter((b) => b.volumeMm3 != null).map((b) => b.name) : bodyNames(s.scope);
      if (!targets.length) return 'Select the parts to merge with.';
      if (v.op === 'add') steps.push({ command: 'solid.combine', params: { target: targets[0], tools: [body, ...targets.slice(1)], operation: 'join' } });
      else for (const [i, target] of targets.entries()) steps.push({ command: 'solid.combine', params: { target, tools: [body], operation: v.op === 'remove' ? 'cut' : 'intersect', keep_tools: i < targets.length - 1 } });
    }
    return { ...steps.pop()!, before: steps, op: 'modify', ...show };
  },
};

/** What is turned off the corners of the teeth at both ends: triangles beside the axis, a little larger than the corner itself. */
function chamferOf(v: Values, c: Ctx, g: Gear, depth: number): Array<Array<[number, number]>> | string {
  const one = approx(v.chDist, c);
  const angle = v.chType === 'angle' ? approx(v.chAngle, c) : 45;
  if (!(one > 0)) return 'The chamfer distance must be more than 0.';
  if (!(angle > 0 && angle < 90)) return 'The chamfer angle must be between 0 and 90 degrees.';
  const two = one * Math.tan(angle * RAD);
  // The distance runs across the end of the gear, the angle starts from there; flipped it runs along the teeth.
  const [inward, along] = v.chType === 'angle' && v.chFlip ? [two, one] : [one, two];
  const r = g.tip / 2;
  if (2 * along >= depth) return 'The chamfers of both ends meet. Use a smaller distance.';
  if (1.5 * inward >= r) return 'The chamfer is larger than the gear.';
  return [[0, 1], [depth, -1]].map(([h, k]) => {
    const [low, high, out] = [h - (k * along) / 2, h + 1.5 * k * along, r + inward / 2];
    return [[r - 1.5 * inward, low], [out, low], [out, high], [r - 1.5 * inward, low]];
  });
}
