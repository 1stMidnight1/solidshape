import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Icon } from '../icons';
import type { MenuEntry, VisualStyle } from '../types';

export type CameraPreset =
  | 'iso'
  | 'dimetric'
  | 'trimetric'
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'fit'
  | 'normalTo';

interface ViewCubeProps {
  yawDeg: number;
  pitchDeg: number;
  perspective: boolean;
  visualStyle: VisualStyle;
  sectionEnabled: boolean;
  orientNormalOnSketch: boolean;
  showPlanes: boolean;
  accentHex?: string;
  onSelectOrientation: (yawDeg: number, pitchDeg: number, fit?: boolean) => void;
  onPreset: (preset: CameraPreset) => void;
  onOrbitDelta: (dYawDeg: number, dPitchDeg: number) => void;
  onTogglePerspective: () => void;
  onSetVisualStyle: (style: VisualStyle) => void;
  onToggleSection: () => void;
  onToggleOrientNormal: () => void;
  onToggleAllPlanes: () => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

function makeFaceTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#404440';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle corner/edge bevel guides (Onshape 26-zone visual cue)
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(42, 42, 172, 172);

  // Outer crisp border
  ctx.strokeStyle = '#9aa39a';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 250);

  // Label
  ctx.fillStyle = '#f0f4f0';
  ctx.font = '700 44px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

function makeAxisSprite(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.font = '700 40px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(0,0,0,0.8)';
  ctx.lineWidth = 6;
  ctx.strokeText(text, 32, 34);
  ctx.fillStyle = color;
  ctx.fillText(text, 32, 34);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.46, 0.46, 1);
  return sp;
}

function zoneLabel(sx: number, sy: number, sz: number): string {
  const parts: string[] = [];
  if (sy > 0) parts.push('Top');
  else if (sy < 0) parts.push('Bottom');
  if (sz > 0) parts.push('Front');
  else if (sz < 0) parts.push('Back');
  if (sx > 0) parts.push('Right');
  else if (sx < 0) parts.push('Left');
  return parts.join('–') || 'View';
}

function zoneToYawPitch(sx: number, sy: number, sz: number): { yaw: number; pitch: number } {
  const dir = new THREE.Vector3(sx, sy, sz).normalize();
  const pitch = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)));
  const yaw = Math.abs(dir.x) < 1e-4 && Math.abs(dir.z) < 1e-4
    ? 0
    : THREE.MathUtils.radToDeg(Math.atan2(dir.x, dir.z));
  return { yaw, pitch: THREE.MathUtils.clamp(pitch, -88, 88) };
}

/**
 * Interactive WebGL 3D ViewCube with:
 *   - 26 clickable zones (6 faces, 12 edges, 8 corners) with live hover highlight
 *   - CAD Z-up RGB X/Y/Z axis triad anchored at the cube corner
 *   - Non-overlapping outer cardinal & CW/CCW roll arrows
 */
