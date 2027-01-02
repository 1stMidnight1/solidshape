/** The open document: its tabs, what is remembered of each, and what a request may ask for. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { desk } from '../desks.mjs';
import { inFull, within } from '../files.mjs';
import { History } from '../history.mjs';
import { STUDIOS_KEY as STUDIOS_METADATA_KEY, readOwn, readZip } from '../scfile.mjs';
import { findEngine } from '../engine.mjs';

/** What the app keeps about all documents. */
const DATA_DIR = process.env.SOLIDSHAPE_DATA;
export const TAB_CACHE_DIR = fs.mkdtempSync(path.join(inFull(os.tmpdir()), 'solidshape-tabs-'));
/** Files chosen in the browser, and pictures read back from designs. */
export const UPLOAD_DIR = path.join(TAB_CACHE_DIR, 'uploads');
export const EXPORT_DIR = path.join(TAB_CACHE_DIR, 'exports');

export const cliPath = findEngine();
// The engines work on copies, so they need no other folders.
export const allowPaths = [TAB_CACHE_DIR, DATA_DIR];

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
    /** Sizes in the table of configurations: name the engine gave it -> { feature, key of its field in the dialog, label }. */
    configured: {},
    /** featureId -> mark of what the client worked it out from. */
    sig: {},
    /** Parts the engine did not hand over directly. The next time they are read first, and the other way at once. */
    large: [],
    /** featureId -> sketches that were hidden because it used them. */
    hid: {},
    /** Renamed parts and features, as { depth, kind, id, from, to, on }: undo gives the old name back. */
    renames: [],
    /** Undo depth -> what the dialogs held then, see `keepDialogs`. */
    dialogs: new Map(),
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
    /** The depth a refused change was taken back to: what the engine could redo from there is that change. */
    refused: null,
    /** Something changed while features were rolled back: they have yet to follow it. */
    behind: false,
    /** What this tab takes from others changed: what windows work out from it has yet to follow. */
    late: false,
    /** Feature id -> true where windows work it out from what was picked. */
    follows: {},
    /** Feature id -> milliseconds it last took the engine, where that is worth knowing. */
    took: {},
    /** Slow features that are set aside until the window that made a change has worked them out: { gesture, ids, all }, see `held.mjs`. */
    held: null,
    /** Whether a picture was ever put into this design; only then is it worth looking for them. */
    pictures: false,
  };
}

export const TAB_NAMES = { 'part-studio': 'Part Studio', assembly: 'Assembly', drawing: 'Drawing', 'variable-studio': 'Variable Studio' };
/** A tab. The `id` is new every time a document is opened; the `key` stays, for whatever points at the tab. */
export function makeTab({ id = `ps-${Date.now()}`, name = 'Part Studio 1', type, key, ...rest } = {}) {
  return { id, key: key || crypto.randomUUID().slice(0, 8), name, type: type || 'part-studio', filePath: null, meta: freshTabMeta(), load: crypto.randomUUID().slice(0, 8), ...rest };
}

