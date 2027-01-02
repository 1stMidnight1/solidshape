import React, { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isEmpty } from '../mesh';
import * as THREE from 'three';
import type {
  Accept,
  BodySnapshot,
  Callout,
  PictureItem,
  PlaneItem,
  PreviewArrow,
  SelectionItem,
  SketchDetail,
  SketchSummary,
  TimelineItem,
  Vec2,
  Vec3,
  Look,
} from '../types';
import { bodyModel, findEdge, findFace, ownerFeature } from './bodyModel';
import { Overlay, type DimChoice } from './Overlay';
import { hitFace, pickAll, pickAt, pickBox, sketchCurveItem, sketchPointItem, type PickWorld } from './pick';
import { useSettings } from '../settings';
import { dragOf, wheelOf } from './navigation';
import { VIEWS, toCad, toThree, uprightView, type CameraRig, type StandardView } from './rig';
import { StudioScene, planeCorners, setInk, wiresOf, type Cut, type Mark, type PlaneDraw, type SceneTheme, type SketchDraw } from './scene';
import { brings, draws, type SketchTools } from './SketchTools';
import { Basis, DEFAULT_FRAMES, curvePoints, frameNormal, isImprint, sketchFrame } from './sketchGeom';

/** A press shorter than this is a click, wherever the mouse went meanwhile. In milliseconds. */
const QUICK = 250;

export interface GhostDraw {
  snap: BodySnapshot;
  /** Null: the part's own colour. */
  color: string | null;
  opacity: number;
  /** Material the feature takes away. */
  cut?: boolean;
}

export interface ViewportHandle {
  view(q: THREE.Quaternion): void;
  standard(view: StandardView): void;
  /** Shows everything, with `now` without a move there. */
  fit(now?: boolean): void;
  /** Looks straight at a face, a plane or a sketch. `fit`: at the open sketch, with everything in view. */
  normalTo(item?: SelectionItem, fit?: boolean): void;
  /** Zooms to these things only. */
  zoomTo(items: SelectionItem[]): void;
  /** The parts alone, small, for lists of documents. */
  picture(): HTMLCanvasElement | null;
  /** The next drag draws the box to zoom to. */
  zoomWindow(): void;
  /** Everything under a point of the window, what is hidden behind something else included. */
  under(x: number, y: number): SelectionItem[];
  /** Where the cursor is in the window, while it is over the view. */
  cursor(): { x: number; y: number } | null;
}

interface ViewportProps {
  handle: React.RefObject<ViewportHandle | null>;
  rig: CameraRig;
  sketch: SketchTools;
  bodies: BodySnapshot[];
  ghosts: GhostDraw[];
  /** Curves in space of the open dialog. */
  wires: Vec3[][] | null;
  /** Thin lines on the faces of its preview. */
  isocurves?: Vec3[][];
  /** What the cursor picks against: the model before the open feature, not its preview. */
  pickBodies: BodySnapshot[];
  timeline: TimelineItem[];
  planes: PlaneItem[];
  hiddenPlanes: string[];
  images?: PictureItem[];
  sketches: SketchSummary[];
  /** Ids of the finished sketches to draw; the rest only light up when hovered in the list. */
  shownSketches: Set<number>;
  activeSketch: SketchDetail | null;
  theme: SceneTheme;
  look: Look;
  cut: Cut;
  selection: SelectionItem[];
  /** Hovered in the feature list. */
  listHover: SelectionItem | null;
  inDialog: boolean;
  accept: Accept | null;
  arrow: PreviewArrow | null;
  callout: Callout | null;
  showConstraints: boolean;
  showExpressions: boolean;
  listedSigns?: string[];
  loose?: { ends: Array<{ at: Vec2; curve: string }>; at: number } | null;
  onPick: (item: SelectionItem) => void;
  /** Everything a box was drawn around. */
  onPickMany: (items: SelectionItem[]) => void;
  onEmpty: () => void;
  /** `item` is what lies under the cursor. */
  onContextMenu: (x: number, y: number, item: SelectionItem | null) => void;
  onFlip: () => void;
  onArrowDrag: (deltaMm: number, done: boolean) => void;
  /** Takes a part along with the cursor; `from` is where on it the drag began. Null when nothing can be moved. */
  onDragBody: ((body: string, from: Vec3, to: Vec3, done: boolean) => void) | null;
  onSelectDimension: (id: string) => void;
  onDimensionText: (id: string, at: Vec2) => void;
  /** A sketch whose dimensions can be chosen. */
  choice?: DimChoice | null;
  /** How parts look while the appearance editor is open. */
  painted?: ((b: BodySnapshot) => Pick<BodySnapshot, 'color' | 'opacity' | 'faceColors'>) | null;
}

