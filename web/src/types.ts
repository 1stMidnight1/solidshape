import type { Mesh } from './mesh';

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

/** A plane in model space: where sketches and construction planes live. */
export interface Frame {
  origin: Vec3;
  x_dir: Vec3;
  y_dir: Vec3;
}

export interface PlaneItem {
  id: number;
  name: string;
  frame: Frame;
  hidden: boolean;
}

export interface FaceInfo {
  index: number;
  name: string;
  area?: number;
  centroid?: Vec3;
  plane_normal?: Vec3 | null;
  point?: Vec3;
  surface_type?: string;
  cylinder?: { axis: Vec3; origin: Vec3; radius: number };
  /** `axis` points from the tip into the cone. */
  cone?: { apex: Vec3; axis: Vec3; half_angle_deg: number };
  sphere?: { center: Vec3; radius: number };
  torus?: { center: Vec3; axis: Vec3; major: number; minor: number };
}

export interface EdgeInfo {
  index: number;
  name: string;
  length?: number;
  mid?: Vec3;
  start?: Vec3;
  end?: Vec3;
}

/** Where the copies of a pattern stand: in rows, or round an axis with `turn` from one to the next. `both`: to either side of the first. */
export type Layout = { skip: number[] } & ({ rows: { step: Vec3; n: number; both: boolean }[] } | { axis: { origin: Vec3; dir: Vec3 }; turn: number; n: number; both: boolean });
/** A simplified pattern: what is copied, by feature or by the names of faces, and where to. */
export interface Copies {
  features?: number[];
  faces?: string[];
  layouts: Layout[];
  /** Some faces of the part as they lay then, to tell whether it was moved or turned since. */
  at?: { name: string; area: number; centroid: Vec3; normal?: Vec3 }[];
  /** The feature that makes them, once there is one. */
  feature?: number;
  /** Copies of the part that were there before the pattern, by what their faces are named after. They have none of it. */
  without?: string[];
}

export interface BodySnapshot {
  name: string;
  /** In an assembly: where it stands, 16 numbers column by column, unless it is where it was drawn; and the instance it belongs to. */
  place?: number[] | null;
  instance?: number;
  volumeMm3: number | null;
  /** Imported triangles that are no solid yet. */
  isMesh?: boolean;
  /** Only its triangles are known so far; the real faces and edges follow. */
  rough?: boolean;
  areaMm2: number | null;
  bounds: unknown;
  visible: boolean;
  /** Null: the theme's part colour. */
  color: string | null;
  opacity: number;
  /** Faces with a colour of their own, by index. */
  faceColors?: Record<number, string>;
  mesh: Mesh;
  faces: FaceInfo[];
  edges: EdgeInfo[];
  /** Copies that are only drawn. */
  copies?: Copies[];
  /** Threads that are noted on a round face, not cut into it. */
  threads?: Array<{ designation: string; radius: number; pitch: number; internal: boolean; hand: string; starts: number; axis_point: Vec3; axis: Vec3; start: number; end: number }>;
}

export interface TimelineItem {
  id: number;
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
  /** 1-based position in the engine's timeline. */
  pos: number;
  /** A helper sketch the engine made for a face-based feature; not shown. */
  auto?: boolean;
  /** Set aside for a moment: it takes long to build and is about to be worked out again. */
  held?: boolean;
  /** The feature it is a hidden step of. */
  partOf?: number;
  parents?: string[];
  parentIds?: number[];
  ui?: FeatureUi | null;
  /** Its sizes, with the names the engine gives them. */
  inputs?: Array<{ label: string; param: string; expression: string; unit?: string }>;
  /** The copies of a simplified pattern. The engine does not have them. */
  copies?: Copies;
}

/** What a feature dialog held when it was accepted. Stored per feature so editing reopens it as it was. */
export interface FeatureUi {
  kind: DialogKind;
  values: Record<string, unknown>;
  sels: Record<string, SelectionItem[]>;
}

