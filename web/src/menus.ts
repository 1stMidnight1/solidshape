import type { AppState, CompositePart, DialogKind, FolderItem, InstanceItem, JointItem, MenuEntry, SelectionItem, TimelineItem } from './types';
import { isCurve, isPlane, isSketch, rowItem } from './app/rows';
import { bodyItem } from './viewer/bodyModel';
import { planeItem } from './viewer/pick';
import { keyOf } from './keys';

/** What the menus can do; the app fills it in. */
export interface Actions {
  open(kind: DialogKind, picked?: SelectionItem[]): void;
  sketchOn(plane: SelectionItem): void;
  edit(t: TimelineItem): void;
  rename(key: string): void;
  suppress(ids: number[], on: boolean): void;
  /** Lets configurations have a feature or not. */
  configure(id: number): void;
  remove(ids: number[]): void;
  removeBodies(names: string[]): void;
  editComposite(c: CompositePart): void;
  dissolve(c: CompositePart): void;
  removeCurves(items: SelectionItem[]): void;
  toFolder(ids: number[]): void;
  unpack(folder: number): void;
  removeFolder(f: FolderItem): void;
  suppressFolder(folder: number, on: boolean): void;
  rollTo(pos: number | 'end'): void;
  show(what: { bodies?: string[]; sketches?: number[]; planes?: string[] }, visible: boolean): void;
  isolate(names: string[] | null): void;
  opacity(names: string[], value: number): void;
  appearance(names: string[]): void;
  faceAppearance(faces: SelectionItem[]): void;
  material(names: string[]): void;
  exportBodies(names: string[]): void;
  drawPart(name: string): void;
  properties(name: string): void;
  exportSketch(t: TimelineItem): void;
  exportFace(s: SelectionItem): void;
  exportFlat(name: string): void;
  dependencies(t: TimelineItem): void;
  section(on: SelectionItem): void;
  zoomTo(items: SelectionItem[]): void;
  normalTo(item: SelectionItem | null): void;
  fit(): void;
  iso(): void;
  clear(): void;
  other(x: number, y: number): void;
  finishSketch(): void;
  openTab(id: string): void;
  duplicate(instance: number): void;
  ground(instances: number[], on: boolean): void;
  rigidGroup(instances: number[]): void;
  removeInstances(instances: number[], joints: number[]): void;
  editJoint(j: JointItem): void;
  /** Opens the sliders of what it can move. */
  moveJoint(j: JointItem): void;
  changeJoint(j: JointItem, to: { flip?: boolean; suppressed?: boolean }): void;
  construction(refs: string[]): void;
}

const SEP: MenuEntry = { separator: true, label: '' };
/** Without separators at the ends or next to each other. */
const tidy = (list: Array<MenuEntry | false | null | undefined>): MenuEntry[] => {
  const out: MenuEntry[] = [];
  for (const e of list) if (e && !(e.separator && (!out.length || out[out.length - 1].separator))) out.push(e);
  while (out[out.length - 1]?.separator) out.pop();
  return out;
};
const item = (label: string, onClick: () => void, extra: Partial<MenuEntry> = {}): MenuEntry => ({ label, onClick, ...extra });

export const allPlanes = (state: AppState) => ['Top', 'Front', 'Right', ...state.planes.map((p) => p.name)];
export const allSketches = (state: AppState) => state.timeline.filter((t) => !t.auto && (isSketch(t) || isCurve(t))).map((t) => t.id);

