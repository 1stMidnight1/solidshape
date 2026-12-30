import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from './run.mjs';
import { closeWindows, openWindow, until, volume, wait } from './window.mjs';

/** The home host, and one that is linked to it by the same person. */
let home;
let mac;
let doc;
const beat = { SOLIDSHAPE_NAME: 'Mac' };
before(async () => {
  home = await startServer();
  mac = await startServer({ setup: false, env: beat });
});
after(async () => {
  closeWindows();
  await Promise.all([home?.stop(), mac?.stop()]);
});
const row = async (s, id = doc) => (s.as('owner'), (await s.list()).docs.find((d) => d.id === id));
const linked = async () => (mac.as('owner'), (await mac.get('/api/me')).linked);
/** Both have the same. */
const inStep = async () => {
  // Changes at home are told in a moment.
  await wait(800);
  return until(async () => (await linked()).online && !(await linked()).busy && (await linked()).waiting === 0, 30000);
};
const homeOff = () => home.stop({ keep: true });
async function homeOn() {
  const { dir, port } = home;
  const cookie = (home.as('owner'), home.cookie());
  home = await startServer({ dir, port, setup: false });
  home.remember('owner', cookie);
  await until(async () => (await linked()).online, 20000);
}
const fileOf = (s, name) => path.join(s.projects, `${name}.sc`);

test('a host is linked and gets copies', async () => {
  home.as('owner');
  doc = await home.create('Bracket');
  home.turn(doc);
  await home.feature('solid.box', { length: 10, width: 10, height: 10, corner: [0, 0, 0], operation: 'new' }, { name: 'First' });
  await home.post('/api/library/close', { ids: [doc] });
  await assert.rejects(mac.enter('join', { address: `127.0.0.1:${home.port}`, name: 'owner', password: 'wrong horse' }), /Incorrect/);
  await mac.enter('join', { address: `127.0.0.1:${home.port}`, name: 'owner', password: 'correct horse' });
  await until(async () => (await row(mac)) && !(await row(mac)).away);
  assert.ok(fs.existsSync(fileOf(mac, 'Bracket')));
  assert.equal((await mac.get('/api/hosts')).hosts[0].online, true);
});

test('it runs where it is opened, and others are led there', async () => {
  const m = await openWindow(mac, doc, 'owner');
  assert.equal(volume(m.state), 1000);
  assert.equal((await row(home)).at, 'Mac');
  const h = await openWindow(home, doc, 'owner');
  await h.box('From home', 2, 50);
  await until(() => volume(m.state) === 1008);
  await m.box('From the Mac', 3, 80);
  await until(() => volume(h.state) === 1035);
  assert.equal(m.people.length, 2);
  h.close();
  m.close();
  await wait(300);
  await mac.post('/api/library/close', { ids: [doc] });
  await until(async () => !(await row(home)).at);
  await inStep();
});

test('a document that is open at home is reached through it', async () => {
  const h = await openWindow(home, doc, 'owner');
  const m = await openWindow(mac, doc, 'owner');
  assert.equal(volume(m.state), 1035);
  assert.equal((await row(mac)).at != null, true);
  await m.box('Over there', 1, 120);
  await until(() => volume(h.state) === 1036);
  h.close();
  m.close();
});

test('work goes on while home is off, and arrives when it is back', async () => {
  await wait(1500);
  await home.post('/api/library/close', { ids: [doc] });
  await inStep();
  await homeOff();
  await until(async () => !(await linked()).online, 40000);
  const m = await openWindow(mac, doc, 'owner', { stay: true });
  assert.equal(volume(m.state), 1036);
  await m.box('Alone', 4, 200);
  await m.post('/api/tabs/create', { type: 'part-studio', name: 'On the road' });
  await m.box('Second tab', 5);
  mac.as('owner');
  const { id } = await mac.post('/api/library/new', { name: 'Made offline', units: 'mm' });
  const n = await openWindow(mac, id, 'owner');
  await n.box('New', 6);
  await assert.rejects(mac.post('/api/library/rename', { id: doc, name: 'No' }), /offline/);
  await wait(1500);
  n.close();
  await homeOn();
  await inStep();
  const h = await openWindow(home, doc, 'owner');
  assert.deepEqual(h.names(), ['Part Studio 1', 'On the road']);
  await until(() => [1100, 125].includes(volume(h.state)));
  h.close();
  m.close();
  const o = await openWindow(home, id, 'owner');
  assert.equal(volume(o.state), 216);
  o.close();
  assert.equal((await row(home, id)).name, 'Made offline');
  await wait(500);
  for (const s of [mac, home]) await s.post('/api/library/close', { ids: [doc, id] });
  await until(async () => !(await row(home)).at);
  await inStep();
});

