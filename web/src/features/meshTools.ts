/** What can be done with an imported mesh: making a solid of it, thinning it out, and cutting it into sketches. */
import { frameNormal } from '../viewer/sketchGeom';
import type { BodySnapshot, SelectionItem, Vec3 } from '../types';
import { eachPoint } from '../mesh';
import { amount, approx, type Ctx, type FeatureDef, type Field, PLANAR, planeFrame, planeRef, type Sels } from './common';
import { bodyOf, dot, isSurface } from './shape';

/** The engine converts no mesh with more triangles. */
const MOST = 200000;
const MOST_SECTIONS = 200;
const MESH: Field = { t: 'box', key: 'mesh', label: 'Mesh', accept: { kinds: ['body'] }, max: 1 };
const digits = (n: number) => n.toLocaleString('en-US');
const triangles = (b: BodySnapshot) => b.mesh.faceOf.length;

/** The picked mesh, or why it is none. */
function meshOf(s: Sels, c: Ctx): BodySnapshot | string | null {
  const b = bodyOf(c, s.mesh?.[0]?.body);
  if (!b || b.isMesh) return b ?? null;
  return isSurface(b) ? `${b.name} is a surface, not a mesh.` : `${b.name} is already a solid.`;
}

/* ---------------------------------------------------------------- sections */

/** Where the sections lie along the normal. The first and last stay just inside the mesh, as the engine has them. */
export function levels(lo: number, hi: number, spacing: number): number[] {
  const inside = 1e-3;
  const out: number[] = [];
  for (let z = lo + inside; z < hi - inside && out.length <= MOST_SECTIONS; z += spacing) out.push(z);
  return [...out, hi - inside];
}

/** The outlines of a mesh at some levels, which go up. Ends of a cut are known by the edge of the mesh they lie on. */
export function slices({ mesh: m }: Pick<BodySnapshot, 'mesh'>, origin: Vec3, normal: Vec3, at: number[]): Vec3[][] {
  const n = m.points.length / 3;
  const height = new Float64Array(n);
  for (let i = 0; i < n; i++) height[i] = (m.points[3 * i] - origin[0]) * normal[0] + (m.points[3 * i + 1] - origin[1]) * normal[1] + (m.points[3 * i + 2] - origin[2]) * normal[2];
  const cuts = at.map(() => new Map<number, number[]>());
  const join = (cut: Map<number, number[]>, a: number, b: number) => void (cut.get(a)?.push(b) ?? cut.set(a, [b]));
  for (let t = 0; t < m.tris.length; t += 3) {
    const own = [m.tris[t], m.tris[t + 1], m.tris[t + 2]];
    const [lo, hi] = [Math.min(...own.map((i) => height[i])), Math.max(...own.map((i) => height[i]))];
    for (let k = first(at, lo); k < at.length && at[k] < hi; k++) {
      const ends: number[] = [];
      for (let i = 0; i < 3; i++) {
        const [a, b] = [own[i], own[(i + 1) % 3]];
        if (height[a] < at[k] !== height[b] < at[k]) ends.push(Math.min(a, b) * n + Math.max(a, b));
      }
      if (ends.length !== 2) continue;
      join(cuts[k], ends[0], ends[1]);
      join(cuts[k], ends[1], ends[0]);
    }
  }
  return cuts.flatMap((cut, k) => {
    const place = (edge: number): Vec3 => {
      const [a, b] = [Math.floor(edge / n), edge % n];
      const u = (at[k] - height[a]) / (height[b] - height[a]);
      return [0, 1, 2].map((i) => m.points[3 * a + i] + (m.points[3 * b + i] - m.points[3 * a + i]) * u) as Vec3;
    };
    const lines: Vec3[][] = [];
    const walk = (from: number) => {
      const line = [from];
      for (let now = from, next = cut.get(now)?.pop(); next !== undefined; now = next, next = cut.get(now)?.pop()) {
        const back = cut.get(next)!;
        back.splice(back.indexOf(now), 1);
        line.push(next);
      }
      if (line.length > 1) lines.push(line.map(place));
    };
    // Open outlines from one of their ends, then the closed ones.
    for (const [edge, to] of cut) if (to.length % 2) walk(edge);
    for (const edge of cut.keys()) while (cut.get(edge)!.length) walk(edge);
    return lines;
  });
}
/** The first level above a height. */
function first(at: number[], z: number) {
  let [a, b] = [0, at.length];
  while (a < b) {
    const mid = (a + b) >> 1;
    if (at[mid] <= z) a = mid + 1;
    else b = mid;
  }
  return a;
}

function planeOf(c: Ctx, item: SelectionItem | undefined): { origin: Vec3; normal: Vec3 } | null {
  if (item?.kind === 'face') return item.point && item.normal ? { origin: item.point, normal: item.normal } : null;
  const frame = item && planeFrame(c, item);
  return frame ? { origin: frame.origin, normal: frameNormal(frame) } : null;
}

