export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export interface FaceInfo {
  index: number;
  name: string;
  area?: number;
  centroid?: Vec3;
  plane_normal?: Vec3 | null;
  point?: Vec3;
  surface_type?: string;
  cylinder?: { axis: Vec3; origin: Vec3; radius: number };
}

export interface EdgeInfo {
  index: number;
  name: string;
  length?: number;
  mid?: Vec3;
  start?: Vec3;
  end?: Vec3;
}

export interface EdgePolyline {
  index: number;
  name: string;
  segments: [Vec3, Vec3][];
}

export interface BodySnapshot {
  name: string;
  volumeMm3: number | null;
  areaMm2: number | null;
  bounds: unknown;
  visible: boolean;
  color: string;
  opacity: number;
  positions: Vec3[];
  triangles: [number, number, number][];
  faces: FaceInfo[];
  edges: EdgeInfo[];
  triFaceIds: number[];
  edgeSegments: [Vec3, Vec3, number, number][];
  edgePolylines: EdgePolyline[];
}

export interface TimelineItem {
  id?: number;
  index?: number;
  feature?: number;
  name: string;
  type?: string;
  kind?: string;
  command?: string;
  suppressed?: boolean;
  hidden?: boolean;
  error?: string | null;
  failed?: boolean;
  rolled_back?: boolean;
}

export interface SketchCurve {
  id?: number | string;
  type?: string;
  kind?: string;
  construction?: boolean;
  fixed?: boolean;
  fully_constrained?: boolean;
  start_at?: Vec2;
  end_at?: Vec2;
  center_at?: Vec2;
  radius?: number;
  points?: Vec2[];
  start?: Vec2 | string;
  end?: Vec2 | string;
  center?: Vec2 | string;
  p0?: Vec2;
  p1?: Vec2;
  through?: Vec2;
  [k: string]: unknown;
}

export interface SketchPoint {
  id?: number | string;
  at?: Vec2;
  world?: Vec3;
  point?: Vec2;
  x?: number;
  y?: number;
  fixed?: boolean;
  fully_constrained?: boolean;
  [k: string]: unknown;
}

export interface SketchDetail {
  id?: number;
  sketch?: number;
  name?: string;
  plane?: { origin?: Vec3; x_dir?: Vec3; y_dir?: Vec3 } | string;
  frame?: { origin?: Vec3; x?: Vec3; y?: Vec3; z?: Vec3; normal?: Vec3 };
  origin?: Vec3;
  x_dir?: Vec3;
  y_dir?: Vec3;
  dof?: number;
  planar_dof?: number;
  fully_constrained?: boolean;
  curves?: SketchCurve[];
  points?: SketchPoint[];
  dimensions?: Array<{ id?: string; value?: number; expression?: string; [k: string]: unknown }>;
  constraints?: Array<{ id?: string; name?: string; type?: string; [k: string]: unknown }>;
  failing?: unknown[];
  [k: string]: unknown;
}

export interface SketchSummary {
  id?: number;
  sketch?: number;
  name?: string;
  hidden?: boolean;
  detail?: SketchDetail | null;
  [k: string]: unknown;
}

export interface ParameterItem {
  name: string;
  expression: string;
  value?: number;
  display_value?: number;
  unit?: string;
  comment?: string;
  error?: string | null;
  source?: string;
  favorite?: boolean;
}

export interface TabItem {
  id: string;
  name: string;
  type: 'part-studio' | 'assembly' | 'variable-studio';
}

export interface AppState {
  engine: {
    connected: boolean;
    version: string;
    backend: string;
  };
  doc: {
    name: string;
    path: string | null;
    dirty: boolean;
    revision: number;
    units: string;
    undo: number;
    redo: number;
    marker: number;
    defaultProjectsDir: string;
  };
  tabs: TabItem[];
  activeTabId: string;
  activeSketch: number | null;
  activeSketchDetail: SketchDetail | null;
  timeline: TimelineItem[];
  sketches: SketchSummary[];
  bodies: BodySnapshot[];
  isolatedBody: string | null;
  massProperties: Record<string, unknown> | null;
  params: ParameterItem[];
}

export type SelectionKind = 'face' | 'edge' | 'body' | 'plane' | 'sketch';

export interface SelectionItem {
  kind: SelectionKind;
  id: string;
  label: string;
  body?: string;
  index?: number;
  normal?: Vec3;
  point?: Vec3;
  surfaceType?: string;
}

export type DialogKind =
  | 'sketch'
  | 'extrude'
  | 'revolve'
  | 'sweep'
  | 'loft'
  | 'thicken'
  | 'fillet'
  | 'chamfer'
  | 'draft'
  | 'rib'
  | 'shell'
  | 'hole'
  | 'boolean'
  | 'split'
  | 'transform'
  | 'deletePart'
  | 'deleteFace'
  | 'moveFace'
  | 'mirror'
  | 'linearPattern'
  | 'circularPattern'
  | 'plane'
  | 'measure'
  | 'massProps'
  | 'export'
  | 'openSave'
  | 'docDetails'
  | 'appearances'
  | 'variables'
  | 'sectionView'
  | 'settings';

export type SketchTool =
  | 'select'
  | 'line'
  | 'rectCorner'
  | 'rectCenter'
  | 'circle'
  | 'arc3pt'
  | 'polygon'
  | 'point'
  | 'dimension';

export type VisualStyle = 'shadedEdges' | 'shaded' | 'wireframe';

export interface PlaneVisibility {
  Origin: boolean;
  Top: boolean;
  Front: boolean;
  Right: boolean;
}

export interface MenuEntry {
  id?: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  danger?: boolean;
  tooltip?: string;
  onClick?: () => void;
}

export interface PreviewRequest {
  command: string;
  params: Record<string, unknown>;
  editingFeatureId?: number | string | null;
  editingPosition?: number | null;
  finalPreview?: boolean;
}

export interface PreviewResponse {
  ok?: boolean;
  stale?: boolean;
  bodies?: BodySnapshot[] | null;
  error?: string | null;
  warning?: string | null;
  editingFeatureId?: number | string | null;
  finalPreview?: boolean;
}

export interface PreviewArrow {
  origin: Vec3;
  dir: Vec3;
  length?: number;
}

export type PreviewOp = 'new' | 'add' | 'remove' | 'intersect' | 'modify';

export type SelectionFilter = 'any' | 'face' | 'edge' | 'plane' | 'faceOrPlane';
