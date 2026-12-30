import * as THREE from 'three';
import { isEmpty } from '../mesh';
import { api } from '../api';
import type { AppState, SelectionItem, Vec3 } from '../types';
import { bodyModel, findEdge, findFace } from './bodyModel';
import { toThree } from './rig';
import { Basis, curvePoints, fmt, frameNormal, sketchFrame } from './sketchGeom';
import { planeFrame } from '../features/common';
import { drawnSize } from '../features/simple';

export interface Reading {
  label: string;
  /** mm, mm² or mm³ by `power`, or degrees. */
  value: number;
  power: 0 | 1 | 2 | 3;
  /** The same along the axes. */
  xyz?: Vec3;
}

export const LENGTHS: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export const show = (r: { value: number; power: number }, unit: string, angle: 'deg' | 'rad' = 'deg') =>
  r.power === 0
    ? angle === 'deg'
      ? `${fmt(r.value)}°`
      : `${fmt((r.value * Math.PI) / 180, 5)} rad`
    : `${fmt(r.value / LENGTHS[unit] ** r.power, unit === 'mm' ? 3 : 5)} ${unit}${['', '', '²', '³'][r.power]}`;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(...a);
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/** A point, an endless line or an endless plane, for what the engine does not measure. */
type Simple = { t: 'point'; p: Vec3 } | { t: 'line'; p: Vec3; d: Vec3 } | { t: 'plane'; p: Vec3; n: Vec3 };
function simple(s: SelectionItem, state: AppState): Simple | null {
  if (s.kind === 'plane') {
    const f = planeFrame({ state, bodies: state.bodies, editing: false }, s);
    return f && { t: 'plane', p: f.origin, n: frameNormal(f) };
  }
  if (s.kind === 'origin') return { t: 'point', p: [0, 0, 0] };
  if ((s.kind === 'vertex' || s.kind === 'sketchPoint') && s.point) return { t: 'point', p: s.point };
  if (s.kind === 'face' && s.surfaceType === 'plane' && s.normal && s.point) return { t: 'plane', p: s.point, n: s.normal };
  const line = s.ends?.[0] ?? s.axis?.origin;
  const dir = s.dir ?? s.axis?.dir;
  return line && dir ? { t: 'line', p: line, d: dir } : null;
}

/** Shown as 0°. Closer than this an angle cannot be told from rounding anyway. */
const PARALLEL = 5e-4;

function between(a: Simple, b: Simple): Reading[] {
  const order = { point: 0, line: 1, plane: 2 };
  if (order[a.t] > order[b.t]) [a, b] = [b, a];
  const v = sub(b.p, a.p);
  const gap = (label: string, d: Vec3): Reading => ({ label, value: len(d), power: 1, xyz: d.map(Math.abs) as Vec3 });
  const turn = (u: Vec3, w: Vec3) => (Math.acos(Math.min(1, Math.abs(dot(u, w)) / (len(u) * len(w)))) * 180) / Math.PI;
  if (b.t === 'point') return [gap('Distance', v)];
  if (a.t === 'point') {
    const off = b.t === 'line' ? sub(v, scale(b.d, dot(v, b.d))) : scale(b.n, dot(v, b.n));
    return [gap('Min distance', off)];
  }
  if (a.t === 'line' && b.t === 'line') {
    const angle = turn(a.d, b.d);
    if (angle < PARALLEL) return [gap('Parallel distance', sub(v, scale(a.d, dot(v, a.d))))];
    return [{ label: 'Angle', value: angle, power: 0 }];
  }
  const n = (b as { n: Vec3 }).n;
  const angle = a.t === 'line' ? 90 - turn(a.d, n) : turn((a as { n: Vec3 }).n, n);
  if (angle < PARALLEL) return [gap('Parallel distance', scale(n, dot(v, n)))];
  return [{ label: 'Angle', value: angle, power: 0 }];
}

const curveLength = (pts: THREE.Vector3[]) => pts.slice(1).reduce((n, p, i) => n + p.distanceTo(pts[i]), 0);
/** The chords cut the bends short; how much shorter every second point makes them tells the rest. */
const bentLength = (pts: THREE.Vector3[]) => {
  const all = curveLength(pts);
  return pts.length < 5 || pts.length % 2 === 0 ? all : (4 * all - curveLength(pts.filter((_, i) => i % 2 === 0))) / 3;
};

