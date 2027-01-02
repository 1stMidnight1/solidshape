import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { loaded, noteWrite } from './cache.mjs';
import { atFullSpeed } from './fast.mjs';
import { Trail } from './trail.mjs';

/** Only these are known now; everything before is out of date. */
/** Changes that show in the feature list wherever they change a feature. */
const PARTLY = /^((solid|surface|sheet|sketch)\.|timeline\.(add|edit|redefine|rename|suppress)$)/;
/** The question about every feature. */
const FEATURES = ['timeline.inspect', { features: 'all' }];
const MAKERS = ['model.body_features', {}];
const SIZES = ['parameters.list', {}];
const keyOf = ([command, params = {}]) => command + JSON.stringify(params);

/** Features that are not as they were: id -> whether more than the name is new. */
function changedIn(before, now) {
  const was = new Map(before.timeline.map((t) => [t.id, t]));
  const changed = new Map();
  for (const t of now.timeline) {
    const o = was.get(t.id);
    const more = !o || o.type !== t.type || o.ms !== t.ms || o.suppressed !== t.suppressed || o.rolled_back !== t.rolled_back || JSON.stringify([o.error, o.warning]) !== JSON.stringify([t.error, t.warning]);
    if (more || o.name !== t.name) changed.set(t.id, more);
  }
  return changed;
}
/** Whether parts have other names than before. Features name the parts they make, so those that did not change may read differently then. */
function renamedParts(before, now, changed) {
  const was = new Map(before.bodies.map((b) => [b.name, b.feature]));
  const names = new Set(now.bodies.map((b) => b.name));
  return before.bodies.some((b) => !names.has(b.name)) || now.bodies.some((b) => was.get(b.name) !== b.feature && !changed.has(b.feature));
}
/**
 * A command as the engine gets it. Of a design that is opened without its shapes the engine would keep a copy of its own. For
 * that it measures every part after every feature, a minute and more on all cores for a large one, and who opens the same
 * design again waits for it. What is worth keeping is kept here (`studio/lending.mjs`).
 */
const sent = (command, params) => (command === 'doc.open' ? { reuse_import: false, ...params } : params);
/** Before that it is not worth telling which feature the engine is at. */
const TELL = 400;
/** The features in the order they have while these commands run, as far as that is known. New ones are at no place here. */
export function orderFor(timeline, steps) {
  let ids = timeline.map((t) => t.id);
  for (const [command, params] of steps) {
    const some = new Set(params?.features ?? []);
    if (/^(doc\.open|file\.)/.test(command)) return [];
    if (command === 'timeline.delete') ids = ids.filter((id) => !some.has(id));
    if (command === 'timeline.move_many') {
      const rest = ids.filter((id) => !some.has(id));
      rest.splice(rest.indexOf(params.after) + 1, 0, ...ids.filter((id) => some.has(id)));
      ids = rest;
    }
  }
  return ids;
}
/** A size that is a mere number of millimetres. The engine rounds one with many decimals. */
const plain = (expression) => (/^-?\d{1,7}(\.\d{1,6})?( ?mm)?$/.test(expression) ? parseFloat(expression) : null);
/**
 * The list of sizes after a change to features, from the one before; null when it takes the engine to tell. It does as soon as
 * a size is worked out from others, or measured. `defs` are the changed features as they were and as they are.
 */
