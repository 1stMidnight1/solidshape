import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, connectWebSocket } from './api';
import { Icon } from './icons';
import { TopBar } from './components/TopBar';
import { LeftRail } from './components/LeftRail';
import { RightRail } from './components/RightRail';
import { FeatureToolbar } from './components/FeatureToolbar';
import { SketchToolbar } from './components/SketchToolbar';
import { LeftPanel } from './components/LeftPanel';
import { BottomBar } from './components/BottomBar';
import { ViewCube, type CameraPreset } from './components/ViewCube';
import { Viewport3D, type ViewportHandle } from './components/Viewport3D';
import {
  ActiveFeatureDialog,
  SearchPalette,
  detectDialogKindFromFeature,
  type EditingFeatureInfo,
} from './components/FeatureDialogs';
import { ContextMenu } from './components/ContextMenu';
import { applyThemeConfig, loadThemeConfig, saveThemeConfig, type SavedThemeConfig } from './themes';
import type {
  AppState,
  BodySnapshot,
  DialogKind,
  MenuEntry,
  PlaneVisibility,
  PreviewArrow,
  PreviewOp,
  PreviewRequest,
  SelectionFilter,
  SelectionItem,
  SketchTool,
  TabItem,
  TimelineItem,
  VisualStyle,
} from './types';

const INITIAL_STATE: AppState = {
  engine: { connected: false, version: '0.75.0', backend: 'solidcraft-cli' },
  doc: {
    name: 'Untitled document',
    path: null,
    dirty: false,
    revision: 0,
    units: 'mm',
    undo: 0,
    redo: 0,
    marker: 0,
    defaultProjectsDir: '',
  },
  tabs: [{ id: 'ps-1', name: 'Part Studio 1', type: 'part-studio' }],
  activeTabId: 'ps-1',
  activeSketch: null,
  activeSketchDetail: null,
  timeline: [],
  sketches: [],
  bodies: [],
  isolatedBody: null,
  massProperties: null,
  params: [],
};

function computeSelectionDist(items: SelectionItem[]): { label: string; value: number } | null {
  if (items.length !== 2) return null;
  const [a, b] = items;
  if (!a.point || !b.point) return null;
  if (a.kind === 'face' && a.normal && a.surfaceType !== 'cylinder' && b.id === 'Origin') {
    const dx = b.point[0] - a.point[0];
    const dy = b.point[1] - a.point[1];
    const dz = b.point[2] - a.point[2];
    const n = a.normal;
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    return { label: 'Min dist', value: Math.abs((dx * n[0] + dy * n[1] + dz * n[2]) / len) };
  }
  if (b.kind === 'face' && b.normal && b.surfaceType !== 'cylinder' && a.id === 'Origin') {
    const dx = a.point[0] - b.point[0];
    const dy = a.point[1] - b.point[1];
    const dz = a.point[2] - b.point[2];
    const n = b.normal;
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    return { label: 'Min dist', value: Math.abs((dx * n[0] + dy * n[1] + dz * n[2]) / len) };
  }
  return {
    label: 'Center dist',
    value: Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1], a.point[2] - b.point[2]),
  };
}

function mapPlaneToSC(name: string): string {
  if (name === 'Front') return 'XZ';
  if (name === 'Right') return 'YZ';
  return 'XY';
}