export function featureMenu(t: TimelineItem, picked: TimelineItem[], state: AppState, a: Actions): MenuEntry[] {
  const ids = picked.map((x) => x.id);
  const one = picked.length === 1;
  const drawn = picked.filter((x) => isSketch(x) || isCurve(x)).map((x) => x.id);
  const flat = picked.filter(isPlane).map((x) => x.name);
  const hidden = t.hidden;
  const anySketch = allSketches(state);
  return tidy([
    one && item('Rename', () => a.rename(`f${t.id}`), { shortcut: keyOf('rename') }),
    one && item('Edit…', () => a.edit(t), { shortcut: keyOf('edit') }),
    one && isPlane(t) && item('New sketch…', () => a.sketchOn(planeItem(t.name))),
    one && isPlane(t) && item('Offset plane…', () => a.open('plane', [planeItem(t.name)])),
    SEP,
    item('Add selection to folder…', () => a.toFolder(ids), { shortcut: keyOf('toFolder') }),
    Boolean(drawn.length || flat.length) && item(hidden ? 'Show' : 'Hide', () => a.show({ sketches: drawn, planes: flat }, Boolean(hidden))),
    drawn.length > 0 && item('Show all sketches', () => a.show({ sketches: anySketch }, true)),
    drawn.length > 0 && item('Hide all sketches', () => a.show({ sketches: anySketch }, false)),
    one && isPlane(t) && item('Hide other planes', () => a.show({ planes: allPlanes(state).filter((n) => n !== t.name) }, false)),
    one && isPlane(t) && item('Hide all planes', () => a.show({ planes: allPlanes(state) }, false)),
    one && isPlane(t) && item('Section view…', () => a.section(planeItem(t.name))),
    one && isSketch(t) && item('Export as DXF…', () => a.exportSketch(t)),
    SEP,
    item(picked.every((x) => x.suppressed) ? 'Unsuppress' : 'Suppress', () => a.suppress(ids, !picked.every((x) => x.suppressed)), { shortcut: keyOf('suppress') }),
    one && !state.configs.columns.some((c) => c.feature === t.id) && item('Configure suppression…', () => a.configure(t.id)),
    SEP,
    item('Zoom to selection', () => a.zoomTo(picked.map(rowItem)), { shortcut: keyOf('zoomTo') }),
    one && (isPlane(t) || isSketch(t)) && item('View normal to', () => a.normalTo(rowItem(t)), { shortcut: keyOf('normal') }),
    one && item('Show dependencies…', () => a.dependencies(t), { shortcut: keyOf('dependencies') }),
    one && item('Roll to here', () => a.rollTo(t.pos), { shortcut: keyOf('rollHere') }),
    one && item('Roll to end', () => a.rollTo('end'), { shortcut: keyOf('rollEnd') }),
    SEP,
    item('Delete…', () => a.remove(ids), { danger: true, shortcut: keyOf('delete') }),
  ]);
}

export function planeMenu(s: SelectionItem, state: AppState, a: Actions): MenuEntry[] {
  const hidden = state.hiddenPlanes.includes(s.id);
  const plane = s.kind === 'plane';
  return tidy([
    plane && item('New sketch…', () => a.sketchOn(s)),
    plane && item('Offset plane…', () => a.open('plane', [s])),
    SEP,
    item(hidden ? 'Show' : 'Hide', () => a.show({ planes: [s.id] }, hidden)),
    plane && item('Hide other planes', () => a.show({ planes: allPlanes(state).filter((n) => n !== s.id) }, false)),
    plane && item('Hide all planes', () => a.show({ planes: allPlanes(state) }, false)),
    state.hiddenPlanes.length > 0 && item('Show all planes', () => a.show({ planes: ['Origin', ...allPlanes(state)] }, true)),
    plane && item('Section view…', () => a.section(s)),
    SEP,
    item('Zoom to selection', () => a.zoomTo([s]), { shortcut: keyOf('zoomTo') }),
    plane && item('View normal to', () => a.normalTo(s), { shortcut: keyOf('normal') }),
  ]);
}

