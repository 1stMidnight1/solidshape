/**
 * Gets this computer ready to run SolidShape, or updates it: node setup.mjs
 *
 * --start         starts it in the background, in place of one that runs already
 * --into <folder> puts the program there first; install.ps1 and install.sh use it
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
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
const WINDOWS = process.platform === 'win32';
const { ENGINE, findEngine, getEngine } = await import(pathToFileURL(path.join(ROOT, 'server/src/engine.mjs')));
if (!findEngine()) {
  console.log(`Downloading SolidCraft ${ENGINE} (about 180 MB)…`);
  await getEngine();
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
