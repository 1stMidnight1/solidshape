import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { loaded, noteWrite } from './cache.mjs';
import { Trail } from './trail.mjs';

/** Only these are known now; everything before is out of date. */
/** Changes that show in the feature list wherever they change a feature. */
const PARTLY = /^((solid|surface|sheet|sketch)\.|timeline\.(add|edit|redefine|rename|suppress)$)/;
/** The question about every feature. */
const FEATURES = ['timeline.inspect', { features: 'all' }];
const MAKERS = ['model.body_features', {}];
const keyOf = ([command, params = {}]) => command + JSON.stringify(params);

/** Features that are not as they were: id -> whether more than the name is new. */
function changedIn(before, now) {
  const was = new Map(before.timeline.map((t) => [t.id, t]));
  const changed = new Map();
  for (const t of now.timeline) {
    const o = was.get(t.id);
    const more = !o || o.ms !== t.ms || o.suppressed !== t.suppressed || o.rolled_back !== t.rolled_back || JSON.stringify([o.error, o.warning]) !== JSON.stringify([t.error, t.warning]);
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
/** Part -> features after a change, from those before it; null when it takes the engine to tell. `made` is what a new feature says of itself. */
function makersAfter(old, before, now, changed, made) {
  if (!old) return null;
  const line = new Map(now.timeline.map((t) => [t.id, t]));
  const built = [...changed].filter(([id, more]) => more && line.get(id).type !== 'SketchFeature').map(([id]) => id);
  let list = old.bodies;
  if (built.length) {
    const { feature, created_bodies: created, changed_bodies: altered, removed_bodies: removed } = made ?? {};
    // A part that comes off another one may have the features of that one too.
    if (!created || !altered || removed?.length || (created.length && altered.length) || built.length !== 1 || built[0] !== feature || before.timeline.some((t) => t.id === feature)) return null;
    list = [...list.map((b) => (altered.includes(b.body) ? { ...b, features: [...b.features, { id: feature }] } : b)), ...created.map((body) => ({ body, features: [{ id: feature }] }))];
  }
  if (before.timeline.some((t) => !line.has(t.id) && t.type !== 'SketchFeature')) return null;
  const names = new Set(now.bodies.map((b) => b.name));
  if (list.length !== now.bodies.length || !list.every((b) => names.has(b.body) && b.features.every((f) => line.has(f.id)))) return null;
  return { bodies: list.map((b) => ({ ...b, features: b.features.map(({ id }) => ({ id, name: line.get(id).name })) })) };
}

/** Where the answer about the design's parameters is kept. */
export const PARAMETERS = 'parameters.list{}';
/** The question about the whole design. */
export const WHOLE = ['document.inspect', { measure: false }];

/** The engine every host runs. Shapes one version saved are worked out again by another. */
export const ENGINE = '0.76.0';
/** As the engine writes it into files with solved shapes, for `solvedBy`. */
export const SOLVER = `${ENGINE} ${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-${{ win32: 'windows', darwin: 'macos' }[process.platform] ?? process.platform}`;

/** As `setup.mjs` puts it there. */
const SYSTEM = { win32: `windows-${process.arch}`, darwin: `macos-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}` }[process.platform] ?? `${process.platform}-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`;
const DEFAULT_CLI_CANDIDATES = [
  process.env.SOLIDCRAFT_CLI,
  path.resolve(import.meta.dirname, `../../bin/solidcraft-cli-${ENGINE}-${SYSTEM}/solidcraft-cli${process.platform === 'win32' ? '.exe' : ''}`),
  path.resolve(import.meta.dirname, '../../bin/solidcraft-cli.exe'),
  path.resolve(import.meta.dirname, '../../bin/solidcraft-cli'),
].filter(Boolean);

/** For whoever still wants something from an engine that was put away with its tab. */
export const GONE = Object.assign(new Error('This tab was changed in the meantime. Try again.'), { status: 409 });

/** Commands that change nothing. Their answers hold until the next one that does. */
const READ = /^(document\.(inspect|revision)|parameters\.list|appearance\.(list|library)|timeline\.(inspect|dependents)|model\.(mesh|edges|faces|threads|body_features)|sketch\.inspect|material\.list|assembly\.mass_properties|inspect\.(measure|isocurve)|engine\.\w+|(sketch|sheet)\.export_dxf|file\.(export|export_face_dxf|save_mesh|save_as)|canvas\.list|config\.table|component\.(list|links)|joint\.list|assembly\.bom|inspect\.interference|drawing\.(inspect|list|check|template\.list|view\.inspect|dimension\.inspect|note\.inspect|view\.projection_for|export))$/;
/** Of those, the ones that are not worth remembering or write a file. */
const ONCE = /^(file|sketch\.export|sheet|drawing\.(export|view\.projection_for))|isocurve/;

export function findSolidCraftCli() {
  for (const candidate of DEFAULT_CLI_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Persistent stdio JSON-RPC bridge to `solidcraft-cli mcp --headless --structured`.
 * Keeps a single warm SolidCraft B-rep engine session per server instance.
 */
export class SolidCraftBridge {
  /** From this many features on it pays to ask only for those that changed, */
  static many = 300;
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
    /** Features in the design, as of the last look at it. */
    this.size = 0;
    /** Which design is in the engine, see `marksOf`. */
    this.loaded = null;
    /** The engine went away by itself; `onLost` brings its document back before anything else runs. */
    this.lost = false;
    this.onLost = null;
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
      if (msg.id != null && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
      }
    });

    this.proc.stderr.on('data', (chunk) => {
      const text = chunk.toString().trim();
      if (text) this.lastError = text.slice(-400);
    });

    const proc = this.proc;
    proc.on('exit', (code) => {
      if (proc.closing) return;
      this.ready = false;
      console.warn(`[Engine] exited with code ${code}${this.lastError ? `: ${this.lastError}` : ''}`);
      const err = new Error('The CAD engine stopped and is being started again. The last change may be missing.');
      this.lost = true;
      setImmediate(() => this.runSerial(() => {}).catch(() => {}));
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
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

  _rpc(method, params, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      if (!this.proc?.stdin.writable) {
        return reject(new Error('solidcraft-cli stdin not writable'));
      }
      const id = ++this.seq;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`The CAD engine did not answer within ${Math.round(timeoutMs / 1000)} seconds.`));
          // It would hold up everything after this as well.
          this.proc?.kill();
        }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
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

  async callTool(name, args = {}, timeoutMs = 120000) {
    await this.ensureReady();
    const res = await this._rpc('tools/call', { name, arguments: args }, timeoutMs);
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
  async batch(steps, timeoutMs = 120000, how = { rollback: false }) {
    await this.ensureReady();
    const res = await this._rpc('tools/call', { name: 'batch', arguments: { commands: steps.map(([command, params = {}]) => ({ command, params })), ...how } }, timeoutMs);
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
  call(id, params = {}, timeoutMs) {
    return this.callTool('call_command', { id, params }, timeoutMs);
  }

  /** Runs a command. `also` are questions about the design after it that are asked in the same message. */
  async execute(id, params = {}, { timeout = 120000, also = [] } = {}) {
    if (READ.test(id)) {
      if (ONCE.test(id)) return this.call(id, params, timeout);
      const key = id + JSON.stringify(params);
      if (this.memo.has(key) && this.memo.get(key) !== null) return this.memo.get(key);
      const { revision, writing } = this;
      const answer = await this.call(id, params, timeout);
      if (!writing && !this.writing && revision === this.revision) this.keep([id, params], answer);
      return answer;
    }
    return this.run([[id, params]], { timeout, also });
  }

  /**
   * Runs changes that belong together and gives the answer to the last. The first must work; one after it that
   * does not ends the row, and with `all` counts as an error. `also` are questions about the design after them, asked in the same message.
   */
  async run(steps, { timeout = 120000, also = [], all = false } = {}) {
    if (!steps.length) return null;
    this.writing++;
    const known = this.memo;
    const before = known.get(keyOf(WHOLE)) ?? null;
    this.trail.note(before, known);
    const twin = this.mirror?.(steps);
    let told = false;
    try {
      await twin?.before?.();
      let done = 1;
      let failed = null;
      let result;
      const travels = steps.every(([id]) => /^edit\.(undo|redo)$/.test(id));
      const answers = new Map();
      if (steps.length + also.length > 1) {
        // What may be known already, or for the most part, is not asked before the design tells.
        const whole = also[0] === WHOLE;
        const partly = whole && !travels && before && this.size > SolidCraftBridge.many && steps.length === 1 && PARTLY.test(steps[0][0]);
        const later = !whole ? [] : travels ? also.slice(1) : partly ? also.filter((q) => [FEATURES, MAKERS].some((k) => keyOf(k) === keyOf(q) && known.get(keyOf(k)))) : [];
        const first = also.filter((q) => !later.includes(q));
        let looks;
        if (steps.length === 1 && this.single(1 + first.length)) {
          const made = this.call(...steps[0], timeout);
          looks = first.map(([c, p]) => this.call(c, p, timeout).catch(() => null));
          result = await made;
        } else {
          const r = await this.batch([...steps, ...first], timeout);
          if (!r.results.length) throw new Error(r.failed?.error || 'The CAD engine refused this.');
          done = Math.min(steps.length, r.results.length);
          result = r.results[done - 1];
          if (done < steps.length) failed = r.failed;
          looks = r.results.slice(steps.length);
        }
        const now = whole ? await looks[0] : null;
        this.trail.move(before, now, travels);
        const more = later.length && now && !failed ? this.rest(later, { known, before, now, travels, step: steps[0], result }) : [];
        const [firstly, lastly] = await Promise.all([Promise.all(looks), more]);
        for (const [i, a] of firstly.entries()) answers.set(first[i], a);
        for (const [q, a] of lastly) answers.set(q, a);
        // Asked for everything but the parameters: they are the same as before.
        if (whole && also.some(([c]) => c === 'sketch.inspect') && !also.some(([c]) => c === 'parameters.list') && known.get(PARAMETERS)) answers.set(['parameters.list', {}], known.get(PARAMETERS));
      } else {
        result = await this.call(...steps[0], timeout);
        this.trail.forget();
      }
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
      this.trail.forget();
      if (!told) twin?.after(0);
      throw e;
    } finally {
      this.writing--;
    }
  }

  /** Answers to the questions that waited for the design: from an earlier time it was like this, put together from those before, or asked. */
  async rest(questions, { known, before, now, travels, step, result }) {
    const have = new Map();
    let some = null;
    if (travels) for (const [k, a] of this.trail.recall(now)) have.set(k, a);
    else {
      const changed = changedIn(before, now);
      const makers = makersAfter(known.get(keyOf(MAKERS)), before, now, changed, /^(solid|surface|sheet)\./.test(step[0]) ? result : null);
      if (makers) have.set(keyOf(MAKERS), makers);
      const named = [step[1]?.feature, step[1]?.sketch, before.active_sketch, now.active_sketch, result?.feature, ...(step[1]?.features || [])].map((f) => now.timeline.find((t) => t.id === f || t.name === f)?.id);
      const ids = [...new Set([...changed.keys(), ...named])].filter((id) => id != null);
      if (ids.length < now.timeline.length / 2 && !renamedParts(before, now, changed)) some = ids;
    }
    const open = questions.filter((q) => !have.has(keyOf(q)));
    const asked = await this.read(open.map((q) => (some && keyOf(q) === keyOf(FEATURES) ? ['timeline.inspect', { features: some }] : q)));
    for (const [i, q] of open.entries()) {
      let answer = asked[i];
      if (some && answer && keyOf(q) === keyOf(FEATURES)) {
        const all = new Map([...known.get(keyOf(FEATURES)).features, ...answer.features].map((f) => [f.id, f]));
        const features = now.timeline.map((t) => all.get(t.id));
        answer = features.every(Boolean) ? { ...answer, features } : (await this.read([FEATURES]))[0];
      }
      have.set(keyOf(q), answer);
    }
    return questions.map((q) => [q, have.get(keyOf(q)) ?? null]);
  }

  /**
   * What a change to a drawing would answer. It is made, and a question about nothing after it takes it back at once.
   * The engine's own dry run draws every view anew, which takes seconds for a detailed model.
   */
  async glance(step) {
    const { results, failed } = await this.batch([step, ['drawing.dimension.inspect', { dimension: '8y0ckay9n6228' }]], 120000, { rollback: true });
    if (!results.length) throw new Error(failed?.error || 'The CAD engine refused this.');
    return results[0];
  }

  /** Runs steps, gives { results, failed } and puts everything back as it was. Only feature numbers are used up. */
  async rehearse(steps, timeoutMs = 120000) {
    return this.batch(steps, timeoutMs, { dry_run: true });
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
