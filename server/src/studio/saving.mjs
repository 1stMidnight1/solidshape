/** Reading and writing the document and its tabs as files. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { marksOf, nextId, recallFile, rememberFile } from '../cache.mjs';
import { at, desk, desks, thisDesk } from '../desks.mjs';
import { openDrawing } from '../drawing.mjs';
import { copyFile, nameOf, renameFiles, stampOf, studiosFolder } from '../files.mjs';
import { readOwn, readZip, solvedBy, writeWithOwn } from '../scfile.mjs';
import { SOLVER, ownEngine } from '../engine.mjs';
import { TAB_CACHE_DIR, activeTab, isDrawing, links, makeTab, metaState, ownData, packTabMeta, tm, unpackTabMeta } from './base.mjs';
import { release } from './held.mjs';
import { keepLater, noteBuilt, openLent, warmFile } from './lending.mjs';
import { syncPreviewFile, writeAhead, written } from './previews.mjs';
import { known, restLater } from './steps.mjs';
import { deskWith, dropSnapshots } from './tabs.mjs';
import { lead } from './windows.mjs';

export function tabSnapshotPath(tabId) {
  return path.join(TAB_CACHE_DIR, `${tabId.replace(/[^a-zA-Z0-9_-]/g, '_')}.sc`);
}

/** What a file and the history keep of a tab besides its design. */
export const factsOf = (t) => ({ name: t.name, type: t.type, key: t.key, vars: t.vars, rev: t.rev, from: t.from, configs: t.configs, parts: t.parts, picks: t.picks, twin: t.twin });
export const isTab = (t) => ({ type: t.type, key: t.key, vars: t.vars, rev: t.rev, from: t.from, configs: t.configs, parts: t.parts, picks: t.picks, twin: t.twin });
/** A studio that changed is in a new state. */
export function noteRev(tab, design) {
  if (tab.revAt === design.revision) return;
  if (tab.revAt != null) tab.rev = crypto.randomUUID().slice(0, 12);
  tab.revAt = design.revision;
}

/** Writes the tab at this desk as it is now, for whoever needs it as a file. With `older` as it was written ahead. Gives the revision that is in the file. */
export async function saveActiveTabSnapshot(older = false, whole = true) {
  await release();
  const tab = activeTab();
  const { bare } = tab;
  const snap = tabSnapshotPath(tab.id);
  const design = await desk.bridge.inspect();
  tab.unsaved ||= isChanged(tab, design);
  noteRev(tab, design);
  const own = { ui: packTabMeta(tab.meta) };
  // A studio that was only looked at is still what its file says.
  const from = tab.loaded?.revision === design.revision && recallFile(tab.loaded.file) ? tab.loaded.file : null;
  if (from) {
    const marks = marksOf(desk.bridge, design);
    await writeWithOwn(from, snap, own);
    rememberFile(snap, marks);
    tab.filePath = snap;
    tab.mark = null;
    return design.revision;
  }
  const revision = await writeStudio(snap, own, older, whole);
  // The document's file does not have the shapes yet.
  if (bare && !tab.bare) tab.unsaved = true;
  tab.filePath = snap;
  tab.mark = null;
  return revision;
}

/** The list of tabs that goes into the design itself, where other programs leave it alone. */
export const listOfTabs = (id, studios) => (studios?.length > 1 ? { id, list: studios.map(({ rev, ...is }) => is) } : null);

const SLOW = Number(process.env.SOLIDSHAPE_SLOW ?? 700);
/** Writing a large design with its solved shapes takes seconds, and the preview engine can do nothing else meanwhile. Until things are quiet its file goes without them. */
export const isSlow = (d) => d.saveTook > SLOW && !isDrawing(d.tab);

/** Writes the open studio with the data that belongs to it, a slow one only with `whole` with its shapes. Gives the revision that is in the file. */
async function writeStudio(target, own, older = false, whole = true) {
  const list = listOfTabs(own.id, own.studios);
  const usable = (a) => a && a.list === JSON.stringify(list) && !(whole && a.bare);
  if (!whole && isSlow(thisDesk()) && !usable(written(thisDesk(), older))) await writeAhead(list, { bare: true, inside: true }).catch(() => {});
  const ahead = written(thisDesk(), older);
  activeTab().bare = usable(ahead) ? ahead.bare : false;
  if (usable(ahead)) {
    await writeWithOwn(desk.aheadFile, target, own);
    rememberFile(target, ahead.marks);
    return ahead.revision;
  }
  const { revision } = await desk.bridge.inspect();
  await syncPreviewFile(undefined, list);
  await writeWithOwn(desk.syncFile, target, own);
  const marks = recallFile(desk.syncFile);
  if (marks) rememberFile(target, marks);
  return revision;
}