export interface SketchCurve {
  /** Added by the engine to hold a shape together; never shown. */
  helper?: boolean;
  /** Brought in with Use: linked and fixed like the outline of the sketch's face, but part of the drawing. */
  used?: boolean;
  /** Made by the Offset tool. */
  offset?: boolean;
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
  /** Ids of the points a spline is laid through or pulled by. */
  points?: unknown[];
  points_at?: Vec2[];
  /** A spline pulled towards its points instead of passing through them. */
  control?: boolean;
  degree?: number;
  knots?: number[];
  weights?: number[];
  /** A conic: where its end tangents meet, and how far it reaches towards that. */
  apex?: string;
  apex_at?: Vec2;
  rho?: number;
  /** Closed; the first point is repeated at the end. */
  periodic?: boolean;
  tangent_handles?: Array<{ at: Vec2; curve: string; point: string }>;
  start?: string;
  end?: string;
  center?: string;
  link?: string | null;
  p0?: Vec2;
  p1?: Vec2;
  through?: Vec2;
  [k: string]: unknown;
}

export interface SketchPoint {
  id?: number | string;
  at?: Vec2;
  world?: Vec3;
  /** Only there to hold a constraint to something outside the sketch. */
  helper?: boolean;
  link?: string | null;
  point?: Vec2;
  x?: number;
  y?: number;
  fixed?: boolean;
  fully_constrained?: boolean;
  [k: string]: unknown;
}

export interface SketchPattern {
  id: string;
  /** The engine's second pattern, where one takes two of them. */
  rows?: string;
  kind: 'linear' | 'circular';
  /** The curves it copies. */
  source: string[];
  counts: [number, number];
  steps: [number, number];
  center: Vec2 | null;
}

export interface SketchDetail {
  patterns?: SketchPattern[];
  id?: number;
  sketch?: number;
  name?: string;
  plane?: Frame | string;
  world_plane?: Frame;
  dimText?: Record<string, Vec2>;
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
  /** Curves in space. */
  wires?: Array<{ id: string; start: Vec3; end: Vec3; link?: string | null; points?: number; pts?: Vec3[]; construction?: boolean }>;
  /** Texts and things brought in from outside. */
  links?: Array<{ id: string; kind: string; source: { text?: string; font?: string; height?: number; style?: { bold?: boolean; italic?: boolean; path?: string } } }>;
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
  /** Names in its expression. */
  uses?: string[];
  used_by?: string[];
}

export interface TabItem {
  /** New every time the document is opened; `key` stays. */
  id: string;
  key: string;
  name: string;
  type: 'part-studio' | 'assembly' | 'variable-studio' | 'drawing';
  /** Its variables, as they were when it was last open. */
  vars: Array<{ name: string; expression: string; unit?: string }>;
  /** Keys of the tabs it takes parts or variables from. */
  from: string[];
  configs: Array<{ id: number; name: string }>;
  /** Names of its solid parts; null while nobody has looked. */
  parts: string[] | null;
  /** It was changed on two hosts: where and when this version was, and the key of the tab with the other one. */
  twin?: { on: string; t: number; of: string };
}

/** A picture on a plane or a face. */
export interface PictureItem {
  id: number;
  name: string;
  url: string;
  opacity: number;
  /** The sketch whose rectangle holds it. */
  sketch: number | null;
  /** Points of that rectangle. */
  frame: string[];
  /** Bottom left, bottom right, top left. */
  corners: [Vec3, Vec3, Vec3];
}

/** A folder of the feature list; what it holds stands together. */
export interface FolderItem {
  id: number;
  name: string;
  features: number[];
}

/** A change to the document, and its version if it was given a name. */
export interface HistoryEntry {
  id: number;
  t: number;
  what: string;
  /** Names of who did it. */
  by?: string[];
  version?: { name: string; description: string; t: number; by?: string };
}
export interface HistoryList {
  entries: HistoryEntry[];
}

