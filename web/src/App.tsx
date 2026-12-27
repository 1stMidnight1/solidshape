import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { ActiveFeatureDialog, SearchPalette, type EditingFeatureInfo } from './components/FeatureDialogs';
import { ContextMenu } from './components/ContextMenu';
import { applyThemeConfig, loadThemeConfig, saveThemeConfig, type SavedThemeConfig } from './themes';
import type {
  AppState,
  DialogKind,
  MenuEntry,
  PlaneVisibility,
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

  // Apply theme CSS vars live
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

  useEffect(() => {
    api.getState().then(setState).catch((e) => showToast(e.message, true));
    return connectWebSocket(
      (next) => setState(next),
      (ok) => setWsConnected(ok)
    );
  }, [showToast]);

  // Align camera normal to the newly created/edited sketch once server returns its REAL `plane` basis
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

  const handleOpenDialog = useCallback((kind: DialogKind) => {
    setEditingFeature(null);
    setActiveDialog((prev) => (prev === kind ? null : kind));
  }, []);

  const handlePick = useCallback((item: SelectionItem, additive: boolean) => {
    setSelectedItems((prev) => {
      if (!additive) return [item];
      const exists = prev.some((p) => p.kind === item.kind && p.id === item.id && p.body === item.body);
      if (exists) return prev.filter((p) => !(p.kind === item.kind && p.id === item.id && p.body === item.body));
      return [...prev, item];
    });
  }, []);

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
        if (e.shiftKey) handleOpenDialog('fillet');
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
      } else if (e.key.toLowerCase() === 'e' && !e.ctrlKey && !e.metaKey) {
        handleOpenDialog('extrude');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.activeSketch, sketchTool, activeDialog, runCommand, showToast, handleOpenDialog]);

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

  const handleEditFeature = async (item: TimelineItem) => {
    const isSketch = `${item.type || ''} ${item.command || ''} ${item.name}`.toLowerCase().includes('sketch');
    const fid = item.id ?? item.feature ?? item.name;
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
      const { info } = await api.inspectFeature(fid);
      setEditingFeature({ id: fid, name: item.name, raw: info || {} });
      setActiveDialog('extrude');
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
            { label: 'New sketch on selected face', onClick: () => handleOpenDialog('sketch') },
            { label: 'Extrude selected face…', onClick: () => handleOpenDialog('extrude') },
            { separator: true, label: '' },
          ]
        : []),
      ...(hasEdge
        ? [
            { label: 'Fillet selected edge…', onClick: () => handleOpenDialog('fillet') },
            { label: 'Chamfer selected edge…', onClick: () => handleOpenDialog('chamfer') },
            { separator: true, label: '' },
          ]
        : []),
      { label: 'New sketch…', onClick: () => handleOpenDialog('sketch') },
      { label: 'Clear selection', shortcut: 'Space', onClick: () => setSelectedItems([]) },
      { separator: true, label: '' },
      { label: 'Zoom to fit', shortcut: 'F', onClick: () => viewportRef.current?.applyPreset('fit') },
      { label: 'Isometric', shortcut: 'Shift+7', onClick: () => viewportRef.current?.applyPreset('iso') },
      { label: 'Normal to', shortcut: 'N', onClick: () => viewportRef.current?.applyPreset('normalTo') },
    ]);
  };

  const allPlanesVisible = planeVis.Top || planeVis.Front || planeVis.Right;
  const selectedBody = selectedItems.find((s) => s.kind === 'body')?.id || selectedItems.find((s) => s.body)?.body || null;
  const selectedPlane = selectedItems.find((s) => s.kind === 'plane')?.id || null;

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
          const { state: next } = await api.newFile('Untitled document', state.doc.units);
          setState(next);
          setSelectedItems([]);
          setActiveDialog(null);
          setEditingFeature(null);
          showToast('New metric Part Studio created');
        }}
        onOpenSave={() => handleOpenDialog('openSave')}
        onSaveQuick={() =>
          api.saveFile().then((r) => { setState(r.state); showToast(`Saved ${r.path}`); }).catch((e) => showToast(e.message, true))
        }
        onExport={() => handleOpenDialog('export')}
        onDocDetails={() => handleOpenDialog('docDetails')}
        onToggleUnits={handleToggleUnits}
        onOpenSettings={() => handleOpenDialog('settings')}
      />

      <div className="ss-body">
        <LeftRail
          onOpenFiles={() => handleOpenDialog('openSave')}
          onDocDetails={() => handleOpenDialog('docDetails')}
          onOpenMassProps={() => handleOpenDialog('massProps')}
          onToast={(m) => showToast(m)}
        />

        <div className="ss-main-col">
          {state.activeSketch != null ? (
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
                handleOpenDialog('extrude');
              }}
              onQuickRevolve={async () => {
                await runCommand('sketch.finish').catch(() => {});
                handleOpenDialog('revolve');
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
              onOpenDialog={handleOpenDialog}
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
              selectedPlane={selectedPlane}
              onTogglePlane={(p) => setPlaneVis((prev) => ({ ...prev, [p]: !prev[p] }))}
              onSelectPlane={(p) => handlePick({ kind: 'plane', id: p, label: `${p} plane` }, false)}
              onNewSketchOnPlane={async (p) => {
                const scPlane = p === 'Front' ? 'XZ' : p === 'Right' ? 'YZ' : 'XY';
                pendingAlignSketchRef.current = true;
                try {
                  await runCommand('sketch.create', { plane: scPlane, name: `Sketch ${state.sketches.length + 1}` });
                  setEditingFeature(null);
                  setActiveDialog('sketch');
                } catch (e) {
                  pendingAlignSketchRef.current = false;
                  showToast(e instanceof Error ? e.message : String(e), true);
                }
              }}
              onSelectBody={(name) => handlePick({ kind: 'body', id: name, label: name, body: name }, false)}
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
              onOpenAppearance={() => handleOpenDialog('appearances')}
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
              onEditFeature={handleEditFeature}
              onExportPart={() => handleOpenDialog('export')}
              onOpenMenu={openMenu}
              onToast={(m) => showToast(m)}
            />

            <div className="ss-viewport-wrap">
              <Viewport3D
                refHandle={viewportRef}
                bodies={state.bodies}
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
                themeKey={themeKey}
                onPick={handlePick}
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
                  handleOpenDialog('sectionView');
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
                  onThemeChange={setThemeConfig}
                  onSectionChange={(cfg) => {
                    if (cfg.enabled != null) setSectionEnabled(cfg.enabled);
                    if (cfg.axis) setSectionAxis(cfg.axis);
                    if (cfg.offset != null) setSectionOffset(cfg.offset);
                  }}
                  onRemoveSelection={(idx) => setSelectedItems((prev) => prev.filter((_, i) => i !== idx))}
                  onClearSelection={() => setSelectedItems([])}
                  onClose={() => { setEditingFeature(null); setActiveDialog(null); }}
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
                    ? `Selected: ${selectedItems.map((i) => i.label).join(', ')}`
                    : 'RMB orbit · MMB/Shift+Drag pan · Wheel/Pinch zoom · Alt+C tools'}
                </span>
              </div>

              <div className="ss-inspect-pills">
                <button
                  type="button"
                  className={`ss-inspect-pill ${activeDialog === 'measure' ? 'active' : ''}`}
                  title="Measure"
                  onClick={() => handleOpenDialog('measure')}
                >
                  <Icon name="measure" size={15} />
                </button>
                <button
                  type="button"
                  className={`ss-inspect-pill ${activeDialog === 'sectionView' ? 'active' : ''}`}
                  title="Section view / diagnostics"
                  onClick={() => handleOpenDialog('sectionView')}
                >
                  <Icon name="diagnostics" size={15} />
                </button>
                <button
                  type="button"
                  className={`ss-inspect-pill ${activeDialog === 'massProps' ? 'active' : ''}`}
                  title="Mass properties"
                  onClick={() => handleOpenDialog('massProps')}
                >
                  <Icon name="mass" size={15} />
                </button>
              </div>
            </div>

            <RightRail activeDialog={activeDialog} onOpenDialog={handleOpenDialog} />
          </div>

          <BottomBar
            tabs={state.tabs}
            activeTabId={state.activeTabId}
            onSelectTab={async (id) => {
              const { state: next } = await api.switchTab(id);
              setState(next);
              setSelectedItems([]);
              setActiveDialog(null);
            }}
            onAddTab={async (type: TabItem['type']) => {
              const { state: next } = await api.createTab(type);
              setState(next);
              setSelectedItems([]);
              setActiveDialog(null);
              showToast(`Created new Part Studio tab`);
            }}
            onRenameTab={async (id, name) => {
              const { state: next } = await api.renameTab(id, name);
              setState(next);
            }}
            onCloseTab={async (id) => {
              try {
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
          onSelect={(kind) => handleOpenDialog(kind)}
          onAction={handlePaletteAction}
        />
      ) : null}
      {toast ? <div className={`ss-toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div> : null}
    </div>
  );
};
