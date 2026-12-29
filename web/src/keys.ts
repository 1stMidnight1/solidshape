import { useSyncExternalStore } from 'react';
import { FEATURES } from './features/defs';
import { JOINT_TYPES } from './features/joints';
import type { DialogKind } from './types';

/**
 * Everything that can have a key, with Onshape's defaults. The key handler, the menus, the tooltips, the search and
 * the shortcut list all read it. What somebody set themselves is kept apart, in `own`.
 */
export interface Shortcut {
  id: string;
  label: string;
  section: 'General' | 'Part Studio' | 'Assembly' | 'Drawing' | '3D view' | 'Sketch';
  group: string;
  /** Onshape's own keys. */
  keys: string[];
  /** Cannot be changed. */
  fixed?: boolean;
}

const S = (section: Shortcut['section'], group: string, rows: Array<[id: string, label: string, ...keys: string[]]>): Shortcut[] =>
  rows.map(([id, label, ...keys]) => ({ id, label, section, group, keys, fixed: ['accept', 'acceptRepeat', 'cancel', 'barUp', 'barDown'].includes(id) || undefined }));
/** Features are named after their dialogs. */
const F = (group: string, kinds: DialogKind[], keys: Partial<Record<DialogKind, string>> = {}): Shortcut[] =>
  S('Part Studio', group, kinds.map((k) => [k, FEATURES[k]?.title ?? 'Sketch', ...(keys[k] ? [keys[k]!] : [])]));