export interface AppState {
  /** Goes up with every state the server sends. */
  seq: number;
  engine: {
    connected: boolean;
    version: string;
    backend: string;
  };
  doc: {
    name: string;
    path: string | null;
    /** Another program wrote the file, or it cannot be read. */
    outside?: 'changed' | 'damaged' | null;
    revision: number;
    units: string;
    undo: number;
    redo: number;
    /** Whether there is something to undo or redo, in the engine or in the history. */
    canUndo: boolean;
    canRedo: boolean;
    marker: number;
    /** The older state on screen, if it is not the current one. */
    viewing?: { id: number; name: string; t: number } | null;
  };
  tabs: TabItem[];
  activeTabId: string;
  activeSketch: number | null;
  /** The windows that draw in it. */
  drawers?: string[];
  /** The sketch somebody else draws in at this tab. */
  watched?: number;
  activeSketchDetail: SketchDetail | null;
  /** Other tabs changed what this one takes from them, and features have yet to follow. */
  late?: boolean;
  /** Not all parts are there: features after a change wait for those that follow it. */
  parked?: boolean;
  timeline: TimelineItem[];
  sketches: SketchSummary[];
  bodies: BodySnapshot[];
  planes: PlaneItem[];
  images?: PictureItem[];
  hiddenPlanes: string[];
  /** Parts shown alone. */
  isolated: string[] | null;
  folders: FolderItem[];
  params: ParameterItem[];
  /** Keys of inserted Variable Studios -> the variables that came from them. */
  uses: Record<string, string[]>;
  composites: CompositePart[];
  configs: ConfigTable;
  assembly: AssemblyState | null;
  drawing: DrawingState | null;
  /** What the Properties dialog holds, by part; '' is the Part Studio. */
  props: Record<string, PropertyValues>;
}
/** A drawing with one of its sheets. Places are in millimetres on paper, from the lower left corner. */
export interface DrawingState {
  id: string;
  /** Whether it shows the design itself, whose dimensions it can take over. */
  model: boolean;
  symbols: Array<{ id: string; name: string }>;
  /** The rules for geometric tolerances: iso or asme. */
  standard: string;
  projection: string;
  tangentEdges: string;
  /** The sheet that is shown. */
  sheet: string;
  sheets: SheetInfo[];
  objects: SheetObject[];
  /** The sheet as SolidCraft draws it; none while a view cannot be drawn, and why. */
  svg: string | null;
  refused: string | null;
}
export interface SheetInfo {
  id: string;
  name: string;
  size: Vec2;
  scale: string | null;
  /** Texts of the title block. */
  cells: Array<{ name: string; text: string; own: boolean }>;
  tables: string[];
  views: Array<{ id: string; kind: string; label: string; parent?: string; side?: string; holds: string[]; why: string | null }>;
}
export interface SheetObject {
  id: string;
  /** What the picture calls it. */
  n: string;
  kind: string;
  min: Vec2;
  max: Vec2;
  why: string | null;
}
/** What an assembly is made of. */
export interface AssemblyState {
  instances: InstanceItem[];
  joints: JointItem[];
  links: LinkItem[];
}
export interface InstanceItem {
  id: number;
  /** Instances of the same component share it. */
  component: number;
  name: string;
  grounded: boolean;
  /** Key of the tab it comes from. */
  source: string | null;
  /** In how many ways it can still move. */
  free: number;
  bodies: string[];
}
export interface JointItem {
  id: number;
  name: string;
  type: string;
  /** The instances it joins. */
  a: number;
  b: number;
  suppressed: boolean;
  flip: boolean;
  offset: number | null;
  angle: number | null;
  values: Array<{ name: string; unit: string; value: number; limits: [number | null, number | null] | null }>;
  at: { origin: Vec3; z: Vec3 } | null;
  error: string | null;
  ui: FeatureUi | null;
}
/** What was found while a joint moved. */
export interface Travel {
  /** It cannot even get to where it starts. */
  stuck?: { at: number; asked: number; loop: boolean };
  from: number;
  to: number;
  /** How far it was looked at. */
  reached: number;
  steps: number;
  stopped: { at: number; loop: boolean } | null;
  overlaps: Array<{ a: string; b: string; volume: number; at: number; runs: Array<[number, number]> }>;
  /** The other joints that moved with it. */
  ways: Array<{ joint: string; name: string; unit: string; min: number; max: number }>;
}
/** Two joints of which one drives the other. */
export interface LinkItem {
  index: number;
  a: number;
  b: number;
  ratio: number;
  offset: number;
  unit: string;
  coupling?: { type: string } | null;
}
export interface ConfigTable {
  /** Name of the row that is on screen. */
  active: string | null;
  /** A size has the name it goes by and the feature or sketch it is `of`. */
  columns: Array<{ key: string; label: string; param?: string; feature?: number; size?: string; of?: number }>;
  rows: Array<{ id: number; name: string; values: Record<string, string> }>;
}
/** Parts that are listed and exported as one. */
export interface CompositePart {
  id: number;
  name: string;
  /** Its parts are not listed by themselves. */
  closed: boolean;
  bodies: string[];
}
export type PropertyValues = Record<string, string | boolean | number | undefined> & { /** Kilograms, instead of what the material gives. */ mass?: number };

