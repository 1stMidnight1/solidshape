/** The triangles, faces and edges of parts, read from the engine as they are needed. */
import fs from 'node:fs';
import path from 'node:path';
import { Shape, findRough, findShape, keepRough, keepShape, nextId } from '../cache.mjs';
import { desk, desks } from '../desks.mjs';
import { classifyBodyGeometry, guessGeometry, readStl, sizeOfMesh, unplace } from '../geometry.mjs';
import { PARAMETERS, WHOLE } from '../solidcraft-bridge.mjs';
import { restSorting, sortApart } from '../sorting.mjs';
import { activeTab, homeOf, isDrawing, tm } from './base.mjs';
import { collectFullState } from './state.mjs';
import { isCut, readPendingMeta, tabOf } from './tabs.mjs';
import { broadcast } from './windows.mjs';

/** Questions about the design after a change, asked along with it. */
export function lookAfter(command) {
  if (isDrawing()) return [WHOLE, ['parameters.list', {}], ['config.table', {}], ['timeline.inspect', { features: 'all' }], ['drawing.inspect', {}]];
  const drawing = desk.sketch != null && /^sketch\./.test(command) && !/^sketch\.(create|create3d|finish|cancel|edit|open|redefine)$/.test(command);
  // Curves and points bring no sizes with them, so the list of those is still good.
  if (drawing && desk.bridge.memo.has(PARAMETERS) && /^sketch\.(line|point|circle|arc|ellipse|conic)(\.|$)/.test(command)) return [WHOLE, ['timeline.inspect', { features: [desk.sketch] }], ['sketch.inspect', {}]];
  if (drawing) return [WHOLE, ['parameters.list', {}], ['timeline.inspect', { features: [desk.sketch] }], ['sketch.inspect', {}]];
  const opens = desk.sketch != null || /^sketch\.(create|create3d|edit|open|redefine)$/.test(command);
  return [WHOLE, ['parameters.list', {}], ['config.table', {}], ['timeline.inspect', { features: 'all' }], ['model.body_features', {}], ['model.threads', {}], ['appearance.list', {}], ...(opens ? [['sketch.inspect', {}]] : [])];
}

/**
 * The parts in one of the engines. What was read before comes from memory, whichever engine it was read from.
 * With `soon`, parts that take long to read come as their triangles only, marked `rough`. With `probe` nothing is
 * read: `open` tells what would be.
 */
/** In an assembly: what the parts are, and where each instance of them stands: { name, of, place, instance }. */
export async function placements(br) {
  const [tree] = await br.ask([['component.list', { compact: true, bodies: true }]]);
  const root = tree?.components.find((c) => c.id === 0)?.children ?? [];
  const list = [];
  const components = (tree?.components || []).filter((c) => c.id !== 0);
  // The first instance of a component has the plain names.
  for (const c of components) c.occurrences.forEach((o, i) => list.push(...c.bodies.map((of) => ({ name: i ? `${of} (${o.name})` : of, of, place: o.transform?.flat() ?? null, instance: o.id, component: c.id }))));
  const instances = components.flatMap((c) => c.occurrences.map((o) => ({ id: o.id, component: c.id, name: o.name, grounded: o.grounded })));
  instances.sort((a, b) => root.indexOf(a.id) - root.indexOf(b.id));
  return { list, instances, components };
}
/** Part -> where its first instance stands. The engine gives faces and edges there, but triangles where they were drawn. */
const homes = (placed) => new Map(placed.list.filter((p) => p.name === p.of).map((p) => [p.of, p.place]));

/** The parts of an assembly, each where its instance stands and in the colour it has in its own studio. */
async function snapshotAssembly(br, includeHidden, read, options) {
  const placed = await placements(br);
  const r = await snapshotBodiesFrom(br, true, read, { ...options, placed });
  if (options.probe) return r;
  const looks = await appearancesIn(br);
  const shapes = new Map(r.bodies.map((b) => [b.name, b]));
  const sources = tm().sources;
  for (const key of new Set(Object.values(sources))) if (tabOf(key)) await readPendingMeta(tabOf(key));
  const alone = placed.list.some((p) => tm().isolated?.includes(p.name)) ? tm().isolated : null;
  const bodies = placed.list.flatMap(({ name, of, place, instance, component }) => {
    const shape = shapes.get(of);
    if (!shape) return [];
    const from = tabOf(sources[component])?.meta;
    const plain = of.replace(/ \(\d+\)$/, '');
    const own = looks.get(of);
    const color = tm().bodyColors[name] || own?.color || from?.bodyColors[plain] || null;
    return [{ ...shape, name, place, instance, visible: includeHidden || isShown(name, alone), color, opacity: tm().bodyOpacity[name] ?? (own?.color ? own.opacity : from?.bodyOpacity[plain]) ?? 1 }];
  });
  return { ...r, bodies };
}

