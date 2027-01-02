/** Opens states of a studio with the shapes that are known from others, see `solved.mjs`. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { marksOf, nextId, recallFile, rememberFile } from '../cache.mjs';
import { at, desk, hasDocument, later, thisDesk } from '../desks.mjs';
import { ENGINE, ownEngine, reuses } from '../engine.mjs';
import { about, alike, lend, shared } from '../solved.mjs';
import { TAB_CACHE_DIR, WARM_DIR, history, isDrawing, metaState } from './base.mjs';
import { written } from './previews.mjs';
import { working } from './saving.mjs';
import { deskWith } from './tabs.mjs';

/** The build of the engine that runs here, as it writes it into files with shapes. */
let engine = null;
export const learnEngine = (file) => void (engine ??= about(file)?.engine ?? null);

/** States of one studio that are kept with their shapes. */
const MOST = 12;
const nameFor = (key, mark) => `${ENGINE}${ownEngine() ? '+' : ''}-${key ? `${key}-` : ''}${mark}`;
/** Where a file of this content goes with its shapes. */
export const warmFile = (data, key = null) => path.join(WARM_DIR, `${nameFor(key, crypto.createHash('sha1').update(data).digest('hex'))}.sc`);
/** The states of a studio that were kept so, the one wanted last first. */
function kept(key) {
  const names = fs.existsSync(WARM_DIR) ? fs.readdirSync(WARM_DIR).filter((n) => n.startsWith(nameFor(key, ''))) : [];
  const files = names.map((n) => path.join(WARM_DIR, n)).map((file) => ({ file, t: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 }));
  return files.sort((a, b) => b.t - a.t).map(({ file }) => file);
}

async function put(file, to, marks, key) {
  await fs.promises.mkdir(WARM_DIR, { recursive: true });
  await fs.promises.rename(file, to);
  rememberFile(to, marks);
  if (key) for (const old of kept(key).slice(MOST)) fs.rmSync(old, { force: true });
  return to;
}
/** Keeps the studio at a desk with its shapes, for the next time this state or one like it is wanted. With `inside` a job of its main engine waits for it. */
export async function keepSolved(d, to, inside = false) {
  const copy = path.join(TAB_CACHE_DIR, `_warm-${nextId()}.sc`);
  let marks = new Map();
  await d.twin[inside ? 'wait' : 'use'](() => d.copy.execute('file.save_as', { path: copy, overwrite: true }), { aside: true, first: (design) => (marks = marksOf(d.bridge, design)) });
  return put(copy, to, marks, d.tab?.key);
}
/** The same for an older state that took long to open, unless the window went on to another one. */
export function keepLater(d) {
  const { tab } = d;
  const go = () => {
    if (!tab.warm || d.tab !== tab || d.closed) return;
    if (d.asked || d.refining) return void later(go, 1000).unref();
    const to = tab.warm;
    tab.warm = null;
    void keepSolved(d, to).catch((e) => console.warn('[Shapes]', e.message));
  };
  later(go, 3000).unref();
}

/** A version was made of the present state. People look at those again, so a larger one is kept with its shapes while it is there. */
export function keepVersion(d) {
  const { tab, bridge } = d;
  const { revision } = bridge;
  if (!tab.key || !tab.mark || isDrawing(tab) || d.saveTook < 100) return;
  const keep = async () => {
    if (d.tab !== tab || d.closed || bridge.revision !== revision || d.sketch != null) return;
    const to = warmFile(await fs.promises.readFile(history.file(tab.mark)), tab.key);
    if (!fs.existsSync(to)) await keepSolved(d, to);
  };
  later(() => void keep().catch((e) => console.warn('[Shapes]', e.message)), 2000).unref();
}

/** What tells the builds of the features in a file. Of one that an earlier process wrote nothing is known but that they are its own. */
function marksIn(file) {
  const marks = recallFile(file);
  if (marks) return marks;
  const n = nextId();
  const own = new Map(about(file).ids.map((id) => [id, `${id}:F${n}`]));
  rememberFile(file, own);
  return own;
}

/** What the engines of a desk have built since they were started: the rows of each design. */
const built = new WeakMap();
export function noteBuilt(file, { proc } = desk.bridge) {
  if (!reuses()) return;
  const rows = proc && about(file)?.rows;
  if (rows) built.set(proc, [rows, ...(built.get(proc) ?? [])].slice(0, 50));
}
const inEngine = (rows, { proc } = desk.bridge) => Math.max(0, ...(built.get(proc) ?? []).map((was) => shared(rows, was)));

/**
 * The present state of a studio: { d, file, is }. `file` is where it stands as it is now, null where the last changes are
 * in no file yet. `d` is the desk that has it open, if memory is not too short for one.
 */
