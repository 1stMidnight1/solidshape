import { useSyncExternalStore } from 'react';
import { THEME_PRESETS, freeName, keptColors, savedId, themesOf, type OwnTheme, type ThemeChoice, type ThemeColors } from './themes';
import type { Bars, Layout } from './toolbars';
import type { Look } from './types';

/** What can be set up. Most of it belongs to the account and is the same on every device; the keys are apart, in `keys.ts`. */
export interface Settings extends ThemeChoice, Look {
  /** Shown in the top bar; empty for what the network calls it. */
  deviceName: string;
  /** Units of a new document. */
  newUnits: 'mm' | 'in';
  /** Seconds after which a window asks whether to go on waiting for the engine; 0 never. */
  patience: number;

  /** What a window opens with. The view menu changes it for the moment only. */
  perspective: boolean;
  animate: boolean;
  quality: 'sharp' | 'balanced' | 'fast';

  mouse: 'onshape' | 'solidworks' | 'fusion' | 'blender';
  scroll: 'zoom' | 'pan';
  reverseZoom: boolean;
  zoomSpeed: number;
  turnSpeed: number;

  /** Turns the view to a sketch that opens; switched in the view menu. */
  faceSketch: boolean;

  /** Colors made in the appearance editor, with two more digits for the opacity where they are not solid. */
  customColors: string[];

  /** The toolbars as they are now, the layout they were taken from ('' for the one that comes with solidshape) and the saved ones. */
  bars: Bars;
  layout: string;
  layouts: Layout[];

  /** Without this the features below are not offered, whatever they say. Designs that have them stay as they are. */
  experimental: boolean;
  fillPattern: boolean;
  advancedThreads: boolean;
  belt: boolean;
  autoLayout: boolean;
  spurGear: boolean;
  autoConstrain: boolean;
}

export const DEFAULTS: Settings = {
  deviceName: '',
  newUnits: 'mm',
  patience: 120,
  theme: THEME_PRESETS[0].id,
  draft: null,
  saved: [],
  perspective: false,
  visualStyle: 'shadedEdges',
  hiddenEdges: false,
  tangentEdges: 'visible',
  animate: true,
  quality: 'sharp',
  mouse: 'onshape',
  scroll: 'zoom',
  reverseZoom: false,
  zoomSpeed: 1,
  turnSpeed: 1,
  faceSketch: false,
  customColors: [],
  bars: {},
  layout: '',
  layouts: [],
  experimental: false,
  fillPattern: false,
  advancedThreads: false,
  belt: false,
  autoLayout: false,
  spurGear: false,
  autoConstrain: false,
};

/** What depends on the device and stays on it. */
export const DEVICE: Array<keyof Settings> = ['deviceName', 'quality', 'mouse', 'scroll', 'reverseZoom', 'zoomSpeed', 'turnSpeed'];
const isCarried = (k: string) => k !== 'draft' && !DEVICE.includes(k as keyof Settings);
const some = (s: Settings, which: (k: string) => boolean) => Object.fromEntries(Object.entries(s).filter(([k]) => which(k))) as Partial<Settings>;

