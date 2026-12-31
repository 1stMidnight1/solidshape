/** Puts together what a window shows of a tab. */
import { Shape, findShape, keepShape, nextId } from '../cache.mjs';
import { apart, desk, thisDesk } from '../desks.mjs';
import { drawingOf } from '../drawing.mjs';
import { readImages, readWires } from '../images.mjs';
import { ENGINE } from '../engine.mjs';
import { UPLOAD_DIR, WAYS, activeTab, isDrawing, metaState, tabsHere, tm } from './base.mjs';
import { markDrawn } from './build.mjs';
import { boundsOf, placements, readShapes, refine, resolvePlaneFrames, snapshotBodiesFrom } from './shapes.mjs';
import { canTravel, depthOf } from './steps.mjs';
import { sketchers, stepOut } from './tabs.mjs';

/** Sketches the engine made for the faces a feature starts from; they stand right before it. */
export const faceSketches = (d) => [d, ...(d?.sections || [])].filter((s) => s?.profiles?.type === 'linked_faces' && s.sketch != null).map((s) => s.sketch);

/** The sketches a feature is made from. */
export const sketchesIn = (d) => [d, d?.points, ...(d?.sections || [])].map((s) => s?.sketch).filter((id) => id != null);

async function definitions() {
  const own = desk.bridge.memo.get(`timeline.inspect${JSON.stringify({ features: [desk.sketch] })}`);
  if (own && desk.defined.design === desk.bridge.loaded) for (const f of own.features) desk.defined.map.set(f.id, f);
  else {
    const [all] = await desk.bridge.ask([['timeline.inspect', { features: 'all' }]]);
    desk.defined = { design: desk.bridge.loaded, map: new Map((all?.features || []).map((f) => [f.id, f])) };
  }
  return desk.defined.map;
}

/** Adds what the feature list needs: 1-based position, engine-made helper sketches, parents. */
async function annotateTimeline(timeline) {
  const defs = await definitions();
  const nameById = new Map(timeline.map((t) => [t.id, t.name]));
  for (const [id, was] of Object.entries(tm().partsWas)) {
    // Undo can give a number to another feature, so they must stand right before the one they belong to.
    const at = timeline.findIndex((t) => t.id === Number(id));
    const there = (list) => list.every((x, i) => timeline[at - list.length + i]?.id === x);
    const now = tm().parts[id] || [];
    if (at < 0 || (now.length && there(now))) continue;
    const back = was.findLast((list) => list.length && there(list)) ?? [];
    if (back.length || now.length) (was.push(now), (tm().parts[id] = back), delete tm().partKinds[id]);
  }
  desk.helpersOf = new Map(Object.entries(tm().parts).map(([id, list]) => [Number(id), [...list]]).filter(([id]) => defs.has(id)));
  for (const f of defs.values()) {
    const d = f.definition || {};
    const own = faceSketches(d);
    if (own.length) desk.helpersOf.set(f.id, [...own, ...(desk.helpersOf.get(f.id) || [])]);
  }
  const partOf = new Map([...desk.helpersOf].flatMap(([id, list]) => list.map((h) => [h, id])));
  const autoSketches = new Set(partOf.keys());
  const errorOf = new Map(timeline.map((t) => [t.id, t.error]));
  // What is only set aside for a moment is not suppressed, and what comes after may miss it until then.
  const aside = new Set(tm().held?.all);
  const waits = (t) => Boolean(tm().held?.parked && t.rolled_back);
  const first = timeline.findIndex((t) => aside.has(t.id) || waits(t));
  // The engine says 0 for what it still had from before.
  for (const t of timeline) if (t.ms >= 50) tm().took[t.id] = Math.round(t.ms);
  else if (t.ms && !t.error && !t.suppressed && !t.rolled_back) delete tm().took[t.id];
  return timeline.map((item, i) => {
    const f = defs.get(item.id);
    const d = f?.definition || {};
    const parents = new Set([...sketchesIn(d), ...(d.features || [])]);
    return {
      ...item,
      // What goes wrong in a hidden step goes wrong in the feature it belongs to.
      error: first >= 0 && i >= first ? null : item.error ?? (item.suppressed || item.rolled_back ? null : desk.helpersOf.get(item.id)?.map((id) => errorOf.get(id)).find(Boolean) ?? null),
      ...(aside.has(item.id) ? { suppressed: false, held: true } : {}),
      ...(waits(item) ? { rolled_back: false, held: true } : {}),
      ms: undefined,
      pos: i + 1,
      auto: autoSketches.has(item.id),
      partOf: partOf.get(item.id),
      parents: [...parents].filter((id) => !autoSketches.has(id)).map((id) => nameById.get(id)).filter(Boolean),
      parentIds: [...parents].filter((id) => !autoSketches.has(id)),
      kind: f?.type || null,
      inputs: f?.inputs || [],
      hidden: tm().hiddenSketches.has(Number(item.id)) || tm().hiddenPlanes.has(String(item.name)),
      ui: tm().featureUi[item.id] || null,
      copies: tm().built[item.id]?.full?.copies && { ...tm().built[item.id].full.copies, feature: item.id },
    };
  });
}

