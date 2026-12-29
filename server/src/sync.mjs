/**
 * Documents on more than one host.
 *
 * Works on what is on disk, while no process of this host has the document open: its file with the other tabs beside
 * it, and its history (`history.mjs`). A host that keeps a copy remembers in `sync.json` what it and the home host had
 * in common last. From that both sides tell who changed what:
 *
 * - only one of them: the other takes it over as it is;
 * - both: tab by tab. A tab that both changed comes twice, and the user decides.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DESIGN, readFile, stampOf, studiosFolder } from './files.mjs';
import { gist, readOwn, writeWhole } from './scfile.mjs';

const sha = (what) => crypto.createHash('sha1').update(what).digest('hex').slice(0, 20);
const readJson = (file) => {
  try {
    return JSON.parse(readFile(file, 'utf8'));
  } catch {
    return null;
  }
};
const at = (dir, name) => path.join(dir, name);
export const markFile = (dir, mark) => at(dir, `${mark}.sc`);
const MARK = /^[0-9a-f]{8,40}$/;

/* ---------------------------------------------------------------- what a host has */

export const nowOf = (dir) => readJson(at(dir, 'now.json'));
/** Stands for the content of a noted state. */
const headOf = (now) => sha(JSON.stringify([now.studios.map((s) => [s.key, s.name, s.type, s.mark, s.vars, s.configs, s.picks, s.twin]), now.units, now.named ?? null]));

const files = new Map();
/** The same for a document that is a file only, or that another program wrote to. */
function headOfFile(file, stamp) {
  if (files.get(file)?.stamp !== stamp) {
    const all = [file, ...tabFiles(file)];
    files.set(file, { stamp, head: `f${sha(Buffer.concat(all.map((f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest())))}` });
  }
  return files.get(file).head;
}
const tabFiles = (file) => {
  const dir = studiosFolder(file);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => DESIGN.test(f)).sort().map((f) => path.join(dir, f)) : [];
};

/** The present state of a document: { head, now }; `now` is null while the history does not have that state. `running`: a process of this host has it open, so the history is ahead of the file. */
export function stateOf(dir, file, running = false) {
  const now = nowOf(dir);
  const stamp = file ? stampOf(file) : null;
  if (now && (running || stamp == null || now.fileTime === stamp)) return { head: headOf(now), now };
  return stamp == null ? { head: null, now: null } : { head: headOfFile(file, stamp), now: null };
}

/**
 * Whether a document is as both hosts had it last. That may have been its file alone: once the document is opened its
 * state gets a name of its own, though nothing changed.
 */
export function isAsBefore({ head, now }, file, common) {
  if (head === common?.head) return true;
  const stamp = now && !now.dirty && common?.head?.startsWith('f') ? stampOf(file) : null;
  return stamp != null && now.fileTime === stamp && headOfFile(file, stamp) === common.head;
}

/** What this host and the home host had in common last: { head, tabs, last, log }. */
export const commonOf = (dir) => readJson(at(dir, 'sync.json'));
/** Whether this host has something the home host does not. */
export const isAhead = (dir, file, running) => stateOf(dir, file, running).head !== (commonOf(dir)?.head ?? null);

function readLog(dir) {
  let text = '';
  try {
    text = readFile(at(dir, 'log.jsonl'), 'utf8');
  } catch {}
  const entries = [];
  const byId = new Map();
  for (const line of text.split('\n')) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.of == null) byId.set(e.id, e), entries.push(e);
    else if (byId.has(e.of)) byId.get(e.of).version = e.version;
  }
  return entries;
}
const writeLog = (dir, entries) => writeWhole(at(dir, 'log.jsonl'), entries.map((e) => `${JSON.stringify(e)}\n`).join(''));

