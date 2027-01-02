/** The document in words. */
import { isCurve, isPlane, isSketch } from '../app/rows';
import { FEATURES, type Field, type Values } from '../features/defs';
import { asNow } from '../features/follow';
import { outOfPlace } from '../features/simple';
import type { AppState, BodySnapshot, JointItem, SelectionItem, SketchDetail, TabItem, TimelineItem, Vec3 } from '../types';
import { bodyModel } from '../viewer/bodyModel';
import { definedCurves } from '../viewer/defined';
import { drawnRegions, isDrawn, ownRegions, sketchFrame, slotCap } from '../viewer/sketchGeom';
import { readable } from '../wording';
import { at, drawnSketch, refOf, round } from './refs';

export const TYPES: Record<TabItem['type'], string> = { 'part-studio': 'Part Studio', assembly: 'assembly', 'variable-studio': 'Variable Studio', drawing: 'drawing' };
export const kindOf = (t: TimelineItem) => (t.ui && FEATURES[t.ui.kind] ? t.ui.kind : isPlane(t) ? 'plane' : isCurve(t) ? 'curve' : isSketch(t) ? 'sketch' : /^Import /.test(t.name) ? 'import' : String(t.command || t.kind || 'feature'));
const errorOf = (t: TimelineItem, s: AppState) => (t.error || t.failed ? readable(t.error || 'It cannot be built.') : outOfPlace(s).get(t.id));
/** What was put into an assembly is told as its instances. */
export const rowsOf = (s: AppState) => (s.assembly ? [] : s.timeline).filter((t) => !t.auto && t.partOf == null);

