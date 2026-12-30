/**
 * The dimensions of the model's sketches and features, shown on its drawing.
 *
 * SolidCraft brings in those whose corners and faces are still there. Where a later fillet or cut has taken the
 * corner away, the same distance is looked for between faces, edges and centers in the same places; it counts only
 * when it reads the same.
 */

/* ------------------------------------------------------------------ where they go */

const GAP = 9;
const ROW = 7;
/** Puts straight dimensions beside their view in rows, short ones inside of long ones. The engine puts each where it falls. */
async function tidy(br, box, others, ids) {
  const room = { x: [0, 0], y: [0, 0] };
  // How far it is to the next view on either side.
  for (const k of [0, 1]) {
    const near = others.filter((o) => o.min[1 - k] < box.max[1 - k] && o.max[1 - k] > box.min[1 - k]);
    room[k ? 'y' : 'x'] = [Math.min(...near.filter((o) => o.max[k] <= box.min[k]).map((o) => box.min[k] - o.max[k]), 1e3), Math.min(...near.filter((o) => o.min[k] >= box.max[k]).map((o) => o.min[k] - box.max[k]), 1e3)];
  }
  const list = [];
  const shown = await br.ask(ids.map((id) => ['drawing.dimension.inspect', { dimension: id }]));
  for (const [i, id] of ids.entries()) {
    const layout = shown[i]?.layout;
    const [a, b] = (layout?.arrows || []).map((x) => x.tip);
    if (!b || layout.arrows.length !== 2) continue;
    const k = Math.abs(a[1] - b[1]) < 0.01 ? 0 : Math.abs(a[0] - b[0]) < 0.01 ? 1 : null;
    if (k == null) continue;
    const from = Math.min(a[k], b[k]);
    const to = Math.max(a[k], b[k]);
    // What is measured is where the extension lines begin; without any it is where the arrows are.
    const ends = (layout.extension_lines?.length ? layout.extension_lines.map((l) => l[0]) : [a, b]).map((p) => p[1 - k]);
    list.push({ id, k, from, to, at: ends.reduce((s, x) => s + x, 0) / ends.length });
  }
  const rows = [];
  const steps = [];
  for (const d of list.sort((p, q) => p.to - p.from - (q.to - q.from))) {
    const c = 1 - d.k;
    const space = room[c ? 'y' : 'x'];
    const middle = (box.min[c] + box.max[c]) / 2;
    let side = d.at > middle + 0.01 ? 1 : d.at < middle - 0.01 ? 0 : c ? 0 : 1;
    const find = (s) => {
      for (let i = 0; ; i++) {
        const row = (rows[`${c}${s}${i}`] ??= []);
        // A longer one never lies inside of a shorter one that it reaches past.
        const higher = Object.keys(rows).some((key) => key.startsWith(`${c}${s}`) && Number(key.slice(2)) > i && rows[key].some((o) => o.from < d.to && o.to > d.from));
        if (!higher && row.every((o) => o.to + 2 < d.from || o.from - 2 > d.to)) return i;
      }
    };
    let i = find(side);
    if (GAP + ROW * i + 4 > space[side] && space[1 - side] > space[side]) i = find((side = 1 - side));
    rows[`${c}${side}${i}`].push(d);
    const line = side ? box.max[c] + GAP + ROW * i : box.min[c] - GAP - ROW * i;
    const mid = (d.from + d.to) / 2;
    steps.push(['drawing.dimension.edit', { dimension: d.id, set: { line_through_mm: d.k ? [line, mid] : [mid, line] } }]);
  }
  // One that is refused stays where the engine put it.
  for (let at = 0; at < steps.length; ) at += await br.run(steps.slice(at)).then(() => br.done + (br.done < steps.length - at), () => 1);
}

/* ------------------------------------------------------------------ the same distance elsewhere on the part */

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a) => Math.hypot(...a);
const unit = (a) => a.map((x) => x / (size(a) || 1));
const TINY = 1e-4;
const same = (a, b) => Math.abs(a - b) < TINY;
/** More than this many faces and edges would take too long to look through. */
const MANY = 6000;

