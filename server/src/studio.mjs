/**
 * One open document. The front server (server.mjs) starts a process of this for each, tells it over the IPC
 * channel what to open, and passes the requests of its windows on to it.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { ENGINE, PARAMETERS, SOLVER, WHOLE, findSolidCraftCli } from './solidcraft-bridge.mjs';
import { readImages, readWires } from './images.mjs';
import { STUDIOS_KEY as STUDIOS_METADATA_KEY, gist, readOwn, readZip, solvedBy, writeWhole, writeWithDrawings, writeWithOwn } from './scfile.mjs';
import { Shape, encode, findRough, findShape, forgetBrowser, keepRough, keepShape, marksOf, nextId, recallFile, renumber, rememberFile, shapesBy } from './cache.mjs';
import { restSorting, sortApart } from './sorting.mjs';
import { classifyBodyGeometry, guessGeometry, readStl, sizeOfMesh, unplace } from './geometry.mjs';
import { LOOK, Twin } from './twin.mjs';
import { Desk, apart, at, desk, desks, later, thisDesk, withDocument, hasDocument, inside } from './desks.mjs';
import { drawingOf, holdAt, measure, openDrawing, pickLine } from './drawing.mjs';
import { modelDimensions } from './model-dimensions.mjs';
import { Links, stateOf } from './links.mjs';
import { History } from './history.mjs';
import { SHAPES, fileName, nameOf, renameFiles, stampOf, studiosFolder, within } from './files.mjs';
import { FRAME, frame } from './pack.mjs';
import { exportModel } from './exports.mjs';

/** What the app keeps about all documents. */
const DATA_DIR = process.env.SOLIDSHAPE_DATA;
const TAB_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'solidshape-tabs-'));
/** Files chosen in the browser, and pictures read back from designs. */
const UPLOAD_DIR = path.join(TAB_CACHE_DIR, 'uploads');
const EXPORT_DIR = path.join(TAB_CACHE_DIR, 'exports');

const cliPath = findSolidCraftCli();
// The engines work on copies, so they need no other folders.
const allowPaths = [TAB_CACHE_DIR, DATA_DIR];


/** Everything the studio remembers that the SolidCraft document does not. Kept per tab. */
function freshTabMeta() {
  return {
    hiddenBodies: new Set(),
    hiddenSketches: new Set(),
    hiddenPlanes: new Set(),
    /** Names of the parts shown alone. */
    isolated: null,
    bodyColors: {},
    bodyOpacity: {},
    /** featureId -> dialog values and selections, so editing reopens the dialog as it was left. */
    featureUi: {},
    /** featureId -> engine features made along with it, which the feature list leaves out. */
    parts: {},
    /** featureId -> which commands those are, and the sets of them that edits have replaced: undo brings one back. */
    partKinds: {},
    partsWas: {},
    /** Composite parts, { id, name, closed, bodies }: parts listed as one. The model knows nothing of them. */
    composites: [],
    /** In a drawing: the sheet that is shown. */
    sheet: null,
    /** In a drawing: { key, pick }, the tab it shows. Its file is a copy of that tab's design with the drawing in it. */
    drawn: null,
    /** In an assembly: component -> key of the tab it comes from. (In older drawings too.) */
    sources: {},
    /** Keys of the Variable Studios whose variables were inserted -> the names of those variables. */
    uses: {},
    /** Part name -> what its Properties dialog holds. */
    props: {},
    /** featureId -> what it was made with, to rebuild it when the curves it uses are drawn anew. */
    built: {},
    /** featureId -> { name the engine gave a body: name it got instead }. */
    renamed: {},
    /** featureId -> mark of what the client worked it out from. */
    sig: {},
    /** Parts the engine did not hand over directly. The next time they are read first, and the other way at once. */
    large: [],
    /** featureId -> sketches that were hidden because it used them. */
    hid: {},
    /** Renamed parts and features, as { depth, kind, id, from, to, on }: undo gives the old name back. */
    renames: [],
    /** sketchId -> { constraintId -> [x, y] } dimension text positions. */
    dimText: {},
    /** sketchId -> curves the engine adds to hold a shape together, like a centre rectangle's diagonals. */
    helpers: {},
    /** sketchId -> copies of a pattern that were deleted while others stay. */
    dropped: {},
    /** sketchId -> { patternId -> { kind, source, ids } }: which constraints belong to which sketch pattern. */
    patterns: {},
    /** sketchId -> ids of the curves and points brought in with Use, to tell them from the outline of the sketch's face. */
    used: {},
    /** Outline curves picked with Use exist already, so the engine has no step to undo: [undo depth, sketch, ids]. */
    adopted: [],
    /** Runs of engine steps that one click or drag made, as [undo depth before, after]: undone as one. */
    gestures: [],
    undoDepth: 0,
    /** Whether a picture was ever put into this design; only then is it worth looking for them. */
    pictures: false,
  };
}

const TAB_NAMES = { 'part-studio': 'Part Studio', assembly: 'Assembly', drawing: 'Drawing', 'variable-studio': 'Variable Studio' };
/** A tab. The `id` is new every time a document is opened; the `key` stays, for whatever points at the tab. */
function makeTab({ id = `ps-${Date.now()}`, name = 'Part Studio 1', type, key, ...rest } = {}) {
  return { id, key: key || crypto.randomUUID().slice(0, 8), name, type: type || 'part-studio', filePath: null, meta: freshTabMeta(), load: crypto.randomUUID().slice(0, 8), ...rest };
}

const metaState = {
  displayName: 'Untitled document',
  units: 'mm',
  tabs: [makeTab({ id: 'ps-1' })],
  currentFilePath: null,
  /** Names the document in the history, whatever it or its file is called. */
  docId: crypto.randomUUID(),
  /** What `stampOf` said when this program last wrote or read the document's files. */
  fileTime: null,
  /** Something else wrote the file (`changed`), or it cannot be read (`damaged`): the user says what counts. */
  outside: null,
  /** Names of the files the other tabs have in the document's folder. */
  files: [],
};

const history = new History(DATA_DIR);
/** Files of the studios others take parts from; set when the document is opened. */
let links = null;
/** What the host allows and holds for every document: the user's own materials, { name, density }, and the folders that can be reached. */
/** Person -> their own materials, and the folders of the host that are open to them; the first one is theirs. */
const people = new Map();
/** Who asks, as the front server says it. */
const personOf = (req) => {
  const [id, name, picture] = String(req.headers['x-solidshape-user'] ?? '').split(' ');
  return id ? { id, name: decodeURIComponent(name ?? ''), picture: Number(picture) || null } : null;
};
const took = [];

/** Commands that reach beyond the document: files of the host, other programs, the engine itself. They are not for browsers. */
const FAMILIES = /^(sketch|solid|surface|sheet|timeline|edit|body|occurrence|component|joint|assembly|drawing|canvas|material|appearance|config|selection|parameters|face|inspect|model|plane|axis|point|construct|pattern|section|frame)\./;
/** Refuses such commands, and paths to what the app keeps about other documents, wherever in a request they stand. */
function checkAsked(what) {
  if (typeof what === 'string') {
    if (/^\\\\[?.]\\/.test(what)) throw Object.assign(new Error('This file is not available.'), { status: 403 });
    if (!/^([a-z]:|[\\/](?![\\/])|\.)/i.test(what)) return;
    let file = path.resolve(what);
    try {
      file = fs.realpathSync.native(file);
    } catch {}
    if (within(file, [DATA_DIR]) && !within(file, [path.join(history.folder(), 'links')])) throw Object.assign(new Error('This file is not available.'), { status: 403 });
  } else if (what && typeof what === 'object') {
    const { command } = what;
    if (typeof command === 'string' && !FAMILIES.test(command) && command !== 'document.units') throw Object.assign(new Error(`Not available: ${command}`), { status: 403 });
    for (const v of Object.values(what)) checkAsked(v);
  }
}

/** The tab the running job is about, and those that belong with it: the document's, or those of an older state of it. */
const activeTab = () => desk.tab;
const tabsHere = () => desk.old?.tabs ?? metaState.tabs;
const isDrawing = (tab = activeTab()) => tab?.type === 'drawing';
function tm() {
  return activeTab().meta;
}

/** Files saved before the studio's data had a place of its own keep it in the engine's design properties. */
const UI_METADATA_KEY = 'app.solidshape.ui';

/** What a file keeps of a studio. Undo steps are not part of the file, so neither is how they are grouped. */
function packTabMeta({ partsWas, gestures, undoDepth, adopted, renames, ...meta }) {
  return { ...meta, hiddenBodies: [...meta.hiddenBodies], hiddenSketches: [...meta.hiddenSketches], hiddenPlanes: [...meta.hiddenPlanes] };
}
/** The studio's data in a file: { id, ui, studios }. SolidCraft drops it when it saves the file, but keeps the list of studios. */
async function ownData(file) {
  const own = readOwn(file);
  if (own) return own;
  const saved = (await desk.bridge.execute('document.metadata', {}).catch(() => null))?.metadata ?? {};
  const { id, list: studios } = saved[STUDIOS_METADATA_KEY] ?? {};
  return { id, ui: saved[UI_METADATA_KEY] ?? (id && recalled(id, file, studios?.find((s) => s.file === null)?.key)), studios };
}
/**
 * What the history knows of a studio whose file came back from SolidCraft: dialog values, names, what is hidden.
 * Whatever belongs to features that are not as they were is left out.
 */
function recalled(id, file, key) {
  try {
    const dir = history.folder(id);
    const { mark } = JSON.parse(fs.readFileSync(path.join(dir, 'now.json'), 'utf8')).studios.find((s) => s.key === key);
    const kept = path.join(dir, `${mark}.sc`);
    const { ui } = readOwn(kept);
    const featuresOf = (f) => new Map(JSON.parse(readZip(f).get('document.json')().toString()).features.map((x) => [String(x.id), JSON.stringify(x)]));
    const [was, now] = [featuresOf(kept), featuresOf(file)];
    for (const map of ['featureUi', 'built', 'sig', 'renamed', 'hid', 'dimText', 'helpers', 'dropped', 'patterns', 'used'])
      for (const f of Object.keys(ui[map] || {})) if (was.get(f) !== now.get(f)) delete ui[map][f];
    return ui;
  } catch {
    return undefined;
  }
}
function unpackTabMeta(saved) {
  const meta = freshTabMeta();
  if (!saved || typeof saved !== 'object') return meta;
  try {
    const raw = saved.deflated ? JSON.parse(zlib.inflateSync(Buffer.from(saved.deflated, 'base64')).toString()) : saved;
    return {
      ...meta,
      ...raw,
      hiddenBodies: new Set(raw.hiddenBodies || []),
      hiddenSketches: new Set((raw.hiddenSketches || []).map(Number)),
      hiddenPlanes: new Set(raw.hiddenPlanes || []),
      isolated: raw.isolated ?? (raw.isolatedBody ? [raw.isolatedBody] : null),
    };
  } catch (err) {
    console.warn('[Studio data] could not be read:', err.message);
    return meta;
  }
}

/* ---------------------------------------------------------------- who is there */

/** Window -> { browser, desk, person, sockets, open: the dialog on its screen, before: its tab before it went to an older state }. */
const seats = new Map();
function seatOf(browser) {
  const name = browser ?? '';
  if (!seats.has(name)) seats.set(name, { browser: name, desk: null, person: null, sockets: new Set(), open: null, before: null, preview: 0 });
  return seats.get(name);
}
/** The windows at a desk. */
const present = (d) => [...seats.values()].filter((s) => s.desk === d && s.sockets.size);
const deskOf = (seat) => (desks.includes(seat.desk) ? seat.desk : lead());
/** The desk with the tab that is written into the document's own file; the others are written next to it. */
let leading = null;
function lead() {
  if (!desks.includes(leading) || leading.old) leading = desks.find((d) => !d.old) ?? desks[0];
  return leading;
}

const send = (ws, payload) => ws.readyState === 1 && ws.send(encode(payload, ws.browser), { compress: !ws.near });
/** Tells the windows of a seat, or all of them. */
const tell = (payload, to = [...seats.values()]) => {
  for (const s of to) for (const ws of s.sockets) send(ws, payload);
};
/** What the windows at every desk show of the document. */
const common = () => ({ tabs: listTabs(metaState.tabs), name: metaState.displayName, path: metaState.currentFilePath, outside: metaState.outside });
let toldCommon = null;
/** Tells the windows at the other desks, if any of it changed. */
function tellCommon(everyone = false) {
  const now = common();
  const json = JSON.stringify(now);
  if (json === toldCommon && !everyone) return;
  toldCommon = json;
  tell({ type: 'doc', ...now }, [...seats.values()].filter((s) => s.desk && !s.desk.old && (everyone || s.desk !== thisDesk())));
}

/** Tells the windows that look at this tab its new state. The one that asked for a change gets it with its answer. */
function broadcast(payload, answer = null) {
  if (payload.type !== 'state') return tell(payload);
  touch();
  keepView(payload.state);
  tell(payload, present(thisDesk()).filter((s) => !answer?.browser || answer.browser !== s.browser));
  tellCommon();
}
/** Reads the state at a desk and shows it to everyone there. */
const refresh = (d) => apart(d, async () => broadcast({ type: 'state', state: await at(d, () => collectFullState()) })).catch((e) => console.warn('[State]', e.message));

let peopleTimer = null;
/** Shows everybody their tab anew, but for one desk. */
async function refreshAll(but) {
  for (const d of desks) if (d !== but && present(d).length) await refresh(d);
}
/** Tells every window who is there, at which tab and with what open. */
function tellPeople() {
  peopleTimer ??= later(() => {
    peopleTimer = null;
    const people = [...seats.values()].filter((s) => s.sockets.size && s.desk && s.person).map((s) => ({ window: s.browser, ...s.person, tab: s.desk.old ? null : s.desk.tab?.key ?? null, open: s.open }));
    tell({ type: 'present', people });
  }, 30);
}

/** Whether a request comes from this very computer. */
// The front server names the sender of what comes from elsewhere.
const isNear = (req) => !req.headers['x-forwarded-for'];

function tabSnapshotPath(tabId) {
  return path.join(TAB_CACHE_DIR, `${tabId.replace(/[^a-zA-Z0-9_-]/g, '_')}.sc`);
}

/** What a file and the history keep of a tab besides its design. */
const factsOf = (t) => ({ name: t.name, type: t.type, key: t.key, vars: t.vars, rev: t.rev, from: t.from, configs: t.configs, parts: t.parts, picks: t.picks, twin: t.twin });
const isTab = (t) => ({ type: t.type, key: t.key, vars: t.vars, rev: t.rev, from: t.from, configs: t.configs, parts: t.parts, picks: t.picks, twin: t.twin });
/** A studio that changed is in a new state. */
function noteRev(tab, design) {
  if (tab.revAt === design.revision) return;
  if (tab.revAt != null) tab.rev = crypto.randomUUID().slice(0, 12);
  tab.revAt = design.revision;
}

