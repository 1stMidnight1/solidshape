/**
 * Solved shapes, lent from one state of a design to another.
 *
 * The history keeps designs without their shapes, as those take a hundred times the room. To show an old state the engine
 * would have to build every feature again. But mostly a state close to it is there with its shapes: the present one, or
 * one that was looked at before. The features both begin with give the same shapes, so the old state gets them from there.
 *
 * Nothing depends on this being right. The engine has a fingerprint of each feature and everything before it, and where
 * the one that comes with a shape is another it builds the whole design itself.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { tagOf } from './cache.mjs';
import { entriesOf, entryOf, pack, unpack, writeWhole } from './scfile.mjs';

const MODEL = 'cache/model.json';
const BODIES = 'cache/bodies.bin';
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');

/**
 * What has to be the same besides the features. All else a design holds is either in the fingerprints, like the parameters
 * and the settings for sheet metal, or has nothing to do with shapes. Where parts of other designs are placed is in there
 * too, but the engine has more rules for it than can be followed here.
 */
const HOLD = ['format', 'certify_geometry', 'components', 'occurrences', 'assembly', 'body_components', 'body_offsets'];

/** The engine tells a zero from a negative one, which comparing them here would not. */
const designIn = (entry) => JSON.parse(String(unpack(entry)).replace(/(?<=[:,[])-0(?:\.0+)?(?=[,\]}])/g, '-1e-300'));
/** One mark for each feature: what it is and whether it is built at all. */
function rowsOf(design) {
  const marker = design.marker ?? Infinity;
  return design.features.map((f, i) => sha(JSON.stringify([f, i >= marker])).slice(0, 24));
}
/** Where a linked file is does not matter, what is in it does. */
function restOf(design) {
  const links = Object.entries(design.links ?? {}).map(([id, { path, ...link }]) => [id, link]);
  return sha(JSON.stringify([links, HOLD.map((k) => design[k])]));
}

const known = new Map();
/**
 * What is in a file, or null if it cannot be read: { ids, rows, rest, engine }. `engine` is the build that solved the shapes in
 * it, null without any. Another build does not take them.
 */
export function about(file) {
  const s = fs.statSync(file, { throwIfNoEntry: false });
  if (!s) return null;
  const was = known.get(file);
  if (was?.time === s.mtimeMs && was.size === s.size) return was.is;
  let is = null;
  try {
    const all = entriesOf(fs.readFileSync(file));
    const design = designIn(all.get('document.json'));
    const solved = all.has(MODEL) && all.has(BODIES);
    is = { ids: design.features.map((f) => f.id), rows: rowsOf(design), rest: restOf(design), engine: solved ? engineOf(unpack(all.get(MODEL), 1 << 18)) ?? engineOf(unpack(all.get(MODEL))) : null };
  } catch {}
  known.delete(file);
  known.set(file, { time: s.mtimeMs, size: s.size, is });
  if (known.size > 300) known.delete(known.keys().next().value);
  return is;
}
const engineOf = (model) => String(model).match(/"evaluation":"([^"]+)"/)?.[1] ?? null;

/** How many features two states begin with alike. */
export function alike(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}
/** How many they have in common wherever those stand. */
export function shared(a, b) {
  const has = new Set(b);
  return a.filter((row) => has.has(row)).length;
}

/**
 * Writes the design in `file` to `to`, with the shapes of `from` for the features both begin with. Each feature gets a
 * time of its own by which its build can be told later, see `tagOf`; `marks` are those of the features in `from`.
 * Gives how many features have their shapes.
 */
export async function lend(file, from, to, marks) {
  const [a, b] = (await Promise.all([file, from].map((f) => fs.promises.readFile(f)))).map(entriesOf);
  const text = unpack(a.get('document.json'));
  const design = designIn(a.get('document.json'));
  const model = JSON.parse(unpack(b.get(MODEL)));
  const same = alike(rowsOf(design), rowsOf(designIn(b.get('document.json'))));
  const marker = design.marker ?? Infinity;
  const records = design.features.map((f, i) => {
    if (i >= same) return { fingerprint: '0'.repeat(16), id: f.id, ms: 0, results: {}, skipped: Boolean(f.suppressed) || i >= marker };
    const mark = marks?.get(f.id);
    return { ...model.model.features[i], ...(mark && { ms: tagOf(mark) }) };
  });
  // The engine looks at the fingerprint of every feature up to the first without a shape, and only it can tell that of a
  // new one. So the last of the old ones is built again along with those.
  let have = same;
  if (same < records.length) {
    have = records.slice(0, same).findLastIndex((r) => !r.skipped && !r.errored);
    if (have < 0) return 0;
    delete records[have].state;
  }
  model.model.features = records;
  delete model.model.doc_fingerprint;
  model.document = sha(text);
  const own = [...a.values()].filter((e) => !e.name.startsWith('cache/'));
  await writeWhole(to, pack([...own, entryOf(MODEL, Buffer.from(JSON.stringify(model)), 1), b.get(BODIES)]));
  return have;
}
