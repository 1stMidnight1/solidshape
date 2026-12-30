import { api } from '../api';
import { copiesIn, drawnSize, dress } from '../features/simple';
import { corners } from '../mesh';
import type { AppState, BodySnapshot, Vec3 } from '../types';
import { bodyModel } from './bodyModel';

type Inertia = [Vec3, Vec3, Vec3];
export interface MassReading {
  mass: number;
  volume: number;
  area: number;
  center: Vec3 | null;
  inertia: Inertia | null;
  missing: string[];
  /** Some of it comes from the triangles on screen. */
  rough: false | 'faces' | 'simplified';
}

/** With more faces than this, the engine can take minutes for the exact volume of a part. The same limit as in server/src/studio/shapes.mjs. */
export const MANY_FACES = 500;

/** With the copies of simplified patterns. */
function* drawnTriangles(state: AppState, b: BodySnapshot): Generator<[Vec3, Vec3, Vec3]> {
  const p = bodyModel(dress([b], copiesIn(state.timeline))[0]).geometry.getAttribute('position').array;
  const at = (i: number): Vec3 => [p[i], -p[i + 2], p[i + 1]];
  for (let i = 0; i < p.length; i += 9) yield [at(i), at(i + 3), at(i + 6)];
}
function middleOf(list: Iterable<[Vec3, Vec3, Vec3]>): Vec3 | null {
  const sum = [0, 0, 0];
  let six = 0;
  for (const [p, q, r] of list) {
    const v = p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
    six += v;
    for (let k = 0; k < 3; k++) sum[k] += v * (p[k] + q[k] + r[k]);
  }
  return six ? (sum.map((x) => x / (4 * six)) as Vec3) : null;
}
/** Parts weighed by their triangles. */
async function estimate(state: AppState, large: BodySnapshot[]): Promise<Array<Record<string, any>>> {
  const [looks, all, bom] = await Promise.all([
    api.ask<Record<string, any>>('appearance.list', {}),
    api.ask<{ materials: Array<{ name: string; density_g_cm3: number }> }>('material.list', {}),
    api.ask<{ rows: Array<{ material?: string }> }>('assembly.bom', { mass: false }).catch(() => ({ rows: [] })),
  ]);
  const known = new Map(((looks.in_design || []) as Array<{ name: string; material_bodies?: string[] }>).flatMap((d) => (d.material_bodies || []).map((n) => [n, d.name] as const)));
  // The engine names the parts of the materials it came with; of the others only that they are in use.
  const others = [...new Set(bom.rows.flatMap((r) => (r.material || '').split('; ')))].filter((m) => m && ![...known.values()].includes(m));
  return large.map((b) => {
    const material = known.get(b.name) ?? (others.length === 1 ? others[0] : undefined);
    const density = all.materials.find((m) => m.name === material)?.density_g_cm3;
    const more = drawnSize(state, b.name);
    const volume = b.volumeMm3 == null ? null : b.volumeMm3 + (more?.volume ?? 0);
    const own = state.props[b.name]?.mass;
    const mass = own != null ? own * 1000 : density != null && volume != null ? (volume * density) / 1000 : null;
    return { name: b.name, volume_mm3: volume, area_mm2: (b.areaMm2 ?? 0) + (more?.area ?? 0), mass_g: mass, center_of_mass: b.volumeMm3 != null ? middleOf(more ? drawnTriangles(state, b) : corners(b)) : null };
  });
}

/** Adds up parts, each from its own numbers, so any set of them can be weighed. */
export async function weigh(state: AppState, names: string[], exact: boolean): Promise<MassReading> {
  const drawn = new Set(names.filter((n) => drawnSize(state, n)));
  const large = exact ? [] : state.bodies.filter((b) => names.includes(b.name) && (b.faces.length > MANY_FACES || drawn.has(b.name)));
  const small = names.filter((n) => !large.some((b) => b.name === n));
  const [m, more] = await Promise.all([small.length ? api.ask<Record<string, any>>('inspect.measure', { bodies: small }, { whole: drawn.size > 0 && exact }) : null, large.length ? estimate(state, large) : []]);
  const list = [...((m?.bodies || []) as Array<Record<string, any>>), ...more];
  const solid = list.filter((b) => b.mass_g != null && b.center_of_mass);
  const mass = solid.reduce((n, b) => n + b.mass_g, 0);
  const center = mass ? ([0, 1, 2].map((k) => solid.reduce((n, b) => n + b.mass_g * b.center_of_mass[k], 0) / mass) as Vec3) : null;
  return {
    mass,
    volume: list.reduce((n, b) => n + (b.volume_mm3 ?? 0), 0),
    area: list.reduce((n, b) => n + (b.area_mm2 ?? 0), 0),
    center,
    inertia: null,
    missing: list.filter((b) => b.volume_mm3 != null && b.mass_g == null).map((b) => b.name ?? b.body),
    rough: !large.length ? false : large.some((b) => drawn.has(b.name)) ? 'simplified' : 'faces',
  };
}
