/**
 * One open document. The front server (server.mjs) starts a process of this for each, tells it over the IPC
 * channel what to open, and passes the requests of its windows on to it.
 */
import fs from 'node:fs';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { watch } from './beat.mjs';
import { forgetBrowser } from './cache.mjs';
import { apart, at, desk, desks, later, withDocument } from './desks.mjs';
import { TAB_CACHE_DIR, cliPath, metaState, people, personOf, took } from './studio/base.mjs';
import { asked, hasOpened, opened, report, watchFile, watching, writeView } from './studio/front.mjs';
import { answer, sendJson } from './studio/routes.mjs';
import { renameDocument } from './studio/saving.mjs';
import { collectFullState } from './studio/state.mjs';
import { begin, bringOthers, noteAsked, settle } from './studio/steps.mjs';
import { goTo, openDesk, sketchers, tidy, withNamesOfTabs } from './studio/tabs.mjs';
import { askWhether, broadcast, deskOf, isNear, lead, present, refresh, seatOf, seats, send, setPatience, stopWaiting, tell, tellCommon, tellPeople } from './studio/windows.mjs';

/** Only the front server may ask here. */
const isFront = (req) => req.headers['x-solidshape-key'] === process.env.SOLIDSHAPE_KEY;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  if (!isFront(req)) return res.writeHead(403).end();
  res.browser = req.headers['x-browser'] || null;
  res.packed = !isNear(req) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');

  try {
    const person = personOf(req);
    const seat = (req.seat = seatOf(res.browser));
    if (person) seat.person = person;
    if (req.method === 'POST') noteAsked();
    const at = deskOf(seat);
    at.asked++;
    try {
      return await apart(at, () => answer(req, res, url, pathname, person));
    } finally {
      at.asked--;
    }
  } catch (err) {
    if (process.env.SOLIDSHAPE_DEBUG) console.error(err);
    sendJson(res, err.status || 500, { error: withNamesOfTabs(err?.message || String(err)) });
  }
});

const wss = new WebSocketServer({ server, verifyClient: ({ req }) => isFront(req), path: '/ws', perMessageDeflate: { threshold: 2048, zlibDeflateOptions: { level: 3 } } });
wss.on('connection', async (ws, req) => {
  ws.browser = new URL(req.url, 'http://localhost').searchParams.get('browser');
  ws.near = isNear(req);
  const wanted = new URL(req.url, 'http://localhost').searchParams.get('tab');
  const seat = seatOf(ws.browser);
  const person = personOf(req);
  if (person) seat.person = person;
  seat.sockets.add(ws);
  watch(ws);
  ws.on('close', () => {
    forgetBrowser(ws.browser);
    seat.sockets.delete(ws);
    if (!seat.sockets.size) gone(seat);
  });
  ws.on('message', (data) => {
    try {
      heard(seat, JSON.parse(String(data)));
    } catch {}
  });
  for (const d of desks) if ((seat.desk ?? d) === d && (d.bridge.late || d.copy.late)) askWhether(d, [seat]);
  try {
    await opened;
    const now = desks.includes(seat.desk) ? seat.desk : lead();
    const tab = seat.desk === now && now.old ? now.tab : metaState.tabs.find((t) => t.key === wanted) ?? (now.old ? metaState.tabs[0] : now.tab);
    if (now.tab === tab) seat.desk = now;
    else await apart(now, () => withDocument(() => goTo(seat, tab)));
    const d = seat.desk;
    const state = await apart(d, () =>
      at(d, async () => {
        // Whoever comes back to a sketch goes on drawing, and so does the first to find one that was left.
        if (d.sketch != null && !sketchers().length && (d.drawers.has(seat.browser) || present(d).length === 1 || d.drewLast === seat.person?.id)) d.drawers = new Set([seat.browser]);
        return collectFullState();
      })
    );
    send(ws, { type: 'state', state });
    tellPeople();
    void bringOthers();
  } catch (err) {
    ws.send(JSON.stringify({ type: 'failed', text: err?.message || String(err) }));
  }
});