export type SelectionKind =
  | 'face'
  | 'edge'
  | 'vertex'
  | 'body'
  | 'plane'
  | 'origin'
  | 'region'
  | 'sketch'
  | 'sketchCurve'
  | 'sketchPoint'
  | 'feature'
  | 'joint';

/** A centre line. `sure` when a face says which way it goes, rather than the order something was drawn in. */
export interface Axis {
  origin: Vec3;
  dir: Vec3;
  sure?: boolean;
}

export interface SelectionItem {
  kind: SelectionKind;
  /** Unique within its kind. */
  id: string;
  label: string;
  body?: string;
  index?: number;
  normal?: Vec3;
  /** A model point that picks this entity. */
  point?: Vec3;
  surfaceType?: string;
  /** Straight edges and sketch lines. */
  dir?: Vec3;
  /** Cylindrical faces and circular edges. */
  axis?: Axis;
  /** Where a straight edge or sketch line begins and ends. */
  ends?: [Vec3, Vec3];
  /** A point on a round edge or curve. */
  rim?: Vec3;
  sketch?: number;
  /** Curve or point id inside `sketch`. */
  ref?: string;
  /** A curve in space or an end of one. */
  space?: boolean;
  regionKey?: string;
  regionPoint?: Vec2;
  feature?: number;
  /** Turned over in a list that allows it. */
  flip?: boolean;
  /** How many, in a box that asks for it. */
  count?: string;
}

