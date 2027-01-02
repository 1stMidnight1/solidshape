/**
 * Places to work at within one document.
 *
 * A desk has two engines and one tab of the document in them, and remembers what belongs to that tab while it is
 * loaded. People who look at the same tab share a desk; whoever goes to another tab gets a desk of their own.
 *
 * `desk` is always the one the running job is about, so the code that works on "the open tab" need not be told which.
 * Two rules keep jobs from waiting for each other for ever: what concerns more than one tab takes the document first
 * (`withDocument`), and only such a job may wait for a second desk (`at`).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { Slots } from './cache.mjs';
import { GONE, SolidCraftBridge } from './solidcraft-bridge.mjs';

/** { desk, held: desks whose engine this job has, whole: whether it has the document } */
const running = new AsyncLocalStorage();

export const desks = [];
let count = 0;

export class Desk {
  constructor(cli, folder, allowed) {
    this.n = ++count;
    this.folder = path.join(folder, `desk-${this.n}`);
    fs.mkdirSync(this.folder, { recursive: true });
    /** The design is in the first; the second is for previews, see `Twin`. */
    this.bridge = new SolidCraftBridge(cli, allowed);
    this.copy = new SolidCraftBridge(cli, allowed);
    /** What sets the builds of its features apart from those at other desks. */
    this.bridge.scope = `@${this.n}`;
    this.twin = null;
    /** Where the design is written for the copy, and what the copy writes of its own. */
    this.syncFile = path.join(this.folder, 'sync.sc');
    this.wiresFile = path.join(this.folder, 'wires.sc');
    /** The design without its solved shapes, and which state of it is in there. */
    this.lightFile = path.join(this.folder, 'light.sc');
    this.light = null;
    this.synced = null;
    /** Where it is written while everybody goes on, and what is in there: { tab, load, revision, facts, list, marks, bare }. */
    this.aheadFile = path.join(this.folder, 'ahead.sc');
    this.ahead = null;
    /** The state that was noted last: { load, revision, is }, see `about`. */
    this.noted = null;
    /** Milliseconds the design takes to be written with its shapes. */
    this.saveTook = 0;
    /** The tab in the engines. */
    this.tab = null;
    /** When an older state of the document is looked at here: { tabs, id, name, t }. */
    this.old = null;
    /** The sketch that is being drawn, as of the last look at the model, and the windows that draw in it. */
    this.sketch = null;
    this.drawers = new Set();
    /** Someone else changes the model meanwhile: this sketch is closed for a moment. */
    this.reopen = null;
    /** Whether that happened since the sketch was opened, and the sketch if it is a new one. */
    this.interrupted = false;
    this.fresh = null;
    /** How far the engine was when a finished sketch was opened again. */
    this.entered = null;
    /** The last person to draw in it who went away. */
    this.drewLast = null;
    this.slots = new Slots();
    /** What was done since the last line of the history, as far as the features themselves do not tell, and who did it: id -> name. */
    this.told = new Set();
    this.doers = new Map();
    /** Whether a feature was made since then. */
    this.built = false;
    /** What the assembly calls its instances, joints and relations. */
    this.calls = { instances: new Map(), joints: new Map(), links: [] };
    /** Part -> its volume when it was last read, null for surfaces. */
    this.volumes = new Map();
    /** Part -> how many faces it had when it was last read, which tells how long reading it takes. */
    this.faceCount = new Map();
    /** Parts the engine did not hand over directly. */
    this.tooLarge = new Set();
    /** Key of such a part -> its triangles, from the first look at it until it is read in full. */
    this.largeMeshes = new Map();
    /** Plane -> { key, frame }; the key names every feature up to the plane, so later ones do not matter. */
    this.planeFrames = new Map();
    /** Feature -> steps the engine needs for it that the feature list leaves out, as of the last look at the model. */
    this.helpersOf = new Map();
    /** Features that parts come from, and those that are rolled back, when no sketch was open last: an open one hides both. */
    this.makers = new Set();
    this.rolled = new Set();
    /** Feature -> its definition. While a sketch is drawn only its own can change. */
    this.defined = { design: null, map: new Map() };
    this.pictures = { key: null, list: [] };
    /** Command -> parts its last preview made or changed. The next one very likely has the same, so they are asked for along with it. */
    this.likely = new Map();
    /** The reading of the standing preview's parts, while it goes on. */
    this.reading = null;
    this.refining = this.wanted = false;
    /** Noting the state for the history: whether nothing happened since, and when something first did. */
    this.keepTimer = this.keepSince = null;
    this.keptAll = false;
    this.revived = 0;
    /** How many requests from its windows are being answered. */
    this.asked = 0;
    /** When the last window went to another tab. */
    this.leftAt = 0;
    this.closed = false;
  }
  /** Changes that wait are refused from now on; what is being read or written is finished first. With `now` nothing is waited for. */
  async close(now = false) {
    this.closed = true;
    clearTimeout(this.keepTimer);
    const at = desks.indexOf(this);
    if (at >= 0) desks.splice(at, 1);
    if (!now) await Promise.all([this.bridge.queue, this.copy.queue]);
    await Promise.all([this.bridge.close(), this.copy.close()]);
    fs.rm(this.folder, { recursive: true, force: true, maxRetries: 3 }, () => {});
  }
}

const here = () => running.getStore()?.desk ?? desks[0];
/** The desk the running job is about. */
export const desk = new Proxy({}, { get: (_, k) => here()[k], set: (_, k, v) => ((here()[k] = v), true) });
export const thisDesk = here;

/** Runs something about a desk that does not belong to the job that starts it. */
export const apart = (d, fn) => running.run({ desk: d, held: [], whole: false }, fn);

/** A timer. What it starts is a job of its own, with nothing of the one that set it. */
export const later = (fn, ms) => setTimeout(() => running.exit(fn), ms);

/** Runs a job with the engine of a desk. From inside such a job it goes on at once; another desk may be asked for only by a job that has the document. */
export function at(d, fn) {
  const now = running.getStore() ?? { held: [], whole: false };
  if (now.held.includes(d)) return now.desk === d ? fn() : running.run({ ...now, desk: d }, fn);
  return running.run({ ...now, desk: d, held: [...now.held, d] }, () =>
    d.bridge.runSerial(() => {
      if (d.closed) throw GONE;
      return fn();
    })
  );
}

let line = Promise.resolve();
/** Runs a job that concerns the document as a whole, one after the other. It must not be started by a job that has an engine. */
export function withDocument(fn) {
  const now = running.getStore() ?? { desk: undefined, held: [], whole: false };
  if (now.whole) return fn();
  const next = line.then(() => running.run({ ...now, whole: true }, fn));
  line = next.catch(() => {});
  return next;
}
export const hasDocument = () => Boolean(running.getStore()?.whole);
/** For what the engines of a desk call back while a job of theirs is running. */
export const inside = (d, fn) => running.run({ ...(running.getStore() ?? { whole: false }), desk: d, held: [...(running.getStore()?.held ?? []), d] }, fn);
