/**
 * What everybody connects to: the page, the library of documents, and the way to the open ones. The work on a
 * document is done by a process of its own (studio.mjs).
 *
 *   /                 the page: list of documents
 *   /d/<id>           the page: a document
 *   /d/<id>/api/…     passed on to the process that has it open, which is started for the first one who asks
 *   /d/<id>/ws        the same for its messages
 *   /api/library/…    the list and what is done in it
 *   /ws               tells windows that the list changed
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { addressOf, devices, own } from './device.mjs';
import { DESIGN, SHAPES, copyFiles, fileName, nameOf, studiosFolder, unusedFile } from './files.mjs';
import { DATA, changePrefs, host, prefs } from './host.mjs';
import { Library } from './library.mjs';
import { FRAME } from './pack.mjs';
import { Pool } from './pool.mjs';
import { readOwn, readZip, writeWithOwn, zip } from './scfile.mjs';
import { builtScript, readBody, readJson, sendFile, sendJson, sendPage } from './web.mjs';

const PORT = Number(process.env.PORT || 4040);
const HOST = process.env.HOST || '127.0.0.1';
const DAY = 24 * 3600e3;

const library = new Library(DATA, () => host.folders);
library.isOpen = (id) => pool.open.has(id);
const pool = new Pool(DATA, {
  prefs: () => ({ materials: prefs.materials, folders: host.folders, folder: host.folder }),
  told(id, { name, path: file, units, edited }) {
    if (!library.docs.has(id)) return;
    library.set(id, { name, path: file, units, there: fs.existsSync(file), time: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null, loose: undefined, ...(edited && { edited }) });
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
      if (!now.path) library.add(e.name, { path: unusedFile(host.folder, now.name), edited: now.t, created: now.t, units: now.units, there: false, loose: true });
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

/* ---------------------------------------------------------------- passing on */

const headersFor = (req) => {
  const headers = { ...req.headers };
  delete headers['x-forwarded-for'];
  if (!isNear(req)) headers['x-forwarded-for'] = addressOf(req);
  return headers;
};
/** Whether a request comes from this very computer. `tailscale serve` passes requests on from here and names the real sender in a header. */
const isNear = (req) => !req.headers['x-forwarded-for'] && own(String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''));

