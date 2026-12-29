import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { ENGINE, PARAMETERS, WHOLE, SolidCraftBridge, findSolidCraftCli } from './solidcraft-bridge.mjs';
import { readImages, readWires } from './images.mjs';
import { gist, readOwn, readZip, writeWithDrawings, writeWithOwn } from './scfile.mjs';
import { Shape, Slots, encode, findShape, forgetBrowser, keepShape, marksOf, nextId, recallFile, rememberFile, shapesBy } from './cache.mjs';
import { classifyBodyGeometry, guessGeometry, readStl, unplace } from './geometry.mjs';
import { LOOK, Twin } from './twin.mjs';
import { drawingOf, holdAt, measure, openDrawing, pickLine } from './drawing.mjs';
import { modelDimensions } from './model-dimensions.mjs';
import { Links, stateOf } from './links.mjs';
import { History } from './history.mjs';
import { devices } from './device.mjs';
import { FRAME } from './pack.mjs';
import { exportModel } from './exports.mjs';

const PORT = Number(process.env.PORT || 4040);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');
const DEFAULT_PROJECTS_DIR = process.env.SOLIDSHAPE_PROJECTS_DIR || path.join(ROOT_DIR, 'projects');
const TAB_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'solidshape-tabs-'));
/** Files chosen in the browser, and pictures read back from designs. */
const UPLOAD_DIR = path.join(TAB_CACHE_DIR, 'uploads');
const EXPORT_DIR = path.join(TAB_CACHE_DIR, 'exports');
const PREVIEW_SYNC_FILE = path.join(TAB_CACHE_DIR, '_preview_sync.sc');
const PREVIEW_WIRES_FILE = path.join(TAB_CACHE_DIR, '_preview_wires.sc');

fs.mkdirSync(DEFAULT_PROJECTS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const cliPath = findSolidCraftCli();
const extraAllowPaths = (process.env.SOLIDSHAPE_ALLOW_PATHS || '')
  .split(path.delimiter)
  .map((s) => s.trim())
  .filter(Boolean);
const allowPaths = Array.from(
  new Set([DEFAULT_PROJECTS_DIR, TAB_CACHE_DIR, process.env.USERPROFILE, ...extraAllowPaths].filter(Boolean))
);

// Primary authoritative session + isolated warm preview worker
const bridge = new SolidCraftBridge(cliPath, allowPaths);
const previewBridge = new SolidCraftBridge(cliPath, allowPaths);
let syncedPreviewKey = null;
let previewSeq = 0;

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
  activeTabId: 'ps-1',
  currentFilePath: null,
  defaultProjectsDir: DEFAULT_PROJECTS_DIR,
  /** Names the document in the history, whatever it or its file is called. */
  docId: crypto.randomUUID(),
  /** When this program last wrote or read the document's file. */
  fileTime: null,
  /** The old state on screen, { id, name }; nothing can be changed then. */
  viewing: null,
};

