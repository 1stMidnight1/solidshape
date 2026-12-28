import React from 'react';
import { Icon } from '../icons';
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
    <button type="button" className="search" title="Search tools (alt+c)" onClick={onSearch}>
      Search tools… <kbd>alt</kbd>
      <kbd>c</kbd>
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

interface Shared {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onSearch: () => void;
}
const history = (p: Shared): Tool[] => [
  { icon: 'undo', tip: 'Undo (ctrl+z)', off: !p.canUndo, run: p.onUndo },
  { icon: 'redo', tip: 'Redo (ctrl+y)', off: !p.canRedo, run: p.onRedo },
  '|',
];
const gap = (label: string): MenuEntry => ({ label, disabled: true, tooltip: 'Not available in SolidCraft' });

export const FeatureToolbar: React.FC<Shared & { active: DialogKind | null; onOpen: (k: DialogKind) => void }> = (p) => {
  const tool = (kind: DialogKind, icon: string, tip: string, menu?: MenuEntry[]): Tool => ({
    icon,
    tip,
    menu,
    active: p.active === kind,
    run: () => p.onOpen(kind),
  });
  // The pattern tool stays the one used last.
  const [pattern, setPattern] = React.useState<DialogKind>('linearPattern');
  React.useEffect(() => {
    if (p.active === 'linearPattern' || p.active === 'circularPattern') setPattern(p.active);
  }, [p.active]);
  const go = (label: string, kind: DialogKind, shortcut?: string): MenuEntry => ({ label, shortcut, onClick: () => p.onOpen(kind) });
  return (
    <Toolbar
      name="Part Studio features"
      onOpenMenu={p.onOpenMenu}
      onSearch={p.onSearch}
      tools={[
        ...history(p),
        { ...(tool('sketch', 'sketch', 'Sketch (shift+s)') as Exclude<Tool, '|'>), label: 'Sketch' },
        '|',
        tool('extrude', 'extrude', 'Extrude (shift+e)'),
        tool('revolve', 'revolve', 'Revolve (shift+w)'),
        tool('sweep', 'sweep', 'Sweep'),
        tool('loft', 'loft', 'Loft'),
        tool('thicken', 'thicken', 'Thicken', [go('Thicken', 'thicken'), go('Enclose', 'enclose')]),
        '|',
        tool('fillet', 'fillet', 'Fillet (shift+f)', [go('Fillet', 'fillet', 'shift+f'), go('Face blend', 'faceBlend')]),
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
          gap('Derived'),
          go('Variable', 'variables'),
          gap('Query variable'),
          gap('Composite part'),
          gap('Tag'),
        ]),
        '|',
        tool('frame', 'frame', 'Frame', [
          go('Frame', 'frame'),
          go('Frame trim', 'frameTrim'),
          go('Gusset', 'gusset'),
          go('End cap', 'endCap'),
          gap('Cut list'),
        ]),
        tool('sheetMetal', 'sheetMetal', 'Sheet metal model', [
          go('Sheet metal model', 'sheetMetal'),
          go('Flange', 'flange'),
          go('Hem', 'hem'),
          go('Tab', 'tab'),
          go('Bend', 'bend'),
          go('Jog', 'jog'),
          gap('Form'),
          gap('Sheet metal loft'),
          gap('Make joint'),
          gap('Corner'),
          gap('Bend relief'),
          gap('Corner break'),
          gap('Finish sheet metal model'),
        ]),
        { icon: 'customFeature', tip: 'Custom features (FeatureScript does not run in SolidCraft)', off: true },
      ]}
    />
  );
};

export interface ConstraintTool {
  command: string;
  label: string;
}
export const CONSTRAINTS: Array<ConstraintTool & { key: string }> = [
  { label: 'Coincident', command: 'coincident', key: 'i' },
  { label: 'Concentric', command: 'concentric', key: 'shift+o' },
  { label: 'Parallel', command: 'parallel', key: 'b' },
  { label: 'Tangent', command: 'tangent', key: 't' },
  { label: 'Horizontal', command: 'horizontal', key: 'h' },
  { label: 'Vertical', command: 'vertical', key: 'v' },
  { label: 'Perpendicular', command: 'perpendicular', key: 'shift+l' },
  { label: 'Equal', command: 'equal', key: 'e' },
  { label: 'Midpoint', command: 'midpoint', key: 'shift+m' },
  { label: 'Normal', command: 'normal', key: 'shift+k' },
  { label: 'Pierce', command: 'pierce', key: 'shift+g' },
  { label: 'Symmetric', command: 'symmetry', key: 'shift+q' },
  { label: 'Fix', command: 'fix', key: 'shift+j' },
  { label: 'Curvature', command: 'curvature', key: 'shift+u' },
];

