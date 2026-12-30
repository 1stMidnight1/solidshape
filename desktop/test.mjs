/**
 * Uses the installed app like somebody new to it, with the mouse and the keyboard: `node test.mjs <program> [folder for pictures]`.
 * It works in the folders that the app uses anyway, so on a computer with documents of its own set SOLIDSHAPE_HISTORY_DIR,
 * SOLIDSHAPE_PROJECTS_DIR and PORT first, and SOLIDSHAPE_PROFILE for the app's own folder.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [WINDOWS, MAC] = [process.platform === 'win32', process.platform === 'darwin'];
const [program, pictures = 'pictures'] = process.argv.slice(2);
const DATA = process.env.SOLIDSHAPE_HISTORY_DIR || path.join(WINDOWS ? process.env.LOCALAPPDATA : path.join(os.homedir(), '.local', 'share'), 'SolidShape');
const PORT = Number(process.env.PORT || 4040);
/** Another one at every start, since Windows may hold the last one for a while. */
let talk = 9555;
/** GitHub's Intel Macs cannot show anything in 3D. There the part is made without the mouse. */
const VIEW = !process.env.WITHOUT_VIEW;
fs.mkdirSync(pictures, { recursive: true });

/** How many times longer than usual things may take. */
const PATIENCE = Number(process.env.PATIENCE || 1);
const wait = (ms) => new Promise((r) => setTimeout(r, ms < 400 ? ms : ms * PATIENCE));
const until = async (what, ask, seconds = 60) => {
  for (const t0 = Date.now(); Date.now() - t0 < seconds * 1000 * PATIENCE; await wait(100)) {
    const v = await Promise.resolve(ask()).catch(() => null);
    if (v) return v;
  }
  throw new Error(`Waited in vain for ${what}.`);
};
const t0 = Date.now();
const say = (what) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${what}`);
const json = (url) => fetch(url, { signal: AbortSignal.timeout(3000) }).then((r) => r.json());
const answers = () => json(`http://127.0.0.1:${PORT}/api/health`).then((r) => r.ok, () => false);

/* ---------------------------------------------------------------- the app */

const ARGS = process.env.SOLIDSHAPE_PROFILE ? [`--user-data-dir=${process.env.SOLIDSHAPE_PROFILE}`] : [];
let app = null;
const launch = (...more) => {
  const child = spawn(program, [...ARGS, ...more], { stdio: ['ignore', 'inherit', 'inherit'] });
  child.gone = new Promise((r) => child.once('exit', r));
  return child;
};
// A window behind others does nothing, not even for a test.
const start = (...more) => (app = launch(`--remote-debugging-port=${++talk}`, '--disable-features=CalculateNativeWinOcclusion', ...more));
/** Closes the window with its cross; on a Mac, where that leaves the app running, it quits the app. */
const shut = (w) => {
  w.close();
  if (WINDOWS) execFileSync('powershell', ['-NoProfile', '-Command', `if (-not (Get-Process -Id ${app.pid}).CloseMainWindow()) { exit 1 }`]);
  else if (MAC) app.kill('SIGTERM');
  else execFileSync('wmctrl', ['-c', 'SolidShape']);
};
const pages = () => json(`http://127.0.0.1:${talk}/json`).then((l) => l.filter((t) => t.type === 'page'), () => []);
/** The engines of this app that run. */
const engines = () => {
  const list = WINDOWS
    ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Process solidcraft-cli -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }; exit 0'], { encoding: 'utf8' })
    : execFileSync('ps', ['-axww', '-o', 'args='], { encoding: 'utf8' });
  return list.split('\n').filter((l) => l.includes(path.join(DATA, 'bin')) && l.includes('solidcraft-cli'));
};
const isOver = async () => {
  assert.equal(await Promise.race([app.gone, wait(90000).then(() => 'still running')]), 0);
  assert.equal(await answers(), false);
  await until('the engines to end', () => !engines().length, 15);
};

