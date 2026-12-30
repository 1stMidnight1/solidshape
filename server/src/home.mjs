/**
 * This host as one that is linked to another, the home host, which keeps the accounts and says who may open what.
 *
 * It belongs to one account and keeps copies of all documents that account can open. A document runs in one place at a
 * time; whoever opens one asks the home host where that is. While the home host cannot be reached this one goes on
 * with its copies, and what was changed is sent when it is back (`sync.mjs`).
 *
 * Others with access to this host can have their documents worked on here. Of those nothing is kept.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import WebSocket from 'ws';
import { deleteFiles, fileName, nameOf, unusedFile } from './files.mjs';
import { DATA, HOST_NAME, host, saveHost } from './host.mjs';
import { watch } from './beat.mjs';
import { RemoteStudio, SYNC } from './hosts.mjs';
import { writeWhole } from './scfile.mjs';
import { ENGINE } from './engine.mjs';
import { agree, commonOf, isAhead, nowOf, packChanges, take } from './sync.mjs';

const fail = (status, text) => Object.assign(new Error(text), { status });
const wait = (ms) => new Promise((r) => setTimeout(r, ms).unref());
export const SYSTEM = { win32: 'Windows', darwin: 'Mac', linux: 'Linux' }[process.platform] ?? process.platform;

/** One job after another for each document. */
export function lanes() {
  const last = new Map();
  return (id, fn) => {
    const next = (last.get(id) ?? Promise.resolve()).then(fn, fn);
    const end = next.catch(() => {}).then(() => last.get(id) === end && last.delete(id));
    last.set(id, end);
    return next;
  };
}

/** The address somebody typed, as one to connect to. */
export function addressIn(text) {
  let t = String(text ?? '').trim();
  if (!t) throw fail(400, 'Enter the address of the host.');
  const plain = !/^https?:\/\//i.test(t);
  if (plain) t = `http://${t}`;
  try {
    const url = new URL(t);
    if (plain && !url.port) url.port = '4040';
    return url.origin;
  } catch {
    throw fail(400, 'This isn’t a valid address.');
  }
}

export class Home {
  online = false;
  /** Why there is no connection, if it is something the user has to see to. */
  error = null;
  /** When everything was in sync last. */
  last = null;
  onChange = () => {};
  /** Documents of others that are worked on here: id -> { name, path, units }. */
  lent = new Map();
  /** Those that were closed and are being sent: id -> promise. */
  finishing = new Map();
  #ws = null;
  #serial = lanes();
  #timers = new Map();
  #sentFiles = new Map();
  /** What the home host has: id -> head. */
  #heads = new Map();
  /** Those whose files it has up to date. */
  #whole = new Set();
  #tries = 0;
  #stopped = false;
  /** Documents that have to be closed here before they can be synced. */
  #closing = new Set();

  constructor({ library, accounts, pool, inner }) {
    Object.assign(this, { library, accounts, pool, inner });
    this.lentFile = path.join(DATA, 'lent.json');
    try {
      this.lent = new Map(Object.entries(JSON.parse(fs.readFileSync(this.lentFile, 'utf8'))));
    } catch {}
  }

  get is() {
    return host.home ?? null;
  }
  get name() {
    return this.is?.name ?? 'The other host';
  }
  off() {
    return fail(503, `${this.name} is offline. Try again when it’s back.`);
  }
  dir = (id) => path.join(DATA, id);
  doc = (id) => this.library.docs.get(id) ?? this.lent.get(id);
  /** Whether a process of this host has the document open. */
  runs = (id) => Boolean(this.pool.get(id) && !this.pool.get(id).remote);
  ahead = (id) => {
    const d = this.doc(id);
    return Boolean(d?.path) && isAhead(this.dir(id), d.path, this.runs(id));
  };
  /** Documents with changes the home host does not have yet. */
  waiting() {
    return [...this.library.docs].filter(([id, d]) => !d.trashed && (d.there || fs.existsSync(path.join(this.dir(id), 'now.json'))) && this.ahead(id)).length;
  }

