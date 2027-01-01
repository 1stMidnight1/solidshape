/**
 * Triangle-to-face mapping & exact B-rep edge boundary extractor.
 *
 * The mesh lists its triangles face after face, in the order of `model.faces`. Areas and
 * perimeters say where one face ends and the next begins (`splitByOrder`). When that does not
 * add up, each triangle is matched to a face by its shape instead, as described below.
 *
 * SolidCraft's `model.mesh` returns positions + triangles without per-triangle
 * face indices, while `model.faces` returns exact analytic descriptors
 * (plane_normal + point, cylinder origin/axis/radius, centroid, area) and
 * `model.edges` returns B-rep edge names (`faceA|faceB`), start/mid/end/length.
 *
 * By matching every triangle to its exact analytic B-rep face and grouping
 * shared-edge components, we get:
 *   1. Exact per-face triangle sets (true face highlighting, NOT centroid dots)
 *   2. Exact tangent & fillet boundary edge segments (even at 0° dihedral angle!)
 *   3. Exact curved edge polylines mapped back to SolidCraft edge indices/names
 */

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function len(a) {
  return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
}
function norm(a) {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
function dist(a, b) {
  const [x, y, z] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  return Math.sqrt(x * x + y * y + z * z);
}
function distToLine(p, origin, axisUnit) {
  const v = sub(p, origin);
  const t = dot(v, axisUnit);
  const proj = [v[0] - axisUnit[0] * t, v[1] - axisUnit[1] * t, v[2] - axisUnit[2] * t];
  return len(proj);
}
function radialDir(p, origin, axisUnit) {
  const v = sub(p, origin);
  const t = dot(v, axisUnit);
  return norm([v[0] - axisUnit[0] * t, v[1] - axisUnit[1] * t, v[2] - axisUnit[2] * t]);
}
function edgeKey(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}
function quantVertexKey(v) {
  return `${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)}`;
}

/** Whether a corner of the mesh lies on a face; null for free-form faces, which have no formula. */
function surfaceTest(f) {
  // Corners shared by imported curved faces are several micrometres off.
  const NEAR = f.surface_type === 'plane' ? 4e-3 : 0.012;
  if (f.surface_type === 'plane' && f.plane_normal && f.point) {
    const n = norm(f.plane_normal);
    const d = dot(n, f.point);
    return (p) => Math.abs(dot(n, p) - d) < NEAR;
  }
  const { cylinder, sphere, torus, cone } = f;
  if (cylinder) {
    const axis = norm(cylinder.axis);
    return (p) => Math.abs(distToLine(p, cylinder.origin, axis) - cylinder.radius) < NEAR;
  }
  if (sphere) return (p) => Math.abs(dist(p, sphere.center) - sphere.radius) < NEAR;
  if (torus) {
    const axis = norm(torus.axis);
    return (p) => Math.abs(Math.hypot(distToLine(p, torus.center, axis) - torus.major, dot(sub(p, torus.center), axis)) - torus.minor) < NEAR;
  }
  if (cone) {
    const axis = norm(cone.axis);
    const half = (cone.half_angle_deg * Math.PI) / 180;
    return (p) => Math.abs(distToLine(p, cone.apex, axis) * Math.cos(half) - Math.abs(dot(sub(p, cone.apex), axis)) * Math.sin(half)) < NEAR;
  }
  return null;
}

/**
 * Cuts the triangle list into one run per face. A run ends where its area and its outline both fit the face; on a face
 * with a formula also where the corners leave its surface. Where it is not clear, the best few ways to go on are
 * followed at once, and the faces after it tell which was right. Null when most does not fit: the mesh is then not in
 * face order.
 */
function splitByOrder(triArea, triWeld, triVerts, weldPos, faces, edges) {
  const n = triArea.length;
  const list = [...(faces || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (!list.length || list.some((f) => !(f.area > 0))) return null;
  const outline = new Map(list.map((f) => [f.name, 0]));
  for (const e of edges || []) {
    const parts = facesOf(e, outline);
    if (parts.length !== 2 || parts[0] === parts[1]) continue;
    for (const p of parts) if (outline.has(p)) outline.set(p, outline.get(p) + (e.length || 0));
  }
  const size = weldPos.length;
  /** Where the run of a face that starts at `from` may end, and how badly each fits. */
  const runs = (f, want, on, from) => {
    const seen = new Set();
    const ends = [];
    let area = 0;
    let around = 0;
    let spare = 3;
    let left = false;
    for (let t = from; t < n; t++) {
      if (on && !triVerts[t].every(on)) {
        left = true;
        break;
      }
      area += triArea[t];
      const w = triWeld[t];
      for (let k = 0; k < 3; k++) {
        const a = w[k];
        const b = w[(k + 1) % 3];
        if (a === b) continue;
        const key = a < b ? a * size + b : b * size + a;
        const l = dist(weldPos[a], weldPos[b]);
        if (seen.delete(key)) around -= l;
        else {
          seen.add(key);
          around += l;
        }
      }
      const off = Math.abs(area / f.area - 1);
      if (off < LOOSE) {
        const more = f.surface_type === 'plane' && t + 1 < n && triVerts[t + 1].every(on) ? 0.02 : 0;
        ends.push({ to: t + 1, miss: Math.abs(around - want) / Math.max(want, Math.sqrt(f.area)) + off * 0.2 + Math.max(0, off - 0.12) + more });
      }
      if (area > f.area * (1 + LOOSE) && spare-- <= 0) break;
    }
    // Where the surface is left is a likely end, also when coarse holes make the area of a plate come out too large.
    if (left && ends.length) ends.at(-1).edge = true;
    return bestOf(ends);
  };
  const bestOf = (list) => list.sort((a, b) => a.miss - b.miss).filter((x, i) => i < WAYS_ON || x.edge);
  let ways = [{ at: 0, miss: 0, last: null }];
  for (const f of list) {
    const want = outline.get(f.name) || 0;
    const on = surfaceTest(f);
    const next = new Map();
    const go = (at, miss, last, edge = false) => {
      if (!(next.get(at)?.miss <= miss)) next.set(at, { at, miss, last, edge });
    };
    for (const way of ways) {
      const ends = runs(f, want, on, way.at);
      for (const e of ends) go(e.to, way.miss + e.miss, way, e.edge);
      // The face may have no triangles, or none that fit.
      if (!ends.length || ends[0].miss > 0.08) {
        go(way.at, way.miss + NONE, way);
        // Or it starts further on, and what comes before still belongs to the last one.
        for (let from = way.at + 1, tries = 3; tries && from < Math.min(n, way.at + FURTHER); from++) {
          if (on && (!triVerts[from].every(on) || triVerts[from - 1].every(on))) continue;
          tries--;
          const e = runs(f, want, on, from)[0];
          if (e) go(e.to, way.miss + e.miss + NONE / 2, { ...way, from });
        }
      }
    }
    ways = bestOf([...next.values()]);
    ways = ways.filter((w) => w.miss < ways[0].miss + 0.6);
  }
  const best = ways.find((w) => w.at === n) ?? ways[0];
  if (best.miss > list.length * 0.1) return null;
  const ids = new Array(n);
  let way = best;
  let index = list[0].index ?? 0;
  const cuts = [];
  for (; way.last; way = way.last) cuts.unshift([way.last.at, way.last.from ?? way.last.at, way.at]);
  for (const [i, [at, from, to]] of cuts.entries()) {
    ids.fill(index, at, from);
    if (to > from) index = list[i].index ?? i;
    ids.fill(index, from, to);
  }
  ids.fill(index, best.at);
  return ids;
}
const WAYS_ON = 6;
/** How far off the area of a face may be: a few triangles show a small curved one badly. */
const LOOSE = 0.4;
/** How many triangles are looked through for the start of the next face when a run went wrong. */
const FURTHER = 500;
/** How bad it is for a face to get no triangles. */
const NONE = 1;

/** Points and triangles of a binary STL file; corners at the same place become one point. */
export function readStl(buf) {
  const positions = [];
  const triangles = [];
  const seen = new Map();
  const count = buf.readUInt32LE(80);
  for (let i = 0; i < count; i++) {
    const t = [];
    for (let k = 0; k < 3; k++) {
      const at = 96 + i * 50 + k * 12;
      const v = [buf.readFloatLE(at), buf.readFloatLE(at + 4), buf.readFloatLE(at + 8)];
      const key = `${Math.round(v[0] * 1e4)},${Math.round(v[1] * 1e4)},${Math.round(v[2] * 1e4)}`;
      let n = seen.get(key);
      if (n === undefined) {
        seen.set(key, (n = positions.length));
        // Four decimals: the file has no more to give.
        positions.push(v.map((x) => Math.round(x * 1e4) / 1e4));
      }
      t.push(n);
    }
    triangles.push(t);
  }
  return { positions, triangles };
}

/**
 * Faces and edges guessed from the triangles alone, for a preview that is still being dragged: asking the engine
 * for the real ones takes longer than building the feature. Smooth seams between faces are not seen.
 */
export function guessGeometry(positions, triangles) {
  const n = triangles.length;
  const normals = new Float64Array(n * 3);
  const areas = new Float64Array(n);
  const size = positions.length;
  /** Edge -> the triangle on one side; then one more on the other. */
  const sides = new Map();
  const next = new Int32Array(n * 3).fill(-1);
  for (let t = 0; t < n; t++) {
    const [i, j, k] = triangles[t];
    const c = cross(sub(positions[j], positions[i]), sub(positions[k], positions[i]));
    areas[t] = len(c);
    normals.set(norm(c), t * 3);
    for (let e = 0; e < 3; e++) {
      const [a, b] = [triangles[t][e], triangles[t][(e + 1) % 3]];
      const key = a < b ? a * size + b : b * size + a;
      const other = sides.get(key);
      if (other === undefined) sides.set(key, t * 3 + e);
      else {
        next[t * 3 + e] = (other / 3) | 0;
        next[other] = t;
      }
    }
  }
  const bend = (a, b) => normals[a * 3] * normals[b * 3] + normals[a * 3 + 1] * normals[b * 3 + 1] + normals[a * 3 + 2] * normals[b * 3 + 2];
  /** Small holes in a large part come with eight sides, all alike. */
  const smooth = (a, b) => {
    const k = bend(a, b);
    return k > 0.88 || (k > 0.69 && Math.abs(areas[a] - areas[b]) < 0.01 * areas[a]);
  };
  const triFaceIds = new Array(n).fill(-1);
  const faces = [];
  for (let s = 0; s < n; s++) {
    if (triFaceIds[s] >= 0) continue;
    const id = faces.length;
    let flat = true;
    const queue = [s];
    triFaceIds[s] = id;
    while (queue.length) {
      const t = queue.pop();
      if (bend(s, t) < 0.99999) flat = false;
      for (let e = 0; e < 3; e++) {
        const o = next[t * 3 + e];
        if (o >= 0 && triFaceIds[o] < 0 && smooth(t, o)) (triFaceIds[o] = id), queue.push(o);
      }
    }
    faces.push({ index: id, name: '', surface_type: flat ? 'plane' : 'other', ...(flat && { plane_normal: [...normals.slice(s * 3, s * 3 + 3)], point: positions[triangles[s][0]] }) });
  }
  const between = [];
  for (const at of sides.values()) {
    const t = (at / 3) | 0;
    const o = next[at];
    if (o < 0 || triFaceIds[o] !== triFaceIds[t]) between.push([triangles[t][at % 3], triangles[t][((at % 3) + 1) % 3], triFaceIds[t], o < 0 ? -1 : triFaceIds[o]]);
  }
  let volume = 0;
  let closed = n > 0;
  for (const at of sides.values()) if (next[at] < 0) closed = false;
  for (const [i, j, k] of triangles) volume += dot(positions[i], cross(positions[j], positions[k])) / 6;
  return { faces, triFaceIds, sides: between, volume, closed };
}

/** Volume, area and box of a part from its triangles, named as the engine names them. */
export function sizeOfMesh(positions, triangles) {
  const alone = new Set();
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  let [volume, area] = [0, 0];
  for (const t of triangles) {
    const [p, q, r] = t.map((i) => positions[i]);
    const c = cross(sub(q, p), sub(r, p));
    area += Math.hypot(...c) / 2;
    volume += dot(p, cross(q, r)) / 6;
    for (let e = 0; e < 3; e++) {
      const [a, b] = [t[e], t[(e + 1) % 3]];
      const key = Math.min(a, b) * positions.length + Math.max(a, b);
      if (!alone.delete(key)) alone.add(key);
      for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k], positions[a][k])), (max[k] = Math.max(max[k], positions[a][k]));
    }
  }
  return { volume_mm3: volume, area_mm2: area, bbox: { min, max }, closed: triangles.length > 0 && !alone.size };
}

