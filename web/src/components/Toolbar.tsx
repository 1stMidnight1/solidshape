import React from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { keyOf, tipOf, toolId } from '../keys';
import { JOINT_TYPES } from '../features/joints';
import type { DialogKind, MenuEntry, SketchTool } from '../types';

export type Tool =
  | '|'
  | {
      icon: string;
      tip: string;
      label?: string;
      active?: boolean;
      off?: boolean;
      run?: () => void;
      menu?: MenuEntry[];
    };

/** One row of tools. Button, arrow and gap widths are Onshape's, so tools sit where its users expect them. */
const Toolbar: React.FC<{ name: string; tools: Tool[]; onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void; onSearch: () => void }> = ({
  name,
  tools,
  onOpenMenu,
  onSearch,
}) => {
  const [open, setOpen] = React.useState(-1);
  React.useEffect(() => {
    if (open < 0) return;
    const shut = () => setOpen(-1);
    window.addEventListener('pointerdown', shut);
    window.addEventListener('keydown', shut);
    return () => {
      window.removeEventListener('pointerdown', shut);
      window.removeEventListener('keydown', shut);
    };
  }, [open]);
  return (
  <div className="ss-tools" role="toolbar" aria-label={name}>
    {tools.map((t, i) =>
      t === '|' ? (
        <span key={i} className="gap" />
      ) : (
        <React.Fragment key={`${t.icon}-${i}`}>
          <button
            type="button"
            className={`tool ${t.active || open === i ? 'active' : ''} ${t.label ? 'wide' : ''}`}
            title={t.tip}
            disabled={t.off}
            onClick={t.run}
          >
            <Icon name={t.icon} size={20} />
            {t.label ? <span>{t.label}</span> : null}
          </button>
          {t.menu ? (
            <button
              type="button"
              className={`more ${open === i ? 'active' : ''}`}
              title={`More ${t.tip.toLowerCase().replace(/ \(.*/, '')} tools`}
              onClick={(e) => {
                const r = e.currentTarget.previousElementSibling!.getBoundingClientRect();
                setOpen(i);
                onOpenMenu(
                  r.left - 1,
                  r.bottom + 2,
                  t.menu!.map((m) => (m.separator ? m : { ...m, checked: false, tall: true, icon: m.icon ?? MENU_ICONS[m.label] ?? t.icon }))
                );
              }}
            >
              <i />
            </button>
          ) : null}
        </React.Fragment>
      )
    )}
    <button type="button" className="search" title={tipOf('Search tools', 'search')} onClick={onSearch}>
      Search tools…{' '}
      {keyOf('search')?.split('+').map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </button>
  </div>
  );
};

/** Entries whose icon is not simply the one of the tool they sit under. */
const MENU_ICONS: Record<string, string> = {
  'Linear pattern': 'patternLinear',
  'Circular pattern': 'patternCircular',
  'Delete face': 'deletePart',
  'Move face': 'transform',
  Variable: 'variable',
  'Center point rectangle': 'rectCenter',
  'Corner rectangle': 'rect',
  'Aligned rectangle': 'rect',
  Slot: 'offset',
  Transform: 'transform',
};

export interface Shared {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onSearch: () => void;
}
const history = (p: Shared): Tool[] => [
  { icon: 'undo', tip: tipOf('Undo', 'undo'), off: !p.canUndo, run: p.onUndo },
  { icon: 'redo', tip: tipOf('Redo', 'redo'), off: !p.canRedo, run: p.onRedo },
  '|',
];
/** For tools with a near equivalent, see docs/greyed-out-options.md. */
const LATER = 'SolidCraft does this in another way; not built yet';
const gap = (label: string, tooltip = 'Not available in SolidCraft'): MenuEntry => ({ label, disabled: true, tooltip });

/** Undo, redo and search only. */
export const PlainToolbar = steady<Shared & { name: string }>((p) => <Toolbar name={p.name} onOpenMenu={p.onOpenMenu} onSearch={p.onSearch} tools={history(p)} />);

const FeatureToolbarView: React.FC<Shared & { active: DialogKind | null; onOpen: (k: DialogKind) => void }> = (p) => {
  const tool = (kind: DialogKind, icon: string, tip: string, menu?: MenuEntry[]): Tool => ({
    icon,
    tip: tipOf(tip, kind),
    menu,
    active: p.active === kind,
    run: () => p.onOpen(kind),
  });
  // The pattern tool stays the one used last.
  const [pattern, setPattern] = React.useState<DialogKind>('linearPattern');
  React.useEffect(() => {
    if (p.active === 'linearPattern' || p.active === 'circularPattern') setPattern(p.active);
  }, [p.active]);
  const go = (label: string, kind: DialogKind): MenuEntry => ({ label, shortcut: keyOf(kind), onClick: () => p.onOpen(kind) });
  return (
    <Toolbar
      name="Part Studio features"
      onOpenMenu={p.onOpenMenu}
      onSearch={p.onSearch}
      tools={[
        ...history(p),
        { ...(tool('sketch', 'sketch', 'Sketch') as Exclude<Tool, '|'>), label: 'Sketch' },
        '|',
        tool('extrude', 'extrude', 'Extrude'),
        tool('revolve', 'revolve', 'Revolve'),
        tool('sweep', 'sweep', 'Sweep'),
        tool('loft', 'loft', 'Loft'),
        tool('thicken', 'thicken', 'Thicken', [go('Thicken', 'thicken'), go('Enclose', 'enclose')]),
        '|',
        tool('fillet', 'fillet', 'Fillet', [go('Fillet', 'fillet'), go('Face blend', 'faceBlend')]),
        tool('chamfer', 'chamfer', 'Chamfer'),
        tool('draft', 'draft', 'Draft', [go('Draft', 'draft'), go('Body draft', 'bodyDraft')]),
        tool('rib', 'rib', 'Rib'),
        tool('shell', 'shell', 'Shell'),
        tool('hole', 'hole', 'Hole'),
        tool('thread', 'thread', 'External thread'),
        '|',
        tool(pattern, pattern === 'circularPattern' ? 'patternCircular' : 'patternLinear', pattern === 'circularPattern' ? 'Circular pattern' : 'Linear pattern', [
          go('Linear pattern', 'linearPattern'),
          go('Circular pattern', 'circularPattern'),
          go('Curve pattern', 'curvePattern'),
        ]),
        tool('mirror', 'mirror', 'Mirror'),
        '|',
        tool('boolean', 'boolean', 'Boolean'),
        tool('split', 'split', 'Split'),
        tool('transform', 'transform', 'Transform', [go('Transform', 'transform'), go('Wrap', 'wrap'), go('Decal', 'decal')]),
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
          gap('Constrained surface'),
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
          gap('Edit curve'),
          go('Routing curve', 'routingCurve'),
          { separator: true, label: '' },
          go('Mate connector', 'mateConnector'),
          go('Derived', 'derived'),
          go('Variable', 'variables'),
          gap('Query variable', LATER),
          go('Composite part', 'compositePart'),
          gap('Tag', LATER),
        ]),
        '|',
        tool('frame', 'frame', 'Frame', [
          go('Frame', 'frame'),
          go('Frame trim', 'frameTrim'),
          go('Gusset', 'gusset'),
          go('End cap', 'endCap'),
          gap('Cut list', LATER),
        ]),
        tool('sheetMetal', 'sheetMetal', 'Sheet metal model', [
          go('Sheet metal model', 'sheetMetal'),
          go('Flange', 'flange'),
          go('Hem', 'hem'),
          go('Tab', 'tab'),
          go('Bend', 'bend'),
          go('Jog', 'jog'),
          gap('Form', LATER),
          gap('Sheet metal loft', LATER),
          gap('Make joint', LATER),
          gap('Corner', 'Set the corner relief in the sheet metal model'),
          gap('Bend relief', 'Set the bend relief in the sheet metal model'),
          go('Corner break', 'cornerBreak'),
          gap('Finish sheet metal model', 'Not needed: the flat pattern is always up to date'),
        ]),
        { icon: 'customFeature', tip: 'Custom features (FeatureScript does not run in SolidCraft)', off: true },
      ]}
    />
  );
};

