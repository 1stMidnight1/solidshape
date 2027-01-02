import { FEATURES } from './features/defs';
import { JOINT_TYPES } from './features/joints';
import { keyOf, tipOf, toolId } from './keys';
import { settings, setSettings, type Settings } from './settings';
import { starred } from './themes';
import type { DialogKind, MenuEntry, SketchTool } from './types';

/**
 * What the toolbars can hold and how it is laid out. The toolbars, their settings and the search all read the lists
 * below; a layout only says which ids are shown, and in what order.
 */
export type BarId = 'part' | 'sketch' | 'assembly' | 'drawing';
/** Tool ids and '|' for dividers. A toolbar that is missing here is as it comes. */
export type Bars = Partial<Record<BarId, string[]>>;
export interface Layout {
  name: string;
  bars: Bars;
}
export interface Tool {
  /** That of its shortcut; with a + behind it if the tool has a menu. */
  id: string;
  name: string;
  icon: string;
  /** Instead of the name and the key. */
  tip?: string;
  /** Where the shortcut is not the one of the id. */
  key?: string;
  /** Written beside the icon. */
  label?: string;
  active?: boolean;
  off?: boolean;
  run?: () => void;
  menu?: MenuEntry[];
}
export type Row = Tool | '|';
export const tipFor = (t: Tool): string => t.tip ?? tipOf(t.name, t.key ?? t.id.replace('+', ''));

/* ---------------------------------------------------------------- the tools */

export interface Shared {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}
export const history = (p: Shared): Row[] => [
  { id: 'undo', name: 'Undo', icon: 'undo', off: !p.canUndo, run: p.onUndo },
  { id: 'redo', name: 'Redo', icon: 'redo', off: !p.canRedo, run: p.onRedo },
  '|',
];