/** Writes the tab at this desk as it is now, for whoever needs it as a file. With `older` as it was written ahead. Gives the revision that is in the file. */
async function saveActiveTabSnapshot(older = false, whole = true) {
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
const listOfTabs = (id, studios) => (studios?.length > 1 ? { id, list: studios.map(({ rev, ...is }) => is) } : null);

const SLOW = Number(process.env.SOLIDSHAPE_SLOW ?? 700);
/** Writing a large design with its solved shapes takes seconds, and the preview engine can do nothing else meanwhile. Until things are quiet its file goes without them. */
const isSlow = (d) => d.saveTook > SLOW && !isDrawing(d.tab);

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
function touchDocument() {
  if (metaState.currentFilePath) activeTab().unsaved = true;
}

function isChanged(tab, design) {
  return (design?.revision ?? 0) !== tab.savedRevision;
}
/** The desks with a tab of the document as it is now, and whether something there is not in the file. */
const working = () => desks.filter((d) => !d.old && metaState.tabs.includes(d.tab));
const isDirty = () => metaState.tabs.some((t) => t.unsaved) || working().some((d) => d.bridge.revision !== d.tab.savedRevision);

/** Loads a studio into the engine. Its revision then counts as unchanged. */
async function loadTab(tab) {
  if (tab.filePath && fs.existsSync(tab.filePath)) {
    await openWarm(tab, tab.filePath);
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
  if (tab.warm) restLater();
}

/**
 * Writes every part studio: the open one into the file itself, the others next to it. The file
 * lists them in order, so opening it brings the whole document back.
 */
async function saveDocument(target, older = false, whole = false) {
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
function tabsFor(older = false) {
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
  for (const { file, copy } of files) if (file) fs.copyFileSync(copy, path.join(folder, file));
  const studios = files.map(({ copy, ...s }) => s);
  const revision = await writeStudio(target, { id: metaState.docId, ui: packTabMeta(tm()), studios }, older, whole);
  activeTab().savedRevision = revision;
  metaState.fileTab = activeTab();
  // Tabs that were renamed or deleted leave no files behind.
  for (const f of metaState.files) if (!taken.has(f.toLowerCase())) fs.rmSync(path.join(folder, f), { force: true });
  metaState.files = studios.map((s) => s.file).filter(Boolean);
}

function renameDocument(name) {
  const to = renameFiles(metaState.currentFilePath, name);
  metaState.currentFilePath = to;
  metaState.displayName = nameOf(to);
  metaState.fileTime = stampOf(to);
}

/** Opens in the engine what another build of it saved takes long, as everything is built again. A copy that this one saved opens at once. */
const WARM_DIR = path.join(DATA_DIR, 'warm');
async function openWarm(tab, file) {
  tab.warm = null;
  const t0 = performance.now();
  const open = async (from) => {
    const res = await desk.bridge.execute('doc.open', { path: from });
    // Writing the shapes takes about as long as reading them.
    desk.saveTook = 0.7 * (performance.now() - t0);
    return res;
  };
  // Written by this process, or known to it.
  if (recallFile(file)) return open(file);
  const data = await fs.promises.readFile(file);
  const warm = path.join(WARM_DIR, `${ENGINE}-${crypto.createHash('sha1').update(data).digest('hex')}.sc`);
  if (fs.existsSync(warm)) {
    fs.utimesSync(warm, new Date(), new Date());
    return open(warm);
  }
  const res = await open(file);
  if (performance.now() - t0 > 1500 && solvedBy(data) !== SOLVER) tab.warm = warm;
  return res;
}

/** Replaces the open document, with all of its part studios. */
async function openDocument(filePath) {
  const stamp0 = stampOf(filePath);
  const copy = path.join(TAB_CACHE_DIR, `_open-${nextId()}.sc`);
  await fs.promises.copyFile(filePath, copy);
  const about = {};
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
      await fs.promises.copyFile(filePath, tab.filePath);
    } else if (s.file) {
      const from = path.join(studiosFolder(filePath), path.basename(s.file));
      if (!fs.existsSync(from)) continue;
      tab.filePath = tabSnapshotPath(tab.id);
      fs.copyFileSync(from, tab.filePath);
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

/* ---------------------------------------------------------------- autosave and history */

/** What cannot be done to an older state. */
const CHANGING = /^\/api\/(feature\/(commit|edit)|execute|appearance|parameters|tabs\/(create|import|duplicate|rename|close)|drawing\/(create|model))$/;

/** A design knows only the materials that came with the engine; one of the user's own is defined in it before it is used. */
async function bringMaterial(name, person) {
  const own = people.get(person?.id)?.materials.find((m) => m.name === name);
  if (!own) return;
  const here = (await desk.bridge.execute('material.list', {})).materials.find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (!here) await desk.bridge.execute('material.create', { name, density_g_cm3: own.density });
  else if (here.user && here.density_g_cm3 !== own.density) await desk.bridge.execute('material.edit', { material: name, density_g_cm3: own.density });
}

const edited = (id) => (activeTab().edited ??= new Set()).add(Number(id));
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
function tellOf(command, params) {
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
const known = (design) => new Map((design?.timeline || []).map((t) => [t.id, { name: t.name, off: Boolean(t.suppressed) }]));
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
async function noteState() {
  clearTimeout(desk.keepTimer);
  desk.keepTimer = desk.keepSince = null;
  const d = thisDesk();
  if (d.old || d.keptAll || !metaState.tabs.includes(d.tab)) return null;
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
    await history.write(now, what, by);
    d.keptAll = all && !d.keepTimer;
    if (what) {
      tell({ type: 'history' });
      report({ edited: now.t, by: last });
    }
    d.revived = 0;
  };
}
let keepSeq = 0;
/** Something may have changed: note it once things have been quiet for a moment, at the latest after ten seconds. */
function touch() {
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
  fileTimer = later(() => void saveFileNow().catch((e) => tell({ type: 'notice', text: `The document could not be saved to its file: ${e.message}` })), wait);
}
/** Notes the state of the tab at this desk. */
async function keepNow() {
  const write = await at(thisDesk(), noteState);
  await (write ? history.then(write) : history.queue);
  void bringOthers();
}
/** Everything is in the file and in the history afterwards, with `whole` the solved shapes too. It needs the document. */
async function settle(whole = false) {
  clearTimeout(fileTimer);
  if (whole) for (const t of metaState.tabs) t.unsaved ||= Boolean(t.bare);
  await at(lead(), () => autoSave(false, whole)).catch((e) => console.warn('[Autosave]', e.message));
  for (const d of working()) {
    const write = await at(d, noteState);
    if (write) await history.then(write).catch(() => {});
  }
  await history.queue;
}

let fileTimer = null;
let fileSince = null;
/** Brings the document's own file up to date. It needs the document and the desk that leads. */
async function autoSave(older = false, whole = false) {
  const file = metaState.currentFilePath;
  if (!file || desk.old || metaState.outside || desk.sketch != null || !isDirty()) return false;
  if (await lookOutside()) return false;
  await saveDocument(file, older, whole);
  return true;
}
let saving = false;
async function saveFileNow(whole = false) {
  // Again when that is done.
  if (saving) return touchFile();
  saving = true;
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
    saving = false;
  }
}

let restTimer = null;
/** When something was last asked for. */
let lastAsked = 0;
/** What takes long and can wait is done when nobody has worked for a minute, or everybody has left. */
function restLater() {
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
    const copy = path.join(TAB_CACHE_DIR, `_warm-${nextId()}.sc`);
    await d.twin.use(() => d.copy.execute('file.save_as', { path: copy, overwrite: true }), { aside: true });
    await fs.promises.mkdir(WARM_DIR, { recursive: true });
    await fs.promises.rename(copy, warm);
  }
  if (metaState.tabs.some((t) => t.bare)) await saveFileNow(true);
}

/**
 * Brings the tabs at the other desks up to date with what they take from tabs that changed. Where a dialog or a
 * sketch is open this waits until it is closed.
 */
async function bringOthers() {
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
async function renew() {
  await saveActiveTabSnapshot();
  await showTab(desk.tab);
}

/** A state of the file that could not be read; it may only be half written. */
let unreadable = null;
/** Whether the file is no longer what was read or written here last. The windows then ask what should count. */
async function lookOutside() {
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
function tabsOf(entry) {
  const stamp = nextId();
  return entry.studios.map((s, i) => {
    const tab = makeTab({ id: `ps-${stamp}-${i}`, name: s.name, ...isTab(s), mark: s.mark });
    if (s.mark && fs.existsSync(history.file(s.mark))) {
      tab.filePath = tabSnapshotPath(tab.id);
      fs.copyFileSync(history.file(s.mark), tab.filePath);
      tab.metaPending = true;
    }
    return tab;
  });
}
/** Makes a noted state the present one, at this desk. The others have to `follow`. */
async function loadStudios(entry, key = null) {
  const was = { tabs: metaState.tabs, units: metaState.units, tab: desk.tab, old: desk.old };
  const tabs = tabsOf(entry);
  metaState.tabs = tabs;
  metaState.units = entry.units || metaState.units;
  desk.old = null;
  desk.tab = tabs.find((t) => t.key === key) ?? tabs[entry.active] ?? tabs[0];
  try {
    await loadTab(activeTab());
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
async function follow(main) {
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

/** The engine takes back no more steps than this, and its own count stops there. */
const UNDO_CAP = 200;
/** How many steps lead to the present state since the studio was loaded, those the engine has forgotten included. */
function depthOf(design) {
  const tab = activeTab();
  const undo = design?.undo ?? 0;
  const revision = design?.revision ?? 0;
  if (tab.steps?.load !== tab.load || revision < tab.steps.revision) tab.steps = { load: tab.load, undo, revision, lost: 0 };
  const was = tab.steps;
  // Every step moves the revision on by one, also when the count stays where it is.
  if (undo === UNDO_CAP) was.lost += Math.max(0, revision - was.revision - (undo - was.undo));
  Object.assign(was, { undo, revision });
  return undo + was.lost;
}

/** Whether there are states before the present one. Right after an undo the history does not have the present one yet. */
const hasPast = (tab) => (tab.past?.load === tab.load ? tab.past.more : history.trail(tab).length > 1);
/** Whether undo or redo can go on through the history where the engine knows no further. */
const canTravel = (way, design) => !desk.old && desk.sketch == null && !(way < 0 ? design?.undo : design?.undo || design?.redo) && (way < 0 ? hasPast(activeTab()) : Boolean(activeTab().ahead?.length));
/** What of the studio's own data belongs to the model rather than to how it is looked at. */
const looksOf = ({ props, composites, bodyColors, bodyOpacity }) => JSON.stringify([props, composites, bodyColors, bodyOpacity]);
/** Undo and redo by means of the history: the open studio goes to the state before or after, with the others as they are. */
async function travel(way) {
  const tab = activeTab();
  await settle();
  const trail = history.trail(tab);
  const ahead = tab.ahead || [];
  // The present state is the last of the trail.
  const list = way < 0 ? trail.slice(0, -1).reverse() : ahead.map((id) => history.entries.find((e) => e.id === id)).filter(Boolean);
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
    fs.copyFileSync(back, was.file);
    Object.assign(tab, was.facts, { filePath: was.file, meta: was.meta, metaPending: false, mark: null });
    await loadTab(tab);
    if (way > 0) tab.ahead = null;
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
async function begin({ doc, path: file, units, shape, called }) {
  renumber();
  metaState.docId = doc;
  metaState.units = units || 'mm';
  metaState.currentFilePath = file;
  metaState.displayName = nameOf(file);
  history.use(doc);
  links = new Links(path.join(history.folder(), 'links'));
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
async function revive() {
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
  tell({ type: 'notice', text: 'The CAD engine stopped and was started again. Your document is back; only the very last change may be missing.' }, present(thisDesk()));
}

/* ---------------------------------------------------------------- desks */

/** Sets up a desk with engines that hold nothing yet. */
async function openDesk(warm = false) {
  const d = new Desk(cliPath, TAB_CACHE_DIR, allowPaths);
  d.twin = new Twin(d.bridge, d.copy, d.syncFile, () => syncPreviewFile(d.bridge), () => isDrawing(d.tab));
  d.bridge.onLost = () => inside(d, revive);
  d.copy.onLost = async () => d.twin.forget();
  await Promise.all([d.bridge, d.copy].map((br) => (warm ? warmUp(br, d.folder) : br.start())));
  desks.push(d);
  return d;
}

/** Where a tab is open now, if it is. */
const deskWith = (tab) => desks.find((d) => !d.old && d.tab === tab);
/** Whether this computer has memory to spare for tabs that nobody looks at. */
const hasRoom = () => desks.length < 6 && os.freemem() > Math.max(4e9, os.totalmem() / 5);
/** Tabs that everybody has left, the one left first in front. They stay in their engines for a while, so that going back to one takes no time. */
const leftDesks = () => desks.filter((d) => !present(d).length).sort((a, b) => a.leftAt - b.leftAt);
/** A desk that can be had for another tab, or null for a new one. */
function spareDesk(seat) {
  const own = deskOf(seat);
  const alone = present(own).every((s) => s === seat);
  // An older state of the document is not gone back to.
  if (alone && (own.old || !own.tab || !metaState.tabs.includes(own.tab))) return own;
  const left = leftDesks().filter((d) => d !== own);
  const empty = left.find((d) => d.old || !metaState.tabs.includes(d.tab));
  return empty ?? (hasRoom() ? null : left[0] ?? (alone ? own : null));
}

/** The window leaves the sketch it draws in. If nobody else does, the sketch is closed. */
async function leaveSketch(seat, d) {
  d.drawers.delete(seat.browser);
  if (d.sketch == null || d.drawers.size) return;
  await at(d, () => desk.bridge.execute('sketch.finish', {}));
  await refresh(d);
}

/**
 * Takes a window to a tab: to the desk that has it open, or to one that is opened for it. With `old` the tab is one
 * of an older state of the document. `first` is done with the tab before anyone sees it; if that fails, all stays as it was.
 * It needs the document.
 */
async function goTo(seat, tab, { old = null, first = null } = {}) {
  const from = desks.includes(seat.desk) ? seat.desk : null;
  let d = old ? null : deskWith(tab);
  for (const other of working()) noteRev(other.tab, { revision: other.bridge.revision });
  if (!d) {
    const made = !(d = spareDesk(seat)) && (d = await openDesk());
    await at(d, async () => {
      const was = { tab: d.tab, old: d.old };
      if (was.tab && !was.old && metaState.tabs.includes(was.tab)) {
        const write = await noteState();
        if (write) void history.then(write);
        await saveActiveTabSnapshot();
      }
      d.drawers.clear();
      d.old = old;
      try {
        await showTab(tab);
        await first?.();
      } catch (e) {
        Object.assign(d, was);
        if (was.tab) await loadTab(was.tab);
        throw e;
      }
      if (was.old && was.old !== old) dropSnapshots(was.old.tabs);
    }).catch(async (e) => {
      if (made) void d.close();
      throw e;
    });
  }
  // What it takes from other tabs may have changed since everybody left it.
  else if (!present(d).length && (isStale(tab) || Object.keys(tab.meta.uses).length)) await at(d, renew);
  if (from && from !== d) {
    await leaveSketch(seat, from).catch((e) => console.warn('[Sketch]', e.message));
    from.leftAt = Date.now();
  }
  seat.desk = d;
  seat.open = null;
  if (!d.old && !present(lead()).length) await takeLead(d);
  tidy();
  tellPeople();
  return d;
}

/** The tab at this desk is written into the document's own file from now on, as the one that was opened last. It needs the document. */
async function takeLead(d) {
  const { tab, bridge } = lead();
  if (tab === d.tab) return;
  leading = d;
  // What is not in the file yet gets a file next to it when the document is saved. The rest has to get out of there.
  if (!metaState.tabs.includes(tab) || tab.unsaved || isChanged(tab, { revision: bridge.revision })) return;
  // The file still holds another tab if nothing was saved while this one was open. This one is where it was then.
  if (metaState.fileTab !== tab && tab.filePath && fs.existsSync(tab.filePath)) return;
  const file = metaState.currentFilePath;
  try {
    if (metaState.fileTab !== tab) throw new Error('not in the file');
    if (!file || stampOf(file) !== metaState.fileTime) throw new Error('not the file it was');
    const snap = tabSnapshotPath(tab.id);
    await writeWithOwn(file, snap, { ui: packTabMeta(tab.meta) });
    const marks = recallFile(file);
    if (marks) rememberFile(snap, marks);
    tab.filePath = snap;
  } catch {
    tab.unsaved = true;
  }
}

let tidying = null;
const STAY = 10 * 60e3;
/** Desks that nobody has been at for a while are cleared, earlier if memory runs short. */
function tidy() {
  tidying ??= later(() => {
    tidying = null;
    if (desks.length < 2 || !leftDesks().length) return;
    void withDocument(async () => {
      for (const d of leftDesks()) {
        if (desks.length < 2 || present(d).length) continue;
        if (!d.old && metaState.tabs.includes(d.tab) && Date.now() - d.leftAt < STAY && hasRoom()) continue;
        if (!d.old && metaState.tabs.includes(d.tab)) {
          await at(d, async () => {
            const write = await noteState();
            if (write) void history.then(write);
            await saveActiveTabSnapshot();
          });
          if (present(d).length) continue;
        } else if (d.old) dropSnapshots(d.old.tabs);
        void d.close();
      }
      tidy();
    }).catch((e) => console.warn('[Desks]', e.message));
  }, 30000);
  tidying.unref();
}

/** Names a person for a message to the others. */
const callOf = (seat) => seat?.person?.name || 'Someone';
/** The windows that draw in the sketch at this desk, as far as they are still there. */
const sketchers = (d = thisDesk()) => (d.sketch == null ? [] : present(d).filter((s) => d.drawers.has(s.browser)));
const refuse = (text, status = 409) => Object.assign(new Error(text), { status });
/** What someone else does while a sketch is drawn goes in between: the sketch is closed for that moment, which is no step to undo. */
async function stepIn(seat) {
  const others = sketchers();
  if (!others.length || others.includes(seat)) return;
  const id = desk.sketch;
  desk.atEnd = (await desk.bridge.inspect()).timeline.at(-1)?.id === id;
  await desk.bridge.execute('sketch.finish', {});
  desk.reopen = id;
  desk.sketch = null;
}
async function stepOut() {
  const id = desk.reopen;
  desk.reopen = null;
  if (id == null) return;
  const { timeline } = await desk.bridge.inspect();
  if (!timeline.some((t) => t.id === id)) return;
  // What comes after an open sketch is not shown, so the last one stays the last, unless something is made from it already.
  if (desk.atEnd && timeline.at(-1).id !== id) await desk.bridge.execute('timeline.move_many', { features: withHelpers([id]), after: timeline.at(-1).id }).catch(() => {});
  await desk.bridge.execute('sketch.edit', { sketch: id });
  desk.interrupted = true;
}
/** What only those who draw in the open sketch can do, or nobody while it is open. */
function checkSketch(seat, command) {
  const others = sketchers();
  if (!others.length || others.includes(seat) || !/^(sketch|edit)\./.test(command)) return;
  const [who, what] = [callOf(others[0]), desk.sketchName ?? 'a sketch'];
  throw refuse(/^edit/.test(command) ? `Undo and redo are available again when ${who} finishes ${what}.` : `${who} is editing ${what}. Only one sketch can be open in a tab at a time.`);
}

/** Puts a new tab behind another one and takes the window there. `first` fills it. It needs the document. */
async function addTab(seat, tab, after, first) {
  metaState.tabs.splice(metaState.tabs.indexOf(after) + 1, 0, tab);
  try {
    return await goTo(seat, tab, {
      first: async () => {
        await first();
        touchDocument();
      },
    });
  } catch (e) {
    metaState.tabs.splice(metaState.tabs.indexOf(tab), 1);
    throw e;
  }
}

/** Deletes a tab. Who is there goes to the one before it. It needs the document. */
async function removeTab(seat, id) {
  if (metaState.tabs.length <= 1) throw new Error('A document needs at least one tab.');
  const idx = metaState.tabs.findIndex((t) => t.id === id);
  if (idx === -1) throw new Error('This tab was deleted.');
  const [removed] = metaState.tabs.splice(idx, 1);
  const d = deskWith(removed);
  if (d) {
    const next = metaState.tabs[Math.max(0, idx - 1)];
    const there = present(d);
    if (d === deskOf(seat) && !there.includes(seat)) there.push(seat);
    for (const s of there) {
      const to = await goTo(s, next);
      if (s !== seat) tell({ type: 'notice', text: `${callOf(seat)} deleted ${removed.name}.` }, [s]);
      if (to !== d && s !== seat) await refresh(to);
    }
    // Another desk has the next one open already.
    if (d.tab === removed) {
      if (there.length || desks.length > 1) await d.close();
    } else if (there.some((s) => s !== seat)) await refresh(d);
  }
  if (removed.filePath) fs.rmSync(removed.filePath, { force: true });
  const now = deskOf(seat);
  now.told.add(`Delete tab : ${removed.name}`);
  // Closing a studio is a change to the document as well.
  now.tab.unsaved = true;
  return now;
}

/** Answers a request that changes the open tab: does it, shows it to everyone at the desk and gives the one who asked the new state. `whole`: it concerns other tabs too. */
async function change(req, res, work, { whole = false, command = '' } = {}) {
  const { seat } = req;
  const job = () =>
    at(thisDesk(), async () => {
      const seen = req.headers['x-tab'];
      if (seen && seen !== activeTab().id) throw refuse('This tab was changed in the meantime. Try again.');
      desk.by = seat;
      try {
        checkSketch(seat, command);
        await stepIn(seat);
        return await work();
      } catch (e) {
        await stepOut().catch(() => {});
        throw e;
      } finally {
        desk.by = null;
      }
    });
  const outcome = await (whole ? withDocument(job) : job());
  broadcast({ type: 'state', state: outcome.state }, res);
  return sendJson(res, 200, outcome);
}
/** The same for one that takes the window to another tab: `work` gives the desk it is at then. */
async function moving(req, res, work) {
  const outcome = await withDocument(async () => {
    const d = await work();
    return { d, state: await at(d, () => collectFullState()) };
  });
  return apart(outcome.d, () => {
    broadcast({ type: 'state', state: outcome.state }, res);
    return sendJson(res, 200, { state: outcome.state });
  });
}

/** Brings the parts of a STEP or mesh file into the open studio, as one feature. */
async function insertShape(file, called = path.basename(file)) {
  const r = await desk.bridge.execute(/\.st(e?)p$/i.test(file) ? 'file.insert_step' : 'file.insert_mesh', { path: file }, { timeout: 600000 }).catch((e) => {
    const why = String(e.message).replaceAll(file, '').replace(/^[\s:]*(invalid input[\s:]*)?/i, '');
    throw new Error(`${called} could not be read: ${why}`);
  });
  const n = ((await desk.bridge.inspect())?.timeline || []).filter((t) => /^Import \d+$/.test(t.name)).length + 1;
  await desk.bridge.execute('timeline.rename', { feature: r.feature, name: `Import ${n}` }).catch(() => {});
}

/** Working copies of the studios that are not on screen. */
function dropSnapshots(tabs = metaState.tabs) {
  for (const t of tabs) {
    if (!t.filePath) continue;
    try {
      fs.unlinkSync(t.filePath);
    } catch {}
  }
}

/** A studio from a saved document carries its dialog values and hidden parts in its own file. */
/** Brings inserted variables up to date with the Variable Studios they come from. */
async function syncVariables(br, tab) {
  const { uses } = tab.meta;
  if (!Object.keys(uses).length) return;
  const now = new Map((await br.execute('parameters.list', { filter: 'user' })).parameters.map((p) => [p.name, p]));
  const change = [];
  for (const [key, names] of Object.entries(uses)) {
    const from = tabOf(key)?.vars ?? [];
    // Renamed ones keep their uses.
    for (const v of from) {
      const was = now.has(v.name) ? null : names.find((n) => v.was?.includes(n) && now.has(n) && !from.some((x) => x.name === n));
      if (!was) continue;
      await br.execute('parameters.change', { name: was, new_name: v.name });
      now.set(v.name, now.get(was));
      now.delete(was);
      names[names.indexOf(was)] = v.name;
    }
    for (const v of from) {
      const old = now.get(v.name);
      // One of the studio's own keeps its name.
      if (old && !names.includes(v.name)) continue;
      if (!old || old.expression !== v.expression || (old.comment || '') !== (v.comment || '')) change.push(v);
    }
    const gone = names.filter((n) => !from.some((v) => v.name === n) && now.has(n));
    uses[key] = from.filter((v) => !now.has(v.name) || names.includes(v.name)).map((v) => v.name);
    await dropVariables(gone, br);
    if (!tabOf(key)) delete uses[key];
  }
  if (change.length) await br.execute('parameters.import', { text: JSON.stringify(change) });
}

const tabOf = (key) => tabsHere().find((t) => t.key === key);
/** The engine knows a studio by its file only. */
const withNamesOfTabs = (text) => metaState.tabs.reduce((t, { key, name }) => t.replaceAll(path.resolve(links.file(key)), name), String(text));
/** Whether something this studio takes from others has changed there. */
const isStale = (tab) => Object.entries(tab.from || {}).some(([key, state]) => tabOf(key) && stateOf(tabOf(key)) !== state);
/** Whether a studio takes parts from another, directly or through others. */
const dependsOn = (tab, key) => Object.keys(tab.from || {}).some((k) => k === key || (tabOf(k) && dependsOn(tabOf(k), key)));

/** The name `tab` has for some parts of another studio, or for one of its configurations. */
function pickFor(tab, { key, parts = null, configuration = null }) {
  const picks = (tab.picks ??= {});
  const same = (p) => p.key === key && p.configuration === configuration && JSON.stringify(p.parts) === JSON.stringify(parts);
  let id = Object.keys(picks).find((k) => same(picks[k]));
  if (!id) picks[(id = crypto.randomUUID().slice(0, 8))] = { key, parts, configuration };
  return id;
}
/** Writes the file of a pick. The preview engine makes it, which afterwards holds something else. */
async function cutPick(id, { key, parts, configuration }) {
  const source = tabOf(key);
  if (links.has(source, id)) return links.file(key, id);
  const br = desk.copy;
  await br.execute('doc.open', { path: links.bring(source) });
  if (configuration != null) await br.execute('config.activate', { row: configuration });
  if (parts) {
    const names = ((await br.inspect()).bodies || []).map((b) => b.name);
    const gone = parts.filter((n) => !names.includes(n));
    if (gone.length) throw new Error(`There is no ${gone.join(', ')} in ${source.name}${configuration != null ? ' in this configuration' : ' any more'}.`);
    const rest = names.filter((n) => !parts.includes(n));
    if (rest.length) await br.execute('solid.remove', { bodies: rest });
  }
  await br.execute('file.save_as', { path: desk.wiresFile, overwrite: true });
  return links.keep(source, id, desk.wiresFile);
}
/** The same from a job of the main engine. */
async function bringPick(id, pick) {
  if (links.has(tabOf(pick.key), id)) return links.file(pick.key, id);
  return desk.twin.wait(async () => {
    try {
      return await cutPick(id, pick);
    } finally {
      desk.twin.drop('it held another studio');
    }
  });
}
/** The file with what is wanted of a studio: { key, parts, configuration }. */
async function bringFor(tab, want) {
  if (!want.parts && want.configuration == null) return { file: links.bring(tabOf(want.key)), pick: null };
  const pick = pickFor(tab, want);
  return { file: await bringPick(pick, tab.picks[pick]), pick };
}
/** Brings the picks up to date that a studio `br` has open is made with. What cannot be made stays as it was. */
async function syncPicks(br, tab) {
  if (!Object.values(tab.picks || {}).some((p) => tabOf(p.key) && stateOf(tabOf(p.key)) !== tab.from?.[p.key])) return;
  const ids = (await br.execute('component.links', {})).links.map((l) => links.pickOf(l.file ?? l.path)).filter((id) => tab.picks[id] && tabOf(tab.picks[id].key));
  for (const id of ids) {
    if (links.has(tabOf(tab.picks[id].key), id)) continue;
    await (br === desk.bridge ? bringPick : cutPick)(id, tab.picks[id]).catch((e) => broadcast({ type: 'notice', text: `${tab.name} keeps the part it had: ${withNamesOfTabs(e.message)}` }));
  }
  if (br !== desk.bridge && ids.length) await br.execute('doc.open', { path: tab.filePath });
}

/** Brings the parts of other studios up to date in a studio that `br` has open. */
async function syncLinks(br, tab) {
  const stale = (key) => tabOf(key) && tabOf(key).type !== 'variable-studio' && stateOf(tabOf(key)) !== tab.from[key];
  if (!Object.keys(tab.from || {}).some(stale)) return;
  const { links: held } = await br.execute('component.links', {});
  const again = [];
  for (const l of held) {
    const key = links.keyOf(l.file ?? l.path);
    if (!stale(key)) continue;
    const pick = links.pickOf(l.file ?? l.path);
    const file = pick ? links.file(key, pick) : links.bring(tabOf(key));
    if (pick && !fs.existsSync(file)) continue;
    // The document comes from another computer.
    if (!l.found || path.resolve(l.file).toLowerCase() !== path.resolve(file).toLowerCase()) await br.execute('component.relink', { component: l.component, path: file });
    else again.push(l.component);
  }
  if (again.length) await br.execute('component.update_links', { components: again, allow_failing_features: true }, { timeout: 600000 });
}
/** Brings a studio that `br` has open up to date with all it takes from others. */
async function syncTab(br, tab) {
  try {
    await syncPicks(br, tab);
    await syncVariables(br, tab);
    await syncLinks(br, tab);
  } catch (e) {
    return console.warn('[Links]', e.message);
  }
  for (const key of new Set([...Object.keys(tab.from || {}), ...Object.keys(tab.meta.uses)])) if (tabOf(key)) (tab.from ??= {})[key] = stateOf(tabOf(key));
}

/** Brings a studio that is not open up to date, and first those it takes from. Call it from a job of the main engine. */
async function freshen(tab, seen = new Set()) {
  if (seen.has(tab)) return;
  seen.add(tab);
  const there = desk.old ? null : deskWith(tab);
  if (there && there !== thisDesk()) {
    // Someone works on it; it is taken as it is at this moment. One that everybody left is still as they left it.
    if (!present(there).length && isStale(tab)) await at(there, renew);
    if (tab.unsaved || there.bridge.revision !== tab.loaded?.revision) await at(there, saveActiveTabSnapshot);
    return;
  }
  for (const key of Object.keys(tab.from || {})) if (tabOf(key) && tabOf(key) !== activeTab()) await freshen(tabOf(key), seen);
  if (!isStale(tab) || !tab.filePath) return;
  await readPendingMeta(tab);
  await desk.twin.wait(async () => {
    try {
      const next = `${tabSnapshotPath(tab.id)}.next`;
      await desk.copy.execute('doc.open', { path: tab.filePath });
      await syncTab(desk.copy, tab);
      await desk.copy.execute('file.save_as', { path: desk.wiresFile, overwrite: true });
      await writeWithOwn(desk.wiresFile, next, { ui: packTabMeta(tab.meta) });
      fs.renameSync(next, tabSnapshotPath(tab.id));
    } finally {
      desk.twin.drop('it held another studio');
    }
  });
  Object.assign(tab, { filePath: tabSnapshotPath(tab.id), mark: null, unsaved: true, rev: crypto.randomUUID().slice(0, 12) });
}

/** Puts a drawing on the model as it is now. The drawing is part of the file of a design, a copy of what it shows. */
async function updateDrawing(tab) {
  const { key, pick } = tab.meta.drawn;
  const source = tabOf(key);
  if (!source || tab.from?.[key] === stateOf(source)) return;
  tab.from = { ...tab.from, [key]: stateOf(source) };
  const file = pick ? await bringPick(pick, tab.picks[pick]) : links.bring(source);
  const next = `${tabSnapshotPath(tab.id)}.next`;
  await writeWithDrawings(file, tab.filePath, next, { ui: packTabMeta(tab.meta) });
  fs.renameSync(next, tabSnapshotPath(tab.id));
  Object.assign(tab, { filePath: tabSnapshotPath(tab.id), mark: null, unsaved: true });
}

/** Opens a studio of the document, with everything it takes from others as it is there now. */
async function showTab(tab) {
  desk.tab = tab;
  if (!desk.old) for (const key of Object.keys(tab.from || {})) if (tabOf(key)) await freshen(tabOf(key)).catch((e) => console.warn('[Links]', e.message));
  await readPendingMeta(tab);
  if (tab.meta.drawn) {
    if (!desk.old) await updateDrawing(tab).catch((e) => broadcast({ type: 'notice', text: `${tab.name} shows the model as it was: ${withNamesOfTabs(e.message)}` }));
    return loadTab(tab);
  }
  await loadTab(tab);
  if (desk.old || !(isStale(tab) || Object.keys(tab.meta.uses).length)) return;
  if (isDrawing(tab)) await desk.bridge.execute('drawing.close', {});
  await syncTab(desk.bridge, tab);
  const now = await desk.bridge.inspect();
  if (now.revision === tab.loaded.revision) return;
  // It is no step of the user's that could be undone.
  await saveActiveTabSnapshot();
  await loadTab(tab);
}

/** Where a command names a studio of the document, it gets the file that studio is in. */
async function withStudio(job) {
  // A joint is changed as such, and where its parts are now.
  if (job?.command === 'joint.create' && job.editing != null) {
    const { limits, ...params } = job.params;
    return { ...job, again: { command: 'joint.edit', params: { ...params, joint: job.editing.id ?? job.editing } }, always: true, limits };
  }
  const key = /^@studio:(.+)$/.exec(job?.params?.path ?? '')?.[1];
  if (!key) return job;
  const source = tabOf(key);
  if (!source) throw new Error('This Part Studio was deleted.');
  if (source === activeTab() || dependsOn(source, activeTab().key)) throw new Error(`${source.name} itself takes parts from this studio.`);
  await freshen(source);
  let { path: _, parts = null, ...params } = job.params;
  const { file, pick } = await bringFor(activeTab(), { key, parts, configuration: parts ? params.configuration : null });
  // The file of a pick is that configuration already.
  if (pick) delete params.configuration;
  const component = job.editing != null ? tm().built[job.editing?.id ?? job.editing]?.component : null;
  // The component stays the same one, with whatever comes after it.
  const again = component != null ? { command: 'component.relink', params: { component, path: file, parameters: params.parameters ?? null, configuration: params.configuration ?? null, ...(pick ? { names: 'sync' } : {}) } } : null;
  // An assembly comes as one thing, not as the components it is made of.
  return { ...job, params: { ...params, path: file, ...(source.type === 'assembly' ? { structure: false } : {}) }, again, source: key };
}
/** Takes inserted variables out again. Those still in use stay, as this studio's own. */
async function dropVariables(names, br = desk.bridge) {
  for (let left = names, before = Infinity; left.length && left.length < before; ) {
    before = left.length;
    const still = [];
    for (const name of left) await br.execute('parameters.delete', { name }).catch(() => still.push(name));
    left = still;
  }
}

async function readPendingMeta(tab) {
  if (!tab.metaPending) return;
  tab.metaPending = false;
  tab.meta = unpackTabMeta(readOwn(tab.filePath)?.ui ?? recalled(metaState.docId, tab.filePath, tab.key));
}

/** A thread that is only noted stands on a face that is still round; a modelled one has replaced it. */
const isCut = ({ cylinder: c }, t) => {
  if (!c || Math.abs(c.radius - t.radius) > 1e-3 * t.radius) return false;
  const off = t.axis_point.map((x, k) => x - c.origin[k]);
  const along = off.reduce((n, x, k) => n + x * t.axis[k], 0);
  return Math.hypot(...off.map((x, k) => x - along * t.axis[k])) < 1e-3;
};

/** Questions about the design after a change, asked along with it. */
function lookAfter(command) {
  if (isDrawing()) return [WHOLE, ['parameters.list', {}], ['config.table', {}], ['timeline.inspect', { features: 'all' }], ['drawing.inspect', {}]];
  const drawing = desk.sketch != null && /^sketch\./.test(command) && !/^sketch\.(create|create3d|finish|cancel|edit|open|redefine)$/.test(command);
  // Curves and points bring no sizes with them, so the list of those is still good.
  if (drawing && desk.bridge.memo.has(PARAMETERS) && /^sketch\.(line|point|circle|arc|ellipse|conic)(\.|$)/.test(command)) return [WHOLE, ['timeline.inspect', { features: [desk.sketch] }], ['sketch.inspect', {}]];
  if (drawing) return [WHOLE, ['parameters.list', {}], ['timeline.inspect', { features: [desk.sketch] }], ['sketch.inspect', {}]];
  const opens = desk.sketch != null || /^sketch\.(create|create3d|edit|open|redefine)$/.test(command);
  return [WHOLE, ['parameters.list', {}], ['config.table', {}], ['timeline.inspect', { features: 'all' }], ['model.body_features', {}], ['model.threads', {}], ['appearance.list', {}], ...(opens ? [['sketch.inspect', {}]] : [])];
}

/**
 * The parts in one of the engines. What was read before comes from memory, whichever engine it was read from.
 * With `soon`, parts that take long to read come as their triangles only, marked `rough`. With `probe` nothing is
 * read: `open` tells what would be.
 */
/** In an assembly: what the parts are, and where each instance of them stands: { name, of, place, instance }. */
async function placements(br) {
  const [tree] = await br.ask([['component.list', { compact: true, bodies: true }]]);
  const root = tree?.components.find((c) => c.id === 0)?.children ?? [];
  const list = [];
  const components = (tree?.components || []).filter((c) => c.id !== 0);
  // The first instance of a component has the plain names.
  for (const c of components) c.occurrences.forEach((o, i) => list.push(...c.bodies.map((of) => ({ name: i ? `${of} (${o.name})` : of, of, place: o.transform?.flat() ?? null, instance: o.id, component: c.id }))));
  const instances = components.flatMap((c) => c.occurrences.map((o) => ({ id: o.id, component: c.id, name: o.name, grounded: o.grounded })));
  instances.sort((a, b) => root.indexOf(a.id) - root.indexOf(b.id));
  return { list, instances, components };
}
/** Part -> where its first instance stands. The engine gives faces and edges there, but triangles where they were drawn. */
const homes = (placed) => new Map(placed.list.filter((p) => p.name === p.of).map((p) => [p.of, p.place]));

/** The parts of an assembly, each where its instance stands and in the colour it has in its own studio. */
async function snapshotAssembly(br, includeHidden, read, options) {
  const placed = await placements(br);
  const r = await snapshotBodiesFrom(br, true, read, { ...options, placed });
  if (options.probe) return r;
  const looks = await appearancesIn(br);
  const shapes = new Map(r.bodies.map((b) => [b.name, b]));
  const sources = tm().sources;
  for (const key of new Set(Object.values(sources))) if (tabOf(key)) await readPendingMeta(tabOf(key));
  const alone = placed.list.some((p) => tm().isolated?.includes(p.name)) ? tm().isolated : null;
  const bodies = placed.list.flatMap(({ name, of, place, instance, component }) => {
    const shape = shapes.get(of);
    if (!shape) return [];
    const from = tabOf(sources[component])?.meta;
    const plain = of.replace(/ \(\d+\)$/, '');
    const own = looks.get(of);
    const color = tm().bodyColors[name] || own?.color || from?.bodyColors[plain] || null;
    return [{ ...shape, name, place, instance, visible: includeHidden || isShown(name, alone), color, opacity: tm().bodyOpacity[name] ?? (own?.color ? own.opacity : from?.bodyOpacity[plain]) ?? 1 }];
  });
  return { ...r, bodies };
}

async function snapshotBodiesFrom(br, includeHidden = false, read = readShapes, { soon = false, probe = false, placed = null } = {}) {
  if (!placed && activeTab().type === 'assembly') return snapshotAssembly(br, includeHidden, read, { soon, probe });
  const design = await br.inspect();
  const home = placed && homes(placed);
  const names = home ? [...home.keys()] : (design.bodies || []).map((b) => b.name).filter(Boolean);
  if (!names.length) return { design, bodies: [], open: [] };
  const alone = names.some((n) => tm().isolated?.includes(n)) ? tm().isolated : null;
  const marks = desk.twin.marks(br, design);
  const { makers, threads } = await makersOf(br, design, marks);
  const looks = await appearancesIn(br);
  // Parts go by the features they come from. A feature can make several, and only some of them may be changed later or
  // be gone, so the name says which one it is; after a new name the part is read again.
  const keyOf = (made, own, name, marked) => JSON.stringify([activeTab().id, made.map(marked), name, own]);
  const taken = br === desk.bridge ? desk.twin.taken : null;
  const found = new Map();
  let open = [];
  const look = () => {
    open = [];
    for (const name of names) {
      const made = makers.get(name);
      const own = threads.filter((t) => t.body === name).map(({ body, ...t }) => t);
      if (!made?.length) {
        open.push({ name, key: null, threads: own, home: home?.get(name) });
        continue;
      }
      const key = keyOf(made, own, name, (id) => marks.get(id));
      let known = findShape(key);
      // The preview before this change has read it already.
      // Only for as long as the feature is that build: the first look is right after the change.
      const mine = taken && made.includes(taken.first) && (taken.own ??= marks.get(taken.first)) === marks.get(taken.first);
      const both = mine || (br === desk.bridge && desk.twin.ok && desk.twin.opened);
      if (!known && mine) {
        known = findShape(keyOf(made, own, name, (id) => (id === taken.first ? taken.mark : marks.get(id))));
        if (known) keepShape(key, known);
      }
      if (known) found.set(name, known);
      else open.push({ name, key, threads: own, mine, both, home: home?.get(name) });
    }
  };
  look();
  if (probe) return { design, open };
  const quick = async (list) => {
    const have = new Map(list.map((b) => [b.key, findRough(b.key)]));
    const missing = list.filter((b) => !have.get(b.key));
    for (const [i, b] of (missing.length ? await readQuickly(br, missing) : []).entries()) {
      have.set(missing[i].key, b);
      keepRough(missing[i].key, b);
    }
    return list.map((b) => ({ ...have.get(b.key), name: b.name, ...(soon && { rough: true }) }));
  };
  if (read === readQuickly) {
    for (const b of await quick(open.filter((b) => b.key))) found.set(b.name, b);
    open = open.filter((b) => !b.key);
  }
  if (soon && open.length) {
    for (const b of await quick(open.filter((b) => b.key && !desk.faceCount.has(b.name)))) desk.faceCount.set(b.name, b.shape.faces.length);
    const slow = open.filter((b) => b.key);
    if (slow.reduce((ms, b) => ms + readingTime(b.name), 0) > 40) {
      for (const b of await quick(slow)) found.set(b.name, b);
      open = open.filter((b) => !b.key);
    }
  }
  // It is still being read.
  if (desk.reading && open.some((b) => b.mine)) {
    await desk.reading.catch(() => {});
    look();
  }
  // Parts that are in both engines are read by both, half of them each.
  const half = open.filter((b) => b.both).slice(0, open.length >> 1);
  const rest = open.filter((b) => !half.includes(b));
  const parts = await Promise.all([rest.length ? read(br, rest) : [], half.length ? desk.copy.runSerial(() => read(desk.copy, half)).catch(() => read(br, half)) : []]);
  for (const b of parts.flat()) found.set(b.name, b);
  return { design, open: [], bodies: names.map((name) => ({ ...found.get(name), name, visible: includeHidden || isShown(name, alone), ...lookOf(name, looks) })) };
}

const isShown = (name, alone) => !tm().hiddenBodies.has(name) && (!alone || alone.includes(name));

/**
 * Part -> { color, opacity, faces }, as the design says: a colour of its own, of its component or of the file it came
 * from. Colours that come with a material are left out: here a material says what a part weighs, not how it looks.
 */
async function appearancesIn(br) {
  if (br.looks) return br.looks;
  const { revision } = br;
  const all = await br.execute('appearance.list').catch(() => null);
  const looks = new Map();
  const put = (name, { color, opacity }) => looks.set(name, { ...looks.get(name), color, opacity });
  if (all) {
    for (const d of all.in_design || []) for (const name of d.imported_bodies || []) put(name, d);
    for (const [name, d] of Object.entries(all.bodies || {})) put(name, d);
    // Coloured faces and components are few, and only a question about each part tells what comes of them.
    const partly = new Set((all.in_design || []).flatMap((d) => [...(d.faces || []), ...(d.imported_faces || [])].map((f) => f.body)));
    if (all.components?.length) for (const b of (await br.inspect()).bodies || []) if (!all.bodies?.[b.name]) partly.add(b.name);
    const names = [...partly].filter(Boolean);
    const ofMaterial = new Set((all.in_design || []).flatMap((d) => d.material_bodies || []));
    for (const answer of names.length ? await br.ask(names.map((body) => ['appearance.list', { body }])) : []) {
      const one = answer?.body;
      if (!one) continue;
      if (one.appearance && !ofMaterial.has(one.name)) put(one.name, one.appearance);
      const faces = Object.fromEntries((one.faces || []).filter((f) => f.appearance).map((f) => [f.face, f.appearance.color]));
      if (Object.keys(faces).length) looks.set(one.name, { opacity: 1, color: null, ...looks.get(one.name), faces });
    }
  }
  if (revision === br.revision) br.looks = looks;
  return looks;
}
/** Documents once kept colours outside the design; those hold until the part gets a new one. */
const lookOf = (name, looks) => {
  const own = looks.get(name);
  const color = own?.color ?? tm().bodyColors[name] ?? null;
  return { color, opacity: (own?.color ? own.opacity : tm().bodyOpacity[name]) ?? 1, ...(own?.faces && { faceColors: own.faces }) };
};

const NO_SHAPE = new Shape({ faces: [], edges: [], threads: [] }, { positions: [], triangles: [], triFaceIds: [], sides: [], lines: [] });

/** The engine hands over 16,384 triangles at most. Larger parts go through a file. */
async function largeMesh(br, name) {
  const file = path.join(path.dirname(desk.syncFile), `mesh-${nextId()}.stl`);
  try {
    await br.execute('file.save_mesh', { path: file, bodies: [name], flat_faces: 'compact', curved_faces: 'chord' });
    return readStl(await fs.promises.readFile(file));
  } catch {
    return null;
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

const meshKey = (body) => `model.mesh${JSON.stringify({ body })}`;
/** Triangles of parts. They stay in the engine's memory until the next change, like its other answers. */
async function readMeshes(br, names) {
  const question = (body) => ['model.mesh', { body }];
  const direct = names.filter((n) => !desk.tooLarge.has(n));
  const got = new Map((await br.ask(direct.map(question))).map((m, i) => [direct[i], m]));
  for (const n of names) {
    let mesh = got.get(n) ?? br.memo.get(question(n)[0] + JSON.stringify(question(n)[1]));
    if (!mesh) {
      desk.tooLarge.add(n);
      br.keep(question(n), (mesh = await largeMesh(br, n)));
    }
    got.set(n, mesh);
  }
  return names.map((n) => got.get(n));
}

/** Milliseconds for a face, roughly. */
const QUESTIONS = [['model.faces', 1], ['model.edges', 1.5], ['inspect.measure', 1]];
/** Parts with more faces than this get their size from the triangles: the engine can take minutes for an exact volume. */
const MANY_FACES = 500;
/** What the engine says of the size of parts, given how many faces each has. A surface has no volume. */
async function sizesOf(br, names, counts) {
  const large = names.filter((_, i) => counts[i] > MANY_FACES);
  const small = names.filter((n) => !large.includes(n));
  const sizes = new Map((await br.ask(small.map((n) => ['inspect.measure', { bodies: [n] }]))).map((r, i) => [small[i], r?.bodies?.[0] ?? {}]));
  for (const [i, m] of (large.length ? await readMeshes(br, large) : []).entries()) {
    const { closed, volume_mm3, ...size } = m ? sizeOfMesh(m.positions, m.triangles) : {};
    sizes.set(large[i], { ...size, ...(isSolid(large[i], closed) && { volume_mm3 }) });
  }
  return sizes;
}
/** Name -> size of parts that were not read yet. */
const countAndSize = async (br, names) => sizesOf(br, names, (await br.ask(names.map((body) => ['model.faces', { body }]))).map((r) => r?.faces.length ?? 0));
/** A large mesh may have tiny gaps, which make no surface of a part. */
const isSolid = (name, closed) => closed || (desk.volumes.has(name) ? desk.volumes.get(name) != null : desk.tooLarge.has(name) && !/^Surface/.test(name));
const readingTime = (name) => 5 + 3.5 * (desk.faceCount.get(name) ?? 0);

/**
 * Reads parts in steps of some 40 ms, so that nothing else has to wait long. `valid` tells before each whether it is
 * still worth it. The answers stay in the engine's memory, for `readShapes`. The preview engine answers for the main
 * one while the two are in step, so that the next change does not wait at all.
 */
async function readInSteps(br, names, valid) {
  const left = names.flatMap((name) => QUESTIONS.filter(([command]) => command !== 'inspect.measure' || !(desk.faceCount.get(name) > MANY_FACES)).map(([command, each]) => ({ ms: each * (desk.faceCount.get(name) ?? 5), question: [command, command === 'inspect.measure' ? { bodies: [name] } : { body: name }] })));
  // Taking a preview away and putting it back for a step takes time too, and is only worth it for as much reading.
  let room = 40;
  while (left.length) {
    const step = [];
    let ms = 0;
    do {
      ms += left[0].ms * pace;
      step.push(left.shift().question);
    } while (left.length && ms + left[0].ms * pace < room);
    let took = 0;
    const ask = async (from) => {
      const t0 = performance.now();
      const answers = await from.ask(step);
      took = performance.now() - t0;
      return answers;
    };
    if (br === desk.bridge && desk.twin.ok && valid()) {
      const answers = await desk.twin
        .use(
          () => {
            room = Math.max(40, Math.min(150, 2 * desk.twin.shift));
            return ask(desk.copy);
          },
          { reads: true, aside: true }
        )
        .catch(() => []);
      if (!valid()) return false;
      step.forEach((question, i) => answers[i] && br.keep(question, answers[i]));
    }
    // Only what is not known yet is asked.
    else if (!(await br.runSerial(async () => valid() && (await ask(br), true)))) return false;
    if (!(await br.runSerial(async () => valid() && (await br.ask(step), true)))) return false;
    if (ms > 5) pace = Math.max(0.05, Math.min(2, pace * (0.6 + 0.4 * Math.min(4, took / ms))));
  }
  return true;
}
/** Reads parts whose answers are there already. Only that takes the engine; the work on them does not hold up a change. */
async function readAside(group, valid) {
  const parts = await desk.bridge.runSerial(async () => valid() && askShapes(desk.bridge, group));
  if (!parts) return false;
  for (const part of parts) partOf(part, await shapeApart(part), valid());
  return valid();
}
/** How long the engine really takes to answer, of what `QUESTIONS` says. */
let pace = 1;

/** Reads in full what a state had to show by its triangles, and sends it to everyone. */
async function refine() {
  desk.wanted = true;
  if (desk.refining) return;
  desk.refining = true;
  try {
    while (desk.wanted) {
      desk.wanted = false;
      if (desk.reading) await desk.reading.catch(() => {});
      const { at, open } = await desk.bridge.runSerial(async () => ({ open: (await snapshotBodiesFrom(desk.bridge, false, readShapes, { probe: true })).open, at: desk.bridge.revision }));
      const valid = () => desk.bridge.revision === at;
      // Small parts come first. A group is kept as soon as it is read, so that a change in between loses little.
      open.sort((a, b) => readingTime(a.name) - readingTime(b.name));
      let shown = performance.now();
      let fine = true;
      while (fine && open.length) {
        const group = [open.shift()];
        for (let ms = readingTime(group[0].name); open.length && (ms += readingTime(open[0].name)) < 150; ) group.push(open.shift());
        fine = (await readInSteps(desk.bridge, group.map((b) => b.name), valid)) && (await readAside(group, valid));
        if (!fine || !open.length || performance.now() - shown < 1000) continue;
        const state = await desk.bridge.runSerial(() => valid() && collectFullState());
        if (state) broadcast({ type: 'state', state });
        shown = performance.now();
      }
      const state = fine && (await desk.bridge.runSerial(() => valid() && collectFullState(true)));
      if (state) broadcast({ type: 'state', state });
      else {
        desk.wanted = true;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  } catch (e) {
    console.warn('[Parts]', e.message);
  } finally {
    desk.refining = false;
    if (!desks.some((d) => d.refining)) restSorting();
  }
}

/** Reads parts: { name, key, threads } each. Those with a key are remembered under it. */
async function readShapes(br, list) {
  return (await askShapes(br, list)).map((part) => partOf(part, shapeOf(part)));
}

/** What the engine says of these parts. */
async function askShapes(br, list) {
  const names = list.map((b) => b.name);
  for (const { name, key } of list) if (desk.largeMeshes.has(key) && !br.memo.has(meshKey(name))) br.keep(['model.mesh', { body: name }], desk.largeMeshes.get(key));
  const meshes = await readMeshes(br, names);
  const read = await br.ask(names.flatMap((body) => [['model.faces', { body }], ['model.edges', { body }]]));
  const faceLists = names.map((_, i) => read[2 * i]?.faces || []);
  const sizes = await sizesOf(br, names, faceLists.map((f) => f.length));
  return names.map((name, i) => {
    let [mesh, faces, edges] = [meshes[i], faceLists[i], read[2 * i + 1]?.edges || []];
    const { home } = list[i];
    if (home) {
      [faces, edges] = [unplace(home, faces), unplace(home, edges)];
      if (mesh && desk.tooLarge.has(name)) mesh = { ...mesh, positions: mesh.positions.map((p) => unplace(home, p)) };
    }
    const threads = list[i].threads.filter((t) => faces.some((f) => isCut(f, t)));
    return { ...list[i], mesh: mesh && { positions: mesh.positions ?? [], triangles: mesh.triangles ?? [] }, faces, edges, threads, size: sizes.get(name) };
  });
}
const shapeOf = ({ mesh, faces, edges, threads }) => (mesh ? new Shape({ faces, edges, threads }, { ...mesh, ...classifyBodyGeometry(mesh.positions, mesh.triangles, faces, edges) }) : NO_SHAPE);
/** The same without holding up everything else. */
async function shapeApart(part) {
  if (!(part.mesh?.triangles.length > 3000)) return shapeOf(part);
  const mesh = await sortApart(part.mesh, part.faces, part.edges).catch(() => null);
  if (!mesh) return shapeOf(part);
  return new Shape({ faces: part.faces, edges: part.edges, threads: part.threads }, mesh);
}
function partOf({ name, key, home, mesh, faces, size }, shape, now = true) {
  const body = { name, volumeMm3: size.volume_mm3 ?? null, areaMm2: size.area_mm2 ?? null, bounds: home && mesh ? boundsOf(mesh.positions) : size.bbox ?? null, shape };
  if (key && mesh) keepShape(key, body);
  if (key) desk.largeMeshes.delete(key);
  if (now) {
    desk.faceCount.set(name, faces.length);
    desk.volumes.set(name, body.volumeMm3);
  }
  return body;
}

const boundsOf = (points) => ({ min: [0, 1, 2].map((k) => points.reduce((m, p) => Math.min(m, p[k]), Infinity)), max: [0, 1, 2].map((k) => points.reduce((m, p) => Math.max(m, p[k]), -Infinity)) });

/** How a part looks by its triangles. */
function roughOf({ name, key, threads, home }, mesh) {
  // Exporting it again for the full reading would take the engine as long once more.
  if (key && mesh && desk.tooLarge.has(name)) desk.largeMeshes.set(key, mesh);
  let { positions = [], triangles = [] } = mesh ?? {};
  if (home && desk.tooLarge.has(name)) positions = positions.map((p) => unplace(home, p));
  const { faces, triFaceIds, sides, volume, closed } = guessGeometry(positions, triangles);
  return { name, volumeMm3: isSolid(name, closed) ? volume : null, areaMm2: null, bounds: null, shape: new Shape({ faces, edges: [], threads }, { positions, triangles, triFaceIds, sides, lines: [] }) };
}
/**
 * Reads parts by their triangles: how they look, and nothing else. When both engines have just opened the same file, each
 * takes the next few parts as soon as it is free.
 */
async function readQuickly(br, list) {
  const done = new Map();
  const left = [...list];
  for (const b of list) if (tm().large.includes(b.name)) desk.tooLarge.add(b.name);
  left.sort((a, b) => desk.tooLarge.has(b.name) - desk.tooLarge.has(a.name));
  const few = br === desk.bridge && list.length > 1 && list.every((b) => b.both) ? Math.min(8, Math.ceil(list.length / 12)) : list.length;
  const work = async (from) => {
    while (left.length) {
      const some = left.splice(0, desk.tooLarge.has(left[0].name) ? 1 : few);
      const meshes = await readMeshes(from, some.map((b) => b.name));
      for (const [i, b] of some.entries()) {
        if (from !== br) br.keep(['model.mesh', { body: b.name }], meshes[i]);
        done.set(b, roughOf(b, meshes[i]));
      }
    }
  };
  await Promise.all([work(br), few < list.length && desk.copy.runSerial(() => work(desk.copy)).catch(() => {})]);
  // What the second engine took and did not finish.
  const missing = list.filter((b) => !done.has(b));
  if (missing.length) for (const [i, mesh] of (await readMeshes(br, missing.map((b) => b.name))).entries()) done.set(missing[i], roughOf(missing[i], mesh));
  const large = list.filter((b) => desk.tooLarge.has(b.name) && (br.memo.get(meshKey(b.name))?.triangles.length ?? 0) > 16384).map((b) => b.name);
  tm().large = [...tm().large.filter((n) => !list.some((b) => b.name === n)), ...large];
  for (const key of desk.largeMeshes.keys()) {
    if ([...desk.largeMeshes.values()].reduce((n, m) => n + m.triangles.length, 0) <= 600000) break;
    desk.largeMeshes.delete(key);
  }
  return list.map((b) => done.get(b));
}

/** Part -> the features that made and changed it, and the threads. Asked again when a feature other than the open sketch was built. */
async function makersOf(br, design, marks) {
  const built = JSON.stringify([br.loaded?.n, design.bodies.map((b) => b.name), [...marks].filter(([id]) => id !== design.active_sketch).map(([, m]) => m)]);
  if (br.makers?.built !== built) {
    const [r, t] = await br.ask([['model.body_features', {}], ['model.threads', {}]]);
    br.makers = { built, makers: new Map((r?.bodies || []).map((b) => [b.body, b.features.map((f) => f.id)])), threads: t?.threads || [] };
  }
  return br.makers;
}

/**
 * Resolved frames of construction planes. SolidCraft has no read command for them, so the
 * preview worker rehearses a sketch on each plane and reads its frame.
 */
async function resolvePlaneFrames(planes) {
  const frames = {};
  const names = [];
  for (const { name, key } of planes) {
    const was = desk.planeFrames.get(name);
    if (was?.key === key) frames[name] = was.frame;
    else names.push(name);
  }
  if (!names.length) return frames;
  try {
    await desk.twin.wait(async (d) => {
      desk.twin.ahead = true;
      const probe = (list) => desk.copy.rehearse([...(d.active_sketch != null ? [['sketch.finish', {}]] : []), ...list.flatMap((name) => [['sketch.create', { plane: name, name: '_frame_probe' }], ['sketch.inspect', {}], ['sketch.cancel', {}]])]);
      const skip = d.active_sketch != null ? 1 : 0;
      for (let rest = names; rest.length; ) {
        const { results } = await probe(rest);
        const good = Math.floor((results.length - skip) / 3);
        rest.slice(0, Math.max(0, good)).forEach((name, i) => {
          const sk = results[skip + 3 * i + 1];
          frames[name] = sk?.world_plane || sk?.plane || null;
        });
        // The next one did not work; go on after it.
        if (good < rest.length) frames[rest[Math.max(0, good)]] = null;
        rest = rest.slice(Math.max(0, good) + 1);
      }
    });
  } catch {
    // Plane frames are display-only; the document itself is unaffected.
  }
  desk.planeFrames = new Map(planes.map(({ name, key }) => [name, { key, frame: frames[name] }]));
  return frames;
}

/** Features along with their hidden steps, in the order of the timeline. */
const withHelpers = (ids) => ids.flatMap((id) => [...(desk.helpersOf.get(Number(id)) || []), id]);

/** Sketches the engine made for the faces a feature starts from; they stand right before it. */
const faceSketches = (d) => [d, ...(d?.sections || [])].filter((s) => s?.profiles?.type === 'linked_faces' && s.sketch != null).map((s) => s.sketch);

async function definitions() {
  const own = desk.bridge.memo.get(`timeline.inspect${JSON.stringify({ features: [desk.sketch] })}`);
  if (own && desk.defined.design === desk.bridge.loaded) for (const f of own.features) desk.defined.map.set(f.id, f);
  else {
    const [all] = await desk.bridge.ask([['timeline.inspect', { features: 'all' }]]);
    desk.defined = { design: desk.bridge.loaded, map: new Map((all?.features || []).map((f) => [f.id, f])) };
  }
  return desk.defined.map;
}

/** Adds what the feature list needs: 1-based position, engine-made helper sketches, parents. */
async function annotateTimeline(timeline) {
  const defs = await definitions();
  const nameById = new Map(timeline.map((t) => [t.id, t.name]));
  for (const [id, was] of Object.entries(tm().partsWas)) {
    // Undo can give a number to another feature, so they must stand right before the one they belong to.
    const at = timeline.findIndex((t) => t.id === Number(id));
    const there = (list) => list.every((x, i) => timeline[at - list.length + i]?.id === x);
    const now = tm().parts[id] || [];
    if (at < 0 || (now.length && there(now))) continue;
    const back = was.findLast((list) => list.length && there(list)) ?? [];
    if (back.length || now.length) (was.push(now), (tm().parts[id] = back), delete tm().partKinds[id]);
  }
  desk.helpersOf = new Map(Object.entries(tm().parts).map(([id, list]) => [Number(id), [...list]]).filter(([id]) => defs.has(id)));
  for (const f of defs.values()) {
    const d = f.definition || {};
    const own = faceSketches(d);
    if (own.length) desk.helpersOf.set(f.id, [...own, ...(desk.helpersOf.get(f.id) || [])]);
  }
  const partOf = new Map([...desk.helpersOf].flatMap(([id, list]) => list.map((h) => [h, id])));
  const autoSketches = new Set(partOf.keys());
  return timeline.map((item, i) => {
    const f = defs.get(item.id);
    const d = f?.definition || {};
    const parents = new Set();
    if (d.sketch != null) parents.add(d.sketch);
    if (d.points?.sketch != null) parents.add(d.points.sketch);
    for (const s of d.sections || []) if (s.sketch != null) parents.add(s.sketch);
    for (const id of d.features || []) parents.add(id);
    return {
      ...item,
      ms: undefined,
      pos: i + 1,
      auto: autoSketches.has(item.id),
      partOf: partOf.get(item.id),
      parents: [...parents].filter((id) => !autoSketches.has(id)).map((id) => nameById.get(id)).filter(Boolean),
      parentIds: [...parents].filter((id) => !autoSketches.has(id)),
      kind: f?.type || null,
      inputs: f?.inputs || [],
      hidden: tm().hiddenSketches.has(Number(item.id)) || tm().hiddenPlanes.has(String(item.name)),
      ui: tm().featureUi[item.id] || null,
    };
  });
}

/**
 * The engine calls an offset curve settled as soon as its distance is, even while the curve it
 * follows can still move. Offset curves take that from their source instead.
 */
function markOffsets(detail) {
  const curves = detail?.curves || [];
  const constraints = detail?.constraints || [];
  const ends = (c) => [c.start, c.end].filter(Boolean);
  for (const k of constraints) {
    if (k.type !== 'offset_distance') continue;
    const first = curves.find((c) => c.id === k.output);
    if (!first) continue;
    const chain = new Set([first]);
    const points = new Set(ends(first));
    for (let size = 0; size !== chain.size; ) {
      size = chain.size;
      for (const c of curves) {
        if (chain.has(c) || !ends(c).some((p) => points.has(p))) continue;
        chain.add(c);
        for (const p of ends(c)) points.add(p);
      }
    }
    const source = (c) => c && !chain.has(c) && !c.fully_constrained;
    const loose =
      constraints.some((p) => p.type === 'parallel' && chain.has(curves[p.b]) && source(curves[p.a])) ||
      [...chain].some((c) => c.center && curves.some((o) => o.center === c.center && source(o)));
    for (const c of chain) {
      c.offset = true;
      if (loose) c.fully_constrained = false;
    }
    if (loose) for (const p of detail.points || []) if (points.has(p.id)) p.fixed = p.fully_constrained = false;
  }
}

/** Keeps which undo steps belong to one click or drag in the sketcher. */
/**
 * A sketch on a face gets the outline of that face, which the engine lets go when the sketch moves to another plane.
 * What was tied to it is kept tied: the outline is first made an ordinary projection.
 */
async function keepOutline(sketch) {
  const d = await desk.bridge.call('sketch.inspect', { sketch });
  const steps = [];
  for (const link of d?.links || []) {
    if (!link.auto_face || !link.source?.at) continue;
    const mine = (list) => new Set((list || []).flatMap((c, i) => (c.link === link.id ? [i] : [])));
    const [points, curves] = [mine(d.points), mine(d.curves)];
    const ids = new Set([...points].map((i) => d.points[i].id));
    const held =
      (d.constraints || []).some((k) => [k.p, k.q].some((i) => points.has(i)) || [k.a, k.b, k.c, k.l].some((i) => curves.has(i))) ||
      (d.curves || []).some((c) => c.link !== link.id && [c.start, c.end, c.center].some((id) => ids.has(id))) ||
      (tm().used[d.id ?? sketch] || []).some((id) => ids.has(id) || d.curves.some((c) => c.link === link.id && c.id === id));
    if (held) steps.push(['sketch.repair_link', { link: link.id, ref: { face: link.source.at, body: link.source.body } }]);
  }
  return steps;
}

function noteGesture(command, id, before, after) {
  const meta = tm();
  if (command === 'edit.undo' || command === 'edit.redo' || after <= before) return;
  if (!id) return;
  const last = meta.gestures.at(-1);
  if (last && last[2] === id && last[1] === before) last[1] = after;
  else meta.gestures.push([before, after, id]);
}

function markHelpers(detail, sketchId) {
  const ids = tm().helpers[sketchId] || [];
  const dropped = tm().dropped?.[sketchId];
  if (dropped) {
    const ends = (c) => [c.start, c.end, c.center];
    for (const c of detail.curves || []) if (c.construction && dropped.includes(c.id)) c.helper = c.dropped = true;
    const alone = new Set(detail.curves.filter((c) => c.dropped).flatMap(ends));
    for (const c of detail.curves) if (!c.helper) for (const p of ends(c)) alone.delete(p);
    for (const p of detail.points || []) if (alone.has(p.id) || (p.construction && dropped.includes(p.id))) p.helper = true;
  }
  for (const c of detail.curves || []) {
    // The engine names the lines to a spline's handles or between its control points h1, h2, ...
    if (ids.includes(c.id) || (/^h\d+$/.test(c.id) && c.type === 'line')) c.helper = true;
    if (c.type === 'spline' && !c.periodic && c.points?.length) {
      c.start = c.points[0];
      c.end = c.points.at(-1);
      c.start_at = c.points_at[0];
      c.end_at = c.points_at.at(-1);
    }
  }
}

/** Remembers a sketch pattern after it was made or changed; the engine only tells which constraints it has right then. */
function notePattern(command, params, result, sketchId) {
  if (!result?.pattern || !/^sketch\.pattern\./.test(command)) return;
  const list = (tm().patterns[sketchId] ||= {});
  const mine = new Set(result.constraints || result.created?.constraints || []);
  for (const p of Object.values(list)) p.ids = p.ids.filter((id) => !mine.has(id));
  const old = params.pattern ? list[result.pattern] : null;
  list[result.pattern] = {
    kind: command.endsWith('circular') ? 'circular' : 'linear',
    source: params.entities || old?.source || [],
    // Undoing a change brings back constraints it took away.
    ids: [...new Set([...(old?.ids || []), ...mine])],
  };
}

/** Patterns as they are now, counted from the constraints that hold their copies. */
function markPatterns(detail, sketchId) {
  detail.patterns = Object.entries(tm().patterns[sketchId] || {}).flatMap(([id, p]) => {
    const all = (detail.constraints || []).filter((k) => k.type === 'pattern_point' && p.ids.includes(k.id));
    const own = all.filter((k) => k.p === all[0].p);
    if (!own.length) return [];
    const round = (v) => Math.round(v * 1e6) / 1e6;
    const along = (axis) => [...new Set([0, ...own.map((k) => round(k.offset[axis]))])].sort((a, b) => Math.abs(a) - Math.abs(b));
    const [x, y] = [along(0), along(1)];
    const circular = p.kind === 'circular';
    return [
      {
        id,
        kind: p.kind,
        source: p.source,
        counts: circular ? [own.length + 1, 1] : [x.length, y.length],
        steps: circular ? [0, 0] : [x[1] ?? 0, y[1] ?? 0],
        center: circular ? detail.points?.[own[0].center]?.at ?? null : null,
      },
    ];
  });
}

function markUsed(detail, sketchId) {
  const held = new Set(tm().helpers[sketchId]);
  for (const p of detail.points || []) if (held.has(p.id)) p.helper = true;
  for (const k of detail.constraints || []) if (held.has(k.id)) k.helper = true;
  // Letters belong to the drawing, are as free as the line they stand on, and have no points of their own.
  const texts = new Map((detail.links || []).filter((l) => l.kind === 'text').map((l) => [l.id, detail.curves?.find((c) => c.id === l.source?.style?.path)]));
  if (texts.size) {
    for (const c of detail.curves || []) if (texts.has(c.link)) {
      c.used = true;
      c.fully_constrained = texts.get(c.link)?.fully_constrained ?? c.fully_constrained;
    }
    for (const p of detail.points || []) if (texts.has(p.link)) p.helper = true;
  }
  if (!tm().used[sketchId]) return;
  const ids = new Set(tm().used[sketchId]);
  // For a curve with many points the engine only says how many it made.
  for (const c of detail.curves || []) if (ids.has(c.id)) for (const p of c.points || []) ids.add(String(p));
  for (const e of [...(detail.curves || []), ...(detail.points || [])]) if (e.link && ids.has(e.id)) {
    e.used = true;
    delete e.helper;
  }
}

const listTabs = (tabs) =>
  tabs.map((t) => ({
    id: t.id,
    key: t.key,
    name: t.name,
    type: t.type,
    // What one that takes parts from it can set.
    vars: t.vars?.map(({ name, expression, unit }) => ({ name, expression, unit })) ?? [],
    from: Object.keys(t.from || {}),
    configs: t.configs ?? [],
    parts: t.type === 'part-studio' ? t.parts ?? null : [],
    ...(tabs.some((o) => o.key === t.twin?.of) && { twin: { on: t.twin.on, t: t.twin.t, of: t.twin.of } }),
  }));

async function collectFullState(exact = false) {
  if (desk.reopen != null) await stepOut();
  const design = await desk.bridge.inspect();
  desk.sketch = design.active_sketch ?? null;
  desk.sketchName = design.timeline?.find((t) => t.id === desk.sketch)?.name;
  if (desk.sketch == null) {
    desk.drawers.clear();
    desk.interrupted = false;
  } else if (desk.by && !sketchers().length) desk.drawers = new Set([desk.by.browser]);
  // Everything at once, unless it came along with the change.
  await desk.bridge.ask([['parameters.list', {}], ['config.table', {}], ...(desk.sketch != null ? [['sketch.inspect', {}]] : [])]);
  if (design?.units) metaState.units = design.units;
  const meta = tm();
  meta.undoDepth = depthOf(design);
  // A change of its own takes the place of what was undone.
  if (meta.undoDepth) activeTab().ahead = null;
  // What was undone and has been replaced by a new step can't be redone.
  if (!design?.redo) meta.gestures = meta.gestures.filter(([, to]) => to <= meta.undoDepth);
  const timeline = await annotateTimeline(Array.isArray(design?.timeline) ? design.timeline : []);
  const autoIds = new Set(timeline.filter((t) => t.auto).map((t) => t.id));
  // Of the model behind a drawing only the drawing is shown.
  const { bodies: bodySnapshots } = isDrawing() ? { bodies: [] } : await snapshotBodiesFrom(desk.bridge, false, readShapes, { soon: !exact });
  if (bodySnapshots.some((b) => b.rough)) void apart(thisDesk(), refine);
  const planeItems = timeline.filter((t) => t.kind === 'construction_plane' && !t.rolled_back && !t.error);
  const marks = desk.twin.marks(desk.bridge, design);
  const order = timeline.map((t) => t.id);
  const frames = await resolvePlaneFrames(
    planeItems.map((t) => ({
      name: t.name,
      key: JSON.stringify([activeTab().id, order.slice(0, order.indexOf(t.id) + 1).map((id) => marks.get(id)), t.inputs, design.params]),
    }))
  );
  const planes = planeItems
    .filter((t) => frames[t.name])
    .map((t) => ({ id: t.id, name: t.name, frame: frames[t.name], hidden: tm().hiddenPlanes.has(t.name) }));

  const [listed, drawing] = await desk.bridge.ask([['parameters.list', {}], ...(desk.sketch != null ? [['sketch.inspect', {}]] : [])]);
  const params = listed?.parameters || [];
  if (activeTab().type === 'part-studio') activeTab().parts = bodySnapshots.filter((b) => !(b.volumeMm3 <= 0)).map((b) => b.name);
  const configs = isDrawing() ? { active: null, columns: [], rows: [] } : await configurations(timeline);
  activeTab().configs = configs.rows.map(({ id, name }) => ({ id, name }));
  // Other studios can use these without this one being open.
  activeTab().vars = isDrawing() ? [] : params.filter((p) => p.source === 'user').map(({ name, expression, unit, comment }) => ({ name, expression, unit, comment, was: activeTab().vars?.find((v) => v.name === name)?.was }));
  const lookAt = async (list) => {
    const wired = list.filter((d) => d?.wires?.length);
    if (wired.length) await addWires(desk.bridge, wired);
  };

  let activeSketchDetail = null;
  if (drawing) {
    // The answer stays in memory as it is; marks go on a copy.
    activeSketchDetail = structuredClone(drawing);
    activeSketchDetail.dimText = tm().dimText[desk.sketch] || {};
    markHelpers(activeSketchDetail, desk.sketch);
    markUsed(activeSketchDetail, desk.sketch);
    markPatterns(activeSketchDetail, desk.sketch);
    markOffsets(activeSketchDetail);
    if (tm().built[desk.sketch]?.steps) markDrawn(activeSketchDetail);
    await lookAt([activeSketchDetail]);
  }

  // A sketch is read again when it was built again, or when what is noted about it changed.
  const sizes = new Map();
  for (const p of params) if (p.feature != null) sizes.set(p.feature, [...(sizes.get(p.feature) || []), p.name, p.expression]);
  const listOf = (design.sketches || []).filter((s) => !autoIds.has(Number(s.id)));
  const details = new Map();
  const open = [];
  for (const s of listOf) {
    if (s.id === desk.sketch) continue;
    const key = JSON.stringify(['sketch', activeTab().id, marks.get(s.id) ?? `R${desk.bridge.loaded.last.get(s.id) ?? desk.bridge.revision}`, s, sizes.get(s.name), tm().helpers[s.id], tm().used[s.id], Boolean(tm().built[s.id]?.steps)]);
    const known = findShape(key);
    if (known) details.set(s.id, known);
    else open.push({ id: s.id, key });
  }
  if (open.length) {
    const read = (await desk.bridge.ask(open.map((s) => ['sketch.inspect', { sketch: s.id }]))).map((d) => structuredClone(d));
    await lookAt(read);
    for (const [i, { id, key }] of open.entries()) {
      const detail = read[i];
      if (!detail) continue;
      markHelpers(detail, id);
      markUsed(detail, id);
      if (tm().built[id]?.steps) markDrawn(detail);
      const item = { name: detail.name, shape: new Shape(detail) };
      keepShape(key, item);
      details.set(id, item);
    }
  }
  const sketchDetails = listOf.map((s) => ({
    id: s.id,
    name: s.name,
    hidden: tm().hiddenSketches.has(Number(s.id)),
    detail: s.id === desk.sketch ? activeSketchDetail && 'open' : details.get(s.id)?.shape ?? null,
  }));

  const pictured = JSON.stringify([activeTab().id, design?.revision, design?.active_sketch]);
  let images = pictured === desk.pictures.key ? desk.pictures.list : [];
  if (tm().pictures && pictured !== desk.pictures.key) {
    try {
      const file = await lightFile();
      const all = await desk.bridge.ask(listOf.map((s) => ['sketch.inspect', { sketch: s.id }]));
      const byId = new Map([...listOf.map((s, i) => [s.id, all[i]]), [desk.sketch, activeSketchDetail]]);
      images = readImages(file, UPLOAD_DIR, (id) => byId.get(id));
      desk.pictures = { key: pictured, list: images };
    } catch (e) {
      console.warn('[images]', e.message);
    }
  }

  return {
    seq: nextId(),
    engine: {
      connected: desk.bridge.ready,
      version: ENGINE,
      backend: 'solidcraft-cli',
    },
    doc: {
      // The engine names a design after the last file it wrote, which may be a working copy.
      name: metaState.displayName,
      path: metaState.currentFilePath,
      outside: metaState.outside,
      revision: design?.revision ?? 0,
      units: design?.units || metaState.units,
      undo: meta.undoDepth,
      redo: design?.redo ?? 0,
      canUndo: Boolean(design?.undo) || canTravel(-1, design),
      canRedo: Boolean(design?.redo) || canTravel(1, design),
      marker: design?.marker ?? 0,
      viewing: desk.old && { id: desk.old.id, name: desk.old.name, t: desk.old.t },
    },
    tabs: listTabs(tabsHere()),
    activeTabId: activeTab().id,
    activeSketch: design?.active_sketch ?? null,
    /** The windows that draw in it. */
    drawers: [...desk.drawers],
    activeSketchDetail,
    timeline: desk.slots.get('timeline', isDrawing() ? [] : timeline),
    planes: desk.slots.get('planes', planes),
    hiddenPlanes: [...tm().hiddenPlanes],
    sketches: sketchDetails,
    images: desk.slots.get('images', images),
    bodies: bodySnapshots,
    isolated: tm().isolated,
    folders: desk.slots.get('folders', (design?.timeline_folders || []).map((f) => ({ id: f.id, name: f.name, features: f.features || [] }))),
    params: desk.slots.get('params', isDrawing() ? [] : params),
    props: desk.slots.get('props', tm().props),
    uses: tm().uses,
    configs: desk.slots.get('configs', configs),
    drawing: desk.slots.get('drawing', isDrawing() ? await drawingOf(desk.bridge, meta.sheet, Boolean(meta.drawn)) : null),
    assembly: desk.slots.get('assembly', activeTab().type === 'assembly' ? await assemblyOf(desk.bridge) : null),
    composites: desk.slots.get('composites', tm().composites),
  };
}

/** The instances and joints of an assembly. */
async function assemblyOf(br) {
  const [{ instances, list }, [found]] = await Promise.all([placements(br), br.ask([['joint.list', {}]])]);
  const free = new Map((found?.dof || []).map((d) => [d.occurrence, d.dof]));
  const why = (id) => [...(found?.errors || []), ...(found?.conflicts || [])].find((e) => (e.joint ?? e) === id);
  const joints = (found?.joints || []).map((j) => {
    const bad = why(j.id);
    return {
      id: j.id, name: j.name, type: j.type, a: j.a, b: j.b, suppressed: j.suppressed, flip: j.flip, offset: j.offset, angle: j.angle,
      values: j.values.map(({ name, unit, value, limits }) => ({ name, unit, value, limits })),
      at: j.frame_a ?? j.frame_b ?? null,
      error: bad ? String(bad.message ?? bad.error ?? bad.why ?? 'It cannot be solved together with the others.') : j.inactive ? 'One of its parts is not there.' : null,
      ui: tm().featureUi[j.id] ?? null,
    };
  });
  desk.twin.saw(Math.max(0, ...instances.map((o) => o.id), ...joints.map((j) => j.id)));
  const named = new Map(joints.map((j) => [j.id, j.name]));
  desk.calls = { instances: new Map(instances.map((o) => [o.id, o.name])), joints: named, links: (found?.links || []).map((l) => `${named.get(l.a)}, ${named.get(l.b)}`) };
  return {
    instances: instances.map((o) => ({ ...o, source: tm().sources[o.component] ?? null, free: free.get(o.id) ?? 6, bodies: list.filter((p) => p.instance === o.id).map((p) => p.name) })),
    joints,
    links: (found?.links || []).map((l, index) => ({ ...l, index })),
  };
}

const corners = ({ min, max }) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
const moved = (place, p) => (place ? [0, 1, 2].map((k) => place[k] * p[0] + place[4 + k] * p[1] + place[8 + k] * p[2] + place[12 + k]) : p);
/** Puts a new instance beside the others, if it landed on one of them. */
async function setAside(occurrence) {
  const { bodies } = await snapshotBodiesFrom(desk.bridge, true);
  const boxOf = (own) => boundsOf(bodies.filter((b) => (b.instance === occurrence) === own && b.bounds).flatMap((b) => corners(b.bounds).map((p) => moved(b.place, p))));
  const [mine, rest] = [boxOf(true), boxOf(false)];
  if (!Number.isFinite(mine.min[0]) || !Number.isFinite(rest.min[0]) || [0, 1, 2].some((k) => mine.min[k] >= rest.max[k] - 1e-6 || mine.max[k] <= rest.min[k] + 1e-6)) return;
  const gap = Math.max(5, Math.round((mine.max[0] - mine.min[0]) * 0.2));
  await desk.bridge.execute('occurrence.move', { occurrence, translate: [Math.round(rest.max[0] + gap - mine.min[0]), 0, 0], space: 'world' });
}

/** The table of configurations: rows that set the same variables, and features that not all of them have. */
async function configurations(timeline) {
  const [table] = await desk.bridge.ask([['config.table', {}]]);
  const columns = (table?.targets || [])
    .map(({ key, target }) => (target.param ? { key, label: `#${target.param}`, param: target.param } : target.suppress != null ? { key, label: timeline.find((t) => t.id === target.suppress)?.name ?? key, feature: target.suppress } : null))
    .filter(Boolean);
  return { active: table?.active ?? null, columns, rows: (table?.rows || []).map(({ id, name, values }) => ({ id, name, values })) };
}
/** Keeps the table and the design the same: what was changed in one is changed in the other. */
async function matchConfig(command, params) {
  const [table] = await desk.bridge.ask([['config.table', {}]]);
  if (!table?.active || table.matches) return;
  if (/^config\./.test(command)) {
    if (command === 'config.row' && params.values) await desk.bridge.execute('config.activate', { row: table.active, reply: 'short' });
  } else await desk.bridge.execute('config.update_from_design', {});
}

/** Gives curves in space their points. */
async function addWires(br, details) {
  if (!details.some((d) => d?.wires?.length)) return;
  try {
    const wires = readWires(await lightFile(br));
    for (const d of details) for (const w of d?.wires || []) Object.assign(w, { pts: [w.start, w.end], ...wires[d.id]?.[w.id] });
  } catch (e) {
    console.warn('[wires]', e.message);
  }
}

/** A file of the design without its solved shapes, which takes next to no time. For what only a file tells: points of curves, pictures. */
async function lightFile(br = desk.bridge) {
  const own = br === desk.bridge;
  const file = own ? desk.lightFile : desk.wiresFile;
  const key = `${activeTab().load}:${(await br.inspect())?.revision}`;
  if (own && desk.light === key) return file;
  if (own) desk.light = null;
  await br.execute('file.save_as', { path: file, overwrite: true, cache: false, preview: false });
  if (own) desk.light = key;
  return file;
}

/** Puts in what earlier steps of the same feature made: "$0" is the first curve of the first step. */
const fillIn = (value, made, places) =>
  Array.isArray(value)
    ? value.flatMap((v) => (typeof v === 'string' && /^\$\d+\*$/.test(v) ? made[Number(v.slice(1, -1))] || [] : [fillIn(v, made, places)]))
    : value && typeof value === 'object'
    ? value.along
      ? places(made[Number(value.along.slice(1))]?.[0], value.t)
      : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIn(v, made, places)]))
    : typeof value === 'string'
    ? value.replace(/^\$(\d+)!$/, (_, n) => made[Number(n)]?.link ?? '').replace(/^\$(\d+)(?=$|\.)/, (_, n) => made[Number(n)]?.[0] ?? '')
    : value;

/** A point part of the way along a list of points. */
function alongPoints(pts, t) {
  const steps = pts.slice(1).map((p, i) => Math.hypot(...p.map((x, k) => x - pts[i][k])));
  let left = steps.reduce((a, b) => a + b, 0) * t;
  for (const [i, l] of steps.entries()) {
    if (left <= l && l > 0) return pts[i].map((x, k) => x + ((pts[i + 1][k] - x) * left) / l);
    left -= l;
  }
  return pts[pts.length - 1];
}

/** Curves of such a feature that happen to lie in the ground plane come as links in it; they are the feature all the same. */
function markDrawn(detail) {
  for (const c of [...(detail?.curves || []), ...(detail?.points || [])]) c.used = true;
}
/** Draws the curves of a feature that is a sketch in space. */
async function drawSteps(br, steps) {
  const made = [];
  let failed = null;
  let wires = null;
  const places = (id, t) => {
    const pts = wires?.[id]?.pts;
    if (!pts) throw new Error('The curve it starts from has no points.');
    return alongPoints(pts, t);
  };
  for (const s of steps) {
    if (!wires && JSON.stringify(s.params).includes('"along"')) {
      const open = (await br.inspect())?.active_sketch;
      wires = readWires(await lightFile(br))[open];
    }
    try {
      const r = await br.execute(s.command, fillIn(s.params, made, places));
      made.push(Object.assign([...(r?.created?.wires || r?.wires || []), ...(r?.created?.curves || [])], { link: r?.link ?? r?.links?.[0]?.link }));
    } catch (e) {
      // Of a set of pairs, some may not meet.
      if (!s.may) throw e;
      failed = e;
      made.push([]);
    }
  }
  if (failed && !made.some((m) => m.length)) throw failed;
}

/** Puts in what the hidden steps before a feature made: "@0" is the first of them, "@0*" the curves drawn in it. */
const fillParts = (value, parts) =>
  Array.isArray(value)
    ? value.flatMap((v) => (typeof v === 'string' && /^@\d+\*$/.test(v) ? parts[Number(v.slice(1, -1))]?.curves || [] : [fillParts(v, parts)]))
    : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillParts(v, parts)]))
    : typeof value === 'string' && /^@\d+$/.test(value)
    ? parts[Number(value.slice(1))]?.feature ?? value
    : value;

/** What can be used of a helper sketch. */
async function helperSketch(br, id) {
  const d = await br.execute('sketch.inspect', { sketch: id });
  return { feature: id, curves: [...(d.wires || []), ...(d.curves || [])].map((c) => c.id) };
}
/** Runs the hidden steps of a feature; one with `draw` is a sketch. Each is noted in `parts` as soon as it is there. */
async function runParts(br, before, parts) {
  for (const s of before) {
    const r = await br.execute(s.command, fillParts(s.params, parts));
    if (!s.draw) {
      parts.push({ feature: r.feature });
      continue;
    }
    parts.push({ feature: r.sketch });
    try {
      await drawSteps(br, s.draw);
    } finally {
      await br.execute('sketch.finish', {});
    }
    parts[parts.length - 1] = await helperSketch(br, r.sketch);
  }
}

/** Runs a feature: one command, a sketch in space, or a few commands of which the last one gives it its name. */
async function runFeature(br, { command, params = {}, before = [], or, steps, setup = [] }, name) {
  for (const s of setup) await br.execute(s.command, s.params);
  if (steps) {
    const made = await br.execute('sketch.create3d', name ? { name } : {});
    try {
      await drawSteps(br, steps);
    } catch (e) {
      await br.execute('sketch.cancel', {}).catch(() => {});
      throw e;
    }
    await br.execute('sketch.finish', {});
    return { feature: made.sketch, created_bodies: [], parts: [] };
  }
  if (command === 'canvas.decal') {
    // The picture itself is no step of the timeline; the sketch that frames it is.
    const { height, ...rest } = params;
    const { canvas } = await br.execute(command, rest);
    try {
      // Without a height of its own it keeps the shape of the picture.
      if (height) await br.execute('canvas.edit', { canvas, height });
      const { sketch } = await br.execute('canvas.frame_sketch', { canvas, ...(name ? { name } : {}) });
      return { feature: sketch, canvas, created_bodies: [], parts: [] };
    } catch (e) {
      await br.execute('canvas.delete', { canvas }).catch(() => {});
      throw e;
    }
  }
  const parts = [];
  try {
    await runParts(br, before, parts);
    const run = (s) => br.execute(s.command, { ...fillParts(s.params, parts), ...(name ? { name } : {}) }, { also: br === desk.bridge ? lookAfter('feature') : LOOK });
    const r = await run({ command, params }).catch((e) => (or ? run(or).catch(() => Promise.reject(e)) : Promise.reject(e)));
    return { ...r, parts: parts.map((p) => p.feature), filled: fillParts(params, parts) };
  } catch (e) {
    if (parts.length) await br.execute('timeline.delete', { features: parts.map((p) => p.feature) }).catch(() => {});
    throw e;
  }
}

/** Gives features that follow a redrawn sketch in space the new names of its curves. */
async function followCurves(sketch, from, to) {
  const names = new Map(from.map((id, i) => [id, to[i]]).filter(([, id]) => id));
  if (!names.size || [...names].every(([a, b]) => a === b)) return;
  // A curve, or an end of one: "w1.start".
  const swap = (v) => v.replace(/^(w\d+)(?=$|\.(start|end)$)/, (id) => names.get(id) ?? id);
  const rename = (v, inside) => {
    if (Array.isArray(v)) return v.map((x) => rename(x, inside));
    if (v && typeof v === 'object') {
      const mine = [v.sketch, v.path_sketch].some((s) => s != null) ? Number(v.path_sketch ?? v.sketch) === sketch : inside;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'id' && typeof x === 'string' && mine ? x.replace(/:(.+)$/, (_, id) => `:${swap(id)}`) : rename(x, mine)]));
    }
    return inside && typeof v === 'string' ? swap(v) : v;
  };
  const order = ((await desk.bridge.inspect())?.timeline || []).map((t) => t.id);
  for (const id of order.slice(order.indexOf(sketch) + 1)) {
    const ui = tm().featureUi[id];
    if (ui) tm().featureUi[id] = { ...ui, sels: rename(ui.sels, false) };
    const built = tm().built[id];
    if (!built || built.steps) continue;
    const next = { ...built, params: rename(built.params, false) };
    if (JSON.stringify(next) === JSON.stringify(built)) continue;
    await desk.bridge.execute('timeline.redefine', { feature: id, command: next.command, params: next.params }).catch(() => {});
    tm().built[id] = next;
  }
}

function forgetLook(name) {
  tm().hiddenBodies.delete(name);
  delete tm().bodyColors[name];
  delete tm().bodyOpacity[name];
  delete tm().props[name];
  for (const c of tm().composites) c.bodies = c.bodies.filter((n) => n !== name);
}

/** Dialog values and looks go by name, so they follow a part or feature to its new one. */
function carryName({ kind, id, from, to }, back) {
  if (back) [from, to] = [to, from];
  const meta = tm();
  if (kind === 'body')
    for (const t of metaState.tabs) for (const p of Object.values(t.picks || {})) if (p.key === activeTab().key) p.parts = p.parts?.map((n) => (n === from ? to : n)) ?? null;
  const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v === from ? to : v);
  const item = (s) => {
    if (kind === 'body') {
      if (s.body !== from) return s;
      const own = s.id === from || s.id?.startsWith(`${from}/`) || s.id?.startsWith(`${from}@`);
      return { ...s, body: to, ...(own ? { id: to + s.id.slice(from.length) } : {}), label: s.label === from ? to : s.label?.endsWith(` of ${from}`) ? s.label.slice(0, -from.length) + to : s.label };
    }
    if (s.feature !== id && !(s.kind === 'plane' && s.id === from)) return s;
    return { ...s, ...(s.id === from ? { id: to } : {}), label: s.label === from ? to : s.label?.endsWith(` of ${from}`) ? s.label.slice(0, -from.length) + to : s.label };
  };
  for (const [k, ui] of Object.entries(meta.featureUi)) meta.featureUi[k] = { ...ui, sels: Object.fromEntries(Object.entries(ui.sels || {}).map(([box, list]) => [box, list.map(item)])) };
  for (const [k, job] of Object.entries(meta.built)) if (job.params) meta.built[k] = { ...job, params: deep(job.params) };
  if (kind === 'body') {
    for (const names of Object.values(meta.renamed)) for (const [k, v] of Object.entries(names)) if (v === from) names[k] = to;
    for (const look of [meta.bodyColors, meta.bodyOpacity, meta.props]) if (from in look) {
      look[to] = look[from];
      delete look[from];
    }
    if (meta.hiddenBodies.delete(from)) meta.hiddenBodies.add(to);
    if (meta.isolated) meta.isolated = meta.isolated.map((n) => (n === from ? to : n));
    for (const c of meta.composites) c.bodies = c.bodies.map((n) => (n === from ? to : n));
  } else if (meta.hiddenPlanes.delete(from)) meta.hiddenPlanes.add(to);
}

/** Parts of an assembly are named after their instances, so their names change along with those. `was`: where everything stood before. */
async function followInstances(was) {
  const tell = (list) => {
    const count = new Map();
    return new Map(list.map((p) => [`${p.instance}:${count.set(p.instance, (count.get(p.instance) ?? 0) + 1).get(p.instance)}`, p.name]));
  };
  const [old, now] = [tell(was), tell((await placements(desk.bridge)).list)];
  const renamed = [...old].filter(([k, name]) => now.has(k) && now.get(k) !== name).map(([k, from]) => ({ kind: 'body', from, to: now.get(k) }));
  for (const [k, name] of old) if (!now.has(k)) forgetLook(name);
  if (!renamed.length) return;
  const depth = depthOf(await desk.bridge.inspect());
  tm().renames = tm().renames.filter((r) => r.on);
  for (const r of renamed) {
    tm().renames.push({ ...r, depth, on: true });
    carryName(r);
  }
}

/** Undo and redo of a rename. */
function syncRenames(depth) {
  for (const r of [...tm().renames].reverse()) if (r.on && depth < r.depth) carryName(r, true), (r.on = false);
  for (const r of tm().renames) if (!r.on && depth >= r.depth) carryName(r), (r.on = true);
}

/**
 * Calls new bodies "Part 2" or "Surface 1"; the engine names them after the body or the profile they come from.
 * Parts of files and of other studios keep the names they come with.
 */
async function nameParts(id, had, remade = []) {
  const now = (await desk.bridge.inspect()).bodies || [];
  const used = new Set(now.map((b) => b.name));
  if (!now.some((b) => remade.includes(b.name) || !had.includes(b.name))) return;
  const sizes = await countAndSize(desk.bridge, now.map((b) => b.name).filter((n) => remade.includes(n) || !had.includes(n)));
  const steps = [];
  for (const b of now) {
    const kind = sizes.get(b.name)?.volume_mm3 ? 'Part' : 'Surface';
    const plain = b.name.match(/^(Part|Surface) \d+$/)?.[1];
    if (remade.includes(b.name) ? !plain || plain === kind : had.includes(b.name) || plain) continue;
    let n = 1;
    while (used.has(`${kind} ${n}`)) n++;
    const name = `${kind} ${n}`;
    steps.push(['body.rename', { body: b.name, name }]);
    used.add(name);
    if (remade.includes(b.name)) {
      carryName({ kind: 'body', from: b.name, to: name });
      continue;
    }
    if (id != null) (tm().renamed[id] ??= {})[b.name] = name;
  }
  await desk.bridge.run(steps, { also: lookAfter('feature') });
}

/** A feature that names a body it makes itself, like a copy, finds it under the name it got since. */
function withNames(id, value) {
  const names = tm().renamed[id];
  if (!names) return value;
  const go = (v) => (Array.isArray(v) ? v.map(go) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)])) : typeof v === 'string' ? names[v] ?? v : v);
  return go(value);
}

