/** What was changed, step by step: the history, saving by itself, and going back. */
import fs from 'node:fs';
import path from 'node:path';
import { nextId, renumber } from '../cache.mjs';
import { apart, at, desk, desks, later, thisDesk, withDocument } from '../desks.mjs';
import { nameOf, stampOf } from '../files.mjs';
import { Links } from '../links.mjs';
import { gist, readOwn, readZip } from '../scfile.mjs';
import { about } from '../solved.mjs';
import { UNDO_CAP } from '../solidcraft-bridge.mjs';
import { TAB_CACHE_DIR, activeTab, history, homeOf, isDrawing, makeTab, metaState, packTabMeta, tm, unpackTabMeta, useLinks } from './base.mjs';
import { ask, report } from './front.mjs';
import { release } from './held.mjs';
import { keepSolved, noteBuilt } from './lending.mjs';
import { writeAhead } from './previews.mjs';
import { factsOf, isDirty, isSlow, isTab, listOfTabs, loadTab, noteRev, openDocument, saveActiveTabSnapshot, saveDocument, tabSnapshotPath, tabsFor, working } from './saving.mjs';
import { collectFullState } from './state.mjs';
import { dropSnapshots, insertShape, isStale, readPendingMeta, showTab } from './tabs.mjs';
import { broadcast, lead, present, refresh, seats, tell, tellCommon, tellPeople } from './windows.mjs';

export const edited = (id) => (activeTab().edited ??= new Set()).add(Number(id));
/** The same for what is done to a drawing. */
const DRAWING_LINES = [
  [/^selection\.delete/, 'Delete'],
  [/view\.base/, 'Insert view'],
  [/view\.projected/, 'Insert projected view'],
  [/view\.section/, 'Insert section view'],
  [/view\.detail/, 'Insert detail view'],
  [/view\.auxiliary/, 'Insert auxiliary view'],
  [/gdt\.frame\.add/, 'Insert geometric tolerance'],
  [/gdt\.frame\.edit/, 'Edit geometric tolerance'],
  [/gdt\.datum\.add/, 'Insert datum'],
  [/gdt\.datum\.edit/, 'Edit datum'],
  [/gdt\.standard/, 'Edit tolerance standard'],
  [/symbol\.place/, 'Insert surface finish'],
  [/symbol\.placed\.edit/, 'Edit surface finish'],
  [/view\.edit/, 'Edit view'],
  [/object\.move|view\.move/, 'Move'],
  [/dimension\.add/, 'Insert dimension'],
  [/dimension\.edit/, 'Edit dimension'],
  [/note\.add/, 'Insert note'],
  [/note\.edit/, 'Edit note'],
  [/balloon\.add/, 'Insert balloon'],
  [/center_\w+\.(add|between)/, 'Insert center line'],
  [/table\.add/, 'Insert table'],
  [/sheet\.add/, 'Insert sheet'],
  [/sheet\.set/, 'Edit sheet'],
  [/sheet\.delete/, 'Delete sheet'],
];
export function tellOf(command, params) {
  const [part, joint] = [desk.calls.instances.get(params?.occurrence) ?? 'instance', desk.calls.joints.get(params?.joint) ?? 'joint'];
  if (/^edit\.(undo|redo)$/.test(command)) desk.told.add(command === 'edit.undo' ? 'Undo' : 'Redo');
  else if (command.startsWith('drawing.') || params?.items) desk.told.add(DRAWING_LINES.find(([re]) => re.test(command))?.[1] ?? 'Edit drawing');
  else if (command === 'body.rename') desk.told.add(`Rename : ${params.body} to ${params.name}`);
  else if (command === 'material.assign') desk.told.add('Assign material');
  else if (command === 'appearance.assign') desk.told.add('Edit appearance');
  else if (command === 'document.units') desk.told.add('Edit : Units');
  else if (command === 'occurrence.drag' || command === 'occurrence.move' || command === 'joint.reach') desk.told.add(`Move : ${part}`);
  else if (command === 'joint.drive') desk.told.add(`Move : ${joint}`);
  else if (command === 'occurrence.ground') desk.told.add(`${params.grounded ? 'Ground' : 'Unground'} : ${part}`);
  else if (command === 'joint.edit') desk.told.add(params.suppressed == null ? `Edit : ${joint}` : `${params.suppressed ? 'Suppress' : 'Unsuppress'} : ${joint}`);
  else if (/^joint\.(gear|rack_pinion|screw|motion_link)$/.test(command)) desk.told.add(`Insert relation : ${[params.joint, params.a, params.b].map((id) => desk.calls.joints.get(id)).filter(Boolean).join(', ')}`);
  else if (command === 'joint.rigid_group') desk.told.add('Insert rigid group');
  else if (command === 'joint.delete') desk.told.add(`Delete relation : ${desk.calls.links[params.link] ?? ''}`);
  else if (command === 'selection.delete')
    for (const name of [...(params.occurrences || []).map((id) => desk.calls.instances.get(id)), ...(params.joints || []).map((id) => desk.calls.joints.get(id))]) desk.told.add(`Delete : ${name}`);
  else if (command === 'component.rename') desk.told.add(`Rename : ${params.name}`);
  else if (command === 'config.activate') desk.told.add(`Show configuration : ${params.row}`);
  else if (command.startsWith('config.')) desk.told.add('Edit : Configurations');
  else if (command === 'timeline.group') desk.told.add('Insert folder');
  else if (command === 'timeline.move_many') desk.told.add('Move features');
  else if (/^timeline\.(ungroup|rename_group)$/.test(command)) desk.told.add('Edit : Folder');
  else if (/^sketch\./.test(command) && !/^sketch\.(create|finish|edit|open|cancel|export)/.test(command) && desk.sketch != null) edited(desk.sketch);
}

