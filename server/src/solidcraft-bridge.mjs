import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { loaded, noteWrite } from './cache.mjs';

/** Only these are known now; everything before is out of date. */
function setAnswers(bridge, questions, answers, listed) {
  bridge.memo.clear();
  if (listed) bridge.memo.set(PARAMETERS, listed);
  answers.forEach((a, i) => bridge.keep(questions[i], a));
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
      for (let rest = open; rest.length; ) {
        const { results } = await this.batch(rest);
        if (!writing && !this.writing && revision === this.revision) results.forEach((r, i) => this.keep(rest[i], r));
        else return Promise.all(steps.map(([c, p]) => this.call(c, p).catch(() => null)));
        if (results.length < rest.length) this.keep(rest[results.length], null);
        rest = rest.slice(results.length + 1);
      }
    }
    return keys.map((k) => this.memo.get(k) ?? null);
  }
  keep([command, params = {}], answer) {
    this.memo.set(command + JSON.stringify(params), answer);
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
      if (!writing && !this.writing && revision === this.revision) this.memo.set(key, answer);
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
    const twin = this.mirror?.(steps);
    let told = false;
    try {
      await twin?.before?.();
      let done = 1;
      let failed = null;
      let result;
      if (steps.length + also.length > 1) {
        const r = await this.batch([...steps, ...also], timeout);
        if (!r.results.length) throw new Error(r.failed?.error || 'The CAD engine refused this.');
        done = Math.min(steps.length, r.results.length);
        result = r.results[done - 1];
        if (done < steps.length) failed = r.failed;
        // Asked for everything but the parameters: they are the same as before.
        const listed = also[0] === WHOLE && also.some(([c]) => c === 'sketch.inspect') && !also.some(([c]) => c === 'parameters.list') ? this.memo.get(PARAMETERS) : null;
        if (this.writing === 1) setAnswers(this, also, r.results.slice(steps.length), listed);
        else this.memo.clear();
      } else {
        result = await this.call(...steps[0], timeout);
        this.memo.clear();
      }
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
      this.memo.clear();
      if (!told) twin?.after(0);
      throw e;
    } finally {
      this.writing--;
    }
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
  /** Name -> size, area and so on of these parts. */
  async measure(names) {
    if (!names.length) return new Map();
    const r = await this.execute('inspect.measure', { bodies: names });
    return new Map((r?.bodies || []).map((b) => [b.name, b]));
  }

  async describeCommand(commandId) {
    return this.execute('engine.describe', { command: commandId });
  }

  async listCommands(query = '') {
    return this.callTool('find_commands', { query, limit: 25 });
  }

  /** Mesh, faces, edges and sizes of parts, in one message. `large` gives the mesh of one the engine finds too big to hand over directly. */
  async readBodies(names, large) {
    const all = await this.ask(names.flatMap((body) => [['inspect.measure', { bodies: [body] }], ['model.mesh', { body }], ['model.faces', { body }], ['model.edges', { body }]]));
    return Promise.all(
      names.map(async (name, i) => {
        const [size, mesh, faces, edges] = all.slice(4 * i);
        return { name, size: size?.bodies?.[0] ?? {}, mesh: mesh ?? (await large(this, name)), faces: faces?.faces || [], edges: edges?.edges || [] };
      })
    );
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