/** Changes a feature made with `runFeature`, keeping its place and its id. */
async function changeFeature(id, job) {
  if (job.command === 'joint.create') {
    await desk.bridge.execute(job.again.command, job.again.params);
    // Limits have a command of their own.
    let done = 1;
    try {
      for (const [index, l] of (job.limits || []).entries()) done += Boolean(await desk.bridge.execute('joint.limits', { joint: id, index, ...(l ? { min: l[0], max: l[1] } : {}) }));
    } catch (e) {
      await desk.bridge.run(Array(done).fill(['edit.undo', {}]));
      throw e;
    }
    return { joint: id };
  }
  if (job.again) return { ...(await desk.bridge.execute(job.again.command, job.again.params)), component: job.again.params.component };
  const { command, params = {}, before = [], or, steps, setup = [] } = withNames(id, job);
  for (const s of setup) await desk.bridge.execute(s.command, s.params);
  const redefine = async (parts = []) => {
    const run = async (s) => {
      const job = { command: s.command, params: fillParts(s.params, parts) };
      return desk.bridge.execute('timeline.redefine', { feature: id, ...job }, { also: lookAfter('feature') }).catch((e) => (/is not an? \S+ feature/.test(e.message) ? replaceFeature(id, job) : Promise.reject(e)));
    };
    const r = await run({ command, params }).catch((e) => (or ? run(or).catch(() => Promise.reject(e)) : Promise.reject(e)));
    return { ...r, filled: fillParts(params, parts) };
  };
  if (steps) {
    const old = await redraw(id, steps);
    const now = await desk.bridge.execute('sketch.inspect', { sketch: id });
    await followCurves(id, (old.wires || []).map((w) => w.id), (now.wires || []).map((w) => w.id));
    return { feature: id };
  }
  if (command === 'canvas.decal') {
    const made = await runFeature(desk.bridge, { command, params });
    if (tm().built[id]?.canvas != null) await desk.bridge.execute('canvas.delete', { canvas: tm().built[id].canvas }).catch(() => {});
    await desk.bridge.execute('timeline.delete', { features: [id] });
    return made;
  }
  const had = tm().parts[id] || [];
  const kinds = JSON.stringify(before.map((s) => [s.command, Boolean(s.draw)]));
  const flat = before.some((s) => s.draw && s.command !== 'sketch.create3d');
  if (had.length !== before.length || flat || (tm().partKinds[id] ?? kinds) !== kinds) {
    const at = ((await desk.bridge.inspect())?.timeline || []).findIndex((t) => t.id === (had[0] ?? id));
    await desk.bridge.execute('timeline.roll_to', { position: at });
    const parts = [];
    let r;
    try {
      await runParts(desk.bridge, before, parts);
      await desk.bridge.execute('timeline.roll_to', { position: 'end' });
      r = await redefine(parts);
    } catch (e) {
      await desk.bridge.execute('timeline.roll_to', { position: 'end' }).catch(() => {});
      if (parts.length) await desk.bridge.execute('timeline.delete', { features: parts.map((p) => p.feature) }).catch(() => {});
      throw e;
    }
    if (had.length) await desk.bridge.execute('timeline.delete', { features: had });
    (tm().partsWas[id] ??= []).push(had);
    tm().parts[id] = parts.map((p) => p.feature);
    tm().partKinds[id] = kinds;
    return r;
  }
  const parts = [];
  for (const [i, s] of before.entries()) {
    if (s.draw) await redraw(had[i], s.draw);
    else await desk.bridge.execute('timeline.redefine', { feature: had[i], command: s.command, params: fillParts(s.params, parts) });
    parts.push(s.draw ? await helperSketch(desk.bridge, had[i]) : { feature: had[i] });
  }
  return redefine(parts);
}