function sizesAfter(old, before, now, changed, defs) {
  if (!old || now.units !== 'mm' || JSON.stringify(before.params) !== JSON.stringify(now.params) || before.timeline.some((t, i) => now.timeline[i]?.id !== t.id)) return null;
  const line = new Map(now.timeline.map((t) => [t.id, t]));
  if (Object.keys(old).some((k) => !['parameters', 'cycles', 'count'].includes(k) || (k === 'cycles' && old.cycles?.length))) return null;
  const rows = new Map(old.parameters.map((p) => [p.name, p]));
  const fresh = [];
  for (const [id] of changed) {
    const [was, is] = defs.get(id) ?? [];
    if (!is || line.get(id).type === 'Sketch' || line.get(id).name !== (was?.name ?? is.name) || !is.inputs) return null;
    if (was && (was.inputs.length !== is.inputs.length || was.inputs.some((x, i) => x.param !== is.inputs[i].param || x.label !== is.inputs[i].label || x.unit !== is.inputs[i].unit))) return null;
    for (const [i, x] of is.inputs.entries()) {
      if (was?.inputs[i].expression === x.expression) continue;
      const row = was ? rows.get(x.param) : { comment: '', display_value: 0, error: null, expression: '', favorite: false, feature: is.name, input: x.label, name: x.param, source: 'feature', unit: x.unit, used_by: [], uses: [], value: 0 };
      const value = plain(x.expression);
      if (!row || value == null || x.unit !== 'mm' || (was && (plain(was.inputs[i].expression) == null || row.used_by?.length || row.uses?.length || row.error)) || (!was && rows.has(x.param))) return null;
      const next = { ...row, expression: x.expression, value, display_value: value };
      if (was) rows.set(x.param, next);
      else fresh.push(next);
    }
  }
  // Measured sizes follow the shape of whatever was built again.
  if (old.parameters.some((p) => p.source === 'driven')) return null;
  const parameters = [...rows.values(), ...fresh];
  return { ...old, count: parameters.length, parameters };
}
/** The parts a feature names as those it makes or works on; null when that takes the engine to tell. */
function namesOf(type, def) {
  if (/^(Fillet|Chamfer|Shell)Feature$/.test(type)) return def?.body ? [def.body] : null;
  if (type === 'CombineFeature') return def?.target ? [def.target] : null;
  if (!/^(Box|Cylinder|Cone|Extrude|Revolve)Feature$/.test(type)) return null;
  // Of several parts, one that is no longer reached would not show.
  const names = def?.operation === 'new_body' ? def.body_names : (def?.participants ?? def?.targets);
  return names?.length && (def.operation === 'new_body' || names.length === 1) ? names : null;
}
/** For a design: (feature, parts it names) -> those parts, and the ones that took them in later. */
function takenIn(design, all) {
  const place = new Map(design.timeline.map((t, i) => [t.id, i]));
  const joins = design.timeline.filter((t) => t.type === 'CombineFeature' && !t.suppressed && !t.rolled_back && !t.error).map((t) => [place.get(t.id), all.get(t.id)?.definition]);
  return (id, names) => {
    const parts = new Set(names);
    for (const [at, d] of joins)
      if (at > place.get(id) && d?.tools?.some((x) => parts.has(x))) {
        if (!d.keep_tools) for (const x of d.tools) parts.delete(x);
        parts.add(d.target);
      }
    return parts;
  };
}
/**
 * Whether the features that were built again belong to the same parts as before. They do when they belonged to those they name and
 * to those that took these in, and name the same ones now. One that takes nothing away no longer counts for its part; the engine warns of that.
 */
function sameParts(old, before, now, built, defs, taken) {
  const is = new Map(now.timeline.map((t) => [t.id, t]));
  const was = new Map(before.timeline.map((t) => [t.id, t]));
  return built.every((id) => {
    const [o, t, [a, b] = []] = [was.get(id), is.get(id), defs.get(id)];
    if (!o || !a || !b || o.type !== t.type || [o, t].some((x) => x.error || x.warning || x.suppressed || x.rolled_back)) return false;
    const { operation, tools, keep_tools: keep } = b.definition ?? {};
    const names = namesOf(t.type, b.definition);
    if (!names || JSON.stringify([names, operation, tools, keep]) !== JSON.stringify([namesOf(o.type, a.definition), a.definition.operation, a.definition.tools, a.definition.keep_tools])) return false;
    const parts = taken(id, names);
    const on = old.bodies.filter((x) => x.features.some((f) => f.id === id)).map((x) => x.body);
    return on.length === parts.size && on.every((x) => parts.has(x));
  });
}
/**
 * The engine at times counts a feature for a part it has nothing to do with, until it builds the design from there on again.
 * Whether there is one from the first change on.
 */
function strays(old, before, now, changed, all, taken) {
  const first = now.timeline.findIndex((t, i) => before.timeline[i]?.id !== t.id || changed.get(t.id));
  if (first < 0) return false;
  const later = new Set(now.timeline.slice(first + 1).map((t) => t.id));
  return old.bodies.some((x) =>
    x.features.some(({ id }) => {
      if (!later.has(id)) return false;
      const d = all.get(id)?.definition;
      const names = d?.participants ?? d?.targets ?? (d?.target ? [d.target] : d?.body ? [d.body] : null);
      return names && !names.includes(x.body) && !taken(id, names).has(x.body);
    })
  );
}

