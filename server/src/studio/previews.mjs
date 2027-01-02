/** Previews, made by the second engine. */
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { marksOf, rememberFile } from '../cache.mjs';
import { desk, thisDesk } from '../desks.mjs';
import { readImages } from '../images.mjs';
import { stride } from '../pace.mjs';
import { STUDIOS_KEY as STUDIOS_METADATA_KEY } from '../scfile.mjs';
import { LOOK } from '../twin.mjs';
import { UPLOAD_DIR, activeTab, isDrawing } from './base.mjs';
import { markDrawn, meshEdit, runFeature } from './build.mjs';
import { factsOf, noteRev } from './saving.mjs';
import { readInSteps, readQuickly, readShapes, snapshotBodiesFrom } from './shapes.mjs';
import { addWires, lightFile } from './state.mjs';

/** Lets an engine write its design, with all its shapes unless it is to be `bare`, and with the list of tabs if one is given. */
async function writeShapes(br, file, list = null, bare = false) {
  const t0 = performance.now();
  // Writing down what is there already is no step, and the undo after it would take back the last change instead.
  if (holds(await br.inspect(), list)) list = null;
  if (list) await br.run([['document.metadata.set', { key: STUDIOS_METADATA_KEY, value: list }]], { also: LOOK });
  try {
    await br.execute('file.save_as', { path: file, overwrite: true, ...(bare && { cache: false, preview: false }) });
  } finally {
    if (list) await br.run([['edit.undo', {}]], { also: LOOK }).catch(() => desk.twin.drop('the list of tabs stayed in it'));
  }
  if (!bare) desk.saveTook = performance.now() - t0;
}
/** Whether a design has the list of tabs in it. The engine may give the fields in another order. */
const holds = (design, list) => !list || isDeepStrictEqual(design.metadata?.[STUDIOS_METADATA_KEY], JSON.parse(JSON.stringify(list)));

/** The preview engine writes the tab at this desk while everybody goes on. Saving the document takes it from there. With `inside` a job of the main engine waits for it. */
export async function writeAhead(list = null, { bare = false, inside = false } = {}) {
  const d = thisDesk();
  let is = null;
  const now = await (inside ? d.bridge.inspect() : d.bridge.runSerial(() => d.bridge.inspect()));
  if (written(d, false)?.list === JSON.stringify(list) && (bare || !d.ahead.bare)) return;
  await d.twin[inside ? 'wait' : 'use'](
    async () => {
      d.ahead = null;
      await writeShapes(d.copy, d.aheadFile, list, bare);
      d.ahead = is;
    },
    {
      // With the list to put in, a preview that stands cannot be put back.
      aside: holds(now, list),
      first: (design) => {
        noteRev(d.tab, design);
        is = { tab: d.tab, load: d.tab.load, revision: design.revision, facts: factsOf(d.tab), list: JSON.stringify(list), marks: marksOf(d.bridge, design), bare };
      },
    }
  );
}
/** What was written ahead for a desk, if its tab is still the same. With `older` it may lack the last changes. */
export const written = (d, older) => (d.ahead && d.ahead.tab === d.tab && d.ahead.load === d.tab.load && (older || d.ahead.revision === d.bridge.revision) ? d.ahead : null);

/** Brings the sync file up to date with the document, from inside a job of the main engine. */
export async function syncPreviewFile(br = isDrawing() ? desk.bridge : null, list = null) {
  const d = await desk.bridge.inspect();
  let revKey = `${activeTab().id}:${d.revision};`;
  const noted = br || holds(d, list) ? '' : JSON.stringify(list);
  if (noted ? desk.synced === revKey + noted : desk.synced?.startsWith(revKey)) return;
  revKey += noted;
  if (br) await writeShapes(br, desk.syncFile);
  else await desk.twin.wait(() => writeShapes(desk.copy, desk.syncFile, list));
  desk.synced = revKey;
  rememberFile(desk.syncFile, marksOf(desk.bridge, d));
}

/** For jobs that change the copy in ways undo may not take back. It loads the document again after them. */
export const onLoan = (fn) =>
  desk.twin.use(
    async (d) => {
      if (d.active_sketch != null) await desk.copy.execute('sketch.finish', {}).catch(() => {});
      return fn(d);
    },
    { lend: true }
  );

/**
 * Live B-rep preview on the isolated worker: the user's document, undo stack and dirty flag are
 * never touched. `ghost` runs the same shape as its own body, for the translucent tool volume that
 * Add, Remove and Intersect show.
 */
export async function computePreview(job, seat) {
  const mine = ++seat.preview;
  const late = () => mine !== seat.preview;
  return desk.twin.use(
    async (d) => {
      if (late()) return { stale: true };
      const answer = await runPreview(job, d, late);
      if (desk.twin.standing) desk.twin.standing.by = seat;
      return answer;
    },
    { keep: true }
  );
}

