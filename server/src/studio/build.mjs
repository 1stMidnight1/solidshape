/** Making and changing features, with their hidden steps. */
import { pickColor } from '../colors.mjs';
import { desk } from '../desks.mjs';
import { readWires } from '../images.mjs';
import { LOOK } from '../twin.mjs';
import { activeTab, metaState, people, tm } from './base.mjs';
import { bringBack, forget, isHeld } from './held.mjs';
import { appearancesIn, countAndSize, lookAfter, placements } from './shapes.mjs';
import { faceSketches, fillIn, lightFile } from './state.mjs';
import { depthOf } from './steps.mjs';

/** A design knows only the materials that came with the engine; one of the user's own is defined in it before it is used. */
export async function bringMaterial(name, person) {
  const own = people.get(person?.id)?.materials.find((m) => m.name === name);
  if (!own) return;
  const here = (await desk.bridge.execute('material.list', {})).materials.find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (!here) await desk.bridge.execute('material.create', { name, density_g_cm3: own.density });
  else if (here.user && here.density_g_cm3 !== own.density) await desk.bridge.execute('material.edit', { material: name, density_g_cm3: own.density });
}

/** A point part of the way along a list of points. */
function alongPoints(pts, t) {
  const steps = pts.slice(1).map((p, i) => Math.hypot(...p.map((x, k) => x - pts[i][k])));
  let left = steps.reduce((a, b) => a + b, 0) * t;
  for (const [i, l] of steps.entries()) {
    if (left <= l && l > 0) return pts[i].map((x, k) => x + ((pts[i + 1][k] - x) * left) / l);
    left -= l;
  }
  return pts[pts.length - 1];
}

/** Curves of such a feature that happen to lie in the ground plane come as links in it; they are the feature all the same. */
export function markDrawn(detail) {
  for (const c of [...(detail?.curves || []), ...(detail?.points || [])]) c.used = true;
}
/** Draws the curves of a feature that is a sketch in space. */
async function drawSteps(br, steps) {
  const made = [];
  let failed = null;
  let wires = null;
  const places = (id, t) => {
    const pts = wires?.[id]?.pts;
    if (!pts) throw new Error('The curve it starts from has no points.');
    return alongPoints(pts, t);
  };
  for (const s of steps) {
    if (!wires && JSON.stringify(s.params).includes('"along"')) {
      const open = (await br.inspect())?.active_sketch;
      wires = readWires(await lightFile(br))[open];
    }
    try {
      const r = await br.execute(s.command, fillIn(s.params, made, places));
      made.push(Object.assign([...(r?.created?.wires || r?.wires || []), ...(r?.created?.curves || [])], { link: r?.link ?? r?.links?.[0]?.link }));
    } catch (e) {
      // Of a set of pairs, some may not meet.
      if (!s.may) throw e;
      failed = e;
      made.push([]);
    }
  }
  if (failed && !made.some((m) => m.length)) throw failed;
}

/**
 * Puts in what the hidden steps before a feature made: "@0" is the first of them, "@0*" the curves drawn in it, "@0!" the body it made, "@0!*" all of them.
 * A body that did not get the name it was to have, since the feature as it was still holds that, is found all the same.
 */
const fillParts = (value, parts) =>
  Array.isArray(value)
    ? value.flatMap((v) => {
        const [, n, bodies] = (typeof v === 'string' && /^@(\d+)(!?)\*$/.exec(v)) || [];
        return n ? parts[n]?.[bodies ? 'bodies' : 'curves'] || [] : [fillParts(v, parts)];
      })
    : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillParts(v, parts)]))
    : typeof value === 'string' && /^@\d+$/.test(value)
    ? parts[Number(value.slice(1))]?.feature ?? value
    : typeof value === 'string' && /^@\d+!$/.test(value)
    ? parts[Number(value.slice(1, -1))]?.bodies?.[0] ?? value
    : typeof value === 'string'
    ? parts.findLast((p) => p.asked === value)?.bodies[0] ?? value
    : value;

