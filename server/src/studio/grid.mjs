/**
 * Patterns in a sketch with more copies than the engine takes in one: a row, and a pattern of that row in the second
 * direction, or round the center an arc, and a pattern of that arc. Windows see one pattern, under the name of the first.
 */
import { desk } from '../desks.mjs';
import { WAYS, tm } from './base.mjs';
import { patternsIn } from './state.mjs';

const MOST = 500;
const RECT = 'sketch.pattern.rectangular';
const ROUND = 'sketch.pattern.circular';
const OWN = new Set(['sketch', 'entities', 'count', 'spacing', 'count2', 'spacing2', ...WAYS]);
const whole = (v) => (/^\s*\d+\s*$/.test(String(v)) ? Number(v) : NaN);
const LOOK = ['sketch.inspect', {}];

/** What a pattern copied has become: itself and its copies. */
function withCopies(entities, before, after) {
  const known = new Set(before.curves.map((c) => c.id));
  const from = new Set(entities.map(String));
  const points = after.points || [];
  const copied = (after.constraints || []).filter((k) => k.type === 'pattern_point' && from.has(String(points[k.p]?.id))).map((k) => String(points[k.q].id));
  return [...new Set([...from, ...after.curves.filter((c) => !known.has(c.id)).map((c) => String(c.id)), ...copied])];
}

/** Tries steps without keeping them. */
async function rehearse(steps) {
  const { results, failed } = await desk.bridge.rehearse(steps);
  if (failed || results.length < steps.length) throw new Error(failed?.error || 'The CAD engine refused this.');
  return results;
}

/** Round a center: arcs of the same length one after the other, and one by one what is left at the end. */
async function roundSteps(params, first, before) {
  const { count: n, angle } = params;
  const turn = Math.abs(angle - 360) < 1e-9 ? 360 / n : angle / (n - 1);
  const arcs = Math.ceil(n / MOST);
  const each = Math.floor(n / arcs);
  const copy = (entities, count, step) => [ROUND, { ...params, entities, count, angle: step * (count - 1) }];
  const row = [...first, copy(params.entities, each, turn)];
  const seen = await rehearse([...row, LOOK]);
  const steps = [...row, copy(withCopies(params.entities, before, seen.at(-1)), arcs, turn * each)];
  for (let i = arcs * each; i < n; i++) steps.push(copy(params.entities, 2, turn * i));
  await rehearse(steps);
  return steps;
}
async function roundGrid(params, before) {
  if (params.pattern == null) {
    const { entities, center, count, angle = 360, reversed, ...rest } = params;
    const n = whole(count);
    if (!(n > MOST) || typeof angle !== 'number' || Object.keys(rest).some((k) => k !== 'sketch')) return null;
    const own = { entities: [entities].flat(), center, count: n, angle, reversed: Boolean(reversed) };
    return { steps: await roundSteps(own, [], before), before };
  }
  const id = String(params.pattern);
  const now = patternsIn(before, desk.sketch).find((p) => p.id === id);
  const n = whole(params.count);
  if (!now || !(n > 1) || Object.keys(params).some((k) => !['sketch', 'pattern', 'count'].includes(k))) return null;
  if (n <= MOST && now.counts[0] <= MOST) return null;
  // The engine lets go of a pattern whose curves another one copies, so all of it is made again.
  const points = before.points || [];
  const { ids, source } = tm().patterns[desk.sketch][id];
  const links = before.constraints.filter((k) => k.type === 'pattern_point' && ids.includes(k.id));
  const copied = new Set(links.map((k) => String(points[k.q].id)));
  const ends = (c) => [c.start, c.end, c.center, ...(c.points || [])].filter((p) => p != null).map(String);
  const curves = before.curves.filter((c) => ends(c).length && ends(c).every((p) => copied.has(p)));
  const inCurves = new Set(before.curves.flatMap(ends));
  const entities = [...curves.map((c) => String(c.id)), ...[...copied].filter((p) => !inCurves.has(p))];
  const turn = links.filter((k) => k.p === links[0].p).map((k) => k.angle).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  const deg = (Math.abs(turn) * 180) / Math.PI;
  const angle = Math.abs(deg * now.counts[0] - 360) < 1e-6 ? 360 : deg * (now.counts[0] - 1);
  const own = { entities: source.map(String), center: String(points[links[0].center].id), count: n, angle, reversed: turn < 0 };
  const clear = [['sketch.delete', { entities }]];
  const steps = n > MOST ? await roundSteps(own, clear, before) : [...clear, [ROUND, own]];
  if (n <= MOST) await rehearse(steps);
  return { steps, before, source: own.entities };
}

