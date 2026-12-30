import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Twin } from '../src/twin.mjs';

/** Enough of an engine to see who uses it when. It holds the name of a design. */
function engine(holds) {
  let queue = Promise.resolve();
  return {
    holds,
    revision: 1,
    memo: new Map(),
    done: 0,
    opened: 0,
    runSerial(fn) {
      const next = queue.then(fn);
      queue = next.catch(() => {});
      return next;
    },
    inspect: async function () {
      return { revision: this.revision, timeline: [{ id: 1, name: this.holds }], bodies: [] };
    },
    execute: async function () {
      this.opened++;
      this.holds = 'document';
    },
    run: async () => {},
  };
}
const soon = () => new Promise((r) => setTimeout(r, 5));

test('whoever waits for the second engine while it is lent out finds the document in it', async () => {
  const [main, copy] = [engine('document'), engine('nothing')];
  let saved = 0;
  const twin = new Twin(main, copy, 'file', async () => void saved++);
  const lend = () =>
    twin.use(
      async () => {
        await soon();
        copy.holds = 'something else';
        await soon();
      },
      { lend: true }
    );
  const look = () => twin.use(async () => copy.holds);
  const [, a, b, , c] = await Promise.all([lend(), look(), look(), lend(), look()]);
  assert.deepEqual([a, b, c], ['document', 'document', 'document']);
  // Once for the first, and once after each time it was lent out.
  assert.deepEqual([copy.opened, saved], [3, 3]);
  await look();
  assert.equal(copy.opened, 3);
});

test('a copy that turns out to be different is loaded again, once', async () => {
  const [main, copy] = [engine('document'), engine('nothing')];
  const twin = new Twin(main, copy, 'file', async () => {});
  await twin.use(async () => {});
  copy.holds = 'something else';
  assert.deepEqual(await Promise.all([1, 2].map(() => twin.use(async () => copy.holds))), ['document', 'document']);
  assert.equal(copy.opened, 2);
});
