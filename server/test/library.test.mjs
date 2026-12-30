import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { startServer } from './run.mjs';

let s;
before(async () => (s = await startServer()));
after(() => s?.stop());

const lib = (what, body) => s.post(`/api/library/${what}`, body);
const find = async (id) => (await s.list()).docs.find((d) => d.id === id);
const box = (size = 10, more = {}) => s.feature('solid.box', { length: size, width: size, height: size, ...more }, { name: 'Box' });
const until = async (what, ms = process.env.CI ? 90000 : 15000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 200))) if (await what()) return;
  assert.fail(`not in time: ${what}`);
};
/** A window with a document, and what it was told. */
const look = (id) =>
  new Promise((done) => {
    const ws = new WebSocket(`${s.base.replace('http', 'ws')}/d/${id}/ws?browser=test-${Math.random()}`, { headers: { cookie: s.cookie() } });
    const heard = [];
    ws.on('message', (data, binary) => heard.push(binary ? { type: 'state' } : JSON.parse(data)));
    ws.on('open', () => done({ ws, heard }));
  });

test('two documents are open at once', async () => {
  const a = await s.create('One');
  await box(10);
  const b = await s.create('One');
  await box(20);
  s.turn(a);
  assert.equal(Math.round((await s.state()).bodies[0].volumeMm3), 1000);
  s.turn(b);
  assert.equal(Math.round((await s.state()).bodies[0].volumeMm3), 8000);
  assert.deepEqual([(await find(a)).name, (await find(b)).name], ['One', 'One (2)']);
});

test('a window on a computer that fell asleep does not count for long', async () => {
  const id = await s.create('Asleep');
  const { ws } = await look(id);
  const awake = await look(id);
  assert.equal((await find(id)).windows, 2);
  // Hears and says nothing any more, but never hangs up.
  ws._socket.pause();
  await until(async () => (await find(id)).windows === 1, 90000);
  assert.equal(awake.ws.readyState, 1);
  awake.ws.close();
  ws.terminate();
});

test('names, folders, stars and copies', async () => {
  const id = await s.create('Lid');
  await box();
  await lib('rename', { id, name: 'Cover' });
  assert.equal((await s.state()).doc.name, 'Cover');
  assert.ok(fs.existsSync(path.join(s.projects, 'Cover.sc')) && !fs.existsSync(path.join(s.projects, 'Lid.sc')));
  await assert.rejects(lib('rename', { id, name: 'One' }), /already a document/);
  const folder = (await lib('newfolder', { name: 'Case' })).id;
  const inner = (await lib('newfolder', { name: 'Inside', parent: folder })).id;
  await assert.rejects(lib('move', { folders: [folder], to: inner }));
  await lib('move', { ids: [id], to: inner });
  await lib('star', { ids: [id], on: true });
  assert.deepEqual([(await find(id)).folder, (await find(id)).starred], [inner, true]);
  await lib('dropfolder', { id: inner });
  assert.equal((await find(id)).folder, folder);
  const copy = (await lib('duplicate', { id })).id;
  s.turn(copy);
  await box(5, { corner: [50, 0, 0], operation: 'new' });
  assert.equal((await s.state()).bodies.length, 2);
  s.turn(id);
  assert.equal((await s.state()).bodies.length, 1);
});

test('the trash gives back and deletes', async () => {
  const id = await s.create('Old');
  await box();
  const { ws, heard } = await look(id);
  await lib('trash', { ids: [id] });
  assert.ok(heard.some((m) => m.type === 'bye'));
  ws.close();
  assert.ok((await find(id)).trashed);
  await assert.rejects(s.state(), /trash/);
  await lib('restore', { ids: [id] });
  assert.equal((await s.state()).bodies.length, 1);
  await assert.rejects(lib('destroy', { ids: [id] }));
  await lib('trash', { ids: [id] });
  await lib('destroy', { ids: [id] });
  assert.equal(await find(id), undefined);
  assert.ok(!fs.existsSync(path.join(s.projects, 'Old.sc')));
});

