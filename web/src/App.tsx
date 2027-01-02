import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { docId, downloadDoc, go } from './library';
import { useElsewhere } from './account/Presence';
import { names, persons, type Present } from './present';
import { useSession } from './session';
import { api, connectWebSocket, joinSketch, onServer, sayOpen, sayPatience, shapeOfImage, stopWaiting } from './api';
import { TopBar } from './components/TopBar';
import { LeftRail } from './components/LeftRail';
import { VariableStudio } from './components/VariableStudio';
import { DrawingSpace } from './drawing/DrawingSpace';
import type { VersionForm } from './components/HistoryPanel';
import { RightRail } from './components/RightRail';
import { AssemblyToolbar, FeatureToolbar, PlainToolbar, SketchToolbar } from './components/Toolbar';
import type { ConstraintTool } from './toolbars';
import { AssemblyPanel, jointItem } from './components/AssemblyPanel';
import { JOINT_TYPES, jointType } from './features/joints';
import { LeftPanel } from './components/LeftPanel';
import { isPlane, isSketch, isUsed, rowItem } from './app/rows';
import { BottomBar } from './components/BottomBar';
import { barAt, catchUp, changing, followAll, followers } from './features/follow';
import { engineAt, useWorking, working } from './work';
import { DocDetails } from './components/DocDetails';
import { Modal } from './components/Modal';
import { NO_SECTION, type Section } from './components/Analysis';
import type { SettingsTab } from './components/Settings';
import { SelectOther } from './components/Popups';
import { keyOf, tipOf, toolId } from './keys';
import { useKeys } from './ownkeys';
import { bodyMenu, compositeMenu, canvasMenu, featureMenu, folderMenu, planeMenu, instanceMenu, jointMenu } from './menus';
import { FEATURES, planeFrame, planeRef } from './features/defs';
import { FeatureDialog } from './features/FeatureDialog';
import { TextDialog } from './features/TextDialog';
import { SketchDialog } from './features/SketchDialog';
import { ConstraintManager, ProfileInspector } from './features/SketchInspect';
import { nextName } from './features/dialog';
import { useFeature, wrongNumber } from './features/useFeature';
import { DEFAULTS, setSettings, settings, useSettings } from './settings';
import { applyTheme } from './themes';
import type { AppState, BodySnapshot, DialogKind, FeatureUi, Frame, InstanceItem, JointItem, MenuEntry, SelectionItem, SketchTool, TimelineItem, Look } from './types';
import { bodyItem, noteSteps } from './viewer/bodyModel';
import { ViewCube } from './viewer/ViewCube';
import { Viewport, type ViewportHandle } from './viewer/Viewport';
import { CameraRig } from './viewer/rig';
import { SketchTools, brings } from './viewer/SketchTools';
import { Basis, DEFAULT_FRAMES, isDrawn, setLength, sketchFrame } from './viewer/sketchGeom';
import type { SceneTheme } from './viewer/scene';
import { readable } from './wording';
import { CORNER, EMPTY, OF_DOCUMENT, READ_ONLY, UTILITY, mergeState, same, versionOf } from './app/state';
import type { AppParts } from './app/parts';
import { Panels } from './app/Panels';
import { Windows } from './app/Windows';
import { banners } from './app/banners';
import { useCommands } from './app/useCommands';
import { usePicking } from './app/usePicking';
import { useShown } from './app/useShown';
import { pictureOf } from './picture';
import { featuresWith, sizesIn } from './features/configure';
import { Appearances, AppearanceDialog, keepLook, painted, type Coloring } from './side/Appearances';
import { ConfigTable, ConfigureDialog, toggleSize } from './side/ConfigTable';
import { VariableTable } from './side/VariableTable';
import { SIDES, type SideKind } from './side/SideDock';

