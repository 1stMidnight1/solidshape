/**
 * Remembers what the engine computed, so that after a change only what is new is read from it and
 * sent to the browser.
 *
 * The engine notes how long each feature took to build. That number is new whenever the feature is
 * built again, and comes back with undo. Together with the size, area and centre of a part it says
 * whether the part is still the one that was read before.
 */
import fs from 'node:fs';
import { frame, packMesh } from './pack.mjs';

let last = Date.now();
/** Numbers that go up, also from one start of the server to the next. */
export const nextId = () => (last += 1);
/** For a process that waited: its numbers must lie above those of the one that had the document before. */
export const renumber = () => (last = Math.max(last, Date.now()));

/** Something large that is written once and sent once. In JSON it is only its number. The triangles of a part come as `mesh` (see pack.mjs). */
export class Shape {
  constructor(data, mesh = null, json = JSON.stringify(data)) {
    this.id = nextId();
    this.json = json;
    this.mesh = Buffer.isBuffer(mesh) ? mesh : mesh && packMesh(mesh);
    this.faces = data?.faces;
    this.size = this.json.length + (this.mesh?.length ?? 0);
  }
  toJSON() {
    return this.id;
  }
}

/* ------------------------------------------------------------------ marks of features */

/** File -> { time, size, marks }: a design does not keep the times, so they are looked up when it is loaded again. */
const files = new Map();

export function rememberFile(path, marks) {
  const s = fs.statSync(path);
  files.delete(path);
  files.set(path, { time: s.mtimeMs, size: s.size, marks });
  if (files.size > 100) files.delete(files.keys().next().value);
}

/** What `rememberFile` noted, unless something else is in the file now. */
export function recallFile(path) {
  const f = files.get(path);
  const s = f && fs.statSync(path, { throwIfNoEntry: false });
  return s && s.mtimeMs === f.time && s.size === f.size ? f.marks : null;
}

/** Mark -> the number that stands for it, and the other way round. */
const tags = new Map();
const marked = new Map();
/**
 * A time for a feature whose shapes are lent, which the engine keeps and gives back. The engine measures in steps of a
 * ten-thousandth of a millisecond and these lie in between, so the feature can be told by it from any that was built.
 */
export function tagOf(mark) {
  let n = tags.get(mark);
  if (!n) {
    // All but the multiples of a thousand.
    n = tags.size + 1 + Math.floor(tags.size / 999);
    tags.set(mark, n);
    marked.set(n, mark);
  }
  return n / 1e7;
}
const tagged = (ms) => marked.get(Math.round(ms * 1e7));

let loads = 0;
/** For a design that was just put into an engine. */
export const loaded = (path = null) => ({ n: ++loads, marks: path && recallFile(path), seen: new Set(), last: new Map(), vague: new Map(), touched: new Set(), fresh: false, undone: false, open: null, at: null });

/**
 * Two builds of a small feature can take the same time to the digit. A time that comes up again without undo
 * tells nothing, and neither does one that stays while its own feature is changed.
 */
export function noteWrite(bridge, command, params) {
  const l = bridge.loaded;
  if (!l) return;
  if (/^edit\.(undo|redo)$/.test(command)) l.undone = true;
  else {
    l.fresh = true;
    for (const id of [params?.feature, params?.sketch, l.open]) if (typeof id === 'number') l.touched.add(id);
    // These build parts that came from another design anew, and it is not said which feature that is.
    if (/^component\.(relink|update_links)$/.test(command)) for (const id of l.last.keys()) l.touched.add(id);
  }
}
function watch(l, design) {
  if (l.fresh) {
    for (const t of design.timeline) {
      if (!t.ms) continue;
      const mark = `${t.id}:${t.ms}`;
      const same = l.last.get(t.id) === mark;
      if (same ? l.touched.has(t.id) : l.seen.has(mark) && !l.undone) l.vague.set(mark, nextId());
    }
  } else if (l.undone) {
    // It cannot be told which of the two came back.
    for (const mark of l.vague.keys()) if (![...l.last.values()].includes(mark)) l.vague.set(mark, nextId());
  }
  for (const t of design.timeline) {
    if (!t.ms) continue;
    const mark = `${t.id}:${t.ms}`;
    l.last.set(t.id, mark);
    l.seen.add(mark);
  }
  l.open = design.active_sketch;
  l.fresh = l.undone = false;
  l.touched.clear();
}

/** Feature -> what tells this build of it from any other. Features that are not built have none. */
export function marksOf(bridge, design) {
  const from = bridge.loaded;
  // Other engines may have older states of the same features.
  const scope = bridge.scope ?? '';
  const marks = new Map();
  if (!design?.timeline || !from) return marks;
  if (from.at !== design.revision) watch(from, design);
  from.at = design.revision;
  for (const t of design.timeline) {
    if (t.rolled_back || t.suppressed) continue;
    const mark = `${t.id}:${t.ms}`;
    marks.set(t.id, t.ms ? (from.vague.has(mark) ? `${mark}:${from.vague.get(mark)}${scope}` : tagged(t.ms) ?? mark + scope) : from.marks?.get(t.id) ?? `${t.id}:L${from.n}`);
  }
  return marks;
}

/* ------------------------------------------------------------------ shapes of parts */