const AssemblyToolbarView: React.FC<
  Shared & {
    /** The dialog that is open, and the type of its joint. */
    active: DialogKind | null;
    joint: string | null;
    onOpen: (k: DialogKind) => void;
    onJoint: (type: string) => void;
    onRigidGroup: () => void;
    onGround: () => void;
  }
> = (p) => {
  const open = (kind: DialogKind, icon: string, tip: string, menu?: MenuEntry[]): Tool => ({ icon, tip: tipOf(tip, kind), menu, active: p.active === kind, run: () => p.onOpen(kind) });
  const relation = (label: string, kind: DialogKind, icon: string): MenuEntry => ({ label, icon, shortcut: keyOf(kind), onClick: () => p.onOpen(kind) });
  return (
    <Toolbar
      name="Assembly tools"
      onOpenMenu={p.onOpenMenu}
      onSearch={p.onSearch}
      tools={[
        ...history(p),
        { ...(open('insertParts', 'insertParts', 'Insert parts and assemblies') as Exclude<Tool, '|'>), label: 'Insert' },
        '|',
        ...JOINT_TYPES.map((t): Tool => ({ icon: t.icon, tip: `${t.label} joint`, active: p.active === 'joint' && p.joint === t.id, run: () => p.onJoint(t.id) })),
        '|',
        { icon: 'rigidGroup', tip: tipOf('Rigid group', 'rigidGroup'), run: p.onRigidGroup },
        { icon: 'ground', tip: tipOf('Ground or unground', 'ground'), run: p.onGround },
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
      ]}
    />
  );
};
export const AssemblyToolbar = steady(AssemblyToolbarView);