function presentOf(key) {
  const d = working().find((x) => x.tab.key === key && x !== thisDesk() && x.sketch == null);
  if (!d) {
    const file = metaState.tabs.find((t) => t.key === key && !deskWith(t))?.filePath;
    const is = file && about(file);
    return is ? { d: null, file, is } : null;
  }
  const { tab, bridge } = d;
  const files = [
    written(d, false) && d.aheadFile,
    d.present?.load === tab.load && d.present.revision === bridge.revision && d.present.file,
    !tab.unsaved && tab.savedRevision === bridge.revision && (metaState.fileTab === tab ? metaState.currentFilePath : tab.filePath),
  ].filter((x) => x && about(x));
  const file = files.find((x) => about(x).engine === engine) ?? files[0] ?? null;
  const noted = d.noted?.load === tab.load && d.noted.revision === bridge.revision ? d.noted.is : null;
  return { d, file, is: file ? about(file) : noted };
}
/** Writes that state with its shapes. What is in a file already can be used the next time too. */
async function solvePresent({ d, file }) {
  const { tab, bridge } = d;
  const { load } = tab;
  const { revision } = bridge;
  if (file && !file.startsWith(d.folder)) return keepSolved(d, warmFile(await fs.promises.readFile(file), tab.key), true);
  const to = await keepSolved(d, path.join(d.folder, 'present.sc'), true);
  d.present = { file: to, load, revision };
  return to;
}

/**
 * A state the studio was in a while ago is written with its shapes by the second engine there, which went through it and
 * still has all of it. Then it takes up the present state again.
 */
async function solveBeside(d, file, to) {
  const { copy, twin } = d;
  const [now, solved] = [0, 1].map(() => path.join(d.folder, `beside-${nextId()}.sc`));
  let marks;
  let said;
  const there = new Promise((r) => (said = r));
  const { done } = await twin.start(async () => {
    try {
      await copy.execute('file.save_as', { path: now, overwrite: true, cache: false, preview: false });
      try {
        await copy.execute('doc.open', { path: file });
        marks = new Map([...marksOf(copy, await copy.inspect())].map(([id, mark]) => [id, twin.alias.get(mark) ?? mark]));
        await copy.execute('file.save_as', { path: solved, overwrite: true });
        said(put(solved, to, marks, d.tab.key));
      } finally {
        await copy.execute('doc.open', { path: now }).catch(() => twin.drop('the present state could not be opened again'));
        // It is compared anew before it is used.
        Object.assign(twin, { ahead: true, at: null, known: null });
      }
    } finally {
      fs.rmSync(now, { force: true });
    }
  });
  // Nobody has to wait for the way back.
  return Promise.race([there, done.then(() => there)]);
}

/**
 * Opens `file`, a state of the studio `tab`, in the engines of this desk, where shapes of it are known. `open` opens a
 * path. `more` are other files that may have some. Gives what the engine said, or null when nothing helps.
 */
export async function openLent(tab, file, open, more = []) {
  if (!engine || !tab.key || isDrawing(tab)) return null;
  const want = about(file);
  if (!want?.rows.length || want.engine === engine) return null;
  // An engine that takes up what it built before gets along with features missing in between, others only at the end.
  const near = reuses() ? shared : alike;
  const score = (is) => (is.rest !== want.rest ? (reuses() ? near(want.rows, is.rows) : 0) : alike(want.rows, is.rows) === want.rows.length ? Infinity : near(want.rows, is.rows));
  const main = presentOf(tab.key);
  let best = { from: null, n: 1 };
  for (const from of [main?.file, ...more, ...kept(tab.key)]) {
    const is = from && about(from);
    if (is?.engine !== engine) continue;
    const n = score(is);
    if (n > best.n) best = { from, n };
  }
  if (main?.d && best.n !== Infinity && !(main.is && score(main.is) === Infinity) && inEngine(want.rows) < want.rows.length && inEngine(want.rows, main.d.copy) === want.rows.length && hasDocument()) {
    const to = warmFile(await fs.promises.readFile(file), tab.key);
    const done = await at(main.d, () => solveBeside(main.d, file, to)).catch((e) => console.warn('[Shapes]', e.message));
    if (done) return open(done);
  }
  // The present state is written with its shapes if that is closer than all there is.
  if (main?.d && main.is?.engine !== engine && (!main.is || score(main.is) > best.n) && hasDocument()) {
    try {
      const from = await at(main.d, () => solvePresent(main));
      const n = score(about(from));
      if (n > best.n) best = { from, n };
    } catch (e) {
      console.warn('[Shapes]', e.message);
    }
  }
  const { from, n } = best;
  if (reuses() && n !== Infinity && inEngine(want.rows) >= n) return n > 1 ? open(file) : null;
  if (!from) return null;
  const live = main?.d && main.file === from ? marksOf(main.d.bridge, await main.d.bridge.inspect()) : null;
  const marks = live ?? marksIn(from);
  if (from.startsWith(WARM_DIR)) {
    fs.utimesSync(from, new Date(), new Date());
    rememberFile(from, marks);
  }
  // Next to the file itself, as links to others are told from there.
  const to = path.join(path.dirname(file), `_lent-${nextId()}.sc`);
  try {
    const whole = n === Infinity || !reuses();
    if (!(await lend(whole ? file : from, from, to, marks))) return null;
    const res = await open(to);
    return whole ? res : await open(file);
  } finally {
    // The second engine may still be reading it.
    void desk.copy.runSerial(() => fs.rmSync(to, { force: true })).catch(() => {});
  }
}