/** Part -> features after a change, from those before it; null when it takes the engine to tell. `made` is what a new feature says of itself. */
function makersAfter(old, before, now, changed, made, defs, all) {
  if (!old || !all) return null;
  const line = new Map(now.timeline.map((t) => [t.id, t]));
  const built = [...changed].filter(([id, more]) => more && line.get(id).type !== 'Sketch').map(([id]) => id);
  let list = old.bodies;
  const taken = takenIn(now, all);
  if (strays(old, before, now, changed, all, taken)) return null;
  const same = defs && before.bodies.length === now.bodies.length && before.bodies.every((b, i) => b.name === now.bodies[i].name && b.feature === now.bodies[i].feature) && sameParts(old, before, now, built, defs, taken);
  if (built.length && !same) {
    const { feature, created_bodies: created, changed_bodies: altered, removed_bodies: removed } = made ?? {};
    // A part that comes off another one may have the features of that one too.
    if (!created || !altered || removed?.length || (created.length && altered.length) || built.length !== 1 || built[0] !== feature || before.timeline.some((t) => t.id === feature)) return null;
    list = [...list.map((b) => (altered.includes(b.body) ? { ...b, features: [...b.features, { id: feature }] } : b)), ...created.map((body) => ({ body, features: [{ id: feature }] }))];
  }
  if (before.timeline.some((t) => !line.has(t.id) && t.type !== 'Sketch')) return null;
  const names = new Set(now.bodies.map((b) => b.name));
  if (list.length !== now.bodies.length || !list.every((b) => names.has(b.body) && b.features.every((f) => line.has(f.id)))) return null;
  return { bodies: list.map((b) => ({ ...b, features: b.features.map(({ id }) => ({ id, name: line.get(id).name })) })) };
}

/** Where the answer about the design's parameters is kept. */
export const PARAMETERS = 'parameters.list{}';
/** The question about the whole design. */
export const WHOLE = ['document.inspect', { measure: false }];

/** For whoever still wants something from an engine that was put away with its tab. */
export const GONE = Object.assign(new Error('This tab was changed in the meantime. Try again.'), { status: 409 });

/** Commands that change nothing. Their answers hold until the next one that does. */
/** The engine takes back no more steps than this, and its own count stops there. */
export const UNDO_CAP = 200;
/** Changes that are no step to undo. */
const NO_STEP = /^(sketch\.(edit|open|finish|cancel)|doc\.open|file\.)/;
const READ = /^(document\.(inspect|revision)|parameters\.list|appearance\.(list|library)|timeline\.(inspect|dependents)|model\.(mesh|edges|faces|threads|body_features)|sketch\.inspect|material\.list|assembly\.mass_properties|inspect\.(measure|isocurve)|engine\.\w+|(sketch|sheet)\.export_dxf|file\.(export|export_face_dxf|save_mesh|save_as)|canvas\.list|config\.table|component\.(list|links)|joint\.list|assembly\.bom|inspect\.interference|drawing\.(inspect|list|check|template\.list|view\.inspect|dimension\.inspect|note\.inspect|view\.projection_for|export))$/;
/** Of those, the ones that are not worth remembering or write a file. */
const ONCE = /^(file|sketch\.export|sheet|drawing\.(export|view\.projection_for))|isocurve/;

/** Every engine that runs. By itself one would only notice after what it is doing that nobody is there anymore. */
const engines = new Set();
process.on('exit', () => {
  for (const proc of engines) proc.kill('SIGKILL');
});

/** So long nobody is asked whether to go on, and so long the engine may take when nobody can be. */
export const PATIENCE = Number(process.env.SOLIDSHAPE_PATIENCE ?? 120000);
const LIMIT = 30 * 60000;

/**
 * Persistent stdio JSON-RPC bridge to `solidcraft-cli mcp --headless --structured`.
 * Keeps a single warm SolidCraft B-rep engine session per server instance.
 */
export class SolidCraftBridge {
  /** From this many features on it pays to ask only for those that changed, */
  static many = 50;
  /** and from this many for each message to send messages instead of a row of commands. */
  static each = 150;

