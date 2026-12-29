import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { startServer } from './run.mjs';

let s;
before(async () => (s = await startServer({ setup: false })));
after(() => s?.stop());

const lib = (what, body) => s.post(`/api/library/${what}`, body);
const status = async (url, more) => (await fetch(s.base + url, more)).status;
const refused = (code) => (e) => e.status === code;
const PASS = 'correct horse';
/** A request as Tailscale passes it on for another device. */
const away = { headers: { 'x-forwarded-for': '100.64.0.9', 'content-type': 'application/json' } };
/** A window with a document, what it was told, and when it was closed. */
const look = (id) =>
  new Promise((done) => {
    const ws = new WebSocket(`${s.base.replace('http', 'ws')}/d/${id}/ws?browser=test-${Math.random()}`, { headers: { cookie: s.cookie() } });
    const heard = [];
    const closed = new Promise((r) => ws.on('close', r));
    ws.on('error', () => {});
    ws.on('message', (data, binary) => heard.push(binary ? { type: 'state' } : JSON.parse(data)));
    ws.on('open', () => done({ ws, heard, closed }));
  });

test('the first account is made on the host computer and owns it', async () => {
  assert.equal((await s.get('/api/me')).setup, 'here');
  assert.equal(await status('/api/library'), 401);
  assert.equal(await status('/api/account/setup', { ...away, method: 'POST', body: JSON.stringify({ name: 'x1', password: PASS }) }), 403);
  await assert.rejects(s.enter('setup', { name: 'Olga', password: 'short' }), /8 characters/);
  await assert.rejects(s.enter('setup', { name: '../x', password: PASS }), /username/);
  const me = await s.enter('setup', { name: 'Olga', display: 'Olga K', password: PASS });
  assert.equal(me.role, 'owner');
  await assert.rejects(s.enter('setup', { name: 'other', password: PASS }), refused(409));
  const kept = fs.readFileSync(path.join(s.dir, 'history', 'accounts.json'), 'utf8');
  assert.ok(!kept.includes(PASS) && !kept.includes(s.cookie().split('=')[1]));
});

test('links make accounts once', async () => {
  s.as('Olga');
  const { code } = await s.post('/api/users/invite', { role: 'member' });
  assert.equal((await s.get(`/api/account/link/${code}`)).kind, 'invite');
  await assert.rejects(s.enter('link', { code, name: 'olga', password: PASS }), /taken/);
  assert.equal((await s.enter('link', { code, name: 'ben', password: PASS })).role, 'member');
  await assert.rejects(s.enter('link', { code, name: 'eve', password: PASS }), /expired/);
  s.as('ben');
  await assert.rejects(s.get('/api/users'), refused(403));
  await assert.rejects(s.post('/api/users/invite', {}), refused(403));
  s.as('Olga');
  const admin = (await s.post('/api/users/invite', { role: 'admin' })).code;
  assert.equal((await s.enter('link', { code: admin, name: 'ada', password: PASS })).role, 'admin');
  const { users } = await s.get('/api/users');
  assert.deepEqual(users.filter((u) => u.manage).map((u) => u.name), ['ben']);
  await assert.rejects(s.post('/api/users/remove', { id: users.find((u) => u.role === 'owner').id }), refused(403));
});

test('documents are seen by their owner and by whom they are shared with', async () => {
  s.as('Olga');
  const ben = (await s.get('/api/people')).people.find((p) => p.name === 'ben').id;
  const id = await s.create('Secret');
  await s.feature('solid.box', { length: 10, width: 10, height: 10 }, { name: 'Box' });
  const folder = (await lib('newfolder', { name: 'Mine' })).id;
  s.as('ben');
  assert.deepEqual([(await s.list()).docs.length, (await s.list()).folders.length], [0, 0]);
  await assert.rejects(s.state(), refused(403));
  for (const what of [['rename', { id, name: 'x' }], ['duplicate', { id }], ['trash', { ids: [id] }], ['star', { ids: [id], on: true }], ['share', { id, users: [ben], on: true }], ['new', { name: 'x', folder }], ['folder', { id: folder, name: 'x' }]]) await assert.rejects(lib(...what), (e) => [403, 404].includes(e.status), what[0]);
  for (const url of [`/api/library/download/${id}`, `/api/library/picture/${id}`, `/d/${id}/api/view`]) assert.equal(await status(url, { headers: { cookie: s.cookie() } }), 403, url);
  const no = await look(id);
  await no.closed;
  assert.equal(no.heard[0].type, 'failed');

  s.as('Olga');
  await lib('share', { id, users: [ben], on: true });
  s.as('ben');
  const [d] = (await s.list()).docs;
  assert.deepEqual([d.mine, d.owner.display, d.place, d.folder], [false, 'Olga K', null, null]);
  s.turn(id);
  await s.feature('solid.box', { length: 5, width: 5, height: 5, corner: [50, 0, 0] }, { name: 'Bens box' });
  assert.equal((await s.state()).bodies.length, 2);
  await assert.rejects(lib('trash', { ids: [id] }), refused(403));
  await s.post('/api/history/version', { id: null, name: 'One', description: '' });
  const { entries } = await s.get('/api/history');
  assert.deepEqual([entries.at(-1).by.at(-1), entries.at(-1).version.by], ['ben', 'ben']);
  assert.equal((await s.list()).docs[0].editor, 'ben');
  // A copy belongs to who made it, in a folder of their own.
  await lib('duplicate', { id });
  assert.ok(fs.existsSync(path.join(s.projects, 'ben', 'Secret copy.sc')));
  s.as('Olga');
  assert.equal((await s.list()).docs.length, 1);

  s.as('ben');
  const w = await look(id);
  s.as('Olga');
  await lib('share', { id, users: [ben], on: false });
  await w.closed;
  s.as('ben');
  await assert.rejects(s.state(), refused(403));
});

