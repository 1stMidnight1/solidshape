import type { EdgeInfo, Vec3 } from './types';

/** The triangles of a part and the edges between its faces, in the axes of the model. */
export interface Mesh {
  /** x, y, z of each point. */
  points: Float64Array;
  /** Three points to a triangle. */
  tris: Uint32Array;
  /** Face of each triangle, -1 where it is not known. */
  faceOf: Int32Array;
  /** Stretches between two faces, or at a border: point, point, face, face. */
  sides: Int32Array;
  /** For every edge the numbers of its stretches, or how it runs when the triangles do not show it (see `edgePoints`). */
  lines: Array<Uint32Array | number>;
}

/** Reads what `packMesh` in server/src/pack.mjs wrote. */
export function readMesh(buf: Uint8Array): Mesh {
  let at = 0;
  const u = (): number => {
    let b = buf[at++];
    if (b < 128) return b;
    let n = b & 127;
    let k = 128;
    do {
      b = buf[at++];
      n += (b & 127) * k;
      k *= 128;
    } while (b > 127);
    return n;
  };
  const s = (): number => {
    const n = u();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  };
  const [points, tris, sides, lines, digits] = [u(), u(), u(), u(), u()];
  const grain = 10 ** digits;
  const m: Mesh = { points: new Float64Array(points * 3), tris: new Uint32Array(tris * 3), faceOf: new Int32Array(tris), sides: new Int32Array(sides * 4), lines: new Array(lines) };
  for (let k = 0; k < 3; k++) {
    let n = 0;
    for (let i = k; i < m.points.length; i += 3) m.points[i] = (n += s()) / grain;
  }
  let was = 0;
  for (let i = 0; i < m.tris.length; i += 3) {
    const a = (was += s());
    const b = a + s();
    m.tris[i] = a;
    m.tris[i + 1] = b;
    m.tris[i + 2] = b + s();
  }
  for (let i = 0; i < tris; ) {
    const face = s();
    const n = u();
    m.faceOf.fill(face, i, i + n);
    i += n;
  }
  was = 0;
  for (let i = 0; i < m.sides.length; i += 4) {
    const a = (was += s());
    m.sides[i] = a;
    m.sides[i + 1] = a + s();
    m.sides[i + 2] = s();
    m.sides[i + 3] = s();
  }
  for (let i = 0; i < lines; i++) {
    const n = u();
    if (n < 3) {
      m.lines[i] = n;
      continue;
    }
    const line = new Uint32Array(n - 2);
    let k = 0;
    for (let j = 0; j < line.length; j++) line[j] = k += s();
    m.lines[i] = line;
  }
  return m;
}

const pointAt = (m: Mesh, i: number): Vec3 => [m.points[i * 3], m.points[i * 3 + 1], m.points[i * 3 + 2]];

export const isEmpty = (b: { mesh: Mesh }) => !b.mesh.faceOf.length;

/** All points of a part. */
export function eachPoint({ mesh: m }: { mesh: Mesh }, each: (p: Vec3) => void) {
  for (let i = 0; i < m.points.length / 3; i++) each(pointAt(m, i));
}

/** The corners of the triangles, of one face or of all. */
export function corners({ mesh: m }: { mesh: Mesh }, face?: number): [Vec3, Vec3, Vec3][] {
  const out: [Vec3, Vec3, Vec3][] = [];
  for (let i = 0; i < m.faceOf.length; i++) {
    if (face === undefined || m.faceOf[i] === face) out.push([pointAt(m, m.tris[i * 3]), pointAt(m, m.tris[i * 3 + 1]), pointAt(m, m.tris[i * 3 + 2])]);
  }
  return out;
}

/** Pairs of points along an edge, `n` being its place in the list of edges. */
export function edgePoints(m: Mesh, e: EdgeInfo, n: number): Vec3[] {
  const line = m.lines[n];
  if (typeof line === 'object') return Array.from(line).flatMap((k) => [pointAt(m, m.sides[k * 4]), pointAt(m, m.sides[k * 4 + 1])]);
  if (!line || !e.start || !e.end) return [];
  return line === 2 && e.mid ? [e.start, e.mid, e.mid, e.end] : [e.start, e.end];
}