/** A straight edge as { dir }, a round one as { center, axis, radius, whole }. */
function shapeOf(e) {
  const whole = size(sub(e.end, e.start)) < TINY;
  if (!whole && same(size(sub(e.end, e.start)), e.length)) return { dir: unit(sub(e.end, e.start)) };
  if (whole) {
    const center = e.start.map((x, i) => (x + e.mid[i]) / 2);
    const radius = size(sub(e.mid, e.start)) / 2;
    // Which way it faces is not told by two points, so whoever asks tries it.
    return Math.abs(e.length - 2 * Math.PI * radius) < 1e-3 * radius ? { center, axis: null, radius, whole } : {};
  }
  const [u, v] = [sub(e.mid, e.start), sub(e.end, e.start)];
  const n = cross(u, v);
  const nn = dot(n, n);
  if (nn < 1e-12) return {};
  const to = plus(cross(n, u).map((x) => (x * dot(v, v)) / (2 * nn)), cross(v, n).map((x) => (x * dot(u, u)) / (2 * nn)));
  const [center, radius] = [plus(e.start, to), size(to)];
  const half = 2 * Math.asin(Math.min(1, size(v) / 2 / radius));
  const lengths = [half * radius, (2 * Math.PI - half) * radius];
  return lengths.some((l) => Math.abs(l - e.length) < 1e-3 * e.length) ? { center, axis: unit(n), radius, whole } : {};
}

/** What a dimension of the model says in space: distances { a, b, u, normal, value }, or circles { center, normal, radius, value }. */
async function meaning(br, from) {
  if (from.kind === 'sketch') {
    const s = await br.call('sketch.inspect', { sketch: from.sketch });
    const c = s.constraints.find((x) => x.id === from.constraint);
    const { origin, x_dir: x, y_dir: y } = s.world_plane;
    const normal = cross(x, y);
    const point = (i) => s.points[i]?.world;
    const space = ([p, q]) => plus(plus(origin, x, p), y, q);
    const line = (i) => (s.curves[i]?.start_at ? [space(s.curves[i].start_at), space(s.curves[i].end_at)] : null);
    const between = (a, b, u) => (a && b ? [{ a, b, u: u ?? unit(sub(b, a)), normal, value: c.value }] : []);
    if (!c) return [];
    if (c.type === 'length') return between(...(line(c.l) ?? []));
    if (c.type === 'distance') return between(point(c.p), point(c.q));
    if (c.type === 'distance_x' || c.type === 'distance_y') return between(point(c.p), point(c.q), c.type === 'distance_x' ? x : y);
    if (c.type === 'point_line_distance') {
      const [p, l] = [point(c.p), line(c.l)];
      if (!p || !l) return [];
      const d = unit(sub(l[1], l[0]));
      const foot = plus(l[0], d, dot(sub(p, l[0]), d));
      return size(sub(p, foot)) > TINY ? between(p, foot) : [];
    }
    if (c.type === 'radius' || c.type === 'diameter') {
      const k = s.curves[c.c];
      return k?.center_at ? [{ center: space(k.center_at), normal, radius: c.type === 'radius' ? c.value : c.value / 2, value: c.value, diameter: c.type === 'diameter' }] : [];
    }
    return [];
  }
  const f = await br.call('timeline.inspect', { feature: from.feature });
  const input = f.inputs.find((i) => i.label === from.param);
  const value = parseFloat(input?.expression);
  const [listed] = (await br.call('parameters.list', {})).parameters.filter((p) => p.name === input?.param);
  const amount = listed?.value ?? value;
  if (f.type === 'extrude' && from.param === 'Distance' && f.definition.extent?.distance && !f.definition.extent.through_all && !f.definition.extent.to_next && amount) {
    const s = await br.call('sketch.inspect', { sketch: f.definition.sketch });
    const { origin, x_dir: x, y_dir: y } = s.world_plane;
    const n = cross(x, y);
    const [d, way] = [Math.abs(amount), f.definition.extent.direction];
    const start = way === 'symmetric' ? plus(origin, n, -d / 2) : origin;
    return [{ a: start, b: plus(start, n, way === 'negative' ? -d : d), u: n, normal: null, value: d }];
  }
  if (f.type === 'fillet' && from.param === 'Radius' && amount) return [{ center: null, normal: null, radius: amount, value: amount, diameter: false }];
  return [];
}

