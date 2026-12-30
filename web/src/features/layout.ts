/** Auto layout: copies of flat parts, laid down beside the model on sheets of stock. The nesting itself is in nest.ts. */
import type { BodySnapshot, Vec3 } from '../types';
import { eachPoint } from '../mesh';
import { LENGTHS, show } from '../viewer/measure';
import { amount, approx, type Ctx, type FeatureDef, type Field, type Step } from './common';
import { layFlat, matrixOf, nest, thicknessOf, type Flat, type Place } from './nest';
import { bodyOf, isSurface } from './shape';

/** Each copy is a step of its own for the engine. */
const MOST = 200;
const TURNS: Record<string, number> = { none: 1, half: 2, quarter: 4, eighth: 8 };

const thickness = new WeakMap<BodySnapshot, number | null>();
function thick(b: BodySnapshot): number | null {
  if (!thickness.has(b)) thickness.set(b, thicknessOf(b));
  return thickness.get(b)!;
}
const flats = new WeakMap<BodySnapshot, Map<string, ReturnType<typeof layFlat>>>();
/** What was found out about a part is kept as long as it stays the same. */
function flatOf(b: BodySnapshot, t: number, any: boolean, down?: Vec3) {
  const own = flats.get(b) ?? new Map();
  flats.set(b, own);
  const key = JSON.stringify([t, any, down]);
  if (!own.has(key)) own.set(key, layFlat(b, t, { any, down }));
  return own.get(key) as ReturnType<typeof layFlat>;
}
/** The solid parts, without the copies that other layouts made. */
function stock(c: Ctx): BodySnapshot[] {
  const own = new Set(c.state.timeline.filter((t) => t.ui?.kind === 'autoLayout').map((t) => t.id));
  const made = new Set(c.state.timeline.filter((t) => own.has(t.id) || own.has(t.partOf!)).map((t) => t.id));
  return c.bodies.filter((b) => !isSurface(b) && !b.faces.some((f) => [...String(f.name).matchAll(/F(\d+)/g)].some((m) => made.has(Number(m[1])))));
}

const ids = new WeakMap<Flat, number>();
let count = 0;
const idOf = (f: Flat) => ids.get(f) ?? (ids.set(f, ++count), count);
/** The dialog asks again with every change, also when the places stay the same. */
let last: { key: string; places: Place[] | number } | null = null;

