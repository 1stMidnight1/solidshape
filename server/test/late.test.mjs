import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { connect } from './mcp.mjs';
import { startServer } from './run.mjs';
import { closeWindows, openWindow, until, volume, wait } from './window.mjs';

/** What takes long is asked about here after a moment already. */
let s;
let w;
let id;
before(async () => {
  s = await startServer({ env: { SOLIDSHAPE_PATIENCE: '700' } });
  w = await openWindow(s, (id = await s.create('Late')), 'owner', { stay: true });
  await w.run('solid.box', { length: 200, width: 200, height: 2, corner: [0, 0, 0], operation: 'new' });
  await w.run('solid.cylinder', { diameter: 2, height: 2, base: [5, 5, 0], operation: 'cut', name: 'Hole' });
});
after(async () => {
  closeWindows();
  await s?.stop();
});
const state = async () => (s.as('owner'), s.turn(id), s.state());
const grid = (n) => w.run('solid.pattern.rectangular', { features: ['Hole'], dir1: [1, 0, 0], count1: n, spacing1: 4, dir2: [0, 1, 0], count2: n, spacing2: 4 });

test('whoever waits very long is asked, and may stop it', async () => {
  const was = volume(await state());
  // The state is noted once things are quiet.
  await wait(2500);
  const made = grid(45).then(() => null, (e) => e);
  const desk = await until(() => w.late, 20000);
  w.say({ type: 'stop', desk });
  assert.match((await made).message, /^Stopped\.$/);
  await until(() => w.notices.some((t) => /^Stopped\. Your document is back/.test(t)), 30000);
  assert.equal(volume(await state()), was);
  assert.equal(w.late, null);
});

test('without an answer it goes on, and the question is taken back', async () => {
  const was = volume(await state());
  let asked = false;
  const made = grid(25).finally(() => (asked = true));
  await until(() => w.late || asked, 20000);
  await made;
  await until(() => w.late == null);
  assert.ok(volume(await state()) < was - 3000);
});

test('a window says itself when it wants to be asked', async () => {
  w.say({ type: 'patience', seconds: 0 });
  await wait(200);
  let asked = false;
  let over = false;
  const made = grid(20).finally(() => (over = true));
  await until(() => ((asked ||= w.late != null), over), 30000);
  await made;
  assert.equal(asked, false);
  // The second engine may still be at it on a slow computer, and would be asked about: that has to be over.
  w.say({ type: 'patience', seconds: 1 });
  await wait(2500);
  await until(() => w.late == null, 30000);
  w.say({ type: 'patience', seconds: 0 });
  await wait(200);
  // What is under way already goes by the new time, too.
  const t0 = Date.now();
  const long = grid(45).then(() => null, (e) => e);
  w.say({ type: 'patience', seconds: 2 });
  const desk = await until(() => w.late, 20000);
  assert.ok(Date.now() - t0 > 1500);
  w.say({ type: 'stop', desk });
  assert.match((await long).message, /^Stopped\.$/);
  await until(() => w.late == null);
  w.say({ type: 'patience', seconds: null });
  await wait(200);
});

test('what an assistant asked for ends when it has left, unless somebody else waits', async () => {
  const { token } = (s.as('owner'), await s.post('/api/account/connect', { name: 'Bench' }));
  const { use } = await connect(s.base, token);
  await use('create_document', { name: 'Left' });
  await use('run_command', { command: 'solid.box', params: { length: 200, width: 200, height: 2, corner: [0, 0, 0], operation: 'new' } });
  await use('run_command', { command: 'solid.cylinder', params: { diameter: 2, height: 2, base: [5, 5, 0], operation: 'cut', name: 'Hole' } });
  const many = (n) => ({ command: 'solid.pattern.rectangular', params: { features: ['Hole'], dir1: [1, 0, 0], count1: n, spacing1: 4, dir2: [0, 1, 0], count2: n, spacing2: 4 } });
  await wait(2500);
  // It waits for as long as somebody else does.
  await use('run_command', many(25));
  await use('undo');
  const was = await use('get_overview');
  await wait(2500);
  const gone = new AbortController();
  const asked = use('run_command', many(45), gone.signal).catch((e) => e);
  setTimeout(() => gone.abort(), 300);
  assert.match(String(await asked), /abort/i);
  const t0 = Date.now();
  assert.equal(await use('get_overview'), was);
  assert.ok(Date.now() - t0 < 15000);
});