/** What can be used of a hidden step that is there already. A pattern also keeps the names of copies that it no longer makes. */
async function helperStep(br, id) {
  const { definition } = await br.execute('timeline.inspect', { feature: id });
  const there = new Set((await br.inspect()).bodies.map((b) => b.name));
  return { feature: id, bodies: (definition?.body_names || []).filter((n) => there.has(n)) };
}
/** What can be used of a helper sketch. */
async function helperSketch(br, id) {
  const d = await br.execute('sketch.inspect', { sketch: id });
  return { feature: id, curves: [...(d.wires || []), ...(d.curves || [])].map((c) => c.id) };
}
/** Runs the hidden steps of a feature; one with `draw` is a sketch. Each is noted in `parts` as soon as it is there. */
async function runParts(br, before, parts) {
  for (const s of before) {
    const r = await br.execute(s.command, fillParts(s.params, parts));
    if (!s.draw) {
      parts.push({ feature: r.feature, bodies: r.created_bodies || [], asked: s.params.body_name });
      continue;
    }
    parts.push({ feature: r.sketch });
    try {
      await drawSteps(br, s.draw);
    } finally {
      await br.execute('sketch.finish', {});
    }
    parts[parts.length - 1] = await helperSketch(br, r.sketch);
  }
}

/** Runs a feature: one command, a sketch in space, or a few commands of which the last one gives it its name. */
export async function runFeature(br, { command, params = {}, before = [], or, steps, setup = [] }, name) {
  for (const s of setup) await br.execute(s.command, s.params);
  if (steps) {
    const made = await br.execute('sketch.create3d', name ? { name } : {});
    try {
      await drawSteps(br, steps);
    } catch (e) {
      await br.execute('sketch.cancel', {}).catch(() => {});
      throw e;
    }
    await br.execute('sketch.finish', {});
    return { feature: made.sketch, created_bodies: [], parts: [] };
  }
  if (command === 'canvas.decal') {
    // The picture itself is no step of the timeline; the sketch that frames it is.
    const { height, ...rest } = params;
    const { canvas } = await br.execute(command, rest);
    try {
      // Without a height of its own it keeps the shape of the picture.
      if (height) await br.execute('canvas.edit', { canvas, height });
      const { sketch } = await br.execute('canvas.frame_sketch', { canvas, ...(name ? { name } : {}) });
      return { feature: sketch, canvas, created_bodies: [], parts: [] };
    } catch (e) {
      await br.execute('canvas.delete', { canvas }).catch(() => {});
      throw e;
    }
  }
  if (command === 'mesh.section_stack') {
    // No feature of its own, but ordinary sketches and extrudes in a folder.
    const r = await br.execute(command, params, { also: br === desk.bridge ? lookAfter('feature') : LOOK });
    if (name && r.group != null) await br.execute('timeline.rename_group', { group: r.group, name });
    return { ...r, created_bodies: r.bodies, parts: [] };
  }
  const parts = [];
  try {
    await runParts(br, before, parts);
    const run = (s) => br.execute(s.command, { ...fillParts(s.params, parts), ...(name ? { name } : {}) }, { also: br === desk.bridge ? lookAfter('feature') : LOOK });
    const r = await run({ command, params }).catch((e) => (or ? run(or).catch(() => Promise.reject(e)) : Promise.reject(e)));
    return { ...r, parts: parts.map((p) => p.feature), filled: fillParts(params, parts) };
  } catch (e) {
    // In the document itself all of it is taken back: see `takeBack`.
    if (parts.length && br !== desk.bridge) await br.execute('timeline.delete', { features: parts.map((p) => p.feature) }).catch(() => {});
    throw e;
  }
}

