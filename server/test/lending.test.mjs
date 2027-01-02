import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { marksOf } from '../src/cache.mjs';
import { findEngine, reuses } from '../src/engine.mjs';
import { inFull } from '../src/files.mjs';
import { compact, entriesOf, entryOf, pack, unpack } from '../src/scfile.mjs';
import { SolidCraftBridge } from '../src/solidcraft-bridge.mjs';
import { about, alike, lend, shared } from '../src/solved.mjs';
import { startServer } from './run.mjs';
import { volume } from './window.mjs';

const dir = fs.mkdtempSync(path.join(inFull(os.tmpdir()), 'solidshape-lend-'));
const at = (name) => path.join(dir, `${name}.sc`);
let one, two;
before(async () => {
  [one, two] = [0, 1].map(() => new SolidCraftBridge(findEngine(), [dir]));
  await Promise.all([one.start(), two.start()]);
});
after(async () => {
  await Promise.all([one.close(), two.close()]);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

const box = (x, size = 10) => ['solid.box', { length: size, width: 10, height: 10, corner: [x, 0, 0], operation: 'new' }];
/** Saves what is open with its shapes as `name`, and as the history keeps it as `name-bare`. */
async function save(name) {
  await one.execute('file.save_as', { path: at(name), overwrite: true });
  fs.writeFileSync(at(`${name}-bare`), (await compact(at(name))).data);
}
const measure = async (br) => {
  const { bodies, timeline } = await br.inspect();
  const sizes = await br.ask(bodies.map((b) => ['inspect.measure', { bodies: [b.name] }]));
  return bodies.map((b, i) => [b.name, sizes[i].bodies[0].volume_mm3, sizes[i].bodies[0].bbox]).concat(timeline.map((t) => [t.id, t.name, t.error ?? null]));
};
/** Opens a state with shapes of another, and the same by itself in the other engine. */
async function both(name, from) {
  const marks = new Map(about(at(from)).ids.map((id) => [id, `${from}:${id}`]));
  const have = await lend(at(`${name}-bare`), at(from), at('lent'), marks);
  await Promise.all([one.execute('doc.open', { path: at('lent') }), two.execute('doc.open', { path: at(`${name}-bare`) })]);
  assert.deepEqual(await measure(one), await measure(two));
  const design = await one.inspect();
  const now = marksOf(one, design);
  // Those the engine took still have the mark they came with.
  return { have, taken: design.timeline.filter((t) => now.get(t.id) === `${from}:${t.id}`).length };
}

test('a state gets the shapes of another one for what both begin with', async () => {
  await one.execute('file.new', {});
  for (const step of [box(0), box(20), box(40), box(60)]) await one.execute(...step);
  await save('four');
  const ids = (await one.inspect()).timeline.map((t) => t.id);
  await one.execute('appearance.assign', { bodies: [(await one.inspect()).bodies[0].name], color: '#336699', opacity: 1 });
  await save('painted');
  await one.execute(...box(80));
  await save('five');
  await one.execute('timeline.edit', { feature: ids[2], length: 15 }).catch(() => one.execute('timeline.redefine', { feature: ids[2], command: 'solid.box', params: { ...box(40, 15)[1] } }));
  await save('changed');

  assert.ok(about(at('four')).engine);
  assert.equal(about(at('four-bare')).engine, null);
  // Only a colour is another one.
  assert.deepEqual(await both('painted', 'four'), { have: 4, taken: 4 });
  // One more at the end, and one less. The last one that is the same is built again with it.
  assert.deepEqual(await both('five', 'four'), { have: 3, taken: 3 });
  assert.deepEqual(await both('four', 'five'), { have: 4, taken: 4 });
  const [a, b] = ['changed', 'five'].map((n) => about(at(n)).rows);
  assert.equal(alike(a, b), 2);
  assert.equal(shared(a, b), 4);
  assert.deepEqual(await both('changed', 'five'), { have: 1, taken: 1 });
});

test('the engine builds everything itself where the shapes are not those of the design', async () => {
  const all = entriesOf(fs.readFileSync(at('four')));
  const model = JSON.parse(unpack(all.get('cache/model.json')));
  model.model.features[1].fingerprint = '0123456789abcdef';
  all.set('cache/model.json', entryOf('cache/model.json', Buffer.from(JSON.stringify(model))));
  fs.writeFileSync(at('wrong'), pack([...all.values()]));
  assert.deepEqual(await both('four', 'wrong'), { have: 4, taken: 0 });
});

test('an engine of our own takes up what it built before when another state is opened', { skip: !reuses() && 'the released engine runs here' }, async () => {
  const times = async (br) => new Map((await br.inspect()).timeline.map((t) => [t.id, t.ms]));
  for (const from of ['five-bare', 'five']) {
    await one.execute('file.new', {});
    await one.execute('doc.open', { path: at(from) });
    const was = await times(one);
    await one.execute('doc.open', { path: at('changed-bare') });
    await two.execute('doc.open', { path: at('changed-bare') });
    assert.deepEqual(await measure(one), await measure(two));
    // What is taken up keeps the time it took then.
    const now = await times(one);
    if (from === 'five-bare') assert.equal([...now].filter(([id, ms]) => ms && ms === was.get(id)).length, 4);
  }
});

test('looking back shows each state as it was and sends only what is new', async () => {
  // Every state that is looked at is kept.
  const s = await startServer({ env: { SOLIDSHAPE_KEEP: '0' } });
  try {
    await s.create('Looking back');
    const states = [];
    for (const step of [box(0), box(20), box(40)]) {
      const { state } = await s.run(...step);
      await new Promise((r) => setTimeout(r, 1300));
      states.push({ id: (await s.get('/api/history')).entries.at(-1).id, volume: volume(state), bodies: state.bodies.map((b) => [b.name, b.shape]) });
    }
    assert.deepEqual(states.map((x) => x.volume), [1000, 2000, 3000]);
    const show = async (id) => (await s.post('/api/history/show', { id })).state;
    for (const want of [states[1], states[0], states[2], states[1]]) {
      const state = await show(want.id);
      assert.equal(state.doc.viewing.id, want.id);
      assert.equal(volume(state), want.volume);
      // The parts are those the window has already.
      assert.deepEqual(state.bodies.map((b) => [b.name, b.shape]), want.bodies);
    }
    await assert.rejects(s.run(...box(60)), (e) => e.status === 423);
    // Of several clicks only the last one counts.
    const last = await Promise.all([states[2], states[0], states[1]].map(({ id }, i) => new Promise((r) => setTimeout(r, i * 60)).then(() => show(id))));
    assert.equal(last.at(-1).doc.viewing.id, states[1].id);
    assert.equal((await s.state()).doc.viewing.id, states[1].id);
    const main = await show(null);
    assert.equal(main.doc.viewing ?? null, null);
    assert.equal(volume(main), 3000);
    assert.deepEqual(main.bodies.map((b) => [b.name, b.shape]), states[2].bodies);
    // Restored, it can be worked on, and what is new is not mistaken for anything old.
    const back = (await s.post('/api/history/restore', { id: states[1].id })).state;
    assert.equal(volume(back), 2000);
    const { state } = await s.run(...box(40, 5));
    assert.equal(volume(state), 2500);
    assert.equal(volume(await show(states[2].id)), 3000);
    assert.equal(volume(await show(null)), 2500);
  } finally {
    await s.stop();
  }
});
