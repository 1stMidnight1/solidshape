/**
 * The desktop app: a window for the page, and the server in the background (../server). A SolidShape that runs on
 * this computer already is used as it is; otherwise the app starts its own, which ends with it.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, Tray, app, dialog, nativeImage, nativeTheme, shell } from 'electron';

const [WINDOWS, MAC] = [process.platform === 'win32', process.platform === 'darwin'];
const HOME = app.isPackaged ? path.join(process.resourcesPath, 'solidshape') : path.resolve(import.meta.dirname, '..');
/** The same folder as in server/src/host.mjs. */
const DATA = process.env.SOLIDSHAPE_HISTORY_DIR || path.join(WINDOWS ? process.env.LOCALAPPDATA || os.homedir() : path.join(os.homedir(), '.local', 'share'), 'SolidShape');
const BIN = path.join(DATA, 'bin');
const LOG = path.join(DATA, 'server.log');
/** The server ends with this to be started again, see server/src/system.mjs. */
const AGAIN = 75;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let port = Number(process.env.PORT || 4040);
/** The app's own server. */
let server = null;
let quitting = false;
/** Whether it goes on without a window: when it starts with the computer. */
let stays = false;
let tray = null;

const page = () => `http://localhost:${port}`;
const isOurs = (url) => URL.canParse(url) && new URL(url).origin === page();
const health = () => fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).then((r) => r.ok === true && 'engineConnected' in r, () => false);
const isFree = (n) => new Promise((done) => { const s = net.createServer().once('error', () => done(false)).listen(n, '127.0.0.1', () => s.close(() => done(true))); });

/* ---------------------------------------------------------------- the server */

function run(again = false) {
  fs.mkdirSync(DATA, { recursive: true });
  if ((fs.statSync(LOG, { throwIfNoEntry: false })?.size ?? 0) > 1 << 20) fs.rmSync(LOG, { force: true });
  const log = fs.openSync(LOG, 'a');
  // Electron is a Node.js too.
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(port), SOLIDSHAPE_APP: process.execPath, ...(app.isPackaged ? { SOLIDSHAPE_BIN: BIN } : {}), ...(again ? { SOLIDSHAPE_AGAIN: '1' } : {}) };
  server = spawn(process.execPath, [path.join(HOME, 'server/src/server.mjs')], { cwd: path.join(HOME, 'server'), env, stdio: ['ignore', log, log, 'ipc'], windowsHide: true });
  fs.closeSync(log);
  const mine = server;
  server.on('message', (m) => {
    if ('autostart' in m) stays = m.autostart === true;
    showTray();
  });
  server.on('exit', (code) => {
    if (server !== mine) return;
    server = null;
    if (quitting) return;
    if (code === AGAIN) return void run(true);
    // Stopped in the host settings.
    if (code === 0) return app.quit();
    dialog.showErrorBox('SolidShape stopped', `Your documents are saved. Details are in ${LOG}.`);
    app.quit();
  });
}
/** Writes every open document and ends the server. */
async function end() {
  const mine = server;
  if (!mine) return;
  const gone = new Promise((r) => mine.once('exit', r));
  if (mine.connected) mine.disconnect();
  await Promise.race([gone, wait(60000)]);
  mine.kill('SIGKILL');
}

/** Gets everything ready; `told` hears what is going on. Gives the address of the page. */
async function start(told) {
  if (!(await health())) {
    for (const first = port; !(await isFree(port)); ) if (++port > first + 20) throw new Error(`Port ${first} is in use by another program.`);
    const { findEngine, getEngine } = await import(pathToFileURL(path.join(HOME, 'server/src/engine.mjs')));
    const bin = app.isPackaged ? BIN : undefined;
    if (!findEngine(bin)) {
      told('Downloading the CAD engine…', 0);
      await getEngine(bin, { only: app.isPackaged, told: (part) => told(part < 1 ? 'Downloading the CAD engine…' : 'Installing the CAD engine…', part) });
    }
    told('Starting…');
    run();
    for (let i = 0; !(await health()); i++) {
      if (!server || i > 300) throw new Error(`SolidShape did not start. Details are in ${LOG}.`);
      await wait(200);
    }
  }
  return page();
}

/* ---------------------------------------------------------------- windows */

const PLACE = path.join(app.getPath('userData'), 'window.json');
const lastPlace = () => {
  try {
    return JSON.parse(fs.readFileSync(PLACE, 'utf8'));
  } catch {
    return {};
  }
};

