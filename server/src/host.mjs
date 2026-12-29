/** What this host is set up with, in `host.json` of the data folder. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inFull, readFile } from './files.mjs';
import { writeWhole } from './scfile.mjs';

/** What this computer is called. */
export const HOST_NAME = process.env.SOLIDSHAPE_NAME || os.hostname().replace(/\.local$/, '');

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file) => {
  try {
    return JSON.parse(readFile(file, 'utf8'));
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
const data = path.resolve(process.env.SOLIDSHAPE_HISTORY_DIR || (fs.existsSync(path.join(OLD, '.history')) ? path.join(OLD, '.history') : path.join(process.platform === 'win32' ? process.env.LOCALAPPDATA || os.homedir() : path.join(os.homedir(), '.local', 'share'), 'SolidShape')));
fs.mkdirSync(data, { recursive: true });
export const DATA = inFull(data);

const HOST_FILE = path.join(DATA, 'host.json');

/** `folder`: where new documents go; `folders`: all that can be reached. */
export const host = read(HOST_FILE);
if (process.env.SOLIDSHAPE_PROJECTS_DIR) Object.assign(host, { folder: path.resolve(process.env.SOLIDSHAPE_PROJECTS_DIR), folders: [path.resolve(process.env.SOLIDSHAPE_PROJECTS_DIR)] });
host.folder ??= path.join(documentsFolder(), 'SolidShape');
host.folders ??= [host.folder, ...(fs.existsSync(OLD) ? [OLD] : [])];
fs.mkdirSync(host.folder, { recursive: true });
/** Documents open at once, minutes one stays open unused, whether the computer stays awake for how many minutes without a change (0: as long as a document is open), and the backups. */
host.limit ??= 8;
host.idle ??= 30;
host.awake = { on: true, minutes: 30, ...host.awake };
host.backup = { folder: null, keep: 14, ...host.backup };

export const saveHost = () => writeWhole(HOST_FILE, JSON.stringify(host, null, 2));
if (!fs.existsSync(HOST_FILE)) await saveHost();

/** Keys and materials from before there were accounts; the first account takes them over. */
export const oldPrefs = () => read(path.join(DATA, 'settings.json'));