/** What starts it with the computer. */
const entry = () => {
  const file = MAC ? 'Library/LaunchAgents/app.solidshape.host.plist' : '.config/autostart/solidshape.desktop';
  if (!WINDOWS) return fs.existsSync(path.join(os.homedir(), file)) ? fs.readFileSync(path.join(os.homedir(), file), 'utf8') : '';
  const all = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], { encoding: 'utf8' });
  return all.split('\r\n').filter((l) => l.trim().startsWith(`SolidShape${PORT === 4040 ? '' : ` ${PORT}`}  `)).join('');
};

/** A window of the app, used through its own mouse and keyboard. */
async function look(which = () => true) {
  const page = await until('a window', async () => (await pages()).find(which));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, no) => ((ws.onopen = done), (ws.onerror = no)));
  let n = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting.get(m.id)?.(m);
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  };
  const ask = (method, params = {}, seconds = 120) =>
    new Promise((done, no) => {
      const id = ++n;
      const late = setTimeout(() => no(new Error(`No answer to ${method}.`)), seconds * 1000 * PATIENCE);
      waiting.set(id, (m) => (clearTimeout(late), waiting.delete(id), m.error ? no(new Error(m.error.message)) : done(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  await ask('Runtime.enable');
  const run = async (code) => {
    const r = await ask('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const mouse = (type, x, y, more = {}) => ask('Input.dispatchMouseEvent', { type, x, y, ...more });
  const w = { errors, run, ask, close: () => ws.close() };
  w.at = async (x, y) => {
    await mouse('mouseMoved', x - 4, y - 3);
    await mouse('mouseMoved', x, y);
    await wait(80);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
    await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
    await wait(150);
  };
  /** Where something is, once it stands still: names and pictures that arrive push things around. */
  const spotOf = async (what, find) => {
    let was = null;
    return until(what, async () => {
      const now = await w.run(find);
      const same = now && String(now) === String(was);
      was = now;
      if (!same) await wait(300);
      return same && now;
    });
  };
  /** Clicks what says or is called `text`, once it can be seen and used. */
  w.click = async (text, among = 'button, [role=switch], [role=menuitem], a, .name') => {
    const spot = await spotOf(
      `“${text}”`,
      `const e = [...document.querySelectorAll(${JSON.stringify(among)})].find((e) => [e.textContent, e.title, e.ariaLabel, e.dataset.tip].some((t) => (t ?? '').trim().replace(/ \\(.*\\)$/, '') === ${JSON.stringify(text)}) && !e.disabled && e.checkVisibility());
        if (!e) return null;
        e.scrollIntoView({ block: 'nearest' });
        const b = e.getBoundingClientRect();
        const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
        return e.contains(document.elementFromPoint(x, y)) ? [x, y] : null;`
    );
    await w.at(...spot);
  };
  w.key = async (key, { shift = false } = {}) => {
    const code = { Enter: 13, Escape: 27 }[key] ?? key.toUpperCase().charCodeAt(0);
    const how = { key, code: key.length > 1 ? key : /\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0 };
    await ask('Input.dispatchKeyEvent', { type: 'keyDown', ...how, ...(key.length === 1 ? { text: key } : key === 'Enter' ? { text: '\r' } : {}) });
    await ask('Input.dispatchKeyEvent', { type: 'keyUp', ...how });
    await wait(150);
  };
  /** Types into a field that has the keyboard already, over what is there. */
  w.type = async (text) => {
    await w.run('document.activeElement.select()');
    await ask('Input.insertText', { text });
    await wait(80);
  };
  /** Clicks what CSS finds. */
  w.on = async (css) => w.at(...(await spotOf(css, `const b = document.querySelector(${JSON.stringify(css)})?.getBoundingClientRect(); return b && [b.x + b.width / 2, b.y + b.height / 2];`)));
  w.field = async (css, text) => {
    await w.on(css);
    await w.type(text);
  };
  /** The document as the server has it. */
  w.state = () =>
    w.run(`const r = await fetch(location.pathname.match(/^\\/d\\/[^/]+/)[0] + '/api/state');
      const d = await r.arrayBuffer();
      const packed = r.headers.get('content-type') === 'application/x-solidshape';
      const s = JSON.parse(new TextDecoder().decode(packed ? new Uint8Array(d, 4, new DataView(d).getUint32(0, true)) : d));
      return { bodies: s.bodies.map(({ name, volumeMm3, bounds }) => ({ name, volumeMm3, bounds })), sketch: s.activeSketch ?? null };`);
  w.picture = async (name) => {
    await wait(400);
    // One that is asked for just as the page changes is never answered.
    const shoot = () => ask('Page.captureScreenshot', { format: 'png' }, 15);
    const { data } = await shoot().catch(shoot).catch(shoot);
    fs.writeFileSync(path.join(pictures, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return w;
}
const part = async (w) => {
  const s = await until('the part', async () => ((s) => s.bodies.length === 1 && s.bodies[0].volumeMm3 > 0 && s.bodies[0].bounds && s)(await w.state()));
  return s.bodies[0];
};

/* ---------------------------------------------------------------- what is done with it */

let w = null;
const page = () => w.run('return document.body.innerText');
/** A rectangle in a sketch, extruded. */
async function draw() {
  await until('the document', () => w.run('return location.pathname.startsWith("/d/") && !!document.querySelector(".ss-viewport canvas") && [...document.querySelectorAll(".ss-tree .name")].some((e) => e.textContent.trim() === "Top")'));
  await wait(1000);
  await w.picture('3 document');
  say('a new document is open');

  await w.click('Sketch');
  await until('the sketch dialog', () => w.run('return !!document.querySelector(".ss-dlg")'));
  await w.click('Top', '.ss-tree .name');
  await until('the sketch', async () => (await w.state()).sketch != null);
  await w.key('n');
  await wait(800);
  await w.key('g');
  const [x, y] = await w.run('const b = document.querySelector(".ss-viewport canvas").getBoundingClientRect(); return [b.x + b.width * 0.55, b.y + b.height * 0.5];');
  await w.at(x - 120, y - 80);
  await w.at(x + 120, y + 80);
  await wait(800);
  await w.key('Escape');
  await w.picture('4 sketch');
  await w.click('Accept', '.ss-dlg button');
  await until('the end of the sketch', async () => (await w.state()).sketch == null);
  say('a rectangle is drawn');
  await w.key('7', { shift: true });
  await w.click('Extrude');
  await until('the field for the depth', () => w.run('return !!document.querySelector(".ss-dlg .ss-dlg-row.num input")'));
  if (await w.run('return !document.querySelector(".ss-dlg .ss-selbox .item")')) await w.click('Sketch 1', '.ss-tree .name');
  await w.field('.ss-dlg .ss-dlg-row.num input', '10');
  await w.key('Enter');
  await wait(1000);
  await w.picture('5 extrude');
  await w.click('Accept', '.ss-dlg button');
}

try {
  await until('the port to be free', async () => !(await answers()), 1);
  const fresh = !fs.existsSync(path.join(DATA, 'bin'));
  start();
  // The first time the system checks the whole app, or translates it.
  await until('the app to start', async () => (await pages()).length, 300);
  w = await look();
  if (fresh) {
    // With a fast connection it is over before anyone looks.
    const seen = await until('the download', async () => /Downloading the CAD engine… [1-9]|Set up SolidShape/.exec(await page())?.[0], 120);
    if (seen.startsWith('Down')) await w.picture('1 download');
    say(seen.startsWith('Down') ? 'the engine is being downloaded' : 'the engine is there already');
  }
  await until('the page for the first account', async () => /Set up SolidShape|Create/.test(await page()) && (await w.run('return !!document.querySelector("form input[name=password]")')), 400);
  say('the app is ready');
  await w.picture('2 set up');
  for (const [name, text] of Object.entries({ display: 'Tess Turner', name: 'tess', password: 'correct horse', again: 'correct horse' })) if (await w.run(`return !!document.querySelector('form input[name=${name}]')`)) await w.field(`form input[name=${name}]`, text);
  await w.key('Enter');
  await w.click('Create', 'nav button');
  await w.click('Document…', '.ss-menu-item');
  await until('the dialog', () => w.run('return document.activeElement.value === "Untitled document"'));
  await w.type('Bracket');
  await w.key('Enter');
  if (VIEW) await draw();
  else {
    await until('the page without a view', async () => /WebGL/.test(await page()));
    const made = { command: 'solid.box', params: { length: 74, width: 49, height: 10, corner: [0, 0, 0], operation: 'new' }, name: 'Box', ui: { values: {}, picks: {} }, consumes: [], editing: null };
    await w.run(`const r = await fetch(location.pathname + '/api/feature/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(made))} }); if (!r.ok) throw new Error(await r.text());`);
  }
  let made = await part(w);
  const size = made.bounds.max.map((v, i) => v - made.bounds.min[i]);
  assert.ok(Math.abs(size[2] - 10) < 1e-6 && Math.abs(made.volumeMm3 - size[0] * size[1] * 10) < 1e-3 * made.volumeMm3, JSON.stringify(made));
  if (VIEW) await w.key('f');
  await w.picture('6 part');
  say(`a part of ${size.map((v) => v.toFixed(1)).join(' × ')} mm is made`);

  // Right after the last click, so nothing had time to save by itself.
  const { volumeMm3 } = made;
  shut(w);
  await isOver();
  say('closing the window ends everything');

  start();
  w = await look();
  await w.click('Bracket', 'a.name');
  made = await part(w);
  assert.ok(Math.abs(made.volumeMm3 - volumeMm3) < 1e-6 * volumeMm3);
  await w.picture('7 again');
  say('the part is there again');

  if (!VIEW) {
    await w.run('location.href = "/"');
    await until('the documents', async () => /Recent/.test(await page()));
  }
  // Starting with the computer: it goes on without a window then.
  const settings = async () => {
    // The names of the computers arrive a little later and move the button.
    await until('the names', () => w.run('return document.querySelectorAll(".ss-device .name").length === 2 && !!localStorage.getItem("solidshape.devices")'));
    await w.on('.ss-device');
    await w.click('Host settings…');
    await until('the settings', () => w.run('return !!document.querySelector(\'[role=switch][aria-label="Keep computer awake"]\')'));
  };
  const autostart = (value) => w.run(`const e = document.querySelector('[role=switch][aria-label="Start automatically"]'); return e && String(e.checked) ${value == null ? '' : `=== '${value}'`};`);
  await settings();
  await w.picture('8 settings');
  if ((await autostart()) != null) {
    await w.on('.ss-probe-switch:has([aria-label="Start automatically"])');
    await until('the switch', () => autostart(true));
    console.log(entry());
    if (!MAC) {
      shut(w);
      await until('the window to close', async () => !(await pages()).length);
      await wait(3000);
      assert.ok(await answers());
      say('it goes on without a window');
      // Started once more, it shows its window.
      assert.equal(await launch().gone, 0);
      w = await look(({ url }) => url.startsWith('http'));
      await until('the page', async () => /Bracket/.test(await page()));
      await settings();
    }
    await w.on('.ss-probe-switch:has([aria-label="Start automatically"])');
    await until('the switch', () => autostart(false));
    assert.equal(entry(), '');
    say('starting with the computer can be turned on and off');
  }
  const since = async () => (await json(`http://127.0.0.1:${PORT}/api/health`)).since;
  const before = await since();
  await w.click('Restart');
  await w.click('Confirm restart');
  await until('the restart', async () => (await since()) > before);
  await until('the page to be back', async () => /Bracket/.test(await page()));
  say('it restarts from its settings');
  if (VIEW) assert.deepEqual(w.errors, []);
  shut(w);
  await isOver();
  say('done');
} catch (e) {
  await w?.picture('failed').catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  app?.kill('SIGKILL');
}
process.exit();
