import React, { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { FeatureDialog } from './FeatureDialog';
import { api } from '../api';
import { THEME_PRESETS, type SavedThemeConfig } from '../themes';
import type { AppState, DialogKind, SelectionItem } from '../types';

export interface EditingFeatureInfo {
  id: number | string;
  name: string;
  raw: Record<string, unknown>;
}

interface ActiveDialogProps {
  kind: DialogKind;
  state: AppState;
  selectedItems: SelectionItem[];
  editingFeature?: EditingFeatureInfo | null;
  sectionAxis: 'x' | 'y' | 'z';
  sectionOffset: number;
  sectionEnabled: boolean;
  themeConfig: SavedThemeConfig;
  onThemeChange: (cfg: SavedThemeConfig) => void;
  onSectionChange: (cfg: { enabled?: boolean; axis?: 'x' | 'y' | 'z'; offset?: number }) => void;
  onRemoveSelection: (idx: number) => void;
  onClearSelection: () => void;
  onClose: () => void;
  onRunCommand: (command: string, params: Record<string, unknown>, successMsg?: string) => Promise<void>;
  onStateUpdate: (state: AppState) => void;
  onSketchCreated?: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const DEFAULT_SWATCHES = ['#7fa898', '#7aa3c4', '#5da666', '#e0a24c', '#cf5c5c', '#9d7cc7', '#cfd8dc', '#5f6770'];
const ACCENT_SWATCHES = ['#68b873', '#35a854', '#92b372', '#4db6ac', '#3e94ff', '#d4873e'];

const SelectionBox: React.FC<{
  label: string;
  items: SelectionItem[];
  active?: boolean;
  emptyText?: string;
  onRemove: (idx: number) => void;
}> = ({ label, items, active = true, emptyText = 'Click in viewport…', onRemove }) => (
  <div className={`ss-sel-box ${active ? 'active' : ''}`}>
    <div className="ss-sel-label">{label}</div>
    {items.length === 0 ? (
      <div className="ss-sel-empty">{emptyText}</div>
    ) : (
      items.map((item, idx) => (
        <div key={`${item.kind}-${item.id}-${idx}`} className="ss-sel-chip">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
          <button type="button" onClick={() => onRemove(idx)}>×</button>
        </div>
      ))
    )}
  </div>
);

const NumField: React.FC<{
  label: string;
  value: string;
  unit?: string;
  onChange: (v: string) => void;
}> = ({ label, value, unit = 'mm', onChange }) => (
  <div className="ss-field-row">
    <span className="ss-field-label">{label}</span>
    <span className="ss-num-wrap">
      <input type="text" className="ss-num-input" value={value} onChange={(e) => onChange(e.target.value)} />
      {unit ? <span className="ss-unit-suffix">{unit}</span> : null}
    </span>
  </div>
);

function mapPlaneToSC(name: string): string {
  if (name === 'Front') return 'XZ';
  if (name === 'Right') return 'YZ';
  return 'XY';
}

function mapOpToSC(op: string): string {
  if (op === 'add') return 'join';
  if (op === 'remove') return 'cut';
  if (op === 'intersect') return 'intersect';
  return 'new_body';
}

export const ActiveFeatureDialog: React.FC<ActiveDialogProps> = ({
  kind,
  state,
  selectedItems,
  editingFeature,
  sectionAxis,
  sectionOffset,
  sectionEnabled,
  themeConfig,
  onThemeChange,
  onSectionChange,
  onRemoveSelection,
  onClearSelection,
  onClose,
  onRunCommand,
  onStateUpdate,
  onSketchCreated,
  onToast,
}) => {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [modeTab, setModeTab] = useState<'solid' | 'surface' | 'thin'>('solid');
  const [opTab, setOpTab] = useState<'new' | 'add' | 'remove' | 'intersect'>('new');
  const [planeName, setPlaneName] = useState('Top');
  const [endType, setEndType] = useState<'blind' | 'through_all' | 'to_next'>('blind');
  const [depth, setDepth] = useState('25');
  const [thinThick, setThinThick] = useState('2');
  const [startOffset, setStartOffset] = useState('0');
  const [useStartOffset, setUseStartOffset] = useState(false);
  const [symmetric, setSymmetric] = useState(false);
  const [flip, setFlip] = useState(false);
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [draftAngle, setDraftAngle] = useState('3');
  const [secondEnd, setSecondEnd] = useState(false);
  const [depth2, setDepth2] = useState('10');

  // Revolve
  const [revolveAngle, setRevolveAngle] = useState('360');
  const [fullRevolve, setFullRevolve] = useState(true);
  const [axisChoice, setAxisChoice] = useState('X');

  // Fillet / Chamfer / Shell / Draft / Rib / Thicken
  const [radius, setRadius] = useState('2');
  const [tangentChain, setTangentChain] = useState(true);
  const [allowOverflow, setAllowOverflow] = useState(true);
  const [smoothCorners, setSmoothCorners] = useState(false);
  const [chamferMode, setChamferMode] = useState<'equal' | 'two' | 'angle'>('equal');
  const [chamferDist, setChamferDist] = useState('2');
  const [chamferDist2, setChamferDist2] = useState('2');
  const [chamferAngle, setChamferAngle] = useState('45');
  const [shellThick, setShellThick] = useState('2');
  const [shellHollow, setShellHollow] = useState(false);
  const [moveDist, setMoveDist] = useState('5');
  const [thickenVal, setThickenVal] = useState('2');
  const [draftFaceAngle, setDraftFaceAngle] = useState('5');
  const [ribThick, setRibThick] = useState('2.5');

  // Hole
  const [holeType, setHoleType] = useState<'simple' | 'counterbore' | 'countersink'>('simple');
  const [holeDia, setHoleDia] = useState('6');
  const [holeDepth, setHoleDepth] = useState('15');
  const [cbDia, setCbDia] = useState('10');
  const [cbDepth, setCbDepth] = useState('4');
  const [csDia, setCsDia] = useState('11');
  const [csAngle, setCsAngle] = useState('90');

  // Boolean / Split / Transform / Mirror / Pattern
  const [keepTools, setKeepTools] = useState(false);
  const [boolOp, setBoolOp] = useState<'join' | 'cut' | 'intersect'>('join');
  const [targetBody, setTargetBody] = useState(state.bodies[0]?.name || '');
  const [toolBody, setToolBody] = useState(state.bodies[1]?.name || state.bodies[0]?.name || '');
  const [mirrorPlane, setMirrorPlane] = useState('Front');
  const [mirrorCombine, setMirrorCombine] = useState(false);
  const [splitPlane, setSplitPlane] = useState('Front');
  const [txX, setTxX] = useState('0');
  const [txY, setTxY] = useState('0');
  const [txZ, setTxZ] = useState('10');
  const [txCopy, setTxCopy] = useState(false);
  const [patDir, setPatDir] = useState<'x' | 'y' | 'z'>('x');
  const [patSpacing, setPatSpacing] = useState('25');
  const [patCount, setPatCount] = useState('3');
  const [planeOffset, setPlaneOffset] = useState('25');
  const [showConstraints, setShowConstraints] = useState(true);

  // Measure, Variables, Files, Export, Appearances
  const [measureData, setMeasureData] = useState<unknown>(null);
  const [exportFormat, setExportFormat] = useState<'step' | 'stl' | '3mf' | 'obj'>('step');
  const [exportPath, setExportPath] = useState('');
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);
  const [savePath, setSavePath] = useState('');
  const [browseDir, setBrowseDir] = useState(state.doc.defaultProjectsDir);
  const [projectFiles, setProjectFiles] = useState<Array<{ name: string; path: string; size: number; modifiedAt: string }>>([]);
  const [appearBody, setAppearBody] = useState(state.bodies[0]?.name || '');
  const [appearColor, setAppearColor] = useState('#7fa898');
  const [appearOpacity, setAppearOpacity] = useState(1);
  const [varName, setVarName] = useState('');
  const [varExpr, setVarExpr] = useState('10 mm');

  // Feature Edit param inputs from `timeline.inspect`
  const editInputs = Array.isArray(editingFeature?.raw?.inputs)
    ? (editingFeature!.raw.inputs as Array<{ label: string; param: string; expression: string; unit?: string }>)
    : [];
  const [editValues, setEditValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setError(null);
    if (editingFeature) {
      setTitle(editingFeature.name);
      const map: Record<string, string> = {};
      for (const inp of editInputs) map[inp.param] = inp.expression;
      setEditValues(map);
      return;
    }

    const defaults: Record<DialogKind, string> = {
      sketch: state.activeSketch ? `Sketch ${state.activeSketch}` : `Sketch ${state.sketches.length + 1}`,
      extrude: `Extrude ${state.timeline.length + 1}`,
      revolve: `Revolve ${state.timeline.length + 1}`,
      sweep: `Sweep ${state.timeline.length + 1}`,
      loft: `Loft ${state.timeline.length + 1}`,
      thicken: `Thicken ${state.timeline.length + 1}`,
      fillet: `Fillet ${state.timeline.length + 1}`,
      chamfer: `Chamfer ${state.timeline.length + 1}`,
      draft: `Draft ${state.timeline.length + 1}`,
      rib: `Rib ${state.timeline.length + 1}`,
      shell: `Shell ${state.timeline.length + 1}`,
      hole: `Hole ${state.timeline.length + 1}`,
      boolean: `Boolean ${state.timeline.length + 1}`,
      split: `Split ${state.timeline.length + 1}`,
      transform: `Transform ${state.timeline.length + 1}`,
      deletePart: `Delete part ${state.timeline.length + 1}`,
      deleteFace: `Delete face ${state.timeline.length + 1}`,
      moveFace: `Move face ${state.timeline.length + 1}`,
      mirror: `Mirror ${state.timeline.length + 1}`,
      linearPattern: `Linear pattern ${state.timeline.length + 1}`,
      circularPattern: `Circular pattern ${state.timeline.length + 1}`,
      plane: `Plane ${state.timeline.length + 1}`,
      measure: 'Measure',
      massProps: 'Mass properties',
      export: 'Export',
      openSave: 'Projects (.sc)',
      docDetails: 'Document details',
      appearances: 'Appearances',
      variables: 'Variable table',
      sectionView: 'Section view',
      settings: 'Settings & Themes',
    };
    setTitle(defaults[kind]);

    // Default to Add if part faces are selected on Extrude!
    if (kind === 'extrude' && selectedItems.some((i) => i.kind === 'face')) {
      setOpTab('add');
    } else if (kind === 'extrude') {
      setOpTab('new');
    }

    if (state.bodies[0]) {
      setTargetBody(state.bodies[0].name);
      setAppearBody(state.bodies[0].name);
      setAppearColor(state.bodies[0].color || '#7fa898');
      setAppearOpacity(state.bodies[0].opacity ?? 1);
    }
    if (state.bodies[1]) setToolBody(state.bodies[1].name);
    setExportPath(`${state.doc.name}.${exportFormat}`);
    setSavePath(state.doc.path || `${state.doc.name}.sc`);

    if (kind === 'openSave') {
      api.listProjects(browseDir).then((d) => {
        setBrowseDir(d.dir);
        setProjectFiles(d.files);
      }).catch(() => {});
    }
    if (kind === 'measure') {
      api.measure({ bodies: state.bodies.map((b) => b.name) }).then((d) => setMeasureData(d.result)).catch(() => {});
    }
  }, [kind, editingFeature]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const selPlane = selectedItems.find((s) => s.kind === 'plane');
  const selFaces = selectedItems.filter((s) => s.kind === 'face');
  const selEdges = selectedItems.filter((s) => s.kind === 'edge');
  const selBodies = selectedItems.filter((s) => s.kind === 'body');
  const edgeRefs = selEdges.map((e) =>
    e.body != null && e.index != null ? { body: e.body, index: e.index } : e.point || e.id
  );

  const previewFooter = (
    <>
      <input type="range" min={10} max={100} defaultValue={100} title="Preview opacity" />
      <span style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>Final</span>
    </>
  );

  // Generic Live Feature Editor (double-click any timeline item!)
  if (editingFeature) {
    return (
      <FeatureDialog
        title={`Edit: ${title}`}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (title !== editingFeature.name) {
              await onRunCommand('timeline.rename', { feature: editingFeature.id, name: title });
            }
            for (const inp of editInputs) {
              const nextVal = editValues[inp.param];
              if (nextVal != null && nextVal !== inp.expression) {
                const res = await api.manageParameter({ action: 'change', name: inp.param, expression: nextVal });
                onStateUpdate(res.state);
              }
            }
            onToast(`Updated ${title}`);
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        {editInputs.length === 0 ? (
          <div style={{ fontSize: 11, color: 'var(--ss-text-muted)' }}>
            No editable scalar inputs reported by <code>timeline.inspect</code>. Rename above or delete/suppress in the tree.
          </div>
        ) : (
          editInputs.map((inp) => (
            <NumField
              key={inp.param}
              label={inp.label}
              value={editValues[inp.param] ?? inp.expression}
              unit={inp.unit || ''}
              onChange={(v) => setEditValues((prev) => ({ ...prev, [inp.param]: v }))}
            />
          ))
        )}
      </FeatureDialog>
    );
  }

  // ==================== SKETCH ====================
  if (kind === 'sketch') {
    const isEditing = state.activeSketch != null;
    const facePick = selFaces[0];
    const activePlaneLabel = facePick ? facePick.label : selPlane ? selPlane.label : `${planeName} plane`;
    const dof = state.activeSketchDetail?.fully_constrained
      ? 'Fully constrained'
      : state.activeSketchDetail?.dof != null
      ? `${state.activeSketchDetail.dof} DOF`
      : null;

    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (isEditing) {
              await onRunCommand('sketch.finish', {}, 'Sketch finished');
              onClose();
            } else {
              // Real SolidCraft schema: face pick uses `{ plane: { face: [x, y, z] } }` (NO `body` inside `plane`!)
              const planeParam = facePick?.point
                ? { face: facePick.point }
                : mapPlaneToSC(selPlane?.id || planeName);
              await onRunCommand('sketch.create', { plane: planeParam, name: title }, `Created ${title}`);
              onClearSelection();
              onSketchCreated?.();
            }
          })
        }
        onCancel={() =>
          run(async () => {
            if (isEditing) await onRunCommand('sketch.cancel', {}, 'Sketch cancelled');
            onClose();
          })
        }
        footer={
          <>
            <span className="ss-sketch-badge">{title}</span>
            <span style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>{dof || 'Final'}</span>
          </>
        }
      >
        {!isEditing ? (
          <>
            <SelectionBox
              label="Sketch plane"
              items={facePick ? [facePick] : selPlane ? [selPlane] : []}
              emptyText={`Default: ${activePlaneLabel} (or click any part face)`}
              onRemove={onRemoveSelection}
            />
            {!facePick ? (
              <div className="ss-field-row">
                <span className="ss-field-label">Plane</span>
                <select className="ss-select" value={selPlane?.id || planeName} onChange={(e) => setPlaneName(e.target.value)}>
                  <option value="Top">Top (XY)</option>
                  <option value="Front">Front (XZ)</option>
                  <option value="Right">Right (YZ)</option>
                </select>
              </div>
            ) : null}
          </>
        ) : (
          <div style={{ fontSize: 11, color: 'var(--ss-text-secondary)', lineHeight: 1.4 }}>
            Curves: <strong>{(state.activeSketchDetail?.curves || []).length}</strong> · Points:{' '}
            <strong>{(state.activeSketchDetail?.points || []).length}</strong> · Constraints:{' '}
            <strong>{(state.activeSketchDetail?.constraints || []).length}</strong>
          </div>
        )}
        <label className="ss-check-row">
          <input type="checkbox" checked={showConstraints} onChange={(e) => setShowConstraints(e.target.checked)} />
          <span>Show constraints</span>
        </label>
        <label className="ss-check-row" style={{ opacity: 0.55 }}>
          <input type="checkbox" disabled />
          <span>Disable imprinting (auto-projects face)</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== EXTRUDE (SKETCH & FACE FIXED!) ====================
  if (kind === 'extrude') {
    const latestSketch = state.sketches[state.sketches.length - 1];
    const sketchId = latestSketch?.id ?? latestSketch?.sketch;
    const isFaceExtrude = selFaces.length > 0;

    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (state.activeSketch != null) await onRunCommand('sketch.finish', {});

            const distVal = Math.max(0.01, Math.abs(Number(depth) || 25));
            const params: Record<string, unknown> = {
              operation: mapOpToSC(opTab),
              name: title,
              direction: symmetric ? 'symmetric' : flip ? 'negative' : 'positive',
            };

            if (endType === 'through_all') params.through_all = true;
            else if (endType === 'to_next') params.to_next = true;
            else params.distance = distVal;

            if (secondEnd && endType === 'blind') params.distance2 = Math.max(0.01, Number(depth2) || 10);
            if (useStartOffset) params.start_offset = Number(startOffset) || 0;
            if (draftEnabled) params.taper = Number(draftAngle) || 0;
            if (modeTab === 'thin') {
              params.thin = true;
              params.thickness = Math.max(0.1, Number(thinThick) || 2);
            }
            if (opTab === 'new') params.body_name = `Part ${state.bodies.length + 1}`;

            // MUTUALLY EXCLUSIVE: face vs sketch (SolidCraft errors if both are supplied!)
            if (isFaceExtrude) {
              const pts = selFaces.map((f) => f.point).filter(Boolean);
              if (pts.length === 1) {
                params.face = pts[0];
                if (selFaces[0].body) params.face_body = selFaces[0].body;
              } else if (pts.length > 1) {
                params.faces = pts;
                if (selFaces[0].body) params.face_body = selFaces[0].body;
              }
            } else if (sketchId != null) {
              params.sketch = sketchId;
            }

            const cmd = modeTab === 'surface' ? 'surface.extrude' : 'solid.extrude';
            await onRunCommand(cmd, params, `Created ${title}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-dialog-tabs">
          <button type="button" className={`ss-dialog-tab ${modeTab === 'solid' ? 'active' : ''}`} onClick={() => setModeTab('solid')}>Solid</button>
          <button type="button" className={`ss-dialog-tab ${modeTab === 'surface' ? 'active' : ''}`} onClick={() => setModeTab('surface')}>Surface</button>
          <button type="button" className={`ss-dialog-tab ${modeTab === 'thin' ? 'active' : ''}`} onClick={() => setModeTab('thin')}>Thin</button>
        </div>

        <div className="ss-segmented">
          {(['new', 'add', 'remove', 'intersect'] as const).map((o) => (
            <button key={o} type="button" className={`ss-seg-btn ${opTab === o ? 'active' : ''}`} onClick={() => setOpTab(o)}>
              {o[0].toUpperCase() + o.slice(1)}
            </button>
          ))}
        </div>

        <SelectionBox
          label="Faces and sketch regions to extrude"
          items={selFaces}
          emptyText={sketchId != null ? `Latest sketch (#${sketchId}) — or click planar face` : 'Click a planar face or create a sketch'}
          onRemove={onRemoveSelection}
        />

        {modeTab === 'thin' ? <NumField label="Wall thickness" value={thinThick} unit={state.doc.units} onChange={setThinThick} /> : null}

        <div className="ss-field-row">
          <select className="ss-select" value={endType} onChange={(e) => setEndType(e.target.value as typeof endType)}>
            <option value="blind">Blind</option>
            <option value="through_all">Through all</option>
            <option value="to_next">Up to next</option>
          </select>
          <button type="button" className="ss-flip-btn" title={flip ? 'Direction: flipped' : 'Flip direction'} onClick={() => setFlip((v) => !v)}>
            <Icon name="flip" size={13} />
          </button>
        </div>

        {endType === 'blind' ? <NumField label="Depth" value={depth} unit={state.doc.units} onChange={setDepth} /> : null}

        <label className="ss-check-row">
          <input type="checkbox" checked={useStartOffset} onChange={(e) => setUseStartOffset(e.target.checked)} />
          <span>Starting offset</span>
        </label>
        {useStartOffset ? <NumField label="Offset" value={startOffset} unit={state.doc.units} onChange={setStartOffset} /> : null}

        <label className="ss-check-row">
          <input type="checkbox" checked={symmetric} onChange={(e) => setSymmetric(e.target.checked)} />
          <span>Symmetric</span>
        </label>

        <label className="ss-check-row">
          <input type="checkbox" checked={draftEnabled} onChange={(e) => setDraftEnabled(e.target.checked)} />
          <span>Draft</span>
        </label>
        {draftEnabled ? <NumField label="Draft angle" value={draftAngle} unit="deg" onChange={setDraftAngle} /> : null}

        <label className="ss-check-row">
          <input type="checkbox" checked={secondEnd} onChange={(e) => setSecondEnd(e.target.checked)} />
          <span>Second end position</span>
        </label>
        {secondEnd ? <NumField label="Depth 2" value={depth2} unit={state.doc.units} onChange={setDepth2} /> : null}
      </FeatureDialog>
    );
  }

  // ==================== REVOLVE ====================
  if (kind === 'revolve') {
    const latestSketch = state.sketches[state.sketches.length - 1];
    const sketchId = latestSketch?.id ?? latestSketch?.sketch;
    const facePick = selFaces[0];
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (state.activeSketch != null) await onRunCommand('sketch.finish', {});
            const params: Record<string, unknown> = {
              axis: axisChoice,
              angle: fullRevolve ? 360 : Number(revolveAngle) || 180,
              operation: mapOpToSC(opTab),
              name: title,
              ...(symmetric ? { symmetric: true } : {}),
            };
            if (facePick?.point) {
              params.face = facePick.point;
              if (facePick.body) params.face_body = facePick.body;
            } else if (sketchId != null) {
              params.sketch = sketchId;
            }
            await onRunCommand(modeTab === 'surface' ? 'surface.revolve' : 'solid.revolve', params, `Created ${title}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-dialog-tabs">
          <button type="button" className={`ss-dialog-tab ${modeTab === 'solid' ? 'active' : ''}`} onClick={() => setModeTab('solid')}>Solid</button>
          <button type="button" className={`ss-dialog-tab ${modeTab === 'surface' ? 'active' : ''}`} onClick={() => setModeTab('surface')}>Surface</button>
        </div>
        <div className="ss-segmented">
          {(['new', 'add', 'remove', 'intersect'] as const).map((o) => (
            <button key={o} type="button" className={`ss-seg-btn ${opTab === o ? 'active' : ''}`} onClick={() => setOpTab(o)}>
              {o[0].toUpperCase() + o.slice(1)}
            </button>
          ))}
        </div>
        <SelectionBox
          label="Faces and sketch regions"
          items={selFaces}
          emptyText={sketchId != null ? `Latest sketch (#${sketchId})` : 'Select a planar face or sketch'}
          onRemove={onRemoveSelection}
        />
        <div className="ss-field-row">
          <span className="ss-field-label">Revolve axis</span>
          <select className="ss-select" value={axisChoice} onChange={(e) => setAxisChoice(e.target.value)}>
            <option value="X">X axis</option>
            <option value="Y">Y axis</option>
            <option value="Z">Z axis</option>
          </select>
        </div>
        <label className="ss-check-row">
          <input type="checkbox" checked={fullRevolve} onChange={(e) => setFullRevolve(e.target.checked)} />
          <span>Full revolve</span>
        </label>
        {!fullRevolve ? (
          <>
            <NumField label="Angle" value={revolveAngle} unit="deg" onChange={setRevolveAngle} />
            <label className="ss-check-row">
              <input type="checkbox" checked={symmetric} onChange={(e) => setSymmetric(e.target.checked)} />
              <span>Symmetric</span>
            </label>
          </>
        ) : null}
      </FeatureDialog>
    );
  }

  // ==================== SWEEP ====================
  if (kind === 'sweep') {
    const s1 = state.sketches[state.sketches.length - 2]?.id;
    const s2 = state.sketches[state.sketches.length - 1]?.id;
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.sweep',
              {
                ...(s1 != null ? { sketch: s1 } : {}),
                ...(s2 != null ? { path_sketch: s2 } : {}),
                operation: mapOpToSC(opTab),
                name: title,
              },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-segmented">
          {(['new', 'add', 'remove', 'intersect'] as const).map((o) => (
            <button key={o} type="button" className={`ss-seg-btn ${opTab === o ? 'active' : ''}`} onClick={() => setOpTab(o)}>
              {o[0].toUpperCase() + o.slice(1)}
            </button>
          ))}
        </div>
        <div style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>
          Uses sketch #{s1 ?? '?'} as profile and sketch #{s2 ?? '?'} as sweep path.
        </div>
      </FeatureDialog>
    );
  }

  // ==================== LOFT ====================
  if (kind === 'loft') {
    const ids = state.sketches.slice(-2).map((s) => s.id ?? s.sketch).filter((x) => x != null);
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || ids.length < 2}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.loft',
              { sections: ids.map((id) => ({ sketch: id })), operation: mapOpToSC(opTab), name: title },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>
          Lofts between your last 2 sketches: {ids.length >= 2 ? `#${ids[0]} → #${ids[1]}` : 'Create at least 2 sketches.'}
        </div>
      </FeatureDialog>
    );
  }

  // ==================== THICKEN ====================
  if (kind === 'thicken') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'surface.thicken',
              { bodies: [targetBody], thickness: Number(thickenVal) || 2, symmetric, name: title },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Surface / Body</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <NumField label="Thickness" value={thickenVal} unit={state.doc.units} onChange={setThickenVal} />
        <label className="ss-check-row">
          <input type="checkbox" checked={symmetric} onChange={(e) => setSymmetric(e.target.checked)} />
          <span>Mid plane</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== FILLET ====================
  if (kind === 'fillet') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || edgeRefs.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.fillet',
              {
                edges: edgeRefs,
                radius: Number(radius) || 2,
                tangent_chain: tangentChain,
                overflow: allowOverflow ? 'keep_edges' : 'rolling_ball',
                smooth: smoothCorners,
                name: title,
              },
              `Applied ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-dialog-tabs">
          <button type="button" className="ss-dialog-tab active">Edge</button>
          <button type="button" className="ss-dialog-tab" disabled title="Full round fillet (post-V1)">Full round</button>
        </div>
        <SelectionBox label="Entities to fillet" items={selEdges} emptyText="Click part edges…" onRemove={onRemoveSelection} />
        <label className="ss-check-row">
          <input type="checkbox" checked={tangentChain} onChange={(e) => setTangentChain(e.target.checked)} />
          <span>Tangent propagation</span>
        </label>
        <NumField label="Radius" value={radius} unit={state.doc.units} onChange={setRadius} />
        <label className="ss-check-row">
          <input type="checkbox" checked={allowOverflow} onChange={(e) => setAllowOverflow(e.target.checked)} />
          <span>Allow edge overflow</span>
        </label>
        <label className="ss-check-row">
          <input type="checkbox" checked={smoothCorners} onChange={(e) => setSmoothCorners(e.target.checked)} />
          <span>Smooth fillet corners</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== CHAMFER ====================
  if (kind === 'chamfer') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || edgeRefs.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.chamfer',
              {
                edges: edgeRefs,
                distance: Number(chamferDist) || 2,
                ...(chamferMode === 'two' ? { distance2: Number(chamferDist2) || 2 } : {}),
                ...(chamferMode === 'angle' ? { angle: Number(chamferAngle) || 45 } : {}),
                tangent_chain: tangentChain,
                flip,
                name: title,
              },
              `Applied ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <SelectionBox label="Entities to chamfer" items={selEdges} emptyText="Click part edges…" onRemove={onRemoveSelection} />
        <div className="ss-field-row">
          <span className="ss-field-label">Type</span>
          <select className="ss-select" value={chamferMode} onChange={(e) => setChamferMode(e.target.value as typeof chamferMode)}>
            <option value="equal">Equal distance</option>
            <option value="two">Two distances</option>
            <option value="angle">Distance &amp; angle</option>
          </select>
        </div>
        <NumField label={chamferMode === 'two' ? 'Distance 1' : 'Distance'} value={chamferDist} unit={state.doc.units} onChange={setChamferDist} />
        {chamferMode === 'two' ? <NumField label="Distance 2" value={chamferDist2} unit={state.doc.units} onChange={setChamferDist2} /> : null}
        {chamferMode === 'angle' ? <NumField label="Angle" value={chamferAngle} unit="deg" onChange={setChamferAngle} /> : null}
        <label className="ss-check-row">
          <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
          <span>Opposite direction</span>
        </label>
        <label className="ss-check-row">
          <input type="checkbox" checked={tangentChain} onChange={(e) => setTangentChain(e.target.checked)} />
          <span>Tangent propagation</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== DRAFT ====================
  if (kind === 'draft') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || selFaces.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.draft',
              {
                faces: selFaces.map((f) => f.id),
                neutral: mapPlaneToSC(planeName),
                angle: Number(draftFaceAngle) || 5,
                body: selFaces[0]?.body || state.bodies[0]?.name,
                name: title,
              },
              `Applied ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Neutral plane</span>
          <select className="ss-select" value={planeName} onChange={(e) => setPlaneName(e.target.value)}>
            <option value="Top">Top (XY)</option>
            <option value="Front">Front (XZ)</option>
            <option value="Right">Right (YZ)</option>
          </select>
        </div>
        <SelectionBox label="Entities to draft" items={selFaces} emptyText="Click part faces…" onRemove={onRemoveSelection} />
        <NumField label="Draft angle" value={draftFaceAngle} unit="deg" onChange={setDraftFaceAngle} />
      </FeatureDialog>
    );
  }

  // ==================== RIB ====================
  if (kind === 'rib') {
    const latestSketch = state.sketches[state.sketches.length - 1];
    const sid = latestSketch?.id ?? latestSketch?.sketch;
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.rib',
              { thickness: Number(ribThick) || 2.5, curves: [], ...(sid != null ? { sketch: sid } : {}), name: title },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <NumField label="Thickness" value={ribThick} unit={state.doc.units} onChange={setRibThick} />
        <div style={{ fontSize: 11, color: 'var(--ss-text-muted)' }}>
          Uses curves from the latest open-profile sketch (#{sid ?? '?'}).
        </div>
      </FeatureDialog>
    );
  }

  // ==================== SHELL ====================
  if (kind === 'shell') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || (!shellHollow && selFaces.length === 0)}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.shell',
              {
                faces: shellHollow ? [] : selFaces.map((f) => f.id),
                thickness: Number(shellThick) || 2,
                body: selFaces[0]?.body || state.bodies[0]?.name,
                name: title,
              },
              `Applied ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <label className="ss-check-row">
          <input type="checkbox" checked={shellHollow} onChange={(e) => setShellHollow(e.target.checked)} />
          <span>Hollow (no open faces)</span>
        </label>
        {!shellHollow ? (
          <SelectionBox label="Faces to remove" items={selFaces} emptyText="Click faces to open…" onRemove={onRemoveSelection} />
        ) : null}
        <NumField label="Shell thickness" value={shellThick} unit={state.doc.units} onChange={setShellThick} />
      </FeatureDialog>
    );
  }

  // ==================== HOLE ====================
  if (kind === 'hole') {
    const facePick = selFaces[0];
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !facePick}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            const params: Record<string, unknown> = {
              position: facePick?.point,
              body: facePick?.body,
              diameter: Number(holeDia) || 6,
              depth: Number(holeDepth) || 15,
              name: title,
            };
            if (holeType === 'counterbore') {
              params.cb_diameter = Number(cbDia) || 10;
              params.cb_depth = Number(cbDepth) || 4;
            } else if (holeType === 'countersink') {
              params.cs_diameter = Number(csDia) || 11;
              params.cs_angle = Number(csAngle) || 90;
            }
            await onRunCommand('solid.hole', params, `Created ${title}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-segmented">
          <button type="button" className={`ss-seg-btn ${holeType === 'simple' ? 'active' : ''}`} onClick={() => setHoleType('simple')}>Simple</button>
          <button type="button" className={`ss-seg-btn ${holeType === 'counterbore' ? 'active' : ''}`} onClick={() => setHoleType('counterbore')}>C-bore</button>
          <button type="button" className={`ss-seg-btn ${holeType === 'countersink' ? 'active' : ''}`} onClick={() => setHoleType('countersink')}>C-sink</button>
        </div>
        <SelectionBox label="Placement point on face" items={selFaces} emptyText="Click a planar face…" onRemove={onRemoveSelection} />
        <NumField label="Diameter" value={holeDia} unit={state.doc.units} onChange={setHoleDia} />
        <NumField label="Depth" value={holeDepth} unit={state.doc.units} onChange={setHoleDepth} />
        {holeType === 'counterbore' ? (
          <>
            <NumField label="CB dia" value={cbDia} unit={state.doc.units} onChange={setCbDia} />
            <NumField label="CB depth" value={cbDepth} unit={state.doc.units} onChange={setCbDepth} />
          </>
        ) : null}
        {holeType === 'countersink' ? (
          <>
            <NumField label="CS dia" value={csDia} unit={state.doc.units} onChange={setCsDia} />
            <NumField label="CS angle" value={csAngle} unit="deg" onChange={setCsAngle} />
          </>
        ) : null}
      </FeatureDialog>
    );
  }

  // ==================== BOOLEAN ====================
  if (kind === 'boolean') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody || !toolBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.combine',
              { target: targetBody, tools: [toolBody], operation: boolOp, keep_tools: keepTools, name: title },
              `Applied ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-segmented">
          <button type="button" className={`ss-seg-btn ${boolOp === 'join' ? 'active' : ''}`} onClick={() => setBoolOp('join')}>Union</button>
          <button type="button" className={`ss-seg-btn ${boolOp === 'cut' ? 'active' : ''}`} onClick={() => setBoolOp('cut')}>Subtract</button>
          <button type="button" className={`ss-seg-btn ${boolOp === 'intersect' ? 'active' : ''}`} onClick={() => setBoolOp('intersect')}>Intersect</button>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Target</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Tool</span>
          <select className="ss-select" value={toolBody} onChange={(e) => setToolBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <label className="ss-check-row">
          <input type="checkbox" checked={keepTools} onChange={(e) => setKeepTools(e.target.checked)} />
          <span>Keep tools</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== SPLIT ====================
  if (kind === 'split') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.split_body',
              { body: targetBody, plane: mapPlaneToSC(splitPlane), name: title },
              `Split ${targetBody}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Split plane</span>
          <select className="ss-select" value={splitPlane} onChange={(e) => setSplitPlane(e.target.value)}>
            <option value="Top">Top (XY)</option>
            <option value="Front">Front (XZ)</option>
            <option value="Right">Right (YZ)</option>
          </select>
        </div>
      </FeatureDialog>
    );
  }

  // ==================== TRANSFORM ====================
  if (kind === 'transform') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.move',
              {
                bodies: [targetBody],
                translate: [Number(txX) || 0, Number(txY) || 0, Number(txZ) || 0],
                copy: txCopy,
                name: title,
              },
              txCopy ? `Copied ${targetBody}` : `Moved ${targetBody}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <NumField label="ΔX" value={txX} unit={state.doc.units} onChange={setTxX} />
        <NumField label="ΔY" value={txY} unit={state.doc.units} onChange={setTxY} />
        <NumField label="ΔZ" value={txZ} unit={state.doc.units} onChange={setTxZ} />
        <label className="ss-check-row">
          <input type="checkbox" checked={txCopy} onChange={(e) => setTxCopy(e.target.checked)} />
          <span>Copy part</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== DELETE PART / DELETE FACE / MOVE FACE ====================
  if (kind === 'deletePart') {
    const names = selBodies.length ? selBodies.map((b) => b.id) : targetBody ? [targetBody] : [];
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || names.length === 0}
        onConfirm={() =>
          run(async () => {
            await onRunCommand('solid.remove', { bodies: names, name: title }, `Deleted ${names.join(', ')}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
      </FeatureDialog>
    );
  }

  if (kind === 'deleteFace') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || selFaces.length === 0}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'face.delete',
              { faces: selFaces.map((f) => f.id), body: selFaces[0]?.body, heal: true, name: title },
              `Applied ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <SelectionBox label="Faces to delete" items={selFaces} emptyText="Click faces…" onRemove={onRemoveSelection} />
      </FeatureDialog>
    );
  }

  if (kind === 'moveFace') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || selFaces.length === 0}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.offset_face',
              {
                faces: selFaces.map((f) => f.id),
                distance: flip ? -Math.abs(Number(moveDist) || 5) : Math.abs(Number(moveDist) || 5),
                body: selFaces[0]?.body,
                name: title,
              },
              `Applied ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <SelectionBox label="Faces to offset" items={selFaces} emptyText="Click faces…" onRemove={onRemoveSelection} />
        <div className="ss-field-row">
          <NumField label="Offset" value={moveDist} unit={state.doc.units} onChange={setMoveDist} />
          <button type="button" className="ss-flip-btn" title="Flip direction" onClick={() => setFlip((v) => !v)}>
            <Icon name="flip" size={13} />
          </button>
        </div>
      </FeatureDialog>
    );
  }

  // ==================== MIRROR ====================
  if (kind === 'mirror') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            const planeParam = selFaces[0]?.point ? { face: selFaces[0].point } : mapPlaneToSC(mirrorPlane);
            await onRunCommand(
              'solid.mirror',
              { bodies: [targetBody], plane: planeParam, combine: mirrorCombine, name: title },
              `Mirrored ${targetBody}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Mirror plane</span>
          <select className="ss-select" value={mirrorPlane} onChange={(e) => setMirrorPlane(e.target.value)}>
            <option value="Top">Top (XY)</option>
            <option value="Front">Front (XZ)</option>
            <option value="Right">Right (YZ)</option>
          </select>
        </div>
        <label className="ss-check-row">
          <input type="checkbox" checked={mirrorCombine} onChange={(e) => setMirrorCombine(e.target.checked)} />
          <span>Merge with original</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== PATTERNS ====================
  if (kind === 'linearPattern') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            const dir = patDir === 'x' ? [1, 0, 0] : patDir === 'y' ? [0, 1, 0] : [0, 0, 1];
            await onRunCommand(
              'solid.pattern.rectangular',
              { bodies: [targetBody], dir1: dir, spacing1: Number(patSpacing) || 25, count1: Math.max(2, Number(patCount) || 2), name: title },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Direction</span>
          <select className="ss-select" value={patDir} onChange={(e) => setPatDir(e.target.value as 'x' | 'y' | 'z')}>
            <option value="x">X axis</option>
            <option value="y">Y axis</option>
            <option value="z">Z axis</option>
          </select>
        </div>
        <NumField label="Distance" value={patSpacing} unit={state.doc.units} onChange={setPatSpacing} />
        <NumField label="Instance count" value={patCount} unit="" onChange={setPatCount} />
      </FeatureDialog>
    );
  }

  if (kind === 'circularPattern') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.pattern.circular',
              { bodies: [targetBody], axis: axisChoice, count: Math.max(2, Number(patCount) || 3), angle: Number(revolveAngle) || 360, name: title },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select className="ss-select" value={targetBody} onChange={(e) => setTargetBody(e.target.value)}>
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Axis</span>
          <select className="ss-select" value={axisChoice} onChange={(e) => setAxisChoice(e.target.value)}>
            <option value="Z">Z axis</option>
            <option value="X">X axis</option>
            <option value="Y">Y axis</option>
          </select>
        </div>
        <NumField label="Angle" value={revolveAngle} unit="deg" onChange={setRevolveAngle} />
        <NumField label="Instance count" value={patCount} unit="" onChange={setPatCount} />
      </FeatureDialog>
    );
  }

  // ==================== PLANE ====================
  if (kind === 'plane') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            const base = selFaces[0]?.point ? { face: selFaces[0].point } : mapPlaneToSC(planeName);
            await onRunCommand(
              'construct.plane.offset',
              { base, offset: Number(planeOffset) || 25, reverse: flip, name: title },
              `Created ${title}`
            );
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <SelectionBox
          label="Base plane / face"
          items={selFaces}
          emptyText={`Default: ${planeName} (or click a face)`}
          onRemove={onRemoveSelection}
        />
        <div className="ss-field-row">
          <span className="ss-field-label">Default</span>
          <select className="ss-select" value={planeName} onChange={(e) => setPlaneName(e.target.value)}>
            <option value="Top">Top (XY)</option>
            <option value="Front">Front (XZ)</option>
            <option value="Right">Right (YZ)</option>
          </select>
        </div>
        <NumField label="Offset distance" value={planeOffset} unit={state.doc.units} onChange={setPlaneOffset} />
        <label className="ss-check-row">
          <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
          <span>Flip normal</span>
        </label>
      </FeatureDialog>
    );
  }

  // ==================== VARIABLE TABLE ====================
  if (kind === 'variables') {
    return (
      <FeatureDialog title="Variable table (x)" wide hideConfirm error={error} onCancel={onClose}>
        <div className="ss-field-row" style={{ gap: 4 }}>
          <input
            type="text"
            className="ss-filter-input"
            placeholder="name"
            value={varName}
            onChange={(e) => setVarName(e.target.value)}
            style={{ width: 90 }}
          />
          <input
            type="text"
            className="ss-filter-input"
            placeholder="e.g. 25 mm"
            value={varExpr}
            onChange={(e) => setVarExpr(e.target.value)}
          />
          <button
            type="button"
            className="ss-primary-btn"
            style={{ height: 28, padding: '0 8px' }}
            disabled={!varName.trim()}
            onClick={() =>
              run(async () => {
                const res = await api.manageParameter({ action: 'add', name: varName.trim(), expression: varExpr.trim() });
                onStateUpdate(res.state);
                setVarName('');
                onToast(`Added variable #${varName.trim()}`);
              })
            }
          >
            Add
          </button>
        </div>
        <div className="ss-var-table">
          {state.params.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--ss-text-muted)', padding: '6px 2px' }}>No variables yet.</div>
          ) : (
            state.params.map((p) => (
              <div key={p.name} className="ss-var-row">
                <span style={{ fontFamily: 'var(--ss-font-mono)', overflow: 'hidden', textOverflow: 'ellipsis' }}>#{p.name}</span>
                <input
                  type="text"
                  className="ss-filter-input"
                  style={{ height: 22, fontSize: 11, fontFamily: 'var(--ss-font-mono)' }}
                  defaultValue={p.expression}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (next && next !== p.expression) {
                      run(async () => {
                        const res = await api.manageParameter({ action: 'change', name: p.name, expression: next });
                        onStateUpdate(res.state);
                      });
                    }
                  }}
                />
                <button
                  type="button"
                  className="ss-icon-btn"
                  style={{ width: 22, height: 22 }}
                  title={`Delete ${p.name}`}
                  onClick={() =>
                    run(async () => {
                      const res = await api.manageParameter({ action: 'delete', name: p.name });
                      onStateUpdate(res.state);
                    })
                  }
                >
                  <Icon name="x" size={11} />
                </button>
              </div>
            ))
          )}
        </div>
      </FeatureDialog>
    );
  }

  // ==================== SETTINGS & THEMES ====================
  if (kind === 'settings') {
    return (
      <FeatureDialog title="Settings & Themes" wide hideConfirm onCancel={onClose}>
        <div style={{ fontSize: 11, color: 'var(--ss-text-secondary)', fontWeight: 600 }}>Color theme</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {THEME_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`ss-theme-card ${themeConfig.presetId === p.id ? 'active' : ''}`}
              onClick={() => onThemeChange({ presetId: p.id })}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 600 }}>
                <span>{p.label}</span>
                <span style={{ width: 14, height: 14, borderRadius: '50%', background: p.vars['--ss-accent'], border: '1px solid rgba(255,255,255,0.4)' }} />
              </div>
              <span style={{ fontSize: 11, color: 'var(--ss-text-muted)' }}>{p.description}</span>
            </button>
          ))}
        </div>

        <div style={{ fontSize: 11, color: 'var(--ss-text-secondary)', fontWeight: 600, marginTop: 4 }}>Custom accent color</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {ACCENT_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              style={{
                width: 22,
                height: 22,
                borderRadius: 3,
                background: hex,
                border: themeConfig.customAccent === hex ? '2px solid #fff' : '1px solid var(--ss-border)',
                cursor: 'pointer',
              }}
              onClick={() => onThemeChange({ ...themeConfig, customAccent: hex })}
            />
          ))}
          <input
            type="color"
            title="Pick any accent color"
            value={themeConfig.customAccent || '#68b873'}
            onChange={(e) => onThemeChange({ ...themeConfig, customAccent: e.target.value })}
          />
          <button
            type="button"
            className="ss-secondary-btn"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => onThemeChange({ presetId: themeConfig.presetId })}
          >
            Reset
          </button>
        </div>
      </FeatureDialog>
    );
  }

  // ==================== APPEARANCES ====================
  if (kind === 'appearances') {
    return (
      <FeatureDialog title="Appearances" hideConfirm onCancel={onClose}>
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select
            className="ss-select"
            value={appearBody}
            onChange={(e) => {
              const name = e.target.value;
              setAppearBody(name);
              const b = state.bodies.find((x) => x.name === name);
              if (b) { setAppearColor(b.color); setAppearOpacity(b.opacity); }
            }}
          >
            {state.bodies.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {DEFAULT_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              style={{
                width: 22, height: 22, borderRadius: 3, background: hex,
                border: appearColor === hex ? '2px solid #fff' : '1px solid var(--ss-border)',
                cursor: 'pointer',
              }}
              onClick={async () => {
                setAppearColor(hex);
                if (!appearBody) return;
                const { state: next } = await api.updateMeta({ setBodyColor: { name: appearBody, color: hex } });
                onStateUpdate(next);
              }}
            />
          ))}
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Custom</span>
          <input
            type="color"
            value={appearColor}
            onChange={async (e) => {
              const hex = e.target.value;
              setAppearColor(hex);
              if (!appearBody) return;
              const { state: next } = await api.updateMeta({ setBodyColor: { name: appearBody, color: hex } });
              onStateUpdate(next);
            }}
          />
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Opacity</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={appearOpacity}
            onChange={async (e) => {
              const op = Number(e.target.value);
              setAppearOpacity(op);
              if (!appearBody) return;
              const { state: next } = await api.updateMeta({ setBodyOpacity: { name: appearBody, opacity: op } });
              onStateUpdate(next);
            }}
          />
        </div>
      </FeatureDialog>
    );
  }

  // ==================== SECTION VIEW ====================
  if (kind === 'sectionView') {
    return (
      <FeatureDialog title="Section view" hideConfirm onCancel={onClose}>
        <label className="ss-check-row">
          <input type="checkbox" checked={sectionEnabled} onChange={(e) => onSectionChange({ enabled: e.target.checked })} />
          <span>Enable section cut</span>
        </label>
        <div className="ss-field-row">
          <span className="ss-field-label">Axis</span>
          <select className="ss-select" value={sectionAxis} onChange={(e) => onSectionChange({ axis: e.target.value as 'x' | 'y' | 'z' })}>
            <option value="x">Right (X)</option>
            <option value="y">Front (Y)</option>
            <option value="z">Top (Z)</option>
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Offset ({sectionOffset} mm)</span>
        </div>
        <input
          type="range"
          min={-80}
          max={80}
          step={1}
          value={sectionOffset}
          onChange={(e) => onSectionChange({ offset: Number(e.target.value) })}
        />
      </FeatureDialog>
    );
  }

  // ==================== MEASURE / MASS PROPS ====================
  if (kind === 'measure') {
    return (
      <FeatureDialog title="Measure" wide hideConfirm onCancel={onClose}>
        <div style={{ fontSize: 12, color: 'var(--ss-text-secondary)' }}>
          Units: <strong>{state.doc.units}</strong> · Bodies: <strong>{state.bodies.length}</strong>
        </div>
        <pre style={{ margin: 0, maxHeight: 240, overflow: 'auto', fontSize: 11, background: '#202220', padding: 8, borderRadius: 3 }}>
          {measureData ? JSON.stringify(measureData, null, 2) : 'No geometry to measure yet.'}
        </pre>
      </FeatureDialog>
    );
  }

  if (kind === 'massProps') {
    return (
      <FeatureDialog title="Mass properties" wide hideConfirm onCancel={onClose}>
        <pre style={{ margin: 0, maxHeight: 260, overflow: 'auto', fontSize: 11, background: '#202220', padding: 8, borderRadius: 3 }}>
          {state.massProperties ? JSON.stringify(state.massProperties, null, 2) : 'Create a solid part to calculate mass properties.'}
        </pre>
      </FeatureDialog>
    );
  }

  // ==================== EXPORT / OPEN-SAVE / DETAILS ====================
  if (kind === 'export') {
    return (
      <FeatureDialog
        title="Export"
        wide
        error={error}
        confirmDisabled={busy}
        onConfirm={() =>
          run(async () => {
            const res = await api.exportFile(exportFormat, exportPath || undefined, 'standard');
            setLastExportPath(res.path);
            onToast(`Exported ${res.format.toUpperCase()} → ${res.path}`);
          })
        }
        onCancel={onClose}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Format</span>
          <select
            className="ss-select"
            value={exportFormat}
            onChange={(e) => {
              const fmt = e.target.value as 'step' | 'stl' | '3mf' | 'obj';
              setExportFormat(fmt);
              setExportPath(`${state.doc.name}.${fmt}`);
            }}
          >
            <option value="step">STEP (.step)</option>
            <option value="stl">STL (.stl)</option>
            <option value="3mf">3MF (.3mf)</option>
            <option value="obj">OBJ (.obj)</option>
          </select>
        </div>
        <div className="ss-field-row">
          <span className="ss-field-label">Path</span>
          <input type="text" className="ss-filter-input" value={exportPath} onChange={(e) => setExportPath(e.target.value)} />
        </div>
        {lastExportPath ? (
          <a
            href={`/api/file/download?path=${encodeURIComponent(lastExportPath)}`}
            className="ss-secondary-btn"
            style={{ justifyContent: 'center', textDecoration: 'none' }}
          >
            Download {lastExportPath.split(/[\\/]/).pop()}
          </a>
        ) : null}
      </FeatureDialog>
    );
  }

  if (kind === 'openSave') {
    return (
      <FeatureDialog title="Projects (.sc)" wide error={error} hideConfirm onCancel={onClose}>
        <div className="ss-field-row">
          <input type="text" className="ss-filter-input" value={browseDir} onChange={(e) => setBrowseDir(e.target.value)} />
          <button
            type="button"
            className="ss-secondary-btn"
            onClick={() => run(async () => { const d = await api.listProjects(browseDir); setBrowseDir(d.dir); setProjectFiles(d.files); })}
          >
            List
          </button>
        </div>
        <div className="ss-field-row">
          <input type="text" className="ss-filter-input" value={savePath} onChange={(e) => setSavePath(e.target.value)} />
          <button
            type="button"
            className="ss-primary-btn"
            onClick={() =>
              run(async () => {
                const res = await api.saveFile(savePath);
                onStateUpdate(res.state);
                onToast(`Saved ${res.path}`);
                const d = await api.listProjects(browseDir);
                setProjectFiles(d.files);
              })
            }
          >
            Save As
          </button>
        </div>
        <div style={{ maxHeight: 190, overflowY: 'auto', border: '1px solid var(--ss-border-subtle)', borderRadius: 2 }}>
          {projectFiles.length === 0 ? (
            <div style={{ padding: 10, fontSize: 11, color: 'var(--ss-text-muted)' }}>No CAD files in {browseDir}</div>
          ) : (
            projectFiles.map((f) => (
              <div
                key={f.path}
                className="ss-tree-row"
                onClick={() =>
                  run(async () => {
                    const res = await api.openFile(f.path);
                    onStateUpdate(res.state);
                    onToast(`Opened ${f.name}`);
                    onClose();
                  })
                }
              >
                <Icon name="part" size={14} />
                <span className="ss-tree-label">{f.name}</span>
                <span style={{ fontSize: 10, color: 'var(--ss-text-muted)' }}>{Math.max(1, Math.round(f.size / 1024))} KB</span>
              </div>
            ))
          )}
        </div>
      </FeatureDialog>
    );
  }

  return (
    <FeatureDialog title="Document details" wide hideConfirm onCancel={onClose}>
      <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div><strong>Name:</strong> {state.doc.name}</div>
        <div><strong>Units:</strong> {state.doc.units} (metric default)</div>
        <div><strong>Revision:</strong> {state.doc.revision}</div>
        <div><strong>File:</strong> {state.doc.path || '(unsaved)'}</div>
        <div><strong>Default folder:</strong> <span style={{ fontFamily: 'var(--ss-font-mono)', fontSize: 11 }}>{state.doc.defaultProjectsDir}</span></div>
        <div><strong>Backend:</strong> {state.engine.backend} v{state.engine.version}</div>
      </div>
    </FeatureDialog>
  );
};