const history = new History(process.env.SOLIDSHAPE_HISTORY_DIR || path.join(DEFAULT_PROJECTS_DIR, '.history'));
const links = new Links(path.join(history.dir, 'links'));
const PREFS_FILE = path.join(history.dir, 'settings.json');
const prefs = { autoSave: true, keys: {}, /** The user's own materials, { name, density }, for every document. */ materials: [] };
try {
  Object.assign(prefs, JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')));
} catch {}

function activeTab() {
  return metaState.tabs.find((t) => t.id === metaState.activeTabId) || metaState.tabs[0];
}
const isDrawing = (tab = activeTab()) => tab.type === 'drawing';
function tm() {
  return activeTab().meta;
}

/** Files saved before the studio's data had a place of its own keep it in the engine's design properties. */
const UI_METADATA_KEY = 'app.solidshape.ui';
const STUDIOS_METADATA_KEY = 'app.solidshape.studios';

/** What a file keeps of a studio. Undo steps are not part of the file, so neither is how they are grouped. */
function packTabMeta({ partsWas, gestures, undoDepth, adopted, renames, ...meta }) {
  return { ...meta, hiddenBodies: [...meta.hiddenBodies], hiddenSketches: [...meta.hiddenSketches], hiddenPlanes: [...meta.hiddenPlanes] };
}
/** The studio's data in a file: { id, ui, studios }. SolidCraft drops it when it saves the file, but keeps the list of studios. */
async function ownData(file) {
  const own = readOwn(file);
  if (own) return own;
  const saved = (await bridge.execute('document.metadata', {}).catch(() => null))?.metadata ?? {};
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

const wsClients = new Set();

/** Tells every browser. The one that asked for a change gets the state with its answer. */
function broadcast(payload, answer = null) {
  if (payload.type === 'state') touch();
  for (const ws of wsClients) {
    if (ws.readyState === 1 && !(answer?.browser && answer.browser === ws.browser)) ws.send(encode(payload, ws.browser), { compress: !ws.near });
  }
}

/** Whether a request comes from this very computer. */
// `tailscale serve` passes requests on from this computer and names the real sender in a header.
const isNear = (req) => !req.headers['x-forwarded-for'] && /^(::1|(::ffff:)?127\.)/.test(req.socket.remoteAddress || '');

function tabSnapshotPath(tabId) {
  return path.join(TAB_CACHE_DIR, `${tabId.replace(/[^a-zA-Z0-9_-]/g, '_')}.sc`);
}

/** What a file and the history keep of a tab besides its design. */
const factsOf = (t) => ({ name: t.name, type: t.type, key: t.key, vars: t.vars, rev: t.rev, from: t.from, configs: t.configs, parts: t.parts, picks: t.picks });
const isTab = (t) => ({ type: t.type, key: t.key, vars: t.vars, rev: t.rev, from: t.from, configs: t.configs, parts: t.parts, picks: t.picks });
/** A studio that changed is in a new state. */
function noteRev(tab, design) {
  if (tab.revAt === design.revision) return;
  if (tab.revAt != null) tab.rev = crypto.randomUUID().slice(0, 12);
  tab.revAt = design.revision;
}

async function saveActiveTabSnapshot() {
  const snap = tabSnapshotPath(metaState.activeTabId);
  const tab = activeTab();
  const design = await bridge.inspect();
  tab.unsaved ||= isChanged(tab, design);
  noteRev(tab, design);
  const own = { ui: packTabMeta(tab.meta) };
  // A studio that was only looked at is still what its file says.
  const from = tab.loaded?.revision === design.revision && recallFile(tab.loaded.file) ? tab.loaded.file : null;
  if (from) {
    const marks = marksOf(bridge, design);
    await writeWithOwn(from, snap, own);
    rememberFile(snap, marks);
  } else await writeStudio(snap, own);
  tab.filePath = snap;
  tab.mark = null;
}

/** Writes the open studio with the data that belongs to it. */
async function writeStudio(target, own) {
  // The list of studios goes into the design itself too, where other programs leave it alone.
  await syncPreviewFile(undefined, own.studios?.length > 1 ? { id: own.id, list: own.studios.map(({ rev, ...is }) => is) } : null);
  await writeWithOwn(PREVIEW_SYNC_FILE, target, own);
  const marks = recallFile(PREVIEW_SYNC_FILE);
  if (marks) rememberFile(target, marks);
}

/** What is hidden, coloured and named is in the saved file too, so changing it leaves the file behind. */
function touchDocument() {
  if (metaState.currentFilePath) activeTab().unsaved = true;
}

function isChanged(tab, design) {
  return (design?.revision ?? 0) !== tab.savedRevision && (design?.timeline?.length ?? 0) > 0;
}

/** Loads a studio into the engine. Its revision then counts as unchanged. */
async function loadTab(tab) {
  if (tab.filePath && fs.existsSync(tab.filePath)) {
    await bridge.execute('doc.open', { path: tab.filePath });
    if (isDrawing(tab)) await openDrawing(bridge);
  } else {
    await bridge.execute('file.new', {});
    await bridge.execute('document.units', { units: metaState.units }).catch(() => {});
  }
  const design = await bridge.inspect();
  tab.load = crypto.randomUUID().slice(0, 8);
  tab.to = null;
  tab.savedRevision = tab.revAt = design?.revision ?? null;
  tab.loaded = { file: tab.filePath, revision: design?.revision };
  tab.known = known(design);
}

/** Folder next to a document that holds its other part studios. */
function studiosFolder(target) {
  return path.join(path.dirname(target), `${path.basename(target, path.extname(target))} studios`);
}

/**
 * Writes every part studio: the open one into the file itself, the others next to it. The file
 * lists them in order, so opening it brings the whole document back.
 */
async function saveDocument(target) {
  noteRev(activeTab(), await bridge.inspect());
  const folder = studiosFolder(target);
  const taken = new Set();
  const studios = metaState.tabs.map((t) => {
    const is = factsOf(t);
    if (t.id === metaState.activeTabId) return { ...is, file: null };
    const base = t.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'Part Studio';
    let file = `${base}.sc`;
    for (let i = 2; taken.has(file.toLowerCase()); i++) file = `${base} (${i}).sc`;
    taken.add(file.toLowerCase());
    return { ...is, file, copy: t.filePath };
  });
  if (taken.size) fs.mkdirSync(folder, { recursive: true });
  for (const s of studios) {
    if (!s.file) continue;
    // A studio that was never drawn in has no snapshot: it comes back empty.
    if (s.copy && fs.existsSync(s.copy)) fs.copyFileSync(s.copy, path.join(folder, s.file));
    else s.file = '';
    delete s.copy;
  }
  await writeStudio(target, { id: metaState.docId, ui: packTabMeta(tm()), studios });
  metaState.fileTime = fs.statSync(target).mtimeMs;
  for (const t of metaState.tabs) t.unsaved = false;
  activeTab().savedRevision = (await bridge.inspect())?.revision ?? null;
}

/** Names of files that hold a design; anything else is part of the name: "Bracket v1.2". */
const DESIGN = /\.(sc|scprt|solidcraft)$/i;
const fileName = (name) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'Untitled document';

/** A file for a document that was never saved, next to one of the same name if need be. */
function unusedFile(name) {
  const base = path.join(DEFAULT_PROJECTS_DIR, fileName(name));
  let file = `${base}.sc`;
  for (let i = 2; fs.existsSync(file); i++) file = `${base} (${i}).sc`;
  return file;
}

/** The document is called what its file is called, so a new name moves the file. */
function renameDocument(name) {
  const from = metaState.currentFilePath;
  if (!from) {
    metaState.displayName = name;
    return;
  }
  const next = fileName(name);
  const to = path.join(path.dirname(from), `${next}${path.extname(from)}`);
  if (to === from) return;
  if (fs.existsSync(to) && to.toLowerCase() !== from.toLowerCase()) throw new Error(`There is already a file called ${path.basename(to)} in this folder.`);
  if (fs.existsSync(from)) fs.renameSync(from, to);
  if (fs.existsSync(studiosFolder(from))) fs.renameSync(studiosFolder(from), studiosFolder(to));
  metaState.currentFilePath = to;
  metaState.displayName = next;
}

/** Replaces the open document, with all of its part studios. */
async function openDocument(filePath) {
  const res = await bridge.execute('doc.open', { path: filePath });
  const saved = await ownData(filePath);
  // A file from somewhere else has no list.
  let studios = saved.studios;
  if (!Array.isArray(studios) || studios.filter((s) => s?.file === null).length !== 1) {
    studios = [{ name: 'Part Studio 1', file: null }];
  }
  await turnTo(saved.id ?? `f-${crypto.createHash('sha1').update(filePath.toLowerCase()).digest('hex').slice(0, 20)}`, filePath);
  dropSnapshots();
  links.written.clear();
  const stamp = Date.now();
  const tabs = [];
  for (const [i, s] of studios.entries()) {
    const tab = makeTab({ id: `ps-${stamp}-${i}`, name: String(s.name || `Part Studio ${i + 1}`), ...isTab(s) });
    tabs.push(tab);
    if (s.file === null) {
      tab.meta = unpackTabMeta(saved.ui);
      metaState.activeTabId = tab.id;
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
  metaState.fileTime = fs.statSync(filePath).mtimeMs;
  if (isDrawing()) await openDrawing(bridge);
  const design = await bridge.inspect();
  if (design?.units) metaState.units = design.units;
  activeTab().savedRevision = activeTab().revAt = design?.revision ?? null;
  activeTab().known = known(design);
  told.add('Open file');
  return res;
}

/* ---------------------------------------------------------------- autosave and history */

/** What cannot be done to an older state. */
const CHANGING = /^\/api\/(feature\/(commit|edit)|execute|appearance|parameters|tabs\/(create|import|duplicate|rename|close)|drawing\/(create|model)|file\/save)$/;

/** A design knows only the materials that came with the engine; one of the user's own is defined in it before it is used. */
async function bringMaterial(name) {
  const own = prefs.materials.find((m) => m.name === name);
  if (!own) return;
  const here = (await bridge.execute('material.list', {})).materials.find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (!here) await bridge.execute('material.create', { name, density_g_cm3: own.density });
  else if (here.user && here.density_g_cm3 !== own.density) await bridge.execute('material.edit', { material: name, density_g_cm3: own.density });
}

/** What was done since the last line of the history, as far as the features themselves do not tell. */
const told = new Set();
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
/** What the open assembly calls its instances, joints and relations. */
let calls = { instances: new Map(), joints: new Map(), links: [] };
function tellOf(command, params) {
  const [part, joint] = [calls.instances.get(params?.occurrence) ?? 'instance', calls.joints.get(params?.joint) ?? 'joint'];
  if (/^edit\.(undo|redo)$/.test(command)) told.add(command === 'edit.undo' ? 'Undo' : 'Redo');
  else if (command.startsWith('drawing.') || params?.items) told.add(DRAWING_LINES.find(([re]) => re.test(command))?.[1] ?? 'Edit drawing');
  else if (command === 'body.rename') told.add(`Rename : ${params.body} to ${params.name}`);
  else if (command === 'material.assign') told.add('Assign material');
  else if (command === 'appearance.assign') told.add('Edit appearance');
  else if (command === 'document.units') told.add('Edit : Units');
  else if (command === 'occurrence.drag' || command === 'occurrence.move' || command === 'joint.reach') told.add(`Move : ${part}`);
  else if (command === 'joint.drive') told.add(`Move : ${joint}`);
  else if (command === 'occurrence.ground') told.add(`${params.grounded ? 'Ground' : 'Unground'} : ${part}`);
  else if (command === 'joint.edit') told.add(params.suppressed == null ? `Edit : ${joint}` : `${params.suppressed ? 'Suppress' : 'Unsuppress'} : ${joint}`);
  else if (/^joint\.(gear|rack_pinion|screw|motion_link)$/.test(command)) told.add(`Insert relation : ${[params.joint, params.a, params.b].map((id) => calls.joints.get(id)).filter(Boolean).join(', ')}`);
  else if (command === 'joint.rigid_group') told.add('Insert rigid group');
  else if (command === 'joint.delete') told.add(`Delete relation : ${calls.links[params.link] ?? ''}`);
  else if (command === 'selection.delete')
    for (const name of [...(params.occurrences || []).map((id) => calls.instances.get(id)), ...(params.joints || []).map((id) => calls.joints.get(id))]) told.add(`Delete : ${name}`);
  else if (command === 'component.rename') told.add(`Rename : ${params.name}`);
  else if (command === 'config.activate') told.add(`Show configuration : ${params.row}`);
  else if (command.startsWith('config.')) told.add('Edit : Configurations');
  else if (command === 'timeline.group') told.add('Insert folder');
  else if (command === 'timeline.move_many') told.add('Move features');
  else if (/^timeline\.(ungroup|rename_group)$/.test(command)) told.add('Edit : Folder');
  else if (/^sketch\./.test(command) && !/^sketch\.(create|finish|edit|open|cancel|export)/.test(command) && openSketch != null) edited(openSketch);
}

/** The features of a design by id, to see later what became of them. */
const known = (design) => new Map((design?.timeline || []).map((t) => [t.id, { name: t.name, off: Boolean(t.suppressed) }]));
/** What changed since the last line, in Onshape's words. Empty when nothing worth a line did. */
function describe(design) {
  const tab = activeTab();
  const was = tab.known ?? new Map();
  const now = known(design);
  const steps = new Set([...helpersOf.values()].flat());
  tab.helpers = new Set([...(tab.helpers || []), ...steps]);
  const lines = [];
  if (!told.has('Undo') && !told.has('Redo')) {
    for (const [id, f] of now) {
      const old = was.get(id);
      if (steps.has(id)) continue;
      if (!old) !told.has(`Insert : ${f.name}`) && lines.push(`Insert feature : ${f.name}`);
      else if (old.name !== f.name) lines.push(`Rename : ${old.name} to ${f.name}`);
      else if (old.off !== f.off) lines.push(`${f.off ? 'Suppress' : 'Unsuppress'} : ${f.name}`);
      else if (tab.edited?.has(id)) lines.push(`Edit : ${f.name}`);
    }
    for (const [id, f] of was) if (!now.has(id) && !tab.helpers.has(id)) lines.push(`Delete : ${f.name}`);
  }
  const tabs = [...told].filter((t) => /tab|file|^(Import|Copy|Restore)/.test(t));
  lines.push(...[...told].filter((t) => !tabs.includes(t)));
  told.clear();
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
  clearTimeout(keepTimer);
  keepTimer = keepSince = null;
  if (metaState.viewing) return null;
  const design = await bridge.inspect();
  if (!history.now && metaState.tabs.length === 1 && !design?.timeline?.length) return null;
  const tab = activeTab();
  noteRev(tab, design);
  const what = design?.active_sketch == null ? describe(design) : '';
  const copy = path.join(TAB_CACHE_DIR, `_keep-${++keepSeq}.sc`);
  // The preview engine writes it, so nobody waits.
  const { done } = isDrawing() ? { done: bridge.execute('file.save_as', { path: copy, overwrite: true }) } : await twin.start(() => previewBridge.execute('file.save_as', { path: copy, overwrite: true }), { aside: true });
  const written = done.catch(() => bridge.runSerial(() => bridge.execute('file.save_as', { path: copy, overwrite: true })));
  const own = { ui: JSON.parse(JSON.stringify(packTabMeta(tab.meta))) };
  const tabs = metaState.tabs.map((t) => ({ t, facts: factsOf(t), mark: t.mark, file: t === tab ? copy : t.filePath }));
  const now = {
    t: Date.now(),
    name: metaState.displayName,
    path: metaState.currentFilePath,
    fileTime: metaState.fileTime,
    units: metaState.units,
    dirty: !metaState.currentFilePath || isChanged(tab, await bridge.inspect()) || metaState.tabs.some((t) => t.unsaved),
    active: metaState.tabs.indexOf(tab),
    undo: { load: tab.load, depth: depthOf(design), ...(tab.to != null ? { to: tab.to } : {}) },
  };
  return async () => {
    await written;
    now.studios = [];
    for (const s of tabs) {
      let mark = s.t === tab ? null : s.mark;
      if (!mark && s.file && fs.existsSync(s.file)) mark = await history.keep(s.file, s.t === tab ? own : null);
      if (s.t !== tab && s.t.filePath === s.file) s.t.mark = mark;
      now.studios.push({ ...s.facts, mark: mark ?? null });
    }
    await fs.promises.rm(copy, { force: true });
    await history.write(now, what);
    if (what) broadcast({ type: 'history' });
    revived = 0;
  };
}
let keepTimer = null;
let keepSince = null;
let keepSeq = 0;
/** Something may have changed: note it once things have been quiet for a moment, at the latest after ten seconds. */
function touch() {
  if (metaState.viewing) return;
  clearTimeout(keepTimer);
  keepSince ??= Date.now();
  keepTimer = setTimeout(() => void keepNow().catch((e) => console.warn('[History]', e.message)), Math.max(0, Math.min(1000, keepSince + 10000 - Date.now())));
  clearTimeout(fileTimer);
  if (prefs.autoSave && metaState.currentFilePath) fileTimer = setTimeout(() => void saveFileNow().catch((e) => console.warn('[Autosave]', e.message)), 6000);
}
async function keepNow() {
  const write = await bridge.runSerial(noteState);
  if (write) await history.then(write);
  else await history.queue;
}
/** The same from inside an engine job, before the document gives way to another one. */
async function settle() {
  clearTimeout(fileTimer);
  await autoSave().catch((e) => console.warn('[Autosave]', e.message));
  const write = await noteState();
  if (write) await history.then(write);
  else await history.queue;
}

let fileTimer = null;
/** Brings the document's own file up to date, inside an engine job. */
async function autoSave() {
  const file = metaState.currentFilePath;
  if (!prefs.autoSave || !file || metaState.viewing || openSketch != null) return false;
  if (!isChanged(activeTab(), await bridge.inspect()) && !metaState.tabs.some((t) => t.unsaved)) return false;
  // A file that someone else changed or moved is not touched without being asked.
  const time = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (time == null || Math.abs(time - metaState.fileTime) > 1) {
    if (metaState.warned !== time) broadcast({ type: 'notice', text: `${path.basename(file)} was ${time == null ? 'moved' : 'changed'} outside of SolidShape, so it is no longer saved automatically. Save it yourself to replace it.` });
    metaState.warned = time;
    return false;
  }
  await saveDocument(file);
  return true;
}
async function saveFileNow() {
  if (!(await bridge.runSerial(autoSave))) return;
  broadcast({ type: 'saved' });
  await keepNow();
}

/** Goes over to the history of another document. What was open must have been settled before. */
async function turnTo(doc, file = null) {
  told.clear();
  metaState.viewing = null;
  history.use(doc);
  // A copy of a file carries the original's mark, but has a history of its own.
  const other = history.now?.path;
  if (file && other && other.toLowerCase() !== file.toLowerCase() && fs.existsSync(other)) {
    doc = `f-${crypto.createHash('sha1').update(file.toLowerCase()).digest('hex').slice(0, 20)}`;
    history.use(doc);
  }
  metaState.docId = doc;
  await history.opened();
}

/** Puts the studios of a noted state on screen. */
async function loadStudios(entry) {
  const was = { ...metaState };
  const stamp = Date.now();
  const tabs = entry.studios.map((s, i) => {
    const tab = makeTab({ id: `ps-${stamp}-${i}`, name: s.name, ...isTab(s), mark: s.mark });
    if (s.mark && fs.existsSync(history.file(s.mark))) {
      tab.filePath = tabSnapshotPath(tab.id);
      fs.copyFileSync(history.file(s.mark), tab.filePath);
      tab.metaPending = true;
    }
    return tab;
  });
  metaState.tabs = tabs;
  metaState.activeTabId = (tabs[entry.active] ?? tabs[0]).id;
  metaState.units = entry.units || metaState.units;
  try {
    await loadTab(activeTab());
    await readPendingMeta(activeTab());
  } catch (e) {
    Object.assign(metaState, was);
    await loadTab(activeTab());
    throw e;
  }
  dropSnapshots(was.tabs);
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
const canTravel = (way, design) => !metaState.viewing && openSketch == null && !(way < 0 ? design?.undo : design?.undo || design?.redo) && (way < 0 ? hasPast(activeTab()) : Boolean(activeTab().ahead?.length));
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
  const design = await bridge.inspect();
  const undone = history.undone(tab.load, depthOf(design), design?.redo ?? 0).map((e) => e.id);
  await saveActiveTabSnapshot();
  const was = { file: tab.filePath, meta: tab.meta, facts: factsOf(tab) };
  const before = [await gist(tab.filePath), looksOf(tab.meta)].join();
  const back = `${tab.filePath}.was`;
  fs.copyFileSync(tab.filePath, back);
  try {
    for (const [i, entry] of list.entries()) {
      const s = history.studioIn(entry, tab);
      const file = s.mark && history.file(s.mark);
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

/** Goes on where the document in `history` was left. */
async function carryOn() {
  const now = history.now;
  if (!now) return;
  if (now.path && !now.dirty && fs.existsSync(now.path)) return openDocument(now.path);
  await loadStudios(now);
  metaState.displayName = now.name;
  metaState.currentFilePath = now.path;
  metaState.fileTime = now.fileTime ?? null;
  for (const t of metaState.tabs) t.unsaved = now.dirty;
}
/** At the start: the last document comes back, unless it already failed to twice. */
async function resume() {
  const flag = path.join(history.dir, 'starting');
  const tries = fs.existsSync(flag) ? Number(fs.readFileSync(flag, 'utf8')) || 0 : 0;
  const doc = tries < 2 ? history.last() : null;
  if (!doc) {
    fs.rmSync(flag, { force: true });
    return turnTo(metaState.docId);
  }
  fs.writeFileSync(flag, String(tries + 1));
  await turnTo(doc);
  await carryOn();
  fs.rmSync(flag, { force: true });
}

let revived = 0;
/** The engine went down with the document in it. Its last noted state is loaded again, or an earlier one if that keeps failing. */
bridge.onLost = async () => {
  await bridge.start();
  twin.forget();
  await bridge.execute('document.units', { units: metaState.units }).catch(() => {});
  openSketch = null;
  const back = revived++;
  const entry = back === 0 ? history.now : history.entries.at(-1 - back);
  if (entry) {
    const unsaved = metaState.tabs.some((t) => t.unsaved) || !metaState.currentFilePath || history.now.dirty;
    await loadStudios(entry);
    for (const t of metaState.tabs) t.unsaved = unsaved;
  }
  broadcast({ type: 'state', state: await collectFullState() });
  broadcast({ type: 'notice', text: 'The CAD engine stopped and was started again. Your document is back; only the very last change may be missing.' });
};
previewBridge.onLost = async () => twin.forget();

/** Files that hold shapes without how they were made. */
const SHAPES = /\.(step|stp|stl|3mf|obj)$/i;

async function freshDocument(name, units = metaState.units) {
  await turnTo(crypto.randomUUID());
  metaState.tabs = [makeTab()];
  metaState.activeTabId = metaState.tabs[0].id;
  metaState.displayName = name;
  metaState.currentFilePath = null;
  metaState.units = units;
  await loadTab(metaState.tabs[0]);
}

/** Brings the parts of a STEP or mesh file into the open studio, as one feature. */
async function insertShape(file, called = path.basename(file)) {
  const r = await bridge.execute(/\.st(e?)p$/i.test(file) ? 'file.insert_step' : 'file.insert_mesh', { path: file }, { timeout: 600000 }).catch((e) => {
    const why = String(e.message).replaceAll(file, '').replace(/^[\s:]*(invalid input[\s:]*)?/i, '');
    throw new Error(`${called} could not be read: ${why}`);
  });
  const n = ((await bridge.inspect())?.timeline || []).filter((t) => /^Import \d+$/.test(t.name)).length + 1;
  await bridge.execute('timeline.rename', { feature: r.feature, name: `Import ${n}` }).catch(() => {});
}

/** Runs what replaces the whole document. If that fails, the old document comes back. */
async function replaceDocument(work) {
  await settle();
  await saveActiveTabSnapshot();
  const was = { ...metaState };
  try {
    await work();
  } catch (e) {
    Object.assign(metaState, was);
    history.use(was.docId);
    await history.opened();
    await loadTab(activeTab());
    throw e;
  }
  dropSnapshots(was.tabs);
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
    const from = metaState.tabs.find((t) => t.key === key)?.vars ?? [];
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
    if (!metaState.tabs.some((t) => t.key === key)) delete uses[key];
  }
  if (change.length) await br.execute('parameters.import', { text: JSON.stringify(change) });
}

const tabOf = (key) => metaState.tabs.find((t) => t.key === key);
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
  const br = previewBridge;
  await br.execute('doc.open', { path: links.bring(source) });
  if (configuration != null) await br.execute('config.activate', { row: configuration });
  if (parts) {
    const names = ((await br.inspect()).bodies || []).map((b) => b.name);
    const gone = parts.filter((n) => !names.includes(n));
    if (gone.length) throw new Error(`There is no ${gone.join(', ')} in ${source.name}${configuration != null ? ' in this configuration' : ' any more'}.`);
    const rest = names.filter((n) => !parts.includes(n));
    if (rest.length) await br.execute('solid.remove', { bodies: rest });
  }
  await br.execute('file.save_as', { path: PREVIEW_WIRES_FILE, overwrite: true });
  return links.keep(source, id, PREVIEW_WIRES_FILE);
}
/** The same from a job of the main engine. */
async function bringPick(id, pick) {
  if (links.has(tabOf(pick.key), id)) return links.file(pick.key, id);
  return twin.wait(async () => {
    try {
      return await cutPick(id, pick);
    } finally {
      twin.drop('it held another studio');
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
    await (br === bridge ? bringPick : cutPick)(id, tab.picks[id]).catch((e) => broadcast({ type: 'notice', text: `${tab.name} keeps the part it had: ${withNamesOfTabs(e.message)}` }));
  }
  if (br !== bridge && ids.length) await br.execute('doc.open', { path: tab.filePath });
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
  for (const key of Object.keys(tab.from || {})) if (tabOf(key) && tabOf(key) !== activeTab()) await freshen(tabOf(key), seen);
  if (!isStale(tab) || !tab.filePath) return;
  await readPendingMeta(tab);
  await twin.wait(async () => {
    try {
      const next = `${tabSnapshotPath(tab.id)}.next`;
      await previewBridge.execute('doc.open', { path: tab.filePath });
      await syncTab(previewBridge, tab);
      await previewBridge.execute('file.save_as', { path: PREVIEW_WIRES_FILE, overwrite: true });
      await writeWithOwn(PREVIEW_WIRES_FILE, next, { ui: packTabMeta(tab.meta) });
      fs.renameSync(next, tabSnapshotPath(tab.id));
    } finally {
      twin.drop('it held another studio');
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
  metaState.activeTabId = tab.id;
  if (!metaState.viewing) for (const key of Object.keys(tab.from || {})) if (tabOf(key)) await freshen(tabOf(key)).catch((e) => console.warn('[Links]', e.message));
  await readPendingMeta(tab);
  if (tab.meta.drawn) {
    if (!metaState.viewing) await updateDrawing(tab).catch((e) => broadcast({ type: 'notice', text: `${tab.name} shows the model as it was: ${withNamesOfTabs(e.message)}` }));
    return loadTab(tab);
  }
  await loadTab(tab);
  if (metaState.viewing || !(isStale(tab) || Object.keys(tab.meta.uses).length)) return;
  if (isDrawing(tab)) await bridge.execute('drawing.close', {});
  await syncTab(bridge, tab);
  const now = await bridge.inspect();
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
async function dropVariables(names, br = bridge) {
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
  const drawing = openSketch != null && /^sketch\./.test(command) && !/^sketch\.(create|create3d|finish|cancel|edit|open|redefine)$/.test(command);
  // Curves and points bring no sizes with them, so the list of those is still good.
  if (drawing && bridge.memo.has(PARAMETERS) && /^sketch\.(line|point|circle|arc|ellipse|conic)(\.|$)/.test(command)) return [WHOLE, ['timeline.inspect', { features: [openSketch] }], ['sketch.inspect', {}]];
  if (drawing) return [WHOLE, ['parameters.list', {}], ['timeline.inspect', { features: [openSketch] }], ['sketch.inspect', {}]];
  const opens = openSketch != null || /^sketch\.(create|create3d|edit|open|redefine)$/.test(command);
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
  const marks = twin.marks(br, design);
  const { makers, threads } = await makersOf(br, design, marks);
  const looks = await appearancesIn(br);
  // Parts go by the features they come from. A feature can make several, and only some of them may be changed later or
  // be gone, so the name says which one it is; after a new name the part is read again.
  const keyOf = (made, own, name, marked) => JSON.stringify([metaState.activeTabId, made.map(marked), name, own]);
  const taken = br === bridge ? twin.taken : null;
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
      const both = mine || (br === bridge && twin.ok && twin.opened);
      if (!known && mine) {
        known = findShape(keyOf(made, own, name, (id) => (id === taken.first ? taken.mark : marks.get(id))));
        if (known) keepShape(key, known);
      }
      if (known) found.set(name, known);
      else open.push({ name, key, threads: own, mine, both, home: home?.get(name) });
    }
  };
  look();
  if (probe) return { design, open: open.map((b) => b.name) };
  if (soon && open.length) {
    const quick = async (list) => {
      const missing = list.filter((b) => !roughs.has(b.key));
      const have = new Map(list.map((b) => [b.key, roughs.get(b.key)]));
      for (const [i, b] of (await readQuickly(br, missing)).entries()) have.set(missing[i].key, { ...b, rough: true });
      for (const [key, body] of have) keepRough(key, body);
      return list.map((b) => ({ ...have.get(b.key), name: b.name }));
    };
    for (const b of await quick(open.filter((b) => b.key && !faceCount.has(b.name)))) faceCount.set(b.name, b.shape.faces.length);
    const slow = open.filter((b) => b.key);
    if (slow.reduce((ms, b) => ms + readingTime(b.name), 0) > 40) {
      for (const b of await quick(slow)) found.set(b.name, b);
      open = open.filter((b) => !b.key);
    }
  }
  // It is still being read.
  if (reading && open.some((b) => b.mine)) {
    await reading.catch(() => {});
    look();
  }
  // Parts that are in both engines are read by both, half of them each.
  const half = open.filter((b) => b.both).slice(0, open.length >> 1);
  const rest = open.filter((b) => !half.includes(b));
  const parts = await Promise.all([rest.length ? read(br, rest) : [], half.length ? previewBridge.runSerial(() => read(previewBridge, half)).catch(() => read(br, half)) : []]);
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
  const file = path.join(path.dirname(PREVIEW_SYNC_FILE), `mesh-${nextId()}.stl`);
  try {
    await br.execute('file.save_mesh', { path: file, bodies: [name], flat_faces: 'compact', curved_faces: 'chord' });
    return readStl(await fs.promises.readFile(file));
  } catch {
    return null;
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

/** Parts the engine did not hand over directly. */
const tooLarge = new Set();
/** Triangles of parts. They stay in the engine's memory until the next change, like its other answers. */
async function readMeshes(br, names) {
  const question = (body) => ['model.mesh', { body }];
  const direct = names.filter((n) => !tooLarge.has(n));
  const got = new Map((await br.ask(direct.map(question))).map((m, i) => [direct[i], m]));
  for (const n of names) {
    let mesh = got.get(n) ?? br.memo.get(question(n)[0] + JSON.stringify(question(n)[1]));
    if (!mesh) {
      tooLarge.add(n);
      br.keep(question(n), (mesh = await largeMesh(br, n)));
    }
    got.set(n, mesh);
  }
  return names.map((n) => got.get(n));
}

/** Part -> how many faces it had when it was last read, which tells how long reading it takes. */
const faceCount = new Map();
/** Milliseconds for a face, roughly. */
const QUESTIONS = [['model.faces', 1], ['model.edges', 1.5], ['inspect.measure', 1]];
const readingTime = (name) => 5 + 3.5 * (faceCount.get(name) ?? 0);

/**
 * Reads parts in steps of some 40 ms, so that nothing else has to wait long. `valid` tells before each whether it is
 * still worth it. The answers stay in the engine's memory, for `readShapes`. The preview engine answers for the main
 * one while the two are in step, so that the next change does not wait at all.
 */
async function readInSteps(br, names, valid) {
  const steps = [];
  let ms = Infinity;
  for (const name of names) {
    for (const [command, each] of QUESTIONS) {
      const own = each * (faceCount.get(name) ?? 5);
      if (ms + own > 40) steps.push([]), (ms = 0);
      ms += own;
      steps.at(-1).push([command, command === 'inspect.measure' ? { bodies: [name] } : { body: name }]);
    }
  }
  for (const step of steps) {
    if (br === bridge && twin.ok && valid()) {
      const answers = await twin.use(() => previewBridge.ask(step), { reads: true, aside: true }).catch(() => []);
      if (!valid()) return false;
      step.forEach((question, i) => answers[i] && br.keep(question, answers[i]));
    }
    // Only what is not known yet is asked.
    if (!(await br.runSerial(async () => valid() && (await br.ask(step), true)))) return false;
  }
  return true;
}

/** Parts by their triangles only, until they are read in full. */
const roughs = new Map();
function keepRough(key, body) {
  roughs.delete(key);
  roughs.set(key, body);
  if (roughs.size > 200) roughs.delete(roughs.keys().next().value);
}

let refining = false;
let wanted = false;
/** Reads in full what a state had to show by its triangles, and sends it to everyone. */
async function refine() {
  wanted = true;
  if (refining) return;
  refining = true;
  try {
    while (wanted) {
      wanted = false;
      if (reading) await reading.catch(() => {});
      const { at, open } = await bridge.runSerial(async () => ({ open: (await snapshotBodiesFrom(bridge, false, readShapes, { probe: true })).open, at: bridge.revision }));
      const valid = () => bridge.revision === at;
      const state = (await readInSteps(bridge, open, valid)) && (await bridge.runSerial(() => valid() && collectFullState(true)));
      if (state) broadcast({ type: 'state', state });
      else {
        wanted = true;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  } catch (e) {
    console.warn('[Parts]', e.message);
  } finally {
    refining = false;
  }
}

/** Reads parts: { name, key, threads } each. Those with a key are remembered under it. */
async function readShapes(br, list) {
  await readMeshes(br, list.map((b) => b.name));
  const read = await br.readBodies(list.map((b) => b.name), largeMesh);
  return read.map(({ name, size, mesh, faces, edges }, i) => {
    let shape = NO_SHAPE;
    const { home } = list[i];
    if (home) {
      [faces, edges] = [unplace(home, faces), unplace(home, edges)];
      if (mesh && tooLarge.has(name)) mesh = { ...mesh, positions: mesh.positions.map((p) => unplace(home, p)) };
    }
    if (mesh) {
      const { positions = [], triangles = [] } = mesh;
      const parted = classifyBodyGeometry(positions, triangles, faces, edges);
      shape = new Shape({ faces, edges, threads: list[i].threads.filter((t) => faces.some((f) => isCut(f, t))) }, { positions, triangles, ...parted });
    }
    const body = { name, volumeMm3: size.volume_mm3 ?? null, areaMm2: size.area_mm2 ?? null, bounds: home && mesh ? boundsOf(mesh.positions) : size.bbox ?? null, shape };
    if (list[i].key && mesh) keepShape(list[i].key, body);
    faceCount.set(name, faces.length);
    volumes.set(name, body.volumeMm3);
    return body;
  });
}

const boundsOf = (points) => ({ min: [0, 1, 2].map((k) => points.reduce((m, p) => Math.min(m, p[k]), Infinity)), max: [0, 1, 2].map((k) => points.reduce((m, p) => Math.max(m, p[k]), -Infinity)) });

/** Part -> its volume when it was last read, null for surfaces. */
const volumes = new Map();

/** Reads parts by their triangles: how they look, and nothing else. */
async function readQuickly(br, list) {
  const meshes = await readMeshes(br, list.map((b) => b.name));
  return Promise.all(
    list.map(async ({ name, threads, home }, i) => {
      let { positions = [], triangles = [] } = meshes[i] ?? {};
      if (home && tooLarge.has(name)) positions = positions.map((p) => unplace(home, p));
      const { faces, triFaceIds, sides, volume, closed } = guessGeometry(positions, triangles);
      // A large mesh may have tiny gaps, which make no surface of a part.
      const solid = closed || (volumes.has(name) ? volumes.get(name) != null : tooLarge.has(name) && !/^Surface/.test(name));
      return { name, volumeMm3: solid ? volume : null, areaMm2: null, bounds: null, shape: new Shape({ faces, edges: [], threads }, { positions, triangles, triFaceIds, sides, lines: [] }) };
    })
  );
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
/** Plane -> { key, frame }; the key names every feature up to the plane, so later ones do not matter. */
let planeFrames = new Map();
async function resolvePlaneFrames(planes) {
  const frames = {};
  const names = [];
  for (const { name, key } of planes) {
    const was = planeFrames.get(name);
    if (was?.key === key) frames[name] = was.frame;
    else names.push(name);
  }
  if (!names.length) return frames;
  try {
    await twin.wait(async (d) => {
      twin.ahead = true;
      const probe = (list) => previewBridge.rehearse([...(d.active_sketch != null ? [['sketch.finish', {}]] : []), ...list.flatMap((name) => [['sketch.create', { plane: name, name: '_frame_probe' }], ['sketch.inspect', {}], ['sketch.cancel', {}]])]);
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
  planeFrames = new Map(planes.map(({ name, key }) => [name, { key, frame: frames[name] }]));
  return frames;
}

/** featureId -> steps the engine needs for it that the feature list leaves out, as of the last look at the model. */
let helpersOf = new Map();
/** Features along with their hidden steps, in the order of the timeline. */
const withHelpers = (ids) => ids.flatMap((id) => [...(helpersOf.get(Number(id)) || []), id]);

/** Sketches the engine made for the faces a feature starts from; they stand right before it. */
const faceSketches = (d) => [d, ...(d?.sections || [])].filter((s) => s?.profiles?.type === 'linked_faces' && s.sketch != null).map((s) => s.sketch);

/** Feature -> its definition. While a sketch is drawn only its own can change. */
let defined = { design: null, map: new Map() };
async function definitions() {
  const own = bridge.memo.get(`timeline.inspect${JSON.stringify({ features: [openSketch] })}`);
  if (own && defined.design === bridge.loaded) for (const f of own.features) defined.map.set(f.id, f);
  else {
    const [all] = await bridge.ask([['timeline.inspect', { features: 'all' }]]);
    defined = { design: bridge.loaded, map: new Map((all?.features || []).map((f) => [f.id, f])) };
  }
  return defined.map;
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
  helpersOf = new Map(Object.entries(tm().parts).map(([id, list]) => [Number(id), [...list]]).filter(([id]) => defs.has(id)));
  for (const f of defs.values()) {
    const d = f.definition || {};
    const own = faceSketches(d);
    if (own.length) helpersOf.set(f.id, [...own, ...(helpersOf.get(f.id) || [])]);
  }
  const autoSketches = new Set([...helpersOf.values()].flat());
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
  const d = await bridge.call('sketch.inspect', { sketch });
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

/** The sketch being edited, as of the last look at the model. */
let openSketch = null;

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

const slots = new Slots();
let pictures = { key: null, list: [] };

async function collectFullState(exact = false) {
  const design = await bridge.inspect();
  openSketch = design.active_sketch ?? null;
  // Everything at once, unless it came along with the change.
  await bridge.ask([['parameters.list', {}], ['config.table', {}], ...(openSketch != null ? [['sketch.inspect', {}]] : [])]);
  if (design?.units) metaState.units = design.units;
  const meta = tm();
  meta.undoDepth = depthOf(design);
  // A change of its own takes the place of what was undone.
  if (meta.undoDepth) activeTab().ahead = null;
  // What was undone and has been replaced by a new step can't be redone.
  if (!design?.redo) meta.gestures = meta.gestures.filter(([, to]) => to <= meta.undoDepth);
  // Asked first: reading the planes below syncs the preview file, which moves the revision on.
  // That sync saves the document too, so the engine's own dirty flag says nothing here.
  const dirty = isChanged(activeTab(), design) || metaState.tabs.some((t) => t.unsaved);
  const timeline = await annotateTimeline(Array.isArray(design?.timeline) ? design.timeline : []);
  const autoIds = new Set(timeline.filter((t) => t.auto).map((t) => t.id));
  // Of the model behind a drawing only the drawing is shown.
  const { bodies: bodySnapshots } = isDrawing() ? { bodies: [] } : await snapshotBodiesFrom(bridge, false, readShapes, { soon: !exact });
  if (bodySnapshots.some((b) => b.rough)) void refine();
  const planeItems = timeline.filter((t) => t.kind === 'construction_plane' && !t.rolled_back && !t.error);
  const marks = twin.marks(bridge, design);
  const order = timeline.map((t) => t.id);
  const frames = await resolvePlaneFrames(
    planeItems.map((t) => ({
      name: t.name,
      key: JSON.stringify([metaState.activeTabId, order.slice(0, order.indexOf(t.id) + 1).map((id) => marks.get(id)), t.inputs, design.params]),
    }))
  );
  const planes = planeItems
    .filter((t) => frames[t.name])
    .map((t) => ({ id: t.id, name: t.name, frame: frames[t.name], hidden: tm().hiddenPlanes.has(t.name) }));

  const [listed, drawing] = await bridge.ask([['parameters.list', {}], ...(openSketch != null ? [['sketch.inspect', {}]] : [])]);
  const params = listed?.parameters || [];
  if (activeTab().type === 'part-studio') activeTab().parts = bodySnapshots.filter((b) => !(b.volumeMm3 <= 0)).map((b) => b.name);
  const configs = isDrawing() ? { active: null, columns: [], rows: [] } : await configurations(timeline);
  activeTab().configs = configs.rows.map(({ id, name }) => ({ id, name }));
  // Other studios can use these without this one being open.
  activeTab().vars = isDrawing() ? [] : params.filter((p) => p.source === 'user').map(({ name, expression, unit, comment }) => ({ name, expression, unit, comment, was: activeTab().vars?.find((v) => v.name === name)?.was }));
  const lookAt = async (list) => {
    const wired = list.filter((d) => d?.wires?.length);
    if (wired.length) await addWires(bridge, wired, syncPreviewFile, PREVIEW_SYNC_FILE);
  };

  let activeSketchDetail = null;
  if (drawing) {
    // The answer stays in memory as it is; marks go on a copy.
    activeSketchDetail = structuredClone(drawing);
    activeSketchDetail.dimText = tm().dimText[openSketch] || {};
    markHelpers(activeSketchDetail, openSketch);
    markUsed(activeSketchDetail, openSketch);
    markPatterns(activeSketchDetail, openSketch);
    markOffsets(activeSketchDetail);
    if (tm().built[openSketch]?.steps) markDrawn(activeSketchDetail);
    await lookAt([activeSketchDetail]);
  }

  // A sketch is read again when it was built again, or when what is noted about it changed.
  const sizes = new Map();
  for (const p of params) if (p.feature != null) sizes.set(p.feature, [...(sizes.get(p.feature) || []), p.name, p.expression]);
  const listOf = (design.sketches || []).filter((s) => !autoIds.has(Number(s.id)));
  const details = new Map();
  const open = [];
  for (const s of listOf) {
    if (s.id === openSketch) continue;
    const key = JSON.stringify(['sketch', metaState.activeTabId, marks.get(s.id) ?? `R${bridge.loaded.last.get(s.id) ?? bridge.revision}`, s, sizes.get(s.name), tm().helpers[s.id], tm().used[s.id], Boolean(tm().built[s.id]?.steps)]);
    const known = findShape(key);
    if (known) details.set(s.id, known);
    else open.push({ id: s.id, key });
  }
  if (open.length) {
    const read = (await bridge.ask(open.map((s) => ['sketch.inspect', { sketch: s.id }]))).map((d) => structuredClone(d));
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
    detail: s.id === openSketch ? activeSketchDetail && 'open' : details.get(s.id)?.shape ?? null,
  }));

  const pictured = JSON.stringify([metaState.activeTabId, design?.revision, design?.active_sketch]);
  let images = pictured === pictures.key ? pictures.list : [];
  if (tm().pictures && pictured !== pictures.key) {
    try {
      await syncPreviewFile();
      const all = await bridge.ask(listOf.map((s) => ['sketch.inspect', { sketch: s.id }]));
      const byId = new Map([...listOf.map((s, i) => [s.id, all[i]]), [openSketch, activeSketchDetail]]);
      images = readImages(PREVIEW_SYNC_FILE, UPLOAD_DIR, (id) => byId.get(id));
      pictures = { key: pictured, list: images };
    } catch (e) {
      console.warn('[images]', e.message);
    }
  }

  return {
    seq: nextId(),
    engine: {
      connected: bridge.ready,
      version: ENGINE,
      backend: 'solidcraft-cli',
    },
    doc: {
      // The engine names a design after the last file it wrote, which may be a working copy.
      name: metaState.displayName,
      path: metaState.currentFilePath,
      dirty,
      revision: design?.revision ?? 0,
      units: design?.units || metaState.units,
      undo: meta.undoDepth,
      redo: design?.redo ?? 0,
      canUndo: Boolean(design?.undo) || canTravel(-1, design),
      canRedo: Boolean(design?.redo) || canTravel(1, design),
      marker: design?.marker ?? 0,
      defaultProjectsDir: metaState.defaultProjectsDir,
      viewing: metaState.viewing,
    },
    tabs: metaState.tabs.map((t) => ({
      id: t.id,
      key: t.key,
      name: t.name,
      type: t.type,
      // What one that takes parts from it can set.
      vars: t.vars?.map(({ name, expression, unit }) => ({ name, expression, unit })) ?? [],
      from: Object.keys(t.from || {}),
      configs: t.configs ?? [],
      parts: t.type === 'part-studio' ? t.parts ?? null : [],
    })),
    activeTabId: metaState.activeTabId,
    activeSketch: design?.active_sketch ?? null,
    activeSketchDetail,
    timeline: slots.get('timeline', isDrawing() ? [] : timeline),
    planes: slots.get('planes', planes),
    hiddenPlanes: [...tm().hiddenPlanes],
    sketches: sketchDetails,
    images: slots.get('images', images),
    bodies: bodySnapshots,
    isolated: tm().isolated,
    folders: slots.get('folders', (design?.timeline_folders || []).map((f) => ({ id: f.id, name: f.name, features: f.features || [] }))),
    params: slots.get('params', isDrawing() ? [] : params),
    props: slots.get('props', tm().props),
    uses: tm().uses,
    configs: slots.get('configs', configs),
    drawing: slots.get('drawing', isDrawing() ? await drawingOf(bridge, meta.sheet, Boolean(meta.drawn)) : null),
    assembly: slots.get('assembly', activeTab().type === 'assembly' ? await assemblyOf(bridge) : null),
    composites: slots.get('composites', tm().composites),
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
  twin.saw(Math.max(0, ...instances.map((o) => o.id), ...joints.map((j) => j.id)));
  const named = new Map(joints.map((j) => [j.id, j.name]));
  calls = { instances: new Map(instances.map((o) => [o.id, o.name])), joints: named, links: (found?.links || []).map((l) => `${named.get(l.a)}, ${named.get(l.b)}`) };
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
  const { bodies } = await snapshotBodiesFrom(bridge, true);
  const boxOf = (own) => boundsOf(bodies.filter((b) => (b.instance === occurrence) === own && b.bounds).flatMap((b) => corners(b.bounds).map((p) => moved(b.place, p))));
  const [mine, rest] = [boxOf(true), boxOf(false)];
  if (!Number.isFinite(mine.min[0]) || !Number.isFinite(rest.min[0]) || [0, 1, 2].some((k) => mine.min[k] >= rest.max[k] - 1e-6 || mine.max[k] <= rest.min[k] + 1e-6)) return;
  const gap = Math.max(5, Math.round((mine.max[0] - mine.min[0]) * 0.2));
  await bridge.execute('occurrence.move', { occurrence, translate: [Math.round(rest.max[0] + gap - mine.min[0]), 0, 0], space: 'world' });
}

/** The table of configurations: rows that set the same variables, and features that not all of them have. */
async function configurations(timeline) {
  const [table] = await bridge.ask([['config.table', {}]]);
  const columns = (table?.targets || [])
    .map(({ key, target }) => (target.param ? { key, label: `#${target.param}`, param: target.param } : target.suppress != null ? { key, label: timeline.find((t) => t.id === target.suppress)?.name ?? key, feature: target.suppress } : null))
    .filter(Boolean);
  return { active: table?.active ?? null, columns, rows: (table?.rows || []).map(({ id, name, values }) => ({ id, name, values })) };
}
/** Keeps the table and the design the same: what was changed in one is changed in the other. */
async function matchConfig(command, params) {
  const [table] = await bridge.ask([['config.table', {}]]);
  if (!table?.active || table.matches) return;
  if (/^config\./.test(command)) {
    if (command === 'config.row' && params.values) await bridge.execute('config.activate', { row: table.active, reply: 'short' });
  } else await bridge.execute('config.update_from_design', {});
}

/** Gives curves in space their points. */
async function addWires(br, details, save, file) {
  if (!details.some((d) => d?.wires?.length)) return;
  try {
    await save();
    const wires = readWires(file);
    for (const d of details) for (const w of d?.wires || []) Object.assign(w, { pts: [w.start, w.end], ...wires[d.id]?.[w.id] });
  } catch (e) {
    console.warn('[wires]', e.message);
  }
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
      const file = br === bridge ? PREVIEW_SYNC_FILE : PREVIEW_WIRES_FILE;
      const open = (await br.inspect())?.active_sketch;
      await br.execute('file.save_as', { path: file, overwrite: true });
      wires = readWires(file)[open];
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
    const run = (s) => br.execute(s.command, { ...fillParts(s.params, parts), ...(name ? { name } : {}) }, { also: LOOK });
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
  const order = ((await bridge.inspect())?.timeline || []).map((t) => t.id);
  for (const id of order.slice(order.indexOf(sketch) + 1)) {
    const ui = tm().featureUi[id];
    if (ui) tm().featureUi[id] = { ...ui, sels: rename(ui.sels, false) };
    const built = tm().built[id];
    if (!built || built.steps) continue;
    const next = { ...built, params: rename(built.params, false) };
    if (JSON.stringify(next) === JSON.stringify(built)) continue;
    await bridge.execute('timeline.redefine', { feature: id, command: next.command, params: next.params }).catch(() => {});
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
  const [old, now] = [tell(was), tell((await placements(bridge)).list)];
  const renamed = [...old].filter(([k, name]) => now.has(k) && now.get(k) !== name).map(([k, from]) => ({ kind: 'body', from, to: now.get(k) }));
  for (const [k, name] of old) if (!now.has(k)) forgetLook(name);
  if (!renamed.length) return;
  const depth = depthOf(await bridge.inspect());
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
  const now = (await bridge.inspect()).bodies || [];
  const used = new Set(now.map((b) => b.name));
  if (!now.some((b) => remade.includes(b.name) || !had.includes(b.name))) return;
  const sizes = new Map([...(await bridge.measure(now.map((b) => b.name).filter((n) => remade.includes(n) || !had.includes(n))))].map(([n, m]) => [n, m.volume_mm3]));
  const calls = [];
  for (const b of now) {
    const kind = sizes.get(b.name) ? 'Part' : 'Surface';
    const plain = b.name.match(/^(Part|Surface) \d+$/)?.[1];
    if (remade.includes(b.name) ? !plain || plain === kind : had.includes(b.name) || plain) continue;
    let n = 1;
    while (used.has(`${kind} ${n}`)) n++;
    const name = `${kind} ${n}`;
    calls.push(['body.rename', { body: b.name, name }]);
    used.add(name);
    if (remade.includes(b.name)) {
      carryName({ kind: 'body', from: b.name, to: name });
      continue;
    }
    if (id != null) (tm().renamed[id] ??= {})[b.name] = name;
  }
  await bridge.run(calls, { also: lookAfter('feature') });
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
    await bridge.execute(job.again.command, job.again.params);
    // Limits have a command of their own.
    let done = 1;
    try {
      for (const [index, l] of (job.limits || []).entries()) done += Boolean(await bridge.execute('joint.limits', { joint: id, index, ...(l ? { min: l[0], max: l[1] } : {}) }));
    } catch (e) {
      await bridge.run(Array(done).fill(['edit.undo', {}]));
      throw e;
    }
    return { joint: id };
  }
  if (job.again) return { ...(await bridge.execute(job.again.command, job.again.params)), component: job.again.params.component };
  const { command, params = {}, before = [], or, steps, setup = [] } = withNames(id, job);
  for (const s of setup) await bridge.execute(s.command, s.params);
  const redefine = async (parts = []) => {
    const run = async (s) => {
      const job = { command: s.command, params: fillParts(s.params, parts) };
      return bridge.execute('timeline.redefine', { feature: id, ...job }).catch((e) => (/is not an? \S+ feature/.test(e.message) ? replaceFeature(id, job) : Promise.reject(e)));
    };
    const r = await run({ command, params }).catch((e) => (or ? run(or).catch(() => Promise.reject(e)) : Promise.reject(e)));
    return { ...r, filled: fillParts(params, parts) };
  };
  if (steps) {
    const old = await redraw(id, steps);
    const now = await bridge.execute('sketch.inspect', { sketch: id });
    await followCurves(id, (old.wires || []).map((w) => w.id), (now.wires || []).map((w) => w.id));
    return { feature: id };
  }
  if (command === 'canvas.decal') {
    const made = await runFeature(bridge, { command, params });
    if (tm().built[id]?.canvas != null) await bridge.execute('canvas.delete', { canvas: tm().built[id].canvas }).catch(() => {});
    await bridge.execute('timeline.delete', { features: [id] });
    return made;
  }
  const had = tm().parts[id] || [];
  const kinds = JSON.stringify(before.map((s) => [s.command, Boolean(s.draw)]));
  const flat = before.some((s) => s.draw && s.command !== 'sketch.create3d');
  if (had.length !== before.length || flat || (tm().partKinds[id] ?? kinds) !== kinds) {
    const at = ((await bridge.inspect())?.timeline || []).findIndex((t) => t.id === (had[0] ?? id));
    await bridge.execute('timeline.roll_to', { position: at });
    const parts = [];
    let r;
    try {
      await runParts(bridge, before, parts);
      await bridge.execute('timeline.roll_to', { position: 'end' });
      r = await redefine(parts);
    } catch (e) {
      await bridge.execute('timeline.roll_to', { position: 'end' }).catch(() => {});
      if (parts.length) await bridge.execute('timeline.delete', { features: parts.map((p) => p.feature) }).catch(() => {});
      throw e;
    }
    if (had.length) await bridge.execute('timeline.delete', { features: had });
    (tm().partsWas[id] ??= []).push(had);
    tm().parts[id] = parts.map((p) => p.feature);
    tm().partKinds[id] = kinds;
    return r;
  }
  const parts = [];
  for (const [i, s] of before.entries()) {
    if (s.draw) await redraw(had[i], s.draw);
    else await bridge.execute('timeline.redefine', { feature: had[i], command: s.command, params: fillParts(s.params, parts) });
    parts.push(s.draw ? await helperSketch(bridge, had[i]) : { feature: had[i] });
  }
  return redefine(parts);
}

/** Puts a feature of another kind in the place of one, under the same id, so that what comes after still finds its faces. */
async function replaceFeature(id, { command, params }) {
  const line = (await bridge.inspect())?.timeline || [];
  const at = line.findIndex((t) => t.id === id);
  const old = await bridge.execute('timeline.inspect', { feature: id });
  const worked = new Set(line.slice(at + 1).filter((t) => !t.error).map((t) => t.id));
  await bridge.execute('timeline.roll_to', { position: at });
  let made;
  try {
    const { feature } = await bridge.execute(command, params);
    made = await bridge.execute('timeline.inspect', { feature });
    await bridge.execute('timeline.delete', { features: [feature] });
  } finally {
    await bridge.execute('timeline.roll_to', { position: 'end' });
  }
  const names = old.definition?.body_names;
  const def = { ...made.definition, type: made.type, id, name: line[at].name };
  if (names?.length && def.body_names) for (const k of ['body_names', 'requested_body_names']) def[k] = def.body_names.map((n, i) => names[i] ?? n);
  await bridge.execute('timeline.delete', { features: [id] });
  await bridge.execute('timeline.roll_to', { position: at });
  const r = await bridge.execute('timeline.add', { feature: def });
  await bridge.execute('timeline.roll_to', { position: 'end' });
  // What lost its hold on the shape looks for it again where it was picked.
  for (const t of (await bridge.inspect())?.timeline || []) {
    const built = tm().built[t.id];
    if (t.error && worked.has(t.id) && built?.command) await bridge.execute('timeline.redefine', { feature: t.id, command: built.command, params: built.params }).catch(() => {});
  }
  return { ...r, remade: names || [] };
}

/** Draws a sketch in space again. Gives it as it was. */
async function redraw(id, steps) {
  const old = await bridge.execute('sketch.inspect', { sketch: id });
  await bridge.execute('sketch.edit', { sketch: id });
  // Curves taken from the model go with their link; deleting the link by its id alone leaves them.
  if (old.links?.length) await bridge.execute('sketch.remove_link', { links: old.links.map((l) => l.id) });
  const ids = (old.wires || []).filter((w) => !w.link).map((w) => w.id);
  if (ids.length) await bridge.execute('sketch.delete', { entities: ids });
  try {
    await drawSteps(bridge, steps);
  } catch (e) {
    await bridge.execute('sketch.cancel', {}).catch(() => {});
    throw e;
  }
  await bridge.execute('sketch.finish', {});
  return old;
}

/** Brings the sync file up to date with the document, from inside a job of the main engine. */
async function syncPreviewFile(br = isDrawing() ? bridge : null, list = null) {
  const d = await bridge.inspect();
  let revKey = `${metaState.activeTabId}:${d.revision};`;
  const noted = br || !list || JSON.stringify(d.metadata?.[STUDIOS_METADATA_KEY]) === JSON.stringify(list) ? '' : JSON.stringify(list);
  if (noted ? syncedPreviewKey === revKey + noted : syncedPreviewKey?.startsWith(revKey)) return;
  revKey += noted;
  const file = ['file.save_as', { path: PREVIEW_SYNC_FILE, overwrite: true }];
  if (br) await br.execute(...file);
  else
    await twin.wait(async () => {
      if (!noted) return previewBridge.execute(...file);
      await previewBridge.run([['document.metadata.set', { key: STUDIOS_METADATA_KEY, value: list }]], { also: LOOK });
      try {
        await previewBridge.execute(...file);
      } finally {
        await previewBridge.run([['edit.undo', {}]], { also: LOOK });
      }
    });
  syncedPreviewKey = revKey;
  rememberFile(PREVIEW_SYNC_FILE, marksOf(bridge, d));
}
/** The preview engine, which holds a copy of the document. */
const twin = new Twin(bridge, previewBridge, PREVIEW_SYNC_FILE, () => syncPreviewFile(bridge), () => isDrawing());

/** For jobs that change the copy in ways undo may not take back. It loads the document again after them. */
const onLoan = (fn) =>
  twin.use(async (d) => {
    try {
      if (d.active_sketch != null) await previewBridge.execute('sketch.finish', {}).catch(() => {});
      return await fn(d);
    } finally {
      twin.drop('it was on loan');
    }
  });

/**
 * Live B-rep preview on the isolated worker: the user's document, undo stack and dirty flag are
 * never touched. `ghost` runs the same shape as its own body, for the translucent tool volume that
 * Add, Remove and Intersect show.
 */
async function computePreview(job) {
  const mine = ++previewSeq;
  const late = () => mine !== previewSeq;
  return twin.use((d) => (late() ? { stale: true } : runPreview(job, d, late)), { keep: true });
}

/** Parts the last preview made or changed. The next one very likely has the same, so they are asked for along with it. */
const likely = new Map();

async function runPreview({ command, params = {}, again = null, always = false, name = null, before = [], or, steps, setup, editing = null, finalPreview = false, ghost = null, iso = 0 }, d, late) {
  const br = previewBridge;
  // A sketch that is open would be finished by the feature, which undo does not take back.
  if (d.active_sketch != null) {
    await br.execute('sketch.finish', {}).catch(() => {});
    twin.drop('a sketch was open');
  }
  const whole = editing && (always || finalPreview) && !steps && !before.length;
  const position = editing && !whole ? editing.position - 1 : null;
  const simple = !before.length && !steps && !setup?.length && !or && command !== 'canvas.decal' && d.active_sketch == null;
  const read = iso ? readShapes : readQuickly;

  let ghostBodies = [];
  if (ghost) {
    try {
      const of = `ghost ${command}`;
      const g = simple ? await twin.show([ghost.command, ghost.params], position, guess(of)) : (await twin.stand(position), await twin.build(() => runFeature(br, { ...ghost, before, setup })));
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
    result = await twin.show(again ? [again.command, again.params] : ['timeline.redefine', { feature: editing.id, command, params }], null, iso ? [] : guess(command));
    result = { ...result, feature: editing.id };
  } else if (simple) {
    result = await twin.show([command, { ...params, ...(name && !editing ? { name } : {}) }], position, iso ? [] : guess(command));
  } else {
    await twin.stand(position);
    result = await twin.build(() => runFeature(br, { command, params, before, or, steps, setup }));
  }
  noteLikely(command, result);
  const { bodies } = await snapshotBodiesFrom(br, true, read);
  let drawn = null;
  let picture = null;
  if (command === 'canvas.decal') {
    await br.execute('file.save_as', { path: PREVIEW_WIRES_FILE, overwrite: true });
    const detail = await br.execute('sketch.inspect', { sketch: result.feature });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    picture = readImages(PREVIEW_WIRES_FILE, UPLOAD_DIR, (id) => (id === result.feature ? detail : null)).find((i) => i.sketch === result.feature) || null;
  }
  const known = new Set(d.timeline.map((t) => t.id));
  const isoCurves = iso ? await isoCurvesOn(br, bodies, iso, (id) => !known.has(id) || id === editing?.id) : [];
  if (steps) {
    drawn = structuredClone(await br.execute('sketch.inspect', { sketch: result.feature }));
    await addWires(br, [drawn], () => br.execute('file.save_as', { path: PREVIEW_WIRES_FILE, overwrite: true }), PREVIEW_WIRES_FILE);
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
const guess = (of) => (likely.get(of) || []).map((body) => ['model.mesh', { body }]);
const noteLikely = (of, r) => likely.set(of, [...(r?.created_bodies || []), ...(r?.changed_bodies || [])]);

/** The parts of the preview that is standing, with their real faces and edges. Taking them over is quick then. */
let reading = null;
async function finePreview() {
  const mine = previewSeq;
  const br = previewBridge;
  // Writing the document for the history gets in between now and then.
  for (let tries = 0; tries < 3 && mine === previewSeq; tries++) {
    const start = await twin.use(async () => mine === previewSeq && twin.standing && { of: twin.standing, at: br.revision, ...(await snapshotBodiesFrom(br, true, readShapes, { probe: true })) }, { keep: true, reads: true });
    if (!start) break;
    // It may become part of the document meanwhile.
    const valid = () => mine === previewSeq && br.revision === start.at && (twin.standing === start.of || twin.taken === start.of);
    const job = readInSteps(br, start.open, valid).then((ok) => ok && br.runSerial(async () => valid() && (await snapshotBodiesFrom(br, true)).bodies));
    reading = job;
    const bodies = await job.finally(() => reading === job && (reading = null));
    if (bodies) return mine === previewSeq ? { bodies } : { stale: true };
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
  return twin.use(async () => {
    await twin.stand(position - 1);
    return (await snapshotBodiesFrom(previewBridge, true)).bodies;
  });
}

/** Bodies as they will be once the open sketch is finished and the later features are back. */
async function finalBodies() {
  return onLoan(async () => {
    await previewBridge.execute('timeline.roll_to', { position: 'end' });
    return (await snapshotBodiesFrom(previewBridge, true)).bodies;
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
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/** File of the app -> { time, data }, packed once. */
const packedFiles = new Map();
async function packedFile(file) {
  const time = fs.statSync(file).mtimeMs;
  if (packedFiles.get(file)?.time !== time) packedFiles.set(file, { time, data: zlib.gzipSync(await fs.promises.readFile(file), { level: 9 }) });
  return packedFiles.get(file).data;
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

/** A file name goes into the projects folder, a full path anywhere. Without one of the endings in `known` it gets `ext`. */
function safeResolveProjectPath(rawPath, ext = '.sc', known = DESIGN) {
  if (!rawPath || typeof rawPath !== 'string') throw new Error('File path is required');
  const full = path.isAbsolute(rawPath) ? path.normalize(rawPath) : path.join(DEFAULT_PROJECTS_DIR, rawPath);
  return !ext || known.test(full) ? full : `${full}${ext}`;
}

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => !e.isDirectory() && /\.(sc|solidcraft|json|step|stp|stl|3mf|obj)$/i.test(e.name))
    .map((e) => {
      const full = path.join(dir, e.name);
      const st = fs.statSync(full);
      return {
        name: e.name,
        path: full,
        size: st.size,
        modifiedAt: st.mtime.toISOString(),
        ext: path.extname(e.name).toLowerCase(),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

async function seedSampleIfEnabled() {
  await bridge.execute('document.units', { units: 'mm' }).catch(() => {});
  if (process.env.SOLIDSHAPE_SAMPLE === '1') {
    await bridge.execute('sketch.create', { plane: 'XY', name: 'Sketch 1' });
    await bridge.execute('sketch.rectangle.center', { center: [0, 0], corner: [30, 20] });
    await bridge.execute('sketch.circle.center', { center: [12, 0], radius: 5 });
    await bridge.execute('sketch.finish');
    await bridge.execute('solid.extrude', { distance: 12, name: 'Extrude 1', body_name: 'Part 1' });
    const edgesRes = await bridge.execute('model.edges', { body: 'Part 1' });
    const edges = edgesRes?.edges || [];
    const topLeft = edges.find((e) => e.mid && e.mid[0] < -25 && e.mid[2] > 10);
    if (topLeft) {
      await bridge.execute('solid.fillet', {
        edges: [{ body: 'Part 1', index: topLeft.index }],
        radius: 4,
        name: 'Fillet 1',
      }).catch(() => {});
    }
    tm().hiddenSketches.add(1);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  res.browser = req.headers['x-browser'] || null;
  res.packed = !isNear(req) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');

  try {
    if (metaState.viewing && req.method === 'POST' && CHANGING.test(pathname)) return sendJson(res, 423, { error: 'This is an older state of the document. Restore it to change it.' });

    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        engineConnected: bridge.ready,
        previewConnected: previewBridge.ready,
        cliFound: Boolean(cliPath),
        defaultProjectsDir: DEFAULT_PROJECTS_DIR,
      });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const state = await bridge.runSerial(() => collectFullState());
      return sendJson(res, 200, state);
    }

    // A browser that missed something asks for it by number.
    if (pathname === '/api/shapes' && req.method === 'POST') {
      const { ids } = await readJsonBody(req);
      res.browser = null;
      return sendJson(res, 200, { bodies: shapesBy(ids || [], slots.slots.values()).map((shape) => ({ shape })) });
    }

    if (pathname === '/api/commands' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const result = await bridge.runSerial(() => bridge.listCommands(q));
      return sendJson(res, 200, { commands: result });
    }

    if (pathname === '/api/preview' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body?.command) return sendJson(res, 400, { error: 'Missing preview command' });
      try {
        const preview = await computePreview(body.params?.path || body.command === 'joint.create' ? await bridge.runSerial(() => withStudio(body)) : body);
        return sendJson(res, 200, preview);
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: withNamesOfTabs(err?.message || String(err)), bodies: null });
      }
    }

    if (pathname === '/api/preview/fine' && req.method === 'POST') return sendJson(res, 200, await finePreview());

    if (pathname === '/api/final' && req.method === 'POST') {
      return sendJson(res, 200, { bodies: await finalBodies() });
    }

    if (pathname === '/api/feature/inspect' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const data = await bridge.runSerial(async () => {
        const info = await bridge.execute('timeline.inspect', { feature: body.feature });
        const d = await bridge.inspect();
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
      const outcome = await bridge.runSerial(async () => {
        const body = await withStudio(asked);
        const d = await bridge.inspect();
        if (d?.active_sketch != null) await bridge.execute('sketch.finish', {});
        let result;
        let id;
        if (body.editing != null) edited(body.editing);
        const before = await bridge.inspect();
        const depth = depthOf(before);
        if (body.editing != null) {
          result = await changeFeature(body.editing, body);
          id = body.editing;
          if (result?.canvas != null) {
            delete tm().featureUi[id];
            delete tm().built[id];
            id = result.feature;
          }
          if (body.name) await (result.joint != null ? bridge.execute('joint.edit', { joint: id, name: body.name }) : bridge.execute('timeline.rename', { feature: id, name: body.name })).catch(() => {});
        } else {
          result = await runFeature(bridge, body, body.name);
          id = result?.feature ?? result?.joint;
          if (result?.joint != null) told.add(`Insert joint : ${body.name}`);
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
        if (body.editing == null) for (const { name } of (await bridge.inspect())?.bodies || []) if (!had.includes(name)) forgetLook(name);
        const state = await collectFullState();
        noteGesture('feature', body.gesture || `feature-${Date.now()}`, depth, state.doc.undo);
        return { result: { ...result, feature: id }, state };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/feature/edit' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const result = await bridge.execute('timeline.edit', {
          feature: body.feature,
          set: body.set || {},
        });
        const state = await collectFullState();
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/parameters' && req.method === 'GET') {
      const result = await bridge.runSerial(() => bridge.execute('parameters.list', {}));
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/parameters' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const studio = body.studio && (metaState.tabs.find((t) => t.key === body.studio)?.name ?? 'Variable Studio');
        told.add(studio ? `${body.action === 'insert' ? 'Insert' : 'Remove'} : ${studio}` : `Edit : Variable #${body.new_name || body.name}`);
        let result;
        const depth = depthOf(await bridge.inspect());
        if (body.action === 'add') {
          result = await bridge.execute('parameters.add', {
            name: body.name,
            expression: body.expression,
            comment: body.comment || '',
          });
        } else if (body.action === 'change') {
          result = await bridge.execute('parameters.change', {
            name: body.name,
            ...(body.expression != null ? { expression: body.expression } : {}),
            ...(body.new_name ? { new_name: body.new_name } : {}),
            ...(body.comment != null ? { comment: body.comment } : {}),
          });
          const v = body.new_name && activeTab().vars?.find((x) => x.name === body.name);
          if (v) Object.assign(v, { name: body.new_name, was: [...(v.was || []), body.name] });
        } else if (body.action === 'delete') {
          result = await bridge.execute('parameters.delete', { name: body.name });
        } else if (body.action === 'insert') {
          const from = metaState.tabs.find((t) => t.key === body.studio && t.type === 'variable-studio');
          if (!from) throw new Error('This Variable Studio was deleted.');
          const own = new Set((await bridge.execute('parameters.list', { filter: 'user' })).parameters.map((p) => p.name));
          const clash = (from.vars || []).filter((v) => own.has(v.name)).map((v) => `#${v.name}`);
          if (clash.length) throw new Error(`${from.name} cannot be inserted: this studio has its own ${clash.join(', ')}.`);
          tm().uses[from.key] = (from.vars || []).map((v) => v.name);
          (activeTab().from ??= {})[from.key] = stateOf(from);
          if (from.vars?.length) result = await bridge.execute('parameters.import', { text: JSON.stringify(from.vars) });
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
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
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
      const outcome = await bridge.runSerial(async () => {
        const depth = tm().undoDepth;
        const way = { 'edit.undo': -1, 'edit.redo': 1 }[command];
        if (way && tm().adopted.at(-1)?.[0] !== depth) {
          const design = await bridge.inspect();
          if (!design?.[way < 0 ? 'undo' : 'redo']) {
            if (!canTravel(way, design) || !(await travel(way))) throw new Error(`Nothing to ${way < 0 ? 'undo' : 'redo'}.`);
            tellOf(command, params);
            return { result: {}, state: await collectFullState() };
          }
        }
        tellOf(command, params);
        if (command === 'material.assign') {
          await bringMaterial(params.material);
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
            ? { kind: 'feature', id: params.feature, from: (await bridge.inspect())?.timeline?.find((t) => t.id === params.feature)?.name, to: params.name }
            : null;
        const steps = /^edit\.(undo|redo)$/.test(command) ? new Set((await bridge.inspect())?.timeline?.map((t) => t.id)) : null;
        const was = activeTab().type === 'assembly' && !steps ? (await placements(bridge)).list : null;
        const run = tm().gestures.find(([from, to]) => (command === 'edit.undo' ? to === depth : command === 'edit.redo' && from === depth));
        const first = command === 'sketch.redefine' && openSketch != null ? await keepOutline(openSketch) : [];
        if (first.length) body.gesture ||= `plane-${Date.now()}`;
        const result = await bridge.run([...first, ...Array(run ? run[1] - run[0] : 1).fill([command, params])], { also: lookAfter(command) });
        if (renaming) {
          tm().renames = tm().renames.filter((r) => r.on);
          tm().renames.push({ ...renaming, depth: depthOf(await bridge.inspect()), on: true });
          carryName(renaming);
        }
        if (was) await followInstances(was);
        if (steps) {
          // Sketches a feature used up show again when it goes, and hide when it comes back.
          const design = await bridge.inspect();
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
        const open = openSketch;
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
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    /** Puts a studio of the document, or another instance of one that is there, into the open assembly. */
    if (pathname === '/api/assembly/insert' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const depth = depthOf(await bridge.inspect());
        let result;
        if (asked.occurrence != null) {
          result = await bridge.execute('occurrence.copy', { occurrence: asked.occurrence });
          told.add('Duplicate instance');
        } else {
          const { params, source } = await withStudio({ params: { path: `@studio:${asked.studio}`, reuse: true, parts: asked.parts ?? null, ...(asked.configuration != null ? { configuration: asked.configuration } : {}) } });
          const from = tabOf(source);
          const config = from.configs?.find((c) => c.id === asked.configuration)?.name;
          const called = asked.parts?.length === 1 ? asked.parts[0] : from.name;
          result = await bridge.execute('component.insert_design', { ...params, name: config ? `${called} ${config}` : called });
          tm().sources[result.component] = source;
          (activeTab().from ??= {})[source] = stateOf(from);
          told.add(`Insert : ${called}`);
        }
        // The first one is what the others are placed against.
        if ((await placements(bridge)).instances.length === 1) await bridge.execute('occurrence.ground', { occurrence: result.occurrence, grounded: true });
        else await setAside(result.occurrence);
        const state = await collectFullState();
        noteGesture('insert', `insert-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const type = body.type || 'part-studio';
      const outcome = await bridge.runSerial(async () => {
        await saveActiveTabSnapshot();
        const taken = new Set(metaState.tabs.map((t) => t.name));
        let count = metaState.tabs.filter((t) => t.type === type).length + 1;
        while (taken.has(`${TAB_NAMES[type]} ${count}`)) count++;
        const newTab = makeTab({ name: body.name || `${TAB_NAMES[type]} ${count}`, type });
        // Onshape puts the new tab right after the one you were on.
        metaState.tabs.splice(metaState.tabs.findIndex((t) => t.id === metaState.activeTabId) + 1, 0, newTab);
        metaState.activeTabId = newTab.id;
        told.add(`Insert new tab : ${newTab.name}`);
        newTab.known = new Map();
        // An assembly starts with nothing but its origin.
        if (type === 'assembly') newTab.meta.hiddenPlanes = new Set(['Top', 'Front', 'Right']);
        touchDocument();
        await bridge.execute('file.new', {});
        await bridge.execute('document.units', { units: metaState.units }).catch(() => {});
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    /** The parts of a studio that was not open yet. */
    if (pathname === '/api/tabs/parts' && req.method === 'POST') {
      const { key } = await readJsonBody(req);
      const state = await bridge.runSerial(async () => {
        const tab = tabOf(key);
        if (tab && tab.type === 'part-studio' && !tab.parts) {
          if (tab.filePath && fs.existsSync(tab.filePath))
            await twin.wait(async () => {
              try {
                await previewBridge.execute('doc.open', { path: tab.filePath });
                const names = ((await previewBridge.inspect()).bodies || []).map((b) => b.name);
                tab.parts = names.length ? [...(await previewBridge.measure(names))].filter(([, m]) => m.volume_mm3).map(([n]) => n) : [];
              } finally {
                twin.drop('it held another studio');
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
      const outcome = await bridge.runSerial(async () => {
        const source = tabOf(key);
        if (!source) throw new Error('There is nothing to draw.');
        const back = activeTab();
        await saveActiveTabSnapshot();
        await freshen(source);
        const names = new Set(metaState.tabs.map((t) => t.name));
        const title = parts?.length === 1 ? parts[0] : source.name;
        let name = `${title} drawing`;
        for (let i = 2; names.has(name); i++) name = `${title} drawing ${i}`;
        const tab = makeTab({ name, type: 'drawing', from: { [key]: stateOf(source) } });
        // Dimensions of the model can be shown only where the design itself is drawn, not a component made from it.
        const alone = source.type === 'part-studio';
        const { file, pick } = alone ? await bringFor(tab, { key, parts, configuration }) : { file: links.bring(source) };
        if (alone) {
          tab.meta.drawn = { key, pick };
          await writeWithDrawings(file, null, tabSnapshotPath(tab.id), { ui: packTabMeta(tab.meta) });
          tab.filePath = tabSnapshotPath(tab.id);
        }
        metaState.tabs.splice(metaState.tabs.indexOf(source) + 1, 0, tab);
        metaState.activeTabId = tab.id;
        try {
          await loadTab(tab);
          if (!alone) {
            const { component } = await bridge.execute('component.insert_design', { path: file, name: source.name, structure: true, ...(configuration != null ? { configuration } : {}) });
            tab.meta.sources[component] = key;
          }
          const made = await bridge.execute('drawing.create', { name, template, projection, standard_views: Boolean(views) });
          // The engine would print the names of the files it works with; what a drawing is filed under is for the user to say.
          const has = new Set((made.sheets[0].title_block_cells || []).map((c) => c.name));
          const texts = Object.entries({ title, reference: '' }).filter(([k]) => has.has(k));
          if (texts.length) await bridge.execute('drawing.sheet.set', { sheet: made.sheets[0].id, title_block_overrides: Object.fromEntries(texts) });
          if (source.type === 'assembly' && !made.sheets[0].tables.length) await bridge.execute('drawing.table.add', { sheet: made.sheets[0].id, kind: 'parts_list' });
          if (alone && dimensions) await modelDimensions(bridge, { sheet: made.sheets[0].id });
          // Undo starts with the drawing as it is now.
          await saveActiveTabSnapshot();
        } catch (e) {
          metaState.tabs.splice(metaState.tabs.indexOf(tab), 1);
          metaState.activeTabId = back.id;
          await loadTab(back);
          throw e;
        }
        told.add(`Insert new tab : ${name}`);
        touchDocument();
        await loadTab(tab);
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    /** Brings the dimensions of the model into the views of a sheet, or into one of them. */
    if (pathname === '/api/drawing/model' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const depth = depthOf(await bridge.inspect());
        const result = await modelDimensions(bridge, asked);
        if (result.added.length) told.add('Insert model dimensions');
        const state = await collectFullState();
        noteGesture('model', `model-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    /** Turns to another sheet. */
    if (pathname === '/api/drawing/sheet' && req.method === 'POST') {
      const { sheet } = await readJsonBody(req);
      const state = await bridge.runSerial(() => {
        tm().sheet = sheet;
        return collectFullState();
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }
    if (pathname === '/api/drawing/measure' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return sendJson(res, 200, await bridge.runSerial(() => measure(bridge, asked)));
    }
    if (pathname === '/api/drawing/line' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return sendJson(res, 200, { line: await bridge.runSerial(() => (asked.hold ? holdAt : pickLine)(bridge, asked)) });
    }
    if (pathname === '/api/drawing/export' && req.method === 'POST') {
      const { name, format, sheet, dpi } = await readJsonBody(req);
      const file = path.join(EXPORT_DIR, crypto.randomUUID(), `${fileName(String(name))}.${format}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await bridge.runSerial(() => bridge.call('drawing.export', { format, path: file, ...(format === 'dxf' ? {} : { stamp: false }), ...(sheet ? { sheet } : {}), ...(format === 'png' ? { dpi } : {}) }));
      return sendJson(res, 200, { path: file, name: path.basename(file) });
    }

    if (pathname === '/api/tabs/import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const back = metaState.activeTabId;
        await saveActiveTabSnapshot();
        const tab = makeTab({ name: String(body.name || 'Import').slice(0, 60) });
        metaState.tabs.splice(metaState.tabs.indexOf(activeTab()) + 1, 0, tab);
        metaState.activeTabId = tab.id;
        await loadTab(tab);
        try {
          await insertShape(body.path, body.file);
        } catch (e) {
          metaState.tabs.splice(metaState.tabs.indexOf(tab), 1);
          metaState.activeTabId = back;
          await loadTab(activeTab());
          throw e;
        }
        tab.known = known(await bridge.inspect());
        told.add(`Import : ${body.file || tab.name}`);
        touchDocument();
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/duplicate' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const from = metaState.tabs.find((t) => t.id === body.id);
        if (!from) throw new Error('Tab not found');
        await saveActiveTabSnapshot();
        const names = new Set(metaState.tabs.map((t) => t.name));
        let name = `Copy of ${from.name}`;
        for (let i = 2; names.has(name); i++) name = `Copy of ${from.name} (${i})`;
        const tab = makeTab({ name, type: from.type, vars: from.vars, from: from.from && { ...from.from }, rev: from.rev });
        told.add(`Insert new tab : ${name}`);
        if (from.filePath && fs.existsSync(from.filePath)) {
          tab.filePath = tabSnapshotPath(tab.id);
          fs.copyFileSync(from.filePath, tab.filePath);
          tab.metaPending = true;
        }
        metaState.tabs.splice(metaState.tabs.indexOf(from) + 1, 0, tab);
        metaState.activeTabId = tab.id;
        touchDocument();
        await loadTab(tab);
        await readPendingMeta(tab);
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/switch' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const targetId = body.id;
      const outcome = await bridge.runSerial(async () => {
        if (targetId === metaState.activeTabId) return { state: await collectFullState() };
        const target = metaState.tabs.find((t) => t.id === targetId);
        if (!target) throw new Error(`Tab not found: ${targetId}`);
        await saveActiveTabSnapshot();
        await showTab(target);
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/rename' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const tab = metaState.tabs.find((t) => t.id === body.id);
      if (tab && body.name?.trim()) {
        const next = body.name.trim().slice(0, 60);
        told.add(`Rename tab : ${tab.name} to ${next}`);
        tab.name = next;
        touchDocument();
      }
      const state = await bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/tabs/close' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        if (metaState.tabs.length <= 1) throw new Error('Cannot close the last tab');
        const idx = metaState.tabs.findIndex((t) => t.id === body.id);
        if (idx === -1) throw new Error('Tab not found');
        const [removed] = metaState.tabs.splice(idx, 1);
        told.add(`Delete tab : ${removed.name}`);
        if (removed.filePath && fs.existsSync(removed.filePath)) {
          try { fs.unlinkSync(removed.filePath); } catch {}
        }
        if (metaState.activeTabId === body.id) {
          const next = metaState.tabs[Math.max(0, idx - 1)];
          await showTab(next);
        }
        // Closing a studio is a change to the document as well.
        activeTab().unsaved = true;
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    // Colours parts: { bodies, color, opacity }; without a colour they look like new ones again.
    if (pathname === '/api/appearance' && req.method === 'POST') {
      const { bodies = [], color = null, opacity = 1, gesture } = await readJsonBody(req);
      if (color != null && !/^#[0-9a-f]{6}$/i.test(color)) return sendJson(res, 400, { error: 'Not a color.' });
      const state = await bridge.runSerial(async () => {
        const depth = tm().undoDepth;
        tellOf('appearance.assign');
        const clear = Math.max(0.05, Math.min(1, Number(opacity) || 1));
        const now = await appearancesIn(bridge);
        for (const n of bodies) for (const old of [tm().bodyColors, tm().bodyOpacity]) delete old[n];
        // An instance in an assembly can look different from its part, which the design has no place for.
        if (activeTab().type === 'assembly') {
          if (color) for (const n of bodies) [tm().bodyColors[n], tm().bodyOpacity[n]] = [color, clear];
          touchDocument();
        } else if (color || bodies.some((n) => now.has(n))) {
          const list = (await bridge.execute('appearance.list')).bodies || {};
          // How it shines stays the way it is.
          const groups = Map.groupBy(bodies, (n) => (clear === 1 && list[n]?.pbr ? JSON.stringify(list[n].pbr) : ''));
          const steps = [...groups].map(([pbr, names]) => ['appearance.assign', { bodies: names, ...(color && { color, opacity: clear, ...(pbr && { pbr: JSON.parse(pbr) }) }) }]);
          await bridge.run(steps, { also: lookAfter('appearance.assign'), all: true });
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
      if (body.displayName && metaState.viewing) return sendJson(res, 423, { error: 'Go back to the current state to rename the document.' });
      if (body.composite && metaState.viewing) return sendJson(res, 423, { error: 'Go back to the current state to change composite parts.' });
      if (body.displayName) renameDocument(String(body.displayName).trim().slice(0, 120));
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
        told.add(`Edit properties : ${body.setProps.name || activeTab().name}`);
      }
      // { id, name, closed, bodies }: without an id a new one, without parts it is dissolved.
      if (body.composite) {
        const { id, ...now } = body.composite;
        const list = tm().composites;
        const old = list.find((c) => c.id === id);
        if (!old) {
          list.push({ id: list.reduce((n, c) => Math.max(n, c.id), 0) + 1, closed: true, ...now });
          told.add(`Insert : ${now.name}`);
        } else if (now.bodies && !now.bodies.length) {
          tm().composites = list.filter((c) => c !== old);
          told.add(`Dissolve : ${old.name}`);
        } else {
          told.add(now.name && now.name !== old.name ? `Rename : ${old.name} to ${now.name}` : `Edit : ${old.name}`);
          Object.assign(old, now);
        }
      }
      if (Object.keys(body).some((k) => k !== 'displayName')) touchDocument();
      const state = await bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/projects' && req.method === 'GET') {
      const dir = url.searchParams.get('dir') || DEFAULT_PROJECTS_DIR;
      const resolved = path.resolve(dir);
      return sendJson(res, 200, {
        dir: resolved,
        defaultDir: DEFAULT_PROJECTS_DIR,
        exists: fs.existsSync(resolved),
        files: listFilesRecursive(resolved),
      });
    }

    if (pathname === '/api/file/new' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const units = body.units || 'mm';
      const outcome = await bridge.runSerial(async () => {
        await settle();
        const old = metaState.tabs;
        await freshDocument(body.name || 'Untitled document', units);
        dropSnapshots(old);
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/file/open' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const filePath = safeResolveProjectPath(body.path, '');
      const outcome = await bridge.runSerial(async () => {
        const name = path.basename(filePath, path.extname(filePath));
        if (SHAPES.test(filePath)) {
          // A model without a history starts a new document; saving never touches the file it came from.
          await replaceDocument(async () => {
            await freshDocument(name);
            await insertShape(filePath);
          });
        } else {
          await settle();
          await openDocument(filePath);
        }
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/file/save' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const target = body.path ? safeResolveProjectPath(body.path) : metaState.currentFilePath || unusedFile(metaState.displayName);
      if (body.path && !body.overwrite && target !== metaState.currentFilePath && fs.existsSync(target)) {
        return sendJson(res, 409, { error: `${path.basename(target)} already exists.`, exists: true });
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const outcome = await bridge.runSerial(async () => {
        const from = metaState.currentFilePath;
        if (from && from.toLowerCase() !== target.toLowerCase()) {
          // The copy goes its own way from here.
          await settle();
          await turnTo(crypto.randomUUID());
          told.add(`Copy of ${path.basename(from)}`);
        }
        await saveDocument(target);
        metaState.currentFilePath = target;
        metaState.displayName = path.basename(target, path.extname(target));
        return { path: target, state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    // Runs on the preview worker, so the document can be worked on meanwhile. With `folder` the file stays there.
    if (pathname === '/api/file/export' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const meta = tm();
      const looks = Object.fromEntries(
        Object.keys({ ...meta.bodyColors, ...meta.bodyOpacity }).map((n) => [n, { color: meta.bodyColors[n] ?? '#8cb8d4', opacity: meta.bodyOpacity[n] ?? 1 }])
      );
      let file = await onLoan(() => exportModel(previewBridge, EXPORT_DIR, { ...body, looks }));
      if (body.folder) {
        const folder = safeResolveProjectPath(body.folder, '');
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
      const allowedExt = /\.(sc|solidcraft|json|step|stp|igs|stl|3mf|obj|glb|usdz|3dm|zip|pdf|svg|png|dxf)$/i;
      if (!allowedExt.test(target)) return sendJson(res, 403, { error: 'Disallowed file extension' });
      const resolved = path.resolve(target);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(resolved))}`,
      });
      // An export is made for one download.
      if (resolved.startsWith(EXPORT_DIR + path.sep)) res.on('finish', () => fs.rm(path.dirname(resolved), { recursive: true, force: true }, () => {}));
      return fs.createReadStream(resolved).pipe(res);
    }

    if (pathname === '/api/history' && req.method === 'GET') {
      return sendJson(res, 200, {
        entries: history.entries.map(({ id, t, what, version }) => ({ id, t, what, version })),
        loose: history.loose(),
      });
    }

    // Gives a state of the document a name: the one now, or an older one.
    if (pathname === '/api/history/version' && req.method === 'POST') {
      const body = await readJsonBody(req);
      await keepNow();
      const entry = await history.then(async () => {
        if (body.id == null && !history.now) throw new Error('There is nothing in this document yet.');
        // A state has one name; the same state again gets a line of its own.
        let id = body.id ?? history.entries.at(-1)?.id;
        const last = history.entries.at(-1);
        if (body.id == null && (!last || last.version || JSON.stringify(last.studios) !== JSON.stringify(history.now.studios))) id = (await history.add('')).id;
        return history.name(id, body.name == null ? null : { name: String(body.name).trim().slice(0, 120) || 'Version', description: String(body.description || '').slice(0, 10000) });
      });
      broadcast({ type: 'history' });
      return sendJson(res, 200, { id: entry.id });
    }

    // Shows an older state, or with id null the current one again. Restoring makes the older one the current one.
    if (/^\/api\/history\/(show|restore)$/.test(pathname) && req.method === 'POST') {
      const { id } = await readJsonBody(req);
      const restore = pathname.endsWith('restore');
      const outcome = await bridge.runSerial(async () => {
        await settle();
        const entry = id == null ? history.now : history.entries.find((e) => e.id === id);
        if (!entry) throw new Error('This change is no longer in the history.');
        const label = entry.version?.name ?? entry.what;
        await loadStudios(entry);
        metaState.viewing = id == null || restore ? null : { id, name: label, t: entry.t };
        if (restore) {
          told.clear();
          told.add(`Restore : ${label}`);
        }
        const dirty = restore || (id == null && history.now.dirty);
        for (const t of metaState.tabs) t.unsaved = dirty;
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/history/forget' && req.method === 'POST') {
      const { doc } = await readJsonBody(req);
      if (history.loose().some((d) => d.doc === doc)) fs.rmSync(history.folder(doc), { recursive: true, force: true });
      return sendJson(res, 200, { loose: history.loose() });
    }

    // Brings back a document that was closed with unsaved work.
    if (pathname === '/api/history/recover' && req.method === 'POST') {
      const { doc } = await readJsonBody(req);
      if (!history.loose().some((d) => d.doc === doc)) return sendJson(res, 404, { error: 'This document is no longer there.' });
      const outcome = await bridge.runSerial(async () => {
        await settle();
        await turnTo(doc);
        await carryOn();
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state }, res);
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/devices' && req.method === 'GET') return sendJson(res, 200, await devices(req));

    if (pathname === '/api/prefs' && req.method === 'GET') return sendJson(res, 200, prefs);

    if (pathname === '/api/prefs' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (typeof body.autoSave === 'boolean') prefs.autoSave = body.autoSave;
      if (Array.isArray(body.materials)) prefs.materials = body.materials.filter((m) => m?.name?.trim() && m.density > 0 && m.density <= 1000).map((m) => ({ name: String(m.name).trim().slice(0, 80), density: Number(m.density) }));
      if (body.keys && typeof body.keys === 'object') prefs.keys = Object.fromEntries(Object.entries(body.keys).filter(([, k]) => Array.isArray(k)).map(([id, k]) => [id, k.map(String).slice(0, 6)]));
      fs.mkdirSync(history.dir, { recursive: true });
      fs.writeFileSync(PREFS_FILE, JSON.stringify(prefs));
      touch();
      broadcast({ type: 'prefs' });
      return sendJson(res, 200, prefs);
    }

    // Questions about the model. They change nothing, so nobody needs the model again.
    if (pathname === '/api/ask' && req.method === 'POST') {
      const { command, params } = await readJsonBody(req);
      if (!READS.test(command || '')) return sendJson(res, 400, { error: `Not a question: ${command}` });
      return sendJson(res, 200, { result: await bridge.runSerial(() => bridge.execute(command, params || {})) });
    }

    // How long each feature takes to build, measured on the second engine so nobody waits for it.
    if (pathname === '/api/times' && req.method === 'POST') {
      const times = await onLoan(async () => {
        await previewBridge.execute('timeline.compute_all', {});
        return ((await previewBridge.inspect())?.timeline || []).map((t) => ({ id: t.id, ms: t.ms ?? null }));
      });
      // A feature takes as long as its hidden steps and itself.
      const ms = new Map(times.map((t) => [t.id, t.ms || 0]));
      for (const [id, list] of helpersOf) for (const h of list) ms.set(id, (ms.get(id) || 0) + (ms.get(h) || 0));
      return sendJson(res, 200, { times: Object.fromEntries(ms) });
    }

    if (fs.existsSync(WEB_DIST)) {
      let filePath = path.join(WEB_DIST, pathname === '/' ? 'index.html' : pathname);
      if (!filePath.startsWith(WEB_DIST)) return sendJson(res, 403, { error: 'Forbidden' });
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(WEB_DIST, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      const head = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        // The names of these files change with what is in them.
        'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      };
      if (res.packed && /^\.(js|css|html|svg)$/.test(ext)) {
        res.writeHead(200, { ...head, 'Content-Encoding': 'gzip' });
        return res.end(await packedFile(filePath));
      }
      res.writeHead(200, head);
      return fs.createReadStream(filePath).pipe(res);
    }

    sendJson(res, 404, { error: 'Web build not found. Run npm --prefix web run build.' });
  } catch (err) {
    if (process.env.SOLIDSHAPE_DEBUG) console.error(err);
    sendJson(res, 500, { error: withNamesOfTabs(err?.message || String(err)) });
  }
});

/** The script of the page as it is built now. A window that runs another one loads itself again. */
function builtScript() {
  try {
    return fs.readFileSync(path.join(WEB_DIST, 'index.html'), 'utf8').match(/\/assets\/index-[^"]+\.js/)?.[0] ?? null;
  } catch {
    return null;
  }
}

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: { threshold: 2048, zlibDeflateOptions: { level: 3 } } });
wss.on('connection', async (ws, req) => {
  ws.browser = new URL(req.url, 'http://localhost').searchParams.get('browser');
  ws.near = isNear(req);
  wsClients.add(ws);
  ws.on('close', () => (wsClients.delete(ws), forgetBrowser(ws.browser)));
  ws.send(JSON.stringify({ type: 'build', text: builtScript() }));
  try {
    const state = await bridge.runSerial(() => collectFullState());
    ws.send(encode({ type: 'state', state }, ws.browser), { compress: !ws.near });
  } catch (err) {
    ws.send(JSON.stringify({ type: 'error', error: err?.message || String(err) }));
  }
});

/** Starts an engine. Its first save of a part loads the writer and takes about a second, which nobody should have to wait for later. */
async function warmUp(br) {
  await br.start();
  const file = path.join(path.dirname(PREVIEW_SYNC_FILE), `warm-${nextId()}.sc`);
  try {
    await br.execute('solid.box', { length: 1, width: 1, height: 1 });
    await br.execute('file.save_as', { path: file, overwrite: true });
  } catch (e) {
    console.warn('[Engine] could not warm up:', e.message);
  }
  await br.execute('file.new', {});
  fs.rmSync(file, { force: true });
}

async function main() {
  if (!cliPath) {
    console.error('[solidshape-server] ERROR: solidcraft-cli not found in bin/');
    process.exit(1);
  }
  await Promise.all([bridge, previewBridge].map(warmUp));
  await bridge.runSerial(() => seedSampleIfEnabled());
  await bridge.runSerial(resume).catch((e) => console.warn('[History] could not carry on:', e.message));
  // The copy loads the document before the first preview needs it.
  await bridge.runSerial(() => twin.wait(() => {})).catch(() => {});
  server.listen(PORT, HOST, () => {
    console.log(`[solidshape-server] Listening on http://${HOST}:${PORT}`);
    console.log(`[solidshape-server] Dual SolidCraft workers active (main + isolated preview)`);
  });
}

async function shutdown() {
  await Promise.race([keepNow(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {});
  await Promise.all([bridge.close(), previewBridge.close()]);
  try { fs.rmSync(TAB_CACHE_DIR, { recursive: true, force: true }); } catch {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
  console.error('[solidshape-server] Startup failed:', err);
  process.exit(1);
});
