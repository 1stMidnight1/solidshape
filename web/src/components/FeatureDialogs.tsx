import React, { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { FeatureDialog } from './FeatureDialog';
import { api } from '../api';
import type { AppState, DialogKind, SelectionItem } from '../types';

interface ActiveDialogProps {
  kind: DialogKind;
  state: AppState;
  selectedItems: SelectionItem[];
  sectionAxis: 'x' | 'y' | 'z';
  sectionOffset: number;
  sectionEnabled: boolean;
  onSectionChange: (cfg: { enabled?: boolean; axis?: 'x' | 'y' | 'z'; offset?: number }) => void;
  onRemoveSelection: (idx: number) => void;
  onClearSelection: () => void;
  onClose: () => void;
  onRunCommand: (command: string, params: Record<string, unknown>, successMsg?: string) => Promise<void>;
  onStateUpdate: (state: AppState) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const DEFAULT_SWATCHES = ['#7aa3c4', '#4d82b8', '#68b07b', '#e0a24c', '#cf5c5c', '#9d7cc7', '#cfd8dc', '#5f6770'];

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

export const ActiveFeatureDialog: React.FC<ActiveDialogProps> = ({
  kind,
  state,
  selectedItems,
  sectionAxis,
  sectionOffset,
  sectionEnabled,
  onSectionChange,
  onRemoveSelection,
  onClearSelection,
  onClose,
  onRunCommand,
  onStateUpdate,
  onToast,
}) => {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Common feature state
  const [title, setTitle] = useState('');
  const [modeTab, setModeTab] = useState<'solid' | 'surface' | 'thin'>('solid');
  const [opTab, setOpTab] = useState<'new' | 'add' | 'remove' | 'intersect'>('new');
  const [planeName, setPlaneName] = useState('Top');
  const [depth, setDepth] = useState('25');
  const [symmetric, setSymmetric] = useState(false);
  const [flip, setFlip] = useState(false);
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [draftAngle, setDraftAngle] = useState('3');
  const [revolveAngle, setRevolveAngle] = useState('360');
  const [fullRevolve, setFullRevolve] = useState(true);
  const [axisChoice, setAxisChoice] = useState('X');
  const [radius, setRadius] = useState('2');
  const [chamferDist, setChamferDist] = useState('2');
  const [chamferDist2, setChamferDist2] = useState('2');
  const [chamferTwo, setChamferTwo] = useState(false);
  const [shellThick, setShellThick] = useState('2');
  const [keepTools, setKeepTools] = useState(false);
  const [boolOp, setBoolOp] = useState<'join' | 'cut' | 'intersect'>('join');
  const [targetBody, setTargetBody] = useState(state.bodies[0]?.name || '');
  const [toolBody, setToolBody] = useState(state.bodies[1]?.name || state.bodies[0]?.name || '');
  const [mirrorPlane, setMirrorPlane] = useState('Front');
  const [patDir, setPatDir] = useState<'x' | 'y' | 'z'>('x');
  const [patSpacing, setPatSpacing] = useState('25');
  const [patCount, setPatCount] = useState('3');
  const [planeOffset, setPlaneOffset] = useState('25');
  const [showConstraints, setShowConstraints] = useState(true);

  // Measure & File / Export state
  const [measureData, setMeasureData] = useState<unknown>(null);
  const [exportFormat, setExportFormat] = useState<'step' | 'stl' | '3mf' | 'obj'>('step');
  const [exportPath, setExportPath] = useState('');
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);
  const [savePath, setSavePath] = useState('');
  const [browseDir, setBrowseDir] = useState(state.doc.defaultProjectsDir);
  const [projectFiles, setProjectFiles] = useState<Array<{ name: string; path: string; size: number; modifiedAt: string }>>([]);
  const [appearBody, setAppearBody] = useState(state.bodies[0]?.name || '');
  const [appearColor, setAppearColor] = useState('#7aa3c4');
  const [appearOpacity, setAppearOpacity] = useState(1);

  useEffect(() => {
    setError(null);
    const defaults: Record<DialogKind, string> = {
      sketch: state.activeSketch ? `Sketch ${state.activeSketch}` : `Sketch ${state.sketches.length + 1}`,
      extrude: `Extrude ${state.timeline.length + 1}`,
      revolve: `Revolve ${state.timeline.length + 1}`,
      fillet: `Fillet ${state.timeline.length + 1}`,
      chamfer: `Chamfer ${state.timeline.length + 1}`,
      shell: `Shell ${state.timeline.length + 1}`,
      boolean: `Boolean ${state.timeline.length + 1}`,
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
      sectionView: 'Section view',
    };
    setTitle(defaults[kind]);
    if (state.bodies[0]) {
      setTargetBody(state.bodies[0].name);
      setAppearBody(state.bodies[0].name);
      setAppearColor(state.bodies[0].color || '#7aa3c4');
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
  }, [kind]);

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

  const mapPlaneToSC = (name: string) => {
    if (name === 'Front') return 'XZ';
    if (name === 'Right') return 'YZ';
    return 'XY';
  };

  const mapOpToSC = (op: string) => {
    if (op === 'add') return 'join';
    if (op === 'remove') return 'cut';
    if (op === 'intersect') return 'intersect';
    return 'new_body';
  };

  const selPlane = selectedItems.find((s) => s.kind === 'plane')?.id;
  const selFaces = selectedItems.filter((s) => s.kind === 'face');
  const selEdges = selectedItems.filter((s) => s.kind === 'edge');

  const previewFooter = (
    <>
      <input type="range" min={10} max={100} defaultValue={100} title="Preview opacity" />
      <span style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>Final</span>
    </>
  );

  if (kind === 'sketch') {
    const activePlane = selPlane || planeName;
    const isEditing = state.activeSketch != null;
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
              await onRunCommand('sketch.create', { plane: mapPlaneToSC(activePlane), name: title }, `Created ${title}`);
            }
          })
        }
        onCancel={() =>
          run(async () => {
            if (isEditing) {
              await onRunCommand('sketch.cancel', {}, 'Sketch cancelled');
            }
            onClose();
          })
        }
        footer={previewFooter}
      >
        {!isEditing ? (
          <>
            <div className="ss-field-row">
              <span className="ss-field-label">Sketch plane</span>
              <select className="ss-select" value={activePlane} onChange={(e) => setPlaneName(e.target.value)}>
                <option value="Top">Top (XY)</option>
                <option value="Front">Front (XZ)</option>
                <option value="Right">Right (YZ)</option>
              </select>
            </div>
            <div style={{ fontSize: 11, color: 'var(--ss-text-muted)' }}>
              Click ✓ to enter Sketch mode on <strong>{activePlane}</strong>, then draw Line, Rectangle, Circle, or Arc in the viewport.
            </div>
          </>
        ) : (
          <div style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>
            Sketch active on plane. Curves: <strong>{(state.activeSketchDetail?.curves || []).length}</strong>. Click ✓ to finish.
          </div>
        )}
        <label className="ss-check-row">
          <input type="checkbox" checked={showConstraints} onChange={(e) => setShowConstraints(e.target.checked)} />
          <span>Show constraints</span>
        </label>
        <label className="ss-check-row" style={{ opacity: 0.55 }}>
          <input type="checkbox" disabled />
          <span>Disable imprinting (post-V1)</span>
        </label>
      </FeatureDialog>
    );
  }

  if (kind === 'extrude') {
    const latestSketch = state.sketches[state.sketches.length - 1];
    const sketchId = latestSketch?.id ?? latestSketch?.sketch;
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (state.activeSketch != null) {
              await onRunCommand('sketch.finish', {});
            }
            const params: Record<string, unknown> = {
              distance: flip ? -Math.abs(Number(depth) || 25) : Math.abs(Number(depth) || 25),
              operation: mapOpToSC(opTab),
              name: title,
            };
            if (sketchId != null) params.sketch = sketchId;
            if (symmetric) params.symmetric_offset = true;
            if (draftEnabled) params.taper = Number(draftAngle) || 0;
            if (opTab === 'new') params.body_name = `Part ${state.bodies.length + 1}`;
            if (selFaces.length > 0 && selFaces[0].body) {
              params.face = selFaces[0].id;
              params.face_body = selFaces[0].body;
            }
            const cmd = modeTab === 'surface' ? 'surface.extrude' : 'solid.extrude';
            if (modeTab === 'thin') params.thin = 2;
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
          label="Faces / sketch regions"
          items={selFaces}
          emptyText={sketchId != null ? `Latest sketch (#${sketchId})` : 'Create a sketch first'}
          onRemove={onRemoveSelection}
        />

        <div className="ss-field-row">
          <select className="ss-select" value="Blind" onChange={() => {}}>
            <option value="Blind">Blind</option>
          </select>
          <button type="button" className="ss-flip-btn" title="Flip direction" onClick={() => setFlip((v) => !v)}>
            <Icon name="flip" size={13} />
          </button>
        </div>

        <NumField label="Depth" value={depth} unit={state.doc.units} onChange={setDepth} />

        <label className="ss-check-row">
          <input type="checkbox" checked={symmetric} onChange={(e) => setSymmetric(e.target.checked)} />
          <span>Symmetric</span>
        </label>
        <label className="ss-check-row">
          <input type="checkbox" checked={draftEnabled} onChange={(e) => setDraftEnabled(e.target.checked)} />
          <span>Draft</span>
        </label>
        {draftEnabled ? <NumField label="Draft angle" value={draftAngle} unit="deg" onChange={setDraftAngle} /> : null}
      </FeatureDialog>
    );
  }

  if (kind === 'revolve') {
    const latestSketch = state.sketches[state.sketches.length - 1];
    const sketchId = latestSketch?.id ?? latestSketch?.sketch;
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (state.activeSketch != null) await onRunCommand('sketch.finish', {});
            await onRunCommand(
              'solid.revolve',
              {
                axis: axisChoice,
                angle: fullRevolve ? 360 : Number(revolveAngle) || 180,
                operation: mapOpToSC(opTab),
                name: title,
                ...(sketchId != null ? { sketch: sketchId } : {}),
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
        {!fullRevolve ? <NumField label="Angle" value={revolveAngle} unit="deg" onChange={setRevolveAngle} /> : null}
      </FeatureDialog>
    );
  }

  if (kind === 'fillet') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || selEdges.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.fillet',
              {
                edges: selEdges.map((e) =>
                  e.body != null && e.index != null
                    ? { body: e.body, index: e.index }
                    : e.point
                    ? e.point
                    : e.id
                ),
                radius: Number(radius) || 2,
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
        <NumField label="Radius" value={radius} unit={state.doc.units} onChange={setRadius} />
        <label className="ss-check-row" style={{ opacity: 0.6 }}>
          <input type="checkbox" disabled />
          <span>Variable fillet (post-V1)</span>
        </label>
      </FeatureDialog>
    );
  }

  if (kind === 'chamfer') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || selEdges.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.chamfer',
              {
                edges: selEdges.map((e) =>
                  e.body != null && e.index != null
                    ? { body: e.body, index: e.index }
                    : e.point
                    ? e.point
                    : e.id
                ),
                distance: Number(chamferDist) || 2,
                ...(chamferTwo ? { distance2: Number(chamferDist2) || 2 } : {}),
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
        <label className="ss-check-row">
          <input type="checkbox" checked={chamferTwo} onChange={(e) => setChamferTwo(e.target.checked)} />
          <span>Two distances</span>
        </label>
        <NumField label={chamferTwo ? 'Distance 1' : 'Distance'} value={chamferDist} unit={state.doc.units} onChange={setChamferDist} />
        {chamferTwo ? <NumField label="Distance 2" value={chamferDist2} unit={state.doc.units} onChange={setChamferDist2} /> : null}
      </FeatureDialog>
    );
  }

  if (kind === 'shell') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.shell',
              {
                faces: selFaces.map((f) => f.id),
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
        <SelectionBox label="Faces to remove" items={selFaces} emptyText="Click faces to open…" onRemove={onRemoveSelection} />
        <NumField label="Shell thickness" value={shellThick} unit={state.doc.units} onChange={setShellThick} />
      </FeatureDialog>
    );
  }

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

  if (kind === 'mirror') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !targetBody}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'solid.mirror',
              { bodies: [targetBody], plane: mapPlaneToSC(mirrorPlane), name: title },
              `Mirrored ${targetBody}`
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
          <span className="ss-field-label">Mirror plane</span>
          <select className="ss-select" value={mirrorPlane} onChange={(e) => setMirrorPlane(e.target.value)}>
            <option value="Top">Top (XY)</option>
            <option value="Front">Front (XZ)</option>
            <option value="Right">Right (YZ)</option>
          </select>
        </div>
      </FeatureDialog>
    );
  }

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

  if (kind === 'plane') {
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await onRunCommand(
              'construct.plane.offset',
              { base: mapPlaneToSC(planeName), offset: Number(planeOffset) || 25, reverse: flip, name: title },
              `Created ${title}`
            );
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Base plane</span>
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

  if (kind === 'appearances') {
    return (
      <FeatureDialog
        title="Appearances"
        hideConfirm
        onCancel={onClose}
      >
        <div className="ss-field-row">
          <span className="ss-field-label">Part</span>
          <select
            className="ss-select"
            value={appearBody}
            onChange={(e) => {
              const name = e.target.value;
              setAppearBody(name);
              const b = state.bodies.find((x) => x.name === name);
              if (b) {
                setAppearColor(b.color);
                setAppearOpacity(b.opacity);
              }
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
                width: 22,
                height: 22,
                borderRadius: 3,
                background: hex,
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

  if (kind === 'measure') {
    return (
      <FeatureDialog title="Measure" wide hideConfirm onCancel={onClose}>
        <div style={{ fontSize: 12, color: 'var(--ss-text-secondary)' }}>
          Units: <strong>{state.doc.units}</strong> · Bodies: <strong>{state.bodies.length}</strong>
        </div>
        <pre style={{ margin: 0, maxHeight: 240, overflow: 'auto', fontSize: 11, background: '#252525', padding: 8, borderRadius: 3 }}>
          {measureData ? JSON.stringify(measureData, null, 2) : 'No geometry to measure yet.'}
        </pre>
      </FeatureDialog>
    );
  }

  if (kind === 'massProps') {
    return (
      <FeatureDialog title="Mass properties" wide hideConfirm onCancel={onClose}>
        <pre style={{ margin: 0, maxHeight: 260, overflow: 'auto', fontSize: 11, background: '#252525', padding: 8, borderRadius: 3 }}>
          {state.massProperties ? JSON.stringify(state.massProperties, null, 2) : 'Create a solid part to calculate mass properties.'}
        </pre>
      </FeatureDialog>
    );
  }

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
          <input
            type="text"
            className="ss-filter-input"
            value={exportPath}
            onChange={(e) => setExportPath(e.target.value)}
            placeholder="Relative to projects/ or full path"
          />
        </div>
        <div style={{ fontSize: 11, color: 'var(--ss-text-muted)' }}>
          Save anywhere on the desktop compute host, or download directly to your laptop:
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
      <FeatureDialog
        title="Projects (.sc)"
        wide
        error={error}
        hideConfirm
        onCancel={onClose}
      >
        <div className="ss-field-row">
          <input
            type="text"
            className="ss-filter-input"
            value={browseDir}
            onChange={(e) => setBrowseDir(e.target.value)}
            placeholder="Folder path"
          />
          <button
            type="button"
            className="ss-secondary-btn"
            onClick={() =>
              run(async () => {
                const d = await api.listProjects(browseDir);
                setBrowseDir(d.dir);
                setProjectFiles(d.files);
              })
            }
          >
            List
          </button>
        </div>

        <div className="ss-field-row">
          <input
            type="text"
            className="ss-filter-input"
            value={savePath}
            onChange={(e) => setSavePath(e.target.value)}
            placeholder="Filename or absolute path"
          />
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
            <div style={{ padding: 10, fontSize: 11, color: 'var(--ss-text-muted)' }}>No .sc / CAD files in {browseDir}</div>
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
  { label: 'Fillet', group: 'Modify', kind: 'fillet', hint: 'Shift+F' },
  { label: 'Chamfer', group: 'Modify', kind: 'chamfer' },
  { label: 'Shell', group: 'Modify', kind: 'shell' },
  { label: 'Boolean (Union/Subtract/Intersect)', group: 'Modify', kind: 'boolean' },
  { label: 'Mirror', group: 'Pattern', kind: 'mirror' },
  { label: 'Linear pattern', group: 'Pattern', kind: 'linearPattern' },
  { label: 'Circular pattern', group: 'Pattern', kind: 'circularPattern' },
  { label: 'Offset Plane', group: 'Construct', kind: 'plane' },
  { label: 'Measure', group: 'Inspect', kind: 'measure' },
  { label: 'Mass properties', group: 'Inspect', kind: 'massProps' },
  { label: 'Section view', group: 'View', kind: 'sectionView' },
  { label: 'Appearances', group: 'View', kind: 'appearances' },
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