/** What is hidden, coloured and named is in the saved file too, so changing it leaves the file behind. */
export function touchDocument() {
  if (metaState.currentFilePath) activeTab().unsaved = true;
}

export function isChanged(tab, design) {
  return (design?.revision ?? 0) !== tab.savedRevision;
}
/** The desks with a tab of the document as it is now, and whether something there is not in the file. */
export const working = () => desks.filter((d) => !d.old && metaState.tabs.includes(d.tab));
export const isDirty = () => metaState.tabs.some((t) => t.unsaved) || working().some((d) => d.bridge.revision !== d.tab.savedRevision);

/** Loads a studio into the engine. Its revision then counts as unchanged. `near` are files of states that may be close to it. */
export async function loadTab(tab, near = []) {
  tab.meta.held = null;
  if (tab.filePath && fs.existsSync(tab.filePath)) {
    await openWarm(tab, tab.filePath, near);
    if (isDrawing(tab)) await openDrawing(desk.bridge);
  } else {
    await desk.bridge.execute('file.new', {});
    await desk.bridge.execute('document.units', { units: metaState.units }).catch(() => {});
  }
  const design = await desk.bridge.inspect();
  tab.load = crypto.randomUUID().slice(0, 8);
  tab.to = null;
  tab.savedRevision = tab.revAt = tab.warmAt = design?.revision ?? null;
  tab.loaded = { file: tab.filePath, revision: design?.revision };
  tab.known = known(design);
  if (tab.warm && desk.old) keepLater(thisDesk());
  else if (tab.warm) restLater();
}

/**
 * Writes every part studio: the open one into the file itself, the others next to it. The file
 * lists them in order, so opening it brings the whole document back.
 */
export async function saveDocument(target, older = false, whole = false) {
  noteRev(activeTab(), await desk.bridge.inspect());
  for (const d of working()) {
    if (d === thisDesk() || !(d.tab.unsaved || d.bridge.revision !== d.tab.savedRevision)) continue;
    await at(d, async () => {
      d.tab.savedRevision = await saveActiveTabSnapshot(older, whole);
      d.tab.unsaved = true;
    });
  }
  const unsaved = metaState.tabs.filter((t) => t.unsaved);
  // What is changed from here on is not in the file.
  for (const t of unsaved) t.unsaved = false;
  try {
    await writeDocument(target, older, whole);
  } catch (e) {
    for (const t of unsaved) t.unsaved = true;
    throw e;
  }
  metaState.fileTime = stampOf(target);
  metaState.outside = null;
  lead().keptAll = false;
  if (metaState.tabs.some((t) => t.bare)) restLater();
}
/** The tabs as the file lists them, with the names of the files next to it. `copy` is where such a tab is now. */
export function tabsFor(older = false) {
  const taken = new Set();
  return metaState.tabs.map((t) => {
    const d = deskWith(t);
    const is = (d && written(d, older)?.facts) ?? factsOf(t);
    if (t === activeTab()) return { ...is, file: null };
    const base = t.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'Part Studio';
    let file = `${base}.sc`;
    for (let i = 2; taken.has(file.toLowerCase()); i++) file = `${base} (${i}).sc`;
    taken.add(file.toLowerCase());
    // A studio that was never drawn in has no snapshot: it comes back empty.
    const copy = t.filePath && fs.existsSync(t.filePath) ? t.filePath : null;
    return { ...is, file: copy || (d && isChanged(t, { revision: d.bridge.revision })) ? file : '', copy };
  });
}
async function writeDocument(target, older = false, whole = false) {
  const folder = studiosFolder(target);
  const files = tabsFor(older);
  const taken = new Set(files.filter((s) => s.file).map((s) => s.file.toLowerCase()));
  if (taken.size) fs.mkdirSync(folder, { recursive: true });
  for (const { file, copy } of files) if (file) copyFile(copy, path.join(folder, file));
  const studios = files.map(({ copy, ...s }) => s);
  const revision = await writeStudio(target, { id: metaState.docId, ui: packTabMeta(tm()), studios }, older, whole);
  activeTab().savedRevision = revision;
  metaState.fileTab = activeTab();
  // Tabs that were renamed or deleted leave no files behind.
  for (const f of metaState.files) if (!taken.has(f.toLowerCase())) fs.rmSync(path.join(folder, f), { force: true });
  metaState.files = studios.map((s) => s.file).filter(Boolean);
}

