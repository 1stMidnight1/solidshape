/** Every shortcut in one place, with Onshape's defaults. The handler, the menus and the shortcut list all read it. */
export interface Shortcut {
  id: string;
  label: string;
  section: 'General' | 'Part Studio' | '3D view' | 'Sketch';
  group: string;
  keys: string[];
}

const S = (section: Shortcut['section'], group: string, rows: Array<[id: string, label: string, ...keys: string[]]>): Shortcut[] =>
  rows.map(([id, label, ...keys]) => ({ id, label, section, group, keys }));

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
    ['measure', 'Measure', '['],
  ]),
  ...S('General', 'Document', [
    ['save', 'Save', 'ctrl+s'],
    ['openFile', 'Open or save as', 'ctrl+o'],
    ['tabs', 'Tab manager', 'alt+t'],
    ['quickTabs', 'Quick tab switching', 'ctrl+space'],
  ]),
  ...S('Part Studio', 'Features', [
    ['sketch', 'Sketch', 'shift+s'],
    ['extrude', 'Extrude', 'shift+e'],
    ['revolve', 'Revolve', 'shift+w'],
    ['fillet', 'Fillet', 'shift+f'],
  ]),
  ...S('Part Studio', 'Feature list', [
    ['toggleSketches', 'Hide/show sketches', 'shift+h'],
    ['barUp', 'Move rollback bar up (bar selected)', 'up'],
    ['barDown', 'Move rollback bar down (bar selected)', 'down'],
  ]),
  ...S('3D view', 'Standard views', [
    ['front', 'Front view', 'shift+1'],
    ['back', 'Back view', 'shift+2'],
    ['left', 'Left view', 'shift+3'],
    ['right', 'Right view', 'shift+4'],
    ['top', 'Top view', 'shift+5'],
    ['bottom', 'Bottom view', 'shift+6'],
    ['iso', 'Isometric view', 'shift+7'],
    ['normal', 'View normal to', 'n'],
  ]),
  ...S('3D view', 'Zoom', [
    ['fit', 'Zoom to fit', 'f'],
    ['zoomWindow', 'Zoom to window', 'w'],
    ['zoomIn', 'Zoom in', 'shift+z'],
    ['zoomOut', 'Zoom out', 'z'],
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
  ...S('Sketch', 'Draw', [
    ['line', 'Line', 'l'],
    ['tangentArc', 'Line/tangent arc switch', 'shift+a'],
    ['rectCorner', 'Corner rectangle', 'g'],
    ['rectCenter', 'Center point rectangle', 'r'],
    ['circle', 'Center point circle', 'c'],
    ['arc3pt', '3 point arc', 'a'],
    ['point', 'Point', 'shift+s'],
    ['construction', 'Toggle construction', 'q'],
    ['use', 'Use', 'u'],
  ]),
  ...S('Sketch', 'Change', [
    ['dimension', 'Dimension', 'd'],
    ['trim', 'Trim', 'm'],
    ['extend', 'Extend', 'x'],
    ['offset', 'Offset', 'o'],
    ['sketchFillet', 'Sketch fillet', 'shift+f'],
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
  const code = e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1] ?? ({ Slash: '/', BracketLeft: '[', BracketRight: ']', Backquote: '`' } as Record<string, string>)[e.code];
  if (code && (e.shiftKey || e.altKey || k === 'dead')) k = code;
  k = NAMED[k] ?? k;
  return `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${k}`;
}

/** The keys of a shortcut as they are now. */
export const keysOf = (id: string): string[] => SHORTCUTS.find((s) => s.id === id)?.keys ?? [];
/** Its first key, for menus. */
export const keyOf = (id: string): string | undefined => keysOf(id)[0];

/** What a key press does, given which sections apply; an earlier section wins. */
export function actionsOf(combo: string, sections: Array<Shortcut['section']>): string[] {
  return SHORTCUTS.filter((s) => sections.includes(s.section) && s.keys.includes(combo))
    .sort((a, b) => sections.indexOf(a.section) - sections.indexOf(b.section))
    .map((s) => s.id);
}