/**
 * The engine calls an offset curve settled as soon as its distance is, even while the curve it
 * follows can still move. Offset curves take that from their source instead.
 */
function markOffsets(detail) {
  const curves = detail?.curves || [];
  const constraints = detail?.constraints || [];
  const ends = (c) => [c.start, c.end].filter(Boolean);
  for (const k of constraints) {
    if (k.type !== 'offset_distance') continue;
    const first = curves.find((c) => c.id === k.output);
    if (!first) continue;
    const chain = new Set([first]);
    const points = new Set(ends(first));
    for (let size = 0; size !== chain.size; ) {
      size = chain.size;
      for (const c of curves) {
        if (chain.has(c) || !ends(c).some((p) => points.has(p))) continue;
        chain.add(c);
        for (const p of ends(c)) points.add(p);
      }
    }
    const source = (c) => c && !chain.has(c) && !c.fully_constrained;
    const loose =
      constraints.some((p) => p.type === 'parallel' && chain.has(curves[p.b]) && source(curves[p.a])) ||
      [...chain].some((c) => c.center && curves.some((o) => o.center === c.center && source(o))) ||
      ([...chain].some((c) => c.type === 'spline') && curves.some((c) => c.type === 'spline' && !c.link && source(c)));
    for (const c of chain) {
      c.offset = true;
      if (loose) c.fully_constrained = false;
    }
    if (loose) for (const p of detail.points || []) if (points.has(p.id)) p.fixed = p.fully_constrained = false;
  }
}

/**
 * A sketch on a face gets the outline of that face, which the engine lets go when the sketch moves to another plane.
 * What was tied to it is kept tied: the outline is first made an ordinary projection.
 */
export async function keepOutline(sketch) {
  const d = await desk.bridge.call('sketch.inspect', { sketch });
  const steps = [];
  for (const link of d?.links || []) {
    if (!link.auto_face || !link.source?.at) continue;
    const mine = (list) => new Set((list || []).flatMap((c, i) => (c.link === link.id ? [i] : [])));
    const [points, curves] = [mine(d.points), mine(d.curves)];
    const ids = new Set([...points].map((i) => d.points[i].id));
    const held =
      (d.constraints || []).some((k) => [k.p, k.q].some((i) => points.has(i)) || [k.a, k.b, k.c, k.l].some((i) => curves.has(i))) ||
      (d.curves || []).some((c) => c.link !== link.id && [c.start, c.end, c.center].some((id) => ids.has(id))) ||
      (tm().used[d.id ?? sketch] || []).some((id) => ids.has(id) || d.curves.some((c) => c.link === link.id && c.id === id));
    if (held) steps.push(['sketch.repair_link', { link: link.id, ref: { face: link.source.at, body: link.source.body } }]);
  }
  return steps;
}

/** Keeps which undo steps belong to one click, drag or change. */
export function noteGesture(command, id, before, after) {
  const meta = tm();
  // Closed, a sketch is one step, whatever was done in it.
  if (command === 'sketch.finish' && after <= before) before = Math.max(0, after - 1);
  if (command === 'edit.undo' || command === 'edit.redo' || after <= before) return;
  // What was undone before this change is gone, and with it what belonged together there.
  meta.gestures = meta.gestures.filter(([, to]) => to <= before);
  if (!id) return;
  const last = meta.gestures.at(-1);
  if (last && last[2] === id && last[1] === before) last[1] = after;
  else meta.gestures.push([before, after, id]);
}

