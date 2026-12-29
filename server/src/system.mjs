/** What this program asks of the computer it runs on. */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA } from './host.mjs';

const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const SERVER = path.join(import.meta.dirname, 'server.mjs');
const run = (file, args) =>
  new Promise((done, fail) => {
    execFile(file, args, { timeout: 15000, windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => (err ? fail(err) : done(out)));
  });

/* ---------------------------------------------------------------- starting and stopping */

/**
 * What starts the desktop app, if that is what runs this (desktop/main.mjs). It looks after this process then: it starts
 * it again when it ends with AGAIN, and this process ends with the app.
 */
export const APP = process.env.SOLIDSHAPE_APP || null;
export const AGAIN = 75;

/** Settings of this process that the next one needs too. */
const PASSED = ['PORT', 'HOST', 'SOLIDSHAPE_HISTORY_DIR', 'SOLIDSHAPE_PROJECTS_DIR', 'SOLIDSHAPE_DIST'];
const LOG = path.join(DATA, 'server.log');

/** Starts the program again once this process is gone. */
export function startAnew() {
  if ((fs.statSync(LOG, { throwIfNoEntry: false })?.size ?? 0) > 1 << 20) fs.rmSync(LOG, { force: true });
  const log = fs.openSync(LOG, 'a');
  spawn(process.execPath, [SERVER], { cwd: path.dirname(path.dirname(SERVER)), detached: true, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, SOLIDSHAPE_AGAIN: '1' } }).unref();
}

const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const NAME = `SolidShape${Number(process.env.PORT || 4040) === 4040 ? '' : ` ${process.env.PORT}`}`;
const SCRIPT = path.join(DATA, 'start.vbs');
const AGENT = path.join(os.homedir(), 'Library', 'LaunchAgents', 'app.solidshape.host.plist');
const ENTRY = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'solidshape.desktop');
/** What runs then. The app opens no window. */
const COMMAND = APP ? [APP, '--hidden'] : [process.execPath, SERVER];

