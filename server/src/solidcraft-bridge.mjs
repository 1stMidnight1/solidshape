import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { loaded } from './cache.mjs';

const DEFAULT_CLI_CANDIDATES = [
  process.env.SOLIDCRAFT_CLI,
  path.resolve(import.meta.dirname, '../../bin/solidcraft-cli-0.75.0-windows-x64/solidcraft-cli.exe'),
  path.resolve(import.meta.dirname, '../../bin/solidcraft-cli.exe'),
  path.resolve(import.meta.dirname, '../../bin/solidcraft-cli'),
].filter(Boolean);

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
    /** Which design is in the engine, see `marksOf`. */
    this.loaded = null;
    /** The engine went away by itself; `onLost` brings its document back before anything else runs. */
    this.lost = false;
    this.onLost = null;
  }

  async start() {
    if (this.proc && !this.proc.killed) return;
    if (!this.cliPath || !fs.existsSync(this.cliPath)) {
      throw new Error(`solidcraft-cli not found at ${this.cliPath}`);
    }

    const args = ['mcp', '--headless', '--structured'];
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

  async execute(commandId, params = {}, timeoutMs = 120000) {
    const result = await this.callTool('call_command', { id: commandId, params }, timeoutMs);
    if (commandId === 'doc.open' || commandId === 'file.new') this.loaded = loaded(params.path);
    return result;
  }

  async inspect(measure = true) {
    return this.callTool('inspect_design', { measure });
  }

  async describeCommand(commandId) {
    return this.execute('engine.describe', { command: commandId });
  }

  async listCommands(query = '') {
    return this.callTool('find_commands', { query, limit: 200 });
  }

  /** `large` gives the mesh of a part the engine finds too big to hand over directly. */
  async getBodySnapshot(bodyName, large = null) {
    const [mesh, faces, edges] = await Promise.all([
      this.execute('model.mesh', { body: bodyName }).catch((e) => {
        if (large && /budget|exceeds/i.test(e.message)) return large(this, bodyName);
        throw e;
      }),
      this.execute('model.faces', { body: bodyName }),
      this.execute('model.edges', { body: bodyName }),
    ]);
    return { body: bodyName, mesh, faces: faces?.faces || [], edges: edges?.edges || [] };
  }

  async close() {
    if (this.proc) {
      this.proc.closing = true;
      this.proc.kill();
      this.proc = null;
      this.ready = false;
    }
  }
}
