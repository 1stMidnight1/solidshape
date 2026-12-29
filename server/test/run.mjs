import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { inFull } from '../src/files.mjs';
import { readMesh } from '../../web/src/mesh.ts';

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

/** Starts a server of its own with empty folders, away from the user's documents. */
export async function startServer({ dir = fs.mkdtempSync(path.join(inFull(os.tmpdir()), 'solidshape-test-')), env = {}, setup = true, port = null } = {}) {
  port ??= await freePort();
  const base = `http://127.0.0.1:${port}`;
  const projects = path.join(dir, 'projects');
  const proc = spawn(process.execPath, ['src/server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), SOLIDSHAPE_PROJECTS_DIR: projects, SOLIDSHAPE_HISTORY_DIR: path.join(dir, 'history'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => (log = (log + d).slice(-400000)));
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 600 || proc.exitCode != null) throw new Error(`The server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  /** Everybody who is signed in, by username; `as` says who asks from now on. */
  const cookies = {};
  let who = null;
  const enter = async (how, body) => {
    const r = await fetch(`${base}/api/account/${how}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
    who = j.me.name;
    cookies[who] = r.headers.get('set-cookie').split(';')[0];
    return j.me;
  };
  if (setup) await enter((await (await fetch(`${base}/api/me`)).json()).setup ? 'setup' : 'signin', { name: 'owner', password: 'correct horse' });
  /** The document that is worked on; its addresses are given without it. */
  let doc = null;
  const at = (url) => (/^\/(d|api\/(library|hosts?|sync|prefs|devices|health|me|account|users|people))\b/.test(url) ? url : `/d/${doc}${url}`);
  const send = async (method, url, body) => {
    const r = await fetch(base + at(url), { method, headers: { 'content-type': 'application/json', cookie: cookies[who] ?? '' }, body: body && JSON.stringify(body) });
    let bytes = Buffer.from(await r.arrayBuffer());
    let parts = null;
    // A frame: the length of the JSON, the JSON, and the shapes of the parts.
    if (r.headers.get('content-type') === 'application/x-solidshape') {
      const n = bytes.readUInt32LE(0);
      [bytes, parts] = [bytes.subarray(4, 4 + n), bytes.subarray(4 + n)];
    }
    const text = bytes.toString();
    let json;
    try { json = JSON.parse(text); } catch { json = { text }; }
    if (parts) for (const s of Object.values(json.shapes)) if (s?.mesh) s.mesh = readMesh(parts.subarray(s.mesh[0], s.mesh[0] + s.mesh[1]));
    if (!r.ok) throw Object.assign(new Error(json.error || text), { status: r.status, body: json });
    // Large fields come once and are named by number, see `encode` in cache.mjs.
    const state = json.state ?? (json.tabs ? json : null);
    if (json.shapes && state) for (const [k, v] of Object.entries(state)) if (typeof v === 'number' && json.shapes[v] !== undefined && k !== 'seq') state[k] = json.shapes[v];
    return json;
  };
  return {
    base, port, dir, projects, log: () => log,
    enter, as: (name) => (who = name), cookie: () => cookies[who] ?? '', remember: (name, cookie) => ((cookies[name] = cookie), (who = name)),
    get: (url) => send('GET', url),
    post: (url, body = {}) => send('POST', url, body),
    run: (command, params = {}) => send('POST', '/api/execute', { command, params }),
    state: () => send('GET', '/api/state'),
    /** Goes over to a document. */
    turn: (id) => (doc = id),
    async create(name, more = {}) {
      doc = (await send('POST', '/api/library/new', { name, units: 'mm', ...more })).id;
      return doc;
    },
    async bring(name, data) {
      const r = await fetch(`${base}/api/library/import?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { cookie: cookies[who] ?? '' }, body: data });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      return (doc = j.id);
    },
    list: () => send('GET', '/api/library'),
    /** What a dialog sends when it is accepted. */
    feature: (command, params, more = {}) => send('POST', '/api/feature/commit', { command, params, name: more.name ?? command, ui: { values: {}, picks: {} }, consumes: [], editing: null, ...more }),
    async stop({ keep = false } = {}) {
      if (proc.exitCode != null || proc.signalCode != null) return keep || fs.rmSync(dir, { recursive: true, force: true });
      const gone = new Promise((r) => proc.once('exit', r));
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      else proc.kill();
      await gone;
      await new Promise((r) => setTimeout(r, 300));
      if (!keep) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