export const App: React.FC = () => {
  const [themeConfig, setThemeConfig] = useState<SavedThemeConfig>(() => loadThemeConfig());
  const [accentHex, setAccentHex] = useState('#68b873');
  const [state, setState] = useState<AppState>(INITIAL_STATE);
  const [wsConnected, setWsConnected] = useState(false);
  const [leftWidth, setLeftWidth] = useState(200);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [planeVis, setPlaneVis] = useState<PlaneVisibility>({ Origin: true, Top: true, Front: true, Right: true });
  const [selectedItems, setSelectedItems] = useState<SelectionItem[]>([]);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const [activeDialog, setActiveDialog] = useState<DialogKind | null>(null);
  const [editingFeature, setEditingFeature] = useState<EditingFeatureInfo | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  // Live preview state (isolated preview worker)
  const [previewBodies, setPreviewBodies] = useState<BodySnapshot[] | null>(null);
  const [previewOpacity, setPreviewOpacity] = useState(1);
  const [finalPreview, setFinalPreview] = useState(false);
  const [previewOp, setPreviewOp] = useState<PreviewOp>('new');
  const [previewArrow, setPreviewArrow] = useState<PreviewArrow | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewWarning, setPreviewWarning] = useState<string | null>(null);

  // Dimension inline pill (sketch mode)
  const [dimPrompt, setDimPrompt] = useState<{ entityId: string; x: number; y: number; value: string } | null>(null);

  // Viewport settings
  const [yawDeg, setYawDeg] = useState(38);
  const [pitchDeg, setPitchDeg] = useState(28);
  const [perspective, setPerspective] = useState(false);
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('shadedEdges');
  const [orientNormalOnSketch, setOrientNormalOnSketch] = useState(true);
  const [sectionEnabled, setSectionEnabled] = useState(false);
  const [sectionAxis, setSectionAxis] = useState<'x' | 'y' | 'z'>('z');
  const [sectionOffset, setSectionOffset] = useState(10);

  // Sketch state
  const [sketchTool, setSketchTool] = useState<SketchTool>('line');
  const [sketchConstruction, setSketchConstruction] = useState(false);

  const viewportRef = useRef<ViewportHandle>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const pendingAlignSketchRef = useRef(false);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);

  useEffect(() => {
    const preset = applyThemeConfig(themeConfig);
    saveThemeConfig(themeConfig);
    setAccentHex(themeConfig.customAccent || preset.vars['--ss-accent'] || '#68b873');
  }, [themeConfig]);

  const themeKey = `${themeConfig.presetId}:${themeConfig.customAccent || ''}`;

  const showToast = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), error ? 4200 : 2400);
  }, []);

  const clearPreview = useCallback(() => {
    previewSeqRef.current++;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewBodies(null);
    setPreviewArrow(null);
    setPreviewError(null);
    setPreviewWarning(null);
  }, []);

  const handlePreviewRequest = useCallback(
    (req: PreviewRequest | null, arrow: PreviewArrow | null, op: PreviewOp) => {
      if (!req) {
        clearPreview();
        return;
      }
      setPreviewArrow(arrow);
      setPreviewOp(op);
      previewAbortRef.current?.abort();
      const ctrl = new AbortController();
      previewAbortRef.current = ctrl;
      const mySeq = ++previewSeqRef.current;

      api
        .previewFeature(req, ctrl.signal)
        .then((res) => {
          if (mySeq !== previewSeqRef.current || res.stale) return;
          if (res.ok && Array.isArray(res.bodies)) {
            setPreviewBodies(res.bodies);
            setPreviewError(null);
            setPreviewWarning(res.warning || null);
          } else {
            setPreviewBodies(null);
            setPreviewError(res.error || 'Preview unavailable');
            setPreviewWarning(null);
          }
        })
        .catch((err) => {
          if (err?.name === 'AbortError' || mySeq !== previewSeqRef.current) return;
          setPreviewError(err?.message || 'Preview error');
        });
    },
    [clearPreview]
  );

  useEffect(() => {
    api.getState().then(setState).catch((e) => showToast(e.message, true));
    return connectWebSocket(
      (next) => setState(next),
      (ok) => setWsConnected(ok)
    );
  }, [showToast]);

  useEffect(() => {
    if (pendingAlignSketchRef.current && state.activeSketch != null && state.activeSketchDetail) {
      pendingAlignSketchRef.current = false;
      if (orientNormalOnSketch) {
        viewportRef.current?.alignToSketch(state.activeSketchDetail);
      }
    }
  }, [state.activeSketch, state.activeSketchDetail, orientNormalOnSketch]);

  const runCommand = useCallback(
    async (command: string, params: Record<string, unknown> = {}, successMsg?: string) => {
      const res = await api.execute(command, params);
      setState(res.state);
      if (successMsg) showToast(successMsg);
    },
    [showToast]
  );

  const openMenu = useCallback((x: number, y: number, entries: MenuEntry[]) => {
    setMenu({ x, y, entries });
  }, []);

  const createSketchOnItem = useCallback(
    async (item: SelectionItem) => {
      const name = `Sketch ${state.sketches.length + 1}`;
      try {
        pendingAlignSketchRef.current = true;
        const planeParam = item.kind === 'face' && item.point ? { face: item.point } : mapPlaneToSC(item.id);
        await runCommand('sketch.create', { plane: planeParam, name }, `Started ${name}`);
        setSelectedItems([]);
        setEditingFeature(null);
        setActiveDialog('sketch');
        setSketchTool('line');
      } catch (e) {
        pendingAlignSketchRef.current = false;
        showToast(e instanceof Error ? e.message : String(e), true);
      }
    },
    [state.sketches.length, runCommand, showToast]
  );

  const handleOpenDialog = useCallback(
    async (kind: DialogKind) => {
      clearPreview();
      setEditingFeature(null);
      setFinalPreview(false);

      // Onshape parity: if clicking Sketch while a plane or planar face is already selected, immediately enter Sketch!
      if (kind === 'sketch' && state.activeSketch == null) {
        const face = selectedItems.find((s) => s.kind === 'face' && s.surfaceType !== 'cylinder');
        const plane = selectedItems.find((s) => s.kind === 'plane' && s.id !== 'Origin');
        if (face || plane) {
          await createSketchOnItem((face || plane)!);
          return;
        }
      }

      // Clicking Extrude/Revolve directly from active Sketch auto-finishes sketch first (Onshape parity!)
      if ((kind === 'extrude' || kind === 'revolve') && state.activeSketch != null) {
        await runCommand('sketch.finish').catch(() => {});
      }

      setActiveDialog((prev) => (prev === kind ? null : kind));
    },
    [clearPreview, state.activeSketch, selectedItems, createSketchOnItem, runCommand]
  );

  // Onshape additive toggle on plain left-click (no Ctrl/Shift required!)
  const handlePick = useCallback(
    (item: SelectionItem, _additive: boolean) => {
      // Immediate plane/face attach when Sketch dialog is open and waiting for a sketch plane!
      if (activeDialog === 'sketch' && state.activeSketch == null) {
        if ((item.kind === 'plane' && item.id !== 'Origin') || (item.kind === 'face' && item.surfaceType !== 'cylinder')) {
          void createSketchOnItem(item);
          return;
        }
      }

      // Single-target dialogs replace selection cleanly
      if (activeDialog === 'hole' || activeDialog === 'plane' || activeDialog === 'mirror') {
        setSelectedItems([item]);
        return;
      }

      // Default Onshape behavior: plain click toggles item in selection set!
      setSelectedItems((prev) => {
        const exists = prev.some((p) => p.kind === item.kind && p.id === item.id && p.body === item.body);
        if (exists) return prev.filter((p) => !(p.kind === item.kind && p.id === item.id && p.body === item.body));
        return [...prev, item];
      });
    },
    [activeDialog, state.activeSketch, createSketchOnItem]
  );

  const handleEmptyClick = useCallback(() => {
    if (!activeDialog || state.activeSketch != null) {
      setSelectedItems([]);
    }
  }, [activeDialog, state.activeSketch]);

  const handleSketchAction = useCallback(
    async (action: string, payload: Record<string, unknown>) => {
      try {
        if (action === 'line') {
          await runCommand('sketch.line', {
            points: [payload.start, payload.end],
            construction: Boolean(payload.construction),
          });
        } else if (action === 'rectCorner') {
          await runCommand('sketch.rectangle.two_point', {
            p0: payload.start,
            p1: payload.end,
            construction: Boolean(payload.construction),
          });
        } else if (action === 'rectCenter') {
          await runCommand('sketch.rectangle.center', {
            center: payload.start,
            corner: payload.end,
            construction: Boolean(payload.construction),
          });
        } else if (action === 'circle') {
          const s = payload.start as [number, number];
          const e = payload.end as [number, number];
          const r = Math.max(0.5, Math.hypot(e[0] - s[0], e[1] - s[1]));
          await runCommand('sketch.circle.center', {
            center: s,
            radius: r,
            construction: Boolean(payload.construction),
          });
        } else if (action === 'polygon') {
          const s = payload.start as [number, number];
          const e = payload.end as [number, number];
          const r = Math.max(1, Math.hypot(e[0] - s[0], e[1] - s[1]));
          await runCommand('sketch.polygon.inscribed', { center: s, radius: r, sides: 6 });
        } else if (action === 'arc3pt') {
          await runCommand('sketch.arc.three_point', {
            start: payload.start,
            through: payload.through,
            end: payload.end,
            construction: Boolean(payload.construction),
          });
        } else if (action === 'point') {
          await runCommand('sketch.point', { point: payload.point });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true);
      }
    },
    [runCommand, showToast]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);

      if ((e.altKey && e.key.toLowerCase() === 'c') || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        api.saveFile().then((r) => { setState(r.state); showToast(`Saved ${r.path}`); }).catch((err) => showToast(err.message, true));
        return;
      }
      if (e.key === 'Escape') {
        setMenu(null);
        setSearchOpen(false);
        setDimPrompt(null);
        if (state.activeSketch != null && sketchTool !== 'select') {
          setSketchTool('select');
        } else if (activeDialog) {
          clearPreview();
          setEditingFeature(null);
          setActiveDialog(null);
        } else {
          setSelectedItems([]);
        }
        return;
      }
      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) runCommand('edit.redo').catch((err) => showToast(err.message, true));
        else runCommand('edit.undo').catch((err) => showToast(err.message, true));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        runCommand('edit.redo').catch((err) => showToast(err.message, true));
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        setSelectedItems([]);
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        if (e.shiftKey) void handleOpenDialog('fillet');
        else viewportRef.current?.applyPreset('fit');
        return;
      }
      if (e.key === 'n' || e.key === 'N') {
        viewportRef.current?.applyPreset('normalTo');
        return;
      }
      if (e.shiftKey && (e.key === '&' || e.key === '7')) {
        viewportRef.current?.applyPreset('iso');
        return;
      }
      if (state.activeSketch != null) {
        const k = e.key.toLowerCase();
        if (k === 'l') setSketchTool('line');
        else if (k === 'g') setSketchTool('rectCorner');
        else if (k === 'r') setSketchTool('rectCenter');
        else if (k === 'c') setSketchTool('circle');
        else if (k === 'a') setSketchTool('arc3pt');
        else if (k === 'q') setSketchConstruction((v) => !v);
        else if (k === 'd') setSketchTool('dimension');
        else if (k === 'e' && !e.ctrlKey && !e.metaKey) void handleOpenDialog('extrude');
      } else if (e.key.toLowerCase() === 'e' && !e.ctrlKey && !e.metaKey) {
        void handleOpenDialog('extrude');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.activeSketch, sketchTool, activeDialog, runCommand, showToast, handleOpenDialog, clearPreview]);

  const handlePaletteAction = async (action: string) => {
    if (action === 'fit' || action === 'iso') {
      viewportRef.current?.applyPreset(action as CameraPreset);
    } else if (action === 'demoBox') {
      try {
        await runCommand('solid.box', { length: 40, width: 25, height: 15, body_name: `Part ${state.bodies.length + 1}` }, 'Created 40×25×15 mm test box');
        setTimeout(() => viewportRef.current?.applyPreset('fit'), 140);
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e), true);
      }
    }
  };

  const handleToggleUnits = async () => {
    const next = state.doc.units === 'mm' ? 'in' : 'mm';
    try {
      await runCommand('document.units', { units: next }, `Units set to ${next}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), true);
    }
  };

  // UNIFIED feature editing: opens the EXACT same dialog that creates the feature!
  const handleEditFeature = async (item: TimelineItem) => {
    const fid = item.id ?? item.feature ?? item.name;
    const isSketch = `${item.type || ''} ${item.command || ''} ${item.name}`.toLowerCase().includes('sketch');
    clearPreview();
    setSelectedItems([]);
    if (isSketch) {
      try {
        pendingAlignSketchRef.current = true;
        await runCommand('sketch.edit', { sketch: fid });
        setEditingFeature(null);
        setActiveDialog('sketch');
      } catch (e) {
        pendingAlignSketchRef.current = false;
        showToast(e instanceof Error ? e.message : String(e), true);
      }
      return;
    }
    try {
      const { info, position } = await api.inspectFeature(fid);
      const rawType = String(info?.type || item.type || item.command || '');
      const targetKind = detectDialogKindFromFeature(rawType, item.name) || 'extrude';
      setFinalPreview(false);
      setEditingFeature({
        id: fid,
        name: item.name,
        type: rawType,
        position,
        raw: info || {},
      });
      setActiveDialog(targetKind);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), true);
    }
  };

  const handleCanvasContextMenu = (x: number, y: number) => {
    const hasFace = selectedItems.some((s) => s.kind === 'face');
    const hasEdge = selectedItems.some((s) => s.kind === 'edge');
    openMenu(x, y, [
      ...(hasFace
        ? [
            { label: 'New sketch on selected face', onClick: () => void handleOpenDialog('sketch') },
            { label: 'Extrude selected face…', onClick: () => void handleOpenDialog('extrude') },
            { label: 'Fillet selected face…', onClick: () => void handleOpenDialog('fillet') },
            { separator: true, label: '' },
          ]
        : []),
      ...(hasEdge
        ? [
            { label: 'Fillet selected edge…', onClick: () => void handleOpenDialog('fillet') },
            { label: 'Chamfer selected edge…', onClick: () => void handleOpenDialog('chamfer') },
            { separator: true, label: '' },
          ]
        : []),
      { label: 'New sketch…', onClick: () => void handleOpenDialog('sketch') },
      { label: 'Clear selection', shortcut: 'Space', onClick: () => setSelectedItems([]) },
      { separator: true, label: '' },
      { label: 'Zoom to fit', shortcut: 'F', onClick: () => viewportRef.current?.applyPreset('fit') },
      { label: 'Isometric', shortcut: 'Shift+7', onClick: () => viewportRef.current?.applyPreset('iso') },
      { label: 'Normal to', shortcut: 'N', onClick: () => viewportRef.current?.applyPreset('normalTo') },
    ]);
  };

  const selectionFilter: SelectionFilter = useMemo(() => {
    if (activeDialog === 'sketch' && state.activeSketch == null) return 'faceOrPlane';
    if (activeDialog === 'plane' || activeDialog === 'mirror') return 'faceOrPlane';
    if (
      activeDialog === 'extrude' ||
      activeDialog === 'revolve' ||
      activeDialog === 'shell' ||
      activeDialog === 'hole' ||
      activeDialog === 'draft' ||
      activeDialog === 'moveFace' ||
      activeDialog === 'deleteFace'
    ) {
      return 'face';
    }
    return 'any';
  }, [activeDialog, state.activeSketch]);

  const selDist = useMemo(() => computeSelectionDist(selectedItems), [selectedItems]);
  const allPlanesVisible = planeVis.Top || planeVis.Front || planeVis.Right;
  const selectedBody = selectedItems.find((s) => s.kind === 'body')?.id || null;
  const owningPart = !selectedBody ? selectedItems.find((s) => s.body)?.body || null : null;
  const selectedPlane = selectedItems.find((s) => s.kind === 'plane')?.id || null;
  const showSketchToolbar = state.activeSketch != null || activeDialog === 'sketch';

  return (
    <div className="ss-app">
      <TopBar
        docName={state.doc.name}
        dirty={state.doc.dirty}
        units={state.doc.units}
        connected={wsConnected && state.engine.connected}
        engineVersion={state.engine.version}
        onRename={async (name) => {
          const { state: next } = await api.updateMeta({ displayName: name });
          setState(next);
        }}
        onOpenMenu={openMenu}
        onNew={async () => {
          clearPreview();
          const { state: next } = await api.newFile('Untitled document', state.doc.units);
          setState(next);
          setSelectedItems([]);
          setActiveDialog(null);
          setEditingFeature(null);
          showToast('New metric Part Studio created');
        }}
        onOpenSave={() => void handleOpenDialog('openSave')}
        onSaveQuick={() =>
          api.saveFile().then((r) => { setState(r.state); showToast(`Saved ${r.path}`); }).catch((e) => showToast(e.message, true))
        }
        onExport={() => void handleOpenDialog('export')}
        onDocDetails={() => void handleOpenDialog('docDetails')}
        onToggleUnits={handleToggleUnits}
        onOpenSettings={() => void handleOpenDialog('settings')}
      />

      <div className="ss-body">
        <LeftRail
          onOpenFiles={() => void handleOpenDialog('openSave')}
          onDocDetails={() => void handleOpenDialog('docDetails')}
          onOpenMassProps={() => void handleOpenDialog('massProps')}
          onToast={(m) => showToast(m)}
        />

        <div className="ss-main-col">
          {showSketchToolbar ? (
            <SketchToolbar
              tool={sketchTool}
              construction={sketchConstruction}
              canUndo={state.doc.undo > 0}
              canRedo={state.doc.redo > 0}
              onSelectTool={setSketchTool}
              onToggleConstruction={() => setSketchConstruction((v) => !v)}
              onUndo={() => runCommand('edit.undo').catch((e) => showToast(e.message, true))}
              onRedo={() => runCommand('edit.redo').catch((e) => showToast(e.message, true))}
              onQuickExtrude={async () => {
                await runCommand('sketch.finish').catch(() => {});
                clearPreview();
                setEditingFeature(null);
                setActiveDialog('extrude');
              }}
              onQuickRevolve={async () => {
                await runCommand('sketch.finish').catch(() => {});
                clearPreview();
                setEditingFeature(null);
                setActiveDialog('revolve');
              }}
              onConstraint={async (cmd, label) => {
                try {
                  await runCommand(cmd, {}, `Applied ${label}`);
                } catch (e) {
                  showToast(`${label}: ${e instanceof Error ? e.message : String(e)}`, true);
                }
              }}
              onOpenMenu={openMenu}
              onOpenSearch={() => setSearchOpen(true)}
            />
          ) : (
            <FeatureToolbar
              canUndo={state.doc.undo > 0}
              canRedo={state.doc.redo > 0}
              activeDialog={activeDialog}
              onUndo={() => runCommand('edit.undo').catch((e) => showToast(e.message, true))}
              onRedo={() => runCommand('edit.redo').catch((e) => showToast(e.message, true))}
              onOpenDialog={(k) => void handleOpenDialog(k)}
              onOpenMenu={openMenu}
              onOpenSearch={() => setSearchOpen(true)}
            />
          )}

          <div className="ss-stage">
            <LeftPanel
              width={leftWidth}
              collapsed={leftCollapsed}
              onWidthChange={setLeftWidth}
              onToggleCollapse={() => setLeftCollapsed((v) => !v)}
              timeline={state.timeline}
              marker={state.doc.marker}
              bodies={state.bodies}
              isolatedBody={state.isolatedBody}
              planeVisibility={planeVis}
              selectedBody={selectedBody}
              owningPart={owningPart}
              selectedPlane={selectedPlane}
              editingRollPos={editingFeature?.position ?? null}
              finalPreview={finalPreview}
              onTogglePlane={(p) => setPlaneVis((prev) => ({ ...prev, [p]: !prev[p] }))}
              onSelectPlane={(p) => handlePick({ kind: 'plane', id: p, label: `${p} plane` }, true)}
              onNewSketchOnPlane={async (p) => {
                await createSketchOnItem({ kind: 'plane', id: p, label: `${p} plane` });
              }}
              onSelectBody={(name) => handlePick({ kind: 'body', id: name, label: name, body: name }, true)}
              onToggleBodyVisibility={async (name) => {
                const { state: next } = await api.updateMeta({ toggleHideBody: name });
                setState(next);
              }}
              onToggleSketchVisibility={async (id) => {
                const { state: next } = await api.updateMeta({ toggleHideSketch: id });
                setState(next);
              }}
              onIsolateBody={async (name) => {
                const { state: next } = await api.updateMeta({ isolatedBody: name });
                setState(next);
              }}
              onRenameBodyCommit={async (oldName, newName) => {
                await runCommand('body.rename', { body: oldName, name: newName }, `Renamed to ${newName}`).catch((e) => showToast(e.message, true));
              }}
              onDeleteBody={async (name) => {
                await runCommand('solid.remove', { bodies: [name] }, `Deleted ${name}`).catch((e) => showToast(e.message, true));
              }}
              onOpenAppearance={() => void handleOpenDialog('appearances')}
              onSuppressFeature={async (item) => {
                await runCommand('timeline.suppress', { feature: item.id ?? item.feature ?? item.name, suppressed: !item.suppressed }).catch((e) => showToast(e.message, true));
              }}
              onDeleteFeature={async (item) => {
                await runCommand('timeline.delete', { feature: item.id ?? item.feature ?? item.name }, `Deleted ${item.name}`).catch((e) => showToast(e.message, true));
              }}
              onRenameFeatureCommit={async (item, newName) => {
                await runCommand('timeline.rename', { feature: item.id ?? item.feature ?? item.name, name: newName }).catch((e) => showToast(e.message, true));
              }}
              onRollTo={async (pos) => {
                await runCommand('timeline.roll_to', { position: pos }).catch((e) => showToast(e.message, true));
              }}
              onEditFeature={(item) => void handleEditFeature(item)}
              onExportPart={() => void handleOpenDialog('export')}
              onOpenMenu={openMenu}
              onToast={(m) => showToast(m)}
            />

            <div className="ss-viewport-wrap">
              <Viewport3D
                refHandle={viewportRef}
                bodies={state.bodies}
                previewBodies={previewBodies}
                previewOpacity={previewOpacity}
                previewOp={previewOp}
                previewArrow={previewArrow}
                sketches={state.sketches}
                activeSketch={state.activeSketch}
                activeSketchDetail={state.activeSketchDetail}
                sketchTool={sketchTool}
                sketchConstruction={sketchConstruction}
                planeVisibility={planeVis}
                visualStyle={visualStyle}
                perspective={perspective}
                sectionEnabled={sectionEnabled}
                sectionAxis={sectionAxis}
                sectionOffset={sectionOffset}
                selectedItems={selectedItems}
                selectionFilter={selectionFilter}
                themeKey={themeKey}
                onPick={handlePick}
                onClearSelection={handleEmptyClick}
                onHoverChange={setHoverLabel}
                onCanvasContextMenu={handleCanvasContextMenu}
                onSketchAction={handleSketchAction}
                onSketchDimension={(entityId, sx, sy) => setDimPrompt({ entityId, x: sx, y: sy, value: '25' })}
                onCameraChange={(y, p) => { setYawDeg(y); setPitchDeg(p); }}
              />

              <ViewCube
                yawDeg={yawDeg}
                pitchDeg={pitchDeg}
                perspective={perspective}
                visualStyle={visualStyle}
                sectionEnabled={sectionEnabled}
                orientNormalOnSketch={orientNormalOnSketch}
                showPlanes={allPlanesVisible}
                accentHex={accentHex}
                onSelectOrientation={(y, p, fit) => viewportRef.current?.setOrientation(y, p, fit)}
                onPreset={(preset) => viewportRef.current?.applyPreset(preset)}
                onOrbitDelta={(dy, dp) => viewportRef.current?.orbitDelta(dy, dp)}
                onTogglePerspective={() => setPerspective((v) => !v)}
                onSetVisualStyle={setVisualStyle}
                onToggleSection={() => {
                  setSectionEnabled((v) => !v);
                  void handleOpenDialog('sectionView');
                }}
                onToggleOrientNormal={() => setOrientNormalOnSketch((v) => !v)}
                onToggleAllPlanes={() =>
                  setPlaneVis(
                    allPlanesVisible
                      ? { Origin: false, Top: false, Front: false, Right: false }
                      : { Origin: true, Top: true, Front: true, Right: true }
                  )
                }
                onOpenMenu={openMenu}
              />

              {activeDialog ? (
                <ActiveFeatureDialog
                  kind={activeDialog}
                  state={state}
                  selectedItems={selectedItems}
                  editingFeature={editingFeature}
                  sectionAxis={sectionAxis}
                  sectionOffset={sectionOffset}
                  sectionEnabled={sectionEnabled}
                  themeConfig={themeConfig}
                  previewOpacity={previewOpacity}
                  finalPreview={finalPreview}
                  previewError={previewError}
                  previewWarning={previewWarning}
                  onPreviewOpacityChange={setPreviewOpacity}
                  onFinalPreviewChange={setFinalPreview}
                  onPreviewRequest={handlePreviewRequest}
                  onThemeChange={setThemeConfig}
                  onSectionChange={(cfg) => {
                    if (cfg.enabled != null) setSectionEnabled(cfg.enabled);
                    if (cfg.axis) setSectionAxis(cfg.axis);
                    if (cfg.offset != null) setSectionOffset(cfg.offset);
                  }}
                  onRemoveSelection={(idx) => setSelectedItems((prev) => prev.filter((_, i) => i !== idx))}
                  onClearSelection={() => setSelectedItems([])}
                  onClose={() => {
                    clearPreview();
                    setEditingFeature(null);
                    setActiveDialog(null);
                  }}
                  onRunCommand={runCommand}
                  onStateUpdate={setState}
                  onSketchCreated={() => { pendingAlignSketchRef.current = true; }}
                  onToast={showToast}
                />
              ) : null}

              {dimPrompt ? (
                <div className="ss-dim-pill" style={{ left: Math.max(8, dimPrompt.x - 180), top: Math.max(8, dimPrompt.y - 90) }}>
                  <input
                    type="text"
                    autoFocus
                    value={dimPrompt.value}
                    onChange={(e) => setDimPrompt((d) => (d ? { ...d, value: e.target.value } : null))}
                    onKeyDown={async (e) => {
                      if (e.key === 'Escape') setDimPrompt(null);
                      if (e.key === 'Enter') {
                        const dp = dimPrompt;
                        setDimPrompt(null);
                        try {
                          await runCommand('sketch.dimension', { entities: [dp.entityId], value: `${dp.value}` }, `Dimension ${dp.value} mm`);
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : String(err), true);
                        }
                      }
                    }}
                  />
                  <span style={{ fontSize: 11, color: 'var(--ss-text-muted)' }}>{state.doc.units}</span>
                </div>
              ) : null}

              <div className="ss-selection-status">
                <span>
                  {hoverLabel
                    ? hoverLabel
                    : selectedItems.length > 0
                    ? `Selected (${selectedItems.length}): ${selectedItems.map((i) => i.label).join(', ')}`
                    : 'RMB orbit · MMB/Shift+Drag pan · Wheel/Pinch zoom · Alt+C tools'}
                </span>
                {selDist != null ? (
                  <span className="ss-dist-pill">
                    {selDist.label}: {selDist.value.toFixed(3)} {state.doc.units}
                  </span>
                ) : null}
              </div>

              <div className="ss-inspect-pills">
                <button
                  type="button"
                  className={`ss-inspect-pill ${activeDialog === 'measure' ? 'active' : ''}`}
                  title="Measure"
                  onClick={() => void handleOpenDialog('measure')}
                >
                  <Icon name="measure" size={15} />
                </button>
                <button
                  type="button"
                  className={`ss-inspect-pill ${activeDialog === 'sectionView' ? 'active' : ''}`}
                  title="Section view / diagnostics"
                  onClick={() => void handleOpenDialog('sectionView')}
                >
                  <Icon name="diagnostics" size={15} />
                </button>
                <button
                  type="button"
                  className={`ss-inspect-pill ${activeDialog === 'massProps' ? 'active' : ''}`}
                  title="Mass properties"
                  onClick={() => void handleOpenDialog('massProps')}
                >
                  <Icon name="mass" size={15} />
                </button>
              </div>
            </div>

            <RightRail activeDialog={activeDialog} onOpenDialog={(k) => void handleOpenDialog(k)} />
          </div>

          <BottomBar
            tabs={state.tabs}
            activeTabId={state.activeTabId}
            onSelectTab={async (id) => {
              clearPreview();
              const { state: next } = await api.switchTab(id);
              setState(next);
              setSelectedItems([]);
              setActiveDialog(null);
            }}
            onAddTab={async (type: TabItem['type']) => {
              clearPreview();
              const { state: next } = await api.createTab(type);
              setState(next);
              setSelectedItems([]);
              setActiveDialog(null);
              showToast('Created new Part Studio tab');
            }}
            onRenameTab={async (id, name) => {
              const { state: next } = await api.renameTab(id, name);
              setState(next);
            }}
            onCloseTab={async (id) => {
              try {
                clearPreview();
                const { state: next } = await api.closeTab(id);
                setState(next);
                setSelectedItems([]);
              } catch (e) {
                showToast(e instanceof Error ? e.message : String(e), true);
              }
            }}
            onOpenMenu={openMenu}
          />
        </div>
      </div>

      {menu ? <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} /> : null}
      {searchOpen ? (
        <SearchPalette
          onClose={() => setSearchOpen(false)}
          onSelect={(kind) => void handleOpenDialog(kind)}
          onAction={handlePaletteAction}
        />
      ) : null}
      {toast ? <div className={`ss-toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div> : null}
    </div>
  );
};
