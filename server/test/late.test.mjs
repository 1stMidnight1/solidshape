import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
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