interface SearchPaletteProps {
  onClose: () => void;
  onSelect: (kind: DialogKind) => void;
  onAction: (id: string) => void;
}

const PALETTE_ITEMS: Array<{ label: string; group: string; kind?: DialogKind; action?: string; hint?: string }> = [
  { label: 'Sketch', group: 'Create', kind: 'sketch' },
  { label: 'Extrude', group: 'Create', kind: 'extrude', hint: 'E' },
  { label: 'Revolve', group: 'Create', kind: 'revolve' },
  { label: 'Sweep', group: 'Create', kind: 'sweep' },
  { label: 'Loft', group: 'Create', kind: 'loft' },
  { label: 'Thicken', group: 'Create', kind: 'thicken' },
  { label: 'Fillet', group: 'Modify', kind: 'fillet', hint: 'Shift+F' },
  { label: 'Chamfer', group: 'Modify', kind: 'chamfer' },
  { label: 'Draft', group: 'Modify', kind: 'draft' },
  { label: 'Rib', group: 'Modify', kind: 'rib' },
  { label: 'Shell', group: 'Modify', kind: 'shell' },
  { label: 'Hole', group: 'Modify', kind: 'hole' },
  { label: 'Boolean (Union/Subtract/Intersect)', group: 'Modify', kind: 'boolean' },
  { label: 'Split part', group: 'Modify', kind: 'split' },
  { label: 'Transform (Move/Copy)', group: 'Modify', kind: 'transform' },
  { label: 'Delete part', group: 'Modify', kind: 'deletePart' },
  { label: 'Delete face', group: 'Direct Edit', kind: 'deleteFace' },
  { label: 'Move / Offset face', group: 'Direct Edit', kind: 'moveFace' },
  { label: 'Mirror', group: 'Pattern', kind: 'mirror' },
  { label: 'Linear pattern', group: 'Pattern', kind: 'linearPattern' },
  { label: 'Circular pattern', group: 'Pattern', kind: 'circularPattern' },
  { label: 'Offset Plane', group: 'Construct', kind: 'plane' },
  { label: 'Variable table (x)', group: 'Parametric', kind: 'variables' },
  { label: 'Appearances', group: 'View', kind: 'appearances' },
  { label: 'Settings & Themes', group: 'System', kind: 'settings' },
  { label: 'Measure', group: 'Inspect', kind: 'measure' },
  { label: 'Mass properties', group: 'Inspect', kind: 'massProps' },
  { label: 'Section view', group: 'View', kind: 'sectionView' },
  { label: 'Export STEP / STL / 3MF / OBJ', group: 'File', kind: 'export' },
  { label: 'Open / Save Project (.sc)', group: 'File', kind: 'openSave' },
  { label: 'Zoom to fit', group: 'View', action: 'fit', hint: 'F' },
  { label: 'Isometric view', group: 'View', action: 'iso', hint: 'Shift+7' },
  { label: 'Quick 40×25×15 mm Test Box', group: 'Demo', action: 'demoBox' },
];

export const SearchPalette: React.FC<SearchPaletteProps> = ({ onClose, onSelect, onAction }) => {
  const [query, setQuery] = useState('');
  const filtered = PALETTE_ITEMS.filter((i) =>
    `${i.label} ${i.group}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div className="ss-palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          type="text"
          autoFocus
          placeholder="Search tools & commands…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && filtered[0]) {
              if (filtered[0].kind) onSelect(filtered[0].kind);
              else if (filtered[0].action) onAction(filtered[0].action);
              onClose();
            }
          }}
        />
        <div className="ss-palette-list">
          {filtered.map((item) => (
            <button
              key={item.label}
              type="button"
              className="ss-menu-item"
              onClick={() => {
                if (item.kind) onSelect(item.kind);
                else if (item.action) onAction(item.action);
                onClose();
              }}
            >
              <span>{item.label}</span>
              <span className="ss-menu-meta">{item.hint || item.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
