/** Gets this computer ready to run SolidShape, or updates it: node setup.mjs */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = import.meta.dirname;
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`SolidShape needs Node.js 22 or newer. This is ${process.versions.node}. Get it at https://nodejs.org`);
  process.exit(1);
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
const npm = (...args) => execFileSync(`npm ${args.join(' ')}`, { cwd: ROOT, stdio: 'inherit', shell: true });
console.log('Installing…');
npm('--prefix', 'server', 'install', '--no-fund', '--no-audit');
npm('--prefix', 'web', 'install', '--no-fund', '--no-audit');
npm('--prefix', 'web', 'run', 'build');
console.log('\nSolidShape is ready. Start it with: npm --prefix server start');