export interface PartProps extends Shared {
  active: DialogKind | null;
  onOpen: (k: DialogKind) => void;
}
export function partTools(p: PartProps, pattern: DialogKind = 'linearPattern', extra: { fill?: boolean; threads?: boolean; belt?: boolean; layout?: boolean; gear?: boolean } = {}): Row[] {
  const tool = (kind: DialogKind, icon: string, name: string, menu?: MenuEntry[]): Tool => ({ id: menu ? `${kind}+` : kind, name, icon, key: kind, menu, active: p.active === kind, run: () => p.onOpen(kind) });
  const go = (label: string, kind: DialogKind): MenuEntry => ({ id: kind, label, icon: kind === 'variables' ? 'variable' : kind === 'cutList' ? 'bom' : FEATURES[kind]?.icon, shortcut: keyOf(kind), checked: p.active === kind, onClick: () => p.onOpen(kind) });
  return [
    ...history(p),
    { ...tool('sketch', 'sketch', 'Sketch'), label: 'Sketch' },
    '|',
    tool('extrude', 'extrude', 'Extrude'),
    tool('revolve', 'revolve', 'Revolve'),
    extra.belt ? { ...tool('sweep', 'sweep', 'Sweep', [go('Sweep', 'sweep'), go('Belt', 'belt')]), id: 'sweep' } : tool('sweep', 'sweep', 'Sweep'),
    tool('loft', 'loft', 'Loft'),
    tool('thicken', 'thicken', 'Thicken', [go('Thicken', 'thicken'), go('Enclose', 'enclose')]),
    '|',
    tool('fillet', 'fillet', 'Fillet', [go('Fillet', 'fillet'), go('Face blend', 'faceBlend')]),
    tool('chamfer', 'chamfer', 'Chamfer'),
    tool('draft', 'draft', 'Draft', [go('Draft', 'draft'), go('Body draft', 'bodyDraft')]),
    tool('rib', 'rib', 'Rib'),
    tool('shell', 'shell', 'Shell'),
    tool('hole', 'hole', 'Hole'),
    extra.threads || extra.gear ? { ...tool('thread', 'thread', 'External thread', [go('External thread', 'thread'), ...(extra.threads ? [go('Advanced thread', 'advancedThread')] : []), ...(extra.gear ? [go('Spur gear', 'spurGear')] : [])]), id: 'thread' } : tool('thread', 'thread', 'External thread'),
    '|',
    { ...tool(pattern, pattern === 'circularPattern' ? 'patternCircular' : 'patternLinear', pattern === 'circularPattern' ? 'Circular pattern' : 'Linear pattern', [
      go('Linear pattern', 'linearPattern'),
      go('Circular pattern', 'circularPattern'),
      go('Curve pattern', 'curvePattern'),
      ...(extra.fill ? [go('Fill pattern', 'fillPattern')] : []),
    ]), id: 'linearPattern+' },
    tool('mirror', 'mirror', 'Mirror'),
    '|',
    tool('boolean', 'boolean', 'Boolean'),
    tool('split', 'split', 'Split'),
    tool('transform', 'transform', 'Transform', [go('Transform', 'transform'), ...(extra.layout ? [go('Auto layout', 'autoLayout')] : []), go('Wrap', 'wrap'), go('Decal', 'decal')]),
    tool('deletePart', 'deletePart', 'Delete part'),
    '|',
    tool('moveFace', 'modifyFillet', 'Move face', [
      go('Modify fillet', 'modifyFillet'),
      go('Delete face', 'deleteFace'),
      go('Move face', 'moveFace'),
      go('Replace face', 'replaceFace'),
    ]),
    '|',
    tool('plane', 'plane', 'Plane', [
      go('Plane', 'plane'),
      { separator: true, label: '' },
      go('Offset surface', 'offsetSurface'),
      go('Boundary surface', 'boundarySurface'),
      go('Fill', 'fill'),
      go('Move boundary', 'extendSurface'),
      go('Ruled surface', 'ruledSurface'),
      go('Mutual trim', 'mutualTrim'),
      { separator: true, label: '' },
      go('Helix', 'helix'),
      go('3D fit spline', 'fitSpline'),
      go('Projected curve', 'projectedCurve'),
      go('Bridging curve', 'bridgingCurve'),
      go('Composite curve', 'compositeCurve'),
      go('Intersection curve', 'intersectionCurve'),
      go('Trim curve', 'trimCurve'),
      go('Isocline', 'isocline'),
      go('Offset curve', 'offsetCurve'),
      go('Isoparametric curve', 'isoparametricCurve'),
      go('Routing curve', 'routingCurve'),
      { separator: true, label: '' },
      go('Mate connector', 'mateConnector'),
      go('Derived', 'derived'),
      go('Variable', 'variables'),
      go('Composite part', 'compositePart'),
    ]),
    '|',
    tool('frame', 'frame', 'Frame', [
      go('Frame', 'frame'),
      go('Frame trim', 'frameTrim'),
      go('Gusset', 'gusset'),
      go('End cap', 'endCap'),
      go('Cut list', 'cutList'),
    ]),
    tool('sheetMetal', 'sheetMetal', 'Sheet metal model', [
      go('Sheet metal model', 'sheetMetal'),
      go('Flange', 'flange'),
      go('Hem', 'hem'),
      go('Tab', 'tab'),
      go('Bend', 'bend'),
      go('Jog', 'jog'),
      go('Make joint', 'makeJoint'),
      go('Corner break', 'cornerBreak'),
    ]),
    tool('convertMesh', 'convertMesh', 'Convert mesh', [
      go('Convert mesh', 'convertMesh'),
      go('Reduce mesh', 'reduceMesh'),
      go('Section stack', 'sectionStack'),
    ]),
  ];
}

export interface AssemblyProps extends Shared {
  /** The dialog that is open, and the type of its joint. */
  active: DialogKind | null;
  joint: string | null;
  onOpen: (k: DialogKind) => void;
  onJoint: (type: string) => void;
  onRigidGroup: () => void;
  onGround: () => void;
}
export function assemblyTools(p: AssemblyProps): Row[] {
  const open = (kind: DialogKind, icon: string, name: string, menu?: MenuEntry[]): Tool => ({ id: menu ? `${kind}+` : kind, name, icon, menu, active: p.active === kind, run: () => p.onOpen(kind) });
  const relation = (label: string, kind: DialogKind, icon: string): MenuEntry => ({ id: kind, label, icon, shortcut: keyOf(kind), checked: p.active === kind, onClick: () => p.onOpen(kind) });
  return [
    ...history(p),
    { ...open('insertParts', 'insertParts', 'Insert parts and assemblies'), label: 'Insert' },
    '|',
    ...JOINT_TYPES.map((t): Tool => ({ id: `j.${t.id}`, name: `${t.label} joint`, icon: t.icon, active: p.active === 'joint' && p.joint === t.id, run: () => p.onJoint(t.id) })),
    '|',
    { id: 'rigidGroup', name: 'Rigid group', icon: 'rigidGroup', run: p.onRigidGroup },
    { id: 'ground', name: 'Ground or unground', icon: 'ground', run: p.onGround },
    '|',
    open('gear', 'relationGear', 'Gear relation', [
      relation('Gear', 'gear', 'relationGear'),
      relation('Rack and pinion', 'rackPinion', 'relationRack'),
      relation('Screw', 'screw', 'relationScrew'),
      relation('Motion link', 'motionLink', 'relationLink'),
    ]),
    '|',
    open('bom', 'bom', 'Bill of materials'),
    open('interference', 'interference', 'Interference detection'),
  ];
}