/**
 * Computes exact per-triangle face IDs and true B-rep boundary edge polylines.
 */
const POINTS = new Set(['centroid', 'point', 'origin', 'apex', 'center', 'start', 'end', 'mid']);
const WAYS = new Set(['plane_normal', 'axis', 'normal', 'dir', 'x_dir', 'y_dir']);
/** Takes the placement `m` (16 numbers, column by column) off a point, or off all points and directions in faces and edges. */
export function unplace(m, data, key = 'point') {
  if (Array.isArray(data) && typeof data[0] === 'number') {
    if (data.length !== 3 || !(POINTS.has(key) || WAYS.has(key))) return data;
    const p = POINTS.has(key) ? data.map((x, k) => x - m[12 + k]) : data;
    return [0, 4, 8].map((c) => m[c] * p[0] + m[c + 1] * p[1] + m[c + 2] * p[2]);
  }
  if (Array.isArray(data)) return data.map((d) => unplace(m, d, key));
  if (data && typeof data === 'object') return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'object' ? unplace(m, v, k) : v]));
  return data;
}

export function classifyBodyGeometry(positions, triangles, faces, edges) {
  const triCount = triangles.length;
  if (!triCount || !positions.length) {
    return { triFaceIds: [], sides: [], lines: (edges || []).map(() => 0) };
  }

  // Build spatial vertex welding so non-indexed / duplicated seam vertices share edges
  const qMap = new Map();
  const weldIdx = new Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    const k = quantVertexKey(positions[i]);
    if (!qMap.has(k)) qMap.set(k, qMap.size);
    weldIdx[i] = qMap.get(k);
  }

  // Precompute triangle geometry
  const triNormal = new Array(triCount);
  const triCenter = new Array(triCount);
  const triArea = new Array(triCount);
  const triVerts = new Array(triCount);
  const triWeld = new Array(triCount);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const v of positions) {
    if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
  }
  const diag = Math.max(1, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
  const planeTol = Math.max(0.015, diag * 4e-4);
  const cylTol = Math.max(0.06, diag * 2e-3);

  for (let t = 0; t < triCount; t++) {
    const [i0, i1, i2] = triangles[t];
    const a = positions[i0];
    const b = positions[i1];
    const c = positions[i2];
    const cr = cross(sub(b, a), sub(c, a));
    const area = len(cr) * 0.5;
    triNormal[t] = area > 1e-12 ? norm(cr) : [0, 0, 1];
    triArea[t] = area;
    triCenter[t] = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    triVerts[t] = [a, b, c];
    triWeld[t] = [weldIdx[i0], weldIdx[i1], weldIdx[i2]];
  }

  // Build adjacency map using welded vertices
  const edgeToTris = new Map();
  for (let t = 0; t < triCount; t++) {
    const [w0, w1, w2] = triWeld[t];
    const [i0, i1, i2] = triangles[t];
    const pairs = [
      [w0, w1, i0, i1],
      [w1, w2, i1, i2],
      [w2, w0, i2, i0],
    ];
    for (const [wa, wb, ia, ib] of pairs) {
      if (wa === wb) continue;
      const k = edgeKey(wa, wb);
      let list = edgeToTris.get(k);
      if (!list) {
        list = { tris: [], ia, ib };
        edgeToTris.set(k, list);
      }
      list.tris.push(t);
    }
  }

  // Pre-normalize face descriptors
  const faceList = (faces || []).map((f, idx) => ({
    idx,
    faceIndex: f.index ?? idx,
    name: f.name || `face-${idx}`,
    type: String(f.surface_type || '').toLowerCase(),
    normal: f.plane_normal ? norm(f.plane_normal) : null,
    point: f.point || f.centroid || null,
    centroid: f.centroid || f.point || null,
    area: f.area || 0,
    cylOrigin: f.cylinder?.origin || null,
    cylAxis: f.cylinder?.axis ? norm(f.cylinder.axis) : null,
    cylRadius: typeof f.cylinder?.radius === 'number' ? f.cylinder.radius : null,
  }));

  const faceByName = new Map(faceList.map((f) => [f.name, f]));

  // Score each triangle against exact analytic surface equations
  const candidateFaces = new Array(triCount);
  const weldPos = [];
  for (let i = 0; i < positions.length; i++) weldPos[weldIdx[i]] ??= positions[i];
  const inOrder = splitByOrder(triArea, triWeld, triVerts, weldPos, faces, edges);
  const triFaceIds = inOrder ?? new Array(triCount).fill(-1);

  for (let t = 0; t < triCount && !inOrder; t++) {
    const [a, b, c] = triVerts[t];
    const n = triNormal[t];
    const ctr = triCenter[t];
    const matches = [];

    for (const f of faceList) {
      if (f.type === 'plane' && f.normal && f.point) {
        const da = Math.abs(dot(sub(a, f.point), f.normal));
        const db = Math.abs(dot(sub(b, f.point), f.normal));
        const dc = Math.abs(dot(sub(c, f.point), f.normal));
        const maxD = Math.max(da, db, dc);
        if (maxD <= planeTol) {
          const nd = Math.abs(dot(n, f.normal));
          if (nd > 0.96) {
            // Favor matching outward normal sign and closer centroid
            const alignBonus = dot(n, f.normal) > 0 ? 0 : 0.5;
            const cDist = f.centroid ? dist(ctr, f.centroid) : 0;
            matches.push({ f, score: maxD * 100 + alignBonus + cDist * 0.001, kind: 'plane' });
          }
        }
      } else if (f.type === 'cylinder' && f.cylOrigin && f.cylAxis && f.cylRadius != null) {
        const da = Math.abs(distToLine(a, f.cylOrigin, f.cylAxis) - f.cylRadius);
        const db = Math.abs(distToLine(b, f.cylOrigin, f.cylAxis) - f.cylRadius);
        const dc = Math.abs(distToLine(c, f.cylOrigin, f.cylAxis) - f.cylRadius);
        const maxD = Math.max(da, db, dc);
        const tol = Math.max(cylTol, f.cylRadius * 0.03);
        if (maxD <= tol) {
          const nDotAxis = Math.abs(dot(n, f.cylAxis));
          if (nDotAxis < 0.35) {
            // Check radial alignment with triangle normal (reject planar end-caps & unrelated rings)
            const rDir = radialDir(ctr, f.cylOrigin, f.cylAxis);
            if (Math.abs(dot(n, rDir)) > 0.72) {
              const cDist = f.centroid ? dist(ctr, f.centroid) : 0;
              matches.push({ f, score: maxD * 100 + cDist * 0.001, kind: 'cylinder' });
            }
          }
        }
      }
    }

    candidateFaces[t] = matches;
    if (matches.length === 1) {
      triFaceIds[t] = matches[0].f.faceIndex;
    } else if (matches.length > 1) {
      matches.sort((x, y) => x.score - y.score);
      // Prefer exact plane over cylinder when chorded vertices happen to brush a fillet seam
      const exactPlane = matches.find((m) => m.kind === 'plane');
      triFaceIds[t] = (exactPlane && exactPlane.score < matches[0].score + 2 ? exactPlane : matches[0]).f.faceIndex;
    }
  }

  // Build triangle-to-triangle adjacency for smooth component smoothing & unclassified faces
  const triAdj = Array.from({ length: triCount }, () => []);
  for (const entry of edgeToTris.values()) {
    if (entry.tris.length === 2) {
      const [t0, t1] = entry.tris;
      triAdj[t0].push(t1);
      triAdj[t1].push(t0);
    }
  }

  // Smoothly resolve coplanar/coaxial ties by matching connected components to closest face centroid
  const faceById = new Map(faceList.map((f) => [f.faceIndex, f]));
  const hasMultipleCoplanar = (f) => {
    if (f.type !== 'plane' || !f.normal || !f.point) return false;
    let cnt = 0;
    for (const o of faceList) {
      if (o.type === 'plane' && o.normal && o.point && Math.abs(dot(f.normal, o.normal)) > 0.999) {
        if (Math.abs(dot(sub(o.point, f.point), f.normal)) <= planeTol * 2) cnt++;
      }
    }
    return cnt > 1;
  };

  // Flood-fill unclassified triangles (e.g. cone, torus, sphere, NURBS) using smooth dihedral angle (< 28°)
  const visited = new Uint8Array(triCount);
  for (let start = 0; start < triCount; start++) {
    if (triFaceIds[start] !== -1 || visited[start]) continue;
    const queue = [start];
    const comp = [];
    visited[start] = 1;
    let cx = 0, cy = 0, cz = 0;
    while (queue.length) {
      const t = queue.pop();
      comp.push(t);
      cx += triCenter[t][0]; cy += triCenter[t][1]; cz += triCenter[t][2];
      for (const nb of triAdj[t]) {
        if (triFaceIds[nb] === -1 && !visited[nb] && dot(triNormal[t], triNormal[nb]) > 0.88) {
          visited[nb] = 1;
          queue.push(nb);
        }
      }
    }
    const compCenter = [cx / comp.length, cy / comp.length, cz / comp.length];
    let bestFace = null;
    let bestD = Infinity;
    for (const f of faceList) {
      if (f.type === 'plane' || f.type === 'cylinder') continue;
      const d = f.centroid ? dist(compCenter, f.centroid) : Infinity;
      if (d < bestD) { bestD = d; bestFace = f; }
    }
    if (!bestFace) {
      for (const f of faceList) {
        const d = f.centroid ? dist(compCenter, f.centroid) : Infinity;
        if (d < bestD) { bestD = d; bestFace = f; }
      }
    }
    if (bestFace) {
      for (const t of comp) triFaceIds[t] = bestFace.faceIndex;
    }
  }

  // Re-check coplanar/ambiguous faces: keep candidate closest to neighbor consensus / centroid
  for (let pass = 0; pass < 2; pass++) {
    for (let t = 0; t < triCount; t++) {
      const cands = candidateFaces[t];
      if (!cands || cands.length <= 1) continue;
      const curF = faceById.get(triFaceIds[t]);
      if (!curF || !hasMultipleCoplanar(curF)) continue;
      const votes = new Map();
      for (const nb of triAdj[t]) {
        const fid = triFaceIds[nb];
        if (cands.some((m) => m.f.faceIndex === fid)) {
          votes.set(fid, (votes.get(fid) || 0) + 1);
        }
      }
      let best = triFaceIds[t];
      let bestV = votes.get(best) || 0;
      for (const [fid, v] of votes.entries()) {
        if (v > bestV) { best = fid; bestV = v; }
      }
      triFaceIds[t] = best;
    }
  }

  // Extract TRUE B-rep edge segments (includes 0° tangent fillet seams & circular rims!)
  const sides = []; // [point, point, face, face]
  const segByPairKey = new Map();

  for (const entry of edgeToTris.values()) {
    const p0 = positions[entry.ia];
    const p1 = positions[entry.ib];
    if (!p0 || !p1) continue;

    let emit = false;
    let fA = -1;
    let fB = -1;
    if (entry.tris.length === 1) {
      emit = true;
      fA = triFaceIds[entry.tris[0]];
    } else if (entry.tris.length >= 2) {
      fA = triFaceIds[entry.tris[0]];
      fB = triFaceIds[entry.tris[1]];
      if (fA !== fB) {
        emit = true;
      } else if (fA === -1 && dot(triNormal[entry.tris[0]], triNormal[entry.tris[1]]) < 0.85) {
        emit = true;
      }
    }

    if (!emit) continue;
    const seg = [p0, p1];
    seg.at = sides.push([entry.ia, entry.ib, fA, fB]) - 1;

    if (fA !== -1 && fB !== -1) {
      const pk = edgeKey(fA, fB);
      let arr = segByPairKey.get(pk);
      if (!arr) { arr = []; segByPairKey.set(pk, arr); }
      arr.push(seg);
    } else if (fA !== -1) {
      const pk = `s:${fA}`;
      let arr = segByPairKey.get(pk);
      if (!arr) { arr = []; segByPairKey.set(pk, arr); }
      arr.push(seg);
    }
  }

  // Map each SolidCraft B-rep edge to its exact list of 3D boundary segments
  const lines = (edges || []).map((e) => {
    const parts = facesOf(e, faceByName);
    let segs = [];
    // How it runs when no triangles show it, see `packMesh`.
    let own = 0;
    if (parts.length === 2) {
      const fa = faceByName.get(parts[0]);
      const fb = faceByName.get(parts[1]);
      if (fa && fb) {
        const candidates = segByPairKey.get(edgeKey(fa.faceIndex, fb.faceIndex)) || [];
        if (candidates.length > 0 && e.mid) {
          // If multiple disjoint edges share the same face pair, cluster segments connected nearest e.mid
          segs = filterClosestSegments(candidates, e);
        } else {
          segs = candidates;
        }
      }
    } else if (parts.length === 1 && e.start && e.end) {
      // Seam edge (e.g. cylinder seam `F2:side:c1`)
      own = e.mid ? 2 : 1;
    }
    if (!own && !segs.length && e.start && e.end && dist(e.start, e.end) > 1e-4) own = 1;
    return own || segs.map((s) => s.at);
  });

  return { triFaceIds, sides, lines };
}

