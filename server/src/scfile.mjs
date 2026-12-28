import fs from 'node:fs';
import zlib from 'node:zlib';

/** A .sc file is a zip. The studio keeps its own data in it as one more entry, which the engine leaves alone. */
const OWN = 'solidshape.json';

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

const unpack = (e) => (e.head.readUInt16LE(10) === 8 ? zlib.inflateRawSync(e.raw) : e.raw);

/** Entry name -> function that gives its content. */
export function readZip(file) {
  return new Map(directory(fs.readFileSync(file)).map((e) => [e.name, () => unpack(e)]));
}

/** What the studio stored in a file, or null. */
export function readOwn(file) {
  try {
    const entry = readZip(file).get(OWN);
    return entry ? JSON.parse(entry().toString('utf8')) : null;
  } catch {
    return null;
  }
}

/** Copies a design to `to` with the studio's data in it. The old file stays whole until the new one is complete. */
export async function writeWithOwn(from, to, data) {
  const text = Buffer.from(JSON.stringify(data));
  const raw = zlib.deflateRawSync(text);
  const head = Buffer.alloc(46);
  head.writeUInt32LE(0x02014b50, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(20, 6);
  head.writeUInt16LE(8, 10);
  head.writeUInt16LE(33, 14);
  head.writeUInt32LE(zlib.crc32(text), 16);
  head.writeUInt32LE(text.length, 24);
  const entries = directory(await fs.promises.readFile(from)).filter((e) => e.name !== OWN);
  entries.push({ name: OWN, head, raw });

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
  const part = `${to}.part`;
  await fs.promises.writeFile(part, Buffer.concat([...body, list, end]));
  await fs.promises.rename(part, to);
}