export interface DrawingProps extends Shared {
  tool: string | null;
  off: boolean;
  /** Of a Part Studio, or of an assembly. */
  model: boolean;
  /** Everything, for the settings. */
  any?: boolean;
  /** Gets the id of a shortcut. */
  onTool: (id: string) => void;
}
export function drawingTools(p: DrawingProps): Row[] {
  const tool = (id: string, icon: string, name: string, as = id): Tool => ({ id, name, icon, active: p.tool === as, off: p.off, run: () => p.onTool(id) });
  // What the two ways of drawing cannot do: see server/src/drawing.mjs.
  const only = (kind: 'part' | 'assembly', t: Tool): Row[] => ((kind === 'part') === p.model || p.any ? [t] : []);
  return [
    ...history(p),
    { ...tool('insertView', 'viewInsert', 'Insert view'), label: 'View' },
    '|',
    tool('projectedView', 'viewProjected', 'Projected view'),
    tool('auxiliaryView', 'viewAuxiliary', 'Auxiliary view'),
    tool('sectionView', 'section', 'Section view'),
    tool('detailView', 'viewDetail', 'Detail view'),
    '|',
    tool('drawDimension', 'dimension', 'Dimension', 'dimension'),
    ...only('part', tool('modelDimensions', 'modelDimension', 'Model dimensions')),
    tool('tolerance', 'tolerance', 'Dimension tolerance'),
    '|',
    tool('geometricTolerance', 'gdtFrame', 'Geometric tolerance', 'frame'),
    tool('datum', 'datum', 'Datum'),
    tool('surfaceFinish', 'surfaceFinish', 'Surface finish', 'finish'),
    '|',
    tool('note', 'note', 'Note'),
    tool('centerMark', 'centerMark', 'Center mark'),
    tool('centerLine', 'centerLine', 'Center line'),
    ...only('assembly', tool('balloon', 'balloon', 'Balloon')),
    ...only('assembly', tool('partsList', 'bom', 'Parts list')),
    '|',
    tool('addSheet', 'sheetAdd', 'Add sheet'),
    tool('sheetProperties', 'notes', 'Sheet properties'),
  ];
}

export interface ConstraintTool {
  command: string;
  label: string;
}
export const CONSTRAINTS: ConstraintTool[] = [
  { label: 'Coincident', command: 'coincident' },
  { label: 'Concentric', command: 'concentric' },
  { label: 'Parallel', command: 'parallel' },
  { label: 'Tangent', command: 'tangent' },
  { label: 'Horizontal', command: 'horizontal' },
  { label: 'Vertical', command: 'vertical' },
  { label: 'Perpendicular', command: 'perpendicular' },
  { label: 'Equal', command: 'equal' },
  { label: 'Midpoint', command: 'midpoint' },
  { label: 'Normal', command: 'normal' },
  { label: 'Pierce', command: 'pierce' },
  { label: 'Symmetric', command: 'symmetry' },
  { label: 'Fix', command: 'fix' },
  { label: 'Curvature', command: 'curvature' },
];

