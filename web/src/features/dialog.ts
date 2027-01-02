/** What a feature dialog holds and how it reacts, apart from how it is shown: windows use it, and so does the MCP server. */
import { api } from '../api';
import type { AppState, BodySnapshot, CompositePart, DialogKind, JointItem, SelectionItem, TimelineItem } from '../types';
import { bodyItem, bodyModel } from '../viewer/bodyModel';
import { turned } from '../viewer/pick';
import { startIn } from './common';
import { FEATURES, allFields, holeSize, hostBody, requiredBoxes, type Build, type Ctx, type Field, type Sels, type Values } from './defs';
import { undrawn } from './simple';
import { SIZES, sizesOf } from './sizes';
import { asNow, changing, followAll, followers, isWorkedOut, signature } from './follow';
import { JOINT_TYPES, jointValues } from './joints';

export interface Session {
  kind: DialogKind;
  name: string;
  renamed: boolean;
  values: Values;
  sels: Sels;
  /** The selection box that takes clicks. */
  focus: string | null;
  touched: Set<string>;
  /** Something was selected at least once, so empty boxes show as errors. */
  started: boolean;
  editing: { id: number; position: number; featurePos: number } | null;
  base: BodySnapshot[] | null;
  /** A reopened feature as it was accepted. Nothing when it failed: then accepting it tries again. */
  was?: { sig: string; said: string };
}

export type BoxField = Extract<Field, { t: 'box' }>;
export const boxFields = (fields: Field[], v: Values) => allFields(fields, v).filter((f): f is BoxField => f.t === 'box');
export const contextOf = (state: AppState, s: Session | null): Ctx => ({ state, bodies: s?.base ?? state.bodies, editing: Boolean(s?.editing) });

export function nextName(timeline: Array<{ name: string }>, title: string): string {
  let n = 0;
  for (const t of timeline) {
    const m = t.name.match(/^(.*) (\d+)$/);
    if (m && m[1] === title) n = Math.max(n, Number(m[2]));
  }
  return `${title} ${n + 1}`;
}

export function accepts(f: BoxField, s: SelectionItem): boolean {
  const a = f.accept;
  // A curve in space has no regions and no plane.
  if (s.kind === 'sketch') return Boolean(f.whole) && !(s.space && (a.flat || !a.kinds.some((k) => k === 'sketchCurve' || k === 'sketchPoint')));
  if (!a.kinds.includes(s.kind)) return false;
  if (s.kind === 'face') {
    if (a.planar && s.surfaceType !== 'plane') return false;
    if (a.axial && !s.axis) return false;
    if (a.round && !turned(s.surfaceType)) return false;
  }
  if ((s.kind === 'edge' || s.kind === 'sketchCurve') && a.straight && !s.dir) return false;
  if ((s.kind === 'edge' || s.kind === 'sketchCurve') && a.round && !s.axis) return false;
  if ((s.kind === 'edge' || s.kind === 'sketchCurve') && a.axial && !s.axis && !s.dir) return false;
  if (a.flat && s.space) return false;
  return true;
}

/** Applies what follows from a new set of selections: operation, scope, titles. */
export function settle(s: Session, c: Ctx): Session {
  const d = FEATURES[s.kind]!;
  let values = s.values;
  if (d.adapt && (!s.editing || s.kind === 'thread' || s.kind === 'advancedThread' || s.kind === 'spurGear' || s.kind === 'autoLayout')) values = { ...values, ...d.adapt(values, s.sels, c, s.touched) };
  let sels = s.sels;
  if (!s.editing && !s.touched.has('scope') && 'op' in values && values.op !== 'new') {
    const host = hostBody(s.sels.profiles, c) ?? Object.values(s.sels).flat().find((x) => x.body)?.body ?? c.bodies.filter((b) => b.visible)[0]?.name;
    // Faces to thicken bring all the parts they are on.
    const all = s.kind === 'thicken' ? [...new Set((s.sels.seeds || []).filter((x) => x.kind === 'face').map((x) => x.body!))] : [];
    const hosts = all.length ? all : host ? [host] : [];
    if (hosts.length && (sels.scope?.[0]?.body !== hosts[0] || (all.length && sels.scope.length !== all.length))) sels = { ...sels, scope: hosts.map(bodyItem) };
  }
  if (s.kind === 'hole' && !s.touched.has('scope') && sels.points?.length && !sels.scope?.length) {
    const all = c.bodies.filter((b) => b.visible);
    if (all.length === 1) sels = { ...sels, scope: [bodyItem(all[0].name)] };
  }
  const name = d.autoTitle && !s.renamed ? d.autoTitle(values, c, s.name) : s.name;
  return { ...s, values, sels, name };
}

