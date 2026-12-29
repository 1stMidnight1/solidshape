import * as THREE from 'three';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { docId, downloadDoc, go, library, onHost } from './library';
import { useElsewhere } from './account/Presence';
import { names, persons, type Present } from './present';
import { useSession } from './session';
import { NewDocument } from './documents/NewDocument';
import { Share } from './documents/Share';
import { api, chooseFiles, connectWebSocket, download, joinSketch, onServer, sayOpen, shapeOfImage } from './api';
import { ExportDialog } from './components/ExportDialog';
import { Properties } from './components/Properties';
import { TopBar } from './components/TopBar';
import { LeftRail } from './components/LeftRail';
import { VariableStudio } from './components/VariableStudio';
import { DrawingSpace } from './drawing/DrawingSpace';
import { CreateDrawing, ExportDrawing } from './drawing/dialogs';
import { HistoryPanel, VersionDialog, when, type VersionForm } from './components/HistoryPanel';
import { RightRail } from './components/RightRail';
import { AssemblyToolbar, FeatureToolbar, PlainToolbar, SketchToolbar } from './components/Toolbar';
import { CONSTRAINTS, type ConstraintTool } from './toolbars';
import { AssemblyPanel, jointItem } from './components/AssemblyPanel';
import { BillOfMaterials, InsertParts, Interference, JointValues, Relation } from './components/AssemblyDialogs';
import { JOINT_TYPES, jointType } from './features/joints';
import { LeftPanel, isCurve, isPlane, isSketch, rowItem } from './components/LeftPanel';
import { BottomBar } from './components/BottomBar';
import { ContextMenu } from './components/ContextMenu';
import { SearchPalette } from './components/SearchPalette';
import { followAll } from './features/follow';
import { CutList } from './components/CutList';
import { UtilityPanel } from './components/UtilityPanels';
import { Dependencies, MassPanel, MaterialPanel, MeasurePanel, NO_SECTION, SectionPanel, TimesPanel, type Section } from './components/Analysis';
import { Settings, type SettingsTab } from './components/Settings';
import { SelectOther, ShortcutBar, TabList } from './components/Popups';
import { NO_MODEL, SHORTCUTS, actionsOf, comboOf, keyOf, tipOf, toolId } from './keys';
import { setOwnKeys, useKeys } from './ownkeys';
import { allPlanes, allSketches, bodyMenu, compositeMenu, canvasMenu, featureMenu, folderMenu, planeMenu, instanceMenu, jointMenu, type Actions } from './menus';
import { isEmpty } from './mesh';
import { FEATURES, planeFrame, planeRef } from './features/defs';
import { tracesOfDetail } from './features/trace';
import { FeatureDialog } from './features/FeatureDialog';
import { TextDialog } from './features/TextDialog';
import { SketchDialog } from './features/SketchDialog';
import { ConstraintManager, looseEnds, ProfileInspector } from './features/SketchInspect';
import { accepts, nextName, useFeature } from './features/useFeature';
import { setSettings, settings, useSettings } from './settings';
import { applyTheme } from './themes';
import type {
  Accept,
  AppState,
  BodySnapshot,
  DialogKind,
  FeatureUi,
  Frame,
  InstanceItem,
  JointItem,
  MenuEntry,
  SelectionItem,
  SketchTool,
  TimelineItem,
  TabItem,
  Look,
} from './types';
import { bodyItem, bodyModel, findEdge, findFace, noteSteps, ownerFeature } from './viewer/bodyModel';
import { LENGTHS, show } from './viewer/measure';
import { ViewCube } from './viewer/ViewCube';
import { Viewport, type GhostDraw, type ViewportHandle } from './viewer/Viewport';
import { CameraRig, VIEWS, toThree, uprightView, type StandardView } from './viewer/rig';
import { SketchTools, brings } from './viewer/SketchTools';
import { Basis, DEFAULT_FRAMES, frameNormal, isDrawn, setLength, sketchFrame } from './viewer/sketchGeom';
import { NO_CUT, type Cut, type SceneTheme } from './viewer/scene';
import { readable } from './wording';

const EMPTY: AppState = {
  seq: 0,
  engine: { connected: false, version: '', backend: 'solidcraft-cli' },
  doc: { name: '', path: null, revision: 0, units: 'mm', undo: 0, redo: 0, canUndo: false, canRedo: false, marker: 0 },
  tabs: [{ id: 'ps-1', key: '', name: 'Part Studio 1', type: 'part-studio', vars: [], from: [], configs: [], parts: [] }],
  activeTabId: 'ps-1',
  activeSketch: null,
  activeSketchDetail: null,
  timeline: [],
  sketches: [],
  bodies: [],
  planes: [],
  hiddenPlanes: [],
  isolated: null,
  folders: [],
  params: [],
  props: {},
  composites: [],
  configs: { active: null, columns: [], rows: [] },
  assembly: null,
  drawing: null,
  uses: {},
};

/** Groups of shortcuts that also mean something in a table. */
const TABLE_KEYS = /^(Commands|Document|Tabs)$/;
const UTILITY: DialogKind[] = ['measure', 'massProps', 'docDetails', 'appearances', 'variables', 'configurations', 'sectionView', 'times', 'insertParts', 'jointValues', 'gear', 'rackPinion', 'screw', 'motionLink', 'bom', 'interference', 'cutList'];
const RELATIONS: DialogKind[] = ['gear', 'rackPinion', 'screw', 'motionLink'];
/** Of the shortcuts for the feature list, those that mean something in an assembly too. */
const BOTH = /^(edit|suppress|list)$/;
/** Panels that belong to the document and so open over a drawing too. */
const OF_DOCUMENT: DialogKind[] = ['docDetails'];
const WHOLE_PARTS: Accept = { kinds: ['body'] };
/** Panels that let the model be clicked while they are open. */
const CORNER: DialogKind[] = ['measure', 'massProps'];
const SHAPE_FILES = '.step,.stp,.stl,.3mf,.obj';
const PLANE_BOX: Accept = { kinds: ['plane', 'face'], planar: true };
const same = (a: SelectionItem, b: SelectionItem) => a.kind === b.kind && a.id === b.id;

const versionOf = (s: AppState) => `${s.activeTabId}:${s.doc.revision}`;

/** Tools of a sketch that a key or the search can start. */
const SKETCH_TOOLS = new Set(['line', 'lineMid', 'rectCorner', 'rectCenter', 'rectAligned', 'polygon', 'polygonOuter', 'slot', 'point', 'text', 'circle', 'circle3', 'ellipse', 'arc3pt', 'arcTangent', 'arcCenter', 'arcElliptical', 'conic', 'spline', 'bezier', 'splinePoint', 'dimension', 'trim', 'extend', 'offset', 'sketchFillet', 'sketchChamfer', 'patternLinear', 'patternCircular', 'use', 'intersect']);

const READ_ONLY = 'This is an older state of the document. Restore it to change it.';

/** Two descriptions of the same thing. What is large comes from the server once and stays the same object. */
const alike = <T extends object>(a: T, b: T) => {
  const keys = Object.keys(b) as Array<keyof T>;
  return keys.length === Object.keys(a).length && keys.every((k) => a[k] === b[k] || ((k === 'bounds' || k === 'place') && JSON.stringify(a[k]) === JSON.stringify(b[k])));
};
const keepList = <T extends object>(prev: T[], next: T[], id: (x: T) => unknown): T[] => {
  const was = new Map(prev.map((x) => [id(x), x]));
  const list = next.map((x) => {
    const a = was.get(id(x));
    return a && alike(a, x) ? a : x;
  });
  return list.length === prev.length && list.every((x, i) => x === prev[i]) ? prev : list;
};

/** Every reply describes the whole model. Keep what did not change, so nothing is rebuilt or redrawn for it. */
function mergeState(prev: AppState, next: AppState): AppState {
  // An answer and a message can overtake each other.
  if (next.seq < prev.seq) return prev;
  const equal = (a: unknown, b: unknown): boolean => a === b || (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i] || JSON.stringify(x) === JSON.stringify(b[i])) : a !== undefined && JSON.stringify(a) === JSON.stringify(b));
  const keep = <T,>(a: T | undefined, b: T): T => (equal(a, b) ? (a as T) : b);
  const activeSketchDetail = keep(prev.activeSketchDetail, next.activeSketchDetail);
  const sketches = next.sketches.map((s) => (s.detail && s.detail === next.activeSketchDetail ? { ...s, detail: activeSketchDetail } : s));
  return {
    ...next,
    bodies: keepList(prev.bodies, next.bodies, (b) => b.name),
    sketches: keepList(prev.sketches, sketches, (s) => s.id),
    images: keep(prev.images, next.images),
    props: keep(prev.props, next.props),
    composites: keep(prev.composites, next.composites),
    configs: keep(prev.configs, next.configs),
    assembly: keep(prev.assembly, next.assembly),
    uses: keep(prev.uses, next.uses),
    tabs: keep(prev.tabs, next.tabs),
    activeSketchDetail,
    timeline: keep(prev.timeline, next.timeline),
    planes: keep(prev.planes, next.planes),
    hiddenPlanes: keep(prev.hiddenPlanes, next.hiddenPlanes),
    params: keep(prev.params, next.params),
    folders: keep(prev.folders, next.folders),
    isolated: keep(prev.isolated, next.isolated),
  };
}

