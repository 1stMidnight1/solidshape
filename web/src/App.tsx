import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, connectWebSocket, shapeOfImage } from './api';
import { TopBar } from './components/TopBar';
import { LeftRail } from './components/LeftRail';
import { RightRail } from './components/RightRail';
import { CONSTRAINTS, FeatureToolbar, SketchToolbar, type ConstraintTool } from './components/Toolbar';
import { LeftPanel, isSketch } from './components/LeftPanel';
import { BottomBar } from './components/BottomBar';
import { ContextMenu } from './components/ContextMenu';
import { SearchPalette } from './components/SearchPalette';
import { followAll } from './features/follow';
import { UtilityPanel, type Section } from './components/UtilityPanels';
import { FEATURES, planeFrame, planeRef } from './features/defs';
import { tracesOfDetail } from './features/trace';
import { FeatureDialog } from './features/FeatureDialog';
import { TextDialog } from './features/TextDialog';
import { SketchDialog } from './features/SketchDialog';
import { ConstraintManager, looseEnds, ProfileInspector } from './features/SketchInspect';
import { accepts, nextName, useFeature } from './features/useFeature';
import { applyThemeConfig, loadThemeConfig, saveThemeConfig, type SavedThemeConfig } from './themes';
import type {
  Accept,
  AppState,
  BodySnapshot,
  DialogKind,
  FeatureUi,
  Frame,
  MenuEntry,
  SelectionItem,
  SketchTool,
  TimelineItem,
  VisualStyle,
} from './types';
import { ownerFeature } from './viewer/bodyModel';
import { ViewCube } from './viewer/ViewCube';
import { Viewport, type GhostDraw, type ViewportHandle } from './viewer/Viewport';
import { CameraRig, VIEWS, uprightView, type StandardView } from './viewer/rig';
import { SketchTools, brings } from './viewer/SketchTools';
import { Basis, DEFAULT_FRAMES, isDrawn, sketchFrame } from './viewer/sketchGeom';
import type { SceneTheme } from './viewer/scene';

const EMPTY: AppState = {
  engine: { connected: false, version: '', backend: 'solidcraft-cli' },
  doc: { name: 'Untitled document', path: null, dirty: false, revision: 0, units: 'mm', undo: 0, redo: 0, marker: 0, defaultProjectsDir: '' },
  tabs: [{ id: 'ps-1', name: 'Part Studio 1', type: 'part-studio' }],
  activeTabId: 'ps-1',
  activeSketch: null,
  activeSketchDetail: null,
  timeline: [],
  sketches: [],
  bodies: [],
  planes: [],
  hiddenPlanes: [],
  isolatedBody: null,
  massProperties: null,
  params: [],
};

const UTILITY: DialogKind[] = ['measure', 'massProps', 'export', 'openSave', 'docDetails', 'appearances', 'variables', 'sectionView', 'settings'];
const PLANE_BOX: Accept = { kinds: ['plane', 'face'], planar: true };
const same = (a: SelectionItem, b: SelectionItem) => a.kind === b.kind && a.id === b.id;

/** Engine messages, without its internal constraint names. */
const readable = (e: unknown) => {
  const text = (e instanceof Error ? e.message : String(e)).replace(/\s*\(conflicts with [^)]*\)/, '').trim();
  const full = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(full) ? full : `${full}.`;
};
const versionOf = (s: AppState) => `${s.activeTabId}:${s.doc.revision}`;

/** Every reply carries the whole model. Keep what did not change, so nothing is rebuilt or redrawn for it. */
function mergeState(prev: AppState, next: AppState): AppState {
  const keep = <T,>(a: T | undefined, b: T): T => (a !== undefined && JSON.stringify(a) === JSON.stringify(b) ? a : b);
  const bodies = next.bodies.map((b) => keep(prev.bodies.find((x) => x.name === b.name && x.triangles.length === b.triangles.length), b));
  return {
    ...next,
    bodies: bodies.length === prev.bodies.length && bodies.every((b, i) => b === prev.bodies[i]) ? prev.bodies : bodies,
    sketches: keep(prev.sketches, next.sketches),
    activeSketchDetail: keep(prev.activeSketchDetail, next.activeSketchDetail),
    timeline: keep(prev.timeline, next.timeline),
    planes: keep(prev.planes, next.planes),
    hiddenPlanes: keep(prev.hiddenPlanes, next.hiddenPlanes),
    params: keep(prev.params, next.params),
  };
}