/** Puts a feature of another kind in the place of one, under the same id, so that what comes after still finds its faces. */
async function replaceFeature(id, { command, params }) {
  const line = (await desk.bridge.inspect())?.timeline || [];
  const at = line.findIndex((t) => t.id === id);
  const old = await desk.bridge.execute('timeline.inspect', { feature: id });
  const worked = new Set(line.slice(at + 1).filter((t) => !t.error).map((t) => t.id));
  await desk.bridge.execute('timeline.roll_to', { position: at });
  let made;
  try {
    const { feature } = await desk.bridge.execute(command, params);
    made = await desk.bridge.execute('timeline.inspect', { feature });
    await desk.bridge.execute('timeline.delete', { features: [feature] });
  } finally {
    await desk.bridge.execute('timeline.roll_to', { position: 'end' });
  }
  const names = old.definition?.body_names;
  const def = { ...made.definition, type: made.type, id, name: line[at].name };
  if (names?.length && def.body_names) for (const k of ['body_names', 'requested_body_names']) def[k] = def.body_names.map((n, i) => names[i] ?? n);
  await desk.bridge.execute('timeline.delete', { features: [id] });
  await desk.bridge.execute('timeline.roll_to', { position: at });
  const r = await desk.bridge.execute('timeline.add', { feature: def });
  await desk.bridge.execute('timeline.roll_to', { position: 'end' });
  // What lost its hold on the shape looks for it again where it was picked.
  for (const t of (await desk.bridge.inspect())?.timeline || []) {
    const built = tm().built[t.id];
    if (t.error && worked.has(t.id) && built?.command) await desk.bridge.execute('timeline.redefine', { feature: t.id, command: built.command, params: built.params }).catch(() => {});
  }
  return { ...r, remade: names || [] };
}