  /* ------------------------------------------------------------ asking the home host */

  request({ headers = {}, ...options }, onAnswer) {
    const url = new URL(this.is.url);
    const safe = url.protocol === 'https:';
    this.agent ??= new (safe ? https : http).Agent({ keepAlive: true, maxSockets: 32 });
    const { origin, host: _, cookie, 'x-solidshape-user': __, 'x-solidshape-key': ___, ...kept } = headers;
    return (safe ? https : http).request({ host: url.hostname, port: url.port || (safe ? 443 : 80), agent: this.agent, ...options, headers: { ...kept, 'x-solidshape-host': `${this.is.id}.${this.is.token}` } }, onAnswer);
  }
  /** Asks for something; gives the answer, as data with `raw`. */
  ask(to, what = {}, { raw = false, method = 'POST', ms = 120000 } = {}) {
    return new Promise((ok, no) => {
      const body = Buffer.isBuffer(what) ? what : Buffer.from(JSON.stringify(what));
      const out = this.request({ method, path: to, timeout: ms, headers: { 'content-type': Buffer.isBuffer(what) ? 'application/octet-stream' : 'application/json', ...(method === 'GET' ? {} : { 'content-length': body.length }) } }, async (back) => {
        try {
          const chunks = [];
          for await (const c of back) chunks.push(c);
          const data = Buffer.concat(chunks);
          if (back.statusCode >= 400) {
            let text = null;
            try {
              text = JSON.parse(data.toString()).error;
            } catch {}
            return no(fail(back.statusCode, text ?? `${this.name} refused this.`));
          }
          ok(raw ? data : JSON.parse(data.toString() || '{}'));
        } catch (e) {
          no(e);
        }
      });
      out.on('timeout', () => out.destroy(new Error('timeout')));
      out.on('error', () => no(this.off()));
      out.end(method === 'GET' ? undefined : body);
    });
  }

  /* ------------------------------------------------------------ the connection */

