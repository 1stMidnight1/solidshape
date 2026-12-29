import assert from 'node:assert/strict';
import test from 'node:test';
import { rowsFrom } from '../../web/src/rows.ts';
import { Slots, encode } from '../src/cache.mjs';
import { SolidCraftBridge, WHOLE, findSolidCraftCli } from '../src/solidcraft-bridge.mjs';

const ALL = [WHOLE, ['parameters.list', {}], ['config.table', {}], ['timeline.inspect', { features: 'all' }], ['model.body_features', {}], ['model.threads', {}], ['appearance.list', {}]];

/** Without what differs from one time asking to the next. */
function plain([command], { document_id, revision, ...answer }) {
  if (command === 'model.body_features') answer.bodies = [...answer.bodies].sort((a, b) => (a.body < b.body ? -1 : 1));
  return answer;
}

test('what is remembered after a change is what the engine says', async () => {
  const { many, each } = SolidCraftBridge;
  // As if every design were a large one.
  Object.assign(SolidCraftBridge, { many: 0, each: 0 });
  const br = new SolidCraftBridge(findSolidCraftCli());
  const run = async (command, params = {}, times = 1) => {
    const result = await br.run(Array(times).fill([command, params]), { also: ALL });
    for (const q of ALL) assert.deepEqual(plain(q, (await br.ask([q]))[0]), plain(q, await br.call(...q)), `${command}: ${q[0]}`);
    return result;
  };
  const box = (name, corner, size, operation, more = {}) => run('solid.box', { name, corner, length: size[0], width: size[1], height: size[2], operation, ...more });
  try {
    await br.start();
    await run('file.new');
    await box('A', [0, 0, 0], [40, 10, 10], 'new_body', { body_name: 'Bar' });
    const cut = await box('B', [15, 0, 0], [5, 10, 10], 'cut');
    assert.equal((await br.ask([WHOLE]))[0].bodies.length, 2);
    // This one only touches along an edge, so it stays a part of its own, which goes by the features of both.
    await box('Apart', [240, 220, 0], [15, 10, 14], 'new_body');
    await box('Edge', [230, 230, 0], [10, 7, 14], 'join');
    await box('C', [0, 0, 20], [5, 5, 5], 'new_body');
    await run('body.rename', { body: 'Bar', name: 'Rod' });
    await run('timeline.edit', { feature: 'A', set: { height: '12' } });
    await run('edit.undo', {}, 3);
    await run('edit.redo', {}, 2);
    await run('edit.undo');
    await box('D', [50, 0, 0], [5, 5, 5], 'new_body');
    await run('timeline.rename', { feature: 'D', name: 'E' });
    await run('timeline.suppress', { features: [cut.feature], suppressed: true });
    const { sketch } = await run('sketch.create', { plane: 'XY', name: 'S' });
    await run('sketch.rectangle.two_point', { p0: [70, 0], p1: [80, 10] });
    await run('sketch.finish');
    await run('solid.extrude', { sketch, distance: 5, operation: 'new_body', name: 'F' });
    await run('parameters.add', { name: 'w', expression: '7' });
    await run('timeline.edit', { feature: 'F', set: { 'extent.distance': 'w' } });
    await run('parameters.change', { name: 'w', value: 9 });
    for (let i = 0; i < 9; i++) await run('edit.undo');
    for (let i = 0; i < 9; i++) await run('edit.redo');
    // Undo reached what it knew, and only the design itself was asked for.
    let asked = 0;
    const { call } = br;
    br.call = (...a) => (asked++, call.apply(br, a));
    await br.run([['edit.undo', {}]], { also: ALL });
    assert.equal(asked, 2);
  } finally {
    Object.assign(SolidCraftBridge, { many, each });
    await br.close();
  }
});

test('a long list is sent as what is new in it', () => {
  const slots = new Slots();
  const have = new Map();
  /** What a browser makes of an answer. */
  const receive = (rows, browser = 'b') => {
    const text = encode({ timeline: slots.get('timeline', rows), doc: {} }, browser);
    const { timeline, shapes } = JSON.parse(text);
    for (const [id, sent] of Object.entries(shapes)) have.set(Number(id), sent.$from ? rowsFrom(have.get(sent.$from), sent.$rows) : sent);
    assert.deepEqual(have.get(timeline), rows);
    return text.length;
  };
  const rows = Array.from({ length: 200 }, (_, id) => ({ id, name: `Feature ${id}`, inputs: [id, 'x'] }));
  const whole = receive(rows);
  assert.ok(receive([...rows, { id: 200, name: 'New' }]) < 300);
  assert.ok(receive(rows.map((r) => (r.id === 50 ? { ...r, name: 'Other' } : r))) < 300);
  assert.ok(receive(rows.filter((r) => r.id !== 7 && r.id !== 90)) < 300);
  assert.ok(receive([rows[199], ...rows.slice(0, 199)]) < 300);
  // Another window has nothing to build on, and one that missed a list gets the next in whole.
  assert.ok(receive(rows.slice(1), 'c') > whole / 2);
  receive(rows, 'c');
  assert.ok(receive(rows.slice(0, 190), 'b') > whole / 2);
  receive(rows.map((r) => ({ ...r, name: 'All' })), 'b');
  receive([], 'b');
});