async function runPreview({ command, params = {}, again = null, always = false, name = null, before = [], or, steps, setup, editing = null, finalPreview = false, ghost = null, iso = 0, exact = iso > 0 }, d, late) {
  const br = desk.copy;
  // A sketch that is open would be finished by the feature, which undo does not take back.
  await desk.twin.shutSketch(d.active_sketch);
  // Others may have changed what stands before it since the dialog was opened.
  const place = editing && d.timeline.findIndex((t) => t.id === editing.id);
  if (place >= 0 && editing) editing = { ...editing, position: place + 1 - (desk.helpersOf.get(Number(editing.id))?.length ?? 0) };
  const whole = editing && (always || finalPreview) && !steps && !before.length;
  const position = editing && !whole ? editing.position - 1 : null;
  const simple = !before.length && !steps && !setup?.length && !or && !['canvas.decal', 'mesh.section_stack'].includes(command);
  const read = exact ? readShapes : readQuickly;

  let ghostBodies = [];
  if (ghost) {
    try {
      const of = `ghost ${command}`;
      const g = simple ? await desk.twin.show([ghost.command, ghost.params], position, guess(of)) : (await desk.twin.stand(position), await desk.twin.build(() => runFeature(br, { ...ghost, before, setup })));
      const made = new Set(g?.created_bodies || []);
      ghostBodies = (await snapshotBodiesFrom(br, true, readQuickly)).bodies.filter((b) => made.has(b.name));
      noteLikely(of, g);
    } catch {
      ghostBodies = [];
    }
    if (late()) return { stale: true };
  }

  let result;
  if (whole) {
    const mesh = /^mesh\./.test(command) && (await meshEdit(br, editing.id, command, params));
    result = await desk.twin.show(mesh ? mesh.step : again ? [again.command, again.params] : ['timeline.redefine', { feature: editing.id, command, params }], null, exact ? [] : guess(command));
    result = { ...result, feature: editing.id };
  } else if (simple) {
    result = await desk.twin.show([command, { ...params, ...(name && !editing ? { name } : {}) }], position, exact ? [] : guess(command));
  } else {
    await desk.twin.stand(position);
    result = await desk.twin.build(() => runFeature(br, { command, params, before, or, steps, setup }));
  }
  noteLikely(command, result);
  const { bodies } = await snapshotBodiesFrom(br, true, read);
  let drawn = null;
  let picture = null;
  if (command === 'canvas.decal') {
    const file = await lightFile(br);
    const detail = await br.execute('sketch.inspect', { sketch: result.feature });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    picture = readImages(file, UPLOAD_DIR, (id) => (id === result.feature ? detail : null)).find((i) => i.sketch === result.feature) || null;
  }
  const known = new Set(d.timeline.map((t) => t.id));
  const isoCurves = iso ? await isoCurvesOn(br, bodies, iso, (id) => !known.has(id) || id === editing?.id) : [];
  if (steps) {
    drawn = structuredClone(await br.execute('sketch.inspect', { sketch: result.feature }));
    await addWires(br, [drawn]);
    markDrawn(drawn);
  }
  return {
    ok: true,
    bodies,
    drawn,
    picture,
    iso: isoCurves,
    ghostBodies,
    feature: result?.feature ?? null,
    created: result?.created_bodies || [],
    changed: result?.changed_bodies || [],
    warning: result?.warning || null,
    // Only a preview that is still there can be asked for its faces and edges.
    rough: !exact,
  };
}
const guess = (of) => (desk.likely.get(of) || []).map((body) => ['model.mesh', { body }]);
const noteLikely = (of, r) => desk.likely.set(of, [...(r?.created_bodies || []), ...(r?.changed_bodies || [])]);

/** The parts of the preview that is standing, with their real faces and edges. Taking them over is quick then. */
export async function finePreview(seat) {
  const mine = seat.preview;
  const br = desk.copy;
  // Writing the document for the history gets in between now and then.
  for (let tries = 0; tries < 3 && mine === seat.preview; tries++) {
    const start = await desk.twin.use(async () => mine === seat.preview && desk.twin.standing?.by === seat && { of: desk.twin.standing, at: br.revision, ...(await snapshotBodiesFrom(br, true, readShapes, { probe: true })) }, { keep: true, reads: true });
    if (!start) break;
    // It may become part of the document meanwhile.
    const valid = () => mine === seat.preview && br.revision === start.at && (desk.twin.standing === start.of || desk.twin.taken === start.of);
    const job = readInSteps(br, start.open.map((b) => b.name), valid).then((ok) => ok && br.runSerial(async () => valid() && (await snapshotBodiesFrom(br, true)).bodies));
    desk.reading = job;
    const bodies = await job.finally(() => desk.reading === job && (desk.reading = null));
    if (bodies) return mine === seat.preview ? { bodies } : { stale: true };
  }
  return { stale: true };
}

