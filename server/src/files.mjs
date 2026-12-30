/** Documents as files: `<name>.sc`, with the other tabs in a folder `<name> studios` beside it. */
import fs from 'node:fs';
import path from 'node:path';

/** Windows can name a folder in short, `RUNNER~1`, and does so for temporary files of people with long names. The engine refuses such paths. */
export const inFull = (dir) => (/~\d/.test(dir) && fs.existsSync(dir) ? fs.realpathSync.native(dir) : dir);

const LOCKED = /^(EBUSY|EPERM|EACCES)$/;
/** On Windows a virus scanner or a backup can hold a file for a moment, which must not look like an empty one. */
function patiently(job) {
  for (let tries = 1; ; tries++) {
    try {
      return job();
    } catch (e) {
      if (tries > 20 || !LOCKED.test(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * tries);
    }
  }
}

export const readFile = (file, encoding) => patiently(() => fs.readFileSync(file, encoding));
export const copyFile = (from, to) => patiently(() => fs.copyFileSync(from, to));

/** Names of files that hold a design; anything else is part of the name: "Bracket v1.2". */
export const DESIGN = /\.(sc|scprt|solidcraft)$/i;
/** Files that hold shapes without how they were made. */
export const SHAPES = /\.(step|stp|stl|3mf|obj)$/i;

export const fileName = (name) => String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 120) || 'Untitled document';
export const nameOf = (file) => path.basename(file, DESIGN.test(file) ? path.extname(file) : '');

/** Folder next to a document that holds its other tabs. */
export const studiosFolder = (file) => path.join(path.dirname(file), `${path.basename(file, path.extname(file))} studios`);

/** A file for a new document, next to one of the same name if need be. */
export function unusedFile(dir, name) {
  const base = fileName(name);
  const free = (f) => !fs.existsSync(f) && !fs.existsSync(studiosFolder(f));
  let file = path.join(dir, `${base}.sc`);
  for (let i = 2; !free(file); i++) file = path.join(dir, `${base} (${i}).sc`);
  return file;
}

/** The document is called what its file is called, so a new name moves the file. */
export function renameFiles(from, name) {
  const to = path.join(path.dirname(from), `${fileName(name)}${path.extname(from)}`);
  if (to === from) return to;
  const same = to.toLowerCase() === from.toLowerCase();
  if (!same && (fs.existsSync(to) || fs.existsSync(studiosFolder(to)))) throw new Error(`There is already a document called “${nameOf(to)}” in this folder.`);
  if (fs.existsSync(from)) fs.renameSync(from, to);
  if (fs.existsSync(studiosFolder(from))) fs.renameSync(studiosFolder(from), studiosFolder(to));
  return to;
}

export function copyFiles(from, to) {
  copyFile(from, to);
  if (fs.existsSync(studiosFolder(from))) patiently(() => fs.cpSync(studiosFolder(from), studiosFolder(to), { recursive: true }));
}

export function deleteFiles(file) {
  fs.rmSync(file, { force: true });
  fs.rmSync(studiosFolder(file), { recursive: true, force: true });
}

/** Tells whether any file of the document was written since. */
export function stampOf(file) {
  const time = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? null;
  const main = time(file);
  if (main == null) return null;
  let others = [];
  try {
    others = fs.readdirSync(studiosFolder(file)).filter((f) => DESIGN.test(f)).sort().map((f) => `${f}:${time(path.join(studiosFolder(file), f))}`);
  } catch {}
  return [main, ...others].join('|');
}

export const within = (file, dirs) => {
  const at = path.resolve(file).toLowerCase();
  return dirs.some((d) => {
    const dir = path.resolve(d).toLowerCase();
    return at === dir || at.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
  });
};