const contents = new Map();
/** Tells the content of tabs apart: the design, and what belongs to it of the studio's own data. */
async function signOf(dir, s) {
  const file = s.mark && markFile(dir, s.mark);
  if (!file || !fs.existsSync(file)) return 'empty';
  // What a mark stands for never changes.
  if (!contents.has(s.mark)) {
    contents.set(s.mark, await contentOf(file));
    if (contents.size > 2000) contents.delete(contents.keys().next().value);
  }
  return signWith(contents.get(s.mark), s);
}
async function contentOf(file) {
  const { props, composites, bodyColors, bodyOpacity } = readOwn(file)?.ui ?? {};
  return [await gist(file), JSON.stringify([props, composites, bodyColors, bodyOpacity])].join();
}
const signWith = (content, s) => sha([content, JSON.stringify([s.vars?.length ? s.vars : null, s.configs?.length ? s.configs : null])].join());
/** The tabs of a document that is a file only, told apart the same way. */
async function tabsInFile(file) {
  const list = (file && readOwn(file)?.studios) || [];
  return Promise.all(
    list.filter((s) => s?.key).map(async (s) => {
      const from = s.file === null ? file : s.file && path.join(studiosFolder(file), path.basename(s.file));
      return { key: s.key, name: s.name, sign: from && fs.existsSync(from) ? signWith(await contentOf(from), s) : 'empty' };
    })
  );
}
const marksIn = (list) => [...new Set(list.flatMap((e) => (e?.studios ?? []).map((s) => s.mark)))].filter((m) => MARK.test(m ?? ''));

/** A state as it is remembered for the next time. */
async function commonWith(dir, file, { head, now }, last) {
  const tabs = now ? await Promise.all(now.studios.map(async (s) => ({ key: s.key, name: s.name, sign: await signOf(dir, s) }))) : await tabsInFile(file);
  return { head, units: now?.units, tabs, last, log: now?.log ?? null };
}
/** Notes that both hosts have this state. */
export const agree = (dir, common) => writeWhole(at(dir, 'sync.json'), JSON.stringify(common));

/* ---------------------------------------------------------------- on the way */