/** `onTool` gets the id of a shortcut. */
export const DrawingToolbar = steady<Shared & { tool: string | null; off: boolean; model: boolean; onTool: (id: string) => void }>((p) => {
  const tool = (id: string, icon: string, tip: string, name = id): Tool => ({ icon, tip: tipOf(tip, id), active: p.tool === name, off: p.off, run: () => p.onTool(id) });
  // What the two ways of drawing cannot do: see server/src/drawing.mjs.
  const unless = (why: string | false, t: Tool): Tool => (why && t !== '|' ? { ...t, tip: why, off: true } : t);
  const parts = p.model && 'Balloons and parts lists are for drawings of an assembly';
  return (
    <Toolbar
      name="Drawing tools"
      onOpenMenu={p.onOpenMenu}
      onSearch={p.onSearch}
      tools={[
        ...history(p),
        { ...(tool('insertView', 'viewInsert', 'Insert view') as Exclude<Tool, '|'>), label: 'View' },
        '|',
        tool('projectedView', 'viewProjected', 'Projected view'),
        tool('auxiliaryView', 'viewAuxiliary', 'Auxiliary view'),
        tool('sectionView', 'section', 'Section view'),
        tool('detailView', 'viewDetail', 'Detail view'),
        '|',
        tool('drawDimension', 'dimension', 'Dimension', 'dimension'),
        unless(!p.model && 'Model dimensions are for drawings of a Part Studio', tool('modelDimensions', 'modelDimension', 'Model dimensions')),
        tool('tolerance', 'tolerance', 'Dimension tolerance'),
        '|',
        tool('geometricTolerance', 'gdtFrame', 'Geometric tolerance', 'frame'),
        tool('datum', 'datum', 'Datum'),
        tool('surfaceFinish', 'surfaceFinish', 'Surface finish', 'finish'),
        '|',
        tool('note', 'note', 'Note'),
        tool('centerMark', 'centerMark', 'Center mark'),
        tool('centerLine', 'centerLine', 'Center line'),
        unless(parts, tool('balloon', 'balloon', 'Balloon')),
        unless(parts, tool('partsList', 'bom', 'Parts list')),
        '|',
        tool('addSheet', 'sheetAdd', 'Add sheet'),
        tool('sheetProperties', 'notes', 'Sheet properties'),
      ]}
    />
  );
});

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
  ],
  [
    { tool: 'patternLinear', label: 'Linear pattern', icon: 'patternLinear' },
    { tool: 'patternCircular', label: 'Circular pattern', icon: 'patternCircular' },
    { tool: 'transform', label: 'Transform', icon: 'transform' },
  ],
];

