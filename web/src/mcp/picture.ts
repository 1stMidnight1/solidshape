/** Pictures of the model, drawn without a graphics chip. */
import * as THREE from 'three';
import { isSketch } from '../app/rows';
import { copiesIn, dress } from '../features/simple';
import type { AppState, SelectionItem, Vec3 } from '../types';
import { bodyModel, findEdge, findFace, partOutline, type BodyModel } from '../viewer/bodyModel';
import { seedOf } from '../viewer/copies';
import { curvePoints, isDrawn } from '../viewer/sketchGeom';
import { toThree, uprightView, VIEWS, type StandardView } from '../viewer/rig';
import { drawnSketch, resolveAll, sketchNamed, wayOf, type Ref } from './refs';

declare const toPng: (width: number, height: number, pixels: Uint8Array) => string;

type Color = [number, number, number];
const hex = (c: string): Color => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as Color;
const [PAPER, EDGE, DRAWN, PICKED, CUT]: Color[] = [[255, 255, 255], [30, 34, 40], [40, 90, 200], [255, 130, 0], [226, 190, 146]];
const PART = '#8fa9bd';
/** Dots per pixel and side; they are mixed for smooth edges. */
const FINE = 2;

class Sheet {
  readonly w: number;
  readonly h: number;
  private readonly dots: Uint8Array;
  private readonly depth: Float32Array;
  /** Where a section goes through solid material. */
  private readonly solid: Uint8Array;
  constructor(readonly width: number, readonly height: number) {
    [this.w, this.h] = [width * FINE, height * FINE];
    this.dots = new Uint8Array(this.w * this.h * 3);
    for (let i = 0; i < this.dots.length; i++) this.dots[i] = PAPER[i % 3];
    this.depth = new Float32Array(this.w * this.h).fill(-Infinity);
    this.solid = new Uint8Array(this.w * this.h);
  }
  private dot(i: number, c: Color, clear: number) {
    for (let k = 0; k < 3; k++) this.dots[i * 3 + k] = clear >= 1 ? c[k] : this.dots[i * 3 + k] * (1 - clear) + c[k] * clear;
  }
  /** Three corners as x, y, depth; `light` at each of them. */
  triangle(p: number[], light: number[], c: Color, clear: number, solid = false) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) return;
    const [x0, x1] = [Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), Math.min(this.w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))];
    const [y0, y1] = [Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), Math.min(this.h - 1, Math.floor(Math.max(ay, by, cy) - 0.5))];
    const shade: Color = [0, 0, 0];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
        const v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
        const w = 1 - u - v;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        const z = u * az + v * bz + w * cz;
        const i = y * this.w + x;
        if (z <= this.depth[i]) continue;
        if (clear >= 1) this.depth[i] = z;
        this.solid[i] = Number(solid);
        const l = u * light[0] + v * light[1] + w * light[2];
        for (let k = 0; k < 3; k++) shade[k] = Math.min(255, c[k] * l);
        this.dot(i, shade, clear);
      }
    }
  }
  /** Nothing behind the cut is seen through it. */
  close() {
    for (let i = 0; i < this.solid.length; i++) if (this.solid[i]) this.depth[i] = Infinity;
  }
  /** `lift`: how much nearer it counts, so that an edge is not lost in its own faces. */
  line(a: THREE.Vector3, b: THREE.Vector3, c: Color, thick: number, lift: number) {
    const n = Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))) || 1;
    if (n > 40000) return;
    const r = (thick * FINE) / 2;
    for (let s = 0; s <= n; s++) {
      const [x, y, z] = [a.x + ((b.x - a.x) * s) / n, a.y + ((b.y - a.y) * s) / n, a.z + ((b.z - a.z) * s) / n + lift];
      for (let j = Math.ceil(y - r - 0.5); j <= y + r - 0.5; j++) {
        for (let i = Math.ceil(x - r - 0.5); i <= x + r - 0.5; i++) {
          if (i < 0 || j < 0 || i >= this.w || j >= this.h || z < this.depth[j * this.w + i]) continue;
          this.dot(j * this.w + i, c, 1);
        }
      }
    }
  }
  png(): string {
    const out = new Uint8Array(this.width * this.height * 4);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const at = (y * this.width + x) * 4;
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) sum += this.dots[((y * FINE + j) * this.w + x * FINE + i) * 3 + k];
          out[at + k] = sum / FINE ** 2;
        }
        out[at + 3] = 255;
      }
    }
    return toPng(this.width, this.height, out);
  }
}