/** The features of a design by id, to see later what became of them. */
export const known = (design) => new Map((design?.timeline || []).map((t) => [t.id, { name: t.name, off: Boolean(t.suppressed) }]));
/** What changed since the last line, in Onshape's words. Empty when nothing worth a line did. */
function describe(design) {
  const tab = activeTab();
  const was = tab.known ?? new Map();
  const now = known(design);
  const steps = new Set([...desk.helpersOf.values()].flat());
  tab.helpers = new Set([...(tab.helpers || []), ...steps]);
  const lines = [];
  const back = desk.told.has('Undo') || desk.told.has('Redo');
  if (!back || desk.built) {
    for (const [id, f] of now) {
      const old = was.get(id);
      if (steps.has(id)) continue;
      if (!old) !desk.told.has(`Insert : ${f.name}`) && lines.push(`Insert feature : ${f.name}`);
      else if (old.name !== f.name) lines.push(`Rename : ${old.name} to ${f.name}`);
      else if (old.off !== f.off) lines.push(`${f.off ? 'Suppress' : 'Unsuppress'} : ${f.name}`);
      else if (tab.edited?.has(id)) lines.push(`Edit : ${f.name}`);
    }
    for (const [id, f] of was) if (!now.has(id) && !tab.helpers.has(id)) lines.push(`Delete : ${f.name}`);
  }
  if (lines.length) for (const t of ['Undo', 'Redo']) desk.told.delete(t);
  desk.built = false;
  const tabs = [...desk.told].filter((t) => /tab|file|^(Import|Copy|Restore)/.test(t));
  lines.push(...[...desk.told].filter((t) => !tabs.includes(t)));
  desk.told.clear();
  tab.known = now;
  tab.edited = null;
  const few = lines.length > 3 ? [...lines.slice(0, 2), `${lines.length - 2} more`] : lines;
  return [...tabs, ...(few.length ? [`${tab.name} :: ${few.join(', ')}`] : [])].join(', ');
}

/**
 * Notes the state of the document; run between two engine jobs. What comes back does the writing, which nobody
 * has to wait for.
 */