/** Whether features this step brings back have yet to follow what changed while they were rolled back. */
export async function noteBar(command) {
  const meta = tm();
  const off = (await desk.bridge.inspect()).timeline.some((t) => t.rolled_back);
  const rolled = command === 'timeline.roll_to';
  const due = rolled && meta.behind;
  meta.behind = off && (meta.behind || !rolled);
  return due;
}

const DIALOGS = ['featureUi', 'built', 'sig'];
/** Remembers what the dialogs hold at this step, as undo of the engine knows nothing of it. */
function keepDialogs(meta, design) {
  const { dialogs, undoDepth: depth } = meta;
  const first = depth - (design?.undo ?? 0);
  for (const d of dialogs.keys()) if (d < first || (d > depth && !design?.redo)) dialogs.delete(d);
  // Most steps leave them alone, such as those in a sketch.
  const last = dialogs.get(depth) ?? dialogs.get(depth - 1);
  const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
  dialogs.set(depth, last && DIALOGS.every((k) => same(last[k], meta[k])) ? last : Object.fromEntries(DIALOGS.map((k) => [k, { ...meta[k] }])));
}
/** After undo or redo: what the dialogs held at that step. */
export function dialogsAt(depth) {
  const was = tm().dialogs.get(depth);
  if (was) for (const k of DIALOGS) tm()[k] = { ...was[k] };
}

export function markHelpers(detail, sketchId) {
  const ids = tm().helpers[sketchId] || [];
  const dropped = tm().dropped?.[sketchId];
  if (dropped) {
    const ends = (c) => [c.start, c.end, c.center];
    for (const c of detail.curves || []) if (c.construction && dropped.includes(c.id)) c.helper = c.dropped = true;
    const alone = new Set(detail.curves.filter((c) => c.dropped).flatMap(ends));
    for (const c of detail.curves) if (!c.helper) for (const p of ends(c)) alone.delete(p);
    for (const p of detail.points || []) if (alone.has(p.id) || (p.construction && dropped.includes(p.id))) p.helper = true;
  }
  for (const c of detail.curves || []) {
    // The engine names the lines to a spline's handles or between its control points h1, h2, ...
    if (ids.includes(c.id) || (/^h\d+$/.test(c.id) && c.type === 'line')) c.helper = true;
    if (c.type === 'spline' && !c.periodic && c.points?.length) {
      c.start = c.points[0];
      c.end = c.points.at(-1);
      c.start_at = c.points_at[0];
      c.end_at = c.points_at.at(-1);
    }
  }
}

/** Remembers a sketch pattern after it was made or changed; the engine only tells which constraints it has right then. */
export function notePattern(command, params, result, sketchId) {
  if (!result?.pattern || !/^sketch\.pattern\./.test(command)) return;
  const list = (tm().patterns[sketchId] ||= {});
  const mine = new Set(result.constraints || result.created?.constraints || []);
  for (const p of Object.values(list)) p.ids = p.ids.filter((id) => !mine.has(id));
  const old = params.pattern ? list[result.pattern] : null;
  list[result.pattern] = {
    kind: command.endsWith('circular') ? 'circular' : 'linear',
    source: params.entities ? [params.entities].flat() : result.source ?? old?.source ?? [],
    way: old ? old.way : Object.fromEntries(WAYS.filter((k) => params[k] != null).map((k) => [k, params[k]])),
    // Undoing a change brings back constraints it took away.
    ids: [...new Set([...(old?.ids || []), ...mine])],
  };
}

/** Patterns as they are now, counted from the constraints that hold their copies. `rows` is the second one of the engine where one pattern needs two. */
export function patternsIn(detail, sketchId) {
  return Object.entries(tm().patterns[sketchId] || {}).flatMap(([id, p]) => {
    const all = (detail.constraints || []).filter((k) => k.type === 'pattern_point' && p.ids.includes(k.id));
    const own = all.filter((k) => k.p === all[0].p);
    if (!own.length) return [];
    // Of a large one some are copies of copies.
    const reached = new Set([own[0].p]);
    if (p.kind === 'circular') for (let n = 0; n !== reached.size; ) {
      n = reached.size;
      for (const k of all) if (reached.has(k.p)) reached.add(k.q);
    }
    const round = (v) => Math.round(v * 1e6) / 1e6;
    const along = (axis) => [...new Set([0, ...own.map((k) => round(k.offset[axis]))])].sort((a, b) => Math.abs(a) - Math.abs(b));
    const [x, y] = [along(0), along(1)];
    const circular = p.kind === 'circular';
    const far = (detail.constraints || []).find((k) => k.type === 'pattern_spacing' && k.second && p.ids.includes(k.id));
    return [
      {
        id,
        ...(far && far.pattern !== id ? { rows: far.pattern } : {}),
        kind: p.kind,
        source: p.source,
        counts: circular ? [reached.size, 1] : [x.length, y.length],
        steps: circular ? [0, 0] : [x[1] ?? 0, y[1] ?? 0],
        center: circular ? detail.points?.[own[0].center]?.at ?? null : null,
      },
    ];
  });
}