/** Corners of the box around a part, in model space. */
export function boxOf(b: BodySnapshot): [number[], number[]] | null {
  const exact = b.bounds as { min: Vec3; max: Vec3 } | null;
  const m = b.place ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // What is drawn is a little smaller where it is round, so its box is only taken where there is no better one.
  if (exact && !b.copies?.length && [0, 1, 2, 4, 5, 6, 8, 9, 10].every((k) => Math.min(Math.abs(m[k]), Math.abs(Math.abs(m[k]) - 1)) < 1e-9)) {
    const [p, q] = [exact.min, exact.max].map((c) => [0, 1, 2].map((k) => m[k] * c[0] + m[4 + k] * c[1] + m[8 + k] * c[2] + m[12 + k]));
    return [p.map((x, k) => Math.min(x, q[k])), p.map((x, k) => Math.max(x, q[k]))];
  }
  const { box } = bodyModel(b);
  return box.isEmpty() ? null : [[box.min.x, -box.max.z, box.min.y], [box.max.x, -box.min.z, box.max.y]];
}
const sizeOf = (b: BodySnapshot | undefined) => {
  const k = b && boxOf(b);
  return k ? `box ${at(k[0])} to ${at(k[1])}` : '';
};
/** How many pieces a part is in that do not touch. A hollow inside is none of them: its walls look the other way. */
function piecesOf(b: BodySnapshot): number {
  if (b.volumeMm3 == null || b.copies?.length) return 1;
  const known = pieces.get(b.mesh);
  if (known) return known;
  const p = bodyModel(b).geometry.getAttribute('position').array;
  if (p.length > 5_400_000) return 1;
  // Corners in the same place are one, whichever triangle they came with.
  const at = new Map<string, number>();
  const up: number[] = [];
  const corner = (i: number) => {
    const key = `${Math.round(p[i] * 1e3)},${Math.round(p[i + 1] * 1e3)},${Math.round(p[i + 2] * 1e3)}`;
    let k = at.get(key);
    if (k === undefined) at.set(key, (k = up.push(up.length) - 1));
    return k;
  };
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const first: number[] = [];
  for (let i = 0; i < p.length; i += 9) {
    const [x, y, z] = [corner(i), corner(i + 3), corner(i + 6)];
    up[root(y)] = root(x);
    up[root(z)] = root(x);
    first.push(x);
  }
  const volume = new Map<number, number>();
  first.forEach((x, n) => {
    const [a, b, c] = [n * 9, n * 9 + 3, n * 9 + 6];
    const v = p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    volume.set(root(x), (volume.get(root(x)) ?? 0) + v);
  });
  const n = Math.max(1, [...volume.values()].filter((v) => v > 1e-6).length);
  pieces.set(b.mesh, n);
  return n;
}
const pieces = new WeakMap<object, number>();
export function partLine(b: BodySnapshot): string {
  const m = bodyModel(b);
  const n = piecesOf(b);
  const bits = [
    n > 1 ? `in ${n} SEPARATE PIECES that do not touch` : '',
    b.volumeMm3 != null ? `volume ${round(b.volumeMm3, 2)} mm³` : `surface, area ${round(b.areaMm2 ?? 0, 2)} mm²`,
    sizeOf(b),
    b.isMesh ? `a MESH of ${b.mesh.faceOf.length} triangles, no solid: features for solids do not work on it until convertMesh makes it one` : b.rough ? '' : `${m.faces.size} faces, ${m.edges.length} edges`,
    b.color ? `color ${b.color}` : '',
    b.opacity < 1 ? `opacity ${b.opacity}` : '',
    b.visible ? '' : 'hidden',
  ];
  return `part:${b.name} — ${bits.filter(Boolean).join(', ')}`;
}
const freedom = (s: AppState, id: number) => {
  const d = s.sketches.find((k) => Number(k.id) === id)?.detail;
  if (!d) return '';
  const own = d.planar_dof ?? d.dof;
  return d.fully_constrained || own === 0 ? 'fully defined' : own != null ? `${own} degrees of freedom left` : '';
};
export function featureLine(t: TimelineItem, s: AppState): string {
  const kind = kindOf(t);
  const k = kind === 'sketch' ? drawnSketch(s, t.id) : null;
  const on = kind === 'sketch' && t.ui?.sels.plane?.[0];
  const twins = s.timeline.filter((x) => !x.auto && x.name === t.name).length > 1;
  const bits = [
    kind === 'sketch' ? `sketch${on ? ` on ${refOf(on, s)}` : ''}` : FEATURES[t.ui?.kind as 'extrude'] ? kind : kind.replace(/^\w+\./, ''),
    k ? freedom(s, t.id) : '',
    k ? `${ownRegions(k.detail).length} regions` : '',
    t.suppressed ? 'suppressed' : '',
    t.rolled_back ? 'rolled back' : '',
    t.hidden && (k || kind === 'plane') ? 'hidden' : '',
    errorOf(t, s) ? `ERROR: ${errorOf(t, s)}` : '',
  ];
  return `${t.name}${twins ? ` (#${t.id})` : ''} — ${bits.filter(Boolean).join(', ')}`;
}
/** Edges and faces lose their names to what comes after, so of those only the number is told. */
function picked(list: SelectionItem[], s: AppState): string {
  const plain = list.filter((i) => !['face', 'edge', 'vertex'].includes(i.kind));
  const count = new Map<string, number>();
  for (const i of list) if (!plain.includes(i)) count.set(`${i.kind}|${i.body}`, (count.get(`${i.kind}|${i.body}`) ?? 0) + 1);
  const some = plain.map((i) => refOf(i, s));
  return [...some.slice(0, 4), ...(some.length > 4 ? [`${some.length - 4} more`] : []), ...[...count].map(([k, n]) => `${n} ${n > 1 ? { face: 'faces', edge: 'edges', vertex: 'corners' }[k.split('|')[0]] : k.split('|')[0]} of ${k.slice(k.indexOf('|') + 1)}`)].join('; ');
}
/** What a feature was given: its sizes, the choices that are not the usual ones, and what was picked. */
export function settings(t: TimelineItem, s: AppState): string {
  const d = t.ui && FEATURES[t.ui.kind];
  if (!d || !t.ui) return '';
  const v = { ...d.defaults, ...t.ui.values } as Values;
  const sels = asNow(t.ui.sels ?? {}, s.bodies.map(bodyModel), s);
  const lines = (fields: Field[]): string[] =>
    fields.flatMap((f) => {
      const turned = 'flip' in f && f.flip && v[f.flip] ? [f.flip] : [];
      if (f.t === 'group') return lines(f.kids);
      if (f.t === 'info') return [];
      if (f.t === 'box') return [...(sels[f.key]?.length && !(f.key === 'scope' && s.bodies.length < 2) ? [`${f.key}: ${picked(sels[f.key], s)}`] : []), ...turned];
      const x = v[f.key];
      if (f.t === 'num') return [`${f.key}: ${x ?? f.preset ?? ''}`, ...turned];
      if (f.t === 'check') return x ? [f.key, ...lines(f.kids ?? [])] : [];
      if (f.t === 'facing') return [...(x ? [f.key] : []), ...(Number(v[f.quarter]) ? [`${f.quarter}: ${Number(v[f.quarter]) / 90}`] : [])];
      if (f.t === 'file') return [];
      return x != null && x !== '' && x !== d.defaults[f.key] ? [`${f.key}: ${x}`, ...turned] : turned;
    });
  return lines(d.fields(v, sels, { state: s, bodies: s.bodies, editing: true })).join(', ');
}
/** What was set in its dialog, apart from what things are called. */
const given = (t: TimelineItem) => JSON.stringify([t.ui?.values, Object.entries(t.ui?.sels ?? {}).map(([k, l]) => [k, l.map((i) => [i.kind, i.ref ?? i.regionKey ?? i.feature ?? '', i.sketch, i.flip])])]);
const withSettings = (t: TimelineItem, s: AppState) => {
  const more = kindOf(t) === 'sketch' ? sizesIn(s, t.id) : settings(t, s);
  return `${featureLine(t, s)}${more ? ` | ${more}` : ''}`;
};
/** Which way a joint lets things move, in the assembly. */
const wayOf = (j: JointItem) => {
  if (!j.at) return '';
  const [z, o] = [`(${j.at.z.map((x) => round(x, 4)).join(', ')})`, `(${j.at.origin.map((x) => round(x)).join(', ')})`];
  const how: Record<string, string> = { revolute: `turns about ${z} through ${o}`, slider: `slides along ${z}`, cylindrical: `turns about and slides along ${z} through ${o}`, pin_slot: `turns about ${z} and slides across it, at ${o}`, planar: `slides in the plane facing ${z} at ${o}`, ball: `turns every way about ${o}` };
  return how[j.type] ? `, ${how[j.type]}` : '';
};
export const jointLine = (j: JointItem, s: AppState) => {
  const name = (id: number) => s.assembly?.instances.find((i) => i.id === id)?.name ?? 'the assembly';
  const values = j.values.map((v) => `${v.name} ${round(v.value)} ${v.unit}${v.limits ? ` (limits ${v.limits.map((x) => x ?? '–').join(' to ')})` : ''}`);
  return `${j.name} — ${j.type}, ${name(j.a)} and ${name(j.b)}${wayOf(j)}${values.length ? `, now at ${values.join(', ')}` : ''}${j.offset ? `, offset ${round(j.offset)} mm` : ''}${j.angle ? `, turned by angle ${round(j.angle)} deg` : ''}${j.flip ? ', flip' : ''}${j.suppressed ? ', suppressed' : ''}${j.error ? `, ERROR: ${readable(j.error)}` : ''}`;
};

const section = (title: string, lines: string[]) => (lines.length ? `\n${title}:\n${lines.map((l) => `  ${l}`).join('\n')}` : '');
export const tabLine = (t: TabItem, s: AppState) => `${t.name} — ${TYPES[t.type]}${t.id === s.activeTabId ? ', this one is open' : ''}${t.configs.length ? `, configurations: ${t.configs.map((c) => c.name).join(', ')}` : ''}${t.type === 'part-studio' && t.id !== s.activeTabId && t.parts?.length ? `, parts: ${t.parts.join(', ')}` : ''}`;
export const variableLine = (p: AppState['params'][number], s: AppState) => {
  const from = Object.entries(s.uses).find(([, list]) => list.includes(p.name))?.[0];
  return `#${p.name} = ${p.expression}${p.value != null && !/^-?[\d.]+( \w+)?$/.test(p.expression) ? ` (${round(p.value, 5)}${p.unit ? ` ${p.unit}` : ''})` : ''}${p.comment ? ` — ${p.comment}` : ''}${from ? ` — from ${s.tabs.find((t) => t.key === from)?.name}` : ''}${p.error ? ` — ERROR: ${readable(p.error)}` : ''}`;
};
/** Dimensions of sketches and features are variables for the engine as well, but nobody's own. */
export const variablesOf = (s: AppState) => s.params.filter((p) => !p.source || p.source === 'user');

/** From here on the sizes of all features would be more than anybody reads at once. */
const MANY = 120;
export function overview(s: AppState): string {
  const tab = s.tabs.find((t) => t.id === s.activeTabId);
  const rows = rowsOf(s);
  const planes = s.planes.map((p) => `${p.name}${p.hidden ? ' (hidden)' : ''}`);
  const folder = new Map(s.folders.flatMap((f) => f.features.map((id) => [id, f.name] as const)));
  const own = Object.entries(s.props).filter(([k, v]) => k && Object.keys(v).length);
  return [
    `${s.doc.name} — unit ${s.doc.units}${s.doc.viewing ? `, showing an older state: ${s.doc.viewing.name}. Go back to the current one or restore it before changing anything` : ''}`,
    section('Tabs', s.tabs.map((t) => tabLine(t, s))),
    tab?.type === 'part-studio' || tab?.type === 'assembly' ? section(`Features of ${tab.name}, in order`, rows.map((t) => `${rows.length > MANY ? featureLine(t, s) : withSettings(t, s)}${folder.has(t.id) ? ` [folder ${folder.get(t.id)}]` : ''}`)) : '',
    rows.length > MANY ? 'There are too many features to tell their sizes here; get_feature and get_sketch do.' : '',
    section('Planes besides Top, Front and Right', planes),
    section('Parts', s.bodies.filter((b) => b.instance == null).map((b) => `${partLine(b)}${own.some(([k]) => k === b.name) ? `, ${Object.entries(s.props[b.name]).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => `${k}: ${v}`).join(', ')}` : ''}`)),
    s.isolated ? `\nShown alone: ${s.isolated.join(', ')}` : '',
    section('Composite parts', s.composites.map(compositeLine)),
    s.assembly ? section('Instances', s.assembly.instances.map((i) => `#${i.id} ${i.name} — ${i.grounded ? 'fixed' : i.free ? `moves in ${i.free} way${i.free > 1 ? 's' : ''}` : 'held by joints'}${i.source ? `, from ${s.tabs.find((t) => t.key === i.source)?.name ?? '?'}` : ''}, parts: ${i.bodies.map((n) => `${n} (${sizeOf(s.bodies.find((b) => b.name === n))})`).join(', ')}`)) : '',
    s.assembly ? section('Joints', s.assembly.joints.map((j) => jointLine(j, s))) : '',
    s.assembly?.links.length ? section('Relations', s.assembly.links.map((l) => `#${l.index} ${s.assembly!.joints.find((j) => j.id === l.a)?.name} drives ${s.assembly!.joints.find((j) => j.id === l.b)?.name}, ratio ${round(l.ratio, 5)}`)) : '',
    section('Variables', variablesOf(s).map((p) => variableLine(p, s))),
    s.configs.rows.length ? section('Configurations', s.configs.rows.map((r) => `${r.name}${r.name === s.configs.active ? ' (shown)' : ''} — ${s.configs.columns.map((c) => `${c.label}: ${r.values[c.key] ?? '–'}`).join(', ')}`)) : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const SAME = 'Nothing changed in the model.';
const compositeLine = (c: AppState['composites'][number]) => `${c.name} — ${c.closed ? 'closed' : 'open'}, of ${c.bodies.join(', ')}`;
/** What a call changed, so that nobody has to ask for everything again. */
export function changes(was: AppState, now: AppState): string {
  const out: string[] = [];
  if (was.activeTabId !== now.activeTabId) return overview(now);
  const old = new Map(rowsOf(was).map((t) => [t.id, t]));
  const rows = rowsOf(now);
  for (const t of rows) {
    const o = old.get(t.id);
    const other = !o || given(o) !== given(t);
    // What is in a sketch is told by itself.
    if (other || featureLine(o, was) !== featureLine(t, now)) out.push(`${o ? 'Now' : 'New'}: ${other && kindOf(t) !== 'sketch' ? withSettings(t, now) : featureLine(t, now)}`);
  }
  for (const t of old.values()) if (!rows.some((x) => x.id === t.id)) out.push(`Gone: ${t.name}`);
  const [before, after] = [was, now].map((s) => new Map(s.bodies.map((b) => [b.name, b])));
  let same = 0;
  /** The same shape under another name. */
  const called = new Map([...after.values()].filter((b) => !before.has(b.name)).flatMap((b) => {
    const like = (x: BodySnapshot) => partLine({ ...x, name: '' });
    const o = [...before.values()].find((x) => !after.has(x.name) && x.instance === b.instance && like(x) === like(b));
    return o ? [[o.name, b.name] as const] : [];
  }));
  for (const [o, n] of called) out.push(`Renamed: part:${o} is now ${partLine(after.get(n)!)}`);
  for (const [n, b] of after) {
    if ([...called.values()].includes(n)) continue;
    const o = before.get(n);
    const line = partLine(b);
    if (o && partLine(o) === line && o.mesh === b.mesh) same++;
    else out.push(`${o ? 'Changed' : 'New'}: ${line}${o?.volumeMm3 != null && b.volumeMm3 != null && Math.abs(o.volumeMm3 - b.volumeMm3) > 0.005 ? ` (was ${round(o.volumeMm3, 2)} mm³)` : ''}`);
  }
  for (const n of before.keys()) if (!after.has(n) && !called.has(n)) out.push(`Gone: part:${n}`);
  if (same && out.length) out.push(`${same} other part${same === 1 ? ' is' : 's are'} as before.`);
  for (const c of now.composites) {
    const o = was.composites.find((x) => x.id === c.id);
    if (!o || compositeLine(o) !== compositeLine(c)) out.push(`${o ? 'Now' : 'New'}: composite part ${compositeLine(c)}`);
  }
  for (const o of was.composites) if (!now.composites.some((x) => x.id === o.id)) out.push(`Gone: composite part ${o.name}`);
  const [vars, had] = [now, was].map((s) => variablesOf(s).map((p) => variableLine(p, s)));
  for (const v of vars) if (!had.includes(v)) out.push(`Variable ${v}`);
  for (const p of variablesOf(was)) if (!now.params.some((x) => x.name === p.name)) out.push(`Gone: #${p.name}`);
  if (now.assembly || was.assembly) {
    const lines = (s: AppState) => new Map([...(s.assembly?.instances ?? []).map((i) => [`i${i.id}`, `#${i.id} ${i.name}${i.grounded ? ', fixed' : i.free ? `, moves in ${i.free} way${i.free > 1 ? 's' : ''}` : ', held by joints'}`] as const), ...(s.assembly?.joints ?? []).map((j) => [`j${j.id}`, jointLine(j, s)] as const)]);
    const [a, b] = [lines(was), lines(now)];
    for (const [k, l] of b) if (a.get(k) !== l) out.push(`${a.has(k) ? 'Now' : 'New'}: ${l}`);
    for (const [k, l] of a) if (!b.has(k)) out.push(`Gone: ${l}`);
  }
  for (const [list, had_, what] of [[now.folders.map((f) => f.name), was.folders.map((f) => f.name), 'folder'], [now.configs.rows.map((r) => r.name), was.configs.rows.map((r) => r.name), 'configuration']] as const) {
    for (const n of list) if (!had_.includes(n)) out.push(`New: ${what} ${n}`);
    for (const n of had_) if (!list.includes(n)) out.push(`Gone: ${what} ${n}`);
  }
  if (now.configs.active !== was.configs.active && now.configs.active) out.push(`Configuration shown: ${now.configs.active}`);
  return out.join('\n') || SAME;
}

/** The constraints and dimensions of a sketch: which are sizes, and how each one reads. */
function rulesOf(d: SketchDetail): Array<{ size: boolean; text: string }> {
  const of = (c: Record<string, unknown>) => {
    const all = (list: Array<{ id?: unknown }> | undefined, keys: string[]) => keys.flatMap((n) => (typeof c[n] === 'number' && list?.[c[n]] ? [String(list[c[n]].id)] : []));
    return [...all(d.curves, ['a', 'b', 'c', 'l', 'm']), ...all(d.points, ['p', 'q']), ...(c.output ? [String(c.output)] : [])].join(', ');
  };
  return (d.constraints || []).filter((c) => !c.helper && !/^pattern_(point|radius)$/.test(String(c.type))).map((c) => {
    // A slot has its width on both sides of its line, half of it on each.
    const half = slotCap(d, c);
    const value = c.expression ?? round(Number(c.value), 4);
    const size = c.value != null ? ` = ${half ? String(value).replace(/^\((.+)\)\/2$/, '$1') : value}${c.param ? '' : ' (only measured)'}` : '';
    return { size: c.value != null, text: `${c.id} ${String(c.type).replace(/_/g, ' ')}${size}: ${of(c)}` };
  });
}
function sizesIn(s: AppState, id: number): string {
  const all = rulesOf(drawnSketch(s, id)?.detail ?? ({} as SketchDetail)).filter((r) => r.size).map((r) => r.text);
  return [...all.slice(0, 12), ...(all.length > 12 ? [`${all.length - 12} more`] : [])].join('; ');
}
/** A sketch with everything in it. Places are in its own coordinates, in mm. */
export function sketchText(s: AppState, id: number, most = 80): string {
  const k = drawnSketch(s, id);
  if (!k) return 'This sketch is not there.';
  const { detail: d } = k;
  const f = sketchFrame(d);
  const p2 = (p: number[] | undefined) => (p ? `(${p.map((x) => round(x, 4)).join(', ')})` : '?');
  const names = (c: Record<string, unknown>) => ['start', 'end', 'center'].filter((n) => c[n]).map((n) => `${n} ${c[n]}`).join(', ');
  const letter = new Set((d.links || []).filter((l) => l.kind === 'text').map((l) => l.id));
  const some = (list: string[]) => (list.length > most ? [...list.slice(0, most), `… and ${list.length - most} more; get_sketch lists them all`] : list);
  const curves = (d.curves || []).filter((c) => !c.helper && !letter.has(String(c.link))).map((c) => `${c.id} ${c.type}${c.construction ? ' (construction)' : ''}${c.link && c.fixed && !c.used ? ' (outline of the face it lies on)' : c.used ? ' (used)' : ''} ${c.type === 'circle' ? `center ${p2(c.center_at)} radius ${round(c.radius ?? 0, 4)}` : c.type === 'arc' ? `${p2(c.start_at)} to ${p2(c.end_at)} center ${p2(c.center_at)} radius ${round(c.radius ?? 0, 4)}` : c.start_at ? `${p2(c.start_at)} to ${p2(c.end_at)}` : ''}${names(c) ? ` [${names(c)}]` : ''}`);
  const ends = new Set((d.curves || []).flatMap((c) => [c.start, c.end, c.center].map(String)));
  const texts = (d.links || []).filter((l) => l.kind === 'text').map((l) => `${l.id} “${l.source.text}”, ${l.source.font ?? 'Arial'}`);
  const patterns = (d.patterns || []).map((p) => `${p.id} ${p.kind} of ${p.source.join(', ')}, ${p.counts.filter((n) => n > 1).join(' × ')}`);
  const loose = (d.points || []).filter((p) => !p.helper && !letter.has(String(p.link)) && String(p.id) !== 'origin' && !ends.has(String(p.id)) && p.at).map((p) => `${p.id} ${p2(p.at)}`);
  const rules = rulesOf(d).map((r) => r.text);
  const settled = definedCurves(d);
  const free = freedom(s, id) === 'fully defined' ? [] : (d.curves || []).filter((c) => isDrawn(c) && !letter.has(String(c.link)) && !settled.has(String(c.id))).map((c) => c.id);
  const own = ownRegions(d);
  const region = (r: (typeof own)[number]) => `region:${k.name}@${r.point.map((x) => round(x)).join(',')} — area about ${Number(r.area.toPrecision(4))}`;
  // Such as the opening of a box when its lid is drawn on the rim.
  const inner = drawnRegions(d).filter((r) => !own.some((o) => o.key === r.key));
  return [
    `${k.name} — ${freedom(s, id) || 'open'}${f ? `, origin ${at(f.origin)}, x along ${at(f.x_dir)}, y along ${at(f.y_dir)}` : ''}`,
    section(`Curves (outside of this sketch: curve:${k.name}/ and the name, and point:${k.name}/ and the name for their points)`, some(curves)),
    section('Texts', texts),
    section('Patterns', patterns),
    section('Points of their own', some(loose)),
    section('Constraints and dimensions', some(rules)),
    free.length ? `\nNot fully defined yet: ${free.slice(0, 60).join(', ')}` : '',
    section('Closed regions', some(own.map(region))),
    section('Also closed, by the outline of the face. The sketch as a whole leaves these out, so pick them as well where they are meant', some(inner.map(region))),
    d.failing?.length ? `\nNot satisfied: ${JSON.stringify(d.failing)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
