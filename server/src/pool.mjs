/** The processes that have a document open, one for each, and one that waits so that the next opens fast. */
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';

const STUDIO = path.join(import.meta.dirname, 'studio.mjs');

class Studio {
  doc = null;
  /** Windows that show it. */
  windows = new Set();
  /** People it was told about. */
  knows = new Set();
  used = Date.now();
  gone = false;
  /** Why the document could not be opened. */
  error = null;
  #n = 0;
  #jobs = new Map();

  constructor(dir) {
    // A port of this computer alone, and only for who has the key. Named pipes of Windows end by themselves now and then.
    this.key = crypto.randomUUID();
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
    this.proc = fork(STUDIO, [], { env: { ...process.env, SOLIDSHAPE_KEY: this.key, SOLIDSHAPE_DATA: dir }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
    this.ready = new Promise((ok, no) => {
      this.proc.on('message', (m) => m.ready && ((this.port = m.ready), ok()));
      this.proc.on('exit', () => no(new Error('The process for this document stopped.')));
    });
    this.ready.catch(() => {});
    this.proc.on('message', (m) => {
      if (m.done != null) {
        const job = this.#jobs.get(m.done);
        this.#jobs.delete(m.done);
        m.error ? job?.no(new Error(m.error)) : job?.ok(m.value);
      } else if (m.news) this.onNews?.(m.news);
      else if (m.ask) void Promise.resolve(this.onAsk?.(m)).then((a) => this.proc.connected && this.proc.send({ answer: m.ask, ...a }));
    });
    this.proc.on('exit', (code, signal) => {
      this.gone = true;
      if (!this.closing) console.warn(`[Document] the process stopped with ${code ?? signal}`);
      this.agent.destroy();
      for (const j of this.#jobs.values()) j.no(new Error('The process for this document stopped.'));
      this.#jobs.clear();
      this.onGone?.();
    });
  }
  /** A request to the process. One that is to become a socket of its own has no part in the kept connections. */
  request({ headers, ...options }, onAnswer) {
    return http.request({ ...options, host: '127.0.0.1', port: this.port, agent: options.upgrade ? false : this.agent, headers: { ...headers, 'x-solidshape-key': this.key } }, onAnswer);
  }
  job(job, what = {}) {
    if (this.gone || !this.proc.connected) return Promise.reject(new Error('The process for this document stopped.'));
    return new Promise((ok, no) => {
      const n = ++this.#n;
      this.#jobs.set(n, { ok, no });
      this.proc.send({ n, job, ...what });
    });
  }
  /** Writes everything and stops. */
  async close() {
    if (this.gone) return;
    this.closing = true;
    const gone = new Promise((r) => this.proc.once('exit', r));
    this.job('close').catch(() => {});
    const late = setTimeout(() => this.proc.kill(), 60000);
    await gone;
    clearTimeout(late);
  }
}

export class Pool {
  /** Document -> its process. */
  open = new Map();
  spare = null;
  limit = 8;
  /** Milliseconds a document that nobody looks at stays open. */
  idle = 30 * 60e3;

  /** `host` has told(doc, news) and moved(doc) for what the processes ask and tell. */
  constructor(dir, host) {
    this.dir = dir;
    this.host = host;
    this.timer = setInterval(() => this.tidy(), 30e3);
    this.timer.unref();
  }

  /** Keeps one process waiting. */
  warm() {
    if (this.stopped || (this.spare && !this.spare.gone)) return;
    this.spare = new Studio(this.dir);
  }

  get(doc) {
    return this.open.get(doc) ?? null;
  }

  /** Closes what nobody looks at if there would be too many open, and says so when all of them are in use. */
  makeRoom() {
    if (this.stopped) throw new Error('The host is shutting down.');
    const here = [...this.open.values()].filter((s) => !s.remote);
    if (here.length >= this.limit) {
      const [idle] = here.filter((s) => !s.windows.size).sort((a, b) => a.used - b.used);
      if (!idle)
        throw Object.assign(new Error(`This host has ${this.limit} documents open, which is its limit. Close one of them first.`), { status: 503 });
      void this.close(idle.doc);
    }
  }
  /** Opens a document that is not open yet, with `what` for the process. */
  take(doc, what) {
    this.makeRoom();
    const s = this.spare && !this.spare.gone ? this.spare : new Studio(this.dir);
    this.spare = null;
    s.doc = doc;
    s.used = Date.now();
    this.open.set(doc, s);
    s.onNews = (news) => this.host.told(doc, news);
    s.onAsk = (q) => (q.what === 'moved' ? this.host.moved(doc) : {});
    s.onGone = () => {
      if (this.open.get(doc) === s) this.open.delete(doc);
      this.host.closed?.(doc, s.quiet);
    };
    s.opened = s.job('open', { doc, ...what }).then(() => (s.isOpen = true), (e) => {
      s.error = e.message;
      console.warn('[Open]', e.message);
      // Windows that ask now are told why; after that it can be tried again.
      setTimeout(() => {
        if (this.open.get(doc) === s) this.open.delete(doc);
        void s.close();
      }, 1500);
      throw e;
    });
    s.opened.catch(() => {});
    void s.opened.finally(() => this.warm()).catch(() => {});
    return s;
  }

  /** With `quiet` nobody is told that it was. */
  async close(doc, quiet = false) {
    const s = this.open.get(doc);
    if (!s) return;
    if (quiet) s.quiet = true;
    // Whoever wants it meanwhile waits until the file is written.
    s.closed ??= s.close().finally(() => this.open.get(doc) === s && this.open.delete(doc));
    await s.closed;
  }
  tidy() {
    for (const [doc, s] of this.open) if (!s.windows.size && Date.now() - s.used > this.idle && !s.remote) void this.close(doc);
  }
  tell(job, what) {
    for (const s of [...this.open.values()]) void s.job(job, what).catch(() => {});
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await Promise.all([...this.open].map(([d, s]) => (s.remote ? s.end() : this.close(d))).concat(this.spare ? [this.spare.close()] : []));
  }
}