/** What a window says by itself: which dialog is on its screen, or that it draws along in the open sketch. */
function heard(seat, { type, open, desk: n, alone, seconds }) {
  const d = seat.desk;
  if (type === 'patience') return setPatience(seat, seconds);
  if (type === 'stop') return stopWaiting(n, alone && seat);
  if (type === 'open') {
    seat.open = open && typeof open === 'object' ? { kind: String(open.kind), id: Number(open.id) || null, name: String(open.name ?? '').slice(0, 80) } : null;
    if (!d) return;
    if (!seat.open) void bringOthers();
    tellPeople();
  } else if (type === 'join' && d && d.sketch != null) {
    d.drawers.add(seat.browser);
    void refresh(d).catch(() => {});
  }
}
/** A window was closed, or lost the connection for a while. */
function gone(seat) {
  seat.open = null;
  const d = seat.desk;
  if (d?.drawers.has(seat.browser)) {
    d.drewLast = seat.person?.id;
    // A sketch that nobody draws in any more is in the way of the others.
    later(() => {
      if (desks.includes(d) && d.sketch != null && !sketchers(d).length && present(d).length) void apart(d, () => at(d, () => desk.bridge.execute('sketch.finish', {})).then(() => refresh(d))).catch(() => {});
    }, 20000).unref();
  }
  setTimeout(() => !seat.sockets.size && seat.browser && seats.delete(seat.browser), 600e3).unref();
  tidy();
  tellPeople();
}

/** A document was asked for. */
let openAsked = false;

const JOBS = {
  async open(what) {
    openAsked = true;
    await started;
    try {
      const state = await withDocument(() =>
        at(desks[0], async () => {
          await begin(what);
          return collectFullState();
        })
      );
      hasOpened.ok();
      report({});
      broadcast({ type: 'state', state });
      watchFile();
      // The copy loads the document before the first preview needs it.
      void apart(desks[0], () => desk.bridge.runSerial(() => desk.twin.wait(() => {}))).catch(() => {});
    } catch (e) {
      hasOpened.no(e);
      throw e;
    }
  },
  /** Everything is in the file afterwards. */
  async settle() {
    await opened;
    const failed = await withDocument(() => settle());
    if (failed) throw new Error(`The document could not be saved to its file: ${failed.message}`);
  },
  /** Whether nobody is in the middle of something, so that windows can load anew. */
  quiet: () => opened.then(() => desks.every((d) => (d.sketch == null || !present(d).length) && !present(d).some((s) => s.open))),
  /** For the performance page. `changes`: milliseconds the last ones took. */
  stats: () => ({ memory: process.memoryUsage.rss(), pids: desks.flatMap((d) => [d.bridge, d.copy]).map((b) => b.proc?.pid).filter(Boolean), changes: took }),
  /** A last word before this document closes. */
  bye: ({ text }) => void tell({ type: 'bye', text }),
  async rename({ name }) {
    await opened;
    await withDocument(async () => {
      await settle();
      renameDocument(name);
    });
    tellCommon(true);
    report({});
  },
  person: ({ user, ...is }) => void people.set(user, is),
  async close() {
    clearInterval(watching);
    // A process that waited for a document in vain has nothing to write.
    if (openAsked) await opened.then(async () => {
      await withDocument(() => settle());
      await writeView();
      // Should this take too long, everything is saved already.
      if (metaState.tabs.some((t) => t.bare)) await withDocument(() => settle(true));
    }).catch(() => {});
    await leave();
  },
};
process.on('message', async ({ n, job, answer, ...what }) => {
  if (answer != null) return asked.get(answer)?.(what), asked.delete(answer);
  try {
    const value = await JOBS[job](what);
    process.connected && process.send({ done: n, value });
  } catch (e) {
    process.connected && process.send({ done: n, error: withNamesOfTabs(e?.message || String(e)) });
  }
});

async function leave() {
  await Promise.all(desks.flatMap((d) => [d.bridge.close(), d.copy.close()]));
  try { fs.rmSync(TAB_CACHE_DIR, { recursive: true, force: true }); } catch {}
  process.exit(0);
}
// The front server is gone: what is open is kept, and nobody needs this process any more.
process.on('disconnect', () => void Promise.race([JOBS.close(), new Promise((r) => setTimeout(r, 20000))]).finally(() => process.exit(0)));
process.on('SIGINT', () => {});

if (!cliPath) {
  console.error('solidcraft-cli was not found in bin/');
  process.exit(1);
}
// The front server keeps its connections and must not find one closed just as it uses it.
server.keepAliveTimeout = 0;
const listens = new Promise((r) => server.listen(0, '127.0.0.1', r));
const started = openDesk(true);
Promise.all([started, listens]).then(() => process.send({ ready: server.address().port }), (e) => {
  console.error('[Engine]', e.message);
  process.exit(1);
});