/** A new dialog. What was picked before goes into the first boxes that take it. */
export function begin(kind: DialogKind, picked: SelectionItem[], from: AppState, preset: Values = {}): Session | null {
  const d = FEATURES[kind];
  if (!d) return null;
  const values = { ...startIn(d.defaults, kind, from.doc.units), ...preset };
  const c: Ctx = { state: from, bodies: from.bodies, editing: false };
  const boxes = boxFields(d.fields(values, {}, c), values);
  const sels: Sels = {};
  for (const item of picked) {
    const box = boxes.find((b) => b.key !== 'scope' && accepts(b, item) && !(b.max && (sels[b.key]?.length ?? 0) >= b.max));
    if (box) sels[box.key] = [...(sels[box.key] || []), item];
  }
  const focus = boxes.find((b) => b.key !== 'scope' && !sels[b.key]?.length)?.key ?? boxes[0]?.key ?? null;
  const started = Object.keys(sels).length > 0;
  /** One that takes a single thing and has it: the next one is waiting. */
  const full = (b: BoxField | undefined) => b?.max === 1 && Boolean(sels[b.key]?.length);
  return settle(
    { kind, name: nextName([...from.timeline, ...from.composites], d.title), renamed: false, values, sels, focus: started && !full(boxes[0]) ? (boxes[0]?.key ?? focus) : focus, touched: new Set(), started, editing: null, base: null },
    c
  );
}

/** The dialog of a feature as it was accepted, with what it was built on. */
export async function reopen(item: TimelineItem, state: AppState): Promise<Session> {
  const r = await api.inspectFeature(item.id, undefined, followers(state.timeline));
  const ui = r.ui;
  const kind = ui?.kind;
  const d = kind && FEATURES[kind];
  if (/^Import /.test(item.name) && !ui) throw new Error(`${item.name} holds an imported shape. There is nothing to edit in it, but other features can change it.`);
  if (!ui || !kind || !d) {
    const values = sizesOf(item, r.info.definition);
    if (!values) throw new Error(`${item.name} was not made in SolidShape and has no dimensions to edit.`);
    const s: Session = {
      ...open,
      kind: 'sizes',
      name: item.name,
      renamed: true,
      values,
      sels: {},
      editing: { id: item.id, position: r.position ?? item.pos, featurePos: r.featurePos ?? item.pos },
      base: r.baseBodies,
    };
    return item.error ? s : { ...s, was: { sig: signature(SIZES.build(values, {}, contextOf(state, s)) as Build), said: said(s) } };
  }
  const sels = asNow(ui.sels, r.baseBodies.map(bodyModel), state);
  const values = { ...d.defaults, ...ui.values };
  const c: Ctx = { state, bodies: r.baseBodies, editing: true };
  const s: Session = {
    kind,
    name: item.name,
    renamed: d.autoTitle?.(values, c, item.name) !== item.name,
    values,
    sels,
    focus: boxFields(d.fields(values, sels, c), values)[0]?.key ?? null,
    touched: new Set(['op', 'scope', 'flip', 'size', 'pitch', ...(ui.values.standard === 'custom' ? ['diameter'] : [])]),
    started: true,
    editing: { id: item.id, position: r.position ?? item.pos, featurePos: r.featurePos ?? item.pos },
    base: r.baseBodies,
  };
  return r.sig && !item.error ? { ...s, was: { sig: r.sig, said: said(s) } } : s;
}
const said = (s: Session) => JSON.stringify([s.name, s.values]);
/** Whether accepting it would change nothing. */
export const isAsWas = (s: Session, build: Build) => Boolean(s.was) && s.was!.sig === signature(build) && s.was!.said === said(s);

const open = { focus: null, touched: new Set<string>(), started: true, base: null };
export const reopenJoint = (j: JointItem, state: AppState): Session => ({
  ...open,
  kind: 'joint',
  name: j.name,
  // A name that somebody gave stays when the type changes.
  renamed: !JOINT_TYPES.some((t) => new RegExp(`^${t.label} \\d+$`).test(j.name)),
  values: jointValues(j, state),
  sels: j.ui ? asNow(j.ui.sels, state.bodies.map(bodyModel), state) : {},
  focus: 'a',
  editing: { id: j.id, position: 0, featurePos: Infinity },
});
export const reopenComposite = (c: CompositePart, state: AppState): Session => ({
  ...open,
  kind: 'compositePart',
  name: c.name,
  renamed: true,
  values: { id: c.id, closed: c.closed },
  sels: { parts: c.bodies.filter((n) => state.bodies.some((b) => b.name === n)).map(bodyItem) },
  focus: 'parts',
  editing: null,
});