/** What a part can have done to it, in its own menu and in that of its faces. */
export function looks(names: string[], state: AppState, a: Actions, of: string): MenuEntry[] {
  const list = state.bodies.filter((b) => names.includes(b.name));
  const visible = list.some((b) => b.visible);
  const clear = list.length > 0 && list.every((b) => b.opacity < 1);
  const alone = state.isolated?.length === names.length && names.every((n) => state.isolated!.includes(n));
  return [
    item(visible ? `Hide${of}` : `Show${of}`, () => a.show({ bodies: names }, !visible), { shortcut: keyOf(visible ? 'hideParts' : 'showParts') }),
    alone ? item('Exit isolate', () => a.isolate(null), { shortcut: keyOf('isolate') }) : item('Isolate…', () => a.isolate(names), { shortcut: keyOf('isolate') }),
    item(clear ? 'Make opaque' : 'Make transparent…', () => a.opacity(names, clear ? 1 : 0.35), { shortcut: keyOf('transparent') }),
  ];
}
const sheetMetal = (state: AppState) => state.timeline.some((t) => /sheet/i.test(`${t.kind} ${t.type} ${t.ui?.kind}`));

/** For a mesh that is no solid yet. */
function meshes(names: string[], state: AppState, a: Actions): (MenuEntry | false)[] {
  if (names.length !== 1 || state.assembly || !state.bodies.find((b) => b.name === names[0])?.isMesh) return [];
  const go = (label: string, kind: DialogKind) => item(`${label}…`, () => a.open(kind, [bodyItem(names[0])]), { shortcut: keyOf(kind) });
  return [go('Convert mesh', 'convertMesh'), go('Reduce mesh', 'reduceMesh'), go('Section stack', 'sectionStack')];
}

export function bodyMenu(names: string[], state: AppState, a: Actions): MenuEntry[] {
  const one = names.length === 1;
  return tidy([
    one && item('Rename', () => a.rename(`b${names[0]}`), { shortcut: keyOf('rename') }),
    one && item('Properties…', () => a.properties(names[0])),
    item('Assign material…', () => a.material(names), { shortcut: keyOf('material') }),
    item('Edit appearance…', () => a.appearance(names), { shortcut: keyOf('appearances') }),
    names.length > 1 && item('Composite part…', () => a.open('compositePart', names.map(bodyItem))),
    one && item(`Create drawing of ${names[0]}…`, () => a.drawPart(names[0])),
    item('Export…', () => a.exportBodies(names), { shortcut: keyOf('export') }),
    SEP,
    ...meshes(names, state, a),
    SEP,
    one && sheetMetal(state) && item('Export flat pattern as DXF…', () => a.exportFlat(names[0])),
    SEP,
    ...looks(names, state, a, ''),
    SEP,
    item('Zoom to selection', () => a.zoomTo(names.map(bodyItem)), { shortcut: keyOf('zoomTo') }),
    SEP,
    item('Delete…', () => a.removeBodies(names), { danger: true }),
  ]);
}

/** `names` are those of its parts that exist. */
export function compositeMenu(c: CompositePart, names: string[], state: AppState, a: Actions): MenuEntry[] {
  return tidy([
    item('Rename', () => a.rename(`c${c.id}`)),
    item('Edit…', () => a.editComposite(c)),
    item('Assign material…', () => a.material(names)),
    item('Export…', () => a.exportBodies(names)),
    SEP,
    ...looks(names, state, a, ''),
    SEP,
    item('Zoom to selection', () => a.zoomTo(names.map(bodyItem))),
    SEP,
    item('Dissolve composite part', () => a.dissolve(c), { danger: true }),
  ]);
}

export function instanceMenu(picked: InstanceItem[], state: AppState, a: Actions): MenuEntry[] {
  const one = picked.length === 1 ? picked[0] : null;
  const from = one && state.tabs.find((t) => t.key === one.source);
  const names = picked.flatMap((o) => o.bodies);
  const grounded = picked.every((o) => o.grounded);
  return tidy([
    one && item('Rename', () => a.rename(`i${one.id}`), { shortcut: keyOf('rename') }),
    from && item(`Open ${from.name}`, () => a.openTab(from.id)),
    one && item('Duplicate', () => a.duplicate(one.id)),
    SEP,
    item(grounded ? 'Unground' : 'Ground', () => a.ground(picked.map((o) => o.id), !grounded), { shortcut: keyOf('ground') }),
    picked.length > 1 && item('Rigid group', () => a.rigidGroup(picked.map((o) => o.id)), { shortcut: keyOf('rigidGroup') }),
    SEP,
    names.length === 1 && item('Edit appearance…', () => a.appearance(names), { shortcut: keyOf('appearances') }),
    ...looks(names, state, a, ''),
    SEP,
    item('Export…', () => a.exportBodies(names), { shortcut: keyOf('export') }),
    item('Zoom to selection', () => a.zoomTo(names.map(bodyItem)), { shortcut: keyOf('zoomTo') }),
    SEP,
    item('Delete', () => a.removeInstances(picked.map((o) => o.id), []), { danger: true, shortcut: keyOf('delete') }),
  ]);
}