export const App: React.FC = () => {
  const [state, setRawState] = useState<AppState>(EMPTY);
  const [online, setOnline] = useState(false);
  /** Until the host has the document open, the window shows how it was seen last. */
  const [opening, setOpening] = useState(true);
  /** Why the document is not or no longer there. */
  const [closed, setClosed] = useState<{ title: string; text: string; retry: boolean } | null>(null);
  const [making, setMaking] = useState(false);
  const prefs = useSettings();
  const [selection, setSelection] = useState<SelectionItem[]>([]);
  const [listHover, setListHover] = useState<SelectionItem | null>(null);
  /** What a new drawing is of, by key; null while its dialog is closed. */
  const [drawingOf, setDrawingOf] = useState<{ key: string | null; part?: string } | null>(null);
  /** Does in the open drawing what a shortcut stands for. */
  const inDrawing = useRef<((id: string) => boolean) | null>(null);
  /** Parts to export; none stands for the whole studio. */
  const [exporting, setExporting] = useState<string[] | null>(null);
  /** The part whose properties are open, or '' for the studio. */
  const [describing, setDescribing] = useState<string | null>(null);
  /** The popup with the settings of the host. */
  const [host, setHost] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [utility, setUtility] = useState<DialogKind | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  /** An existing sketch that let go of its plane and waits for another one. */
  const [moving, setMoving] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean; action?: { label: string; run: () => void }; at?: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [leftWidth, setLeftWidth] = useState(206);
  const [leftClosed, setLeftClosed] = useState(false);
  const [perspective, setPerspective] = useState(prefs.perspective);
  const { visualStyle, hiddenEdges, tangentEdges } = prefs;
  const [look, setLook] = useState<Look>({ visualStyle, hiddenEdges, tangentEdges });
  const [section, setSection] = useState<Section>(NO_SECTION);
  /** What it was before its panel opened. */
  const sectionWas = useRef<Section>(NO_SECTION);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The history is open, and the form that names a version. */
  const [past, setPast] = useState(false);
  const [versionForm, setVersionForm] = useState<VersionForm | null>(null);
  const viewing = state.doc.viewing;
  /** What kind of tab is open; only a Part Studio has the feature tools. */
  const place = state.tabs.find((t) => t.id === state.activeTabId)?.type ?? 'part-studio';
  const [popup, setPopup] = useState<{ kind: 'tools' | 'settings' | 'tabs'; x: number; y: number; tab?: SettingsTab } | null>(null);
  const [others, setOthers] = useState<SelectionItem[] | null>(null);
  /** What the material or dependencies panel is about. */
  const [subject, setSubject] = useState<{ bodies: string[]; feature: number | null }>({ bodies: [], feature: null });
  const [tool, setTool] = useState<SketchTool>('select');
  const [construction, setConstruction] = useState(false);
  const [constraint, setConstraint] = useState<ConstraintTool | null>(null);
  const [showConstraints, setShowConstraints] = useState(false);
  const [showExpressions, setShowExpressions] = useState(false);
  // What changes in the settings shows at once.
  useEffect(() => setPerspective(prefs.perspective), [prefs.perspective]);
  useEffect(() => setLook({ visualStyle, hiddenEdges, tangentEdges }), [visualStyle, hiddenEdges, tangentEdges]);
  const [final, setFinal] = useState(false);
  const [inspector, setInspector] = useState<'profile' | 'constraints' | null>(null);
  const [endAt, setEndAt] = useState(-1);
  const [listedSigns, setListedSigns] = useState<string[]>([]);
  const [finished, setFinished] = useState<BodySnapshot[] | null>(null);

  const latest = useRef(state);
  latest.current = state;
  const selected = useRef(selection);
  selected.current = selection;
  const view = useRef<ViewportHandle | null>(null);
  const rig = useMemo(() => new CameraRig(), []);
  const { me } = useSession();
  const elsewhere = useElsewhere(state.tabs.find((t) => t.id === state.activeTabId)?.key);
  const setState = useCallback((next: AppState) => {
    setOpening(false);
    setRawState((prev) => mergeState(prev, next));
  }, []);

  // Menus and tooltips name the keys, so they are drawn again when those change.
  useKeys();
  const timer = useRef(0);
  const notify = useCallback((text: string, error = false, ms = error ? 6000 : 2600) => {
    window.clearTimeout(timer.current);
    setNotice({ text, error });
    timer.current = window.setTimeout(() => setNotice(null), ms);
  }, []);
  const fail = useCallback((e: unknown) => notify(readable(e), true), [notify]);

  // "Restore" undoes the last step, so the offer ends with the next change to the model.
  const version = versionOf(state);
  useEffect(() => setNotice((n) => (n?.at && n.at !== version ? null : n)), [version]);

  const run = useCallback(
    async (command: string, params: Record<string, unknown> = {}) => {
      const at = command === 'sketch.finish' ? (latest.current.timeline.find((t) => t.id === latest.current.activeSketch)?.pos ?? Infinity) : /^timeline\.(delete|suppress|move_many)$/.test(command) ? 0 : Infinity;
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

  /** Parts of an assembly on the move, before the document knows about it. */
  const [moved, setMoved] = useState<BodySnapshot[] | null>(null);
  const mover = useRef({ busy: false, next: null as { command: string; params: Record<string, unknown> } | null, era: 0 }).current;
  /** One at a time, always the newest. */
  const previewMove = (command: string, params: Record<string, unknown>) => {
    mover.next = { command, params };
    if (mover.busy) return;
    mover.busy = true;
    void (async () => {
      while (mover.next) {
        const [job, era] = [mover.next, mover.era];
        mover.next = null;
        const r = await api.previewFeature(job).catch(() => null);
        if (r?.bodies && !r.stale && era === mover.era) setMoved(r.bodies);
      }
      mover.busy = false;
    })();
  };
  const commitMove = async (command: string, params: Record<string, unknown>) => {
    mover.next = null;
    mover.era++;
    await run(command, params).catch(fail);
    setMoved(null);
  };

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
  /** What is selected goes to the tool: Offset and Sketch fillet start with it. The key or button of the tool that is on leads back to the pointer. */
  const chooseTool = (t: SketchTool) => {
    if (t === tool) return setTool('select');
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
    const off = onServer((m) => {
      if (m.type === 'notice' && m.text) notify(m.text, true);
      // Something about the document changed at another tab. If it was this one, its new state is on the way.
      if (m.type === 'doc') setRawState((s) => ({ ...s, doc: { ...s.doc, name: m.name!, path: m.path!, outside: m.outside }, tabs: m.tabs!.some((t) => t.id === s.activeTabId) ? m.tabs! : s.tabs }));
      if (m.type === 'failed') setClosed({ title: 'This document can’t be opened', text: readable(new Error(m.text)), retry: true });
      if (m.type === 'bye') setClosed({ title: 'This document was closed', text: m.text ?? '', retry: false });
    });
    const close = connectWebSocket(setState, setOnline);
    // Quicker than the engine, so that there is something to see at once.
    api.lastView().then(({ name, state }) => setRawState((s) => (s === EMPTY ? state ?? { ...s, doc: { ...s.doc, name } } : s))).catch(() => {});
    return () => (off(), close());
  }, [setState, fail, notify]);

  const theme = useMemo<SceneTheme>(() => {
    const { vars, light } = applyTheme(prefs);
    return { light, background: vars['--ss-viewport-bg'], part: vars['--ss-part-default'], edge: vars['--ss-edge-color'], planeBorder: vars['--ss-plane-border'] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.theme, prefs.draft, prefs.saved]);
  useEffect(() => rig.setPerspective(perspective), [rig, perspective]);

  // Each Part Studio keeps its own view; one that is opened shows all of its parts.
  const poses = useRef(new Map<string, CameraRig['pose']>());
  const tab = useRef<string | null>(null);
  useEffect(() => {
    // Its key stays the same when the document is opened again.
    const key = state.tabs.find((t) => t.id === state.activeTabId)?.key;
    if (state === EMPTY || !key || tab.current === key) return;
    if (tab.current) poses.current.set(tab.current, rig.pose);
    tab.current = key;
    const was = poses.current.get(key);
    rig.jump(was ?? new CameraRig().pose);
    if (!was && state.bodies.length) view.current?.fit(true);
  }, [state, rig]);

  useEffect(() => {
    if (!opening) document.title = `${state.doc.name} - SolidShape`;
  }, [opening, state.doc.name]);
  // The history can be asked for from the list of documents.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('history')) {
      setPast(true);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);
  // Lists show the parts as they are now, once they stay so for a moment.
  const pictured = useRef<unknown>(null);
  useEffect(() => {
    if (opening || viewing || state.activeSketch != null || !state.bodies.length || pictured.current === state.bodies) return;
    const t = window.setTimeout(() => {
      const picture = view.current?.picture();
      if (!picture) return;
      pictured.current = state.bodies;
      picture.toBlob((b) => b && void api.setPicture(b).catch(() => {}), 'image/webp', 0.85);
    }, 2500);
    return () => window.clearTimeout(t);
  }, [opening, viewing, state.bodies, state.activeSketch, section]);

  /* ------------------------------------------------------------ sketches */

  setLength(state.doc.units);
  const inSketch = state.activeSketch != null;
  useMemo(() => noteSteps(state.timeline), [state.timeline]);
  const sketchItem = state.timeline.find((t) => t.id === state.activeSketch) ?? null;
  /** The view a sketch was opened in, to go back to when it is no longer to be turned. */
  const unturned = useRef<CameraRig['pose'] | null>(null);
  useEffect(() => {
    if (state.activeSketch == null) unturned.current = null;
    else if (prefs.faceSketch) {
      unturned.current = rig.pose;
      view.current?.normalTo();
    } else if (unturned.current) {
      rig.animateTo(unturned.current);
      unturned.current = null;
    }
  }, [state.activeSketch, prefs.faceSketch, rig]);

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

  /* ------------------------------------------------------------ other people */

  /** The sketch somebody else draws in at this tab. */
  const watched = state.watched == null ? null : state.timeline.find((t) => t.id === state.watched) ?? null;
  const drawers = elsewhere.filter((p) => state.drawers?.includes(p.window));
  const isMe = (list: Present[]) => list.length > 0 && list.every((p) => p.id === me?.id);
  const who = isMe(drawers) ? 'You are' : `${names(drawers) || 'Someone'} ${drawers.length > 1 ? 'are' : 'is'}`;
  const join = () => {
    setNotice(null);
    setSelection([]);
    joinSketch();
  };
  const oneSketch = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), 6000);
    setNotice({ text: `${who} editing ${watched?.name}${isMe(drawers) ? ' in another window' : ''}. Only one sketch can be open in a tab at a time.`, error: true, action: { label: 'Join', run: join } });
  };
  const openId = session ? session.editing?.id ?? null : state.activeSketch;
  const openName = session ? (session.editing ? state.timeline.find((t) => t.id === openId)?.name ?? session.name : session.name) : inSketch ? sketchItem?.name ?? 'Sketch' : null;
  const openKind = session ? (session.editing ? 'feature' : 'new') : 'sketch';
  useEffect(() => sayOpen(openName == null ? null : { kind: openKind, id: openId, name: openName }), [openName, openId, openKind]);
  const alongside = openId == null ? [] : elsewhere.filter((p) => p.open?.id === openId);
  const alsoOpen = !alongside.length
    ? null
    : inSketch && !session
    ? `${isMe(alongside) ? 'You are' : `${names(alongside)} ${persons(alongside).length > 1 ? 'are' : 'is'}`} also editing this sketch${isMe(alongside) ? ' in another window' : ''}.`
    : isMe(alongside)
    ? 'This is also open in another window. The last change accepted is kept.'
    : `${names(alongside)} also ${persons(alongside).length > 1 ? 'have' : 'has'} this open. The last change accepted is kept.`;

  /* ------------------------------------------------------------ opening things */

  const resetDialogs = useCallback(() => {
    feature.close();
    setUtility(null);
    setWaiting(null);
    setMoving(false);
    setConstraint(null);
    setSelection([]);
    setOthers(null);
    setRenaming(null);
    setTool('select');
  }, [feature]);
  // Another studio came on screen, from here or from another window: nothing that is open fits it.
  const shownTab = useRef(state.activeTabId);
  useEffect(() => {
    if (shownTab.current === state.activeTabId) return;
    shownTab.current = state.activeTabId;
    resetDialogs();
    setSection(NO_SECTION);
  }, [state.activeTabId, resetDialogs]);
  // The sketch was closed by something else than its own dialog, like undo.
  useEffect(() => {
    if (inSketch) return;
    setMoving(false);
    setConstraint(null);
    setConstruction(false);
    setTool('select');
  }, [inSketch]);

  const open = useCallback(
    async (kind: DialogKind, chosen?: SelectionItem[], preset?: Record<string, unknown>) => {
      setOthers(null);
      if (UTILITY.includes(kind)) {
        if (kind === 'sectionView' && utility !== kind) {
          sectionWas.current = section;
          const on = (chosen ?? selected.current).find((s) => s.kind === 'plane' || (s.kind === 'face' && s.surfaceType === 'plane'));
          setSection(on ? { ...NO_SECTION, on: true, planes: [{ item: on, offset: 0, flip: false }] } : { ...section, on: true, taking: 'planes' });
          setSelection([]);
        }
        setUtility((u) => (u === kind ? null : kind));
        return;
      }
      if (latest.current.doc.viewing) return notify(READ_ONLY, true);
      const selection = chosen ?? selected.current;
      setUtility(null);
      try {
        if (session) {
          if (feature.build && !feature.error) await feature.accept();
          else feature.close();
        }
        if (kind === 'sketch') {
          if (inSketch) return;
          if (watched) return oneSketch();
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
        feature.open(kind, picked, from, preset);
      } catch (e) {
        fail(e);
      }
    },
    [session, feature, inSketch, selection, createSketch, state, sketchItem, finishSketch, fail, holdKeys, utility, section]
  );

  const edit = useCallback(
    async (t: TimelineItem) => {
      if (latest.current.doc.viewing) return notify(READ_ONLY, true);
      if (watched && isSketch(t)) return t.id === watched.id ? join() : oneSketch();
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

  /* ------------------------------------------------------------ assemblies */

  const assembly = place === 'assembly' ? state.assembly : null;
  const drawing = place === 'drawing' ? state.drawing : null;
  // Dialogs that take parts from other studios list them, also of those that were not open since the document was.
  const unlooked = drawing || (session?.kind !== 'derived' && utility !== 'insertParts') ? undefined : state.tabs.find((t) => t.parts === null)?.key;
  useEffect(() => {
    if (unlooked) api.tabParts(unlooked).then((r) => setState(r.state), () => {});
  }, [unlooked]);
  const instanceOf = (body: string | undefined) => assembly?.instances.find((o) => body != null && o.bodies.includes(body));
  /** Instances with something of them selected. */
  const pickedInstances = () => (assembly?.instances ?? []).filter((o) => selection.some((s) => s.body && o.bodies.includes(s.body)));
  const pickedJoints = () => (assembly?.joints ?? []).filter((j) => selection.some((s) => s.kind === 'joint' && s.id === String(j.id)));
  const editJoint = (j: JointItem) => {
    if (state.doc.viewing) return notify(READ_ONLY, true);
    setUtility(null);
    setSelection([]);
    feature.editJoint(j);
  };
  /** Whether joints tie an instance to something that stands still. */
  const isHeld = (id: number) => {
    const seen = new Set([id]);
    for (const one of seen) {
      if (assembly!.instances.find((o) => o.id === one)?.grounded || !assembly!.instances.some((o) => o.id === one)) return true;
      for (const j of assembly!.joints) if (!j.suppressed && (j.a === one || j.b === one)) seen.add(j.a === one ? j.b : j.a);
    }
    return false;
  };
  const carried = useRef<string | null>(null);
  const onDragBody = (body: string, at: [number, number, number], point: [number, number, number], done: boolean) => {
    const o = instanceOf(body);
    if (!o) return;
    if (o.grounded) {
      if (carried.current !== body) notify(`${o.name} is grounded. Unground it to move it.`);
      carried.current = done ? null : body;
      return;
    }
    const held = isHeld(o.id);
    const [command, params] = [held ? 'joint.reach' : 'occurrence.drag', { occurrence: o.id, at, point, ...(held ? { quiet: true } : {}) }];
    if (done) void commitMove(command, params);
    else previewMove(command, params);
  };

  /* ------------------------------------------------------------ selecting */

  // What is selected may be gone after an undo or a change.
  useEffect(() => {
    const there = (s: SelectionItem): boolean => {
      if (s.kind === 'joint') return Boolean(state.assembly?.joints.some((j) => String(j.id) === s.id));
      if (s.body) {
        const b = state.bodies.find((x) => x.name === s.body);
        if (!b) return false;
        // Its faces and edges are on the way.
        if (b.rough) return true;
        if (s.kind === 'face') return Boolean(findFace([bodyModel(b)], s));
        if (s.kind === 'edge') return Boolean(findEdge([bodyModel(b)], s));
        return s.kind !== 'vertex' || !s.point || bodyModel(b).verts.some((v) => v.distanceTo(toThree(s.point!)) < 1e-3);
      }
      if (s.kind === 'plane') return s.id in DEFAULT_FRAMES || state.planes.some((x) => x.name === s.id);
      if (s.sketch != null) {
        const detail = s.sketch === state.activeSketch ? state.activeSketchDetail : state.sketches.find((x) => Number(x.id) === s.sketch)?.detail;
        if (!detail) return state.timeline.some((t) => t.id === s.sketch) && !s.ref;
        // Dimensions and signs are selected by their own ids, so only what looks like a curve or point is checked.
        return s.kind !== 'sketchPoint' || !/^p\d+$/.test(String(s.ref)) || (detail.points || []).some((x) => String(x.id) === s.ref);
      }
      return s.feature == null || state.timeline.some((t) => t.id === s.feature);
    };
    setSelection((list) => (list.every(there) ? list : list.filter(there)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, state.bodies.some((b) => b.rough)]);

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
      if (utility === 'sectionView') {
        setSection((s) => {
          if (s.taking === 'free') return item.body ? { ...s, free: s.free.includes(item.body) ? s.free.filter((n) => n !== item.body) : [...s.free, item.body] } : s;
          const at = s.planes.findIndex((p) => same(p.item, item));
          if (at >= 0) return { ...s, at: 0, planes: s.planes.filter((_, i) => i !== at) };
          return s.planes.length >= 3 ? s : { ...s, on: true, at: s.planes.length, planes: [...s.planes, { item, offset: 0, flip: false }] };
        });
        return;
      }
      if (inSketch && brings(tool)) {
        sketch.bring(item);
        return;
      }
      // A click on a part of an instance means all of it.
      const whole = item.kind === 'body' ? instanceOf(item.body)?.bodies.map(bodyItem) : undefined;
      if (whole) {
        const on = selection.some((s) => same(s, item));
        return setSelection([...selection.filter((s) => !whole.some((w) => same(w, s))), ...(on ? [] : whole)]);
      }
      const next = toggle(selection, item);
      setSelection(next);
      if (inSketch && tool === 'constraint' && constraint) applyConstraint(constraint, next);
    },
    [waiting, moving, session, feature, selection, inSketch, tool, constraint, createSketch, applyConstraint, sketch, utility, assembly]
  );

  /** A box adds to what is selected. */
  const onPickMany = useCallback(
    (items: SelectionItem[]) => {
      if (waiting || moving || utility === 'sectionView' || (inSketch && brings(tool))) return;
      if (session) {
        const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
        if (box?.t !== 'box' || box.max === 1) return;
        const have = session.sels[box.key] || [];
        for (const s of items) if (!have.some((h) => same(h, s))) feature.pick(s);
        return;
      }
      const next = [...selection, ...items.filter((s) => !selection.some((h) => same(h, s)))];
      setSelection(next);
      if (inSketch && tool === 'constraint' && constraint) applyConstraint(constraint, next);
    },
    [waiting, moving, utility, inSketch, tool, session, feature, selection, constraint, applyConstraint]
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
        if (tool === 'dimension' || tool === 'mirror') sketch.take(item);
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
      if (tool === 'constraint' && constraint?.command === c.command) return setTool('select');
      setConstraint(c);
      if (applyConstraint(c, selection)) return;
      setTool('constraint');
    },
    [applyConstraint, selection, tool, constraint]
  );

  const accept = useMemo<Accept | null>(() => {
    if (waiting || moving) return PLANE_BOX;
    if (!session && utility === 'sectionView') return section.taking === 'planes' ? PLANE_BOX : { kinds: ['body'] };
    // To measure, faces and edges count; else an instance is one thing.
    if (!session) return place === 'assembly' && !CORNER.includes(utility!) ? WHOLE_PARTS : null;
    const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
    if (box?.t === 'box') return box.accept;
    // Boxes inside an open checkbox group.
    for (const f of feature.fields) if (f.t === 'check') for (const k of f.kids || []) if (k.t === 'box' && k.key === session.focus) return k.accept;
    return { kinds: [] };
  }, [waiting, moving, session, feature.fields, utility, section.taking, place]);

  /* ------------------------------------------------------------ keyboard */

  /** Turns and moves of the view: which way, and how far for each kind of key. */
  const steer = (name: string): boolean => {
    const m = name.match(/^(turn|coarse|fine|pan)(Left|Right|Up|Down)$/);
    if (!m) return false;
    const [x, y] = ({ Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] } as Record<string, [number, number]>)[m[2]];
    if (m[1] === 'pan') rig.pan(x * 40, y * 40);
    else {
      const by = { turn: 15, coarse: 90, fine: 5 }[m[1] as 'turn'];
      rig.turn(x * by, y * by);
    }
    return true;
  };
  const pickedBodies = () => [...new Set(selection.map((s) => s.body).filter((b): b is string => Boolean(b)))];
  /** Does what a shortcut stands for; false when it means nothing right now. */
  const toTab = async (id: string) => {
    if (id === state.activeTabId) return;
    resetDialogs();
    await api.switchTab(id).then((r) => setState(r.state)).catch(fail);
  };
  const addTab = (type: TabItem['type']) => {
    resetDialogs();
    api.createTab(type).then((r) => setState(r.state)).catch(fail);
  };
  const importTab = (dropped?: File) => {
    void (dropped ? Promise.resolve(dropped) : chooseFiles(SHAPE_FILES))
      .then(async (file) => {
        if (!file) return;
        resetDialogs();
        notify(`Importing ${file.name}…`);
        setState((await api.importTab(await api.upload(file), file.name.replace(/\.\w+$/, ''), file.name)).state);
        setNotice(null);
        view.current?.fit();
      })
      .catch(fail);
  };
  // A file dropped on the window becomes a tab like an imported one; the browser would open or download it.
  const dropFile = useRef<(file: File) => void>(() => {});
  dropFile.current = (file) => {
    if (state.doc.viewing) return notify(READ_ONLY, true);
    if (!SHAPE_FILES.split(',').some((e) => file.name.toLowerCase().endsWith(e))) return notify('Only STEP, STL, 3MF and OBJ files can be imported into a document.', true);
    importTab(file);
  };
  useEffect(() => {
    const over = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files') || e.defaultPrevented) return;
      e.preventDefault();
      const [file] = e.dataTransfer.files;
      if (file) dropFile.current(file);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
  const openSettings = (tab?: SettingsTab) => setPopup({ kind: 'settings', x: 0, y: 0, tab });
  const duplicate = () =>
    library.duplicate(docId()!).then((r) => {
      notify(`“${state.doc.name}” duplicated.`, false, 7000);
      setNotice((n) => n && { ...n, action: { label: 'Open', run: () => go(`/d/${r.id}`) } });
    }, fail);
  const trash = () => {
    if (window.confirm(`Move “${state.doc.name}” to trash?`)) library.trash([docId()!]).then(() => go('/'), fail);
  };

  const perform = (id: string): boolean => {
    // The model cannot be changed yet, but looked at.
    if (opening && !/^(openFile|settings|help|cancel|front|back|left|right|top|bottom|iso|dimetric|trimetric|turn|coarse|fine|pan|fit|zoom)/.test(id)) return false;
    const known = SHORTCUTS.find((s) => s.id === id);
    if (drawing) {
      const over = menu || popup || searching || utility;
      if (!(id === 'cancel' && over) && inDrawing.current?.(id)) return true;
      if (!known || NO_MODEL(known) || (known.section !== 'General' && id !== 'list')) return false;
    } else if (known?.section === 'Drawing') return false;
    if (steer(id)) return true;
    if (['front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'dimetric', 'trimetric'].includes(id)) {
      view.current?.standard(id as StandardView);
      return true;
    }
    if (id.startsWith('c.')) {
      const c = CONSTRAINTS.find((x) => `c.${x.command}` === id);
      if (c && inSketch) chooseConstraint(c);
      return inSketch;
    }
    if (place === 'variable-studio' && !TABLE_KEYS.test(known?.group ?? '')) return false;
    const shortcut = known?.section;
    if (shortcut === 'Assembly' && !assembly) return false;
    if (assembly && shortcut === 'Part Studio' && !BOTH.test(id)) return false;
    const bodies = pickedBodies();
    /** The selected rows of the feature list. */
    const rows = () => selection.filter((s) => s.kind === 'feature' || s.kind === 'sketch' || s.kind === 'plane').flatMap((s) => state.timeline.find((t) => (s.kind === 'plane' ? isPlane(t) && t.name === s.id : t.id === s.feature)) ?? []);
    const row = rows()[0];
    if (id.startsWith('j.')) {
      void open('joint', undefined, { type: id.slice(2) });
      return true;
    }
    if (FEATURES[id as DialogKind]) {
      void open(id as DialogKind);
      return true;
    }
    if (id.startsWith('t.') || SKETCH_TOOLS.has(id)) {
      if (inSketch) chooseTool(id.replace('t.', '') as SketchTool);
      return inSketch;
    }
    if (assembly && !session) {
      const [instances, joints] = [pickedInstances(), pickedJoints()];
      if (id === 'delete') {
        if (instances.length || joints.length) act.removeInstances(instances.map((o) => o.id), joints.map((j) => j.id));
        return true;
      }
      if (id === 'rename') {
        if (joints.length || instances.length) setRenaming(joints.length ? `j${joints[0].id}` : `i${instances[0].id}`);
        return true;
      }
      if (id === 'edit' || id === 'suppress') {
        if (joints.length && id === 'edit') editJoint(joints[0]);
        else for (const j of joints) act.changeJoint(j, { suppressed: !j.suppressed });
        return true;
      }
    }
    switch (id) {
      case 'rigidGroup': {
        const list = pickedInstances();
        if (list.length > 1) act.rigidGroup(list.map((o) => o.id));
        else notify('Select the instances that belong together first.');
        return true;
      }
      case 'ground': {
        const list = pickedInstances();
        if (list.length) act.ground(list.map((o) => o.id), !list.every((o) => o.grounded));
        else notify('Select the instances to ground first.');
        return true;
      }
      case 'insertParts':
      case 'gear':
      case 'rackPinion':
      case 'screw':
      case 'motionLink':
      case 'bom':
      case 'interference':
        void open(id);
        return true;
      case 'accept':
      case 'acceptRepeat': {
        if (!session) {
          if (utility !== 'sectionView') return false;
          setUtility(null);
          return true;
        }
        const { kind, editing } = session;
        void feature.accept().then((s) => {
          if (s && id === 'acceptRepeat' && !editing) feature.open(kind, [], s);
        });
        return true;
      }
      case 'cancel':
        if (menu) setMenu(null);
        else if (popup) setPopup(null);
        else if (searching) setSearching(false);
        else if (others) setOthers(null);
        else if (session) feature.close();
        else if (waiting) setWaiting(null);
        else if (utility === 'sectionView') {
          setSection(sectionWas.current);
          setUtility(null);
        } else if (utility) setUtility(null);
        else setSelection([]);
        return true;
      case 'clear':
        setSelection([]);
        return true;
      case 'delete':
        if (session) return false;
        if (inSketch) act.removeCurves(selection);
        else if (selection.length && selection.every((s) => s.kind === 'body')) act.removeBodies(bodies);
        else act.remove(selection.filter((s) => s.kind === 'feature' || s.kind === 'sketch' || s.kind === 'plane').flatMap((s) => s.feature ?? state.timeline.find((t) => isPlane(t) && t.name === s.id)?.id ?? []));
        return true;
      case 'undo':
      case 'redo':
        // While a dialog is open there is nothing of its own to take back yet.
        if (!session) run(`edit.${id}`).catch(fail);
        return true;
      case 'search':
        setSearching((v) => !v);
        return true;
      case 'save':
        void save();
        return true;
      case 'openFile':
        go('/');
        return true;
      case 'help':
        openSettings('keys');
        return true;
      case 'tabs':
      case 'quickTabs':
        setPopup((v) => (v?.kind === 'tabs' ? null : { kind: 'tabs', x: 0, y: 0 }));
        return true;
      case 'toolbar': {
        if (session) return false;
        const at = view.current?.cursor();
        if (at) setPopup({ kind: 'tools', ...at });
        return true;
      }
      case 'selectOther': {
        const at = view.current?.cursor();
        if (at) act.other(at.x, at.y);
        return true;
      }
      case 'measure':
        void open('measure');
        return true;
      case 'rename': {
        const s = selection[0];
        const t = state.timeline.find((x) => (s?.kind === 'plane' ? isPlane(x) && x.name === s.id : (s?.kind === 'feature' || s?.kind === 'sketch') && x.id === s.feature));
        if (t) setRenaming(`f${t.id}`);
        else if (s?.body) setRenaming(`b${s.body}`);
        return true;
      }
      case 'section':
        void open('sectionView');
        return true;
      case 'togglePlanes': {
        const all = allPlanes(state);
        act.show({ planes: all }, all.some((n) => state.hiddenPlanes.includes(n)));
        return true;
      }
      case 'hideConstruction':
        act.show({ planes: ['Origin', ...allPlanes(state)], sketches: allSketches(state) }, false);
        return true;
      case 'toggleSketches': {
        const all = allSketches(state);
        if (all.length) act.show({ sketches: all }, all.every((n) => state.timeline.find((t) => t.id === n)?.hidden));
        return true;
      }
      case 'hideParts':
      case 'showParts':
        if (bodies.length) act.show({ bodies }, id === 'showParts');
        return true;
      case 'isolate':
        if (state.isolated || bodies.length) act.isolate(state.isolated ? null : bodies);
        return true;
      case 'transparent':
        if (bodies.length) act.opacity(bodies, state.bodies.some((b) => bodies.includes(b.name) && b.opacity >= 1) ? 0.35 : 1);
        return true;
      case 'fit':
        view.current?.fit();
        return true;
      case 'zoomWindow':
        view.current?.zoomWindow();
        return true;
      case 'zoomIn':
      case 'zoomOut':
        rig.animateTo({ ppm: rig.pose.ppm * (id === 'zoomIn' ? 1.4 : 1 / 1.4) }, 160);
        return true;
      case 'normal':
        view.current?.normalTo();
        return true;
      case 'sketch':
        void open(id);
        return true;
      case 'construction':
        toggleConstruction();
        return true;
      case 'tangentArc':
        return sketch.switchLine();
      case 'insertDrawing':
      case 'insertImage':
        if (inSketch) chooseFile(id === 'insertImage' ? 'image' : 'drawing');
        return inSketch;
      case 'showConstraints':
        setShowConstraints((v) => !v);
        return true;
      case 'showExpressions':
        setShowExpressions((v) => !v);
        return true;
      case 'profileInspector':
        setEndAt(-1);
        setInspector((v) => (v === 'profile' ? null : 'profile'));
        return true;
      case 'constraintManager':
        setShowConstraints(true);
        setInspector((v) => (v === 'constraints' ? null : 'constraints'));
        return true;
      case 'newDoc':
        setMaking(true);
        return true;
      case 'history':
        setPast((v) => !v);
        return true;
      case 'version':
        if (!viewing) setVersionForm({});
        return true;
      case 'units':
        void run('document.units', { units: state.doc.units === 'mm' ? 'in' : 'mm' }).catch(fail);
        return true;
      case 'settings':
        openSettings();
        return true;
      case 'export':
        setExporting([...new Set(selected.current.map((s) => s.body).filter((b): b is string => Boolean(b)))]);
        return true;
      case 'docDetails':
      case 'massProps':
      case 'variables':
      case 'configurations':
      case 'appearances':
      case 'times':
      case 'cutList':
        void open(id);
        return true;
      case 'material': {
        const all = bodies.length ? bodies : state.bodies.length === 1 ? [state.bodies[0].name] : [];
        if (all.length) act.material(all);
        else notify('Select the parts that get the material first.');
        return true;
      }
      case 'nextTab':
      case 'prevTab': {
        const at = state.tabs.findIndex((t) => t.id === state.activeTabId);
        toTab(state.tabs[(at + (id === 'nextTab' ? 1 : -1) + state.tabs.length) % state.tabs.length].id);
        return true;
      }
      case 'newTab':
        addTab('part-studio');
        return true;
      case 'importTab':
        importTab();
        return true;
      case 'list':
        setLeftClosed((v) => !v);
        return true;
      case 'edit':
        if (row && !session) void edit(row);
        return true;
      case 'suppress':
        if (row && !session && !inSketch) act.suppress(rows().map((t) => t.id), !rows().every((t) => t.suppressed));
        return true;
      case 'toFolder':
        if (row && !session && !inSketch) act.toFolder(rows().map((t) => t.id));
        else if (!row) notify('Select the features that go into the folder first.');
        return true;
      case 'rollHere':
        if (row && !session && !inSketch) act.rollTo(row.pos);
        return true;
      case 'rollEnd':
        if (!session && !inSketch) act.rollTo('end');
        return true;
      case 'dependencies':
        if (row) act.dependencies(row);
        return true;
      case 'zoomTo':
        if (selection.length) view.current?.zoomTo(selection);
        return true;
      case 'shadedEdges':
      case 'shaded':
      case 'unshaded':
      case 'translucent':
        setLook((l) => ({ ...l, visualStyle: id }));
        return true;
      case 'hiddenEdges':
        setLook((l) => ({ ...l, hiddenEdges: !l.hiddenEdges }));
        return true;
      case 'faceSketch':
        setSettings({ faceSketch: !settings().faceSketch });
        return true;
      case 'perspective':
        setPerspective((v) => !v);
        return true;
    }
    return false;
  };

  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    const input = el?.tagName === 'INPUT' ? (el as HTMLInputElement).type : null;
    const typing = el && ((input && input !== 'checkbox') || ['TEXTAREA', 'SELECT'].includes(el.tagName));
    const combo = comboOf(e);
    // A box that had something to take back did that itself; the next Escape closes its dialog.
    if (typing && combo === 'esc' && el!.closest('.ss-dlg')) {
      el!.blur();
      perform('cancel');
      return;
    }
    if (typing && (!/^(ctrl|alt)\+/.test(combo) || e.getModifierState('AltGraph'))) return;
    // The keys of a text box itself: copying, undoing, moving by words.
    if (typing && /^(ctrl\+(shift\+)?([acvxyz]|left|right|up|down|home|end|delete|backspace)|alt\+(left|right|up|down))$/.test(combo)) return;
    // A button that has the focus is pressed by these itself.
    if (el?.tagName === 'BUTTON' && el.closest('.ss-dlg, .ss-menu, .ss-settings') && (combo === 'enter' || combo === 'space') && !session) return;
    if (inSketch && !moving && sketch.key(e)) {
      e.preventDefault();
      return;
    }
    const own = assembly ? 'Assembly' : drawing ? 'Drawing' : inSketch ? 'Sketch' : null;
    for (const id of actionsOf(combo, [...(own ? [own] as const : []), 'Part Studio', 'General', '3D view'])) {
      if (!perform(id)) continue;
      e.preventDefault();
      return;
    }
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

  const save = () => api.saveFile().then(() => notify('All changes saved.')).catch(fail);

  const toggleConstruction = () => {
    const curves = selection.filter((s) => s.kind === 'sketchCurve' && s.ref).map((s) => s.ref);
    if (curves.length) run('sketch.construction', { curves }).then(() => setSelection([])).catch(fail);
    else setConstruction((v) => !v);
  };

  /** Everything the menus and shortcuts do to the model and the view. */
  const act: Actions = {
    open: (kind, picked) => void open(kind, picked),
    sketchOn: (plane) => void open('sketch', [plane]),
    edit: (t) => void edit(t),
    rename: setRenaming,
    suppress: (features, suppressed) => void run('timeline.suppress', { features, suppressed }).catch(fail),
    configure: (feature) => void run('config.configure', { features: [feature] }).then(() => setUtility('configurations'), fail),
    remove: (features) => {
      if (!features.length) return;
      setSelection([]);
      const names = new Map(state.timeline.map((t) => [t.id, t.name]));
      void run('timeline.delete', { features })
        .then((r) => {
          // The engine takes along what was built on it.
          const more = ((r.result as { deleted?: number[] }).deleted || []).filter((id) => !features.includes(id) && !state.timeline.find((t) => t.id === id)?.auto).map((id) => names.get(id));
          if (more.length) notify(`Deleted with it: ${more.join(', ')}.`);
        })
        .catch(fail);
    },
    removeBodies: (bodies) => {
      setSelection([]);
      void run('solid.remove', { bodies, name: nextName(state.timeline, 'Delete part') }).catch(fail);
    },
    editComposite: (c) => {
      if (state.doc.viewing) return notify(READ_ONLY, true);
      if (session) feature.close();
      setUtility(null);
      setSelection([]);
      feature.editComposite(c);
    },
    dissolve: (c) => void meta({ composite: { id: c.id, bodies: [] } }),
    removeCurves: (items) => {
      const refs = items.filter((s) => s.ref && s.kind !== 'origin' && s.sketch === state.activeSketch).map((s) => s.ref!);
      setSelection([]);
      const ends = refs.flatMap((r) => [sketch.curve(r)?.start, sketch.curve(r)?.end]).filter(Boolean);
      // A picture goes with its rectangle.
      const pictures = (state.images || []).filter((p) => p.sketch === state.activeSketch && p.frame.some((f) => ends.includes(f)));
      void (async () => {
        for (const p of pictures) await run('canvas.delete', { canvas: p.id });
        if (refs.length) await sketch.remove(refs);
      })().catch(fail);
    },
    toFolder: (ids) => {
      const rows = state.timeline.filter((t) => !t.auto);
      const at = rows.flatMap((t, i) => (ids.includes(t.id) ? [i] : []));
      const name = `Folder ${state.folders.reduce((n, f) => Math.max(n, Number(f.name.match(/^Folder (\d+)$/)?.[1] ?? 0)), 0) + 1}`;
      void (async () => {
        // A folder holds features that follow each other, so scattered ones gather at the last of them.
        if (at[at.length - 1] - at[0] >= at.length) {
          const features = at.slice(0, -1).map((i) => rows[i].id);
          await run('timeline.move_many', { features, after: rows[at[at.length - 1] - 1].id, allow_errors: true });
        }
        const r = await run('timeline.group', { name, features: ids, parent: null });
        setSelection([]);
        const made = r.state.folders.find((f) => f.name === name);
        if (made) setRenaming(`g${made.id}`);
      })().catch(fail);
    },
    unpack: (group) => void run('timeline.ungroup', { group }).catch(fail),
    removeFolder: (f) => {
      if (window.confirm(`Delete ${f.name} and everything in it?`)) void run('timeline.delete', { groups: [f.id] }).then(() => setSelection([])).catch(fail);
    },
    suppressFolder: (group, suppressed) => void run('timeline.suppress', { groups: [group], suppressed }).catch(fail),
    rollTo: (position) => void run('timeline.roll_to', { position: position === 'end' ? state.timeline.length : position }).catch(fail),
    show: (what, visible) => void meta({ show: { ...what, visible } }),
    isolate: (names) => void meta({ isolated: names }),
    opacity: (names, opacity) => {
      const of = (n: string) => state.bodies.find((b) => b.name === n)?.color ?? theme.part;
      const gesture = `look-${Date.now()}`;
      // Each keeps its colour.
      void (async () => {
        for (const color of new Set(names.map(of))) setState((await api.paint(names.filter((n) => of(n) === color), { color, opacity }, gesture)).state);
      })().catch(fail);
    },
    appearance: (name) => {
      setSelection([bodyItem(name)]);
      setUtility('appearances');
    },
    material: (bodies) => {
      setSubject({ bodies, feature: null });
      setUtility('material');
    },
    exportBodies: setExporting,
    drawPart: (part) => setDrawingOf({ key: state.tabs.find((t) => t.id === state.activeTabId)!.key, part }),
    properties: setDescribing,
    exportSketch: (t) =>
      void api
        .ask<string | { dxf: string }>('sketch.export_dxf', { sketch: t.id, units: state.doc.units })
        .then((r) => download(`${t.name}.dxf`, typeof r === 'string' ? r : r.dxf))
        .catch(fail),
    exportFace: (s) =>
      void api
        .ask<string | { dxf: string }>('file.export_face_dxf', { body: s.body, point: s.point })
        .then((r) => download(`${s.label}.dxf`, typeof r === 'string' ? r : r.dxf))
        .catch(fail),
    exportFlat: (body) =>
      void api
        .ask<string | { dxf: string }>('sheet.export_dxf', { body })
        .then((r) => download(`${body} flat pattern.dxf`, typeof r === 'string' ? r : r.dxf))
        .catch(fail),
    dependencies: (t) => {
      setSubject({ bodies: [], feature: t.id });
      setUtility('dependencies');
    },
    section: (on) => {
      setUtility(null);
      void open('sectionView', [on]);
    },
    zoomTo: (items) => view.current?.zoomTo(items),
    normalTo: (item) => view.current?.normalTo(item ?? undefined),
    fit: () => view.current?.fit(),
    iso: () => view.current?.standard('iso'),
    clear: () => setSelection([]),
    other: (x, y) => {
      const kinds = accept?.kinds;
      const all = view.current?.under(x, y) ?? [];
      setOthers(kinds ? all.filter((s) => kinds.includes(s.kind)) : all);
    },
    finishSketch: () => void finishSketch().catch(fail),
    openTab: (id) => void toTab(id),
    duplicate: (occurrence) =>
      void api
        .insertInstance({ occurrence })
        .then((r) => {
          setState(r.state);
          setSelection((r.state.assembly?.instances.find((o) => o.id === r.result.occurrence)?.bodies ?? []).map(bodyItem));
        })
        .catch(fail),
    ground: (list, grounded) =>
      void (async () => {
        const gesture = `ground-${Date.now()}`;
        for (const occurrence of list) setState((await api.execute('occurrence.ground', { occurrence, grounded }, undefined, gesture)).state);
      })().catch(fail),
    rigidGroup: (occurrences) => void run('joint.rigid_group', { occurrences }).catch(fail),
    removeInstances: (occurrences, joints) => {
      setSelection([]);
      setUtility((u) => (u === 'jointValues' ? null : u));
      void run('selection.delete', { ...(occurrences.length ? { occurrences } : {}), ...(joints.length ? { joints } : {}) }).catch(fail);
    },
    editJoint,
    moveJoint: (j) => {
      const by = state?.assembly?.links.find((l) => l.b === j.id);
      const driver = by && state!.assembly!.joints.find((x) => x.id === by.a);
      if (driver) notify(`${j.name} follows ${driver.name}, so that is the one to move.`);
      j = driver ?? j;
      setSelection([jointItem(j)]);
      setUtility('jointValues');
    },
    changeJoint: (j, to) => void run('joint.edit', { joint: j.id, ...to }).catch(fail),
    construction: (curves) => void run('sketch.construction', { curves }).then(() => setSelection([])).catch(fail),
  };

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
    const p = feature.preview;
    // Origins of a joint are picked on the parts where its preview puts them.
    const base = vis(session?.kind === 'joint' && p?.ok && p.bodies ? p.bodies : session?.base ?? moved ?? state.bodies);
    let bodies = finished ? vis(finished) : base;
    let ghosts: GhostDraw[] = [];
    let names = session?.base ? base : state.bodies;
    // Extrudes are see-through, a revolve nearly solid; the slider moves either from there.
    const usual = session?.kind === 'extrude' ? 0.42 : session?.kind === 'revolve' ? 0.93 : 0.72;
    const set = feature.opacity / 0.7;
    const solidity = set <= 1 ? usual * set : usual + (1 - usual) * ((feature.opacity - 0.7) / 0.3);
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
    const before = new Set((session?.base ?? state.bodies).map((b) => b.name));
    return { base, bodies, ghosts, names, coming: new Set(names.filter((b) => !before.has(b.name)).map((b) => b.name)) };
  }, [state.bodies, session?.base, session?.kind, feature.preview, feature.final, feature.opacity, theme.part, finished, moved]);

  /** What the list of parts shows of them. */
  const partRows = useMemo(() => shown.names.map((b) => ({ name: b.name, visible: b.visible, volumeMm3: b.volumeMm3 == null ? null : 0 })), [shown.names]);
  // Answers name their parts anew, also those that did not change.
  const bodiesDrawn = useRef<BodySnapshot[]>([]);
  bodiesDrawn.current = keepList(bodiesDrawn.current, shown.bodies, (b) => b.name);
  const bodiesPicked = useRef<BodySnapshot[]>([]);
  bodiesPicked.current = keepList(bodiesPicked.current, shown.base, (b) => b.name);

  const limit = session?.editing?.featurePos ?? Infinity;
  const posOf = useMemo(() => new Map(state.timeline.map((t) => [t.id, t.pos])), [state.timeline]);
  const picked = useMemo(() => (session ? Object.entries(session.sels).flatMap(([k, v]) => (k === 'scope' ? [] : v)) : selection), [session, selection]);
  /** Only the box being filled lights up in the view. */
  const marks = useMemo(() => (session ? (session.focus ? session.sels[session.focus] || [] : picked) : selection), [session, picked, selection]);
  const drawnSketches = useMemo(() => {
    const used = new Set(session ? picked.map((m) => m.sketch) : []);
    return new Set(state.sketches.filter((s) => (posOf.get(Number(s.id)) ?? 0) < limit && (!s.hidden || used.has(Number(s.id)))).map((s) => Number(s.id)));
  }, [state.sketches, session, picked, posOf, limit]);
  const madePlanes = useMemo(() => state.planes.filter((x) => (posOf.get(x.id) ?? 0) < limit), [state.planes, posOf, limit]);
  const planes = useMemo(() => {
    if (session?.kind !== 'plane' || !feature.build?.arrow) return madePlanes;
    return [...madePlanes, { id: -1, name: session.name, hidden: false, frame: frameAt(feature.build.arrow, session.sels.base?.[0], state) }];
  }, [madePlanes, session, feature.build, session?.kind === 'plane' ? state : null]);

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
    let across = 0;
    for (const s of marks) {
      const b = shown.base.find((x) => x.name === s.body);
      if (s.kind === 'face') {
        const f = b?.faces.find((x) => x.name === s.ref || x.index === s.index);
        area += f?.area ?? 0;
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
  }, [marks, shown.base, state.doc.units]);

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
    if (dragFrom.current == null) {
      const m = String(session.values[key]).match(/^\s*([-\d.]+)\s*([a-z]*)/i);
      dragFrom.current = m ? (Number(m[1]) || 0) * (LENGTHS[m[2]] ?? 1) : 0;
    }
    const value = Math.max(step, round(dragFrom.current + delta));
    feature.setValue(key, `${Number(value.toFixed(4))} ${inch ? 'in' : 'mm'}`);
    if (done) dragFrom.current = null;
  };

  const activeRow = session
    ? { id: session.editing?.id ?? null, name: session.name, icon: (session.kind === 'joint' && jointType(String(session.values.type))?.icon) || FEATURES[session.kind]!.icon, invalid: feature.invalid }
    : inSketch
    ? { id: state.activeSketch, name: sketchItem?.name ?? 'Sketch', icon: 'sketch', invalid: false }
    : waiting
    ? { id: null, name: waiting, icon: 'sketch', invalid: true }
    : null;

  /** The selection a right click means: all of it when it hits a part of it, else what it hits. */
  const under = (item: SelectionItem | null): SelectionItem[] => {
    if (!item) return selection;
    if (selection.some((s) => same(s, item))) return selection;
    if (!session && !waiting && !moving && utility !== 'sectionView') setSelection([item]);
    return [item];
  };
  /** All instances a right click on one of them means. */
  const onInstanceMenu = (o: InstanceItem, x: number, y: number) => {
    const all = pickedInstances();
    const list = all.includes(o) ? all : [o];
    if (list !== all) setSelection(o.bodies.map(bodyItem));
    openMenu(x, y, instanceMenu(list, state, act));
  };
  const onCanvasMenu = (x: number, y: number, item: SelectionItem | null) => {
    const hit = !session && instanceOf(item?.body);
    if (hit) return onInstanceMenu(hit, x, y);
    if (session || waiting || moving) {
      openMenu(x, y, [
        ...(session ? [{ label: `Confirm ${session.name}`, disabled: feature.invalid, onClick: () => void feature.accept() }, { label: 'Cancel', onClick: feature.close }, { separator: true, label: '' }] : []),
        { label: 'Select other…', shortcut: keyOf('selectOther'), onClick: () => act.other(x, y) },
        { label: 'Zoom to fit', shortcut: keyOf('fit'), onClick: act.fit },
        { label: 'Isometric', shortcut: keyOf('iso'), onClick: act.iso },
      ]);
      return;
    }
    openMenu(x, y, canvasMenu(item, under(item), { x, y }, state, act));
  };
  const onFeatureMenu = (t: TimelineItem, x: number, y: number) => {
    const picked = under(rowItem(t));
    const ids = new Set(picked.map((s) => (s.kind === 'plane' ? state.timeline.find((k) => isPlane(k) && k.name === s.id)?.id : s.kind === 'feature' || s.kind === 'sketch' ? s.feature : undefined)));
    openMenu(x, y, featureMenu(t, state.timeline.filter((k) => ids.has(k.id)), state, act));
  };

  const showEnd = (i: number) => {
    const end = ends?.[i];
    setEndAt(i);
    if (end && sketch.basis) rig.animateTo({ target: sketch.basis.to3(end.at) });
  };
  const openMenu = (x: number, y: number, entries: MenuEntry[]) => setMenu({ x, y, entries });
  const history = {
    canUndo: state.doc.canUndo,
    canRedo: state.doc.canRedo,
    onUndo: () => void run('edit.undo').catch(fail),
    onRedo: () => void run('edit.redo').catch(fail),
    onOpenMenu: openMenu,
    onSearch: () => setSearching(true),
    onCustomize: () => openSettings('toolbars'),
  };
  const quick = (icon: string, tip: string, go: () => void, id = '') => ({ icon, tip: tipOf(tip, id), run: go });
  const quickTools = assembly
    ? [quick('insertParts', 'Insert', () => void open('insertParts'), 'insertParts'), ...JOINT_TYPES.map((t) => quick(t.icon, `${t.label} joint`, () => void open('joint', undefined, { type: t.id })))]
    : inSketch
    ? [
        quick('line', 'Line', () => chooseTool('line'), toolId('line')),
        quick('rect', 'Corner rectangle', () => chooseTool('rectCorner'), toolId('rectCorner')),
        quick('rectCenter', 'Center point rectangle', () => chooseTool('rectCenter'), toolId('rectCenter')),
        quick('circle', 'Center point circle', () => chooseTool('circle'), toolId('circle')),
        quick('arc', '3 point arc', () => chooseTool('arc3pt'), toolId('arc3pt')),
        quick('spline', 'Spline', () => chooseTool('spline'), toolId('spline')),
        quick('point', 'Point', () => chooseTool('point'), toolId('point')),
        quick('project', 'Use', () => chooseTool('use'), toolId('use')),
        quick('trim', 'Trim', () => chooseTool('trim'), toolId('trim')),
        quick('dimension', 'Dimension', () => chooseTool('dimension'), toolId('dimension')),
      ]
    : [
        ...(['sketch', 'extrude', 'revolve', 'sweep', 'loft', 'fillet', 'chamfer', 'hole', 'boolean', 'transform'] as DialogKind[]).map((k) =>
          quick(k, k === 'sketch' ? 'Sketch' : FEATURES[k]?.title ?? k, () => void open(k), k)
        ),
      ];

  /* What stands beside or over the model and over a drawing alike. */
  const pastPanel = past ? <HistoryPanel viewing={viewing} onVersion={setVersionForm} onMenu={openMenu} onState={setState} onNotice={notify} onError={fail} onClose={() => setPast(false)} /> : null;
  const viewingBanner = viewing ? (
    <div className="ss-viewing" role="status">
      <span>
        You are looking at <b>{viewing.name}</b> from {when(viewing.t)}. It cannot be changed.
      </span>
      <button type="button" className="ss-secondary-btn" onClick={() => void api.showHistory(null).then((r) => setState(r.state)).catch(fail)}>
        Return to Main
      </button>
    </div>
  ) : null;
  const { outside } = state.doc;
  const settleFile = (keep: boolean) => void api.settleFile(keep).then((r) => setState(r.state)).catch(fail);
  const fileBanner = opening ? (
    <div className="ss-viewing ss-opening" role="status">
      <i className="ss-spin" />
      Opening…
    </div>
  ) : outside ? (
    <div className="ss-viewing" role="alert">
      <span>{outside === 'damaged' ? 'This document’s file is damaged. You’re seeing the last version that was saved here.' : 'This document’s file was changed in another program.'}</span>
      {outside === 'changed' ? (
        <button type="button" className="ss-secondary-btn" onClick={() => settleFile(false)}>
          Load the changes
        </button>
      ) : null}
      <button type="button" className="ss-secondary-btn" onClick={() => settleFile(true)}>
        {outside === 'damaged' ? 'Repair file' : 'Keep this version'}
      </button>
    </div>
  ) : null;
  const sketchBanner = watched ? (
    <div className="ss-viewing" role="status">
      <span>
        {who} editing <b>{watched.name}</b>
        {isMe(drawers) ? ' in another window' : ''}.{state.timeline.some((t) => t.rolled_back) ? ' Later features are hidden until it’s finished.' : ''}
      </span>
      <button type="button" className="ss-secondary-btn" onClick={join}>
        Join
      </button>
    </div>
  ) : null;
  // A tab that was changed on two hosts while they were apart.
  const twin = state.tabs.find((t) => t.id === state.activeTabId && t.twin) ?? state.tabs.find((t) => t.twin);
  const other = twin && state.tabs.find((t) => t.key === twin.twin!.of);
  const goTab = (id: string) => void toTab(id);
  const keepTab = (both: boolean) => void api.keepTab(twin!.id, both).then((r) => setState(r.state)).catch(fail);
  const twinBanner =
    !twin || !other ? null : twin.id === state.activeTabId ? (
      <div className="ss-viewing" role="status">
        <span>
          Changed on two hosts. This is the <b>{twin.twin!.on}</b> version from {when(twin.twin!.t)}.
        </span>
        <button type="button" className="ss-secondary-btn" onClick={() => goTab(other.id)}>
          Show other version
        </button>
        <button type="button" className="ss-secondary-btn" onClick={() => keepTab(true)}>
          Keep both
        </button>
        <button type="button" className="ss-primary-btn" onClick={() => keepTab(false)}>
          Keep this version
        </button>
      </div>
    ) : (
      <div className="ss-viewing" role="status">
        <span>
          <b>{twin.name}</b> was changed on two hosts.
        </span>
        <button type="button" className="ss-secondary-btn" onClick={() => goTab(twin.id)}>
          Review
        </button>
      </div>
    );
  const banner = viewingBanner ?? fileBanner ?? sketchBanner ?? (state.activeSketch == null ? twinBanner : null);
  const bubble = notice ? (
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
  ) : null;
  const utilityPanel = (kind: DialogKind) => <UtilityPanel key={kind} kind={kind} state={state} selection={selection} onState={setState} onNotice={notify} onClose={() => setUtility(null)} />;

  if (closed)
    return (
      <div className="ss-closed" role="alert">
        <h1>{closed.title}</h1>
        <p>{closed.text}</p>
        <div>
          <button type="button" className="ss-primary-btn" onClick={() => go('/')}>
            Documents
          </button>
          {closed.retry ? (
            <button type="button" className="ss-secondary-btn" onClick={() => window.location.reload()}>
              Try again
            </button>
          ) : null}
        </div>
      </div>
    );

  return (
    <div className={`ss-app ${opening ? 'opening' : ''}`}>
      <TopBar
        docName={state.doc.name}
        units={state.doc.units}
        connected={online && state.engine.connected}
        engineVersion={state.engine.version}
        onRename={(name) => void meta({ displayName: name })}
        onOpenMenu={openMenu}
        onNew={() => setMaking(true)}
        onDocuments={() => go('/')}
        onCopy={() => void duplicate()}
        onDownload={() => downloadDoc(docId()!)}
        onTrash={trash}
        onExport={() => setExporting([])}
        onDocDetails={() => void open('docDetails')}
        onToggleUnits={() => void perform('units')}
        host={host}
        onHost={setHost}
        onSettings={() => openSettings()}
        onHelp={() => openSettings('keys')}
        onAccount={() => openSettings('account')}
        onShare={() => setSharing(true)}
        tabs={state.tabs}
        onGo={(key) => {
          const there = state.tabs.find((t) => t.key === key);
          if (there) void toTab(there.id);
        }}
        onError={fail}
      />

      <div className="ss-body">
        <LeftRail still={Boolean(drawing)} historyOpen={past} viewing={Boolean(viewing)} onHistory={() => setPast((v) => !v)} onVersion={() => setVersionForm({})} onDocuments={() => go('/')} onDocDetails={() => void open('docDetails')} onTimes={() => void open('times')} onTabs={() => setPopup({ kind: 'tabs', x: 0, y: 0 })} />

        <div className={`ss-main-col ${viewing ? 'viewing' : ''}`}>
          {drawing ? (
            <DrawingSpace
              key={state.activeTabId}
              drawing={drawing}
              toolbar={history}
              readOnly={Boolean(viewing)}
              width={leftWidth}
              collapsed={leftClosed}
              onWidth={setLeftWidth}
              onCollapse={() => setLeftClosed((v) => !v)}
              perform={inDrawing}
              onState={setState}
              onError={fail}
              onInfo={(text) => notify(text, false, 8000)}
              before={pastPanel}
            >
              {banner}
              {bubble}
              {utility && OF_DOCUMENT.includes(utility) ? utilityPanel(utility) : null}
            </DrawingSpace>
          ) : place === 'variable-studio' ? (
            <PlainToolbar {...history} name="Variable Studio" />
          ) : inSketch || waiting ? (
            <SketchToolbar
              {...history}
              ready={inSketch && !moving}
              tool={tool}
              construction={construction}
              constraint={constraint}
              onTool={(t) => {
                chooseTool(t);
              }}
              onConstruction={toggleConstruction}
              onExtrude={() => void open('extrude')}
              onRevolve={() => void open('revolve')}
              onInsert={(kind) => chooseFile(kind)}
              onConstraint={(c) => chooseConstraint(c)}
            />
          ) : assembly ? (
            <AssemblyToolbar
              {...history}
              active={session?.kind ?? utility}
              joint={session?.kind === 'joint' ? String(session.values.type) : null}
              onOpen={(k) => void open(k)}
              onJoint={(type) => void open('joint', undefined, { type })}
              onRigidGroup={() => void perform('rigidGroup')}
              onGround={() => void perform('ground')}
            />
          ) : (
            <FeatureToolbar {...history} active={session?.kind ?? null} onOpen={(k) => void open(k)} />
          )}

          <div className={`ss-stage ${drawing ? 'behind' : ''}`}>
            {place === 'variable-studio' ? (
              <VariableStudio
                key={state.activeTabId}
                name={state.tabs.find((t) => t.id === state.activeTabId)!.name}
                params={state.params}
                onChange={(c) =>
                  api.manageParameter(c).then(
                    (r) => setState(r.state),
                    (e) => {
                      fail(e);
                      throw e;
                    }
                  )
                }
              />
            ) : null}
            {drawing ? null : pastPanel}
            {assembly ? (
              <AssemblyPanel
                width={leftWidth}
                collapsed={leftClosed}
                assembly={assembly}
                bodies={partRows}
                tabs={state.tabs}
                hiddenPlanes={state.hiddenPlanes}
                isolated={state.isolated}
                selection={session ? [] : selection}
                active={activeRow}
                related={related.bodies}
                renaming={renaming}
                onRenaming={setRenaming}
                onWidthChange={setLeftWidth}
                onToggleCollapse={() => setLeftClosed((v) => !v)}
                onInsert={() => void open('insertParts')}
                onSelect={(items) => {
                  if (session) return;
                  const on = items.every((s) => selection.some((x) => same(x, s)));
                  setSelection([...selection.filter((s) => !items.some((x) => same(x, s))), ...(on ? [] : items)]);
                }}
                onHover={setListHover}
                onShow={act.show}
                onLeaveIsolate={() => act.isolate(null)}
                onEditJoint={editJoint}
                onRenameInstance={(o, name) => run('component.rename', { component: o.component, name }).catch(fail)}
                onRenameJoint={(j, name) => run('joint.edit', { joint: j.id, name }).catch(fail)}
                onInstanceMenu={onInstanceMenu}
                onJointMenu={(j, x, y) => {
                  setSelection([jointItem(j)]);
                  openMenu(x, y, jointMenu(j, act));
                }}
                onLinkMenu={(l, x, y) => openMenu(x, y, [{ label: 'Delete', danger: true, onClick: () => void run('joint.delete', { link: l.index }).catch(fail) }])}
              />
            ) : (
            <LeftPanel
              tab={state.tabs.find((t) => t.id === state.activeTabId)!.key}
              width={leftWidth}
              collapsed={leftClosed}
              onWidthChange={setLeftWidth}
              onToggleCollapse={() => setLeftClosed((v) => !v)}
              timeline={state.timeline}
              bodies={partRows}
              coming={shown.coming}
              folders={state.folders}
              isolated={state.isolated}
              renaming={renaming}
              busy={Boolean(session) || inSketch || Boolean(waiting)}
              onRenaming={setRenaming}
              onSelectMany={(items) => {
                if (!session && !inSketch && !waiting) setSelection(items);
              }}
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
              onLeaveIsolate={() => act.isolate(null)}
              onRenameFeature={(t, name) => run('timeline.rename', { feature: t.id, name }).catch(fail)}
              onRenameBody={(name, next) => run('body.rename', { body: name, name: next }).catch(fail)}
              composites={state.composites}
              configs={state.configs}
              onConfig={(row) => void run('config.activate', { row }).catch(fail)}
              onConfigs={() => void open('configurations')}
              onSelectAll={(items) => {
                if (inSketch || waiting) return;
                const have = session ? session.sels[session.focus ?? ''] ?? [] : selection;
                const missing = items.filter((s) => !have.some((x) => same(x, s)));
                if (session) (missing.length ? missing : items).forEach(feature.pick);
                else setSelection(missing.length ? [...selection, ...missing] : selection.filter((s) => !items.some((x) => same(x, s))));
              }}
              onShowBodies={(names, visible) => act.show({ bodies: names }, visible)}
              onEditComposite={act.editComposite}
              onRenameComposite={(id, name) => meta({ composite: { id, name } })}
              onCompositeMenu={(c, names, x, y) => openMenu(x, y, compositeMenu(c, names, state, act))}
              onRenameFolder={(group, name) => run('timeline.rename_group', { group, name }).catch(fail)}
              onRollTo={act.rollTo}
              onRollToEnd={() => act.rollTo('end')}
              onMove={(features, after, group) => void run('timeline.move_many', { features, after, ...(group != null ? { group } : {}), allow_errors: true }).catch(fail)}
              onAddFolder={() => {
                const ids = selection.flatMap((s) => (s.kind === 'plane' ? state.timeline.find((t) => isPlane(t) && t.name === s.id)?.id : s.kind === 'feature' || s.kind === 'sketch' ? s.feature : undefined) ?? []);
                if (ids.length) act.toFolder(ids);
                else notify('Select the features that go into the folder first.');
              }}
              onTimes={() => void open('times')}
              onFeatureMenu={onFeatureMenu}
              onPlaneMenu={(item, x, y) => (under(item), openMenu(x, y, planeMenu(item, state, act)))}
              onBodyMenu={(name, x, y) => openMenu(x, y, bodyMenu([...new Set(under(bodyItem(name)).flatMap((s) => (s.kind === 'body' ? s.body! : [])))], state, act))}
              onFolderMenu={(f, x, y) => openMenu(x, y, folderMenu(f, state, act))}
            />
            )}

            <div className="ss-canvas">
              {drawing ? null : banner}
              <Viewport
                handle={view}
                rig={rig}
                sketch={sketch}
                bodies={bodiesDrawn.current}
                ghosts={shown.ghosts}
                wires={drawn}
                isocurves={feature.preview?.iso}
                pickBodies={bodiesPicked.current}
                timeline={state.timeline}
                planes={planes}
                hiddenPlanes={state.hiddenPlanes}
                sketches={state.sketches}
                images={pictures}
                shownSketches={drawnSketches}
                activeSketch={inSketch && !moving ? state.activeSketchDetail : null}
                theme={theme}
                look={look}
                cut={cut}
                selection={marks}
                listHover={listHover}
                inDialog={Boolean(session)}
                accept={accept}
                arrow={feature.build?.arrow ?? sectionArrow}
                callout={feature.build?.callout ?? null}
                showConstraints={showConstraints}
                showExpressions={showExpressions}
                listedSigns={listedSigns}
                loose={ends ? { ends, at: endAt } : null}
                onPick={onPick}
                onPickMany={onPickMany}
                onEmpty={() => {
                  if (!session && !waiting && !moving && utility !== 'sectionView') setSelection([]);
                }}
                onContextMenu={onCanvasMenu}
                onFlip={() => {
                  if (!session) {
                    setSection((s) => ({ ...s, planes: s.planes.map((x, i) => (i === s.at ? { ...x, flip: !x.flip } : x)) }));
                    return;
                  }
                  const f = feature.build?.flip;
                  if (f) feature.setValue(f, !session?.values[f]);
                }}
                onArrowDrag={onArrowDrag}
                onDragBody={assembly && !session && !viewing && utility !== 'sectionView' ? onDragBody : null}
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
                look={look}
                faceSketch={prefs.faceSketch}
                sectionEnabled={section.on}
                onView={(q) => view.current?.view(q)}
                onStandardView={(v) => view.current?.standard(v)}
                onFit={() => view.current?.fit()}
                onZoomWindow={() => view.current?.zoomWindow()}
                onTogglePerspective={() => setPerspective((v) => !v)}
                onToggleFaceSketch={() => setSettings({ faceSketch: !settings().faceSketch })}
                onLook={(change) => setLook((l) => ({ ...l, ...change }))}
                onToggleSection={() => {
                  if (!section.on) return void open('sectionView');
                  setSection(NO_SECTION);
                  setUtility((u) => (u === 'sectionView' ? null : u));
                }}
                onOpenMenu={openMenu}
              />

              {session ? <FeatureDialog f={feature} note={alsoOpen} /> : null}
              {lettering ? (
                <TextDialog key={lettering.link ?? 'new'} start={lettering} onAccept={(v) => sketch.writeText(v)} onCancel={() => sketch.cancelText()} />
              ) : inSketch || waiting ? (
                <SketchDialog
                  note={alsoOpen}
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
                    void sketch.remove(ids);
                  }}
                  onClose={() => setInspector(null)}
                />
              ) : null}
              {utility === 'measure' ? (
                <MeasurePanel state={state} selection={selection} onSelection={setSelection} onClose={() => setUtility(null)} />
              ) : utility === 'massProps' ? (
                <MassPanel state={state} selection={selection} onSelection={setSelection} onClose={() => setUtility(null)} onMaterial={act.material} />
              ) : utility === 'sectionView' ? (
                <SectionPanel
                  state={state}
                  section={section}
                  onSection={setSection}
                  onClose={() => {
                    setUtility(null);
                    if (!section.planes.length) setSection(NO_SECTION);
                  }}
                  onCancel={() => {
                    setUtility(null);
                    setSection(NO_SECTION);
                  }}
                />
              ) : utility === 'material' ? (
                <MaterialPanel
                  key={subject.bodies.join()}
                  names={subject.bodies}
                  onError={fail}
                  onEdit={(material, m) => void run('material.edit', { material, name: m.name, density_g_cm3: m.density }).catch(fail)}
                  onDone={(material) => {
                    setUtility(null);
                    void run('material.assign', { bodies: subject.bodies, material }).then(() => notify(`${subject.bodies.join(', ')}: ${material}`)).catch(fail);
                  }}
                  onClose={() => setUtility(null)}
                />
              ) : utility === 'insertParts' ? (
                <InsertParts
                  state={state}
                  onError={fail}
                  onClose={() => setUtility(null)}
                  onInsert={async (studio, configuration, parts) => {
                    const first = !state.bodies.length;
                    setState((await api.insertInstance({ studio, configuration, parts })).state);
                    // Drawn before the view turns to it.
                    if (first) setTimeout(() => view.current?.fit(), 60);
                  }}
                />
              ) : utility && RELATIONS.includes(utility) ? (
                <Relation key={utility} kind={utility} state={state} run={run} onError={fail} onClose={() => setUtility(null)} />
              ) : utility === 'jointValues' && assembly && pickedJoints()[0] ? (
                <JointValues
                  key={pickedJoints()[0].id}
                  joint={pickedJoints()[0]}
                  onPreview={(params) => previewMove('joint.drive', params)}
                  onCommit={(params) => void commitMove('joint.drive', params)}
                  onClose={() => setUtility(null)}
                />
              ) : utility === 'bom' ? (
                <BillOfMaterials state={state} onError={fail} onClose={() => setUtility(null)} />
              ) : utility === 'interference' ? (
                <Interference state={state} onError={fail} onClose={() => setUtility(null)} onShow={(names) => setSelection(names.map(bodyItem))} />
              ) : utility === 'cutList' ? (
                <CutList state={state} onShow={(names) => setSelection(names.map(bodyItem))} onClose={() => setUtility(null)} />
              ) : utility === 'times' ? (
                <TimesPanel timeline={state.timeline} revision={version} onSelect={(t) => setSelection([rowItem(t)])} onClose={() => setUtility(null)} />
              ) : utility === 'dependencies' && subject.feature != null ? (
                <Dependencies timeline={state.timeline} id={subject.feature} onSelect={(t) => setSelection([rowItem(t)])} onShow={(t) => act.dependencies(t)} onClose={() => setUtility(null)} />
              ) : utility && !drawing ? (
                utilityPanel(utility)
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
              ) : drawing ? null : (
                bubble
              )}
              {others ? (
                <SelectOther
                  items={others}
                  onHover={setListHover}
                  onPick={(s) => {
                    setOthers(null);
                    setListHover(null);
                    if (!inSketch || !sketch.takeOther(s)) onPick(s);
                  }}
                  onClose={() => {
                    setOthers(null);
                    setListHover(null);
                  }}
                />
              ) : null}
              {readout && !CORNER.includes(utility!) ? <div className="ss-readout">{readout}</div> : null}
              {CORNER.includes(utility!) ? null : <RightRail active={section.on && utility == null ? 'sectionView' : utility} onOpen={(k) => void open(k)} />}
            </div>
          </div>

          <BottomBar
            tabs={state.tabs}
            activeTabId={state.activeTabId}
            onSelectTab={toTab}
            onAddTab={addTab}
            onTabProperties={(id) => void toTab(id).then(() => setDescribing(''))}
            onExportTab={(id) => void toTab(id).then(() => setExporting([]))}
            onRenameTab={(id, name) => void api.renameTab(id, name).then((r) => setState(r.state)).catch(fail)}
            onCloseTab={(id) => {
              resetDialogs();
              api.closeTab(id).then((r) => setState(r.state)).catch(fail);
            }}
            onDuplicateTab={(id) => {
              resetDialogs();
              api.duplicateTab(id).then((r) => setState(r.state)).catch(fail);
            }}
            onImport={() => importTab()}
            onMaterials={() => act.material([])}
            onDraw={(key) => setDrawingOf({ key })}
            onOpenMenu={openMenu}
          />
        </div>
      </div>

      {menu ? <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} /> : null}
      {drawingOf ? (
        <CreateDrawing
          state={state}
          from={drawingOf.key}
          part={drawingOf.part}
          onState={setState}
          onError={fail}
          onClose={() => setDrawingOf(null)}
          onDone={(s) => {
            setDrawingOf(null);
            resetDialogs();
            setState(s);
          }}
        />
      ) : null}
      {exporting && drawing ? (
        <ExportDrawing name={state.tabs.find((t) => t.id === state.activeTabId)!.name} drawing={drawing} onDone={notify} onError={fail} onClose={() => setExporting(null)} />
      ) : exporting ? <ExportDialog state={state} parts={exporting} onDone={notify} onError={fail} onClose={() => setExporting(null)} /> : null}
      {describing != null ? (
        <Properties
          key={describing}
          part={describing || null}
          name={describing || (state.tabs.find((t) => t.id === state.activeTabId)?.name ?? '')}
          props={state.props[describing] ?? {}}
          onClose={() => setDescribing(null)}
          onSave={async ({ name, props, material, mass }) => {
            try {
              if (!describing) {
                const tab = state.tabs.find((t) => t.id === state.activeTabId)!;
                if (tab.name !== name) setState((await api.renameTab(tab.id, name)).state);
                return void setState((await api.updateMeta({ setProps: { name: '', props } })).state);
              }
              // One name for each part, so what is stored under it cannot get mixed up.
              const body = name !== describing && state.bodies.some((b) => b.name === name) ? describing : name;
              if (body !== describing) await run('body.rename', { body: describing, name: body });
              if (material) await run('material.assign', { bodies: [body], material });
              if (mass !== undefined) await run('body.mass', { body, mass });
              setState((await api.updateMeta({ setProps: { name: body, props } })).state);
              if (body !== name) throw new Error(`There is already a part called ${name}.`);
              setDescribing((d) => (d == null ? d : body));
            } catch (e) {
              fail(e);
              throw e;
            }
          }}
        />
      ) : null}
      {versionForm ? (
        <VersionDialog
          {...versionForm}
          onError={fail}
          onClose={() => setVersionForm(null)}
          onDone={(name, made) => {
            setVersionForm(null);
            if (made) notify(`Created version “${name}”.`);
          }}
        />
      ) : null}
      {searching ? (
        <SearchPalette
          onClose={() => setSearching(false)}
          place={drawing ? 'Drawing' : inSketch ? 'Sketch' : assembly ? 'Assembly' : 'Part Studio'}
          onAction={(id) => void perform(id)}
        />
      ) : null}
      {sharing ? <Share id={docId()!} onError={fail} onNotice={notify} onClose={() => setSharing(false)} /> : null}
      {making ? <NewDocument onMade={(id) => go(`/d/${id}`)} onError={fail} onClose={() => setMaking(false)} /> : null}
      {popup?.kind === 'settings' ? (
        <Settings
          tab={popup.tab}
          bar={drawing ? 'drawing' : inSketch ? 'sketch' : assembly ? 'assembly' : 'part'}
          onError={fail}
          onNotice={notify}
          onClose={() => setPopup(null)}
        />
      ) : null}
      {popup?.kind === 'tabs' ? (
        <TabList
          tabs={state.tabs}
          activeId={state.activeTabId}
          onOpen={(id) => {
            resetDialogs();
            api.switchTab(id).then((r) => setState(r.state)).catch(fail);
          }}
          onClose={() => setPopup(null)}
        />
      ) : null}
      {popup?.kind === 'tools' ? <ShortcutBar x={popup.x} y={popup.y} tools={quickTools} onClose={() => setPopup(null)} /> : null}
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

