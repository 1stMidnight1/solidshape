import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { FeatureDialog } from './FeatureDialog';
import { api } from '../api';
import { THEME_PRESETS, type SavedThemeConfig } from '../themes';
import type {
  AppState,
  BodySnapshot,
  DialogKind,
  PreviewArrow,
  PreviewOp,
  PreviewRequest,
  SelectionItem,
  SketchDetail,
  Vec3,
} from '../types';

export interface EditingFeatureInfo {
  id: number | string;
  name: string;
  type: string;
  position: number | null;
  raw: Record<string, unknown>;
}

export function detectDialogKindFromFeature(rawType: string, name = ''): DialogKind | null {
  const k = `${rawType} ${name}`.toLowerCase();
  if (k.includes('sketch')) return 'sketch';
  if (k.includes('extrude')) return 'extrude';
  if (k.includes('revolve')) return 'revolve';
  if (k.includes('sweep')) return 'sweep';
  if (k.includes('loft')) return 'loft';
  if (k.includes('thicken')) return 'thicken';
  if (k.includes('fillet')) return 'fillet';
  if (k.includes('chamfer')) return 'chamfer';
  if (k.includes('draft')) return 'draft';
  if (k.includes('rib')) return 'rib';
  if (k.includes('shell')) return 'shell';
  if (k.includes('hole')) return 'hole';
  if (k.includes('combine') || k.includes('bool')) return 'boolean';
  if (k.includes('split')) return 'split';
  if (k.includes('move_face') || k.includes('offset_face')) return 'moveFace';
  if (k.includes('delete_face') || k.includes('face_delete')) return 'deleteFace';
  if (k.includes('move') || k.includes('transform')) return 'transform';
  if (k.includes('remove')) return 'deletePart';
  if (k.includes('mirror')) return 'mirror';
  if (k.includes('circular')) return 'circularPattern';
  if (k.includes('pattern') || k.includes('rectangular') || k.includes('linear')) return 'linearPattern';
  if (k.includes('plane')) return 'plane';
  return null;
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
  previewOpacity: number;
  finalPreview: boolean;
  previewError?: string | null;
  previewWarning?: string | null;
  onPreviewOpacityChange: (v: number) => void;
  onFinalPreviewChange: (v: boolean) => void;
  onPreviewRequest: (req: PreviewRequest | null, arrow: PreviewArrow | null, op: PreviewOp) => void;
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
  fallbackChips?: string[];
  active?: boolean;
  emptyText?: string;
  onRemove: (idx: number) => void;
  onClearFallback?: () => void;
}> = ({ label, items, fallbackChips = [], active = true, emptyText = 'Click in viewport…', onRemove, onClearFallback }) => (
  <div className={`ss-sel-box ${active ? 'active' : ''}`}>
    <div className="ss-sel-label">{label}</div>
    {items.length === 0 && fallbackChips.length === 0 ? (
      <div className="ss-sel-empty">{emptyText}</div>
    ) : (
      <>
        {items.map((item, idx) => (
          <div key={`${item.kind}-${item.id}-${idx}`} className="ss-sel-chip">
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
            <button type="button" onClick={() => onRemove(idx)}>×</button>
          </div>
        ))}
        {items.length === 0 &&
          fallbackChips.map((lbl, idx) => (
            <div key={`orig-${idx}`} className="ss-sel-chip">
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lbl}</span>
              {onClearFallback ? <button type="button" onClick={onClearFallback}>×</button> : null}
            </div>
          ))}
      </>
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

function mapSCToPlane(name: unknown): string {
  const s = String(name || 'XY').toUpperCase();
  if (s === 'XZ' || s.includes('FRONT')) return 'Front';
  if (s === 'YZ' || s.includes('RIGHT')) return 'Right';
  return 'Top';
}

function mapOpToSC(op: string): string {
  if (op === 'add') return 'join';
  if (op === 'remove') return 'cut';
  if (op === 'intersect') return 'intersect';
  return 'new_body';
}

function mapSCToOp(op: unknown): 'new' | 'add' | 'remove' | 'intersect' {
  const s = String(op || '').toLowerCase();
  if (s === 'join' || s === 'add') return 'add';
  if (s === 'cut' || s === 'remove') return 'remove';
  if (s === 'intersect') return 'intersect';
  return 'new';
}

function expandFacesAndEdges(
  items: SelectionItem[],
  bodies: BodySnapshot[]
): Array<{ body: string; index: number } | Vec3> {
  const out: Array<{ body: string; index: number } | Vec3> = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.kind === 'edge') {
      if (item.body != null && item.index != null) {
        const key = `${item.body}:${item.index}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ body: item.body, index: item.index });
        }
      } else if (item.point) {
        out.push(item.point);
      }
    } else if (item.kind === 'face' && item.body != null && item.index != null) {
      const body = bodies.find((b) => b.name === item.body);
      if (!body) continue;
      const faceEdgeIdxs = new Set<number>();
      for (const seg of body.edgeSegments || []) {
        const fA = seg[2];
        const fB = seg[3];
        if (fA === item.index || fB === item.index) {
          // Match segment back to its polyline index
          for (const poly of body.edgePolylines || []) {
            if (faceEdgeIdxs.has(poly.index)) continue;
            if (poly.segments.some(([a, b]) =>
              Math.hypot(a[0] - seg[0][0], a[1] - seg[0][1], a[2] - seg[0][2]) < 1e-3 &&
              Math.hypot(b[0] - seg[1][0], b[1] - seg[1][1], b[2] - seg[1][2]) < 1e-3
            )) {
              faceEdgeIdxs.add(poly.index);
              break;
            }
          }
        }
      }
      for (const idx of faceEdgeIdxs) {
        const key = `${body.name}:${idx}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ body: body.name, index: idx });
        }
      }
    }
  }
  return out;
}

