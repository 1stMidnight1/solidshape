/**
 * Remembers what the engine computed, so that after a change only what is new is read from it and
 * sent to the browser.
 *
 * The engine notes how long each feature took to build. That number is new whenever the feature is
 * built again, and comes back with undo. Together with the size, area and centre of a part it says
 * whether the part is still the one that was read before.
 */
import fs from 'node:fs';

let last = Date.now();
/** Numbers that go up, also from one start of the server to the next. */
export const nextId = () => (last += 1);

/** Something large that is written once and sent once. In JSON it is only its number. */
export class Shape {
  constructor(data) {
    this.id = nextId();
    this.json = JSON.stringify(data);
    this.faces = data.faces;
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

let loads = 0;
/** For a design that was just put into an engine. */
export const loaded = (path = null) => ({ n: ++loads, marks: path && recallFile(path) });

/** Feature -> what tells this build of it from any other. Features that are not built have none. */
export function marksOf(bridge, design) {
  const from = bridge.loaded;
  const marks = new Map();
  for (const t of design?.timeline || []) {
    if (t.rolled_back || t.suppressed) continue;
    marks.set(t.id, t.ms ? `${t.id}:${t.ms}` : from?.marks?.get(t.id) ?? `${t.id}:L${from?.n ?? 0}`);
  }
  return marks;
}

/* ------------------------------------------------------------------ shapes of parts */

/** Key -> { shape, weight }, the one used longest ago first. */
const shapes = new Map();
let weight = 0;
/** Characters of JSON to keep. */
const ROOM = 150e6;

export function findShape(key) {
  const hit = shapes.get(key);
  if (!hit) return null;
  shapes.delete(key);
  shapes.set(key, hit);
  return hit;
}

export function keepShape(key, shape) {
  shapes.set(key, shape);
  weight += shape.json.length;
  for (const [k, s] of shapes) {
    if (weight <= ROOM || s === shape) break;
    shapes.delete(k);
    weight -= s.json.length;
  }
}

export const allShapes = () => shapes.values();

/** A shape for `data` that stays the same one for as long as the content does. */
export class Slots {
  slots = new Map();
  get(slot, data) {
    const was = this.slots.get(slot);
    const json = JSON.stringify(data);
    if (was?.json === json) return was;
    const shape = new Shape(data);
    this.slots.set(slot, shape);
    return shape;
  }
  /** Drops the slots that are no longer in use. */
  only(list) {
    const used = new Set(list);
    for (const k of this.slots.keys()) if (!used.has(k)) this.slots.delete(k);
  }
}

/* ------------------------------------------------------------------ what each browser has */

/** Browser -> { tick, has: shape number -> when it was last named }. The browser forgets later than this does. */
const browsers = new Map();
const KEEP = 12;

export const forgetBrowser = (id) => browsers.delete(id);

/** The shapes in an answer or a message. */
function shapesIn(data) {
  const out = new Map();
  const add = (s) => s instanceof Shape && out.set(s.id, s);
  // A state comes by itself or along with an answer.
  for (const list of [data.bodies, data.ghostBodies, data.baseBodies, data.state?.bodies]) for (const b of list || []) add(b.shape);
  for (const s of (data.state ?? data).sketches || []) add(s.detail);
  return out;
}

/** JSON of an answer, along with the shapes this browser does not have yet. */
export function encode(data, browser = null) {
  const json = JSON.stringify(data);
  const used = data && typeof data === 'object' ? shapesIn(data) : new Map();
  if (!used.size) return json;
  let known = browser && browsers.get(browser);
  if (browser && !known) browsers.set(browser, (known = { tick: 0, has: new Map() }));
  const send = [];
  if (known) known.tick++;
  for (const s of used.values()) {
    if (!known?.has.has(s.id)) send.push(`"${s.id}":${s.json}`);
    known?.has.set(s.id, known.tick);
  }
  if (known) for (const [id, tick] of known.has) if (tick < known.tick - KEEP) known.has.delete(id);
  return `${json.slice(0, -1)},"shapes":{${send.join(',')}}}`;
}