test('files that are moved or come from elsewhere are found', async () => {
  const id = await s.create('Wanderer');
  await box();
  await lib('close', { ids: [id] });
  fs.mkdirSync(path.join(s.projects, 'Sub'));
  fs.renameSync(path.join(s.projects, 'Wanderer.sc'), path.join(s.projects, 'Sub', 'Hiker.sc'));
  fs.copyFileSync(path.join(s.projects, 'Sub', 'Hiker.sc'), path.join(s.projects, 'Twin.sc'));
  await until(async () => (await find(id))?.name && (await s.list()).docs.filter((d) => ['Hiker', 'Twin'].includes(d.name)).length === 2);
  const { docs } = await s.list();
  const other = docs.find((d) => ['Hiker', 'Twin'].includes(d.name) && d.id !== id);
  s.turn(other.id);
  await box(3, { corner: [50, 0, 0], operation: 'new' });
  s.turn(id);
  assert.equal((await s.state()).bodies.length, 1);
});

test('a file that another program wrote is not written over', async () => {
  const id = await s.create('Shared');
  await box(10);
  await s.post('/api/file/save');
  const file = path.join(s.projects, 'Shared.sc');
  const small = fs.readFileSync(file);
  await box(4, { corner: [50, 0, 0], operation: 'new' });
  const { ws } = await look(id);
  fs.writeFileSync(file, small);
  await until(async () => (await s.state()).doc.outside === 'changed');
  await s.post('/api/file/save');
  assert.ok(fs.readFileSync(file).equals(small));
  assert.equal((await s.post('/api/file/outside', { keep: false })).state.bodies.length, 1);
  await box(4, { corner: [50, 0, 0], operation: 'new' });
  fs.writeFileSync(file, small);
  await until(async () => (await s.state()).doc.outside === 'changed');
  assert.equal((await s.post('/api/file/outside', { keep: true })).state.doc.outside, null);
  assert.ok(!fs.readFileSync(file).equals(small));
  ws.close();
});

test('a document outlives its process, its file and the server', async () => {
  const id = await s.create('Survivor');
  await box();
  await lib('close', { ids: [id] });
  assert.ok(fs.existsSync(path.join(s.dir, 'history', id, 'view.bin')));
  assert.equal((await fetch(`${s.base}/d/${id}/api/view`, { headers: { cookie: s.cookie() } })).status, 200);
  fs.writeFileSync(path.join(s.projects, 'Survivor.sc'), 'broken');
  const state = await s.state();
  assert.deepEqual([state.bodies.length, state.doc.outside], [1, 'damaged']);
  await s.post('/api/file/outside', { keep: true });
  await s.stop({ keep: true });
  s = await startServer({ dir: s.dir });
  s.turn(id);
  assert.equal((await s.state()).bodies.length, 1);
  assert.equal((await s.list()).folders[0].name, 'Case');
});

test('a document comes and goes as one file', async () => {
  const id = await s.create('Pair');
  await box();
  await s.post('/api/tabs/create', { name: 'Second' });
  await box(5);
  const r = await fetch(`${s.base}/api/library/download/${id}`, { headers: { cookie: s.cookie() } });
  assert.match(r.headers.get('content-disposition'), /Pair\.zip/);
  const back = await s.bring('Pair.zip', Buffer.from(await r.arrayBuffer()));
  assert.notEqual(back, id);
  const state = await s.state();
  assert.deepEqual([state.doc.name, state.tabs.map((t) => t.name)], ['Pair (2)', ['Part Studio 1', 'Second']]);
});

test('a file that something else holds for a moment opens with all its tabs', { skip: process.platform !== 'win32' }, async () => {
  const id = await s.create('Held');
  await box();
  await s.post('/api/tabs/create', { type: 'part-studio', name: 'Other' });
  await box(20);
  await lib('close', { ids: [id] });
  const { path: file } = JSON.parse(fs.readFileSync(path.join(s.dir, 'history', 'library.json'), 'utf8')).docs[id];
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'None'); 'held'; Start-Sleep -Milliseconds 1200; $f.Close()`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => holder.stdout.once('data', r));
  assert.throws(() => fs.readFileSync(file), { code: 'EBUSY' });
  s.turn(id);
  const { tabs, doc } = await s.state();
  assert.deepEqual([tabs.map((t) => t.name), doc.outside], [['Part Studio 1', 'Other'], null]);
});