export const App: React.FC = () => {
  const [state, setRawState] = useState<AppState>(EMPTY);
  const [online, setOnline] = useState(false);
  const [themeConfig, setThemeConfig] = useState<SavedThemeConfig>(loadThemeConfig);
  const [selection, setSelection] = useState<SelectionItem[]>([]);
  const [listHover, setListHover] = useState<SelectionItem | null>(null);
  const [utility, setUtility] = useState<DialogKind | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  /** An existing sketch that let go of its plane and waits for another one. */
  const [moving, setMoving] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean; action?: { label: string; run: () => void }; at?: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [leftWidth, setLeftWidth] = useState(206);
  const [leftClosed, setLeftClosed] = useState(false);
  const [perspective, setPerspective] = useState(false);
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('shadedEdges');
  const [section, setSection] = useState<Section>({ on: false, axis: 'z', offset: 5 });
  const [tool, setTool] = useState<SketchTool>('select');
  const [construction, setConstruction] = useState(false);
  const [constraint, setConstraint] = useState<ConstraintTool | null>(null);
  const [showConstraints, setShowConstraints] = useState(false);
  const [showExpressions, setShowExpressions] = useState(false);
  const [final, setFinal] = useState(false);
  const [inspector, setInspector] = useState<'profile' | 'constraints' | null>(null);
  const [endAt, setEndAt] = useState(-1);
  const [listedSigns, setListedSigns] = useState<string[]>([]);
  const [finished, setFinished] = useState<BodySnapshot[] | null>(null);

  const latest = useRef(state);
  latest.current = state;
  const view = useRef<ViewportHandle | null>(null);
  const rig = useMemo(() => new CameraRig(), []);
  const setState = useCallback((next: AppState) => setRawState((prev) => mergeState(prev, next)), []);

  const timer = useRef(0);
  const notify = useCallback((text: string, error = false) => {
    window.clearTimeout(timer.current);
    setNotice({ text, error });
    timer.current = window.setTimeout(() => setNotice(null), error ? 6000 : 2600);
  }, []);
  const fail = useCallback((e: unknown) => notify(readable(e), true), [notify]);

  // "Restore" undoes the last step, so the offer ends with the next change to the model.
  const version = versionOf(state);
  useEffect(() => setNotice((n) => (n?.at && n.at !== version ? null : n)), [version]);

  const run = useCallback(
    async (command: string, params: Record<string, unknown> = {}) => {
      const at = command === 'sketch.finish' ? (latest.current.timeline.find((t) => t.id === latest.current.activeSketch)?.pos ?? Infinity) : /^timeline\.(delete|suppress)$/.test(command) ? 0 : Infinity;
      const r = await api.execute(command, params);
      setState(r.state);
      return Number.isFinite(at) ? { ...r, state: await followAll(r.state, at, `follow-${Date.now()}`, setState, fail) } : r;
    },
    [setState, fail]
  );
  const meta = useCallback(
    (payload: Record<string, unknown>) =>
      api
        .updateMeta(payload)
        .then((r) => setState(r.state))
        .catch(fail),
    [setState, fail]
  );

  /** Keys pressed while the server is still opening something wait their turn, so nobody has to type slower on a slow link. */
  const held = useRef<KeyboardEvent[] | null>(null);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  const holdKeys = useCallback(async <T,>(job: () => Promise<T>): Promise<T> => {
    if (held.current) return job();
    const queue: KeyboardEvent[] = [];
    held.current = queue;
    try {
      return await job();
    } finally {
      const next = () => {
        const e = queue.shift();
        if (!e) {
          held.current = null;
          return;
        }
        keys.current(e);
        setTimeout(next, 0);
      };
      // Give React a moment to draw what just opened.
      setTimeout(next, 30);
    }
  }, []);

  const frames = useRef(new Map<string, Frame>());
  frames.current = new Map([...Object.entries(DEFAULT_FRAMES), ...state.planes.map((p): [string, Frame] => [p.name, p.frame])]);
  const sketchRef = useRef<SketchTools | null>(null);
  if (!sketchRef.current) {
    sketchRef.current = new SketchTools(rig, {
      run: async (command, params, gesture) => {
        const r = await api.execute(command, params, undefined, gesture);
        const detail = r.state.activeSketchDetail;
        const frame = sketchFrame(detail);
        // The next step in the queue needs the new geometry before React has drawn it.
        if (detail && frame) sketchRef.current!.setContext(detail, new Basis(frame));
        setState(r.state);
        return { result: r.result, detail };
      },
      error: (m) => fail(m),
      hint: (m) => {
        window.clearTimeout(timer.current);
        setNotice(m ? { text: m, error: false } : null);
      },
      setTool: (t) => setTool(t),
      frame: (plane) => frames.current.get(plane) ?? null,
      adopt: async (sketchId, ids) => {
        const r = await api.updateMeta({ adopt: { sketch: sketchId, ids } });
        setState(r.state);
      },
      place: async (sketchId, texts) => {
        for (const [id, at] of Object.entries(texts)) setState((await api.updateMeta({ dimText: { sketch: sketchId, id, at } })).state);
      },
    });
  }
  const sketch = sketchRef.current;
  useEffect(() => sketch.setTool(tool), [sketch, tool]);
  const lettering = useSyncExternalStore(sketch.subscribe, () => sketch.lettering);
  /** What is selected goes to the tool: Offset and Sketch fillet start with it. */
  const chooseTool = (t: SketchTool) => {
    const own = selection.filter((s) => s.sketch === state.activeSketch);
    if (brings(t) && selection.length) {
      setSelection([]);
      setTool('select');
      // Things of the sketch itself have nothing to be projected.
      if (own.length || selection.some((s) => s.kind === 'plane' || s.kind === 'origin')) fail('Could not project the selected entities into the current sketch.');
      else for (const s of selection) sketch.bring(s, t === 'use');
      return;
    }
    sketch.preset = own.flatMap((s) => (s.ref && (s.kind === 'sketchCurve' || s.kind === 'sketchPoint') ? [s.ref] : []));
    setSelection([]);
    setTool(t);
  };
  useEffect(() => {
    sketch.construction = construction;
  }, [sketch, construction]);

  /** A drawing goes in at once; a picture is put where its rectangle is drawn. */
  const chooseFile = (kind: 'drawing' | 'image') => {
    const input = document.createElement('input');
    input.type = 'file';
    input.className = 'ss-file';
    input.accept = kind === 'drawing' ? '.dxf,.svg' : '.png,.jpg,.jpeg,.svg';
    input.style.display = 'none';
    input.onchange = async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      try {
        const [path, ratio] = await Promise.all([api.upload(file), kind === 'image' ? shapeOfImage(file) : 1]);
        if (kind === 'drawing') await sketch.insertDrawing(path);
        else {
          setSelection([]);
          setTool('image');
          sketch.picture = { path, ratio };
        }
      } catch (e) {
        fail(e);
      }
    };
    input.oncancel = () => input.remove();
    document.querySelector('.ss-file')?.remove();
    document.body.append(input);
    input.click();
  };

  const feature = useFeature(state, setState, fail);
  const { session } = feature;

  useEffect(() => {
    api.getState().then(setState).catch(fail);
    return connectWebSocket(setState, setOnline);
  }, [setState, fail]);

  const theme = useMemo<SceneTheme>(() => {
    const { vars } = applyThemeConfig(themeConfig);
    return { background: vars['--ss-viewport-bg'], part: vars['--ss-part-default'], edge: vars['--ss-edge-color'], planeBorder: vars['--ss-plane-border'] };
  }, [themeConfig]);
  useEffect(() => saveThemeConfig(themeConfig), [themeConfig]);
  useEffect(() => rig.setPerspective(perspective), [rig, perspective]);

  // Each Part Studio keeps its own view; a new one opens on the default view.
  const poses = useRef(new Map<string, CameraRig['pose']>());
  const tab = useRef(state.activeTabId);
  useEffect(() => {
    if (tab.current === state.activeTabId) return;
    poses.current.set(tab.current, rig.pose);
    tab.current = state.activeTabId;
    rig.jump(poses.current.get(state.activeTabId) ?? new CameraRig().pose);
  }, [state.activeTabId, rig]);

  /* ------------------------------------------------------------ sketches */

  const inSketch = state.activeSketch != null;
  const sketchItem = state.timeline.find((t) => t.id === state.activeSketch) ?? null;

  const createSketch = useCallback(
    async (on: SelectionItem) => {
      const name = nextName(state.timeline, 'Sketch');
      const c = { state, bodies: state.bodies, editing: false };
      const frame = planeFrame(c, on);
      try {
        const ui: FeatureUi = { kind: 'sketch', values: {}, sels: { plane: [on] } };
        const plane = on.kind === 'plane' && frame && ['Top', 'Front', 'Right'].includes(on.id) ? frame : planeRef(c, on);
        const r = await holdKeys(() => (moving ? api.execute('sketch.redefine', { sketch: state.activeSketch, plane }, ui) : api.execute('sketch.create', { plane, name }, ui)));
        setTool('select');
        setWaiting(null);
        setMoving(false);
        setSelection([]);
        setState(r.state);
      } catch (e) {
        fail(e);
      }
    },
    [state, setState, fail, moving, holdKeys]
  );
  const finishSketch = useCallback(async () => {
    await sketch.settle();
    setTool('select');
    setConstraint(null);
    setMoving(false);
    setSelection([]);
    return (await run('sketch.finish')).state;
  }, [run, sketch]);

  /* ------------------------------------------------------------ opening things */

  const resetDialogs = useCallback(() => {
    feature.close();
    setUtility(null);
    setWaiting(null);
    setSelection([]);
    setTool('select');
  }, [feature]);

  const open = useCallback(
    async (kind: DialogKind) => {
      if (UTILITY.includes(kind)) {
        setUtility((u) => (u === kind ? null : kind));
        return;
      }
      setUtility(null);
      try {
        if (session) {
          if (feature.build && !feature.error) await feature.accept();
          else feature.close();
        }
        if (kind === 'sketch') {
          if (inSketch) return;
          const on = session ? undefined : selection.find((s) => s.kind === 'plane' || (s.kind === 'face' && s.surfaceType === 'plane'));
          if (on) await createSketch(on);
          else {
            setSelection([]);
            setWaiting(nextName(state.timeline, 'Sketch'));
          }
          return;
        }
        setWaiting(null);
        let picked = session ? [] : selection;
        let from = state;
        if (inSketch) {
          const id = state.activeSketch!;
          const name = sketchItem?.name ?? 'Sketch';
          from = await holdKeys(finishSketch);
          const regions = selection.filter((s) => s.kind === 'region' && Number(s.sketch) === Number(id));
          picked = regions.length ? regions : [{ kind: 'sketch', id: String(id), label: `Faces of ${name}`, sketch: id, feature: id }];
        }
        setSelection([]);
        feature.open(kind, picked, from);
      } catch (e) {
        fail(e);
      }
    },
    [session, feature, inSketch, selection, createSketch, state, sketchItem, finishSketch, fail, holdKeys]
  );

  const edit = useCallback(
    async (t: TimelineItem) => {
      try {
        if (session) feature.close();
        setWaiting(null);
        setUtility(null);
        if (inSketch) await finishSketch();
        setSelection([]);
        await holdKeys(async () => {
          if (isSketch(t)) await run('sketch.edit', { sketch: t.id });
          else await feature.edit(t);
        });
      } catch (e) {
        fail(e);
      }
    },
    [session, feature, inSketch, finishSketch, run, fail, holdKeys]
  );

  /* ------------------------------------------------------------ selecting */

  const applyConstraint = useCallback(
    (c: ConstraintTool, picks: SelectionItem[]): boolean => {
      if (!sketch.constrain(c.command, picks)) return false;
      setSelection([]);
      return true;
    },
    [sketch]
  );

  const toggle = (list: SelectionItem[], item: SelectionItem) => (list.some((s) => same(s, item)) ? list.filter((s) => !same(s, item)) : [...list, item]);
  const onPick = useCallback(
    (item: SelectionItem) => {
      if (waiting || moving) {
        if (item.kind === 'plane' || (item.kind === 'face' && item.surfaceType === 'plane')) void createSketch(item);
        return;
      }
      if (session) {
        feature.pick(item);
        return;
      }
      if (inSketch && brings(tool)) {
        sketch.bring(item);
        return;
      }
      const next = toggle(selection, item);
      setSelection(next);
      if (inSketch && tool === 'constraint' && constraint) applyConstraint(constraint, next);
    },
    [waiting, moving, session, feature, selection, inSketch, tool, constraint, createSketch, applyConstraint, sketch]
  );

  /** A row in the feature list: while a dialog is open it goes into the box that wants it. */
  const onRow = useCallback(
    (item: SelectionItem) => {
      if (session) {
        const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
        if (box?.t === 'box' && !accepts(box, item) && item.feature != null) {
          const t = state.timeline.find((x) => x.id === item.feature);
          if (t && accepts(box, { kind: 'feature', id: t.name, label: t.name, feature: t.id })) {
            feature.pick({ kind: 'feature', id: t.name, label: t.name, feature: t.id });
            return;
          }
        }
        feature.pick(item);
        return;
      }
      if (inSketch && !moving) {
        if (!['plane', 'origin'].includes(item.kind)) return;
        if (tool === 'dimension') sketch.take(item);
        else if (tool !== 'select' && tool !== 'constraint') return;
        else onPick(item);
        return;
      }
      onPick(item);
    },
    [session, feature, state.timeline, inSketch, moving, tool, sketch, onPick]
  );

  const chooseConstraint = useCallback(
    (c: ConstraintTool) => {
      setConstraint(c);
      if (applyConstraint(c, selection)) return;
      setTool('constraint');
    },
    [applyConstraint, selection]
  );

  const accept = useMemo<Accept | null>(() => {
    if (waiting || moving) return PLANE_BOX;
    if (!session) return null;
    const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
    if (box?.t === 'box') return box.accept;
    // Boxes inside an open checkbox group.
    for (const f of feature.fields) if (f.t === 'check') for (const k of f.kids || []) if (k.t === 'box' && k.key === session.focus) return k.accept;
    return { kinds: [] };
  }, [waiting, moving, session, feature.fields]);

  /* ------------------------------------------------------------ keyboard */

  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    const typing = el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && (el as HTMLInputElement).type !== 'checkbox' && (el as HTMLInputElement).type !== 'range';
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    if ((e.altKey && k === 'c') || (ctrl && k === 'k')) {
      e.preventDefault();
      setSearching((v) => !v);
      return;
    }
    if (ctrl && k === 's') {
      e.preventDefault();
      save();
      return;
    }
    if (typing) return;
    if (inSketch && sketch.key(e)) {
      e.preventDefault();
      return;
    }
    if (ctrl && (k === 'z' || k === 'y')) {
      e.preventDefault();
      run(k === 'y' || e.shiftKey ? 'edit.redo' : 'edit.undo').catch(fail);
      return;
    }
    if (ctrl || e.altKey) return;
    if (k === 'escape') {
      if (menu) setMenu(null);
      else if (searching) setSearching(false);
      else if (session) feature.close();
      else if (waiting) setWaiting(null);
      else if (utility) setUtility(null);
      else setSelection([]);
      return;
    }
    if (k === 'enter' && session) {
      e.preventDefault();
      void feature.accept();
      return;
    }
    if (k === ' ') {
      e.preventDefault();
      setSelection([]);
      return;
    }
    if ((k === 'delete' || k === 'backspace') && !session) {
      e.preventDefault();
      if (inSketch) {
        const refs = selection.filter((s) => s.ref && s.kind !== 'origin' && s.sketch === state.activeSketch).map((s) => s.ref!);
        setSelection([]);
        const ends = refs.flatMap((r) => [sketch.curve(r)?.start, sketch.curve(r)?.end]).filter(Boolean);
        // A picture goes with its rectangle.
        const pictures = (state.images || []).filter((p) => p.sketch === state.activeSketch && p.frame.some((f) => ends.includes(f)));
        void (async () => {
          for (const p of pictures) await run('canvas.delete', { canvas: p.id });
          if (refs.length) await run('sketch.delete', { entities: sketch.whole(refs) });
        })().catch(fail);
      } else {
        const ids = selection.filter((s) => s.kind === 'feature' || s.kind === 'sketch').map((s) => s.feature);
        setSelection([]);
        void (async () => {
          for (const id of ids) await run('timeline.delete', { feature: id });
        })().catch(fail);
      }
      return;
    }
    const digit = e.code.match(/^Digit([1-7])$/)?.[1];
    if (e.shiftKey && digit) {
      const order: StandardView[] = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'];
      view.current?.standard(order[Number(digit) - 1]);
      return;
    }
    if (e.shiftKey) {
      const c = inSketch && CONSTRAINTS.find((x) => x.key === `shift+${k}`);
      if (c) chooseConstraint(c);
      else if (k === 's') void open('sketch');
      else if (k === 'e') void open('extrude');
      else if (k === 'w') void open('revolve');
      else if (k === 'f' && inSketch) chooseTool('sketchFillet');
      else if (k === 'f') void open('fillet');
      return;
    }
    if (k === 'f') view.current?.fit();
    else if (k === 'n') view.current?.normalTo();
    else if (inSketch) {
      const t = ({ l: 'line', g: 'rectCorner', r: 'rectCenter', c: 'circle', a: 'arc3pt', d: 'dimension', m: 'trim', x: 'extend', o: 'offset', u: 'use' } as Record<string, SketchTool>)[k];
      const c = CONSTRAINTS.find((x) => x.key === k);
      if (t) chooseTool(t);
      else if (k === 'q') setConstruction((v) => !v);
      else if (c) chooseConstraint(c);
    } else if (k === 'p') void meta({ showAllPlanes: state.hiddenPlanes.length > 0 });
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (/^(Shift|Control|Alt|Meta)$/.test(e.key)) return;
      if (!held.current && sketch.busy) void holdKeys(() => sketch.idle());
      const queue = held.current as KeyboardEvent[] | null;
      if (queue) {
        e.preventDefault();
        queue.push(e);
      } else keys.current(e);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [sketch, holdKeys]);

  const save = () =>
    api
      .saveFile()
      .then((r) => {
        setState(r.state);
        notify(`Saved ${r.path}`);
      })
      .catch(fail);

  /* ------------------------------------------------------------ what is shown */

  const newPicture = (session && feature.preview?.picture) || null;
  const pictures = useMemo(() => {
    const rest = (state?.images || []).filter((p) => !session?.editing || p.sketch !== session.editing.id);
    return newPicture ? [...rest, { ...newPicture, sketch: null }] : rest;
  }, [state?.images, newPicture, session?.editing]);
  const inSpace = feature.preview?.drawn;
  const drawn = useMemo(() => (inSpace ? tracesOfDetail(inSpace).map((t) => t.pts) : null), [inSpace]);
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
    const base = vis(session?.base ?? state.bodies);
    const p = feature.preview;
    let bodies = finished ? vis(finished) : base;
    let ghosts: GhostDraw[] = [];
    let names = session?.base ? base : state.bodies;
    // Extrudes are see-through, a revolve nearly solid; the slider moves either from there.
    const usual = session?.kind === 'extrude' ? 0.42 : session?.kind === 'revolve' ? 0.93 : 0.72;
    const set = feature.opacity / 0.7;
    const solidity = set <= 1 ? usual * set : usual + (1 - usual) * ((feature.opacity - 0.7) / 0.3);
    if (session && p?.ok && p.bodies) {
      const all = vis(p.bodies);
      names = p.bodies;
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
    const before = new Set((session?.base ?? state.bodies).map((b) => b.name));
    return { base, bodies, ghosts, names, coming: new Set(names.filter((b) => !before.has(b.name)).map((b) => b.name)) };
  }, [state.bodies, session?.base, session, feature.preview, feature.final, feature.opacity, theme.part, finished]);

  const limit = session?.editing?.featurePos ?? Infinity;
  const posOf = useMemo(() => new Map(state.timeline.map((t) => [t.id, t.pos])), [state.timeline]);
  const picked = useMemo(() => (session ? Object.entries(session.sels).flatMap(([k, v]) => (k === 'scope' ? [] : v)) : selection), [session, selection]);
  /** Only the box being filled lights up in the view. */
  const marks = useMemo(() => (session ? (session.focus ? session.sels[session.focus] || [] : picked) : selection), [session, picked, selection]);
  const drawnSketches = useMemo(() => {
    const used = new Set(session ? picked.map((m) => m.sketch) : []);
    return new Set(state.sketches.filter((s) => (posOf.get(Number(s.id)) ?? 0) < limit && (!s.hidden || used.has(Number(s.id)))).map((s) => Number(s.id)));
  }, [state.sketches, session, picked, posOf, limit]);
  const planes = useMemo(() => {
    const list = state.planes.filter((x) => (posOf.get(x.id) ?? 0) < limit);
    if (session?.kind !== 'plane' || !feature.build?.arrow) return list;
    return [...list, { id: -1, name: session.name, hidden: false, frame: frameAt(feature.build.arrow, session.sels.base?.[0], state) }];
  }, [state, posOf, limit, session, feature.build]);

  /** Rows of the feature and part lists that belong to what is lit up in the view. */
  const related = useMemo(() => {
    const features = new Set<number>();
    const bodies = new Set<string>();
    const planes = new Set(marks.filter((s) => s.kind === 'plane').map((s) => s.id));
    for (const s of marks) {
      if (s.feature != null) features.add(s.feature);
      if (s.body) bodies.add(s.body);
      if (s.kind === 'feature') for (const b of shown.base) if (b.faces.some((f) => ownerFeature(f.name) === s.feature)) bodies.add(b.name);
    }
    return { features, bodies, planes };
  }, [marks, shown.base]);
  const underdefined = useMemo(
    () => new Set(state.sketches.filter((s) => s.detail && !s.detail.fully_constrained && (s.detail.curves || []).some((c) => !c.fixed)).map((s) => Number(s.id))),
    [state.sketches]
  );

  const readout = useMemo(() => {
    let area = 0;
    let length = 0;
    for (const s of marks) {
      const b = shown.base.find((x) => x.name === s.body);
      if (s.kind === 'face') area += b?.faces.find((f) => f.name === s.ref || f.index === s.index)?.area ?? 0;
      if (s.kind === 'edge') length += b?.edges.find((x) => x.index === s.index)?.length ?? 0;
    }
    return area && !length ? `Area: ${area.toFixed(3)} mm²` : length && !area ? `Length: ${length.toFixed(3)} mm` : null;
  }, [marks, shown.base]);

  const dragFrom = useRef<number | null>(null);
  const onArrowDrag = (delta: number, done: boolean) => {
    const key = feature.build?.drag;
    if (!key || !session) return;
    dragFrom.current ??= parseFloat(String(session.values[key])) || 0;
    const px = 1 / rig.pose.ppm;
    const step = px > 0.25 ? 1 : px > 0.05 ? 0.5 : 0.1;
    const value = Math.max(step, Math.round((dragFrom.current + delta) / step) * step);
    feature.setValue(key, `${Number(value.toFixed(3))} mm`);
    if (done) dragFrom.current = null;
  };

  const activeRow = session
    ? { id: session.editing?.id ?? null, name: session.name, icon: FEATURES[session.kind]!.icon, invalid: feature.invalid }
    : inSketch
    ? { id: state.activeSketch, name: sketchItem?.name ?? 'Sketch', icon: 'sketch', invalid: false }
    : waiting
    ? { id: null, name: waiting, icon: 'sketch', invalid: true }
    : null;

  const canvasMenu = (x: number, y: number) => {
    const face = selection.find((s) => s.kind === 'face');
    const edge = selection.find((s) => s.kind === 'edge');
    const entry = (label: string, kind: DialogKind): MenuEntry => ({ label, onClick: () => void open(kind) });
    const owner = selection[0]?.feature != null ? state.timeline.find((t) => t.id === selection[0].feature) : undefined;
    setMenu({
      x,
      y,
      entries: [
        ...(owner && !session && !inSketch ? [{ label: `Edit ${owner.name}…`, onClick: () => void edit(owner) }, { separator: true, label: '' }] : []),
        ...(face && !inSketch ? [entry('New sketch…', 'sketch'), entry('Extrude…', 'extrude')] : []),
        ...((face || edge) && !inSketch ? [entry('Fillet…', 'fillet'), entry('Chamfer…', 'chamfer'), { separator: true, label: '' }] : []),
        { label: 'Zoom to fit', shortcut: 'f', onClick: () => view.current?.fit() },
        { label: 'Isometric', shortcut: 'shift+7', onClick: () => view.current?.standard('iso') },
        { label: 'View normal to', shortcut: 'n', onClick: () => view.current?.normalTo() },
        { separator: true, label: '' },
        { label: 'Clear selection', shortcut: 'space', onClick: () => setSelection([]) },
      ],
    });
  };

  const showEnd = (i: number) => {
    const end = ends?.[i];
    setEndAt(i);
    if (end && sketch.basis) rig.animateTo({ target: sketch.basis.to3(end.at) });
  };
  const openMenu = (x: number, y: number, entries: MenuEntry[]) => setMenu({ x, y, entries });
  const history = {
    canUndo: state.doc.undo > 0,
    canRedo: state.doc.redo > 0,
    onUndo: () => void run('edit.undo').catch(fail),
    onRedo: () => void run('edit.redo').catch(fail),
    onOpenMenu: openMenu,
    onSearch: () => setSearching(true),
  };
  const planesShown = ['Top', 'Front', 'Right'].some((n) => !state.hiddenPlanes.includes(n));

  return (
    <div className="ss-app">
      <TopBar
        docName={state.doc.name}
        dirty={state.doc.dirty}
        units={state.doc.units}
        connected={online && state.engine.connected}
        engineVersion={state.engine.version}
        onRename={(name) => void meta({ displayName: name })}
        onOpenMenu={openMenu}
        onNew={() => {
          if (!api.mayDiscard(state.doc.dirty)) return;
          resetDialogs();
          api.newFile('Untitled document', state.doc.units).then((r) => setState(r.state)).catch(fail);
        }}
        onOpenSave={() => void open('openSave')}
        onSaveQuick={() => void save()}
        onExport={() => void open('export')}
        onDocDetails={() => void open('docDetails')}
        onToggleUnits={() => void run('document.units', { units: state.doc.units === 'mm' ? 'in' : 'mm' }).catch(fail)}
        onOpenSettings={() => void open('settings')}
      />

      <div className="ss-body">
        <LeftRail onOpenFiles={() => void open('openSave')} onDocDetails={() => void open('docDetails')} onOpenMassProps={() => void open('massProps')} onToast={notify} />

        <div className="ss-main-col">
          {inSketch || waiting ? (
            <SketchToolbar
              {...history}
              ready={inSketch && !moving}
              tool={tool}
              construction={construction}
              constraint={constraint}
              onTool={(t) => {
                chooseTool(t);
              }}
              onConstruction={() => {
                const curves = selection.filter((s) => s.kind === 'sketchCurve' && s.ref).map((s) => s.ref);
                if (curves.length) run('sketch.construction', { curves }).then(() => setSelection([])).catch(fail);
                else setConstruction((v) => !v);
              }}
              onExtrude={() => void open('extrude')}
              onRevolve={() => void open('revolve')}
              onInsert={(kind) => chooseFile(kind)}
              onConstraint={(c) => chooseConstraint(c)}
            />
          ) : (
            <FeatureToolbar {...history} active={session?.kind ?? null} onOpen={(k) => void open(k)} />
          )}

          <div className="ss-stage">
            <LeftPanel
              width={leftWidth}
              collapsed={leftClosed}
              onWidthChange={setLeftWidth}
              onToggleCollapse={() => setLeftClosed((v) => !v)}
              timeline={state.timeline}
              bodies={shown.names}
              coming={shown.coming}
              isolatedBody={state.isolatedBody}
              hiddenPlanes={state.hiddenPlanes}
              selection={session ? [] : selection}
              active={activeRow}
              related={related}
              underdefined={underdefined}
              rollPos={session?.editing && !feature.final ? session.editing.featurePos : null}
              onSelect={onRow}
              onHover={setListHover}
              onEdit={(t) => void edit(t)}
              onTogglePlane={(name) => void meta({ toggleHidePlane: name })}
              onToggleSketch={(id) => void meta({ toggleHideSketch: id })}
              onToggleBody={(name) => void meta({ toggleHideBody: name })}
              onIsolate={(name) => void meta({ isolatedBody: name })}
              onNewSketch={(plane) => void createSketch(plane)}
              onRenameFeature={(t, name) => void run('timeline.rename', { feature: t.id, name }).catch(fail)}
              onRenameBody={(name, next) => void run('body.rename', { body: name, name: next }).catch(fail)}
              onSuppress={(t) => void run('timeline.suppress', { feature: t.id, suppressed: !t.suppressed }).catch(fail)}
              onDeleteFeature={(t) => void run('timeline.delete', { feature: t.id }).then(() => setSelection([])).catch(fail)}
              onDeleteBody={(name) => void run('solid.remove', { bodies: [name], name: nextName(state.timeline, 'Delete part') }).catch(fail)}
              onRollTo={(position) => void run('timeline.roll_to', { position }).catch(fail)}
              onRollToEnd={() => void run('timeline.roll_to', { position: state.timeline.length }).catch(fail)}
              onAppearance={(name) => {
                setSelection([{ kind: 'body', id: name, label: name, body: name }]);
                setUtility('appearances');
              }}
              onExport={() => setUtility('export')}
              onOpenMenu={openMenu}
            />

            <div className="ss-canvas">
              <Viewport
                handle={view}
                rig={rig}
                sketch={sketch}
                bodies={shown.bodies}
                ghosts={shown.ghosts}
                wires={drawn}
                pickBodies={shown.base}
                timeline={state.timeline}
                planes={planes}
                hiddenPlanes={state.hiddenPlanes}
                sketches={state.sketches}
                images={pictures}
                shownSketches={drawnSketches}
                activeSketch={inSketch && !moving ? state.activeSketchDetail : null}
                theme={theme}
                visualStyle={visualStyle}
                section={section.on ? section : null}
                selection={marks}
                listHover={listHover}
                inDialog={Boolean(session)}
                accept={accept}
                arrow={feature.build?.arrow ?? null}
                callout={feature.build?.callout ?? null}
                showConstraints={showConstraints}
                showExpressions={showExpressions}
                listedSigns={listedSigns}
                loose={ends ? { ends, at: endAt } : null}
                onPick={onPick}
                onEmpty={() => {
                  if (!session && !waiting && !moving) setSelection([]);
                }}
                onContextMenu={canvasMenu}
                onFlip={() => {
                  const f = feature.build?.flip;
                  if (f) feature.setValue(f, !session?.values[f]);
                }}
                onArrowDrag={onArrowDrag}
                onSelectDimension={(id) => onPick({ kind: 'sketchCurve', id: `${state.activeSketch}:${id}`, label: 'Dimension', sketch: state.activeSketch ?? undefined, ref: id })}
                onDimensionText={(id, at) => {
                  void meta({ dimText: { sketch: state.activeSketch, id, at } }).then(() => {
                    sketch.textDrag = null;
                    sketch.emit();
                  });
                }}
              />

              <ViewCube
                rig={rig}
                perspective={perspective}
                visualStyle={visualStyle}
                sectionEnabled={section.on}
                showPlanes={planesShown}
                onView={(q) => view.current?.view(q)}
                onStandardView={(v) => view.current?.standard(v)}
                onFit={() => view.current?.fit()}
                onNormalTo={() => view.current?.normalTo()}
                onTogglePerspective={() => setPerspective((v) => !v)}
                onSetVisualStyle={setVisualStyle}
                onToggleSection={() => {
                  setSection((s) => ({ ...s, on: !s.on }));
                  setUtility('sectionView');
                }}
                onToggleAllPlanes={() => void meta({ showAllPlanes: !planesShown })}
                onOpenMenu={openMenu}
              />

              {session ? <FeatureDialog f={feature} /> : null}
              {lettering ? (
                <TextDialog key={lettering.link ?? 'new'} start={lettering} onAccept={(v) => sketch.writeText(v)} onCancel={() => sketch.cancelText()} />
              ) : inSketch || waiting ? (
                <SketchDialog
                  name={waiting ?? sketchItem?.name ?? 'Sketch'}
                  plane={waiting || moving ? null : sketchItem?.ui?.sels?.plane?.[0] ?? { kind: 'plane', id: '?', label: 'Sketch plane' }}
                  showConstraints={showConstraints}
                  onShowConstraints={setShowConstraints}
                  showExpressions={showExpressions}
                  onShowExpressions={setShowExpressions}
                  final={final}
                  onFinal={setFinal}
                  onAccept={() => void finishSketch().catch(fail)}
                  onCancel={() => {
                    if (waiting) {
                      setWaiting(null);
                      return;
                    }
                    setTool('select');
                    setMoving(false);
                    setSelection([]);
                    const name = sketchItem?.name ?? 'Sketch';
                    const id = state.activeSketch;
                    const drawn = (state.activeSketchDetail?.curves || []).some(isDrawn);
                    run('sketch.cancel')
                      .then((r) => {
                        if (!drawn) return;
                        window.clearTimeout(timer.current);
                        setNotice({
                          text: `${name} has been canceled.`,
                          at: versionOf(r.state),
                          error: false,
                          action: {
                            label: 'Restore',
                            run: () => {
                              setNotice(null);
                              run('edit.undo')
                                .then((r) => (r.state.activeSketch == null && id != null ? run('sketch.edit', { sketch: id }) : undefined))
                                .catch(fail);
                            },
                          },
                        });
                      })
                      .catch(fail);
                  }}
                  editing={!waiting && state.timeline.some((t) => t.rolled_back)}
                  onInspect={(x, y) =>
                    openMenu(x, y, [
                      { label: 'Profile inspector…', onClick: () => { setEndAt(-1); setInspector('profile'); } },
                      { label: 'Constraint manager…', onClick: () => { setShowConstraints(true); setInspector('constraints'); } },
                    ])
                  }
                  onClearPlane={() => {
                    setTool('select');
                    setMoving(true);
                  }}
                  onRename={(name) => {
                    if (sketchItem) run('timeline.rename', { feature: sketchItem.id, name }).catch(fail);
                    else setWaiting(name);
                  }}
                />
              ) : null}
              {inSketch && ends ? <ProfileInspector ends={ends} at={endAt} onAt={showEnd} onClose={() => setInspector(null)} /> : null}
              {inSketch && inspector === 'constraints' && state.activeSketchDetail ? (
                <ConstraintManager
                  detail={state.activeSketchDetail}
                  selection={selection}
                  onListed={setListedSigns}
                  onDelete={(ids) => {
                    setSelection(selection.filter((s) => !ids.includes(String(s.ref))));
                    run('sketch.delete', { entities: ids }).catch(fail);
                  }}
                  onClose={() => setInspector(null)}
                />
              ) : null}
              {utility ? (
                <UtilityPanel
                  key={utility}
                  kind={utility}
                  state={state}
                  selection={selection}
                  section={section}
                  theme={themeConfig}
                  onSection={setSection}
                  onTheme={setThemeConfig}
                  onState={setState}
                  onNotice={notify}
                  onClose={() => setUtility(null)}
                />
              ) : null}

              {waiting || moving ? (
                <div className="ss-bubble">
                  <b>i</b> Select a sketch plane
                  <button
                    type="button"
                    title="Dismiss"
                    onClick={() => {
                      setWaiting(null);
                      setMoving(false);
                    }}
                  >
                    ×
                  </button>
                </div>
              ) : notice ? (
                <div className={`ss-bubble ${notice.error ? 'error' : ''}`} role="status">
                  <b>{notice.error ? '!' : 'i'}</b> {notice.text}
                  {notice.action ? (
                    <button type="button" className="act" onClick={notice.action.run}>
                      {notice.action.label}
                    </button>
                  ) : null}
                  <button type="button" title="Dismiss" onClick={() => setNotice(null)}>
                    ×
                  </button>
                </div>
              ) : null}
              {readout ? <div className="ss-readout">{readout}</div> : null}
              <RightRail active={utility} onOpen={(k) => void open(k)} />
            </div>
          </div>

          <BottomBar
            tabs={state.tabs}
            activeTabId={state.activeTabId}
            onSelectTab={(id) => {
              if (id === state.activeTabId) return;
              resetDialogs();
              api.switchTab(id).then((r) => setState(r.state)).catch(fail);
            }}
            onAddTab={(type) => {
              resetDialogs();
              api.createTab(type).then((r) => setState(r.state)).catch(fail);
            }}
            onRenameTab={(id, name) => void api.renameTab(id, name).then((r) => setState(r.state)).catch(fail)}
            onCloseTab={(id) => {
              resetDialogs();
              api.closeTab(id).then((r) => setState(r.state)).catch(fail);
            }}
            onOpenMenu={openMenu}
          />
        </div>
      </div>

      {menu ? <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} /> : null}
      {searching ? (
        <SearchPalette
          onClose={() => setSearching(false)}
          onSelect={(kind) => void open(kind)}
          onAction={(a) => (a === 'fit' ? view.current?.fit() : view.current?.standard('iso'))}
        />
      ) : null}
    </div>
  );
};

/** Height of a picture over its width. */
function frameAt(arrow: { origin: [number, number, number]; dir: [number, number, number] }, base: SelectionItem | undefined, state: AppState): Frame {
  const own = base && planeFrame({ state, bodies: state.bodies, editing: false }, base);
  if (own) return { ...own, origin: arrow.origin };
  const q = uprightView(base?.normal ?? arrow.dir);
  const axis = (x: number, y: number): [number, number, number] => {
    const v = VIEWS.top().set(x, y, 0, 0);
    const r = q.clone().multiply(v).multiply(q.clone().invert());
    return [r.x, -r.z, r.y];
  };
  return { origin: arrow.origin, x_dir: axis(1, 0), y_dir: axis(0, 1) };
}

