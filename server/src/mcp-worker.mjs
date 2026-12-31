/**
 * A window of a document without a screen, in a thread of its own. It runs the code of the page, so that whatever an AI
 * asks for goes the same way as the clicks of a person.
 */
import zlib from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import WebSocket from 'ws';

const { base, doc, headers: own, tab, bundle } = workerData;

/* What the page expects of a browser. */
const store = (start = {}) => {
  const all = new Map(Object.entries(start));
  return { getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, String(v)), removeItem: (k) => void all.delete(k) };
};
globalThis.window = globalThis;
globalThis.location = { ...Object.fromEntries(['protocol', 'host', 'hostname', 'origin'].map((k) => [k, new URL(base)[k]])), pathname: `/d/${doc}`, search: '' };
globalThis.sessionStorage = store({ [`solidshape.tab.${doc}`]: tab ?? '' });
globalThis.localStorage = store();
globalThis.addEventListener = globalThis.removeEventListener = () => {};
globalThis.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 0);
globalThis.cancelAnimationFrame = clearTimeout;
const plain = globalThis.fetch;
globalThis.fetch = (url, init = {}) => plain(new URL(url, base), { ...init, headers: { ...init.headers, ...own } });
globalThis.WebSocket = class extends WebSocket {
  constructor(url) {
    super(url, { headers: own });
    // The page only listens for what goes wrong when it closes.
    this.on('error', () => {});
  }
};

/** An RGBA picture as a PNG file. */
globalThis.toPng = (width, height, pixels) => {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
};

const { call, isGone, leave } = await import(bundle);
let last = Promise.resolve();
/** The call that is being done, and those nobody waits for any more. */
let now = null;
const given = new Set();
parentPort.on('message', ({ id, tool, args, quit }) => {
  if (quit) {
    given.add(quit);
    if (quit === now) leave(true);
    return;
  }
  // One after the other: a call may build on what the one before it made.
  last = last.then(async () => {
    if (given.delete(id)) return;
    now = id;
    try {
      parentPort.postMessage({ id, content: await call(tool, args), tab: sessionStorage.getItem(`solidshape.tab.${doc}`) });
    } catch (e) {
      parentPort.postMessage({ id, error: e?.message || String(e), stack: e?.stack, gone: isGone() });
      // The engine may still be at it, for nobody.
      leave(true);
    }
    leave(false);
    given.delete(id);
    now = null;
  });
});