/** Draws a sketch in space again. Gives it as it was. */
async function redraw(id, steps) {
  const old = await desk.bridge.execute('sketch.inspect', { sketch: id });
  await desk.bridge.execute('sketch.edit', { sketch: id });
  // Curves taken from the model go with their link; deleting the link by its id alone leaves them.
  if (old.links?.length) await desk.bridge.execute('sketch.remove_link', { links: old.links.map((l) => l.id) });
  const ids = (old.wires || []).filter((w) => !w.link).map((w) => w.id);
  if (ids.length) await desk.bridge.execute('sketch.delete', { entities: ids });
  try {
    await drawSteps(desk.bridge, steps);
  } catch (e) {
    await desk.bridge.execute('sketch.cancel', {}).catch(() => {});
    throw e;
  }
  await desk.bridge.execute('sketch.finish', {});
  return old;
}

/** Lets an engine write its design, with all its shapes unless it is to be `bare`, and with the list of tabs if one is given. */
async function writeShapes(br, file, list = null, bare = false) {
  const t0 = performance.now();
  if (list) await br.run([['document.metadata.set', { key: STUDIOS_METADATA_KEY, value: list }]], { also: LOOK });
  try {
    await br.execute('file.save_as', { path: file, overwrite: true, ...(bare && { cache: false, preview: false }) });
  } finally {
    if (list) await br.run([['edit.undo', {}]], { also: LOOK }).catch(() => desk.twin.drop('the list of tabs stayed in it'));
  }
  if (!bare) desk.saveTook = performance.now() - t0;
}
const holds = (design, list) => !list || JSON.stringify(design.metadata?.[STUDIOS_METADATA_KEY]) === JSON.stringify(list);

