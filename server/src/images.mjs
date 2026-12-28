import fs from 'node:fs';
import path from 'node:path';
import { readZip } from './scfile.mjs';

/** Pictures in a design. The engine has no command that lists them, but the file it writes is a zip that holds them. */

const ORIGIN = {
  XY: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 1, 0] },
  XZ: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 0, 1] },
  YZ: { origin: [0, 0, 0], x_dir: [0, 1, 0], y_dir: [0, 0, 1] },
};
const place = (f, [x, y]) => f.origin.map((o, i) => o + f.x_dir[i] * x + f.y_dir[i] * y);

/** Leaves out points that a straight line between their neighbours would do for. */
function thin(pts) {
  if (!pts || pts.length < 60) return pts;
  const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
  const slack = Math.max(1e-4, Math.hypot(...hi.map((h, k) => h - lo[k])) * 5e-5);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  // Never further apart than this, so that every curve stays smooth.
  const step = Math.ceil(pts.length / 48);
  for (let i = 0; i < pts.length; i += step) keep[i] = 1;
  const at = [...keep.keys()].filter((i) => keep[i]);
  const todo = at.slice(1).map((b, i) => [at[i], b]);
  while (todo.length) {
    const [a, b] = todo.pop();
    const d = pts[b].map((x, k) => x - pts[a][k]);
    const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    let far = slack;
    let mid = -1;
    for (let i = a + 1; i < b; i++) {
      const v = pts[i].map((x, k) => x - pts[a][k]);
      const u = Math.max(0, Math.min(1, (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / l2));
      const off = Math.hypot(...v.map((x, k) => x - d[k] * u));
      if (off > far) [far, mid] = [off, i];
    }
    if (mid < 0) continue;
    keep[mid] = 1;
    todo.push([a, mid], [mid, b]);
  }
  return pts.filter((_, i) => keep[i]);
}

/** Curves in space, which the engine only counts the points of: sketch id -> { curve id -> { pts, construction } }. */
export function readWires(file) {
  const doc = JSON.parse(readZip(file).get('document.json')().toString('utf8'));
  const out = {};
  for (const f of doc.features || []) {
    for (const w of f.sketch?.wires || []) (out[f.id] ||= {})[w.id] = { pts: thin(w.pts), ...(w.construction ? { construction: true } : {}) };
  }
  return out;
}

/**
 * The pictures of the design saved in `file`, with three corners each in space: bottom left, bottom right, top left.
 * `sketchOf(id)` gives an inspected sketch. Picture files are copied to `dir`.
 */
export function readImages(file, dir, sketchOf) {
  const zip = readZip(file);
  const doc = JSON.parse(zip.get('document.json')().toString('utf8'));
  return (doc.canvases || []).flatMap((c) => {
    const blob = c.image_blob && path.basename(c.image_blob);
    if (!blob || c.visible === false) return [];
    const copy = path.join(dir, blob);
    if (!fs.existsSync(copy)) fs.writeFileSync(copy, zip.get(c.image_blob)());
    let corners = null;
    const a = c.anchor;
    if (a) {
      const s = sketchOf(a.sketch);
      const frame = s?.world_plane;
      const at = (id) => s?.points?.find((p) => p.id === id)?.at;
      const [p, q, r] = [at(a.bottom_left), at(a.bottom_right), at(a.top_left)];
      if (frame?.origin && p && q && r) corners = [p, q, r].map((v) => place(frame, v));
    }
    if (!corners) {
      const frame = c.plane?.plane || ORIGIN[c.plane?.name];
      if (!frame) return [];
      const [w, h] = [c.width / 2, (c.height ?? (c.width * c.pixels[1]) / c.pixels[0]) / 2];
      const t = c.angle || 0;
      const flip = c.flip ? -1 : 1;
      const turn = (x, y) => place(frame, [c.center[0] + flip * x * Math.cos(t) - y * Math.sin(t), c.center[1] + flip * x * Math.sin(t) + y * Math.cos(t)]);
      corners = [turn(-w, -h), turn(w, -h), turn(-w, h)];
    }
    return [{ id: c.id, name: c.name, url: `/api/image/${blob}`, opacity: c.opacity ?? 1, sketch: a?.sketch ?? null, frame: a ? [a.bottom_left, a.bottom_right, a.top_left] : [], corners }];
  });
}
