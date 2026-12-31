/** Whether a document holds what was asked for. */
import { hand } from './tasks.mjs';

const nums = (t) => t.split(',').map(Number);
/** The parts as the tools tell of them. */
export async function look(use) {
  const text = await use('get_overview');
  const parts = [...text.matchAll(/^ {2}part:(.+?) — volume ([\d.]+) mm³, box \(([^)]+)\) to \(([^)]+)\)/gm)].map((m) => ({ name: m[1], volume: Number(m[2]), box: [nums(m[3]), nums(m[4])] }));
  if (parts.length) {
    const mass = await use('mass_properties', { approximate: false });
    for (const p of parts) {
      const line = mass.split('\n').find((l) => l.startsWith(`${p.name}: `)) ?? '';
      p.area = Number(/area ([\d.]+)/.exec(line)?.[1]);
      p.center = nums(/center of mass \(([^)]+)\)/.exec(line)?.[1] ?? '');
    }
  }
  const features = /Features of .*?:\n((?: {2}.*\n?)*)/.exec(text)?.[1].trimEnd().split('\n').filter(Boolean) ?? [];
  return { parts: parts.sort((a, b) => b.volume - a.volume), features, broken: features.filter((l) => l.includes('ERROR')) };
}
const off = (a, b, most) => a.some((x, i) => !(Math.abs(x - b[i]) <= most));
/** What is wrong, in words; nothing if it is right. */
export function compare(is, want, { loose = false, names } = {}) {
  const bad = [];
  if (is.broken.length) bad.push(`error in ${is.broken.join('; ')}`);
  if (is.parts.length !== want.parts.length) return [...bad, `${is.parts.length} parts, not ${want.parts.length}`];
  const [rel, abs] = loose ? [0.02, 0.05] : [0.001, 0.02];
  want.parts.forEach((w, i) => {
    const p = is.parts[i];
    if (Math.abs(p.volume - w.volume) > rel * w.volume) bad.push(`volume ${p.volume}, not ${w.volume}`);
    if (off(p.box.flat(), w.box.flat(), abs)) bad.push(`box ${JSON.stringify(p.box)}, not ${JSON.stringify(w.box)}`);
    if (Math.abs(p.area - w.area) > 3 * rel * w.area) bad.push(`area ${p.area}, not ${w.area}`);
    if (off(p.center, w.center, loose ? 1 : 0.05)) bad.push(`center of mass ${p.center}, not ${w.center}`);
  });
  if (names) for (const n of names) if (!is.parts.some((p) => p.name.toLowerCase() === n.toLowerCase())) bad.push(`no part is called ${n}`);
  return bad;
}
const known = new Map();
/** What it should be, built by hand once. */
export async function wanted(task, chat) {
  if (!task.ref) return null;
  if (!known.has(task.id)) {
    const made = [];
    for (const v of [undefined, task.set]) {
      if (made.length && !v) break;
      const { use } = await chat();
      await use('create_document', { name: `ref ${task.id}` });
      await task.ref(hand(use), v);
      made.push(await look(use));
      if (task.set === undefined) break;
    }
    [task.volume, task.after].forEach((v, i) => {
      if (v == null) return;
      const sum = made[i].parts.reduce((n, p) => n + p.volume, 0);
      if (Math.abs(sum - v) > 1e-4 * v + 0.05) throw new Error(`${task.id}: built by hand it has ${sum} mm³, on paper ${v}`);
    });
    known.set(task.id, made);
  }
  return known.get(task.id);
}
export async function check(task, use, said, chat) {
  const want = await wanted(task, chat);
  const is = await look(use);
  let bad;
  if (task.near) {
    const [p] = is.parts;
    bad = is.broken.length ? [`error in ${is.broken.join('; ')}`] : is.parts.length !== 1 ? [`${is.parts.length} parts, not 1`] : [];
    if (p && !(p.volume >= task.near.volume[0] && p.volume <= task.near.volume[1])) bad.push(`volume ${p.volume}, not ${task.near.volume.map(Math.round).join(' to ')}`);
    if (p && off(p.box.flat(), task.near.box.flat(), task.near.within)) bad.push(`box ${JSON.stringify(p.box)}`);
  } else bad = compare(is, want[0], task);
  if (task.features && is.features.length > task.features) bad.push(`${is.features.length} features, not ${task.features}`);
  for (const a of task.answer ?? []) if (!a.test(said)) bad.push(`the answer lacks ${a}`);
  if (task.set && !bad.length) {
    try {
      await use('variables', { set: Object.entries(task.set).map(([name, value]) => ({ name, value })) });
      bad.push(...compare(await look(use), want[1], task).map((b) => `after changing the variables: ${b}`));
    } catch (e) {
      bad.push(`the variables: ${e.message.slice(0, 200)}`);
    }
  }
  return bad;
}
