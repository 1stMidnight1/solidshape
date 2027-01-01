/** The sizes of a feature or sketch that configurations can have values of their own for. */
import type { AppState, TimelineItem } from '../types';
import { asNow } from './follow';
import { contextOf } from './dialog';
import { FEATURES, allFields, type Field, type Values } from './defs';
import { bodyModel } from '../viewer/bodyModel';
import { shownDims } from '../viewer/sketchGeom';
import { isSketch } from '../app/rows';

export interface Size {
  /** What the engine calls it. */
  param: string;
  /** Its field in the dialog of the feature. */
  key: string | null;
  label: string;
  expression: string;
  /** The dimension it is in the sketch. */
  dim?: string;
}

/** Without blanks, signs of variables and trailing zeros. */
const bare = (x: unknown) => String(x ?? '').replace(/[#\s]/g, '').replace(/^(-?\d+(?:\.\d+)?)(?=[a-z]*$)/i, (n) => String(Number(n)));

const DIMS: Record<string, string> = { length: 'Length', distance_x: 'Horizontal distance', distance_y: 'Vertical distance', radius: 'Radius', diameter: 'Diameter', angle: 'Angle', offset_distance: 'Offset', pattern_spacing: 'Spacing', pattern_count: 'Instance count' };
/** Engine's word for a size -> what the dialogs call it. */
const WORDS: Array<[RegExp, RegExp]> = [
  [/^distance 2$|second|depth 2/, /(^|[a-z])2$|second/i],
  [/^start offset$/, /^start/i],
  [/^(to|end) offset$/, /gap/i],
  [/^distance$|depth|height/, /^(depth|dist|d1|distance|height|size|offset|width|gap)$/i],
  [/thickness/, /thick/i],
  [/angle/, /angle/i],
  [/count|quantity/, /count|^n\d?$/i],
  [/spacing/, /dist|spacing|gap/i],
  [/radius|diameter/, /radius|diameter|size/i],
];
function fit(input: string, f: Extract<Field, { t: 'num' }>): number {
  const word = input.toLowerCase();
  if (f.label.toLowerCase() === word || f.key.toLowerCase() === word.replace(/ /g, '')) return 3;
  return WORDS.some(([a, b]) => a.test(word) && b.test(f.key)) ? 2 : 0;
}

export function sizesIn(t: TimelineItem, state: AppState): Size[] {
  const has = new Map(state.configs.columns.filter((c) => c.param && c.of === t.id).map((c) => [c.param!, c.size!]));
  const nameOf = (param: string, label: string) => has.get(param) ?? label;
  if (isSketch(t)) {
    const detail = state.sketches.find((s) => Number(s.id) === t.id)?.detail;
    const dims = detail ? shownDims(detail).filter((k) => k.param && !k.driven) : [];
    const kinds = dims.map((k) => DIMS[String(k.type)] ?? 'Distance');
    return dims.map((k, i) => {
      const same = kinds.filter((x) => x === kinds[i]).length;
      const label = same > 1 ? `${kinds[i]} ${kinds.slice(0, i + 1).filter((x) => x === kinds[i]).length}` : kinds[i];
      return { param: String(k.param), key: null, label: nameOf(String(k.param), label), expression: String(k.expression ?? ''), dim: String(k.id) };
    });
  }
  const inputs = [t, ...state.timeline.filter((x) => x.partOf === t.id)].flatMap((x) => x.inputs ?? []);
  const def = t.ui && FEATURES[t.ui.kind];
  // Made elsewhere: the engine's own words.
  if (!t.ui || !def) return inputs.map((x) => ({ param: x.param, key: null, label: nameOf(x.param, x.label), expression: x.expression }));
  const values = { ...def.defaults, ...t.ui.values } as Values;
  const c = contextOf(state, null);
  const sels = asNow(t.ui.sels, state.bodies.map(bodyModel), state);
  const left = allFields(def.fields(values, sels, c), values).filter((f): f is Extract<Field, { t: 'num' }> => f.t === 'num');
  // What is worked out from several fields is not listed: it has no field that could show it.
  return inputs.flatMap((x): Size[] => {
    const like = left.filter((f) => bare(values[f.key] ?? f.preset) === bare(x.expression)).sort((a, b) => fit(x.label, b) - fit(x.label, a));
    const f = like.length === 1 || (like[0] && fit(x.label, like[0])) ? like[0] : undefined;
    if (!f) return [];
    left.splice(left.indexOf(f), 1);
    return [{ param: x.param, key: f.key, label: nameOf(x.param, f.label), expression: x.expression }];
  });
}

/** Features a variable has a part in, directly or through other variables. */
export function featuresWith(name: string, state: AppState): Set<number> {
  const all = new Set([name]);
  for (const n of all) for (const p of state.params) if (p.uses?.includes(n)) all.add(p.name);
  const own = new Set(state.params.filter((p) => !p.source || p.source === 'user').map((p) => p.name).filter((n) => all.has(n)));
  const said = new RegExp(`#(${[...own].map((n) => n.replace(/\./g, '\\.')).join('|')})(?![\\w.])`, 'u');
  const out = new Set<number>();
  for (const t of state.timeline) {
    const held = t.inputs?.some((x) => all.has(x.param)) || (own.size > 0 && Object.values(t.ui?.values ?? {}).some((v) => typeof v === 'string' && said.test(v)));
    const drawn = isSketch(t) && state.sketches.find((s) => Number(s.id) === t.id)?.detail?.constraints?.some((k) => k.param && all.has(String(k.param)));
    if (held || drawn) out.add(t.partOf ?? t.id);
  }
  return out;
}

/** Variables in an expression with the sign the dialogs give them. */
export const spoken = (text: string, state: Pick<AppState, 'params'>) => {
  const names = new Set(state.params.filter((p) => !p.source || p.source === 'user').map((p) => p.name));
  return text.replace(/(?<![\w.#])[\p{L}_][\p{L}\p{N}_]*/gu, (w) => (names.has(w) ? `#${w}` : w));
};
