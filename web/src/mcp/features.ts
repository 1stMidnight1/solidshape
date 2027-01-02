/** The feature dialogs, filled in by an AI. */
import { isCurve, isSketch } from '../app/rows';
import { FEATURES, allFields, tidy, type Field, type Values } from '../features/defs';
import { accepts, begin, boxFields, buildOf, commit, contextOf, fieldsOf, missingIn, reopen, reopenComposite, reopenJoint, settle, withValue, type BoxField, type Session } from '../features/dialog';
import { LAB } from '../features/lab';
import type { AppState, DialogKind, SelectionItem } from '../types';
import { readable } from '../wording';
import { changes } from './describe';
import { featureNamed, refOf, resolve, type Ref } from './refs';
import { notices, exact, say, take } from './window';

export type Selections = Record<string, Array<Ref | Picked> | Ref | Picked>;
/** Some features keep something of their own with what was picked, such as how many or which way round. */
type Picked = { ref: Ref; [more: string]: unknown };

const KINDS = (Object.keys(FEATURES) as DialogKind[]).filter((k) => k !== 'sizes');
const kindNamed = (type: string): DialogKind => {
  const t = String(type ?? '').trim();
  const hit = KINDS.find((k) => k === t) ?? KINDS.find((k) => k.toLowerCase() === t.toLowerCase().replace(/[ _-]/g, '') || FEATURES[k]!.title.toLowerCase() === t.toLowerCase());
  if (!hit) throw new Error(/^sketch$/i.test(t) ? 'A sketch is made with create_sketch.' : `There is no feature “${t}”. There are: ${KINDS.join(', ')}.`);
  return hit;
};

/* ------------------------------------------------------------------ what a dialog asks for */

