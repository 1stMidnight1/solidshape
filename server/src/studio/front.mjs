/** Talking to the front server. */
import path from 'node:path';
import zlib from 'node:zlib';
import { encode, nextId } from '../cache.mjs';
import { apart, at, desk, later, thisDesk, withDocument } from '../desks.mjs';
import { stampOf } from '../files.mjs';
import { frame } from '../pack.mjs';
import { writeWhole } from '../scfile.mjs';
import { history, metaState } from './base.mjs';
import { autoSave, lookOutside } from './steps.mjs';
import { lead, seats } from './windows.mjs';

/** Tells the front server something. */
export const report = (news) => process.connected && process.send({ news: { name: metaState.displayName, path: metaState.currentFilePath, units: metaState.units, tabs: metaState.tabs.length, ...news } });
export const asked = new Map();
/** Asks it something. */
export const ask = (question) =>
  new Promise((done) => {
    const n = nextId();
    asked.set(n, done);
    process.send({ ask: n, ...question });
  });

/** The last state, written so that the next one to open the document sees it while it is being opened. */
let view = null;
let viewTimer = null;
export function keepView(state) {
  if (desk.old || thisDesk() !== lead()) return;
  view = state;
  viewTimer ??= later(() => void writeView().catch((e) => console.warn('[View]', e.message)), 15000);
}
export async function writeView() {
  clearTimeout(viewTimer);
  viewTimer = null;
  if (!view) return;
  let data = encode({ state: view });
  if (typeof data === 'string') data = frame(data, []);
  view = null;
  const packed = await new Promise((done, fail) => zlib.gzip(data, { level: 4 }, (e, d) => (e ? fail(e) : done(d))));
  await writeWhole(path.join(history.folder(), 'view.bin'), packed);
}

/** Other programs can write the file too. */
export let watching = null;
export const watchFile = () => {
  watching = setInterval(() => {
    if ([...seats.values()].some((s) => s.sockets.size) && !metaState.outside && stampOf(metaState.currentFilePath) !== metaState.fileTime) void apart(lead(), () => withDocument(() => at(lead(), async () => !(await lookOutside()) && autoSave()))).catch(() => {});
  }, 2500);
  watching.unref();
};
export let hasOpened;
/** What the windows ask waits for this. */
export const opened = new Promise((ok, no) => (hasOpened = { ok, no }));
opened.catch(() => {});