export const metaState = {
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

export const history = new History(DATA_DIR);
/** Files of the studios others take parts from; set when the document is opened. */
export let links = null;
export const useLinks = (l) => (links = l);
/** What the host allows and holds for every document: the user's own materials, { name, density }, and the folders that can be reached. */
/** Person -> their own materials, and the folders of the host that are open to them; the first one is theirs. */
export const people = new Map();
/** Who asks, as the front server says it. */
export const personOf = (req) => {
  const [id, name, picture] = String(req.headers['x-solidshape-user'] ?? '').split(' ');
  return id ? { id, name: decodeURIComponent(name ?? ''), picture: Number(picture) || null } : null;
};
export const took = [];

/** Commands that reach beyond the document: files of the host, other programs, the engine itself. They are not for browsers. */
const FAMILIES = /^(sketch|solid|surface|sheet|timeline|edit|body|occurrence|component|joint|assembly|drawing|canvas|material|appearance|config|selection|parameters|face|inspect|model|plane|axis|point|construct|pattern|section|frame|mesh)\./;
const ALSO = new Set(['document.units', 'file.export_face_dxf']);
const FILE = /[\\/]|^[a-z]:|\.(sc|step|stp|iges|igs|stl|obj|3mf|glb|usdz?|3dm|dxf|dwg|svg|pdf|png|jpe?g|csv|json|xml|html?|txt|dat|ts|js|py)$/i;
const realName = (file) => {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return path.resolve(file);
  }
};
/** Commands read and write files. For a browser those are the ones it sent here and those that studios take parts from. */
function checkFiles(what) {
  if (!what || typeof what !== 'object') return;
  for (const [key, v] of Object.entries(what)) {
    if (/^(path|file|folder)$/.test(key) && typeof v === 'string' && FILE.test(v) && !v.startsWith('@studio:') && !within(realName(v), [UPLOAD_DIR, realName(UPLOAD_DIR), path.join(history.folder(), 'links'), realName(path.join(history.folder(), 'links'))]))
      throw Object.assign(new Error('This file is not available.'), { status: 403 });
    checkFiles(v);
  }
}
/** Refuses such commands, and paths to what the app keeps about other documents, wherever in a request they stand. */
export function checkAsked(what) {
  if (typeof what === 'string') {
    if (/^\\\\[?.]\\/.test(what)) throw Object.assign(new Error('This file is not available.'), { status: 403 });
    if (!/^([a-z]:|[\\/](?![\\/])|\.)/i.test(what)) return;
    // Folders can be reached through links, so both are compared by their real names too.
    const inside = (dir) => within(realName(what), [dir, realName(dir)]);
    if ((inside(DATA_DIR) || within(what, [DATA_DIR])) && !inside(path.join(history.folder(), 'links'))) throw Object.assign(new Error('This file is not available.'), { status: 403 });
  } else if (what && typeof what === 'object') {
    const { command } = what;
    if (typeof command === 'string') {
      if (!FAMILIES.test(command) && !ALSO.has(command)) throw Object.assign(new Error(`Not available: ${command}`), { status: 403 });
      checkFiles(what.params);
    }
    for (const v of Object.values(what)) checkAsked(v);
  }
}

/** The tab the running job is about, and those that belong with it: the document's, or those of an older state of it. */
export const activeTab = () => desk.tab;
export const tabsHere = () => desk.old?.tabs ?? metaState.tabs;
/** A state of a tab from the history knows the same parts as the tab it is a state of. */
export const homeOf = (tab = activeTab()) => tab.as ?? tab.id;
export const isDrawing = (tab = activeTab()) => tab?.type === 'drawing';
export function tm() {
  return activeTab().meta;
}

/** Files saved before the studio's data had a place of its own keep it in the engine's design properties. */
const UI_METADATA_KEY = 'app.solidshape.ui';

/** What a file keeps of a studio. Undo steps are not part of the file, so neither is how they are grouped. */
export function packTabMeta({ partsWas, gestures, undoDepth, refused, adopted, renames, dialogs, held, ...meta }) {
  return { ...meta, hiddenBodies: [...meta.hiddenBodies], hiddenSketches: [...meta.hiddenSketches], hiddenPlanes: [...meta.hiddenPlanes] };
}
/** The studio's data in a file: { id, ui, studios }. SolidCraft drops it when it saves the file, but keeps the list of studios. */
export async function ownData(file) {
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
export function recalled(id, file, key) {
  try {
    const dir = history.folder(id);
    const { mark } = JSON.parse(fs.readFileSync(path.join(dir, 'now.json'), 'utf8')).studios.find((s) => s.key === key);
    const kept = path.join(dir, `${mark}.sc`);
    const { ui } = readOwn(kept);
    const featuresOf = (f) => new Map(JSON.parse(readZip(f).get('document.json')().toString()).features.map((x) => [String(x.id), JSON.stringify(x)]));
    const [was, now] = [featuresOf(kept), featuresOf(file)];
    for (const map of ['featureUi', 'built', 'sig', 'follows', 'renamed', 'hid', 'dimText', 'helpers', 'dropped', 'patterns', 'used'])
      for (const f of Object.keys(ui[map] || {})) if (was.get(f) !== now.get(f)) delete ui[map][f];
    return ui;
  } catch {
    return undefined;
  }
}
export function unpackTabMeta(saved) {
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

/** Opens in the engine what another build of it saved takes long, as everything is built again. A copy that this one saved opens at once. */
export const WARM_DIR = path.join(DATA_DIR, 'warm');

/** How the directions of a pattern in a sketch are given. */
export const WAYS = ['direction', 'direction2', 'dir', 'dir2', 'reversed', 'reversed2', 'alignment', 'alignment2'];