/** Does what a click that had to wait was meant to do, on what it began on. */
let clicked: EventTarget | null = null;
const again = (e: MouseEvent) => {
  if (e.type === 'pointerdown') clicked = e.target;
  const now = e.type === 'dblclick' ? new MouseEvent(e.type, e) : new PointerEvent(e.type, e);
  (e.type === 'dblclick' ? e.target : clicked)?.dispatchEvent(now);
};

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
  const [side, setSide] = useState<SideKind | null>(null);
  const [configuring, setConfiguring] = useState<{ feature: number | null } | null>(null);
  const [coloring, setColoring] = useState<Coloring | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  /** Something takes very long: where, for whether to go on with it. */
  const [late, setLate] = useState<number | null>(null);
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

  const workingOn = useWorking();
  /** With the feature list closed there is no row to show it on. */
  const updating = leftClosed ? state.timeline.find((t) => t.id === workingOn)?.name ?? null : null;

  // "Restore" undoes the last step, so the offer ends with the next change to the model.
  const version = versionOf(state);
  useEffect(() => setNotice((n) => (n?.at && n.at !== version ? null : n)), [version]);

  const run = useCallback(
    async (command: string, params: Record<string, unknown> = {}, gesture?: string) => {
      const at = command === 'sketch.finish' ? (latest.current.timeline.find((t) => t.id === latest.current.activeSketch)?.pos ?? Infinity) : /^(timeline\.(delete|suppress|move_many)|config\.activate)$/.test(command) ? 0 : command === 'timeline.roll_to' ? barAt(latest.current.timeline) : Infinity;
      // What follows a change is undone along with it.
      if (Number.isFinite(at)) gesture ??= `${command}-${Date.now()}`;
      const go = async () => {
        const on = command === 'sketch.finish' ? latest.current.activeSketch : command === 'timeline.suppress' && !params.suppressed ? (params.features as number[] | undefined)?.[0] ?? null : null;
        const r = await working(on, () => api.execute(command, params, undefined, gesture, command === 'sketch.finish' ? followers(latest.current.timeline) : undefined));
        setState(r.state);
        const follows = Number.isFinite(at) && !r.result?.unchanged && (command !== 'timeline.roll_to' || r.result?.behind);
        return follows ? { ...r, state: await followAll(r.state, at, gesture!, setState, fail) } : r;
      };
      return Number.isFinite(at) ? changing(go) : go();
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

  /** Keys pressed while the server is still opening something wait their turn, so nobody has to type slower on a slow link. Clicks after them wait too. */
  const held = useRef<Array<KeyboardEvent | MouseEvent> | null>(null);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  const holdKeys = useCallback(async <T,>(job: () => Promise<T>): Promise<T> => {
    if (held.current) return job();
    const queue: Array<KeyboardEvent | MouseEvent> = [];
    held.current = queue;
    try {
      return await job();
    } finally {
      const next = async () => {
        await sketchRef.current?.idle().catch(() => {});
        const e = queue.shift();
        if (!e) {
          held.current = null;
          return;
        }
        if (e instanceof KeyboardEvent) keys.current(e);
        else again(e);
        // What a key did has to be drawn before a click can follow.
        setTimeout(next, e instanceof KeyboardEvent && !(queue[0] instanceof KeyboardEvent) ? 30 : 0);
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
      used: () => isUsed(latest.current),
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
      else for (const s of selection) sketch.bring(s, t);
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
      if (m.type === 'late') setLate(m.desk ?? null);
      if (m.type === 'building') engineAt(m.feature ?? null);
      if (m.type === 'bye') setClosed({ title: 'This document was closed', text: m.text ?? '', retry: false });
    });
    const close = connectWebSocket(setState, (on) => (setOnline(on), setLate(null), engineAt(null)));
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
      void pictureOf(picture, 0.85).then((b) => b && api.setPicture(b)).catch(() => {});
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
      view.current?.normalTo(undefined, true);
    } else if (unturned.current) {
      rig.animateTo(unturned.current);
      unturned.current = null;
    }
  }, [state.activeSketch, prefs.faceSketch, rig]);

  /** Another click while the sketch is being made is none for a second one. */
  const starting = useRef(false);
  const createSketch = useCallback(
    async (on: SelectionItem) => {
      if (starting.current) return;
      starting.current = true;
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
      } finally {
        starting.current = false;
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
    // Undo may have taken the sketch away meanwhile.
    if (latest.current.activeSketch == null) return latest.current;
    return run('sketch.finish').then(
      (r) => r.state,
      // A second click on the check mark.
      (e) => (/no sketch is being edited/.test(String(e)) ? latest.current : Promise.reject(e))
    );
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
  useEffect(() => sayPatience(prefs.patience === DEFAULTS.patience ? null : prefs.patience), [prefs.patience]);
  useEffect(() => sayOpen(openName == null ? null : { kind: openKind, id: openId, name: openName }), [openName, openId, openKind]);
  useEffect(() => {
    if (state.late && !session && openId == null) void catchUp(latest.current, setState, fail).catch(() => {});
  }, [state.late, state.activeTabId, Boolean(session), openId, version]);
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
    setConfiguring(null);
    setColoring(null);
    setLit(null);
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
      setConfiguring(null);
      setColoring(null);
      if (SIDES.includes(kind)) {
        setLit(null);
        setSide((s) => (s === kind ? null : (kind as SideKind)));
        return;
      }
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
      if (session && wrongNumber()) return;
      const selection = chosen ?? selected.current;
      let from = state;
      setUtility(null);
      try {
        if (session) {
          if (feature.build && !feature.error) from = (await feature.accept()) ?? from;
          else feature.close();
        }
        if (kind === 'sketch') {
          if (inSketch) return;
          if (watched) return oneSketch();
          const on = session ? undefined : selection.find((s) => s.kind === 'plane' || (s.kind === 'face' && s.surfaceType === 'plane'));
          if (on) await createSketch(on);
          else {
            setSelection([]);
            setWaiting(nextName(from.timeline, 'Sketch'));
          }
          return;
        }
        setWaiting(null);
        let picked = session ? [] : selection;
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

  /** Accepts what is open, or drops what cannot be: something else is about to take the clicks. */
  const settleOpen = async () => {
    setUtility(null);
    setWaiting(null);
    setConfiguring(null);
    setColoring(null);
    if (session) {
      if (feature.build && !feature.error) await feature.accept();
      else feature.close();
    } else if (inSketch) await holdKeys(finishSketch);
    setSelection([]);
  };
  const configure = async (on: boolean) => {
    if (!on) {
      setConfiguring(null);
      return setSelection([]);
    }
    await settleOpen().then(() => setConfiguring({ feature: null }), fail);
  };
  const startColoring = async (c: Coloring) => {
    if (latest.current.doc.viewing) return notify(READ_ONLY, true);
    setSide('appearances');
    await settleOpen().then(() => setColoring(c), fail);
  };
  const keepColoring = () => {
    if (!coloring || coloring.done) return;
    const sent = { ...coloring, done: true };
    // It stays on the parts until the answer is here.
    setColoring(sent);
    void keepLook(sent)
      .then((s) => s && setState(s), fail)
      .finally(() => setColoring((c) => (c === sent ? null : c)));
  };
  const paint = useMemo(() => (coloring ? painted(coloring) : null), [coloring]);

  const edit = useCallback(
    async (t: TimelineItem) => {
      if (latest.current.doc.viewing) return notify(READ_ONLY, true);
      if (watched && isSketch(t)) return t.id === watched.id ? join() : oneSketch();
      try {
        if (session) feature.close();
        setWaiting(null);
        setUtility(null);
        setConfiguring(null);
        setColoring(null);
        if (inSketch) await finishSketch();
        setSelection([]);
        await holdKeys(async () => {
          if (isSketch(t)) await working(t.id, () => run('sketch.edit', { sketch: t.id }));
          else await working(t.id, () => feature.edit(t));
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

  const openMenu = (x: number, y: number, entries: MenuEntry[]) => setMenu({ x, y, entries });

  /* ------------------------------------------------------------ selecting */

  const app: AppParts = {
    feature, assembly, chooseFile, chooseTool, coloring, commitMove, configuring, constraint, createSketch, describing, drawers, drawing, drawingOf, edit, editJoint,
    exporting, fail, final, finishSketch, finished, held, holdKeys, inDrawing, inSketch, inspector, instanceOf, isMe, join, keepColoring, keys, lit, making, menu, meta,
    moved, moving, notice, notify, open, openMenu, opening, others, past, pickedInstances, pickedJoints, place, popup, previewMove, resetDialogs,
    rig, run, searching, section, sectionWas, selected, selection, session, setColoring, setConfiguring, setConstraint, setConstruction, setDescribing, setDrawingOf, setEndAt,
    setExporting, setFinal, setFinished, setInspector, setLeftClosed, setLook, setMaking, setMenu, setNotice, setOthers, setPast, setPerspective,
    setPopup, setRenaming, setSearching, setSection, setSelection, setSharing, setSide, setShowConstraints, setShowExpressions, setState, setSubject, setTool,
    setUtility, setVersionForm, setWaiting, sharing, sketch, state, subject, theme, tool, updating, utility, version, versionForm, view, viewing, waiting,
    side, startColoring, watched, who,
  };
  const picking = usePicking(app);
  const { chooseConstraint, openSettings, toTab, leave, addTab, importTab, accept, duplicate, trash, onRow, onPick, onPickMany } = picking;

  const commands = useCommands(app, picking);
  const { act, perform, toggleConstruction } = commands;

  /* ------------------------------------------------------------ what is shown */

  const {
    ends, partRows, related, shown, underdefined, lost, bodiesDrawn, drawn, bodiesPicked, planes, pictures, drawnSketches, cut, marks, sectionArrow,
    onArrowDrag, readout,
  } = useShown(app);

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
    if (!session && !waiting && !moving && !coloring && !configuring && utility !== 'sectionView') setSelection([item]);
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
    const hit = !session && !coloring && instanceOf(item?.body);
    if (hit) return onInstanceMenu(hit, x, y);
    if (session || waiting || moving || coloring || configuring) {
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

  /** The feature whose sizes are on offer, and its dimensions in the view when it is a sketch. */
  const offered = configuring?.feature != null ? state.timeline.find((t) => t.id === configuring.feature) ?? null : null;
  const choice = useMemo(() => {
    const detail = offered && isSketch(offered) ? state.sketches.find((s) => Number(s.id) === offered.id)?.detail : null;
    if (!detail) return null;
    const sizes = sizesIn(offered!, state);
    return {
      detail,
      on: sizes.flatMap((s) => (s.dim && state.configs.columns.some((c) => c.param === s.param) ? [s.dim] : [])),
      onChoose: (id: string) => {
        const size = sizes.find((s) => s.dim === id);
        if (size) void toggleSize(size, offered!, state, setState, fail);
      },
    };
  }, [offered, state]);
  const named = useMemo(() => (/^#\S/.test(filter.trim()) ? featuresWith(filter.trim().slice(1), state) : null), [filter, state]);

  const showEnd = (i: number) => {
    const end = ends?.[i];
    setEndAt(i);
    if (end && sketch.basis) rig.animateTo({ target: sketch.basis.to3(end.at) });
  };
  const history = {
    canUndo: state.doc.canUndo,
    canRedo: state.doc.canRedo,
    onUndo: () => void sketch.back(() => run('edit.undo')).catch(fail),
    onRedo: () => void sketch.back(() => run('edit.redo')).catch(fail),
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
  const { pastPanel, banner, bubble } = banners(app, toTab);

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
      {late != null ? (
        <Modal title="This is taking longer than expected" action="Keep waiting" cancel="Stop" onAction={() => setLate(null)} onStop={() => (stopWaiting(late), setLate(null))} onClose={() => setLate(null)}>
          <p>You can keep waiting, or stop it. If you stop it, your last change is discarded.</p>
        </Modal>
      ) : null}
      <TopBar
        docName={state.doc.name}
        viewing={viewing?.name ?? null}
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
              {utility && OF_DOCUMENT.includes(utility) ? <DocDetails state={state} onClose={() => setUtility(null)} /> : null}
            </DrawingSpace>
          ) : configuring ? (
            <div className="ss-configure-bar" role="status">
              Select parameters to configure
              <button type="button" onClick={() => void configure(false)}>
                Done
              </button>
            </div>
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
              onAutoConstrain={() => void perform('autoConstrain')}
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
                units={state.doc.units}
                off={Boolean(viewing)}
                openMenu={openMenu}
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
              filter={filter}
              named={named}
              onFilter={setFilter}
              onSelectMany={(items) => {
                if (configuring || coloring) return void (items.length && onPick(items[items.length - 1]));
                if (!session && !inSketch && !waiting) setSelection(items);
              }}
              hiddenPlanes={state.hiddenPlanes}
              selection={session ? [] : selection}
              active={activeRow}
              related={related}
              underdefined={underdefined}
              lost={lost}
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
                if (inSketch || waiting || configuring || coloring) return;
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
                painted={paint}
                choice={choice}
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
                  if (!session && !waiting && !moving && !coloring && !configuring && utility !== 'sectionView') setSelection([]);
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
                onDragBody={assembly && !session && !coloring && !viewing && utility !== 'sectionView' ? onDragBody : null}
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
                    // What is half drawn goes with the sketch.
                    sketch.reset();
                    setTool('select');
                    setMoving(false);
                    setSelection([]);
                    const name = sketchItem?.name ?? 'Sketch';
                    const id = state.activeSketch;
                    const drawn = (state.activeSketchDetail?.curves || []).some(isDrawn);
                    sketch
                      .idle()
                      .then(() => run('sketch.cancel'))
                      .then((r) => {
                        if (!drawn || r.result.unchanged) return;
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
                      .catch((e) => (/no sketch is being edited/.test(String(e)) ? undefined : fail(e)));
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
              {coloring && !coloring.done ? <AppearanceDialog look={coloring} onLook={setColoring} onAccept={keepColoring} onCancel={() => setColoring(null)} openMenu={openMenu} /> : null}
              {offered ? <ConfigureDialog key={offered.id} state={state} feature={offered} onState={setState} onError={fail} onClose={() => (setConfiguring({ feature: null }), setSelection([]))} /> : null}
              <Panels app={app} act={act} />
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
              {CORNER.includes(utility!) ? null : <RightRail active={section.on && utility == null ? 'sectionView' : utility} side={side} onOpen={(k) => void open(k)} />}
            </div>
            {drawing || place === 'variable-studio' ? null : side === 'appearances' ? (
              <Appearances
                state={state}
                usual={theme.part}
                off={Boolean(viewing)}
                onState={setState}
                onError={fail}
                onEdit={(c) => void startColoring(c)}
                onAddFaces={assembly ? null : () => act.faceAppearance(selection.filter((s) => s.kind === 'face'))}
                onHover={setListHover}
                lit={related.bodies}
                openMenu={openMenu}
              />
            ) : side === 'configurations' ? (
              <ConfigTable state={state} off={Boolean(viewing)} configuring={Boolean(configuring)} features={!assembly} onConfigure={(on) => void configure(on)} onState={setState} onError={fail} openMenu={openMenu} />
            ) : side === 'variables' ? (
              <VariableTable state={state} off={Boolean(viewing)} onState={setState} onError={fail} openMenu={openMenu} onLit={setLit} onFilter={assembly ? null : (name) => setFilter(`#${name}`)} onTab={(id) => void toTab(id)} onNewStudio={() => addTab('variable-studio')} />
            ) : null}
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
              void leave().then(() => api.duplicateTab(id)).then((r) => setState(r.state)).catch(fail);
            }}
            onImport={() => importTab()}
            onMaterials={() => act.material([])}
            onDraw={(key) => setDrawingOf({ key })}
            onOpenMenu={openMenu}
          />
        </div>
      </div>

      <Windows app={app} perform={perform} toTab={toTab} quickTools={quickTools} />
    </div>
  );
};
