import { planeFrame } from '../features/defs';
import type { Accept, AppState, DialogKind, Frame, SelectionItem } from '../types';
import { VIEWS, uprightView } from '../viewer/rig';

export const EMPTY: AppState = {
  seq: 0,
  engine: { connected: false, version: '', backend: 'solidcraft-cli' },
  doc: { name: '', path: null, revision: 0, units: 'mm', undo: 0, redo: 0, canUndo: false, canRedo: false, marker: 0 },
  tabs: [{ id: 'ps-1', key: '', name: 'Part Studio 1', type: 'part-studio', vars: [], from: [], configs: [], parts: [] }],
  activeTabId: 'ps-1',
  activeSketch: null,
  activeSketchDetail: null,
  timeline: [],
  sketches: [],
  bodies: [],
  planes: [],
  hiddenPlanes: [],
  isolated: null,
  folders: [],
  params: [],
  props: {},
  composites: [],
  configs: { active: null, columns: [], rows: [] },
  assembly: null,
  drawing: null,
  uses: {},
};

/** Groups of shortcuts that also mean something in a table. */
export const TABLE_KEYS = /^(Commands|Document|Tabs)$/;
export const UTILITY: DialogKind[] = ['measure', 'massProps', 'docDetails', 'appearances', 'variables', 'configurations', 'sectionView', 'times', 'insertParts', 'jointValues', 'gear', 'rackPinion', 'screw', 'motionLink', 'bom', 'interference', 'cutList'];
export const RELATIONS: DialogKind[] = ['gear', 'rackPinion', 'screw', 'motionLink'];
/** Of the shortcuts for the feature list, those that mean something in an assembly too. */
export const BOTH = /^(edit|suppress|list)$/;
/** Panels that belong to the document and so open over a drawing too. */
export const OF_DOCUMENT: DialogKind[] = ['docDetails'];
export const WHOLE_PARTS: Accept = { kinds: ['body'] };
/** Panels that let the model be clicked while they are open. */
export const CORNER: DialogKind[] = ['measure', 'massProps'];
export const SHAPE_FILES = '.step,.stp,.stl,.3mf,.obj';
export const PLANE_BOX: Accept = { kinds: ['plane', 'face'], planar: true };
export const same = (a: SelectionItem, b: SelectionItem) => a.kind === b.kind && a.id === b.id;

export const versionOf = (s: AppState) => `${s.activeTabId}:${s.doc.revision}`;

/** Tools of a sketch that a key or the search can start. */
export const SKETCH_TOOLS = new Set(['line', 'lineMid', 'rectCorner', 'rectCenter', 'rectAligned', 'polygon', 'polygonOuter', 'slot', 'point', 'text', 'circle', 'circle3', 'ellipse', 'arc3pt', 'arcTangent', 'arcCenter', 'arcElliptical', 'conic', 'spline', 'bezier', 'splinePoint', 'dimension', 'trim', 'extend', 'offset', 'sketchFillet', 'sketchChamfer', 'patternLinear', 'patternCircular', 'use', 'intersect']);

export const READ_ONLY = 'This is an older state of the document. Restore it to change it.';

/** Two descriptions of the same thing. What is large comes from the server once and stays the same object. */
export const alike = <T extends object>(a: T, b: T) => {
  const keys = Object.keys(b) as Array<keyof T>;
  return keys.length === Object.keys(a).length && keys.every((k) => a[k] === b[k] || ((k === 'bounds' || k === 'place') && JSON.stringify(a[k]) === JSON.stringify(b[k])));
};
export const keepList = <T extends object>(prev: T[], next: T[], id: (x: T) => unknown): T[] => {
  const was = new Map(prev.map((x) => [id(x), x]));
  const list = next.map((x) => {
    const a = was.get(id(x));
    return a && alike(a, x) ? a : x;
  });
  return list.length === prev.length && list.every((x, i) => x === prev[i]) ? prev : list;
};

/** Every reply describes the whole model. Keep what did not change, so nothing is rebuilt or redrawn for it. */
export function mergeState(prev: AppState, next: AppState): AppState {
  // An answer and a message can overtake each other.
  if (next.seq < prev.seq) return prev;
  const equal = (a: unknown, b: unknown): boolean => a === b || (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i] || JSON.stringify(x) === JSON.stringify(b[i])) : a !== undefined && JSON.stringify(a) === JSON.stringify(b));
  const keep = <T,>(a: T | undefined, b: T): T => (equal(a, b) ? (a as T) : b);
  // What waits for features before it to be worked out stays in view as it was.
  if (next.parked && next.activeTabId === prev.activeTabId) {
    const now = <T extends { id?: number | string }>(was: T[], list: T[], there: (x: T) => unknown) => [...was.map((x) => list.find((y) => y.id === x.id && there(y)) ?? x), ...list.filter((y) => !was.some((x) => x.id === y.id))];
    next = { ...next, bodies: prev.bodies, sketches: now(prev.sketches, next.sketches, (s) => s.detail), planes: now(prev.planes, next.planes, () => true), images: prev.images };
  }
  const activeSketchDetail = keep(prev.activeSketchDetail, next.activeSketchDetail);
  const sketches = next.sketches.map((s) => (s.detail && s.detail === next.activeSketchDetail ? { ...s, detail: activeSketchDetail } : s));
  return {
    ...next,
    bodies: keepList(prev.bodies, next.bodies, (b) => b.name),
    sketches: keepList(prev.sketches, sketches, (s) => s.id),
    images: keep(prev.images, next.images),
    props: keep(prev.props, next.props),
    composites: keep(prev.composites, next.composites),
    configs: keep(prev.configs, next.configs),
    assembly: keep(prev.assembly, next.assembly),
    uses: keep(prev.uses, next.uses),
    tabs: keep(prev.tabs, next.tabs),
    activeSketchDetail,
    timeline: keep(prev.timeline, next.timeline),
    planes: keep(prev.planes, next.planes),
    hiddenPlanes: keep(prev.hiddenPlanes, next.hiddenPlanes),
    params: keep(prev.params, next.params),
    folders: keep(prev.folders, next.folders),
    isolated: keep(prev.isolated, next.isolated),
  };
}

export function frameAt(arrow: { origin: [number, number, number]; dir: [number, number, number] }, base: SelectionItem | undefined, state: AppState): Frame {
  const own = base && planeFrame({ state, bodies: state.bodies, editing: false }, base);
  if (own) return { ...own, origin: arrow.origin };
  const q = uprightView(base?.normal ?? arrow.dir);
  const axis = (x: number, y: number): [number, number, number] => {
    const v = VIEWS.top().set(x, y, 0, 0);
    const r = q.clone().multiply(v).multiply(q.clone().invert());
    return [r.x, -r.z, r.y];
  };
  return { origin: arrow.origin, x_dir: axis(1, 0), y_dir: axis(0, 1) };
}
