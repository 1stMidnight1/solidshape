import * as THREE from 'three';
import { partOutline, type BodyModel } from './bodyModel';
import { seedOf } from './copies';

/** A part and how it looks. */
export interface Part {
  m: BodyModel;
  color: string;
  opacity: number;
  /** Faces with a colour of their own. */
  faces?: Record<number, string>;
  /** A section view leaves it whole. */
  free: boolean;
}
export type LineKind = 'all' | 'sharp' | 'tangent' | 'threads';

/** Triangles drawn in one go. A changed part means putting that many together again, which has to go unnoticed. */
const FULL = 40_000;
/** Parts from here on are drawn by themselves. */
const LARGE = 10_000;

const sizeOf = (p: Part) => p.m.faceOf.length;

/** Parts drawn together: the graphics card is told about each thing it draws, and hundreds of parts would keep it waiting. */
export class Batch {
  private kept = new Map<string, THREE.BufferGeometry>();
  private sphere: THREE.Sphere;
  readonly size: number;

  constructor(readonly parts: Part[]) {
    this.size = parts.reduce((n, p) => n + sizeOf(p), 0);
    const box = new THREE.Box3();
    for (const p of parts) box.union(p.m.box);
    this.sphere = box.getBoundingSphere(new THREE.Sphere());
    // Lines are a little wider than what they go round.
    this.sphere.radius *= 1.02;
  }

  /** The colour of the part, or null when each corner has its own. */
  get color(): string | null {
    return this.parts.length === 1 && !this.parts[0].faces ? this.parts[0].color : null;
  }

  private once(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.kept.get(key);
    if (!g) {
      this.kept.set(key, (g = make()));
      g.boundingSphere = this.sphere;
    }
    return g;
  }