const reaches = new WeakMap<BodySnapshot, { key: string; reach: [number, number] }>();
/** From where to where a part reaches along a direction. */
function reachOf(b: BodySnapshot, origin: Vec3, normal: Vec3): [number, number] {
  const key = JSON.stringify([origin, normal]);
  const known = reaches.get(b);
  if (known?.key === key) return known.reach;
  let [lo, hi] = [Infinity, -Infinity];
  const base = dot(origin, normal);
  eachPoint(b, (p) => {
    const z = dot(p, normal) - base;
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  });
  reaches.set(b, { key, reach: [lo, hi] });
  return [lo, hi];
}
/** Where the sections are to go; as text what is wrong with that. */
function stackOf(v: Record<string, any>, s: Sels, c: Ctx) {
  const b = meshOf(s, c);
  const plane = planeOf(c, s.plane?.[0]);
  if (!b || typeof b === 'string' || !plane) return typeof b === 'string' ? b : null;
  const spacing = approx(v.spacing, c);
  if (!(spacing > 0)) return 'Spacing must be more than 0.';
  const reach = reachOf(b, plane.origin, plane.normal);
  const [from, to] = v.range ? [approx(v.from, c), approx(v.to, c)] : reach;
  if (!(to > from)) return 'End must be greater than start.';
  const [lo, hi] = [Math.max(from, reach[0]), Math.min(to, reach[1])];
  if (!(hi > lo)) return 'The mesh does not reach into this range.';
  const at = levels(lo, hi, spacing);
  if (at.length > MOST_SECTIONS) return `That makes more than ${MOST_SECTIONS} sections. Use a larger spacing.`;
  return { b, plane, at };
}
let drawn: { key: string; of: BodySnapshot; lines: Vec3[][] } | null = null;

/* ---------------------------------------------------------------- the dialogs */

export const MESH_TOOLS: { convertMesh: FeatureDef; reduceMesh: FeatureDef; sectionStack: FeatureDef } = {
  convertMesh: {
    title: 'Convert mesh',
    icon: 'convertMesh',
    defaults: { method: 'reconstruct', tolerance: '0.05 mm', repair: false, keep: false },
    fields: () => [
      MESH,
      { t: 'tabs', key: 'method', options: [{ id: 'reconstruct', label: 'Reconstruct' }, { id: 'standard', label: 'Standard' }] },
      { t: 'num', key: 'tolerance', label: 'Tolerance', unit: 'mm' },
      { t: 'check', key: 'repair', label: 'Repair mesh' },
      { t: 'check', key: 'keep', label: 'Keep mesh' },
    ],
    build: (v, s, c) => {
      const b = meshOf(s, c);
      if (!b || typeof b === 'string') return b;
      if (!(approx(v.tolerance, c) > 0)) return 'Tolerance must be more than 0.';
      if (triangles(b) > MOST) return `This mesh has ${digits(triangles(b))} triangles. Use Reduce mesh to get below ${digits(MOST)} first.`;
      return { command: 'mesh.convert', params: { body: b.name, method: v.method, tolerance: v.tolerance, repair: Boolean(v.repair), replace_source: !v.keep }, op: v.keep ? 'new' : 'modify', consumes: [] };
    },
  },

  reduceMesh: {
    title: 'Reduce mesh',
    icon: 'reduceMesh',
    defaults: { by: 'percentage', percentage: '50', count: '10000', keep: false },
    fields: (v, s, c) => {
      const b = meshOf(s, c);
      return [
        MESH,
        { t: 'tabs', key: 'by', options: [{ id: 'percentage', label: 'Percentage' }, { id: 'count', label: 'Triangles' }] },
        v.by === 'count' ? { t: 'num', key: 'count', label: 'Triangles to keep', unit: '' } : { t: 'num', key: 'percentage', label: 'Percentage to keep', unit: '' },
        ...(b && typeof b !== 'string' ? [{ t: 'info', key: 'now', label: 'Triangles now', text: digits(triangles(b)) } as Field] : []),
        { t: 'check', key: 'keep', label: 'Keep original' },
      ];
    },
    build: (v, s, c) => {
      const b = meshOf(s, c);
      if (!b || typeof b === 'string') return b;
      const n = amount(v[v.by], c);
      if (v.by === 'count') {
        if (!(Math.round(n) >= 4)) return 'Keep at least 4 triangles.';
        if (Math.round(n) >= triangles(b)) return `The mesh has ${digits(triangles(b))} triangles. Enter a smaller number.`;
      } else if (!(n > 0 && n < 100)) return 'Enter a percentage between 0 and 100.';
      return { command: 'mesh.reduce', params: { body: b.name, ...(v.by === 'count' ? { triangle_count: Math.round(n) } : { percentage: n }), replace_source: !v.keep }, op: v.keep ? 'new' : 'modify', consumes: [] };
    },
  },

  /** Becomes a folder of ordinary sketches and extrudes, each of which can be edited on its own. */
  sectionStack: {
    title: 'Section stack',
    icon: 'sectionStack',
    defaults: { spacing: '5 mm', range: false, from: '0 mm', to: '25 mm', extrude: false },
    fields: (v, s, c) => {
      const stack = stackOf(v, s, c);
      return [
        MESH,
        { t: 'box', key: 'plane', label: 'Plane or flat face', accept: PLANAR, max: 1 },
        { t: 'num', key: 'spacing', label: 'Spacing', unit: 'mm' },
        { t: 'check', key: 'range', label: 'Limit range', kids: [{ t: 'num', key: 'from', label: 'Start', unit: 'mm' }, { t: 'num', key: 'to', label: 'End', unit: 'mm' }] },
        { t: 'check', key: 'extrude', label: 'Extrude sections' },
        ...(stack && typeof stack !== 'string' ? [{ t: 'info', key: 'count', label: 'Sections', text: String(stack.at.length) } as Field] : []),
      ];
    },
    build: (v, s, c) => {
      const stack = stackOf(v, s, c);
      if (!stack || typeof stack === 'string') return stack;
      const { b, plane, at } = stack;
      const key = JSON.stringify([plane, at]);
      if (drawn?.key !== key || drawn.of !== b) drawn = { key, of: b, lines: slices(b, plane.origin, plane.normal, at) };
      return {
        command: 'mesh.section_stack',
        params: { body: b.name, plane: planeRef(c, s.plane[0]), spacing: v.spacing, ...(v.range ? { from: v.from, to: v.to } : {}), max_sections: MOST_SECTIONS, extrude: Boolean(v.extrude) },
        op: 'new',
        outline: drawn.lines,
        consumes: [],
      };
    },
  },
};
