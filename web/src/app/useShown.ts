import * as THREE from 'three';
import { useEffect, useMemo, useRef } from 'react';
import { api } from '../api';
import { isEmpty } from '../mesh';
import { approx, planeFrame } from '../features/common';
import { copiesIn, drawnSize, dress, outOfPlace } from '../features/simple';
import { tracesOfDetail } from '../features/trace';
import { looseEnds } from '../features/SketchInspect';
import type { BodySnapshot } from '../types';
import { bodyModel, ownerFeature } from '../viewer/bodyModel';
import { LENGTHS, show } from '../viewer/measure';
import type { GhostDraw } from '../viewer/Viewport';
import { toThree } from '../viewer/rig';
import { frameNormal } from '../viewer/sketchGeom';
import { NO_CUT, type Cut } from '../viewer/scene';
import { featuresWith } from '../features/configure';
import { frameAt, keepList } from './state';
import type { AppParts } from './parts';

/** What the view shows: parts, planes, sketches, the cut and the signs of a sketch. */
export function useShown(app: AppParts) {
  const {
    coloring, fail, feature, final, finished, inSketch, inspector, lit, moved, rig, section, selection, session, setFinal, setFinished, setInspector, setSection,
    state, theme, utility,
  } = app;

  const newPicture = (session && feature.preview?.picture) || null;
  const pictures = useMemo(() => {
    const rest = (state?.images || []).filter((p) => !session?.editing || p.sketch !== session.editing.id);
    return newPicture ? [...rest, { ...newPicture, sketch: null }] : rest;
  }, [state?.images, newPicture, session?.editing]);
  const inSpace = feature.preview?.drawn;
  const outline = feature.build?.outline;
  const drawn = useMemo(() => (inSpace ? tracesOfDetail(inSpace).map((t) => t.pts) : outline ?? null), [inSpace, outline]);
  useEffect(() => {
    if (inSketch) return;
    setFinal(false);
    setInspector(null);
  }, [inSketch]);
  const ends = useMemo(() => (inspector === 'profile' ? looseEnds(state?.activeSketchDetail ?? null) : null), [inspector, state?.activeSketchDetail]);
  // While an earlier sketch is open, the finished part keeps up with it.
  useEffect(() => {
    if (!inSketch || !final) return setFinished(null);
    let on = true;
    api.finalBodies().then((r) => on && setFinished(r.bodies)).catch((e) => on && fail(e));
    return () => {
      on = false;
    };
  }, [inSketch, final, state?.doc.revision, fail]);
  const shown = useMemo(() => {
    const hidden = new Set(state.bodies.filter((b) => !b.visible).map((b) => b.name));
    const vis = (list: BodySnapshot[]) => list.filter((b) => !hidden.has(b.name));
    const p = feature.preview;
    // Origins of a joint are picked on the parts where its preview puts them.
    let base = vis(session?.kind === 'joint' && p?.ok && p.bodies ? p.bodies : session?.base ?? moved ?? state.bodies);
    let bodies = finished ? vis(finished) : base;
    let ghosts: GhostDraw[] = [];
    let names = session?.base ? base : state.bodies;
    // Extrudes are see-through, a revolve nearly solid; the slider moves either from there.
    const usual = session?.kind === 'extrude' ? 0.42 : session?.kind === 'revolve' ? 0.93 : 0.72;
    const set = feature.opacity / 0.7;
    // Rounding must not take it past 1: a wall more than solid is not drawn at all.
    const solidity = Math.min(1, set <= 1 ? usual * set : usual + (1 - usual) * ((feature.opacity - 0.7) / 0.3));
    if (session && p?.ok && p.bodies) {
      const all = vis(p.bodies);
      // Parts that this merges or removes stay in the list until it is accepted.
      const now = new Map(p.bodies.map((b) => [b.name, b]));
      names = feature.final ? p.bodies : [...names.map((b) => now.get(b.name) ?? b), ...p.bodies.filter((b) => !names.some((n) => n.name === b.name))];
      if (feature.final || p.op === 'modify' || !p.op) bodies = all;
      else if (p.op === 'new') {
        const made = new Set(p.created || []);
        bodies = all.filter((b) => !made.has(b.name));
        ghosts = all.filter((b) => made.has(b.name)).map((snap) => ({ snap, color: null, opacity: solidity }));
      } else if (p.op === 'add') {
        if (p.ghostBodies?.length) ghosts = p.ghostBodies.map((snap) => ({ snap, color: theme.part, opacity: solidity }));
        else bodies = all;
      } else {
        bodies = all;
        ghosts = (p.ghostBodies || []).map((snap) => ({ snap, color: theme.part, opacity: Math.min(1, 0.15 * set), cut: true }));
      }
    }
    const there = new Set((session?.base ?? state.bodies).map((b) => b.name));
    // Copies of simplified patterns, up to the feature that is open.
    const [pos, id] = [session?.editing?.featurePos, session?.editing?.id];
    const own = feature.build?.full?.copies;
    const copies = (all: boolean, last = false) => [...copiesIn(state.timeline, { upTo: all ? undefined : pos, without: id, rolled: last }), ...(own ? [own] : [])];
    const before = copies(!session?.base);
    [base, bodies] = [dress(base, before), dress(bodies, finished ? copies(true, true) : feature.final ? copies(true) : before)];
    return { base, bodies, ghosts, names, coming: new Set(names.filter((b) => !there.has(b.name)).map((b) => b.name)) };
  }, [state.bodies, state.timeline, session?.base, session?.kind, session?.editing, feature.build?.full, feature.preview, feature.final, feature.opacity, theme.part, finished, moved]);

  /** What the list of parts shows of them. */
  const partRows = useMemo(() => shown.names.map((b) => ({ name: b.name, visible: b.visible, volumeMm3: b.volumeMm3 == null ? null : 0, isMesh: b.isMesh })), [shown.names]);
  // Answers name their parts anew, also those that did not change.
  const bodiesDrawn = useRef<BodySnapshot[]>([]);
  bodiesDrawn.current = keepList(bodiesDrawn.current, shown.bodies, (b) => b.name);
  const bodiesPicked = useRef<BodySnapshot[]>([]);
  bodiesPicked.current = keepList(bodiesPicked.current, shown.base, (b) => b.name);

  const limit = session?.editing?.featurePos ?? Infinity;
  const posOf = useMemo(() => new Map(state.timeline.map((t) => [t.id, t.pos])), [state.timeline]);
  const picked = useMemo(() => (session ? Object.entries(session.sels).flatMap(([k, v]) => (k === 'scope' ? [] : v)) : selection), [session, selection]);
  /** Only the box being filled lights up in the view. */
  // While parts get a color it is the color that shows; the list tells which they are.
  const marks = useMemo(() => (session ? (session.focus ? session.sels[session.focus] || [] : picked) : coloring ? [] : selection), [session, picked, selection, coloring]);
  const drawnSketches = useMemo(() => {
    const used = new Set(session ? picked.map((m) => m.sketch) : []);
    // A sketch that is a step of the feature being edited is about to be drawn anew.
    const own = new Set(state.timeline.filter((t) => t.partOf != null && t.partOf === session?.editing?.id).map((t) => t.id));
    return new Set(state.sketches.filter((s) => (posOf.get(Number(s.id)) ?? 0) < limit && !own.has(Number(s.id)) && (!s.hidden || used.has(Number(s.id)))).map((s) => Number(s.id)));
  }, [state.sketches, session, picked, posOf, limit]);
  const madePlanes = useMemo(() => state.planes.filter((x) => (posOf.get(x.id) ?? 0) < limit), [state.planes, posOf, limit]);
  const planes = useMemo(() => {
    if (session?.kind !== 'plane' || !feature.build?.arrow) return madePlanes;
    return [...madePlanes, { id: -1, name: session.name, hidden: false, frame: frameAt(feature.build.arrow, session.sels.base?.[0], state) }];
  }, [madePlanes, session, feature.build, session?.kind === 'plane' ? state : null]);

  /** Rows of the feature and part lists that belong to what is lit up in the view. */
  const related = useMemo(() => {
    const features = lit ? featuresWith(lit, state) : new Set<number>();
    const bodies = new Set<string>();
    const planes = new Set(marks.filter((s) => s.kind === 'plane').map((s) => s.id));
    for (const s of marks) {
      if (s.feature != null) features.add(s.feature);
      if (s.body) bodies.add(s.body);
      if (s.kind === 'feature') for (const b of shown.base) if (b.faces.some((f) => ownerFeature(f.name) === s.feature)) bodies.add(b.name);
    }
    return { features, bodies, planes };
  }, [marks, shown.base, lit, lit ? state : null]);
  const underdefined = useMemo(
    () => new Set(state.sketches.filter((s) => s.detail && !s.detail.fully_constrained && (s.detail.curves || []).some((c) => !c.fixed)).map((s) => Number(s.id))),
    [state.sketches]
  );

  const lost = useMemo(() => outOfPlace(state), [state.timeline, state.bodies]);

  const readout = useMemo(() => {
    let area = 0;
    let length = 0;
    let across = 0;
    for (const s of marks) {
      const b = shown.base.find((x) => x.name === s.body);
      if (s.kind === 'face') {
        const f = b?.faces.find((x) => x.name === s.ref || x.index === s.index);
        area += (f?.area ?? 0) + (f && b ? drawnSize(state, b.name)?.of(f.index) ?? 0 : 0);
        if (f?.cylinder) across = f.cylinder.radius * 2;
      }
      if (s.kind === 'edge') {
        length += b?.edges.find((x) => x.index === s.index)?.length ?? 0;
        if (s.axis && s.rim) across = toThree(s.rim).distanceTo(toThree(s.axis.origin)) * 2;
      }
    }
    const unit = state.doc.units in LENGTHS ? state.doc.units : 'mm';
    if (across && marks.length === 1) return `Diameter: ${show({ value: across, power: 1 }, unit)}`;
    return area && !length ? `Area: ${show({ value: area, power: 2 }, unit)}` : length && !area ? `Length: ${show({ value: length, power: 1 }, unit)}` : null;
  }, [marks, shown.base, state.bodies, state.timeline, state.doc.units]);

  /** The planes of the section view as they lie now, and what they cut away. */
  const cuts = useMemo(
    () =>
      section.planes.flatMap((p) => {
        const f = planeFrame({ state, bodies: state.bodies, editing: false }, p.item);
        const n = f ? frameNormal(f) : p.item.normal;
        const o = f ? f.origin : p.item.point;
        if (!n || !o) return [];
        const normal = toThree(n).multiplyScalar(p.flip ? 1 : -1);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, toThree(o).addScaledVector(toThree(n), p.offset));
        return [{ plane, normal: n, flip: p.flip }];
      }),
    [section.planes, state]
  );
  const cut = useMemo<Cut>(() => (section.on && cuts.length ? { planes: cuts.map((c) => c.plane), free: new Set(section.free), ghost: utility === 'sectionView' } : NO_CUT), [section.on, section.free, cuts, utility]);
  const sectionArrow = useMemo(() => {
    const c = utility === 'sectionView' && !session ? cuts[section.at] : undefined;
    if (!c) return null;
    const box = new THREE.Box3();
    for (const b of shown.base) if (!isEmpty(b)) box.union(bodyModel(b).box);
    const mid = c.plane.projectPoint(box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()), new THREE.Vector3());
    const s = c.flip ? -1 : 1;
    return { origin: [mid.x, -mid.z, mid.y] as [number, number, number], dir: c.normal.map((v) => v * s) as [number, number, number] };
  }, [utility, session, cuts, section.at, shown.base]);

  const dragFrom = useRef<number | null>(null);
  const onArrowDrag = (delta: number, done: boolean) => {
    const px = 1 / rig.pose.ppm;
    const inch = state.doc.units === 'in';
    const unit = inch ? 25.4 : 1;
    const step = inch ? (px > 0.25 ? 0.05 : px > 0.05 ? 0.02 : 0.005) : px > 0.25 ? 1 : px > 0.05 ? 0.5 : 0.1;
    const round = (mm: number) => Math.round(mm / unit / step) * step;
    if (!session) {
      const p = section.planes[section.at];
      if (!sectionArrow || !p) return;
      dragFrom.current ??= p.offset;
      const offset = round(dragFrom.current + delta * (p.flip ? -1 : 1)) * unit;
      setSection({ ...section, planes: section.planes.map((x) => (x === p ? { ...x, offset } : x)) });
      if (done) dragFrom.current = null;
      return;
    }
    const key = feature.build?.drag;
    if (!key) return;
    dragFrom.current ??= approx(session.values[key], { state, bodies: [], editing: false });
    const value = Math.max(step, round(dragFrom.current + delta));
    feature.setValue(key, `${Number(value.toFixed(4))} ${inch ? 'in' : 'mm'}`);
    if (done) dragFrom.current = null;
  };

  return { ends, partRows, related, shown, underdefined, lost, bodiesDrawn, drawn, bodiesPicked, planes, pictures, drawnSketches, cut, marks, sectionArrow, onArrowDrag, readout };
}
