/** Builds every task by hand: do the tasks and their checks hold? */
import { hand, TASKS } from './tasks.mjs';
import { check, look, wanted } from './check.mjs';
import { open } from './mcp.mjs';

const server = await open();
for (const t of TASKS.filter((t) => !process.argv[2] || process.argv[2].split(',').includes(t.id))) {
  try {
    const want = await wanted(t, server.chat);
    let note = '';
    if (t.before) {
      const { use } = await server.chat();
      await use('create_document', { name: t.id });
      await t.before(hand(use));
      const is = await look(use);
      note = ` — before: ${is.parts.map((p) => p.volume)} ${is.broken.join('; ')}, ${is.features.length} features${t.answer ? '' : `; unchanged it fails: ${(await check(t, use, '', server.chat)).length > 0}`}`;
    }
    console.log(`${t.id}: ${want?.map((w) => w.parts.map((p) => p.volume).join(' + ')).join(' → ')}${t.volume == null ? ' (not checked on paper)' : ''}${note}`);
  } catch (e) {
    console.log(`${t.id}: WRONG ${e.message.slice(0, 600)}`);
  }
}
await server.stop();
process.exit(0);
