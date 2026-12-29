import type { AppState, BodySnapshot, Vec3 } from '../types';
import { eachPoint } from '../mesh';
import { splitTopLevel } from '../viewer/bodyModel';
import { profileName } from './metal';
import { dot, size, sub, unit } from './shape';

export interface CutRow {
  item: number;
  parts: string[];
  description: string;
  /** In mm; null where there is none, as for a gusset. */
  length: number | null;
  /** How far the ends lean from a square cut, in degrees. */
  angles: [number, number] | null;
}

/** How long a member is before its ends are cut, and how they are cut. */
function measured(b: BodySnapshot): Pick<CutRow, 'length' | 'angles'> {
  const flats = b.faces.filter((f) => f.plane_normal && f.area);
  // A member along several lines has its faces numbered through; its section is what its ends show.
  if (b.faces.some((f) => /^F\d+:face:/.test(f.name))) {
    const section = Math.min(...flats.map((f) => f.area!));
    return { length: b.volumeMm3 && Number.isFinite(section) ? b.volumeMm3 / section : null, angles: null };
  }
  const largest = [...b.faces].sort((p, q) => (q.area ?? 0) - (p.area ?? 0))[0];
  const rim = b.edges.filter((e) => e.start && e.end && splitTopLevel(e.name).includes(largest?.name) && Math.abs(size(sub(e.end, e.start)) - (e.length ?? 0)) < 1e-6).sort((p, q) => q.length! - p.length!)[0];
  const axis = largest?.cylinder ? unit(largest.cylinder.axis) : rim && unit(sub(rim.end!, rim.start!));
  if (!axis) return { length: null, angles: null };
  let [low, high] = [Infinity, -Infinity];
  eachPoint(b, (p) => {
    const k = dot(p, axis);
    [low, high] = [Math.min(low, k), Math.max(high, k)];
  });
  const mid = (low + high) / 2;
  // The largest cut at each end counts; small ones are notches.
  const lean = (far: boolean) => {
    const cut = flats.filter((f) => Math.abs(dot(unit(f.plane_normal as Vec3), axis)) > 0.02 && f.centroid && dot(f.centroid, axis) > mid === far).sort((p, q) => q.area! - p.area!)[0];
    return cut ? (Math.acos(Math.min(1, Math.abs(dot(unit(cut.plane_normal as Vec3), axis)))) * 180) / Math.PI : 0;
  };
  return { length: high - low, angles: [lean(false), lean(true)].sort((p, q) => p - q) as [number, number] };
}

/** The members of the frames, alike ones in one row, then gussets and end caps. */
export function cutList(state: AppState): CutRow[] {
  const made = new Map(state.timeline.map((t) => [t.id, t.ui]));
  const rows = new Map<string, CutRow>();
  for (const b of state.bodies) {
    const own = [...new Set(b.faces.flatMap((f) => [...f.name.matchAll(/F(\d+)/g)].map((m) => Number(m[1]))))].map((id) => made.get(id));
    const frame = own.find((u) => u?.kind === 'frame');
    const extra = own.find((u) => u?.kind === 'gusset' || u?.kind === 'endCap');
    if (!frame && !extra) continue;
    const row = frame ? { description: profileName(frame.values), ...measured(b) } : { description: extra!.kind === 'gusset' ? 'Gusset' : 'End cap', length: null, angles: null };
    const r = (n: number) => n.toFixed(2);
    const key = [row.description, row.length == null ? r(b.volumeMm3 ?? 0) : r(row.length), ...(row.angles ?? []).map(r)].join('|');
    const same = rows.get(key);
    if (same) same.parts.push(b.name);
    else rows.set(key, { item: 0, parts: [b.name], ...row });
  }
  return [...rows.values()].sort((p, q) => Number(p.length == null) - Number(q.length == null) || p.description.localeCompare(q.description) || (q.length ?? 0) - (p.length ?? 0)).map((row, i) => ({ ...row, item: i + 1 }));
}