const NAMES: Partial<Record<SelectionItem['kind'], string>> = { body: 'parts', sketchCurve: 'sketch curves', sketchPoint: 'sketch points', region: 'sketch regions', vertex: 'vertices', origin: 'the origin' };
function takes(f: BoxField): string {
  const a = f.accept;
  const kinds = a.kinds.map((k) => NAMES[k] ?? `${k}s`);
  const only = [a.planar && 'flat faces only', a.straight && 'straight ones only', a.axial && 'only with an axis', a.round && 'round ones only'].filter(Boolean);
  return `${kinds.join(', ')}${f.whole ? (a.kinds.includes('region') ? ', whole sketches (an outline inside of another one is a hole)' : ', whole sketches') : ''}${only.length ? ` (${only.join(', ')})` : ''}${f.max ? `, at most ${f.max}` : ''}`;
}
const shown = (v: unknown) => (v && typeof v === 'object' ? ((v as { name?: string }).name ?? JSON.stringify(v)) : String(v ?? ''));
function fieldLines(fields: Field[], s: Session, state: AppState, deep = 0): string[] {
  const pad = '  '.repeat(deep + 1);
  const { values: v } = s;
  const flip = (key?: string) => (key ? [`${pad}${key}: true or false — turns it round — ${Boolean(v[key])}`] : []);
  return fields.flatMap((f): string[] => {
    switch (f.t) {
      case 'box': {
        const now = s.sels[f.key] ?? [];
        return [`${pad}${f.key} (selection): ${f.label} — takes ${takes(f)}${f.optional ? ', optional' : f.key === 'scope' ? ', chosen by itself if left out' : ''}${f.turns ? `. An item given as {"ref": …, "flip": true} is turned over (${f.turns.toLowerCase()})` : ''}${f.counts ? '. An item given as {"ref": …, "count": 4} is there so many times' : ''}${now.length ? ` — ${now.map((i) => refOf(i, state)).join('; ')}` : ''}`, ...flip(f.flip)];
      }
      case 'tabs':
      case 'select':
        return [`${pad}${f.key}: ${f.t === 'select' && f.label ? `${f.label}, ` : ''}one of ${f.options.map((o) => (o.label.toLowerCase() === o.id.toLowerCase() ? o.id : `${o.id} (${o.label})`)).join(', ')} — ${shown(v[f.key])}`, ...(f.t === 'select' ? flip(f.flip) : [])];
      case 'num':
        return [`${pad}${f.key}: ${f.label}, ${(f.unit ?? 'mm') === 'mm' ? 'length' : f.unit === 'deg' ? 'angle' : 'number'} — ${shown(v[f.key] ?? f.preset ?? '')}`, ...flip(f.flip)];
      case 'check':
        return [`${pad}${f.key}: ${f.label}, true or false — ${Boolean(v[f.key])}`, ...(f.kids && v[f.key] ? fieldLines(f.kids, s, state, deep + 1) : [])];
      case 'facing':
        return [`${pad}${f.key}: true or false — turns it over — ${Boolean(v[f.key])}`, `${pad}${f.quarter}: quarter turns, 0 to 3 — ${Number(v[f.quarter]) / 90 || 0}`];
      case 'text':
        return [`${pad}${f.key}: ${f.label}, text${f.hint ? ` such as ${f.hint}` : ''} — ${shown(v[f.key])}`];
      case 'file':
        return [`${pad}${f.key}: ${f.label.replace('…', '')}, a file from send_file — ${shown(v[f.key]) || 'none'}`];
      case 'info':
        return [`${pad}(${f.label}: ${f.text})`];
      case 'group':
        return fieldLines(f.kids, s, state, deep);
      default:
        return [];
    }
  });
}
/** What the dialog shows by its picture only. */
const ALSO: Partial<Record<DialogKind, string>> = {
  joint: 'The two origins are brought together: the middle of a flat face, the center of a round edge or face, the middle of a straight edge, or a corner. A joint slides along, or turns about, the way its first origin faces: square to a flat face, along the axis of a round edge or face, and for a straight edge or a corner square to a face beside it. Several joints between the same two instances add up: two planar ones leave one straight way. Flat faces come to look at each other; flip turns that round. The instance that is fixed, or held already, stays and the other one comes to it. offset (away from the first face) and angle set where the joint has its 0. How far it has moved from there is a value of its own: limits refer to that value, and move_joint of edit_assembly sets it.',
};
export function describe(type: string | undefined, options: Values | undefined, state: AppState): string {
  if (!type) {
    const line = (k: DialogKind) => {
      const d = FEATURES[k]!;
      const boxes = boxFields(d.fields(d.defaults, {}, contextOf(state, null)), d.defaults).filter((b) => b.key !== 'scope');
      return `${k} — ${d.title}${k in LAB ? ' (experimental)' : ''}${k === 'joint' ? ' (in an assembly)' : ''}: ${boxes.map((b) => `${b.key} = ${b.label}`).join('; ') || 'options only'}`;
    };
    return `${KINDS.map(line).join('\n')}\n\nAsk again with a type for its options.`;
  }
  const kind = kindNamed(type);
  let s = begin(kind, [], state)!;
  if (options) s = fill(s, options, {}, state);
  return `${FEATURES[kind]!.title} (${kind}). Options, with what they are now; others may appear when one of these changes:\n${fieldLines(fieldsOf(s, contextOf(state, s)), s, state).join('\n')}${ALSO[kind] ? `\n${ALSO[kind]}` : ''}`;
}

/* ------------------------------------------------------------------ filling it in */

/** Every key that can be set now, and what a given value means for it. Undefined: there is no such key. */
function setterOf(key: string, fields: Field[]): ((v: unknown) => unknown) | undefined {
  const bool = (v: unknown) => {
    if (v === true || v === 'true' || v === 1) return true;
    if (v === false || v === 'false' || v === 0 || v == null) return false;
    throw new Error(`${key} is true or false.`);
  };
  for (const f of fields) {
    if ('flip' in f && f.flip === key) return bool;
    if (f.t === 'facing' && f.quarter === key) return (v) => String((((Number(v) || 0) % 4) + 4) % 4 * 90);
    if (!('key' in f) || f.key !== key) continue;
    if (f.t === 'check' || f.t === 'facing') return bool;
    if (f.t === 'tabs' || f.t === 'select')
      return (v) => {
        const t = String(v).trim();
        const o = f.options.find((x) => x.id === t) ?? f.options.find((x) => x.label.toLowerCase() === t.toLowerCase() || x.id.toLowerCase() === t.toLowerCase());
        if (!o) throw new Error(`${key} cannot be “${t}”. It is one of: ${f.options.slice(0, 60).map((x) => x.id).join(', ')}.`);
        return o.id;
      };
    if (f.t === 'num')
      return (v) => {
        const t = tidy(String(v), f.unit ?? 'mm');
        if (t == null) throw new Error(`${key} cannot be “${String(v)}”. Give a number, one with a unit such as “12 mm”, or an expression such as “width / 2”.`);
        return t;
      };
    if (f.t === 'text') return (v) => String(v ?? '');
    if (f.t === 'file') return (v) => v;
  }
  return undefined;
}

