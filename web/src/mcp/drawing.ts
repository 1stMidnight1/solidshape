/** Drawings: making them, and what the toolbar of a drawing does. */
import { api } from '../api';
import { FINISHES, finishPieces } from '../drawing/finish';
import type { AppState, DrawingState, SheetObject, Vec2 } from '../types';
import { partsIn, tabNamed } from './model';
import { round } from './refs';
import { exact, run, say, state, take } from './window';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
const SIZES = ['a4', 'a3', 'a2', 'a1', 'a0'];
const STYLES: Record<string, string> = { hidden_removed: 'visible', hidden_visible: 'visible_hidden', shaded: 'shaded_visible', shaded_without_edges: 'shaded' };

const open = (s: AppState): DrawingState => {
  if (!s.drawing) throw new Error('No drawing is open. Open one with the tabs tool, or make one with create_drawing.');
  return s.drawing;
};
const sheetOf = (d: DrawingState) => d.sheets.find((s) => s.id === d.sheet)!;
const center = (o: SheetObject): Vec2 => [(o.min[0] + o.max[0]) / 2, (o.min[1] + o.max[1]) / 2];
const place = (p: number[]) => p.map((x) => round(x, 1)).join(', ');

/** What a projected view shows of the model, by where it stands. */
const shows = (d: DrawingState, v: DrawingState['sheets'][number]['views'][number], views: Map<string, typeof v>): string | null => {
  if (v.kind === 'base') return /^(front|back|top|bottom|left|right|isometric)/i.exec(v.label)?.[1].toLowerCase() ?? null;
  if ((v.kind as string) === 'pictorial') return 'isometric';
  const parent = v.parent ? views.get(v.parent) : null;
  if (v.kind !== 'projected' || !parent || shows(d, parent, views) !== 'front') return null;
  const own: Record<string, string> = { above: 'top', below: 'bottom', left: 'left', right: 'right' };
  const other: Record<string, string> = { above: 'below', below: 'above', left: 'right', right: 'left' };
  return own[d.projection === 'third' ? v.side! : other[v.side!]] ?? null;
};
export function drawingText(s: AppState): string {
  const d = open(s);
  const now = sheetOf(d);
  const views = new Map(now.views.map((v) => [v.id, v]));
  const out = [
    `Drawing with ${d.sheets.length} sheet${d.sheets.length > 1 ? 's' : ''}: ${d.sheets.map((x) => `${x.name} (${x.size.join(' × ')} mm)${x.id === d.sheet ? ' (open)' : ''}`).join(', ')}. ${d.projection} angle projection. Places are in mm on paper from the lower left corner.`,
    ...d.objects.filter((o) => o.kind !== 'title_block').map((o) => {
      const v = views.get(o.id);
      const on = [...views.values()].find((x) => x.holds.includes(o.id));
      return `${o.id} — ${v ? `view “${v.label}” (${v.kind}${v.side ? `, ${v.side}` : ''}${v.parent ? ` of ${views.get(v.parent)?.label ?? v.parent}` : ''}${shows(d, v, views) && v.kind !== 'base' ? `, shows the ${shows(d, v, views)}` : ''})` : o.kind.replace(/_/g, ' ')}${on ? ` on “${on.label}”` : ''}, ${place(o.min)} to ${place(o.max)}${o.why ? ` — PROBLEM: ${o.why}` : ''}`;
    }),
    now.cells.length ? `Title block: ${now.cells.map((c) => `${c.name}: ${c.text || '–'}`).join('; ')}` : '',
    d.refused ? `The sheet cannot be drawn: ${d.refused}` : '',
  ];
  return out.filter(Boolean).join('\n');
}
/** The open sheet as a picture of about `width` pixels. */
export async function sheetPicture(s: AppState, width = 1400): Promise<Content> {
  const d = open(s);
  const { size } = sheetOf(d);
  const dpi = Math.max(30, Math.min(400, Math.round((Math.min(3000, width) / Math.max(...size)) * 25.4)));
  const made = await api.exportDrawing({ name: 'sheet', format: 'png', sheet: d.sheet, dpi });
  const res = await fetch(`${location.pathname}/api/file/download?path=${encodeURIComponent(made.path)}`);
  if (!res.ok) throw new Error('The picture of the sheet could not be read.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { type: 'image', data: btoa(text), mimeType: 'image/png' };
}

export async function createDrawing(a: { of?: string; part?: string; configuration?: string; size?: string; projection?: string; views?: boolean; dimensions?: boolean; name?: string }): Promise<Content[]> {
  const s = await exact();
  const t = tabNamed(s, a.of ?? s.tabs.find((x) => x.id === s.activeTabId)!.name, ['part-studio', 'assembly']);
  const size = String(a.size ?? 'a3').toLowerCase();
  if (!SIZES.includes(size)) throw new Error(`size is one of: ${SIZES.join(', ')}.`);
  const projection = a.projection ?? 'third';
  if (!['first', 'third'].includes(projection)) throw new Error('projection is first or third.');
  const config = a.configuration && t.configs.find((c) => c.name === a.configuration);
  if (a.configuration && !config) throw new Error(`${t.name} has no configuration “${a.configuration}”.`);
  const parts = t.type === 'part-studio' || t.id === s.activeTabId ? await partsIn(t, a.part ? [a.part] : []) : [];
  const views = a.views !== false;
  take((await api.createDrawing({ source: t.key, dimensions: views && a.dimensions !== false && t.type === 'part-studio', ...(parts.length ? { parts } : {}), ...(config ? { configuration: config.id } : {}), template: `iso-${size}-${t.type === 'assembly' ? 'assembly' : 'part'}`, projection, views })).state);
  if (a.name) take((await api.renameTab((await state()).activeTabId, a.name)).state);
  const now = await state();
  return [{ type: 'text', text: drawingText(now) }, await sheetPicture(now)];
}

/** How a view stands: its axes in the model, and what it covers there and on paper. */
interface ViewPlace {
  direction: { origin: number[]; x: number[]; y: number[] };
  extents: { min: Vec2; max: Vec2 };
  boundary_mm: { min: Vec2; max: Vec2 };
}
/** On paper [x, y], or a point of the model [x, y, z] in one of the views. */
type Spot = number[];
export interface Edit {
  do: string;
  id?: string;
  ids?: string[];
  view?: string;
  side?: string;
  orientation?: string;
  scale?: string | null;
  style?: string | null;
  tangent_edges?: string | null;
  at?: Vec2;
  by?: Vec2;
  on?: Spot | Spot[];
  line?: [Vec2, Vec2];
  center?: Vec2;
  radius?: number;
  measure?: string;
  direction?: string;
  text?: string | null;
  text_height?: number;
  align?: string;
  decimals?: number;
  role?: string;
  tolerance?: { plus?: number; minus?: number; upper?: number; lower?: number; fit?: string } | null;
  characteristic?: string;
  value?: number;
  diameter?: boolean;
  material?: string;
  datums?: Array<string | { letters: string; material?: string }>;
  letters?: string;
  surface?: string;
  sheet?: string;
  name?: string;
  size?: string;
  landscape?: boolean;
  projection?: string;
  standard?: string;
  title_block?: Record<string, string>;
}

async function step(o: Edit): Promise<string | void> {
  const s = await state();
  const d = open(s);
  const sheet = sheetOf(d);
  const need = <T,>(x: T | null | undefined, what: string): T => {
    if (x == null || (x as unknown) === '') throw new Error(`Give ${what}.`);
    return x;
  };
  const viewNamed = (name: string | undefined) => {
    const want = need(name, 'the view');
    const all = new Map(sheet.views.map((x) => [x.id, x]));
    const v = sheet.views.find((x) => x.id === want) ?? sheet.views.find((x) => x.label.toLowerCase() === want.toLowerCase()) ?? sheet.views.find((x) => shows(d, x, all) === want.toLowerCase()) ?? sheet.views.find((x) => x.label.toLowerCase().startsWith(want.toLowerCase()));
    const box = v && d.objects.find((x) => x.id === v.id);
    if (!v || !box) throw new Error(`There is no view “${want}” on this sheet. There are: ${sheet.views.map((x) => `${x.label} (${x.id})`).join(', ') || 'none'}.`);
    return { ...v, box, middle: center(box) };
  };
  // In an assembly a point alone does not say which instance is meant; the line drawn there does.
  if (!d.model && o.on && o.view && !/view$/.test(o.do)) {
    const { direction: to, extents, boundary_mm: box } = await api.ask<ViewPlace>('drawing.view.inspect', { view: viewNamed(o.view).id });
    const onPaper = (p: Spot): Spot =>
      p.length !== 3 ? p : [to.x, to.y].map((axis, k) => box.min[k] + ((axis.reduce((n, a, i) => n + a * (p[i] - to.origin[i]), 0) - extents.min[k]) * (box.max[k] - box.min[k])) / (extents.max[k] - extents.min[k]));
    o = { ...o, on: Array.isArray(o.on[0]) ? (o.on as Spot[]).map(onPaper) : onPaper(o.on as Spot) };
  }
  const spots = (n: number): Spot[] => {
    const list = Array.isArray(o.on?.[0]) ? (o.on as Spot[]) : o.on ? [o.on as Spot] : [];
    if (list.length < n) throw new Error(`Give ${n > 1 ? `${n} places` : 'the line'} in on: [x, y] on paper, or a point of the model [x, y, z] together with view.`);
    if (list.some((p) => p.length !== 2 && p.length !== 3)) throw new Error('A place is [x, y] on paper or [x, y, z] in the model.');
    return list;
  };
  /** The line of a view at a place. */
  const lineAt = async (p: Spot): Promise<{ view: string; edge?: unknown; face?: unknown }> => {
    if (p.length === 3) return { view: viewNamed(o.view).id, edge: p };
    const { line } = await api.drawingLine({ sheet: d.sheet, at: p as Vec2, band: 1.5 });
    if (!line) throw new Error(`There is no line at ${p.join(', ')}. Look at the sheet with view_model, or give a point of the model and its view.`);
    return line;
  };
  const edgeAt = async (p: Spot) => {
    const l = await lineAt(p);
    if (!l.edge) throw new Error('This is the outline of a round face. Give an edge.');
    return l as { view: string; edge: unknown };
  };
  /** Texts stand where they are asked for on paper; the engine counts from the middle of the view. */
  const beside = (view: string, to: Vec2): Vec2 => {
    const c = center(d.objects.find((x) => x.id === view)!);
    return [to[0] - c[0], to[1] - c[1]];
  };
  const style = (x: string | null | undefined) => (x == null ? x : STYLES[x] ?? x);
  switch (o.do) {
    case 'add_view':
      await run('drawing.view.base', { sheet: d.sheet, position_mm: need(o.at, 'the place of its middle in at'), view: o.orientation ?? 'front', ...(o.scale ? { scale: o.scale } : {}), visual_style: style(o.style) ?? 'visible' });
      return;
    case 'project_view':
      await run('drawing.view.projected', { parent: viewNamed(o.view).id, side: need(o.side, 'the side: left, right, above, below or above_right and so on'), ...(o.at ? { place: /_/.test(o.side!) ? { at: o.at } : { aligned: /left|right/.test(o.side!) ? o.at[0] : o.at[1] } } : {}) });
      return;
    case 'auxiliary_view': {
      const { view, edge } = await edgeAt(spots(1)[0]);
      await run('drawing.view.auxiliary', { parent: view, edge });
      return;
    }
    case 'section_view': {
      const parent = viewNamed(o.view);
      const points = need(o.line, 'the section line as two places on paper');
      const to = need(o.at, 'where the section goes, on paper');
      const left = (points[1][0] - points[0][0]) * (to[1] - points[0][1]) - (points[1][1] - points[0][1]) * (to[0] - points[0][0]) > 0;
      const { result } = await run('drawing.view.section', { parent: parent.id, line_mm: { kind: 'full', points, arrows: left === (d.projection === 'third') ? 'right' : 'left' } });
      const n = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) || 1;
      const u = [(points[1][0] - points[0][0]) / n, (points[1][1] - points[0][1]) / n];
      const c = parent.middle;
      const away = -(to[0] - c[0]) * u[1] + (to[1] - c[1]) * u[0];
      await run('drawing.view.move', { view: result.view, to_mm: [c[0] - u[1] * away, c[1] + u[0] * away] });
      return;
    }
    case 'detail_view':
      await run('drawing.view.detail', { parent: viewNamed(o.view).id, boundary_mm: { circle: { centre: need(o.center, 'the center of the circle on paper'), radius: need(o.radius, 'its radius on paper') } }, place: { at: need(o.at, 'where the detail goes, on paper') }, ...(o.scale ? { scale: o.scale } : {}) });
      return;
    case 'edit_view': {
      const set = { ...(o.orientation ? { view: o.orientation } : {}), ...(o.scale !== undefined ? { scale: o.scale } : {}), ...(o.style !== undefined ? { visual_style: style(o.style) } : {}), ...(o.tangent_edges !== undefined ? { tangent_edges: o.tangent_edges } : {}) };
      const v = viewNamed(o.view ?? o.id);
      if (Object.keys(set).length) await run('drawing.view.edit', { view: v.id, set });
      if (o.at) await run('drawing.view.move', { view: v.id, to_mm: o.at });
      return;
    }
    case 'model_dimensions': {
      if (!d.model) throw new Error('Model dimensions are for drawings of a Part Studio.');
      const r = await api.drawingModel({ sheet: d.sheet, ...(o.view ? { view: viewNamed(o.view).id } : {}) });
      take(r.state);
      return `${r.result.added.length} dimensions added.${r.result.left.length ? ` Not shown by any line: ${r.result.left.slice(0, 20).map((x) => `${x.what} of ${x.feature}`).join(', ')}.` : ''}`;
    }
    case 'dimension': {
      const list = spots(1);
      const extra = { ...(o.text != null ? { override_text: o.text } : {}), ...(o.decimals != null ? { decimals: o.decimals } : {}), ...(o.role ? { role: o.role } : {}), ...(o.tolerance ? { tolerance: o.tolerance } : {}) };
      if (list.some((p) => p.length === 2)) {
        const { params } = await api.drawingMeasure({ sheet: d.sheet, picks: list.map((at) => ({ at })), at: o.at ?? null, band: 1.5 });
        await run('drawing.dimension.add', { ...params, ...extra });
        return;
      }
      const way = o.direction ? { direction: o.direction } : {};
      const what = o.measure ?? (list.length > 1 ? 'distance' : 'length');
      const kinds: Record<string, () => unknown> = {
        distance: () => ({ linear: { a: list[0], b: spots(2)[1], ...way } }),
        length: () => ({ length: { edge: list[0], ...way } }),
        diameter: () => ({ radial: { edge: list[0], diameter: true } }),
        radius: () => ({ radial: { edge: list[0], diameter: false } }),
        angle: () => ({ angle: { a: list[0], b: spots(2)[1] } }),
        center_distance: () => ({ centres: { a: { point: { centre: list[0] } }, b: { point: { centre: spots(2)[1] } }, ...way } }),
      };
      if (!kinds[what]) throw new Error(`measure is one of: ${Object.keys(kinds).join(', ')}.`);
      await run('drawing.dimension.add', { view: viewNamed(o.view).id, kind: kinds[what](), ...(o.at ? { text_to_mm: o.at } : {}), ...extra });
      return;
    }
    case 'edit_dimension':
      await run('drawing.dimension.edit', { dimension: need(o.id, 'the id of the dimension'), set: { ...(o.text !== undefined ? { override_text: o.text } : {}), ...(o.decimals != null ? { decimals: o.decimals } : {}), ...(o.role ? { role: o.role } : {}), ...(o.tolerance !== undefined ? { tolerance: o.tolerance } : {}), ...(o.at ? { text_to_mm: o.at } : {}) } });
      return;
    case 'note': {
      const text = { ...(o.text != null ? { content: o.text } : {}), ...(o.text_height ? { cap_mm: o.text_height } : {}), ...(o.align ? { align: o.align === 'center' ? 'centre' : o.align } : {}) };
      if (o.id) {
        await run('drawing.note.edit', { note: o.id, set: text });
        return;
      }
      need(o.text, 'the text');
      const at = need(o.at, 'its place on paper in at');
      if (!o.on) await run('drawing.note.add', { anchor: { sheet: d.sheet }, at, cap_mm: 3.5, ...text });
      else {
        const { view, edge } = await edgeAt(spots(1)[0]);
        await run('drawing.note.add', { anchor: { edge: { view, edge } }, at: beside(view, at), cap_mm: 3.5, ...text });
      }
      return;
    }
    case 'balloon': {
      const { view, edge } = await edgeAt(spots(1)[0]);
      await run('drawing.balloon.add', { view, edge, at: beside(view, need(o.at, 'its place on paper in at')) });
      return;
    }
    case 'parts_list':
      await run('drawing.table.add', { sheet: d.sheet, kind: 'parts_list' });
      return;
    case 'datum':
    case 'tolerance_frame': {
      if (o.id) {
        await run(o.do === 'datum' ? 'drawing.gdt.datum.edit' : 'drawing.gdt.frame.edit', o.do === 'datum' ? { datum: o.id, set: { letters: need(o.letters, 'the letters') } } : { frame: o.id, set: frameOf(o) });
        return;
      }
      const at = need(o.at, 'its place on paper in at');
      const [p] = o.on ? spots(1) : [];
      let holds: { view: string; controls: Record<string, unknown> };
      if (!p) {
        // Without a line it is on a dimension.
        const dimension = need(o.view, 'the line in on, or the id of a dimension in view');
        const view = sheet.views.find((v) => v.holds.includes(dimension));
        if (!view) throw new Error(`${dimension} is no dimension on this sheet.`);
        holds = { view: view.id, controls: { dimension } };
      } else if (p.length === 3) holds = { view: viewNamed(o.view).id, controls: { edge: p } };
      else {
        const { line } = await api.drawingHold({ sheet: d.sheet, at: p as Vec2, band: 1.5 });
        if (!line) throw new Error(`There is no line at ${p.join(', ')}.`);
        holds = line;
      }
      const foot = beside(holds.view, at);
      if (o.do === 'datum') await run('drawing.gdt.datum.add', { view: holds.view, controls: holds.controls, at: foot, ...(o.letters ? { letters: o.letters } : {}) });
      else await run('drawing.gdt.frame.add', { view: holds.view, controls: holds.controls, at: foot, ...frameOf(o) });
      return;
    }
    case 'surface_finish': {
      if (o.id) {
        await run('drawing.symbol.placed.edit', { placement: o.id, set: { answers: { value: o.text ?? '' } } });
        return;
      }
      const { view, edge } = await edgeAt(spots(1)[0]);
      const kind = FINISHES.find((f) => f.label.toLowerCase().replace(/ /g, '_') === (o.surface ?? 'machined'))?.id;
      if (!kind) throw new Error(`surface is one of: ${FINISHES.map((f) => f.label.toLowerCase().replace(/ /g, '_')).join(', ')}.`);
      const symbol = d.symbols.find((x) => x.name === kind)?.id ?? (await run('drawing.symbol.define', { name: kind, pieces: finishPieces(kind) })).result.symbol;
      const at: Vec2 = o.at ?? (spots(1)[0].length === 2 ? (spots(1)[0] as Vec2) : need<Vec2>(o.at, 'its place on paper in at'));
      await run('drawing.symbol.place', { symbol, anchor: { edge: { view, edge } }, at: beside(view, at), angle: 0, answers: { value: o.text ?? 'Ra 3.2' } });
      return;
    }
    case 'center_mark':
      for (const p of spots(1)) await run('drawing.center_mark.add', { ...(await edgeAt(p)), overshoot_mm: 2 });
      return;
    case 'center_line': {
      const [a, b] = [await edgeAt(spots(2)[0]), await edgeAt(spots(2)[1])];
      if (a.view !== b.view) throw new Error('Both edges have to be in the same view.');
      await run('drawing.center_line.between', { view: a.view, a: a.edge, b: b.edge, overshoot_mm: 3 });
      return;
    }
    case 'move':
      await run('drawing.object.move', { objects: need(o.ids ?? (o.id ? [o.id] : null), 'the ids of what moves'), by_mm: need(o.by, 'how far in by') });
      return;
    case 'delete':
      await run('selection.delete', { items: need(o.ids ?? (o.id ? [o.id] : null), 'the ids of what goes').map((object) => ({ type: 'drawing', drawing: d.id, object })), contents: 'delete' });
      return;
    case 'add_sheet': {
      const texts = Object.fromEntries(sheet.cells.filter((c) => c.own).map((c) => [c.name, c.text]));
      const { result } = await run('drawing.sheet.add', { after: d.sheet, orientation: sheet.size[0] >= sheet.size[1] ? 'landscape' : 'portrait', ...(Object.keys(texts).length ? { title_block_overrides: texts } : {}) });
      take((await api.drawingSheet(result.sheet)).state);
      if (o.name || o.size || o.scale || o.title_block || o.landscape != null) await sheetChange(o, result.sheet);
      return;
    }
    case 'open_sheet':
    case 'delete_sheet': {
      const want = need(o.sheet ?? o.name, 'the sheet');
      const hit = d.sheets.find((x) => x.id === want || x.name === want);
      if (!hit) throw new Error(`There is no sheet “${want}”. There are: ${d.sheets.map((x) => x.name).join(', ')}.`);
      if (o.do === 'open_sheet') {
        take((await api.drawingSheet(hit.id)).state);
        return;
      }
      if (d.sheets.length < 2) throw new Error('A drawing keeps at least one sheet.');
      if (hit.id === d.sheet) take((await api.drawingSheet(d.sheets.find((x) => x !== hit)!.id)).state);
      await run('drawing.sheet.delete', { sheet: hit.id, contents: 'delete' });
      return;
    }
    case 'edit_sheet': {
      const whole = { ...(o.projection ? { projection: o.projection } : {}), ...(o.tangent_edges ? { tangent_edges: o.tangent_edges } : {}) };
      if (Object.keys(whole).length) await run('drawing.set', whole);
      if (o.standard) await run('drawing.gdt.standard', { standard: o.standard });
      await sheetChange(o, d.sheet);
      return;
    }
    default:
      throw new Error('do is one of: add_view, project_view, auxiliary_view, section_view, detail_view, edit_view, model_dimensions, dimension, edit_dimension, note, balloon, parts_list, datum, tolerance_frame, surface_finish, center_mark, center_line, move, delete, add_sheet, open_sheet, edit_sheet, delete_sheet.');
  }
}
const frameOf = (o: Edit) => ({
  ...(o.characteristic ? { characteristic: o.characteristic } : {}),
  ...(o.value != null ? { tolerance_mm: o.value } : {}),
  ...(o.diameter != null ? { diameter: o.diameter } : {}),
  ...(o.material ? { material: o.material } : {}),
  ...(o.datums ? { datums: o.datums.map((x) => (typeof x === 'string' ? { letters: x } : x)) } : {}),
});
async function sheetChange(o: Edit, sheet: string) {
  if (o.size && !SIZES.includes(o.size.toLowerCase())) throw new Error(`size is one of: ${SIZES.join(', ')}.`);
  const change = { ...(o.name ? { name: o.name } : {}), ...(o.size ? { size: { standard: o.size.toLowerCase() } } : {}), ...(o.landscape != null ? { orientation: o.landscape ? 'landscape' : 'portrait' } : {}), ...(o.scale !== undefined ? { scale: o.scale } : {}), ...(o.title_block ? { title_block_overrides: o.title_block } : {}) };
  if (Object.keys(change).length) await run('drawing.sheet.set', { sheet, ...change });
}

export async function editDrawing(steps: Edit[]): Promise<Content[]> {
  open(await state());
  if (!steps?.length) throw new Error('Give one or more steps.');
  for (const [i, o] of steps.entries()) {
    try {
      const said = await step(o);
      if (said) say(said);
    } catch (e) {
      throw new Error(`Step ${i + 1} (${o.do}): ${(e as Error).message}${i ? ` The ${i} step${i > 1 ? 's' : ''} before it ${i > 1 ? 'are' : 'is'} done.` : ' Nothing was changed.'}`);
    }
  }
  const now = await state();
  return [{ type: 'text', text: drawingText(now) }, await sheetPicture(now)];
}