export const autoLayout: FeatureDef = {
  title: 'Auto layout',
  icon: 'autoLayout',
  defaults: { thickness: '5 mm', quantity: '1', width: '1000 mm', length: '2000 mm', gap: '5 mm', edge: '10 mm', turn: 'quarter', showSheets: true },
  /** The thickness is that of the first part picked, or the one most parts have, also later (`auto`), until one is typed. */
  adapt: (v, s, c, touched) => {
    if (touched.has('thickness') || (c.editing && !v.auto)) return { auto: false };
    const first = bodyOf(c, s.parts?.[0]?.body);
    const found = new Map<number, number>();
    for (const b of first ? [first] : stock(c)) {
      const t = thick(b);
      if (t) found.set(Number(t.toFixed(3)), (found.get(Number(t.toFixed(3))) ?? 0) + 1);
    }
    const [most] = [...found].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const unit = c.state.doc.units in LENGTHS ? c.state.doc.units : 'mm';
    return most ? { auto: true, thickness: `${Number((most[0] / LENGTHS[unit]).toFixed(5))} ${unit}` } : {};
  },
  fields: (_v, s) => [
    { t: 'num', key: 'thickness', label: 'Material thickness', unit: 'mm' },
    { t: 'box', key: 'parts', label: s.parts?.length ? 'Parts' : 'Parts (all of this thickness)', accept: { kinds: ['body'] }, optional: true, counts: true },
    ...(s.parts?.length ? [] : [{ t: 'num', key: 'quantity', label: 'Quantity', unit: '' } as Field]),
    { t: 'num', key: 'width', label: 'Sheet width', unit: 'mm' },
    { t: 'num', key: 'length', label: 'Sheet length', unit: 'mm' },
    { t: 'num', key: 'gap', label: 'Spacing', unit: 'mm' },
    { t: 'num', key: 'edge', label: 'Edge margin', unit: 'mm' },
    { t: 'select', key: 'turn', label: 'Rotation', right: true, options: [{ id: 'none', label: 'None' }, { id: 'half', label: '180°' }, { id: 'quarter', label: '90°' }, { id: 'eighth', label: '45°' }] },
    { t: 'box', key: 'down', label: 'Faces to lay down', accept: { kinds: ['face'], planar: true }, optional: true },
    { t: 'check', key: 'showSheets', label: 'Show sheets' },
  ],
  build: (v, s, c) => {
    const [t, width, length, gap, edge] = [v.thickness, v.width, v.length, v.gap, v.edge].map((x) => approx(x, c));
    const mm = (value: number) => show({ value, power: 1 }, c.state.doc.units in LENGTHS ? c.state.doc.units : 'mm');
    if (!(t > 0)) return 'Material thickness must be more than 0.';
    if (gap < 0 || edge < 0) return 'Spacing and edge margin cannot be negative.';
    if (!(width > 2 * edge && length > 2 * edge)) return 'The sheet must be larger than its edge margins.';
    // Which edges are curved, and which parts are copies, is known a moment later.
    if (c.bodies.some((b) => b.rough)) return null;
    const picks = s.parts ?? [];
    const items: Array<{ body: string; flat: Flat; segs: Flat['segs']; count: number }> = [];
    for (const { body: b, times } of picks.length ? picks.map((p) => ({ body: bodyOf(c, p.body), times: p.count ?? '1' })) : stock(c).map((body) => ({ body, times: v.quantity }))) {
      if (!b) continue;
      const pick = s.down?.find((f) => f.body === b.name);
      const down = pick && (b.faces.find((f) => f.name === pick.ref)?.plane_normal ?? pick.normal);
      const flat = isSurface(b) ? null : flatOf(b, t, picks.length > 0, down as Vec3 | undefined);
      if (flat === null || typeof flat === 'number') {
        if (picks.length) return flat === null ? `${b.name} is not flat.` : `${b.name} is ${mm(flat)} thick, not ${mm(t)}.`;
        continue;
      }
      const n = Math.round(amount(times, c));
      if (!(n >= 1)) return 'Quantity must be at least 1.';
      items.push({ body: b.name, flat, segs: flat.segs, count: n });
    }
    if (!items.length) return picks.length ? null : `No part is ${mm(t)} thick.`;
    const total = items.reduce((n, x) => n + x.count, 0);
    if (total > MOST) return `That makes ${total} parts. ${MOST} is the most.`;

    const key = JSON.stringify([items.map((x) => [idOf(x.flat), x.count]), width, length, gap, edge, v.turn]);
    if (last?.key !== key) last = { key, places: nest(items, { width, length, gap, edge }, TURNS[v.turn] ?? 4) };
    const { places } = last;
    if (typeof places === 'number') return `${items[places].body} does not fit on the sheet.`;

    // Beside everything there is, at a round number so that small changes to the model leave the sheets where they are.
    let right = -Infinity;
    for (const b of c.bodies) eachPoint(b, (p) => (right = Math.max(right, p[0])));
    const round = c.state.doc.units === 'in' ? 25.4 : 10;
    const from = Math.ceil((right + width / 10) / round) * round;
    const corner = (sheet: number) => from + sheet * 1.1 * width;
    const sheets = Array.from({ length: Math.max(...places.map((p) => p.sheet)) + 1 }, (_, i) => corner(i));
    const moves = places.map((p): Step => ({ command: 'solid.move', params: { bodies: [items[p.item].body], copy: true, matrix: matrixOf(items[p.item].flat, p, corner(p.sheet), 0) } }));
    return {
      ...moves[moves.length - 1],
      before: [
        ...(v.showSheets ? [{ command: 'sketch.create', params: { plane: 'XY' }, draw: sheets.map((x) => ({ command: 'sketch.rectangle.two_point', params: { p0: [x, 0], p1: [x + width, length] } })) }] : []),
        ...moves.slice(0, -1),
      ],
      op: 'modify',
      outline: v.showSheets ? sheets.map((x): Vec3[] => [[x, 0, 0], [x + width, 0, 0], [x + width, length, 0], [x, length, 0], [x, 0, 0]]) : undefined,
      consumes: [],
    };
  },
};