export const SHORTCUTS: Shortcut[] = [
  ...S('General', 'Commands', [
    ['accept', 'Accept command', 'enter'],
    ['acceptRepeat', 'Accept & repeat command', 'shift+enter'],
    ['cancel', 'Cancel', 'esc'],
    ['undo', 'Undo', 'ctrl+z'],
    ['redo', 'Redo', 'ctrl+y', 'ctrl+shift+z'],
    ['search', 'Search tools', 'alt+c', 'ctrl+k'],
    ['toolbar', 'Shortcut toolbars', 's'],
    ['help', 'Keyboard shortcuts', 'shift+/'],
  ]),
  ...S('General', 'Selection', [
    ['clear', 'Clear selection', 'space'],
    ['delete', 'Delete selection', 'delete', 'backspace'],
    ['rename', 'Rename selection', 'shift+n'],
    ['selectOther', 'Select other', '`'],
  ]),
  ...S('General', 'Panels', [
    ['measure', 'Measure', '['],
    ['massProps', 'Mass and section properties'],
    ['variables', 'Variable table'],
    ['configurations', 'Configurations'],
    ['appearances', 'Appearances'],
    ['material', 'Assign material'],
  ]),
  ...S('General', 'Document', [
    ['save', 'Save', 'ctrl+s'],
    ['openFile', 'Go to documents', 'ctrl+o'],
    ['newDoc', 'New document'],
    ['history', 'Versions and history'],
    ['version', 'Create version'],
    ['export', 'Export'],
    ['docDetails', 'Document details'],
    ['units', 'Switch between mm and inch'],
    ['settings', 'Settings', 'ctrl+,'],
  ]),
  ...S('General', 'Tabs', [
    ['tabs', 'Tab manager', 'alt+t'],
    ['quickTabs', 'Quick tab switching', 'ctrl+space'],
    ['nextTab', 'Next tab'],
    ['prevTab', 'Previous tab'],
    ['newTab', 'Create Part Studio'],
    ['importTab', 'Import into a new tab'],
  ]),
  ...F('Features', ['sketch', 'extrude', 'revolve', 'sweep', 'loft', 'thicken', 'enclose', 'fillet', 'faceBlend', 'chamfer', 'draft', 'bodyDraft', 'rib', 'shell', 'hole', 'thread'], {
    sketch: 'shift+s',
    extrude: 'shift+e',
    revolve: 'shift+w',
    fillet: 'shift+f',
  }),
  ...F('Patterns', ['linearPattern', 'circularPattern', 'curvePattern', 'mirror']),
  ...F('Change parts', ['boolean', 'split', 'transform', 'wrap', 'decal', 'deletePart', 'compositePart', 'derived']),
  ...F('Change faces', ['moveFace', 'modifyFillet', 'deleteFace', 'replaceFace']),
  ...F('Surfaces', ['offsetSurface', 'boundarySurface', 'fill', 'extendSurface', 'ruledSurface', 'mutualTrim']),
  ...F('Planes and curves', ['plane', 'mateConnector', 'helix', 'fitSpline', 'projectedCurve', 'bridgingCurve', 'compositeCurve', 'intersectionCurve', 'trimCurve', 'isocline', 'offsetCurve', 'isoparametricCurve', 'routingCurve']),
  ...F('Frames', ['frame', 'frameTrim', 'gusset', 'endCap']),
  ...F('Sheet metal', ['sheetMetal', 'flange', 'hem', 'tab', 'bend', 'jog', 'cornerBreak']),
  ...S('Part Studio', 'Feature list', [
    ['toggleSketches', 'Hide/show sketches', 'shift+h'],
    ['edit', 'Edit selection'],
    ['suppress', 'Suppress/unsuppress selection'],
    ['toFolder', 'Add selection to folder'],
    ['rollHere', 'Roll to selection'],
    ['rollEnd', 'Roll to end'],
    ['dependencies', 'Show dependencies'],
    ['times', 'Regeneration times'],
    ['list', 'Hide/show feature list'],
    ['barUp', 'Move rollback bar up (bar selected)', 'up'],
    ['barDown', 'Move rollback bar down (bar selected)', 'down'],
  ]),
  ...S('Assembly', 'Assembly', [
    ['insertParts', 'Insert parts and assemblies', 'i'],
    ['joint', 'Joint', 'm'],
    ['rigidGroup', 'Rigid group'],
    ['ground', 'Ground or unground'],
    ['gear', 'Gear relation'],
    ['rackPinion', 'Rack and pinion relation'],
    ['screw', 'Screw relation'],
    ['motionLink', 'Motion link'],
    ['bom', 'Bill of materials'],
    ['interference', 'Interference detection'],
  ]),
  ...S('Assembly', 'Joints', JOINT_TYPES.map((t) => [`j.${t.id}`, `${t.label} joint`])),
  ...S('Drawing', 'Views', [
    ['insertView', 'Insert view', 'i'],
    ['projectedView', 'Projected view', 'p'],
    ['auxiliaryView', 'Auxiliary view'],
    ['sectionView', 'Section view'],
    ['detailView', 'Detail view'],
  ]),
  ...S('Drawing', 'Annotations', [
    ['drawDimension', 'Dimension', 'd'],
    ['modelDimensions', 'Model dimensions'],
    ['tolerance', 'Dimension tolerance', 't'],
    ['geometricTolerance', 'Geometric tolerance', 'g'],
    ['datum', 'Datum', 'a'],
    ['surfaceFinish', 'Surface finish'],
    ['note', 'Note', 'n'],
    ['centerMark', 'Center mark', 'm'],
    ['centerLine', 'Center line', 'c'],
    ['balloon', 'Balloon', 'b'],
    ['partsList', 'Parts list'],
  ]),
  ...S('Drawing', 'Sheets', [
    ['addSheet', 'Add sheet'],
    ['sheetProperties', 'Sheet properties'],
    ['nextSheet', 'Next sheet'],
    ['prevSheet', 'Previous sheet'],
  ]),
  ...S('3D view', 'Standard views', [
    ['front', 'Front view', 'shift+1'],
    ['back', 'Back view', 'shift+2'],
    ['left', 'Left view', 'shift+3'],
    ['right', 'Right view', 'shift+4'],
    ['top', 'Top view', 'shift+5'],
    ['bottom', 'Bottom view', 'shift+6'],
    ['iso', 'Isometric view', 'shift+7'],
    ['dimetric', 'Dimetric view'],
    ['trimetric', 'Trimetric view'],
    ['normal', 'View normal to', 'n'],
  ]),
  ...S('3D view', 'Look', [
    ['shadedEdges', 'Shaded with edges'],
    ['shaded', 'Shaded without edges'],
    ['unshaded', 'Unshaded'],
    ['translucent', 'Translucent'],
    ['hiddenEdges', 'Show/remove hidden edges'],
    ['perspective', 'Perspective view'],
    ['faceSketch', 'Orient normal to sketch on edit'],
  ]),
  ...S('3D view', 'Zoom', [
    ['fit', 'Zoom to fit', 'f'],
    ['zoomWindow', 'Zoom to window', 'w'],
    ['zoomIn', 'Zoom in', 'shift+z'],
    ['zoomOut', 'Zoom out', 'z'],
    ['zoomTo', 'Zoom to selection'],
  ]),
  ...S('3D view', 'Rotate and pan', [
    ['turnLeft', 'Rotate left', 'left'],
    ['turnRight', 'Rotate right', 'right'],
    ['turnUp', 'Rotate up', 'up'],
    ['turnDown', 'Rotate down', 'down'],
    ['coarseLeft', 'Coarse rotate left', 'shift+left'],
    ['coarseRight', 'Coarse rotate right', 'shift+right'],
    ['coarseUp', 'Coarse rotate up', 'shift+up'],
    ['coarseDown', 'Coarse rotate down', 'shift+down'],
    ['fineLeft', 'Precision rotate left', 'ctrl+left'],
    ['fineRight', 'Precision rotate right', 'ctrl+right'],
    ['fineUp', 'Precision rotate up', 'ctrl+up'],
    ['fineDown', 'Precision rotate down', 'ctrl+down'],
    ['panLeft', 'Pan left', 'ctrl+shift+left'],
    ['panRight', 'Pan right', 'ctrl+shift+right'],
    ['panUp', 'Pan up', 'ctrl+shift+up'],
    ['panDown', 'Pan down', 'ctrl+shift+down'],
  ]),
  ...S('3D view', 'Show and hide', [
    ['togglePlanes', 'Hide/show planes', 'p'],
    ['hideConstruction', 'Hide all construction', 'shift+p'],
    ['hideParts', 'Hide selected parts', 'y'],
    ['showParts', 'Show selected parts', 'shift+y'],
    ['isolate', 'Make isolate', 'shift+i'],
    ['transparent', 'Make transparent', 'shift+t'],
    ['section', 'Section view', 'shift+x'],
  ]),
  ...S('Sketch', 'Lines and shapes', [
    ['line', 'Line', 'l'],
    ['lineMid', 'Midpoint line'],
    ['tangentArc', 'Line/tangent arc switch', 'shift+a'],
    ['rectCorner', 'Corner rectangle', 'g'],
    ['rectCenter', 'Center point rectangle', 'r'],
    ['rectAligned', 'Aligned rectangle'],
    ['polygon', 'Inscribed polygon'],
    ['polygonOuter', 'Circumscribed polygon'],
    ['slot', 'Slot'],
    ['point', 'Point', 'shift+s'],
    ['text', 'Text'],
  ]),
  ...S('Sketch', 'Circles, arcs and splines', [
    ['circle', 'Center point circle', 'c'],
    ['circle3', '3 point circle'],
    ['ellipse', 'Ellipse'],
    ['arc3pt', '3 point arc', 'a'],
    ['arcTangent', 'Tangent arc'],
    ['arcCenter', 'Center point arc'],
    ['arcElliptical', 'Elliptical arc'],
    ['conic', 'Conic'],
    ['spline', 'Spline'],
    ['bezier', 'Bezier'],
    ['splinePoint', 'Spline control point'],
  ]),
  ...S('Sketch', 'Change', [
    ['dimension', 'Dimension', 'd'],
    ['construction', 'Toggle construction', 'q'],
    ['trim', 'Trim', 'm'],
    ['extend', 'Extend', 'x'],
    ['t.split', 'Split'],
    ['offset', 'Offset', 'o'],
    ['sketchFillet', 'Sketch fillet', 'shift+f'],
    ['sketchChamfer', 'Sketch chamfer'],
    ['t.mirror', 'Mirror sketch'],
    ['patternLinear', 'Linear pattern'],
    ['patternCircular', 'Circular pattern'],
    ['t.transform', 'Transform'],
  ]),
  ...S('Sketch', 'Insert', [
    ['use', 'Use', 'u'],
    ['intersect', 'Intersection'],
    ['insertDrawing', 'Insert DXF or SVG'],
    ['insertImage', 'Insert image'],
  ]),
  ...S('Sketch', 'Show', [
    ['showConstraints', 'Hide/show constraints'],
    ['showExpressions', 'Hide/show expressions'],
    ['profileInspector', 'Profile inspector'],
    ['constraintManager', 'Constraint manager'],
  ]),
  ...S('Sketch', 'Constraints', [
    ['c.coincident', 'Coincident', 'i'],
    ['c.concentric', 'Concentric', 'shift+o'],
    ['c.parallel', 'Parallel', 'b'],
    ['c.tangent', 'Tangent', 't'],
    ['c.horizontal', 'Horizontal', 'h'],
    ['c.vertical', 'Vertical', 'v'],
    ['c.perpendicular', 'Perpendicular', 'shift+l'],
    ['c.equal', 'Equal', 'e'],
    ['c.midpoint', 'Midpoint', 'shift+m'],
    ['c.normal', 'Normal', 'shift+k'],
    ['c.pierce', 'Pierce', 'shift+g'],
    ['c.symmetry', 'Symmetric', 'shift+q'],
    ['c.fix', 'Fix', 'shift+j'],
    ['c.curvature', 'Curvature', 'shift+u'],
  ]),
];