/** Tools that share a button, in the order of its menu. */
const GROUPS: Array<Array<{ tool: SketchTool; label: string; icon: string; key?: string }>> = [
  [
    { tool: 'line', label: 'Line', icon: 'line', key: 'l' },
    { tool: 'lineMid', label: 'Midpoint line', icon: 'lineMid' },
  ],
  [
    { tool: 'rectCorner', label: 'Corner rectangle', icon: 'rect', key: 'g' },
    { tool: 'rectCenter', label: 'Center point rectangle', icon: 'rectCenter', key: 'r' },
    { tool: 'rectAligned', label: 'Aligned rectangle', icon: 'rectAligned' },
  ],
  [
    { tool: 'circle', label: 'Center point circle', icon: 'circle', key: 'c' },
    { tool: 'circle3', label: '3 point circle', icon: 'circle3' },
    { tool: 'ellipse', label: 'Ellipse', icon: 'ellipse' },
  ],
  [
    { tool: 'arc3pt', label: '3 point arc', icon: 'arc', key: 'a' },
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
    { tool: 'sketchFillet', label: 'Fillet', icon: 'sketchFillet', key: 'shift+f' },
    { tool: 'sketchChamfer', label: 'Chamfer', icon: 'sketchChamfer' },
  ],
  [
    { tool: 'trim', label: 'Trim', icon: 'trim', key: 'm' },
    { tool: 'extend', label: 'Extend', icon: 'extend', key: 'x' },
    { tool: 'split', label: 'Split', icon: 'sketchSplit' },
  ],
  [
    { tool: 'offset', label: 'Offset', icon: 'offset', key: 'o' },
    { tool: 'slot', label: 'Slot', icon: 'slot' },
  ],
  [
    { tool: 'use', label: 'Use', icon: 'project', key: 'u' },
    { tool: 'intersect', label: 'Intersection', icon: 'intersect' },
  ],
  [
    { tool: 'patternLinear', label: 'Linear pattern', icon: 'patternLinear' },
    { tool: 'patternCircular', label: 'Circular pattern', icon: 'patternCircular' },
    { tool: 'transform', label: 'Transform', icon: 'transform' },
  ],
];

export const SketchToolbar: React.FC<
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
  const tool = (t: SketchTool, icon: string, tip: string, menu?: MenuEntry[]): Tool => ({ icon, tip, menu, active: p.tool === t, off: !p.ready, run: pick(t) });
  // A button with a menu becomes the tool last chosen from it.
  const [last, setLast] = React.useState<Record<string, SketchTool>>({});
  React.useEffect(() => {
    const row = GROUPS.findIndex((g) => g.some((x) => x.tool === p.tool));
    if (row >= 0) setLast((l) => ({ ...l, [row]: p.tool }));
  }, [p.tool]);
  const group = (first: SketchTool, more: MenuEntry[] = []): Tool => {
    const row = GROUPS.findIndex((g) => g[0].tool === first);
    const now = GROUPS[row].find((x) => x.tool === last[row]) ?? GROUPS[row][0];
    return tool(now.tool, now.icon, now.key ? `${now.label} (${now.key})` : now.label, [
      ...GROUPS[row].map((x) => ({ label: x.label, shortcut: x.key, icon: x.icon, onClick: () => p.onTool(x.tool) })),
      ...more,
    ]);
  };
  const list = CONSTRAINTS.map((c) => ({ label: c.label, shortcut: c.key, checked: p.constraint?.command === c.command, onClick: () => p.onConstraint(c) }));
  return (
    <Toolbar
      name="Sketch tools"
      onOpenMenu={p.onOpenMenu}
      onSearch={p.onSearch}
      tools={[
        ...history(p),
        { icon: 'extrude', tip: 'Extrude (shift+e)', off: !p.ready, run: p.onExtrude },
        { icon: 'revolve', tip: 'Revolve (shift+w)', off: !p.ready, run: p.onRevolve },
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
        { icon: 'construction', tip: 'Construction (q)', active: p.construction, off: !p.ready, run: p.onConstruction },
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
            { label: 'Insert DXF or SVG', icon: 'dxf', tooltip: 'SolidCraft does not read DWG', onClick: () => p.onInsert('drawing') },
            { label: 'Insert image', icon: 'image', onClick: () => p.onInsert('image') },
          ],
        },
        '|',
        tool('dimension', 'dimension', 'Dimension (d)'),
        '|',
        {
          icon: 'constraint',
          tip: p.constraint?.label ?? 'Coincident (i)',
          active: p.tool === 'constraint',
          off: !p.ready,
          run: () => p.onConstraint(p.constraint ?? CONSTRAINTS[0]),
          menu: [...list, gap('Flow')],
        },
      ]}
    />
  );
};
