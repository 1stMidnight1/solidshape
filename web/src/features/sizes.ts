/** Features that were not made with a dialog of SolidShape: their sizes, as the engine keeps them. */
import type { TimelineItem } from '../types';
import type { FeatureDef, Values } from './common';
import { numberOf } from './sums';

interface Row {
  /** Where it is in the definition, with dots; a number after "@" is a place in a list. */
  key: string;
  label: string;
  unit: 'mm' | 'deg' | '';
  /** What the engine has now. */
  was: string;
  /** The engine keeps a diameter as half of it. */
  half?: boolean;
  /** The whole list one value of a point belongs to. */
  list?: unknown[];
}

const SIZE = /(^|_)(count\d?|distance\d?|spacing\d?|angle\d?|radius\d?|diameter\d?|width\d?|height|length|depth|thickness|offset|pitch|turns|major|minor|size|gap)($|_)/;
const POINT = /^(corner|base|center|position|translate)$/;
const NAMES: Record<string, string> = { count1: 'Instance count', count2: 'Second instance count', count: 'Instance count', spacing1: 'Distance', spacing2: 'Second distance', distance1: 'Distance 1', distance2: 'Distance 2', major: 'Major radius', minor: 'Minor radius' };
const POINTS: Record<string, string> = { corner: 'Corner', base: 'Base', center: 'Center', position: 'Position', translate: 'Distance' };

const worded = (key: string) => NAMES[key] ?? (key[0].toUpperCase() + key.slice(1)).replace(/_/g, ' ');
const unitOf = (key: string): Row['unit'] => (/angle/.test(key) ? 'deg' : /count|turns/.test(key) ? '' : 'mm');
/** A number of the engine is in mm or degrees, whatever the document is in. */
const said = (text: string, unit: Row['unit']) => (!unit || numberOf(text) == null || /[a-z]/i.test(text) ? text : /^-?[\d.]+$/.test(text) ? `${text} ${unit}` : `(${text}) * 1 ${unit}`);
const isValue = (x: unknown): x is string | number => typeof x === 'number' || (typeof x === 'string' && x !== '');

/** The sizes in what the engine says of a feature. */
export function rowsOf(definition: unknown, path = ''): Row[] {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) return [];
  return Object.entries(definition).flatMap(([key, x]): Row[] => {
    const at = path + key;
    if (POINT.test(key) && Array.isArray(x) && x.length === 3 && x.every(isValue))
      return x.map((n, i) => ({ key: `${at}@${i}`, label: `${POINTS[key]} ${'XYZ'[i]}`, unit: 'mm', was: said(String(n), 'mm'), list: x }));
    if (!isValue(x)) return rowsOf(x, `${at}.`);
    if (!SIZE.test(key)) return [];
    const unit = unitOf(key);
    const across = /^radius$/.test(key) && String(x).match(/^\(([^()]*)\)\s*\/\s*2$/);
    return [across ? { key: at, label: 'Diameter', unit, was: said(across[1], unit), half: true } : { key: at, label: worded(key), unit, was: said(String(x), unit) }];
  });
}

const rows = (v: Values) => v.rows as Row[];
/** What to tell the engine: only what is different, so that the rest stays as it was written. */
function changed(v: Values): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  for (const r of rows(v)) {
    const now = String(v[r.key] ?? '');
    if (now === r.was) continue;
    const [at, place] = r.key.split('@');
    if (place == null) set[at] = r.half ? `(${now}) / 2` : now;
    else set[at] = ((set[at] as unknown[]) ?? r.list!).map((x, i) => (i === Number(place) ? now : x));
  }
  return set;
}

export const SIZES: FeatureDef = {
  title: 'Dimensions',
  icon: 'measure',
  defaults: {},
  fields: (v) => rows(v).map((r) => ({ t: 'num', key: r.key, label: r.label, unit: r.unit })),
  build: (v) => ({ command: 'timeline.edit', params: { feature: v.id, set: changed(v) }, op: 'modify', consumes: [] }),
};

/** The values of its dialog, or nothing where a feature has no sizes. */
export function sizesOf(item: TimelineItem, definition: unknown): Values | null {
  const list = rowsOf(definition);
  return list.length ? { id: item.id, rows: list, ...Object.fromEntries(list.map((r) => [r.key, r.was])) } : null;
}
