/**
 * Gets this computer ready to run SolidShape, or updates it: node setup.mjs
 *
 * --start         starts it in the background, in place of one that runs already
 * --into <folder> puts the program there first; install.ps1 and install.sh use it
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: ask } = parseArgs({ options: { start: { type: 'boolean' }, into: { type: 'string' } } });
const ROOT = ask.into ? path.resolve(ask.into) : import.meta.dirname;
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`SolidShape needs Node.js 22 or newer. This is ${process.versions.node}. Get it at https://nodejs.org`);
  process.exit(1);
}
if (ROOT !== import.meta.dirname) {
  const there = fs.existsSync(ROOT) ? fs.readdirSync(ROOT).filter((f) => f !== 'bin') : [];
  if (there.length && !there.includes('setup.mjs')) {
    console.error(`${ROOT} holds other files. Set SOLIDSHAPE_HOME to another folder.`);
    process.exit(1);
  }
  // What this version no longer has goes; packages, downloads and documents stay.
  for (const part of ['server', 'web']) for (const f of there.includes(part) ? fs.readdirSync(path.join(ROOT, part)) : []) if (!/^(node_modules|dist)/.test(f)) fs.rmSync(path.join(ROOT, part, f), { recursive: true });
  fs.cpSync(import.meta.dirname, ROOT, { recursive: true });
}
// Read rather than imported: the program's own packages may not be there yet.
const ENGINE = /ENGINE = '([\d.]+)'/.exec(fs.readFileSync(path.join(ROOT, 'server/src/solidcraft-bridge.mjs'), 'utf8'))[1];
const WINDOWS = process.platform === 'win32';
const [os, ext] = { win32: ['windows', 'zip'], darwin: ['macos', 'zip'], linux: ['linux', 'tar.gz'], freebsd: ['freebsd', 'tar.gz'] }[process.platform] ?? [];
const arch = { x64: WINDOWS ? 'x64' : 'x86_64', arm64: WINDOWS ? 'arm64' : 'aarch64' }[process.arch];
if (!os || !arch) {
  console.error('SolidCraft doesn’t run on this system.');
  process.exit(1);
}

const name = `solidcraft-cli-${ENGINE}-${os}-${arch}`;
const bin = path.join(ROOT, 'bin');
if (!fs.existsSync(path.join(bin, name, WINDOWS ? 'solidcraft-cli.exe' : 'solidcraft-cli'))) {
  const from = `https://github.com/tangency-labs/solidcraft/releases/download/v${ENGINE}`;
  const get = async (file) => {
    const res = await fetch(`${from}/${file}`);
    if (!res.ok) throw new Error(`${file} could not be downloaded (${res.status}).`);
    return res;
  };
  console.log(`Downloading SolidCraft ${ENGINE} (about 180 MB)…`);
  fs.mkdirSync(bin, { recursive: true });
  const pack = path.join(bin, `${name}.${ext}`);
  const sum = crypto.createHash('sha256');
  const sums = await (await get('SHA256SUMS.txt')).text();
  await pipeline(
    Readable.fromWeb((await get(`${name}.${ext}`)).body),
    async function* (chunks) {
      for await (const c of chunks) {
        sum.update(c);
        yield c;
      }
    },
    fs.createWriteStream(pack)
  );
  if (!sums.includes(`${sum.digest('hex')}  ${name}.${ext}`)) {
    fs.rmSync(pack);
    throw new Error('The download is damaged. Run setup again.');
  }
  // Some archives hold a folder of this name, others just its files.
  const into = path.join(bin, `${name}.new`);
  fs.rmSync(into, { recursive: true, force: true });
  fs.mkdirSync(into);
  execFileSync(WINDOWS ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', pack, '-C', into], { stdio: 'inherit' });
  const inner = path.join(into, name);
  fs.renameSync(fs.existsSync(inner) ? inner : into, path.join(bin, name));
  fs.rmSync(into, { recursive: true, force: true });
  fs.rmSync(pack);
}
// The npm that came with this Node.js goes first.
const PATH = [path.dirname(process.execPath), process.env.PATH ?? process.env.Path].join(path.delimiter);
const npm = (...args) => execFileSync(`npm ${args.join(' ')}`, { cwd: ROOT, stdio: 'inherit', shell: true, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path')), PATH } });
const first = !fs.existsSync(path.join(ROOT, 'web/dist/index.html'));
console.log('Installing…');
npm('--prefix', 'server', 'install', '--no-fund', '--no-audit');
npm('--prefix', 'web', 'install', '--no-fund', '--no-audit');
console.log('Building…');
npm('--silent', '--prefix', 'web', 'run', 'build', '--', '--logLevel', 'error');
if (!ask.start) {
  console.log('\nSolidShape is ready. Start it with: node setup.mjs --start');
  process.exit(0);
}

const PAGE = `http://localhost:${process.env.PORT || 4040}`;
const HERE = PAGE.replace('localhost', '127.0.0.1');
const answers = () => fetch(`${HERE}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
const until = async (want, seconds) => {
  for (let i = 0; i < seconds * 4; i++) {
    if ((await answers()) === want) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
};
if (await answers()) {
  // It writes every open document before it stops.
  await fetch(`${HERE}/api/host/stop`, { method: 'POST', headers: { 'x-solidshape': '1' } }).catch(() => {});
  if (!(await until(false, 60))) {
    console.error('SolidShape is still running and could not be stopped. Restart it in Host settings, General.');
    process.exit(1);
  }
}
const { startAnew, startItself } = await import(pathToFileURL(path.join(ROOT, 'server/src/system.mjs')));
startAnew();
if (!(await until(true, 60))) {
  console.error('SolidShape did not start.');
  process.exit(1);
}
// Later it is up to the switch in the host settings.
if (first) await startItself(true).catch(() => console.log('To start SolidShape with this computer, add "node setup.mjs --start" to what runs when you sign in.'));
console.log(`\nSolidShape is running: ${PAGE}`);
if (first && !process.env.CI) {
  const [open, ...args] = WINDOWS ? ['rundll32', 'url.dll,FileProtocolHandler', PAGE] : [process.platform === 'darwin' ? 'open' : 'xdg-open', PAGE];
  spawn(open, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
process.exit(0);