test('different tabs are put together, the same one comes twice', async () => {
  await homeOff();
  await until(async () => !(await linked()).online, 40000);
  const m = await openWindow(mac, doc, 'owner');
  await m.go('Part Studio 1');
  await m.box('Mac says', 1, 300);
  await m.post('/api/tabs/create', { type: 'part-studio', name: 'Mac only' });
  await m.box('M', 2);
  await wait(1500);
  m.close();
  await wait(300);
  await mac.post('/api/library/close', { ids: [doc] });
  await mac.stop({ keep: true });

  // At home meanwhile, without the other one.
  const { dir, port } = home;
  const cookie = (home.as('owner'), home.cookie());
  home = await startServer({ dir, port, setup: false });
  home.remember('owner', cookie);
  const h = await openWindow(home, doc, 'owner', { stay: true });
  await h.go('Part Studio 1');
  await h.box('Home says', 2, 300);
  await h.go('On the road');
  await h.box('Home alone', 3, 50);
  await wait(1500);

  const c = (mac.as('owner'), mac.cookie());
  mac = await startServer({ dir: mac.dir, port: mac.port, setup: false, env: beat });
  mac.remember('owner', c);
  await until(() => h.names().length === 4, 30000);
  assert.deepEqual(h.names(), ['Part Studio 1', 'Part Studio 1 (Mac)', 'Mac only', 'On the road']);
  await h.go('Part Studio 1');
  assert.equal(volume(h.state), 1108);
  await h.go('Part Studio 1 (Mac)');
  assert.equal(volume(h.state), 1101);
  await h.go('On the road');
  assert.equal(volume(h.state), 152);
  assert.equal(h.state.tabs.filter((t) => t.twin).length, 2);
  const lines = (home.turn(doc), home.as('owner'), await home.get('/api/history')).entries.map((e) => e.what);
  assert.ok(lines.some((l) => /Mac says/.test(l)) && lines.some((l) => /Home says/.test(l)) && lines.some((l) => /Synced changes from Mac/.test(l)));

  await h.post('/api/tabs/keep', { id: h.state.tabs.find((t) => t.name === 'Part Studio 1 (Mac)').id });
  assert.deepEqual(h.names(), ['Part Studio 1', 'Mac only', 'On the road']);
  assert.equal(volume(h.state), 1101);
  h.close();
  await wait(1500);
  await home.post('/api/library/close', { ids: [doc] });
  await inStep();
  const again = await openWindow(mac, doc, 'owner');
  assert.deepEqual(again.names(), ['Part Studio 1', 'Mac only', 'On the road']);
  again.close();
});

test('a lent host works on documents and keeps nothing', async () => {
  home.as('owner');
  const { code } = await home.post('/api/users/invite', { role: 'member' });
  await home.enter('link', { code, name: 'ben', display: 'Ben', password: 'correct horse' });
  home.as('owner');
  const people = (await home.get('/api/people')).people;
  const [lent] = (await home.get('/api/hosts')).hosts;
  await home.post('/api/hosts/share', { id: lent.id, users: [people.find((p) => p.name === 'ben').id], on: true });
  home.as('ben');
  await home.post('/api/hosts/use', { id: lent.id });
  const id = await home.create('Of Ben');
  const first = await openWindow(home, id, 'ben');
  await first.box('One', 2);
  first.close();
  await wait(1200);
  home.as('ben');
  await home.post('/api/library/close', { ids: [id] });
  const w = await openWindow(home, id, 'ben');
  assert.equal(volume(w.state), 8);
  home.as('ben');
  assert.equal((await home.list()).docs.find((d) => d.id === id).at, 'Mac');
  mac.as('owner');
  assert.ok(!(await mac.list()).docs.some((d) => d.id === id));
  await w.box('Two', 3, 20);
  await wait(1200);
  w.close();
  await wait(300);
  home.as('ben');
  await home.post('/api/hosts/open', { doc: id });
  const back = await openWindow(home, id, 'ben');
  assert.equal(volume(back.state), 35);
  back.close();
  await until(() => !fs.existsSync(path.join(mac.dir, 'history', id)) && !fs.existsSync(path.join(mac.dir, 'history', 'lent', id)));
});