export interface Shot {
  view?: string | Vec3;
  parts?: string[];
  sketches?: string[] | boolean;
  highlight?: Ref | Ref[];
  zoom_to?: Ref | Ref[];
  section?: { plane: 'x' | 'y' | 'z'; at: number; flip?: boolean };
  width?: number;
  height?: number;
}

const NAMED = Object.keys(VIEWS).filter((v) => v !== 'initial');
function turnOf(view: Shot['view']): THREE.Quaternion {
  if (Array.isArray(view)) return uprightView(wayOf(view).v);
  const name = String(view ?? 'iso').toLowerCase().replace(/^isometric$/, 'iso');
  if (!NAMED.includes(name)) throw new Error(`There is no view “${view}”. Use ${NAMED.join(', ')}, or three numbers for the direction from the model to the eye.`);
  return VIEWS[name as StandardView]();
}
/** Points a thing is made of, to turn to it. */
function pointsOf(i: SelectionItem, state: AppState, models: BodyModel[]): THREE.Vector3[] {
  if (i.kind === 'body') return models.filter((m) => m.snap.name === i.body).flatMap((m) => [m.box.min, m.box.max]);
  if (i.kind === 'edge') return findEdge(models, i)?.e.segs ?? [];
  if (i.kind === 'face') {
    const f = findFace(models, i);
    if (!f) return [];
    const pos = f.m.geometry.getAttribute('position').array;
    const out: THREE.Vector3[] = [];
    for (let t = 0; t < f.m.faceOf.length; t++) if (f.m.faceOf[t] === f.face) for (let k = 0; k < 3; k++) out.push(new THREE.Vector3(pos[t * 9 + k * 3], pos[t * 9 + k * 3 + 1], pos[t * 9 + k * 3 + 2]));
    return out;
  }
  if (i.sketch != null) return linesOf(state, i.sketch, i.ref).flat();
  return i.point ? [toThree(i.point)] : [];
}
/** The curves of a sketch in space, as pairs of points; only one of them with `ref`. */
function linesOf(state: AppState, id: number, ref?: string): [THREE.Vector3, THREE.Vector3][] {
  const k = drawnSketch(state, id);
  if (!k) return [];
  const chain = (pts: THREE.Vector3[]) => pts.slice(1).map((p, n) => [pts[n], p] as [THREE.Vector3, THREE.Vector3]);
  return [
    ...(k.detail.curves || []).filter((c) => isDrawn(c) && !c.construction && (!ref || String(c.id) === ref)).flatMap((c) => chain(curvePoints(c).map((p) => k.basis.to3(p)))),
    ...(k.detail.wires || []).filter((w) => !ref || w.id === ref).flatMap((w) => chain((w.pts || [w.start, w.end]).map(toThree))),
  ];
}