function markUsed(detail, sketchId) {
  const held = new Set(tm().helpers[sketchId]);
  for (const p of detail.points || []) if (held.has(p.id)) p.helper = true;
  for (const k of detail.constraints || []) if (held.has(k.id)) k.helper = true;
  // Letters belong to the drawing, are as free as the line they stand on, and have no points of their own.
  const texts = new Map((detail.links || []).filter((l) => l.kind === 'text').map((l) => [l.id, detail.curves?.find((c) => c.id === l.source?.style?.path)]));
  if (texts.size) {
    for (const c of detail.curves || []) if (texts.has(c.link)) {
      c.used = true;
      c.fully_constrained = texts.get(c.link)?.fully_constrained ?? c.fully_constrained;
    }
    for (const p of detail.points || []) if (texts.has(p.link)) p.helper = true;
  }
  if (!tm().used[sketchId]) return;
  const ids = new Set(tm().used[sketchId]);
  // For a curve with many points the engine only says how many it made.
  for (const c of detail.curves || []) if (ids.has(c.id)) for (const p of c.points || []) ids.add(String(p));
  for (const e of [...(detail.curves || []), ...(detail.points || [])]) if (e.link && ids.has(e.id)) {
    e.used = true;
    delete e.helper;
  }
}

export const listTabs = (tabs) =>
  tabs.map((t) => ({
    id: t.id,
    key: t.key,
    name: t.name,
    type: t.type,
    // What one that takes parts from it can set.
    vars: t.vars?.map(({ name, expression, unit }) => ({ name, expression, unit })) ?? [],
    from: Object.keys(t.from || {}),
    configs: t.configs ?? [],
    parts: t.type === 'part-studio' ? t.parts ?? null : [],
    ...(tabs.some((o) => o.key === t.twin?.of) && { twin: { on: t.twin.on, t: t.twin.t, of: t.twin.of } }),
  }));

