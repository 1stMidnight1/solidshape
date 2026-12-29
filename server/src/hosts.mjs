/**
 * Other computers that work for this one, the home host. Each belongs to an account and is linked to this host by it.
 *
 * A linked host opens one connection here (`Link`) and keeps it. When this host wants something from it, it asks over
 * that one for another, on which the linked host then answers requests like any server. So only the home host has to be
 * reachable, which is all that somebody gets who is let in to a single computer of another tailnet.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { readFile } from './files.mjs';
import { writeWhole } from './scfile.mjs';

/** Goes up when linked hosts have to be of the same make. */
export const SYNC = 1;
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const fail = (status, text) => Object.assign(new Error(text), { status });

/** Both ends say something every ten seconds; one that was not heard for longer is gone. */
export const BEAT = 10e3;
export function watch(ws, onGone) {
  let heard = Date.now();
  const alive = () => (heard = Date.now());
  for (const e of ['message', 'ping', 'pong']) ws.on(e, alive);
  const timer = setInterval(() => {
    if (Date.now() - heard > 2.5 * BEAT) return ws.terminate();
    if (ws.readyState === 1) ws.ping();
  }, BEAT);
  ws.on('error', () => {});
  ws.on('close', () => (clearInterval(timer), onGone()));
}

class Link {
  #n = 0;
  #waiting = new Map();
  constructor(id, ws, about) {
    Object.assign(this, { id, ws, about, since: Date.now() });
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
    this.agent.createConnection = (_, done) => void this.#dial().then((s) => done(null, s), done);
  }
  tell(what) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(what));
  }
  #dial() {
    return new Promise((ok, no) => {
      const n = `${++this.#n}`;
      const late = setTimeout(() => (this.#waiting.delete(n), no(new Error('The other host doesn’t answer.'))), 15000);
      this.#waiting.set(n, (socket) => (clearTimeout(late), socket ? ok(socket) : no(new Error('The other host is offline.'))));
      this.tell({ type: 'dial', n });
    });
  }
  dialed(n, socket) {
    const done = this.#waiting.get(n);
    this.#waiting.delete(n);
    done ? done(socket) : socket.destroy();
  }
  gone() {
    for (const done of this.#waiting.values()) done(null);
    this.#waiting.clear();
    this.agent.destroy();
  }
  /** A request to the linked host. */
  request(options, onAnswer) {
    return http.request({ ...options, host: 'linked', agent: this.agent }, onAnswer);
  }
  /** Asks it for something and gives the answer. */
  ask(to, what = {}, ms = 180000) {
    return new Promise((ok, no) => {
      const out = this.request({ method: 'POST', path: to, headers: { 'content-type': 'application/json' }, timeout: ms }, async (back) => {
        try {
          const chunks = [];
          for await (const c of back) chunks.push(c);
          const answer = JSON.parse(Buffer.concat(chunks).toString() || '{}');
          back.statusCode < 400 ? ok(answer) : no(fail(back.statusCode, answer.error ?? 'The other host refused this.'));
        } catch (e) {
          no(e);
        }
      });
      out.on('timeout', () => out.destroy(new Error('The other host doesn’t answer.')));
      out.on('error', no);
      out.end(JSON.stringify(what));
    });
  }
}

export class Hosts {
  /** Id -> { name, owner, token, shared, system, created, seen }. */
  all = new Map();
  /** Id -> its connection. */
  live = new Map();
  onChange = () => {};
  onGone = () => {};

  constructor(dir) {
    this.file = path.join(dir, 'hosts.json');
    try {
      for (const [id, h] of Object.entries(JSON.parse(readFile(this.file, 'utf8')))) this.all.set(id, h);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  async changed() {
    this.saving = (this.saving ?? Promise.resolve()).catch(() => {}).then(() => writeWhole(this.file, JSON.stringify(Object.fromEntries(this.all))));
    await this.saving;
    this.onChange();
  }
  get(id) {
    const h = this.all.get(id);
    if (!h) throw fail(404, 'This host is no longer connected.');
    return h;
  }
  /** Links a host to an account; the token is only told once. */
  async join(owner, { name, system }) {
    const id = crypto.randomUUID().slice(0, 13);
    const token = crypto.randomBytes(32).toString('base64url');
    this.all.set(id, { name: String(name || 'Host').trim().slice(0, 60), owner, token: sha(token), shared: [], system: String(system ?? '').slice(0, 20), created: Date.now(), seen: Date.now() });
    await this.changed();
    return { id, token };
  }
  /** The linked host a request comes from. */
  who(req) {
    const [id, token] = String(req.headers['x-solidshape-host'] ?? '').split('.');
    const h = this.all.get(id);
    return h && token && crypto.timingSafeEqual(Buffer.from(sha(token)), Buffer.from(h.token)) ? { host: id, user: h.owner } : null;
  }
  may(id, user) {
    const h = this.all.get(id);
    return Boolean(h) && (h.owner === user || h.shared.includes(user));
  }
  attach(id, ws, about) {
    this.live.get(id)?.ws.terminate();
    const link = new Link(id, ws, about);
    this.live.set(id, link);
    const h = this.get(id);
    Object.assign(h, { seen: Date.now(), system: about.system ?? h.system });
    watch(ws, () => {
      link.gone();
      if (this.live.get(id) !== link) return;
      this.live.delete(id);
      if (this.all.has(id)) this.all.get(id).seen = Date.now();
      this.onGone(id);
      void this.changed();
    });
    void this.changed();
    return link;
  }
  async set(id, change) {
    Object.assign(this.get(id), change);
    await this.changed();
  }
  async drop(id) {
    this.all.delete(id);
    this.live.get(id)?.tell({ type: 'dropped' });
    this.live.get(id)?.ws.close();
    await this.changed();
  }
  /** Those of an account that is removed, and what was shared with it. */
  async forget(user) {
    for (const [id, h] of [...this.all]) {
      if (h.owner === user) await this.drop(id);
      else h.shared = h.shared.filter((u) => u !== user);
    }
    await this.changed();
  }
  /** Tells the hosts of an account, or all. */
  tell(what, user = null) {
    for (const [id, link] of this.live) if (!user || this.all.get(id)?.owner === user) link.tell(what);
  }
}

/** Stands in the pool for a document that runs on another host; see `Studio` in pool.mjs. */
export class RemoteStudio {
  windows = new Set();
  knows = new Set();
  used = Date.now();
  gone = false;
  isOpen = true;
  remote = true;
  ready = Promise.resolve();
  opened = Promise.resolve(true);
  /** `request(options, onAnswer)` makes a request to where it runs, `ask(job, what)` has something done there. */
  constructor(doc, { host = null, name, request, ask }) {
    Object.assign(this, { doc, host, name, request, ask });
  }
  job(job, what = {}) {
    return this.gone ? Promise.reject(new Error(`${this.name} is offline.`)) : this.ask(job, what);
  }
  /** Windows come back by themselves and find out where the document is now. */
  end() {
    this.gone = true;
    for (const w of [...this.windows]) w.destroy();
  }
  async close() {
    if (this.gone) return;
    await this.ask('close').catch(() => {});
    this.end();
  }
}