/** Whether the program starts when somebody signs in to this computer; null where that cannot be set up. */
export async function startsItself() {
  if (WINDOWS) return run('reg', ['query', RUN, '/v', NAME]).then(() => true, () => false);
  if (MAC) return fs.existsSync(AGENT);
  // Without a desktop nothing reads it.
  return process.platform === 'linux' && (process.env.XDG_CURRENT_DESKTOP || fs.existsSync(ENTRY)) ? fs.existsSync(ENTRY) : null;
}
export async function startItself(on) {
  if (WINDOWS) {
    if (!on) return void (await run('reg', ['delete', RUN, '/v', NAME, '/f']).catch(() => {}));
    if (APP) return void (await run('reg', ['add', RUN, '/v', NAME, '/t', 'REG_SZ', '/d', `"${APP}" --hidden`, '/f']));
    const quoted = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const vars = PASSED.filter((k) => process.env[k]).map((k) => `shell.Environment("PROCESS")(${quoted(k)}) = ${quoted(process.env[k])}`);
    // Through a script, because a program of this kind would open a window. Windows reads it as UTF-16.
    const text = ['Set shell = CreateObject("WScript.Shell")', ...vars, `shell.CurrentDirectory = ${quoted(path.dirname(path.dirname(SERVER)))}`, `shell.Run ${quoted(`"${process.execPath}" "${SERVER}"`)}, 0, False`, ''].join('\r\n');
    fs.writeFileSync(SCRIPT, `\ufeff${text}`, 'utf16le');
    return void (await run('reg', ['add', RUN, '/v', NAME, '/t', 'REG_SZ', '/d', `wscript.exe "${SCRIPT}"`, '/f']));
  }
  if (process.platform === 'linux') {
    if (!on) return fs.rmSync(ENTRY, { force: true });
    const quoted = (s) => `"${String(s).replace(/(["`$\\])/g, '\\\\$1').replace(/%/g, '%%')}"`;
    const vars = APP ? [] : PASSED.filter((k) => process.env[k]).map((k) => quoted(`${k}=${process.env[k]}`));
    fs.mkdirSync(path.dirname(ENTRY), { recursive: true });
    return fs.writeFileSync(ENTRY, `[Desktop Entry]\nType=Application\nName=SolidShape\nExec=${[...(vars.length ? ['env', ...vars] : []), ...COMMAND.map(quoted)].join(' ')}\nTerminal=false\n`);
  }
  if (!MAC) throw new Error('This isn’t available on this system.');
  if (!on) return fs.rmSync(AGENT, { force: true });
  const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const env = (APP ? [] : PASSED.filter((k) => process.env[k])).map((k) => `<key>${k}</key><string>${xml(process.env[k])}</string>`);
  fs.mkdirSync(path.dirname(AGENT), { recursive: true });
  fs.writeFileSync(
    AGENT,
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>app.solidshape.host</string><key>ProgramArguments</key><array>${COMMAND.map((c) => `<string>${xml(c)}</string>`).join('')}</array><key>EnvironmentVariables</key><dict>${env.join('')}</dict><key>RunAtLoad</key><true/><key>StandardOutPath</key><string>${xml(LOG)}</string><key>StandardErrorPath</key><string>${xml(LOG)}</string></dict></plist>\n`
  );
}

/* ---------------------------------------------------------------- keeping awake */

let keeper = null;
/** Keeps the computer from going to sleep; the screen may turn off. A helper asks for it, and the wish ends with the helper. */
export function keepAwake(on) {
  if (on === Boolean(keeper)) return;
  if (!on) {
    keeper.kill();
    keeper = null;
    return;
  }
  if (WINDOWS) {
    const ask = `$t = Add-Type -PassThru -Name Power -Namespace SolidShape -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [void]$t::SetThreadExecutionState([uint32]"0x80000001"); [GC]::Collect(); [void][Console]::In.ReadLine()`;
    // It ends by itself when this process is gone, because its input is then closed.
    keeper = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', ask], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  } else if (MAC) keeper = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  else if (process.platform === 'linux') keeper = spawn('systemd-inhibit', ['--what=idle:sleep', '--who=SolidShape', '--why=A document is open', 'tail', `--pid=${process.pid}`, '-f', '/dev/null'], { stdio: 'ignore' });
  else return;
  const mine = keeper;
  mine.on('error', () => {});
  mine.on('exit', () => keeper === mine && (keeper = null));
}
export const isKeptAwake = () => Boolean(keeper);

/* ---------------------------------------------------------------- folders */

/** What a folder of this computer holds, to choose one; without a path the places to begin at. */
export async function folders(at) {
  if (!at) {
    const drives = WINDOWS ? (await Promise.all([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => fs.promises.access(`${c}:\\`).then(() => `${c}:\\`, () => null)))).filter(Boolean) : ['/'];
    const home = os.homedir();
    return { path: '', up: null, folders: [home, path.join(home, 'Documents'), ...drives].filter((d) => fs.existsSync(d)).map((d) => ({ name: d === home ? 'Home folder' : path.basename(d) || d, path: d })) };
  }
  const dir = path.resolve(at);
  const list = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => {
    throw Object.assign(new Error('This folder can’t be opened.'), { status: 400 });
  });
  const up = path.dirname(dir);
  return { path: dir, up: up === dir ? '' : up, folders: list.filter((e) => e.isDirectory() && !/^[.$]/.test(e.name) && e.name !== 'System Volume Information').map((e) => ({ name: e.name, path: path.join(dir, e.name) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) };
}
export async function makeFolder(at, name) {
  const dir = path.join(path.resolve(at), String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim());
  await fs.promises.mkdir(dir).catch((e) => {
    throw Object.assign(new Error(e.code === 'EEXIST' ? 'This folder already exists.' : 'The folder can’t be created here.'), { status: 400 });
  });
  return dir;
}

/* ---------------------------------------------------------------- how busy it is */

let last = null;
const times = () => os.cpus().reduce(([busy, all], { times: t }) => [busy + t.user + t.nice + t.sys + t.irq, all + t.user + t.nice + t.sys + t.irq + t.idle], [0, 0]);
/** Percent of the processor in use since this was asked before. */
export function load() {
  const now = times();
  const was = last ?? now;
  last = now;
  return now[1] > was[1] ? Math.round(((now[0] - was[0]) / (now[1] - was[1])) * 100) : null;
}
/** Bytes that processes use, by process id. */
export async function memoryOf(pids) {
  const used = new Map();
  try {
    if (WINDOWS) {
      const out = await run('tasklist', ['/FI', 'IMAGENAME eq solidcraft-cli.exe', '/FO', 'CSV', '/NH']);
      for (const [, pid, kb] of out.matchAll(/^"[^"]*","(\d+)","[^"]*","[^"]*","([^"]*)"/gm)) used.set(Number(pid), Number(kb.replace(/\D/g, '')) * 1024);
    } else if (pids.length) {
      const out = await run('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')]);
      for (const [, pid, kb] of out.matchAll(/(\d+)\s+(\d+)/g)) used.set(Number(pid), Number(kb) * 1024);
    }
  } catch {}
  return used;
}
