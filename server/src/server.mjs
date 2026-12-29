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
 *
 * Without signing in there is only the page itself, and what it needs to sign in.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Accounts, SIGNED_IN } from './accounts.mjs';
import { addressOf, devices, isAtHost, isHostUser, isNear, signOf } from './device.mjs';
import { DESIGN, SHAPES, copyFiles, fileName, nameOf, studiosFolder, unusedFile, within } from './files.mjs';
import { DATA, host, oldPrefs } from './host.mjs';
import { Library } from './library.mjs';
import { FRAME } from './pack.mjs';
import { Pool } from './pool.mjs';
import { readOwn, readZip, writeWithOwn, zip } from './scfile.mjs';
import { addressFor } from './tailscale.mjs';
import { builtScript, readBody, readJson, sendFile, sendJson, sendPage } from './web.mjs';

const PORT = Number(process.env.PORT || 4040);
const HOST = process.env.HOST || '127.0.0.1';
const DAY = 24 * 3600e3;

const accounts = new Accounts(DATA);
const library = new Library(DATA, () => host.folders);
library.isOpen = (id) => pool.open.has(id);
const pool = new Pool(DATA, {
  told(id, { name, path: file, units, edited, by }) {
    if (!library.docs.has(id)) return;
    library.set(id, { name, path: file, units, there: fs.existsSync(file), time: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null, loose: undefined, ...(edited && { edited, editor: by ?? null }) });
  },
  async moved(id) {
    const file = await library.find(id);
    return { path: file };
  },
});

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