/** The preview engine writes the tab at this desk while everybody goes on. Saving the document takes it from there. With `inside` a job of the main engine waits for it. */
async function writeAhead(list = null, { bare = false, inside = false } = {}) {
  const d = thisDesk();
  let is = null;
  let whole = true;
  const now = await (inside ? d.bridge.inspect() : d.bridge.runSerial(() => d.bridge.inspect()));
  if (written(d, false)?.list === JSON.stringify(list) && (bare || !d.ahead.bare)) return;
  await d.twin[inside ? 'wait' : 'use'](
    async () => {
      d.ahead = null;
      await writeShapes(d.copy, d.aheadFile, whole ? null : list, bare);
      d.ahead = is;
    },
    {
      // With the list to put in, a preview that stands cannot be put back.
      aside: holds(now, list),
      first: (design) => {
        noteRev(d.tab, design);
        whole = holds(design, list);
        is = { tab: d.tab, load: d.tab.load, revision: design.revision, facts: factsOf(d.tab), list: JSON.stringify(list), marks: marksOf(d.bridge, design), bare };
      },
    }
  );
}
/** What was written ahead for a desk, if its tab is still the same. With `older` it may lack the last changes. */
const written = (d, older) => (d.ahead && d.ahead.tab === d.tab && d.ahead.load === d.tab.load && (older || d.ahead.revision === d.bridge.revision) ? d.ahead : null);

/** Brings the sync file up to date with the document, from inside a job of the main engine. */
async function syncPreviewFile(br = isDrawing() ? desk.bridge : null, list = null) {
  const d = await desk.bridge.inspect();
  let revKey = `${activeTab().id}:${d.revision};`;
  const noted = br || holds(d, list) ? '' : JSON.stringify(list);
  if (noted ? desk.synced === revKey + noted : desk.synced?.startsWith(revKey)) return;
  revKey += noted;
  if (br) await writeShapes(br, desk.syncFile);
  else await desk.twin.wait(() => writeShapes(desk.copy, desk.syncFile, noted ? list : null));
  desk.synced = revKey;
  rememberFile(desk.syncFile, marksOf(desk.bridge, d));
}

/** For jobs that change the copy in ways undo may not take back. It loads the document again after them. */
const onLoan = (fn) =>
  desk.twin.use(async (d) => {
    try {
      if (d.active_sketch != null) await desk.copy.execute('sketch.finish', {}).catch(() => {});
      return await fn(d);
    } finally {
      desk.twin.drop('it was on loan');
    }
  });

/**
 * Live B-rep preview on the isolated worker: the user's document, undo stack and dirty flag are
 * never touched. `ghost` runs the same shape as its own body, for the translucent tool volume that
 * Add, Remove and Intersect show.
 */
async function computePreview(job, seat) {
  const mine = ++seat.preview;
  const late = () => mine !== seat.preview;
  return desk.twin.use(
    async (d) => {
      if (late()) return { stale: true };
      const answer = await runPreview(job, d, late);
      if (desk.twin.standing) desk.twin.standing.by = seat;
      return answer;
    },
    { keep: true }
  );
}

async function runPreview({ command, params = {}, again = null, always = false, name = null, before = [], or, steps, setup, editing = null, finalPreview = false, ghost = null, iso = 0 }, d, late) {
  const br = desk.copy;
  // A sketch that is open would be finished by the feature, which undo does not take back.
  await desk.twin.shutSketch(d.active_sketch);
  // Others may have changed what stands before it since the dialog was opened.
  const place = editing && d.timeline.findIndex((t) => t.id === editing.id);
  if (place >= 0 && editing) editing = { ...editing, position: place + 1 - (desk.helpersOf.get(Number(editing.id))?.length ?? 0) };
  const whole = editing && (always || finalPreview) && !steps && !before.length;
  const position = editing && !whole ? editing.position - 1 : null;
  const simple = !before.length && !steps && !setup?.length && !or && command !== 'canvas.decal';
  const read = iso ? readShapes : readQuickly;

  let ghostBodies = [];
  if (ghost) {
    try {
      const of = `ghost ${command}`;
      const g = simple ? await desk.twin.show([ghost.command, ghost.params], position, guess(of)) : (await desk.twin.stand(position), await desk.twin.build(() => runFeature(br, { ...ghost, before, setup })));
      const made = new Set(g?.created_bodies || []);
      ghostBodies = (await snapshotBodiesFrom(br, true, readQuickly)).bodies.filter((b) => made.has(b.name));
      noteLikely(of, g);
    } catch {
      ghostBodies = [];
    }
    if (late()) return { stale: true };
  }

  let result;
  if (whole) {
    result = await desk.twin.show(again ? [again.command, again.params] : ['timeline.redefine', { feature: editing.id, command, params }], null, iso ? [] : guess(command));
    result = { ...result, feature: editing.id };
  } else if (simple) {
    result = await desk.twin.show([command, { ...params, ...(name && !editing ? { name } : {}) }], position, iso ? [] : guess(command));
  } else {
    await desk.twin.stand(position);
    result = await desk.twin.build(() => runFeature(br, { command, params, before, or, steps, setup }));
  }
  noteLikely(command, result);
  const { bodies } = await snapshotBodiesFrom(br, true, read);
  let drawn = null;
  let picture = null;
  if (command === 'canvas.decal') {
    const file = await lightFile(br);
    const detail = await br.execute('sketch.inspect', { sketch: result.feature });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    picture = readImages(file, UPLOAD_DIR, (id) => (id === result.feature ? detail : null)).find((i) => i.sketch === result.feature) || null;
  }
  const known = new Set(d.timeline.map((t) => t.id));
  const isoCurves = iso ? await isoCurvesOn(br, bodies, iso, (id) => !known.has(id) || id === editing?.id) : [];
  if (steps) {
    drawn = structuredClone(await br.execute('sketch.inspect', { sketch: result.feature }));
    await addWires(br, [drawn]);
    markDrawn(drawn);
  }
  return {
    ok: true,
    bodies,
    drawn,
    picture,
    iso: isoCurves,
    ghostBodies,
    feature: result?.feature ?? null,
    created: result?.created_bodies || [],
    changed: result?.changed_bodies || [],
    warning: result?.warning || null,
    // Only a preview that is still there can be asked for its faces and edges.
    rough: !iso,
  };
}
const guess = (of) => (desk.likely.get(of) || []).map((body) => ['model.mesh', { body }]);
const noteLikely = (of, r) => desk.likely.set(of, [...(r?.created_bodies || []), ...(r?.changed_bodies || [])]);

/** The parts of the preview that is standing, with their real faces and edges. Taking them over is quick then. */
async function finePreview(seat) {
  const mine = seat.preview;
  const br = desk.copy;
  // Writing the document for the history gets in between now and then.
  for (let tries = 0; tries < 3 && mine === seat.preview; tries++) {
    const start = await desk.twin.use(async () => mine === seat.preview && desk.twin.standing?.by === seat && { of: desk.twin.standing, at: br.revision, ...(await snapshotBodiesFrom(br, true, readShapes, { probe: true })) }, { keep: true, reads: true });
    if (!start) break;
    // It may become part of the document meanwhile.
    const valid = () => mine === seat.preview && br.revision === start.at && (desk.twin.standing === start.of || desk.twin.taken === start.of);
    const job = readInSteps(br, start.open.map((b) => b.name), valid).then((ok) => ok && br.runSerial(async () => valid() && (await snapshotBodiesFrom(br, true)).bodies));
    desk.reading = job;
    const bodies = await job.finally(() => desk.reading === job && (desk.reading = null));
    if (bodies) return mine === seat.preview ? { bodies } : { stale: true };
  }
  return { stale: true };
}

/** Isoparametric curves on the faces made by new features, without the flat ends. */
async function isoCurvesOn(br, bodies, n, isNew) {
  const out = [];
  for (const b of bodies) {
    for (const f of b.shape.faces) {
      const ids = [...String(f.name).matchAll(/F(\d+)/g)].map((m) => Number(m[1]));
      if (/:(start|end)$/.test(f.name) || !ids.length || !isNew(Math.max(...ids))) continue;
      const r = await br.execute('inspect.isocurve', { faces: [f.point ?? f.centroid], count: Math.max(1, Math.min(100, Math.round(n))) }).catch(() => null);
      out.push(...(r?.curves || []).slice(0, 400));
    }
  }
  return out;
}

/** Bodies as they stand just before a feature: what its dialog picks against while editing. */
async function bodiesBefore(position) {
  return desk.twin.use(async () => {
    await desk.twin.stand(position - 1);
    return (await snapshotBodiesFrom(desk.copy, true)).bodies;
  });
}

/** Bodies as they will be once the open sketch is finished and the later features are back. */
async function finalBodies() {
  return onLoan(async () => {
    await desk.copy.execute('timeline.roll_to', { position: 'end' });
    return (await snapshotBodiesFrom(desk.copy, true)).bodies;
  });
}

/** Commands that only read. */
const READS = /^(drawing\.(check|template\.list|(view|dimension|note|gdt\.frame|gdt\.datum)\.inspect|gdt\.choices|symbol\.placed\.inspect|view\.projection_for)|inspect\.(measure|interference)|assembly\.bom|model\.\w+|material\.list|appearance\.(list|library)|assembly\.mass_properties|sketch\.export_dxf|sheet\.export_dxf|file\.export_face_dxf)$/;

const PICTURES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };

/** Font families installed on this computer, asked for once. */
let fontList = null;
const listFonts = () =>
  new Promise((resolve) => {
    const [tool, args] =
      process.platform === 'win32'
        ? ['powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name']]
        : ['fc-list', ['--format', '%{family[0]}\n']];
    execFile(tool, args, { windowsHide: true, maxBuffer: 1 << 24 }, (error, out) => {
      if (error) fontList = null;
      resolve([...new Set(String(out || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)));
    });
  });

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      let asked;
      try {
        asked = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reject(new Error('Invalid JSON body'));
      }
      try {
        checkAsked(asked);
        resolve(asked);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = encode(data, res.browser);
  const packed = res.packed && body.length > 2048;
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'application/json; charset=utf-8' : FRAME,
    'Cache-Control': 'no-store',
    ...(packed && { 'Content-Encoding': 'gzip' }),
  });
  if (!packed) return void res.end(body);
  zlib.gzip(body, { level: 3 }, (_, data) => res.end(data));
}

/** Only the front server may ask here. */
const isFront = (req) => req.headers['x-solidshape-key'] === process.env.SOLIDSHAPE_KEY;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  if (!isFront(req)) return res.writeHead(403).end();
  res.browser = req.headers['x-browser'] || null;
  res.packed = !isNear(req) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');

  try {
    const person = personOf(req);
    const seat = (req.seat = seatOf(res.browser));
    if (person) seat.person = person;
    if (req.method === 'POST') lastAsked = Date.now();
    return await apart(deskOf(seat), () => answer(req, res, url, pathname, person));
  } catch (err) {
    if (process.env.SOLIDSHAPE_DEBUG) console.error(err);
    sendJson(res, err.status || 500, { error: withNamesOfTabs(err?.message || String(err)) });
  }
});
/** Whether a feature takes parts from another tab. */
const takesFrom = (job) => /^@studio:/.test(job?.params?.path ?? '');

