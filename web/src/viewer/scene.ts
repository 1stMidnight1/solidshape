import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import type { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { settings } from '../settings';
import type { Callout, Frame, PictureItem, SelectionItem, SketchCurve, SketchDetail, Look, Vec2, Vec3 } from '../types';
import { arrange, lineGeometry, TURN, turnGeometry, type Batch, type Part } from './batch';
import { RUN, findEdge, findFace, ownerFeature, type BodyModel } from './bodyModel';
import { patternOf } from './copies';
import { definedCurves } from './defined';
import { CameraRig, VIEWS, toThree } from './rig';
import { Basis, COARSE, curvePoints, dist2, finer, hiddenPoints, isDrawn, isImprint, ownRegions, regionGeometry, sketchRegions } from './sketchGeom';

export interface SceneTheme {
  background: string;
  part: string;
  edge: string;
  planeBorder: string;
  /** A light background asks for dark lines and letters. */
  light: boolean;
}

export const COLORS = {
  select: '#f0a41e',
  hover: '#f5c48a',
  sketchFree: '#4a90e2',
  sketchDefined: '#ffffff',
  sketchDone: '#8c8f91',
  sketchPlane: '#8fc1e8',
  ghostAdd: '#e8b45c',
  ghostCut: '#d98a6a',
  /** Letters, and the tint over closed regions. */
  ink: '#ffffff',
};
/** Chooses the colors that have to stand out from the background. */
export const setInk = (light: boolean) => void Object.assign(COLORS, light ? { hover: '#d77f12', sketchFree: '#2a6fc9', sketchDefined: '#101311', sketchDone: '#6d7470', sketchPlane: '#3f86c2', ink: '#2b302c' } : { hover: '#f5c48a', sketchFree: '#4a90e2', sketchDefined: '#ffffff', sketchDone: '#8c8f91', sketchPlane: '#8fc1e8', ink: '#ffffff' });
/** Pixels drawn for each one of the page. */
const density = () => Math.min(window.devicePixelRatio || 1, { sharp: 2.5, balanced: 1.5, fast: 1 }[settings().quality]);

export interface PlaneDraw {
  name: string;
  frame: Frame;
  half: number;
  /** Not made yet: the plane a dialog is about to add. */
  faint?: boolean;
}
export interface SketchDraw {
  id: number;
  name: string;
  detail: SketchDetail;
  basis: Basis;
}
/** How a picked entity shows: under the cursor, selected, or an entry of an open dialog. */
export type MarkStyle = 'hover' | 'select' | 'dialog' | 'outline';
export interface Mark {
  item: SelectionItem;
  style: MarkStyle;
  /** Leaves a picked region nearly clear, so a cut can be seen into. */
  faint?: boolean;
}

/** What a section view cuts away: everything behind one of the planes, but not the parts in `free`. */
export interface Cut {
  planes: THREE.Plane[];
  free: Set<string>;
  /** Shows where the part that is gone was. */
  ghost: boolean;
}
export const NO_CUT: Cut = { planes: [], free: new Set(), ghost: false };
const NONE: THREE.Plane[] = [];
export const cutsOf = (cut: Cut, m: BodyModel) => (cut.free.has(m.snap.name) ? NONE : cut.planes);

const raw = (hex: string) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);

/** Canvas width over height, shared by every shaded material. */
const ASPECT = { value: 1.5 };

/** Materials by what they look like. Nothing changes one after it was made, so whatever looks the same shares it. */
const materials = new Map<string, THREE.Material>();
const shared = new WeakSet<THREE.Material>();
function material<M extends THREE.Material>(look: unknown[], make: () => M): M {
  const key = JSON.stringify(look);
  const hit = materials.get(key) as M | undefined;
  if (hit) return hit;
  if (materials.size > 400) materials.clear();
  const made = make();
  shared.add(made);
  materials.set(key, made);
  return made;
}
const clipKey = (clip: THREE.Plane[] = NONE) => clip.map((p) => [p.normal.x, p.normal.y, p.normal.z, p.constant]);

/** What a preview volume is drawn in: first where it is, then its colour. */
type Pass = 'depth' | 'walls' | 'ends' | 'mark';
function shaded(base: string | null, opacity: number, clip: THREE.Plane[], pass?: Pass): THREE.ShaderMaterial {
  return material(['shaded', base, opacity, clipKey(clip), pass], () => {
    const mat = shade(base, opacity, clip, pass === 'mark' ? 0.33 : 0);
    if (!pass) return mat;
    mat.transparent = true;
    mat.depthWrite = pass === 'depth';
    if (pass === 'mark') {
      mat.polygonOffsetFactor = 0.5;
      mat.polygonOffsetUnits = 1;
      return mat;
    }
    mat.colorWrite = pass !== 'depth';
    if (pass === 'depth') {
      mat.stencilWrite = true;
      mat.stencilRef = 1;
      mat.stencilZPass = THREE.ReplaceStencilOp;
    }
    if (pass === 'ends') {
      covered(mat);
      mat.depthFunc = THREE.AlwaysDepth;
    }
    return mat;
  });
}

