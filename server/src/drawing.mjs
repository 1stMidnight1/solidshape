/**
 * Drawings. A tab of the type `drawing` holds SolidCraft's own drawing in a copy of the studio that is drawn, or, for
 * an assembly, in a design with nothing in it but that assembly as one linked component. The engine lays the sheet out and writes it as SVG;
 * the browser shows that as it is.
 */

const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz';
/** What is on a sheet has a name in letters. In the SVG it goes by the same number written in digits. */
const numberOf = (id) => [...id].reduce((n, c) => n * 32n + BigInt(LETTERS.indexOf(c)), 0n).toString();

/** The commands that change a drawing wait for it to be open, and those of the model until it is closed. */
export async function openDrawing(br) {
  const [d] = (await br.execute('drawing.list', {})).drawings;
  if (d) await br.execute('drawing.open', { drawing: d.id, reply: 'short' });
}

/** The open drawing with the picture of one of its sheets. */
export async function drawingOf(br, wanted, model = false) {
  const [d] = await br.ask([['drawing.inspect', {}]]);
  if (!d) return null;
  const sheet = d.sheets.find((s) => s.id === wanted) ?? d.sheets[0];
  const [scene, page] = await br.ask([['drawing.scene', { sheet: sheet.id }], ['drawing.export', { sheet: sheet.id }]]);
  // Why there is no picture is only said when asked for by itself.
  const refused = page ? null : await br.call('drawing.export', { sheet: sheet.id }).then(() => null, (e) => e.message);
  const why = new Map();
  for (const v of scene?.views || []) if (v.status === 'failed' || v.status === 'placeholder') why.set(v.view, v.reason ?? 'It cannot be drawn.');
  for (const [list, key] of [['dimensions', 'dimension'], ['notes', 'note'], ['balloons', 'balloon'], ['tables', 'table']])
    for (const x of scene?.[list] || []) if (x.why) why.set(x[key], x.why);
  return {
    id: d.id,
    projection: d.projection,
    /** Whether the drawn design itself is here, so that its dimensions can be shown. */
    model,
    symbols: d.placed_symbols?.length ?? 0,
    tangentEdges: d.tangent_edges,
    sheet: sheet.id,
    sheets: d.sheets.map((s) => ({
      id: s.id,
      name: s.name,
      size: s.size_mm,
      scale: s.scale,
      cells: (s.title_block_cells || []).map(({ name, text, value }) => ({ name, text, own: value !== undefined })),
      tables: s.tables,
      views: s.views.map(({ id, kind, label, parent, side, dimensions, balloons, notes }) => ({ id, kind, label, parent, side, holds: [...dimensions, ...balloons, ...notes], why: why.get(id) ?? null })),
    })),
    objects: (scene?.objects || [])
      // The label of a view goes by the name of the view and belongs to it.
      .filter((o) => o.kind !== 'drawing_border' && o.kind !== 'view_label')
      .map((o) => {
        const { min, max } = o.boundary_mm ?? o.bounds_mm;
        return { id: o.object, n: numberOf(o.object), kind: o.kind, min, max, why: why.get(o.object) ?? null };
      }),
    svg: page?.svg ?? null,
    refused,
  };
}

/* ------------------------------------------------------------------ what a click on a line means */

/** The edge or outline a view shows at a point on paper: { view, edge } or { view, face }. */
async function lineAt(br, sheet, at, band) {
  const { line } = await br.call('drawing.scene.line', { sheet, point_mm: at, band_mm: band });
  if (!line) return null;
  const { body, occurrence, source, view } = line;
  const path = occurrence?.length ? { path: occurrence } : {};
  return source.kind === 'silhouette' ? { view, face: { body, index: source.face, ...path } } : { view, edge: { body, index: source.edge, ...path } };
}
const nameOf = (x) => JSON.stringify([x.view, x.edge ?? x.face]);

/* In a point the way to the part stands beside the edges, not in them. */
const bare = ({ body, index }) => ({ body, index });
const wayTo = ({ path }) => (path ? { path } : {});