function wrongFor(f: BoxField, i: SelectionItem, state: AppState): string {
  return `${refOf(i, state)} cannot go into ${f.key} (${f.label}). It takes ${takes(f)}.`;
}
/** Values and picks go in one by one, since each can bring up others. It does not matter which of the two something was given as. */
function fill(start: Session, options: Values, selections: Selections, state: AppState): Session {
  let s = start;
  const c = () => contextOf(state, s);
  const model = { ...state, bodies: c().bodies };
  const values = new Map<string, unknown>();
  const boxes = new Map<string, unknown>();
  const known = () => allFields(fieldsOf(s, c()), s.values);
  const isBox = (key: string) => known().some((f) => f.t === 'box' && f.key === key);
  for (const [key, v] of [...Object.entries(options), ...Object.entries(selections)]) (isBox(key) || (key in selections && !setterOf(key, known())) ? boxes : values).set(key, v);
  for (let moved = true; moved && (values.size || boxes.size); ) {
    moved = false;
    // Choices come before sizes: some of them, such as the type of a hole, bring sizes of their own.
    const fits = [...values].map(([key, v]) => ({ key, v })).filter((x) => setterOf(x.key, known()));
    const next = fits.find((x) => !known().some((f) => f.t === 'num' && f.key === x.key)) ?? fits[0];
    if (next) {
      s = settle(withValue(s, next.key, setterOf(next.key, known())!(next.v), c()), c());
      values.delete(next.key);
      moved = true;
    }
    if (moved) continue;
    for (const [key] of values)
      if (isBox(key)) {
        boxes.set(key, values.get(key));
        values.delete(key);
      }
    for (const [key, given] of boxes) {
      const refs = given as Selections[string];
      const f = boxFields(fieldsOf(s, c()), s.values).find((x) => x.key === key);
      if (!f) continue;
      const list = (refs == null ? [] : Array.isArray(refs) ? refs : [refs]).flatMap((r) => {
        if (!r || typeof r !== 'object' || !('ref' in r)) return resolve(r as Ref, model);
        const { ref, ...more } = r as Picked;
        return resolve(ref, model).map((i) => ({ ...i, ...more }) as SelectionItem);
      });
      const unique = list.filter((i, n) => list.findIndex((x) => x.kind === i.kind && x.id === i.id) === n);
      for (const i of unique) if (!accepts(f, i)) throw new Error(wrongFor(f, i, model));
      if (f.max && unique.length > f.max) throw new Error(`${key} (${f.label}) takes ${f.max === 1 ? 'one thing' : `at most ${f.max}`}, but ${unique.length} were given: ${unique.slice(0, 8).map((i) => refOf(i, model)).join('; ')}.`);
      s = settle({ ...s, sels: { ...s.sels, [key]: unique }, touched: key === 'scope' ? new Set(s.touched).add('scope') : s.touched, started: true }, c());
      boxes.delete(key);
      moved = true;
      break;
    }
  }
  const [bad] = [...values.keys(), ...boxes.keys()];
  if (bad) {
    throw new Error(`${FEATURES[s.kind]!.title} has no “${bad}” with these options. There is:\n${fieldLines(fieldsOf(s, c()), s, model).join('\n')}`);
  }
  return s;
}

async function build(start: Session, before: AppState): Promise<string> {
  let s = start;
  let state = before;
  for (let tries = 0; ; tries++) {
    const c = contextOf(state, s);
    const fields = fieldsOf(s, c);
    const missing = missingIn(s, fields);
    if (missing.length) throw new Error(`Still needed: ${missing.map((f) => `${f.key} — ${f.label}, takes ${takes(f)}`).join('; ')}.`);
    const b = buildOf(s, c);
    if (typeof b === 'string') throw new Error(b);
    if (!b) throw new Error(`This does not make a ${FEATURES[s.kind]!.title.toLowerCase()} yet. It holds:\n${fieldLines(fields, s, { ...state, bodies: c.bodies }).join('\n')}`);
    try {
      const { result } = await commit(s, b, take, say);
      if (typeof result.warning === 'string') say(readable(result.warning));
      break;
    } catch (e) {
      const more = tries < 4 && FEATURES[s.kind]!.mend?.(s.values, s.sels, c, (e as Error).message);
      if (!more) throw e;
      s = { ...s, values: { ...s.values, ...more } };
      state = await exact();
    }
  }
  return changes(before, await exact());
}