  faces(): THREE.BufferGeometry {
    return this.once('faces', () => {
      if (this.color) return this.parts[0].m.geometry;
      const n = this.size * 9;
      const [pos, nor, tint] = [new Float32Array(n), new Float32Array(n), new Uint8Array(this.size * 12)];
      let at = 0;
      const rgbOf = (color: string) => {
        const c = new THREE.Color().setStyle(color, THREE.LinearSRGBColorSpace);
        return [c.r, c.g, c.b].map((x) => Math.round(x * 255));
      };
      for (const { m, color, faces } of this.parts) {
        const p = m.geometry.getAttribute('position').array;
        pos.set(p, at);
        nor.set(m.geometry.getAttribute('normal').array, at);
        const plain = rgbOf(color);
        const own = new Map(Object.entries(faces ?? {}).map(([f, c]) => [Number(f), rgbOf(c)]));
        for (let t = 0; t < m.faceOf.length; t++) {
          const rgb = own.get(seedOf(m.faceOf[t])) ?? plain;
          for (let i = (at / 9 + t) * 12, k = 0; k < 3; k++, i += 4) {
            tint[i] = rgb[0];
            tint[i + 1] = rgb[1];
            tint[i + 2] = rgb[2];
          }
        }
        at += p.length;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
      return g;
    });
  }

  lines(kind: LineKind): THREE.BufferGeometry | null {
    const lists = this.parts.map(({ m }) => (kind === 'all' ? m.outline : kind === 'threads' ? m.threads : partOutline(m)[kind]));
    if (!lists.some((l) => l.length)) return null;
    return this.once(kind, () => lineGeometry(lists));
  }

  turns(): THREE.BufferGeometry | null {
    const g = this.once('turns', () => turnGeometry(this.parts.map((p) => p.m)));
    return (g as THREE.InstancedBufferGeometry).instanceCount ? g : null;
  }
}

/** Keeps the batches of last time whose parts are all still there, and puts the other parts into new ones. */
export function arrange(list: Part[], before: Batch[]): Batch[] {
  const id = (p: Part) => `${p.color}|${p.opacity}|${p.free}|${p.faces ? JSON.stringify(p.faces) : ''}`;
  const open = new Map<THREE.BufferGeometry, Part>(list.map((p) => [p.m.geometry, p]));
  const out: Batch[] = [];
  for (const b of before) {
    const same = b.parts.every((p) => {
      const now = open.get(p.m.geometry);
      return now && id(now) === id(p);
    });
    if (!same) continue;
    out.push(b);
    for (const p of b.parts) open.delete(p.m.geometry);
  }
  const groups = new Map<string, Part[]>();
  const add = (p: Part) => {
    const key = `${p.opacity}|${p.free}`;
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  };
  for (const p of open.values()) {
    if (sizeOf(p) >= LARGE) out.push(new Batch([p]));
    else add(p);
  }
  // What is left over from changes would add up to many small batches, so each time one of them is filled up.
  for (const [key, parts] of groups) {
    const small = out.findIndex((b) => b.size < FULL / 4 && b.size < LARGE && `${b.parts[0].opacity}|${b.parts[0].free}` === key);
    if (small >= 0) parts.unshift(...out.splice(small, 1)[0].parts);
    let run: Part[] = [];
    let n = 0;
    for (const p of parts) {
      if (n && n + sizeOf(p) > FULL) {
        out.push(new Batch(run));
        [run, n] = [[], 0];
      }
      run.push(p);
      n += sizeOf(p);
    }
    out.push(new Batch(run));
  }
  return out;
}

/* ------------------------------------------------------------------ lines */

/** One stretch of a line: a strip with a round cap at either end. */
const strip = (caps: boolean) => {
  const g = new THREE.InstancedBufferGeometry();
  const [pos, uv] = caps
    ? [[-1, 2, 0, 1, 2, 0, -1, 1, 0, 1, 1, 0, -1, 0, 0, 1, 0, 0, -1, -1, 0, 1, -1, 0], [-1, 2, 1, 2, -1, 1, 1, 1, -1, -1, 1, -1, -1, -2, 1, -2]]
    : [[-1, 1, 0, 1, 1, 0, -1, 0, 0, 1, 0, 0], [-1, 1, 1, 1, -1, -1, 1, -1]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(caps ? [0, 2, 1, 2, 3, 1, 2, 4, 3, 4, 5, 3, 4, 6, 5, 6, 7, 5] : [0, 2, 1, 2, 3, 1]);
  return g;
};

/** Pairs of points for `LineSegments2`. */
export function lineGeometry(lists: ArrayLike<number>[]): THREE.InstancedBufferGeometry {
  const all = new Float32Array(lists.reduce((n, l) => n + l.length, 0));
  let at = 0;
  for (const l of lists) {
    all.set(l, at);
    at += l.length;
  }
  const g = strip(true);
  const buffer = new THREE.InstancedInterleavedBuffer(all, 6, 1);
  g.setAttribute('instanceStart', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  g.setAttribute('instanceEnd', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
  g.instanceCount = all.length / 6;
  return g;
}

/**
 * Where a curved face turns away from the eye there is no edge to draw. The triangles of all curved faces go to the
 * graphics card, which finds the line across each of them for every picture (see `TURN`).
 */
export function turnGeometry(models: BodyModel[], test?: (face: number) => boolean): THREE.InstancedBufferGeometry {
  const picked: Array<{ m: BodyModel; list: Int32Array }> = [];
  let n = 0;
  for (const m of models) {
    const N = m.geometry.getAttribute('normal').array;
    const list = new Int32Array(m.faceOf.length);
    let k = 0;
    let face = NaN;
    let on = false;
    for (let t = 0; t < list.length; t++) {
      if (m.faceOf[t] !== face) {
        face = m.faceOf[t];
        on = (!test || test(face)) && m.faces.get(face)?.surface_type !== 'plane';
      }
      if (!on) continue;
      const o = t * 9;
      // As flat as it looks: it turns as a whole.
      if (N[o] === N[o + 3] && N[o] === N[o + 6] && N[o + 1] === N[o + 4] && N[o + 1] === N[o + 7] && N[o + 2] === N[o + 5] && N[o + 2] === N[o + 8]) continue;
      list[k++] = t;
    }
    n += k;
    picked.push({ m, list: list.subarray(0, k) });
  }
  const pos = new Float32Array(n * 9);
  const nor = new Int16Array(n * 10);
  let at = 0;
  for (const { m, list } of picked) {
    const P = m.geometry.getAttribute('position').array;
    const N = m.geometry.getAttribute('normal').array;
    for (const t of list) {
      for (let k = 0; k < 9; k++) {
        pos[at * 9 + k] = P[t * 9 + k];
        nor[at * 10 + k] = Math.round(N[t * 9 + k] * 32767);
      }
      at++;
    }
  }
  const g = strip(false);
  const [p, q] = [new THREE.InstancedInterleavedBuffer(pos, 9, 1), new THREE.InstancedInterleavedBuffer(nor, 10, 1)];
  ['A', 'B', 'C'].forEach((k, i) => {
    g.setAttribute(`at${k}`, new THREE.InterleavedBufferAttribute(p, 3, i * 3));
    g.setAttribute(`out${k}`, new THREE.InterleavedBufferAttribute(q, 3, i * 3, true));
  });
  g.instanceCount = n;
  return g;
}

/** Changes the shader of a line material, so that it takes its points from `turnGeometry`. */
export function TURN(shader: { vertexShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace('attribute vec3 instanceStart;', 'attribute vec3 atA, atB, atC, outA, outB, outC;\nvec3 instanceStart;')
    .replace('attribute vec3 instanceEnd;', 'vec3 instanceEnd;')
    .replace(
      'void main() {',
      `float facing( vec3 at, vec3 way ) {
        return dot( way, projectionMatrix[ 2 ][ 3 ] == - 1.0 ? normalize( cameraPosition - at ) : vec3( viewMatrix[ 0 ][ 2 ], viewMatrix[ 1 ][ 2 ], viewMatrix[ 2 ][ 2 ] ) );
      }
      void main() {
        float a = facing( atA, outA ), b = facing( atB, outB ), c = facing( atC, outC );
        bool ab = ( a > 0.0 ) != ( b > 0.0 ), bc = ( b > 0.0 ) != ( c > 0.0 );
        if ( ! ab && ! bc ) {
          gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
          return;
        }
        instanceStart = ab ? mix( atA, atB, a / ( a - b ) ) : mix( atB, atC, b / ( b - c ) );
        instanceEnd = ab && bc ? mix( atB, atC, b / ( b - c ) ) : mix( atC, atA, c / ( c - a ) );`
    );
}