const SketchToolbarView: React.FC<
  Shared & {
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
    onInsert: (kind: 'drawing' | 'image') => void;
  }
> = (p) => {
  const pick = (t: SketchTool) => () => p.onTool(p.tool === t ? 'select' : t);
  const tool = (t: SketchTool, icon: string, tip: string, menu?: MenuEntry[]): Tool => ({ icon, tip: tipOf(tip, toolId(t)), menu, active: p.tool === t, off: !p.ready, run: pick(t) });
  // A button with a menu becomes the tool last chosen from it.
  const [last, setLast] = React.useState<Record<string, SketchTool>>({});
  React.useEffect(() => {
    const row = GROUPS.findIndex((g) => g.some((x) => x.tool === p.tool));
    if (row >= 0) setLast((l) => ({ ...l, [row]: p.tool }));
  }, [p.tool]);
  const group = (first: SketchTool, more: MenuEntry[] = []): Tool => {
    const row = GROUPS.findIndex((g) => g[0].tool === first);
    const now = GROUPS[row].find((x) => x.tool === last[row]) ?? GROUPS[row][0];
    return tool(now.tool, now.icon, now.label, [
      ...GROUPS[row].map((x) => ({ label: x.label, shortcut: keyOf(toolId(x.tool)), icon: x.icon, onClick: () => p.onTool(x.tool) })),
      ...more,
    ]);
  };
  const list = CONSTRAINTS.map((c) => ({ label: c.label, shortcut: keyOf(`c.${c.command}`), checked: p.constraint?.command === c.command, onClick: () => p.onConstraint(c) }));
  return (
    <Toolbar
      name="Sketch tools"
      onOpenMenu={p.onOpenMenu}
      onSearch={p.onSearch}
      tools={[
        ...history(p),
        { icon: 'extrude', tip: tipOf('Extrude', 'extrude'), off: !p.ready, run: p.onExtrude },
        { icon: 'revolve', tip: tipOf('Revolve', 'revolve'), off: !p.ready, run: p.onRevolve },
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
        { icon: 'construction', tip: tipOf('Construction', 'construction'), active: p.construction, off: !p.ready, run: p.onConstruction },
        '|',
        group('sketchFillet'),
        group('trim'),
        group('offset'),
        tool('mirror', 'mirror', 'Mirror'),
        group('patternLinear'),
        {
          icon: 'dxf',
          tip: 'Insert DXF or SVG',
          off: !p.ready,
          active: p.tool === 'image',
          run: () => p.onInsert('drawing'),
          menu: [
            { label: 'Insert DXF or SVG', icon: 'dxf', shortcut: keyOf('insertDrawing'), tooltip: 'SolidCraft does not read DWG', onClick: () => p.onInsert('drawing') },
            { label: 'Insert image', icon: 'image', shortcut: keyOf('insertImage'), onClick: () => p.onInsert('image') },
          ],
        },
        '|',
        tool('dimension', 'dimension', 'Dimension'),
        '|',
        {
          icon: 'constraint',
          tip: tipOf((p.constraint ?? CONSTRAINTS[0]).label, `c.${(p.constraint ?? CONSTRAINTS[0]).command}`),
          active: p.tool === 'constraint',
          off: !p.ready,
          run: () => p.onConstraint(p.constraint ?? CONSTRAINTS[0]),
          menu: [...list, gap('Flow')],
        },
      ]}
    />
  );
};
export const FeatureToolbar = steady(FeatureToolbarView);
export const SketchToolbar = steady(SketchToolbarView);