const NAMED: Record<string, string> = { ' ': 'space', escape: 'esc', arrowleft: 'left', arrowright: 'right', arrowup: 'up', arrowdown: 'down' };
/** What a key press is called: "ctrl+shift+z". */
export function comboOf(e: KeyboardEvent): string {
  let k = e.key.toLowerCase();
  // With Shift a digit or sign key types something else, which differs between keyboards.
  const code = e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1] ?? ({ Slash: '/', BracketLeft: '[', BracketRight: ']', Backquote: '`', Equal: '=', Minus: '-', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Backslash: '\\' } as Record<string, string>)[e.code];
  if (code && (e.shiftKey || e.altKey || k === 'dead')) k = code;
  k = NAMED[k] ?? k;
  return `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${k}`;
}

/* What somebody changed, by id; an empty list switches a key off. It lives on the server, so that every computer has
   the same keys, and in the browser, so that they are there from the first moment. */
export type OwnKeys = Record<string, string[]>;
const STORE = 'solidshape.keys';
let own: OwnKeys = {};
try {
  own = JSON.parse(localStorage.getItem(STORE) || '{}');
} catch {
  // Kept as Onshape has them.
}
const watchers = new Set<() => void>();
export const ownKeys = (): OwnKeys => own;
export function setOwnKeys(next: OwnKeys) {
  if (JSON.stringify(next) === JSON.stringify(own)) return;
  own = next;
  try {
    localStorage.setItem(STORE, JSON.stringify(own));
  } catch {
    // Private windows keep nothing.
  }
  for (const w of watchers) w();
}
/** Draws a component again when keys change. */
export const useKeys = (): OwnKeys =>
  useSyncExternalStore((w) => {
    watchers.add(w);
    return () => watchers.delete(w);
  }, ownKeys);