/** Names of the faces an edge runs between. The pieces of an edge that something cuts end in ~1, ~2 and so on. */
function facesOf(edge, known) {
  return splitTopLevelPipe(String(edge.name || '')).map((n) => (known.has(n) ? n : n.replace(/~\d+$/, '')));
}

function splitTopLevelPipe(str) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === '|' && depth === 0) {
      parts.push(str.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(str.slice(start));
  return parts;
}

function filterClosestSegments(segs, { mid: midPt, length: expectedLen, start, end }) {
  if (segs.length <= 1) return segs;
  // Total length of candidates vs expected B-rep edge length
  let totalLen = 0;
  for (const [a, b] of segs) totalLen += dist(a, b);
  if (!expectedLen || totalLen <= expectedLen * 1.001) return segs;

  // Group segments into connected runs, which stop at the ends of the edge
  const adj = new Map();
  const vKey = (v) => quantVertexKey(v);
  for (let i = 0; i < segs.length; i++) {
    const k0 = vKey(segs[i][0]);
    const k1 = vKey(segs[i][1]);
    if (!adj.has(k0)) adj.set(k0, []);
    if (!adj.has(k1)) adj.set(k1, []);
    adj.get(k0).push(i);
    adj.get(k1).push(i);
  }
  const corners = segs.flat();
  const ends = new Set([start, end].filter(Boolean).map((p) => vKey(corners.reduce((a, b) => (dist(b, p) < dist(a, p) ? b : a)))));
  const seen = new Uint8Array(segs.length);
  let bestComp = segs;
  let bestDist = Infinity;
  for (let i = 0; i < segs.length; i++) {
    if (seen[i]) continue;
    const q = [i];
    const comp = [];
    seen[i] = 1;
    let dMin = Infinity;
    while (q.length) {
      const idx = q.pop();
      comp.push(segs[idx]);
      const segMid = [
        (segs[idx][0][0] + segs[idx][1][0]) * 0.5,
        (segs[idx][0][1] + segs[idx][1][1]) * 0.5,
        (segs[idx][0][2] + segs[idx][1][2]) * 0.5,
      ];
      const dm = dist(segMid, midPt);
      if (dm < dMin) dMin = dm;
      for (const vk of [vKey(segs[idx][0]), vKey(segs[idx][1])]) {
        for (const ni of ends.has(vk) ? [] : adj.get(vk) || []) {
          if (!seen[ni]) { seen[ni] = 1; q.push(ni); }
        }
      }
    }
    if (dMin < bestDist) { bestDist = dMin; bestComp = comp; }
  }
  return bestComp;
}