/** Which way a dimension between two points runs, from where its text is: beside them, over them, or along them. */
function directionAt([a, b], at) {
  const within = (k) => at[k] >= Math.min(a[k], b[k]) && at[k] <= Math.max(a[k], b[k]);
  const [x, y] = [within(0), within(1)];
  if (x && !y) return 'horizontal';
  if (y && !x) return 'vertical';
  return 'aligned';
}

/**
 * The dimension that one or two clicks mean. A click is { at } on a line, or { corner: [a point on each of two lines] }.
 * Gives what `drawing.dimension.add` takes, and how it would look with its text at `at`.
 */
export async function measure(br, { sheet, picks, at, band = 1 }) {
  const found = [];
  for (const p of picks) {
    if (p.corner) {
      const [a, b] = [await lineAt(br, sheet, p.corner[0], band), await lineAt(br, sheet, p.corner[1], band)];
      if (a?.edge && b?.edge && a.view === b.view && nameOf(a) !== nameOf(b)) {
        found.push({ view: a.view, point: { edges: [bare(a.edge), bare(b.edge)], ...wayTo(a.edge) } });
        continue;
      }
      if (a || b) found.push(a ?? b);
    } else {
      const x = await lineAt(br, sheet, p.at, band);
      if (x) found.push(x);
    }
  }
  if (found.length < picks.length) throw new Error('Click on a line of a view.');
  const [a, b] = found;
  if (b && a.view !== b.view) throw new Error('Both ends of a dimension belong to the same view.');
  if (b && nameOf(a) === nameOf(b) && !a.point) throw new Error('Click on another line for the other end.');

  let refusal = null;
  const dry = async (kind, placed = true) => {
    const params = { view: a.view, kind, ...(at && placed ? { text_to_mm: at } : {}) };
    try {
      return { params, ...(await br.call('drawing.dimension.add', { ...params, dry_run: true })) };
    } catch (e) {
      // Some places are refused, for example between the lines that are measured.
      if (at && placed) return dry(kind, false);
      refusal ??= e;
      return null;
    }
  };
  /** A distance that can run in three ways goes the way its text asks for. */
  const turned = async (r, name) => {
    const tips = r?.layout?.arrows?.map((x) => x.tip);
    if (!at || tips?.length !== 2) return r;
    const direction = directionAt(tips, at);
    if (direction === 'aligned') return r;
    return (await dry({ [name]: { ...r.params.kind[name], direction } })) ?? r;
  };
  const first = async (...kinds) => {
    for (const k of kinds) {
      const r = await dry(k);
      if (r) return r;
    }
    return null;
  };

  let r;
  if (!b) {
    if (a.point) throw new Error('Click on another corner or line.');
    r = a.face ? await first({ cylinder: { face: a.face } }, { sphere: { face: a.face } }, { cone: { face: a.face } }, { torus: { face: a.face } }) : (await turned(await dry({ length: { edge: a.edge } }), 'length')) ?? (await dry({ radial: { edge: a.edge } }));
  } else if (a.face && b.face) {
    r = await first({ silhouettes: { a: { face: a.face, side: 'near' }, b: { face: b.face, side: 'near' } } });
  } else {
    // A circle is measured from its center.
    const ends = [];
    for (const x of found) {
      if (x.face) throw new Error('A distance to the outline of a round face cannot be measured from here. Click on another line.');
      const round = x.edge && (await dry({ radial: { edge: x.edge } }, false));
      ends.push(x.point ? { point: x.point } : round ? { point: { centre: bare(x.edge), ...wayTo(x.edge) } } : { edge: x.edge });
    }
    refusal = null;
    const [p, q] = ends;
    r =
      p.point && q.point
        ? await turned(await dry({ linear: { a: p.point, b: q.point } }), 'linear')
        : await first({ centres: { a: p, b: q } }, ...(p.edge && q.edge ? [{ angle: { a: p.edge, b: q.edge } }] : []));
  }
  if (!r) throw refusal ?? new Error('This cannot be measured in this view.');
  return { params: r.params, text: r.text ?? r.measured_text ?? '', layout: r.layout ?? null };
}

/** What a tool needs to know about the line under a click. */
export const pickLine = (br, { sheet, at, band = 1 }) => lineAt(br, sheet, at, band);