export async function snapshotBodiesFrom(br, includeHidden = false, read = readShapes, { soon = false, probe = false, placed = null, only = null } = {}) {
  if (!placed && activeTab().type === 'assembly') return snapshotAssembly(br, includeHidden, read, { soon, probe });
  const design = await br.inspect();
  const home = placed && homes(placed);
  const names = home ? [...home.keys()] : (design.bodies || []).map((b) => b.name).filter(Boolean);
  if (!names.length) return { design, bodies: [], open: [] };
  const alone = names.some((n) => tm().isolated?.includes(n)) ? tm().isolated : null;
  const marks = desk.twin.marks(br, design);
  const { makers, threads } = await makersOf(br, design, marks);
  const looks = await appearancesIn(br);
  // Parts go by the features they come from. A feature can make several, and only some of them may be changed later or
  // be gone, so the name says which one it is; after a new name the part is read again.
  const keyOf = (made, own, name, marked) => JSON.stringify([homeOf(), made.map(marked), name, own]);
  const taken = br === desk.bridge ? desk.twin.taken : null;
  const found = new Map();
  let open = [];
  const look = () => {
    open = [];
    for (const name of names) {
      const made = makers.get(name);
      const own = threads.filter((t) => t.body === name).map(({ body, ...t }) => t);
      if (!made?.length) {
        open.push({ name, key: null, threads: own, home: home?.get(name) });
        continue;
      }
      const key = keyOf(made, own, name, (id) => marks.get(id));
      let known = findShape(key);
      // The preview before this change has read it already.
      // Only for as long as the feature is that build: the first look is right after the change.
      const mine = taken && made.includes(taken.first) && (taken.own ??= marks.get(taken.first)) === marks.get(taken.first);
      const both = mine || (br === desk.bridge && desk.twin.ok && desk.twin.opened);
      if (!known && mine) {
        known = findShape(keyOf(made, own, name, (id) => (id === taken.first ? taken.mark : marks.get(id))));
        if (known) keepShape(key, known);
      }
      if (known) found.set(name, known);
      else open.push({ name, key, threads: own, mine, both, home: home?.get(name) });
    }
  };
  look();
  if (probe) return { design, open };
  const quick = async (list) => {
    const have = new Map(list.map((b) => [b.key, findRough(b.key)]));
    const missing = list.filter((b) => !have.get(b.key));
    for (const [i, b] of (missing.length ? await readQuickly(br, missing) : []).entries()) {
      have.set(missing[i].key, b);
      keepRough(missing[i].key, b);
    }
    return list.map((b) => ({ ...have.get(b.key), name: b.name, ...(soon && { rough: true }) }));
  };
  if (read === readQuickly) {
    for (const b of await quick(open.filter((b) => b.key))) found.set(b.name, b);
    open = open.filter((b) => !b.key);
  }
  // Of the others it is enough that they are there.
  if (only) {
    for (const b of open) if (!only.includes(b.name)) found.set(b.name, { ...roughOf(b, null), rough: true });
    open = open.filter((b) => only.includes(b.name));
  }
  if (soon && open.length) {
    for (const b of await quick(open.filter((b) => b.key && !desk.faceCount.has(b.name)))) desk.faceCount.set(b.name, b.shape.faces.length);
    const slow = open.filter((b) => b.key);
    if (slow.reduce((ms, b) => ms + readingTime(b.name), 0) > 40) {
      for (const b of await quick(slow)) found.set(b.name, b);
      open = open.filter((b) => !b.key);
    }
  }
  // It is still being read.
  if (desk.reading && open.some((b) => b.mine)) {
    await desk.reading.catch(() => {});
    look();
  }
  // Parts that are in both engines are read by both, half of them each.
  const half = open.filter((b) => b.both).slice(0, open.length >> 1);
  const rest = open.filter((b) => !half.includes(b));
  const parts = await Promise.all([rest.length ? read(br, rest) : [], half.length ? desk.copy.runSerial(() => read(desk.copy, half)).catch(() => read(br, half)) : []]);
  for (const b of parts.flat()) found.set(b.name, b);
  return { design, open: [], bodies: names.map((name) => ({ ...found.get(name), name, isMesh: found.get(name)?.isMesh ?? meshedBy(design, makers.get(name)), visible: includeHidden || isShown(name, alone), ...lookOf(name, looks) })) };
}

