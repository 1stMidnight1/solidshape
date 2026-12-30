/** Small helpers for requests, and the files of the page. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const DIST = path.resolve(import.meta.dirname, '../../web', process.env.SOLIDSHAPE_DIST || 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** What a picture sent by a window is: WebP, or JPEG from Safari. Nothing for anything else. */
export const pictureType = (data) => (data.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : data.toString('latin1', 0, 3) === '\xff\xd8\xff' ? 'image/jpeg' : null);

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  const packed = res.packed && body.length > 2048;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(packed && { 'Content-Encoding': 'gzip' }) });
  if (!packed) return void res.end(body);
  zlib.gzip(body, { level: 3 }, (_, data) => res.end(data));
}

export async function readBody(req, most = 4 << 20) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > most) throw Object.assign(new Error('This is too large.'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
export async function readJson(req) {
  const body = await readBody(req);
  if (!body.length) return {};
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw Object.assign(new Error('The request could not be read.'), { status: 400 });
  }
}
/** Sends a file for the browser to keep under `name`. */
export function sendFile(res, name, data) {
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store', 'Content-Length': data.length });
  res.end(data);
}

/** File of the app -> { time, data }, packed once. */
const packedFiles = new Map();
async function packedFile(file) {
  const time = fs.statSync(file).mtimeMs;
  if (packedFiles.get(file)?.time !== time) packedFiles.set(file, { time, data: zlib.gzipSync(await fs.promises.readFile(file), { level: 9 }) });
  return packedFiles.get(file).data;
}

/** The page and what belongs to it. Every address that is no file is the page. */
export async function sendPage(res, pathname) {
  if (!fs.existsSync(DIST)) return sendJson(res, 404, { error: 'Web build not found. Run npm --prefix web run build.' });
  let file = path.join(DIST, decodeURIComponent(pathname));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    // A part of an older build is gone; the page in its place would only confuse the browser.
    if (pathname.startsWith('/assets/')) return sendJson(res, 404, { error: 'Not found' });
    file = path.join(DIST, 'index.html');
  }
  const ext = path.extname(file).toLowerCase();
  const head = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    // The names of these files change with what is in them.
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  if (res.packed && /^\.(js|css|html|svg)$/.test(ext)) {
    const data = await packedFile(file);
    res.writeHead(200, { ...head, 'Content-Encoding': 'gzip' });
    return void res.end(data);
  }
  res.writeHead(200, head);
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/** The script of the page as it is built now. A window that runs another one loads itself again. */
export function builtScript() {
  try {
    return fs.readFileSync(path.join(DIST, 'index.html'), 'utf8').match(/\/assets\/index-[^"]+\.js/)?.[0] ?? null;
  } catch {
    return null;
  }
}