/** Tools that share a button, in the order of its menu. */
const GROUPS: Array<Array<{ tool: SketchTool; label: string; icon: string }>> = [
  [
    { tool: 'line', label: 'Line', icon: 'line' },
    { tool: 'lineMid', label: 'Midpoint line', icon: 'lineMid' },
  ],
  [
    { tool: 'rectCorner', label: 'Corner rectangle', icon: 'rect' },
    { tool: 'rectCenter', label: 'Center point rectangle', icon: 'rectCenter' },
    { tool: 'rectAligned', label: 'Aligned rectangle', icon: 'rectAligned' },
  ],
  [
    { tool: 'circle', label: 'Center point circle', icon: 'circle' },
    { tool: 'circle3', label: '3 point circle', icon: 'circle3' },
    { tool: 'ellipse', label: 'Ellipse', icon: 'ellipse' },
  ],
  [
    { tool: 'arc3pt', label: '3 point arc', icon: 'arc' },
    { tool: 'arcTangent', label: 'Tangent arc', icon: 'arcTangent' },
    { tool: 'arcCenter', label: 'Center point arc', icon: 'arcCenter' },
    { tool: 'arcElliptical', label: 'Elliptical arc', icon: 'arcElliptical' },
    { tool: 'conic', label: 'Conic', icon: 'conic' },
  ],
  [
    { tool: 'polygon', label: 'Inscribed polygon', icon: 'polygon' },
    { tool: 'polygonOuter', label: 'Circumscribed polygon', icon: 'polygonOuter' },
  ],
  [
    { tool: 'spline', label: 'Spline', icon: 'spline' },
    { tool: 'bezier', label: 'Bezier', icon: 'bezier' },
    { tool: 'splinePoint', label: 'Spline control point', icon: 'splinePoint' },
  ],
  [
    { tool: 'sketchFillet', label: 'Fillet', icon: 'sketchFillet' },
    { tool: 'sketchChamfer', label: 'Chamfer', icon: 'sketchChamfer' },
  ],
  [
    { tool: 'trim', label: 'Trim', icon: 'trim' },
    { tool: 'extend', label: 'Extend', icon: 'extend' },
    { tool: 'split', label: 'Split', icon: 'sketchSplit' },
  ],
  [
    { tool: 'offset', label: 'Offset', icon: 'offset' },
    { tool: 'slot', label: 'Slot', icon: 'slot' },
  ],
  [
    { tool: 'use', label: 'Use', icon: 'project' },
    { tool: 'intersect', label: 'Intersection', icon: 'intersect' },
    { tool: 'meshSection', label: 'Mesh section', icon: 'meshSection' },
  ],
  [
    { tool: 'patternLinear', label: 'Linear pattern', icon: 'patternLinear' },
    { tool: 'patternCircular', label: 'Circular pattern', icon: 'patternCircular' },
    { tool: 'transform', label: 'Transform', icon: 'transform' },
  ],
];