const isShown = (name, alone) => !tm().hiddenBodies.has(name) && (!alone || alone.includes(name));

/**
 * Part -> { color, opacity, faces }, as the design says: a colour of its own, of its component or of the file it came
 * from. Colours that come with a material are left out: here a material says what a part weighs, not how it looks.
 */
export async function appearancesIn(br) {
  if (br.looks) return br.looks;
  const { revision } = br;
  const all = await br.execute('appearance.list').catch(() => null);
  const looks = new Map();
  const put = (name, { color, opacity }) => looks.set(name, { ...looks.get(name), color, opacity });
  if (all) {
    for (const d of all.in_design || []) for (const name of d.imported_bodies || []) put(name, d);
    for (const [name, d] of Object.entries(all.bodies || {})) put(name, d);
    // Coloured faces and components are few, and only a question about each part tells what comes of them.
    const partly = new Set((all.in_design || []).flatMap((d) => [...(d.faces || []), ...(d.imported_faces || [])].map((f) => f.body)));
    if (all.components?.length) for (const b of (await br.inspect()).bodies || []) if (!all.bodies?.[b.name]) partly.add(b.name);
    const names = [...partly].filter(Boolean);
    const ofMaterial = new Set((all.in_design || []).flatMap((d) => d.material_bodies || []));
    for (const answer of names.length ? await br.ask(names.map((body) => ['appearance.list', { body }])) : []) {
      const one = answer?.body;
      if (!one) continue;
      if (one.appearance && !ofMaterial.has(one.name)) put(one.name, one.appearance);
      const faces = Object.fromEntries((one.faces || []).filter((f) => f.appearance).map((f) => [f.face, f.appearance.color]));
      if (Object.keys(faces).length) looks.set(one.name, { opacity: 1, color: null, ...looks.get(one.name), faces });
    }
  }
  if (revision === br.revision) br.looks = looks;
  return looks;
}
/** Documents once kept colours outside the design; those hold until the part gets a new one. */
const lookOf = (name, looks) => {
  const own = looks.get(name);
  const color = own?.color ?? tm().bodyColors[name] ?? null;
  return { color, opacity: (own?.color ? own.opacity : tm().bodyOpacity[name]) ?? 1, ...(own?.faces && { faceColors: own.faces }) };
};

/** An imported mesh that is no solid yet: one surface of triangles, without edges. */
const looksMeshed = (faces, edges) => faces.length > 0 && !edges.length && faces.every((f) => f.exact === false && f.surface_type === 'other');
/** The same before its faces are known, by the features it comes from. */
function meshedBy(design, made = []) {
  const types = new Map((design.timeline || []).map((t) => [t.id, t.type]));
  const own = made.map((id) => types.get(id));
  return own.some((t) => t === 'MeshFeature' || t === 'MeshReduceFeature') && !own.includes('MeshConvertFeature');
}

const NO_SHAPE = new Shape({ faces: [], edges: [], threads: [] }, { positions: [], triangles: [], triFaceIds: [], sides: [], lines: [] });

