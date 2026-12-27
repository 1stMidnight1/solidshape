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
  orbitDelta: (dYawDeg: number, dPitchDeg: number) => void;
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
  onPick: (item: SelectionItem, additive: boolean) => void;
  onSketchAction: (action: string, payload: Record<string, unknown>) => void;
  onCameraChange: (yawDeg: number, pitchDeg: number) => void;
  refHandle?: React.Ref<ViewportHandle>;
}

const DEFAULT_PLANE_SIZE = 70;

function vec3ToThree(v: Vec3): THREE.Vector3 {
  // CAD Z-up -> Three.js Y-up: (x, y, z) -> (x, z, -y)
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

function getSketchFrame(detail: SketchDetail | null): { origin: THREE.Vector3; x: THREE.Vector3; y: THREE.Vector3; z: THREE.Vector3 } {
  const f = detail?.frame;
  if (f?.origin && f?.x && f?.y) {
    const o = vec3ToThree(f.origin);
    const x = vec3ToThree(f.x).normalize();
    const y = vec3ToThree(f.y).normalize();
    const z = f.z ? vec3ToThree(f.z).normalize() : new THREE.Vector3().crossVectors(x, y).normalize();
    return { origin: o, x, y, z };
  }
  const p = String(detail?.plane || 'XY').toUpperCase();
  if (p.includes('XZ') || p.includes('FRONT')) {
    return {
      origin: new THREE.Vector3(0, 0, 0),
      x: new THREE.Vector3(1, 0, 0),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(0, 0, 1),
    };
  }
  if (p.includes('YZ') || p.includes('RIGHT')) {
    return {
      origin: new THREE.Vector3(0, 0, 0),
      x: new THREE.Vector3(0, 0, -1),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(1, 0, 0),
    };
  }
  // Default Top (XY in CAD)
  return {
    origin: new THREE.Vector3(0, 0, 0),
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 0, -1),
    z: new THREE.Vector3(0, 1, 0),
  };
}