export function jointMenu(j: JointItem, a: Actions): MenuEntry[] {
  return tidy([
    item('Rename', () => a.rename(`j${j.id}`), { shortcut: keyOf('rename') }),
    item('Edit…', () => a.editJoint(j), { shortcut: keyOf('edit') }),
    j.values.length > 0 && !j.suppressed && item('Move…', () => a.moveJoint(j)),
    item('Flip', () => a.changeJoint(j, { flip: !j.flip })),
    SEP,
    item(j.suppressed ? 'Unsuppress' : 'Suppress', () => a.changeJoint(j, { suppressed: !j.suppressed }), { shortcut: keyOf('suppress') }),
    SEP,
    item('Delete', () => a.removeInstances([], [j.id]), { danger: true, shortcut: keyOf('delete') }),
  ]);
}

export function folderMenu(f: FolderItem, state: AppState, a: Actions): MenuEntry[] {
  const inside = state.timeline.filter((t) => f.features.includes(t.id));
  const off = inside.every((t) => t.suppressed);
  return tidy([
    item('Rename', () => a.rename(`g${f.id}`)),
    item(off ? 'Unsuppress' : 'Suppress', () => a.suppressFolder(f.id, !off)),
    item('Zoom to selection', () => a.zoomTo(inside.map(rowItem)), { shortcut: keyOf('zoomTo') }),
    SEP,
    item('Unpack folder', () => a.unpack(f.id)),
    item('Delete folder and its features…', () => a.removeFolder(f), { danger: true }),
  ]);
}

