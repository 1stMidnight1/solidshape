import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import type {
  BodySnapshot,
  PlaneVisibility,
  SelectionItem,
  SketchCurve,
  SketchDetail,
  SketchSummary,
  SketchTool,
  Vec2,
  Vec3,
  VisualStyle,
} from '../types';
import type { CameraPreset } from './ViewCube';

export interface ViewportHandle {
  applyPreset: (preset: CameraPreset) => void;
  setOrientation: (yawDeg: number, pitchDeg: number, fit?: boolean) => void;
  orbitDelta: (dYawDeg: number, dPitchDeg: number) => void;
  alignToSketch: (detail: SketchDetail | null) => void;
}

interface Viewport3DProps {
  bodies: BodySnapshot[];
  sketches: SketchSummary[];
  activeSketch: number | null;
  activeSketchDetail: SketchDetail | null;
  sketchTool: SketchTool;
  sketchConstruction: boolean;
  planeVisibility: PlaneVisibility;
  visualStyle: VisualStyle;
  perspective: boolean;
  sectionEnabled: boolean;
  sectionAxis: 'x' | 'y' | 'z';
  sectionOffset: number;
  selectedItems: SelectionItem[];
  themeKey: string;
  onPick: (item: SelectionItem, additive: boolean) => void;
  onHoverChange?: (label: string | null) => void;
  onCanvasContextMenu?: (x: number, y: number) => void;
  onSketchAction: (action: string, payload: Record<string, unknown>) => void;
  onSketchDimension?: (entityId: string, screenX: number, screenY: number) => void;
  onCameraChange: (yawDeg: number, pitchDeg: number) => void;
  refHandle?: React.Ref<ViewportHandle>;
}

function vec3ToThree(v: Vec3): THREE.Vector3 {
  // CAD Z-up -> Three.js Y-up: (x, y, z) -> (x, z, -y)
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

function threeToVec3(v: THREE.Vector3): Vec3 {
  return [v.x, -v.z, v.y];
}

function makePlaneLabelMesh(
  text: string,
  size: number,
  colorHex: string,
  corner: 'top-left' | 'bottom-left' = 'top-left'
): THREE.Mesh {
  const w = 512;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.font = '600 84px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colorHex;
  ctx.fillText(text, 16, h / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  const meshH = size * 0.095;
  const meshW = meshH * (w / h);
  const geo = new THREE.PlaneGeometry(meshW, meshH);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  const yPos =
    corner === 'bottom-left'
      ? -size * 0.47 + meshH * 0.52
      : size * 0.47 - meshH * 0.52;
  mesh.position.set(-size * 0.47 + meshW * 0.5, yPos, 0.04);
  return mesh;
}

function getSketchBasis(detail: SketchDetail | null): {
  origin: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  z: THREE.Vector3;
} {
  if (detail?.plane && typeof detail.plane === 'object') {
    const p = detail.plane;
    if (p.origin && p.x_dir && p.y_dir) {
      const origin = vec3ToThree(p.origin);
      const x = vec3ToThree(p.x_dir).normalize();
      const y = vec3ToThree(p.y_dir).normalize();
      const z = new THREE.Vector3().crossVectors(x, y).normalize();
      return { origin, x, y, z };
    }
  }
  const f = detail?.frame;
  if (f?.origin && f?.x && f?.y) {
    const origin = vec3ToThree(f.origin);
    const x = vec3ToThree(f.x).normalize();
    const y = vec3ToThree(f.y).normalize();
    const z = f.z ? vec3ToThree(f.z).normalize() : new THREE.Vector3().crossVectors(x, y).normalize();
    return { origin, x, y, z };
  }
  const label = String(detail?.plane || 'XY').toUpperCase();
  if (label.includes('XZ') || label.includes('FRONT')) {
    return {
      origin: new THREE.Vector3(0, 0, 0),
      x: new THREE.Vector3(1, 0, 0),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(0, 0, 1),
    };
  }
  if (label.includes('YZ') || label.includes('RIGHT')) {
    return {
      origin: new THREE.Vector3(0, 0, 0),
      x: new THREE.Vector3(0, 0, -1),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(1, 0, 0),
    };
  }
  return {
    origin: new THREE.Vector3(0, 0, 0),
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 0, -1),
    z: new THREE.Vector3(0, 1, 0),
  };
}

function getArcPoints2D(center: Vec2, radius: number, start: Vec2, end: Vec2, segments = 32): Vec2[] {
  const a0 = Math.atan2(start[1] - center[1], start[0] - center[0]);
  const a1 = Math.atan2(end[1] - center[1], end[0] - center[0]);
  let sweep = a1 - a0;
  // Normalize to CCW [0, 2π) — SolidCraft arcs run CCW from start_at to end_at
  while (sweep < 0) sweep += Math.PI * 2;
  if (sweep < 1e-4) sweep = Math.PI * 2;
  const pts: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = a0 + (sweep * i) / segments;
    pts.push([center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius]);
  }
  return pts;
}

function circumcircleArc2D(a: Vec2, b: Vec2, c: Vec2, segments = 28): Vec2[] {
  const ax = a[0], ay = a[1], bx = b[0], by = b[1], cx = c[0], cy = c[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-6) return [a, b, c];
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const angA = Math.atan2(ay - uy, ax - ux);
  const angB = Math.atan2(by - uy, bx - ux);
  const angC = Math.atan2(cy - uy, cx - ux);
  const normAngle = (t: number) => ((t - angA) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  const nb = normAngle(angB);
  const nc = normAngle(angC);
  const sweep = nb <= nc ? nc : -(Math.PI * 2 - nc);
  const pts: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const ang = angA + (sweep * i) / segments;
    pts.push([ux + Math.cos(ang) * r, uy + Math.sin(ang) * r]);
  }
  return pts;
}

