import * as THREE from 'three';
import { settings } from '../settings';
import type { Vec3 } from '../types';

/** CAD is Z-up, three.js is Y-up: (x, y, z) -> (x, z, -y). */
export function toThree(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[2], -v[1]);
}
export function toCad(v: THREE.Vector3): Vec3 {
  return [v.x, -v.z, v.y];
}

/** Camera orientation looking along -dir (dir points from the model to the eye), both CAD vectors. */
export function lookFrom(dir: Vec3, up: Vec3): THREE.Quaternion {
  const z = toThree(dir).normalize();
  const x = new THREE.Vector3().crossVectors(toThree(up), z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** Upright view from a direction. Straight down keeps +Y up, straight up keeps -Y up, as Onshape does. */
export function uprightView(dir: Vec3): THREE.Quaternion {
  const flat = Math.hypot(dir[0], dir[1]);
  if (flat < 1e-6) return lookFrom(dir, dir[2] > 0 ? [0, 1, 0] : [0, -1, 0]);
  return lookFrom(dir, [0, 0, 1]);
}

export function yawPitchView(yawDeg: number, pitchDeg: number): THREE.Quaternion {
  const y = THREE.MathUtils.degToRad(yawDeg);
  const p = THREE.MathUtils.degToRad(pitchDeg);
  return uprightView([Math.sin(y) * Math.cos(p), -Math.cos(y) * Math.cos(p), Math.sin(p)]);
}

const ISO_PITCH = THREE.MathUtils.radToDeg(Math.asin(1 / Math.sqrt(3)));

export const VIEWS = {
  /** What a new Part Studio opens with. */
  initial: () => yawPitchView(30, 30),
  iso: () => yawPitchView(45, ISO_PITCH),
  dimetric: () => yawPitchView(20.705, 19.471),
  trimetric: () => yawPitchView(30, 30),
  front: () => uprightView([0, -1, 0]),
  back: () => uprightView([0, 1, 0]),
  right: () => uprightView([1, 0, 0]),
  left: () => uprightView([-1, 0, 0]),
  top: () => uprightView([0, 0, 1]),
  bottom: () => uprightView([0, 0, -1]),
};
export type StandardView = keyof typeof VIEWS;

const FOV = 30;
const FIT_MARGIN = 1.0532;

interface Pose {
  q: THREE.Quaternion;
  target: THREE.Vector3;
  ppm: number;
}

/**
 * Camera state as an orientation, a target point and a zoom in CSS pixels per millimetre.
 * Being a quaternion it has no poles: the top view is exactly 90 degrees, and views can roll.
 */
export class CameraRig {
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 20000);
  readonly persp = new THREE.PerspectiveCamera(FOV, 1, 1, 60000);
  perspective = false;
  width = 1;
  height = 1;
  pose: Pose = { q: VIEWS.initial(), target: new THREE.Vector3(), ppm: 3.2448 };
  /** How far from the origin there is something to see. */
  private deep = 0;
  private anim: { from: Pose; to: Pose; t0: number; ms: number } | null = null;
  private listeners = new Set<() => void>();
  version = 0;

  get camera(): THREE.OrthographicCamera | THREE.PerspectiveCamera {
    return this.perspective ? this.persp : this.ortho;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private emit() {
    this.version++;
    this.apply();
    for (const fn of this.listeners) fn();
  }

  resize(w: number, h: number) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.emit();
  }

  /** Nothing up to this far from the origin is cut off, however close the view is. */
  see(deep: number) {
    if (deep === this.deep) return;
    this.deep = deep;
    this.emit();
  }

  setPerspective(on: boolean) {
    this.perspective = on;
    this.emit();
  }

  private apply() {
    const { q, target, ppm } = this.pose;
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const hw = this.width / 2 / ppm;
    const hh = this.height / 2 / ppm;
    Object.assign(this.ortho, { left: -hw, right: hw, top: hh, bottom: -hh });
    const all = target.length() + this.deep;
    const reach = Math.max(2000, Math.hypot(hw, hh) * 6, all);
    this.ortho.near = 1;
    this.ortho.far = reach * 2;
    this.ortho.position.copy(target).addScaledVector(back, reach);
    this.ortho.quaternion.copy(q);
    this.ortho.updateProjectionMatrix();
    this.ortho.updateMatrixWorld();

    const dist = hh / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.persp.aspect = this.width / this.height;
    this.persp.near = Math.max(0.1, dist / 100);
    this.persp.far = dist + Math.max(dist * 39 + 2000, all);
    this.persp.position.copy(target).addScaledVector(back, dist);
    this.persp.quaternion.copy(q);
    this.persp.updateProjectionMatrix();
    this.persp.updateMatrixWorld();
  }

  /** Direction from the model towards the eye, in three.js space. */
  viewDir(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(this.pose.q);
  }

  /** Model point -> CSS pixels inside the canvas. z is NDC depth. */
  project(p: THREE.Vector3): { x: number; y: number; z: number } {
    const v = p.clone().project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, z: v.z };
  }

  ray(x: number, y: number): THREE.Raycaster {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1), this.camera);
    return rc;
  }

  stop() {
    this.anim = null;
  }

  jump(to: Partial<Pose>) {
    this.stop();
    this.pose = { ...this.pose, ...to };
    this.emit();
  }

  animateTo(to: Partial<Pose>, ms = 320) {
    if (!settings().animate) return this.jump(to);
    const from: Pose = { q: this.pose.q.clone(), target: this.pose.target.clone(), ppm: this.pose.ppm };
    this.anim = {
      from,
      to: {
        q: (to.q ?? from.q).clone(),
        target: (to.target ?? from.target).clone(),
        ppm: to.ppm ?? from.ppm,
      },
      t0: performance.now(),
      ms,
    };
  }

  /** Where the camera is heading, so quick repeated clicks add up instead of being swallowed. */
  private settled(): Pose {
    return this.anim ? this.anim.to : this.pose;
  }

  tick(now: number) {
    const a = this.anim;
    if (!a) return;
    const u = Math.min(1, (now - a.t0) / a.ms);
    const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    this.pose = {
      q: a.from.q.clone().slerp(a.to.q, e),
      target: a.from.target.clone().lerp(a.to.target, e),
      ppm: a.from.ppm * Math.pow(a.to.ppm / a.from.ppm, e),
    };
    if (u >= 1) {
      this.pose = a.to;
      this.anim = null;
    }
    this.emit();
  }

  /** Rotates the model about the screen's own axes (degrees). Positive yaw turns the model right. */
  turn(yawDeg: number, pitchDeg: number, rollDeg = 0, animate = true) {
    const d = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        THREE.MathUtils.degToRad(-pitchDeg),
        THREE.MathUtils.degToRad(-yawDeg),
        THREE.MathUtils.degToRad(rollDeg),
        'YXZ'
      )
    );
    const q = this.settled().q.clone().multiply(d).normalize();
    if (animate) this.animateTo({ ...this.settled(), q }, 200);
    else this.jump({ q });
  }

  /** Orbit drag about a point: that point stays where it is on screen. */
  orbitAbout(pivot: THREE.Vector3, dxPx: number, dyPx: number) {
    const k = 0.4 * settings().turnSpeed;
    const d = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(-dyPx * k), THREE.MathUtils.degToRad(-dxPx * k), 0, 'YXZ')
    );
    const q0 = this.pose.q;
    const q1 = q0.clone().multiply(d).normalize();
    const rel = this.pose.target.clone().sub(pivot).applyQuaternion(q0.clone().invert()).applyQuaternion(q1);
    this.jump({ q: q1, target: pivot.clone().add(rel) });
  }

  pan(dxPx: number, dyPx: number) {
    const { q, target, ppm } = this.pose;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    this.jump({ target: target.clone().addScaledVector(right, -dxPx / ppm).addScaledVector(up, dyPx / ppm) });
  }

  /** Zoom keeping the point under the cursor still. */
  zoomAt(x: number, y: number, factor: number) {
    const { q, target, ppm } = this.pose;
    const next = THREE.MathUtils.clamp(ppm * factor, 0.02, 4000);
    const dx = (x - this.width / 2) * (1 / ppm - 1 / next);
    const dy = (y - this.height / 2) * (1 / ppm - 1 / next);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    this.jump({ ppm: next, target: target.clone().addScaledVector(right, dx).addScaledVector(up, -dy) });
  }

  /** The pose that shows all of `corners` centred, in orientation q. */
  fitPose(corners: THREE.Vector3[], q: THREE.Quaternion): Pose {
    if (!corners.length) return { q, target: new THREE.Vector3(), ppm: 3.2448 };
    const inv = q.clone().invert();
    const box = new THREE.Box3().setFromPoints(corners.map((c) => c.clone().applyQuaternion(inv)));
    const size = box.getSize(new THREE.Vector3());
    const ppm = Math.min(
      this.width / Math.max(size.x * FIT_MARGIN, 1e-3),
      this.height / Math.max(size.y * FIT_MARGIN, 1e-3)
    );
    return { q, target: box.getCenter(new THREE.Vector3()).applyQuaternion(q), ppm };
  }
}