/** Key -> something with a shape in `shape`, up to `room` characters and bytes. The one used longest ago goes first. */
class Kept {
  items = new Map();
  weight = 0;
  constructor(room) {
    this.room = room;
  }
  find(key) {
    const hit = this.items.get(key);
    if (!hit) return null;
    this.items.delete(key);
    this.items.set(key, hit);
    return hit;
  }
  keep(key, item) {
    this.weight += item.shape.size - (this.items.get(key)?.shape.size ?? 0);
    this.items.delete(key);
    this.items.set(key, item);
    for (const [k, s] of this.items) {
      if (this.weight <= this.room || s === item) break;
      this.items.delete(k);
      this.weight -= s.shape.size;
    }
  }
}
const shapes = new Kept(200e6);
export const findShape = (key) => shapes.find(key);
export const keepShape = (key, item) => shapes.keep(key, item);
/** Parts by their triangles only, until they are read in full. */
const roughs = new Kept(80e6);
export const findRough = (key) => roughs.find(key);
export const keepRough = (key, item) => roughs.keep(key, item);

/** What turns one list into another: rows as they are, and [from, count] for rows that stand in the old one. Null when that is hardly shorter. */
function difference(was, now, whole) {
  const at = new Map(was.map((row, i) => [row, i]));
  const out = [];
  let run = null;
  let size = 0;
  for (const row of now) {
    if (run && was[run[0] + run[1]] === row) {
      run[1]++;
      continue;
    }
    run = null;
    const i = at.get(row);
    if (i != null) out.push((run = [i, 1]));
    // A row that is a list itself could be taken for a run.
    else if (row[0] === '[') return null;
    else out.push(row);
    size += i != null ? 10 : row.length + 1;
    if (size > whole / 2) return null;
  }
  return `[${out.map((x) => (typeof x === 'string' ? x : `[${x}]`)).join(',')}]`;
}

/** A shape for `data` that stays the same one for as long as the content does. Of a long list it knows what is new since the one before. */
export class Slots {
  slots = new Map();
  get(slot, data) {
    const was = this.slots.get(slot);
    const rows = Array.isArray(data) ? data.map((d) => JSON.stringify(d)) : null;
    const json = rows ? `[${rows.join(',')}]` : JSON.stringify(data);
    if (was?.shape.json === json) return was.shape;
    const shape = new Shape(data, null, json);
    const changes = rows && was?.rows && json.length > 2000 ? difference(was.rows, rows, json.length) : null;
    if (changes) shape.since = { id: was.shape.id, json: `{"$from":${was.shape.id},"$rows":${changes}}` };
    this.slots.set(slot, { shape, rows });
    return shape;
  }
  all() {
    return [...this.slots.values()].map((s) => s.shape);
  }
}

/* ------------------------------------------------------------------ what each browser has */

/** Browser -> { tick, has: shape number -> when it was last named, held: those of its last state, which stay, sent: what went out lately }. The browser forgets later than this does. */
const browsers = new Map();
const KEEP = 12;

export const forgetBrowser = (id) => browsers.delete(id);

/** The shapes with these numbers, as far as they are still around. */
export function shapesBy(ids, more = []) {
  const want = new Set(ids);
  const out = new Map();
  const look = (s) => want.has(s.id) && out.set(s.id, s);
  for (const b of browsers.values()) b.sent.flat().forEach(look);
  for (const s of shapes.items.values()) look(s.shape);
  for (const s of more) look(s);
  return [...out.values()];
}

/** Fields of a state that are sent only when they change. */
export const PARTS = ['timeline', 'planes', 'params', 'folders', 'props', 'images', 'composites', 'configs', 'assembly', 'drawing'];

/** The shapes in an answer or a message. */
function shapesIn(data) {
  const out = new Map();
  const add = (s) => s instanceof Shape && out.set(s.id, s);
  // A state comes by itself or along with an answer.
  const state = data.state ?? data;
  for (const k of PARTS) add(state[k]);
  for (const list of [data.bodies, data.ghostBodies, data.baseBodies, data.state?.bodies]) for (const b of list || []) add(b.shape);
  for (const s of state.sketches || []) add(s.detail);
  return out;
}

/** An answer along with the shapes this browser does not have yet: JSON, or JSON and bytes in a frame when there are parts in it. */
export function encode(data, browser = null) {
  const json = JSON.stringify(data);
  const used = data && typeof data === 'object' ? shapesIn(data) : new Map();
  if (!used.size) return json;
  let known = browser && browsers.get(browser);
  if (browser && !known) browsers.set(browser, (known = { tick: 0, has: new Map(), held: new Set(), sent: [] }));
  const send = [];
  const blobs = [];
  let bytes = 0;
  if (known) known.tick++;
  if (known && (data.state ?? data).timeline) known.held = new Set(used.keys());
  const fresh = [...used.values()].filter((s) => !known?.has.has(s.id));
  // Two answers can overtake each other, and the first to arrive then asks for what is in the other one.
  if (known) known.sent = [fresh, ...known.sent.slice(0, 3)];
  for (const s of used.values()) {
    if (!known?.has.has(s.id)) {
      if (s.mesh) {
        send.push(`"${s.id}":${s.json.slice(0, -1)},"mesh":[${bytes},${s.mesh.length}]}`);
        blobs.push(s.mesh);
        bytes += s.mesh.length;
      } else send.push(`"${s.id}":${known?.has.has(s.since?.id) ? s.since.json : s.json}`);
    }
    known?.has.set(s.id, known.tick);
  }
  if (known) for (const [id, tick] of known.has) if (tick < known.tick - KEEP && !known.held.has(id)) known.has.delete(id);
  const all = `${json.slice(0, -1)},"shapes":{${send.join(',')}}}`;
  return blobs.length ? frame(all, blobs) : all;
}
