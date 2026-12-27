export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export interface FaceInfo {
  index: number;
  name: string;
  area?: number;
  centroid?: Vec3;
  plane_normal?: Vec3;
  point?: Vec3;
  surface_type?: string;
}

export interface EdgeInfo {
  index: number;
  name: string;
  length?: number;
  mid?: Vec3;
  start?: Vec3;
  end?: Vec3;
  points?: Vec3[];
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
  error?: string | null;
  failed?: boolean;
  rolled_back?: boolean;
}

export interface SketchCurve {
  id?: number | string;
  type?: string;
  kind?: string;
  construction?: boolean;
  points?: Vec2[];
  start?: Vec2;
  end?: Vec2;
  center?: Vec2;
  radius?: number;
  p0?: Vec2;
  p1?: Vec2;
  through?: Vec2;
  [k: string]: unknown;
}

export interface SketchDetail {
  id?: number;
  sketch?: number;
  name?: string;
  plane?: unknown;
  frame?: { origin?: Vec3; x?: Vec3; y?: Vec3; z?: Vec3; normal?: Vec3 };
  origin?: Vec3;
  x_dir?: Vec3;
  y_dir?: Vec3;
  curves?: SketchCurve[];
  points?: Array<{ id?: number | string; point?: Vec2; x?: number; y?: number; [k: string]: unknown }>;
  dimensions?: unknown[];
  constraints?: unknown[];
  profiles?: unknown[];
  [k: string]: unknown;
}

export interface SketchSummary {
  id?: number;
  sketch?: number;
  name?: string;
  detail?: SketchDetail | null;
  [k: string]: unknown;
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
  params: unknown[];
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
}

export type DialogKind =
  | 'sketch'
  | 'extrude'
  | 'revolve'
  | 'fillet'
  | 'chamfer'
  | 'shell'
  | 'boolean'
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
  | 'sectionView';

export type SketchTool =
  | 'select'
  | 'line'
  | 'rectCorner'
  | 'rectCenter'
  | 'circle'
  | 'arc3pt'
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