export async function noteState() {
  clearTimeout(desk.keepTimer);
  desk.keepTimer = desk.keepSince = null;
  const d = thisDesk();
  if (d.old || d.keptAll || !metaState.tabs.includes(d.tab)) return null;
  await release();
  const design = await desk.bridge.inspect();
  const tab = activeTab();
  noteRev(tab, design);
  const what = design?.active_sketch == null ? describe(design) : '';
  const [by, last] = [[...desk.doers.values()], [...desk.doers.keys()].at(-1)];
  if (what) desk.doers.clear();
  const copy = path.join(TAB_CACHE_DIR, `_keep-${++keepSeq}.sc`);
  // The history goes without the solved shapes, which take the engine by far the longest.
  const job = { path: copy, overwrite: true, cache: false, preview: false };
  // The preview engine writes it, so nobody waits.
  const { done } = isDrawing() ? { done: desk.bridge.execute('file.save_as', job) } : await desk.twin.start(() => desk.copy.execute('file.save_as', job), { aside: true });
  // If that fails, the first engine does, unless it has gone on already. It cannot be waited for: whoever has it may wait for the history.
  const written = done.catch((e) => {
    if (d.bridge.revision !== design.revision || d.bridge.writing) throw e;
    return d.bridge.execute('file.save_as', job);
  });
  written.catch(() => {});
  const own = { ui: JSON.parse(JSON.stringify(packTabMeta(tab.meta))) };
  const facts = factsOf(tab);
  const undo = { load: tab.load, depth: depthOf(design), ...(tab.to != null ? { to: tab.to } : {}) };
  // Changes from here on are for the next time.
  d.keptAll = true;
  return async () => {
    // If this fails, the next time does it all again.
    const all = d.keptAll;
    d.keptAll = false;
    await written;
    noteBuilt(copy, d.copy);
    d.noted = { load: undo.load, revision: design.revision, is: about(copy) };
    // The other tabs are as they were noted or left last; those at other desks note themselves.
    const { tabs } = metaState;
    const studios = [];
    for (const t of tabs) {
      if (t === tab) {
        t.mark = await history.keep(copy, own);
        studios.push({ ...facts, mark: t.mark });
        continue;
      }
      const file = t.filePath;
      if (!t.mark && file && fs.existsSync(file)) {
        const mark = await history.keep(file, null);
        if (t.filePath === file) t.mark = mark;
        studios.push({ ...factsOf(t), mark });
      } else studios.push({ ...factsOf(t), mark: t.mark ?? null });
    }
    // Deleted while this was waiting.
    const gone = !tabs.includes(tab);
    const now = {
      t: Date.now(),
      name: metaState.displayName,
      path: metaState.currentFilePath,
      fileTime: metaState.fileTime,
      units: metaState.units,
      dirty: Boolean(metaState.outside) || isDirty(),
      active: Math.max(0, tabs.indexOf(tab)),
      undo: gone ? undefined : undo,
      studios,
    };
    await fs.promises.rm(copy, { force: true });
    const was = JSON.stringify(history.now?.studios);
    await history.write(now, what, by);
    d.keptAll = all && !d.keepTimer;
    if (what) {
      tell({ type: 'history' });
      report({ edited: now.t, by: last });
      // No line of the history, but linked hosts have to have it.
    } else if (JSON.stringify(studios) !== was) report({});
    d.revived = 0;
  };
}
let keepSeq = 0;
/** Something may have changed: note it once things have been quiet for a moment, at the latest after ten seconds. */
export function touch() {
  const d = thisDesk();
  d.keptAll = false;
  if (d.old) return;
  clearTimeout(d.keepTimer);
  d.keepSince ??= Date.now();
  d.keepTimer = later(() => apart(d, () => void keepNow().catch((e) => console.warn('[History]', e.message))), Math.max(0, Math.min(1000, d.keepSince + 10000 - Date.now())));
  touchFile();
}
/** The file is written when things have been quiet for longer. */
function touchFile() {
  clearTimeout(fileTimer);
  if (!metaState.currentFilePath) return;
  const slow = Math.max(0, ...desks.filter((d) => !isSlow(d)).map((d) => d.saveTook));
  const quiet = Math.max(6000, Math.min(60000, 10 * slow));
  // While several people work there may never be a quiet moment.
  fileSince ??= Date.now();
  const wait = [...seats.values()].filter((s) => s.sockets.size).length > 1 ? Math.max(0, Math.min(quiet, fileSince + Math.max(60000, 20 * slow) - Date.now())) : quiet;
  fileTimer = later(() => desks.some((d) => d.tab?.meta.held) ? touchFile() : void saveFileNow().catch((e) => tell({ type: 'notice', text: `The document could not be saved to its file: ${e.message}` })), wait);
}
/** Notes the state of the tab at this desk. */
export async function keepNow() {
  const d = thisDesk();
  // The change is not through yet.
  if (d.tab?.meta.held) {
    d.keepSince = null;
    return touch();
  }
  const write = await at(thisDesk(), noteState);
  await (write ? history.then(write) : history.queue);
  void bringOthers();
}
/** Everything is in the file and in the history afterwards, with `whole` the solved shapes too. It needs the document. Tells why the file could not be written. */
export async function settle(whole = false) {
  clearTimeout(fileTimer);
  if (whole) for (const t of metaState.tabs) t.unsaved ||= Boolean(t.bare);
  let failed = null;
  for (let tries = 1; tries <= 3; tries++) {
    failed = await at(lead(), () => autoSave(false, whole)).then(() => null, (e) => e);
    if (!failed) break;
    console.warn('[Autosave]', failed.message);
    await new Promise((r) => setTimeout(r, 200 * tries));
  }
  for (const d of working()) {
    const write = await at(d, noteState);
    if (write) await history.then(write).catch(() => {});
  }
  await history.queue;
  return failed;
}