function pass(req, res, studio, to) {
  const out = http.request({ socketPath: studio.pipe, path: to, method: req.method, headers: headersFor(req), agent: studio.agent }, (back) => {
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

function passSocket(req, socket, head, studio, to) {
  const out = http.request({ socketPath: studio.pipe, path: to, headers: headersFor(req), agent: false });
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
function tellAll(message) {
  const text = JSON.stringify(message);
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(text);
}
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

/** Who asks. There are no accounts yet. */
const ME = '-';

const shown = (id, d) => ({
  id,
  name: d.name,
  created: d.created,
  edited: d.edited,
  opened: d.opened[ME] ?? null,
  starred: d.stars.includes(ME),
  folder: d.folder && library.folders.has(d.folder) ? d.folder : null,
  trashed: d.trashed,
  units: d.units ?? null,
  picture: d.pic ?? d.time ?? 0,
  place: d.path,
  missing: !d.there && !d.loose,
  windows: pool.get(id)?.windows.size ?? 0,
});
const list = () => ({
  docs: [...library.docs].filter(([id, d]) => d.there || d.loose || keeps(id)).map(([id, d]) => shown(id, d)),
  folders: [...library.folders].map(([id, f]) => ({ id, name: f.name, parent: f.parent })),
});

/** What is only in the engine is written to the file first. */
const settled = async (id) => void (await pool.get(id)?.job('settle'));

/** A document from a file that was sent: a design, one with its other tabs in a zip, or shapes to start a new one from. */
async function bring(name, data, folder) {
  const ext = path.extname(name).toLowerCase();
  const called = fileName(path.basename(name, path.extname(name)));
  if (SHAPES.test(name)) {
    const id = crypto.randomUUID();
    const shape = path.join(DATA, id, `import${ext}`);
    fs.mkdirSync(path.dirname(shape), { recursive: true });
    await fs.promises.writeFile(shape, data);
    library.add(id, { path: unusedFile(host.folder, called), folder });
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
    const file = unusedFile(host.folder, main ? nameOf(main) : called);
    if (main) {
      await fs.promises.writeFile(file, entries.get(main)());
      for (const [n, read] of entries) {
        const [dir, tab, more] = n.split('/');
        if (dir !== path.basename(studiosFolder(main)) || !DESIGN.test(tab ?? '') || more) continue;
        await fs.promises.mkdir(studiosFolder(file), { recursive: true });
        await fs.promises.writeFile(path.join(studiosFolder(file), fileName(tab)), read());
      }
    } else await fs.promises.copyFile(temp, file);
    return addFile(file, { folder });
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

const LIBRARY = {
  async new({ name, folder = null, units = 'mm' }) {
    const id = crypto.randomUUID();
    library.add(id, { path: unusedFile(host.folder, String(name || '').trim() || 'Untitled document'), folder, units, there: true });
    // The window that opens it need not wait for the list.
    void studioOf(id, { fresh: true }).catch(() => {});
    return { id };
  },
  async rename({ id, name }) {
    const s = pool.get(id);
    if (s) await s.job('rename', { name });
    else library.rename(id, name);
  },
  async duplicate({ id, name }) {
    await settled(id);
    const d = library.get(id);
    if (!fs.existsSync(d.path)) throw new Error('The file of this document is gone.');
    const file = unusedFile(host.folder, String(name || '').trim() || `${d.name} copy`);
    copyFiles(d.path, file);
    const to = crypto.randomUUID();
    await writeWithOwn(file, file, { ...readOwn(file), id: to });
    fs.mkdirSync(path.join(DATA, to), { recursive: true });
    for (const f of ['picture.webp', 'view.bin']) if (fs.existsSync(path.join(DATA, id, f))) fs.copyFileSync(path.join(DATA, id, f), path.join(DATA, to, f));
    library.add(to, { path: file, folder: d.folder, units: d.units, pic: d.pic, time: fs.statSync(file).mtimeMs });
    return { id: to };
  },
  star: ({ ids, on }) => {
    for (const id of ids) library.set(id, { stars: [...library.get(id).stars.filter((u) => u !== ME), ...(on ? [ME] : [])] });
  },
  move: ({ ids = [], folders = [], to = null }) => {
    for (const id of ids) library.set(id, { folder: to });
    for (const id of folders) library.setFolder(id, { parent: to });
  },
  async trash({ ids }) {
    for (const id of ids) {
      library.set(id, { trashed: Date.now() });
      if (pool.get(id)) {
        pool.get(id).job('bye', { text: 'This document was moved to the trash.' }).catch(() => {});
        await pool.close(id);
      }
    }
  },
  restore: ({ ids }) => {
    for (const id of ids) library.set(id, { trashed: null });
  },
  async destroy({ ids }) {
    for (const id of ids) {
      if (!library.get(id).trashed) throw new Error('Only documents in the trash can be deleted for good.');
      await pool.close(id);
      library.destroy(id);
    }
  },
  /** Closes documents that nobody looks at. */
  async close({ ids }) {
    for (const id of ids) if (!pool.get(id)?.windows.size) await pool.close(id);
  },
  newfolder: ({ name, parent }) => ({ id: library.addFolder({ name, parent, owner: ME }) }),
  folder: ({ id, name }) => library.setFolder(id, { name }),
  dropfolder: ({ id }) => library.dropFolder(id),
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

    const [, doc, call] = /^\/d\/([\w-]+)(\/api\/.*)$/.exec(pathname) ?? [];
    if (doc) {
      // The last look of the document, to show while it is being opened.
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
        library.get(doc);
        fs.mkdirSync(path.join(DATA, doc), { recursive: true });
        fs.writeFileSync(path.join(DATA, doc, 'picture.webp'), data);
        library.set(doc, { pic: Date.now() });
        return sendJson(res, 200, { ok: true });
      }
      return pass(req, res, await studioOf(doc), call + url.search);
    }

    if (pathname === '/api/health') return sendJson(res, 200, { ok: true, engineConnected: Boolean(pool.spare || pool.open.size), open: pool.open.size });
    if (pathname === '/api/devices') return sendJson(res, 200, await devices(req));

    if (pathname === '/api/prefs') {
      if (req.method === 'POST') {
        await changePrefs(await readJson(req));
        pool.tell('prefs', { prefs: { materials: prefs.materials } });
        tellAll({ type: 'prefs' });
      }
      return sendJson(res, 200, prefs);
    }

    if (pathname === '/api/library' && req.method === 'GET') {
      await library.scan({ soon: true });
      return sendJson(res, 200, list());
    }
    if (pathname.startsWith('/api/library/picture/')) {
      const picture = library.picture(pathname.slice(21));
      if (!picture) return void res.writeHead(404, { 'Cache-Control': 'max-age=60' }).end();
      res.writeHead(200, { 'Content-Type': picture.type, 'Cache-Control': 'private, max-age=31536000, immutable' });
      return void res.end(picture.data);
    }
    if (pathname.startsWith('/api/library/download/')) {
      const id = pathname.slice(22);
      await settled(id);
      const d = library.get(id);
      const data = await fs.promises.readFile(d.path);
      const others = studiosFolder(d.path);
      const tabs = fs.existsSync(others) ? fs.readdirSync(others).filter((f) => DESIGN.test(f)) : [];
      if (!tabs.length) return sendFile(res, path.basename(d.path), data);
      return sendFile(res, `${d.name}.zip`, zip([{ name: path.basename(d.path), data }, ...tabs.map((f) => ({ name: `${path.basename(others)}/${f}`, data: fs.readFileSync(path.join(others, f)) }))]));
    }
    if (pathname === '/api/library/import' && req.method === 'POST') {
      const folder = url.searchParams.get('folder') || null;
      return sendJson(res, 200, { id: await bring(path.basename(url.searchParams.get('name') || ''), await readBody(req, 1 << 30), folder) });
    }
    const act = req.method === 'POST' && /^\/api\/library\/(\w+)$/.exec(pathname)?.[1];
    if (act && Object.hasOwn(LIBRARY, act)) return sendJson(res, 200, { ok: true, ...(await LIBRARY[act](await readJson(req))) });

    // For whoever starts and stops this program on this computer.
    if (pathname === '/api/host/stop' && req.method === 'POST' && isNear(req) && req.headers['x-solidshape']) {
      sendJson(res, 200, { ok: true });
      return void stop();
    }

    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    return await sendPage(res, pathname);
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
  if (!doc) return wss.handleUpgrade(req, socket, head, (ws) => ws.send(JSON.stringify({ type: 'build', text: builtScript() })));
  try {
    const studio = await studioOf(doc);
    library.set(doc, { opened: { ...library.get(doc).opened, [ME]: Date.now() } });
    passSocket(req, socket, head, studio, `/ws${search}`);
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
    await library.save();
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
  dropOldWarm();
};

server.listen(PORT, HOST, () => console.log(`SolidShape is running at http://${HOST}:${PORT}`));
pool.warm();
await library.scan();
adoptLoose();
watchFolders();
daily();
setInterval(daily, DAY / 4).unref();