/** The simplified patterns of a design that take effect, in their order. */
const simplifiedIn = (design, meta) => (design?.timeline || []).filter((t) => meta.built[t.id]?.full && !t.suppressed && !t.error && !t.rolled_back);
export const isSimplified = (meta) => Object.values(meta?.built || {}).some((b) => b?.full);
/** Builds the copies of simplified patterns in a copy of a design, where they are otherwise only drawn. Tells whether there were any. */
export async function makeWhole(br, meta) {
  const was = await br.inspect();
  const due = simplifiedIn(was, meta);
  if (!due.length) return false;
  for (const t of due) {
    await br.execute('timeline.roll_to', { feature: t.id });
    await runFeature(br, meta.built[t.id].full).catch((e) => {
      throw new Error(`${t.name} could not be built with all its instances: ${e.message}`);
    });
  }
  await br.execute('timeline.roll_to', barOf(was));
  return true;
}

/** Gives features that follow a redrawn sketch in space the new names of its curves. */
async function followCurves(sketch, from, to) {
  const names = new Map(from.map((id, i) => [id, to[i]]).filter(([, id]) => id));
  if (!names.size || [...names].every(([a, b]) => a === b)) return;
  // A curve, or an end of one: "w1.start".
  const swap = (v) => v.replace(/^(w\d+)(?=$|\.(start|end)$)/, (id) => names.get(id) ?? id);
  const rename = (v, inside) => {
    if (Array.isArray(v)) return v.map((x) => rename(x, inside));
    if (v && typeof v === 'object') {
      const mine = [v.sketch, v.path_sketch].some((s) => s != null) ? Number(v.path_sketch ?? v.sketch) === sketch : inside;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'id' && typeof x === 'string' && mine ? x.replace(/:(.+)$/, (_, id) => `:${swap(id)}`) : rename(x, mine)]));
    }
    return inside && typeof v === 'string' ? swap(v) : v;
  };
  const order = ((await desk.bridge.inspect())?.timeline || []).map((t) => t.id);
  for (const id of order.slice(order.indexOf(sketch) + 1)) {
    const ui = tm().featureUi[id];
    if (ui) tm().featureUi[id] = { ...ui, sels: rename(ui.sels, false) };
    const built = tm().built[id];
    if (!built || built.steps) continue;
    const next = { ...built, params: rename(built.params, false), ...(built.full && { full: rename(built.full, false) }) };
    if (JSON.stringify(next) === JSON.stringify(built)) continue;
    await desk.bridge.execute('timeline.redefine', { feature: id, command: next.command, params: next.params }).catch(() => {});
    tm().built[id] = next;
  }
}

export function forgetLook(name) {
  tm().hiddenBodies.delete(name);
  delete tm().bodyColors[name];
  delete tm().bodyOpacity[name];
  delete tm().props[name];
  for (const c of tm().composites) c.bodies = c.bodies.filter((n) => n !== name);
}

