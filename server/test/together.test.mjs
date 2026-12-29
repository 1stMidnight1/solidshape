import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from '../node_modules/ws/wrapper.mjs';
import { startServer } from './run.mjs';

let s;
before(async () => {
  s = await startServer();
  for (const [name, display] of [['anna', 'Anna'], ['ben', 'Ben']]) {
    s.as('owner');
    const { code } = await s.post('/api/users/invite', { role: 'member' });
    await s.enter('link', { code, name, display, password: 'correct horse' });
  }
  s.as('owner');
});
after(() => s?.stop());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(30)) {
    const v = await what();
    if (v) return v;
  }
  assert.fail(`never happened: ${what}`);
};
const volume = (state) => Math.round(state.bodies.reduce((v, b) => v + (b.volumeMm3 ?? 0), 0));

/** A window: the socket with what it was told, and requests in its name. */
async function open(doc, user, { tab = '' } = {}) {
  s.as(user);
  const cookie = s.cookie();
  const browser = `${user}-${Math.random().toString(36).slice(2, 8)}`;
  const w = { browser, state: null, people: [], notices: [], doc: null };
  const ws = new WebSocket(`${s.base.replace('http', 'ws')}/d/${doc}/ws?browser=${browser}&tab=${tab}`, { headers: { cookie } });
  ws.on('message', (data, binary) => {
    const n = binary ? data.readUInt32LE(0) : 0;
    const m = JSON.parse(binary ? data.subarray(4, 4 + n).toString() : data.toString());
    if (m.type === 'state') w.state = m.state;
    if (m.type === 'present') w.people = m.people;
    if (m.type === 'notice') w.notices.push(m.text);
    if (m.type === 'doc') w.doc = m;
    if (m.type === 'failed') w.failed = m.text;
  });
  await until(() => w.state || w.failed);
  w.post = async (url, body) => {
    const r = await fetch(`${s.base}/d/${doc}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-browser': browser, ...(/tabs|history/.test(url) ? {} : { 'x-tab': w.state.activeTabId }) }, body: JSON.stringify(body ?? {}) });
    let bytes = Buffer.from(await r.arrayBuffer());
    if (r.headers.get('content-type') === 'application/x-solidshape') bytes = bytes.subarray(4, 4 + bytes.readUInt32LE(0));
    const json = JSON.parse(bytes.toString());
    if (!r.ok) throw Object.assign(new Error(json.error), { status: r.status });
    if (json.state) w.state = json.state;
    return json;
  };
  w.run = (command, params = {}) => w.post('/api/execute', { command, params });
  w.box = (name, size, x = 0) => w.post('/api/feature/commit', { command: 'solid.box', params: { length: size, width: size, height: size, corner: [x, 0, 0], operation: 'new' }, name, ui: { values: {}, picks: {} }, consumes: [], editing: null });
  w.say = (m) => ws.send(JSON.stringify(m));
  w.close = () => ws.close();
  return w;
}

let doc, anna, ben;
test('two people see each other and each other’s changes', async () => {
  s.as('anna');
  doc = await s.create('Together');
  const { people } = await s.get('/api/people');
  await s.post('/api/library/share', { id: doc, users: [people.find((p) => p.name === 'ben').id], on: true });
  anna = await open(doc, 'anna');
  ben = await open(doc, 'ben');
  await until(() => anna.people.length === 2);
  assert.deepEqual(anna.people.map((p) => p.name).sort(), ['Anna', 'Ben']);
  await anna.box('One', 10);
  await until(() => volume(ben.state) === 1000);
  await ben.box('Two', 10, 50);
  await until(() => volume(anna.state) === 2000);
  ben.say({ type: 'open', open: { kind: 'feature', id: 1, name: 'One' } });
  await until(() => anna.people.some((p) => p.open?.name === 'One'));
  ben.say({ type: 'open', open: null });
});

test('undo is shared and says so', async () => {
  await ben.run('edit.undo');
  await until(() => volume(anna.state) === 1000);
  await until(() => anna.notices.some((t) => /Ben used Undo/.test(t)));
  await anna.run('edit.redo');
  await until(() => volume(ben.state) === 2000);
});

test('each can be at a tab of their own', async () => {
  const first = anna.state.activeTabId;
  await ben.post('/api/tabs/create', { type: 'part-studio', name: 'Second' });
  assert.notEqual(ben.state.activeTabId, first);
  assert.equal(anna.state.activeTabId, first);
  await until(() => anna.doc?.tabs.length === 2);
  await until(() => new Set(anna.people.map((p) => p.tab)).size === 2);
  await Promise.all([ben.box('Small', 3), anna.box('Three', 10, 100)]);
  assert.equal(volume(ben.state), 27);
  assert.equal(volume(anna.state), 3000);
  await ben.run('edit.undo');
  assert.equal(volume(ben.state), 0);
  await ben.run('edit.redo');
  await wait(300);
  assert.equal(volume(anna.state), 3000);
});

test('work at both tabs is saved and noted', async () => {
  await anna.post('/api/file/save');
  await wait(1300);
  s.as('anna');
  const { entries } = await s.get('/api/history');
  assert.ok(entries.some((e) => /Second :: .*Small/.test(e.what) && e.by.includes('Ben')), JSON.stringify(entries));
  assert.ok(entries.some((e) => /Part Studio 1 :: .*Three/.test(e.what) && e.by.includes('Anna')));
});

test('a sketch is drawn by one person while others go on', async () => {
  const second = ben.state.tabs.find((t) => t.name === 'Second');
  await ben.post('/api/tabs/switch', { id: anna.state.activeTabId });
  assert.equal(ben.state.activeTabId, anna.state.activeTabId);
  await anna.run('sketch.create', { plane: 'XY', name: 'Sketch 1' });
  await anna.run('sketch.line', { points: [[0, 0], [20, 0]] });
  await until(() => ben.state.activeSketchDetail?.curves?.length === 1);
  assert.deepEqual(ben.state.drawers, [anna.browser]);
  await assert.rejects(ben.run('sketch.create', { plane: 'XZ' }), /Anna is editing Sketch 1/);
  await assert.rejects(ben.run('edit.undo'), /when Anna finishes Sketch 1/);
  await ben.box('Meanwhile', 10, 150);
  assert.equal(volume(ben.state), 4000);
  await until(() => volume(anna.state) === 4000 && anna.state.activeSketch != null);
  await anna.run('sketch.line', { points: [[20, 0], [20, 20]] });
  assert.equal(anna.state.activeSketchDetail.curves.length, 2);
  ben.say({ type: 'join' });
  await until(() => ben.state.drawers.length === 2);
  await ben.run('sketch.line', { points: [[20, 20], [0, 0]] });
  await until(() => anna.state.activeSketchDetail.curves.length === 3);
  await ben.run('sketch.finish');
  await until(() => anna.state.activeSketch == null);
  await ben.post('/api/tabs/switch', { id: second.id });
  assert.equal(volume(ben.state), 27);
});

test('a new sketch that was interrupted goes when it is canceled', async () => {
  await ben.post('/api/tabs/switch', { id: anna.state.activeTabId });
  await anna.run('sketch.create', { plane: 'XY', name: 'Gone' });
  await anna.run('sketch.line', { points: [[0, 0], [5, 0]] });
  await ben.box('Between', 10, 200);
  await until(() => volume(anna.state) === 5000);
  await anna.run('sketch.cancel');
  s.as('anna');
  assert.ok(!(await s.state()).timeline.some((t) => t.name === 'Gone'));
  await anna.run('edit.undo');
  await anna.run('sketch.cancel').catch(() => {});
});

test('an assembly follows the parts somebody changes at another tab', async () => {
  const part = ben.state.tabs.find((t) => t.name === 'Second');
  await anna.post('/api/tabs/create', { type: 'assembly', name: 'Whole' });
  await ben.post('/api/tabs/switch', { id: part.id });
  await anna.post('/api/assembly/insert', { studio: part.key });
  assert.equal(volume(anna.state), 27);
  await ben.box('Bigger', 10, 40);
  await until(() => volume(anna.state) === 1027);
});

test('an older state is seen by one, a restored one by all', async () => {
  await wait(1500);
  s.as('ben');
  const entry = (await s.get('/api/history')).entries.findLast((e) => /Small/.test(e.what));
  await ben.post('/api/history/show', { id: entry.id });
  assert.ok(ben.state.doc.viewing);
  assert.ok(!anna.state.doc.viewing);
  await assert.rejects(ben.box('No', 5), /older state/);
  await anna.post('/api/tabs/create', { type: 'part-studio', name: 'Third' });
  await anna.box('Still', 10);
  await ben.post('/api/history/show', { id: null });
  assert.ok(!ben.state.doc.viewing);
  assert.equal(volume(ben.state), 1027);
  assert.ok(ben.state.tabs.some((t) => t.name === 'Third'));
  await ben.post('/api/history/restore', { id: entry.id });
  assert.equal(volume(ben.state), 27);
  await until(() => !anna.state.tabs.some((t) => t.name === 'Third'));
  await until(() => anna.notices.some((t) => /Ben restored/.test(t)));
});

test('a deleted tab sends its people to the next', async () => {
  const mine = ben.state.tabs.find((t) => t.name === 'Second');
  await ben.post('/api/tabs/switch', { id: mine.id });
  const first = ben.state.tabs[0].id;
  await anna.post('/api/tabs/switch', { id: first });
  await anna.post('/api/tabs/close', { id: mine.id });
  await until(() => ben.state.activeTabId === first);
  await until(() => ben.notices.some((t) => /Anna deleted Second/.test(t)));
  await assert.rejects(ben.post('/api/tabs/close', { id: first }), /at least one tab/);
});

test('everything is there after the document was closed', async () => {
  await ben.post('/api/tabs/create', { type: 'part-studio', name: 'Later' });
  await Promise.all([ben.box('Last', 4), anna.box('Too', 10, 300)]);
  const was = volume(anna.state);
  anna.close();
  ben.close();
  s.as('anna');
  await s.post('/api/library/close', { ids: [doc] });
  const again = await open(doc, 'anna', { tab: anna.state.tabs[0].key });
  assert.equal(volume(again.state), was);
  const other = await open(doc, 'ben', { tab: again.state.tabs.find((t) => t.name === 'Later').key });
  assert.equal(volume(other.state), 64);
  assert.equal(volume(again.state), was);
  again.close();
  other.close();
});
