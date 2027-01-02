import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { readZip } from '../src/scfile.mjs';
import { startServer } from './run.mjs';

let s;
before(async () => (s = await startServer()));
after(() => s?.stop());

const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const PAINT = '#211e1e';
/** New parts have a color already, so only the one given here counts. */
const colored = (file) =>
  Object.entries(JSON.parse(readZip(file).get('document.json')().toString()).appearances?.bodies ?? {})
    .filter(([, a]) => `#${a.color.map((v) => v.toString(16).padStart(2, '0')).join('')}` === PAINT)
    .map(([name]) => name)
    .sort();
/** The parts with a color in the state of the first tab that the history goes on from. */
function kept() {
  const history = path.join(s.dir, 'history');
  const now = path.join(history, fs.readdirSync(history, { recursive: true }).find((f) => f.endsWith('now.json')));
  return colored(path.join(path.dirname(now), `${JSON.parse(fs.readFileSync(now, 'utf8')).studios[0].mark}.sc`));
}

test('every color stays in what is saved, also in a document with several tabs that was opened again', async () => {
  const id = await s.create('Paint');
  for (let i = 0; i < 2; i++) await s.feature('solid.box', { length: 5, width: 5, height: 5, corner: [i * 10, 0, 0], operation: 'new_body' }, { name: `Box ${i}` });
  const first = (await s.state()).tabs[0];
  await s.post('/api/tabs/create', {});
  await s.post('/api/tabs/switch', { id: first.id });
  // The file is written after six seconds without a change, and the history once more after that.
  await rest(9000);
  await s.stop({ keep: true });
  s = await startServer({ dir: s.dir });
  s.turn(id);
  const state = await s.state();
  assert.equal(state.tabs.find((t) => t.id === state.activeTabId).name, first.name);
  const done = [];
  for (const { name } of state.bodies) {
    await s.post('/api/appearance', { bodies: [name], color: PAINT, opacity: 1, gesture: `look-${name}` });
    done.push(name);
    await rest(10000);
    assert.deepEqual(kept(), done, `after ${name}`);
    assert.deepEqual((await s.state()).bodies.filter((b) => b.color === PAINT).map((b) => b.name), done);
  }
});
