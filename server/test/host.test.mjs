import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from './run.mjs';

let s;
before(async () => (s = await startServer()));
after(() => s?.stop());

const set = (what) => s.post('/api/host/set', what);
const box = (size) => s.feature('solid.box', { length: size, width: size, height: size }, { name: 'Box' });

test('folders can be added and taken away', async () => {
  const more = path.join(s.dir, 'more');
  await assert.rejects(set({ addfolder: more }), /doesn’t exist/);
  await assert.rejects(set({ addfolder: path.parse(more).root }), /whole drive/);
  await assert.rejects(set({ addfolder: path.join(s.dir, 'history') }), /own files/);
  fs.mkdirSync(more);
  await s.create('Here');
  await box(10);
  await s.post('/api/file/save');
  fs.copyFileSync(path.join(s.projects, 'Here.sc'), path.join(more, 'There.sc'));
  await set({ addfolder: more });
  const there = (await s.list()).docs.find((d) => d.name === 'There');
  assert.ok(there);
  const { folders } = await set({ dropfolder: more });
  assert.deepEqual(folders.map((f) => f.path), [s.projects]);
  assert.ok(!(await s.list()).docs.some((d) => d.name === 'There'));
  await assert.rejects(s.get(`/d/${there.id}/api/state`), (e) => e.status === 403);
  await assert.rejects(set({ dropfolder: s.projects }), /New documents/);
  const list = await s.get(`/api/host/folders?path=${encodeURIComponent(s.dir)}`);
  assert.ok(list.folders.some((f) => f.name === 'more') && (await s.get('/api/host/folders')).folders.length);
});

test('backups hold everything, keep few, and give documents back', async () => {
  const to = path.join(s.dir, 'backups');
  await s.create('Kept');
  await box(20);
  const id = (await s.list()).docs.find((d) => d.name === 'Kept').id;
  await set({ backupfolder: to, keep: 1 });
  const { backup } = await s.post('/api/host/backup');
  assert.equal(backup.list.length, 1);
  const dir = path.join(to, backup.list[0].name);
  assert.ok(fs.existsSync(path.join(dir, 'Data', 'accounts.json')) && fs.existsSync(path.join(dir, 'Documents', id, 'Kept.sc')));
  // An older one, to see it go.
  fs.renameSync(dir, path.join(to, 'SolidShape backup 2020-01-01 00-00'));
  await s.post('/api/host/backup');
  assert.deepEqual(fs.readdirSync(to), [backup.list[0].name]);
  await s.post('/api/library/trash', { ids: [id] });
  await s.post('/api/library/destroy', { ids: [id] });
  const { docs } = await s.get(`/api/host/backup?name=${encodeURIComponent(backup.list[0].name)}`);
  assert.ok(docs.some((d) => d.id === id));
  s.turn((await s.post('/api/host/fetch', { name: backup.list[0].name, id })).id);
  assert.equal(Math.round((await s.state()).bodies[0].volumeMm3), 8000);
  await assert.rejects(s.post('/api/host/fetch', { name: '../x', id }), (e) => e.status === 404);
});

test('numbers, activity, and what members see', async () => {
  await assert.rejects(set({ limit: 0 }), /from 1 to 32/);
  const h = await set({ limit: 3, awake: { on: false } });
  assert.deepEqual([h.limit, h.awake.on, h.engine], [3, false, '0.76.0']);
  const { lines } = await s.get('/api/host/activity');
  assert.ok(lines.some((l) => l.who === 'owner' && l.what === 'Permanently deleted “Kept”'));
  const { code } = await s.post('/api/users/invite', {});
  await s.enter('link', { code, name: 'mel', password: 'correct horse' });
  for (const url of ['/api/host', '/api/host/activity', '/api/host/folders']) await assert.rejects(s.get(url), (e) => e.status === 403, url);
  await assert.rejects(set({ limit: 5 }), (e) => e.status === 403);
  await assert.rejects(s.post('/api/host/restart'), (e) => e.status === 403);
  const stats = await s.get('/api/host/stats');
  assert.ok(stats.total > 0 && stats.own > 0 && stats.documents.length > 0 && stats.documents.every((d) => d.name === null && d.memory > 0));
  s.as('owner');
  assert.ok((await s.get('/api/host/stats')).documents.some((d) => d.name?.includes('restored') && d.last > 0 || d.name));
});

test('a restart brings everything back', async () => {
  await s.create('Last');
  await box(30);
  const { since } = await s.get('/api/health');
  await s.post('/api/host/restart');
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const up = await fetch(`${s.base}/api/health`).then((r) => r.json(), () => null);
    if (up?.ok && up.since !== since) break;
  }
  assert.equal(Math.round((await s.state()).bodies[0].volumeMm3), 27000);
  // It is no child of this test any more.
  await fetch(`${s.base}/api/host/stop`, { method: 'POST', headers: { 'x-solidshape': '1' } });
  for (let i = 0; i < 100 && (await fetch(`${s.base}/api/health`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200));
});
