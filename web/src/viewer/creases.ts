/** An imported mesh has one face only, so what is flat, round or an edge of it shows in its triangles. */

/** Where neighbours lean more than this it is an edge: cos 30°. */
const CREASE = 0.866;

/** From the corners of the triangles: their normals, rounded off only where the mesh is smooth, and its edges as pairs of points. */
export function creased(pos: Float32Array): { nor: Float32Array; lines: Float32Array } {
  const corners = pos.length / 3;
  const count = corners / 3;
  // Points in the same place count as one.
  const places = new Map<string, number>();
  const place = new Int32Array(corners);
  for (let i = 0; i < corners; i++) {
    const id = `${Math.round(pos[3 * i] * 1e3)},${Math.round(pos[3 * i + 1] * 1e3)},${Math.round(pos[3 * i + 2] * 1e3)}`;
    let at = places.get(id);
    if (at === undefined) places.set(id, (at = places.size));
    place[i] = at;
  }
  const n = places.size;

  // As long as twice the area, so that large triangles count for more.
  const flat = new Float32Array(count * 3);
  const size = new Float32Array(count);
  for (let t = 0; t < count; t++) {
    const i = t * 9;
    const [ux, uy, uz] = [pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]];
    const [vx, vy, vz] = [pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]];
    flat[3 * t] = uy * vz - uz * vy;
    flat[3 * t + 1] = uz * vx - ux * vz;
    flat[3 * t + 2] = ux * vy - uy * vx;
    size[t] = Math.hypot(flat[3 * t], flat[3 * t + 1], flat[3 * t + 2]);
  }
  /** Whether two triangles carry on into each other. One without an area does with any. */
  const smooth = (s: number, t: number) => flat[3 * s] * flat[3 * t] + flat[3 * s + 1] * flat[3 * t + 1] + flat[3 * s + 2] * flat[3 * t + 2] >= CREASE * size[s] * size[t];

  // The corners at each place, one after the other.
  const from = new Int32Array(n + 1);
  for (const p of place) from[p + 1]++;
  for (let p = 0; p < n; p++) from[p + 1] += from[p];
  const next = from.slice();
  const at = new Int32Array(corners);
  for (let i = 0; i < corners; i++) at[next[place[i]]++] = i;

  const nor = new Float32Array(corners * 3);
  for (let i = 0; i < corners; i++) {
    const t = (i / 3) | 0;
    let [x, y, z] = [0, 0, 0];
    for (let k = from[place[i]]; k < from[place[i] + 1]; k++) {
      const s = (at[k] / 3) | 0;
      if (s !== t && !smooth(s, t)) continue;
      x += flat[3 * s];
      y += flat[3 * s + 1];
      z += flat[3 * s + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    nor[3 * i] = x / l;
    nor[3 * i + 1] = y / l;
    nor[3 * i + 2] = z / l;
  }

  const lines: number[] = [];
  const open = new Map<number, number>();
  const draw = (i: number) => {
    for (const c of [i, i % 3 === 2 ? i - 2 : i + 1]) lines.push(pos[3 * c], pos[3 * c + 1], pos[3 * c + 2]);
  };
  for (let i = 0; i < corners; i++) {
    const [a, b] = [place[i], place[i % 3 === 2 ? i - 2 : i + 1]];
    if (a === b) continue;
    const key = a < b ? a * n + b : b * n + a;
    const other = open.get(key);
    if (other === undefined) open.set(key, i);
    else {
      open.delete(key);
      if (!smooth((other / 3) | 0, (i / 3) | 0)) draw(i);
    }
  }
  // Those of a hole have a triangle on one side only.
  for (const i of open.values()) draw(i);
  return { nor, lines: new Float32Array(lines) };
}