function curvePointsTo2D(c: SketchCurve): Vec2[] {
  if (Array.isArray(c.points) && c.points.length >= 2) return c.points;
  if (c.start && c.end) return [c.start, c.end];
  if (c.p0 && c.p1) return [c.p0, c.p1];
  return [];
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
  onPick,
  onSketchAction,
  onCameraChange,
  refHandle,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [planeLabels, setPlaneLabels] = useState<Array<{ name: string; x: number; y: number }>>([]);
  const [sketchDraftStart, setSketchDraftStart] = useState<Vec2 | null>(null);
  const [sketchDraftMid, setSketchDraftMid] = useState<Vec2 | null>(null);
  const [cursor2D, setCursor2D] = useState<Vec2 | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const bodiesGroupRef = useRef<THREE.Group | null>(null);
  const planesGroupRef = useRef<THREE.Group | null>(null);
  const sketchesGroupRef = useRef<THREE.Group | null>(null);
  const previewGroupRef = useRef<THREE.Group | null>(null);
  const pickMeshesRef = useRef<THREE.Object3D[]>([]);
  const clipPlaneRef = useRef(new THREE.Plane(new THREE.Vector3(0, -1, 0), 0));

  // Spherical orbit camera state (yaw/pitch in degrees, target in Three coords)
  const camStateRef = useRef({
    yaw: 38,
    pitch: 28,
    distance: 135,
    target: new THREE.Vector3(0, 6, 0),
    perspective,
  });

  const bodiesRef = useRef(bodies);
  bodiesRef.current = bodies;
  const activeSketchDetailRef = useRef(activeSketchDetail);
  activeSketchDetailRef.current = activeSketchDetail;
  const activeSketchRef = useRef(activeSketch);
  activeSketchRef.current = activeSketch;

  const updateLabels = () => {
    const cam = cameraRef.current;
    const container = containerRef.current;
    if (!cam || !container) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    const anchors: Array<{ name: keyof PlaneVisibility; p: THREE.Vector3 }> = [
      { name: 'Front', p: new THREE.Vector3(-DEFAULT_PLANE_SIZE * 0.44, DEFAULT_PLANE_SIZE * 0.43, 0) },
      { name: 'Top', p: new THREE.Vector3(-DEFAULT_PLANE_SIZE * 0.44, 0, -DEFAULT_PLANE_SIZE * 0.43) },
      { name: 'Right', p: new THREE.Vector3(0, DEFAULT_PLANE_SIZE * 0.43, DEFAULT_PLANE_SIZE * 0.44) },
    ];
    const next: Array<{ name: string; x: number; y: number }> = [];
    for (const a of anchors) {
      if (!planeVisibility[a.name]) continue;
      const v = a.p.clone().project(cam);
      if (v.z >= -1 && v.z <= 1) {
        next.push({ name: a.name, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h });
      }
    }
    setPlaneLabels(next);
  };

  const syncCamera = () => {
    const cam = cameraRef.current;
    if (!cam) return;
    const { yaw, pitch, distance, target } = camStateRef.current;
    const clampedPitch = Math.max(-88, Math.min(88, pitch));
    camStateRef.current.pitch = clampedPitch;
    const yRad = THREE.MathUtils.degToRad(yaw);
    const pRad = THREE.MathUtils.degToRad(clampedPitch);
    const x = distance * Math.cos(pRad) * Math.sin(yRad);
    const y = distance * Math.sin(pRad);
    const z = distance * Math.cos(pRad) * Math.cos(yRad);
    cam.position.set(target.x + x, target.y + y, target.z + z);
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
    updateLabels();
  };

  const fitToScene = () => {
    const group = bodiesGroupRef.current;
    if (!group || group.children.length === 0) {
      camStateRef.current.target.set(0, 0, 0);
      camStateRef.current.distance = 135;
      syncCamera();
      return;
    }
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) {
      camStateRef.current.target.set(0, 0, 0);
      camStateRef.current.distance = 135;
    } else {
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(18, size.length() * 0.65);
      camStateRef.current.target.copy(center);
      camStateRef.current.distance = radius * 2.2;
    }
    syncCamera();
  };

  useImperativeHandle(refHandle, () => ({
    applyPreset(preset: CameraPreset) {
      const s = camStateRef.current;
      switch (preset) {
        case 'iso': s.yaw = 38; s.pitch = 28; break;
        case 'dimetric': s.yaw = 28; s.pitch = 22; break;
        case 'trimetric': s.yaw = 45; s.pitch = 35; break;
        case 'front': s.yaw = 0; s.pitch = 0; break;
        case 'back': s.yaw = 180; s.pitch = 0; break;
        case 'right': s.yaw = 90; s.pitch = 0; break;
        case 'left': s.yaw = -90; s.pitch = 0; break;
        case 'top': s.yaw = 0; s.pitch = 88; break;
        case 'bottom': s.yaw = 0; s.pitch = -88; break;
        case 'fit': fitToScene(); return;
        case 'normalTo': {
          if (activeSketchDetailRef.current) {
            const p = String(activeSketchDetailRef.current.plane || 'XY').toUpperCase();
            if (p.includes('XZ') || p.includes('FRONT')) { s.yaw = 0; s.pitch = 0; }
            else if (p.includes('YZ') || p.includes('RIGHT')) { s.yaw = 90; s.pitch = 0; }
            else { s.yaw = 0; s.pitch = 88; }
          } else {
            fitToScene();
            return;
          }
          break;
        }
      }
      syncCamera();
    },
    orbitDelta(dYawDeg: number, dPitchDeg: number) {
      camStateRef.current.yaw += dYawDeg;
      camStateRef.current.pitch += dPitchDeg;
      syncCamera();
    },
  }));

  // Initialize Three.js renderer & scene once
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(new THREE.Color('#333333'));
    renderer.localClippingEnabled = true;
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // Neutral studio CAD lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const key = new THREE.DirectionalLight(0xffffff, 0.85);
    key.position.set(120, 180, 140);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xcfe2ff, 0.42);
    fill.position.set(-140, -60, -100);
    scene.add(fill);

    const bodiesGroup = new THREE.Group();
    const planesGroup = new THREE.Group();
    const sketchesGroup = new THREE.Group();
    const previewGroup = new THREE.Group();
    scene.add(planesGroup, bodiesGroup, sketchesGroup, previewGroup);
    bodiesGroupRef.current = bodiesGroup;
    planesGroupRef.current = planesGroup;
    sketchesGroupRef.current = sketchesGroup;
    previewGroupRef.current = previewGroup;

    const aspect = Math.max(0.1, container.clientWidth / Math.max(1, container.clientHeight));
    const cam = perspective
      ? new THREE.PerspectiveCamera(36, aspect, 0.5, 4000)
      : new THREE.OrthographicCamera(-60 * aspect, 60 * aspect, 60, -60, 0.5, 4000);
    cameraRef.current = cam;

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
      updateLabels();
    };
    onResize();
    syncCamera();

    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (rendererRef.current && sceneRef.current && cameraRef.current) {
        rendererRef.current.render(sceneRef.current, cameraRef.current);
      }
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
    };
  }, []);

  // Switch Perspective <-> Orthographic cleanly
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const aspect = Math.max(0.1, container.clientWidth / Math.max(1, container.clientHeight));
    const halfH = camStateRef.current.distance * 0.48;
    cameraRef.current = perspective
      ? new THREE.PerspectiveCamera(36, aspect, 0.5, 4000)
      : new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.5, 4000);
    camStateRef.current.perspective = perspective;
    syncCamera();
  }, [perspective]);

  // Build Default Geometry Planes + Origin
  useEffect(() => {
    const grp = planesGroupRef.current;
    if (!grp) return;
    grp.clear();

    const addPlane = (name: keyof PlaneVisibility, rotX: number, rotY: number) => {
      if (!planeVisibility[name]) return;
      const isSelected = selectedItems.some((i) => i.kind === 'plane' && i.id === name);
      const geo = new THREE.PlaneGeometry(DEFAULT_PLANE_SIZE, DEFAULT_PLANE_SIZE);
      const mat = new THREE.MeshBasicMaterial({
        color: isSelected ? 0x3e94ff : 0x999999,
        transparent: true,
        opacity: isSelected ? 0.14 : 0.045,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(rotX, rotY, 0);
      mesh.userData = { kind: 'plane', name };
      grp.add(mesh);

      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: isSelected ? 0x5aa7ff : 0x909090, transparent: true, opacity: isSelected ? 0.95 : 0.55 })
      );
      border.rotation.set(rotX, rotY, 0);
      grp.add(border);
    };

    addPlane('Front', 0, 0);
    addPlane('Top', -Math.PI / 2, 0);
    addPlane('Right', 0, Math.PI / 2);

    if (planeVisibility.Origin) {
      const originDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.95, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.3, 1.85, 24),
        new THREE.MeshBasicMaterial({ color: 0x111111, side: THREE.DoubleSide })
      );
      ring.renderOrder = 2;
      grp.add(originDot);
      // Subtle axes lines at origin
      const mkAxis = (to: THREE.Vector3, color: number) => {
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), to]);
        return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5 }));
      };
      grp.add(mkAxis(new THREE.Vector3(10, 0, 0), 0xe05252));
      grp.add(mkAxis(new THREE.Vector3(0, 10, 0), 0x4b9fff));
      grp.add(mkAxis(new THREE.Vector3(0, 0, -10), 0x52c46c));
    }
    updateLabels();
  }, [planeVisibility, selectedItems]);

  // Update section clipping plane
  useEffect(() => {
    if (sectionAxis === 'x') clipPlaneRef.current.set(new THREE.Vector3(-1, 0, 0), sectionOffset);
    else if (sectionAxis === 'y') clipPlaneRef.current.set(new THREE.Vector3(0, 0, 1), sectionOffset);
    else clipPlaneRef.current.set(new THREE.Vector3(0, -1, 0), sectionOffset);
  }, [sectionAxis, sectionOffset, sectionEnabled]);

  // Build B-rep Body Meshes & Crisp Edges
  useEffect(() => {
    const grp = bodiesGroupRef.current;
    if (!grp) return;
    grp.clear();
    pickMeshesRef.current = [];

    const clippingPlanes = sectionEnabled ? [clipPlaneRef.current] : [];

    for (const body of bodies) {
      if (!body.visible || !body.positions.length || !body.triangles.length) continue;

      const posArr = new Float32Array(body.triangles.length * 9);
      let ptr = 0;
      for (const [i0, i1, i2] of body.triangles) {
        const a = body.positions[i0];
        const b = body.positions[i1];
        const c = body.positions[i2];
        if (!a || !b || !c) continue;
        // CAD Z-up -> Three Y-up: (x, z, -y)
        posArr[ptr++] = a[0]; posArr[ptr++] = a[2]; posArr[ptr++] = -a[1];
        posArr[ptr++] = b[0]; posArr[ptr++] = b[2]; posArr[ptr++] = -b[1];
        posArr[ptr++] = c[0]; posArr[ptr++] = c[2]; posArr[ptr++] = -c[1];
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posArr.subarray(0, ptr), 3));
      geo.computeVertexNormals();

      const isBodySel = selectedItems.some((s) => s.kind === 'body' && s.id === body.name);
      const baseColor = new THREE.Color(body.color || '#7aa3c4');
      if (isBodySel) baseColor.lerp(new THREE.Color('#f5a623'), 0.25);

      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.42,
        metalness: 0.16,
        transparent: body.opacity < 0.999 || visualStyle === 'wireframe',
        opacity: visualStyle === 'wireframe' ? 0.12 : body.opacity,
        side: THREE.DoubleSide,
        clippingPlanes,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { kind: 'body', bodyName: body.name, body };
      grp.add(mesh);
      pickMeshesRef.current.push(mesh);

      if (visualStyle === 'shadedEdges' || visualStyle === 'wireframe') {
        const edgesGeo = new THREE.EdgesGeometry(geo, 18);
        const edgeMat = new THREE.LineBasicMaterial({
          color: visualStyle === 'wireframe' ? 0xc0d4e6 : 0x1b1f24,
          transparent: true,
          opacity: visualStyle === 'wireframe' ? 0.9 : 0.85,
          clippingPlanes,
        });
        grp.add(new THREE.LineSegments(edgesGeo, edgeMat));
      }

      // Highlight selected edges directly
      const selEdges = selectedItems.filter((s) => s.kind === 'edge' && s.body === body.name);
      for (const se of selEdges) {
        const e = body.edges.find((ed) => ed.name === se.id);
        if (e?.start && e?.end) {
          const eg = new THREE.BufferGeometry().setFromPoints([vec3ToThree(e.start), vec3ToThree(e.end)]);
          grp.add(new THREE.Line(eg, new THREE.LineBasicMaterial({ color: 0xf5a623, linewidth: 2 })));
        }
      }

      // Highlight selected faces with subtle orange marker overlay
      const selFaces = selectedItems.filter((s) => s.kind === 'face' && s.body === body.name);
      for (const sf of selFaces) {
        const f = body.faces.find((fa) => fa.name === sf.id);
        if (f?.centroid) {
          const dot = new THREE.Mesh(
            new THREE.SphereGeometry(1.1, 14, 14),
            new THREE.MeshBasicMaterial({ color: 0xf5a623 })
          );
          dot.position.copy(vec3ToThree(f.centroid));
          grp.add(dot);
        }
      }
    }
  }, [bodies, visualStyle, selectedItems, sectionEnabled, sectionAxis, sectionOffset]);

  // Render sketches (both resting and active)
  useEffect(() => {
    const grp = sketchesGroupRef.current;
    if (!grp) return;
    grp.clear();

    const drawSketch = (detail: SketchDetail | null | undefined, isActive: boolean) => {
      if (!detail) return;
      const frame = getSketchFrame(detail);
      const to3D = (pt: Vec2) =>
        frame.origin.clone().addScaledVector(frame.x, pt[0]).addScaledVector(frame.y, pt[1]);

      const curves = Array.isArray(detail.curves) ? detail.curves : [];
      for (const c of curves) {
        const color = c.construction ? 0xaaaaaa : isActive ? 0x5aa7ff : 0xc8d4e0;
        const t = String(c.type || c.kind || '').toLowerCase();
        if (t.includes('circle') && c.center && typeof c.radius === 'number') {
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i <= 48; i++) {
            const a = (i / 48) * Math.PI * 2;
            pts.push(to3D([c.center[0] + Math.cos(a) * c.radius, c.center[1] + Math.sin(a) * c.radius]));
          }
          grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })));
          continue;
        }
        const pts2 = curvePointsTo2D(c);
        if (pts2.length >= 2) {
          const pts3 = pts2.map(to3D);
          grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts3), new THREE.LineBasicMaterial({ color })));
        }
      }

      const pts = Array.isArray(detail.points) ? detail.points : [];
      for (const p of pts) {
        const xy: Vec2 | null = p.point || (typeof p.x === 'number' && typeof p.y === 'number' ? [p.x, p.y] : null);
        if (!xy) continue;
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(isActive ? 0.55 : 0.35, 10, 10),
          new THREE.MeshBasicMaterial({ color: isActive ? 0xffffff : 0xaaaaaa })
        );
        m.position.copy(to3D(xy));
        grp.add(m);
      }
    };

    if (activeSketch != null && activeSketchDetail) {
      drawSketch(activeSketchDetail, true);
    }
    for (const s of sketches) {
      const sid = s.id ?? s.sketch;
      if (sid === activeSketch) continue;
      drawSketch(s.detail, false);
    }
  }, [sketches, activeSketch, activeSketchDetail]);

  // Live rubber-band preview when drawing in Sketch mode
  useEffect(() => {
    const grp = previewGroupRef.current;
    if (!grp) return;
    grp.clear();
    if (activeSketch == null || !sketchDraftStart || !cursor2D) return;

    const frame = getSketchFrame(activeSketchDetail);
    const to3D = (pt: Vec2) =>
      frame.origin.clone().addScaledVector(frame.x, pt[0]).addScaledVector(frame.y, pt[1]);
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
      const p0: Vec2 = [a[0] - dx, a[1] - dy];
      const p1: Vec2 = [a[0] + dx, a[1] - dy];
      const p2: Vec2 = [a[0] + dx, a[1] + dy];
      const p3: Vec2 = [a[0] - dx, a[1] + dy];
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([p0, p1, p2, p3, p0].map(to3D)), mat));
    } else if (sketchTool === 'circle') {
      const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 48; i++) {
        const ang = (i / 48) * Math.PI * 2;
        pts.push(to3D([a[0] + Math.cos(ang) * r, a[1] + Math.sin(ang) * r]));
      }
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    } else if (sketchTool === 'arc3pt' && sketchDraftMid) {
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([to3D(a), to3D(sketchDraftMid), to3D(b)]), mat));
    }
  }, [activeSketch, activeSketchDetail, sketchTool, sketchDraftStart, sketchDraftMid, cursor2D]);

  const projectPointerToSketch2D = (clientX: number, clientY: number): Vec2 | null => {
    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    if (!cam || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);
    const frame = getSketchFrame(activeSketchDetailRef.current);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(frame.z, frame.origin);
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    const rel = hit.sub(frame.origin);
    const x = Math.round(rel.dot(frame.x) * 2) / 2;
    const y = Math.round(rel.dot(frame.y) * 2) / 2;
    return [x, y];
  };

  const handlePickAt = (clientX: number, clientY: number, additive: boolean) => {
    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    if (!cam || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);

    // 1. Check solid body hits first
    const hits = raycaster.intersectObjects(pickMeshesRef.current, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const body: BodySnapshot | undefined = hit.object.userData?.body;
      if (!body) return;
      const cadPt: Vec3 = [hit.point.x, -hit.point.z, hit.point.y];
      const normal = hit.face?.normal ? [hit.face.normal.x, -hit.face.normal.z, hit.face.normal.y] as Vec3 : undefined;

      // Nearest edge pick threshold (adaptive with camera distance)
      const edgeThresh = Math.max(1.2, camStateRef.current.distance * 0.018);
      let bestEdge: { name: string; index: number; dist: number } | null = null;
      for (const e of body.edges) {
        if (!e.start || !e.end) continue;
        const a = vec3ToThree(e.start);
        const b = vec3ToThree(e.end);
        const seg = new THREE.Line3(a, b);
        const closest = seg.closestPointToPoint(hit.point, true, new THREE.Vector3());
        const d = closest.distanceTo(hit.point);
        if (d < edgeThresh && (!bestEdge || d < bestEdge.dist)) {
          bestEdge = { name: e.name, index: e.index, dist: d };
        }
      }
      if (bestEdge) {
        onPick({ kind: 'edge', id: bestEdge.name, index: bestEdge.index, label: `Edge of ${body.name} (${bestEdge.name})`, body: body.name, point: cadPt }, additive);
        return;
      }

      // Match nearest SolidCraft face by normal alignment & centroid distance
      let bestFace = body.faces[0];
      let bestScore = Infinity;
      for (const f of body.faces) {
        const cDist = f.centroid
          ? Math.hypot(cadPt[0] - f.centroid[0], cadPt[1] - f.centroid[1], cadPt[2] - f.centroid[2])
          : 1000;
        let nPenalty = 0;
        if (normal && f.plane_normal) {
          const dot = normal[0] * f.plane_normal[0] + normal[1] * f.plane_normal[1] + normal[2] * f.plane_normal[2];
          nPenalty = (1 - Math.abs(dot)) * 200;
        }
        const score = cDist + nPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestFace = f;
        }
      }
      if (bestFace) {
        onPick(
          {
            kind: 'face',
            id: bestFace.name,
            label: `Face of ${body.name} (${bestFace.name})`,
            body: body.name,
            index: bestFace.index,
            normal: bestFace.plane_normal,
            point: cadPt,
          },
          additive
        );
      } else {
        onPick({ kind: 'body', id: body.name, label: body.name, body: body.name, point: cadPt }, additive);
      }
      return;
    }

    // 2. Otherwise check default planes
    const planeMeshes = (planesGroupRef.current?.children || []).filter((c) => c.userData?.kind === 'plane');
    const ph = raycaster.intersectObjects(planeMeshes, false);
    if (ph.length > 0) {
      const name = ph[0].object.userData.name as string;
      onPick({ kind: 'plane', id: name, label: `${name} plane` }, additive);
    }
  };

  // Pointer & Wheel navigation (Onshape mouse + laptop trackpad friendly!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let dragMode: 'orbit' | 'pan' | null = null;
    let lastX = 0;
    let lastY = 0;
    let downX = 0;
    let downY = 0;
    let moved = false;

    const onDown = (e: PointerEvent) => {
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
      moved = false;
      // Right-drag or Alt+left-drag orbits; Middle-drag or Shift+left-drag pans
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
      if (activeSketchRef.current != null && sketchTool !== 'select' && !dragMode) {
        setCursor2D(projectPointerToSketch2D(e.clientX, e.clientY));
      }
      if (!dragMode) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 3) moved = true;

      if (dragMode === 'orbit') {
        camStateRef.current.yaw -= dx * 0.45;
        camStateRef.current.pitch += dy * 0.45;
        syncCamera();
      } else if (dragMode === 'pan' && cameraRef.current) {
        const scale = camStateRef.current.distance * 0.0014;
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cameraRef.current.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cameraRef.current.quaternion);
        camStateRef.current.target.addScaledVector(right, -dx * scale);
        camStateRef.current.target.addScaledVector(up, dy * scale);
        syncCamera();
      }
    };

    const onUp = (e: PointerEvent) => {
      const wasDrag = moved;
      if (dragMode) {
        canvas.releasePointerCapture(e.pointerId);
        dragMode = null;
      }
      if (!wasDrag && e.button === 0 && !e.altKey) {
        if (activeSketchRef.current != null && sketchTool !== 'select') {
          const pt = projectPointerToSketch2D(e.clientX, e.clientY);
          if (!pt) return;
          if (sketchTool === 'point') {
            onSketchAction('point', { point: pt });
          } else if (sketchTool === 'line' || sketchTool === 'rectCorner' || sketchTool === 'rectCenter' || sketchTool === 'circle') {
            if (!sketchDraftStart) {
              setSketchDraftStart(pt);
            } else {
              onSketchAction(sketchTool, { start: sketchDraftStart, end: pt, construction: sketchConstruction });
              setSketchDraftStart(null);
            }
          } else if (sketchTool === 'arc3pt') {
            if (!sketchDraftStart) setSketchDraftStart(pt);
            else if (!sketchDraftMid) setSketchDraftMid(pt);
            else {
              onSketchAction('arc3pt', { start: sketchDraftStart, through: sketchDraftMid, end: pt, construction: sketchConstruction });
              setSketchDraftStart(null);
              setSketchDraftMid(null);
            }
          }
        } else {
          handlePickAt(e.clientX, e.clientY, e.ctrlKey || e.metaKey || e.shiftKey);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Laptop trackpad pinch emits ctrlKey + wheelY -> zoom
      // Classic mouse wheel emits wheelY -> zoom
      // Horizontal trackpad scroll (deltaX) -> pan smoothly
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
      syncCamera();
    };

    const onCtx = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onCtx);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onCtx);
    };
  }, [sketchTool, sketchConstruction, sketchDraftStart, sketchDraftMid]);

  return (
    <div ref={containerRef} className="ss-viewport-wrap">
      <canvas ref={canvasRef} className="ss-viewport-canvas" />
      {planeLabels.map((l) => (
        <div key={l.name} className="ss-plane-label" style={{ left: l.x, top: l.y }}>
          {l.name}
        </div>
      ))}
      {activeSketch != null ? (
        <div className="ss-sketch-banner">
          Editing Sketch {activeSketch} · Tool: {sketchTool}
          {cursor2D ? ` · (${cursor2D[0]}, ${cursor2D[1]} mm)` : ''}
        </div>
      ) : null}
    </div>
  );
};