/** { about, files: [{ name, data }] } as one piece of data. */
export function bundle(about, list) {
  const head = Buffer.from(JSON.stringify({ about, files: list.map((f) => [f.name, f.data.length]) }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return Buffer.concat([size, head, ...list.map((f) => f.data)]);
}
export function unbundle(data) {
  try {
    const n = data.readUInt32LE(0);
    const { about, files } = JSON.parse(data.subarray(4, 4 + n).toString('utf8'));
    let from = 4 + n;
    const list = new Map();
    for (const [name, size] of files) list.set(String(name), data.subarray(from, (from += size)));
    if (from !== data.length) throw new Error();
    return { about, files: list };
  } catch {
    throw Object.assign(new Error('The document could not be read.'), { status: 400 });
  }
}
const readAll = (list) => Promise.all(list.map(async ([name, file]) => ({ name, data: await fs.promises.readFile(file).catch(() => null) }))).then((all) => all.filter((f) => f.data));
const filesOf = (file) => [['file', file], ...tabFiles(file).map((f) => [`tab/${path.basename(f)}`, f])];

/**
 * What another host needs to have the document as it is here. It has the marks `have`, and of the history everything up
 * to `last` if that is of the same `log`.
 */
export async function packFor(dir, file, { have = [], last = 0, log = null } = {}, running = false) {
  const { head, now } = stateOf(dir, file, running);
  const all = readLog(dir);
  const part = Boolean(now) && log === (now.log ?? null) && last > 0;
  const entries = part ? all.filter((e) => e.id > last) : all;
  const known = new Set(have);
  // While somebody works on it the file is behind the history, if there is one yet.
  const whole = (!now || (!running && !now.dirty)) && stampOf(file) != null;
  const list = [...marksIn([now, ...all]).filter((m) => !known.has(m)).map((m) => [`mark/${m}`, markFile(dir, m)]), ...(whole ? filesOf(file) : []), ['picture', at(dir, 'picture.webp')]];
  return bundle({ head, now, part, entries, versions: all.filter((e) => e.version).map((e) => [e.id, e.version]), whole }, await readAll(list));
}

async function takeMarks(dir, sent) {
  await fs.promises.mkdir(dir, { recursive: true });
  for (const [name, data] of sent) {
    const mark = name.startsWith('mark/') && name.slice(5);
    if (mark && MARK.test(mark) && !fs.existsSync(markFile(dir, mark))) await writeWhole(markFile(dir, mark), data);
  }
  if (sent.has('picture')) await writeWhole(at(dir, 'picture.webp'), sent.get('picture'));
}
async function takeFiles(file, sent) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const folder = studiosFolder(file);
  const names = [...sent.keys()].filter((n) => n.startsWith('tab/')).map((n) => path.basename(n)).filter((n) => DESIGN.test(n));
  if (names.length) await fs.promises.mkdir(folder, { recursive: true });
  for (const n of names) await writeWhole(path.join(folder, n), sent.get(`tab/${n}`));
  const stay = new Set(names.map((n) => n.toLowerCase()));
  for (const f of tabFiles(file)) if (!stay.has(path.basename(f).toLowerCase())) await fs.promises.rm(f, { force: true });
  await writeWhole(file, sent.get('file'));
}
/** Writes a state that came from elsewhere. If its file did not come along, the document is opened from the history next time. */
async function writeNow(dir, file, now, whole) {
  await writeWhole(at(dir, 'now.json'), JSON.stringify({ ...now, path: file, fileTime: stampOf(file), dirty: !whole }));
}
function withVersions(entries, versions) {
  const named = new Map(versions);
  for (const e of entries) if (named.has(e.id)) e.version = named.get(e.id) ?? undefined;
  return entries;
}

/** Takes over a document as another host has it. */
export async function take(dir, file, data) {
  const { about, files: sent } = unbundle(data);
  await takeMarks(dir, sent);
  if (sent.has('file')) await takeFiles(file, sent);
  if (about.now) {
    await writeLog(dir, withVersions(about.part ? [...readLog(dir), ...about.entries] : about.entries, about.versions));
    await writeNow(dir, file, about.now, sent.has('file'));
  } else {
    // A file that no host has opened yet.
    for (const f of ['now.json', 'log.jsonl']) await fs.promises.rm(at(dir, f), { force: true });
  }
  await dropUnused(dir);
  const state = stateOf(dir, file);
  await agree(dir, await commonWith(dir, file, state, readLog(dir).at(-1)?.id ?? 0));
  return state.head;
}
async function dropUnused(dir) {
  const used = new Set(marksIn([nowOf(dir), ...readLog(dir)]));
  for (const f of await fs.promises.readdir(dir)) if (f.endsWith('.sc') && MARK.test(f.slice(0, -3)) && !used.has(f.slice(0, -3))) await fs.promises.rm(at(dir, f), { force: true });
}

/* ---------------------------------------------------------------- sending changes home */

/** What changed here since both had the same, for the home host, as { data, common }: `common` is to be noted when it has arrived. `lacks` tells which marks it does not have. */
export async function packChanges(dir, file, lacks, { files: wanted = true, running = false, ...more } = {}) {
  const { head, now } = stateOf(dir, file, running);
  const common = commonOf(dir);
  const all = readLog(dir);
  const entries = all.filter((e) => e.id > (common?.last ?? 0));
  const whole = wanted && stampOf(file) != null && !now?.dirty;
  const marks = await lacks(marksIn([now, ...entries]));
  const list = [...marks.map((m) => [`mark/${m}`, markFile(dir, m)]), ...(whole ? filesOf(file) : []), ['picture', at(dir, 'picture.webp')]];
  return { common: await commonWith(dir, file, { head, now }, all.at(-1)?.id ?? common?.last ?? 0), data: bundle({ ...more, running, head, common, now, entries, versions: all.filter((e) => e.version).map((e) => [e.id, e.version]), whole }, await readAll(list)) };
}

const marked = (e) => `${e.t}|${e.what}`;
/** One history of two that began the same, by time. Lines are numbered anew. */
function joinLogs(mine, theirs) {
  const seen = new Map(mine.map((e) => [marked(e), e]));
  const ids = new Map();
  const both = [...mine];
  for (const e of theirs) {
    const same = seen.get(marked(e));
    if (same) same.version ??= e.version;
    else both.push(e);
  }
  both.sort((a, b) => a.t - b.t);
  const numbered = both.map((e, i) => {
    ids.set(e, i + 1);
    return { ...e, id: i + 1 };
  });
  // Undo that went by means of the history names the line it went to.
  for (const [i, e] of both.entries()) {
    if (e.undo?.to == null) continue;
    const from = mine.includes(e) ? mine : theirs;
    const to = from.find((x) => x.id === e.undo.to);
    numbered[i].undo = { ...e.undo, to: (to && (ids.get(to) ?? ids.get(seen.get(marked(to))))) ?? undefined };
  }
  return numbered;
}

/** Puts the tabs of two states together that both came from `common`. Gives { studios, twins }: the names of the tabs that are there twice. */
async function joinTabs(dir, mine, theirs, common, names) {
  const base = new Map((common?.tabs ?? []).map((t) => [t.key, t]));
  const [sm, st] = await Promise.all([mine, theirs].map(async (l) => new Map(await Promise.all(l.map(async (s) => [s.key, await signOf(dir, s)])))));
  const twins = [];
  const studios = [];
  for (const h of mine) {
    const b = base.get(h.key);
    const x = theirs.find((s) => s.key === h.key);
    const changed = sm.get(h.key) !== b?.sign;
    if (!x) {
      if (!b || changed) studios.push(h);
      continue;
    }
    const other = st.get(h.key) !== b?.sign;
    const name = b && h.name === b.name ? x.name : h.name;
    if (!other || sm.get(h.key) === st.get(h.key)) studios.push({ ...h, name });
    else if (!changed) studios.push({ ...x, name });
    else {
      const key = crypto.randomUUID().slice(0, 8);
      const t = Date.now();
      studios.push({ ...h, name, twin: { of: key, on: names.mine, t } }, { ...x, key, name: `${x.name} (${names.theirs})`, twin: { of: h.key, on: names.theirs, t, copy: true } });
      twins.push(name);
    }
  }
  for (const [i, x] of theirs.entries()) {
    if (mine.some((s) => s.key === x.key)) continue;
    const b = base.get(x.key);
    if (b && st.get(x.key) === b.sign) continue;
    // Where it was: behind the one before it.
    const before = theirs.slice(0, i).findLast((s) => studios.some((y) => y.key === s.key));
    studios.splice(before ? studios.findLastIndex((y) => y.key === before.key || y.twin?.of === before.key) + 1 : 0, 0, x);
  }
  return { studios: studios.length ? studios : mine, twins };
}

/**
 * Takes in the changes of another host. Gives { head, merged, twins }: `merged` if this host had changes of its own,
 * so that the other one has to fetch the result; `open` if its file is behind and is written when it is opened.
 */
export async function receive(dir, file, data, names) {
  const { about, files: sent } = unbundle(data);
  const { common, now: theirs } = about;
  const here = stateOf(dir, file);
  if (here.head && here.head === about.head) return { head: here.head, merged: false, twins: [] };
  await takeMarks(dir, sent);
  const [all, news] = [readLog(dir), withVersions(about.entries, about.versions)];
  const versions = new Map(about.versions);

  if (!here.head || isAsBefore(here, file, common)) {
    if (sent.has('file')) await takeFiles(file, sent);
    const go = !all.length || (here.now && (here.now.log ?? null) === (common?.log ?? null) && all.at(-1).id === (common?.last ?? 0));
    if (theirs) {
      if (go) await writeLog(dir, [...withVersions(all, [...versions]), ...news]);
      else await writeLog(dir, joinLogs(all, news));
      await writeNow(dir, file, { ...theirs, log: go ? theirs.log : crypto.randomUUID().slice(0, 8) }, sent.has('file'));
    }
    return { head: stateOf(dir, file).head, merged: !go, twins: [], open: !sent.has('file') };
  }

  // Whoever calls has seen to it that both states are noted.
  if (!here.now || !theirs) throw new Error('This document has to be opened once before it can be synced.');
  const { studios, twins } = await joinTabs(dir, here.now.studios, theirs.studios, common, names);
  const active = Math.max(0, studios.findIndex((s) => s.key === here.now.studios[here.now.active]?.key));
  const units = here.now.units === common?.units ? theirs.units : here.now.units;
  const lines = joinLogs(all, news);
  lines.push({ id: (lines.at(-1)?.id ?? 0) + 1, t: Date.now(), what: `Synced changes from ${names.theirs}`, studios, active, units });
  await writeLog(dir, lines);
  await writeNow(dir, file, { ...here.now, t: Date.now(), studios, active, units, undo: undefined, log: crypto.randomUUID().slice(0, 8) }, false);
  return { head: stateOf(dir, file).head, merged: true, twins, open: true };
}