export function picture(state: AppState, o: Shot): string {
  const [width, height] = [o.width, o.height].map((n, i) => Math.round(Math.max(200, Math.min(2000, Number(n) || [1000, 750][i]))));
  const wanted = o.parts && new Set(resolveAll(o.parts.map((p) => (/^part:/.test(p) ? p : `part:${p}`)), state).map((i) => i.body));
  const seen = state.bodies.filter((b) => (wanted ? wanted.has(b.name) : state.isolated ? state.isolated.includes(b.name) : b.visible));
  const models = dress(seen, copiesIn(state.timeline)).map(bodyModel);
  const drawn = state.timeline.filter((t) => !t.auto && isSketch(t) && !t.suppressed && !t.rolled_back);
  // Sketches nothing was built on yet are there to be seen.
  const sketches = Array.isArray(o.sketches) ? o.sketches.map((n) => sketchNamed(state, n).id) : o.sketches === false ? [] : drawn.filter((t) => o.sketches === true || t.id === state.activeSketch || !state.timeline.some((x) => x.parentIds?.includes(t.id) || x.parents?.includes(t.name))).map((t) => t.id);
  const lines = sketches.flatMap((id) => linesOf(state, id));
  const picked = resolveAll(o.highlight, state);
  const near = resolveAll(o.zoom_to, state);

  const turn = turnOf(o.view);
  const away = turn.clone().invert();
  const flat = (p: THREE.Vector3) => p.clone().applyQuaternion(away);
  const frame = new THREE.Box3();
  const corners = (m: BodyModel) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new THREE.Vector3(k & 1 ? m.box.max.x : m.box.min.x, k & 2 ? m.box.max.y : m.box.min.y, k & 4 ? m.box.max.z : m.box.min.z));
  const all = near.length ? near.flatMap((i) => pointsOf(i, state, models)) : [...models.filter((m) => !m.box.isEmpty()).flatMap(corners), ...lines.flat()];
  for (const p of all) frame.expandByPoint(flat(p));
  if (frame.isEmpty()) throw new Error('There is nothing to see yet.');
  const [w, h] = [Math.max(frame.max.x - frame.min.x, 1e-3), Math.max(frame.max.y - frame.min.y, 1e-3)];
  // What is turned to keeps some of its surroundings.
  const scale = Math.min(width / w, height / h) * (near.length ? 0.45 : 0.9) * FINE;
  const mid = frame.getCenter(new THREE.Vector3());
  const sheet = new Sheet(width, height);
  const put = (p: THREE.Vector3) => {
    const q = flat(p);
    return new THREE.Vector3((q.x - mid.x) * scale + sheet.w / 2, sheet.h / 2 - (q.y - mid.y) * scale, q.z * scale);
  };

  // The half between the eye and the plane goes.
  const eye = new THREE.Vector3(0, 0, 1).applyQuaternion(turn);
  const across = o.section && toThree(wayOf(o.section.plane).v);
  const cut = o.section && across && { v: across, at: Number(o.section.at) || 0, side: (across.dot(eye) < -1e-6 ? -1 : 1) * (o.section.flip ? -1 : 1) };
  /** Whether the section leaves a point. */
  const past = (p: THREE.Vector3) => (cut ? (p.dot(cut.v) - cut.at) * cut.side : -1);
  const light = new THREE.Vector3(0.35, 0.55, 0.76).normalize();
  const bright = (n: THREE.Vector3, inside: boolean) => (inside ? 0.45 : 0.42) + (inside ? 0.25 : 0.68) * Math.max(0, n.dot(light));
  const faces = new Map<string, Set<number>>();
  const whole = new Set<string>();
  for (const i of picked) {
    if (i.kind === 'body') whole.add(i.body!);
    const f = i.kind === 'face' ? findFace(models, i) : null;
    if (f) faces.set(f.m.snap.name, (faces.get(f.m.snap.name) ?? new Set()).add(f.face));
  }
  /** Where the section goes through the faces. */
  const rim: [THREE.Vector3, THREE.Vector3][] = [];
  // What one can see through comes last.
  for (const m of [...models].sort((a, b) => b.snap.opacity - a.snap.opacity)) {
    const [pos, nor] = [m.geometry.getAttribute('position').array, m.geometry.getAttribute('normal').array];
    const base = hex(m.snap.color ?? PART);
    const paint = new Map(Object.entries(m.snap.faceColors ?? {}).map(([k, c]) => [Number(k), hex(c)]));
    const mine = faces.get(m.snap.name);
    const ps = [0, 1, 2].map(() => new THREE.Vector3());
    for (let t = 0; t < m.faceOf.length; t++) {
      for (let k = 0; k < 3; k++) ps[k].fromArray(pos, t * 9 + k * 3);
      let poly = ps.map((p, k) => ({ p, n: new THREE.Vector3().fromArray(nor, t * 9 + k * 3) }));
      if (cut) {
        const kept: typeof poly = [];
        const ends: THREE.Vector3[] = [];
        poly.forEach((a, k) => {
          const b = poly[(k + 1) % poly.length];
          const [da, db] = [past(a.p), past(b.p)];
          if (da <= 0) kept.push(a);
          if (da * db < 0) {
            const p = a.p.clone().lerp(b.p, da / (da - db));
            kept.push({ p, n: a.n.clone().lerp(b.n, da / (da - db)) });
            ends.push(p);
          }
        });
        if (ends.length === 2) rim.push([ends[0], ends[1]]);
        poly = kept;
        if (poly.length < 3) continue;
      }
      const spots = poly.map(({ p }) => put(p));
      const back = (spots[1].x - spots[0].x) * (spots[2].y - spots[0].y) - (spots[1].y - spots[0].y) * (spots[2].x - spots[0].x) > 0;
      const face = m.faceOf[t];
      const inside = back && m.snap.volumeMm3 != null;
      const color = inside && cut ? CUT : mine?.has(face) || whole.has(m.snap.name) ? PICKED : paint.get(seedOf(face)) ?? base;
      const lit = poly.map(({ n }) => (inside && cut ? 1 : bright(n.applyQuaternion(away).multiplyScalar(back ? -1 : 1), inside)));
      for (let k = 1; k + 1 < poly.length; k++) sheet.triangle([0, k, k + 1].flatMap((j) => spots[j].toArray()), [0, k, k + 1].map((j) => lit[j]), color, m.snap.opacity, Boolean(inside && cut));
    }
  }
  const lift = 1.5 * FINE;
  for (const [a, b] of rim) sheet.line(put(a), put(b), EDGE, 1.4, lift);
  sheet.close();
  for (const m of models) {
    const { sharp, tangent } = partOutline(m);
    for (const [list, c] of [[tangent, [120, 128, 138]], [sharp, EDGE]] as Array<[Float32Array, Color]>)
      for (let i = 0; i < list.length; i += 6) {
        const [a, b] = [new THREE.Vector3().fromArray(list, i), new THREE.Vector3().fromArray(list, i + 3)];
        const [da, db] = [past(a), past(b)];
        if (da > 0 && db > 0) continue;
        if (da > 0) a.lerp(b, da / (da - db));
        else if (db > 0) b.lerp(a, db / (db - da));
        sheet.line(put(a), put(b), c, c === EDGE ? 1.4 : 0.8, lift);
      }
  }
  for (const [a, b] of lines) sheet.line(put(a), put(b), DRAWN, 1.6, 2 * lift);
  for (const i of picked) {
    if (i.kind === 'edge') {
      const segs = findEdge(models, i)?.e.segs ?? [];
      for (let k = 0; k < segs.length; k += 2) sheet.line(put(segs[k]), put(segs[k + 1]), PICKED, 4, 1e9);
    } else if (i.sketch != null && i.kind !== 'sketchPoint') for (const [a, b] of linesOf(state, i.sketch, i.ref)) sheet.line(put(a), put(b), PICKED, 3.5, 1e9);
    else if (i.point && i.kind !== 'face') sheet.line(put(toThree(i.point)), put(toThree(i.point)), PICKED, 11, 1e9);
  }
  // Which way the axes run, in the lower left corner.
  const home = new THREE.Vector3(38 * FINE, sheet.h - 38 * FINE, 0);
  for (const [v, c] of [[[1, 0, 0], [220, 50, 50]], [[0, 1, 0], [40, 160, 60]], [[0, 0, 1], [50, 90, 230]]] as Array<[Vec3, Color]>) {
    const q = flat(toThree(v));
    sheet.line(home, home.clone().add(new THREE.Vector3(q.x, -q.y, 0).multiplyScalar(26 * FINE)), c, 2.5, 1e9);
  }
  return sheet.png();
}