const PLANE_HALF = 75;

/** A list stays the same one while the things in it do, so what is drawn from it stays too. */
function useKept<T>(next: T[]): T[] {
  const last = useRef(next);
  if (last.current.length !== next.length || next.some((x, i) => x !== last.current[i])) last.current = next;
  return last.current;
}

const drawnBefore = new WeakMap<SketchDetail, SketchDraw>();
function sketchDraw(detail: SketchDetail, id: number, name: string): SketchDraw[] {
  const hit = drawnBefore.get(detail);
  if (hit?.id === id && hit.name === name) return [hit];
  const frame = sketchFrame(detail);
  if (!frame) return [];
  const made = { id, name, detail, basis: new Basis(frame) };
  drawnBefore.set(detail, made);
  return [made];
}

export const Viewport: React.FC<ViewportProps> = (props) => {
  const { rig, sketch, theme, look, selection, accept, inDialog, cut } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<StudioScene | null>(null);
  const [hover, setHover] = useState<SelectionItem | null>(null);
  const [ready, setReady] = useState(0);
  const { quality } = useSettings();
  const measured = useSyncExternalStore(sketch.subscribe, () => sketch.picks);

  const models = useMemo(() => props.pickBodies.filter((b) => b.visible && !isEmpty(b)).map(bodyModel), [props.pickBodies]);

  const openId = props.activeSketch && (props.activeSketch.id ?? props.activeSketch.sketch);
  const finished = useKept(useMemo<SketchDraw[]>(() => props.sketches.flatMap((s) => (s.detail && s.id != null && s.id !== openId ? sketchDraw(s.detail, Number(s.id), String(s.name)) : [])), [props.sketches, openId]));
  const sketches = useKept(useMemo(() => finished.filter((s) => props.shownSketches.has(s.id)), [finished, props.shownSketches]));
  const active = useMemo<SketchDraw | null>(() => {
    const d = props.activeSketch;
    const frame = sketchFrame(d);
    return d && frame ? { id: Number(d.id ?? d.sketch), name: String(d.name), detail: d, basis: new Basis(frame) } : null;
  }, [props.activeSketch]);

  /** A sketch on a face is laid out around that face. */
  const middle = useMemo<Vec2>(() => {
    const box = new THREE.Box2();
    for (const c of active?.detail.curves || []) if (isImprint(c)) for (const p of curvePoints(c)) box.expandByPoint(new THREE.Vector2(...p));
    if (box.isEmpty()) return [0, 0];
    const c = box.getCenter(new THREE.Vector2());
    return [c.x, c.y];
  }, [active]);
  /** Its plane outline takes its size from the view the sketch was opened in. */
  const outline = useRef<{ id: number; half: Vec2 } | null>(null);
  if (!active) outline.current = null;
  else if (outline.current?.id !== active.id) {
    outline.current = { id: active.id, half: [(0.4137 * rig.width) / rig.pose.ppm, (0.35 * rig.height) / rig.pose.ppm] };
  }

  const half = useMemo(() => {
    let m = 0;
    for (const b of models) for (const v of [b.box.min, b.box.max]) m = Math.max(m, Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
    return Math.max(PLANE_HALF, m * 1.1);
  }, [models]);
  useLayoutEffect(() => rig.see(half * 1.8), [rig, half]);

  const planes = useMemo<PlaneDraw[]>(() => {
    const hidden = new Set(props.hiddenPlanes);
    return [
      ...['Top', 'Front', 'Right'].filter((n) => !hidden.has(n)).map((n) => ({ name: n, frame: DEFAULT_FRAMES[n], half })),
      ...props.planes.filter((p) => !p.hidden).map((p) => ({ name: p.name, frame: p.frame, half, faint: p.id < 0 })),
    ];
  }, [props.planes, props.hiddenPlanes, half]);

  const originVisible = !props.hiddenPlanes.includes('Origin');
  // Nothing can be picked on a part before its faces are known.
  const known = useMemo(() => models.filter((m) => !m.snap.rough), [models]);
  const world: PickWorld = {
    rig,
    models: known,
    // The plane a dialog is about to add cannot be picked for itself.
    planes: active ? [] : planes.filter((p) => !p.faint),
    sketches: active ? [active] : sketches,
    timeline: props.timeline,
    originVisible: originVisible || Boolean(active),
    cut,
  };

  // Handlers read the latest props through this, so the listeners are attached once.
  const live = useRef({ props, world, active, hover, others: sketches, planes });
  live.current = { props, world, active, hover, others: sketches, planes };

  /* ------------------------------------------------------------ camera */

  const corners = (parts = false) => {
    const box = new THREE.Box3();
    for (const m of models) box.union(m.box);
    if (!parts && planes.length) box.union(new THREE.Box3(new THREE.Vector3(-half, -half, -half), new THREE.Vector3(half, half, half)));
    for (const s of parts ? [] : [...sketches, ...(active ? [active] : [])]) {
      for (const c of s.detail.curves || []) for (const p of curvePoints(c)) box.expandByPoint(s.basis.to3(p));
      for (const w of wiresOf(s)) for (const p of w.pts) box.expandByPoint(p);
    }
    if (box.isEmpty()) return [];
    const { min, max } = box;
    return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
  };

  /** Points that enclose what is selected. */
  const pointsOf = (items: SelectionItem[]): THREE.Vector3[] =>
    items.flatMap((s) => {
      if (s.kind === 'body') return models.filter((m) => m.snap.name === s.body).flatMap((m) => m.verts.length > 3 ? m.verts : [m.box.min, m.box.max]);
      const faces = (m: (typeof models)[number], test: (f: number) => boolean) => {
        const pos = m.geometry.getAttribute('position');
        return Array.from(m.faceOf).flatMap((f, i) => (test(f) ? [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, i * 3 + k)) : []));
      };
      if (s.kind === 'face') {
        const f = findFace(models, s);
        return f ? faces(f.m, (x) => x === f.face) : [];
      }
      if (s.kind === 'edge') return findEdge(models, s)?.e.segs ?? [];
      const plane = s.kind === 'plane' && planes.find((p) => p.name === s.id);
      if (plane) return planeCorners(new Basis(plane.frame), plane.half);
      const drawn = allSketches.find((x) => x.id === (s.sketch ?? s.feature));
      const curves = (drawn?.detail.curves || []).filter((c) => s.kind !== 'sketchCurve' || String(c.id) === s.ref).flatMap((c) => curvePoints(c).map((p) => drawn!.basis.to3(p)));
      if (s.kind === 'feature') return [...models.flatMap((m) => faces(m, (f) => ownerFeature(m.faces.get(f)?.name) === s.feature)), ...curves];
      if (s.point && !drawn) return [toThree(s.point)];
      return [...curves, ...(drawn && s.kind !== 'sketchCurve' ? wiresOf(drawn).flatMap((w) => w.pts) : []), ...(s.point ? [toThree(s.point)] : [])];
    });

  useImperativeHandle(props.handle, () => ({
    zoomTo: (items) => {
      const pts = pointsOf(items);
      if (!pts.length) return;
      const pose = rig.fitPose(pts, rig.pose.q);
      // A point has no size to fill the view with.
      const small = pts.every((p) => p.distanceTo(pts[0]) < 1e-6);
      rig.animateTo({ ...pose, ppm: small ? rig.pose.ppm : pose.ppm * 0.8 });
    },
    picture: () => (models.length ? sceneRef.current?.picture(corners(true)) ?? null : null),
    zoomWindow: () => {
      framing.current = true;
      canvasRef.current!.style.cursor = 'zoom-in';
    },
    under: (x, y) => {
      const r = canvasRef.current!.getBoundingClientRect();
      sketch.listed = { x: x - r.left, y: y - r.top };
      return pickAll({ ...world, open: active?.id, sketches: allSketches.filter((s) => s === active || props.shownSketches.has(s.id)) }, x - r.left, y - r.top);
    },
    cursor: () => over.current,
    view: (q) => rig.animateTo(rig.fitPose(corners(), q)),
    standard: (view) => rig.animateTo(rig.fitPose(corners(), VIEWS[view]())),
    fit: (now) => {
      const pose = rig.fitPose(corners(), rig.pose.q);
      if (now) rig.jump(pose);
      else rig.animateTo(pose);
    },
    normalTo: (item, fit) => {
      if (fit && active) {
        rig.animateTo(rig.fitPose(corners(), uprightView(frameNormal(sketchFrame(active.detail)!))));
        return;
      }
      const s = item ?? selection.find((x) => ['face', 'plane', 'region', 'sketch'].includes(x.kind));
      if (s?.kind === 'face') {
        const f = findFace(models, s);
        const info = f?.m.faces.get(f.face);
        if (info?.plane_normal) {
          rig.animateTo({ q: uprightView(info.plane_normal), target: toThree(info.centroid ?? info.point ?? [0, 0, 0]) });
          return;
        }
      }
      if (active && (!s || s.sketch === active.id)) {
        rig.animateTo({ q: uprightView(frameNormal(sketchFrame(active.detail)!)), target: active.basis.to3(middle) });
        return;
      }
      const drawn = s && (s.kind === 'region' || s.kind === 'sketch') ? finished.find((x) => x.id === s.sketch) : undefined;
      const frame = drawn ? sketchFrame(drawn.detail) : planes.find((p) => p.name === s?.id)?.frame;
      if (!frame) return;
      rig.animateTo({ q: uprightView(frameNormal(frame)), target: toThree(frame.origin) });
    },
  }));

  /* ------------------------------------------------------------ scene */

  useEffect(() => {
    const scene = new StudioScene(canvasRef.current!, rig);
    // Lets click tests find a model point on the screen.
    Object.assign(canvasRef.current!, { locate: (p: Vec3) => rig.project(toThree(p)), hovered: () => live.current.hover });
    sceneRef.current = scene;
    const size = () => {
      // It may be told once more while the page goes away.
      const r = wrapRef.current?.getBoundingClientRect();
      if (!r) return;
      scene.resize(r.width, r.height);
      rig.resize(r.width, r.height);
      // A canvas is empty once its size changes, and the next frame is too late: it would flicker while a panel is dragged.
      scene.frame();
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(wrapRef.current!);
    let raf = 0;
    let dots = window.devicePixelRatio;
    const loop = (now: number) => {
      // Moved to another screen: the window can stay as large and still have other pixels.
      if (window.devicePixelRatio !== dots) {
        dots = window.devicePixelRatio;
        size();
        setReady((n) => n + 1);
      }
      rig.tick(now);
      pump.current();
      scene.frame();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    setReady((n) => n + 1);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      scene.dispose();
      sceneRef.current = null;
    };
  }, [rig]);

  // Dots are made for the resolution, so they are drawn anew with it.
  useEffect(() => {
    sceneRef.current?.resize(rig.width, rig.height);
    setReady((n) => n + 1);
  }, [rig, quality]);

  // Layout effects, so that the picture changes in the same frame as the page around it.
  const { light } = theme;
  useLayoutEffect(() => {
    setInk(light);
    sceneRef.current?.setBackground(theme.background);
  }, [theme, light, ready]);
  useLayoutEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.cut = cut;
    scene.setBodies(
      props.bodies
        .filter((b) => !isEmpty(b))
        .map((b) => {
          const { color, opacity, faceColors } = props.painted?.(b) ?? b;
          return { m: bodyModel(b), color: color || theme.part, opacity: opacity ?? 1, faces: faceColors };
        }),
      look,
      theme.edge
    );
  }, [props.bodies, props.painted, look, theme, cut, ready]);
  useLayoutEffect(() => sceneRef.current?.setPlanes(planes, theme.planeBorder), [planes, theme, ready]);
  useLayoutEffect(() => sceneRef.current?.setSketches(sketches), [sketches, light, ready]);
  useLayoutEffect(() => sceneRef.current?.setWires(props.wires || [], props.isocurves), [props.wires, props.isocurves, light, ready]);
  // A picture in a sketch is seen as long as the sketch is.
  const images = JSON.stringify((props.images || []).filter((p) => p.sketch == null || p.sketch === active?.id || props.shownSketches.has(p.sketch)));
  useLayoutEffect(() => sceneRef.current?.setImages(JSON.parse(images)), [images, ready]);
  const note = JSON.stringify(props.callout);
  useLayoutEffect(() => sceneRef.current?.setCallout(JSON.parse(note)), [note, light, ready]);
  useLayoutEffect(() => {
    const [w, h] = outline.current?.half ?? [0, 0];
    sceneRef.current?.setActiveSketch(active, [middle[0] - w, middle[1] - h, middle[0] + w, middle[1] + h]);
    sketch.setContext(active?.detail ?? null, active?.basis ?? null);
  }, [active, middle, sketch, light, ready]);

  const allSketches = useMemo(() => (active ? [...finished, active] : finished), [finished, active]);
  const profiles = useKept(useMemo(() => {
    const picked = new Set(selection.filter((s) => s.kind === 'region' || s.kind === 'sketch').map((s) => s.sketch));
    return allSketches.filter((s) => picked.has(s.id)).map((s) => s.basis);
  }, [selection, allSketches]));
  useLayoutEffect(() => {
    sceneRef.current?.setGhosts(
      props.ghosts
        .filter((g) => !isEmpty(g.snap))
        .map((g) => ({ m: bodyModel(g.snap), color: g.color || g.snap.color || theme.part, opacity: g.opacity, edge: theme.edge, cut: g.cut })),
      profiles
    );
  }, [props.ghosts, profiles, theme, cut, ready]);
  useLayoutEffect(() => {
    const faint = props.ghosts.some((g) => g.cut);
    const marks: Mark[] = selection.map((item) => ({ item, style: inDialog ? 'dialog' : 'select', faint }));
    for (const p of measured) if (p.item) marks.push({ item: p.item, style: 'select' });
    sceneRef.current?.setMarks('marks', marks, known, planes, allSketches);
  }, [selection, measured, inDialog, known, planes, allSketches, cut, ready]);
  const shownHover = hover ?? props.listHover;
  useLayoutEffect(() => {
    const on = shownHover && !selection.some((s) => s.kind === shownHover.kind && s.id === shownHover.id);
    sceneRef.current?.setMarks('hover', on ? [{ item: shownHover, style: 'hover' }] : [], known, planes, allSketches);
  }, [shownHover, selection, known, planes, allSketches, cut, light, ready]);

  /* ------------------------------------------------------------ pointer */

  /** Hover work is done once per frame, on the latest cursor position. */
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const over = useRef<{ x: number; y: number } | null>(null);
  /** Waiting for, or drawing, a box to zoom to. */
  const framing = useRef(false);
  const [frame, setFrame] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const pump = useRef<() => void>(() => {});
  const same = (a: SelectionItem | null, b: SelectionItem | null) => a === b || (a != null && b != null && a.kind === b.kind && a.id === b.id);
  const drawing = () => Boolean(live.current.active) && !['select', 'constraint'].includes(sketch.tool) && !brings(sketch.tool);
  const pick = (x: number, y: number) => {
    const { world: w, props: p, active: a, others } = live.current;
    if (a && brings(sketch.tool)) return pickAt({ ...w, sketches: others }, x, y, { kinds: sketch.tool === 'meshSection' ? ['body'] : sketch.tool === 'use' ? ['edge', 'face', 'vertex', 'sketchCurve', 'sketchPoint'] : ['face', 'edge', 'sketchCurve'] });
    if (a) {
      const own = (...kinds: SelectionItem['kind'][]) => pickAt({ ...w, open: a.id }, x, y, { kinds });
      return (
        own('sketchPoint', 'origin') ??
        outside(x, y, ['vertex', 'sketchPoint']) ??
        own('sketchCurve') ??
        outside(x, y, ['edge', 'sketchCurve']) ??
        (sketch.tool === 'select' ? own('region') : null) ??
        outside(x, y, ['plane'])
      );
    }
    return pickAt(w, x, y, p.accept);
  };
  /** What a sketch can refer to outside itself. */
  const outside = (x: number, y: number, kinds: SelectionItem['kind'][]) => {
    const { world: w, active: a, others, planes: all } = live.current;
    if (!a) return null;
    const crossing = all.filter((p) => !p.faint && Math.abs(new Basis(p.frame).n.dot(a.basis.n)) < 1 - 1e-6);
    return pickAt({ ...w, sketches: others, planes: crossing }, x, y, { kinds, borders: ['select', 'dimension'].includes(sketch.tool) });
  };
  sketch.outside = (x, y) => outside(x, y, ['vertex', 'sketchPoint']) ?? outside(x, y, ['edge', 'sketchCurve']) ?? outside(x, y, ['plane']);
  pump.current = () => {
    const c = cursor.current;
    if (!c) return;
    cursor.current = null;
    sketch.at = c;
    if (drawing()) {
      sketch.move(c.x, c.y);
      if (!same(sketch.hoverItem, live.current.hover)) setHover(sketch.hoverItem);
      return;
    }
    const next = pick(c.x, c.y);
    if (!same(next, live.current.hover)) setHover(next);
  };

  useEffect(() => {
    const el = canvasRef.current!;
    const touches = new Map<number, { x: number; y: number }>();
    let press: { x: number; y: number; button: number; mode: 'none' | 'orbit' | 'pan' | 'zoom' | 'draw' | 'drag' | 'frame' | 'move' | 'box'; moved: boolean; pivot: THREE.Vector3; entity?: string; id: string; since: number; begun?: boolean } | null = null;
    let last = { x: 0, y: 0 };
    let dragging = false;
    let dragFrom: Vec2 | null = null;

    const at = (e: PointerEvent | WheelEvent | MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pivotAt = (p: { x: number; y: number }) => {
      const { world: w } = live.current;
      const hit = hitFace(rig.ray(p.x, p.y).ray, w.models, w.cut);
      if (hit) return hit.at;
      const box = new THREE.Box3();
      for (const m of w.models) box.union(m.box);
      return box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    };

    const down = (e: PointerEvent) => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      el.setPointerCapture(e.pointerId);
      const p = at(e);
      if (e.pointerType === 'touch') touches.set(e.pointerId, p);
      const mode =
        e.pointerType === 'touch'
          ? 'orbit'
          : framing.current && e.button === 0
          ? 'frame'
          : dragOf(e)
          ? dragOf(e)!
          : drawing() && e.button === 0
          ? 'draw'
          : live.current.active && sketch.tool === 'select' && e.button === 0
          ? 'drag'
          : 'none';
      let entity: string | undefined;
      if (mode === 'drag') {
        const hit = pick(p.x, p.y);
        entity = (hit?.kind === 'sketchPoint' || hit?.kind === 'sketchCurve') && hit.sketch === live.current.active!.id ? hit.ref : undefined;
        dragFrom = sketch.basis?.hit(rig.ray(p.x, p.y).ray) ?? null;
      }
      press = { ...p, button: e.button, mode, moved: false, pivot: mode === 'orbit' ? pivotAt(p) : new THREE.Vector3(), entity, id: `${Date.now()}`, since: e.timeStamp };
      if (mode === 'none' && e.button === 0 && live.current.props.onDragBody) {
        const { world: w } = live.current;
        const hit = hitFace(rig.ray(p.x, p.y).ray, w.models, w.cut);
        if (hit) Object.assign(press, { mode: 'move', entity: hit.m.snap.name, pivot: hit.at.clone() });
      }
      last = p;
    };
    /** The part follows the cursor in the plane of the screen. */
    const carry = (was: NonNullable<typeof press>, p: { x: number; y: number }, done: boolean) => {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).applyQuaternion(rig.pose.q), was.pivot);
      const to = rig.ray(p.x, p.y).ray.intersectPlane(plane, new THREE.Vector3());
      if (to) live.current.props.onDragBody?.(was.entity!, toCad(was.pivot), toCad(to), done);
    };
    const move = (e: PointerEvent) => {
      const p = at(e);
      over.current = { x: e.clientX, y: e.clientY };
      if (touches.size === 2 && touches.has(e.pointerId)) {
        const [a, b] = [...touches.values()];
        const before = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
        touches.set(e.pointerId, p);
        const [c, d] = [...touches.values()];
        const after = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2, d: Math.hypot(c.x - d.x, c.y - d.y) };
        rig.pan(after.x - before.x, after.y - before.y);
        if (before.d > 0) rig.zoomAt(after.x, after.y, after.d / before.d);
        if (press) press.moved = true;
        return;
      }
      if (touches.has(e.pointerId)) touches.set(e.pointerId, p);
      if (!press) {
        cursor.current = p;
        return;
      }
      // The button came up where nobody noticed, for example while another window was in front.
      if (e.pointerType === 'mouse' && !e.buttons) {
        lost(e);
        cursor.current = p;
        return;
      }
      if (!press.moved && Math.hypot(p.x - press.x, p.y - press.y) < 4) return;
      const first = !press.moved;
      press.moved = true;
      // Dragged over nothing that moves, the mouse draws a box to select with.
      if (first && press.button === 0 && ((press.mode === 'draw' && sketch.boxes) || (press.mode === 'drag' && !press.entity) || (press.mode === 'none' && !brings(sketch.tool)))) press.mode = 'box';
      if (press.mode === 'frame' || press.mode === 'box') setFrame({ x0: press.x, y0: press.y, x1: p.x, y1: p.y });
      else if (press.mode === 'orbit') rig.orbitAbout(press.pivot, p.x - last.x, p.y - last.y);
      else if (press.mode === 'move') carry(press, p, false);
      else if (press.mode === 'pan') rig.pan(p.x - last.x, p.y - last.y);
      else if (press.mode === 'zoom') rig.zoomAt(press.x, press.y, Math.exp((last.y - p.y) * 0.008));
      else if (press.mode === 'draw') {
        if (sketch.tool === 'trim') {
          if (first) sketch.trimAlong(press.x, press.y);
          sketch.trimAlong(p.x, p.y);
          return;
        }
        // Held for a moment the button draws from where it went down to where it comes up. A quick click with the mouse still moving is one click.
        if (!press.begun && draws(sketch.tool) && e.timeStamp - press.since > QUICK) {
          press.begun = true;
          sketch.click(press.x, press.y);
        }
        cursor.current = p;
      } else if (press.mode === 'drag' && press.entity && dragFrom && !dragging) {
        const to = sketch.basis?.hit(rig.ray(p.x, p.y).ray);
        if (to) {
          dragging = true;
          const from = dragFrom;
          dragFrom = to;
          void sketch.drag(press.entity, from, to, press.id).finally(() => {
            dragging = false;
          });
        }
      }
      last = p;
    };
    const up = (e: PointerEvent) => {
      const p = at(e);
      touches.delete(e.pointerId);
      const was = press;
      press = null;
      if (!was) return;
      if (was.mode === 'frame') {
        framing.current = false;
        el.style.cursor = '';
        setFrame(null);
        const [w, h] = [Math.abs(p.x - was.x), Math.abs(p.y - was.y)];
        if (w < 5 || h < 5) return;
        const k = Math.min(rig.width / w, rig.height / h);
        const { q, target, ppm } = rig.pose;
        const side = new THREE.Vector3(((was.x + p.x) / 2 - rig.width / 2) / ppm, (rig.height / 2 - (was.y + p.y) / 2) / ppm, 0).applyQuaternion(q);
        rig.animateTo({ target: target.clone().add(side), ppm: Math.min(4000, ppm * k) });
        return;
      }
      if (was.mode === 'box') {
        setFrame(null);
        const b = { x0: was.x, y0: was.y, x1: p.x, y1: p.y };
        const { world: w, props: now, active: a } = live.current;
        if (a && sketch.boxes) sketch.takeBox(b);
        else if (a) {
          const own = w.sketches.find((s) => s.id === a.id);
          const { curves, points } = sketch.inBox(b);
          if (own) now.onPickMany([...curves.map((id) => sketchCurveItem(own, id)), ...points.map((id) => sketchPointItem(own, id))]);
        } else now.onPickMany(pickBox(w, b, now.accept));
        return;
      }
      if (was.mode === 'draw' && was.moved && sketch.tool === 'trim') {
        sketch.trimEnd();
        return;
      }
      if (was.mode === 'draw' || (e.pointerType === 'touch' && !was.moved && drawing())) {
        const to = was.moved && !was.begun && draws(sketch.tool) ? was : p;
        sketch.click(to.x, to.y);
        cursor.current = p;
        return;
      }
      if (was.moved && was.mode === 'drag' && was.entity) {
        // Moves that came while the server was busy were skipped.
        const to = sketch.basis?.hit(rig.ray(p.x, p.y).ray);
        if (dragFrom && to && Math.hypot(to[0] - dragFrom[0], to[1] - dragFrom[1]) > 1e-9) void sketch.drag(was.entity, dragFrom, to, was.id);
        sketch.dragged(was.entity, was.id);
      }
      if (was.moved && was.mode === 'move') carry(was, p, true);
      if (was.moved) return;
      if (was.button === 2) {
        live.current.props.onContextMenu(e.clientX, e.clientY, drawing() ? null : pick(p.x, p.y));
        return;
      }
      if (was.button !== 0) return;
      const item = pick(p.x, p.y);
      if (item) live.current.props.onPick(item);
      else live.current.props.onEmpty();
    };
    /** The press ended without the button coming up here: nothing is drawn. */
    const lost = (e: PointerEvent) => {
      if (press?.mode !== 'draw') return up(e);
      touches.delete(e.pointerId);
      press = null;
      sketch.trail = [];
      sketch.emit();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = at(e);
      const { pan, zoom } = wheelOf(e);
      if (pan) rig.pan(...pan);
      else rig.zoomAt(p.x, p.y, Math.exp(zoom * (e.ctrlKey ? 0.01 : 0.0015)));
      cursor.current = p;
    };
    const leave = () => {
      over.current = null;
      cursor.current = null;
      if (live.current.hover) setHover(null);
      if (drawing()) sketch.leave();
    };
    const dbl = (e: MouseEvent) => {
      if (live.current.active && sketch.tool === 'line' && sketch.points.length) {
        sketch.points = [];
        sketch.emit();
      }
      if (live.current.active && sketch.tool === 'select') {
        const p = at(e);
        const item = pick(p.x, p.y);
        if (item?.kind === 'sketchCurve' && item.sketch === live.current.active.id && item.ref) sketch.editText(item.ref);
      }
    };
    const noMenu = (e: MouseEvent) => e.preventDefault();
    // The view also turns, moves and zooms from on top of a handle or a label.
    const wrap = wrapRef.current!;
    const onTop = (e: PointerEvent) => {
      if (e.button === 0 || e.target === el || e.pointerType === 'touch') return;
      e.stopPropagation();
      down(e);
    };
    wrap.addEventListener('pointerdown', onTop, true);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', lost);
    el.addEventListener('pointerleave', leave);
    wrap.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('dblclick', dbl);
    wrap.addEventListener('contextmenu', noMenu);
    return () => {
      wrap.removeEventListener('pointerdown', onTop, true);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', lost);
      el.removeEventListener('pointerleave', leave);
      wrap.removeEventListener('wheel', wheel);
      el.removeEventListener('dblclick', dbl);
      wrap.removeEventListener('contextmenu', noMenu);
    };
  }, [rig, sketch]);

  // What the cursor may pick changed under it.
  useEffect(() => setHover(null), [accept, props.activeSketch, props.pickBodies]);

  return (
    <div ref={wrapRef} className="ss-viewport">
      <canvas ref={canvasRef} className={active && (sketch.tool === 'dimension' || draws(sketch.tool)) ? 'drawing' : ''} />
      {frame ? <div className={`ss-frame ${frame.x1 < frame.x0 && !framing.current ? 'touch' : ''}`} style={{ left: Math.min(frame.x0, frame.x1), top: Math.min(frame.y0, frame.y1), width: Math.abs(frame.x1 - frame.x0), height: Math.abs(frame.y1 - frame.y0) }} /> : null}
      <Overlay
        rig={rig}
        sketch={sketch}
        selection={selection}
        hover={shownHover}
        planes={planes}
        handles={!inDialog}
        originVisible={originVisible || Boolean(active)}
        arrow={props.arrow}
        showConstraints={props.showConstraints}
        showExpressions={props.showExpressions}
        listedSigns={props.listedSigns}
        loose={props.loose}
        onFlip={props.onFlip}
        onArrowDrag={props.onArrowDrag}
        onSelectDimension={props.onSelectDimension}
        onDimensionText={props.onDimensionText}
        choice={props.choice}
      />
    </div>
  );
};