/**
 * The commands for a pattern of the open sketch that needs two, or null where the engine does it with the one it was asked for.
 * They were tried, so that none is left alone when a later one fails.
 */
export async function gridSteps(command, params) {
  if ((command !== RECT && command !== ROUND) || desk.sketch == null) return null;
  const before = await desk.bridge.execute(...LOOK);
  if (command === ROUND) return roundGrid(params, before);
  if (params.pattern == null) {
    const [n, m] = [whole(params.count), whole(params.count2 ?? 1)];
    if (!(n * m > MOST) || n > MOST || m > MOST || Object.keys(params).some((k) => !OWN.has(k))) return null;
    const { count2, spacing2, direction2, dir2, reversed2, alignment2, ...row } = params;
    const entities = [params.entities].flat();
    const seen = await rehearse([[RECT, row], LOOK]);
    const steps = [[RECT, row], [RECT, { ...params, entities: withCopies(entities, before, seen[1]), count: 1 }]];
    await rehearse(steps);
    return { steps, before };
  }
  const id = String(params.pattern);
  const now = patternsIn(before, desk.sketch).find((p) => p.id === id);
  if (!now || Object.keys(params).some((k) => !['sketch', 'pattern', 'count', 'count2'].includes(k))) return null;
  const [n, m] = [whole(params.count ?? now.counts[0]), whole(params.count2 ?? now.counts[1])];
  if (!(n >= 1 && m >= 1) || n > MOST || m > MOST) return null;
  if (now.rows == null ? n * m <= MOST : n === now.counts[0]) return now.rows == null ? null : { steps: [[RECT, { pattern: now.rows, count2: m }]], before, id };
  // The engine lets go of a pattern whose curves another one copies, so the second is made again.
  const { ids, way, source } = tm().patterns[desk.sketch][id];
  const [first, second] = [false, true].map((far) => before.constraints.find((k) => k.type === 'pattern_spacing' && k.pattern === ((far && now.rows) || id) && Boolean(k.second) === far));
  if (!second || !first) return null;
  const cut = now.rows == null ? [[RECT, { pattern: id, count: n, count2: 1 }]] : [[RECT, { pattern: now.rows, count2: 1 }], [RECT, { pattern: id, count: n }]];
  const seen = await rehearse([...cut, LOOK]);
  const row = seen.at(-1);
  const points = row.points || [];
  // Everything the row consists of now, not only what is new.
  const from = new Set(source.map(String));
  const ends = (c) => [c.start, c.end, c.center, ...(c.points || [])].filter((p) => p != null).map(String);
  for (const c of row.curves) if (from.has(String(c.id))) ends(c).forEach((p) => from.add(p));
  const to = new Set(row.constraints.filter((k) => k.type === 'pattern_point' && ids.concat(seen.at(-2).constraints ?? [], seen.at(-2).created?.constraints ?? []).includes(k.id) && from.has(String(points[k.p]?.id))).map((k) => String(points[k.q].id)));
  const inCurves = new Set(row.curves.flatMap(ends));
  const entities = [...source, ...row.curves.filter((c) => !from.has(String(c.id)) && ends(c).length && ends(c).every((p) => to.has(p))).map((c) => String(c.id)), ...[...to].filter((p) => !inCurves.has(p))];
  const steps = [
    ...cut,
    [RECT, { ...(way ?? { reversed: now.steps[0] < 0, reversed2: now.steps[1] < 0 }), entities, count: 1, spacing: first.expression, count2: m, spacing2: second.expression }],
  ];
  await rehearse(steps);
  return { steps, before, id, text: second.id };
}

/** The answer to all of them together, as the engine gives it for one. */
export async function gridResult({ before, id, steps, source }, result) {
  const after = await desk.bridge.execute(...LOOK);
  const fresh = (key) => {
    const old = new Set((before[key] || []).map((x) => x.id));
    return (after[key] || []).filter((x) => !old.has(x.id));
  };
  const made = fresh('constraints');
  const sized = (k) => k.type === 'pattern_spacing';
  const left = new Set(after.constraints.map((k) => k.id));
  const pattern = id ?? made.find((k) => sized(k) && !k.second)?.pattern ?? result.pattern;
  return {
    ...result,
    pattern,
    ...(source && { source }),
    constraints: made.map((k) => k.id),
    created: { curves: fresh('curves').map((c) => c.id), points: fresh('points').map((p) => p.id), constraints: made.filter((k) => !sized(k)).map((k) => k.id), dimensions: made.filter(sized).map((k) => k.id) },
    /** Sizes and constraints on copies that were made again went with them. */
    lost: steps.length > 1 && (id != null || source) ? before.constraints.filter((k) => !String(k.type).startsWith('pattern_') && !left.has(k.id)).length : 0,
  };
}