export async function collectFullState(exact = false) {
  if (desk.reopen != null) await stepOut();
  const design = await desk.bridge.inspect();
  desk.sketch = design.active_sketch ?? null;
  desk.sketchName = design.timeline?.find((t) => t.id === desk.sketch)?.name;
  if (desk.sketch == null) {
    desk.makers = new Set((design.bodies || []).map((b) => b.feature));
    desk.rolled = new Set((design.timeline || []).filter((t) => t.rolled_back).map((t) => t.id));
    desk.drawers.clear();
    desk.interrupted = false;
  } else if (desk.by && !sketchers().length) desk.drawers = new Set([desk.by.browser]);
  // Everything at once, unless it came along with the change.
  await desk.bridge.ask([['parameters.list', {}], ['config.table', {}], ...(desk.sketch != null ? [['sketch.inspect', {}]] : [])]);
  if (design?.units) metaState.units = design.units;
  const meta = tm();
  meta.undoDepth = depthOf(design);
  // A change of its own takes the place of what was undone.
  if (meta.undoDepth) activeTab().ahead = null;
  // What was undone and has been replaced by a new step can't be redone.
  if (!design?.redo) meta.gestures = meta.gestures.filter(([, to]) => to <= meta.undoDepth);
  if (!design?.redo) meta.refused = null;
  keepDialogs(meta, design);
  const timeline = await annotateTimeline(Array.isArray(design?.timeline) ? design.timeline : []);
  const autoIds = new Set(timeline.filter((t) => t.auto).map((t) => t.id));
  // Of the model behind a drawing only the drawing is shown.
  const { bodies: bodySnapshots } = isDrawing() ? { bodies: [] } : await snapshotBodiesFrom(desk.bridge, false, readShapes, { soon: !exact });
  if (bodySnapshots.some((b) => b.rough)) void apart(thisDesk(), refine);
  const planeItems = timeline.filter((t) => t.kind === 'construction_plane' && !t.rolled_back && !t.error && !(t.held && desk.rolled.has(t.id)));
  const marks = desk.twin.marks(desk.bridge, design);
  const order = timeline.map((t) => t.id);
  const frames = await resolvePlaneFrames(
    planeItems.map((t) => ({
      name: t.name,
      key: JSON.stringify([activeTab().id, order.slice(0, order.indexOf(t.id) + 1).map((id) => marks.get(id)), t.inputs, design.params]),
    }))
  );
  const planes = planeItems
    .filter((t) => frames[t.name])
    .map((t) => ({ id: t.id, name: t.name, frame: frames[t.name], hidden: tm().hiddenPlanes.has(t.name) }));

  const [listed, drawing] = await desk.bridge.ask([['parameters.list', {}], ...(desk.sketch != null ? [['sketch.inspect', {}]] : [])]);
  const params = listed?.parameters || [];
  if (activeTab().type === 'part-studio') activeTab().parts = bodySnapshots.filter((b) => !(b.volumeMm3 <= 0)).map((b) => b.name);
  const configs = isDrawing() ? { active: null, columns: [], rows: [] } : await configurations(timeline);
  activeTab().configs = configs.rows.map(({ id, name }) => ({ id, name }));
  // Other studios can use these without this one being open.
  activeTab().vars = isDrawing() ? [] : params.filter((p) => p.source === 'user').map(({ name, expression, unit, comment }) => ({ name, expression, unit, comment, was: activeTab().vars?.find((v) => v.name === name)?.was }));
  const lookAt = async (list) => {
    const wired = list.filter((d) => d?.wires?.length);
    if (wired.length) await addWires(desk.bridge, wired);
  };

  let activeSketchDetail = null;
  if (drawing) {
    // The answer stays in memory as it is; marks go on a copy.
    activeSketchDetail = structuredClone(drawing);
    activeSketchDetail.dimText = tm().dimText[desk.sketch] || {};
    markHelpers(activeSketchDetail, desk.sketch);
    markUsed(activeSketchDetail, desk.sketch);
    activeSketchDetail.patterns = patternsIn(activeSketchDetail, desk.sketch);
    markOffsets(activeSketchDetail);
    if (tm().built[desk.sketch]?.steps) markDrawn(activeSketchDetail);
    await lookAt([activeSketchDetail]);
  }

  // A sketch is read again when it was built again, or when what is noted about it changed.
  const sizes = new Map();
  for (const p of params) if (p.feature != null) sizes.set(p.feature, [...(sizes.get(p.feature) || []), p.name, p.expression]);
  // The sheets of a layout are drawn by a hidden step of it, which is there to be seen.
  const sheets = new Set(timeline.filter((t) => t.partOf != null && tm().featureUi[t.partOf]?.values?.showSheets).map((t) => t.id));
  const listOf = (design.sketches || []).filter((s) => !autoIds.has(Number(s.id)) || sheets.has(Number(s.id)));
  const details = new Map();
  const open = [];
  for (const s of listOf) {
    if (s.id === desk.sketch) continue;
    const key = JSON.stringify(['sketch', activeTab().id, marks.get(s.id) ?? `R${desk.bridge.loaded.last.get(s.id) ?? desk.bridge.revision}`, s, sizes.get(s.name), tm().helpers[s.id], tm().used[s.id], Boolean(tm().built[s.id]?.steps)]);
    const known = findShape(key);
    if (known) details.set(s.id, known);
    else open.push({ id: s.id, key });
  }
  if (open.length) {
    const read = (await desk.bridge.ask(open.map((s) => ['sketch.inspect', { sketch: s.id }]))).map((d) => structuredClone(d));
    await lookAt(read);
    for (const [i, { id, key }] of open.entries()) {
      const detail = read[i];
      if (!detail) continue;
      markHelpers(detail, id);
      markUsed(detail, id);
      if (tm().built[id]?.steps) markDrawn(detail);
      const item = { name: detail.name, shape: new Shape(detail) };
      keepShape(key, item);
      details.set(id, item);
    }
  }
  const sketchDetails = listOf.map((s) => ({
    id: s.id,
    name: s.name,
    hidden: tm().hiddenSketches.has(Number(s.id)),
    detail: s.id === desk.sketch ? activeSketchDetail && 'open' : details.get(s.id)?.shape ?? null,
  }));

  const pictured = JSON.stringify([activeTab().id, design?.revision, design?.active_sketch]);
  let images = pictured === desk.pictures.key ? desk.pictures.list : [];
  if (tm().pictures && pictured !== desk.pictures.key) {
    try {
      const file = await lightFile();
      const all = await desk.bridge.ask(listOf.map((s) => ['sketch.inspect', { sketch: s.id }]));
      const byId = new Map([...listOf.map((s, i) => [s.id, all[i]]), [desk.sketch, activeSketchDetail]]);
      images = readImages(file, UPLOAD_DIR, (id) => byId.get(id));
      desk.pictures = { key: pictured, list: images };
    } catch (e) {
      console.warn('[images]', e.message);
    }
  }

  return {
    seq: nextId(),
    engine: {
      connected: desk.bridge.ready,
      version: ENGINE,
      backend: 'solidcraft-cli',
    },
    doc: {
      // The engine names a design after the last file it wrote, which may be a working copy.
      name: metaState.displayName,
      path: metaState.currentFilePath,
      outside: metaState.outside,
      revision: design?.revision ?? 0,
      units: design?.units || metaState.units,
      undo: meta.undoDepth,
      redo: design?.redo ?? 0,
      canUndo: Boolean(design?.undo) || canTravel(-1, design),
      canRedo: (Boolean(design?.redo) && tm().refused !== tm().undoDepth) || canTravel(1, design),
      marker: design?.marker ?? 0,
      viewing: desk.old && { id: desk.old.id, name: desk.old.name, t: desk.old.t },
    },
    tabs: listTabs(tabsHere()),
    activeTabId: activeTab().id,
    late: Boolean(tm().late) && !desk.old,
    /** Features after a change wait for those that follow it, so not all parts are there. */
    parked: Boolean(tm().held?.parked),
    activeSketch: design?.active_sketch ?? null,
    /** The windows that draw in it. */
    drawers: [...desk.drawers],
    activeSketchDetail,
    timeline: desk.slots.get('timeline', isDrawing() ? [] : timeline),
    planes: desk.slots.get('planes', planes),
    hiddenPlanes: [...tm().hiddenPlanes],
    sketches: sketchDetails,
    images: desk.slots.get('images', images),
    bodies: bodySnapshots,
    isolated: tm().isolated,
    folders: desk.slots.get('folders', (design?.timeline_folders || []).map((f) => ({ id: f.id, name: f.name, features: f.features || [] }))),
    params: desk.slots.get('params', isDrawing() ? [] : params),
    props: desk.slots.get('props', tm().props),
    uses: tm().uses,
    configs: desk.slots.get('configs', configs),
    drawing: desk.slots.get('drawing', isDrawing() ? await drawingOf(desk.bridge, meta.sheet, Boolean(meta.drawn)) : null),
    assembly: desk.slots.get('assembly', activeTab().type === 'assembly' ? await assemblyOf(desk.bridge) : null),
    composites: desk.slots.get('composites', tm().composites),
  };
}

