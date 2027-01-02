import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readFile } from './files.mjs';

/** A .sc file is a zip. The studio keeps its own data in it as one more entry, which the engine leaves alone. */
const OWN = 'solidshape.json';
/** Where a design notes the tabs of its document. */
export const STUDIOS_KEY = 'app.solidshape.studios';

function directory(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file');
  const entries = [];
  let at = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const [size, nameLength, extra, comment, local] = [buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)];
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    entries.push({ name: buf.toString('utf8', at + 46, at + 46 + nameLength), head: buf.subarray(at, at + 46), raw: buf.subarray(start, start + size) });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

/** The content of an entry, or only the beginning of it: what the first `some` bytes of it in the file hold. */
export const unpack = (e, some = null) => (e.head.readUInt16LE(10) !== 8 ? e.raw : some ? zlib.inflateRawSync(e.raw.subarray(0, some), { finishFlush: zlib.constants.Z_SYNC_FLUSH }) : zlib.inflateRawSync(e.raw));
/** Name -> entry as it is in the file, to go into another one. */
export const entriesOf = (buf) => new Map(directory(buf).map((e) => [e.name, e]));

/** Entry name -> function that gives its content. */
export function readZip(file) {
  return new Map(directory(readFile(file)).map((e) => [e.name, () => unpack(e)]));
}

/** What the studio stored in a file, or null. It fails if the file is there but cannot be read: a document would seem to have no other tabs. */
export function readOwn(file) {
  try {
    const entry = readZip(file).get(OWN);
    return entry ? JSON.parse(entry().toString('utf8')) : null;
  } catch (e) {
    if (e.code && e.syscall && e.code !== 'ENOENT') throw e;
    return null;
  }
}

/** Which engine solved the shapes that are in a file, as "0.76.0 x86_64-windows"; null if there are none. */
export function solvedBy(buf) {
  const e = directory(buf).find((e) => e.name === 'cache/model.json');
  if (!e) return null;
  const start = unpack(e, 1 << 17).toString('latin1', 0, 1 << 19);
  return `${start.match(/"app":"([^"]*)"/)?.[1]} ${start.match(/"build":"[^"]*\/([^"]*)"/)?.[1]}`;
}

const ownEntry = (data) => entryOf(OWN, Buffer.from(JSON.stringify(data)));
export function entryOf(name, text, level = 6) {
  const raw = zlib.deflateRawSync(text, { level });
  const head = Buffer.alloc(46);
  head.writeUInt32LE(0x02014b50, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(20, 6);
  // Names are UTF-8.
  head.writeUInt16LE(0x800, 8);
  head.writeUInt16LE(8, 10);
  head.writeUInt16LE(33, 14);
  head.writeUInt32LE(zlib.crc32(text), 16);
  head.writeUInt32LE(text.length, 24);
  return { name, head, raw };
}
/** Files, as { name, data }, in one zip. */
export const zip = (files) => pack(files.map((f) => entryOf(f.name, f.data)));

/** Copies a design to `to` with the studio's data in it. */
export async function writeWithOwn(from, to, data) {
  await writeWhole(to, pack(directory(await fs.promises.readFile(from)).filter((e) => e.name !== OWN), data));
}

const DRAWINGS = 'drawings/';
/** Copies a design to `to` with the drawings another file holds in place of its own. */
export async function writeWithDrawings(design, drawings, to, data) {
  const [a, b] = await Promise.all([design, drawings].map((f) => f && fs.promises.readFile(f)));
  const entries = directory(a).filter((e) => e.name !== OWN && !e.name.startsWith(DRAWINGS));
  if (b) entries.push(...directory(b).filter((e) => e.name.startsWith(DRAWINGS)));
  await writeWhole(to, pack(entries, data));
}

/**
 * The least that brings a design back: without the solved shapes and the picture, which the engine makes
 * again. The mark is the same for the same content, whenever it was written.
 */
export async function compact(file, data) {
  const buf = await fs.promises.readFile(file);
  const entries = directory(buf).filter((e) => !e.name.startsWith('cache/') && (e.name !== OWN || !data));
  const mark = crypto.createHash('sha1');
  for (const e of entries) mark.update(`${e.name}:${e.head.readUInt32LE(16)}:${e.head.readUInt32LE(24)};`);
  if (data) mark.update(JSON.stringify(data));
  return { mark: mark.digest('hex').slice(0, 20), data: pack(entries, data) };
}

/** Tells designs apart by what is in them, not by the name they were saved under or the studio's own data. */
export async function gist(file) {
  const mark = crypto.createHash('sha1');
  for (const e of directory(await fs.promises.readFile(file)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name.startsWith('cache/') || e.name === OWN) continue;
    let sum = e.head.readUInt32LE(16);
    if (e.name === 'document.json') {
      const { name, metadata: { [STUDIOS_KEY]: _, ...metadata } = {}, ...rest } = JSON.parse(unpack(e).toString('utf8'));
      sum = zlib.crc32(JSON.stringify({ ...rest, metadata }));
    }
    mark.update(`${e.name}:${sum};`);
  }
  return mark.digest('hex');
}

/** The old file stays whole until the new one is complete. */
export async function writeWhole(to, data) {
  const part = `${to}.part`;
  await fs.promises.writeFile(part, data);
  for (let tries = 0; ; tries++) {
    try {
      return await fs.promises.rename(part, to);
    } catch (e) {
      // Windows does not replace a file that is being read, by us or by a virus scanner.
      if (tries > 20 || !/^(EPERM|EACCES|EBUSY)$/.test(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 10 * (tries + 1)));
    }
  }
}

export function pack(entries, data) {
  entries = [...entries];
  if (data) entries.push(ownEntry(data));
  const body = [];
  const dir = [];
  let at = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const central = Buffer.from(e.head);
    // Sizes are known up front, so none follow the data.
    central.writeUInt16LE(central.readUInt16LE(8) & ~8, 8);
    central.writeUInt32LE(e.raw.length, 20);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 30);
    central.writeUInt32LE(at, 42);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    central.copy(local, 4, 6, 30);
    body.push(local, name, e.raw);
    dir.push(central, name);
    at += 30 + name.length + e.raw.length;
  }
  const list = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, list, end]);
}