/** Everything there is to say about what is selected, in the order Onshape lists it. */
export async function readings(items: SelectionItem[], state: AppState): Promise<Reading[]> {
  const models = state.bodies.filter((b) => !isEmpty(b)).map(bodyModel);
  const exact = (s: SelectionItem) => {
    if (s.kind === 'face') {
      const f = findFace(models, s);
      return f && { type: 'face', body: s.body, index: f.face };
    }
    if (s.kind !== 'edge') return null;
    const e = findEdge(models, s);
    return e && { type: 'edge', body: s.body, index: e.e.info.index };
  };
  const refs = items.map(exact);
  const ask = (list: unknown[]) => api.ask<Record<string, any>>('inspect.measure', { items: list });
  const out: Reading[] = [];

  if (items.length === 2) {
    const [a, b] = items.map((s) => simple(s, state));
    if (refs[0] && refs[1]) {
      const m = await ask(refs);
      const apart = (label: string, d: number | undefined, from?: Vec3, to?: Vec3) => {
        if (d != null) out.push({ label, value: d, power: 1, ...(from && to ? { xyz: sub(to, from).map(Math.abs) as Vec3 } : {}) });
      };
      const min = m.min?.distance_mm ?? m.min;
      const max = m.max?.distance_mm ?? m.max;
      const straight = a && b ? between(a, b) : [];
      out.push(...straight.filter((r) => r.power === 0 || r.label === 'Parallel distance'));
      apart('Center distance', typeof m.center_distance === 'object' ? m.center_distance?.distance_mm : m.center_distance);
      apart('Min distance', min, m.min?.from ?? m.from, m.min?.to ?? m.to);
      apart('Max distance', max, m.max?.from ?? m.max_from, m.max?.to ?? m.max_to);
      if (!straight.length && m.angle_deg != null) out.push({ label: 'Angle', value: m.angle_deg, power: 0 });
    } else if (a && b) out.push(...between(a, b));
  }

  let [area, length, volume] = [0, 0, 0];
  for (const [i, s] of items.entries()) {
    const alone = items.length === 1;
    const ref = refs[i];
    if (ref) {
      const m = await ask([ref]);
      const one = m.items?.[0] ?? m;
      const d = one.diameter_mm ?? one.diameter;
      if (alone && d) out.push({ label: 'Diameter', value: d, power: 1 }, { label: 'Radius', value: d / 2, power: 1 });
      const c = one.center_mm ?? one.center;
      if (alone && c && s.kind === 'edge') out.push({ label: 'Center', value: 0, power: 1, xyz: c });
      area += (one.area_mm2 ?? 0) + (s.kind === 'face' ? drawnSize(state, s.body!)?.of(ref.index) ?? 0 : 0);
      if (s.kind === 'edge') length += one.length_mm ?? 0;
      if (alone && one.perimeter_mm) out.push({ label: 'Perimeter', value: one.perimeter_mm, power: 1 });
    } else if (s.kind === 'body') {
      const b = state.bodies.find((x) => x.name === s.body);
      const more = b && drawnSize(state, b.name);
      volume += (b?.volumeMm3 ?? 0) + (more?.volume ?? 0);
      area += (b?.areaMm2 ?? 0) + (more?.area ?? 0);
    } else if (s.kind === 'sketchCurve') {
      const detail = state.activeSketch === s.sketch ? state.activeSketchDetail : state.sketches.find((x) => Number(x.id) === s.sketch)?.detail;
      const c = detail?.curves?.find((x) => String(x.id) === s.ref);
      const frame = sketchFrame(detail);
      const wire = detail?.wires?.find((w) => w.id === s.ref);
      if (alone && c?.radius && (c.type === 'circle' || c.type === 'arc')) out.push({ label: 'Diameter', value: c.radius * 2, power: 1 }, { label: 'Radius', value: c.radius, power: 1 });
      if (c?.type === 'circle' && c.radius) length += 2 * Math.PI * c.radius;
      else if (c?.type === 'arc' && c.radius && c.start_at && c.end_at && c.center_at) {
        const at = (p: [number, number]) => Math.atan2(p[1] - c.center_at![1], p[0] - c.center_at![0]);
        const sweep = at(c.end_at) - at(c.start_at);
        length += c.radius * (sweep <= 0 ? sweep + 2 * Math.PI : sweep);
      } else if (c && frame) length += bentLength(curvePoints(c).map((p) => new Basis(frame).to3(p)));
      else if (wire) length += curveLength((wire.pts || [wire.start, wire.end]).map(toThree));
    } else if (alone && (s.kind === 'vertex' || s.kind === 'sketchPoint' || s.kind === 'origin')) out.push({ label: 'Position', value: 0, power: 1, xyz: s.point ?? [0, 0, 0] });
  }
  const many = items.length > 1 ? 'Total ' : '';
  const cap = (t: string) => (many ? many + t.toLowerCase() : t);
  if (volume) out.push({ label: cap('Volume'), value: volume, power: 3 });
  if (area) out.push({ label: cap('Area'), value: area, power: 2 });
  if (length) out.push({ label: cap('Length'), value: length, power: 1 });
  return out;
}