/** What a selection box takes. */
export interface Accept {
  kinds: SelectionKind[];
  planar?: boolean;
  /** Edges and curves must be straight. */
  straight?: boolean;
  /** Only things with an axis: straight or circular edges, cylindrical faces, sketch lines. */
  axial?: boolean;
  /** Only round edges, and cylinders and cones of the faces. */
  round?: boolean;
  /** Sketch curves must lie in the plane of their sketch. */
  flat?: boolean;
  /** Planes only by their border, so that a click inside them means nothing. */
  borders?: boolean;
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
  | 'enclose'
  | 'faceBlend'
  | 'bodyDraft'
  | 'thread'
  | 'curvePattern'
  | 'fillPattern'
  | 'advancedThread'
  | 'belt'
  | 'autoLayout'
  | 'spurGear'
  | 'convertMesh'
  | 'reduceMesh'
  | 'sectionStack'
  | 'wrap'
  | 'decal'
  | 'modifyFillet'
  | 'replaceFace'
  | 'offsetSurface'
  | 'boundarySurface'
  | 'fill'
  | 'extendSurface'
  | 'ruledSurface'
  | 'mutualTrim'
  | 'helix'
  | 'fitSpline'
  | 'projectedCurve'
  | 'bridgingCurve'
  | 'compositeCurve'
  | 'intersectionCurve'
  | 'trimCurve'
  | 'isocline'
  | 'offsetCurve'
  | 'isoparametricCurve'
  | 'routingCurve'
  | 'mateConnector'
  | 'frame'
  | 'frameTrim'
  | 'gusset'
  | 'endCap'
  | 'sheetMetal'
  | 'flange'
  | 'hem'
  | 'tab'
  | 'bend'
  | 'jog'
  | 'cornerBreak'
  | 'makeJoint'
  | 'compositePart'
  /** The sizes of a feature that was not made in SolidShape. */
  | 'sizes'
  | 'derived'
  | 'joint'
  | 'insertParts'
  | 'jointValues'
  | 'gear'
  | 'rackPinion'
  | 'screw'
  | 'motionLink'
  | 'bom'
  | 'cutList'
  | 'interference'
  | 'measure'
  | 'massProps'
  | 'times'
  | 'material'
  | 'dependencies'
  | 'export'
  | 'docDetails'
  | 'appearances'
  | 'variables'
  | 'configurations'
  | 'sectionView'


export type SketchTool =
  | 'select'
  | 'line'
  | 'rectCorner'
  | 'rectCenter'
  | 'circle'
  | 'arc3pt'
  | 'polygon'
  | 'point'
  | 'dimension'
  | 'constraint'
  | 'trim'
  | 'extend'
  | 'split'
  | 'sketchFillet'
  | 'sketchChamfer'
  | 'offset'
  | 'slot'
  | 'mirror'
  | 'lineMid'
  | 'rectAligned'
  | 'circle3'
  | 'ellipse'
  | 'arcTangent'
  | 'arcCenter'
  | 'polygonOuter'
  | 'spline'
  | 'bezier'
  | 'patternLinear'
  | 'patternCircular'
  | 'use'
  | 'intersect'
  | 'meshSection'
  | 'arcElliptical'
  | 'conic'
  | 'splinePoint'
  | 'transform'
  | 'text'
  | 'image';

export type VisualStyle = 'shadedEdges' | 'shaded' | 'unshaded' | 'translucent';
export type TangentEdges = 'visible' | 'phantom' | 'removed';
/** How the 3D view draws parts. */
export interface Look {
  visualStyle: VisualStyle;
  /** Edges behind something show as faint lines. */
  hiddenEdges: boolean;
  tangentEdges: TangentEdges;
}

export interface MenuEntry {
  id?: string;
  label: string;
  icon?: string;
  /** Rows of a toolbar menu are taller. */
  tall?: boolean;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  danger?: boolean;
  tooltip?: string;
  /** Opens beside the entry. */
  menu?: MenuEntry[];
  onClick?: () => void;
}

export interface PreviewRequest {
  command: string;
  params: Record<string, unknown>;
  before?: Array<{ command: string; params: Record<string, unknown>; draw?: Array<{ command: string; params: Record<string, unknown> }> }>;
  or?: { command: string; params: Record<string, unknown> };
  steps?: Array<{ command: string; params: Record<string, unknown>; may?: boolean }>;
  setup?: Array<{ command: string; params: Record<string, unknown> }>;
  /** What the feature will be called, so that the preview can become the feature. */
  name?: string;
  editing?: { id: number; position: number } | null;
  finalPreview?: boolean;
  /** Isoparametric curves wanted on the faces it makes. */
  iso?: number;
  /** Real faces and edges right away, instead of triangles first. */
  exact?: boolean;
  /** Same shape as its own body: the translucent tool volume of Add, Remove and Intersect. */
  ghost?: { command: string; params: Record<string, unknown> } | null;
}

export interface PreviewResponse {
  ok?: boolean;
  stale?: boolean;
  bodies?: BodySnapshot[] | null;
  ghostBodies?: BodySnapshot[];
  /** The sketch in space it makes. */
  drawn?: SketchDetail | null;
  iso?: Vec3[][];
  /** The picture it puts on a face. */
  picture?: PictureItem | null;
  feature?: number | null;
  created?: string[];
  error?: string | null;
  warning?: string | null;
  /** Its new parts are only triangles so far; `finePreview` gives them their faces and edges. */
  rough?: boolean;
  /** What the request that produced this did; set by the client. */
  op?: PreviewOp;
}

export type PreviewOp = 'new' | 'add' | 'remove' | 'intersect' | 'modify';

/** The outlined arrow at the end of an extrude, offset or fillet. */
/** A note with a leader, lying in a plane and keeping its size on screen. */
export interface Callout {
  text: string;
  frame: Frame;
  at: Vec2;
  /** Radius of what it points at. */
  r: number;
}
export interface PreviewArrow {
  origin: Vec3;
  dir: Vec3;
}