export async function add(type: string, name: string | undefined, options: Values = {}, selections: Selections = {}): Promise<string> {
  const state = await exact();
  const kind = kindNamed(type);
  if ((kind === 'joint') !== Boolean(state.assembly)) throw new Error(kind === 'joint' ? 'Joints are made in an assembly. Open one, or add one with the tabs tool.' : 'An assembly has no features of its own but joints. Open a Part Studio for this.');
  let s = fill(begin(kind, [], state)!, options, selections, state);
  if (name) s = { ...s, name, renamed: true };
  const told = await build(s, state).catch(async (e) => {
    // Nothing in common with the part this way: as with a cut, the other way is what was meant.
    if (s.values.op !== 'intersect' || !('flip' in s.values) || 'flip' in options || !/intersection is empty/.test(String(e?.message))) throw e;
    const flip = !s.values.flip;
    const other = await build({ ...s, values: { ...s.values, flip } }, state).catch(() => Promise.reject(e));
    return `${other}\nThere was nothing in common the usual way, so it goes in the other direction (flip: ${flip}).`;
  });
  if (s.values.op !== 'remove' || !('flip' in s.values)) return told;
  // A cut that meets no part is no error for the engine, but never what was meant.
  const idle = (now: AppState) => state.bodies.every((b) => Math.abs((now.bodies.find((x) => x.name === b.name)?.volumeMm3 ?? 0) - (b.volumeMm3 ?? 0)) < 1e-6);
  const now = await exact();
  const made = now.timeline.find((t) => !t.auto && t.partOf == null && t.ui && !state.timeline.some((x) => x.id === t.id));
  if (!made || !idle(now)) return told;
  // Tried in turn: the other direction, then the parts besides the one the sketch lies on.
  const was = { flip: Boolean(s.values.flip), mergeAll: Boolean(s.values.mergeAll) };
  const turn = 'flip' in options ? [] : [{ ...was, flip: !was.flip }];
  const all = was.mergeAll || selections.scope || 'mergeAll' in options || state.bodies.length < 2 ? [] : [{ ...was, mergeAll: true }, ...turn.map((x) => ({ ...x, mergeAll: true }))];
  for (const next of [...turn, ...all]) {
    const other = await edit(`#${made.id}`, undefined, next).then(exact, () => null);
    if (other && !idle(other)) {
      // What was said about the first try no longer holds.
      notices().filter((x) => !/removes no material/.test(x)).forEach(say);
      return `${changes(state, other)}\nThere was nothing to cut the usual way, so it is set to ${[next.flip !== was.flip && `cut in the other direction (flip: ${next.flip})`, next.mergeAll && 'cut all parts (mergeAll: true)'].filter(Boolean).join(' and ')}.`;
    }
  }
  if (turn.length + all.length) await edit(`#${made.id}`, undefined, was).catch(() => null);
  return `${told}\nNOTHING WAS CUT: ${made.name} does not reach any part. Check where its sketch lies, its direction (flip) and its depth, with edit_feature.`;
}

/** The dialog of something that is there: a feature, a joint or a composite part. */
async function opened(name: string, state: AppState): Promise<Session> {
  const own = name.replace(/^(feature|joint|part):/, '');
  const joint = state.assembly?.joints.find((j) => j.name === own || `#${j.id}` === own);
  if (joint) return reopenJoint(joint, state);
  const group = state.composites.find((c) => c.name === own);
  if (group) return reopenComposite(group, state);
  const item = featureNamed(state, own);
  if (isSketch(item) && !isCurve(item)) throw new Error(`${item.name} is a sketch. Use get_sketch and edit_sketch for it.`);
  return reopen(item, state);
}
export async function edit(feature: string, name: string | undefined, options: Values = {}, selections: Selections = {}): Promise<string> {
  const state = await exact();
  let s = fill(await opened(feature, state), options, selections, state);
  if (name) s = { ...s, name, renamed: true };
  return build(s, state);
}
export async function look(feature: string): Promise<string> {
  const state = await exact();
  const s = await opened(feature, state);
  const c = contextOf(state, s);
  return `${s.name} — ${FEATURES[s.kind]!.title} (${s.kind})\n${fieldLines(fieldsOf(s, c), s, { ...state, bodies: c.bodies }).join('\n')}`;
}
