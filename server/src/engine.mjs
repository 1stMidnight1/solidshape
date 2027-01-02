/** The SolidCraft engine: which one, where it is, and getting it. Needs nothing but Node.js, because `setup.mjs` runs before anything is installed. */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** The engine every host runs. Shapes one version saved are worked out again by another. */
export const ENGINE = '0.76.0';
const WINDOWS = process.platform === 'win32';
const ARCH = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
/** As the engine writes it into files with solved shapes, for `solvedBy`. */
export const SOLVER = `${ENGINE} ${ARCH}-${{ win32: 'windows', darwin: 'macos' }[process.platform] ?? process.platform}`;

const SYSTEM = { win32: `windows-${process.arch}`, darwin: `macos-${ARCH}` }[process.platform] ?? `${process.platform}-${ARCH}`;
const NAME = `solidcraft-cli-${ENGINE}-${SYSTEM}`;
const PROGRAM = `solidcraft-cli${WINDOWS ? '.exe' : ''}`;
/** Where engines are: next to the program, or where the app keeps them. */
const BIN = path.resolve(process.env.SOLIDSHAPE_BIN || path.join(import.meta.dirname, '../../bin'));

/** One built from `engine/` is taken before the released one. */
export const findEngine = (bin = BIN) => [process.env.SOLIDCRAFT_CLI, path.join(bin, `${NAME}+solidshape2`, PROGRAM), path.join(bin, `${NAME}+solidshape`, PROGRAM), path.join(bin, NAME, PROGRAM), path.join(bin, PROGRAM)].filter(Boolean).find((f) => fs.existsSync(f)) ?? null;

/** One built from `engine/` runs here. It works out shapes anew that the released one saved. */
export const ownEngine = () => /\+solidshape2?[\\/]/.test(findEngine() ?? '');
/** It builds only what is new when it opens another state of a design it had open before. */
export const reuses = () => /\+solidshape2[\\/]/.test(findEngine() ?? '');

/** Downloads the engine into `bin`. `told` hears how far it is, from 0 to 1. With `only` earlier versions there go. */
export async function getEngine(bin = BIN, { told = () => {}, only = false } = {}) {
  if (!['win32', 'darwin', 'linux', 'freebsd'].includes(process.platform) || !ARCH) throw new Error('SolidCraft doesn’t run on this system.');
  const file = `${NAME}.${WINDOWS || process.platform === 'darwin' ? 'zip' : 'tar.gz'}`;
  const get = async (name) => {
    const res = await fetch(`https://github.com/tangency-labs/solidcraft/releases/download/v${ENGINE}/${name}`);
    if (!res.ok) throw new Error(`${name} could not be downloaded (${res.status}).`);
    return res;
  };
  fs.mkdirSync(bin, { recursive: true });
  const pack = path.join(bin, file);
  const into = path.join(bin, `${NAME}.new`);
  try {
    const sums = await (await get('SHA256SUMS.txt')).text();
    const res = await get(file);
    const all = Number(res.headers.get('content-length'));
    const sum = crypto.createHash('sha256');
    let have = 0;
    await pipeline(
      Readable.fromWeb(res.body),
      async function* (chunks) {
        for await (const c of chunks) {
          sum.update(c);
          if (all) told((have += c.length) / all);
          yield c;
        }
      },
      fs.createWriteStream(pack)
    );
    if (!sums.includes(`${sum.digest('hex')}  ${file}`)) throw new Error('The download is damaged.');
    fs.rmSync(into, { recursive: true, force: true });
    fs.mkdirSync(into);
    await new Promise((done, no) => execFile(WINDOWS ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', pack, '-C', into], { windowsHide: true }, (e) => (e ? no(e) : done())));
    // Some archives hold a folder of this name, others just its files.
    const inner = path.join(into, NAME);
    fs.renameSync(fs.existsSync(inner) ? inner : into, path.join(bin, NAME));
  } finally {
    for (const f of [pack, into]) fs.rmSync(f, { recursive: true, force: true });
  }
  if (only) for (const f of fs.readdirSync(bin)) if (/^solidcraft-cli-\d/.test(f) && !f.startsWith(NAME)) fs.rmSync(path.join(bin, f), { recursive: true, force: true });
}
