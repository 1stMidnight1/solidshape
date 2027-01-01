/** Changes to what is there: tabs, variables, configurations, features, parts, the past. */
import { api } from '../api';
import { isCurve, isPlane, isSketch } from '../app/rows';
import { sizesIn } from '../features/configure';
import { barAt, followAll, followers } from '../features/follow';
import { allPlanes, allSketches } from '../menus';
import type { AppState, HistoryList, PropertyValues, TabItem } from '../types';
import { readings, show } from '../viewer/measure';
import { weigh } from '../viewer/weigh';
import { changes, overview, SAME, tabLine, TYPES, variableLine, variablesOf } from './describe';
import { at, featureNamed, resolveAll, round, type Ref } from './refs';
import { exact, mark, run, say, state, take } from './window';

const list = <T>(x: T | T[] | null | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const need = (x: unknown, what: string) => {
  if (x == null || x === '' || (Array.isArray(x) && !x.length)) throw new Error(`Give ${what}.`);
};
/** A number without a unit means millimetres in every document. Variables may be written #name, as people do. */
export const sized = (x: unknown) => (typeof x === 'number' || /^\s*-?\d*\.?\d+\s*$/.test(String(x)) ? `${x} mm` : String(x).replace(/#(?=[\p{L}_])/gu, ''));

/* ------------------------------------------------------------------ tabs */

export function tabNamed(s: AppState, name: string, types?: TabItem['type'][]): TabItem {
  const all = types ? s.tabs.filter((t) => types.includes(t.type)) : s.tabs;
  const hit = all.find((t) => t.name === name || t.key === name) ?? all.find((t) => t.name.toLowerCase() === String(name).toLowerCase());
  if (!hit) throw new Error(`There is no ${types ? types.map((t) => TYPES[t]).join(' or ') : 'tab'} “${name}”. There are: ${all.map((t) => t.name).join(', ') || 'none'}.`);
  return hit;
}
/** Parts of a tab by the names they have there, or all of them. Those that are named must exist. */
export async function partsIn(t: TabItem, names?: string[]): Promise<string[]> {
  let s = await state();
  if (t.id !== s.activeTabId && t.parts === null) s = take((await api.tabParts(t.key)).state);
  const there = t.id === s.activeTabId ? s.bodies.map((b) => b.name) : s.tabs.find((x) => x.key === t.key)?.parts ?? [];
  if (!there.length) throw new Error(`There are no parts in ${t.name} yet.`);
  if (!names) return there;
  return names.map((n) => {
    const own = n.replace(/^part:/, '');
    if (!there.includes(own)) throw new Error(`${t.name} has no part “${own}”. There are: ${there.join(', ')}.`);
    return own;
  });
}
export async function tabs(a: { action: string; tab?: string; type?: string; name?: string; file?: { path: string; name?: string } }): Promise<string> {
  const s = await state();
  const its = () => tabNamed(s, a.tab ?? s.tabs.find((t) => t.id === s.activeTabId)!.name);
  switch (a.action) {
    case 'open':
      need(a.tab, 'the name of the tab to open');
      take((await api.switchTab(its().id)).state);
      return overview(await exact());
    case 'create': {
      const type = (Object.keys(TYPES) as TabItem['type'][]).find((k) => k === a.type || TYPES[k].toLowerCase() === String(a.type ?? 'part-studio').toLowerCase());
      if (!type) throw new Error(`type is one of: ${Object.keys(TYPES).join(', ')}.`);
      if (type === 'drawing') throw new Error('A drawing is made with create_drawing.');
      take((await api.createTab(type, a.name)).state);
      return overview(await exact());
    }
    case 'import':
      need(a.file, 'the file, from send_file');
      take((await api.importTab(a.file!.path, a.name ?? (a.file!.name ?? 'Import').replace(/\.\w+$/, ''), a.file!.name ?? 'file')).state);
      return overview(await exact());
    case 'rename':
      need(a.name, 'the new name');
      take((await api.renameTab(its().id, a.name!)).state);
      break;
    case 'duplicate':
      take((await api.duplicateTab(its().id)).state);
      return overview(await exact());
    case 'delete':
      need(a.tab, 'the name of the tab to delete');
      take((await api.closeTab(its().id)).state);
      break;
    default:
      throw new Error('action is one of: open, create, import, rename, duplicate, delete.');
  }
  const now = await state();
  return now.tabs.map((t) => tabLine(t, now)).join('\n');
}

/* ------------------------------------------------------------------ measuring */

export async function measure(items: Ref[]): Promise<string> {
  const s = await exact();
  need(items, 'one or more things to measure');
  const picked = resolveAll(items, s);
  const out = await readings(picked, s);
  const line = (r: (typeof out)[number]) => (r.xyz && r.value === 0 && /Position|Center$/.test(r.label) ? `${r.label}: ${at(r.xyz)}` : `${r.label}: ${show(r, 'mm')}${r.xyz ? `, along x, y, z: ${at(r.xyz)}` : ''}`);
  return out.map(line).join('\n') || 'There is nothing to measure about this. For the distance between two things give exactly two.';
}
export async function mass(a: { parts?: string[]; approximate?: boolean }): Promise<string> {
  const s = await exact();
  if (!s.bodies.length) throw new Error('There are no parts yet.');
  const names = a.parts?.length ? [...new Set(resolveAll(a.parts, s).map((i) => i.body!))].filter(Boolean) : s.bodies.map((b) => b.name);
  const one = async (list: string[]) => {
    const m = await weigh(s, list, a.approximate === false);
    return { m, text: [m.missing.length ? 'no material, so no mass' : `mass ${round(m.mass, 4)} g`, `volume ${round(m.volume, 3)} mm³`, `area ${round(m.area, 3)} mm²`, m.center ? `center of mass ${at(m.center)}` : '', m.rough ? `approximate, since ${m.rough === 'simplified' ? 'a pattern is simplified' : 'a part has more than 500 faces'}` : ''].filter(Boolean).join(', ') };
  };
  const all = await one(names);
  const lines = [`${names.length > 1 ? `Together (${names.length} parts)` : names[0]}: ${all.text}`];
  if (names.length > 1 && names.length <= 60) for (const n of names) lines.push(`${n}: ${(await one([n])).text}`);
  if (names.length === s.bodies.length && !all.m.rough) {
    const whole = await api.ask<Record<string, any>>('assembly.mass_properties', {}, { whole: true }).catch(() => null);
    const inertia = whole?.groups?.[0]?.mass?.inertia_world_kg_mm2 as number[][] | undefined;
    if (inertia) lines.push(`Moments of inertia about the origin’s axes (g mm²): ${inertia.map((r) => `[${r.map((x) => round(x * 1000, 1)).join(', ')}]`).join(' ')}`);
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------------ variables and configurations */

interface Variable {
  name: string;
  value?: string | number;
  description?: string;
  rename?: string;
  delete?: boolean;
}
export async function variables(a: { set?: Variable[]; insert?: string; remove?: string }): Promise<string> {
  const before = await exact();
  const call = (p: Parameters<typeof api.manageParameter>[0]) => api.manageParameter({ ...p, gesture: mark(), due: followers(before.timeline) }).then((r) => take(r.state));
  for (const v of a.set ?? []) {
    const name = String(v.name ?? '').replace(/^#/, '');
    need(name, 'the name of the variable');
    const now = variablesOf(await state()).find((p) => p.name === name);
    const expression = v.value == null ? undefined : sized(v.value);
    if (v.delete) await call({ action: 'delete', name });
    else if (now) await call({ action: 'change', name, ...(expression ? { expression } : {}), ...(v.rename ? { new_name: v.rename.replace(/^#/, '') } : {}), ...(v.description != null ? { comment: v.description } : {}) });
    else if (!expression) throw new Error(`There is no variable #${name} yet. Give it a value to make it.`);
    else await call({ action: 'add', name, expression, comment: v.description ?? '' });
  }
  for (const [action, name] of [['insert', a.insert], ['detach', a.remove]] as const) if (name) await call({ action, studio: tabNamed(before, name, ['variable-studio']).key });
  const now = await exact();
  if (!a.set?.length && !a.insert && !a.remove) return variablesOf(now).map((p) => variableLine(p, now)).join('\n') || 'There are no variables yet.';
  await followAll(now, 0, mark(), take, say);
  return changes(before, await exact());
}

interface Configuration {
  name: string;
  values?: Record<string, string | number | boolean>;
  rename?: string;
  delete?: boolean;
}
export async function configurations(a: { configure?: string[]; unconfigure?: string[]; rows?: Configuration[]; show?: string }): Promise<string> {
  const before = await exact();
  if (before.tabs.find((t) => t.id === before.activeTabId)?.type !== 'part-studio') throw new Error('Configurations belong to a Part Studio. Open one first.');
  const column = (s: AppState, name: string) => {
    const own = name.replace(/^#/, '');
    const c = s.configs.columns.find((x) => x.param === own || x.label === name || x.label === own);
    if (!c) throw new Error(`“${name}” is not configured. Configured are: ${s.configs.columns.map((x) => x.label).join(', ') || 'none'}. Add it with configure.`);
    return c;
  };
  for (const name of a.configure ?? []) {
    const own = name.replace(/^#/, '');
    const isVariable = variablesOf(before).some((p) => p.name === own);
    if (!isVariable && !before.timeline.some((t) => t.name === name)) {
      // “Extrude 1 Depth”: a size of a feature or a dimension of a sketch.
      const t = before.timeline.filter((x) => !x.auto && new RegExp(`^${x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ .:/]`).test(name)).sort((x, y) => y.name.length - x.name.length)[0];
      if (t) {
        const sizes = sizesIn(t, before);
        const want = name.slice(t.name.length + 1).trim().toLowerCase();
        const size = sizes.find((x) => [x.label, x.key, x.dim, x.param].some((w) => w?.toLowerCase() === want));
        if (!size) throw new Error(`${t.name} has no size “${name.slice(t.name.length + 1)}” to configure. It has: ${sizes.map((x) => `${x.label} (${x.expression})`).join(', ') || 'none'}.`);
        take((await api.updateMeta({ configured: { [size.param]: { feature: t.id, key: size.key, label: size.label } } })).state);
        await run('config.configure', { params: [size.param] });
        continue;
      }
    }
    await run('config.configure', isVariable ? { params: [own] } : { features: [featureNamed(before, name).id] });
  }
  for (const name of a.unconfigure ?? []) {
    const c = column(await state(), name);
    await run('config.column', { ...(c.param ? { param: c.param } : { feature: c.feature }), delete: true });
  }
  for (const r of a.rows ?? []) {
    need(r.name, 'the name of the configuration');
    const s = await state();
    const there = s.configs.rows.some((x) => x.name === r.name);
    if (r.delete) {
      await run('config.row', { name: r.name, delete: true });
      continue;
    }
    // What a configuration says about a feature is whether it is left out; here it is whether it is there.
    const values = Object.fromEntries(Object.entries(r.values ?? {}).map(([k, v]) => {
      const c = column(s, k);
      return [c.key, c.param ? sized(v) : String(!(v === true || v === 'true'))];
    }));
    if (!there) await run('config.row', { name: r.name });
    if (Object.keys(values).length || r.rename) await run('config.row', { name: r.name, ...(Object.keys(values).length ? { values } : {}), ...(r.rename ? { rename: r.rename } : {}) });
  }
  if (a.show) await run('config.activate', { row: a.show });
  if (a.show || a.rows) await followAll(await exact(), 0, mark(), take, say);
  const now = await exact();
  const { columns, rows, active } = now.configs;
  const table = rows.map((r) => `${r.name}${r.name === active ? ' (shown)' : ''} — ${columns.map((c) => `${c.param ? `#${c.param}` : c.label}: ${c.param ? r.values[c.key] ?? '–' : r.values[c.key] === 'true' ? 'left out' : 'there'}`).join(', ')}`);
  const changed = a.show || a.configure || a.rows || a.unconfigure ? changes(before, now) : '';
  return [table.join('\n') || 'There are no configurations. Name variables or features in configure to begin.', changed].filter(Boolean).join('\n\n');
}

/* ------------------------------------------------------------------ features */

export async function changeFeatures(a: { action: string; features?: string[]; name?: string; after?: string | null; folder?: string }): Promise<string> {
  const before = await exact();
  const folder = (name: string) => {
    const f = before.folders.find((x) => x.name === name);
    if (!f) throw new Error(`There is no folder “${name}”. There are: ${before.folders.map((x) => x.name).join(', ') || 'none'}.`);
    return f;
  };
  // A folder stands for what is in it.
  const items = () => {
    need(a.features, 'the features');
    return list(a.features).flatMap((n) => {
      const f = before.folders.find((x) => x.name === n);
      return f && !before.timeline.some((t) => t.name === n) ? before.timeline.filter((t) => f.features.includes(t.id)) : [featureNamed(before, n.replace(/^(feature|sketch|plane):/, ''))];
    });
  };
  const only = () => {
    const l = items();
    if (l.length !== 1) throw new Error('Give one feature for this.');
    return l[0];
  };
  let from = Infinity;
  switch (a.action) {
    case 'delete': {
      const features = items().map((t) => t.id);
      await run('timeline.delete', { features });
      from = 0;
      break;
    }
    case 'suppress':
    case 'unsuppress':
      await run('timeline.suppress', { features: items().map((t) => t.id), suppressed: a.action === 'suppress' });
      from = 0;
      break;
    case 'rename': {
      need(a.name, 'the new name');
      const f = a.features?.length === 1 && !before.timeline.some((t) => t.name === a.features![0]) ? before.folders.find((x) => x.name === a.features![0]) : null;
      if (f) await run('timeline.rename_group', { group: f.id, name: a.name });
      else await run('timeline.rename', { feature: only().id, name: a.name });
      break;
    }
    case 'move':
      if (a.after === undefined) throw new Error('Give the feature to put them after, or null for the very beginning.');
      await run('timeline.move_many', { features: items().map((t) => t.id), after: a.after === null ? null : featureNamed(before, a.after).id, allow_errors: true });
      from = 0;
      break;
    case 'folder': {
      need(a.name, 'the name of the folder');
      const rows = before.timeline.filter((t) => !t.auto);
      const ids = items().map((t) => t.id);
      const places = rows.flatMap((t, i) => (ids.includes(t.id) ? [i] : []));
      const last = places[places.length - 1];
      // A folder holds features that follow each other, so scattered ones gather at the last of them.
      if (last - places[0] >= places.length) await run('timeline.move_many', { features: places.slice(0, -1).map((i) => rows[i].id), before: rows[last].id, allow_errors: true });
      await run('timeline.group', { name: a.name, features: ids, parent: null });
      break;
    }
    case 'unpack_folder':
      need(a.folder ?? a.name, 'the folder');
      await run('timeline.ungroup', { group: folder((a.folder ?? a.name)!).id });
      break;
    case 'roll_to':
      if ((await run('timeline.roll_to', { position: only().pos })).result?.behind) from = barAt(before.timeline);
      break;
    case 'roll_to_end':
      if ((await run('timeline.roll_to', { position: before.timeline.length })).result?.behind) from = barAt(before.timeline);
      break;
    case 'hide':
    case 'show': {
      const l = a.features?.length ? items() : [];
      const what = { sketches: l.filter((t) => isSketch(t) || isCurve(t)).map((t) => t.id), planes: l.filter(isPlane).map((t) => t.name) };
      if (l.length && !what.sketches.length && !what.planes.length) throw new Error('Only sketches, curves and planes are hidden here. For parts use change_parts.');
      take((await api.updateMeta({ show: { ...(l.length ? what : { sketches: allSketches(before), planes: allPlanes(before) }), visible: a.action === 'show' } })).state);
      return 'Done.';
    }
    default:
      throw new Error('action is one of: delete, suppress, unsuppress, rename, move, folder, unpack_folder, roll_to, roll_to_end, hide, show.');
  }
  if (Number.isFinite(from)) await followAll(await exact(), from, mark(), take, say);
  return changes(before, await exact());
}

/* ------------------------------------------------------------------ parts */

const TEXTS: Record<string, string> = {
  description: 'description', part_number: 'partNumber', revision: 'revision', state: 'state', vendor: 'vendor', project: 'project', product_line: 'productLine',
  title_1: 'title1', title_2: 'title2', title_3: 'title3', not_revision_managed: 'unmanaged', exclude_from_bom: 'noBom', unit_of_measure: 'unitOfMeasure',
};
interface PartChange {
  parts?: Array<string | { ref: string }>;
  faces?: Ref | Ref[];
  rename?: string;
  color?: string | null;
  opacity?: number;
  material?: string;
  density?: number;
  mass_kg?: number | null;
  properties?: Record<string, string | boolean>;
  visible?: boolean;
  isolate?: boolean;
  delete?: boolean;
}
export async function changeParts(a: PartChange): Promise<string> {
  const before = await exact();
  const picked = [...new Set(resolveAll(a.parts as Ref[], before).map((i) => i.body).filter((b): b is string => Boolean(b)))];
  const some = () => {
    if (!picked.length) throw new Error('Give the parts this is for.');
    return picked;
  };
  if (a.isolate === false) take((await api.updateMeta({ isolated: null })).state);
  if (a.delete) {
    await run('solid.remove', { bodies: some(), name: nextDelete(before) });
    return changes(before, await exact());
  }
  if (a.material) {
    const own = (await api.prefs()).materials;
    const known = (await api.ask<{ materials: Array<{ name: string; user?: boolean }> }>('material.list')).materials;
    // One nobody has yet is made for this document.
    if (a.density != null && !(a.density > 0 && a.density <= 1000)) throw new Error('density is in g/cm³ and more than 0.');
    const there = known.find((m) => m.name.toLowerCase() === a.material!.toLowerCase());
    if (a.density != null && (there ? !there.user : own.some((m) => m.name.toLowerCase() === a.material!.toLowerCase()))) throw new Error(`${a.material} is in the library and has its density already. Leave density out, or choose another name.`);
    if (a.density != null) await run(there ? 'material.edit' : 'material.create', { [there ? 'material' : 'name']: there?.name ?? a.material, density_g_cm3: a.density });
    const names = [...own, ...known, ...(a.density != null && !there ? [{ name: a.material }] : [])].map((m) => m.name);
    const want = a.material.toLowerCase();
    const hit = names.find((n) => n.toLowerCase() === want) ?? (names.filter((n) => n.toLowerCase().includes(want)).length === 1 ? names.find((n) => n.toLowerCase().includes(want)) : undefined);
    if (!hit) {
      const close = names.filter((n) => want.split(/\W+/).some((w) => w.length > 2 && n.toLowerCase().includes(w)));
      throw new Error(`There is no material “${a.material}”. ${close.length ? `Like it are: ${[...new Set(close)].slice(0, 40).join(', ')}.` : `There are: ${[...new Set(names)].join(', ')}.`} For another one give its density as well.`);
    }
    await run('material.assign', { bodies: some(), material: hit });
  }
  if (a.faces) {
    if (a.color === undefined) throw new Error('Give the color for the faces.');
    if (a.opacity != null) throw new Error('Faces have a color of their own, but the opacity of their part.');
    if (a.color && !/^#[0-9a-f]{6}$/i.test(a.color)) throw new Error('A color is given like #3366cc.');
    const faces = resolveAll(a.faces, before);
    if (!faces.length || faces.some((f) => f.kind !== 'face')) throw new Error('faces takes faces only.');
    take((await api.paint([], a.color ? { color: a.color, opacity: 1 } : null, mark(), faces)).state);
  } else if (a.color !== undefined || a.opacity != null) {
    if (a.color && !/^#[0-9a-f]{6}$/i.test(a.color)) throw new Error('A color is given like #3366cc.');
    const of = (n: string) => (a.color === undefined ? before.bodies.find((b) => b.name === n)?.color ?? '#8cb8d4' : a.color);
    // Each keeps the colour it has when only its opacity changes.
    for (const color of new Set(some().map(of))) {
      const list = picked.filter((n) => of(n) === color);
      const opacity = a.opacity ?? before.bodies.find((b) => b.name === list[0])?.opacity ?? 1;
      take((await api.paint(list, color ? { color, opacity } : null, mark())).state);
    }
  }
  if (a.mass_kg !== undefined) for (const body of some()) await run('body.mass', { body, mass: a.mass_kg });
  if (a.properties || a.mass_kg !== undefined) {
    const more: PropertyValues = a.mass_kg !== undefined ? { mass: a.mass_kg ?? undefined } : {};
    for (const [k, v] of Object.entries(a.properties ?? {})) {
      const key = TEXTS[k] ?? Object.values(TEXTS).find((x) => x === k);
      if (!key) throw new Error(`There is no property “${k}”. There are: ${Object.keys(TEXTS).join(', ')}.`);
      more[key] = v;
    }
    // Without parts the properties are those of the Part Studio itself.
    for (const name of picked.length ? picked : ['']) take((await api.updateMeta({ setProps: { name, props: { ...(await state()).props[name], ...more } } })).state);
  }
  if (a.visible != null) take((await api.updateMeta({ show: { bodies: some(), visible: a.visible } })).state);
  if (a.isolate) take((await api.updateMeta({ isolated: some() })).state);
  if (a.rename) {
    if (some().length > 1) throw new Error('Only one part can be renamed at a time.');
    const group = before.composites.find((c) => list(a.parts).some((p) => p === c.name));
    if (group) take((await api.updateMeta({ composite: { id: group.id, name: a.rename } })).state);
    else await run('body.rename', { body: picked[0], name: a.rename });
  }
  const now = await exact();
  const text = changes(before, now);
  const done = [a.material && `material ${a.material}`, a.properties && 'properties', a.mass_kg !== undefined && 'mass', a.visible === false && 'hidden', a.visible && 'visible', a.isolate && 'shown alone'].filter(Boolean);
  return text === SAME ? `Done${done.length ? `: ${done.join(', ')}` : ''}.` : text;
}
const nextDelete = (s: AppState) => {
  let n = 1;
  while (s.timeline.some((t) => t.name === `Delete part ${n}`)) n++;
  return `Delete part ${n}`;
};

/* ------------------------------------------------------------------ the past */

export async function undo(a: { steps?: number; redo?: boolean }): Promise<string> {
  const before = await exact();
  const steps = Math.max(1, Math.min(50, Math.round(Number(a.steps) || 1)));
  let done = 0;
  for (; done < steps; done++) {
    const s = await state();
    if (!(a.redo ? s.doc.canRedo : s.doc.canUndo)) break;
    await run(a.redo ? 'edit.redo' : 'edit.undo');
  }
  if (!done) throw new Error(`There is nothing to ${a.redo ? 'redo' : 'undo'}.`);
  return `${a.redo ? 'Redone' : 'Undone'}: ${done} step${done > 1 ? 's' : ''}.\n${changes(before, await exact())}`;
}
export async function history(a: { action?: string; id?: number | string; name?: string; description?: string }): Promise<string> {
  const entries = async () => (await api.history()).entries;
  const line = (e: HistoryList['entries'][number]) => `#${e.id} ${new Date(e.t).toISOString().slice(0, 16).replace('T', ' ')} UTC — ${e.version ? `version “${e.version.name}”${e.version.description ? `: ${e.version.description}` : ''} — ` : ''}${e.what || 'no change'}${e.by?.length ? ` (${e.by.join(', ')})` : ''}`;
  const its = async () => {
    const all = await entries();
    const e = all.find((x) => String(x.id) === String(a.id).replace(/^#/, '') || x.version?.name === a.id);
    if (!e) throw new Error(`There is no entry “${a.id}” in the history. Ask for the list first.`);
    return e.id;
  };
  switch (a.action ?? 'list') {
    case 'list':
      return (await entries()).slice(-100).reverse().map(line).join('\n') || 'Nothing has happened yet.';
    case 'create_version':
      need(a.name, 'the name of the version');
      await api.nameVersion(a.id != null ? await its() : null, a.name!, a.description ?? '');
      return `Version “${a.name}” is in the history.`;
    case 'show':
      take((await api.showHistory(await its())).state);
      return `This only shows the older state. Go back to the current one with show_current, or make this the current one with restore.\n\n${overview(await exact())}`;
    case 'show_current':
      take((await api.showHistory(null)).state);
      return overview(await exact());
    case 'restore':
      take((await api.restoreHistory(await its())).state);
      return `Restored. What was there before stays in the history.\n\n${overview(await exact())}`;
    default:
      throw new Error('action is one of: list, create_version, show, show_current, restore.');
  }
}