  constructor(cliPath, allowPaths = []) {
    this.cliPath = cliPath;
    this.allowPaths = allowPaths.filter(Boolean);
    this.proc = null;
    this.seq = 0;
    this.pending = new Map();
    this.ready = false;
    this.lastError = null;
    this.queue = Promise.resolve();
    /** Goes up with every change to the design. Saving is none. */
    this.revision = 0;
    /** Answers to questions about the design as it is now. */
    this.memo = new Map();
    this.writing = 0;
    this.trail = new Trail();
    /** Undo steps taken. The engine's own count stays at 200, so from there on they are counted here. */
    this.taken = 0;
    /** Features in the design, as of the last look at it. */
    this.size = 0;
    /** Since when an answer is owed, and whether that is so long that somebody was asked about it. `onLate` asks, or takes the question back, and tells whether anybody is there. */
    this.since = 0;
    this.late = this.stopped = false;
    this.clock = null;
    this.onLate = null;
    /** Milliseconds from `took` on until the next window wants to be asked; null leaves it to the usual times. */
    this.nextAsk = null;
    /** Which design is in the engine, see `marksOf`. */
    this.loaded = null;
    /** The engine went away by itself; `onLost` brings its document back before anything else runs. */
    this.lost = false;
    this.onLost = null;
    /** Hears which feature is being built in a change that takes a while, and null when that is over. Only an engine built from `engine/` tells. */
    this.onBuilding = null;
    this.order = null;
    this.building = null;
    this.closed = false;
  }