  /** Links this host to an account of another one. */
  async join({ address, name, password }) {
    const url = addressIn(address);
    const was = host.home;
    if (this.accounts.users.size > 1) throw fail(400, 'Remove the other accounts of this host first.');
    host.home = { url, id: '-', token: '-', name: new URL(url).hostname };
    this.agent = null;
    let made;
    try {
      made = await this.ask('/api/sync/join', { name, password, host: HOST_NAME, system: SYSTEM, engine: ENGINE, sync: SYNC }, { ms: 15000 });
      if (!made.token) throw fail(400, 'There is no SolidShape host at this address.');
    } catch (e) {
      host.home = was;
      this.agent = null;
      throw e.status === 503 ? fail(503, 'There is no answer from this address. Check it, and that remote access is on there.') : e;
    }
    host.home = { url, id: made.id, token: made.token, user: made.user, name: made.name, password: await this.accounts.noted(password) };
    await saveHost();
    const old = this.accounts.owner;
    this.accounts.takeOver(old, made.user, made.card);
    this.library.takeOver(old, made.user);
    this.connect();
    for (let i = 0; i < 50 && !this.online; i++) await wait(100);
    return made.user;
  }
  /** Goes on by itself. The copies stay, but for those of other people's documents. */
  async leave() {
    const { user, password } = this.is;
    await this.ask('/api/hosts/drop', { id: this.is.id }).catch(() => {});
    // A list that is still on its way would bring back what goes now.
    this.#stopped = true;
    this.online = false;
    this.#ws?.terminate();
    await this.mirroring?.catch(() => {});
    for (const [id, d] of [...this.library.docs]) {
      if (d.owner === user) continue;
      await this.#serial(id, async () => {
        if (this.pool.get(id)) await this.pool.close(id);
        this.#forget(id);
      });
    }
    host.home = null;
    await saveHost();
    for (const u of [...this.accounts.users.keys()]) if (u !== user) this.accounts.users.delete(u);
    // The one used here last goes on to work.
    this.accounts.get(user).password ??= password ?? null;
    await this.accounts.save();
    this.onChange();
  }

  connect() {
    if (!this.is) return;
    this.#stopped = false;
    const { url, id, token } = this.is;
    const ws = (this.#ws = new WebSocket(`${url.replace(/^http/, 'ws')}/api/sync/ws`, { headers: { 'x-solidshape-host': `${id}.${token}` }, handshakeTimeout: 10000, perMessageDeflate: false }));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', engine: ENGINE, sync: SYNC, system: SYSTEM, open: [...this.pool.open.keys()].filter(this.runs) })));
    ws.on('message', (data) => void this.#told(JSON.parse(data.toString())).catch((e) => console.warn('[Home]', e.message)));
    ws.on('unexpected-response', (_, res) => {
      if (res.statusCode === 401 || res.statusCode === 403) this.error = `This host is no longer connected to ${this.name}.`;
      ws.terminate();
    });
    watch(ws, () => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#lost();
      if (this.#stopped) return;
      setTimeout(() => !this.#ws && !this.#stopped && this.connect(), this.error ? 60e3 : Math.min(15000, 1000 * 1.6 ** this.#tries++)).unref();
    });
  }
  #lost() {
    if (!this.online) return;
    this.online = false;
    this.agent?.destroy();
    this.agent = null;
    for (const [id, s] of [...this.pool.open]) {
      if (!s.remote) continue;
      this.pool.open.delete(id);
      s.end();
    }
    this.onChange();
  }
  async #told(m) {
    if (m.type === 'refused') {
      this.error = m.text;
      this.onChange();
      return this.#ws?.close();
    }
    if (m.type === 'dropped') {
      this.error = `This host is no longer connected to ${this.name}.`;
      return this.onChange();
    }
    if (m.type === 'welcome') {
      this.error = null;
      this.#tries = 0;
      Object.assign(this.is, { name: m.name });
      await this.mirror();
      this.online = true;
      this.onChange();
      return this.syncAll();
    }
    if (m.type === 'dial') return this.#dial(m.n);
    if (m.type === 'library' || m.type === 'people' || m.type === 'prefs') {
      this.looking ??= wait(200).then(() => ((this.looking = null), this.mirror())).then(() => this.syncAll()).catch((e) => console.warn('[Home]', e.message));
    }
  }
  /** The home host wants to ask something here. */
  #dial(n) {
    const out = this.request({ path: `/api/sync/dial?n=${n}`, agent: false, headers: { connection: 'upgrade', upgrade: 'solidshape' } });
    out.on('upgrade', (_, socket, head) => {
      socket.on('error', () => {});
      if (head.length) socket.unshift(head);
      this.inner.emit('connection', socket);
    });
    out.on('response', (r) => r.resume());
    out.on('error', () => {});
    out.end();
  }

  /** Takes over what the home host says about accounts and documents. One after the other: what an older list lacks would count as deleted. */
  mirror() {
    return (this.mirroring = (this.mirroring ?? Promise.resolve()).catch(() => {}).then(() => this.#mirror()));
  }
  async #mirror() {
    if (!this.is || this.#stopped) return;
    const { user } = this.is;
    if (this.is.prefs) {
      await this.ask('/api/prefs', this.accounts.own(user));
      delete this.is.prefs;
      await saveHost();
    }
    const { people, own, docs, folders } = await this.ask('/api/sync/list', {}, { method: 'GET' });
    if (this.#stopped) return;
    await this.accounts.mirror(user, people, own);
    for (const p of people) {
      const file = this.accounts.pictureFile(p.id);
      if (!p.picture || this.accounts.pictures.get(p.id) === p.picture) continue;
      this.accounts.pictures.set(p.id, p.picture);
      void this.ask(`/api/account/picture/${p.id}`, {}, { method: 'GET', raw: true }).then((data) => (fs.mkdirSync(path.dirname(file), { recursive: true }), writeWhole(file, data))).catch(() => {});
    }
    const { library } = this;
    library.folders = new Map(folders.map(({ id, ...f }) => [id, f]));
    const there = new Set(docs.map((d) => d.id));
    this.#heads = new Map(docs.map((d) => [d.id, d.head]));
    this.#whole = new Set(docs.filter((d) => d.whole).map((d) => d.id));
    for (const { id, head, whole, ...is } of docs) {
      const d = library.docs.get(id);
      if (!d) library.docs.set(id, { path: null, there: false, away: true, ...is });
      else {
        const { name, ...rest } = is;
        Object.assign(d, rest, d.fresh && { fresh: undefined });
        if (name !== d.name && !this.runs(id)) {
          if (d.path && fs.existsSync(d.path)) {
            try {
              library.rename(id, name);
            } catch {}
          }
          d.name = name;
        }
      }
    }
    for (const [id, d] of [...library.docs]) {
      if (there.has(id) || d.fresh) continue;
      if (!commonOf(this.dir(id))) {
        // It was only seen in the list.
        if (!d.path) {
          library.docs.delete(id);
          continue;
        }
        // Made here, or put into the folder.
        d.fresh = true;
        continue;
      }
      // Deleted there, or no longer shared with this account. What was changed here since is not thrown away.
      void this.#serial(id, async () => {
        if (this.#heads.has(id)) return;
        const ahead = this.ahead(id);
        if (this.pool.get(id)) await this.pool.close(id);
        if (ahead) this.#keepAsNew(id);
        else this.#forget(id);
      }).catch((e) => console.warn('[Home]', e.message));
    }
    library.changed();
  }
  #forget(id) {
    const d = this.library.docs.get(id);
    if (d?.path) deleteFiles(d.path);
    this.library.docs.delete(id);
    fs.rmSync(this.dir(id), { recursive: true, force: true });
    this.library.changed();
  }
  #keepAsNew(id) {
    const d = this.library.docs.get(id);
    fs.rmSync(path.join(this.dir(id), 'sync.json'), { force: true });
    Object.assign(d, { owner: this.is.user, shared: [], folder: null, trashed: null, fresh: true });
    // It may exist there still, for others.
    const to = crypto.randomUUID();
    this.library.docs.delete(id);
    fs.renameSync(this.dir(id), this.dir(to));
    this.library.docs.set(to, d);
    this.library.changed();
    this.soon(to);
  }

  /* ------------------------------------------------------------ keeping in step */

  /** Everything that differs, one document after the other. */
  async syncAll() {
    if (this.all) return void (this.again = true);
    this.all = true;
    try {
      do {
        this.again = false;
        for (const id of [...this.library.docs.keys(), ...this.lent.keys()]) {
          if (!this.online) return;
          await this.sync(id).catch((e) => console.warn('[Sync]', this.doc(id)?.name, e.message));
        }
        this.last = Date.now();
      } while (this.again);
    } finally {
      this.all = false;
      this.onChange();
    }
  }
  /** Sends the changes of a document in a moment. */
  soon(id, ms = 1500) {
    if (!this.is || this.#timers.has(id)) return;
    this.#timers.set(id, setTimeout(() => {
      this.#timers.delete(id);
      if (this.online) this.sync(id).then(() => ((this.last = Date.now()), this.onChange()), (e) => (console.warn('[Sync]', this.doc(id)?.name, e.message), this.soon(id, 15000)));
    }, ms).unref());
  }
  sync(id, final = false) {
    return this.#serial(id, () => this.#sync(id, final));
  }
  async #sync(id, final) {
    const d = this.doc(id);
    if (!d || !this.online) return;
    const s = this.pool.get(id);
    if (s?.remote) {
      if (!s.windows.size && Date.now() - s.used > 5000) this.pool.open.delete(id);
      // The copy follows, so that work can go on here if the home host goes away.
      return this.#pull(id);
    }
    const running = Boolean(s);
    if (running) {
      // Nothing of it is written yet.
      if (d.fresh && !this.ahead(id)) return;
      if (this.ahead(id) && !(await this.#push(id, final))) return;
      if (!s.leased) {
        // It was opened while there was no connection.
        const { here } = await this.ask(`/api/sync/claim/${id}`, { has: commonOf(this.dir(id))?.head ?? null });
        if (here) s.leased = true;
        else this.#closeSoon(id);
      }
      return;
    }
    if (d.trashed) return;
    if (d.fresh || (d.path && this.ahead(id))) await this.#push(id, final);
    await this.#pull(id);
    if (this.lent.has(id)) await this.#giveBack(id);
  }
  /** Another host changed it too, or has it open: this one is closed as soon as nobody is in the middle of something. */
  #closeSoon(id) {
    if (this.#closing.has(id)) return;
    this.#closing.add(id);
    void (async () => {
      while (this.runs(id) && this.online) {
        if (await this.pool.get(id).job('quiet').catch(() => true)) {
          await this.pool.close(id);
          break;
        }
        await wait(4000);
      }
    })().finally(() => (this.#closing.delete(id), this.soon(id, 100)));
  }

  /** Gives whether both have the same now. */
  async #push(id, final = false) {
    const d = this.doc(id);
    const dir = this.dir(id);
    for (let tries = 0; tries < 4; tries++) {
      const running = this.runs(id);
      if (!d.fresh && !isAhead(dir, d.path, running) && !final) return true;
      // Files are large next to the changes in them, and only of use there once nobody works here.
      const files = !running || final || Date.now() - (this.#sentFiles.get(id) ?? 0) > 5 * 60e3;
      const more = { running, files, fresh: Boolean(d.fresh), name: d.name, units: d.units, created: d.created, edited: d.edited, editor: d.editor, folder: d.folder ?? null, opened: d.opened?.[this.is.user] ?? null };
      const { data, common } = await packChanges(dir, d.path, async (marks) => (marks.length ? (await this.ask(`/api/sync/lacks/${id}`, { marks })).lacks : []), more);
      const r = await this.ask(`/api/sync/push/${id}`, data);
      if (r.later) return void this.soon(id, 5000);
      if (r.close) return void this.#closeSoon(id);
      if (r.note) {
        await this.#note(id);
        continue;
      }
      if (files) this.#sentFiles.set(id, Date.now());
      if (d.fresh) {
        d.fresh = undefined;
        this.library.changed();
      }
      this.#heads.set(id, r.head);
      if (!r.merged) await agree(dir, common);
      else await this.#fetch(id);
      return true;
    }
    return false;
  }
  /** Has the state of a file put into the history, by opening it once. */
  async #note(id) {
    const s = await this.#openHere(id);
    await s.opened;
    await this.pool.close(id, true);
  }
  async #pull(id) {
    const head = this.#heads.get(id);
    if (!this.online || head == null || this.ahead(id)) return;
    // The file itself comes once nobody works on the document any more.
    const behind = this.#whole.has(id) && nowOf(this.dir(id))?.dirty;
    if (head !== (commonOf(this.dir(id))?.head ?? null) || behind) await this.#fetch(id);
  }
  async #fetch(id) {
    const d = this.doc(id);
    const dir = this.dir(id);
    const common = commonOf(dir);
    const have = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sc')).map((f) => f.slice(0, -3)) : [];
    const data = await this.ask(`/api/sync/pull/${id}`, { have, last: common?.last ?? 0, log: common?.log ?? null }, { raw: true });
    if (!d.path) {
      const folder = this.lent.has(id) ? path.join(DATA, 'lent', id) : d.owner === this.is.user ? host.folder : path.join(host.folder, 'Shared with me');
      fs.mkdirSync(folder, { recursive: true });
      d.path = unusedFile(folder, fileName(d.name));
    }
    this.#heads.set(id, await take(dir, d.path, data));
    if (this.lent.has(id)) return this.#saveLent();
    const time = fs.statSync(d.path, { throwIfNoEntry: false })?.mtimeMs ?? null;
    Object.assign(d, { away: time == null && !fs.existsSync(path.join(dir, 'now.json')) ? true : undefined, there: time != null, time });
    // Two of one name lie beside each other under different ones, but are called the same.
    this.library.changed();
  }

  /* ------------------------------------------------------------ opening */

  #openHere(id, how = {}) {
    const d = this.doc(id);
    return this.pool.get(id) ?? this.pool.take(id, { path: d.path, units: d.units, ...how });
  }
  /** Opens a document for a window of this host: here, or by way of the home host if it is open elsewhere. */
  open(id, how = {}) {
    return this.#serial(id, async () => {
      const s = this.pool.get(id);
      if (s) return s;
      const d = this.library.get(id);
      if (!this.online || d.fresh) {
        if (!d.path || (!how.fresh && !fs.existsSync(d.path) && !fs.existsSync(path.join(this.dir(id), 'now.json')))) throw fail(503, `This document isn’t on this computer yet. It can be opened when ${this.name} is back.`);
        const s = this.#openHere(id, how);
        if (d.fresh) this.soon(id, 500);
        return s;
      }
      if (this.ahead(id)) await this.#push(id);
      const r = await this.ask(`/api/sync/claim/${id}`, {});
      if (!r.here) return this.#elsewhere(id, r.at);
      this.#heads.set(id, r.head);
      try {
        await this.#pull(id);
        const made = this.#openHere(id);
        made.leased = true;
        return made;
      } catch (e) {
        void this.ask(`/api/sync/release/${id}`).catch(() => {});
        throw e;
      }
    });
  }
  #elsewhere(id, name) {
    const s = new RemoteStudio(id, {
      name,
      request: (options, onAnswer) => this.request({ ...options, path: `/d/${id}${options.path}` }, onAnswer),
      ask: async (job, what) => (job === 'settle' ? this.ask(`/api/sync/settle/${id}`, what) : null),
    });
    this.pool.open.set(id, s);
    return s;
  }
  /** Opens a document because the home host asks for it, for somebody there. */
  openFor(id, { name, units, head, lent }) {
    return this.#serial(id, async () => {
      if (this.runs(id)) return;
      if (this.pool.get(id)) {
        this.pool.get(id).end();
        this.pool.open.delete(id);
      }
      if (lent && !this.library.docs.has(id)) {
        this.lent.set(id, { name, units, path: this.lent.get(id)?.path ?? null });
        this.#saveLent();
      }
      this.#heads.set(id, head);
      if (!this.ahead(id)) await this.#pull(id);
      const s = this.#openHere(id);
      s.leased = true;
      await s.opened;
    });
  }
  /** A process of this host has closed its document: the last changes are sent, and it may be opened elsewhere. */
  closed(id, quiet) {
    if (!this.is || quiet || !this.doc(id)) return;
    const done = (async () => {
      await this.sync(id, true).catch((e) => (console.warn('[Sync]', e.message), this.soon(id, 5000)));
      if (this.online && !this.runs(id)) await this.ask(`/api/sync/release/${id}`).catch(() => {});
    })().finally(() => this.finishing.get(id) === done && this.finishing.delete(id));
    this.finishing.set(id, done);
  }
  /** Of what was only lent nothing stays, once it has arrived. */
  async #giveBack(id) {
    if (this.ahead(id) || this.runs(id)) return;
    this.lent.delete(id);
    fs.rmSync(path.join(DATA, 'lent', id), { recursive: true, force: true });
    if (!this.library.docs.has(id)) fs.rmSync(this.dir(id), { recursive: true, force: true });
    this.#saveLent();
  }
  #saveLent() {
    fs.writeFileSync(this.lentFile, JSON.stringify(Object.fromEntries(this.lent)));
  }

  state() {
    return this.is && { name: this.name, url: this.is.url, online: this.online, error: this.error, waiting: this.waiting(), last: this.last, busy: Boolean(this.all) };
  }
  async stop() {
    this.#stopped = true;
    await Promise.race([Promise.all(this.finishing.values()), wait(20000)]);
    this.#ws?.close();
  }
}
