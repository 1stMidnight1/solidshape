import React, { useEffect, useMemo, useRef, useState } from 'react';
import { steady } from '../steady';
import * as THREE from 'three';
import { keyOf } from '../keys';
import type { Look, MenuEntry, TangentEdges, Vec3, VisualStyle } from '../types';
import { CameraRig, VIEWS, lookFrom, toThree, uprightView, type StandardView } from './rig';

interface ViewCubeProps {
  rig: CameraRig;
  perspective: boolean;
  look: Look;
  /** Whether opening a sketch turns the view to its plane. */
  faceSketch: boolean;
  sectionEnabled: boolean;
  /** Orients the camera; `fit` zooms to everything visible. */
  onView: (q: THREE.Quaternion) => void;
  onStandardView: (view: StandardView) => void;
  onFit: () => void;
  onZoomWindow: () => void;
  onTogglePerspective: () => void;
  onToggleFaceSketch: () => void;
  onLook: (change: Partial<Look>) => void;
  onToggleSection: () => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

/** Half the cube's side in CSS pixels, as measured in Onshape. */
const H = 29;
const CENTER = 90;
const ROUND = 5;

interface Face {
  name: string;
  n: Vec3;
  /** Text runs along u and stands up along v. */
  u: Vec3;
  v: Vec3;
}
const FACES: Face[] = [
  { name: 'Front', n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { name: 'Back', n: [0, 1, 0], u: [-1, 0, 0], v: [0, 0, 1] },
  { name: 'Right', n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { name: 'Left', n: [-1, 0, 0], u: [0, -1, 0], v: [0, 0, 1] },
  { name: 'Top', n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { name: 'Bottom', n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0] },
];
const CORNERS: Vec3[] = [];
for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) CORNERS.push([x, y, z]);
const EDGES: Vec3[] = [];
for (let x = -1; x <= 1; x++)
  for (let y = -1; y <= 1; y++)
    for (let z = -1; z <= 1; z++) if (Math.abs(x) + Math.abs(y) + Math.abs(z) === 2) EDGES.push([x, y, z]);

const AXES: Array<{ name: string; d: Vec3; cls: string; sides: Vec3[] }> = [
  { name: 'X', d: [1, 0, 0], cls: 'x', sides: [[0, -1, 0], [0, 0, -1]] },
  { name: 'Y', d: [0, 1, 0], cls: 'y', sides: [[-1, 0, 0], [0, 0, -1]] },
  { name: 'Z', d: [0, 0, 1], cls: 'z', sides: [[-1, 0, 0], [0, -1, 0]] },
];

type P2 = [number, number];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

function hull(pts: P2[]): P2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: P2[]) => {
    const out: P2[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 1e-6) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}
const pathOf = (pts: P2[]) => `M${pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')}Z`;

/** Two vectors spanning the plane square to n. */
function spanOf(n: Vec3): [Vec3, Vec3] {
  const v = new THREE.Vector3(...n).normalize();
  const a = new THREE.Vector3(Math.abs(v.x) > 0.9 ? 0 : 1, Math.abs(v.x) > 0.9 ? 1 : 0, 0).cross(v).normalize();
  const b = new THREE.Vector3().crossVectors(v, a);
  return [a.toArray() as Vec3, b.toArray() as Vec3];
}

/**
 * The view cube, drawn as SVG from the live camera orientation. It is an orthographic projection of a
 * chamfered cube, so every face, edge strip and corner is an exact shape and nothing can be clipped.
 */
const ViewCubeView: React.FC<ViewCubeProps> = (props) => {
  const { rig, onOpenMenu } = props;
  const [, redraw] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    const off = rig.subscribe(() => {
      if (raf.current) return;
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        redraw((v) => v + 1);
      });
    });
    return () => {
      off();
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [rig]);

  const q = rig.pose.q;
  const inv = useMemo(() => q.clone().invert(), [q]);
  /** CAD unit vector -> screen (x right, y down) and depth towards the eye. */
  const cam = (v: Vec3) => {
    const p = toThree(v).applyQuaternion(inv);
    return { x: p.x, y: -p.y, z: p.z };
  };
  const at = (v: Vec3): P2 => {
    const p = cam(v);
    return [p.x * H, p.y * H];
  };
  const facing = (n: Vec3) => cam(n).z;
  /** SVG matrix that lays a flat drawing (y down) on the plane through c spanned by u, v. */
  const onPlane = (c: Vec3, u: Vec3, v: Vec3) => {
    const o = at(c);
    const a = cam(u);
    const b = cam(v);
    return `matrix(${a.x} ${a.y} ${-b.x} ${-b.y} ${o[0]} ${o[1]})`;
  };

  const go = (dir: Vec3) => {
    const straight = Math.hypot(dir[0], dir[1]) < 1e-6;
    props.onView(straight ? lookFrom(dir, dir[2] > 0 ? [0, 1, 0] : [0, -1, 0]) : uprightView(dir));
  };
  const zone = (id: string, dir: Vec3) => ({
    onPointerEnter: () => setHover(id),
    onPointerLeave: () => setHover((h) => (h === id ? null : h)),
    onClick: () => go(dir),
  });
  const hot = (id: string) => (hover === id ? 'hot' : undefined);

  const shrink = 1 - ROUND / H;
  const outline = hull(CORNERS.map((c) => at(mul(c, shrink))));
  const triad = mul([-1, -1, -1], 1.06) as Vec3;

  const triadLines = AXES.map((a) => {
    const end = add(triad, a.d, 2.03);
    const p = at(triad);
    const e = at(end);
    const l = at(add(triad, a.d, 2.4));
    const front = a.sides.some((s) => facing(s) > 0.02);
    const len = Math.hypot(e[0] - p[0], e[1] - p[1]);
    return { ...a, p, e, l, front, showLetter: len > 12 };
  });
  const drawTriad = (over: boolean) =>
    triadLines.map((t) => (
      <g key={t.name} className={`ss-vc-axis ${t.cls}`} opacity={over ? (t.front ? 1 : 0.3) : 1}>
        <line x1={t.p[0]} y1={t.p[1]} x2={t.e[0]} y2={t.e[1]} />
        {t.showLetter ? (
          <text x={t.l[0]} y={t.l[1]} dy="0.36em">
            {t.name}
          </text>
        ) : null}
      </g>
    ));

  const inset = 0.74 * H;
  const strip = 0.62;

  const openMenu = (e: React.MouseEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    const v = (view: StandardView) => () => props.onStandardView(view);
    const { look, onLook } = props;
    /** An entry that shows the choice and opens the others beside it. */
    const choice = <T,>(list: Array<[T, string, string?]>, now: T, pick: (v: T) => void, off?: string): MenuEntry => ({
      label: list.find(([v]) => v === now)![1],
      checked: !off,
      disabled: Boolean(off),
      tooltip: off,
      menu: list.map(([v, label, id]) => ({ label, shortcut: id && keyOf(id), checked: v === now, onClick: () => pick(v) })),
    });
    const line: MenuEntry = { separator: true, label: '' };
    const bare = look.visualStyle === 'shaded' ? 'Shaded without edges is on' : undefined;
    onOpenMenu(r.right - 250, r.bottom + 4, [
      { label: 'Isometric', shortcut: keyOf('iso'), onClick: v('iso') },
      { label: 'Dimetric', shortcut: keyOf('dimetric'), onClick: v('dimetric') },
      { label: 'Trimetric', shortcut: keyOf('trimetric'), onClick: v('trimetric') },
      line,
      { label: 'Zoom to fit', shortcut: keyOf('fit'), onClick: props.onFit },
      { label: 'Zoom to window', shortcut: keyOf('zoomWindow'), onClick: props.onZoomWindow },
      line,
      { label: 'Perspective view', shortcut: keyOf('perspective'), checked: props.perspective, onClick: props.onTogglePerspective },
      { label: 'Orient normal to sketch on edit', shortcut: keyOf('faceSketch'), checked: props.faceSketch, onClick: props.onToggleFaceSketch },
      line,
      choice<VisualStyle>(
        [['shadedEdges', 'Shaded with edges', 'shadedEdges'], ['shaded', 'Shaded without edges', 'shaded'], ['unshaded', 'Unshaded', 'unshaded'], ['translucent', 'Translucent', 'translucent']],
        look.visualStyle,
        (visualStyle) => onLook({ visualStyle })
      ),
      choice<boolean>(
        [[false, 'Hidden edges removed'], [true, 'Hidden edges visible']],
        look.hiddenEdges,
        (hiddenEdges) => onLook({ hiddenEdges }),
        look.visualStyle === 'translucent' ? 'Translucent parts show every edge' : bare
      ),
      choice<TangentEdges>(
        [['visible', 'Tangent edges visible'], ['phantom', 'Tangent edges phantom'], ['removed', 'Tangent edges removed']],
        look.tangentEdges,
        (tangentEdges) => onLook({ tangentEdges }),
        bare
      ),
      line,
      { label: 'Section view…', icon: 'section', shortcut: keyOf('section'), onClick: props.onToggleSection },
    ]);
  };

  const arrow = (name: string, tip: string, x: number, y: number, rot: number, act: () => void) => (
    <g key={name} className="ss-vc-arrow" transform={`translate(${x} ${y}) rotate(${rot})`} onClick={act}>
      <title>{tip}</title>
      <rect x={-13} y={-11} width={26} height={22} fill="transparent" />
      <path d="M0 -5L7.4 5H-7.4Z" />
    </g>
  );
  const arc = (dir: 1 | -1, act: () => void) => {
    // Radius 67, from 18 to 50 degrees off straight up, with a head at the outer end.
    const pt = (deg: number, r: number): P2 => {
      const a = (deg * Math.PI) / 180;
      return [dir * Math.sin(a) * r, -Math.cos(a) * r];
    };
    const a0 = pt(18, 66);
    const a1 = pt(45, 66);
    const tip = pt(53.5, 66);
    const w0 = pt(44, 58.5);
    const w1 = pt(44, 73.5);
    return (
      <g className="ss-vc-arrow" onClick={act}>
        <title>{dir > 0 ? 'Rotate clockwise' : 'Rotate counterclockwise'}</title>
        <path className="hit" d={`M${a0}A66 66 0 0 ${dir > 0 ? 1 : 0} ${tip}`} />
        <path className="arc" d={`M${a0}A66 66 0 0 ${dir > 0 ? 1 : 0} ${a1}`} />
        <path d={`M${tip}L${w0}L${w1}Z`} />
      </g>
    );
  };

  return (
    <div className="ss-viewcube" onContextMenu={(e) => e.preventDefault()}>
      <svg width={CENTER * 2} height={CENTER * 2} viewBox={`${-CENTER} ${-CENTER} ${CENTER * 2} ${CENTER * 2}`}>
        {arc(-1, () => rig.turn(0, 0, -15))}
        {arc(1, () => rig.turn(0, 0, 15))}
        {arrow('up', 'Rotate up', 0, -69, 0, () => rig.turn(0, -15))}
        {arrow('down', 'Rotate down', 0, 70, 180, () => rig.turn(0, 15))}
        {arrow('left', 'Rotate left', -70, 0, -90, () => rig.turn(-15, 0))}
        {arrow('right', 'Rotate right', 70, 0, 90, () => rig.turn(15, 0))}

        <g className="ss-vc-behind">{drawTriad(false)}</g>
        <path className="ss-vc-body" d={pathOf(outline)} strokeWidth={ROUND * 2} />

        {EDGES.map((e) => {
          const parts = FACES.filter((f) => dot(f.n, e) > 0.5 && facing(f.n) > 0.02);
          if (!parts.length) return null;
          const along: Vec3 = [e[0] ? 0 : 1, e[1] ? 0 : 1, e[2] ? 0 : 1];
          const id = `e${e}`;
          return (
            <g key={id} className={`ss-vc-edge ${hot(id) || ''}`} {...zone(id, e)}>
              {parts.map((f) => {
                const other = add(e, f.n, -1);
                const inner = add(f.n, other, 0.78);
                const outer = add(f.n, other, 1);
                return (
                  <path
                    key={f.name}
                    d={pathOf([at(add(inner, along, -strip)), at(add(outer, along, -strip)), at(add(outer, along, strip)), at(add(inner, along, strip))])}
                  />
                );
              })}
            </g>
          );
        })}

        {CORNERS.map((c) => {
          const z = facing(mul(c, 1 / Math.sqrt(3)));
          if (z < -0.12) return null;
          const [u, v] = spanOf(c);
          const id = `c${c}`;
          return (
            <circle
              key={id}
              r={7.2}
              transform={onPlane(mul(c, 0.93), u, v)}
              className={`ss-vc-corner ${hot(id) || ''}`}
              {...zone(id, c)}
            />
          );
        })}

        {FACES.map((f) => {
          if (facing(f.n) < 0.02) return null;
          return (
            <g key={f.name} transform={onPlane(f.n, f.u, f.v)} className={`ss-vc-face ${hot(f.name) || ''}`} {...zone(f.name, f.n)}>
              <rect x={-inset} y={-inset} width={inset * 2} height={inset * 2} rx={8} />
              <text dy="0.35em">{f.name}</text>
            </g>
          );
        })}
        <g className="ss-vc-over">{drawTriad(true)}</g>
      </svg>
      <button type="button" className="ss-vc-menu" title="Camera and display options" onClick={openMenu}>
        <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true">
          <path d="M9 1.2L17 4.6L9 8.2L1 4.6Z" fill="currentColor" />
          <path d="M1 4.6L9 8.2V19L1 15.4Z" fill="currentColor" fillOpacity="0.84" />
          <path d="M17 4.6L9 8.2V19L17 15.4Z" fill="currentColor" fillOpacity="0.62" />
        </svg>
        <svg width="9" height="6" viewBox="0 0 9 6" aria-hidden="true">
          <path d="M0 .5H9L4.5 5.5Z" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
};

export { VIEWS };
export const ViewCube = steady(ViewCubeView);
