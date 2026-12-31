/**
 * What everybody connects to: the page, the library of documents, and the way to the open ones. The work on a
 * document is done by a process of its own (studio.mjs).
 *
 *   /                 the page: list of documents
 *   /d/<id>           the page: a document
 *   /d/<id>/api/…     passed on to the process that has it open, which is started for the first one who asks
 *   /d/<id>/ws        the same for its messages
 *   /api/library/…    the list and what is done in it
 *   /api/account/…    signing in and what belongs to an account; /api/users/… for those who look after the others
 *   /ws               tells windows that the list changed
 *   /mcp              for AI assistants (mcp.mjs)
 *
 * Without signing in there is only the page itself, and what it needs to sign in.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Accounts, SIGNED_IN } from './accounts.mjs';
import { addressOf, devices, isAtHost, isHostUser, isNear, signOf } from './device.mjs';
import { DESIGN, SHAPES, copyFiles, fileName, nameOf, studiosFolder, unusedFile, within } from './files.mjs';
import { Activity } from './activity.mjs';
import { watch } from './beat.mjs';
import { Home, lanes } from './home.mjs';
import { Hosts, RemoteStudio, SYNC } from './hosts.mjs';
import { isAsBefore, packFor, receive, stateOf, unbundle } from './sync.mjs';
import { backUp, backups, inBackup } from './backup.mjs';
import { DATA, HOST_NAME, host, oldPrefs, saveHost } from './host.mjs';
import { Library } from './library.mjs';
import { Mcp } from './mcp.mjs';
import { FRAME } from './pack.mjs';
import { Pool } from './pool.mjs';
import { readOwn, readZip, writeWithOwn, zip } from './scfile.mjs';
import { AGAIN, APP, folders, isKeptAwake, keepAwake, load, makeFolder, memoryOf, startAnew, startItself, startsItself } from './system.mjs';
import { addressFor, remote, setRemote } from './tailscale.mjs';
import { ENGINE } from './engine.mjs';
import { builtScript, pictureType, readBody, readJson, sendFile, sendJson, sendPage } from './web.mjs';

const PORT = Number(process.env.PORT || 4040);
const HOST = process.env.HOST || '127.0.0.1';
const DAY = 24 * 3600e3;
const STARTED = Date.now();
/** When somebody last changed something. */
let busy = Date.now();
const VERSION = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')).version;

const activity = new Activity(DATA);
const accounts = new Accounts(DATA);
const library = new Library(DATA, () => host.folders);
library.isOpen = (id) => pool.open.has(id);
const pool = new Pool(DATA, {
  told(id, { name, path: file, units, edited, by }) {
    if (host.home) home.soon(id);
    if (!library.docs.has(id)) return void (home.lent.has(id) && Object.assign(home.lent.get(id), { name, path: file, units }));
    // The file of a new one is still to be written.
    const { there, time: written } = library.get(id);
    library.set(id, { name, path: file, units, there: fs.existsSync(file) || Boolean(there && written == null), time: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null, loose: undefined, ...(edited && { edited, editor: by ?? null }) });
  },
  async moved(id) {
    const file = await library.find(id);
    return { path: file };
  },
  closed: (id, quiet) => (host.home ? home.closed(id, quiet) : waitingFiles.has(id) && writeFiles()),
});
/** Other computers that are linked to this one, or this one's own link to another. A host is one or the other. */
const hosts = new Hosts(DATA);
const inner = http.createServer((req, res) => void innerAnswer(req, res));
inner.keepAliveTimeout = 0;
const home = new Home({ library, accounts, pool, inner });
const lane = lanes();

/** Documents that were never saved to a file are in the history only. */
function adoptLoose() {
  for (const e of fs.readdirSync(DATA, { withFileTypes: true })) {
    if (!e.isDirectory() || library.docs.has(e.name)) continue;
    try {
      const now = JSON.parse(fs.readFileSync(path.join(DATA, e.name, 'now.json'), 'utf8'));
      if (!now.path) library.add(e.name, { owner: accounts.owner, path: unusedFile(host.folder, now.name), edited: now.t, created: now.t, units: now.units, there: false, loose: true });
    } catch {}
  }
}

const keeps = (id) => fs.existsSync(path.join(DATA, id, 'now.json'));

async function openHere(id, how = {}) {
  const d = library.get(id);
  if (!how.fresh && !fs.existsSync(d.path) && !(await library.find(id)) && !keeps(id)) throw Object.assign(new Error(`The file of this document is gone: ${d.path}`), { status: 404 });
  return pool.get(id) ?? pool.take(id, { path: library.get(id).path, units: d.units, ...how });
}
/** The process that has a document open, on this host or another; it is started if there is none. */
async function studioOf(id, how = {}, me = null) {
  let s = pool.get(id);
  if (s?.closed) await s.closed;
  s = pool.get(id);
  if (!s) {
    if (library.get(id).trashed) throw Object.assign(new Error('This document is in the trash. Restore it to open it.'), { status: 410 });
    s = host.home ? await home.open(id, how) : await lane(id, async () => pool.get(id) ?? ((!how.fresh && (await openThere(id, me))) || openHere(id, how)));
  }
  s.used = Date.now();
  await s.ready;
  return s;
}