/** Right click in the view: `s` is under the cursor, null over nothing. */
export function canvasMenu(s: SelectionItem | null, picked: SelectionItem[], at: { x: number; y: number }, state: AppState, a: Actions): MenuEntry[] {
  const view = [
    picked.length > 0 && item('Clear selection', a.clear, { shortcut: keyOf('clear') }),
    item('Select other…', () => a.other(at.x, at.y), { shortcut: keyOf('selectOther') }),
    SEP,
    item('Zoom to fit', a.fit, { shortcut: keyOf('fit') }),
    picked.length > 0 && item('Zoom to selection', () => a.zoomTo(picked), { shortcut: keyOf('zoomTo') }),
  ];
  if (state.activeSketch != null) {
    const refs = picked.filter((x) => x.kind === 'sketchCurve' && x.ref && x.sketch === state.activeSketch).map((x) => x.ref!);
    const name = state.timeline.find((t) => t.id === state.activeSketch)?.name ?? 'sketch';
    const others = allSketches(state).filter((id) => id !== state.activeSketch);
    return tidy([
      item(`Confirm ${name}`, a.finishSketch),
      SEP,
      refs.length > 0 && item('Construction', () => a.construction(refs), { shortcut: keyOf('construction') }),
      item('Extrude…', () => a.open('extrude'), { shortcut: keyOf('extrude') }),
      item('Revolve…', () => a.open('revolve'), { shortcut: keyOf('revolve') }),
      SEP,
      others.length > 0 && item('Hide other sketches', () => a.show({ sketches: others }, false)),
      others.length > 0 && item('Show all sketches', () => a.show({ sketches: others }, true)),
      SEP,
      ...view,
      item('View normal to sketch plane', () => a.normalTo(null), { shortcut: keyOf('normal') }),
      SEP,
      refs.length > 0 && item(refs.length > 1 ? 'Delete sketch entities' : 'Delete sketch entity', () => a.removeCurves(picked), { danger: true, shortcut: keyOf('delete') }),
    ]);
  }
  if (!s) {
    const hidden = state.bodies.filter((b) => !b.visible).map((b) => b.name);
    return tidy([
      item('Show all', () => (state.isolated ? a.isolate(null) : a.show({ bodies: hidden }, true)), { disabled: !hidden.length }),
      SEP,
      ...view,
      item('Isometric', a.iso, { shortcut: keyOf('iso') }),
    ]);
  }
  if (s.kind === 'plane' || s.kind === 'origin') {
    const own = state.timeline.find((t) => isPlane(t) && t.name === s.id);
    return tidy([...(own ? featureMenu(own, [own], state, a) : planeMenu(s, state, a)), SEP, ...view.slice(0, 2)]);
  }
  const owner = state.timeline.find((t) => t.id === s.feature);
  const base = owner?.parentIds?.map((id) => state.timeline.find((t) => t.id === id)).find((t) => t && isSketch(t));
  const flat = s.kind === 'face' && s.surfaceType === 'plane';
  const names = [...new Set(picked.map((x) => x.body).filter((b): b is string => Boolean(b)))];
  const solid = Boolean(s.body);
  const meshed = state.bodies.find((b) => b.name === s.body)?.isMesh;
  return tidy([
    owner && item(`Edit ${owner.name}…`, () => a.edit(owner)),
    base && item(`Edit ${base.name}…`, () => a.edit(base)),
    owner && item('Show dependencies…', () => a.dependencies(owner)),
    SEP,
    flat && item('New sketch…', () => a.sketchOn(s), { shortcut: keyOf('sketch') }),
    (flat || s.kind === 'region' || s.kind === 'sketch') && item('Extrude…', () => a.open('extrude'), { shortcut: keyOf('extrude') }),
    (s.kind === 'region' || s.kind === 'sketch') && item('Revolve…', () => a.open('revolve'), { shortcut: keyOf('revolve') }),
    ...meshes(names, state, a),
    (s.kind === 'face' || s.kind === 'edge') && !meshed && item('Fillet…', () => a.open('fillet'), { shortcut: keyOf('fillet') }),
    (s.kind === 'face' || s.kind === 'edge') && !meshed && item('Chamfer…', () => a.open('chamfer')),
    flat && item('Section view…', () => a.section(s)),
    SEP,
    ...(solid ? looks(names, state, a, names.length === 1 ? ` ${names[0]}` : ' parts') : []),
    s.sketch != null && !solid && item('Hide sketch', () => a.show({ sketches: [s.sketch!] }, false)),
    SEP,
    flat && item('Export as DXF…', () => a.exportFace(s)),
    solid && item('Export…', () => a.exportBodies(names), { shortcut: keyOf('export') }),
    SEP,
    ...view,
    (flat || s.kind === 'region') && item('View normal to', () => a.normalTo(s), { shortcut: keyOf('normal') }),
    SEP,
    solid && item(`Assign material for ${names.length === 1 ? names[0] : `${names.length} parts`}…`, () => a.material(names), { shortcut: keyOf('material') }),
    solid && !state.assembly && picked.some((x) => x.kind === 'face') && item('Add face appearance…', () => a.faceAppearance(picked.filter((x) => x.kind === 'face'))),
    solid && item(`Edit appearance for ${names.length === 1 ? names[0] : `${names.length} parts`}…`, () => a.appearance(names), { shortcut: keyOf('appearances') }),
    SEP,
    solid && item(names.length === 1 ? `Delete ${names[0]}…` : 'Delete parts…', () => a.removeBodies(names), { danger: true }),
    owner && item(`Delete ${owner.name}`, () => a.remove([owner.id]), { danger: true }),
  ]);
}