test('commands that reach beyond the document are refused', async () => {
  s.as('Olga');
  await s.create('Reach');
  await s.feature('solid.box', { length: 10, width: 10, height: 10 }, { name: 'Box' });
  for (const [command, params] of [['file.save_as', { path: path.join(s.dir, 'x.sc') }], ['file.import', { path: 'C:/x.step' }], ['document.list', {}], ['canvas.insert', { path: path.join(s.dir, 'history', 'accounts.json') }]]) await assert.rejects(s.run(command, params), refused(403), command);
  await assert.rejects(s.feature('file.import', { path: 'C:/x.step' }), refused(403));
  await s.run('document.units', { units: 'in' });
});

test('settings belong to the account', async () => {
  s.as('ben');
  await s.post('/api/prefs', { settings: { theme: 'x' }, keys: { extrude: ['q'] }, materials: [{ name: 'Bens', density: 2 }] });
  assert.equal((await s.get('/api/me')).settings.theme, 'x');
  s.as('Olga');
  assert.deepEqual((await s.get('/api/me')).keys, {});
  s.as('ben');
  await s.create('Heavy');
  await s.feature('solid.box', { length: 10, width: 10, height: 10 }, { name: 'Box' });
  const { bodies } = await s.state();
  await s.run('material.assign', { bodies: [bodies[0].name], material: 'Bens' });
});

test('wrong passwords, new ones, and devices', async () => {
  await assert.rejects(s.enter('signin', { name: 'ben', password: 'wrong' }), /Incorrect/);
  await assert.rejects(s.enter('signin', { name: 'nobody', password: 'wrong' }), /Incorrect/);
  s.as('ben');
  const first = s.cookie();
  await s.enter('signin', { name: 'BEN', password: PASS });
  assert.equal((await s.get('/api/me')).me.name, 'ben');
  assert.equal((await s.post('/api/account/devices')).devices.length, 2);
  await assert.rejects(s.post('/api/account/password', { old: 'wrong', password: 'another one' }), refused(403));
  await s.post('/api/account/password', { old: PASS, password: 'another one' });
  assert.equal(await status('/api/library', { headers: { cookie: first } }), 401);
  assert.equal((await s.list()).docs.length, 2);
  await s.post('/api/account/signout');
  await assert.rejects(s.list(), refused(401));
  // An admin makes a link for a new one.
  s.as('ada');
  const ben = (await s.get('/api/users')).users.find((u) => u.name === 'ben').id;
  const { code } = await s.post('/api/users/reset', { id: ben });
  await s.enter('link', { code, password: PASS });
  await assert.rejects(s.enter('signin', { name: 'ben', password: 'another one' }), /Incorrect/);
  // The owner's only on the host computer.
  assert.equal(await status('/api/account/forgot', { ...away, method: 'POST', body: JSON.stringify({ password: 'taken over' }) }), 403);
  // Nor by a page whose name was made to lead here; fetch would not send such a name.
  const evil = await new Promise((done, no) => http.request(`${s.base}/api/account/forgot`, { method: 'POST', headers: { host: 'evil.example' } }, (r) => done(r.statusCode)).on('error', no).end('{"password":"taken over"}'));
  assert.equal(evil, 403);
});

test('guessing gets slow', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await s.enter('signin', { name: 'ada', password: `guess ${i}` }).catch((e) => e);
  assert.equal(last.status, 429);
});

test('documents of a removed account stay with the owner', async () => {
  await s.enter('forgot', { password: PASS });
  s.as('Olga');
  const ben = (await s.get('/api/users')).users.find((u) => u.name === 'ben').id;
  await s.post('/api/users/remove', { id: ben });
  const { docs, folders } = await s.list();
  const folder = folders.find((f) => f.name === 'Documents of ben').id;
  assert.deepEqual(docs.filter((d) => d.folder === folder).map((d) => d.name).sort(), ['Heavy', 'Secret copy']);
  s.as('ben');
  await assert.rejects(s.list(), refused(401));
});