/** Where the new documents of somebody go: the folder of the host for its owner, one in it for everybody else. */
function homeOf(user) {
  const u = accounts.get(user);
  if (u.role === 'owner') return host.folder;
  if (!u.folder) {
    let name = fileName(u.name);
    for (let i = 2; fs.existsSync(path.join(host.folder, name)); i++) name = `${fileName(u.name)} (${i})`;
    u.folder = name;
    void accounts.save();
  }
  const dir = path.join(host.folder, u.folder);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
library.ownerOf = (file) => [...accounts.users].find(([, u]) => u.folder && within(file, [path.join(host.folder, u.folder)]))?.[0] ?? accounts.owner;

const noAccess = () => Object.assign(new Error('You don’t have access to this document. Ask its owner to share it with you.'), { status: 403 });
const usable = (id, me) => {
  if (!library.may(id, me)) throw noAccess();
  return library.get(id);
};
const owned = (id, me) => {
  usable(id, me);
  if (!library.isOf(id, me)) throw Object.assign(new Error('Only the owner of this document can do this.'), { status: 403 });
  return library.get(id);
};

/* ---------------------------------------------------------------- passing on */

const headersFor = (req, me, studio) => {
  const { display, picture } = accounts.card(me);
  // Others should know when it is not the person who changes something.
  const app = accounts.session(tokenOf(req))?.app;
  const headers = { ...req.headers, 'x-solidshape-user': `${me} ${encodeURIComponent(app ? `${display} (${app})` : display)} ${picture ?? ''}` };
  delete headers.cookie;
  delete headers['x-forwarded-for'];
  if (!isNear(req) || studio.remote) headers['x-forwarded-for'] = addressOf(req);
  return headers;
};
/** The process of a document learns of a person before the first request of theirs, and again when something changed. */
function introduce(studio, me, again = false) {
  if (studio.knows.has(me) !== again) return;
  studio.knows.add(me);
  const home = homeOf(me);
  void studio.job('person', { user: me, materials: accounts.own(me).materials, folders: [home, ...(accounts.get(me).role === 'owner' ? host.folders : [])] }).catch(() => {});
}

function pass(req, res, studio, to, me) {
  introduce(studio, me);
  passOn(req, res, studio, to, headersFor(req, me, studio));
}
function passOn(req, res, studio, to, headers) {
  const out = studio.request({ path: to, method: req.method, headers }, (back) => {
    res.writeHead(back.statusCode, back.headers);
    back.pipe(res);
    back.on('error', () => res.destroy());
  });
  out.on('error', (e) => {
    if (res.headersSent) return res.destroy();
    sendJson(res, 502, { error: 'This document stopped answering. It is being opened again.' });
    if (process.env.SOLIDSHAPE_DEBUG) console.error(e);
  });
  // Browsers give up on an answer of which nothing came for five minutes.
  const still = setInterval(() => !res.headersSent && !res.destroyed && res.writeProcessing(), 60000);
  // A window that no longer waits for a preview cuts it off.
  res.on('close', () => (clearInterval(still), !res.writableFinished && out.destroy()));
  req.pipe(out);
}

function passSocket(req, socket, head, studio, to, who) {
  introduce(studio, who.user);
  passSocketOn(req, socket, head, studio, to, who, headersFor(req, who.user, studio));
}
function passSocketOn(req, socket, head, studio, to, who, headers) {
  socket.who = who;
  const out = studio.request({ path: to, headers, upgrade: true });
  out.on('upgrade', (back, far, rest) => {
    const lines = [`HTTP/1.1 101 Switching Protocols`];
    for (let i = 0; i < back.rawHeaders.length; i += 2) lines.push(`${back.rawHeaders[i]}: ${back.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (rest.length) socket.write(rest);
    if (head.length) far.write(head);
    for (const s of [socket, far]) s.setNoDelay?.(true);
    far.pipe(socket).pipe(far);
    studio.windows.add(socket);
    listChanged();
    const end = () => {
      socket.destroy();
      far.destroy();
      if (!studio.windows.delete(socket)) return;
      studio.used = Date.now();
      listChanged();
    };
    for (const s of [socket, far]) s.on('close', end).on('error', end);
  });
  out.on('response', () => socket.destroy());
  out.on('error', () => socket.destroy());
  out.end();
}

/* ---------------------------------------------------------------- messages to all windows */

const wss = new WebSocketServer({ noServer: true });
/** Tells every window, or those of one person. */
function tellAll(message, user = null) {
  const text = JSON.stringify(message);
  for (const ws of wss.clients) if (ws.readyState === 1 && (!user || ws.who?.user === user)) ws.send(text);
}
/** Closes the windows of a document or of a sign-in. They try to come back, and are told why they cannot. */
function cutOff(which, studios = pool.open.values()) {
  for (const s of studios) for (const socket of [...s.windows]) if (which(socket.who)) socket.destroy();
}
accounts.onEnd = (session) => {
  mcp.end(session);
  cutOff((who) => who.session === session);
  for (const ws of wss.clients) if (ws.who?.session === session) ws.terminate();
};
accounts.onChange = () => {
  tellAll({ type: 'people' });
  hosts.tell({ type: 'people' });
};
let listTimer = null;
/** Lists on screen are asked for again, not more often than people can follow. */
function listChanged() {
  listTimer ??= setTimeout(() => {
    listTimer = null;
    tellAll({ type: 'library' });
    hosts.tell({ type: 'library' });
  }, 150);
}
library.onChange = listChanged;

/* ---------------------------------------------------------------- the library */

const shown = (id, d, me) => ({
  id,
  name: d.name,
  created: d.created,
  edited: d.edited,
  editor: d.editor && accounts.card(d.editor)?.display,
  owner: accounts.card(d.owner),
  mine: d.owner === me,
  shared: d.shared.map((u) => accounts.card(u)).filter(Boolean),
  opened: d.opened[me] ?? null,
  starred: d.stars.includes(me),
  folder: d.owner === me && library.folders.has(d.folder) ? d.folder : null,
  trashed: d.trashed,
  units: d.units ?? null,
  picture: d.pic ?? d.time ?? 0,
  place: d.owner === me ? d.path : null,
  // A copy may have the history only; its file is written when it is opened or closed elsewhere.
  missing: !d.there && !d.loose && !host.home,
  windows: pool.get(id)?.windows.size ?? 0,
  /** Where it is open, if not here, and whether this computer has no copy yet. */
  at: (pool.get(id)?.remote && pool.get(id).name) || (pool.get(id) ? null : d.at) || null,
  away: Boolean(d.away),
});
const list = (me) => ({
  docs: [...library.docs].filter(([id, d]) => library.may(id, me) && (d.there || d.loose || d.away || keeps(id))).map(([id, d]) => shown(id, d, me)),
  folders: [...library.folders].filter(([, f]) => f.owner === me).map(([id, f]) => ({ id, name: f.name, parent: f.parent })),
});

/** What is only in the engine is written to the file first. */
const settled = async (id) => void (await pool.get(id)?.job('settle'));

/* ---------------------------------------------------------------- linked hosts */

const dirOf = (id) => path.join(DATA, id);
const stateHere = (id) => {
  const s = pool.get(id);
  return stateOf(dirOf(id), library.get(id).path, Boolean(s && !s.remote));
};
/** Document -> the host its next opening was asked for, null for this one. */
const wishes = new Map();
/** Opens a document on another host, if that is where it is wanted. */
async function openThere(id, me) {
  const asked = wishes.has(id);
  const to = asked ? wishes.get(id) : accounts.users.get(me)?.runsOn;
  wishes.delete(id);
  const link = to && hosts.may(to, me) && hosts.live.get(to);
  if (!link) {
    if (asked && to) throw Object.assign(new Error('This host is offline.'), { status: 503 });
    return null;
  }
  const d = library.get(id);
  const { head } = stateHere(id);
  if (!head) return null;
  // Its owner cannot see the document; the host works on it all the same and keeps nothing.
  const lent = !library.may(id, hosts.get(to).owner);
  try {
    if (lent) library.set(id, { lent: [...new Set([...(d.lent ?? []), to])] });
    await link.ask('/open', { id, name: d.name, units: d.units, head, lent });
    return lease(id, to);
  } catch (e) {
    if (lent) notLent(id, to);
    if (asked) throw e;
    console.warn('[Hosts]', e.message);
    return null;
  }
}
function notLent(id, to) {
  const d = library.docs.get(id);
  const left = d?.lent?.filter((h) => h !== to);
  if (d?.lent) library.set(id, { lent: left.length ? left : undefined });
}
/** A document runs on another host from now on. */
function lease(id, to) {
  const link = hosts.live.get(to);
  if (!link) throw Object.assign(new Error('This host is offline.'), { status: 503 });
  const s = new RemoteStudio(id, {
    host: to,
    name: hosts.get(to).name,
    request: (options, onAnswer) => link.request({ ...options, path: `/run/${id}${options.path}` }, onAnswer),
    ask: (job, what) => link.ask(job === 'close' ? `/close/${id}` : `/job/${id}/${job}`, what),
  });
  pool.open.set(id, s);
  listChanged();
  return s;
}
function endLease(id, to) {
  const s = pool.get(id);
  if (s?.host !== to) return;
  pool.open.delete(id);
  s.end();
  listChanged();
}
hosts.onGone = (to) => {
  for (const [id, s] of [...pool.open]) if (s.host === to) endLease(id, to);
};
hosts.onChange = () => tellAll({ type: 'hosts' });

/** Documents whose files are behind their history, because the changes came from elsewhere. */
const waitingFiles = new Set();
let writingFiles = null;
/** Opens them for a moment, which writes them. */
function writeFiles() {
  writingFiles ??= (async () => {
    await new Promise((r) => setTimeout(r, 5000));
    // Those that come in meanwhile are done as well.
    for (const id of waitingFiles) {
      if (pool.get(id)) continue;
      waitingFiles.delete(id);
      if (library.docs.has(id) && !library.get(id).trashed) await lane(id, () => settleOnce(id)).catch((e) => console.warn('[Sync]', e.message));
    }
  })().finally(() => (writingFiles = null));
}
/** Opens a document and closes it again: what is only in its file is in the history then, and the other way round. */
async function settleOnce(id) {
  if (pool.get(id)) return;
  const s = await openHere(id);
  await s.ready;
  await s.opened;
  await pool.close(id, true);
}

/** Whether a linked host may have a document: its owner has access, or it was given it to work on. */
const mayHave = (id, { host: from, user }) => library.docs.has(id) && (library.may(id, user) || library.isOf(id, user) || Boolean(library.get(id).lent?.includes(from)));
const docFor = (id, linked) => {
  if (!mayHave(id, linked)) throw noAccess();
  return library.get(id);
};

/** What linked hosts ask. */
const SYNCING = {
  lacks: (id, linked, { marks }) => (library.docs.has(id) && docFor(id, linked), { lacks: marks.filter((m) => /^[0-9a-f]+$/.test(m) && !fs.existsSync(path.join(dirOf(id), `${m}.sc`))) }),
  settle: async (id, linked) => (docFor(id, linked), await settled(id), {}),
  /** May this host open the document itself? If it is open elsewhere, where somebody looks at it, the answer is no. */
  claim: (id, linked, { has }) =>
    lane(id, async () => {
      const d = docFor(id, linked);
      if (d.trashed) throw Object.assign(new Error('This document is in the trash. Restore it to open it.'), { status: 410 });
      const to = linked.host;
      let s = pool.get(id);
      if (s?.closed) await s.closed;
      s = pool.get(id);
      if (s && s.host !== to) {
        if (s.windows.size) return { at: s.remote ? s.name : HOST_NAME };
        if (s.remote) {
          if ((await s.job('close', { idle: true }).catch(() => ({}))).busy) return { at: s.name };
          endLease(id, s.host);
        } else await pool.close(id);
      }
      const { head } = stateHere(id);
      if (has !== undefined && has !== head) return { at: HOST_NAME, changed: true };
      if (pool.get(id)?.host !== to) lease(id, to);
      library.set(id, { opened: { ...d.opened, [linked.user]: Date.now() } });
      return { here: true, head };
    }),
  release: (id, { host: to }) => (endLease(id, to), notLent(id, to), {}),
};
/** Changes that were made on a linked host. */
async function pushed(id, linked, data) {
  const { about } = unbundle(data);
  const { host: to, user } = linked;
  const holds = pool.get(id)?.host === to;
  const work = async () => {
    if (!library.docs.has(id)) {
      if (!about.fresh) throw noAccess();
      library.add(id, { owner: user, path: unusedFile(homeOf(user), about.name), units: about.units, created: about.created, edited: about.edited, there: false, loose: true });
    }
    const d = docFor(id, linked);
    const s = pool.get(id);
    if (s && !holds) {
      // It runs elsewhere: windows load it anew, when nobody is in the middle of something.
      if (about.head === stateHere(id).head) return { head: about.head, merged: false };
      if (!(await s.job('quiet').catch(() => true))) return { later: true };
      s.remote ? (await s.close(), endLease(id, s.host)) : await pool.close(id, true);
    }
    const state = stateHere(id);
    const both = state.head && state.head !== about.head && !isAsBefore(state, d.path, about.common);
    if (both) {
      if (about.running) return { close: true };
      if (!about.now) return { note: true };
      if (!state.now) await settleOnce(id);
    }
    const r = await receive(dirOf(id), d.path, data, { mine: HOST_NAME, theirs: hosts.get(to).name });
    library.set(id, {
      there: fs.existsSync(d.path),
      loose: fs.existsSync(d.path) ? undefined : d.loose,
      time: fs.statSync(d.path, { throwIfNoEntry: false })?.mtimeMs ?? null,
      edited: Math.max(d.edited ?? 0, about.edited ?? 0),
      ...(about.edited > (d.edited ?? 0) && { editor: about.editor ?? null }),
      ...(about.opened > (d.opened[user] ?? 0) && { opened: { ...d.opened, [user]: about.opened } }),
      pic: Date.now(),
    });
    if (r.open) waitingFiles.add(id), holds || writeFiles();
    else waitingFiles.delete(id);
    if (r.twins?.length) note(user, `Synced “${d.name}” from ${hosts.get(to).name}: ${r.twins.join(', ')} changed on both`);
    return { head: r.head, merged: r.merged && !about.running, twins: r.twins };
  };
  return holds ? pushLane(id, work) : lane(id, work);
}
const pushLane = lanes();

/** The library as a linked host shows it to its owner. */
const listFor = ({ user }) => ({
  people: [...accounts.users.keys()].map((id) => accounts.card(id)),
  own: accounts.own(user),
  folders: list(user).folders.map((f) => ({ ...f, owner: user })),
  docs: [...library.docs]
    .filter(([id, d]) => (library.may(id, user) || library.isOf(id, user)) && (d.there || d.loose || keeps(id)))
    .map(([id, d]) => {
      const { head, now } = stateHere(id);
      const s = pool.get(id);
      return { id, head, whole: !(s && !s.remote) && !now?.dirty && d.there, name: d.name, owner: d.owner, created: d.created, edited: d.edited, editor: d.editor, folder: d.owner === user ? d.folder : null, shared: d.shared, stars: d.stars.filter((u) => u === user), opened: d.opened[user] ? { [user]: d.opened[user] } : {}, trashed: d.trashed, units: d.units, pic: d.pic, at: s?.remote ? s.name : null };
    }),
});

/** Hosts as somebody sees them: this one, their own, and those others let them use. */
const hostsFor = (me) => ({
  home: HOST_NAME,
  runsOn: accounts.get(me).runsOn ?? null,
  hosts: [...hosts.all].filter(([id]) => hosts.may(id, me)).map(([id, h]) => ({ id, name: h.name, system: h.system, online: hosts.live.has(id), seen: h.seen, mine: h.owner === me, owner: accounts.card(h.owner), shared: h.owner === me ? h.shared.map((u) => accounts.card(u)).filter(Boolean) : [], open: [...pool.open.values()].filter((s) => s.host === id).length })),
});
const ownHost = (id, me) => {
  if (hosts.get(id).owner !== me) throw Object.assign(new Error('Only the owner of this host can do this.'), { status: 403 });
};
const HOSTS = {
  share: async ({ id, users = [], on }, me) => {
    ownHost(id, me);
    for (const u of users) accounts.get(u);
    await hosts.set(id, { shared: [...new Set([...hosts.get(id).shared.filter((u) => !users.includes(u)), ...(on ? users.filter((u) => u !== me) : [])])] });
  },
  rename: async ({ id, name }, me) => {
    ownHost(id, me);
    if (!String(name ?? '').trim()) throw wrong('Enter a name.');
    await hosts.set(id, { name: String(name).trim().slice(0, 60) });
  },
  async drop({ id }, me) {
    if (accounts.get(me).role === 'member') ownHost(id, me);
    await hosts.drop(id);
  },
  /** Where the documents of somebody are opened, if they are not open yet. */
  async use({ id = null }, me) {
    if (id && !hosts.may(id, me)) throw noAccess();
    accounts.get(me).runsOn = id ?? undefined;
    await accounts.save();
  },
  /** Moves one document to a host. Windows that show it come along. */
  async open({ doc, id = null }, me) {
    usable(doc, me);
    if (id && !hosts.may(id, me)) throw noAccess();
    if (id && !hosts.live.has(id)) throw Object.assign(new Error('This host is offline.'), { status: 503 });
    await lane(doc, async () => {
      const s = pool.get(doc);
      if ((s?.host ?? null) === id && s) return;
      if (s && !(await s.job('quiet').catch(() => true))) throw Object.assign(new Error('Someone has a sketch or dialog open in this document. Try again when it’s closed.'), { status: 409 });
      wishes.set(doc, id);
      if (s) s.remote ? (await s.close(), endLease(doc, s.host)) : await pool.close(doc);
    });
  },
};

/** What the home host asks of this one, over a connection that this one opened. */
async function innerAnswer(req, res) {
  try {
    const { pathname, search } = new URL(req.url || '/', 'http://localhost');
    const [, what, id, rest] = /^\/(\w+)(?:\/([\w-]+)(\/.*)?)?$/.exec(pathname) ?? [];
    if (what === 'run') {
      const s = pool.get(id);
      if (!s || s.remote) return sendJson(res, 503, { error: 'This document is being opened elsewhere.' });
      if (req.method === 'POST') busy = Date.now();
      s.used = Date.now();
      return passOn(req, res, s, rest + search, req.headers);
    }
    const asked = await readJson(req);
    if (what === 'open') return sendJson(res, 200, (await home.openFor(asked.id, asked), {}));
    if (what === 'stats') {
      const { studios, ...m } = await measure();
      return sendJson(res, 200, m);
    }
    const s = pool.get(id);
    const here = s && !s.remote;
    if (what === 'close') {
      if (here && asked.idle && [...s.windows].some((w) => !w.who?.far)) return sendJson(res, 200, { busy: true });
      if (here) await pool.close(id);
      await home.finishing.get(id);
      return sendJson(res, 200, {});
    }
    if (what === 'job') {
      if (!here) throw Object.assign(new Error('This document isn’t open here.'), { status: 404 });
      const job = rest.slice(1);
      if (!/^(settle|rename|quiet|bye|person|stats)$/.test(job)) throw Object.assign(new Error('Not found'), { status: 404 });
      // Files of this computer are for its owner alone.
      if (job === 'person') asked.folders = asked.user === host.home?.user ? [homeOf(asked.user), ...host.folders] : [];
      const value = await s.job(job, asked);
      if (job === 'settle') await home.sync(id, true);
      return sendJson(res, 200, value ?? {});
    }
    return sendJson(res, 404, { error: 'Not found' });
  } catch (e) {
    if (!res.headersSent) sendJson(res, e.status || 500, { error: e?.message || String(e) });
    else res.destroy();
  }
}
inner.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  const { pathname, search } = new URL(req.url || '/', 'http://localhost');
  const id = /^\/run\/([\w-]+)\/ws$/.exec(pathname)?.[1];
  const s = id && pool.get(id);
  if (!s || s.remote) return socket.destroy();
  busy = Date.now();
  passSocketOn(req, socket, head, s, `/ws${search}`, { user: null, session: null, far: true }, req.headers);
});

/** A document from a file that was sent: a design, one with its other tabs in a zip, or shapes to start a new one from. */
async function bring(name, data, folder, me) {
  if (folder) library.folderOf(folder, me);
  const home = homeOf(me);
  const ext = path.extname(name).toLowerCase();
  const called = fileName(path.basename(name, path.extname(name)));
  if (SHAPES.test(name)) {
    const id = crypto.randomUUID();
    const shape = path.join(DATA, id, `import${ext}`);
    fs.mkdirSync(path.dirname(shape), { recursive: true });
    await fs.promises.writeFile(shape, data);
    library.add(id, { path: unusedFile(home, called), folder, owner: me });
    try {
      await (await studioOf(id, { fresh: true, shape, called: name })).opened;
    } catch (e) {
      library.destroy(id);
      throw e;
    }
    fs.rmSync(shape, { force: true });
    return id;
  }
  if (!DESIGN.test(name) && ext !== '.zip') throw new Error(`${name} cannot be opened. Use a .sc, STEP, STL, 3MF or OBJ file.`);
  const temp = path.join(DATA, `import-${crypto.randomUUID()}`);
  await fs.promises.writeFile(temp, data);
  try {
    let entries;
    try {
      entries = readZip(temp);
    } catch {
      throw new Error(`${name} is damaged or not a SolidCraft file.`);
    }
    if (ext !== '.zip' && !entries.has('document.json')) throw new Error(`${name} is not a SolidCraft file.`);
    const main = ext === '.zip' ? [...entries.keys()].find((n) => DESIGN.test(n) && !n.includes('/')) : null;
    if (ext === '.zip' && !main) throw new Error(`There is no document in ${name}.`);
    const file = unusedFile(home, main ? nameOf(main) : called);
    if (main) {
      await fs.promises.writeFile(file, entries.get(main)());
      for (const [n, read] of entries) {
        const [dir, tab, more] = n.split('/');
        if (dir !== path.basename(studiosFolder(main)) || !DESIGN.test(tab ?? '') || more) continue;
        await fs.promises.mkdir(studiosFolder(file), { recursive: true });
        await fs.promises.writeFile(path.join(studiosFolder(file), fileName(tab)), read());
      }
    } else await fs.promises.copyFile(temp, file);
    return addFile(file, { folder, owner: me });
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}
/** Takes a new file into the library. Its id is its own, unless another document has it. */
async function addFile(file, more) {
  const saved = readOwn(file);
  let id = saved?.id;
  if (!id || !/^[\w-]{4,64}$/.test(id) || library.docs.has(id) || fs.existsSync(path.join(DATA, id))) {
    id = crypto.randomUUID();
    await writeWithOwn(file, file, { ...saved, id });
  }
  return library.add(id, { path: file, time: fs.statSync(file).mtimeMs, ...more });
}

/** What can be done in the library, each for the one who asks. */
const LIBRARY = {
  async new({ name, folder = null, units = 'mm' }, me) {
    if (folder) library.folderOf(folder, me);
    // Before it is in the list: a document that cannot be opened has no file either.
    if (!host.home) pool.makeRoom();
    const id = crypto.randomUUID();
    library.add(id, { owner: me, path: unusedFile(homeOf(me), String(name || '').trim() || 'Untitled document'), folder, units, there: true });
    // The window that opens it need not wait for the list.
    if (host.home) library.set(id, { fresh: true });
    void studioOf(id, { fresh: true }).catch(() => {});
    return { id };
  },
  async rename({ id, name }, me) {
    usable(id, me);
    const s = pool.get(id);
    if (s) await s.job('rename', { name });
    if (!s || s.remote) library.rename(id, name);
  },
  async duplicate({ id, name }, me) {
    const d = usable(id, me);
    await settled(id);
    if (!fs.existsSync(d.path)) throw new Error('The file of this document is gone.');
    const file = unusedFile(homeOf(me), String(name || '').trim() || `${d.name} copy`);
    copyFiles(d.path, file);
    const to = crypto.randomUUID();
    await writeWithOwn(file, file, { ...readOwn(file), id: to });
    fs.mkdirSync(path.join(DATA, to), { recursive: true });
    for (const f of ['picture.webp', 'view.bin']) if (fs.existsSync(path.join(DATA, id, f))) fs.copyFileSync(path.join(DATA, id, f), path.join(DATA, to, f));
    library.add(to, { owner: me, path: file, folder: d.owner === me ? d.folder : null, units: d.units, pic: d.pic, time: fs.statSync(file).mtimeMs, ...(host.home && { fresh: true }) });
    return { id: to };
  },
  star: ({ ids, on }, me) => {
    for (const id of ids) library.set(id, { stars: [...usable(id, me).stars.filter((u) => u !== me), ...(on ? [me] : [])] });
  },
  move: ({ ids = [], folders = [], to = null }, me) => {
    for (const id of [...folders, ...(to ? [to] : [])]) library.folderOf(id, me);
    for (const id of ids) owned(id, me);
    for (const id of ids) library.set(id, { folder: to });
    for (const id of folders) library.setFolder(id, { parent: to });
  },
  /** Gives accounts access to a document, or takes it back. Who has access may give it up for themselves. */
  share({ id, users = [], on }, me) {
    const d = usable(id, me);
    if (d.owner !== me && (on || users.some((u) => u !== me))) owned(id, me);
    for (const u of users) if (on) accounts.get(u);
    library.set(id, { shared: [...new Set([...d.shared.filter((u) => !users.includes(u)), ...(on ? users.filter((u) => u !== d.owner) : [])])] });
    const s = !on && pool.get(id);
    if (s) cutOff((who) => users.includes(who.user), [s]);
  },
  async trash({ ids }, me) {
    for (const id of ids) owned(id, me);
    for (const id of ids) {
      library.set(id, { trashed: Date.now() });
      if (pool.get(id)) {
        pool.get(id).job('bye', { text: 'This document was moved to the trash.' }).catch(() => {});
        await pool.close(id);
      }
    }
  },
  restore: ({ ids }, me) => {
    for (const id of ids) owned(id, me);
    for (const id of ids) library.set(id, { trashed: null });
  },
  async destroy({ ids }, me) {
    for (const id of ids) {
      if (!owned(id, me).trashed) throw new Error('Only documents in the trash can be deleted for good.');
      await pool.close(id);
      library.destroy(id);
    }
  },
  /** Closes documents that nobody looks at. */
  async close({ ids }, me) {
    for (const id of ids) usable(id, me);
    for (const id of ids) if (!pool.get(id)?.windows.size) await pool.close(id);
  },
  newfolder: ({ name, parent }, me) => {
    if (parent) library.folderOf(parent, me);
    return { id: library.addFolder({ name, parent, owner: me }) };
  },
  folder: ({ id, name }, me) => (library.folderOf(id, me), library.setFolder(id, { name })),
  dropfolder: ({ id }, me) => (library.folderOf(id, me), library.dropFolder(id)),
};

/* ---------------------------------------------------------------- accounts */

/** Browsers keep cookies by computer, not by port, so the name tells hosts on one computer apart. */
const COOKIE = `solidshape_${PORT}`;
const tokenOf = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1] ?? null;
const keepToken = (req, res, token) =>
  res.setHeader('Set-Cookie', `${COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SIGNED_IN / 1000 : 0}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);

const mcp = new Mcp({ base: `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`, cookie: COOKIE, version: VERSION, sessionOf: (token) => accounts.session(token) });
/** An app that was connected works in documents. Accounts, hosts, sharing and deleting for good are left to people. */
const forApps = (method, pathname) =>
  /^\/d\/[\w-]+\/api\//.test(pathname) || (method === 'GET' ? /^\/api\/(me|prefs|health|devices|library(\/.*)?)$/.test(pathname) : /^\/api\/library\/(new|import|rename|duplicate|star|move|trash|restore|newfolder|folder|dropfolder)$/.test(pathname));

const about = (user) => ({ ...accounts.card(user), role: accounts.get(user).role });
const adminOnly = (me) => {
  if (accounts.get(me).role === 'member') throw Object.assign(new Error('Only admins of this host can do this.'), { status: 403 });
};

/** Before signing in. Each answers with the token of the new sign-in. */
const ENTER = {
  async signin({ name, password }, req) {
    if (!host.home) return accounts.signIn(name, password, await signOf(req));
    // The home host has the passwords.
    if (!home.online) throw home.off();
    const { user } = await home.ask('/api/sync/check', { name, password });
    if (user !== host.home.user) throw Object.assign(new Error(`Only ${accounts.card(host.home.user)?.display} can sign in here. Open ${host.home.url} instead.`), { status: 403 });
    host.home.password = await accounts.noted(password);
    await saveHost();
    const token = accounts.begin(user, await signOf(req));
    await accounts.changed();
    return { token, user };
  },
  /** Makes this host one that is linked to another. */
  async join(who, req) {
    if (!accounts.empty || !(await isHostUser(req))) throw Object.assign(new Error('Open SolidShape on the host computer to set it up.'), { status: 403 });
    const user = await home.join(who);
    const token = accounts.begin(user, await signOf(req));
    await accounts.changed();
    return { token, user };
  },
  async setup(who, req) {
    if (!(await isHostUser(req))) throw Object.assign(new Error('Open SolidShape on the host computer to set it up.'), { status: 403 });
    const made = await accounts.setUp(who, await signOf(req));
    library.adopt(made.user);
    await accounts.setOwn(made.user, oldPrefs());
    return made;
  },
  link: async ({ code, ...who }, req) => accounts.useLink(code, who, await signOf(req)),
  /** The owner has nobody to ask for a new password, but has the computer. */
  async forgot({ password }, req) {
    if (!isAtHost(req) || accounts.empty) throw Object.assign(new Error('The owner’s password can only be reset on the host computer.'), { status: 403 });
    await accounts.setPassword(accounts.owner, password);
    return accounts.signIn(accounts.get(accounts.owner).name, password, await signOf(req));
  },
};

/** What one does with one's own account. */
const ACCOUNT = {
  signout: (_, { session }, req, res) => (keepToken(req, res, null), accounts.signOut(session)),
  profile: ({ name, display }, { user }) => accounts.profile(user, { name, display }),
  password: ({ old, password }, { user, session }) => accounts.changePassword(user, old, password, session),
  devices: (_, { user, session }) => ({ devices: accounts.devices(user, session) }),
  signoutdevice: ({ id = null }, { user, session }) => accounts.signOutDevice(user, id, session),
  connect: async ({ name }, { user }, req) => {
    const token = await accounts.connect(user, name, addressOf(req));
    note(user, `Connected the app ${String(name).trim()}`);
    return { token };
  },
  nopicture: (_, { user }) => (fs.rmSync(accounts.pictureFile(user), { force: true }), accounts.profile(user, { picture: null })),
};

/** On a linked host these are for the home host to do; the results come back with its list. */
const FOR_HOME = {
  library: /^(rename|star|move|share|trash|restore|destroy|newfolder|folder|dropfolder)$/,
  account: /^(profile|password|nopicture)$/,
};
async function atHome(to, what) {
  if (!home.online) throw home.off();
  // Documents it does not know yet.
  for (const id of [what.id, ...(what.ids ?? [])]) if (library.docs.get(id)?.fresh) await home.sync(id);
  const done = await home.ask(to, what);
  if (to === '/api/account/password') {
    host.home.password = await accounts.noted(what.password);
    await saveHost();
  }
  await home.mirror();
  return done;
}

/** How other devices reach this host; asked again now and then. */
const address = () => {
  if (!(Date.now() - address.at < 5 * 60e3)) [address.at, address.is] = [Date.now(), addressFor(PORT)];
  return address.is;
};

/** What admins do with the others. */
const USERS = {
  invite: async ({ role }, me) => ({ code: await accounts.invite(me, role), address: await address() }),
  dropinvite: ({ id }) => accounts.dropLink(id),
  role: ({ id, role }, me) => accounts.setRole(me, id, role),
  reset: async ({ id }, me) => ({ code: await accounts.reset(me, id), address: await address() }),
  async remove({ id }, me) {
    const { display } = accounts.card(id) ?? accounts.get(id);
    await accounts.remove(me, id);
    await hosts.forget(id);
    library.handOver(id, accounts.owner, `Documents of ${display}`);
  },
};

/** Puts into words what somebody did. */
const note = (user, what) => activity.note(user ? accounts.card(user)?.display ?? null : null, what);
const titles = (ids) => (ids.length === 1 ? `“${library.docs.get(ids[0])?.name ?? 'a document'}”` : `${ids.length} documents`);
const NOTES = {
  share: ({ id, users: list = [], on }) => `${on ? 'Shared' : 'Stopped sharing'} ${titles([id])} with ${list.map((u) => accounts.card(u)?.display).join(', ')}`,
  trash: ({ ids }) => `Moved ${titles(ids)} to trash`,
  restore: ({ ids }) => `Restored ${titles(ids)} from trash`,
  destroy: ({ ids }) => `Permanently deleted ${titles(ids)}`,
  signin: () => 'Signed in',
  setup: () => 'Created the owner account',
  join: () => `Connected this host to ${host.home?.name}`,
  link: () => 'Used an invite or password link',
  forgot: () => 'Reset the owner’s password',
  password: () => 'Changed their password',
  invite: ({ role }) => `Created an invite link (${role ?? 'member'})`,
  role: ({ id, role }) => `Changed the role of ${accounts.card(id)?.display} to ${role}`,
  reset: ({ id }) => `Created a password reset link for ${accounts.card(id)?.display}`,
  remove: ({ id }) => `Removed the account of ${accounts.card(id)?.display}`,
};

/* ---------------------------------------------------------------- the host */

let restarting = false;
let backupError = null;
let backingUp = null;
/** Copies everything to the backup folder. */
const backUpNow = () =>
  (backingUp ??= (async () => {
    try {
      const docs = [...library.docs].filter(([, d]) => d.there && library.inReach(d)).map(([id, d]) => ({ id, name: d.name, owner: d.owner, path: d.path }));
      // What is open is written first; one that cannot be must not keep the others from being copied.
      await Promise.all([...pool.open.keys()].map((id) => settled(id).catch(() => {})));
      await Promise.all([library.save(), accounts.save()]);
      const { folder, keep } = host.backup;
      await fs.promises.mkdir(folder, { recursive: true }).catch(() => {
        throw new Error('The backup folder can’t be reached.');
      });
      const made = await backUp({ folder, keep, docs, data: DATA });
      backupError = null;
      return made;
    } catch (e) {
      backupError = { t: Date.now(), text: e.message };
      throw e;
    } finally {
      backingUp = null;
    }
  })());
const saved = (b) => `Backed up ${b.docs} document${b.docs === 1 ? '' : 's'}`;
/** Once a day, best while nobody is working. */
function backUpDaily() {
  if (!host.backup.folder || backingUp || (backupError && Date.now() - backupError.t < 3600e3)) return;
  const age = Date.now() - (backups(host.backup.folder)[0]?.t ?? 0);
  if (age > 36 * 3600e3 || (age > DAY && Date.now() - busy > 5 * 60e3)) backUpNow().then((b) => note(null, saved(b)), (e) => (note(null, `Backup failed: ${e.message}`), console.warn('[Backup]', e.message)));
}
const stayAwake = () => {
  const { on, minutes } = host.awake;
  keepAwake(on && [...pool.open.values()].some((s) => s.windows.size) && (!minutes || Date.now() - busy < minutes * 60e3));
};
setInterval(stayAwake, 20e3).unref();
setInterval(backUpDaily, 10 * 60e3).unref();

const wrong = (text) => Object.assign(new Error(text), { status: 400 });
/** A folder somebody typed or chose. */
function goodFolder(dir) {
  const at = path.resolve(String(dir || '').trim() || '.');
  if (!path.isAbsolute(String(dir || '').trim())) throw wrong('Enter the full path of the folder.');
  if (path.dirname(at) === at) throw wrong('Choose a folder instead of a whole drive.');
  if (within(at, [DATA])) throw wrong('This folder holds SolidShape’s own files. Choose another one.');
  return at;
}
const number = (v, least, most) => {
  const n = Math.round(Number(v));
  if (!(n >= least && n <= most)) throw wrong(`Enter a number from ${least} to ${most}.`);
  return n;
};
/** What admins can change; each gives a word for the activity list. */
const SETTERS = {
  async autostart(on) {
    await startItself(Boolean(on));
    if (APP && process.connected) process.send({ autostart: Boolean(on) });
    return 'start with the computer';
  },
  awake({ on = host.awake.on, minutes = host.awake.minutes }) {
    host.awake = { on: Boolean(on), minutes: number(minutes, 0, 1440) };
    stayAwake();
    return 'keep awake';
  },
  limit(n) {
    host.limit = pool.limit = number(n, 1, 32);
    return 'open documents';
  },
  idle(n) {
    host.idle = number(n, 1, 1440);
    pool.idle = host.idle * 60e3;
    return 'closing unused documents';
  },
  async folder(dir) {
    const at = goodFolder(dir);
    await fs.promises.mkdir(at, { recursive: true }).catch(() => {
      throw wrong('This folder can’t be created.');
    });
    host.folder = at;
    if (!within(at, host.folders)) host.folders = [...host.folders, at];
    return 'documents folder';
  },
  async addfolder(dir) {
    const at = goodFolder(dir);
    if (!fs.statSync(at, { throwIfNoEntry: false })?.isDirectory()) throw wrong('This folder doesn’t exist.');
    if (within(at, host.folders)) throw wrong('This folder is already included.');
    host.folders = [...host.folders.filter((f) => !within(f, [at]) || f === host.folder), at];
    return 'folders';
  },
  async dropfolder(dir) {
    if (within(host.folder, [dir])) throw wrong('New documents are saved here. Choose another folder for them first.');
    const left = host.folders.filter((f) => f !== dir);
    for (const [id] of pool.open) if (!within(library.get(id).path, left)) await pool.close(id);
    host.folders = left;
    return 'folders';
  },
  async backupfolder(dir) {
    host.backup.folder = dir ? goodFolder(dir) : null;
    if (dir)
      await fs.promises.mkdir(host.backup.folder, { recursive: true }).catch(() => {
        host.backup.folder = null;
        throw wrong('This folder can’t be used.');
      });
    backupError = null;
    if (dir) setTimeout(backUpDaily, 1000);
    return 'backup folder';
  },
  keep(n) {
    host.backup.keep = number(n, 1, 365);
    return 'number of backups';
  },
};
/** People with a window open now, each device once. */
const connected = () => {
  const seen = new Map();
  for (const ws of wss.clients) if (ws.who) seen.set(ws.who.session, ws.who);
  for (const s of pool.open.values()) for (const { who } of s.windows) seen.set(who.session, who);
  return [...seen].map(([session, { user }]) => ({ person: accounts.card(user), device: accounts.sessions.get(session)?.device ?? '' })).filter((c) => c.person);
};
const inFolder = (dir) => [...library.docs.values()].filter((d) => d.there && !d.trashed && within(d.path, [dir])).length;
const hostState = async (req) => ({
  version: VERSION,
  engine: ENGINE,
  atHost: isAtHost(req),
  autostart: await startsItself(),
  app: Boolean(APP),
  awake: { ...host.awake, now: isKeptAwake() },
  limit: host.limit,
  idle: host.idle,
  folder: host.folder,
  folders: host.folders.map((f) => ({ path: f, docs: inFolder(f), missing: !fs.existsSync(f), fixed: within(host.folder, [f]) })),
  data: DATA,
  backup: { ...host.backup, busy: Boolean(backingUp), error: backupError?.text ?? null, list: host.backup.folder ? backups(host.backup.folder).map(({ name, t, bytes, docs }) => ({ name, t, bytes, docs })) : [] },
  remote: await remote(PORT),
  connected: connected(),
  home: home.state(),
});

let measured = null;
/** How busy the host is. Several who look at once get the same answer. */
function measure() {
  if (measured && Date.now() - measured.t < 1500) return measured.is;
  const is = (async () => {
    const studios = await Promise.all([...pool.open].filter(([, s]) => !s.remote).map(async ([id, s]) => ({ id, windows: s.windows.size, ...(await Promise.race([s.job('stats').catch(() => null), new Promise((r) => setTimeout(r, 800))])) })));
    const memory = await memoryOf(studios.flatMap((s) => s.pids ?? []));
    return {
      cpu: load(),
      cores: os.cpus().length,
      processor: os.cpus()[0]?.model.trim() ?? '',
      total: os.totalmem(),
      used: os.totalmem() - os.freemem(),
      own: process.memoryUsage.rss() + [...memory.values()].reduce((a, b) => a + b, 0) + studios.reduce((a, s) => a + (s.memory ?? 0), 0),
      since: STARTED,
      limit: pool.limit,
      studios: studios.map(({ id, windows, memory: own = 0, pids = [], changes = [] }) => ({ id, windows, memory: own + pids.reduce((a, p) => a + (memory.get(p) ?? 0), 0), last: changes.at(-1) ?? null, average: changes.length ? Math.round(changes.reduce((a, b) => a + b, 0) / changes.length) : null })),
    };
  })();
  measured = { t: Date.now(), is };
  return is;
}
/** The other host a document runs on, for somebody who can open it. */
const placeOf = (id, me) => {
  const s = id && library.docs.has(id) && library.may(id, me) ? pool.get(id) : null;
  return s?.remote && (host.home || hosts.live.has(s.host)) ? s : null;
};
/** Names only of documents the one who asks can open. */
const stats = async (me) => {
  const { studios, ...m } = await measure();
  return { ...m, documents: studios.map(({ id, ...s }) => ({ ...s, name: library.docs.has(id) && library.may(id, me) ? library.get(id).name : null })) };
};

/* ---------------------------------------------------------------- requests */

/** Pages of other origins cannot make a browser change anything here. */
const isForeign = (req) => {
  const { origin } = req.headers;
  if (!origin || origin === 'null') return origin === 'null';
  try {
    return new URL(origin).host !== req.headers.host;
  } catch {
    return true;
  }
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const { pathname } = url;
    res.packed = !isNear(req) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (req.method !== 'GET' && req.method !== 'HEAD' && isForeign(req)) return sendJson(res, 403, { error: 'Forbidden' });

    if (/^\/mcp(\/|$)/.test(pathname)) return await mcp.answer(req, res, url);
    // Programs look here for what this host does not offer, and would take the page for an answer.
    if (pathname.startsWith('/.well-known/')) return sendJson(res, 404, { error: 'Not found' });
    if (!/^\/(d\/[^/]+\/)?api\//.test(pathname)) return await sendPage(res, pathname);

    const linked = host.home ? null : hosts.who(req);
    const token = linked ? null : tokenOf(req);
    const who = linked ? { user: linked.user, id: `host-${linked.host}` } : accounts.session(token);
    const me = who?.user;
    if (who?.app && !forApps(req.method, pathname)) return sendJson(res, 403, { error: 'Connected apps can’t do this.' });
    if (who?.renew && !who.app) keepToken(req, res, token);

    if (pathname === '/api/health') return sendJson(res, 200, { ok: true, engineConnected: Boolean(pool.spare || pool.open.size), open: pool.open.size, since: STARTED });
    if (pathname === '/api/me') {
      const { host: name } = await devices(req);
      if (me) return sendJson(res, 200, { me: about(me), host: name, home: homeOf(me), address: await address(), linked: home.state(), ...accounts.own(me) });
      return sendJson(res, 200, { me: null, host: name, ...(accounts.empty ? { setup: (await isHostUser(req)) ? 'here' : 'elsewhere' } : { atHost: isAtHost(req) && !host.home, linked: home.state() }) });
    }
    if (pathname.startsWith('/api/account/link/')) return sendJson(res, 200, accounts.link(pathname.slice(18)));
    const enter = req.method === 'POST' && /^\/api\/account\/(\w+)$/.exec(pathname)?.[1];
    if (enter && Object.hasOwn(ENTER, enter)) {
      const { token, user, made } = await ENTER[enter](await readJson(req), req);
      if (made) homeOf(user);
      note(user, NOTES[enter]({}));
      if (who) await accounts.signOut(who.id);
      keepToken(req, res, token);
      return sendJson(res, 200, { me: about(user) });
    }
    // For whoever starts and stops this program on this computer.
    if (pathname === '/api/host/stop' && req.method === 'POST' && isAtHost(req) && req.headers['x-solidshape']) {
      sendJson(res, 200, { ok: true });
      return void stop();
    }
    if (pathname === '/api/sync/join' && req.method === 'POST') {
      const { name, password, host: called, system, engine, sync } = await readJson(req);
      if (host.home) throw wrong(`This host is connected to ${host.home.name}. Use the address of ${host.home.name} instead.`);
      const user = await accounts.check(name, password, await signOf(req));
      sameMake({ engine, sync });
      const made = await hosts.join(user, { name: called, system });
      note(user, `Connected the host ${hosts.get(made.id).name}`);
      return sendJson(res, 200, { ...made, user, name: HOST_NAME, card: accounts.card(user) });
    }
    if (!me) return sendJson(res, 401, { error: 'Sign in to continue.' });

    if (pathname.startsWith('/api/sync/')) {
      if (!linked) return sendJson(res, 403, { error: 'This is for linked hosts.' });
      const [, what, id] = /^\/api\/sync\/(\w+)(?:\/([\w-]{4,64}))?$/.exec(pathname) ?? [];
      if (what === 'list') return sendJson(res, 200, listFor(linked));
      if (what === 'check') {
        const { name, password } = await readJson(req);
        return sendJson(res, 200, { user: await accounts.check(name, password, await signOf(req)) });
      }
      if (what === 'push' && id) return sendJson(res, 200, await pushed(id, linked, await readBody(req, 1 << 30)));
      if (what === 'pull' && id) {
        const have = await readJson(req);
        const d = docFor(id, linked);
        const s = pool.get(id);
        const data = await packFor(dirOf(id), d.path, have, Boolean(s && !s.remote));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length });
        return void res.end(data);
      }
      if (id && Object.hasOwn(SYNCING, what)) return sendJson(res, 200, await SYNCING[what](id, linked, await readJson(req)));
      return sendJson(res, 404, { error: 'Not found' });
    }

    if (pathname === '/api/hosts' || pathname.startsWith('/api/hosts/')) {
      const what = pathname.slice(11);
      if (host.home) {
        if (!home.online) return sendJson(res, 200, { home: home.name, offline: true, hosts: [] });
        return sendJson(res, 200, await home.ask(pathname, req.method === 'POST' ? await readJson(req) : {}, { method: req.method }));
      }
      if (req.method === 'POST' && Object.hasOwn(HOSTS, what)) await HOSTS[what](await readJson(req), me);
      return sendJson(res, 200, hostsFor(me));
    }

    if (enter && Object.hasOwn(ACCOUNT, enter)) {
      const done = await (host.home && FOR_HOME.account.test(enter) ? (what) => atHome(pathname, what) : ACCOUNT[enter])(await readJson(req), { user: me, session: who.id }, req, res);
      if (NOTES[enter]) note(me, NOTES[enter]({}));
      return sendJson(res, 200, { ok: true, ...done });
    }
    if (pathname === '/api/account/picture' && req.method === 'POST') {
      const data = await readBody(req, 1 << 18);
      if (!pictureType(data)) return sendJson(res, 400, { error: 'This is no picture.' });
      if (host.home) {
        if (!home.online) throw home.off();
        await home.ask(pathname, data);
        await home.mirror();
        return sendJson(res, 200, { ok: true });
      }
      fs.mkdirSync(accounts.dir, { recursive: true });
      fs.writeFileSync(accounts.pictureFile(me), data);
      await accounts.profile(me, { picture: Date.now() });
      return sendJson(res, 200, { ok: true });
    }
    if (/^\/api\/account\/picture\/[\w-]+$/.test(pathname)) {
      const file = accounts.pictureFile(pathname.slice(21));
      if (!fs.existsSync(file)) return void res.writeHead(404).end();
      const data = fs.readFileSync(file);
      res.writeHead(200, { 'Content-Type': pictureType(data) ?? 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' });
      return void res.end(data);
    }
    if (pathname === '/api/people') return sendJson(res, 200, { people: [...accounts.users.keys()].map((id) => accounts.card(id)) });
    if (host.home && /^\/api\/users(\/|$)/.test(pathname)) return sendJson(res, 403, { error: `Accounts are managed on ${home.name}.` });
    if (pathname === '/api/users' && req.method === 'GET') {
      adminOnly(me);
      return sendJson(res, 200, { users: accounts.list(me), invites: accounts.openLinks() });
    }
    const manage = req.method === 'POST' && /^\/api\/users\/(\w+)$/.exec(pathname)?.[1];
    if (manage && Object.hasOwn(USERS, manage)) {
      adminOnly(me);
      const what = await readJson(req);
      const text = NOTES[manage]?.(what);
      const done = await USERS[manage](what, me);
      if (text) note(me, text);
      return sendJson(res, 200, { ok: true, ...done });
    }

    if (pathname === '/api/host/stats') {
      const at = placeOf(url.searchParams.get('doc'), me);
      if (!at) return sendJson(res, 200, await stats(me));
      const there = await (host.home ? home.ask(`${pathname}${url.search}`, {}, { method: 'GET' }) : hosts.live.get(at.host).ask('/stats'));
      return sendJson(res, 200, { ...there, documents: there.documents ?? [] });
    }
    if (pathname === '/api/host/backup' && req.method === 'GET') {
      // Everybody can get their own documents back.
      const name = url.searchParams.get('name');
      return sendJson(res, 200, { docs: host.backup.folder && name ? inBackup(host.backup.folder, name, me).map(({ id, name }) => ({ id, name })) : [], list: host.backup.folder ? backups(host.backup.folder).map(({ name, t }) => ({ name, t })) : [] });
    }
    if (pathname === '/api/host/fetch' && req.method === 'POST') {
      const { name, id } = await readJson(req);
      const from = host.backup.folder && inBackup(host.backup.folder, name, me).find((d) => d.id === id);
      if (!from) throw wrong('This document isn’t in the backup.');
      const file = unusedFile(homeOf(me), `${from.name} (restored)`);
      copyFiles(from.file, file);
      const to = crypto.randomUUID();
      await writeWithOwn(file, file, { ...readOwn(file), id: to });
      library.add(to, { owner: me, path: file, time: fs.statSync(file).mtimeMs });
      note(me, `Restored “${from.name}” from a backup`);
      return sendJson(res, 200, { id: to });
    }
    if (pathname === '/api/host' || pathname.startsWith('/api/host/')) {
      adminOnly(me);
      const what = pathname.slice(10);
      if (req.method === 'GET') {
        if (!what) return sendJson(res, 200, await hostState(req));
        if (what === 'folders') return sendJson(res, 200, await folders(url.searchParams.get('path') || ''));
        if (what === 'activity') return sendJson(res, 200, { lines: activity.list() });
      } else if (what === 'set') {
        const changes = Object.entries(await readJson(req)).filter(([k]) => Object.hasOwn(SETTERS, k));
        const words = [];
        try {
          for (const [k, v] of changes) words.push(await SETTERS[k](v));
        } finally {
          await saveHost();
        }
        if (changes.some(([k]) => /folder$/.test(k) && k !== 'backupfolder')) {
          watchFolders();
          for (const s of pool.open.values()) for (const u of [...s.knows]) accounts.users.has(u) && introduce(s, u, true);
          await library.scan();
          listChanged();
        }
        note(me, `Changed host settings: ${words.join(', ')}`);
        return sendJson(res, 200, await hostState(req));
      } else if (what === 'home') {
        const { off, ...who } = await readJson(req);
        if (off) {
          if (host.home) await home.leave();
        } else if (host.home) throw wrong(`This host is already connected to ${home.name}.`);
        else if (hosts.all.size) throw wrong('Other hosts are connected to this one. Disconnect them first.');
        else {
          const user = await home.join(who);
          note(user, NOTES.join());
        }
        listChanged();
        return sendJson(res, 200, await hostState(req));
      } else if (what === 'newfolder') {
        const { path: at, name } = await readJson(req);
        return sendJson(res, 200, { path: await makeFolder(at, name) });
      } else if (what === 'remote') {
        const { on } = await readJson(req);
        note(me, `Turned remote access ${on ? 'on' : 'off'}`);
        // Whoever switches it off from afar still gets the answer.
        if (!on && !isNear(req)) setTimeout(() => void setRemote(PORT, false).catch(() => {}), 500);
        else await setRemote(PORT, on);
        address.at = 0;
        return sendJson(res, 200, await hostState(req));
      } else if (what === 'backup') {
        if (!host.backup.folder) throw wrong('Choose a backup folder first.');
        const b = await backUpNow();
        note(me, saved(b));
        return sendJson(res, 200, await hostState(req));
      } else if (what === 'restart' || what === 'stop') {
        if (what === 'stop' && !isAtHost(req)) throw Object.assign(new Error('SolidShape can only be stopped on the host computer.'), { status: 403 });
        note(me, what === 'stop' ? 'Stopped SolidShape' : 'Restarted SolidShape');
        sendJson(res, 200, { ok: true });
        restarting = what === 'restart';
        return void stop();
      }
    }

    const [, doc, call] = /^\/d\/([\w-]+)(\/api\/.*)$/.exec(pathname) ?? [];
    if (doc) {
      // The last look of the document, to show while it is being opened.
      usable(doc, me);
      if (call === '/api/view') {
        const file = path.join(DATA, doc, 'view.bin');
        const { name, trashed } = library.get(doc);
        res.setHeader('X-Name', encodeURIComponent(name));
        if (trashed || pool.get(doc)?.isOpen || !fs.existsSync(file)) return void res.writeHead(204).end();
        res.writeHead(200, { 'Content-Type': FRAME, 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' });
        return void fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
      }
      if (call === '/api/picture' && req.method === 'POST') {
        const data = await readBody(req, 1 << 20);
        if (!pictureType(data)) return sendJson(res, 400, { error: 'This is no picture.' });
        fs.mkdirSync(path.join(DATA, doc), { recursive: true });
        fs.writeFileSync(path.join(DATA, doc, 'picture.webp'), data);
        library.set(doc, { pic: Date.now() });
        if (host.home && !pool.get(doc)?.remote) home.soon(doc);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST') busy = Date.now();
      return pass(req, res, await studioOf(doc, {}, me), call + url.search, me);
    }

    if (pathname === '/api/devices') {
      const at = placeOf(url.searchParams.get('doc'), me);
      return sendJson(res, 200, { ...(await devices(req)), at: at?.name ?? null });
    }

    if (pathname === '/api/prefs') {
      if (req.method === 'POST') {
        await accounts.setOwn(me, await readJson(req));
        if (host.home) {
          // Sent now, or when the home host is back.
          host.home.prefs = true;
          await saveHost();
          if (home.online) void home.ask('/api/prefs', accounts.own(me)).then(() => (delete host.home.prefs, saveHost())).catch(() => {});
        } else hosts.tell({ type: 'prefs' }, me);
        for (const s of pool.open.values()) introduce(s, me, true);
        tellAll({ type: 'prefs' }, me);
      }
      return sendJson(res, 200, accounts.own(me));
    }

    if (pathname === '/api/library' && req.method === 'GET') {
      await library.scan({ soon: true });
      return sendJson(res, 200, list(me));
    }
    if (pathname.startsWith('/api/library/picture/')) {
      const id = pathname.slice(21);
      usable(id, me);
      const picture = library.picture(id);
      if (!picture) return void res.writeHead(404, { 'Cache-Control': 'max-age=60' }).end();
      res.writeHead(200, { 'Content-Type': picture.type, 'Cache-Control': 'private, max-age=31536000, immutable' });
      return void res.end(picture.data);
    }
    if (pathname.startsWith('/api/library/download/')) {
      const id = pathname.slice(22);
      const d = usable(id, me);
      if (host.home && (pool.get(id)?.remote || d.away)) return passOn(req, res, { request: (o, done) => home.request({ ...o, path: pathname }, done) }, pathname, req.headers);
      await settled(id);
      const data = await fs.promises.readFile(d.path);
      const others = studiosFolder(d.path);
      const tabs = fs.existsSync(others) ? fs.readdirSync(others).filter((f) => DESIGN.test(f)) : [];
      if (!tabs.length) return sendFile(res, path.basename(d.path), data);
      return sendFile(res, `${d.name}.zip`, zip([{ name: path.basename(d.path), data }, ...tabs.map((f) => ({ name: `${path.basename(others)}/${f}`, data: fs.readFileSync(path.join(others, f)) }))]));
    }
    if (pathname === '/api/library/import' && req.method === 'POST') {
      const folder = url.searchParams.get('folder') || null;
      return sendJson(res, 200, { id: await bring(path.basename(url.searchParams.get('name') || ''), await readBody(req, 1 << 30), folder, me) });
    }
    const act = req.method === 'POST' && /^\/api\/library\/(\w+)$/.exec(pathname)?.[1];
    if (act && Object.hasOwn(LIBRARY, act)) {
      const what = await readJson(req);
      // Before it is done, while names are still known.
      const text = NOTES[act]?.(what);
      const done = await (host.home && FOR_HOME.library.test(act) ? atHome(pathname, what) : LIBRARY[act](what, me));
      if (text) note(me, text);
      return sendJson(res, 200, { ok: true, ...done });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (e) {
    if (process.env.SOLIDSHAPE_DEBUG) console.error(e);
    if (!res.headersSent) sendJson(res, e.status || 500, { error: e?.message || String(e) });
    else res.destroy();
  }
});

server.on('upgrade', async (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  if (isForeign(req)) return socket.destroy();
  const { pathname, search, searchParams } = new URL(req.url || '/', 'http://localhost');
  const doc = /^\/d\/([\w-]+)\/ws$/.exec(pathname)?.[1];
  const linked = host.home ? null : hosts.who(req);
  if (pathname.startsWith('/api/sync/')) {
    if (!linked) return void socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    if (pathname === '/api/sync/ws') return wss.handleUpgrade(req, socket, head, (ws) => welcome(ws, linked));
    const link = hosts.live.get(linked.host);
    if (pathname !== '/api/sync/dial' || !link) return socket.destroy();
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: solidshape\r\n\r\n');
    if (head.length) socket.unshift(head);
    return link.dialed(searchParams.get('n'), socket);
  }
  const s = linked ? { user: linked.user, id: `host-${linked.host}` } : accounts.session(tokenOf(req));
  // The browser does not tell a page why a socket is refused, so it is told here.
  if (!s)
    return wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: 'signin' }));
      ws.close();
    });
  const who = { user: s.user, session: s.id };
  if (!doc)
    return wss.handleUpgrade(req, socket, head, (ws) => {
      ws.who = who;
      watch(ws);
      ws.send(JSON.stringify({ type: 'build', text: builtScript() }));
    });
  try {
    usable(doc, s.user);
    const studio = await studioOf(doc, {}, s.user);
    library.set(doc, { opened: { ...library.get(doc).opened, [s.user]: Date.now() } });
    passSocket(req, socket, head, studio, `/ws${search}`, who);
    busy = Date.now();
    stayAwake();
  } catch (e) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: 'failed', text: e.message }));
      ws.close();
    });
  }
});

