/** Files that come out of a document, and the engine's own commands for what no tool here does. */
import { api, type ExportJob } from '../api';
import { changes } from './describe';
import { featureNamed, resolveAll } from './refs';
import { exact, run } from './window';

const MODELS = ['step', 'iges', '3dm', 'glb', 'usd', 'obj', '3mf', 'stl'];
const SHEETS = ['pdf', 'dxf', 'svg', 'png'];
/** Read by the server, which makes a link of it or puts it in the answer. */
export interface Made {
  file?: { path: string; name: string };
  text?: { name: string; body: string };
  kept?: string;
}
export interface Export {
  format: string;
  name?: string;
  parts?: string[];
  what?: 'model' | 'face' | 'sketch' | 'flat_pattern';
  of?: string;
  y_up?: boolean;
  ascii?: boolean;
  unit?: string;
  quality?: string;
  tolerance?: number;
  separate?: boolean;
  folder?: string;
  overwrite?: boolean;
  dpi?: number;
}
export async function exportFile(a: Export): Promise<Made> {
  const s = await exact();
  const tab = s.tabs.find((t) => t.id === s.activeTabId)!;
  const format = String(a.format ?? '').toLowerCase().replace(/^stp$/, 'step').replace(/^igs$/, 'iges').replace(/^usdz$/, 'usd');
  if (s.drawing) {
    if (!SHEETS.includes(format)) throw new Error(`A drawing is exported as ${SHEETS.join(', ')}.`);
    return { file: await api.exportDrawing({ name: a.name ?? tab.name, format, dpi: a.dpi ?? 300, ...(format === 'pdf' ? {} : { sheet: s.drawing.sheet }) }) };
  }
  const text = (r: string | { dxf: string }) => (typeof r === 'string' ? r : r.dxf);
  if (format === 'dxf') {
    if (!a.of) throw new Error('A DXF is made of a sketch, a flat face or the flat pattern of a sheet metal part. Give it in of, and say in what whether it is a sketch, face or flat_pattern.');
    if (a.what === 'flat_pattern') {
      const [b] = resolveAll(a.of, s);
      return { text: { name: `${a.name ?? `${b.body} flat pattern`}.dxf`, body: text(await api.ask('sheet.export_dxf', { body: b.body })) } };
    }
    const [i] = a.what === 'sketch' ? [{ kind: 'sketch' as const, feature: featureNamed(s, a.of.replace(/^sketch:/, '')).id, label: a.of }] : resolveAll(a.of, s);
    if (i.kind === 'sketch') return { text: { name: `${a.name ?? i.label}.dxf`, body: text(await api.ask('sketch.export_dxf', { sketch: i.feature, units: s.doc.units })) } };
    if (i.kind !== 'face' || !('point' in i)) throw new Error('Give a sketch or a flat face.');
    return { text: { name: `${a.name ?? `Face of ${i.body}`}.dxf`, body: text(await api.ask('file.export_face_dxf', { body: i.body, point: i.point }, { face: i.ref })) } };
  }
  if (!MODELS.includes(format)) throw new Error(`format is one of: ${MODELS.join(', ')}, dxf.`);
  if (!s.bodies.length) throw new Error('There are no parts to export.');
  const bodies = a.parts?.length ? [...new Set(resolveAll(a.parts, s).map((i) => i.body ?? '').filter(Boolean))] : [];
  const job: ExportJob = {
    format: format as ExportJob['format'],
    name: a.name ?? (bodies.length === 1 ? `${tab.name} - ${bodies[0]}` : tab.name),
    bodies,
    yUp: Boolean(a.y_up),
    ascii: Boolean(a.ascii),
    unit: a.unit ?? s.doc.units,
    quality: a.tolerance ? 'custom' : ((a.quality ?? 'fine') as ExportJob['quality']),
    chord: a.tolerance ?? 0.1,
    separate: Boolean(a.separate),
    ...(a.folder ? { folder: a.folder } : {}),
  };
  window.confirm = () => {
    if (!a.overwrite) throw new Error('A file with this name is there already. Give another name, or overwrite: true to replace it.');
    return true;
  };
  const made = await api.exportFile(job);
  if (!made) throw new Error('Nothing was exported.');
  return a.folder ? { kept: made.path } : { file: made };
}

/* ------------------------------------------------------------------ commands */

export async function searchCommands(q: string): Promise<string> {
  const { commands } = await api.searchCommands(q);
  return typeof commands === 'string' ? commands : JSON.stringify(commands, null, 1);
}
/** What these change here goes by tools of their own, which know more about it. */
const CLOSED = /^(edit|parameters)\./;
export async function runCommand(a: { command: string; params?: Record<string, unknown> }): Promise<string> {
  if (!a.command) throw new Error('Give the command. search_commands finds them.');
  if (CLOSED.test(a.command)) throw new Error(`${a.command} is not available here. Use undo or variables for it.`);
  const before = await exact();
  const r = await run(a.command, a.params ?? {});
  const text = JSON.stringify(r.result ?? {});
  return `${text.length > 20000 ? `${text.slice(0, 20000)} …` : text}\n${changes(before, await exact())}`;
}