let fileTimer = null;
let fileSince = null;
/** Brings the document's own file up to date. It needs the document and the desk that leads. */
export async function autoSave(older = false, whole = false) {
  const file = metaState.currentFilePath;
  if (!file || desk.old || metaState.outside || desk.sketch != null || !isDirty()) return false;
  await release();
  if (await lookOutside()) return false;
  await saveDocument(file, older, whole);
  return true;
}
let saving = null;
export async function saveFileNow(whole = false) {
  // Again when that is done.
  if (saving) return touchFile();
  let done;
  saving = new Promise((r) => (done = r));
  try {
    if (whole) for (const t of metaState.tabs) t.unsaved ||= Boolean(t.bare);
    fileSince = null;
    // Nobody has to wait for a tab because another one is being built.
    await Promise.all(desks.map((d) => d.bridge.queue));
    const main = lead();
    if (metaState.currentFilePath && !main.old && !metaState.outside && main.sketch == null && isDirty()) {
      // What takes long is done before anyone has to wait. Changes made meanwhile are for the next time.
      for (const d of working()) {
        if (isDrawing(d.tab) || (d !== main && !d.tab.unsaved && d.bridge.revision === d.tab.savedRevision)) continue;
        await apart(d, () => writeAhead(d === main ? listOfTabs(metaState.docId, tabsFor(true)) : null, { bare: !whole && isSlow(d) })).catch((e) => console.warn('[Autosave]', e.message));
      }
    }
    if (await withDocument(() => at(lead(), () => autoSave(true, whole)))) await apart(lead(), keepNow);
  } finally {
    saving = null;
    done();
  }
}
/** For someone who waits for it. Tells whether everything is in the file: a sketch that is being drawn is not yet. */
export async function saveNow() {
  while (saving) await saving;
  await saveFileNow();
  return lead().sketch == null;
}

let restTimer = null;
/** When something was last asked for. */
let lastAsked = 0;
export const noteAsked = () => (lastAsked = Date.now());
/** What takes long and can wait is done when nobody has worked for a minute, or everybody has left. */
export function restLater() {
  restTimer ??= later(() => {
    restTimer = null;
    if ([...seats.values()].some((s) => s.sockets.size) && Date.now() - lastAsked < 60000) return restLater();
    void solveFiles().catch((e) => console.warn('[Shapes]', e.message));
  }, 10000);
  restTimer.unref();
}
/** Puts the solved shapes into the files that went without them, so that they open quickly. */
async function solveFiles() {
  for (const d of working()) {
    const { warm, warmAt } = d.tab;
    d.tab.warm = null;
    if (!warm || warmAt !== d.bridge.revision || isDrawing(d.tab)) continue;
    await keepSolved(d, warm);
  }
  if (metaState.tabs.some((t) => t.bare)) await saveFileNow(true);
}