const oneOf = (...list: string[]) => (v: unknown) => list.includes(v as string);
const HEX = /^#[0-9a-f]{6}$/i;
function themeColors(raw: unknown): ThemeColors | null {
  const { bars, panel, text, accent, fill, view, part } = (raw ?? {}) as ThemeColors;
  const whole = { bars, panel, text, accent, fill, view, part };
  return Object.values(whole).every((c) => typeof c === 'string' && HEX.test(c)) ? whole : null;
}
/** A theme from storage or a file, if it is whole. */
export function ownTheme(raw: unknown): OwnTheme | null {
  const { name, colors: some, base } = (raw ?? {}) as Partial<OwnTheme>;
  const colors = themeColors(some);
  if (typeof name !== 'string' || !colors) return null;
  return { name: name.trim().slice(0, 40), colors, ...(THEME_PRESETS.some((t) => t.id === base) ? { base } : {}) };
}
const bars = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string'));
const speed = (v: unknown) => Number(v) >= 0.25 && Number(v) <= 3;
const FITS: Partial<Record<keyof Settings, (v: unknown) => boolean>> = {
  newUnits: oneOf('mm', 'in'),
  patience: (v) => v === 0 || (Number(v) >= 5 && Number(v) <= 3600),
  theme: (v) => String(v).startsWith('my:') || THEME_PRESETS.some((p) => p.id === v),
  // Never kept.
  draft: () => false,
  saved: (v) => Array.isArray(v) && v.every((t) => ownTheme(t)?.name),
  visualStyle: oneOf('shadedEdges', 'shaded', 'unshaded', 'translucent'),
  tangentEdges: oneOf('visible', 'phantom', 'removed'),
  quality: oneOf('sharp', 'balanced', 'fast'),
  mouse: oneOf('onshape', 'solidworks', 'fusion', 'blender'),
  scroll: oneOf('zoom', 'pan'),
  customColors: (v) => Array.isArray(v) && v.every((c) => typeof c === 'string' && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(c)),
  bars,
  layouts: (v) => Array.isArray(v) && v.every((l) => typeof l?.name === 'string' && l.name && bars(l.bars)),
  zoomSpeed: speed,
  turnSpeed: speed,
};
/** Settings from when only one theme could be made, and three colors changed in the others. */
function older(from: Record<string, unknown>) {
  const { accent, viewColor: view, partColor: part } = from;
  const custom = ownTheme(from.custom);
  const saved = Array.isArray(from.saved) ? (from.saved as OwnTheme[]).filter((t) => ownTheme(t)?.name) : [];
  from.saved = saved;
  if (custom) {
    const name = freeName(custom.name || 'My theme', saved);
    from.saved = [...saved, { ...custom, name }];
    if (from.theme === 'custom') from.theme = savedId(name);
  }
  const colors = { ...(accent ? { accent, fill: accent } : {}), ...(view ? { view } : {}), ...(part ? { part } : {}) };
  const mine = (from.saved ?? []) as OwnTheme[];
  const theme = Object.keys(colors).length && themesOf({ saved: mine }).find((t) => t.id === from.theme);
  if (!theme) return;
  const name = freeName(theme.label, mine);
  from.saved = [...mine, { name, colors: { ...keptColors({ saved: mine }, theme.id), ...colors }, base: mine.find((t) => savedId(t.name) === theme.id)?.base ?? theme.id }];
  from.theme = savedId(name);
}
/** Keeps what can be used of something read from a file or an older version. */
export function sane(raw: unknown): Settings {
  const from = { ...(raw && typeof raw === 'object' ? raw : {}) } as Record<string, unknown>;
  // What the first versions called this.
  if (from.visualStyle === 'wireframe') Object.assign(from, { visualStyle: 'unshaded', hiddenEdges: true });
  if ('custom' in from || 'accent' in from) older(from);
  const good = (Object.keys(DEFAULTS) as Array<keyof Settings>).filter((k) => typeof from[k] === typeof DEFAULTS[k] && (FITS[k]?.(from[k]) ?? true));
  return { ...DEFAULTS, ...Object.fromEntries(good.map((k) => [k, from[k]])) };
}

const STORE = 'solidshape.settings';
function load(): Settings {
  try {
    const kept = localStorage.getItem(STORE);
    if (kept) return sane(JSON.parse(kept));
    // Where the first versions kept the colors and the name.
    const old = JSON.parse(localStorage.getItem('solidshape.theme.v1') || '{}');
    return sane({ theme: old.presetId, accent: old.customAccent, deviceName: localStorage.getItem('solidshape.deviceName') ?? '' });
  } catch {
    return DEFAULTS;
  }
}

let now = load();
const watchers = new Set<() => void>();
export const settings = (): Settings => now;
const take = (next: Settings) => {
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  now = next;
  for (const w of watchers) w();
};
function keep() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...now, draft: undefined }));
  } catch {
    // Private windows keep nothing.
  }
}
export function setSettings(change: Partial<Settings>) {
  const before = JSON.stringify(carried());
  take({ ...now, ...('theme' in change ? { draft: null } : {}), ...change });
  keep();
  if (JSON.stringify(carried()) !== before) changed();
}

/** What the account carries along. */
export const carried = () => some(now, isCarried);
let changed = () => {};
/** Called when some of it was changed here. */
export const onCarried = (fn: () => void) => void (changed = fn);
/** Takes over what another device set up. Colors that are being tried out stay. */
export function takeCarried(theirs: Partial<Settings>) {
  const next = { ...sane(theirs), ...some(now, (k) => !isCarried(k)) };
  take({ ...next, draft: next.theme === now.theme ? now.draft : null });
  keep();
}
/** The next one at this device starts afresh. */
export const forgetCarried = () => takeCarried({});
// Another window of the same browser changed something.
window.addEventListener('storage', (e) => {
  if (e.key !== STORE) return;
  const next = load();
  take({ ...next, draft: next.theme === now.theme ? now.draft : null });
});
/** Draws a component again when a setting changes. */
export const useSettings = (): Settings =>
  useSyncExternalStore((w) => {
    watchers.add(w);
    return () => watchers.delete(w);
  }, settings);