/** Hosts that belong together have to run the same engine, or shapes would differ from one to the other. */
function sameMake({ engine, sync }) {
  if (engine === ENGINE && sync === SYNC) return;
  throw Object.assign(new Error(engine === ENGINE ? `${HOST_NAME} runs another version of SolidShape. Update both to the same one.` : `${HOST_NAME} runs SolidCraft ${ENGINE}, and this host ${engine}. Update both to the same version.`), { status: 409 });
}
/** A linked host has connected. */
function welcome(ws, linked) {
  ws.once('message', (data) => {
    try {
      const hello = JSON.parse(data.toString());
      sameMake(hello);
      hosts.attach(linked.host, ws, hello);
      ws.send(JSON.stringify({ type: 'welcome', name: HOST_NAME }));
      listChanged();
    } catch (e) {
      ws.send(JSON.stringify({ type: 'refused', text: e.message }));
      ws.close();
    }
  });
}

let stopping = null;
const stop = () =>
  (stopping ??= (async () => {
    server.close();
    for (const ws of wss.clients) ws.close();
    mcp.stop();
    await pool.stop();
    if (host.home) await home.stop();
    await Promise.all([library.save(), accounts.save()]);
    keepAwake(false);
    if (restarting && !APP) startAnew();
    process.exit(restarting && APP ? AGAIN : 0);
  })());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