/** Isoparametric curves on the faces made by new features, without the flat ends. */
async function isoCurvesOn(br, bodies, n, isNew) {
  const out = [];
  for (const b of bodies) {
    for (const f of b.shape.faces) {
      const ids = [...String(f.name).matchAll(/F(\d+)/g)].map((m) => Number(m[1]));
      if (/:(start|end)$/.test(f.name) || !ids.length || !isNew(Math.max(...ids))) continue;
      const r = await br.execute('inspect.isocurve', { faces: [f.point ?? f.centroid], count: Math.max(1, Math.min(100, Math.round(n))) }).catch(() => null);
      out.push(...(r?.curves || []).slice(0, 400));
    }
  }
  return out;
}

/** Bodies as they stand just before a feature: what its dialog picks against while editing. With `only`, the others come without their shape. */
export async function bodiesBefore(position, only = null) {
  return desk.twin.use(async () => {
    await desk.twin.stand(position - 1);
    return (await snapshotBodiesFrom(desk.copy, true, readShapes, { only })).bodies;
  });
}

/** Bodies as they will be once the open sketch is finished and the later features are back. */
export async function finalBodies() {
  return onLoan(async () => {
    await desk.copy.execute('timeline.roll_to', { position: 'end' });
    return (await snapshotBodiesFrom(desk.copy, true)).bodies;
  });
}

/**
 * What happens while a joint goes from one value to another, tried on the copy: where parts overlap, how far
 * the other joints go with it, and where it can go no further. The engine's own joint.sweep stops at the first
 * contact and takes seconds for every position in which parts rest on each other.
 */
export const tryJoint = ({ joint, index = 0, unit, from, to, seconds = 20 }) =>
  onLoan(async () => {
    const br = desk.copy;
    const ways = new Map();
    const went = (key, way, value) => {
      const w = ways.get(key) ?? { ...way, min: value, max: value };
      ways.set(key, Object.assign(w, { min: Math.min(w.min, value), max: Math.max(w.max, value) }));
    };
    const go = async (value) => {
      const r = await br.execute('joint.drive', { joint, index, value: typeof value === 'number' ? `${value} ${unit}` : value });
      const [at, asked] = [r.values[index].value, r.requested[index].value];
      return { at, asked, there: Math.abs(at - asked) < 1e-3, loop: Boolean(r.stopped_by_loop), followed: r.followed ?? [] };
    };
    const overlaps = async () => (await br.execute('inspect.interference', {})).interferences;
    const first = await go(from);
    if (!first.there) return { stuck: first };
    const last = (await go(to)).asked;
    await go(from);
    const { joints } = await br.execute('joint.list', {});
    for (const j of joints) if (j.id !== joint) for (const v of j.values) went(`${j.id} ${v.name}`, { joint: j.name, name: v.name, unit: v.unit }, v.value);
    // The first look takes longer than those after it.
    await overlaps();
    // As many positions as there is time for. Some take longer than others, so that shows on the way only.
    const began = Date.now();
    const span = Math.abs(last - first.at);
    const pairs = new Map();
    let [stopped, reached, gone, widest] = [null, first.at, 0, 0];
    for (let i = 0; !stopped && Date.now() - began < 2 * seconds * 1000; i++) {
      if (i) {
        if (gone >= span) break;
        const far = stride({ span, left: span - gone, looked: i, spent: Date.now() - began, time: 1.5 * seconds * 1000 });
        gone = far === span - gone ? span : gone + far;
        widest = Math.max(widest, far);
      }
      const s = await go(gone === span ? last : first.at + Math.sign(last - first.at) * gone);
      if (!s.there) stopped = s;
      reached = s.at;
      for (const f of s.followed) went(`${f.joint} ${f.name}`, { joint: f.joint_name, name: f.name, unit: f.unit }, f.to);
      for (const { a, b, volume_mm3: volume = 0 } of await overlaps()) {
        const key = JSON.stringify([a, b]);
        const p = pairs.get(key) ?? { a, b, volume: -1, at: 0, runs: [], last: -2 };
        if (volume > p.volume) Object.assign(p, { volume, at: s.at });
        if (p.last === i - 1) p.runs.at(-1)[1] = s.at;
        else p.runs.push([s.at, s.at]);
        p.last = i;
        pairs.set(key, p);
      }
    }
    return { from: first.at, to: last, reached, steps: widest ? span / widest : 1, stopped, overlaps: [...pairs.values()].map(({ a, b, volume, at, runs }) => ({ a, b, volume, at, runs })), ways: [...ways.values()].filter((w) => w.max - w.min > 1e-3) };
  });

/** Commands that only read. */
export const READS = /^(drawing\.(check|template\.list|(view|dimension|note|gdt\.frame|gdt\.datum)\.inspect|gdt\.choices|symbol\.placed\.inspect|view\.projection_for)|inspect\.(measure|interference)|assembly\.bom|model\.\w+|material\.list|appearance\.(list|library)|assembly\.mass_properties|sketch\.export_dxf|sheet\.export_dxf|file\.export_face_dxf)$/;