function readCssVar(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function computeDistToSeg2(p: Vec3, a: Vec3, b: Vec3): number {
  const pa = vec3ToThree(p);
  const seg = new THREE.Line3(vec3ToThree(a), vec3ToThree(b));
  return seg.closestPointToPoint(pa, true, new THREE.Vector3()).distanceTo(pa);
}

function buildFaceHighlightGeometry(body: BodySnapshot, faceIndex: number): THREE.BufferGeometry | null {
  const triIds = body.triFaceIds;
  if (!triIds?.length) return null;
  const coords: number[] = [];
  for (let t = 0; t < body.triangles.length; t++) {
    if (triIds[t] !== faceIndex) continue;
    const [i0, i1, i2] = body.triangles[t];
    const a = body.positions[i0];
    const b = body.positions[i1];
    const c = body.positions[i2];
    if (!a || !b || !c) continue;
    const va = vec3ToThree(a);
    const vb = vec3ToThree(b);
    const vc = vec3ToThree(c);
    coords.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
  }
  if (!coords.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
  geo.computeVertexNormals();
  return geo;
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  bodies,
  sketches,
  activeSketch,
  activeSketchDetail,
  sketchTool,
  sketchConstruction,
  planeVisibility,
  visualStyle,
  perspective,
  sectionEnabled,
  sectionAxis,
  sectionOffset,
  selectedItems,
  themeKey,
  onPick,
  onHoverChange,
  onCanvasContextMenu,
  onSketchAction,
  onSketchDimension,
  onCameraChange,
  refHandle,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [sketchDraftStart, setSketchDraftStart] = useState<Vec2 | null>(null);
  const [sketchDraftMid, setSketchDraftMid] = useState<Vec2 | null>(null);
  const [cursor2D, setCursor2D] = useState<Vec2 | null>(null);
  const [snapPt2D, setSnapPt2D] = useState<Vec2 | null>(null);
  const [hoveredItem, setHoveredItem] = useState<SelectionItem | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const bodiesGroupRef = useRef<THREE.Group | null>(null);
  const highlightGroupRef = useRef<THREE.Group | null>(null);
  const planesGroupRef = useRef<THREE.Group | null>(null);
  const sketchesGroupRef = useRef<THREE.Group | null>(null);
  const previewGroupRef = useRef<THREE.Group | null>(null);
  const pickMeshesRef = useRef<THREE.Object3D[]>([]);
  const clipPlaneRef = useRef(new THREE.Plane(new THREE.Vector3(0, -1, 0), 0));

  const camStateRef = useRef({
    yaw: 38,
    pitch: 28,
    distance: 135,
    target: new THREE.Vector3(0, 6, 0),
  });
  const camAnimRef = useRef<{
    startYaw: number;
    startPitch: number;
    startDist: number;
    startTarget: THREE.Vector3;
    endYaw: number;
    endPitch: number;
    endDist: number;
    endTarget: THREE.Vector3;
    t0: number;
    duration: number;
  } | null>(null);

  const bodiesRef = useRef(bodies);
  bodiesRef.current = bodies;
  const activeSketchRef = useRef(activeSketch);
  activeSketchRef.current = activeSketch;
  const activeSketchDetailRef = useRef(activeSketchDetail);
  activeSketchDetailRef.current = activeSketchDetail;
  const sketchToolRef = useRef(sketchTool);
  sketchToolRef.current = sketchTool;
  const sketchDraftStartRef = useRef(sketchDraftStart);
  sketchDraftStartRef.current = sketchDraftStart;
  const sketchDraftMidRef = useRef(sketchDraftMid);
  sketchDraftMidRef.current = sketchDraftMid;
  const sketchConstructionRef = useRef(sketchConstruction);
  sketchConstructionRef.current = sketchConstruction;

  // Clear sketch draft on tool change or leaving sketch
  useEffect(() => {
    setSketchDraftStart(null);
    setSketchDraftMid(null);
    setSnapPt2D(null);
  }, [sketchTool, activeSketch]);

  const computeSceneBounds = () => {
    const grp = bodiesGroupRef.current;
    if (!grp || grp.children.length === 0) return null;
    const box = new THREE.Box3().setFromObject(grp);
    if (box.isEmpty()) return null;
    return box;
  };

  const applyCamImmediate = () => {
    const cam = cameraRef.current;
    if (!cam) return;
    const { yaw, pitch, distance, target } = camStateRef.current;
    const clampedPitch = Math.max(-88, Math.min(88, pitch));
    camStateRef.current.pitch = clampedPitch;
    const yRad = THREE.MathUtils.degToRad(yaw);
    const pRad = THREE.MathUtils.degToRad(clampedPitch);
    cam.position.set(
      target.x + distance * Math.cos(pRad) * Math.sin(yRad),
      target.y + distance * Math.sin(pRad),
      target.z + distance * Math.cos(pRad) * Math.cos(yRad)
    );
    cam.lookAt(target);
    if (cam instanceof THREE.OrthographicCamera && containerRef.current) {
      const aspect = Math.max(0.1, containerRef.current.clientWidth / Math.max(1, containerRef.current.clientHeight));
      const halfH = distance * 0.48;
      cam.left = -halfH * aspect;
      cam.right = halfH * aspect;
      cam.top = halfH;
      cam.bottom = -halfH;
      cam.updateProjectionMatrix();
    }
    onCameraChange(yaw, clampedPitch);
  };

  const animateCameraTo = (targetYaw: number, targetPitch: number, fit = true, duration = 240) => {
    const s = camStateRef.current;
    let endDist = s.distance;
    const endTarget = s.target.clone();
    if (fit) {
      const box = computeSceneBounds();
      if (box) {
        box.getCenter(endTarget);
        const size = box.getSize(new THREE.Vector3());
        endDist = Math.max(40, size.length() * 1.48);
      } else {
        endTarget.set(0, 0, 0);
        endDist = 135;
      }
    }
    // Shortest angular delta for yaw
    let dYaw = ((targetYaw - s.yaw + 540) % 360) - 180;
    const endYaw = s.yaw + dYaw;
    const endPitch = THREE.MathUtils.clamp(targetPitch, -88, 88);
    camAnimRef.current = {
      startYaw: s.yaw,
      startPitch: s.pitch,
      startDist: s.distance,
      startTarget: s.target.clone(),
      endYaw,
      endPitch,
      endDist,
      endTarget,
      t0: performance.now(),
      duration,
    };
  };

  const alignCameraToSketch = (detail: SketchDetail | null) => {
    const basis = getSketchBasis(detail);
    const n = basis.z.clone().normalize();
    const pitch = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)));
    const yaw = Math.abs(n.x) < 1e-4 && Math.abs(n.z) < 1e-4
      ? 0
      : THREE.MathUtils.radToDeg(Math.atan2(n.x, n.z));
    animateCameraTo(yaw, pitch, true, 280);
  };

  useImperativeHandle(refHandle, () => ({
    setOrientation(yawDeg: number, pitchDeg: number, fit = true) {
      animateCameraTo(yawDeg, pitchDeg, fit);
    },
    applyPreset(preset: CameraPreset) {
      switch (preset) {
        case 'iso': animateCameraTo(38, 28, true); break;
        case 'dimetric': animateCameraTo(28, 22, true); break;
        case 'trimetric': animateCameraTo(45, 35, true); break;
        case 'front': animateCameraTo(0, 0, true); break;
        case 'back': animateCameraTo(180, 0, true); break;
        case 'right': animateCameraTo(90, 0, true); break;
        case 'left': animateCameraTo(-90, 0, true); break;
        case 'top': animateCameraTo(0, 88, true); break;
        case 'bottom': animateCameraTo(0, -88, true); break;
        case 'fit': animateCameraTo(camStateRef.current.yaw, camStateRef.current.pitch, true); break;
        case 'normalTo': {
          if (activeSketchDetailRef.current) {
            alignCameraToSketch(activeSketchDetailRef.current);
          } else {
            animateCameraTo(camStateRef.current.yaw, camStateRef.current.pitch, true);
          }
          break;
        }
      }
    },
    orbitDelta(dYawDeg: number, dPitchDeg: number) {
      animateCameraTo(camStateRef.current.yaw + dYawDeg, camStateRef.current.pitch + dPitchDeg, false, 180);
    },
    alignToSketch(detail: SketchDetail | null) {
      alignCameraToSketch(detail);
    },
  }));

  // Initialize Three.js scene once
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(new THREE.Color(readCssVar('--ss-viewport-bg', '#2f3230')));
    renderer.localClippingEnabled = true;
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // Crisp CAD three-point lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const hemi = new THREE.HemisphereLight(0xf0f6ff, 0x2a2f2b, 0.35);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 0.85);
    key.position.set(140, 200, 160);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xd4ecda, 0.42);
    rim.position.set(-160, -80, -120);
    scene.add(rim);

    const planesGroup = new THREE.Group();
    const bodiesGroup = new THREE.Group();
    const highlightGroup = new THREE.Group();
    const sketchesGroup = new THREE.Group();
    const previewGroup = new THREE.Group();
    scene.add(planesGroup, bodiesGroup, highlightGroup, sketchesGroup, previewGroup);
    planesGroupRef.current = planesGroup;
    bodiesGroupRef.current = bodiesGroup;
    highlightGroupRef.current = highlightGroup;
    sketchesGroupRef.current = sketchesGroup;
    previewGroupRef.current = previewGroup;

    const aspect = Math.max(0.1, container.clientWidth / Math.max(1, container.clientHeight));
    cameraRef.current = perspective
      ? new THREE.PerspectiveCamera(36, aspect, 0.5, 4000)
      : new THREE.OrthographicCamera(-60 * aspect, 60 * aspect, 60, -60, 0.5, 4000);

    const onResize = () => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      rendererRef.current.setSize(w, h, false);
      const a = w / h;
      if (cameraRef.current instanceof THREE.PerspectiveCamera) {
        cameraRef.current.aspect = a;
        cameraRef.current.updateProjectionMatrix();
      } else {
        const halfH = camStateRef.current.distance * 0.48;
        cameraRef.current.left = -halfH * a;
        cameraRef.current.right = halfH * a;
        cameraRef.current.top = halfH;
        cameraRef.current.bottom = -halfH;
        cameraRef.current.updateProjectionMatrix();
      }
    };
    onResize();
    applyCamImmediate();

    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const anim = camAnimRef.current;
      if (anim) {
        const u = Math.min(1, (now - anim.t0) / anim.duration);
        const e = 1 - Math.pow(1 - u, 3);
        camStateRef.current.yaw = anim.startYaw + (anim.endYaw - anim.startYaw) * e;
        camStateRef.current.pitch = anim.startPitch + (anim.endPitch - anim.startPitch) * e;
        camStateRef.current.distance = anim.startDist + (anim.endDist - anim.startDist) * e;
        camStateRef.current.target.lerpVectors(anim.startTarget, anim.endTarget, e);
        applyCamImmediate();
        if (u >= 1) camAnimRef.current = null;
      }
      if (rendererRef.current && sceneRef.current && cameraRef.current) {
        rendererRef.current.render(sceneRef.current, cameraRef.current);
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
    };
  }, []);

  // Update background clear color whenever theme changes
  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.setClearColor(new THREE.Color(readCssVar('--ss-viewport-bg', '#2f3230')));
    }
  }, [themeKey]);

  // Switch Perspective <-> Orthographic
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const aspect = Math.max(0.1, container.clientWidth / Math.max(1, container.clientHeight));
    const halfH = camStateRef.current.distance * 0.48;
    cameraRef.current = perspective
      ? new THREE.PerspectiveCamera(36, aspect, 0.5, 4000)
      : new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.5, 4000);
    applyCamImmediate();
  }, [perspective]);

  // Compute dynamic plane size from model bounds
  const planeSize = (() => {
    let maxExtent = 38;
    for (const b of bodies) {
      for (const p of b.positions) {
        maxExtent = Math.max(maxExtent, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
      }
    }
    return Math.min(260, Math.max(76, maxExtent * 2.25));
  })();

  // Build Default Geometry Planes with Flat On-Plane 3D Text Labels + Origin
  useEffect(() => {
    const grp = planesGroupRef.current;
    if (!grp) return;
    grp.clear();
    const accent = readCssVar('--ss-plane-active', '#68b873');
    const borderCol = readCssVar('--ss-plane-border', '#8f9990');

    const addPlane = (name: keyof PlaneVisibility, rotX: number, rotY: number) => {
      if (!planeVisibility[name]) return;
      const isSelected = selectedItems.some((i) => i.kind === 'plane' && i.id === name);
      const isHovered = hoveredItem?.kind === 'plane' && hoveredItem.id === name;
      const group = new THREE.Group();
      group.rotation.set(rotX, rotY, 0);

      const geo = new THREE.PlaneGeometry(planeSize, planeSize);
      const mat = new THREE.MeshBasicMaterial({
        color: isSelected || isHovered ? accent : borderCol,
        transparent: true,
        opacity: isSelected ? 0.14 : isHovered ? 0.08 : 0.032,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { kind: 'plane', name };
      group.add(mesh);

      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({
          color: isSelected || isHovered ? accent : borderCol,
          transparent: true,
          opacity: isSelected ? 0.95 : 0.58,
        })
      );
      group.add(border);

      // TRUE flat on-plane label (coplanar in 3D space — zero floating/orbit glitch!)
      const labelMesh = makePlaneLabelMesh(
        name,
        planeSize,
        isSelected || isHovered ? accent : '#c8cec9',
        name === 'Top' ? 'bottom-left' : 'top-left'
      );
      group.add(labelMesh);

      grp.add(group);
    };

    addPlane('Front', 0, 0);
    addPlane('Top', -Math.PI / 2, 0);
    addPlane('Right', 0, Math.PI / 2);

    if (planeVisibility.Origin) {
      const originDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.95, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      originDot.userData = { kind: 'origin' };
      const outer = new THREE.Mesh(
        new THREE.SphereGeometry(1.35, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0x111111, side: THREE.BackSide })
      );
      grp.add(originDot, outer);
    }
  }, [planeVisibility, selectedItems, hoveredItem, planeSize, themeKey]);

  // Update section clipping plane
  useEffect(() => {
    if (sectionAxis === 'x') clipPlaneRef.current.set(new THREE.Vector3(-1, 0, 0), sectionOffset);
    else if (sectionAxis === 'y') clipPlaneRef.current.set(new THREE.Vector3(0, 0, 1), sectionOffset);
    else clipPlaneRef.current.set(new THREE.Vector3(0, -1, 0), sectionOffset);
  }, [sectionAxis, sectionOffset, sectionEnabled]);

  // Build B-rep Body Meshes + TRUE B-rep Boundary / Tangent / Fillet Edges
  useEffect(() => {
    const grp = bodiesGroupRef.current;
    if (!grp) return;
    grp.clear();
    pickMeshesRef.current = [];
    const clippingPlanes = sectionEnabled ? [clipPlaneRef.current] : [];
    const edgeColor = new THREE.Color(readCssVar('--ss-edge-color', '#141715'));

    for (const body of bodies) {
      if (!body.visible || !body.positions.length || !body.triangles.length) continue;

      const posArr = new Float32Array(body.triangles.length * 9);
      const triToBodyIdx: number[] = [];
      let ptr = 0;
      for (let t = 0; t < body.triangles.length; t++) {
        const [i0, i1, i2] = body.triangles[t];
        const a = body.positions[i0];
        const b = body.positions[i1];
        const c = body.positions[i2];
        if (!a || !b || !c) continue;
        posArr[ptr++] = a[0]; posArr[ptr++] = a[2]; posArr[ptr++] = -a[1];
        posArr[ptr++] = b[0]; posArr[ptr++] = b[2]; posArr[ptr++] = -b[1];
        posArr[ptr++] = c[0]; posArr[ptr++] = c[2]; posArr[ptr++] = -c[1];
        triToBodyIdx.push(t);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posArr.subarray(0, ptr), 3));
      geo.computeVertexNormals();

      const isBodySel = selectedItems.some((s) => s.kind === 'body' && s.id === body.name);
      const baseColor = new THREE.Color(body.color || readCssVar('--ss-part-default', '#7fa898'));
      if (isBodySel) baseColor.lerp(new THREE.Color('#f5a623'), 0.25);

      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.38,
        metalness: 0.14,
        transparent: body.opacity < 0.999 || visualStyle === 'wireframe',
        opacity: visualStyle === 'wireframe' ? 0.12 : body.opacity,
        side: THREE.DoubleSide,
        clippingPlanes,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { kind: 'body', bodyName: body.name, body, triToBodyIdx };
      grp.add(mesh);
      pickMeshesRef.current.push(mesh);

      // TRUE B-rep edges (includes 0° tangent fillet seams, hole rims, chamfer edges!)
      if (visualStyle === 'shadedEdges' || visualStyle === 'wireframe') {
        const edgePts: number[] = [];
        if (body.edgeSegments && body.edgeSegments.length > 0) {
          for (const [p0, p1] of body.edgeSegments) {
            const a = vec3ToThree(p0);
            const b = vec3ToThree(p1);
            edgePts.push(a.x, a.y, a.z, b.x, b.y, b.z);
          }
          const eGeo = new THREE.BufferGeometry();
          eGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePts, 3));
          grp.add(
            new THREE.LineSegments(
              eGeo,
              new THREE.LineBasicMaterial({
                color: visualStyle === 'wireframe' ? 0xc0dcd0 : edgeColor,
                transparent: true,
                opacity: visualStyle === 'wireframe' ? 0.92 : 0.92,
                clippingPlanes,
              })
            )
          );
        } else {
          // Fallback only if server didn't classify edges
          const fallbackGeo = new THREE.EdgesGeometry(geo, 18);
          grp.add(
            new THREE.LineSegments(
              fallbackGeo,
              new THREE.LineBasicMaterial({ color: edgeColor, clippingPlanes })
            )
          );
        }
      }
    }
  }, [bodies, visualStyle, selectedItems, sectionEnabled, sectionAxis, sectionOffset, themeKey]);

  // Render exact face & curved edge hover/selection overlays
  useEffect(() => {
    const grp = highlightGroupRef.current;
    if (!grp) return;
    grp.clear();

    const drawOverlay = (item: SelectionItem, isHover: boolean) => {
      const body = bodies.find((b) => b.name === item.body);
      if (!body || !body.visible) return;
      const color = isHover ? 0xffcb57 : 0xf5a623;

      if (item.kind === 'face' && item.index != null) {
        const fGeo = buildFaceHighlightGeometry(body, item.index);
        if (fGeo) {
          const mat = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: isHover ? 0.28 : 0.48,
            side: THREE.DoubleSide,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
          });
          grp.add(new THREE.Mesh(fGeo, mat));
        }
        // Highlight boundary edges of the exact selected/hovered face
        if (body.edgeSegments?.length) {
          const pts: number[] = [];
          for (const [p0, p1, fA, fB] of body.edgeSegments) {
            if (fA === item.index || fB === item.index) {
              const a = vec3ToThree(p0);
              const b = vec3ToThree(p1);
              pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
            }
          }
          if (pts.length) {
            const eg = new THREE.BufferGeometry();
            eg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
            grp.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0xffd270 })));
          }
        }
      } else if (item.kind === 'edge' && item.index != null) {
        const poly = body.edgePolylines?.find((ep) => ep.index === item.index);
        const segs = poly?.segments || [];
        if (segs.length) {
          const pts: number[] = [];
          for (const [p0, p1] of segs) {
            const a = vec3ToThree(p0);
            const b = vec3ToThree(p1);
            pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
          }
          const eg = new THREE.BufferGeometry();
          eg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
          const mat = new THREE.LineBasicMaterial({ color, depthTest: false });
          const ls = new THREE.LineSegments(eg, mat);
          ls.renderOrder = 10;
          grp.add(ls);
        }
      }
    };

    if (hoveredItem && !selectedItems.some((s) => s.kind === hoveredItem.kind && s.id === hoveredItem.id && s.body === hoveredItem.body)) {
      drawOverlay(hoveredItem, true);
    }
    for (const s of selectedItems) drawOverlay(s, false);
  }, [bodies, selectedItems, hoveredItem]);

  // Render sketches using SolidCraft v0.75.0's REAL `sketch.inspect` schema!
  useEffect(() => {
    const grp = sketchesGroupRef.current;
    if (!grp) return;
    grp.clear();
    const accentHex = readCssVar('--ss-accent', '#68b873');

    const drawSketch = (detail: SketchDetail | null | undefined, isActive: boolean) => {
      if (!detail) return;
      const basis = getSketchBasis(detail);
      const lift = basis.z.clone().multiplyScalar(0.06); // avoid z-fighting on planar part faces
      const to3D = (pt: Vec2) =>
        basis.origin.clone().addScaledVector(basis.x, pt[0]).addScaledVector(basis.y, pt[1]).add(lift);

      // Subtle 2D grid on active sketch plane
      if (isActive) {
        const gPts: number[] = [];
        const span = 50;
        const step = 10;
        for (let k = -span; k <= span; k += step) {
          const a1 = to3D([k, -span]);
          const a2 = to3D([k, span]);
          const b1 = to3D([-span, k]);
          const b2 = to3D([span, k]);
          gPts.push(a1.x, a1.y, a1.z, a2.x, a2.y, a2.z, b1.x, b1.y, b1.z, b2.x, b2.y, b2.z);
        }
        const gGeo = new THREE.BufferGeometry();
        gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPts, 3));
        grp.add(new THREE.LineSegments(gGeo, new THREE.LineBasicMaterial({ color: 0x809080, transparent: true, opacity: 0.14 })));
      }

      const curves: SketchCurve[] = Array.isArray(detail.curves) ? detail.curves : [];
      for (const c of curves) {
        const isConstr = Boolean(c.construction);
        const col = isConstr
          ? 0x9aa39a
          : isActive
          ? c.fully_constrained
            ? 0xe8f5e9
            : new THREE.Color(accentHex).getHex()
          : 0xbac8be;

        const mat = isConstr
          ? new THREE.LineDashedMaterial({ color: col, dashSize: 2, gapSize: 1.5 })
          : new THREE.LineBasicMaterial({ color: col });

        const t = String(c.type || c.kind || '').toLowerCase();

        if (t === 'circle' && c.center_at && typeof c.radius === 'number') {
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i <= 56; i++) {
            const a = (i / 56) * Math.PI * 2;
            pts.push(to3D([c.center_at[0] + Math.cos(a) * c.radius, c.center_at[1] + Math.sin(a) * c.radius]));
          }
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
          if (isConstr) line.computeLineDistances();
          grp.add(line);
        } else if (t === 'arc' && c.center_at && c.start_at && c.end_at && typeof c.radius === 'number') {
          const pts2 = getArcPoints2D(c.center_at, c.radius, c.start_at, c.end_at, 36);
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts2.map(to3D)), mat);
          if (isConstr) line.computeLineDistances();
          grp.add(line);
        } else if (c.start_at && c.end_at) {
          const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([to3D(c.start_at), to3D(c.end_at)]),
            mat
          );
          if (isConstr) line.computeLineDistances();
          grp.add(line);
        } else if (Array.isArray(c.points) && c.points.length >= 2) {
          const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(c.points.map(to3D)),
            mat
          );
          if (isConstr) line.computeLineDistances();
          grp.add(line);
        }
      }

      // Render sketch points using real `p.at` coordinate!
      const pts = Array.isArray(detail.points) ? detail.points : [];
      for (const p of pts) {
        const xy: Vec2 | null = p.at || p.point || (typeof p.x === 'number' && typeof p.y === 'number' ? [p.x, p.y] : null);
        if (!xy) continue;
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(isActive ? 0.55 : 0.3, 10, 10),
          new THREE.MeshBasicMaterial({ color: p.fixed ? 0xffffff : isActive ? 0xe0ffe4 : 0xaaaaaa })
        );
        m.position.copy(to3D(xy));
        grp.add(m);
      }
    };

    if (activeSketch != null && activeSketchDetail) {
      drawSketch(activeSketchDetail, true);
    }
    for (const s of sketches) {
      if (s.hidden) continue;
      const sid = s.id ?? s.sketch;
      if (sid === activeSketch) continue;
      drawSketch(s.detail, false);
    }
  }, [sketches, activeSketch, activeSketchDetail, themeKey]);

  // Live rubber-band preview & snap square while drawing in Sketch mode
  useEffect(() => {
    const grp = previewGroupRef.current;
    if (!grp) return;
    grp.clear();
    if (activeSketch == null || !activeSketchDetail) return;

    const basis = getSketchBasis(activeSketchDetail);
    const lift = basis.z.clone().multiplyScalar(0.08);
    const to3D = (pt: Vec2) =>
      basis.origin.clone().addScaledVector(basis.x, pt[0]).addScaledVector(basis.y, pt[1]).add(lift);

    // Snap indicator square
    if (snapPt2D) {
      const sp = snapPt2D;
      const d = 1.2;
      const sq = [
        [sp[0] - d, sp[1] - d] as Vec2,
        [sp[0] + d, sp[1] - d] as Vec2,
        [sp[0] + d, sp[1] + d] as Vec2,
        [sp[0] - d, sp[1] + d] as Vec2,
        [sp[0] - d, sp[1] - d] as Vec2,
      ].map(to3D);
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(sq), new THREE.LineBasicMaterial({ color: 0xf5a623 })));
    }

    if (!sketchDraftStart || !cursor2D) return;
    const mat = new THREE.LineBasicMaterial({ color: 0xf5a623 });
    const a = sketchDraftStart;
    const b = cursor2D;

    if (sketchTool === 'line') {
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([to3D(a), to3D(b)]), mat));
    } else if (sketchTool === 'rectCorner') {
      const pts = [a, [b[0], a[1]] as Vec2, b, [a[0], b[1]] as Vec2, a].map(to3D);
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    } else if (sketchTool === 'rectCenter') {
      const dx = Math.abs(b[0] - a[0]);
      const dy = Math.abs(b[1] - a[1]);
      const pts = [
        [a[0] - dx, a[1] - dy] as Vec2,
        [a[0] + dx, a[1] - dy] as Vec2,
        [a[0] + dx, a[1] + dy] as Vec2,
        [a[0] - dx, a[1] + dy] as Vec2,
        [a[0] - dx, a[1] - dy] as Vec2,
      ].map(to3D);
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    } else if (sketchTool === 'circle') {
      const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 56; i++) {
        const ang = (i / 56) * Math.PI * 2;
        pts.push(to3D([a[0] + Math.cos(ang) * r, a[1] + Math.sin(ang) * r]));
      }
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    } else if (sketchTool === 'polygon') {
      const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const a0 = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 6; i++) {
        const ang = a0 + (i / 6) * Math.PI * 2;
        pts.push(to3D([a[0] + Math.cos(ang) * r, a[1] + Math.sin(ang) * r]));
      }
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    } else if (sketchTool === 'arc3pt') {
      if (sketchDraftMid) {
        const arcPts = circumcircleArc2D(a, sketchDraftMid, b, 32).map(to3D);
        grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(arcPts), mat));
      } else {
        grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([to3D(a), to3D(b)]), mat));
      }
    }
  }, [activeSketch, activeSketchDetail, sketchTool, sketchDraftStart, sketchDraftMid, cursor2D, snapPt2D]);

  const projectToSketch2D = (clientX: number, clientY: number): { pt: Vec2; snapped: Vec2 | null } | null => {
    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    const detail = activeSketchDetailRef.current;
    if (!cam || !canvas || !detail) return null;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const basis = getSketchBasis(detail);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(basis.z, basis.origin);
    const hit = new THREE.Vector3();
    if (!rc.ray.intersectPlane(plane, hit)) return null;
    const rel = hit.sub(basis.origin);
    let x = rel.dot(basis.x);
    let y = rel.dot(basis.y);

    // Snap to origin or existing sketch points
    let snapped: Vec2 | null = null;
    let bestD = Math.max(1.4, camStateRef.current.distance * 0.018);
    if (Math.hypot(x, y) < bestD) {
      x = 0; y = 0; snapped = [0, 0]; bestD = 0;
    }
    for (const p of detail.points || []) {
      const xy = p.at || p.point;
      if (!xy) continue;
      const d = Math.hypot(x - xy[0], y - xy[1]);
      if (d < bestD) {
        bestD = d; x = xy[0]; y = xy[1]; snapped = [xy[0], xy[1]];
      }
    }
    if (!snapped) {
      x = Math.round(x * 2) / 2;
      y = Math.round(y * 2) / 2;
    }
    return { pt: [x, y], snapped };
  };

  const hitTestAt = (clientX: number, clientY: number): SelectionItem | null => {
    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    if (!cam || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);

    const hits = rc.intersectObjects(pickMeshesRef.current, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const body: BodySnapshot | undefined = hit.object.userData?.body;
      const triToBodyIdx: number[] | undefined = hit.object.userData?.triToBodyIdx;
      if (!body) return null;
      const cadPt = threeToVec3(hit.point);

      // Edge proximity check across exact B-rep boundary polylines!
      const edgeThresh = Math.max(0.9, camStateRef.current.distance * 0.015);
      let bestEdge: { index: number; name: string; dist: number } | null = null;
      for (const poly of body.edgePolylines || []) {
        for (const [p0, p1] of poly.segments) {
          const d = computeDistToSeg2(cadPt, p0, p1);
          if (d < edgeThresh && (!bestEdge || d < bestEdge.dist)) {
            bestEdge = { index: poly.index, name: poly.name, dist: d };
          }
        }
      }
      if (bestEdge) {
        return {
          kind: 'edge',
          id: bestEdge.name,
          index: bestEdge.index,
          label: `Edge of ${body.name}`,
          body: body.name,
          point: cadPt,
        };
      }

      // Exact triangle → faceIndex mapping!
      const rawTri = hit.faceIndex != null && triToBodyIdx ? triToBodyIdx[hit.faceIndex] : -1;
      const fIdx = rawTri >= 0 ? body.triFaceIds?.[rawTri] : -1;
      const face = fIdx >= 0 ? body.faces.find((fa) => fa.index === fIdx) : undefined;
      if (face) {
        return {
          kind: 'face',
          id: face.name,
          index: face.index,
          label: `${face.surface_type === 'cylinder' ? 'Cylinder face' : 'Face'} of ${body.name}`,
          body: body.name,
          normal: face.plane_normal || undefined,
          point: face.point || cadPt,
          surfaceType: face.surface_type,
        };
      }
      return { kind: 'body', id: body.name, label: body.name, body: body.name, point: cadPt };
    }

    // Default planes
    const planeMeshes: THREE.Object3D[] = [];
    planesGroupRef.current?.traverse((obj) => {
      if (obj.userData?.kind === 'plane') planeMeshes.push(obj);
    });
    const ph = rc.intersectObjects(planeMeshes, false);
    if (ph.length > 0) {
      const name = ph[0].object.userData.name as string;
      return { kind: 'plane', id: name, label: `${name} plane` };
    }
    return null;
  };

  // Pointer & wheel interaction (mouse + laptop trackpad friendly!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let dragMode: 'orbit' | 'pan' | null = null;
    let downBtn = -1;
    let lastX = 0;
    let lastY = 0;
    let downX = 0;
    let downY = 0;
    let moved = false;

    const onDown = (e: PointerEvent) => {
      camAnimRef.current = null;
      downBtn = e.button;
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
      moved = false;
      if (e.button === 2 || (e.button === 0 && e.altKey)) {
        dragMode = 'orbit';
        canvas.setPointerCapture(e.pointerId);
      } else if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
        dragMode = 'pan';
        canvas.setPointerCapture(e.pointerId);
      } else {
        dragMode = null;
      }
    };

    const onMove = (e: PointerEvent) => {
      if (dragMode) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) moved = true;
        if (dragMode === 'orbit') {
          camStateRef.current.yaw -= dx * 0.45;
          camStateRef.current.pitch += dy * 0.45;
          applyCamImmediate();
        } else if (dragMode === 'pan' && cameraRef.current) {
          const scale = camStateRef.current.distance * 0.0014;
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cameraRef.current.quaternion);
          const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cameraRef.current.quaternion);
          camStateRef.current.target.addScaledVector(right, -dx * scale);
          camStateRef.current.target.addScaledVector(up, dy * scale);
          applyCamImmediate();
        }
        return;
      }

      if (activeSketchRef.current != null && sketchToolRef.current !== 'select' && sketchToolRef.current !== 'dimension') {
        const proj = projectToSketch2D(e.clientX, e.clientY);
        setCursor2D(proj?.pt || null);
        setSnapPt2D(proj?.snapped || null);
      } else {
        const item = hitTestAt(e.clientX, e.clientY);
        setHoveredItem(item);
        onHoverChange?.(item?.label || null);
      }
    };

    const onUp = (e: PointerEvent) => {
      const wasDrag = moved;
      const btn = downBtn;
      if (dragMode) {
        try { canvas.releasePointerCapture(e.pointerId); } catch {}
        dragMode = null;
      }
      downBtn = -1;

      if (wasDrag) return;

      if (btn === 2) {
        onCanvasContextMenu?.(e.clientX, e.clientY);
        return;
      }

      if (btn !== 0 || e.altKey) return;

      if (activeSketchRef.current != null && sketchToolRef.current !== 'select') {
        const proj = projectToSketch2D(e.clientX, e.clientY);
        if (!proj) return;
        const pt = proj.pt;
        const tool = sketchToolRef.current;

        if (tool === 'dimension') {
          // Find nearest sketch curve to click point
          const curves = activeSketchDetailRef.current?.curves || [];
          let bestId: string | null = null;
          let bestD = 5;
          for (const c of curves) {
            if (c.start_at && c.end_at) {
              const ax = c.start_at[0], ay = c.start_at[1], bx = c.end_at[0], by = c.end_at[1];
              const vx = bx - ax, vy = by - ay;
              const l2 = vx * vx + vy * vy || 1;
              const t = Math.max(0, Math.min(1, ((pt[0] - ax) * vx + (pt[1] - ay) * vy) / l2));
              const d = Math.hypot(pt[0] - (ax + t * vx), pt[1] - (ay + t * vy));
              if (d < bestD && c.id != null) { bestD = d; bestId = String(c.id); }
            } else if (c.center_at && typeof c.radius === 'number') {
              const d = Math.abs(Math.hypot(pt[0] - c.center_at[0], pt[1] - c.center_at[1]) - c.radius);
              if (d < bestD && c.id != null) { bestD = d; bestId = String(c.id); }
            }
          }
          if (bestId && onSketchDimension) onSketchDimension(bestId, e.clientX, e.clientY);
          return;
        }

        if (tool === 'point') {
          onSketchAction('point', { point: pt });
        } else if (tool === 'line' || tool === 'rectCorner' || tool === 'rectCenter' || tool === 'circle' || tool === 'polygon') {
          if (!sketchDraftStartRef.current) {
            setSketchDraftStart(pt);
          } else {
            onSketchAction(tool, {
              start: sketchDraftStartRef.current,
              end: pt,
              construction: sketchConstructionRef.current,
            });
            setSketchDraftStart(null);
          }
        } else if (tool === 'arc3pt') {
          if (!sketchDraftStartRef.current) setSketchDraftStart(pt);
          else if (!sketchDraftMidRef.current) setSketchDraftMid(pt);
          else {
            onSketchAction('arc3pt', {
              start: sketchDraftStartRef.current,
              through: sketchDraftMidRef.current,
              end: pt,
              construction: sketchConstructionRef.current,
            });
            setSketchDraftStart(null);
            setSketchDraftMid(null);
          }
        }
        return;
      }

      const item = hitTestAt(e.clientX, e.clientY);
      if (item) {
        onPick(item, e.ctrlKey || e.metaKey || e.shiftKey);
      }
    };

    const onLeave = () => {
      setHoveredItem(null);
      onHoverChange?.(null);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camAnimRef.current = null;
      if (e.ctrlKey || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 0.25) {
        const factor = e.deltaY > 0 ? 1.1 : 0.91;
        camStateRef.current.distance = Math.max(8, Math.min(1200, camStateRef.current.distance * factor));
      } else if (cameraRef.current) {
        const scale = camStateRef.current.distance * 0.0014;
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cameraRef.current.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cameraRef.current.quaternion);
        camStateRef.current.target.addScaledVector(right, e.deltaX * scale);
        camStateRef.current.target.addScaledVector(up, -e.deltaY * scale);
      }
      applyCamImmediate();
    };

    const onCtx = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onCtx);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onCtx);
    };
  }, []);

  const dofText = activeSketchDetail
    ? activeSketchDetail.fully_constrained
      ? 'Fully constrained'
      : `${activeSketchDetail.dof ?? activeSketchDetail.planar_dof ?? '?'} DOF`
    : '';

  return (
    <div ref={containerRef} className="ss-viewport-wrap">
      <canvas ref={canvasRef} className="ss-viewport-canvas" />
      {activeSketch != null ? (
        <div className="ss-sketch-banner">
          Editing {activeSketchDetail?.name || `Sketch ${activeSketch}`} · {sketchTool}
          {dofText ? ` · ${dofText}` : ''}
          {cursor2D ? ` · (${cursor2D[0]}, ${cursor2D[1]} mm)` : ''}
        </div>
      ) : null}
    </div>
  );
};
