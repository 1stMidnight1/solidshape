/** What a shape can do, found out by probing it: whether things fit in, stand, hold. Made from an ASCII STL. */
const STEP = 0.5;

export function solid(stl) {
  const v = [...stl.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const tris = Array.from({ length: v.length / 3 }, (_, i) => v.slice(i * 3, i * 3 + 3));
  const lo = [0, 1, 2].map((k) => v.reduce((a, p) => Math.min(a, p[k]), Infinity));
  const hi = [0, 1, 2].map((k) => v.reduce((a, p) => Math.max(a, p[k]), -Infinity));
  const s = { tris, lo, hi, size: hi.map((x, k) => x - lo[k]) };
  const seen = {};
  /** Where a line along an axis is in the material, for each place across it: [[from, to], …]. */
  s.columns = (axis) => (seen[axis] ??= columns(s, axis));
  s.lumps = lumps(tris);
  return s;
}
function lumps(tris) {
  const up = new Map();
  const top = (a) => {
    while (up.get(a) !== a) a = up.get(a);
    return a;
  };
  for (const t of tris) {
    const keys = t.map((p) => p.map((x) => Math.round(x * 1000)).join());
    for (const k of keys) if (!up.has(k)) up.set(k, k);
    for (const k of keys.slice(1)) up.set(top(k), top(keys[0]));
  }
  return new Set([...up.keys()].map(top)).size;
}
function columns(s, axis) {
  const [u, w] = [(axis + 1) % 3, (axis + 2) % 3];
  const [nu, nw] = [u, w].map((k) => Math.ceil(s.size[k] / STEP) + 1);
  // A little off the round numbers, so that no line runs along an edge.
  const [u0, w0] = [s.lo[u] + 0.0137, s.lo[w] + 0.0171];
  const hits = Array.from({ length: nu * nw }, () => []);
  for (const [a, b, c] of s.tris) {
    const d = (b[w] - c[w]) * (a[u] - c[u]) + (c[u] - b[u]) * (a[w] - c[w]);
    if (Math.abs(d) < 1e-12) continue;
    const range = (k, from, n) => [Math.max(0, Math.ceil((Math.min(a[k], b[k], c[k]) - from) / STEP)), Math.min(n - 1, Math.floor((Math.max(a[k], b[k], c[k]) - from) / STEP))];
    const [iu, iw] = [range(u, u0, nu), range(w, w0, nw)];
    for (let i = iu[0]; i <= iu[1]; i++)
      for (let j = iw[0]; j <= iw[1]; j++) {
        const [x, y] = [u0 + i * STEP, w0 + j * STEP];
        const p = ((b[w] - c[w]) * (x - c[u]) + (c[u] - b[u]) * (y - c[w])) / d;
        const q = ((c[w] - a[w]) * (x - c[u]) + (a[u] - c[u]) * (y - c[w])) / d;
        if (p >= 0 && q >= 0 && p + q <= 1) hits[i * nw + j].push([p * a[axis] + q * b[axis] + (1 - p - q) * c[axis], d > 0 ? 1 : -1]);
      }
  }
  const spans = hits.map((h) => {
    // Going in and out is counted, so that parts that lie in each other do no harm.
    const list = [];
    let deep = 0;
    let from = 0;
    for (const [z, way] of h.sort((a, b) => a[0] - b[0])) {
      const was = deep;
      deep -= way;
      if (!was && deep) from = z;
      else if (was && !deep && z - from > 1e-6) list.push([from, z]);
    }
    return list;
  });
  const none = [];
  return { u, w, u0, w0, nu, nw, spans, at: (x, y) => {
    const [i, j] = [Math.round((x - u0) / STEP), Math.round((y - w0) / STEP)];
    return i < 0 || j < 0 || i >= nu || j >= nw ? none : spans[i * nw + j];
  } };
}
const disc = (r) => {
  const list = [];
  for (let x = -r; x <= r; x += STEP) for (let y = -r; y <= r; y += STEP) if (x * x + y * y <= r * r) list.push([x, y]);
  return list;
};
const box = (a, b) => {
  const list = [];
  for (let x = -a / 2; x <= a / 2; x += STEP) for (let y = -b / 2; y <= b / 2; y += STEP) list.push([x, y]);
  return list;
};
const ring = (r) => Array.from({ length: 16 }, (_, i) => [r * Math.cos((i * Math.PI) / 8), r * Math.sin((i * Math.PI) / 8)]);
const frame = (a, b) => [...[-1, -0.33, 0.33, 1].flatMap((t) => [[(t * a) / 2.2, b / 2], [(t * a) / 2.2, -b / 2], [a / 2, (t * b) / 2.2], [-a / 2, (t * b) / 2.2]])];
/** Places that keep apart from each other, the best ones first. */
function apart(places, gap) {
  const kept = [];
  for (const p of places.sort((a, b) => b.held - a.held)) if (!kept.some((q) => Math.abs(p.x - q.x) < gap[0] && Math.abs(p.y - q.y) < gap[1])) kept.push(p);
  return kept;
}
/**
 * Places where something round { r } or square { a, b } goes in along an axis at least `depth` deep and is held around.
 * floor: whether there is a bottom it stands on; from: 1 goes in from the far end (from above), -1 from the near one.
 */
export function pockets(s, { axis = 2, r, a, b, depth, floor = true, from = 1, held = 0.6 }) {
  const c = s.columns(axis);
  const inside = r ? disc(r) : box(a, b);
  // The wall may be some way off: things have play.
  const rims = (r ? [0.8, 1.6, 2.6, 4] : [0.8, 1.6, 2.6, 4, 6, 9]).map((d) => (r ? ring(r + d) : frame(a + 2 * d, b + 2 * d)));
  const top = (l) => (l.length ? (from > 0 ? l[l.length - 1][1] : -l[0][0]) : -Infinity);
  const found = [];
  // Things that fit closely are only found at their exact place.
  const step = r ? 1 : 2;
  for (let i = 0; i < c.nu; i += step)
    for (let j = 0; j < c.nw; j += step) {
      const [x, y] = [c.u0 + i * STEP, c.w0 + j * STEP];
      let bottom = -Infinity;
      const mine = from > 0 ? s.hi[axis] : -s.lo[axis];
      for (const [p, q] of inside) {
        bottom = Math.max(bottom, top(c.at(x + p, y + q)));
        if (mine - bottom < depth) break;
      }
      if (mine - bottom < depth || (floor && bottom === -Infinity)) continue;
      const need = bottom === -Infinity ? (from > 0 ? s.lo[axis] : -s.hi[axis]) + depth : bottom + depth;
      const dirs = rims[0].map((_, k) => rims.some((e) => top(c.at(x + e[k][0], y + e[k][1])) >= need - 0.05));
      const share = dirs.filter(Boolean).length / dirs.length;
      if (share >= held) found.push({ x, y, bottom, held: share });
    }
  return apart(found, r ? [2 * r, 2 * r] : [a, b]);
}
/** Compartments: separate places open to the top, at least `depth` deep and with walls all round, where something of radius r goes in. */
export function rooms(s, { r, depth, reach = 80, floor = true }) {
  const c = s.columns(2);
  const inside = disc(r);
  const top = (l) => (l.length ? l[l.length - 1][1] : -Infinity);
  const floors = new Map();
  for (let i = 0; i < c.nu; i += 2)
    for (let j = 0; j < c.nw; j += 2) {
      const [x, y] = [c.u0 + i * STEP, c.w0 + j * STEP];
      let bottom = -Infinity;
      for (const [p, q] of inside) if ((bottom = Math.max(bottom, top(c.at(x + p, y + q)))) > s.hi[2] - 0.5) break;
      if (bottom > s.hi[2] - 0.5 || (floor && bottom === -Infinity)) continue;
      const need = (bottom === -Infinity ? s.lo[2] : bottom) + depth;
      const shut = ring(1).filter(([p, q]) => { for (let d = r; d < reach; d += STEP) if (top(c.at(x + p * d, y + q * d)) >= need - 0.05) return true; return false; }).length;
      if (shut >= 15) floors.set(i * c.nw + j, true);
    }
  let n = 0;
  for (const start of floors.keys()) {
    if (!floors.get(start)) continue;
    n++;
    const todo = [start];
    floors.set(start, false);
    while (todo.length) {
      const k = todo.pop();
      for (const o of [2, -2, 2 * c.nw, -2 * c.nw]) if (floors.get(k + o)) (floors.set(k + o, false), todo.push(k + o));
    }
  }
  return n;
}
/** Holes of a radius between two that go all the way through along an axis. */
export function through(s, axis, least, most) {
  const c = s.columns(axis);
  const found = [];
  for (let i = 0; i < c.nu; i++)
    for (let j = 0; j < c.nw; j++) {
      const [x, y] = [c.u0 + i * STEP, c.w0 + j * STEP];
      if (!disc(least - 0.3).every(([p, q]) => !c.at(x + p, y + q).length)) continue;
      let round = 0;
      for (let d = least + 0.5; d <= most + 0.7 && round < 0.85; d += STEP) round = Math.max(round, ring(d).filter(([p, q]) => c.at(x + p, y + q).length).length / 16);
      if (round >= 0.85) found.push({ x, y, held: round });
    }
  return apart(found, [2 * least, 2 * least]);
}
/** Whether it stands by itself, and how large the ground under it is. */
export function stands(s) {
  const c = s.columns(2);
  const foot = [];
  let [m, mx, my] = [0, 0, 0];
  for (let i = 0; i < c.nu; i++)
    for (let j = 0; j < c.nw; j++)
      for (const [from, to] of c.spans[i * c.nw + j]) {
        const [x, y] = [c.u0 + i * STEP, c.w0 + j * STEP];
        if (from < s.lo[2] + 0.1) foot.push([x, y]);
        m += to - from;
        mx += x * (to - from);
        my += y * (to - from);
      }
  const [x, y] = [mx / m, my / m];
  // It tips over if everything it stands on is to one side.
  const steady = Array.from({ length: 24 }, (_, k) => (k * Math.PI) / 12).every((t) => foot.some(([p, q]) => (p - x) * Math.cos(t) + (q - y) * Math.sin(t) > 2));
  return { steady, area: foot.length * STEP * STEP, volume: m * STEP * STEP, center: [x, y] };
}
/** The part of the shape that is thinner than it should be, seen along the three axes. Where a line only cuts off a corner, its neighbours are much longer or shorter: that is no thin wall. */
export const thin = (s, least) =>
  Math.max(...[0, 1, 2].map((axis) => {
    const { spans, nw } = s.columns(axis);
    const near = (k, [a, b]) => (spans[k] ?? []).some(([c, d]) => Math.abs(d - c - (b - a)) < 0.15 && c < b && a < d);
    let [n, bad] = [0, 0];
    spans.forEach((list, k) => {
      for (const x of list) {
        n++;
        if (x[1] - x[0] < least && (near(k - 1, x) || near(k + 1, x)) && (near(k - nw, x) || near(k + nw, x))) bad++;
      }
    });
    return bad / (n || 1);
  }));
/** How high a closed room is in which something a by b wide lies flat, whichever way round. */
export function chamber(s, a, b) {
  const c = s.columns(2);
  const mid = [(s.lo[0] + s.hi[0]) / 2, (s.lo[1] + s.hi[1]) / 2];
  const FINE = 0.1;
  const n = Math.ceil(s.size[2] / FINE);
  let most = 0;
  for (const place of [box(a, b), box(b, a)])
    for (let x = -8; x <= 8; x += STEP)
      for (let y = -8; y <= 8; y += STEP) {
        const full = new Uint8Array(n);
        for (const [p, q] of place) {
          for (const [from, to] of c.at(mid[0] + x + p, mid[1] + y + q)) full.fill(1, Math.max(0, Math.round((from - s.lo[2]) / FINE)), Math.round((to - s.lo[2]) / FINE));
          if (!full.includes(0)) break;
        }
        // Open to the outside does not count.
        const [first, last] = [full.indexOf(1), full.lastIndexOf(1)];
        for (let i = first, run = 0; i <= last && first >= 0; i++) most = Math.max(most, (run = full[i] ? 0 : run + 1));
      }
  return Math.round(most * FINE * 10) / 10;
}