  async start() {
    if (this.closed) throw GONE;
    if (this.proc && !this.proc.killed) return;
    if (!this.cliPath || !fs.existsSync(this.cliPath)) {
      throw new Error(`solidcraft-cli not found at ${this.cliPath}`);
    }

    const args = ['mcp', '--headless', '--compact'];
    for (const dir of this.allowPaths) {
      args.push('--allow-path', dir);
    }
    this.loaded = loaded();
    this.trail.forget();
    this.proc = spawn(this.cliPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    atFullSpeed(this.proc.pid);

    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.method === 'notifications/progress') return this.#at(msg.params);
      if (msg.id != null && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
        this.#heard();
      }
    });

    this.proc.stderr.on('data', (chunk) => {
      const text = chunk.toString().trim();
      if (text) this.lastError = text.slice(-400);
    });

    const proc = this.proc;
    engines.add(proc);
    // One that just stopped takes nothing in anymore; its end is told below.
    proc.stdin.on('error', () => {});
    proc.on('error', (e) => {
      if (proc.pid) return;
      engines.delete(proc);
      for (const entry of this.pending.values()) entry.reject(new Error(`The CAD engine could not be started: ${e.message}`));
      this.pending.clear();
      this.#heard();
      this.proc = null;
    });
    proc.on('exit', (code) => {
      engines.delete(proc);
      if (proc.closing) return;
      this.ready = false;
      console.warn(`[Engine] exited with code ${code}${this.lastError ? `: ${this.lastError}` : ''}`);
      const err = new Error(this.stopped ? 'Stopped.' : 'The CAD engine stopped and is being started again. The last change may be missing.');
      this.lost = true;
      setImmediate(() => this.runSerial(() => {}).catch(() => {}));
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
      this.#heard();
      this.proc = null;
    });

    await this._rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'solidshape-server', version: '0.1.0' },
    });
    this._notify('notifications/initialized', {});
    this.ready = true;
  }

  _notify(method, params) {
    if (!this.proc?.stdin.writable) return;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  _rpc(method, params) {
    if (method === 'tools/call' && this.order) params = { ...params, _meta: { progressToken: this.seq + 1 } };
    return new Promise((resolve, reject) => {
      if (!this.proc?.stdin.writable) {
        return reject(new Error('solidcraft-cli stdin not writable'));
      }
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      if (this.pending.size === 1) this.#heard();
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  /** The engine is at another feature, the one at `progress` of the timeline. */
  #at({ progressToken, progress, message } = {}) {
    if (message !== 'feature' || !this.order || !this.pending.has(progressToken)) return;
    clearTimeout(this.toTell);
    const tell = () => {
      const id = this.order?.[progress] ?? null;
      if (id === this.building) return;
      this.building = id;
      this.onBuilding?.(id);
    };
    const left = this.since + TELL - Date.now();
    if (left <= 0) return tell();
    this.toTell = setTimeout(tell, left);
  }
  #built() {
    clearTimeout(this.toTell);
    this.order = null;
    if (this.building == null) return;
    this.building = null;
    this.onBuilding?.(null);
  }

  /** The engine answered, or has something to do again. */
  #heard() {
    clearTimeout(this.clock);
    const { late } = this;
    this.late = false;
    if (late) this.onLate?.(false);
    this.since = Date.now();
    if (this.pending.size) this.#wait(this.#next(0) ?? PATIENCE);
  }
  #next(took) {
    const ms = this.nextAsk?.(took) ?? null;
    return ms == null ? null : Math.max(100, Math.min(ms, LIMIT));
  }
  /** After two minutes or what the windows want, and again after twice as long each time. */
  #wait(ms) {
    this.clock = setTimeout(() => {
      const took = Date.now() - this.since;
      this.late = true;
      if (!this.onLate?.(true) && took >= LIMIT) this.stop();
      else this.#wait(Math.min(took, this.#next(took) ?? took));
    }, ms);
    this.clock.unref();
  }
  /** A window now wants to be asked at another time. */
  reset() {
    if (!this.pending.size) return;
    clearTimeout(this.clock);
    const took = Date.now() - this.since;
    this.#wait(this.#next(took) ?? Math.max(PATIENCE - took, took));
  }
  /** Gives up what the engine is doing. Its document is brought back like after any other end of it. */
  stop() {
    if (!this.pending.size) return;
    this.stopped = true;
    this.proc?.kill();
  }

  /** Serialized execution to guarantee deterministic session state. */
  async runSerial(fn) {
    const job = async () => {
      if (this.lost) {
        this.lost = false;
        await this.onLost?.();
      }
      return fn();
    };
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  async ensureReady() {
    if (!this.ready || !this.proc) {
      await this.start();
    }
  }

  async callTool(name, args = {}) {
    await this.ensureReady();
    const res = await this._rpc('tools/call', { name, arguments: args });
    if (res?.isError) {
      const msg =
        typeof res?.structuredContent?.result === 'string'
          ? res.structuredContent.result
          : res?.content?.[0]?.text || `Tool ${name} failed`;
      throw new Error(msg);
    }
    if (res?.structuredContent && 'result' in res.structuredContent) {
      return res.structuredContent.result;
    }
    const text = res?.content?.[0]?.text;
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  /**
   * Sends several commands in one message; each message costs the engine about 1.5 ms however little it asks.
   * Stops at the first that fails and gives { results, failed }. What ran stays.
   */
  async batch(steps, how = { rollback: false }) {
    await this.ensureReady();
    const res = await this._rpc('tools/call', { name: 'batch', arguments: { commands: steps.map(([command, params = {}]) => ({ command, params: sent(command, params) })), ...how } });
    // When a later feature fails because of the change, a sentence about that comes before the answer.
    for (const { text } of res?.content || []) {
      if (text?.[0] !== '{') continue;
      const r = JSON.parse(text);
      if (Array.isArray(r.results)) return r;
    }
    throw new Error(res?.content?.[0]?.text || 'The CAD engine gave no answer.');
  }

  /** Answers to several questions, from memory where they were asked before. A question that fails gives null. */
  async ask(steps) {
    const keys = steps.map(([c, p = {}]) => c + JSON.stringify(p));
    const open = steps.filter((_, i) => !this.memo.has(keys[i]));
    if (open.length) {
      const { revision, writing } = this;
      const answers = await this.read(open);
      if (writing || this.writing || revision !== this.revision) return Promise.all(steps.map(([c, p]) => this.call(c, p).catch(() => null)));
      open.forEach((step, i) => this.keep(step, answers[i]));
    }
    return keys.map((k) => this.memo.get(k) ?? null);
  }
  keep(step, answer) {
    this.memo.set(keyOf(step), answer);
    if (keyOf(step) === keyOf(WHOLE)) this.size = answer?.timeline?.length ?? 0;
  }
  /** For a row of commands the engine looks for failing features before and after, which takes longer the more there are. */
  single(messages) {
    return this.size > SolidCraftBridge.each * messages;
  }
  /** Answers straight from the engine. A question that fails gives null. */
  async read(steps) {
    if (this.single(steps.length)) return Promise.all(steps.map(([c, p]) => this.call(c, p).catch(() => null)));
    const answers = [];
    while (answers.length < steps.length) {
      const { results } = await this.batch(steps.slice(answers.length));
      answers.push(...results);
      if (answers.length < steps.length) answers.push(null);
    }
    return answers;
  }

  /** One command by itself. */
  call(id, params = {}) {
    return this.callTool('call_command', { id, params: sent(id, params) });
  }

  /** Runs a command. `also` are questions about the design after it that are asked in the same message. */
  async execute(id, params = {}, { also = [] } = {}) {
    if (READ.test(id)) {
      if (ONCE.test(id)) return this.call(id, params);
      const key = id + JSON.stringify(params);
      if (this.memo.has(key) && this.memo.get(key) !== null) return this.memo.get(key);
      const { revision, writing } = this;
      const answer = await this.call(id, params);
      if (!writing && !this.writing && revision === this.revision) this.keep([id, params], answer);
      return answer;
    }
    return this.run([[id, params]], { also });
  }

  /**
   * Runs changes that belong together and gives the answer to the last. The first must work; one after it that
   * does not ends the row, and with `all` counts as an error. `also` are questions about the design after them, asked in the same message.
   */
  async run(steps, { also = [], all = false } = {}) {
    if (!steps.length) return null;
    this.writing++;
    const known = this.memo;
    const before = known.get(keyOf(WHOLE)) ?? null;
    this.trail.note(before, known);
    if (this.onBuilding && this.writing === 1) this.order = orderFor(before?.timeline ?? [], steps);
    const twin = this.mirror?.(steps);
    let told = false;
    try {
      await twin?.before?.();
      let done = 1;
      let failed = null;
      let result;
      const travels = steps.every(([id]) => /^edit\.(undo|redo)$/.test(id));
      const answers = new Map();
      const full = !before || before.undo + steps.length >= UNDO_CAP;
      let taken = steps.length > 1 || travels || NO_STEP.test(steps[0][0]) ? 0 : 1;
      if (steps.length + also.length > 1) {
        // What may be known already, or for the most part, is not asked before the design tells.
        const whole = also[0] === WHOLE;
        const partly = whole && !travels && before && this.size > SolidCraftBridge.many && steps.length === 1 && PARTLY.test(steps[0][0]);
        const later = !whole ? [] : travels ? also.slice(1) : partly ? also.filter((q) => [FEATURES, MAKERS, SIZES].some((k) => keyOf(k) === keyOf(q) && known.get(keyOf(k)))) : [];
        const first = also.filter((q) => !later.includes(q));
        let looks;
        if (steps.length === 1 && this.single(1 + first.length)) {
          const made = this.call(...steps[0]);
          looks = first.map(([c, p]) => this.call(c, p).catch(() => null));
          result = await made;
        } else {
          // With `delta` the engine marks what is an undo step, which takes it a little longer.
          const r = await this.batch([...steps, ...first], { rollback: false, ...(full && steps.length > 1 && !travels ? { delta: true } : {}) });
          if (!r.results.length) throw new Error(r.failed?.error || 'The CAD engine refused this.');
          done = Math.min(steps.length, r.results.length);
          result = r.results[done - 1];
          if (done < steps.length) failed = r.failed;
          if (steps.length > 1 && !travels) taken = full ? r.results.slice(0, done).filter((x) => x?.delta).length : done;
          looks = r.results.slice(steps.length);
        }
        const now = whole ? await looks[0] : null;
        if (now && !travels) {
          if (now.undo < UNDO_CAP && before) taken = now.undo - before.undo;
          else if (now.revision === before?.revision) taken = 0;
        }
        this.trail.move(before, now, travels, taken);
        const more = later.length && now && !failed ? this.rest(later, { known, before, now, travels, step: steps[0], result }) : [];
        const [firstly, lastly] = await Promise.all([Promise.all(looks), more]);
        for (const [i, a] of firstly.entries()) answers.set(first[i], a);
        for (const [q, a] of lastly) answers.set(q, a);
        // Asked for everything but the parameters: they are the same as before.
        if (whole && also.some(([c]) => c === 'sketch.inspect') && !also.some(([c]) => c === 'parameters.list') && known.get(PARAMETERS)) answers.set(['parameters.list', {}], known.get(PARAMETERS));
      } else {
        result = await this.call(...steps[0]);
        this.trail.forget();
      }
      this.taken += taken;
      this.memo = new Map();
      if (this.writing === 1) for (const [q, a] of answers) this.keep(q, a);
      else this.trail.forget();
      this.revision++;
      for (const [id, params] of steps.slice(0, done)) {
        if (/^(doc\.open|file\.new)$/.test(id)) this.loaded = loaded(params?.path);
        else noteWrite(this, id, params);
      }
      // Drawing in a sketch changes no colours.
      if (!steps.every(([id]) => /^sketch\.(?!finish|cancel|edit|open|create|redefine)/.test(id))) this.looks = null;
      this.done = done;
      told = true;
      twin?.after(done);
      if (failed && all) throw new Error(failed.error);
      return result;
    } catch (e) {
      // What did not work may still have finished an open sketch.
      this.memo = new Map();
      this.trail.refused();
      if (!told) twin?.after(0);
      throw e;
    } finally {
      this.writing--;
      if (!this.writing) this.#built();
    }
  }

  /** Answers to the questions that waited for the design: from an earlier time it was like this, put together from those before, or asked. */
  async rest(questions, { known, before, now, travels, step, result }) {
    const have = new Map();
    if (travels) for (const [k, a] of this.trail.recall(now)) have.set(k, a);
    else {
      const changed = changedIn(before, now);
      const named = [step[1]?.feature, step[1]?.sketch, before.active_sketch, now.active_sketch, result?.feature, ...(step[1]?.features || [])].map((f) => now.timeline.find((t) => t.id === f || t.name === f)?.id);
      const ids = [...new Set([...changed.keys(), ...named])].filter((id) => id != null);
      const old = known.get(keyOf(FEATURES))?.features;
      let defs = null;
      let all;
      if (old && ids.length < now.timeline.length / 2 && !renamedParts(before, now, changed)) {
        const [answer] = await this.read([['timeline.inspect', { features: ids }]]);
        all = new Map([...old, ...(answer?.features ?? [])].map((f) => [f.id, f]));
        const features = now.timeline.map((t) => all.get(t.id));
        if (answer && features.every(Boolean)) {
          have.set(keyOf(FEATURES), { ...answer, features });
          const was = new Map(old.map((f) => [f.id, f]));
          defs = new Map(ids.map((id) => [id, [was.get(id), all.get(id)]]));
        }
      }
      const makers = makersAfter(known.get(keyOf(MAKERS)), before, now, changed, /^(solid|surface|sheet)\./.test(step[0]) ? result : null, defs, all);
      if (makers) have.set(keyOf(MAKERS), makers);
      const sizes = defs && sizesAfter(known.get(keyOf(SIZES)), before, now, new Map(ids.map((id) => [id, true])), defs);
      if (sizes) have.set(keyOf(SIZES), sizes);
    }
    const open = questions.filter((q) => !have.has(keyOf(q)));
    if (open.length) for (const [i, a] of (await this.read(open)).entries()) have.set(keyOf(open[i]), a);
    return questions.map((q) => [q, have.get(keyOf(q)) ?? null]);
  }

  /**
   * What a change to a drawing would answer. It is made, and a question about nothing after it takes it back at once.
   * The engine's own dry run draws every view anew, which takes seconds for a detailed model.
   */
  async glance(step) {
    const { results, failed } = await this.batch([step, ['drawing.dimension.inspect', { dimension: '8y0ckay9n6228' }]], { rollback: true });
    if (!results.length) throw new Error(failed?.error || 'The CAD engine refused this.');
    return results[0];
  }

  /** Runs steps, gives { results, failed } and puts everything back as it was. Only feature numbers are used up. */
  async rehearse(steps) {
    return this.batch(steps, { dry_run: true });
  }
  /** Makes the next feature get the number after this one. A number that was passed already changes nothing. */
  async renumber(id) {
    const plane = { base: { name: 'XY', type: 'origin' }, distance: '1', type: 'offset' };
    const r = await this.rehearse([['timeline.add', { feature: { type: 'construction_plane', id, name: '_number', plane } }]]);
    if (r.failed && !/already used/.test(r.failed.error)) throw new Error(r.failed.error);
  }

  /** The design without the contents of its sketches and the sizes of its parts. */
  async inspect() {
    return { ...(await this.execute(...WHOLE)), revision: this.revision };
  }
  async describeCommand(commandId) {
    return this.execute('engine.describe', { command: commandId });
  }

  async listCommands(query = '') {
    return this.callTool('find_commands', { query, limit: 25 });
  }

  async close() {
    this.closed = true;
    clearTimeout(this.clock);
    for (const entry of this.pending.values()) entry.reject(GONE);
    this.pending.clear();
    if (this.proc) {
      this.proc.closing = true;
      this.proc.kill();
      this.proc = null;
      this.ready = false;
    }
  }
}
