/** What this host is set up with, in `host.json` and `settings.json` of the data folder. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeWhole } from './scfile.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
};

/** Where people keep their documents on this computer. */
function documentsFolder() {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'], { encoding: 'utf8', windowsHide: true });
      const at = /REG_\w+\s+(.+)/.exec(out)?.[1].trim().replace(/%(\w+)%/g, (_, v) => process.env[v] ?? '');
      if (at) return at;
    } catch {}
  }
  return path.join(os.homedir(), 'Documents');
}

/** The first version kept everything next to the program. */
const OLD = path.join(ROOT, 'projects');
export const DATA = path.resolve(process.env.SOLIDSHAPE_HISTORY_DIR || (fs.existsSync(path.join(OLD, '.history')) ? path.join(OLD, '.history') : path.join(process.platform === 'win32' ? process.env.LOCALAPPDATA || os.homedir() : path.join(os.homedir(), '.local', 'share'), 'SolidShape')));
fs.mkdirSync(DATA, { recursive: true });

const HOST_FILE = path.join(DATA, 'host.json');
const PREFS_FILE = path.join(DATA, 'settings.json');

/** `folder`: where new documents go; `folders`: all that can be reached. */
export const host = read(HOST_FILE);
if (process.env.SOLIDSHAPE_PROJECTS_DIR) Object.assign(host, { folder: path.resolve(process.env.SOLIDSHAPE_PROJECTS_DIR), folders: [path.resolve(process.env.SOLIDSHAPE_PROJECTS_DIR)] });
host.folder ??= path.join(documentsFolder(), 'SolidShape');
host.folders ??= [host.folder, ...(fs.existsSync(OLD) ? [OLD] : [])];
fs.mkdirSync(host.folder, { recursive: true });

export const saveHost = () => writeWhole(HOST_FILE, JSON.stringify(host, null, 2));
if (!fs.existsSync(HOST_FILE)) await saveHost();

export const prefs = { keys: {}, /** The user's own materials, { name, density }. */ materials: [], ...read(PREFS_FILE) };
export function changePrefs(change) {
  if (Array.isArray(change.materials)) prefs.materials = change.materials.filter((m) => m?.name?.trim() && m.density > 0 && m.density <= 1000).map((m) => ({ name: String(m.name).trim().slice(0, 80), density: Number(m.density) }));
  if (change.keys && typeof change.keys === 'object') prefs.keys = Object.fromEntries(Object.entries(change.keys).filter(([, k]) => Array.isArray(k)).map(([id, k]) => [id, k.map(String).slice(0, 6)]));
  return writeWhole(PREFS_FILE, JSON.stringify(prefs));
}