/** The process that has a document open; it is started if there is none. */
async function studioOf(id, how = {}) {
  let s = pool.get(id);
  if (s?.closed) await s.closed;
  s = pool.get(id);
  if (!s) {
    const d = library.get(id);
    if (d.trashed) throw Object.assign(new Error('This document is in the trash. Restore it to open it.'), { status: 410 });
    if (!how.fresh && !fs.existsSync(d.path) && !(await library.find(id)) && !keeps(id)) throw Object.assign(new Error(`The file of this document is gone: ${d.path}`), { status: 404 });
    // Someone else may have asked meanwhile.
    s = pool.get(id) ?? pool.take(id, { path: library.get(id).path, units: d.units, ...how });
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

const headersFor = (req, me) => {
  const headers = { ...req.headers, 'x-solidshape-user': `${me} ${encodeURIComponent(accounts.card(me).display)}` };
  delete headers.cookie;
  delete headers['x-forwarded-for'];
  if (!isNear(req)) headers['x-forwarded-for'] = addressOf(req);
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
  const out = http.request({ socketPath: studio.pipe, path: to, method: req.method, headers: headersFor(req, me), agent: studio.agent }, (back) => {
    res.writeHead(back.statusCode, back.headers);
    back.pipe(res);
    back.on('error', () => res.destroy());
  });
  out.on('error', (e) => {
    if (res.headersSent) return res.destroy();
    sendJson(res, 502, { error: 'This document stopped answering. It is being opened again.' });
    if (process.env.SOLIDSHAPE_DEBUG) console.error(e);
  });
  // A window that no longer waits for a preview cuts it off.
  res.on('close', () => !res.writableFinished && out.destroy());
  req.pipe(out);
}

function passSocket(req, socket, head, studio, to, who) {
  introduce(studio, who.user);
  socket.who = who;
  const out = http.request({ socketPath: studio.pipe, path: to, headers: headersFor(req, who.user), agent: false });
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
  cutOff((who) => who.session === session);
  for (const ws of wss.clients) if (ws.who?.session === session) ws.terminate();
};
accounts.onChange = () => tellAll({ type: 'people' });
let listTimer = null;
/** Lists on screen are asked for again, not more often than people can follow. */
function listChanged() {
  listTimer ??= setTimeout(() => {
    listTimer = null;
    tellAll({ type: 'library' });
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
  missing: !d.there && !d.loose,
  windows: pool.get(id)?.windows.size ?? 0,
});
const list = (me) => ({
  docs: [...library.docs].filter(([id, d]) => library.may(id, me) && (d.there || d.loose || keeps(id))).map(([id, d]) => shown(id, d, me)),
  folders: [...library.folders].filter(([, f]) => f.owner === me).map(([id, f]) => ({ id, name: f.name, parent: f.parent })),
});

/** What is only in the engine is written to the file first. */
const settled = async (id) => void (await pool.get(id)?.job('settle'));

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
    const id = crypto.randomUUID();
    library.add(id, { owner: me, path: unusedFile(homeOf(me), String(name || '').trim() || 'Untitled document'), folder, units, there: true });
    // The window that opens it need not wait for the list.
    void studioOf(id, { fresh: true }).catch(() => {});
    return { id };
  },
  async rename({ id, name }, me) {
    usable(id, me);
    const s = pool.get(id);
    if (s) await s.job('rename', { name });
    else library.rename(id, name);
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
    library.add(to, { owner: me, path: file, folder: d.owner === me ? d.folder : null, units: d.units, pic: d.pic, time: fs.statSync(file).mtimeMs });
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

const about = (user) => ({ ...accounts.card(user), role: accounts.get(user).role });
const adminOnly = (me) => {
  if (accounts.get(me).role === 'member') throw Object.assign(new Error('Only admins of this host can do this.'), { status: 403 });
};

/** Before signing in. Each answers with the token of the new sign-in. */
const ENTER = {
  signin: async ({ name, password }, req) => accounts.signIn(name, password, await signOf(req)),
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
  nopicture: (_, { user }) => (fs.rmSync(accounts.pictureFile(user), { force: true }), accounts.profile(user, { picture: null })),
};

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
    library.handOver(id, accounts.owner, `Documents of ${display}`);
  },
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

    if (!/^\/(d\/[^/]+\/)?api\//.test(pathname)) return await sendPage(res, pathname);

    const token = tokenOf(req);
    const who = accounts.session(token);
    const me = who?.user;
    if (who?.renew) keepToken(req, res, token);

    if (pathname === '/api/health') return sendJson(res, 200, { ok: true, engineConnected: Boolean(pool.spare || pool.open.size), open: pool.open.size });
    if (pathname === '/api/me') {
      const { host: name } = await devices(req);
      if (me) return sendJson(res, 200, { me: about(me), host: name, home: homeOf(me), address: await address(), ...accounts.own(me) });
      return sendJson(res, 200, { me: null, host: name, ...(accounts.empty ? { setup: (await isHostUser(req)) ? 'here' : 'elsewhere' } : { atHost: isAtHost(req) }) });
    }
    if (pathname.startsWith('/api/account/link/')) return sendJson(res, 200, accounts.link(pathname.slice(18)));
    const enter = req.method === 'POST' && /^\/api\/account\/(\w+)$/.exec(pathname)?.[1];
    if (enter && Object.hasOwn(ENTER, enter)) {
      const { token, user, made } = await ENTER[enter](await readJson(req), req);
      if (made) homeOf(user);
      if (who) await accounts.signOut(who.id);
      keepToken(req, res, token);
      return sendJson(res, 200, { me: about(user) });
    }
    // For whoever starts and stops this program on this computer.
    if (pathname === '/api/host/stop' && req.method === 'POST' && isAtHost(req) && req.headers['x-solidshape']) {
      sendJson(res, 200, { ok: true });
      return void stop();
    }
    if (!me) return sendJson(res, 401, { error: 'Sign in to continue.' });

    if (enter && Object.hasOwn(ACCOUNT, enter)) return sendJson(res, 200, { ok: true, ...(await ACCOUNT[enter](await readJson(req), { user: me, session: who.id }, req, res)) });
    if (pathname === '/api/account/picture' && req.method === 'POST') {
      const data = await readBody(req, 1 << 18);
      if (data.toString('latin1', 8, 12) !== 'WEBP') return sendJson(res, 400, { error: 'This is no picture.' });
      fs.mkdirSync(accounts.dir, { recursive: true });
      fs.writeFileSync(accounts.pictureFile(me), data);
      await accounts.profile(me, { picture: Date.now() });
      return sendJson(res, 200, { ok: true });
    }
    if (/^\/api\/account\/picture\/[\w-]+$/.test(pathname)) {
      const file = accounts.pictureFile(pathname.slice(21));
      if (!fs.existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' });
      return void fs.createReadStream(file).pipe(res);
    }
    if (pathname === '/api/people') return sendJson(res, 200, { people: [...accounts.users.keys()].map((id) => accounts.card(id)) });
    if (pathname === '/api/users' && req.method === 'GET') {
      adminOnly(me);
      return sendJson(res, 200, { users: accounts.list(me), invites: accounts.openLinks() });
    }
    const manage = req.method === 'POST' && /^\/api\/users\/(\w+)$/.exec(pathname)?.[1];
    if (manage && Object.hasOwn(USERS, manage)) {
      adminOnly(me);
      return sendJson(res, 200, { ok: true, ...(await USERS[manage](await readJson(req), me)) });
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
        return void fs.createReadStream(file).pipe(res);
      }
      if (call === '/api/picture' && req.method === 'POST') {
        const data = await readBody(req, 1 << 20);
        if (data.toString('latin1', 8, 12) !== 'WEBP') return sendJson(res, 400, { error: 'This is no picture.' });
        fs.mkdirSync(path.join(DATA, doc), { recursive: true });
        fs.writeFileSync(path.join(DATA, doc, 'picture.webp'), data);
        library.set(doc, { pic: Date.now() });
        return sendJson(res, 200, { ok: true });
      }
      return pass(req, res, await studioOf(doc), call + url.search, me);
    }

    if (pathname === '/api/devices') return sendJson(res, 200, await devices(req));

    if (pathname === '/api/prefs') {
      if (req.method === 'POST') {
        await accounts.setOwn(me, await readJson(req));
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
    if (act && Object.hasOwn(LIBRARY, act)) return sendJson(res, 200, { ok: true, ...(await LIBRARY[act](await readJson(req), me)) });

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
  const { pathname, search } = new URL(req.url || '/', 'http://localhost');
  const doc = /^\/d\/([\w-]+)\/ws$/.exec(pathname)?.[1];
  const s = accounts.session(tokenOf(req));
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
      ws.send(JSON.stringify({ type: 'build', text: builtScript() }));
    });
  try {
    usable(doc, s.user);
    const studio = await studioOf(doc);
    library.set(doc, { opened: { ...library.get(doc).opened, [s.user]: Date.now() } });
    passSocket(req, socket, head, studio, `/ws${search}`, who);
  } catch (e) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: 'failed', text: e.message }));
      ws.close();
    });
  }
});

let stopping = null;
const stop = () =>
  (stopping ??= (async () => {
    server.close();
    for (const ws of wss.clients) ws.close();
    await pool.stop();
    await Promise.all([library.save(), accounts.save()]);
    process.exit(0);
  })());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

/** Files that come and go show up by themselves. */
function watchFolders() {
  let timer = null;
  for (const dir of host.folders) {
    try {
      fs.watch(dir, { recursive: true }, (_, name) => {
        if (!name || /(^|[\\/])\./.test(name) || !/\.(sc|scprt|solidcraft)$/i.test(name) && path.extname(name)) return;
        clearTimeout(timer);
        timer = setTimeout(() => void library.scan(), 800);
      }).on('error', () => {});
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
  library.tidy();
  accounts.tidy();
  dropOldWarm();
};

server.listen(PORT, HOST, () => console.log(`SolidShape is running at http://${HOST}:${PORT}`));
pool.warm();
await library.scan();
adoptLoose();
watchFolders();
daily();
setInterval(daily, DAY / 4).unref();