/** Dialog values and looks go by name, so they follow a part or feature to its new one. */
export function carryName({ kind, id, from, to }, back) {
  if (back) [from, to] = [to, from];
  const meta = tm();
  if (kind === 'body')
    for (const t of metaState.tabs) for (const p of Object.values(t.picks || {})) if (p.key === activeTab().key) p.parts = p.parts?.map((n) => (n === from ? to : n)) ?? null;
  const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v === from ? to : v);
  const item = (s) => {
    if (kind === 'body') {
      if (s.body !== from) return s;
      const own = s.id === from || s.id?.startsWith(`${from}/`) || s.id?.startsWith(`${from}@`);
      return { ...s, body: to, ...(own ? { id: to + s.id.slice(from.length) } : {}), label: s.label === from ? to : s.label?.endsWith(` of ${from}`) ? s.label.slice(0, -from.length) + to : s.label };
    }
    if (s.feature !== id && !(s.kind === 'plane' && s.id === from)) return s;
    return { ...s, ...(s.id === from ? { id: to } : {}), label: s.label === from ? to : s.label?.endsWith(` of ${from}`) ? s.label.slice(0, -from.length) + to : s.label };
  };
  for (const [k, ui] of Object.entries(meta.featureUi)) meta.featureUi[k] = { ...ui, sels: Object.fromEntries(Object.entries(ui.sels || {}).map(([box, list]) => [box, list.map(item)])) };
  for (const [k, job] of Object.entries(meta.built)) if (job.params) meta.built[k] = { ...job, params: deep(job.params), ...(job.full && { full: deep(job.full) }) };
  if (kind === 'body') {
    for (const names of Object.values(meta.renamed)) for (const [k, v] of Object.entries(names)) if (v === from) names[k] = to;
    for (const look of [meta.bodyColors, meta.bodyOpacity, meta.props]) if (from in look) {
      look[to] = look[from];
      delete look[from];
    }
    if (meta.hiddenBodies.delete(from)) meta.hiddenBodies.add(to);
    if (meta.isolated) meta.isolated = meta.isolated.map((n) => (n === from ? to : n));
    for (const c of meta.composites) c.bodies = c.bodies.map((n) => (n === from ? to : n));
  } else if (meta.hiddenPlanes.delete(from)) meta.hiddenPlanes.add(to);
}

/** Something was renamed just now: what goes by its name follows, and undo takes that back as well. */
export async function noteRename(what) {
  tm().renames = tm().renames.filter((r) => r.on);
  tm().renames.push({ ...what, depth: depthOf(await desk.bridge.inspect()), on: true });
  carryName(what);
}

/** Parts of an assembly are named after their instances, so their names change along with those. `was`: where everything stood before. */
export async function followInstances(was) {
  const tell = (list) => {
    const count = new Map();
    return new Map(list.map((p) => [`${p.instance}:${count.set(p.instance, (count.get(p.instance) ?? 0) + 1).get(p.instance)}`, p.name]));
  };
  const [old, now] = [tell(was), tell((await placements(desk.bridge)).list)];
  const renamed = [...old].filter(([k, name]) => now.has(k) && now.get(k) !== name).map(([k, from]) => ({ kind: 'body', from, to: now.get(k) }));
  for (const [k, name] of old) if (!now.has(k)) forgetLook(name);
  if (!renamed.length) return;
  const depth = depthOf(await desk.bridge.inspect());
  tm().renames = tm().renames.filter((r) => r.on);
  for (const r of renamed) {
    tm().renames.push({ ...r, depth, on: true });
    carryName(r);
  }
}

/** Undo and redo of a rename. */
export function syncRenames(depth) {
  for (const r of [...tm().renames].reverse()) if (r.on && depth < r.depth) carryName(r, true), (r.on = false);
  for (const r of tm().renames) if (!r.on && depth >= r.depth) carryName(r), (r.on = true);
}

/**
 * Calls new bodies "Part 2" or "Surface 1"; the engine names them after the body or the profile they come from.
 * Parts of files and of other studios keep the names they come with.
 */