export interface SketchProps extends Shared {
  /** Off until the sketch has a plane. */
  ready: boolean;
  tool: SketchTool;
  construction: boolean;
  constraint: ConstraintTool | null;
  onTool: (t: SketchTool) => void;
  onConstruction: () => void;
  onExtrude: () => void;
  onRevolve: () => void;
  onConstraint: (c: ConstraintTool) => void;
  onAutoConstrain: () => void;
  onInsert: (kind: 'drawing' | 'image') => void;
}
/** The button a sketch tool shares with others, if any. */
export const groupOf = (t: SketchTool) => GROUPS.findIndex((g) => g.some((x) => x.tool === t));
/** `last` has the tool last chosen from each shared button, which then shows that one. */
export function sketchTools(p: SketchProps, last: Record<string, SketchTool> = {}, auto = false): Row[] {
  const tool = (t: SketchTool, icon: string, name: string, menu?: MenuEntry[]): Tool => ({ id: toolId(t), name, icon, key: toolId(t), menu, active: p.tool === t, off: !p.ready, run: () => p.onTool(p.tool === t ? 'select' : t) });
  const group = (first: SketchTool): Tool => {
    const row = groupOf(first);
    const now = GROUPS[row].find((x) => x.tool === last[row]) ?? GROUPS[row][0];
    const menu = GROUPS[row].map((x) => ({ id: toolId(x.tool), label: x.label, shortcut: keyOf(toolId(x.tool)), icon: x.icon, checked: p.tool === x.tool, onClick: () => p.onTool(x.tool) }));
    return { ...tool(now.tool, now.icon, now.label, menu), id: `${toolId(first)}+` };
  };
  const list = CONSTRAINTS.map((c) => ({ id: `c.${c.command}`, icon: `c.${c.command}`, label: c.label, shortcut: keyOf(`c.${c.command}`), checked: p.tool === 'constraint' && p.constraint?.command === c.command, onClick: () => p.onConstraint(c) }));
  return [
    ...history(p),
    { id: 'extrude', name: 'Extrude', icon: 'extrude', off: !p.ready, run: p.onExtrude },
    { id: 'revolve', name: 'Revolve', icon: 'revolve', off: !p.ready, run: p.onRevolve },
    '|',
    group('line'),
    group('rectCorner'),
    group('circle'),
    group('arc3pt'),
    group('polygon'),
    group('spline'),
    tool('point', 'point', 'Point'),
    tool('text', 'text', 'Text'),
    group('use'),
    { id: 'construction', name: 'Construction', icon: 'construction', active: p.construction, off: !p.ready, run: p.onConstruction },
    '|',
    group('sketchFillet'),
    group('trim'),
    group('offset'),
    tool('mirror', 'mirror', 'Mirror'),
    group('patternLinear'),
    {
      id: 'insertDrawing+',
      name: 'Insert DXF or SVG',
      icon: 'dxf',
      off: !p.ready,
      active: p.tool === 'image',
      run: () => p.onInsert('drawing'),
      menu: [
        { id: 'insertDrawing', label: 'Insert DXF or SVG', icon: 'dxf', shortcut: keyOf('insertDrawing'), tooltip: "DWG files aren't supported", onClick: () => p.onInsert('drawing') },
        { id: 'insertImage', label: 'Insert image', icon: 'image', shortcut: keyOf('insertImage'), onClick: () => p.onInsert('image') },
      ],
    },
    '|',
    tool('dimension', 'dimension', 'Dimension'),
    '|',
    {
      id: 'constraint+',
      name: 'Constraint',
      tip: tipOf((p.constraint ?? CONSTRAINTS[0]).label, `c.${(p.constraint ?? CONSTRAINTS[0]).command}`),
      icon: 'constraint',
      active: p.tool === 'constraint',
      off: !p.ready,
      run: () => p.onConstraint(p.constraint ?? CONSTRAINTS[0]),
      menu: auto ? [...list, { separator: true, label: '' }, { id: 'autoConstrain', icon: 'autoConstrain', label: 'Auto constrain', shortcut: keyOf('autoConstrain'), onClick: p.onAutoConstrain }] : list,
    },
  ];
}

/* ---------------------------------------------------------------- what there is */

const nothing = () => {};
const none = { canUndo: false, canRedo: false, onUndo: nothing, onRedo: nothing, active: null, onOpen: nothing };
const ROWS: Record<BarId, Row[]> = {
  part: partTools(none),
  sketch: sketchTools({ ...none, ready: true, tool: 'select', construction: false, constraint: null, onTool: nothing, onConstruction: nothing, onExtrude: nothing, onRevolve: nothing, onConstraint: nothing, onAutoConstrain: nothing, onInsert: nothing }),
  assembly: assemblyTools({ ...none, joint: null, onJoint: nothing, onRigidGroup: nothing, onGround: nothing }),
  drawing: drawingTools({ ...none, tool: null, off: false, model: true, any: true, onTool: nothing }),
};
export const BARS: Array<{ id: BarId; label: string }> = [
  { id: 'part', label: 'Part Studio' },
  { id: 'sketch', label: 'Sketch' },
  { id: 'assembly', label: 'Assembly' },
  { id: 'drawing', label: 'Drawing' },
];
/** The tools of the menus, each as a button of its own. */
const singles = (rows: Row[]): Tool[] =>
  rows.flatMap((t) => (t === '|' ? [] : (t.menu ?? []).flatMap((m) => (m.id ? [{ id: m.id, name: m.label, icon: m.icon ?? t.icon, active: m.checked, off: t.off, run: m.onClick }] : []))));
const toolsOf = (rows: Row[]): Tool[] => rows.filter((t): t is Tool => t !== '|');
/** Every tool a toolbar can hold: what it comes with, then what is otherwise in a menu. */
export const catalog = (bar: BarId) => ({ buttons: toolsOf(ROWS[bar]), singles: singles(ROWS[bar]) });
// Buttons come last, so one is not taken for the entry of the same name in its own menu.
const byId = (rows: Row[]) => new Map([...singles(rows), ...toolsOf(rows)].map((t) => [t.id, t]));
const KNOWN = Object.fromEntries(BARS.map((b) => [b.id, byId(ROWS[b.id])])) as Record<BarId, Map<string, Tool>>;
export const known = (bar: BarId) => KNOWN[bar];
/** The icon of a tool, by the id of its shortcut. */
export const iconOf = (id: string): string | undefined => BARS.map((b) => KNOWN[b.id].get(id) ?? KNOWN[b.id].get(`${id}+`)).find(Boolean)?.icon ?? FEATURES[id as DialogKind]?.icon ?? (id === 'autoConstrain' ? id : undefined);