/** Does what a window asks, at its desk. */
async function answer(req, res, url, pathname, person) {
  const { seat } = req;
  {
    if (person && CHANGING.test(pathname)) desk.doers.set(person.id, person.name);
    if (CHANGING.test(pathname)) {
      const t0 = performance.now();
      res.on('finish', () => {
        took.push(Math.round(performance.now() - t0));
        if (took.length > 20) took.shift();
      });
    }
    if (desk.old && req.method === 'POST' && CHANGING.test(pathname)) return sendJson(res, 423, { error: 'This is an older state of the document. Restore it to change it.' });

    await opened;
    if (pathname === '/api/state' && req.method === 'GET') {
      const state = await desk.bridge.runSerial(() => collectFullState());
      return sendJson(res, 200, state);
    }

    // A browser that missed something asks for it by number.
    if (pathname === '/api/shapes' && req.method === 'POST') {
      const { ids } = await readJsonBody(req);
      res.browser = null;
      return sendJson(res, 200, { bodies: shapesBy(ids || [], desks.flatMap((d) => d.slots.all())).map((shape) => ({ shape })) });
    }

    if (pathname === '/api/commands' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const result = await desk.bridge.runSerial(() => desk.bridge.listCommands(q));
      return sendJson(res, 200, { commands: result });
    }

    if (pathname === '/api/preview' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body?.command) return sendJson(res, 400, { error: 'Missing preview command' });
      try {
        const preview = await computePreview(takesFrom(body) ? await withDocument(() => at(thisDesk(), () => withStudio(body))) : body.command === 'joint.create' ? await withStudio(body) : body, seat);
        return sendJson(res, 200, preview);
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: withNamesOfTabs(err?.message || String(err)), bodies: null });
      }
    }

    if (pathname === '/api/preview/fine' && req.method === 'POST') return sendJson(res, 200, await finePreview(seat));

    if (pathname === '/api/final' && req.method === 'POST') {
      return sendJson(res, 200, { bodies: await finalBodies() });
    }

    if (pathname === '/api/feature/inspect' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const data = await desk.bridge.runSerial(async () => {
        const info = await desk.bridge.execute('timeline.inspect', { feature: body.feature });
        const d = await desk.bridge.inspect();
        const idx = (d?.timeline || []).findIndex((t) => t.id === info?.id);
        // Parts taken from another studio may have been renamed there.
        const pick = activeTab().picks?.[links.pickOf(tm().built[info?.id]?.params?.path ?? '')];
        const ui = tm().featureUi[info?.id];
        if (pick?.parts && ui?.values) {
          for (const k of Object.keys(ui.values)) if (k.startsWith('part:')) delete ui.values[k];
          for (const n of pick.parts) ui.values[`part:${n}`] = true;
        }
        return { info, position: idx >= 0 ? idx + 1 : null, featurePos: idx >= 0 ? idx + 1 : null, ui: tm().featureUi[info?.id] || null, sig: tm().sig[info?.id] || null };
      });
      // A feature that starts from a face owns a helper sketch right before it: roll back past that too.
      if (data.position != null) data.position -= faceSketches(data.info?.definition).length;
      data.position -= tm().parts[data.info?.id]?.length || 0;
      data.baseBodies = data.position != null ? await bodiesBefore(data.position) : [];
      return sendJson(res, 200, data);
    }

    if (pathname === '/api/feature/commit' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return change(req, res, async () => {
        const body = await withStudio(asked);
        const d = await desk.bridge.inspect();
        if (d?.active_sketch != null) await desk.bridge.execute('sketch.finish', {});
        let result;
        let id;
        if (body.editing != null) edited(body.editing);
        const before = await desk.bridge.inspect();
        const depth = depthOf(before);
        if (body.editing != null) {
          result = await changeFeature(body.editing, body);
          id = body.editing;
          if (result?.canvas != null) {
            delete tm().featureUi[id];
            delete tm().built[id];
            id = result.feature;
          }
          const same = result.joint == null && (await desk.bridge.inspect()).timeline.some((t) => t.id === id && t.name === body.name);
          if (body.name && !same) await (result.joint != null ? desk.bridge.execute('joint.edit', { joint: id, name: body.name }) : desk.bridge.execute('timeline.rename', { feature: id, name: body.name })).catch(() => {});
        } else {
          result = await runFeature(desk.bridge, body, body.name);
          desk.built = true;
          id = result?.feature ?? result?.joint;
          if (result?.joint != null) desk.told.add(`Insert joint : ${body.name}`);
          if (result.parts?.length) {
            tm().parts[id] = result.parts;
            tm().partKinds[id] = JSON.stringify(body.before.map((s) => [s.command, Boolean(s.draw)]));
          }
        }
        if (id != null) tm().built[id] = body.steps ? { steps: body.steps } : { command: body.command, params: result?.filled ?? (body.params || {}), ...(result?.canvas != null ? { canvas: result.canvas } : {}), ...(result?.component != null ? { component: result.component } : {}) };
        if (body.source) (activeTab().from ??= {})[body.source] = stateOf(tabOf(body.source));
        if (body.command === 'canvas.decal') {
          tm().pictures = true;
          fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
        if (id != null && body.ui) tm().featureUi[id] = body.ui;
        if (id != null && body.sig) tm().sig[id] = body.sig;
        for (const sid of (body.consumes || []).map(Number)) {
          if (tm().hiddenSketches.has(sid)) continue;
          tm().hiddenSketches.add(sid);
          if (id != null) (tm().hid[id] ??= []).push(sid);
        }
        const had = (before?.bodies || []).map((b) => b.name);
        if (id != null && !body.source && activeTab().type !== 'assembly') await nameParts(id, had, result?.remade);
        // A new part may get the name of one that was hidden or coloured and is gone.
        if (body.editing == null) for (const { name } of (await desk.bridge.inspect())?.bodies || []) if (!had.includes(name)) forgetLook(name);
        const state = await collectFullState();
        noteGesture('feature', body.gesture || `feature-${Date.now()}`, depth, state.doc.undo);
        return { result: { ...result, feature: id }, state };
      }, { whole: takesFrom(asked) });
    }

    if (pathname === '/api/feature/edit' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return change(req, res, async () => {
        const result = await desk.bridge.execute('timeline.edit', {
          feature: body.feature,
          set: body.set || {},
        }, { also: lookAfter('feature') });
        const state = await collectFullState();
        return { result, state };
      });
    }

    if (pathname === '/api/parameters' && req.method === 'GET') {
      const result = await desk.bridge.runSerial(() => desk.bridge.execute('parameters.list', {}));
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/parameters' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return change(req, res, async () => {
        const studio = body.studio && (metaState.tabs.find((t) => t.key === body.studio)?.name ?? 'Variable Studio');
        desk.told.add(studio ? `${body.action === 'insert' ? 'Insert' : 'Remove'} : ${studio}` : `Edit : Variable #${body.new_name || body.name}`);
        let result;
        const depth = depthOf(await desk.bridge.inspect());
        if (body.action === 'add') {
          result = await desk.bridge.execute('parameters.add', {
            name: body.name,
            expression: body.expression,
            comment: body.comment || '',
          });
        } else if (body.action === 'change') {
          result = await desk.bridge.execute('parameters.change', {
            name: body.name,
            ...(body.expression != null ? { expression: body.expression } : {}),
            ...(body.new_name ? { new_name: body.new_name } : {}),
            ...(body.comment != null ? { comment: body.comment } : {}),
          });
          const v = body.new_name && activeTab().vars?.find((x) => x.name === body.name);
          if (v) Object.assign(v, { name: body.new_name, was: [...(v.was || []), body.name] });
        } else if (body.action === 'delete') {
          result = await desk.bridge.execute('parameters.delete', { name: body.name });
        } else if (body.action === 'insert') {
          const from = metaState.tabs.find((t) => t.key === body.studio && t.type === 'variable-studio');
          if (!from) throw new Error('This Variable Studio was deleted.');
          const own = new Set((await desk.bridge.execute('parameters.list', { filter: 'user' })).parameters.map((p) => p.name));
          const clash = (from.vars || []).filter((v) => own.has(v.name)).map((v) => `#${v.name}`);
          if (clash.length) throw new Error(`${from.name} cannot be inserted: this studio has its own ${clash.join(', ')}.`);
          tm().uses[from.key] = (from.vars || []).map((v) => v.name);
          (activeTab().from ??= {})[from.key] = stateOf(from);
          if (from.vars?.length) result = await desk.bridge.execute('parameters.import', { text: JSON.stringify(from.vars) });
          touchDocument();
        } else if (body.action === 'detach') {
          await dropVariables(tm().uses[body.studio] || []);
          delete tm().uses[body.studio];
          delete activeTab().from?.[body.studio];
          touchDocument();
        } else {
          throw new Error(`Unknown parameter action: ${body.action}`);
        }
        if (body.expression != null) await matchConfig('parameters.change');
        const state = await collectFullState();
        if (state.doc.undo > depth + 1) noteGesture('parameters', `config-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      });
    }

    if (pathname.startsWith('/api/image/') && req.method === 'GET') {
      const file = path.join(UPLOAD_DIR, path.basename(decodeURIComponent(pathname)));
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'No such picture' });
      res.writeHead(200, { 'Content-Type': PICTURES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'max-age=31536000, immutable' });
      return fs.createReadStream(file).pipe(res);
    }

    if (pathname === '/api/upload' && req.method === 'POST') {
      const ext = path.extname(url.searchParams.get('name') || '').toLowerCase();
      if (!PICTURES[ext] && ext !== '.dxf' && !SHAPES.test(ext)) return sendJson(res, 400, { error: `Files of the kind "${ext || 'unknown'}" cannot be inserted.` });
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 64 << 20) return sendJson(res, 413, { error: 'The file is larger than 64 MB.' });
        chunks.push(c);
      }
      const data = Buffer.concat(chunks);
      const file = path.join(UPLOAD_DIR, crypto.createHash('sha256').update(data).digest('hex') + ext);
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      fs.writeFileSync(file, data);
      return sendJson(res, 200, { path: file });
    }

    if (pathname === '/api/fonts' && req.method === 'GET') {
      fontList ??= listFonts();
      return sendJson(res, 200, { fonts: await fontList });
    }

    if (pathname === '/api/execute' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { command } = body || {};
      // `$held` marks geometry that only holds a constraint to something outside the sketch: it stays invisible.
      // `$dropped` marks copies of a pattern that were deleted while others stay.
      const { $held: isHeld, $dropped: isDropped, ...params } = body?.params || {};
      if (!command || typeof command !== 'string') {
        return sendJson(res, 400, { error: 'Missing command id' });
      }
      const way = { 'edit.undo': -1, 'edit.redo': 1 }[command];
      // Where the engine knows no further the tab is loaded as it was, with what it takes from others.
      const design = way && (await desk.bridge.runSerial(() => desk.bridge.inspect()));
      return change(req, res, async () => {
        const depth = tm().undoDepth;
        if (way && tm().adopted.at(-1)?.[0] !== depth) {
          const design = await desk.bridge.inspect();
          if (!design?.[way < 0 ? 'undo' : 'redo']) {
            if (!canTravel(way, design) || !hasDocument() || !(await travel(way))) throw new Error(`Nothing to ${way < 0 ? 'undo' : 'redo'}.`);
            tellOf(command, params);
            return { result: {}, state: await collectFullState() };
          }
        }
        tellOf(command, params);
        if (command === 'material.assign') {
          await bringMaterial(params.material, personOf(req));
          body.gesture ||= `material-${Date.now()}`;
        }
        const adopted = command === 'edit.undo' && tm().adopted.at(-1)?.[0] === depth ? tm().adopted.pop() : null;
        if (adopted) {
          const [, sid, ids] = adopted;
          tm().used[sid] = (tm().used[sid] || []).filter((id) => !ids.includes(id));
          return { result: {}, state: await collectFullState() };
        }
        // Parts of a feature come and go with it.
        if (/^timeline\.(delete|suppress|group|move_many)$/.test(command)) {
          if (params.feature != null) params.features = [params.feature];
          delete params.feature;
          if (params.features) params.features = withHelpers(params.features);
          // A feature goes after the one before it, whose hidden steps come first; so nothing gets between them.
          if (command === 'timeline.move_many' && params.after === null) {
            delete params.after;
            params.position = 0;
          }
        }
        const renaming =
          command === 'body.rename'
            ? { kind: 'body', from: params.body, to: params.name }
            : command === 'timeline.rename'
            ? { kind: 'feature', id: params.feature, from: (await desk.bridge.inspect())?.timeline?.find((t) => t.id === params.feature)?.name, to: params.name }
            : null;
        const steps = /^edit\.(undo|redo)$/.test(command) ? new Set((await desk.bridge.inspect())?.timeline?.map((t) => t.id)) : null;
        const was = activeTab().type === 'assembly' && !steps ? (await placements(desk.bridge)).list : null;
        const run = tm().gestures.find(([from, to]) => (command === 'edit.undo' ? to === depth : command === 'edit.redo' && from === depth));
        const first = command === 'sketch.redefine' && desk.sketch != null ? await keepOutline(desk.sketch) : [];
        if (first.length) body.gesture ||= `plane-${Date.now()}`;
        // Someone else changed the model meanwhile, so the engine only knows the sketch as it was then.
        const cut = command === 'sketch.cancel' && desk.interrupted ? { fresh: desk.fresh === desk.sketch, id: desk.sketch } : null;
        const result = await desk.bridge.run([...first, ...Array(run ? run[1] - run[0] : 1).fill([command, params])], { also: lookAfter(command) });
        if (/^sketch\.create(3d)?$/.test(command)) desk.fresh = result?.sketch ?? null;
        else if (/^sketch\.(edit|open)$/.test(command)) desk.fresh = null;
        if (cut?.fresh) {
          body.gesture ||= `cancel-${Date.now()}`;
          await desk.bridge.execute('timeline.delete', { features: [cut.id] }).catch(() => {});
        } else if (cut) tell({ type: 'notice', text: 'Someone else changed the model while the sketch was open. Changes from before that were kept.' }, [seat]);
        if (renaming) {
          tm().renames = tm().renames.filter((r) => r.on);
          tm().renames.push({ ...renaming, depth: depthOf(await desk.bridge.inspect()), on: true });
          carryName(renaming);
        }
        if (was) await followInstances(was);
        if (steps) {
          // Sketches a feature used up show again when it goes, and hide when it comes back.
          const design = await desk.bridge.inspect();
          syncRenames(depthOf(design));
          const now = new Set(design?.timeline?.map((t) => t.id));
          for (const [id, used] of Object.entries(tm().hid))
            if (steps.has(Number(id)) !== now.has(Number(id))) for (const sid of used) tm().hiddenSketches[now.has(Number(id)) ? 'add' : 'delete'](sid);
        }
        if (body.ui) {
          const id = result?.feature ?? result?.sketch;
          if (typeof id === 'number') tm().featureUi[id] = body.ui;
        }
        if (/^canvas\.(insert|decal)$/.test(command)) {
          tm().pictures = true;
          fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
        const open = desk.sketch;
        if (open != null) {
          notePattern(command, params, result, open);
          const made = [...(result?.created?.curves || []), ...(result?.created?.points || []), ...(result?.created?.dimensions || [])];
          // Undoing gives ids free again.
          if (tm().helpers[open]) tm().helpers[open] = tm().helpers[open].filter((id) => !made.includes(id));
          if (isDropped) ((tm().dropped ||= {})[open] ||= []).push(...params.curves, ...params.points);
          if (isHeld) (tm().helpers[open] ||= []).push(...made);
          else if (result?.links) (tm().used[open] ||= []).push(...(result.created?.curves || []), ...(result.created?.points || []));
        }
        // Ids of undone sizes are given out again; where the old one's text was says nothing about the new one.
        const texts = body.gesture && tm().dimText[open];
        if (texts) for (const id of [...(result?.created?.dimensions || []), ...(params.pattern || !result?.pattern ? [] : [result.pattern, `${result.pattern}:2`])]) delete texts[id];
        if (command === 'timeline.suppress' || (command === 'config.row' && params.values)) {
          body.gesture ||= `config-${Date.now()}`;
          await matchConfig(command, params);
        }
        const state = await collectFullState();
        noteGesture(command, body.gesture, depth, state.doc.undo);
        if (command === 'sketch.rectangle.center' && state.activeSketchDetail) {
          const slanted = (c) => c.start_at && c.end_at && Math.abs(c.start_at[0] - c.end_at[0]) > 1e-9 && Math.abs(c.start_at[1] - c.end_at[1]) > 1e-9;
          const made = new Set(result?.created?.curves || []);
          const diagonals = state.activeSketchDetail.curves.filter((c) => made.has(c.id) && slanted(c)).map((c) => c.id);
          (tm().helpers[state.activeSketch] ||= []).push(...diagonals);
          markHelpers(state.activeSketchDetail, state.activeSketch);
        }
        // The axes that hold an ellipse and the second circle that holds a polygon are never shown.
        const props =
          command === 'sketch.ellipse'
            ? (result?.created?.curves || []).filter((id) => !(result.curves || []).includes(id))
            : command === 'sketch.polygon.circumscribed'
            ? (result?.created?.curves || []).filter((id) => ![...(result.curves || []), result.support_circle].includes(id))
            : // Cutting a corner of a polygon keeps the whole sides as construction lines beside the cut ones.
            command === 'sketch.fillet' || command === 'sketch.chamfer.two_distance'
            ? (result?.created?.curves || []).filter((id) => !result.curves?.includes(id) && state.activeSketchDetail?.curves?.some((c) => c.id === id && c.type === 'line' && c.construction))
            : [];
        if (props.length && state.activeSketchDetail) {
          (tm().helpers[state.activeSketch] ||= []).push(...props);
          markHelpers(state.activeSketchDetail, state.activeSketch);
        }
        // The engine does not keep where a dimension's text was put.
        const dim = command === 'sketch.dimension' && params.text_at ? result?.created?.dimensions?.[0] : null;
        if (dim && state.activeSketchDetail) {
          (tm().dimText[state.activeSketch] ||= {})[dim] = params.text_at;
          state.activeSketchDetail.dimText = tm().dimText[state.activeSketch];
        }
        if (way) tell({ type: 'notice', text: `${callOf(seat)} used ${way < 0 ? 'Undo' : 'Redo'}.` }, present(thisDesk()).filter((s) => s.person?.id !== seat.person?.id));
        return { result, state };
      }, { command, whole: Boolean(way && canTravel(way, design)) });
    }

    /** Puts a studio of the document, or another instance of one that is there, into the open assembly. */
    if (pathname === '/api/assembly/insert' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return change(req, res, async () => {
        const depth = depthOf(await desk.bridge.inspect());
        let result;
        if (asked.occurrence != null) {
          result = await desk.bridge.execute('occurrence.copy', { occurrence: asked.occurrence });
          desk.told.add('Duplicate instance');
        } else {
          const { params, source } = await withStudio({ params: { path: `@studio:${asked.studio}`, reuse: true, parts: asked.parts ?? null, ...(asked.configuration != null ? { configuration: asked.configuration } : {}) } });
          const from = tabOf(source);
          const config = from.configs?.find((c) => c.id === asked.configuration)?.name;
          const called = asked.parts?.length === 1 ? asked.parts[0] : from.name;
          result = await desk.bridge.execute('component.insert_design', { ...params, name: config ? `${called} ${config}` : called });
          tm().sources[result.component] = source;
          (activeTab().from ??= {})[source] = stateOf(from);
          desk.told.add(`Insert : ${called}`);
        }
        // The first one is what the others are placed against.
        if ((await placements(desk.bridge)).instances.length === 1) await desk.bridge.execute('occurrence.ground', { occurrence: result.occurrence, grounded: true });
        else await setAside(result.occurrence);
        const state = await collectFullState();
        noteGesture('insert', `insert-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      }, { whole: asked.occurrence == null });
    }

    if (pathname === '/api/tabs/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const type = body.type || 'part-studio';
      return moving(req, res, async () => {
        const taken = new Set(metaState.tabs.map((t) => t.name));
        let count = metaState.tabs.filter((t) => t.type === type).length + 1;
        while (taken.has(`${TAB_NAMES[type]} ${count}`)) count++;
        const tab = makeTab({ name: body.name || `${TAB_NAMES[type]} ${count}`, type });
        // An assembly starts with nothing but its origin.
        if (type === 'assembly') tab.meta.hiddenPlanes = new Set(['Top', 'Front', 'Right']);
        // Onshape puts the new tab right after the one you were on.
        return addTab(seat, tab, activeTab(), async () => void desk.told.add(`Insert new tab : ${tab.name}`));
      });
    }

    /** The parts of a studio that was not open yet. */
    if (pathname === '/api/tabs/parts' && req.method === 'POST') {
      const { key } = await readJsonBody(req);
      const state = await desk.bridge.runSerial(async () => {
        const tab = tabOf(key);
        if (tab && tab.type === 'part-studio' && !tab.parts) {
          if (tab.filePath && fs.existsSync(tab.filePath))
            await desk.twin.wait(async () => {
              try {
                await desk.copy.execute('doc.open', { path: tab.filePath });
                const names = ((await desk.copy.inspect()).bodies || []).map((b) => b.name);
                tab.parts = names.length ? [...(await countAndSize(desk.copy, names))].filter(([, m]) => m.volume_mm3).map(([n]) => n) : [];
              } finally {
                desk.twin.drop('it held another studio');
              }
            });
          else tab.parts = [];
        }
        return collectFullState();
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    /** A new tab with a drawing of { source: key, parts, configuration }; with `dimensions`, those of the model are in it. */
    if (pathname === '/api/drawing/create' && req.method === 'POST') {
      const { source: key, configuration, parts, template, projection, views, dimensions } = await readJsonBody(req);
      return moving(req, res, async () => {
        const source = tabOf(key);
        if (!source) throw new Error('There is nothing to draw.');
        const names = new Set(metaState.tabs.map((t) => t.name));
        const title = parts?.length === 1 ? parts[0] : source.name;
        let name = `${title} drawing`;
        for (let i = 2; names.has(name); i++) name = `${title} drawing ${i}`;
        // Dimensions of the model can be shown only where the design itself is drawn, not a component made from it.
        const alone = source.type === 'part-studio';
        const { tab, file } = await at(thisDesk(), async () => {
          await saveActiveTabSnapshot();
          await freshen(source);
          const tab = makeTab({ name, type: 'drawing', from: { [key]: stateOf(source) } });
          const { file, pick } = alone ? await bringFor(tab, { key, parts, configuration }) : { file: links.bring(source) };
          if (alone) {
            tab.meta.drawn = { key, pick };
            await writeWithDrawings(file, null, tabSnapshotPath(tab.id), { ui: packTabMeta(tab.meta) });
            tab.filePath = tabSnapshotPath(tab.id);
          }
          return { tab, file };
        });
        return addTab(seat, tab, source, async () => {
          if (!alone) {
            const { component } = await desk.bridge.execute('component.insert_design', { path: file, name: source.name, structure: true, ...(configuration != null ? { configuration } : {}) });
            tab.meta.sources[component] = key;
          }
          const made = await desk.bridge.execute('drawing.create', { name, template, projection, standard_views: Boolean(views) });
          // The engine would print the names of the files it works with; what a drawing is filed under is for the user to say.
          const has = new Set((made.sheets[0].title_block_cells || []).map((c) => c.name));
          const texts = Object.entries({ title, reference: '' }).filter(([k]) => has.has(k));
          if (texts.length) await desk.bridge.execute('drawing.sheet.set', { sheet: made.sheets[0].id, title_block_overrides: Object.fromEntries(texts) });
          if (source.type === 'assembly' && !made.sheets[0].tables.length) await desk.bridge.execute('drawing.table.add', { sheet: made.sheets[0].id, kind: 'parts_list' });
          if (alone && dimensions) await modelDimensions(desk.bridge, { sheet: made.sheets[0].id });
          // Undo starts with the drawing as it is now.
          await saveActiveTabSnapshot();
          await loadTab(tab);
          desk.told.add(`Insert new tab : ${name}`);
        });
      });
    }

    /** Brings the dimensions of the model into the views of a sheet, or into one of them. */
    if (pathname === '/api/drawing/model' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return change(req, res, async () => {
        const depth = depthOf(await desk.bridge.inspect());
        const result = await modelDimensions(desk.bridge, asked);
        if (result.added.length) desk.told.add('Insert model dimensions');
        const state = await collectFullState();
        noteGesture('model', `model-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      });
    }

    /** Turns to another sheet. */
    if (pathname === '/api/drawing/sheet' && req.method === 'POST') {
      const { sheet } = await readJsonBody(req);
      const state = await desk.bridge.runSerial(() => {
        tm().sheet = sheet;
        return collectFullState();
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }
    if (pathname === '/api/drawing/measure' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return sendJson(res, 200, await desk.bridge.runSerial(() => measure(desk.bridge, asked)));
    }
    if (pathname === '/api/drawing/line' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return sendJson(res, 200, { line: await desk.bridge.runSerial(() => (asked.hold ? holdAt : pickLine)(desk.bridge, asked)) });
    }
    if (pathname === '/api/drawing/export' && req.method === 'POST') {
      const { name, format, sheet, dpi } = await readJsonBody(req);
      const file = path.join(EXPORT_DIR, crypto.randomUUID(), `${fileName(String(name))}.${format}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await desk.bridge.runSerial(() => desk.bridge.call('drawing.export', { format, path: file, ...(format === 'dxf' ? {} : { stamp: false }), ...(sheet ? { sheet } : {}), ...(format === 'png' ? { dpi } : {}) }));
      return sendJson(res, 200, { path: file, name: path.basename(file) });
    }

    if (pathname === '/api/tabs/import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return moving(req, res, () => {
        const tab = makeTab({ name: String(body.name || 'Import').slice(0, 60) });
        return addTab(seat, tab, activeTab(), async () => {
          await insertShape(body.path, body.file);
          tab.known = known(await desk.bridge.inspect());
          desk.told.add(`Import : ${body.file || tab.name}`);
        });
      });
    }

    if (pathname === '/api/tabs/duplicate' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return moving(req, res, async () => {
        const from = metaState.tabs.find((t) => t.id === body.id);
        if (!from) throw new Error('This tab was deleted.');
        const live = deskWith(from);
        if (live) await at(live, saveActiveTabSnapshot);
        const names = new Set(metaState.tabs.map((t) => t.name));
        let name = `Copy of ${from.name}`;
        for (let i = 2; names.has(name); i++) name = `Copy of ${from.name} (${i})`;
        const tab = makeTab({ name, type: from.type, vars: from.vars, from: from.from && { ...from.from }, rev: from.rev, picks: from.picks && structuredClone(from.picks) });
        if (from.filePath && fs.existsSync(from.filePath)) {
          tab.filePath = tabSnapshotPath(tab.id);
          fs.copyFileSync(from.filePath, tab.filePath);
          tab.metaPending = true;
        }
        return addTab(seat, tab, from, async () => void desk.told.add(`Insert new tab : ${name}`));
      });
    }

    if (pathname === '/api/tabs/switch' && req.method === 'POST') {
      const { id } = await readJsonBody(req);
      return moving(req, res, async () => {
        const target = tabsHere().find((t) => t.id === id);
        if (!target) throw new Error('This tab was deleted.');
        if (target === activeTab() && seat.desk === thisDesk()) return thisDesk();
        const d = await goTo(seat, target, { old: desk.old });
        // It may have been open at a desk where nobody was.
        void bringOthers();
        return d;
      });
    }

    if (pathname === '/api/tabs/rename' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const tab = metaState.tabs.find((t) => t.id === body.id);
      if (tab && body.name?.trim()) {
        const next = body.name.trim().slice(0, 60);
        desk.told.add(`Rename tab : ${tab.name} to ${next}`);
        tab.name = next;
        touchDocument();
      }
      const state = await desk.bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/tabs/close' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return moving(req, res, () => removeTab(seat, body.id));
    }

    // A tab that was changed on two hosts is there twice: one of them is kept, or both are.
    if (pathname === '/api/tabs/keep' && req.method === 'POST') {
      const { id, both = false } = await readJsonBody(req);
      return moving(req, res, async () => {
        const tab = metaState.tabs.find((t) => t.id === id);
        if (!tab) throw new Error('This tab was deleted.');
        const other = metaState.tabs.find((t) => t.key === tab.twin?.of);
        const { twin } = tab;
        tab.twin = undefined;
        if (other) other.twin = undefined;
        let d = deskOf(seat);
        if (other && !both) {
          const { key, name } = other;
          await goTo(seat, tab);
          d = await removeTab(seat, other.id);
          // What takes parts from the first one takes them from this one now.
          if (twin.copy) Object.assign(tab, { key, name, rev: crypto.randomUUID().slice(0, 12) });
          d.told.clear();
          d.told.add(`Keep version : ${tab.name}`);
          void bringOthers();
        } else {
          d.told.add('Keep both versions');
          d.tab.unsaved = true;
        }
        await refreshAll(d);
        return d;
      });
    }

    // Colours parts: { bodies, color, opacity }; without a colour they look like new ones again.
    if (pathname === '/api/appearance' && req.method === 'POST') {
      const { bodies = [], color = null, opacity = 1, gesture } = await readJsonBody(req);
      if (color != null && !/^#[0-9a-f]{6}$/i.test(color)) return sendJson(res, 400, { error: 'Not a color.' });
      const state = await desk.bridge.runSerial(async () => {
        const depth = tm().undoDepth;
        tellOf('appearance.assign');
        const clear = Math.max(0.05, Math.min(1, Number(opacity) || 1));
        const now = await appearancesIn(desk.bridge);
        for (const n of bodies) for (const old of [tm().bodyColors, tm().bodyOpacity]) delete old[n];
        // An instance in an assembly can look different from its part, which the design has no place for.
        if (activeTab().type === 'assembly') {
          if (color) for (const n of bodies) [tm().bodyColors[n], tm().bodyOpacity[n]] = [color, clear];
          touchDocument();
        } else if (color || bodies.some((n) => now.has(n))) {
          const list = (await desk.bridge.execute('appearance.list')).bodies || {};
          // How it shines stays the way it is.
          const groups = Map.groupBy(bodies, (n) => (clear === 1 && list[n]?.pbr ? JSON.stringify(list[n].pbr) : ''));
          const steps = [...groups].map(([pbr, names]) => ['appearance.assign', { bodies: names, ...(color && { color, opacity: clear, ...(pbr && { pbr: JSON.parse(pbr) }) }) }]);
          await desk.bridge.run(steps, { also: lookAfter('appearance.assign'), all: true });
        }
        const state = await collectFullState();
        noteGesture('appearance.assign', gesture ?? `look-${Date.now()}`, depth, state.doc.undo);
        return state;
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/meta' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.displayName && desk.old) return sendJson(res, 423, { error: 'Go back to the current state to rename the document.' });
      if (body.composite && desk.old) return sendJson(res, 423, { error: 'Go back to the current state to change composite parts.' });
      if (body.displayName) {
        renameDocument(String(body.displayName).trim());
        report({});
      }
      if (body.toggleHideBody) {
        const name = String(body.toggleHideBody);
        if (tm().hiddenBodies.has(name)) tm().hiddenBodies.delete(name);
        else tm().hiddenBodies.add(name);
      }
      if (body.toggleHideSketch != null) {
        const sid = Number(body.toggleHideSketch);
        if (tm().hiddenSketches.has(sid)) tm().hiddenSketches.delete(sid);
        else tm().hiddenSketches.add(sid);
      }
      if (body.toggleHidePlane != null) {
        const pname = String(body.toggleHidePlane);
        if (tm().hiddenPlanes.has(pname)) tm().hiddenPlanes.delete(pname);
        else tm().hiddenPlanes.add(pname);
      }
      // Several at once: { bodies, sketches, planes: names or ids, visible }.
      if (body.show) {
        const change = body.show.visible ? 'delete' : 'add';
        for (const n of body.show.bodies || []) tm().hiddenBodies[change](String(n));
        for (const n of body.show.sketches || []) tm().hiddenSketches[change](Number(n));
        for (const n of body.show.planes || []) tm().hiddenPlanes[change](String(n));
      }
      if (body.dimText?.sketch != null && body.dimText?.id) {
        const sid = body.dimText.sketch;
        (tm().dimText[sid] ||= {})[body.dimText.id] = body.dimText.at;
      }
      if (body.adopt?.sketch != null && Array.isArray(body.adopt.ids)) {
        const { sketch, ids } = body.adopt;
        (tm().used[sketch] ||= []).push(...ids);
        tm().adopted.push([tm().undoDepth, sketch, ids]);
      }
      if ('isolated' in body) tm().isolated = body.isolated?.length ? body.isolated.map(String) : null;
      if (body.setProps?.props) {
        tm().props[String(body.setProps.name ?? '')] = body.setProps.props;
        desk.told.add(`Edit properties : ${body.setProps.name || activeTab().name}`);
      }
      // { id, name, closed, bodies }: without an id a new one, without parts it is dissolved.
      if (body.composite) {
        const { id, ...now } = body.composite;
        const list = tm().composites;
        const old = list.find((c) => c.id === id);
        if (!old) {
          list.push({ id: list.reduce((n, c) => Math.max(n, c.id), 0) + 1, closed: true, ...now });
          desk.told.add(`Insert : ${now.name}`);
        } else if (now.bodies && !now.bodies.length) {
          tm().composites = list.filter((c) => c !== old);
          desk.told.add(`Dissolve : ${old.name}`);
        } else {
          desk.told.add(now.name && now.name !== old.name ? `Rename : ${old.name} to ${now.name}` : `Edit : ${old.name}`);
          Object.assign(old, now);
        }
      }
      if (Object.keys(body).some((k) => k !== 'displayName')) touchDocument();
      const state = await desk.bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    // What was not written yet is written now.
    if (pathname === '/api/file/save' && req.method === 'POST') {
      await saveFileNow();
      return sendJson(res, 200, { ok: true });
    }

    // Something else wrote the file: `keep` writes over it, otherwise it is read again.
    if (pathname === '/api/file/outside' && req.method === 'POST') {
      const { keep } = await readJsonBody(req);
      return moving(req, res, async () => {
        const main = lead();
        if (metaState.outside && keep) await at(main, () => saveDocument(metaState.currentFilePath));
        else if (metaState.outside) {
          // The history keeps what was here.
          await settle();
          await at(main, async () => {
            await openDocument(metaState.currentFilePath);
            desk.sketch = null;
            desk.told.add('Open the file again');
          });
          await follow(main);
        }
        tellCommon(true);
        return deskOf(seat);
      });
    }

    // Runs on the preview worker, so the document can be worked on meanwhile. With `folder` the file stays there.
    if (pathname === '/api/file/export' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const [home, ...others] = body.folder ? (people.get(person?.id)?.folders ?? []) : [];
      const folder = body.folder && path.resolve(home ?? '', String(body.folder));
      if (folder && (!home || !within(folder, [home, ...others]))) return sendJson(res, 403, { error: 'This folder is not available on the host. Add it to the host’s folders first.' });
      const meta = tm();
      const looks = Object.fromEntries(
        Object.keys({ ...meta.bodyColors, ...meta.bodyOpacity }).map((n) => [n, { color: meta.bodyColors[n] ?? '#8cb8d4', opacity: meta.bodyOpacity[n] ?? 1 }])
      );
      let file = await onLoan(() => exportModel(desk.copy, EXPORT_DIR, { ...body, looks }));
      if (folder) {
        fs.mkdirSync(folder, { recursive: true });
        const target = path.join(folder, path.basename(file));
        if (fs.existsSync(target) && !body.overwrite) return sendJson(res, 409, { error: `${path.basename(target)} already exists in ${folder}.`, exists: true });
        fs.copyFileSync(file, target);
        fs.rmSync(path.dirname(file), { recursive: true, force: true });
        file = target;
      }
      return sendJson(res, 200, { path: file, name: path.basename(file) });
    }

    if (pathname === '/api/file/download' && req.method === 'GET') {
      const target = url.searchParams.get('path');
      if (!target || !fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found' });
      const resolved = path.resolve(target);
      if (!within(resolved, [EXPORT_DIR])) return sendJson(res, 403, { error: 'This file is not available.' });
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(resolved))}`,
      });
      // An export is made for one download.
      res.on('finish', () => fs.rm(path.dirname(resolved), { recursive: true, force: true }, () => {}));
      return fs.createReadStream(resolved).pipe(res);
    }

    if (pathname === '/api/history' && req.method === 'GET') {
      return sendJson(res, 200, {
        entries: history.entries.map(({ id, t, what, by, version }) => ({ id, t, what, by, version })),
      });
    }

    // Gives a state of the document a name: the one now, or an older one.
    if (pathname === '/api/history/version' && req.method === 'POST') {
      const body = await readJsonBody(req);
      for (const d of working()) await apart(d, keepNow);
      const entry = await history.then(async () => {
        if (body.id == null && !history.now) throw new Error('There is nothing in this document yet.');
        // A state has one name; the same state again gets a line of its own.
        let id = body.id ?? history.entries.at(-1)?.id;
        const last = history.entries.at(-1);
        if (body.id == null && (!last || last.version || JSON.stringify(last.studios) !== JSON.stringify(history.now.studios))) id = (await history.add('')).id;
        return history.name(id, body.name == null ? null : { name: String(body.name).trim().slice(0, 120) || 'Version', description: String(body.description || '').slice(0, 10000), ...(person && { by: person.name }) });
      });
      broadcast({ type: 'history' });
      return sendJson(res, 200, { id: entry.id });
    }

    // Shows an older state, or with id null the current one again. Restoring makes the older one the current one.
    if (/^\/api\/history\/(show|restore)$/.test(pathname) && req.method === 'POST') {
      const { id } = await readJsonBody(req);
      const restore = pathname.endsWith('restore');
      return moving(req, res, async () => {
        await settle();
        if (id == null) {
          const back = metaState.tabs.includes(seat.before) ? seat.before : metaState.tabs.find((t) => t.key === activeTab()?.key) ?? metaState.tabs[0];
          return desk.old ? goTo(seat, back) : thisDesk();
        }
        const entry = history.entries.find((e) => e.id === id);
        if (!entry) throw new Error('This change is no longer in the history.');
        const label = entry.version?.name ?? entry.what;
        if (!restore) {
          if (!desk.old) seat.before = activeTab();
          const tabs = tabsOf(entry);
          return goTo(seat, tabs[entry.active] ?? tabs[0], { old: { tabs, id, name: label, t: entry.t } });
        }
        // It is put in the place of the present state, and everyone gets to see it.
        const main = desk.old ? working()[0] ?? thisDesk() : thisDesk();
        const { key } = main.tab;
        await at(main, async () => {
          await loadStudios(entry, key);
          desk.told.clear();
          desk.told.add(`Restore : ${label}`);
        });
        for (const t of metaState.tabs) t.unsaved = true;
        if (thisDesk() !== main) await goTo(seat, main.tab);
        await follow(main);
        tell({ type: 'notice', text: `${callOf(seat)} restored an earlier version: ${label}` }, [...seats.values()].filter((s) => s.person?.id !== seat.person?.id));
        return main;
      });
    }

    // Questions about the model. They change nothing, so nobody needs the model again.
    if (pathname === '/api/ask' && req.method === 'POST') {
      const { command, params } = await readJsonBody(req);
      if (!READS.test(command || '')) return sendJson(res, 400, { error: `Not a question: ${command}` });
      return sendJson(res, 200, { result: await desk.bridge.runSerial(() => desk.bridge.execute(command, params || {})) });
    }

    // How long each feature takes to build, measured on the second engine so nobody waits for it.
    if (pathname === '/api/times' && req.method === 'POST') {
      const times = await onLoan(async () => {
        await desk.copy.execute('timeline.compute_all', {});
        return ((await desk.copy.inspect())?.timeline || []).map((t) => ({ id: t.id, ms: t.ms ?? null }));
      });
      // A feature takes as long as its hidden steps and itself.
      const ms = new Map(times.map((t) => [t.id, t.ms || 0]));
      for (const [id, list] of desk.helpersOf) for (const h of list) ms.set(id, (ms.get(id) || 0) + (ms.get(h) || 0));
      return sendJson(res, 200, { times: Object.fromEntries(ms) });
    }

    sendJson(res, 404, { error: 'Not found' });
  }
}

const wss = new WebSocketServer({ server, verifyClient: ({ req }) => isFront(req), path: '/ws', perMessageDeflate: { threshold: 2048, zlibDeflateOptions: { level: 3 } } });
wss.on('connection', async (ws, req) => {
  ws.browser = new URL(req.url, 'http://localhost').searchParams.get('browser');
  ws.near = isNear(req);
  const wanted = new URL(req.url, 'http://localhost').searchParams.get('tab');
  const seat = seatOf(ws.browser);
  const person = personOf(req);
  if (person) seat.person = person;
  seat.sockets.add(ws);
  ws.on('close', () => {
    forgetBrowser(ws.browser);
    seat.sockets.delete(ws);
    if (!seat.sockets.size) gone(seat);
  });
  ws.on('message', (data) => {
    try {
      heard(seat, JSON.parse(String(data)));
    } catch {}
  });
  try {
    await opened;
    const now = desks.includes(seat.desk) ? seat.desk : lead();
    const tab = seat.desk === now && now.old ? now.tab : metaState.tabs.find((t) => t.key === wanted) ?? (now.old ? metaState.tabs[0] : now.tab);
    if (now.tab === tab) seat.desk = now;
    else await apart(now, () => withDocument(() => goTo(seat, tab)));
    const d = seat.desk;
    const state = await apart(d, () =>
      at(d, async () => {
        // Whoever comes back to a sketch goes on drawing, and so does the first to find one that was left.
        if (d.sketch != null && !sketchers().length && (d.drawers.has(seat.browser) || present(d).length === 1 || d.drewLast === seat.person?.id)) d.drawers = new Set([seat.browser]);
        return collectFullState();
      })
    );
    send(ws, { type: 'state', state });
    tellPeople();
    void bringOthers();
  } catch (err) {
    ws.send(JSON.stringify({ type: 'failed', text: err?.message || String(err) }));
  }
});

/** What a window says by itself: which dialog is on its screen, or that it draws along in the open sketch. */
function heard(seat, { type, open }) {
  const d = seat.desk;
  if (type === 'open') {
    seat.open = open && typeof open === 'object' ? { kind: String(open.kind), id: Number(open.id) || null, name: String(open.name ?? '').slice(0, 80) } : null;
    if (!d) return;
    if (!seat.open) void bringOthers();
    tellPeople();
  } else if (type === 'join' && d && d.sketch != null) {
    d.drawers.add(seat.browser);
    void refresh(d).catch(() => {});
  }
}
/** A window was closed, or lost the connection for a while. */
function gone(seat) {
  seat.open = null;
  const d = seat.desk;
  if (d?.drawers.has(seat.browser)) {
    d.drewLast = seat.person?.id;
    // A sketch that nobody draws in any more is in the way of the others.
    later(() => {
      if (desks.includes(d) && d.sketch != null && !sketchers(d).length && present(d).length) void apart(d, () => at(d, () => desk.bridge.execute('sketch.finish', {})).then(() => refresh(d))).catch(() => {});
    }, 20000).unref();
  }
  setTimeout(() => !seat.sockets.size && seat.browser && seats.delete(seat.browser), 600e3).unref();
  tidy();
  tellPeople();
}

/** Starts an engine. Its first save of a part loads the writer and takes about a second, which nobody should have to wait for later. */
async function warmUp(br, folder) {
  await br.start();
  const file = path.join(folder, `warm-${nextId()}.sc`);
  try {
    await br.execute('solid.box', { length: 1, width: 1, height: 1 });
    await br.execute('file.save_as', { path: file, overwrite: true });
  } catch (e) {
    console.warn('[Engine] could not warm up:', e.message);
  }
  await br.execute('file.new', {});
  fs.rmSync(file, { force: true });
}

/* ---------------------------------------------------------------- the front server */

/** Tells the front server something. */
const report = (news) => process.connected && process.send({ news: { name: metaState.displayName, path: metaState.currentFilePath, units: metaState.units, tabs: metaState.tabs.length, ...news } });
const asked = new Map();
/** Asks it something. */
const ask = (question) =>
  new Promise((done) => {
    const n = nextId();
    asked.set(n, done);
    process.send({ ask: n, ...question });
  });

/** The last state, written so that the next one to open the document sees it while it is being opened. */
let view = null;
let viewTimer = null;
function keepView(state) {
  if (desk.old || thisDesk() !== lead()) return;
  view = state;
  viewTimer ??= later(() => void writeView().catch((e) => console.warn('[View]', e.message)), 15000);
}
async function writeView() {
  clearTimeout(viewTimer);
  viewTimer = null;
  if (!view) return;
  let data = encode({ state: view });
  if (typeof data === 'string') data = frame(data, []);
  view = null;
  const packed = await new Promise((done, fail) => zlib.gzip(data, { level: 4 }, (e, d) => (e ? fail(e) : done(d))));
  await writeWhole(path.join(history.folder(), 'view.bin'), packed);
}

/** Other programs can write the file too. */
let watching = null;
const watchFile = () => {
  watching = setInterval(() => {
    if ([...seats.values()].some((s) => s.sockets.size) && !metaState.outside && stampOf(metaState.currentFilePath) !== metaState.fileTime) void apart(lead(), () => withDocument(() => at(lead(), async () => !(await lookOutside()) && autoSave()))).catch(() => {});
  }, 2500);
  watching.unref();
};

/** A document was asked for. */
let openAsked = false;
let hasOpened;
/** What the windows ask waits for this. */
const opened = new Promise((ok, no) => (hasOpened = { ok, no }));
opened.catch(() => {});

const JOBS = {
  async open(what) {
    openAsked = true;
    await started;
    try {
      const state = await withDocument(() =>
        at(desks[0], async () => {
          await begin(what);
          return collectFullState();
        })
      );
      hasOpened.ok();
      report({});
      broadcast({ type: 'state', state });
      watchFile();
      // The copy loads the document before the first preview needs it.
      void apart(desks[0], () => desk.bridge.runSerial(() => desk.twin.wait(() => {}))).catch(() => {});
    } catch (e) {
      hasOpened.no(e);
      throw e;
    }
  },
  /** Everything is in the file afterwards. */
  settle: () => opened.then(() => withDocument(() => settle())).then(() => {}),
  /** Whether nobody is in the middle of something, so that windows can load anew. */
  quiet: () => opened.then(() => desks.every((d) => (d.sketch == null || !present(d).length) && !present(d).some((s) => s.open))),
  /** For the performance page. `changes`: milliseconds the last ones took. */
  stats: () => ({ memory: process.memoryUsage.rss(), pids: desks.flatMap((d) => [d.bridge, d.copy]).map((b) => b.proc?.pid).filter(Boolean), changes: took }),
  /** A last word before this document closes. */
  bye: ({ text }) => void tell({ type: 'bye', text }),
  async rename({ name }) {
    await opened;
    await withDocument(async () => {
      await settle();
      renameDocument(name);
    });
    tellCommon(true);
    report({});
  },
  person: ({ user, ...is }) => void people.set(user, is),
  async close() {
    clearInterval(watching);
    // A process that waited for a document in vain has nothing to write.
    if (openAsked) await opened.then(async () => {
      await withDocument(() => settle());
      await writeView();
      // Should this take too long, everything is saved already.
      if (metaState.tabs.some((t) => t.bare)) await withDocument(() => settle(true));
    }).catch(() => {});
    await leave();
  },
};
process.on('message', async ({ n, job, answer, ...what }) => {
  if (answer != null) return asked.get(answer)?.(what), asked.delete(answer);
  try {
    const value = await JOBS[job](what);
    process.connected && process.send({ done: n, value });
  } catch (e) {
    process.connected && process.send({ done: n, error: withNamesOfTabs(e?.message || String(e)) });
  }
});

async function leave() {
  await Promise.all(desks.flatMap((d) => [d.bridge.close(), d.copy.close()]));
  try { fs.rmSync(TAB_CACHE_DIR, { recursive: true, force: true }); } catch {}
  process.exit(0);
}
// The front server is gone: what is open is kept, and nobody needs this process any more.
process.on('disconnect', () => void Promise.race([JOBS.close(), new Promise((r) => setTimeout(r, 20000))]).finally(() => process.exit(0)));
process.on('SIGINT', () => {});

if (!cliPath) {
  console.error('solidcraft-cli was not found in bin/');
  process.exit(1);
}
// The front server keeps its connections and must not find one closed just as it uses it.
server.keepAliveTimeout = 0;
const listens = new Promise((r) => server.listen(0, '127.0.0.1', r));
const started = openDesk(true);
Promise.all([started, listens]).then(() => process.send({ ready: server.address().port }), (e) => {
  console.error('[Engine]', e.message);
  process.exit(1);
});