/** Another value, and what it brings with it. */
export function withValue(s: Session, key: string, value: unknown, c: Ctx): Session {
  const values: Values = { ...s.values, [key]: value };
  const touched = new Set(s.touched).add(key);
  // A cut goes into the material, so choosing Remove turns the arrow round until the user turns it back.
  if (key === 'op' && s.kind === 'extrude' && !touched.has('flip')) values.flip = value === 'remove' || value === 'intersect';
  if (s.kind === 'hole' && ['standard', 'type', 'size', 'bolt', 'fit', 'pitch', 'tap'].includes(key)) Object.assign(values, holeSize(values, key));
  const had = boxFields(FEATURES[s.kind]!.fields(s.values, s.sels, c), s.values);
  const fs = boxFields(FEATURES[s.kind]!.fields(values, s.sels, c), values);
  // A box that now asks for something else lets go of what it held.
  const sels = { ...s.sels };
  for (const f of fs) {
    const before = had.find((h) => h.key === f.key);
    if (before && before.label !== f.label && sels[f.key]?.length) sels[f.key] = sels[f.key].filter((x) => accepts(f, x));
  }
  const next = { ...s, values, touched, sels };
  // What a choice asks for is picked next.
  const asked = fs.find((f) => f.key !== 'scope' && !f.optional && !sels[f.key]?.length && had.find((h) => h.key === f.key)?.label !== f.label);
  if (asked && (sels[s.focus!]?.length || !fs.some((f) => f.key === s.focus))) return { ...next, focus: asked.key };
  const keep = fs.some((f) => f.key === s.focus);
  const empty = fs.find((f) => f.key !== 'scope' && !s.sels[f.key]?.length);
  return { ...next, focus: keep && !(empty && !['depth', 'flip'].includes(key) && !s.sels[s.focus!]?.length) ? s.focus : empty?.key ?? fs[0]?.key ?? null };
}

export const fieldsOf = (s: Session, c: Ctx) => FEATURES[s.kind]!.fields(s.values, s.sels, c);
/** Boxes that still need a pick. */
export const missingIn = (s: Session, fields: Field[]) => requiredBoxes(fields, s.values).filter((f) => !s.sels[f.key]?.length);
export function buildOf(s: Session, c: Ctx): Build | string | null {
  const drawn = (s.sels.features ?? []).map((x) => c.state.timeline.find((t) => t.id === x.feature)).find((t) => t?.copies);
  if (drawn) return `${drawn.name} is simplified and cannot be copied. Turn off Simplified in ${drawn.name} first.`;
  const build = FEATURES[s.kind]!.build(s.values, s.kind === 'joint' ? asNow(s.sels, c.bodies.map(bodyModel), c.state) : s.sels, c);
  return (build && typeof build !== 'string' && build.full && undrawn(build.full.copies, c, s.editing)) || build;
}

/** Makes the feature, or changes it, and works out again what follows from it. Gives the model as it is then. */
export async function commit(s: Session, build: Build, onState: (s: AppState) => void, onError: (m: string) => void, onMade: () => void = () => {}): Promise<{ state: AppState; result: Record<string, any> }> {
  if (build.keep) {
    const { state } = await api.updateMeta({ composite: { ...build.keep, name: s.name } });
    onState(state);
    onMade();
    return { state, result: {} };
  }
  return s.editing ? changing(() => make(s, build, onState, onError, onMade)) : make(s, build, onState, onError, onMade);
}
async function make(s: Session, build: Build, onState: (s: AppState) => void, onError: (m: string) => void, onMade: () => void) {
  const gesture = `feature-${Date.now()}`;
  const r = await api.commitFeature({
    command: build.command,
    params: build.params,
    name: s.name,
    ui: { kind: s.kind, values: s.values, sels: s.sels },
    consumes: build.consumes,
    before: build.before,
    or: build.or,
    full: build.full,
    steps: build.steps,
    setup: build.setup,
    editing: s.editing?.id ?? null,
    sig: signature(build),
    follows: isWorkedOut(s.kind, s.values, s.sels),
    gesture,
  });
  onState(r.state);
  onMade();
  if (!s.editing) return r;
  const at = r.state.timeline.find((t) => t.id === (r.result.feature ?? s.editing!.id))?.pos ?? 0;
  return { ...r, state: await followAll(r.state, at, gesture, onState, onError) };
}