export function renameDocument(name) {
  const to = renameFiles(metaState.currentFilePath, name);
  metaState.currentFilePath = to;
  metaState.displayName = nameOf(to);
  metaState.fileTime = stampOf(to);
}
/** Opening a design takes this long, in ms, before it is worth keeping its shapes for the next time. */
const WORTH = Number(process.env.SOLIDSHAPE_KEEP ?? 1500);
async function openWarm(tab, file, near = []) {
  tab.warm = null;
  const t0 = performance.now();
  const open = async (from) => {
    const t1 = performance.now();
    const res = await desk.bridge.execute('doc.open', { path: from });
    // Writing the shapes takes about as long as reading them.
    desk.saveTook = 0.7 * (performance.now() - t1);
    return res;
  };
  const shapesOf = async () => {
    const lent = await openLent(tab, file, open, near);
    // Written by this process, or known to it.
    if (lent || recallFile(file)) return lent ?? open(file);
    const warm = warmFile(await fs.promises.readFile(file));
    if (!fs.existsSync(warm)) return open(file);
    fs.utimesSync(warm, new Date(), new Date());
    return open(warm);
  };
  const res = await shapesOf();
  noteBuilt(file);
  if (performance.now() - t0 < WORTH) return res;
  const data = await fs.promises.readFile(file);
  if (ownEngine() || solvedBy(data) !== SOLVER) tab.warm = warmFile(data, tab.key);
  return res;
}

/** Replaces the open document, with all of its part studios. */
export async function openDocument(filePath) {
  const stamp0 = stampOf(filePath);
  const copy = path.join(TAB_CACHE_DIR, `_open-${nextId()}.sc`);
  copyFile(filePath, copy);
  const own = readOwn(filePath)?.studios?.find?.((s) => s?.file === null);
  const about = { key: own?.key, type: own?.type };
  try {
    await openWarm(about, copy);
  } finally {
    fs.rmSync(copy, { force: true });
  }
  const saved = await ownData(filePath);
  // A file from somewhere else has no list.
  let studios = saved.studios;
  if (!Array.isArray(studios) || studios.filter((s) => s?.file === null).length !== 1) {
    studios = [{ name: 'Part Studio 1', file: null }];
  }
  dropSnapshots();
  links.written.clear();
  const stamp = Date.now();
  const tabs = [];
  for (const [i, s] of studios.entries()) {
    const tab = makeTab({ id: `ps-${stamp}-${i}`, name: String(s.name || `Part Studio ${i + 1}`), ...isTab(s) });
    tabs.push(tab);
    if (s.file === null) {
      tab.meta = unpackTabMeta(saved.ui);
      desk.tab = tab;
      // To have it should the engine stop.
      tab.filePath = tabSnapshotPath(tab.id);
      copyFile(filePath, tab.filePath);
    } else if (s.file) {
      const from = path.join(studiosFolder(filePath), path.basename(s.file));
      if (!fs.existsSync(from)) continue;
      tab.filePath = tabSnapshotPath(tab.id);
      copyFile(from, tab.filePath);
      tab.metaPending = true;
    }
  }
  // Documents were once saved without what their studios take from each other.
  for (const [i, tab] of tabs.entries()) {
    const file = tab.from ? null : studios[i].file === null ? filePath : tab.filePath;
    if (!file || tab.type === 'variable-studio') continue;
    const text = String(readZip(file).get('document.json')?.() ?? '');
    for (const { key } of tabs) if (key !== tab.key && new RegExp(`\\b${key}(-\\w+)?\\.sc\\b`).test(text)) (tab.from ??= {})[key] = '';
  }
  metaState.tabs = tabs;
  metaState.currentFilePath = filePath;
  metaState.displayName = path.basename(filePath, path.extname(filePath));
  metaState.fileTime = stamp0;
  metaState.fileTab = activeTab();
  metaState.files = studios.map((s) => s.file && path.basename(s.file)).filter(Boolean);
  metaState.outside = null;
  if (isDrawing()) await openDrawing(desk.bridge);
  const design = await desk.bridge.inspect();
  if (design?.units) metaState.units = design.units;
  activeTab().savedRevision = activeTab().revAt = design?.revision ?? null;
  activeTab().known = known(design);
  activeTab().warm = about.warm;
  activeTab().warmAt = design?.revision;
  if (about.warm) restLater();
}
