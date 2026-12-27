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
import { ActiveFeatureDialog, SearchPalette } from './components/FeatureDialogs';
import { ContextMenu } from './components/ContextMenu';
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
  const [state, setState] = useState<AppState>(INITIAL_STATE);
  const [wsConnected, setWsConnected] = useState(false);
  const [leftWidth, setLeftWidth] = useState(200);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [planeVis, setPlaneVis] = useState<PlaneVisibility>({ Origin: true, Top: true, Front: true, Right: true });
  const [selectedItems, setSelectedItems] = useState<SelectionItem[]>([]);
  const [activeDialog, setActiveDialog] = useState<DialogKind | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  // Viewport settings
  const [yawDeg, setYawDeg] = useState(38);
  const [pitchDeg, setPitchDeg] = useState(28);
  const [perspective, setPerspective] = useState(false);
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('shadedEdges');
  const [orientNormalOnSketch, setOrientNormalOnSketch] = useState(false);
  const [sectionEnabled, setSectionEnabled] = useState(false);
  const [sectionAxis, setSectionAxis] = useState<'x' | 'y' | 'z'>('z');
  const [sectionOffset, setSectionOffset] = useState(10);

  // Sketch state
  const [sketchTool, setSketchTool] = useState<SketchTool>('line');
  const [sketchConstruction, setSketchConstruction] = useState(false);

  const viewportRef = useRef<ViewportHandle>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);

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

  const handleOpenDialog = useCallback(
    (kind: DialogKind) => {
      setActiveDialog((prev) => (prev === kind ? null : kind));
      if (kind === 'sketch' && orientNormalOnSketch) {
        viewportRef.current?.applyPreset('normalTo');
      }
    },
    [orientNormalOnSketch]
  );

  const handlePick = useCallback((item: SelectionItem, additive: boolean) => {
    setSelectedItems((prev) => {
      if (!additive) return [item];
      const exists = prev.some((p) => p.kind === item.kind && p.id === item.id);
      if (exists) return prev.filter((p) => !(p.kind === item.kind && p.id === item.id));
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

  // Keyboard shortcuts (Onshape parity + laptop-friendly Ctrl+K)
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
      if (e.key === 'Escape') {
        setMenu(null);
        setSearchOpen(false);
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
      if (e.shiftKey && e.key === '&') {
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
  }, [state.activeSketch, runCommand, showToast, handleOpenDialog]);

  const handlePaletteAction = async (action: string) => {
    if (action === 'fit' || action === 'iso') {
      viewportRef.current?.applyPreset(action as CameraPreset);
    } else if (action === 'demoBox') {
      try {
        await runCommand('solid.box', { length: 40, width: 25, height: 15, body_name: `Part ${state.bodies.length + 1}` }, 'Created 40×25×15 mm test box');
        setTimeout(() => viewportRef.current?.applyPreset('fit'), 120);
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
    if (isSketch) {
      try {
        const sid = item.id ?? item.feature ?? 1;
        await runCommand('sketch.edit', { sketch: sid });
        setActiveDialog('sketch');
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e), true);
      }
    } else {
      showToast(`Feature dialog editing for ${item.name} — use timeline actions or edit parameters`);
    }
  };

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
          showToast('New metric Part Studio created');
        }}
        onOpenSave={() => setActiveDialog('openSave')}
        onSaveQuick={() =>
          api.saveFile().then((r) => { setState(r.state); showToast(`Saved ${r.path}`); }).catch((e) => showToast(e.message, true))
        }
        onExport={() => setActiveDialog('export')}
        onDocDetails={() => setActiveDialog('docDetails')}
        onToggleUnits={handleToggleUnits}
        onToast={(m) => showToast(m)}
      />

      <div className="ss-body">
        <LeftRail
          onOpenFiles={() => setActiveDialog('openSave')}
          onDocDetails={() => setActiveDialog('docDetails')}
          onOpenMassProps={() => setActiveDialog('massProps')}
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
                setActiveDialog('extrude');
              }}
              onQuickRevolve={async () => {
                await runCommand('sketch.finish').catch(() => {});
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
              onSelectBody={(name) => handlePick({ kind: 'body', id: name, label: name, body: name }, false)}
              onToggleBodyVisibility={async (name) => {
                const { state: next } = await api.updateMeta({ toggleHideBody: name });
                setState(next);
              }}
              onIsolateBody={async (name) => {
                const { state: next } = await api.updateMeta({ isolatedBody: name });
                setState(next);
              }}
              onRenameBody={async (name) => {
                const nextName = window.prompt('Rename part:', name)?.trim();
                if (!nextName || nextName === name) return;
                await runCommand('body.rename', { body: name, name: nextName }, `Renamed to ${nextName}`).catch((e) => showToast(e.message, true));
              }}
              onDeleteBody={async (name) => {
                await runCommand('solid.remove', { bodies: [name] }, `Deleted ${name}`).catch((e) => showToast(e.message, true));
              }}
              onOpenAppearance={() => setActiveDialog('appearances')}
              onSuppressFeature={async (item) => {
                await runCommand('timeline.suppress', { feature: item.id ?? item.feature ?? item.name, suppressed: !item.suppressed }).catch((e) => showToast(e.message, true));
              }}
              onDeleteFeature={async (item) => {
                await runCommand('timeline.delete', { feature: item.id ?? item.feature ?? item.name }, `Deleted ${item.name}`).catch((e) => showToast(e.message, true));
              }}
              onRenameFeature={async (item) => {
                const nextName = window.prompt('Rename feature:', item.name)?.trim();
                if (!nextName || nextName === item.name) return;
                await runCommand('timeline.rename', { feature: item.id ?? item.feature ?? item.name, name: nextName }).catch((e) => showToast(e.message, true));
              }}
              onRollTo={async (pos) => {
                await runCommand('timeline.roll_to', { position: pos }).catch((e) => showToast(e.message, true));
              }}
              onEditFeature={handleEditFeature}
              onExportPart={() => setActiveDialog('export')}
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
                onPick={handlePick}
                onSketchAction={handleSketchAction}
                onCameraChange={(y, p) => { setYawDeg(y); setPitchDeg(p); }}
              />

              <ViewCube
                yawDeg={yawDeg}
                pitchDeg={pitchDeg}
                perspective={perspective}
                visualStyle={visualStyle}
                sectionEnabled={sectionEnabled}
                orientNormalOnSketch={orientNormalOnSketch}
                onPreset={(preset) => viewportRef.current?.applyPreset(preset)}
                onOrbitDelta={(dy, dp) => viewportRef.current?.orbitDelta(dy, dp)}
                onTogglePerspective={() => setPerspective((v) => !v)}
                onSetVisualStyle={setVisualStyle}
                onToggleSection={() => {
                  setSectionEnabled((v) => !v);
                  setActiveDialog('sectionView');
                }}
                onToggleOrientNormal={() => setOrientNormalOnSketch((v) => !v)}
                onOpenMenu={openMenu}
              />

              {activeDialog ? (
                <ActiveFeatureDialog
                  kind={activeDialog}
                  state={state}
                  selectedItems={selectedItems}
                  sectionAxis={sectionAxis}
                  sectionOffset={sectionOffset}
                  sectionEnabled={sectionEnabled}
                  onSectionChange={(cfg) => {
                    if (cfg.enabled != null) setSectionEnabled(cfg.enabled);
                    if (cfg.axis) setSectionAxis(cfg.axis);
                    if (cfg.offset != null) setSectionOffset(cfg.offset);
                  }}
                  onRemoveSelection={(idx) => setSelectedItems((prev) => prev.filter((_, i) => i !== idx))}
                  onClearSelection={() => setSelectedItems([])}
                  onClose={() => setActiveDialog(null)}
                  onRunCommand={runCommand}
                  onStateUpdate={setState}
                  onToast={showToast}
                />
              ) : null}

              <div className="ss-selection-status">
                <span>
                  {selectedItems.length > 0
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
              const { state: next } = await api.updateMeta({ activeTabId: id });
              setState(next);
            }}
            onAddTab={async (type: TabItem['type']) => {
              const count = state.tabs.filter((t) => t.type === type).length + 1;
              const newTab: TabItem = { id: `ps-${Date.now()}`, name: `Part Studio ${count}`, type };
              const { state: next } = await api.updateMeta({
                tabs: [...state.tabs, newTab],
                activeTabId: newTab.id,
              });
              setState(next);
              showToast(`Added ${newTab.name}`);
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
