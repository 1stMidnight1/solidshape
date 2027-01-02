import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { PART_COLORS, pickColor } from '../src/colors.mjs';
import { startServer } from './run.mjs';

let s;
before(async () => (s = await startServer()));
after(() => s?.stop());

const box = (x, more = {}) => s.feature('solid.box', { length: 5, width: 5, height: 5, corner: [x, 0, 0], operation: 'new_body' }, { name: `Box ${x}`, ...more });
const looks = async () => Object.fromEntries((await s.state()).bodies.map((b) => [b.name, b.color]));

test('the color that is there least comes next, and never the same one twice in a row', () => {
  const used = [];
  for (let i = 0; i < 60; i++) {
    const c = pickColor(used);
    assert.notEqual(c, used.at(-1));
    used.push(c);
  }
  for (const c of PART_COLORS) assert.equal(used.filter((u) => u === c).length, 5);
  assert.ok(PART_COLORS.slice(1).includes(pickColor([...PART_COLORS.slice(1), PART_COLORS[0], PART_COLORS[0]])));
  // Colors of the user's own do not count.
  assert.ok(PART_COLORS.includes(pickColor(['#123456'])));
});

test('a new part gets a color, in the same step to undo, and keeps it', async () => {
  await s.create('Colors');
  for (let i = 0; i < 4; i++) await box(i * 10);
  const first = await looks();
  assert.equal(Object.keys(first).length, 4);
  assert.equal(new Set(Object.values(first)).size, 4);
  for (const c of Object.values(first)) assert.ok(PART_COLORS.includes(c), c);

  await s.run('edit.undo');
  const { 'Part 4': last, ...others } = first;
  assert.deepEqual(await looks(), others);
  await s.run('edit.redo');
  assert.deepEqual(await looks(), first);

  // Another size is no new part.
  const { timeline } = await s.state();
  await box(0, { editing: timeline[0].id });
  assert.deepEqual(await looks(), first);

  // What a feature adds to a part changes nothing about its color.
  await s.feature('solid.box', { length: 9, width: 2, height: 2, corner: [0, 0, 0], operation: 'join' }, { name: 'Join' });
  const now = await looks();
  for (const [n, c] of Object.entries(now)) assert.equal(c, first[n]);
});

test('a copy looks like its part, and a part without a color stays as it is', async () => {
  await s.create('Copies');
  await box(0);
  await s.post('/api/appearance', { bodies: ['Part 1'], color: '#112233', opacity: 0.5 });
  await s.feature('solid.mirror', { bodies: ['Part 1'], plane: 'XZ' }, { name: 'Mirror' });
  assert.deepEqual(await looks(), { 'Part 1': '#112233', 'Part 2': '#112233' });
  await s.post('/api/appearance', { bodies: ['Part 1'], color: null });
  await box(20);
  const now = await looks();
  assert.equal(now['Part 1'], null);
  assert.ok(PART_COLORS.includes(now['Part 3']));
});

test('a file brought in gets a color where it has none', async () => {
  const id = await s.create('Files');
  await box(0);
  await s.post('/api/appearance', { bodies: ['Part 1'], color: null });
  const plain = await s.post('/api/file/export', { format: 'stl', name: 'plain' });
  const sent = await fetch(`${s.base}/d/${id}/api/upload?name=plain.stl`, { method: 'POST', headers: { cookie: s.cookie() }, body: fs.readFileSync(plain.path) });
  const { path: copy } = await sent.json();
  await s.post('/api/tabs/import', { path: copy, name: 'Import', file: 'plain.stl' });
  for (const c of Object.values(await looks())) assert.ok(PART_COLORS.includes(c), c);
});