function open(url = null) {
  const { width = 1440, height = 900, full = true } = lastPlace();
  const w = new BrowserWindow({ width, height, minWidth: 800, minHeight: 560, show: false, backgroundColor: '#1c1c1c', title: 'SolidShape', autoHideMenuBar: true, ...(MAC || WINDOWS ? {} : { icon: path.join(import.meta.dirname, 'tray.png') }), webPreferences: { sandbox: true, contextIsolation: true, spellcheck: false } });
  // Both show it. Waiting until there is something to see is no use: the first page may be gone before it was drawn.
  if (full) w.maximize();
  else w.show();
  w.on('close', () => {
    const b = w.getNormalBounds();
    try {
      fs.writeFileSync(PLACE, JSON.stringify({ width: b.width, height: b.height, full: w.isMaximized() }));
    } catch {}
  });
  const { webContents: page } = w;
  // Documents get windows of their own, everything else belongs in the browser.
  page.setWindowOpenHandler(({ url: to }) => {
    if (isOurs(to)) open(to);
    else if (/^https?:/.test(to)) void shell.openExternal(to);
    return { action: 'deny' };
  });
  page.on('will-navigate', (e, to) => {
    if (isOurs(to) || page.getURL().startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:/.test(to)) void shell.openExternal(to);
  });
  // The frame of the window goes with the theme.
  page.on('did-change-theme-color', (_, color) => {
    if (!/^#\w{6}$/.test(color ?? '')) return;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    nativeTheme.themeSource = 0.3 * r + 0.59 * g + 0.11 * b < 128 ? 'dark' : 'light';
  });
  page.on('before-input-event', (e, k) => {
    if (k.type === 'keyDown' && k.key === 'F5') page.reload();
  });
  page.on('render-process-gone', (_, { reason }) => reason !== 'clean-exit' && !quitting && page.reload());
  w.on('app-command', (_, what) => {
    if (what === 'browser-backward' && page.navigationHistory.canGoBack()) page.navigationHistory.goBack();
    if (what === 'browser-forward' && page.navigationHistory.canGoForward()) page.navigationHistory.goForward();
  });
  if (url) void w.loadURL(url);
  return w;
}
/** A window to work in: the last one, or a new one. */
function show() {
  const w = BrowserWindow.getAllWindows().at(-1);
  if (!w) return void (ready ? open(ready) : begin());
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

let ready = null;
let beginning = null;
/** Starts the server, with a window that tells how it goes unless `hidden`. */
function begin(hidden = false) {
  beginning ??= (async () => {
    let w = null;
    const tell = (text, part) => w && !w.isDestroyed() && void w.webContents.executeJavaScript(`tell(${JSON.stringify(text)}, ${JSON.stringify(part ?? null)})`).catch(() => {});
    if (!hidden) await (w = open()).loadFile(path.join(import.meta.dirname, 'start.html'));
    let last = 0;
    try {
      ready = await start((text, part) => {
        // Not for every bit of a download.
        if (part && part < 1 && part - last < 0.005) return;
        last = part ?? 0;
        tell(text, part);
      });
      if (w && !w.isDestroyed()) await w.loadURL(ready).catch(() => {});
    } catch (e) {
      if (hidden) return app.quit();
      const offline = /fetch failed|ENOTFOUND|ECONN|terminated/.test(`${e.message} ${e.cause?.code}`);
      const { response } = await dialog.showMessageBox({ type: 'error', message: offline ? 'The CAD engine could not be downloaded.' : 'SolidShape could not start.', detail: offline ? 'Check your internet connection and try again. It is only needed the first time.' : e.message, buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1 });
      if (response) return app.quit();
      w?.destroy();
      setTimeout(() => begin());
    }
  })().finally(() => (beginning = null));
  return beginning;
}

/** Without a window there has to be a way back to it, and out. */
function showTray() {
  if (MAC || !stays) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(import.meta.dirname, 'tray.png')).resize({ width: WINDOWS ? 16 : 22 }));
  tray.setToolTip('SolidShape');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open SolidShape', click: show }, { type: 'separator' }, { label: 'Quit SolidShape', click: () => app.quit() }]));
  tray.on('click', show);
}

/* ---------------------------------------------------------------- the app */

// Without a graphics card, as in many virtual machines, the 3D view is drawn by the processor. Browsers no longer do
// that for pages of strangers; here there are none.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
// Laptops with two graphics chips give a program the slow one unless it asks.
app.commandLine.appendSwitch('force_high_performance_gpu');

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_, args) => !args.includes('--hidden') && show());
  app.on('activate', show);
  app.on('window-all-closed', () => {
    if (!MAC && !stays) app.quit();
  });
  app.on('will-quit', (e) => {
    if (quitting || !server) return;
    e.preventDefault();
    quitting = true;
    void end().finally(() => app.quit());
  });
  process.on('SIGTERM', () => app.quit());
  // Not awaited: it only gets ready once this file is through.
  void app.whenReady().then(() => {
    // Elsewhere the page has its own keys for everything; a Mac needs the menu to copy and paste.
    Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'File', submenu: [{ label: 'New Window', click: () => (ready ? open(ready) : show()) }, { role: 'close' }] }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' }]) : null);
    void begin(process.argv.includes('--hidden'));
  });
}