/**
 * Brings the tabs at the other desks up to date with what they take from tabs that changed. Where a dialog or a
 * sketch is open this waits until it is closed.
 */
export async function bringOthers() {
  for (const d of working()) {
    const rests = () => d.sketch == null && !present(d).some((s) => s.open);
    if (!isStale(d.tab) || !present(d).length || !rests() || d.bringing) continue;
    d.bringing = true;
    await apart(d, async () => {
      const state = await withDocument(() =>
        at(d, async () => {
          if (d.old || !metaState.tabs.includes(d.tab) || !isStale(d.tab) || !rests()) return null;
          await renew();
          return collectFullState();
        })
      );
      if (state) broadcast({ type: 'state', state });
    })
      .catch((e) => console.warn('[Links]', e.message))
      .finally(() => (d.bringing = false));
  }
}

/** Loads the tab at this desk again, with what it takes from others as that is now. */
export async function renew() {
  await saveActiveTabSnapshot();
  await showTab(desk.tab);
}

/** A state of the file that could not be read; it may only be half written. */
let unreadable = null;
/** Whether the file is no longer what was read or written here last. The windows then ask what should count. */
export async function lookOutside() {
  if (metaState.outside) return true;
  const stamp = stampOf(metaState.currentFilePath);
  if (stamp === metaState.fileTime) return false;
  if (stamp == null) {
    // Moved by someone; it may be found where it is now, and is written again where it was otherwise.
    const { path: now } = await ask({ what: 'moved', path: metaState.currentFilePath });
    if (now) {
      Object.assign(metaState, { currentFilePath: now, displayName: nameOf(now), fileTime: stampOf(now) });
      tellCommon(true);
    } else metaState.tabs[0].unsaved = true;
    return false;
  }
  let whole = true;
  try {
    readZip(metaState.currentFilePath);
  } catch {
    whole = false;
    if (unreadable !== stamp) {
      unreadable = stamp;
      return true;
    }
  }
  metaState.outside = whole ? 'changed' : 'damaged';
  tellCommon(true);
  return true;
}

/** The tabs of a noted state. */
export function tabsOf(entry) {
  const stamp = nextId();
  return entry.studios.map((s, i) => {
    const tab = makeTab({ id: `ps-${stamp}-${i}`, name: s.name, ...isTab(s), mark: s.mark });
    // What did not change since is known already.
    const now = metaState.tabs.find((t) => t.key === tab.key);
    if (now) tab.as = homeOf(now);
    if (s.mark && fs.existsSync(history.file(s.mark))) {
      tab.filePath = tabSnapshotPath(tab.id);
      fs.copyFileSync(history.file(s.mark), tab.filePath);
      tab.metaPending = true;
    }
    return tab;
  });
}
/** Makes a noted state the present one, at this desk. The others have to `follow`. */
export async function loadStudios(entry, key = null) {
  const was = { tabs: metaState.tabs, units: metaState.units, tab: desk.tab, old: desk.old };
  const tabs = tabsOf(entry);
  metaState.tabs = tabs;
  metaState.units = entry.units || metaState.units;
  desk.old = null;
  desk.tab = tabs.find((t) => t.key === key) ?? tabs[entry.active] ?? tabs[0];
  try {
    await loadTab(activeTab(), [was.old, was].map((o) => o?.tabs.find((t) => t.key === activeTab().key)?.filePath));
    await readPendingMeta(activeTab());
  } catch (e) {
    Object.assign(metaState, { tabs: was.tabs, units: was.units });
    Object.assign(thisDesk(), { tab: was.tab, old: was.old });
    await loadTab(activeTab());
    throw e;
  }
  dropSnapshots(was.tabs);
  if (was.old) dropSnapshots(was.old.tabs);
}
/** The tabs of the document are new ones: every other desk goes to the one that took the place of its own. */
export async function follow(main) {
  const taken = new Map([[main.tab, main]]);
  for (const d of [...desks]) {
    if (d === main || d.old) continue;
    const tab = metaState.tabs.find((t) => t.key === d.tab?.key) ?? main.tab;
    if (taken.has(tab)) {
      for (const s of seats.values()) if (s.desk === d) s.desk = taken.get(tab);
      void d.close();
      continue;
    }
    taken.set(tab, d);
    await at(d, async () => {
      d.tab = tab;
      await loadTab(tab);
      await readPendingMeta(tab);
    });
  }
  await Promise.all([...taken.values()].map(refresh));
  tellPeople();
}