/* ---------------------------------------------------------------- how it is laid out */

export const standard = (bar: BarId): string[] => ROWS[bar].map((t) => (t === '|' ? t : t.id));
type Laid = Pick<Settings, 'bars' | 'layout' | 'layouts'>;
export const barOf = (s: Laid, bar: BarId): string[] => s.bars[bar]?.filter((id) => id === '|' || KNOWN[bar].has(id)) ?? standard(bar);
/** The rows as the user wants them. Dividers side by side, as hidden tools leave them, count as one. */
export function arranged(rows: Row[], ids: string[]): Row[] {
  const all = byId(rows);
  const out: Row[] = [];
  for (const id of ids) {
    const t = id === '|' ? '|' : all.get(id);
    if (t && (t !== '|' || out[out.length - 1] !== '|')) out.push(t);
  }
  return out;
}
/** What a row takes up beside the search, as index.css has it. */
const widthOf = (rows: Row[]) => rows.reduce((n, t) => n + (t === '|' ? 5 : (t.label ? 84 : 34) + (t.menu ? 18 : 0)), 0);
const SEARCH = 180;
/** Every constraint gets a button of its own where there is room for all of them; else they share one. */
export function roomy(rows: Row[], width: number): Row[] {
  const at = rows.findIndex((t) => t !== '|' && t.id === 'constraint+');
  if (at < 0) return rows;
  const there = new Set(rows.map((t) => (t === '|' ? '' : t.id)));
  const wide = [...rows.slice(0, at), ...singles([rows[at]]).filter((t) => !there.has(t.id)), ...rows.slice(at + 1)];
  return widthOf(wide) + SEARCH <= width ? wide : rows;
}
/** With a tool that was hidden: back where it comes from, or at the end if it comes from a menu. */
export function withTool(ids: string[], id: string, bar: BarId): string[] {
  const usual = standard(bar);
  const home = usual.indexOf(id);
  let at = home < 0 ? ids.length : 0;
  let dividers = 0;
  for (let i = home - 1; i >= 0; i--) {
    if (usual[i] === '|') dividers++;
    else if (ids.includes(usual[i])) {
      at = ids.indexOf(usual[i]) + 1;
      break;
    }
  }
  for (; home > 0 && dividers && ids[at] === '|'; dividers--) at++;
  return [...ids.slice(0, at), id, ...ids.slice(at)];
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const isStandard = (s: Laid, bar: BarId) => equal(barOf(s, bar), standard(bar));
const kept = (s: Laid): Bars => s.layouts.find((l) => l.name === s.layout)?.bars ?? {};
/** The toolbars are no longer as the chosen layout has them. */
export const isChanged = (s: Laid) => BARS.some(({ id }) => !equal(barOf(s, id), barOf({ ...s, bars: kept(s) }, id)));
/** Changes one toolbar at once; null brings back the one it comes with. */
export function setBar(bar: BarId, ids: string[] | null) {
  const { [bar]: _, ...bars } = settings().bars;
  setSettings({ bars: ids && !equal(ids, standard(bar)) ? { ...bars, [bar]: ids } : bars });
}
export const DEFAULT_LAYOUT = 'Default';
/** The name of a layout in a list, with a star while it has changes that are not saved. */
export const layoutLabel = (s: Laid, name: string) => (name === s.layout && isChanged(s) ? starred(name || DEFAULT_LAYOUT) : name || DEFAULT_LAYOUT);
/** Takes a layout, '' for the one everyone starts with. Asks first if something would be lost. */
export function takeLayout(name: string) {
  const s = settings();
  if (isChanged(s) && !window.confirm(`You have unsaved toolbar changes. Switch to “${name || DEFAULT_LAYOUT}” and discard them?`)) return;
  setSettings({ layout: name, bars: kept({ ...s, layout: name }) });
}
export function saveLayout(name: string) {
  const { bars, layouts } = settings();
  const next = { name, bars };
  setSettings({ layout: name, layouts: layouts.some((l) => l.name === name) ? layouts.map((l) => (l.name === name ? next : l)) : [...layouts, next] });
}