export async function nameParts(id, had, remade = []) {
  const { bodies: now = [], timeline = [] } = await desk.bridge.inspect();
  if (!now.some((b) => remade.includes(b.name) || !had.includes(b.name))) return;
  const names = new Map(now.map((b) => [b.name, b.name]));
  // Parts of features that wait keep their names, and so do deleted ones: Delete part finds them by name.
  const gone = timeline.filter((t) => t.type === 'RemoveFeature').map((t) => desk.bridge.execute('timeline.inspect', { feature: t.id }));
  const used = new Set([...now.map((b) => b.name), ...(tm().held?.names ?? []), ...(await Promise.all(gone)).flatMap((r) => r.definition?.bodies ?? [])]);
  const sizes = await countAndSize(desk.bridge, now.map((b) => b.name).filter((n) => remade.includes(n) || !had.includes(n)));
  const steps = [];
  for (const b of now) {
    const kind = sizes.get(b.name)?.volume_mm3 ? 'Part' : 'Surface';
    const plain = b.name.match(/^(Part|Surface) \d+$/)?.[1];
    if (remade.includes(b.name) ? !plain || plain === kind : had.includes(b.name) || plain) continue;
    let n = 1;
    while (used.has(`${kind} ${n}`)) n++;
    const name = `${kind} ${n}`;
    steps.push(['body.rename', { body: b.name, name }]);
    names.set(b.name, name);
    used.add(name);
    if (remade.includes(b.name)) {
      carryName({ kind: 'body', from: b.name, to: name });
      continue;
    }
    if (id != null) (tm().renamed[id] ??= {})[b.name] = name;
  }
  steps.push(...(await colorSteps(now.map((b) => b.name).filter((n) => !had.includes(n)), names)));
  await desk.bridge.run(steps, { also: lookAfter('feature') });
}

/** What colors the new parts `fresh`. Copies look like what they are copies of, and parts of a file as they do there. `names`: what they are called by then. */
async function colorSteps(fresh, names = new Map()) {
  if (!fresh.length) return [];
  const looks = await appearancesIn(desk.bridge);
  const bare = fresh.filter((n) => !looks.get(n)?.color);
  const used = ((await desk.bridge.inspect()).bodies || []).map((b) => looks.get(b.name)?.color?.toLowerCase()).filter(Boolean);
  const groups = new Map();
  for (const n of bare) {
    const color = pickColor(used);
    used.push(color);
    groups.set(color, [...(groups.get(color) ?? []), names.get(n) ?? n]);
  }
  return [...groups].map(([color, bodies]) => ['appearance.assign', { bodies, color, opacity: 1 }]);
}
/** Gives every part that was not there before a color. */
export async function colorParts(had) {
  const now = ((await desk.bridge.inspect())?.bodies || []).map((b) => b.name);
  await desk.bridge.run(await colorSteps(now.filter((n) => !had.includes(n))), { also: lookAfter('feature') });
}

/** A feature that names a body it makes itself, like a copy, finds it under the name it got since. */
function withNames(id, value) {
  const names = tm().renamed[id];
  if (!names) return value;
  const go = (v) => (Array.isArray(v) ? v.map(go) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)])) : typeof v === 'string' ? names[v] ?? v : v);
  return go(value);
}

/** Changes a feature made with `runFeature`, keeping its place and its id. When it fails, some of it may have been done: see `takeBack`. */
export async function changeFeature(id, job) {
  // The outline of a picked face is a sketch that the engine draws again for each change, and leaves the old one behind.
  const outlines = async () => {
    if (job.command === 'joint.create') return [];
    const all = await desk.bridge.execute('timeline.inspect', { features: [...(tm().parts[id] || []), id] }).catch(() => null);
    return (all?.features || []).flatMap((f) => faceSketches(f.definition));
  };
  const old = await outlines();
  const made = await remake(id, job);
  if (!old.length) return made;
  const now = await outlines();
  const there = new Set((await desk.bridge.inspect())?.timeline?.map((t) => t.id));
  const left = old.filter((s) => there.has(s) && !now.includes(s));
  if (left.length) await desk.bridge.execute('timeline.delete', { features: left }, { also: lookAfter('feature') }).catch(() => {});
  return made;
}
/** Undoes what was done of a change that was refused then. Nobody can redo it. */
export async function takeBack(depth) {
  const more = depthOf(await desk.bridge.inspect()) - depth;
  if (more <= 0) return;
  await desk.bridge.run(Array(more).fill(['edit.undo', {}]));
  tm().refused = depth;
}

/** Where the rollback bar stands, for rolling back to it. */
function barOf(design) {
  const line = design?.timeline || [];
  const n = line.findIndex((t) => t.rolled_back);
  return n < 0 ? { position: 'end' } : n ? { feature: line[n - 1].id } : { position: 0 };
}