/** How many steps lead to the present state since the studio was loaded, those the engine has forgotten included. */
export function depthOf(design) {
  const tab = activeTab();
  const undo = design?.undo ?? 0;
  const revision = design?.revision ?? 0;
  const { taken } = desk.bridge;
  if (tab.steps?.load !== tab.load || revision < tab.steps.revision) tab.steps = { load: tab.load, undo, revision, taken, lost: 0 };
  const was = tab.steps;
  if (undo === UNDO_CAP) was.lost += Math.max(0, taken - was.taken - (undo - was.undo));
  Object.assign(was, { undo, revision, taken });
  return undo + was.lost;
}

/** Whether there are states before the present one. Right after an undo the history still ends with what was undone. */
const hasPast = (tab, depth) => (tab.past?.load === tab.load ? tab.past.more : history.trail(tab).filter((e) => e.undo?.load !== tab.load || e.undo.depth <= depth).length > 1);
/** One click can take more steps than the engine keeps, like a layout of many parts. */
export const tooLong = (design) => tm().gestures.some(([from, to]) => to === tm().undoDepth && to - from > design?.undo);
/** Whether undo or redo can go on through the history where the engine knows no further. */
export const canTravel = (way, design) => !desk.old && desk.sketch == null && !(way < 0 ? design?.undo && !tooLong(design) : design?.undo || design?.redo) && (way < 0 ? hasPast(activeTab(), depthOf(design)) : Boolean(activeTab().ahead?.length));
/** What of the studio's own data belongs to the model rather than to how it is looked at. */
const looksOf = ({ props, composites, bodyColors, bodyOpacity }) => JSON.stringify([props, composites, bodyColors, bodyOpacity]);
/** Undo and redo by means of the history: the open studio goes to the state before or after, with the others as they are. */
export async function travel(way) {
  const tab = activeTab();
  await settle();
  const trail = history.trail(tab);
  const ahead = tab.ahead || [];
  // The present state is the last of the trail.
  const list = way < 0 ? trail.slice(0, -1).reverse() : ahead.map((id) => history.entries.find((e) => e.id === id)).filter(Boolean);
  // With another state loaded the engine forgets what it can redo.
  let left = false;
  const design = await desk.bridge.inspect();
  const undone = history.undone(tab.load, depthOf(design), design?.redo ?? 0).map((e) => e.id);
  await saveActiveTabSnapshot();
  const was = { file: tab.filePath, meta: tab.meta, facts: factsOf(tab) };
  const before = [await gist(tab.filePath), looksOf(tab.meta)].join();
  const back = `${tab.filePath}.was`;
  fs.copyFileSync(tab.filePath, back);
  try {
    for (const [i, entry] of list.entries()) {
      const s = history.studioIn(entry, tab);
      const file = s?.mark && history.file(s.mark);
      if (!file || !fs.existsSync(file)) continue;
      const { ui } = readOwn(file) ?? {};
      if (ui && [await gist(file), looksOf(unpackTabMeta(ui))].join() === before) continue;
      left = true;
      const { name, type, key, ...facts } = { ...factsOf(s) };
      fs.copyFileSync(file, tabSnapshotPath(tab.id));
      Object.assign(tab, facts, { filePath: tabSnapshotPath(tab.id), metaPending: true, mark: s.mark });
      // The others may have been told of a new name for a part that now has its old one.
      for (const t of metaState.tabs)
        for (const [id, p] of Object.entries(t.picks || {})) {
          const then = p.key === tab.key && entry.studios.find((x) => x.key === t.key)?.picks?.[id];
          if (then) p.parts = then.parts;
        }
      await showTab(tab);
      const now = [await gist(tab.filePath), looksOf(tab.meta)].join();
      // Only what it takes from other studios was different, or how it was looked at.
      if (now === before && i < list.length - 1) continue;
      if (now === before) break;
      tab.to = entry.id;
      tab.past = { load: tab.load, more: way > 0 || i < list.length - 1 };
      tab.ahead = way < 0 ? [trail.at(-1).id, ...undone, ...ahead] : ahead.slice(ahead.indexOf(entry.id) + 1);
      tab.unsaved = true;
      return true;
    }
    // There was no other state to go to.
    if (!left) {
      if (way > 0) tab.ahead = null;
      else tab.past = { load: tab.load, more: false };
      return false;
    }
    fs.copyFileSync(back, was.file);
    Object.assign(tab, was.facts, { filePath: was.file, meta: was.meta, metaPending: false, mark: null });
    await loadTab(tab);
    tab.ahead = way > 0 ? null : [...undone, ...ahead];
    if (way < 0) tab.past = { load: tab.load, more: false };
    return false;
  } finally {
    fs.rmSync(back, { force: true });
  }
}