export const ViewCube: React.FC<ViewCubeProps> = ({
  yawDeg,
  pitchDeg,
  perspective,
  visualStyle,
  sectionEnabled,
  orientNormalOnSketch,
  showPlanes,
  accentHex = '#68b873',
  onSelectOrientation,
  onPreset,
  onOrbitDelta,
  onTogglePerspective,
  onSetVisualStyle,
  onToggleSection,
  onToggleOrientNormal,
  onToggleAllPlanes,
  onOpenMenu,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const hoverZoneRef = useRef<{ sx: number; sy: number; sz: number } | null>(null);
  const camRef = useRef<THREE.PerspectiveCamera | null>(null);
  const cubeRef = useRef<THREE.Mesh | null>(null);
  const hlRef = useRef<THREE.Mesh | null>(null);
  const yawPitchRef = useRef({ yaw: yawDeg, pitch: pitchDeg });
  yawPitchRef.current = { yaw: yawDeg, pitch: pitchDeg };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = 114;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(dpr);
    renderer.setSize(size, size, false);
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camRef.current = camera;

    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 0.55);
    key.position.set(4, 5, 6);
    scene.add(key);

    // Three.js BoxGeometry material order: +X (Right), -X (Left), +Y (Top), -Y (Bottom), +Z (Front), -Z (Back)
    const mats = [
      new THREE.MeshLambertMaterial({ map: makeFaceTexture('RIGHT') }),
      new THREE.MeshLambertMaterial({ map: makeFaceTexture('LEFT') }),
      new THREE.MeshLambertMaterial({ map: makeFaceTexture('TOP') }),
      new THREE.MeshLambertMaterial({ map: makeFaceTexture('BOTTOM') }),
      new THREE.MeshLambertMaterial({ map: makeFaceTexture('FRONT') }),
      new THREE.MeshLambertMaterial({ map: makeFaceTexture('BACK') }),
    ];

    const cube = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.12, 1.12), mats);
    cubeRef.current = cube;
    scene.add(cube);

    // Subtle crisp dark outer wireframe edges
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(cube.geometry),
      new THREE.LineBasicMaterial({ color: 0x1a1c1a })
    );
    cube.add(outline);

    // Hover highlight mesh (face, edge strip, or corner box)
    const hlMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(accentHex),
      transparent: true,
      opacity: 0.62,
      depthTest: false,
    });
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), hlMat);
    hl.visible = false;
    hl.renderOrder = 4;
    hlRef.current = hl;
    scene.add(hl);

    // CAD Z-up RGB X/Y/Z Axis Triad anchored outside the back-left-bottom corner
    // so arrows frame the cube without covering the FRONT/RIGHT/TOP face labels!
    const triadOrigin = new THREE.Vector3(-0.62, -0.62, -0.62);
    const axisLen = 1.48;
    const mkAxis = (dir: THREE.Vector3, hex: string, letter: string) => {
      const end = triadOrigin.clone().addScaledVector(dir, axisLen);
      const geo = new THREE.BufferGeometry().setFromPoints([triadOrigin, end]);
      scene.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: hex, depthTest: true })));
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.068, 0.17, 10),
        new THREE.MeshBasicMaterial({ color: hex, depthTest: true })
      );
      cone.position.copy(end);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      scene.add(cone);
      const sp = makeAxisSprite(letter, hex);
      sp.position.copy(triadOrigin.clone().addScaledVector(dir, axisLen + 0.24));
      scene.add(sp);
    };
    mkAxis(new THREE.Vector3(1, 0, 0), '#e55c5c', 'X');
    mkAxis(new THREE.Vector3(0, 0, -1), '#5dc46b', 'Y');
    mkAxis(new THREE.Vector3(0, 1, 0), '#4e9af1', 'Z');

    let raf = 0;
    const render = () => {
      raf = requestAnimationFrame(render);
      const { yaw, pitch } = yawPitchRef.current;
      const yR = THREE.MathUtils.degToRad(yaw);
      const pR = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitch, -88, 88));
      const d = 5.1;
      camera.position.set(
        d * Math.cos(pR) * Math.sin(yR),
        d * Math.sin(pR),
        d * Math.cos(pR) * Math.cos(yR)
      );
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
    render();

    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
    };
  }, []);

  // Live update hover highlight color when theme changes
  useEffect(() => {
    if (hlRef.current) {
      (hlRef.current.material as THREE.MeshBasicMaterial).color.set(accentHex);
    }
  }, [accentHex]);

  const computeZoneFromEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const cam = camRef.current;
    const cube = cubeRef.current;
    if (!canvas || !cam || !cube) return null;
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const hits = rc.intersectObject(cube, false);
    if (!hits.length) return null;
    const pt = hits[0].point; // local coords in [-0.56, 0.56]
    const thresh = 0.28;
    const q = (v: number) => (v > thresh ? 1 : v < -thresh ? -1 : 0);
    return { sx: q(pt.x), sy: q(pt.y), sz: q(pt.z) };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const z = computeZoneFromEvent(e);
    hoverZoneRef.current = z;
    const hl = hlRef.current;
    if (!hl) return;
    if (!z || (z.sx === 0 && z.sy === 0 && z.sz === 0)) {
      hl.visible = false;
      setHoverLabel(null);
      return;
    }
    const size = (v: number) => (v === 0 ? 0.62 : 0.26);
    hl.scale.set(size(z.sx) / 0.32, size(z.sy) / 0.32, size(z.sz) / 0.32);
    hl.position.set(z.sx * 0.45, z.sy * 0.45, z.sz * 0.45);
    hl.visible = true;
    setHoverLabel(zoneLabel(z.sx, z.sy, z.sz));
  };

  const onPointerLeave = () => {
    hoverZoneRef.current = null;
    if (hlRef.current) hlRef.current.visible = false;
    setHoverLabel(null);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const z = computeZoneFromEvent(e);
    if (!z || (z.sx === 0 && z.sy === 0 && z.sz === 0)) return;
    const { yaw, pitch } = zoneToYawPitch(z.sx, z.sy, z.sz);
    onSelectOrientation(yaw, pitch, true);
  };

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.right - 220, r.bottom + 3, [
      { label: 'Isometric', shortcut: 'Shift+7', onClick: () => onPreset('iso') },
      { label: 'Dimetric', onClick: () => onPreset('dimetric') },
      { label: 'Trimetric', onClick: () => onPreset('trimetric') },
      { separator: true, label: '' },
      { label: 'Zoom to fit', shortcut: 'F', onClick: () => onPreset('fit') },
      { label: 'Normal to selection', shortcut: 'N', onClick: () => onPreset('normalTo') },
      { separator: true, label: '' },
      { label: 'Perspective view', checked: perspective, onClick: onTogglePerspective },
      { label: 'Orient normal to sketch on edit', checked: orientNormalOnSketch, onClick: onToggleOrientNormal },
      { label: 'Show default planes', checked: showPlanes, onClick: onToggleAllPlanes },
      { separator: true, label: '' },
      { label: 'Shaded with edges', checked: visualStyle === 'shadedEdges', onClick: () => onSetVisualStyle('shadedEdges') },
      { label: 'Shaded without edges', checked: visualStyle === 'shaded', onClick: () => onSetVisualStyle('shaded') },
      { label: 'Wireframe / Hidden edges', checked: visualStyle === 'wireframe', onClick: () => onSetVisualStyle('wireframe') },
      { separator: true, label: '' },
      { label: 'Section view…', checked: sectionEnabled, onClick: onToggleSection },
    ]);
  };

  return (
    <div className="ss-viewcube-container" onContextMenu={(e) => e.preventDefault()}>
      <div className="ss-vc-ring">
        <button type="button" className="ss-vc-arrow up" title="Orbit up" onClick={() => onOrbitDelta(0, 22)}>
          <Icon name="arrowUp" size={13} />
        </button>
        <button type="button" className="ss-vc-arrow down" title="Orbit down" onClick={() => onOrbitDelta(0, -22)}>
          <Icon name="arrowDown" size={13} />
        </button>
        <button type="button" className="ss-vc-arrow left" title="Orbit left" onClick={() => onOrbitDelta(-30, 0)}>
          <Icon name="arrowLeft" size={13} />
        </button>
        <button type="button" className="ss-vc-arrow right" title="Orbit right" onClick={() => onOrbitDelta(30, 0)}>
          <Icon name="arrowRight" size={13} />
        </button>
        <button type="button" className="ss-vc-arrow ccw" title="Rotate 90° CCW" onClick={() => onOrbitDelta(-90, 0)}>
          <Icon name="rotateCcw" size={12} />
        </button>
        <button type="button" className="ss-vc-arrow cw" title="Rotate 90° CW" onClick={() => onOrbitDelta(90, 0)}>
          <Icon name="rotateCw" size={12} />
        </button>

        <canvas
          ref={canvasRef}
          className="ss-vc-canvas"
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          onPointerDown={onPointerDown}
          title="Click any face, edge, or corner to orient & center view"
        />
      </div>

      <div className="ss-vc-menu-row">
        {hoverLabel ? <span className="ss-vc-hint">{hoverLabel}</span> : null}
        <button type="button" className="ss-vc-menu-trigger" title="Camera and display options" onClick={openMenu}>
          <Icon name="cube" size={13} />
          <Icon name="chevronDown" size={11} />
        </button>
      </div>
    </div>
  );
};
