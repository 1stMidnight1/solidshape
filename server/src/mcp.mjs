/**
 * Lets AI assistants work in documents, by the Model Context Protocol at /mcp. Each document an assistant works in is
 * open in a thread that runs the code of the page (mcp-worker.mjs), and everything goes through the same addresses as
 * the requests of a browser, with the rights of the account the assistant was connected to.
 *
 *   /mcp               requests, with the token made in Settings
 *   /mcp/file/<code>   files that were asked for or are to be sent; whoever has the link may use it for an hour
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { addressOf, isNear } from './device.mjs';
import { DIST, readBody, sendJson } from './web.mjs';

/** Until 2025-11-25 a client says hello first; since then every request stands on its own. */
const EARLIER = ['2025-11-25', '2025-06-18', '2025-03-26'];
const NOW = ['2026-07-28'];
const META = 'io.modelcontextprotocol/';
const HOUR = 3600e3;
/** A document nobody asked for in this time is closed; asking again opens it as it was. */
const IDLE = 10 * 60e3;
/** So many documents are open for assistants at once: fewer than a host opens, so that people always find room. */
const MOST = 4;
const LARGEST = 1 << 30;

const wrong = (code, message, status = 200, data) => Object.assign(new Error(message), { code, status, data });
const say = (text) => ({ content: [{ type: 'text', text }] });
const said = (e) => ({ ...say(e?.message || String(e)), isError: true });