/** Goes on from the last state in the history. */
async function carryOn() {
  await loadStudios(history.now);
  for (const t of metaState.tabs) t.unsaved = true;
}

/** Opens the document this process is for. Without a file it is a new one, of the shape in `shape` if there is one. */
export async function begin({ doc, path: file, units, shape, called }) {
  renumber();
  metaState.docId = doc;
  metaState.units = units || 'mm';
  metaState.currentFilePath = file;
  metaState.displayName = nameOf(file);
  history.use(doc);
  useLinks(new Links(path.join(history.folder(), 'links')));
  await desk.bridge.execute('document.units', { units: metaState.units }).catch(() => {});
  const { now } = history;
  const stamp = stampOf(file);
  // Notes from before the folder of studios counted have the time of the file alone.
  const same = now && stamp != null && (typeof now.fileTime === 'number' ? Math.abs(now.fileTime - parseFloat(stamp)) < 1 : now.fileTime === stamp);
  if (stamp != null && !(same && now.dirty)) {
    try {
      return await openDocument(file);
    } catch (e) {
      if (!now) throw e;
      console.warn('[Open]', e.message);
      await carryOn();
      metaState.outside = 'damaged';
      return;
    }
  }
  if (now) {
    metaState.units = now.units || metaState.units;
    metaState.fileTime = stamp;
    await carryOn();
  } else {
    desk.tab = metaState.tabs[0];
    await loadTab(desk.tab);
    if (shape) {
      await insertShape(shape, called);
      desk.told.add(`Import : ${called}`);
    }
  }
  if (stamp == null) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await saveDocument(file);
  }
}

/** The engine of this desk went down with its tab. The tab is loaded again as it was noted last, or as it was before if that keeps failing. */
export async function revive() {
  const { stopped } = desk.bridge;
  desk.bridge.stopped = false;
  await desk.bridge.start();
  desk.twin.forget();
  desk.sketch = desk.reopen = null;
  const back = desk.revived++;
  const tab = desk.tab;
  if (!tab) return;
  if (!desk.old) {
    const marks = [...new Set([history.now, ...history.entries.toReversed()].map((e) => e && history.studioIn(e, tab)?.mark))].filter((m) => m && fs.existsSync(history.file(m)));
    const mark = marks[Math.min(back, marks.length - 1)];
    if (mark) {
      fs.copyFileSync(history.file(mark), tabSnapshotPath(tab.id));
      Object.assign(tab, { filePath: tabSnapshotPath(tab.id), metaPending: true, mark, unsaved: true });
    }
  }
  await loadTab(tab);
  await readPendingMeta(tab);
  broadcast({ type: 'state', state: await collectFullState() });
  tell({ type: 'notice', text: `${stopped ? 'Stopped.' : 'The CAD engine stopped and was started again.'} Your document is back; only the very last change may be missing.` }, present(thisDesk()));
}