if (APP) {
  process.on('disconnect', stop);
  process.send({ autostart: await startsItself() });
}

let watchers = [];
/** Files that come and go show up by themselves. */
function watchFolders() {
  for (const w of watchers) w.close();
  watchers = [];
  let timer = null;
  for (const dir of host.folders) {
    try {
      const w = fs.watch(dir, { recursive: true }, (_, name) => {
        if (!name || /(^|[\\/])\./.test(name) || !/\.(sc|scprt|solidcraft)$/i.test(name) && path.extname(name)) return;
        clearTimeout(timer);
        timer = setTimeout(() => void library.scan(), 800);
      });
      watchers.push(w.on('error', () => {}));
    } catch {}
  }
}
/** What this version of the engine built of files from elsewhere, unless it was not wanted for a month. */
function dropOldWarm() {
  const dir = path.join(DATA, 'warm');
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 30 * DAY) fs.rmSync(path.join(dir, f), { force: true });
}
const daily = () => {
  // The trash of a linked host is that of its home.
  if (!host.home) library.tidy();
  accounts.tidy();
  dropOldWarm();
};

// Another one that runs already keeps the files to itself. After a restart the old one may take a moment to go.
for (let i = 0; ; i++) {
  const e = await new Promise((done) => {
    server.once('error', done);
    server.listen(PORT, HOST, () => (server.off('error', done), done(null)));
  });
  if (!e) break;
  if (e.code !== 'EADDRINUSE' || !process.env.SOLIDSHAPE_AGAIN || i > 60) {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. SolidShape may be running already.` : e.message);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 500));
}
console.log(`SolidShape is running at http://${HOST}:${PORT}`);
Object.assign(pool, { limit: host.limit, idle: host.idle * 60e3 });
pool.warm();
await library.scan();
adoptLoose();
watchFolders();
daily();
home.onChange = () => tellAll({ type: 'hosts' });
home.connect();
setTimeout(backUpDaily, 60e3).unref();
setInterval(daily, DAY / 4).unref();