function getSketchNormalAndOrigin(detail: SketchDetail | null | undefined): { origin: Vec3; normal: Vec3 } | null {
  if (!detail) return null;
  if (detail.plane && typeof detail.plane === 'object' && detail.plane.origin && detail.plane.x_dir && detail.plane.y_dir) {
    const x = detail.plane.x_dir;
    const y = detail.plane.y_dir;
    const nx = x[1] * y[2] - x[2] * y[1];
    const ny = x[2] * y[0] - x[0] * y[2];
    const nz = x[0] * y[1] - x[1] * y[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    // Center origin on sketch bounding box if curves exist
    let ox = detail.plane.origin[0];
    let oy = detail.plane.origin[1];
    let oz = detail.plane.origin[2];
    const pts: Array<[number, number]> = [];
    for (const c of detail.curves || []) {
      if (c.start_at) pts.push(c.start_at);
      if (c.end_at) pts.push(c.end_at);
      if (c.center_at) pts.push(c.center_at);
    }
    if (pts.length > 0) {
      const avgU = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const avgV = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      ox += x[0] * avgU + y[0] * avgV;
      oy += x[1] * avgU + y[1] * avgV;
      oz += x[2] * avgU + y[2] * avgV;
    }
    return { origin: [ox, oy, oz], normal: [nx / len, ny / len, nz / len] };
  }
  const lbl = String(detail.plane || 'XY').toUpperCase();
  if (lbl.includes('XZ') || lbl.includes('FRONT')) return { origin: [0, 0, 0], normal: [0, 1, 0] };
  if (lbl.includes('YZ') || lbl.includes('RIGHT')) return { origin: [0, 0, 0], normal: [1, 0, 0] };
  return { origin: [0, 0, 0], normal: [0, 0, 1] };
}

function getNumericInput(raw: Record<string, unknown> | undefined, labelMatch: string): string | null {
  const inputs = Array.isArray(raw?.inputs)
    ? (raw!.inputs as Array<{ label?: string; expression?: string }>)
    : [];
  const hit = inputs.find((i) => String(i.label || '').toLowerCase().includes(labelMatch.toLowerCase()));
  return hit?.expression ?? null;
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
  previewOpacity,
  finalPreview,
  previewError,
  previewWarning,
  onPreviewOpacityChange,
  onFinalPreviewChange,
  onPreviewRequest,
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
  const [autoFlippedForRemove, setAutoFlippedForRemove] = useState(false);
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [draftAngle, setDraftAngle] = useState('3');
  const [secondEnd, setSecondEnd] = useState(false);
  const [depth2, setDepth2] = useState('10');
  const [mergeAll, setMergeAll] = useState(true);

  // Original references kept when editing an existing feature (until user clears/replaces them)
  const [origSketchId, setOrigSketchId] = useState<number | null>(null);
  const [origEdges, setOrigEdges] = useState<Array<Vec3 | { body: string; index: number }> | null>(null);
  const [origEdgeLabels, setOrigEdgeLabels] = useState<string[]>([]);
  const [origFaces, setOrigFaces] = useState<Array<Vec3 | string> | null>(null);
  const [origFaceLabels, setOrigFaceLabels] = useState<string[]>([]);
  const [origBody, setOrigBody] = useState<string | null>(null);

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

  const previewTimerRef = useRef<number | undefined>(undefined);

  // Initialize dialog fields — unified for BOTH creation AND editing!
  useEffect(() => {
    setError(null);
    setAutoFlippedForRemove(false);
    setOrigSketchId(null);
    setOrigEdges(null);
    setOrigEdgeLabels([]);
    setOrigFaces(null);
    setOrigFaceLabels([]);
    setOrigBody(null);

    if (editingFeature) {
      const raw = editingFeature.raw || {};
      const def = (raw.definition || {}) as Record<string, any>;
      const pickNames = (raw.pick_names || {}) as Record<string, any>;
      setTitle(editingFeature.name);

      if (kind === 'extrude') {
        const ext = (def.extent || {}) as Record<string, any>;
        const op = mapSCToOp(def.operation);
        setOpTab(op);
        setModeTab(def.thin ? 'thin' : 'solid');
        setThinThick(String(def.thickness ?? 2));
        setEndType(ext.through_all ? 'through_all' : ext.to_next ? 'to_next' : 'blind');
        setDepth(String(ext.distance ?? getNumericInput(raw, 'Distance') ?? 25));
        setSymmetric(ext.direction === 'symmetric');
        setFlip(ext.direction === 'negative');
        setSecondEnd(ext.distance2 != null);
        setDepth2(String(ext.distance2 ?? 10));
        setUseStartOffset(def.start_offset != null && Number(def.start_offset) !== 0);
        setStartOffset(String(def.start_offset ?? 0));
        setDraftEnabled(def.taper != null && Number(def.taper) !== 0);
        setDraftAngle(String(def.taper ?? 3));
        if (def.sketch != null) setOrigSketchId(Number(def.sketch));
        if (Array.isArray(def.body_names) && def.body_names[0]) setOrigBody(String(def.body_names[0]));
        if (Array.isArray(pickNames.face_names) && pickNames.face_names.length) {
          setOrigFaceLabels(pickNames.face_names.map((n: string) => `Face (${n})`));
        } else if (def.sketch != null) {
          setOrigFaceLabels([`Sketch #${def.sketch}`]);
        }
        return;
      }

      if (kind === 'fillet') {
        setRadius(String(def.radius ?? getNumericInput(raw, 'Radius') ?? 2));
        setTangentChain(def.tangent_chain !== false);
        setAllowOverflow(def.overflow !== 'rolling_ball');
        setSmoothCorners(Boolean(def.smooth));
        if (Array.isArray(def.edges)) setOrigEdges(def.edges);
        if (Array.isArray(pickNames.edge_names) && pickNames.edge_names.length) {
          setOrigEdgeLabels(pickNames.edge_names.map((n: string) => `Edge (${n})`));
        } else if (Array.isArray(def.edges)) {
          setOrigEdgeLabels(def.edges.map((_: unknown, idx: number) => `Edge ${idx + 1}`));
        }
        return;
      }

      if (kind === 'chamfer') {
        setChamferDist(String(def.distance ?? getNumericInput(raw, 'Distance') ?? 2));
        setChamferDist2(String(def.distance2 ?? 2));
        setChamferAngle(String(def.angle ?? 45));
        setChamferMode(def.distance2 != null ? 'two' : def.angle != null ? 'angle' : 'equal');
        setTangentChain(def.tangent_chain !== false);
        setFlip(Boolean(def.flip));
        if (Array.isArray(def.edges)) setOrigEdges(def.edges);
        if (Array.isArray(pickNames.edge_names) && pickNames.edge_names.length) {
          setOrigEdgeLabels(pickNames.edge_names.map((n: string) => `Edge (${n})`));
        } else if (Array.isArray(def.edges)) {
          setOrigEdgeLabels(def.edges.map((_: unknown, idx: number) => `Edge ${idx + 1}`));
        }
        return;
      }

      if (kind === 'shell') {
        setShellThick(String(def.thickness ?? getNumericInput(raw, 'Thickness') ?? 2));
        setShellHollow(Array.isArray(def.faces) && def.faces.length === 0);
        if (def.body) setOrigBody(String(def.body));
        if (Array.isArray(def.faces)) setOrigFaces(def.faces);
        if (Array.isArray(pickNames.face_names) && pickNames.face_names.length) {
          setOrigFaceLabels(pickNames.face_names.map((n: string) => `Face (${n})`));
        }
        return;
      }

      if (kind === 'revolve') {
        setOpTab(mapSCToOp(def.operation));
        const ang = Number(def.angle ?? getNumericInput(raw, 'Angle') ?? 360);
        setFullRevolve(Math.abs(ang - 360) < 0.01);
        setRevolveAngle(String(ang));
        if (def.axis) setAxisChoice(String(def.axis));
        if (def.sketch != null) {
          setOrigSketchId(Number(def.sketch));
          setOrigFaceLabels([`Sketch #${def.sketch}`]);
        }
        return;
      }

      if (kind === 'plane') {
        setPlaneOffset(String(def.plane?.distance ?? getNumericInput(raw, 'Offset') ?? 25));
        if (def.plane?.base?.name) setPlaneName(mapSCToPlane(def.plane.base.name));
        return;
      }

      if (kind === 'mirror') {
        setMirrorCombine(Boolean(def.combine));
        if (def.plane) setMirrorPlane(mapSCToPlane(def.plane));
        if (Array.isArray(def.bodies) && def.bodies[0]) setTargetBody(String(def.bodies[0]));
        return;
      }

      if (kind === 'linearPattern') {
        setPatSpacing(String(def.spacing1 ?? getNumericInput(raw, 'Spacing') ?? 25));
        setPatCount(String(def.count1 ?? getNumericInput(raw, 'Count') ?? 3));
        if (Array.isArray(def.bodies) && def.bodies[0]) setTargetBody(String(def.bodies[0]));
        return;
      }

      if (kind === 'circularPattern') {
        setRevolveAngle(String(def.angle ?? 360));
        setPatCount(String(def.count ?? 3));
        if (def.axis) setAxisChoice(String(def.axis));
        if (Array.isArray(def.bodies) && def.bodies[0]) setTargetBody(String(def.bodies[0]));
        return;
      }

      if (kind === 'boolean') {
        if (def.operation) setBoolOp(def.operation);
        if (def.target) setTargetBody(String(def.target));
        if (Array.isArray(def.tools) && def.tools[0]) setToolBody(String(def.tools[0]));
        setKeepTools(Boolean(def.keep_tools));
        return;
      }

      if (kind === 'transform') {
        if (Array.isArray(def.translate)) {
          setTxX(String(def.translate[0] ?? 0));
          setTxY(String(def.translate[1] ?? 0));
          setTxZ(String(def.translate[2] ?? 0));
        }
        setTxCopy(Boolean(def.copy));
        if (Array.isArray(def.bodies) && def.bodies[0]) setTargetBody(String(def.bodies[0]));
        return;
      }

      if (kind === 'hole') {
        setHoleDia(String(def.diameter ?? getNumericInput(raw, 'Diameter') ?? 6));
        setHoleDepth(String(def.depth ?? getNumericInput(raw, 'Depth') ?? 15));
        return;
      }

      if (kind === 'draft') {
        setDraftFaceAngle(String(def.angle ?? getNumericInput(raw, 'Angle') ?? 5));
        return;
      }

      if (kind === 'moveFace') {
        const d = Number(def.distance ?? getNumericInput(raw, 'Distance') ?? 5);
        setMoveDist(String(Math.abs(d)));
        setFlip(d < 0);
        return;
      }
      return;
    }

    const countKind = (match: string) =>
      state.timeline.filter((t) => `${t.type || ''} ${t.command || ''} ${t.name}`.toLowerCase().includes(match)).length + 1;

    const defaults: Record<DialogKind, string> = {
      sketch: state.activeSketch ? `Sketch ${state.activeSketch}` : `Sketch ${state.sketches.length + 1}`,
      extrude: `Extrude ${countKind('extrude')}`,
      revolve: `Revolve ${countKind('revolve')}`,
      sweep: `Sweep ${countKind('sweep')}`,
      loft: `Loft ${countKind('loft')}`,
      thicken: `Thicken ${countKind('thicken')}`,
      fillet: `Fillet ${countKind('fillet')}`,
      chamfer: `Chamfer ${countKind('chamfer')}`,
      draft: `Draft ${countKind('draft')}`,
      rib: `Rib ${countKind('rib')}`,
      shell: `Shell ${countKind('shell')}`,
      hole: `Hole ${countKind('hole')}`,
      boolean: `Boolean ${countKind('bool') + countKind('combine') - 1}`,
      split: `Split ${countKind('split')}`,
      transform: `Transform ${countKind('move') + countKind('transform') - 1}`,
      deletePart: `Delete part ${countKind('remove')}`,
      deleteFace: `Delete face ${countKind('delete_face')}`,
      moveFace: `Move face ${countKind('offset_face')}`,
      mirror: `Mirror ${countKind('mirror')}`,
      linearPattern: `Linear pattern ${countKind('rectangular') + countKind('linear') - 1}`,
      circularPattern: `Circular pattern ${countKind('circular')}`,
      plane: `Plane ${countKind('plane')}`,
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

    if (kind === 'extrude') {
      const hasFace = selectedItems.some((i) => i.kind === 'face');
      setOpTab(hasFace ? 'add' : 'new');
      setFlip(false);
      setSymmetric(false);
      setSecondEnd(false);
      setDraftEnabled(false);
      setUseStartOffset(false);
      setEndType('blind');
      setModeTab('solid');
      setDepth('25');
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

  const selPlane = useMemo(() => selectedItems.find((s) => s.kind === 'plane'), [selectedItems]);
  const selFaces = useMemo(() => selectedItems.filter((s) => s.kind === 'face'), [selectedItems]);
  const selEdges = useMemo(() => selectedItems.filter((s) => s.kind === 'edge'), [selectedItems]);
  const selBodies = useMemo(() => selectedItems.filter((s) => s.kind === 'body'), [selectedItems]);
  const selSketches = useMemo(() => selectedItems.filter((s) => s.kind === 'sketch'), [selectedItems]);

  const resolvedEdges = useMemo(
    () => expandFacesAndEdges(selectedItems, state.bodies),
    [selectedItems, state.bodies]
  );
  const effectiveEdges = resolvedEdges.length > 0 ? resolvedEdges : (origEdges || []);

  const latestSketch = state.sketches[state.sketches.length - 1];
  const latestSketchId = latestSketch?.id ?? latestSketch?.sketch ?? null;
  const targetSketchId = selSketches[0]?.index ?? origSketchId ?? latestSketchId;
  const targetSketchDetail = useMemo(() => {
    if (state.activeSketchDetail && state.activeSketch != null && targetSketchId === state.activeSketch) {
      return state.activeSketchDetail;
    }
    const found = state.sketches.find((s) => (s.id ?? s.sketch) === targetSketchId);
    return found?.detail || state.activeSketchDetail || null;
  }, [state.activeSketch, state.activeSketchDetail, state.sketches, targetSketchId]);

  // Compute current live preview command payload for ALL modeling features!
  const previewSpec = useMemo<{
    command: string;
    params: Record<string, unknown>;
    op: PreviewOp;
    arrow: PreviewArrow | null;
  } | null>(() => {
    if (kind === 'extrude') {
      const hasFace = selFaces.length > 0;
      if (!hasFace && targetSketchId == null) return null;
      const distVal = Math.max(0.01, Math.abs(Number(depth) || 25));
      const params: Record<string, unknown> = {
        operation: mapOpToSC(opTab),
        name: title || 'Extrude',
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
      if (opTab === 'new') {
        params.body_name = editingFeature && origBody ? origBody : `Part ${state.bodies.length + 1}`;
      }
      if (hasFace) {
        const pts = selFaces.map((f) => f.point).filter(Boolean);
        if (pts.length === 1) {
          params.face = pts[0];
          if (selFaces[0].body) params.face_body = selFaces[0].body;
        } else if (pts.length > 1) {
          params.faces = pts;
          if (selFaces[0].body) params.face_body = selFaces[0].body;
        }
      } else if (targetSketchId != null) {
        params.sketch = targetSketchId;
      }

      // 3D arrow origin + direction
      let arrow: PreviewArrow | null = null;
      const arrowLen = Math.max(14, Math.min(46, distVal));
      if (hasFace && selFaces[0].point && selFaces[0].normal) {
        const n = selFaces[0].normal;
        const sign = flip ? -1 : 1;
        arrow = {
          origin: selFaces[0].point,
          dir: [n[0] * sign, n[1] * sign, n[2] * sign],
          length: arrowLen,
        };
      } else {
        const basis = getSketchNormalAndOrigin(targetSketchDetail);
        if (basis) {
          const sign = flip ? -1 : 1;
          arrow = {
            origin: basis.origin,
            dir: [basis.normal[0] * sign, basis.normal[1] * sign, basis.normal[2] * sign],
            length: arrowLen,
          };
        }
      }
      return {
        command: modeTab === 'surface' ? 'surface.extrude' : 'solid.extrude',
        params,
        op: opTab,
        arrow,
      };
    }

    if (kind === 'revolve') {
      const facePick = selFaces[0];
      if (!facePick && targetSketchId == null) return null;
      const params: Record<string, unknown> = {
        axis: axisChoice,
        angle: fullRevolve ? 360 : Number(revolveAngle) || 180,
        operation: mapOpToSC(opTab),
        name: title || 'Revolve',
        ...(symmetric ? { symmetric: true } : {}),
      };
      if (facePick?.point) {
        params.face = facePick.point;
        if (facePick.body) params.face_body = facePick.body;
      } else if (targetSketchId != null) {
        params.sketch = targetSketchId;
      }
      return { command: modeTab === 'surface' ? 'surface.revolve' : 'solid.revolve', params, op: opTab, arrow: null };
    }

    if (kind === 'fillet') {
      if (effectiveEdges.length === 0) return null;
      const r = Number(radius);
      if (!Number.isFinite(r) || r <= 0) return null;
      return {
        command: 'solid.fillet',
        params: {
          edges: effectiveEdges,
          radius: r,
          tangent_chain: tangentChain,
          overflow: allowOverflow ? 'keep_edges' : 'rolling_ball',
          smooth: smoothCorners,
          name: title || 'Fillet',
        },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'chamfer') {
      if (effectiveEdges.length === 0) return null;
      const d = Number(chamferDist);
      if (!Number.isFinite(d) || d <= 0) return null;
      return {
        command: 'solid.chamfer',
        params: {
          edges: effectiveEdges,
          distance: d,
          ...(chamferMode === 'two' ? { distance2: Number(chamferDist2) || d } : {}),
          ...(chamferMode === 'angle' ? { angle: Number(chamferAngle) || 45 } : {}),
          tangent_chain: tangentChain,
          flip,
          name: title || 'Chamfer',
        },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'shell') {
      const facesArg = shellHollow
        ? []
        : selFaces.length > 0
        ? selFaces.map((f) => f.id)
        : origFaces || [];
      if (!shellHollow && facesArg.length === 0) return null;
      const t = Number(shellThick);
      if (!Number.isFinite(t) || t <= 0) return null;
      return {
        command: 'solid.shell',
        params: {
          faces: facesArg,
          thickness: t,
          body: selFaces[0]?.body || origBody || state.bodies[0]?.name,
          name: title || 'Shell',
        },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'draft') {
      if (selFaces.length === 0) return null;
      return {
        command: 'solid.draft',
        params: {
          faces: selFaces.map((f) => f.id),
          neutral: mapPlaneToSC(planeName),
          angle: Number(draftFaceAngle) || 5,
          body: selFaces[0]?.body || state.bodies[0]?.name,
          name: title || 'Draft',
        },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'hole') {
      const facePick = selFaces[0];
      if (!facePick?.point) return null;
      const params: Record<string, unknown> = {
        position: facePick.point,
        body: facePick.body,
        diameter: Number(holeDia) || 6,
        depth: Number(holeDepth) || 15,
        name: title || 'Hole',
      };
      if (holeType === 'counterbore') {
        params.cb_diameter = Number(cbDia) || 10;
        params.cb_depth = Number(cbDepth) || 4;
      } else if (holeType === 'countersink') {
        params.cs_diameter = Number(csDia) || 11;
        params.cs_angle = Number(csAngle) || 90;
      }
      return { command: 'solid.hole', params, op: 'remove', arrow: null };
    }

    if (kind === 'boolean' && targetBody && toolBody && targetBody !== toolBody) {
      return {
        command: 'solid.combine',
        params: { target: targetBody, tools: [toolBody], operation: boolOp, keep_tools: keepTools, name: title || 'Boolean' },
        op: boolOp === 'cut' ? 'remove' : boolOp === 'intersect' ? 'intersect' : 'add',
        arrow: null,
      };
    }

    if (kind === 'split' && targetBody) {
      return {
        command: 'solid.split_body',
        params: { body: targetBody, plane: mapPlaneToSC(splitPlane), name: title || 'Split' },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'transform' && targetBody) {
      return {
        command: 'solid.move',
        params: {
          bodies: [targetBody],
          translate: [Number(txX) || 0, Number(txY) || 0, Number(txZ) || 0],
          copy: txCopy,
          name: title || 'Transform',
        },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'mirror' && targetBody) {
      const planeParam = selFaces[0]?.point ? { face: selFaces[0].point } : mapPlaneToSC(mirrorPlane);
      return {
        command: 'solid.mirror',
        params: { bodies: [targetBody], plane: planeParam, combine: mirrorCombine, name: title || 'Mirror' },
        op: mirrorCombine ? 'add' : 'new',
        arrow: null,
      };
    }

    if (kind === 'linearPattern' && targetBody) {
      const dir = patDir === 'x' ? [1, 0, 0] : patDir === 'y' ? [0, 1, 0] : [0, 0, 1];
      return {
        command: 'solid.pattern.rectangular',
        params: {
          bodies: [targetBody],
          dir1: dir,
          spacing1: Number(patSpacing) || 25,
          count1: Math.max(2, Number(patCount) || 2),
          name: title || 'Pattern',
        },
        op: 'new',
        arrow: null,
      };
    }

    if (kind === 'circularPattern' && targetBody) {
      return {
        command: 'solid.pattern.circular',
        params: {
          bodies: [targetBody],
          axis: axisChoice,
          count: Math.max(2, Number(patCount) || 3),
          angle: Number(revolveAngle) || 360,
          name: title || 'Circular pattern',
        },
        op: 'new',
        arrow: null,
      };
    }

    if (kind === 'moveFace' && selFaces.length > 0) {
      return {
        command: 'solid.offset_face',
        params: {
          faces: selFaces.map((f) => f.id),
          distance: flip ? -Math.abs(Number(moveDist) || 5) : Math.abs(Number(moveDist) || 5),
          body: selFaces[0]?.body,
          name: title || 'Move face',
        },
        op: 'modify',
        arrow: null,
      };
    }

    if (kind === 'deleteFace' && selFaces.length > 0) {
      return {
        command: 'face.delete',
        params: { faces: selFaces.map((f) => f.id), body: selFaces[0]?.body, heal: true, name: title || 'Delete face' },
        op: 'modify',
        arrow: null,
      };
    }

    return null;
  }, [
    kind, title, opTab, modeTab, endType, depth, depth2, secondEnd, useStartOffset, startOffset,
    draftEnabled, draftAngle, thinThick, symmetric, flip, selFaces, targetSketchId, targetSketchDetail,
    editingFeature, origBody, state.bodies, axisChoice, fullRevolve, revolveAngle,
    effectiveEdges, radius, tangentChain, allowOverflow, smoothCorners,
    chamferDist, chamferDist2, chamferAngle, chamferMode,
    shellHollow, shellThick, origFaces, planeName, draftFaceAngle,
    holeDia, holeDepth, holeType, cbDia, cbDepth, csDia, csAngle,
    targetBody, toolBody, boolOp, keepTools, splitPlane, txX, txY, txZ, txCopy,
    mirrorPlane, mirrorCombine, patDir, patSpacing, patCount, moveDist,
  ]);

  // Stable JSON key prevents redundant /api/preview loops on unrelated state re-renders!
  const previewKey = useMemo(() => {
    if (!previewSpec) return '';
    return JSON.stringify({
      command: previewSpec.command,
      params: previewSpec.params,
      editingFeatureId: editingFeature?.id ?? null,
      editingPosition: editingFeature?.position ?? null,
      finalPreview,
    });
  }, [previewSpec, editingFeature?.id, editingFeature?.position, finalPreview]);

  const previewSpecRef = useRef(previewSpec);
  previewSpecRef.current = previewSpec;
  const onPreviewRequestRef = useRef(onPreviewRequest);
  onPreviewRequestRef.current = onPreviewRequest;

  // Debounced live preview trigger — fires ONLY when actual feature params change!
  useEffect(() => {
    if (previewTimerRef.current) window.clearTimeout(previewTimerRef.current);
    const spec = previewSpecRef.current;
    if (!previewKey || !spec) {
      onPreviewRequestRef.current(null, null, 'new');
      return;
    }
    previewTimerRef.current = window.setTimeout(() => {
      const latestSpec = previewSpecRef.current;
      if (!latestSpec) return;
      onPreviewRequestRef.current(
        {
          command: latestSpec.command,
          params: latestSpec.params,
          editingFeatureId: editingFeature?.id ?? null,
          editingPosition: editingFeature?.position ?? null,
          finalPreview,
        },
        latestSpec.arrow,
        latestSpec.op
      );
    }, 140);
    return () => {
      if (previewTimerRef.current) window.clearTimeout(previewTimerRef.current);
    };
  }, [previewKey, editingFeature?.id, editingFeature?.position, finalPreview]);

  const commitCommand = async (command: string, params: Record<string, unknown>, createMsg: string) => {
    if (editingFeature) {
      const res = await api.redefineFeature({
        feature: editingFeature.id,
        command,
        params,
        name: title,
      });
      onStateUpdate(res.state);
      onToast(`Updated ${title}`);
    } else {
      await onRunCommand(command, params, createMsg);
    }
  };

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

  const previewFooter = (
    <div className="ss-preview-footer">
      <input
        type="range"
        min={15}
        max={100}
        value={Math.round(previewOpacity * 100)}
        title={`Preview opacity: ${Math.round(previewOpacity * 100)}%`}
        onChange={(e) => onPreviewOpacityChange(Number(e.target.value) / 100)}
      />
      <label className="ss-final-toggle" title="Show downstream features in preview (Onshape Final toggle)">
        <input
          type="checkbox"
          checked={finalPreview}
          onChange={(e) => onFinalPreviewChange(e.target.checked)}
        />
        <span>Final</span>
      </label>
    </div>
  );

  const previewBanner =
    previewError ? (
      <div className="ss-error-banner" style={{ fontSize: 10.5 }}>Preview: {previewError}</div>
    ) : previewWarning ? (
      <div className="ss-warning-banner">{previewWarning}</div>
    ) : null;

  // ==================== SKETCH ====================
  if (kind === 'sketch') {
    const isEditing = state.activeSketch != null;
    const facePick = selFaces[0];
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
            <span style={{ fontSize: 11, color: 'var(--ss-text-secondary)' }}>{dof || 'Select plane'}</span>
          </>
        }
      >
        {!isEditing ? (
          <>
            <SelectionBox
              label="Sketch plane"
              items={facePick ? [facePick] : selPlane ? [selPlane] : []}
              emptyText="Select a plane or planar face…"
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

  // ==================== EXTRUDE ====================
  if (kind === 'extrude') {
    const canConfirm = selFaces.length > 0 || targetSketchId != null;
    const handleOpSwitch = (o: 'new' | 'add' | 'remove' | 'intersect') => {
      setOpTab(o);
      if (!editingFeature) {
        if (o === 'remove' && !flip) {
          setFlip(true);
          setAutoFlippedForRemove(true);
        } else if (o !== 'remove' && autoFlippedForRemove) {
          setFlip(false);
          setAutoFlippedForRemove(false);
        }
      }
    };

    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || !canConfirm}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (!editingFeature && state.activeSketch != null) {
              await onRunCommand('sketch.finish', {});
            }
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
            if (opTab === 'new') {
              params.body_name = editingFeature && origBody ? origBody : `Part ${state.bodies.length + 1}`;
            }
            if (selFaces.length > 0) {
              const pts = selFaces.map((f) => f.point).filter(Boolean);
              if (pts.length === 1) {
                params.face = pts[0];
                if (selFaces[0].body) params.face_body = selFaces[0].body;
              } else if (pts.length > 1) {
                params.faces = pts;
                if (selFaces[0].body) params.face_body = selFaces[0].body;
              }
            } else if (targetSketchId != null) {
              params.sketch = targetSketchId;
            }
            const cmd = modeTab === 'surface' ? 'surface.extrude' : 'solid.extrude';
            await commitCommand(cmd, params, `Created ${title}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        {previewBanner}
        <div className="ss-dialog-tabs">
          <button type="button" className={`ss-dialog-tab ${modeTab === 'solid' ? 'active' : ''}`} onClick={() => setModeTab('solid')}>Solid</button>
          <button type="button" className={`ss-dialog-tab ${modeTab === 'surface' ? 'active' : ''}`} onClick={() => setModeTab('surface')}>Surface</button>
          <button type="button" className={`ss-dialog-tab ${modeTab === 'thin' ? 'active' : ''}`} onClick={() => setModeTab('thin')}>Thin</button>
        </div>

        <div className="ss-segmented">
          {(['new', 'add', 'remove', 'intersect'] as const).map((o) => (
            <button key={o} type="button" className={`ss-seg-btn ${opTab === o ? 'active' : ''}`} onClick={() => handleOpSwitch(o)}>
              {o[0].toUpperCase() + o.slice(1)}
            </button>
          ))}
        </div>

        <SelectionBox
          label="Faces and sketch regions to extrude"
          items={selFaces}
          fallbackChips={origFaceLabels.length ? origFaceLabels : targetSketchId != null ? [`Sketch #${targetSketchId}`] : []}
          emptyText="Click a planar face or create a sketch"
          onRemove={onRemoveSelection}
          onClearFallback={() => { setOrigSketchId(null); setOrigFaceLabels([]); }}
        />

        {modeTab === 'thin' ? <NumField label="Wall thickness" value={thinThick} unit={state.doc.units} onChange={setThinThick} /> : null}

        <div className="ss-field-row">
          <select className="ss-select" value={endType} onChange={(e) => setEndType(e.target.value as typeof endType)}>
            <option value="blind">Blind</option>
            <option value="through_all">Through all</option>
            <option value="to_next">Up to next</option>
          </select>
          <button
            type="button"
            className={`ss-flip-btn ${flip ? 'active' : ''}`}
            title={flip ? 'Opposite direction (active)' : 'Opposite direction'}
            onClick={() => { setFlip((v) => !v); setAutoFlippedForRemove(false); }}
          >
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

        {opTab !== 'new' ? (
          <div style={{ borderTop: '1px solid var(--ss-border-subtle)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <label className="ss-check-row">
              <input type="checkbox" checked={mergeAll} onChange={(e) => setMergeAll(e.target.checked)} />
              <span>Merge with all</span>
            </label>
            {!mergeAll ? (
              <div className="ss-sel-box" style={{ minHeight: 28 }}>
                <div className="ss-sel-label">Merge scope</div>
                <div className="ss-sel-chip">
                  <span>{state.bodies[0]?.name || 'Part 1'}</span>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </FeatureDialog>
    );
  }

  // ==================== REVOLVE ====================
  if (kind === 'revolve') {
    const facePick = selFaces[0];
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || (!facePick && targetSketchId == null)}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            if (!editingFeature && state.activeSketch != null) await onRunCommand('sketch.finish', {});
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
            } else if (targetSketchId != null) {
              params.sketch = targetSketchId;
            }
            await commitCommand(modeTab === 'surface' ? 'surface.revolve' : 'solid.revolve', params, `Created ${title}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        {previewBanner}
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
          fallbackChips={origFaceLabels.length ? origFaceLabels : targetSketchId != null ? [`Sketch #${targetSketchId}`] : []}
          emptyText="Select a planar face or sketch"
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
            await commitCommand(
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
            await commitCommand(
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
            await commitCommand(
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

  // ==================== FILLET (ACCEPTS FACES & EDGES!) ====================
  if (kind === 'fillet') {
    const entityChips = [...selEdges, ...selFaces];
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || effectiveEdges.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await commitCommand(
              'solid.fillet',
              {
                edges: effectiveEdges,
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
        {previewBanner}
        <div className="ss-dialog-tabs">
          <button type="button" className="ss-dialog-tab active">Edge</button>
          <button type="button" className="ss-dialog-tab" disabled title="Full round fillet (post-V1)">Full round</button>
        </div>
        <SelectionBox
          label="Entities to fillet"
          items={entityChips}
          fallbackChips={origEdgeLabels}
          emptyText="Click edges or faces…"
          onRemove={(idx) => {
            const target = entityChips[idx];
            if (!target) return;
            const origIdx = selectedItems.indexOf(target);
            if (origIdx >= 0) onRemoveSelection(origIdx);
          }}
          onClearFallback={() => { setOrigEdges(null); setOrigEdgeLabels([]); }}
        />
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

  // ==================== CHAMFER (ACCEPTS FACES & EDGES!) ====================
  if (kind === 'chamfer') {
    const entityChips = [...selEdges, ...selFaces];
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || effectiveEdges.length === 0}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await commitCommand(
              'solid.chamfer',
              {
                edges: effectiveEdges,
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
        {previewBanner}
        <SelectionBox
          label="Entities to chamfer"
          items={entityChips}
          fallbackChips={origEdgeLabels}
          emptyText="Click edges or faces…"
          onRemove={(idx) => {
            const target = entityChips[idx];
            if (!target) return;
            const origIdx = selectedItems.indexOf(target);
            if (origIdx >= 0) onRemoveSelection(origIdx);
          }}
          onClearFallback={() => { setOrigEdges(null); setOrigEdgeLabels([]); }}
        />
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
            await commitCommand(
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
        {previewBanner}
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
    const latestSid = latestSketch?.id ?? latestSketch?.sketch;
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await commitCommand(
              'solid.rib',
              { thickness: Number(ribThick) || 2.5, curves: [], ...(latestSid != null ? { sketch: latestSid } : {}), name: title },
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
          Uses curves from the latest open-profile sketch (#{latestSid ?? '?'}).
        </div>
      </FeatureDialog>
    );
  }

  // ==================== SHELL ====================
  if (kind === 'shell') {
    const effectiveFaces = selFaces.length > 0 ? selFaces.map((f) => f.id) : (origFaces || []);
    return (
      <FeatureDialog
        title={title}
        error={error}
        confirmDisabled={busy || (!shellHollow && effectiveFaces.length === 0)}
        onTitleChange={setTitle}
        onConfirm={() =>
          run(async () => {
            await commitCommand(
              'solid.shell',
              {
                faces: shellHollow ? [] : effectiveFaces,
                thickness: Number(shellThick) || 2,
                body: selFaces[0]?.body || origBody || state.bodies[0]?.name,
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
        {previewBanner}
        <label className="ss-check-row">
          <input type="checkbox" checked={shellHollow} onChange={(e) => setShellHollow(e.target.checked)} />
          <span>Hollow (no open faces)</span>
        </label>
        {!shellHollow ? (
          <SelectionBox
            label="Faces to remove"
            items={selFaces}
            fallbackChips={origFaceLabels}
            emptyText="Click faces to open…"
            onRemove={onRemoveSelection}
            onClearFallback={() => { setOrigFaces(null); setOrigFaceLabels([]); }}
          />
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
            await commitCommand('solid.hole', params, `Created ${title}`);
            onClearSelection();
            onClose();
          })
        }
        onCancel={onClose}
        footer={previewFooter}
      >
        {previewBanner}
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand('solid.remove', { bodies: names, name: title }, `Deleted ${names.join(', ')}`);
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand(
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
        {previewBanner}
        <SelectionBox label="Faces to offset" items={selFaces} emptyText="Click faces…" onRemove={onRemoveSelection} />
        <div className="ss-field-row">
          <NumField label="Offset" value={moveDist} unit={state.doc.units} onChange={setMoveDist} />
          <button type="button" className={`ss-flip-btn ${flip ? 'active' : ''}`} title="Flip direction" onClick={() => setFlip((v) => !v)}>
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand(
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
        {previewBanner}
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
            await commitCommand(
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
          <input type="text" className="ss-filter-input" placeholder="name" value={varName} onChange={(e) => setVarName(e.target.value)} style={{ width: 90 }} />
          <input type="text" className="ss-filter-input" placeholder="e.g. 25 mm" value={varExpr} onChange={(e) => setVarExpr(e.target.value)} />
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
                width: 22, height: 22, borderRadius: 3, background: hex,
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
        <input type="range" min={-80} max={80} step={1} value={sectionOffset} onChange={(e) => onSectionChange({ offset: Number(e.target.value) })} />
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