/**
 * A feature that was set aside for a change before it comes back with what it is now. What it is made of has to be
 * there first; the feature itself, which is what takes long, stays aside until it has its new numbers.
 */
async function remake(id, job) {
  if (!isHeld(id)) return remakeNow(id, job);
  await bringBack(tm().parts[id] || []);
  const made = await remakeNow(id, job);
  await bringBack([...(tm().parts[id] || []), id]);
  forget(id);
  const error = (await desk.bridge.inspect()).timeline.find((t) => t.id === id)?.error;
  if (error) throw new Error(error);
  return made;
}

/**
 * Gives a feature that joins or cuts parts its new ones. The engine builds a feature to check it when it is
 * redefined, and once more when that is done. Without the parts there is nothing to build, so it only happens once.
 */
async function recombine(id, params, parts, then = []) {
  const all = [...new Set([...parts.map((p) => p.feature), id])];
  const aside = (suppressed) => ['timeline.suppress', { features: all, suppressed }];
  try {
    await desk.bridge.run([aside(true), ['timeline.redefine', { feature: id, command: 'solid.combine', params }]]);
  } catch {
    await desk.bridge.run([aside(false), ['timeline.redefine', { feature: id, command: 'solid.combine', params }]]);
  }
  await desk.bridge.run([aside(false), ...then], { also: lookAfter('feature') });
}

/** How a mesh that is converted or reduced gets its new values: the engine cannot redefine these two, but edit them. Also its part, where that goes by the mesh. */
export async function meshEdit(br, id, command, { body, replace_source: replace = command === 'mesh.convert', ...values }) {
  const { definition: was } = await br.execute('timeline.inspect', { feature: id });
  const solid = command === 'mesh.convert';
  const auto = (mesh, keep) => (keep ? `${mesh} ${solid ? 'Solid' : 'Reduced'}` : mesh);
  const from = was.body_names?.[0] ?? was.body;
  // One that was renamed keeps its name.
  const to = from === auto(was.body, solid ? Boolean(was.keep_mesh) : !was.replace_source) ? auto(body, !replace) : from;
  const set = { body, ...(solid ? { keep_mesh: !replace, repair: false } : { replace_source: replace, percentage: null, triangle_count: null }), ...values, ...(to !== from && { body_names: [to] }) };
  return { step: ['timeline.edit', { feature: id, set }], from, to };
}