/** Whether one that is not shown is worth a word: "through all" and a full turn are none. */
const counts = async (br, from) => {
  if (from.kind !== 'feature') return true;
  if (/angle/i.test(from.param)) return !(await br.call('timeline.inspect', { feature: from.feature })).inputs.some((i) => i.label === from.param && /^360\b/.test(i.expression));
  if (from.param !== 'Distance') return true;
  const { extent } = (await br.call('timeline.inspect', { feature: from.feature })).definition;
  return !(extent?.through_all || extent?.to_next);
};

/** The features, and their sketches, that left a face on a part: only their dimensions can be missing on the sheet. */
async function makers(br) {
  const ids = new Set();
  for (const { name } of (await br.inspect()).bodies || []) for (const f of (await br.call('model.faces', { body: name })).faces) for (const [, id] of f.name.matchAll(/\bF(\d+):/g)) ids.add(Number(id));
  for (const f of await br.ask([...ids].map((feature) => ['timeline.inspect', { feature }]))) if (f?.definition?.sketch != null) ids.add(Number(f.definition.sketch));
  return ids;
}

async function partsOf(br) {
  const parts = [];
  let n = 0;
  for (const { name } of (await br.inspect()).bodies || []) {
    const { faces } = await br.call('model.faces', { body: name });
    const { edges } = await br.call('model.edges', { body: name });
    if ((n += faces.length + edges.length) > MANY) break;
    parts.push({ name, flat: faces.filter((f) => f.surface_type === 'plane'), edges: edges.map((e) => ({ ...e, ...shapeOf(e) })) });
  }
  return parts;
}

/** Tries to show a dimension of the model in one of the views. Gives the new dimension and its view. */
async function match(br, want, views, parts, shown) {
  const attempt = async (view, kind) => {
    const r = await br.glance(['drawing.dimension.add', { view: view.id, kind }]).catch(() => null);
    if (!r || r.status !== 'ok' || r.foreshortened || Math.abs(r.value - want.value) > 1e-3) return null;
    const what = JSON.stringify(r.record.kind);
    if (shown.has(what)) return { view, id: null };
    shown.add(what);
    return { view, id: (await br.execute('drawing.dimension.add', { view: view.id, kind })).dimension };
  };
  const facing = (v) => want.normal && Math.abs(dot(want.normal, v.look)) > 0.9999;
  if (want.radius != null) {
    for (const v of views) {
      if (want.normal && !facing(v)) continue;
      const near = [];
      for (const p of parts)
        for (const e of p.edges) {
          if (!e.center || !same(e.radius, want.radius)) continue;
          if (e.axis ? Math.abs(dot(e.axis, v.look)) < 0.9999 : Math.abs(dot(sub(e.mid, e.start), v.look)) > TINY) continue;
          if (want.center) {
            const off = sub(e.center, want.center);
            if (size(sub(off, v.look.map((x) => x * dot(off, v.look)))) > TINY) continue;
          } else if (e.whole) continue;
          near.push({ p, e, front: dot(e.center, v.look) });
        }
      // The one in front is the one that is seen.
      for (const { p, e } of near.sort((a, b) => a.front - b.front).slice(0, 4)) {
        const done = await attempt(v, { radial: { edge: { body: p.name, index: e.index }, diameter: want.diameter } });
        if (done) return done;
      }
    }
    return null;
  }
  const ends = [want.a, want.b];
  for (const v of [...views.filter(facing), ...views.filter((v) => !facing(v))]) {
    const { u } = want;
    if (Math.abs(dot(u, v.look)) > TINY) continue;
    const at = ends.map((p) => dot(p, u));
    // Between two flat faces: what is left of a side whose corners are rounded.
    for (const p of parts) {
      const [A, B] = ends.map((end, i) =>
        p.flat
          .filter((f) => Math.abs(dot(f.plane_normal, u)) > 0.99999 && same(dot(f.point, u), at[i]))
          .sort((f, g) => size(sub(f.centroid, end)) - size(sub(g.centroid, end)))
          .slice(0, 3)
      );
      for (const a of A)
        for (const b of B) {
          const done = await attempt(v, { faces: { a: { body: p.name, index: a.index }, b: { body: p.name, index: b.index } } });
          if (done) return done;
        }
    }
    // From the center of a circle, or a straight edge, to another.
    const flat = (q) => sub(q, v.look.map((x) => x * dot(q, v.look)));
    const [A, B] = ends.map((end) => {
      const list = [];
      for (const p of parts)
        for (const e of p.edges) {
          const edge = { body: p.name, index: e.index };
          if (e.center && size(sub(flat(e.center), flat(end))) < TINY && (e.axis ? Math.abs(dot(e.axis, v.look)) > 0.9999 : Math.abs(dot(sub(e.mid, e.start), v.look)) < TINY)) list.push({ end: { point: { centre: edge } }, off: -1 });
          else if (e.dir && Math.abs(dot(e.dir, v.look)) < 0.99 && Math.abs(dot(e.dir, u)) < TINY && same(dot(e.start, u), dot(end, u))) list.push({ end: { edge }, off: size(sub(flat(e.mid), flat(end))) });
        }
      return list.sort((x, y) => x.off - y.off).slice(0, 3).map((x) => x.end);
    });
    const direction = [v.x, v.y].map((k) => Math.abs(dot(k, u)) > 0.9999);
    for (const a of A)
      for (const b of B) {
        if (JSON.stringify(a) === JSON.stringify(b)) continue;
        const done = await attempt(v, { centres: { a, b, ...(a.point && b.point ? { direction: direction[0] ? 'horizontal' : direction[1] ? 'vertical' : 'aligned' } : {}) } });
        if (done) return done;
      }
  }
  return null;
}