/** Height over width of a picture. */
export function shapeOf(data, ext) {
  let [w, h] = [0, 0];
  if (ext === '.png' && data.length > 24) [w, h] = [data.readUInt32BE(16), data.readUInt32BE(20)];
  else if (/^\.jpe?g$/.test(ext)) {
    for (let i = 2; i + 9 < data.length && data[i] === 0xff; i += 2 + data.readUInt16BE(i + 2)) {
      if (data[i + 1] < 0xc0 || data[i + 1] > 0xcf || [0xc4, 0xc8, 0xcc].includes(data[i + 1])) continue;
      [h, w] = [data.readUInt16BE(i + 5), data.readUInt16BE(i + 7)];
      break;
    }
  } else if (ext === '.svg') {
    const tag = /<svg\b[^>]*>/i.exec(data.toString('utf8'))?.[0] ?? '';
    const size = (k) => Number(new RegExp(`\\s${k}\\s*=\\s*["']\\s*([\\d.]+)(?:px|mm|cm|in|pt)?\\s*["']`, 'i').exec(tag)?.[1]) || 0;
    const box = /\sviewBox\s*=\s*["']\s*([^"']+)/i.exec(tag)?.[1].trim().split(/[\s,]+/).map(Number) ?? [];
    [w, h] = size('width') && size('height') ? [size('width'), size('height')] : [box[2], box[3]];
  }
  return w > 0 && h > 0 ? h / w : 1;
}

/** What was given under a name the tool does not have, which would else be left out without a word. */
function strange(schema, x, where = '') {
  if (!x || typeof x !== 'object') return null;
  if (schema.anyOf) {
    const found = schema.anyOf.filter((s) => s.type === (Array.isArray(x) ? 'array' : 'object')).map((s) => strange(s, x, where));
    return found.length && found.every(Boolean) ? found[0] : null;
  }
  if (Array.isArray(x)) return schema.items ? x.map((y, i) => strange(schema.items, y, `${where}[${i}]`)).find(Boolean) ?? null : null;
  if (!schema.properties) return null;
  const known = Object.keys(schema.properties);
  const at = where && ` in ${where}`;
  for (const [k, y] of Object.entries(x)) {
    if (!known.includes(k)) return `There is no “${k}”${at}. ${known.length ? `There are: ${known.join(', ')}.` : 'It takes nothing.'}`;
    const more = strange(schema.properties[k], y, where ? `${where}.${k}` : k);
    if (more) return more;
  }
  return null;
}

/** A document as an assistant has it open. */
class Window {
  waiting = new Map();
  n = 0;
  used = Date.now();
  constructor(data, { onTab, onEnd }) {
    this.worker = new Worker(new URL('./mcp-worker.mjs', import.meta.url), { workerData: data });
    this.worker.on('message', ({ id, content, error, tab, gone, stack }) => {
      if (tab) onTab(tab);
      const w = this.waiting.get(id);
      this.waiting.delete(id);
      if (error == null) w?.done(content);
      else {
        if (stack && process.env.SOLIDSHAPE_DEBUG) console.error(stack);
        w?.fail(new Error(error));
      }
      if (gone) this.end();
    });
    const over = (e) => {
      for (const w of this.waiting.values()) w.fail(new Error(e?.message ? `This document stopped answering: ${e.message}` : 'This document was closed. Open it again.'));
      this.waiting.clear();
      onEnd();
    };
    this.worker.on('error', over);
    this.worker.on('exit', () => over());
    this.worker.unref();
  }
  /** `res`: where the answer goes. If that is closed before, nobody waits for it any more. */
  ask(tool, args, res) {
    this.used = Date.now();
    let quit;
    return new Promise((done, fail) => {
      const id = ++this.n;
      this.waiting.set(id, { done, fail });
      this.worker.postMessage({ id, tool, args });
      res.once('close', (quit = () => this.worker.postMessage({ quit: id })));
    }).finally(() => {
      this.used = Date.now();
      res.off('close', quit);
    });
  }
  end() {
    void this.worker.terminate();
  }
}

export class Mcp {
  /** Connection and document -> its window. */
  #windows = new Map();
  /** Chat -> { tabs: document -> tab }. */
  #chats = new Map();
  /** Code -> { name, file, t, session, way: 'in' | 'out', whole }. */
  #files = new Map();
  #dir = null;
  #tools = null;

  /** `base` is this server for itself, `cookie` the name of the one that holds a sign-in. */
  constructor({ base, cookie, version, sessionOf }) {
    Object.assign(this, { base, cookie, version, sessionOf });
    setInterval(() => this.#tidy(), 60e3).unref();
  }

  /** A connection was ended. */
  end(session) {
    for (const [k, w] of this.#windows) if (k.startsWith(`${session}|`)) w.end();
    for (const k of this.#chats.keys()) if (k.startsWith(`${session}|`)) this.#chats.delete(k);
    for (const [code, f] of this.#files) if (f.session === session) this.#drop(code);
  }
  stop() {
    for (const w of this.#windows.values()) w.end();
    if (this.#dir) fs.rmSync(this.#dir, { recursive: true, force: true });
  }
  #tidy() {
    const now = Date.now();
    for (const w of this.#windows.values()) if (!w.waiting.size && now - w.used > IDLE) w.end();
    for (const [code, f] of this.#files) if (now - f.t > HOUR) this.#drop(code);
  }

  /* -------------------------------------------------------------- requests */

  async answer(req, res, url) {
    const file = /^\/mcp\/file\/([\w-]{20,})(?:\/[^/]*)?$/.exec(url.pathname)?.[1];
    if (file) return this.#file(req, res, file);
    if (url.pathname !== '/mcp') return sendJson(res, 404, { error: 'Not found' });
    // Nothing is told by itself, so there is nothing to listen to.
    if (req.method !== 'POST') return void res.writeHead(405, { Allow: 'POST' }).end();
    const token = /^Bearer\s+([\w-]+)$/i.exec(req.headers.authorization || '')?.[1];
    const session = this.sessionOf(token);
    if (!session?.app) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      return sendJson(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Connect this app in SolidShape under Settings, Account, and use the token shown there.' } });
    }
    const from = { req, res, session: session.id, token, address: isNear(req) ? null : addressOf(req), link: `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}` };
    let asked;
    try {
      asked = JSON.parse((await readBody(req, 48 << 20)).toString('utf8'));
    } catch (e) {
      return sendJson(res, e.status || 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: e.status ? e.message : 'The request could not be read.' } });
    }
    const all = [asked].flat();
    const answers = (await Promise.all(all.map((m) => this.#one(m, from, res)))).filter(Boolean);
    if (!answers.length) return void res.writeHead(202).end();
    const { status = 200 } = answers[0];
    for (const a of answers) delete a.status;
    return sendJson(res, Array.isArray(asked) ? 200 : status, Array.isArray(asked) ? answers : answers[0]);
  }

  async #one(m, from, res) {
    const id = m?.id;
    try {
      if (m?.jsonrpc !== '2.0' || typeof m.method !== 'string') {
        // Answers to questions this server never asks.
        if (m?.jsonrpc === '2.0' && ('result' in m || 'error' in m)) return null;
        throw wrong(-32600, 'This is no request.', 400);
      }
      const late = this.#isLate(m, from.req);
      if (id === undefined) return null;
      return { jsonrpc: '2.0', id, result: await this.#do(m.method, m.params ?? {}, from, late, res) };
    } catch (e) {
      if (!e.code || typeof e.code !== 'number') console.warn('[MCP]', e.message);
      return { status: e.status ?? 500, jsonrpc: '2.0', id: id ?? null, error: { code: typeof e.code === 'number' ? e.code : -32603, message: e.message, ...(e.data && { data: e.data }) } };
    }
  }
  /** Whether it speaks the version in which every request says all about itself, and does so rightly. */
  #isLate({ method, params }, { headers }) {
    const said = headers['mcp-protocol-version'];
    const meta = params?._meta;
    const version = meta?.[`${META}protocolVersion`];
    if (version === undefined && (EARLIER.includes(said) || (!said && method !== 'server/discover') || method === 'initialize')) return false;
    if (typeof version !== 'string' && said && ![...NOW, ...EARLIER].includes(said)) throw wrong(-32022, 'Unsupported protocol version', 400, { supported: [...NOW, ...EARLIER], requested: said });
    if (typeof version !== 'string' || typeof meta[`${META}clientCapabilities`] !== 'object') throw wrong(-32602, `_meta needs ${META}protocolVersion and ${META}clientCapabilities`, 400);
    const plain = (h) => {
      const packed = /^=\?base64\?(.*)\?=$/.exec(h ?? '')?.[1];
      return packed === undefined ? h : Buffer.from(packed, 'base64').toString('utf8');
    };
    if (said !== version) throw wrong(-32020, 'MCP-Protocol-Version does not match the request', 400);
    if (!NOW.includes(version)) throw wrong(-32022, 'Unsupported protocol version', 400, { supported: [...NOW, ...EARLIER], requested: version });
    if (headers['mcp-method'] !== method) throw wrong(-32020, 'Mcp-Method does not match the request', 400);
    if (method === 'tools/call' && plain(headers['mcp-name']) !== params.name) throw wrong(-32020, 'Mcp-Name does not match the request', 400);
    return true;
  }

  async #do(method, params, from, late, res) {
    const { TOOLS, LIBRARY_TOOLS, INSTRUCTIONS } = await this.#about();
    const me = { name: 'solidshape', title: 'SolidShape', version: this.version };
    const whole = (x) => (late ? { resultType: 'complete', ...x } : x);
    const kept = late ? { ttlMs: HOUR, cacheScope: 'private' } : {};
    switch (method) {
      case 'initialize':
        // Only tells chats of one connection apart; one that does not send it back is served as well.
        res.setHeader('Mcp-Session-Id', crypto.randomUUID());
        return { protocolVersion: EARLIER.includes(params.protocolVersion) ? params.protocolVersion : EARLIER[0], capabilities: { tools: {} }, serverInfo: me, instructions: INSTRUCTIONS };
      case 'server/discover':
        return whole({ supportedVersions: [...NOW, ...EARLIER], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...kept, _meta: { [`${META}serverInfo`]: me } });
      case 'ping':
        return {};
      case 'tools/list':
        return whole({ tools: [...LIBRARY_TOOLS, ...TOOLS], ...kept });
      case 'tools/call': {
        const { name, arguments: args = {} } = params;
        const own = LIBRARY_TOOLS.some((t) => t.name === name);
        const tool = [...LIBRARY_TOOLS, ...TOOLS].find((t) => t.name === name);
        if (!tool) throw wrong(-32602, `Unknown tool: ${name}`);
        if (!args || typeof args !== 'object') throw wrong(-32602, 'arguments must be an object');
        const odd = strange(tool.inputSchema, args);
        if (odd) return whole(said(odd));
        const chat = this.#chat(from);
        return whole(await (own ? OWN[name](new Library(this, from, chat), args) : this.#inDocument(name, args, from, chat)).catch(said));
      }
      default:
        throw wrong(-32601, `Unknown method: ${method}`, late ? 404 : 200);
    }
  }
  #about() {
    return (this.#tools ??= import(pathToFileURL(path.join(DIST, 'mcp/tools.mjs')).href).catch((e) => {
      this.#tools = null;
      throw e;
    }));
  }
  #chat({ req, session }) {
    const id = `${session}|${String(req.headers['mcp-session-id'] ?? '').slice(0, 100)}`;
    const chat = this.#chats.get(id) ?? { tabs: new Map() };
    this.#chats.delete(id);
    this.#chats.set(id, chat);
    if (this.#chats.size > 500) this.#chats.delete(this.#chats.keys().next().value);
    return chat;
  }

  /* -------------------------------------------------------------- documents */

  /** A request to this very server, as the one who connected the assistant. */
  async ask(from, to, init = {}) {
    const r = await fetch(this.base + to, { ...init, headers: { ...this.#as(from), ...init.headers } });
    if (r.ok) return init.raw ? r : r.json();
    const { error } = await r.json().catch(() => ({}));
    throw new Error(error || `The host answered with ${r.status}.`);
  }
  #as = ({ token, address }) => ({ cookie: `${this.cookie}=${token}`, ...(address && { 'x-forwarded-for': address }) });

  /** Calls a tool in the window of a document. */
  async inWindow(doc, name, args, from, chat) {
    const key = `${from.session}|${doc}|${from.address ?? ''}|${from.req.headers['mcp-session-id'] ?? ''}`;
    let w = this.#windows.get(key);
    if (!w) {
      const spare = [...this.#windows.values()].filter((x) => !x.waiting.size).sort((a, b) => a.used - b.used);
      for (let n = this.#windows.size; n >= MOST && spare.length; n--) spare.shift().end();
      w = new Window(
        { base: this.base, doc, headers: this.#as(from), tab: chat.tabs.get(doc), bundle: pathToFileURL(path.join(DIST, 'mcp/main.mjs')).href },
        { onTab: (tab) => chat.tabs.set(doc, tab), onEnd: () => this.#windows.get(key) === w && this.#windows.delete(key) }
      );
      this.#windows.set(key, w);
    }
    return w.ask(name, args, from.res);
  }
  async #inDocument(name, { document, ...args }, from, chat) {
    // Clients need not tell their chats apart, so the document used last may be that of another chat.
    if (!document) throw new Error('Give the document this is for, by its name or id. list_documents shows what there is; create_document makes a new one.');
    const doc = await new Library(this, from, chat).idOf(document);
    const content = await this.inWindow(doc, name, await this.#withFiles(args, doc, from), from, chat);
    const out = [];
    for (const c of content) out.push(c.type === 'made' ? { type: 'text', text: await this.#made(c, doc, from) } : c);
    return { content: out };
  }

  /* -------------------------------------------------------------- files */

  #drop(code) {
    const f = this.#files.get(code);
    this.#files.delete(code);
    if (f) fs.rm(f.file, { force: true }, () => {});
  }
  #place(name, way, session) {
    this.#dir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'solidshape-files-'));
    const code = crypto.randomBytes(24).toString('base64url');
    const f = { name: path.basename(String(name)).slice(0, 200), file: path.join(this.#dir, code), t: Date.now(), session, way, whole: false };
    this.#files.set(code, f);
    return { code, f };
  }
  /** Somebody sends a file, or comes for one. */
  async #file(req, res, code) {
    const f = this.#files.get(code);
    if (!f || Date.now() - f.t > HOUR) return sendJson(res, 404, { error: 'This link has expired.' });
    if (f.way === 'out') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Content-Length': fs.statSync(f.file).size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return void (req.method === 'HEAD' ? res.end() : fs.createReadStream(f.file).on('error', () => res.destroy()).pipe(res));
    }
    if (req.method !== 'PUT' && req.method !== 'POST') return void res.writeHead(405).end();
    if (f.whole || f.coming) return sendJson(res, 409, { error: 'This file is here already.' });
    f.coming = true;
    try {
      let size = 0;
      const count = new Transform({ transform: (c, _, next) => ((size += c.length) > LARGEST ? next(Object.assign(new Error('This file is too large.'), { status: 413 })) : next(null, c)) });
      await pipeline(req, count, fs.createWriteStream(f.file));
      f.whole = true;
    } finally {
      f.coming = false;
    }
    return sendJson(res, 200, { ok: true });
  }
  /** Takes in a file that is sent along, or tells where it is to be sent. */
  receive({ name, data }, from) {
    if (!name || !path.extname(name)) throw new Error('Give the name of the file with its ending, such as bracket.step.');
    const { code, f } = this.#place(name, 'in', from.session);
    if (data == null) return `Send it with: curl -fsS -T "${f.name.replace(/["$`\\]/g, '_')}" ${from.link}/mcp/file/${code}/\nThen use it as file-${code}. The link works once, for an hour.`;
    fs.writeFileSync(f.file, Buffer.from(String(data).replace(/^data:[^,]*,/, ''), 'base64'));
    f.whole = true;
    return `Use it as file-${code}. It is kept for an hour.`;
  }
  /** A file that was sent, by the name it was given. */
  sent(handle, from) {
    const f = this.#files.get(String(handle).replace(/^file-/, ''));
    if (!f || f.way !== 'in' || f.session !== from.session) throw new Error(`There is no file “${handle}”. Use send_file first.`);
    if (!f.whole) throw new Error(`${f.name} has not arrived yet. Send it to the link from send_file first.`);
    return f;
  }
  /** The host keeps files that go into a document with it, so they are sent there; the names of files become what the page has of them. */
  async #withFiles(x, doc, from) {
    if (typeof x === 'string' && /^file-[\w-]{32}$/.test(x)) {
      const f = this.sent(x, from);
      const { path: at } = await this.ask(from, `/d/${doc}/api/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: await fs.openAsBlob(f.file) });
      const ext = path.extname(f.name).toLowerCase();
      return { path: at, name: f.name, ...(/^\.(png|jpe?g|svg)$/.test(ext) && { ratio: shapeOf(fs.readFileSync(f.file), ext) }) };
    }
    if (Array.isArray(x)) return Promise.all(x.map((y) => this.#withFiles(y, doc, from)));
    if (x && typeof x === 'object') return Object.fromEntries(await Promise.all(Object.entries(x).map(async ([k, y]) => [k, await this.#withFiles(y, doc, from)])));
    return x;
  }
  /** Gives a link to a file that was made. */
  async #made({ file, text, kept }, doc, from) {
    if (kept) return `Exported to ${kept} on the host.`;
    const { code, f } = this.#place((file ?? text).name, 'out', from.session);
    if (file) {
      const r = await this.ask(from, `/d/${doc}/api/file/download?path=${encodeURIComponent(file.path)}`, { raw: true });
      await pipeline(r.body, fs.createWriteStream(f.file));
    } else fs.writeFileSync(f.file, text.body);
    f.whole = true;
    return `${f.name} (${Math.max(1, Math.round(fs.statSync(f.file).size / 1024))} KB): ${from.link}/mcp/file/${code}/${encodeURIComponent(f.name)}\nWhoever has this link can download it for an hour, for example with curl.`;
  }
}

/** The list of documents, as the one who connected the assistant sees it. */
class Library {
  constructor(mcp, from, chat) {
    Object.assign(this, { mcp, from, chat });
  }
  list = () => this.mcp.ask(this.from, '/api/library');
  do = (what, body) => this.mcp.ask(this.from, `/api/library/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  /** One of a kind by its id, its name or a link. */
  one(all, name, kind) {
    const want = String(name).trim();
    const id = /\/d\/([\w-]+)/.exec(want)?.[1] ?? want;
    const hit = all.find((x) => x.id === id);
    if (hit) return hit;
    const same = all.filter((x) => x.name === want);
    const like = same.length ? same : all.filter((x) => x.name.toLowerCase() === want.toLowerCase());
    if (like.length === 1) return like[0];
    if (like.length) throw new Error(`${like.length} ${kind}s are called “${want}”. Give the id of one: ${like.map((x) => `${x.id}${x.edited ? ` (changed ${day(x.edited)})` : ''}`).join(', ')}.`);
    const near = all.filter((x) => x.name.toLowerCase().includes(want.toLowerCase())).slice(0, 10);
    throw new Error(`There is no ${kind} “${want}”.${near.length ? ` Like it are: ${near.map((x) => x.name).join(', ')}.` : ''}`);
  }
  async idOf(name) {
    return this.one((await this.list()).docs, name, 'document').id;
  }
  async open(id) {
    const content = await this.mcp.inWindow(id, 'get_overview', {}, this.from, this.chat);
    return { content: [{ type: 'text', text: `Document id: ${id} — link for people: ${this.from.link}/d/${id}` }, ...content] };
  }
}
const day = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

/** What the server does by itself. */
const OWN = {
  async list_documents(l, { search, trash }) {
    const { docs, folders } = await l.list();
    const named = new Map(folders.map((f) => [f.id, f]));
    const where = (f) => (f && named.has(f) ? [where(named.get(f).parent), named.get(f).name].filter(Boolean).join(' / ') : '');
    const all = docs.filter((d) => Boolean(d.trashed) === Boolean(trash) && (!search || d.name.toLowerCase().includes(String(search).toLowerCase()))).sort((a, b) => (b.edited ?? 0) - (a.edited ?? 0));
    const lines = all.slice(0, 200).map((d) => [`${d.name} — ${d.id}`, d.edited && `changed ${day(d.edited)} UTC`, where(d.folder) && `in ${where(d.folder)}`, !d.mine && `of ${d.owner?.display}`, d.starred && 'starred', d.missing && 'its file is missing', d.windows && 'open now'].filter(Boolean).join(', '));
    return say([lines.join('\n') || (search || trash ? 'Nothing found.' : 'There are no documents yet.'), all.length > 200 && `${all.length - 200} more. Use search.`, folders.length && !trash && `Folders: ${folders.map((f) => `${where(f.id)} (${f.id})`).join('; ')}`].filter(Boolean).join('\n'));
  },
  open_document: async (l, { document }) => l.open(await l.idOf(document ?? '')),
  async create_document(l, { name, folder, units, file }) {
    const to = folder ? l.one((await l.list()).folders, folder, 'folder').id : null;
    if (!file) return l.open((await l.do('new', { name, folder: to, ...(units && { units }) })).id);
    const f = l.mcp.sent(file, l.from);
    const { id } = await l.mcp.ask(l.from, `/api/library/import?name=${encodeURIComponent(f.name)}${to ? `&folder=${to}` : ''}`, { method: 'POST', body: await fs.openAsBlob(f.file) });
    if (name) await l.do('rename', { id, name });
    return l.open(id);
  },
  async manage_documents(l, { action, documents = [], folder, name }) {
    const { docs, folders } = await l.list();
    const ids = [documents].flat().map((d) => l.one(docs, d, 'document').id);
    const its = folder ? l.one(folders, folder, 'folder').id : null;
    const need = (ok, what) => {
      if (!ok) throw new Error(`Give ${what}.`);
    };
    if (/^(duplicate|move|star|unstar|trash|restore|rename)$/.test(action)) need(ids.length, 'the documents');
    if (/^(rename|create_folder|rename_folder)$/.test(action)) need(name, 'the name');
    if (/^(rename|delete)_folder$/.test(action)) need(its, 'the folder');
    switch (action) {
      case 'rename':
        need(ids.length === 1, 'one document');
        await l.do('rename', { id: ids[0], name });
        break;
      case 'duplicate': {
        const made = [];
        for (const id of ids) made.push((await l.do('duplicate', { id, ...(name && ids.length === 1 && { name }) })).id);
        return say(`Done. The ${made.length > 1 ? 'copies are' : 'copy is'} ${made.join(', ')}.`);
      }
      case 'move':
        await l.do('move', { ids, to: its });
        break;
      case 'star':
      case 'unstar':
        await l.do('star', { ids, on: action === 'star' });
        break;
      case 'trash':
      case 'restore':
        await l.do(action, { ids });
        break;
      case 'create_folder':
        return say(`Done. Its id is ${(await l.do('newfolder', { name, parent: its })).id}.`);
      case 'rename_folder':
        await l.do('folder', { id: its, name });
        break;
      case 'delete_folder':
        await l.do('dropfolder', { id: its });
        break;
      default:
        throw new Error('action is one of: rename, duplicate, move, star, unstar, trash, restore, create_folder, rename_folder, delete_folder.');
    }
    return say('Done.');
  },
  send_file: async (l, a) => say(l.mcp.receive(a, l.from)),
};