async function remakeNow(id, job) {
  if (job.command === 'joint.create') {
    await desk.bridge.execute(job.again.command, job.again.params);
    // Limits have a command of their own.
    for (const [index, l] of (job.limits || []).entries()) await desk.bridge.execute('joint.limits', { joint: id, index, ...(l ? { min: l[0], max: l[1] } : {}) });
    return { joint: id };
  }
  if (job.again) return { ...(await desk.bridge.execute(job.again.command, job.again.params)), component: job.again.params.component };
  let { command, params = {}, before = [], or, steps, setup = [] } = withNames(id, job);
  for (const s of setup) await desk.bridge.execute(s.command, s.params);
  const redefine = async (parts = []) => {
    const run = async (s) => {
      const job = { command: s.command, params: fillParts(s.params, parts) };
      return desk.bridge.execute('timeline.redefine', { feature: id, ...job }, { also: lookAfter('feature') }).catch((e) => (/is not an? \S+ feature/.test(e.message) ? replaceFeature(id, job) : Promise.reject(e)));
    };
    const r = await run({ command, params }).catch((e) => (or ? run(or).catch(() => Promise.reject(e)) : Promise.reject(e)));
    return { ...r, filled: fillParts(params, parts) };
  };
  if (steps) {
    const old = await redraw(id, steps);
    const now = await desk.bridge.execute('sketch.inspect', { sketch: id });
    await followCurves(id, (old.wires || []).map((w) => w.id), (now.wires || []).map((w) => w.id));
    return { feature: id };
  }
  if (/^mesh\.(convert|reduce)$/.test(command)) {
    const { step, from, to } = await meshEdit(desk.bridge, id, command, params);
    await desk.bridge.execute(...step, { also: lookAfter('feature') });
    if (to !== from) carryName({ kind: 'body', from, to });
    return { feature: id, filled: params };
  }
  if (command === 'canvas.decal') {
    const made = await runFeature(desk.bridge, { command, params });
    if (tm().built[id]?.canvas != null) await desk.bridge.execute('canvas.delete', { canvas: tm().built[id].canvas }).catch(() => {});
    await desk.bridge.execute('timeline.delete', { features: [id] });
    return made;
  }
  const had = tm().parts[id] || [];
  const kinds = JSON.stringify(before.map((s) => [s.command, Boolean(s.draw)]));
  const flat = before.some((s) => s.draw && s.command !== 'sketch.create3d') || /"@\d+!/.test(JSON.stringify([before, params]));
  const line = async () => ((await desk.bridge.inspect())?.timeline || []).map((t) => t.id);
  const order = await line();
  const same = had.length === before.length && (tm().partKinds[id] ?? kinds) === kinds && had.every((x) => order.includes(x));
  // Bodies that are made anew do not have the names yet that the old ones were given.
  if (!same) ({ params = {}, before = [], or } = job);
  if (!same || flat) {
    const was = await desk.bridge.inspect();
    const roll = (position) => desk.bridge.execute('timeline.roll_to', { position });
    const parts = [];
    const clear = async () => {
      const gone = had.filter((x) => !parts.some((p) => p.feature === x));
      if (gone.length) await desk.bridge.execute('timeline.delete', { features: gone });
    };
    let r;
    if (!same) {
      await roll(order.indexOf(had[0] ?? id));
      await runParts(desk.bridge, before, parts);
    } else
      for (const [i, s] of before.entries()) {
        const at = (await line()).indexOf(had[i]);
        await roll(s.draw ? at : at + 1);
        if (s.draw) {
          await runParts(desk.bridge, [s], parts);
          continue;
        }
        // A step that is no sketch keeps its id, so that what comes after still finds the faces it made.
        await desk.bridge.execute('timeline.redefine', { feature: had[i], command: s.command, params: fillParts(s.params, parts) });
        parts.push(await helperStep(desk.bridge, had[i]));
      }
    const filled = fillParts(params, parts);
    // Changed and cleared up while it is rolled back, everything is worked out once instead of three times.
    if (!or && tm().built[id]?.command === command) {
      // The old steps go first: one of them may have used up a part that is needed now.
      if (!same) await clear();
      if (command === 'solid.combine') {
        if (same) await clear();
        await recombine(id, filled, parts, [['timeline.roll_to', barOf(was)]]);
      } else {
        await desk.bridge.execute('timeline.redefine', { feature: id, command, params: filled });
        if (same) await clear();
        await desk.bridge.execute('timeline.roll_to', barOf(was), { also: lookAfter('feature') });
      }
      const { error } = (await desk.bridge.inspect()).timeline.find((t) => t.id === id);
      if (error) throw new Error(error);
      r = { feature: id, filled };
    } else {
      await desk.bridge.execute('timeline.roll_to', barOf(was));
      r = await redefine(parts);
      await clear();
    }
    if (!same) {
      // The part that another step makes now keeps its name.
      const now = (await desk.bridge.inspect()).bodies.map((b) => b.name);
      const [lost, fresh] = [was.bodies.filter((b) => !now.includes(b.name)), now.filter((n) => !was.bodies.some((b) => b.name === n))];
      if (lost.length === 1 && fresh.length === 1) await desk.bridge.execute('body.rename', { body: fresh[0], name: lost[0].name });
    }
    (tm().partsWas[id] ??= []).push(had);
    tm().parts[id] = parts.map((p) => p.feature);
    tm().partKinds[id] = kinds;
    return r;
  }
  const change = async (upTo = async () => {}) => {
    const parts = [];
    for (const [i, s] of before.entries()) {
      await upTo(had[i]);
      if (s.draw) await redraw(had[i], s.draw);
      else await desk.bridge.execute('timeline.redefine', { feature: had[i], command: s.command, params: fillParts(s.params, parts) });
      parts.push(s.draw ? await helperSketch(desk.bridge, had[i]) : { feature: had[i] });
    }
    await upTo(id);
    return redefine(parts);
  };
  // One by one, many steps are not worked out again for each before them. It takes the engine twice as many, and it takes back only so many.
  const singly = before.length > 3 && before.length < 80;
  if (!before.length || (order.at(-1) === id && !singly) || or || tm().built[id]?.command !== command) return change();
  // What comes after is worked out once, not again for each step.
  const was = await desk.bridge.inspect();
  const roll = (feature) => desk.bridge.execute('timeline.roll_to', { feature });
  if (!singly) await roll(id);
  const r = await change(singly ? roll : undefined);
  await desk.bridge.execute('timeline.roll_to', barOf(was), { also: lookAfter('feature') });
  return r;
}