const byId = new Map(SHORTCUTS.map((s) => [s.id, s]));
const now = (s: Shortcut): string[] => own[s.id] ?? s.keys;
/** The keys of a shortcut as they are now. */
export const keysOf = (id: string): string[] => {
  const s = byId.get(id);
  return s ? now(s) : [];
};
/** Its first key, for menus. */
export const keyOf = (id: string): string | undefined => keysOf(id)[0];
/** "Extrude (shift+e)", or only the name if it has no key. */
export const tipOf = (label: string, id: string): string => (keyOf(id) ? `${label} (${keyOf(id)})` : label);

/** What a key press does, given which sections apply; an earlier section wins. */
export function actionsOf(combo: string, sections: Array<Shortcut['section']>): string[] {
  return SHORTCUTS.filter((s) => sections.includes(s.section) && now(s).includes(combo))
    .sort((a, b) => sections.indexOf(a.section) - sections.indexOf(b.section))
    .map((s) => s.id);
}

/** Other actions that answer to the same key at the same time. A sketch has its own keys, which go before the others. */
export function clashes(s: Shortcut, combo: string): Shortcut[] {
  if (s.fixed) return [];
  /** They belong to different kinds of tabs. A drawing knows nothing of the 3D view but its zoom. */
  const kinds = ['Assembly', 'Drawing', 'Part Studio'];
  const apart = (o: Shortcut) =>
    o.section !== s.section && ((kinds.includes(o.section) && kinds.includes(s.section)) || [o, s].some((x) => x.section === 'Drawing') && [o, s].some((x) => x.section === '3D view' && x.group !== 'Zoom'));
  return SHORTCUTS.filter((o) => o !== s && !apart(o) && (!o.fixed || o.section === 'General') && (o.section === 'Sketch') === (s.section === 'Sketch') && now(o).includes(combo));
}

/** What needs a model on the screen and so means nothing in a drawing. */
export const NO_MODEL = (s: Shortcut) => (s.section === '3D view' && s.group !== 'Zoom') || (s.section === 'General' && s.group === 'Panels') || /^(zoomWindow|zoomTo|selectOther|toolbar)$/.test(s.id);

/** Why a key cannot be used, if so. */
export function refused(combo: string): string | null {
  if (['enter', 'esc', 'shift+enter', 'tab', 'shift+tab'].includes(combo)) return 'This key is needed for dialogs.';
  if (/^ctrl\+(shift\+)?[ntw]$/.test(combo) || combo === 'ctrl+tab' || combo === 'alt+f4') return 'The browser keeps this one for itself.';
  if (/^(ctrl\+)?[0-9.]$|^-$/.test(combo) && !combo.startsWith('ctrl')) return 'Numbers go into the size boxes of a sketch.';
  if (/^ctrl\+[acvx]$/.test(combo)) return 'This one copies and pastes text.';
  return null;
}

/** The shortcut of a sketch tool. A few share their name with a feature. */
export const toolId = (tool: string): string => (byId.has(`t.${tool}`) ? `t.${tool}` : tool);
