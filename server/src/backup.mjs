/**
 * Copies of all documents and of what the app knows about them, one folder for each day.
 *
 * `<folder>/SolidShape backup 2026-12-28 21-30/Documents/<number>/<name>.sc` and `…/Data/`. What did not change since the
 * backup before is linked to it rather than copied, so a backup takes only the room of what is new.
 */
import fs from 'node:fs';
import path from 'node:path';
import { nameOf, studiosFolder } from './files.mjs';

const NAME = /^SolidShape backup \d{4}-\d\d-\d\d \d\d-\d\d$/;
const LIST = 'backup.json';
/** Made anew when it is missing, or of use for a moment only. */
const LEFT_OUT = /^(warm|links|start\.vbs|server\.log|import-.*|.*\.part)$/;

export function backups(folder) {
  let names = [];
  try {
    names = fs.readdirSync(folder).filter((n) => NAME.test(n));
  } catch {}
  return names
    .sort()
    .reverse()
    .flatMap((name) => {
      try {
        const { t, bytes, docs } = JSON.parse(fs.readFileSync(path.join(folder, name, LIST), 'utf8'));
        return [{ name, t, bytes, docs }];
      } catch {
        // One that was not finished.
        return [];
      }
    });
}

/** Writes a backup and takes away those beyond `keep`. `docs`: { id, name, owner, path } of what is to be in it. */
export async function backUp({ folder, keep, docs, data }) {
  const [before] = backups(folder);
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const name = `SolidShape backup ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}-${two(now.getMinutes())}`;
  const to = path.join(folder, name);
  if (fs.existsSync(path.join(to, LIST))) return before;
  fs.rmSync(to, { recursive: true, force: true });
  let bytes = 0;
  const copy = async (from, rel) => {
    const stat = await fs.promises.stat(from).catch(() => null);
    if (!stat) return;
    const target = path.join(to, rel);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    bytes += stat.size;
    const old = before && path.join(folder, before.name, rel);
    const was = old && (await fs.promises.stat(old).catch(() => null));
    if (was && was.size === stat.size && Math.abs(was.mtimeMs - stat.mtimeMs) < 2 && (await fs.promises.link(old, target).then(() => true, () => false))) return;
    await fs.promises.copyFile(from, target);
    await fs.promises.utimes(target, stat.atime, stat.mtime);
  };
  const walk = async (dir, rel, skip) => {
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (skip?.test(e.name)) continue;
      if (e.isDirectory()) await walk(path.join(dir, e.name), path.join(rel, e.name));
      else if (e.isFile()) await copy(path.join(dir, e.name), path.join(rel, e.name));
    }
  };
  try {
    const list = [];
    for (const d of docs) {
      const rel = path.join('Documents', d.id, path.basename(d.path));
      if (!fs.existsSync(d.path)) continue;
      await copy(d.path, rel);
      await walk(studiosFolder(d.path), path.join('Documents', d.id, path.basename(studiosFolder(d.path))));
      list.push({ id: d.id, name: d.name, owner: d.owner, file: rel });
    }
    await walk(data, 'Data', LEFT_OUT);
    // Written last: a backup without it is not complete.
    await fs.promises.writeFile(path.join(to, LIST), JSON.stringify({ t: now.getTime(), bytes, docs: list.length, list }));
  } catch (e) {
    fs.rmSync(to, { recursive: true, force: true });
    throw new Error(e.code === 'ENOSPC' ? 'The backup folder is full.' : `The backup couldn’t be written: ${e.message}`);
  }
  for (const b of backups(folder).slice(keep)) fs.rmSync(path.join(folder, b.name), { recursive: true, force: true });
  return backups(folder)[0];
}

/** The documents of somebody in a backup. */
export function inBackup(folder, name, owner) {
  if (!NAME.test(name)) throw Object.assign(new Error('This backup no longer exists.'), { status: 404 });
  const { list } = JSON.parse(fs.readFileSync(path.join(folder, name, LIST), 'utf8'));
  return list.filter((d) => d.owner === owner).map((d) => ({ id: d.id, name: d.name ?? nameOf(d.file), file: path.join(folder, name, d.file) }));
}