/** Puts a feature of another kind in the place of one, under the same id, so that what comes after still finds its faces. */
async function replaceFeature(id, { command, params }) {
  const was = await desk.bridge.inspect();
  const line = was?.timeline || [];
  const at = line.findIndex((t) => t.id === id);
  const old = await desk.bridge.execute('timeline.inspect', { feature: id });
  const worked = new Set(line.slice(at + 1).filter((t) => !t.error).map((t) => t.id));
  await desk.bridge.execute('timeline.roll_to', { position: at });
  let made;
  try {
    const { feature } = await desk.bridge.execute(command, params);
    made = await desk.bridge.execute('timeline.inspect', { feature });
    await desk.bridge.execute('timeline.delete', { features: [feature] });
  } finally {
    await desk.bridge.execute('timeline.roll_to', barOf(was));
  }
  const names = old.definition?.body_names;
  const def = { ...made.definition, type: made.type, id, name: line[at].name };
  if (names?.length && def.body_names) for (const k of ['body_names', 'requested_body_names']) def[k] = def.body_names.map((n, i) => names[i] ?? n);
  await desk.bridge.execute('timeline.delete', { features: [id] });
  await desk.bridge.execute('timeline.roll_to', { position: at });
  const r = await desk.bridge.execute('timeline.add', { feature: def });
  await desk.bridge.execute('timeline.roll_to', barOf(was));
  // What lost its hold on the shape looks for it again where it was picked.
  for (const t of (await desk.bridge.inspect())?.timeline || []) {
    const built = tm().built[t.id];
    if (t.error && worked.has(t.id) && built?.command) await desk.bridge.execute('timeline.redefine', { feature: t.id, command: built.command, params: built.params }).catch(() => {});
  }
  return { ...r, remade: names || [] };
}

/** Draws a sketch in space again. Gives it as it was. */
async function redraw(id, steps) {
  const old = await desk.bridge.execute('sketch.inspect', { sketch: id });
  await desk.bridge.execute('sketch.edit', { sketch: id });
  // Curves taken from the model go with their link; deleting the link by its id alone leaves them.
  if (old.links?.length) await desk.bridge.execute('sketch.remove_link', { links: old.links.map((l) => l.id) });
  const ids = (old.wires || []).filter((w) => !w.link).map((w) => w.id);
  if (ids.length) await desk.bridge.execute('sketch.delete', { entities: ids });
  try {
    await drawSteps(desk.bridge, steps);
  } catch (e) {
    await desk.bridge.execute('sketch.cancel', {}).catch(() => {});
    throw e;
  }
  await desk.bridge.execute('sketch.finish', {});
  return old;
}