test('what is deleted at home goes from the copies', async () => {
  home.as('owner');
  await home.post('/api/library/trash', { ids: [doc] });
  await until(async () => (await row(mac)).trashed);
  await home.post('/api/library/destroy', { ids: [doc] });
  await until(async () => !(await row(mac)));
  await until(() => !fs.existsSync(fileOf(mac, 'Bracket')));
});

test('a host goes on alone and can be linked again', async () => {
  home.as('owner');
  const mine = await home.create('Stays');
  const ben = (home.as('ben'), await home.create('Shared by Ben'));
  const me = (await home.get('/api/people')).people.find((p) => p.name === 'owner').id;
  await home.post('/api/library/share', { id: ben, users: [me], on: true });
  await until(async () => (await row(mac, mine)) && (await row(mac, ben)) && !(await row(mac, mine)).away && !(await row(mac, ben)).away);
  mac.as('owner');
  await mac.post('/api/host/home', { off: true });
  assert.equal((await mac.get('/api/me')).linked, null);
  assert.ok(await row(mac, mine));
  assert.ok(!(await row(mac, ben)));
  await until(async () => (home.as('owner'), !(await home.get('/api/hosts')).hosts.length));
  // The password from there still works.
  await mac.enter('signin', { name: 'owner', password: 'correct horse' });
  const w = await openWindow(mac, mine, 'owner');
  await w.box('Alone', 4);
  await wait(1500);
  w.close();
  mac.as('owner');
  await mac.post('/api/library/close', { ids: [mine] });
  await mac.create('Made alone');

  await mac.post('/api/host/home', { address: `127.0.0.1:${home.port}`, name: 'owner', password: 'correct horse' });
  await until(async () => (home.as('owner'), (await home.list()).docs.some((d) => d.name === 'Made alone')), 30000);
  await inStep();
  const h = await openWindow(home, mine, 'owner');
  assert.equal(volume(h.state), 64);
  h.close();
});

test('a copy of a file that no host had opened is told from what was changed since', async () => {
  home.as('owner');
  const from = await home.create('Two tabs');
  const w = await openWindow(home, from, 'owner');
  await w.box('First', 2);
  await w.post('/api/tabs/create', { type: 'part-studio', name: 'Other' });
  await w.box('Second', 3);
  w.close();
  // Copies are files only until somebody opens them.
  const copy = async (name) => (home.as('owner'), (await home.post('/api/library/duplicate', { id: from, name })).id);
  const [looked, both, open] = [await copy('Only looked at'), await copy('Changed on both'), await copy('Changed on both and still open')];
  for (const id of [looked, both, open]) await until(async () => (await row(mac, id)) && !(await row(mac, id)).away, 20000);
  mac.as('owner');
  await mac.post('/api/host/home', { off: true });
  await mac.enter('signin', { name: 'owner', password: 'correct horse' });

  const change = async (s, id, tab, size, stays) => {
    const w = await openWindow(s, id, 'owner', { stay: stays });
    if (tab) {
      await until(() => w.state.tabs.some((t) => t.name === tab));
      await w.go(tab);
      await until(() => w.state.tabs.find((t) => t.id === w.state.activeTabId).name === tab);
      await w.box('More', size, 50);
    }
    await wait(1500);
    if (stays) return w;
    w.close();
    await wait(300);
    s.as('owner');
    await s.post('/api/library/close', { ids: [id] });
  };
  await change(home, looked);
  for (const id of [both, open]) await change(home, id, 'Other', 4);
  for (const id of [looked, both]) await change(mac, id, 'Part Studio 1', 5);
  const m = await change(mac, open, 'Part Studio 1', 5, true);
  await mac.post('/api/host/home', { address: `127.0.0.1:${home.port}`, name: 'owner', password: 'correct horse' });
  await until(async () => (await linked())?.online, 20000);
  await inStep();
  // The window that was open comes back with what changed at home.
  await until(() => m.state.tabs.find((t) => t.name === 'Other') && !m.failed, 20000);
  // While the document is loaded anew its tabs get new ids, and a click may come too early.
  const shows = (w, name, size) => until(async () => (await w.go(name).catch(() => {}), await wait(300), volume(w.state) === size), 20000);
  await shows(m, 'Other', 91);
  m.close();

  for (const [id, first, second] of [[looked, 133, 27], [both, 133, 91], [open, 133, 91]]) {
    const h = await openWindow(home, id, 'owner', { stay: true });
    await shows(h, 'Part Studio 1', first);
    await shows(h, 'Other', second);
    assert.deepEqual(h.names(), ['Part Studio 1', 'Other']);
    h.close();
  }
});