/** Part shading as sampled from Onshape: a light fixed to the camera, up and to the right. Without a colour each corner brings its own. */
function shade(base: string | null, opacity: number, clip: THREE.Plane[], soft: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: base ? {} : { TINTED: '' },
    uniforms: { base: { value: raw(base ?? '#fff') }, opacity: { value: opacity }, aspect: ASPECT, soft: { value: soft } },
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      varying vec3 vN;
      varying vec2 vAt;
      uniform float aspect;
      #ifdef TINTED
        attribute vec4 tint;
        varying vec3 vTint;
      #endif
      void main() {
        #ifdef TINTED
          vTint = tint.rgb;
        #endif
        #include <begin_vertex>
        #include <project_vertex>
        #include <clipping_planes_vertex>
        vN = normalMatrix * normal;
        vAt = gl_Position.xy / gl_Position.w * vec2(aspect, 1.0);
      }`,
    fragmentShader: `
      uniform float opacity;
      uniform float soft;
      varying vec3 vN;
      varying vec2 vAt;
      #ifdef TINTED
        varying vec3 vTint;
        #define base vTint
      #else
        uniform vec3 base;
      #endif
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        float i = mix(0.552 + dot(n, vec3(0.184, 0.253, 0.418)), 1.0, soft);
        // The lamp hangs in front of the screen, so its glint moves across flat faces too.
        vec3 h = normalize(vec3(0.242 - 0.305 * vAt.x, 0.242 - 0.305 * vAt.y, 0.94));
        float glint = max(0.0, 0.39 * pow(max(dot(n, h), 0.0), 28.0) - 0.04);
        gl_FragColor = vec4(base * clamp(i, 0.2, 1.05) + glint, opacity);
      }`,
    side: THREE.DoubleSide,
    transparent: opacity < 1,
    depthWrite: opacity >= 1,
    polygonOffset: true,
    // Where a see-through part touches a solid one, its face stays behind that of the other, or the two would show in patches.
    polygonOffsetFactor: opacity < 1 ? 3 : 1.5,
    polygonOffsetUnits: opacity < 1 ? 16 : 2,
    clipping: clip.length > 0,
    clippingPlanes: clip,
  });
}

/** Faces without shading: they only cover what is behind them. */
const blank = (color: string, clip: THREE.Plane[]) =>
  material(['blank', color, clipKey(clip)], () => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2, clippingPlanes: clip }));

/** Millimetres between the lines that hatch a cut face; follows the zoom. */
const GRAIN = { value: 1 };

/** Where a plane goes through a body, as pairs of points. */
function slice(m: BodyModel, plane: THREE.Plane): number[] {
  const P = m.geometry.getAttribute('position').array;
  const { x, y, z } = plane.normal;
  const out: number[] = [];
  if (!m.box.intersectsPlane(plane)) return out;
  for (let t = 0; t < P.length; t += 9) {
    // Most of the part is nowhere near.
    if (t % (RUN * 9) === 0 && !m.runs[t / (RUN * 9)].intersectsPlane(plane)) {
      t += (RUN - 1) * 9;
      continue;
    }
    const d = [0, 3, 6].map((k) => x * P[t + k] + y * P[t + k + 1] + z * P[t + k + 2] + plane.constant || 1e-9);
    if (d[0] > 0 === d[1] > 0 && d[1] > 0 === d[2] > 0) continue;
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      if (d[k] > 0 === d[j] > 0) continue;
      const u = d[k] / (d[k] - d[j]);
      for (let c = 0; c < 3; c++) out.push(P[t + k * 3 + c] + (P[t + j * 3 + c] - P[t + k * 3 + c]) * u);
    }
  }
  return out;
}

/**
 * Closes a body where a section plane goes through it. Triangles from one point to every piece of the
 * outline flip a stencil bit, which leaves it set just inside; the plane is then painted there.
 */
function cap(outline: number[], plane: THREE.Plane, others: THREE.Plane[], color: string, order: number): THREE.Mesh[] {
  const fan: number[] = [];
  for (let i = 0; i < outline.length; i += 6) fan.push(outline[0], outline[1], outline[2], ...outline.slice(i, i + 6));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(fan, 3));
  // Clipped like the paint, or what the paint leaves out would keep its bit and show up in the next cap.
  const count = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ clippingPlanes: others, side: THREE.DoubleSide, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilWriteMask: 2, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.InvertStencilOp }));
  count.renderOrder = order;

  const box = new THREE.Box3().setFromArray(outline);
  const half = box.getSize(new THREE.Vector3()).length() / 2 + 1;
  const mid = plane.projectPoint(box.getCenter(new THREE.Vector3()), new THREE.Vector3());
  const paint = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2, half * 2),
    new THREE.ShaderMaterial({
      uniforms: { base: { value: raw(color) }, grain: GRAIN },
      vertexShader: `
        #include <clipping_planes_pars_vertex>
        varying vec2 vAt;
        void main() {
          #include <begin_vertex>
          #include <project_vertex>
          #include <clipping_planes_vertex>
          vAt = position.xy;
        }`,
      fragmentShader: `
        uniform vec3 base;
        uniform float grain;
        varying vec2 vAt;
        #include <clipping_planes_pars_fragment>
        void main() {
          #include <clipping_planes_fragment>
          float v = (vAt.x + vAt.y) / grain;
          float w = fwidth(v);
          float line = 1.0 - smoothstep(w * 0.4, w * 1.4, abs(fract(v) - 0.5));
          vec3 c = mix(base, vec3(0.83, 0.73, 0.55), 0.55);
          gl_FragColor = vec4(mix(c, c * 0.62, line), 1.0);
        }`,
      side: THREE.DoubleSide,
      clipping: others.length > 0,
      clippingPlanes: others,
      stencilWrite: true,
      stencilRef: 2,
      stencilFuncMask: 2,
      stencilWriteMask: 2,
      stencilFunc: THREE.EqualStencilFunc,
      stencilFail: THREE.ZeroStencilOp,
      stencilZFail: THREE.ZeroStencilOp,
      stencilZPass: THREE.ZeroStencilOp,
    })
  );
  paint.position.copy(mid);
  paint.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), plane.normal);
  paint.renderOrder = order + 0.001;
  for (const o of [count, paint]) o.frustumCulled = false;
  return [count, paint];
}

interface LineOpts {
  width?: number;
  opacity?: number;
  through?: boolean;
  dashed?: boolean;
  /** Longer dashes, for tangent edges. */
  phantom?: boolean;
  /** Only where something is in front. */
  hidden?: boolean;
  order?: number;
  clip?: THREE.Plane[];
  /** Drawn after the see-through planes, which would tint it otherwise. */
  late?: boolean;
  /** Only where a preview volume is in front. */
  covered?: boolean;
  /** Painted onto the background before the parts, so it never tints them. */
  under?: boolean;
  /** The points belong to a part: they stay on the graphics card as long as its shape does. */
  kept?: boolean;
  /** The geometry comes from `turnGeometry`. */
  turn?: boolean;
}
const partLines = new WeakMap<ArrayLike<number>, THREE.BufferGeometry>();
function fatLines(pos: ArrayLike<number>, color: string, o: LineOpts = {}): LineSegments2 | null {
  if (!pos.length) return null;
  let geo = o.kept ? partLines.get(pos) : undefined;
  if (!geo) {
    geo = lineGeometry([pos]);
    if (o.kept) partLines.set(pos, geo);
  }
  return drawLines(geo, color, o);
}
/** Curves in dashes that start anew with each of them, so that what marks a curve covers its dashes and leaves its gaps. */
function dashLines(curves: number[][], color: string, o: LineOpts): LineSegments2 | null {
  const pos = curves.flat();
  if (!pos.length) return null;
  const geo = lineGeometry([pos]);
  const from = new Float32Array(pos.length / 3);
  let i = 0;
  for (const c of curves) {
    let at = 0;
    for (let k = 0; k < c.length; k += 6) {
      from[i++] = at;
      at += Math.hypot(c[k + 3] - c[k], c[k + 4] - c[k + 1], c[k + 5] - c[k + 2]);
      from[i++] = at;
    }
  }
  const buffer = new THREE.InstancedInterleavedBuffer(from, 2, 1);
  geo.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(buffer, 1, 0));
  geo.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(buffer, 1, 1));
  return drawLines(geo, color, { ...o, dashed: true });
}
/** The same for points that are ready to be drawn. */
function drawLines(geo: THREE.BufferGeometry | null, color: string, o: LineOpts = {}): LineSegments2 | null {
  if (!geo || (geo as THREE.InstancedBufferGeometry).instanceCount === 0) return null;
  const { order, late, kept, ...look } = o;
  // Anything drawn over the model has to wait for the see-through volumes.
  const over = Boolean(late) || (order ?? 5) >= 8;
  const mat = material(['line', color, over, { ...look, clip: clipKey(o.clip) }], () => lineMaterial(color, o, over));
  const line = new LineSegments2(geo as LineSegmentsGeometry, mat);
  if ((o.dashed || o.phantom) && !geo.getAttribute('instanceDistanceStart')) line.computeLineDistances();
  line.userData.shared = Boolean(kept);
  line.renderOrder = order ?? 5;
  line.frustumCulled = false;
  return line;
}
const partTurns = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function turnsOf(m: BodyModel): THREE.BufferGeometry {
  let g = partTurns.get(m.geometry);
  if (!g) partTurns.set(m.geometry, (g = turnGeometry([m])));
  return g;
}
function lineMaterial(color: string, o: LineOpts, over: boolean): LineMaterial {
  const mat = new LineMaterial({
    color: new THREE.Color(color),
    linewidth: o.width ?? 1.3,
    transparent: (o.opacity ?? 1) < 1 || Boolean(o.through) || over,
    opacity: o.opacity ?? 1,
    depthTest: !o.through,
    depthWrite: false,
    dashed: Boolean(o.dashed || o.phantom),
    dashSize: o.phantom ? 11 : 6,
    gapSize: 4,
    clippingPlanes: o.clip ?? [],
  });
  if (o.hidden) mat.depthFunc = THREE.GreaterDepth;
  if (o.covered) covered(mat);
  if (o.turn) mat.onBeforeCompile = TURN;
  return mat;
}

/** Shows a material only where the nearest thing is a preview volume (see setGhosts). */
function covered(mat: THREE.Material) {
  mat.transparent = true;
  mat.depthFunc = THREE.GreaterDepth;
  mat.stencilWrite = true;
  mat.stencilRef = 1;
  mat.stencilFunc = THREE.EqualStencilFunc;
}

/** Edge lines float a hair towards the eye, so the facets of a curved face never swallow them. */
function lift(line: LineSegments2 | null): LineSegments2 | null {
  if (line) line.userData.lift = true;
  return line;
}

function flatFill(geo: THREE.BufferGeometry, color: string, opacity: number, o: LineOpts = {}): THREE.Mesh {
  const mat = material(['fill', color, opacity, o.through, o.covered, o.under, clipKey(o.clip)], () => {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, depthTest: !o.through, clippingPlanes: o.clip ?? [] });
    if (o.covered) covered(m);
    if (o.under) {
      // three.js draws everything marked transparent after the solid parts, whatever its order.
      m.transparent = false;
      m.blending = THREE.CustomBlending;
    }
    return m;
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = o.under ? -1 : o.order ?? 3;
  mesh.frustumCulled = false;
  return mesh;
}

const chain = (pts: THREE.Vector3[]) => {
  const out: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push(...pts[i].toArray(), ...pts[i + 1].toArray());
  return out;
};
/** Curves in space of a sketch, each with its points. */
const wires = new WeakMap<SketchDetail, Array<{ id: string; pts: THREE.Vector3[] }>>();
export function wiresOf({ detail }: { detail: SketchDetail }) {
  let all = wires.get(detail);
  if (!all) wires.set(detail, (all = (detail.wires || []).map((w) => ({ id: w.id, pts: (w.pts || [w.start, w.end]).map(toThree) }))));
  return all;
}
export const curve3 = (c: SketchCurve, basis: Basis, px?: number) => curvePoints(c, px).map((p) => basis.to3(p));
const radiusOf = (s: SketchDraw) => (s.detail.curves || []).reduce((r, c) => Math.max(r, c.radius ?? (c.major_at && c.center_at ? dist2(c.major_at as Vec2, c.center_at) : 0)), 0);

export function planeCorners(basis: Basis, half: number): THREE.Vector3[] {
  return [basis.to3([-half, half]), basis.to3([half, half]), basis.to3([half, -half]), basis.to3([-half, -half])];
}

function faceGeometry(m: BodyModel, test: (face: number) => boolean): THREE.BufferGeometry | null {
  const on = new Set([...new Set(m.faceOf)].filter(test));
  let n = 0;
  for (const f of m.faceOf) if (on.has(f)) n++;
  if (!n) return null;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const src = m.geometry.getAttribute(name).array;
    const out = new Float32Array(n * 9);
    let at = 0;
    for (let i = 0; i < m.faceOf.length; i++) {
      if (!on.has(m.faceOf[i])) continue;
      for (let k = i * 9; k < i * 9 + 9; k++) out[at++] = src[k];
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, 3));
  }
  return g;
}

/** Boundary of a set of faces: the edges with exactly one of them on a side. */
function faceBoundary(m: BodyModel, test: (face: number) => boolean): number[] {
  const out: number[] = [];
  const { sides } = m.snap.mesh;
  for (let i = 0; i < sides.length / 4; i++) if (test(sides[i * 4 + 2]) !== test(sides[i * 4 + 3])) out.push(...m.outline.subarray(i * 6, i * 6 + 6));
  return out;
}

type Label = { tex: THREE.CanvasTexture; w: number; h: number };
/** Names are drawn once: the outline of an open sketch is made anew with every line. */
const labels = new Map<string, Label>();
function labelTexture(text: string): Label {
  const hit = labels.get(text);
  if (hit) return hit;
  if (labels.size > 100) {
    for (const l of labels.values()) l.tex.dispose();
    labels.clear();
  }
  const k = 4;
  const c = document.createElement('canvas');
  const font = `600 ${18.5 * k}px "Open Sans", "Segoe UI", Arial, sans-serif`;
  const g = c.getContext('2d')!;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width / k) + 2;
  const h = 26;
  c.width = w * k;
  c.height = h * k;
  g.font = font;
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, k, (h * k) / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const made = { tex, w, h };
  labels.set(text, made);
  return made;
}

let discTexture: THREE.CanvasTexture | null = null;
/** Makes points round. */
function disc() {
  if (discTexture) return discTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.arc(16, 16, 15, 0, Math.PI * 2);
  g.fill();
  return (discTexture = new THREE.CanvasTexture(c));
}

/** Text over a leader with an arrowhead at its left end. */
function calloutTexture(text: string): { tex: THREE.CanvasTexture; w: number; h: number } {
  const k = 4;
  const c = document.createElement('canvas');
  const font = `600 ${16 * k}px "Open Sans", "Segoe UI", Arial, sans-serif`;
  const g = c.getContext('2d')!;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width / k) + 18;
  const h = 26;
  c.width = w * k;
  c.height = h * k;
  g.font = font;
  g.fillStyle = '#fff';
  g.textBaseline = 'alphabetic';
  g.fillText(text, 13 * k, (h - 8) * k);
  g.fillRect(8 * k, (h - 4.8) * k, (w - 8) * k, 1.6 * k);
  g.beginPath();
  g.moveTo(0, (h - 4) * k);
  g.lineTo(11 * k, (h - 8) * k);
  g.lineTo(11 * k, h * k);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, w, h };
}

/** Draws the Part Studio. Owns no state of its own: every setter replaces one layer. */
export class StudioScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private layers: Record<string, THREE.Group> = {};
  private labels: Array<{ mesh: THREE.Mesh; anchor: THREE.Vector3; x: THREE.Vector3; y: THREE.Vector3; w: number; h: number; dx: number; dy: number; /** Name of a plane, dimmed by the planes in front of it. */ shade?: number; /** Largest model size of a pixel of the label: from there on it shrinks with its plane. */ most?: number }> = [];
  private planeQuads: Array<{ basis: Basis; half: number }> = [];
  private batches: Batch[] = [];
  private seen = -1;
  private shaders = new WeakSet<object>();
  dirty = true;
  cut: Cut = NO_CUT;

  constructor(canvas: HTMLCanvasElement, private rig: CameraRig) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.localClippingEnabled = true;
    // The graphics card can take everything away, as after sleep or a new driver. three.js brings it back, but not onto the screen.
    canvas.addEventListener('webglcontextrestored', () => (this.dirty = true));
    this.renderer.setPixelRatio(density());
    for (const name of ['bodies', 'images', 'ghosts', 'planes', 'sketches', 'wires', 'active', 'marks', 'hover', 'callout']) {
      this.layers[name] = new THREE.Group();
      this.scene.add(this.layers[name]);
    }
  }

  dispose() {
    for (const k of Object.keys(this.layers)) this.clear(k);
    this.renderer.dispose();
  }

  resize(w: number, h: number) {
    this.renderer.setPixelRatio(density());
    this.renderer.setSize(w, h, false);
    ASPECT.value = w / Math.max(1, h);
    this.dirty = true;
  }

  private clear(layer: string) {
    const g = this.layers[layer];
    this.labels = this.labels.filter((l) => l.mesh.parent !== g);
    for (const o of [...g.children]) {
      g.remove(o);
      const mesh = o as THREE.Mesh;
      if (!mesh.userData.shared) mesh.geometry?.dispose();
      const mat = mesh.material as THREE.MeshBasicMaterial | undefined;
      if (mat && shared.has(mat)) continue;
      if (!mesh.userData.named) mat?.map?.dispose();
      mat?.dispose?.();
    }
    this.dirty = true;
    return g;
  }

  /** Shapes of parts on the graphics card. */
  private loaded = new Set<THREE.BufferGeometry>();

  /** Lets go of the shapes that nothing on screen uses any more. */
  private tidy() {
    const used = new Set<THREE.BufferGeometry>();
    for (const name of ['bodies', 'ghosts']) for (const o of this.layers[name].children) if (o.userData.shared) used.add((o as THREE.Mesh).geometry);
    for (const g of this.loaded) if (!used.has(g)) g.dispose();
    this.loaded = used;
  }

  private add(layer: string, ...objs: Array<THREE.Object3D | null>) {
    for (const o of objs) if (o) this.layers[layer].add(o);
    this.dirty = true;
  }

  setBackground(color: string) {
    this.scene.background = new THREE.Color(color);
    this.dirty = true;
  }

  setBodies(list: Array<Omit<Part, 'free'>>, { visualStyle: style, hiddenEdges, tangentEdges }: Look, edge: string) {
    this.clear('bodies');
    this.seen = -1;
    const flat = style === 'unshaded';
    const back = `#${(this.scene.background as THREE.Color).getHexString()}`;
    const line = flat ? COLORS.ink : edge;
    // Light on shaded faces, faint on blank ones.
    const hidden: [string, LineOpts] | undefined = hiddenEdges && (flat || style === 'shadedEdges') ? [flat ? COLORS.ink : '#e4e8ea', { hidden: true, order: 3.9, width: 1.1, opacity: flat ? 0.28 : 0.5 }] : undefined;
    const whole = this.cut.planes.length > 0;
    this.batches = arrange(list.map((p) => ({ ...p, free: whole && this.cut.free.has(p.m.snap.name) })), this.batches);
    const put = (o: THREE.Object3D | null) => {
      if (!o) return;
      o.userData.shared = true;
      o.frustumCulled = true;
      this.add('bodies', o);
    };
    for (const batch of this.batches) {
      const { opacity: own, free } = batch.parts[0];
      const clip = free ? NONE : this.cut.planes;
      const opacity = style === 'translucent' ? Math.min(own, 0.35) : own;
      if (!flat || opacity === 1) {
        const mesh = new THREE.Mesh(batch.faces(), flat ? blank(back, clip) : shaded(batch.color, opacity, clip));
        mesh.renderOrder = opacity < 1 ? 2 : 0;
        put(mesh);
      }
      // The opacity of a part is that of its faces. Its edges stay as they are, so they have to wait for the faces.
      const look: LineOpts = { clip, order: 4, late: opacity < 1, opacity: style === 'translucent' ? 0.85 : 1 };
      if (style !== 'shaded') {
        const edges = batch.lines(tangentEdges === 'visible' ? 'all' : 'sharp');
        const tangent = tangentEdges === 'phantom' ? batch.lines('tangent') : null;
        const draw = (color: string, look: LineOpts) => {
          put(lift(drawLines(edges, color, look)));
          put(lift(drawLines(tangent, color, { ...look, phantom: true })));
          put(lift(drawLines(batch.turns(), color, { ...look, turn: true, opacity: look.hidden ? look.opacity : 1 })));
        };
        draw(line, look);
        if (hidden) draw(hidden[0], { ...look, ...hidden[1] });
      }
      put(lift(drawLines(batch.lines('threads'), line, { ...look, width: 1, opacity: style === 'translucent' ? 0.175 : 0.5 })));
    }
    if (this.cut.planes.length) this.addCaps(list, line);
    this.tidy();
  }

  private addCaps(list: Array<{ m: BodyModel; color: string; opacity: number }>, edge: string) {
    let order = -0.9;
    for (const { m, color } of list) {
      const cuts = cutsOf(this.cut, m);
      for (const plane of cuts) {
        const others = cuts.filter((o) => o !== plane);
        const line = slice(m, plane);
        if (line.length) {
          // An open surface has no inside to close.
          if (m.snap.volumeMm3 != null) this.add('bodies', ...cap(line, plane, others, color, (order += 0.002)));
          this.add('bodies', lift(fatLines(line, edge, { width: 1.9, order: 4.1, clip: others })));
        }
        if (this.cut.ghost) {
          const gone = plane.clone().negate();
          this.add('bodies', fatLines(m.outline, '#e09a3c', { kept: true, width: 1, order: 4.2, clip: [gone], opacity: 0.75 }));
        }
      }
    }
  }

  /**
   * Translucent tool volumes and new bodies of a preview. `profiles` are the planes of the picked
   * sketch regions: a region shows through the walls of the volume, but its far end covers it.
   */
  setGhosts(list: Array<{ m: BodyModel; color: string; opacity: number; edge: string; cut?: boolean }>, profiles: Basis[] = []) {
    this.clear('ghosts');
    this.seen = -1;
    for (const { m, color, opacity, edge, cut } of list) {
      // Through solid walls no region shows.
      const whole = opacity >= 1;
      const order = whole ? 6.85 : 6.55;
      const ends = new Set(
        [...m.faces.values()]
          .filter((f) => {
            if (!f.plane_normal || !f.point) return false;
            const n = toThree(f.plane_normal);
            const p = toThree(f.point);
            const off = (b: Basis) => Math.abs(p.clone().sub(b.o).dot(b.n));
            return profiles.some((b) => Math.abs(n.dot(b.n)) > 0.999) && profiles.every((b) => Math.abs(n.dot(b.n)) < 0.999 || off(b) > 1e-3);
          })
          .map((f) => f.index)
      );
      // Depth first, then colour: only the nearest faces and edges of the volume show.
      for (const pass of ['depth', 'walls', 'ends'] as const) {
        const part = pass === 'depth' || !ends.size ? null : faceGeometry(m, (f) => ends.has(f) === (pass === 'ends'));
        if (pass === 'ends' && !part) continue;
        // The walls of a tool volume read denser than its ends: two of them lie behind each other.
        const solid = part && pass === 'walls' && !cut ? 1 - (1 - opacity) ** 1.7 : opacity;
        const mesh = new THREE.Mesh(part ?? m.geometry, shaded(color, solid, cutsOf(this.cut, m), pass));
        mesh.userData.shared = !part;
        mesh.renderOrder = pass === 'depth' ? 6 : pass === 'walls' && !whole ? 6.5 : 6.8;
        this.add('ghosts', mesh);
      }
      this.add('ghosts', lift(fatLines(m.outline, edge, { kept: true, order, clip: cutsOf(this.cut, m), opacity: 0.8 })));
      this.add('ghosts', lift(drawLines(turnsOf(m), edge, { turn: true, kept: true, order, clip: cutsOf(this.cut, m), opacity: 0.8 })));
    }
    this.tidy();
  }

  setPlanes(list: PlaneDraw[], border: string) {
    this.clear('planes');
    this.planeQuads = list.map((p) => ({ basis: new Basis(p.frame), half: p.half }));
    for (const p of list) this.addPlane('planes', p.name, new Basis(p.frame), [-p.half, -p.half, p.half, p.half], border, p.faint ? 0.07 : 0.1, 1.7, p.faint ? 0.7 : 1);
  }

  private addPlane(layer: string, label: string, basis: Basis, [x0, y0, x1, y1]: number[], border: string, fill: number, width = 1.5, strength = 1) {
    const c = [basis.to3([x0, y1]), basis.to3([x1, y1]), basis.to3([x1, y0]), basis.to3([x0, y0])];
    if (fill > 0) this.add(layer, flatFill(quad(c), '#8c8c8c', fill, { order: 1 }));
    this.add(layer, fatLines(chain([...c, c[0]]), border, { width, order: 4.5, opacity: (layer === 'planes' ? 0.44 : 0.55) * strength }));
    const { tex, w, h } = labelTexture(label);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: tex, color: COLORS.ink, transparent: true, side: THREE.DoubleSide, depthWrite: false })
    );
    mesh.userData.named = true;
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    mesh.quaternion.setFromRotationMatrix(basis.matrix());
    this.add(layer, mesh);
    this.labels.push({ mesh, anchor: c[0], x: basis.x, y: basis.y, w, h, dx: 1.5 + w / 2, dy: 0.5 - h / 2, shade: layer === 'planes' ? strength : undefined, most: Math.min((0.47 * Math.abs(x1 - x0)) / w, (0.24 * Math.abs(y1 - y0)) / h) });
    this.seen = -1;
  }

  setCallout(note: Callout | null) {
    this.clear('callout');
    if (!note) return;
    const basis = new Basis(note.frame);
    const { tex, w, h } = calloutTexture(note.text);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: tex, color: COLORS.ink, transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false })
    );
    mesh.renderOrder = 13;
    mesh.frustumCulled = false;
    mesh.quaternion.setFromRotationMatrix(basis.matrix());
    this.add('callout', mesh);
    this.labels.push({ mesh, anchor: basis.to3([note.at[0], note.at[1] + note.r]), x: basis.x, y: basis.y, w, h, dx: w / 2 - 23, dy: h / 2 - 3 });
    this.seen = -1;
  }

  setImages(list: PictureItem[]) {
    this.clear('images');
    for (const p of list) {
      const [a, b, d] = p.corners.map((c) => toThree(c));
      const c = b.clone().add(d).sub(a);
      const g = new THREE.BufferGeometry().setFromPoints([a, b, c, d]);
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const map = new THREE.TextureLoader().load(p.url, () => (this.dirty = true));
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      // Just in front of the face it lies on.
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, transparent: true, opacity: p.opacity, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      mesh.renderOrder = 2;
      this.add('images', mesh);
    }
  }

  /** One pixel in millimetres, rounded down to a power of two: how fine round curves are drawn. */
  private px = 1;
  /** Layers with round sketch curves, and how to draw them anew when that no longer does. */
  private rounds = new Map<string, { px: number; r: number; draw: () => void }>();
  private round(layer: string, list: SketchDraw[], draw: () => void) {
    this.px = 2 ** Math.floor(-Math.log2(this.rig.pose.ppm));
    this.rounds.set(layer, { px: this.px, r: Math.max(0, ...list.map(radiusOf)), draw });
  }

  private regions = (s: SketchDraw, list = sketchRegions(s.detail)) => list.map((r) => finer(r, s.detail.curves || [], this.px));

  setSketches(list: SketchDraw[]) {
    this.clear('sketches');
    this.round('sketches', list, () => this.setSketches(list));
    for (const s of list) {
      for (const r of this.regions(s)) {
        this.add('sketches', flatFill(regionGeometry(r, s.basis, 0), COLORS.ink, 0.13, { order: 3 }));
      }
      const solid: number[] = [];
      const dashed: number[][] = [];
      for (const c of s.detail.curves || []) {
        if (!isDrawn(c)) continue;
        const line = chain(curve3(c, s.basis, this.px));
        if (c.construction) dashed.push(line);
        else solid.push(...line);
      }
      for (const w of wiresOf(s)) solid.push(...chain(w.pts));
      this.add(
        'sketches',
        fatLines(solid, COLORS.sketchDone, { width: 1.4, order: 5, late: true }),
        dashLines(dashed, COLORS.sketchDone, { width: 1.1, order: 5, late: true })
      );
      const hidden = hiddenPoints(s.detail);
      // Of a Bezier curve only the ends lie on it.
      const pulls = new Set((s.detail.curves || []).flatMap((c) => (c.control ? (c.points || []).slice(1, -1) : []).map(String)));
      const ends = [
        ...(s.detail.points || []).filter((p) => /^p\d+$/.test(String(p.id)) && !hidden.has(String(p.id)) && !pulls.has(String(p.id)) && (!p.link || p.used) && p.at).map((p) => p.at!),
        ...(s.detail.curves || []).filter((c) => isDrawn(c) && !isImprint(c) && c.center_at && (c.type === 'circle' || c.type === 'arc' || c.type === 'ellipse')).map((c) => c.center_at!),
      ];
      if (ends.length) {
        const g = new THREE.BufferGeometry().setFromPoints(ends.map((at) => s.basis.to3(at)));
        const onFace = (s.detail.curves || []).some(isImprint);
        const dots = new THREE.Points(
          g,
          new THREE.PointsMaterial({ color: onFace ? '#16201c' : '#9a9c9e', size: 4.6 * this.renderer.getPixelRatio(), sizeAttenuation: false, alphaMap: disc(), alphaTest: 0.5, transparent: true, depthWrite: false })
        );
        dots.renderOrder = 5;
        dots.frustumCulled = false;
        dots.userData.lift = true;
        this.add('sketches', dots);
      }
    }
    this.seen = -1;
  }

  private activeId?: number;

  /** Curves in space that an open dialog is about to make. */
  setWires(list: Vec3[][], fine: Vec3[][] = []) {
    this.clear('wires');
    this.add('wires', fatLines(fine.flatMap((l) => chain(l.map(toThree))), COLORS.select, { width: 1, order: 11, opacity: 0.8 }));
    this.add('wires', fatLines(list.flatMap((l) => chain(l.map(toThree))), COLORS.select, { width: 2.2, order: 12, through: true }));
  }

  /** The sketch being edited: its plane outline, regions and curves, drawn through the model. */
  setActiveSketch(s: SketchDraw | null, rect: number[]) {
    this.clear('active');
    this.activeId = s?.id;
    this.round('active', s ? [s] : [], () => this.setActiveSketch(s, rect));
    if (!s) return;
    this.addPlane('active', s.name, s.basis, rect, COLORS.sketchPlane, 0);
    for (const r of this.regions(s)) {
      this.add('active', flatFill(regionGeometry(r, s.basis, 0), COLORS.ink, 0.17, { order: 8, through: true }));
    }
    const lines = { free: [] as number[][], done: [] as number[][], freeDash: [] as number[][], doneDash: [] as number[][] };
    const defined = definedCurves(s.detail);
    for (const c of s.detail.curves || []) {
      if (!isDrawn(c)) continue;
      const k = (defined.has(String(c.id)) ? 'done' : 'free') + (c.construction ? 'Dash' : '');
      lines[k as keyof typeof lines].push(chain(curve3(c, s.basis, this.px)));
    }
    const o = { order: 9, through: true };
    this.add(
      'active',
      fatLines(lines.free.flat(), COLORS.sketchFree, { ...o, width: 1.9 }),
      fatLines(lines.done.flat(), COLORS.sketchDefined, { ...o, width: 1.7 }),
      dashLines(lines.freeDash, COLORS.sketchFree, { ...o, width: 1.3 }),
      dashLines(lines.doneDash, COLORS.sketchDefined, { ...o, width: 1.2 })
    );
    this.seen = -1;
  }

  setMarks(layer: 'marks' | 'hover', marks: Mark[], models: BodyModel[], planes: PlaneDraw[], sketches: SketchDraw[]) {
    this.clear(layer);
    this.round(layer, marks.length ? sketches : [], () => this.setMarks(layer, marks, models, planes, sketches));
    for (const { item, style, faint } of marks) this.addMark(layer, item, style, models, planes, sketches, faint);
  }

  private addFaces(layer: string, m: BodyModel, test: (f: number) => boolean, style: MarkStyle) {
    const color = style === 'hover' ? COLORS.hover : COLORS.select;
    if (style === 'select' || style === 'dialog') {
      const g = faceGeometry(m, test);
      if (g) {
        const mesh = new THREE.Mesh(g, shaded(COLORS.select, style === 'select' ? 0.86 : 0.24, cutsOf(this.cut, m), 'mark'));
        mesh.renderOrder = 3;
        this.add(layer, mesh);
      }
    }
    const width = style === 'hover' ? 1.8 : 2.2;
    this.add(layer, fatLines(faceBoundary(m, test), color, { width, order: 12, through: true, clip: cutsOf(this.cut, m) }));
    // Round faces also get a line where they turn out of sight.
    this.add(layer, drawLines(turnGeometry([m], test), color, { turn: true, width, order: 12, through: true, clip: cutsOf(this.cut, m) }));
  }

  /** All that a simplified pattern draws. */
  private addCopies(layer: string, m: BodyModel, which: number, style: MarkStyle) {
    const clip = cutsOf(this.cut, m);
    const g = style === 'select' ? faceGeometry(m, (f) => patternOf(f) === which) : null;
    if (g) {
      const mesh = new THREE.Mesh(g, shaded(COLORS.select, 0.86, clip, 'mark'));
      mesh.renderOrder = 3;
      this.add(layer, mesh);
    }
    const from = m.outline.length / 6 - m.by!.length;
    const lines = m.outline.filter((_, i) => m.by![Math.floor(i / 6) - from] === which);
    this.add(layer, fatLines(lines, style === 'hover' ? COLORS.hover : COLORS.select, { width: style === 'hover' ? 1.8 : 2.2, order: 12, through: true, clip }));
  }

  private addMark(layer: string, item: SelectionItem, style: MarkStyle, models: BodyModel[], planes: PlaneDraw[], sketches: SketchDraw[], faint = false) {
    const hover = style === 'hover';
    const color = hover ? COLORS.hover : COLORS.select;
    if (item.kind === 'face') {
      const f = findFace(models, item);
      if (f) this.addFaces(layer, f.m, (x) => x === f.face, style);
    } else if (item.kind === 'edge') {
      const e = findEdge(models, item);
      if (e) {
        this.add(layer, fatLines(e.e.segs.flatMap((p) => p.toArray()), color, { width: hover ? 2.6 : 3.4, order: 12, through: true, clip: cutsOf(this.cut, e.m) }));
      }
    } else if ((item.kind === 'vertex' || (item.kind === 'sketchPoint' && item.sketch !== this.activeId) || item.kind === 'origin') && item.point) {
      const dot = new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([toThree(item.point)]),
        new THREE.PointsMaterial({ color, size: 9 * this.renderer.getPixelRatio(), sizeAttenuation: false, alphaMap: disc(), alphaTest: 0.5, transparent: true, depthWrite: false, depthTest: false })
      );
      dot.renderOrder = 13;
      dot.frustumCulled = false;
      this.add(layer, dot);
    } else if (item.kind === 'body') {
      const m = models.find((x) => x.snap.name === item.body);
      if (!m) return;
      if (hover || style === 'outline') this.add(layer, fatLines(m.outline, color, { width: 1.8, order: 12, clip: cutsOf(this.cut, m) }));
      else this.addFaces(layer, m, () => true, style);
    } else if (item.kind === 'feature') {
      for (const m of models) {
        const mine = new Set([...m.faces.values()].filter((f) => ownerFeature(f.name) === item.feature).map((f) => f.index));
        if (mine.size) this.addFaces(layer, m, (f) => mine.has(f), style === 'dialog' ? 'outline' : style);
        const copies = m.snap.copies?.findIndex((c) => c.feature === item.feature) ?? -1;
        if (copies >= 0) this.addCopies(layer, m, copies, style);
      }
      for (const s of sketches) if (s.id === item.feature) this.addCurves(layer, s, null, color, hover);
    } else if (item.kind === 'plane') {
      const p = planes.find((x) => x.name === item.id);
      if (!p) return;
      const c = planeCorners(new Basis(p.frame), p.half);
      if (!hover) this.add(layer, flatFill(quad(c), style === 'select' ? '#f09b08' : '#e88800', style === 'select' ? 0.52 : 0.22, { under: true }));
      this.add(layer, fatLines(chain([...c, c[0]]), color, { width: hover ? 1.8 : 2.5, order: 6, late: true }));
    } else if (item.kind === 'region' || item.kind === 'sketch' || item.kind === 'sketchCurve') {
      const s = sketches.find((x) => x.id === item.sketch);
      if (!s) return;
      if (item.kind === 'sketchCurve') {
        this.addCurves(layer, s, item.ref ?? '', color, hover);
        return;
      }
      for (const r of this.regions(s, item.kind === 'sketch' ? ownRegions(s.detail) : sketchRegions(s.detail).filter((x) => item.kind !== 'region' || x.key === item.regionKey))) {
        const loops = [r.outer, ...r.holes].flatMap((l) => chain([...l, l[0]].map((p) => s.basis.to3(p))));
        const fill = hover ? 0.12 : faint ? 0.05 : style === 'select' ? 0.6 : 0.25;
        this.add(layer, flatFill(regionGeometry(r, s.basis, 0), color, fill, { order: hover ? 8 : 6.75 }));
        this.add(layer, fatLines(loops, color, { width: hover ? 1.8 : 2.2, order: hover ? 12 : 6.78, late: true, through: hover }));
        if (hover) continue;
        this.add(layer, flatFill(regionGeometry(r, s.basis, 0), color, fill, { order: 6.6, covered: true }));
        this.add(layer, fatLines(loops, color, { width: 2.2, order: 6.7, covered: true }));
      }
      if (item.kind === 'sketch') this.addCurves(layer, s, null, color, hover);
    }
  }

  private addCurves(layer: string, s: SketchDraw, ref: string | null, color: string, hover: boolean) {
    const mine = (s.detail.curves || []).filter((c) => (ref == null ? isDrawn(c) && !c.construction : c.id === ref));
    const pos = mine.filter((c) => !c.construction).flatMap((c) => chain(curve3(c, s.basis, this.px)));
    for (const w of wiresOf(s)) if (ref == null || w.id === ref) pos.push(...chain(w.pts));
    const look = { width: hover ? 2.4 : 2.8, order: 12, through: true };
    // New dashes get their size with the next picture.
    if (mine.some((c) => c.construction)) this.seen = -1;
    this.add(layer, fatLines(pos, color, look), dashLines(mine.filter((c) => c.construction).map((c) => chain(curve3(c, s.basis, this.px))), color, look));
  }

  /** How many plane squares lie between a point and the eye. */
  private planesBefore(at: THREE.Vector3): number {
    const eye = this.rig.viewDir();
    let n = 0;
    for (const { basis, half } of this.planeQuads) {
      const across = eye.dot(basis.n);
      if (Math.abs(across) < 1e-3) continue;
      const t = basis.o.clone().sub(at).dot(basis.n) / across;
      if (t < 1e-3 * half) continue;
      const [x, y] = basis.to2(at.clone().addScaledVector(eye, t));
      if (Math.abs(x) <= half && Math.abs(y) <= half) n++;
    }
    return n;
  }

  /** A picture of the model alone, seen from the front corner, without a background. Null while there is nothing to see. */
  picture(points: THREE.Vector3[], width = 480): HTMLCanvasElement | null {
    const { bodies, images } = this.layers;
    if (!points.length || !bodies.children.length || this.cut.planes.length) return null;
    const { width: w, height: h } = this.rig;
    const cw = Math.min(w, h * 1.6);
    const cam = new CameraRig();
    cam.resize(cw, cw / 1.6);
    const pose = cam.fitPose(points, VIEWS.initial());
    cam.resize(w, h);
    cam.jump(pose);
    const hidden = Object.values(this.layers).filter((g) => g !== bodies && g !== images && g.visible);
    for (const g of hidden) g.visible = false;
    const { background } = this.scene;
    this.scene.background = null;
    this.renderer.setClearColor(0, 0);
    this.lift(cam, [bodies]);
    this.renderer.render(this.scene, cam.camera);
    const out = document.createElement('canvas');
    Object.assign(out, { width, height: width / 1.6 });
    const k = this.renderer.domElement.width / w;
    const pen = out.getContext('2d')!;
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(this.renderer.domElement, ((w - cw) / 2) * k, ((h - cw / 1.6) / 2) * k, cw * k, (cw / 1.6) * k, 0, 0, out.width, out.height);
    for (const g of hidden) g.visible = true;
    this.scene.background = background;
    // The window shows none of this: it is drawn again before the browser gets to it.
    this.seen = -1;
    this.frame();
    return out;
  }

  /** Holds lines a little in front of the faces they lie on. */
  private lift(rig: CameraRig, layers: THREE.Group[]) {
    const px = 1 / rig.pose.ppm;
    GRAIN.value = 2 ** Math.round(Math.log2(11 * px));
    const toward = rig.viewDir().multiplyScalar(1.6 * px + 0.03);
    for (const g of layers) for (const o of g.children) if (o.userData.lift) o.position.copy(toward);
  }

  /** Call every animation frame; draws only when something changed. */
  frame() {
    const rig = this.rig;
    if (rig.version !== this.seen) for (const l of [...this.rounds.values()]) if (l.px * rig.pose.ppm > 1.001 && l.r * rig.pose.ppm > COARSE) l.draw();
    if (rig.version !== this.seen) {
      this.seen = rig.version;
      this.dirty = true;
      const px = 1 / rig.pose.ppm;
      this.lift(rig, [this.layers.bodies, this.layers.ghosts, this.layers.sketches]);
      for (const l of this.labels) {
        const k = Math.min(px, l.most ?? px);
        l.mesh.position.copy(l.anchor).addScaledVector(l.x, l.dx * k).addScaledVector(l.y, l.dy * k);
        l.mesh.scale.set(l.w * k, l.h * k, 1);
        if (l.shade != null) (l.mesh.material as THREE.MeshBasicMaterial).opacity = l.shade * 0.87 ** this.planesBefore(l.mesh.position);
      }
      for (const g of Object.values(this.layers)) {
        for (const o of g.children) {
          const mat = (o as LineSegments2).material as LineMaterial;
          if (mat?.isLineMaterial && mat.dashed) mat.dashScale = rig.pose.ppm;
        }
      }
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, rig.camera);
    // three.js drops a shader with the last material that uses it, and building one again takes longer than all the rest.
    for (const p of (this.renderer.info.programs ?? []) as Array<{ usedTimes: number }>) {
      if (this.shaders.has(p)) continue;
      this.shaders.add(p);
      p.usedTimes++;
    }
  }
}

function quad(c: THREE.Vector3[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(c.flatMap((p) => p.toArray()), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}