/* ------------------------------------------------------------------ all of them */

/** Shows the dimensions of the model's sketches and features in a view, or in all views of a sheet that look square at it. */
export async function modelDimensions(br, { sheet, view }) {
  const scene = await br.call('drawing.scene', { sheet });
  const boxes = new Map(scene.objects.filter((o) => o.kind === 'view').map((o) => [o.object, o.boundary_mm ?? o.bounds_mm]));
  const { sheets } = await br.call('drawing.inspect', {});
  const found = sheets.find((s) => s.id === sheet).views.filter((v) => (view ? v.id === view : v.kind === 'base' || (v.kind === 'projected' && v.side !== 'pictorial')));
  const views = [];
  for (const v of found) {
    const { direction: d } = await br.call('drawing.view.inspect', { view: v.id });
    // What looks at a corner of the model shows no size as it is.
    if (view || d.direction.filter((x) => Math.abs(x) > 1e-6).length === 1) views.push({ id: v.id, look: d.direction, x: d.x, y: d.y });
  }
  const added = new Map(views.map((v) => [v.id, []]));
  const left = new Map();
  for (const v of views) {
    const r = await br.execute('drawing.dimension.from_model', { view: v.id });
    added.get(v.id).push(...r.added.map((a) => a.dimension));
    for (const s of r.skipped) if (s.reason !== 'already_shown') left.set(JSON.stringify(s.from), s.from);
    for (const s of r.skipped) if (s.reason === 'already_shown') left.delete(JSON.stringify(s.from));
    for (const a of r.added) left.delete(JSON.stringify(a.from));
  }
  const gone = [];
  if (left.size) {
    const shown = new Set();
    for (const d of await br.ask((scene.dimensions || []).map((o) => ['drawing.dimension.inspect', { dimension: o.dimension }]))) if (d) shown.add(JSON.stringify(d.record.kind));
    const parts = await partsOf(br);
    const mine = await makers(br);
    for (const from of left.values()) {
      let done = null;
      for (const want of await meaning(br, from).catch(() => [])) done ??= await match(br, want, views, parts, shown);
      if (done?.id) added.get(done.view.id).push(done.id);
      else if (!done && mine.has(Number(from.sketch ?? from.feature)) && (await counts(br, from))) gone.push(from);
    }
  }
  for (const [id, ids] of added) if (ids.length && boxes.has(id)) await tidy(br, boxes.get(id), [...boxes].filter(([other]) => other !== id).map(([, b]) => b), ids);
  const names = new Map((await br.inspect()).timeline.map((t) => [t.id, t.name]));
  return { added: [...added.values()].flat(), left: gone.map((g) => ({ feature: names.get(g.sketch ?? g.feature) ?? '', what: g.param ?? 'Dimension' })) };
}