/** The engine hands over this many triangles at most. Larger parts go through a file. */
const MOST = 16384;
/** `chord`: how far it may be off a round face, in mm. Otherwise that goes by the size of the part. */
async function largeMesh(br, name, chord = null) {
  const file = path.join(path.dirname(desk.syncFile), `mesh-${nextId()}.stl`);
  try {
    await br.execute(chord ? 'file.export' : 'file.save_mesh', { path: file, bodies: [name], flat_faces: 'compact', curved_faces: 'chord', ...(chord && { chord }) });
    return readStl(await fs.promises.readFile(file));
  } catch {
    return null;
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

const meshKey = (body) => `model.mesh${JSON.stringify({ body })}`;
/** Triangles of parts. They stay in the engine's memory until the next change, like its other answers. */
async function readMeshes(br, names) {
  const question = (body) => ['model.mesh', { body }];
  const direct = names.filter((n) => !desk.tooLarge.has(n));
  const got = new Map((await br.ask(direct.map(question))).map((m, i) => [direct[i], m]));
  for (const n of names) {
    let mesh = got.get(n) ?? br.memo.get(question(n)[0] + JSON.stringify(question(n)[1]));
    if (!mesh) {
      const was = desk.tooLarge.has(n);
      desk.tooLarge.add(n);
      mesh = await largeMesh(br, n);
      // It may have become simple since, and is drawn like any other then.
      const plain = was && mesh?.triangles.length <= MOST && (await br.ask([question(n)]))[0];
      if (plain) {
        desk.tooLarge.delete(n);
        mesh = plain;
      } else br.keep(question(n), mesh);
    }
    got.set(n, mesh);
  }
  return names.map((n) => got.get(n));
}

/** How far triangles are off round faces in parts that are not large, and how many there may be for that in those that are. */
const CHORD = 0.05;
const DENSE = 700000;
/** A closer tolerance for a large part, if its own shows small holes with a few sides only; each step takes twice the triangles. */
function closer({ positions, triangles }) {
  const { min, max } = boundsOf(positions);
  const own = Math.hypot(...max.map((x, k) => x - min[k])) * 2e-4;
  let steps = Math.ceil(Math.log2(own / CHORD) / 2 - 1e-9);
  while (steps > 0 && triangles.length * 2 ** steps > DENSE) steps--;
  return steps > 0 ? Math.max(CHORD, own / 4 ** steps) : null;
}
/** The quick look at a large part is a coarse one. Here it is taken again, closer, and shown before its faces are read, which takes much longer. */
async function readCloser(group, valid) {
  const br = desk.bridge;
  let better = false;
  for (const b of group) {
    const { name, key } = b;
    const mesh = key && desk.tooLarge.has(name) && (desk.largeMeshes.get(key) ?? br.memo.get(meshKey(name)));
    const chord = mesh && !mesh.close && closer(mesh);
    if (!chord) continue;
    const take = (from) => valid() && largeMesh(from, name, chord);
    const fine = desk.twin.ok && valid() ? await desk.twin.use(() => take(desk.copy), { reads: true, aside: true }).catch(() => null) : await br.runSerial(() => take(br));
    if (!valid()) return false;
    if (!fine) continue;
    fine.close = true;
    desk.largeMeshes.set(key, fine);
    br.keep(['model.mesh', { body: name }], fine);
    keepRough(key, roughOf(b, fine));
    better = true;
  }
  if (better) await showCloser(valid);
  return valid();
}

/** Milliseconds for a face, roughly. */
const QUESTIONS = [['model.faces', 1], ['model.edges', 1.5], ['inspect.measure', 1]];
/** Parts with more faces than this get their size from the triangles: the engine can take minutes for an exact volume. */
const MANY_FACES = 500;
/** What the engine says of the size of parts, given how many faces each has. A surface has no volume. */
async function sizesOf(br, names, counts) {
  const large = names.filter((_, i) => counts[i] > MANY_FACES);
  const small = names.filter((n) => !large.includes(n));
  const sizes = new Map((await br.ask(small.map((n) => ['inspect.measure', { bodies: [n] }]))).map((r, i) => [small[i], r?.bodies?.[0] ?? {}]));
  for (const [i, m] of (large.length ? await readMeshes(br, large) : []).entries()) {
    const { closed, volume_mm3, ...size } = m ? sizeOfMesh(m.positions, m.triangles) : {};
    sizes.set(large[i], { ...size, ...(isSolid(large[i], closed) && { volume_mm3 }) });
  }
  return sizes;
}
/** Name -> size of parts that were not read yet. */
export const countAndSize = async (br, names) => sizesOf(br, names, (await br.ask(names.map((body) => ['model.faces', { body }]))).map((r) => r?.faces.length ?? 0));
/** A large mesh may have tiny gaps, which make no surface of a part. */
const isSolid = (name, closed) => closed || (desk.volumes.has(name) ? desk.volumes.get(name) != null : desk.tooLarge.has(name) && !/^Surface/.test(name));
const readingTime = (name) => 5 + 3.5 * (desk.faceCount.get(name) ?? 0);

/**
 * Reads parts in steps of some 40 ms, so that nothing else has to wait long. `valid` tells before each whether it is
 * still worth it. The answers stay in the engine's memory, for `readShapes`. The preview engine answers for the main
 * one while the two are in step, so that the next change does not wait at all.
 */
export async function readInSteps(br, names, valid) {
  const left = names.flatMap((name) => QUESTIONS.filter(([command]) => command !== 'inspect.measure' || !(desk.faceCount.get(name) > MANY_FACES)).map(([command, each]) => ({ ms: each * (desk.faceCount.get(name) ?? 5), question: [command, command === 'inspect.measure' ? { bodies: [name] } : { body: name }] })));
  // Taking a preview away and putting it back for a step takes time too, and is only worth it for as much reading.
  let room = 40;
  while (left.length) {
    const step = [];
    let ms = 0;
    do {
      ms += left[0].ms * pace;
      step.push(left.shift().question);
    } while (left.length && ms + left[0].ms * pace < room);
    let took = 0;
    const ask = async (from) => {
      const t0 = performance.now();
      const answers = await from.ask(step);
      took = performance.now() - t0;
      return answers;
    };
    if (br === desk.bridge && desk.twin.ok && valid()) {
      const answers = await desk.twin
        .use(
          () => {
            room = Math.max(40, Math.min(150, 2 * desk.twin.shift));
            return ask(desk.copy);
          },
          { reads: true, aside: true }
        )
        .catch(() => []);
      if (!valid()) return false;
      step.forEach((question, i) => answers[i] && br.keep(question, answers[i]));
    }
    // Only what is not known yet is asked.
    else if (!(await br.runSerial(async () => valid() && (await ask(br), true)))) return false;
    if (!(await br.runSerial(async () => valid() && (await br.ask(step), true)))) return false;
    if (ms > 5) pace = Math.max(0.05, Math.min(2, pace * (0.6 + 0.4 * Math.min(4, took / ms))));
  }
  return true;
}
/** Reads parts whose answers are there already. Only that takes the engine; the work on them does not hold up a change. */
async function readAside(group, valid) {
  const parts = await desk.bridge.runSerial(async () => valid() && askShapes(desk.bridge, group));
  if (!parts) return false;
  for (const part of parts) partOf(part, await shapeApart(part), valid());
  return valid();
}
/** How long the engine really takes to answer, of what `QUESTIONS` says. */
let pace = 1;

/** Sends everyone the same state again, with what was read since. */
async function showCloser(valid, whole = false) {
  const state = await desk.bridge.runSerial(() => valid() && collectFullState(whole));
  if (state) broadcast({ type: 'state', state }, null, { closer: true });
  return Boolean(state);
}

/** Reads in full what a state had to show by its triangles, and sends it to everyone. */
export async function refine() {
  desk.wanted = true;
  if (desk.refining) return;
  desk.refining = true;
  try {
    while (desk.wanted) {
      desk.wanted = false;
      if (desk.reading) await desk.reading.catch(() => {});
      const { at, open } = await desk.bridge.runSerial(async () => ({ open: (await snapshotBodiesFrom(desk.bridge, false, readShapes, { probe: true })).open, at: desk.bridge.revision }));
      const valid = () => desk.bridge.revision === at;
      // Small parts come first. A group is kept as soon as it is read, so that a change in between loses little.
      open.sort((a, b) => readingTime(a.name) - readingTime(b.name));
      let shown = performance.now();
      let fine = true;
      while (fine && open.length) {
        const group = [open.shift()];
        for (let ms = readingTime(group[0].name); open.length && (ms += readingTime(open[0].name)) < 150; ) group.push(open.shift());
        fine = (await readCloser(group, valid)) && (await readInSteps(desk.bridge, group.map((b) => b.name), valid)) && (await readAside(group, valid));
        if (!fine || !open.length || performance.now() - shown < 1000) continue;
        await showCloser(valid);
        shown = performance.now();
      }
      if (!(fine && (await showCloser(valid, true)))) {
        desk.wanted = true;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  } catch (e) {
    console.warn('[Parts]', e.message);
  } finally {
    desk.refining = false;
    if (!desks.some((d) => d.refining)) restSorting();
  }
}

/** Reads parts: { name, key, threads } each. Those with a key are remembered under it. */
export async function readShapes(br, list) {
  return (await askShapes(br, list)).map((part) => partOf(part, shapeOf(part)));
}

/** What the engine says of these parts. */
async function askShapes(br, list) {
  const names = list.map((b) => b.name);
  for (const { name, key } of list) if (desk.largeMeshes.has(key) && !br.memo.has(meshKey(name))) br.keep(['model.mesh', { body: name }], desk.largeMeshes.get(key));
  const meshes = await readMeshes(br, names);
  const read = await br.ask(names.flatMap((body) => [['model.faces', { body }], ['model.edges', { body }]]));
  const faceLists = names.map((_, i) => read[2 * i]?.faces || []);
  const sizes = await sizesOf(br, names, faceLists.map((f) => f.length));
  return names.map((name, i) => {
    let [mesh, faces, edges] = [meshes[i], faceLists[i], read[2 * i + 1]?.edges || []];
    const { home } = list[i];
    if (home) {
      [faces, edges] = [unplace(home, faces), unplace(home, edges)];
      if (mesh && desk.tooLarge.has(name)) mesh = { ...mesh, positions: mesh.positions.map((p) => unplace(home, p)) };
    }
    const threads = list[i].threads.filter((t) => faces.some((f) => isCut(f, t)));
    return { ...list[i], mesh: mesh && { positions: mesh.positions ?? [], triangles: mesh.triangles ?? [] }, faces, edges, threads, size: sizes.get(name) };
  });
}
const shapeOf = ({ mesh, faces, edges, threads }) => (mesh ? new Shape({ faces, edges, threads }, { ...mesh, ...classifyBodyGeometry(mesh.positions, mesh.triangles, faces, edges) }) : NO_SHAPE);
/** The same without holding up everything else. */
async function shapeApart(part) {
  if (!(part.mesh?.triangles.length > 3000)) return shapeOf(part);
  const mesh = await sortApart(part.mesh, part.faces, part.edges).catch(() => null);
  if (!mesh) return shapeOf(part);
  return new Shape({ faces: part.faces, edges: part.edges, threads: part.threads }, mesh);
}
function partOf({ name, key, home, mesh, faces, edges, size }, shape, now = true) {
  const body = { name, isMesh: looksMeshed(faces, edges), volumeMm3: size.volume_mm3 ?? null, areaMm2: size.area_mm2 ?? null, bounds: home ? (size.bbox && isSquare(home) ? boundsOf([size.bbox.min, size.bbox.max].map((p) => unplace(home, p))) : mesh && boundsOf(mesh.positions)) ?? null : size.bbox ?? null, shape };
  if (key && mesh) keepShape(key, body);
  if (key) desk.largeMeshes.delete(key);
  if (now) {
    desk.faceCount.set(name, faces.length);
    desk.volumes.set(name, body.volumeMm3);
  }
  return body;
}

/** Turned by quarters only, so that a box stays one. */
const isSquare = (m) => [0, 1, 2, 4, 5, 6, 8, 9, 10].every((k) => Math.min(Math.abs(m[k]), Math.abs(Math.abs(m[k]) - 1)) < 1e-9);
export const boundsOf = (points) => ({ min: [0, 1, 2].map((k) => points.reduce((m, p) => Math.min(m, p[k]), Infinity)), max: [0, 1, 2].map((k) => points.reduce((m, p) => Math.max(m, p[k]), -Infinity)) });

/** How a part looks by its triangles. */
function roughOf({ name, key, threads, home }, mesh) {
  // Exporting it again for the full reading would take the engine as long once more.
  if (key && mesh && desk.tooLarge.has(name)) desk.largeMeshes.set(key, mesh);
  let { positions = [], triangles = [] } = mesh ?? {};
  if (home && desk.tooLarge.has(name)) positions = positions.map((p) => unplace(home, p));
  const { faces, triFaceIds, sides, volume, closed } = guessGeometry(positions, triangles);
  return { name, volumeMm3: isSolid(name, closed) ? volume : null, areaMm2: null, bounds: null, shape: new Shape({ faces, edges: [], threads }, { positions, triangles, triFaceIds, sides, lines: [] }) };
}
/**
 * Reads parts by their triangles: how they look, and nothing else. When both engines have just opened the same file, each
 * takes the next few parts as soon as it is free.
 */
export async function readQuickly(br, list) {
  const done = new Map();
  const left = [...list];
  for (const b of list) if (tm().large.includes(b.name)) desk.tooLarge.add(b.name);
  left.sort((a, b) => desk.tooLarge.has(b.name) - desk.tooLarge.has(a.name));
  const few = br === desk.bridge && list.length > 1 && list.every((b) => b.both) ? Math.min(8, Math.ceil(list.length / 12)) : list.length;
  const work = async (from) => {
    while (left.length) {
      const some = left.splice(0, desk.tooLarge.has(left[0].name) ? 1 : few);
      const meshes = await readMeshes(from, some.map((b) => b.name));
      for (const [i, b] of some.entries()) {
        if (from !== br) br.keep(['model.mesh', { body: b.name }], meshes[i]);
        done.set(b, roughOf(b, meshes[i]));
      }
    }
  };
  await Promise.all([work(br), few < list.length && desk.copy.runSerial(() => work(desk.copy)).catch(() => {})]);
  // What the second engine took and did not finish.
  const missing = list.filter((b) => !done.has(b));
  if (missing.length) for (const [i, mesh] of (await readMeshes(br, missing.map((b) => b.name))).entries()) done.set(missing[i], roughOf(missing[i], mesh));
  const large = list.filter((b) => desk.tooLarge.has(b.name) && (br.memo.get(meshKey(b.name))?.triangles.length ?? 0) > MOST).map((b) => b.name);
  tm().large = [...tm().large.filter((n) => !list.some((b) => b.name === n)), ...large];
  for (const key of desk.largeMeshes.keys()) {
    if ([...desk.largeMeshes.values()].reduce((n, m) => n + m.triangles.length, 0) <= 600000) break;
    desk.largeMeshes.delete(key);
  }
  return list.map((b) => done.get(b));
}

/** Part -> the features that made and changed it, and the threads. Asked again when a feature other than the open sketch was built. */
async function makersOf(br, design, marks) {
  const built = JSON.stringify([br.loaded?.n, design.bodies.map((b) => b.name), [...marks].filter(([id]) => id !== design.active_sketch).map(([, m]) => m)]);
  if (br.makers?.built !== built) {
    const [r, t] = await br.ask([['model.body_features', {}], ['model.threads', {}]]);
    br.makers = { built, makers: new Map((r?.bodies || []).map((b) => [b.body, b.features.map((f) => f.id)])), threads: t?.threads || [] };
  }
  return br.makers;
}

/**
 * Resolved frames of construction planes. SolidCraft has no read command for them, so the
 * preview worker rehearses a sketch on each plane and reads its frame.
 */
export async function resolvePlaneFrames(planes) {
  const frames = {};
  const names = [];
  for (const { name, key } of planes) {
    const was = desk.planeFrames.get(name);
    if (was?.key === key) frames[name] = was.frame;
    else names.push(name);
  }
  if (!names.length) return frames;
  try {
    await desk.twin.wait(async (d) => {
      desk.twin.ahead = true;
      const probe = (list) => desk.copy.rehearse([...(d.active_sketch != null ? [['sketch.finish', {}]] : []), ...list.flatMap((name) => [['sketch.create', { plane: name, name: '_frame_probe' }], ['sketch.inspect', {}], ['sketch.cancel', {}]])]);
      const skip = d.active_sketch != null ? 1 : 0;
      for (let rest = names; rest.length; ) {
        const { results } = await probe(rest);
        const good = Math.floor((results.length - skip) / 3);
        rest.slice(0, Math.max(0, good)).forEach((name, i) => {
          const sk = results[skip + 3 * i + 1];
          frames[name] = sk?.world_plane || sk?.plane || null;
        });
        // The next one did not work; go on after it.
        if (good < rest.length) frames[rest[Math.max(0, good)]] = null;
        rest = rest.slice(Math.max(0, good) + 1);
      }
    });
  } catch {
    // Plane frames are display-only; the document itself is unaffected.
  }
  desk.planeFrames = new Map(planes.map(({ name, key }) => [name, { key, frame: frames[name] }]));
  return frames;
}

/** Features along with their hidden steps, in the order of the timeline. */
export const withHelpers = (ids) => ids.flatMap((id) => [...withHelpers(desk.helpersOf.get(Number(id)) || []), id]);