/** The instances and joints of an assembly. */
async function assemblyOf(br) {
  const [{ instances, list }, [found]] = await Promise.all([placements(br), br.ask([['joint.list', {}]])]);
  const free = new Map((found?.dof || []).map((d) => [d.occurrence, d.dof]));
  const why = (id) => [...(found?.errors || []), ...(found?.conflicts || [])].find((e) => (e.joint ?? e) === id);
  const joints = (found?.joints || []).map((j) => {
    const bad = why(j.id);
    return {
      id: j.id, name: j.name, type: j.type, a: j.a, b: j.b, suppressed: j.suppressed, flip: j.flip, offset: j.offset, angle: j.angle,
      values: j.values.map(({ name, unit, value, limits }) => ({ name, unit, value, limits })),
      at: j.frame_a ?? j.frame_b ?? null,
      error: bad ? String(bad.message ?? bad.error ?? bad.why ?? 'It cannot be solved together with the others.') : j.inactive ? 'One of its parts is not there.' : null,
      ui: tm().featureUi[j.id] ?? null,
    };
  });
  desk.twin.saw(Math.max(0, ...instances.map((o) => o.id), ...joints.map((j) => j.id)));
  const named = new Map(joints.map((j) => [j.id, j.name]));
  desk.calls = { instances: new Map(instances.map((o) => [o.id, o.name])), joints: named, links: (found?.links || []).map((l) => `${named.get(l.a)}, ${named.get(l.b)}`) };
  return {
    instances: instances.map((o) => ({ ...o, source: tm().sources[o.component] ?? null, free: free.get(o.id) ?? 6, bodies: list.filter((p) => p.instance === o.id).map((p) => p.name) })),
    joints,
    links: (found?.links || []).map((l, index) => ({ ...l, index })),
  };
}

