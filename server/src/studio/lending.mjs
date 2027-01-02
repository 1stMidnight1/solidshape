/** Opens states of a studio with the shapes that are known from others, see `solved.mjs`. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { marksOf, nextId, recallFile, rememberFile } from '../cache.mjs';
import { at, desk, hasDocument, later, thisDesk } from '../desks.mjs';
import { ENGINE, ownEngine, reuses } from '../engine.mjs';
import { about, alike, lend, shared } from '../solved.mjs';
import { TAB_CACHE_DIR, WARM_DIR, isDrawing, metaState } from './base.mjs';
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

/** Keeps the studio at a desk with its shapes, for the next time this state or one like it is wanted. With `inside` a job of its main engine waits for it. */
export async function keepSolved(d, to, inside = false) {
  const copy = path.join(TAB_CACHE_DIR, `_warm-${nextId()}.sc`);
  let marks = new Map();
  await d.twin[inside ? 'wait' : 'use'](() => d.copy.execute('file.save_as', { path: copy, overwrite: true }), { aside: true, first: (design) => (marks = marksOf(d.bridge, design)) });
  await fs.promises.mkdir(WARM_DIR, { recursive: true });
  await fs.promises.rename(copy, to);
  rememberFile(to, marks);
  if (d.tab?.key) for (const file of kept(d.tab.key).slice(MOST)) fs.rmSync(file, { force: true });
  return to;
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
export function noteBuilt(file) {
  const { proc } = desk.bridge;
  const rows = proc && about(file)?.rows;
  if (rows) built.set(proc, [rows, ...(built.get(proc) ?? [])].slice(0, 20));
}
const inEngine = (rows) => Math.max(0, ...(built.get(desk.bridge.proc) ?? []).map((was) => shared(rows, was)));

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
  return { d, file, is: file && about(file) };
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
