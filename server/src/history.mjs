import fs from 'node:fs';
import path from 'node:path';
import { compact, writeWhole } from './scfile.mjs';

const MINUTE = 60e3;
const DAY = 24 * 60 * MINUTE;
/** How far apart kept changes are, by age. Named versions always stay. */
const SPACING = [
  [DAY, 0],
  [7 * DAY, 10 * MINUTE],
  [60 * DAY, 60 * MINUTE],
  [Infinity, DAY],
];
/** Documents that were never saved to a file are kept this long. */
const LOOSE = 30 * DAY;

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * What a document was like after every change. Each document has a folder with
 * - `now.json`: its last state, to carry on from after a crash or restart,
 * - `log.jsonl`: one line for each change, only ever added to,
 * - `<mark>.sc`: the studios, a few KB each; a studio that did not change is not written again.
 */
export class History {
  constructor(dir) {
    this.dir = dir;
    this.doc = null;
    this.entries = [];
    this.now = null;
    /** Marks of the studios that are on disk. */
    this.have = new Set();
    this.queue = Promise.resolve();
  }

  folder(doc = this.doc) {
    return path.join(this.dir, doc);
  }
  file(mark) {
    return path.join(this.folder(), `${mark}.sc`);
  }

  /** Turns to a document; its past is read if it has one. */
  use(doc) {
    this.doc = doc;
    this.entries = [];
    this.now = readJson(path.join(this.folder(), 'now.json'));
    this.have = new Set();
    try {
      for (const f of fs.readdirSync(this.folder())) if (f.endsWith('.sc')) this.have.add(f.slice(0, -3));
      for (const line of fs.readFileSync(path.join(this.folder(), 'log.jsonl'), 'utf8').split('\n')) if (line) this.read(line);
    } catch {}
  }
  read(line) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      // The last line of a log that was cut off.
      return;
    }
    if (e.of == null) this.entries.push(e);
    else {
      const about = this.entries.find((x) => x.id === e.of);
      if (about) about.version = e.version;
    }
  }

  /** The document that was open last. */
  last() {
    return readJson(path.join(this.dir, 'open.json'))?.doc ?? null;
  }

  /** One after the other, so that a line never gets ahead of the files it speaks of. */
  then(work) {
    const next = this.queue.then(work);
    this.queue = next.catch((e) => console.warn('[History]', e.message));
    return next;
  }

  /** Keeps a studio and returns its mark. */
  async keep(file, own) {
    const { mark, data } = await compact(file, own);
    if (!this.have.has(mark)) {
      await fs.promises.mkdir(this.folder(), { recursive: true });
      await writeWhole(this.file(mark), data);
      this.have.add(mark);
    }
    return mark;
  }

  /** The state to carry on from; with `what`, a line in the history too. */
  async write(now, what) {
    await fs.promises.mkdir(this.folder(), { recursive: true });
    this.now = now;
    await writeWhole(path.join(this.folder(), 'now.json'), JSON.stringify(now));
    if (what) await this.add(what);
  }
  async add(what) {
    const { studios, active, units, undo } = this.now;
    const entry = { id: (this.entries.at(-1)?.id ?? 0) + 1, t: Date.now(), what, studios, active, units, undo };
    this.entries.push(entry);
    await this.append(entry);
    if (entry.id % 100 === 0) await this.thin();
    return entry;
  }
  append(line) {
    return fs.promises.appendFile(path.join(this.folder(), 'log.jsonl'), `${JSON.stringify(line)}\n`);
  }
  /** Marks this document as the one to open next time. */
  async opened() {
    await fs.promises.mkdir(this.dir, { recursive: true });
    await writeWhole(path.join(this.dir, 'open.json'), JSON.stringify({ doc: this.doc }));
  }

  /** A studio as it was in a line. The first documents had no keys yet. */
  studioIn(entry, { key, name }) {
    return entry.studios.find((s) => (s.key ? s.key === key : s.name === name));
  }

  /**
   * The states of a studio that undo goes back through, the present one last.
   *
   * The engine forgets its undo steps when another studio is opened; the history has them all, but also what was
   * undone since. So each line says in `undo` how many steps the engine had then and since which `load` of the studio,
   * and `to` which line undo went by means of the history if that load began so.
   */
  trail(tab) {
    const { key } = tab;
    const last = this.entries.at(-1)?.id;
    if (!this.trails || this.trails.last !== last || this.trails.doc !== this.doc) this.trails = { last, doc: this.doc, of: new Map() };
    let stack = this.trails.of.get(key);
    if (stack) return stack;
    stack = [];
    const loads = new Set();
    for (const e of this.entries) {
      const s = this.studioIn(e, tab);
      if (!s || (stack.length && e.studios[e.active] !== s)) continue;
      const { load = null, depth = 0, to = null } = e.undo ?? {};
      if (!load) {
        // Lines from before there was `undo` are told apart by what they hold.
        const mark = (x) => this.studioIn(x, tab).mark;
        const at = stack.findIndex((x) => mark(x) === s.mark);
        if (at < 0) stack.push(e);
        else stack.length = at + 1;
        continue;
      }
      const top = () => (stack.at(-1)?.undo?.load === load ? stack.at(-1).undo.depth : -1);
      while (top() > depth) stack.pop();
      // The engine counts no further than about a hundred steps.
      if (top() === depth && depth < 100) stack.pop();
      else if (top() < 0) {
        const there = to == null ? null : this.entries.find((x) => x.id === to);
        const at = stack.indexOf(there);
        if (at >= 0) stack.length = at + 1;
        else if (there) stack.push(there);
        // Back where this load began.
        if (!depth && (there || (loads.has(load) && stack.length))) continue;
      }
      stack.push(e);
      loads.add(load);
    }
    this.trails.of.set(key, stack);
    return stack;
  }

  /** The lines of the steps that the engine itself can redo at `depth`. */
  undone(load, depth, count) {
    const at = [];
    for (const e of this.entries) if (e.undo?.load === load && e.undo.depth > depth && e.undo.depth <= depth + count) at[e.undo.depth] = e;
    return at.filter(Boolean);
  }

  /** Names a state, or takes its name away with null. */
  async name(id, version) {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) throw new Error('This change is no longer in the history.');
    entry.version = version ? { ...entry.version, t: entry.version?.t ?? Date.now(), ...version } : undefined;
    await this.append({ of: id, version: entry.version });
    return entry;
  }

  /** The further back, the fewer changes stay. */
  async thin() {
    const t0 = Date.now();
    let next = Infinity;
    const stay = [];
    for (const e of [...this.entries].reverse()) {
      const gap = SPACING.find(([age]) => t0 - e.t < age)[1];
      if (!e.version && e !== this.entries[0] && e !== this.entries.at(-1) && next - e.t < gap) continue;
      next = e.t;
      stay.unshift(e);
    }
    if (stay.length < this.entries.length) {
      this.entries = stay;
      await writeWhole(path.join(this.folder(), 'log.jsonl'), stay.map((e) => `${JSON.stringify(e)}\n`).join(''));
    }
    const used = new Set([...stay, this.now].flatMap((e) => (e?.studios || []).map((s) => s.mark)));
    for (const mark of [...this.have]) {
      if (used.has(mark)) continue;
      this.have.delete(mark);
      await fs.promises.rm(this.file(mark), { force: true });
    }
  }

  /** Documents that have unsaved work, or no file at all. */
  loose() {
    const out = [];
    let docs = [];
    try {
      docs = fs.readdirSync(this.dir, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {}
    for (const d of docs) {
      const now = readJson(path.join(this.dir, d.name, 'now.json'));
      if (!now || d.name === this.doc || (now.path && !now.dirty)) continue;
      if (!now.path && Date.now() - now.t > LOOSE) fs.rmSync(path.join(this.dir, d.name), { recursive: true, force: true });
      else out.push({ doc: d.name, name: now.name, path: now.path, t: now.t });
    }
    return out.sort((a, b) => b.t - a.t);
  }
}