const corners = ({ min, max }) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
const moved = (place, p) => (place ? [0, 1, 2].map((k) => place[k] * p[0] + place[4 + k] * p[1] + place[8 + k] * p[2] + place[12 + k]) : p);
/** Puts a new instance beside the others, if it landed on one of them. */
export async function setAside(occurrence) {
  const { bodies } = await snapshotBodiesFrom(desk.bridge, true);
  const boxOf = (own) => boundsOf(bodies.filter((b) => (b.instance === occurrence) === own && b.bounds).flatMap((b) => corners(b.bounds).map((p) => moved(b.place, p))));
  const [mine, rest] = [boxOf(true), boxOf(false)];
  if (!Number.isFinite(mine.min[0]) || !Number.isFinite(rest.min[0]) || [0, 1, 2].some((k) => mine.min[k] >= rest.max[k] - 1e-6 || mine.max[k] <= rest.min[k] + 1e-6)) return;
  const gap = Math.max(5, Math.round((mine.max[0] - mine.min[0]) * 0.2));
  await desk.bridge.execute('occurrence.move', { occurrence, translate: [Math.round(rest.max[0] + gap - mine.min[0]), 0, 0], space: 'world' });
}

/** The table of configurations: rows that set the same variables, and features that not all of them have. */
async function configurations(timeline) {
  const [table] = await desk.bridge.ask([['config.table', {}]]);
  const columns = (table?.targets || [])
    .map(({ key, target }) => (target.param ? { key, label: `#${target.param}`, param: target.param } : target.suppress != null ? { key, label: timeline.find((t) => t.id === target.suppress)?.name ?? key, feature: target.suppress } : null))
    .filter(Boolean);
  return { active: table?.active ?? null, columns, rows: (table?.rows || []).map(({ id, name, values }) => ({ id, name, values })) };
}
/** Keeps the table and the design the same: what was changed in one is changed in the other. */
export async function matchConfig(command, params) {
  const [table] = await desk.bridge.ask([['config.table', {}]]);
  if (!table?.active || table.matches) return;
  if (/^config\./.test(command)) {
    if (command === 'config.row' && params.values) await desk.bridge.execute('config.activate', { row: table.active, reply: 'short' });
  } else await desk.bridge.execute('config.update_from_design', {});
}

/** Gives curves in space their points. */
export async function addWires(br, details) {
  if (!details.some((d) => d?.wires?.length)) return;
  try {
    const wires = readWires(await lightFile(br));
    for (const d of details) for (const w of d?.wires || []) Object.assign(w, { pts: [w.start, w.end], ...wires[d.id]?.[w.id] });
  } catch (e) {
    console.warn('[wires]', e.message);
  }
}

/** A file of the design without its solved shapes, which takes next to no time. For what only a file tells: points of curves, pictures. */
export async function lightFile(br = desk.bridge) {
  const own = br === desk.bridge;
  const file = own ? desk.lightFile : desk.wiresFile;
  const key = `${activeTab().load}:${(await br.inspect())?.revision}`;
  if (own && desk.light === key) return file;
  if (own) desk.light = null;
  await br.execute('file.save_as', { path: file, overwrite: true, cache: false, preview: false });
  if (own) desk.light = key;
  return file;
}

/** Puts in what earlier steps of the same feature made: "$0" is the first curve of the first step. */
export const fillIn = (value, made, places) =>
  Array.isArray(value)
    ? value.flatMap((v) => (typeof v === 'string' && /^\$\d+\*$/.test(v) ? made[Number(v.slice(1, -1))] || [] : [fillIn(v, made, places)]))
    : value && typeof value === 'object'
    ? value.along
      ? places(made[Number(value.along.slice(1))]?.[0], value.t)
      : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIn(v, made, places)]))
    : typeof value === 'string'
    ? value.replace(/^\$(\d+)!$/, (_, n) => made[Number(n)]?.link ?? '').replace(/^\$(\d+)(?=$|\.)/, (_, n) => made[Number(n)]?.[0] ?? '')
    : value;
