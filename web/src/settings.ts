import { useSyncExternalStore } from 'react';
import { THEME_PRESETS, type OwnTheme, type ThemeChoice } from './themes';
import type { Look } from './types';

/** What belongs to this browser. The keys are apart, in `keys.ts`: those are the same on every device. */
export interface Settings extends ThemeChoice, Look {
  /** Shown in the top bar; empty for what the network calls it. */
  deviceName: string;
  /** Units of a new document. */
  newUnits: 'same' | 'mm' | 'in';

  /** What a window opens with. The view menu changes it for the moment only. */
  perspective: boolean;
  animate: boolean;
  quality: 'sharp' | 'balanced' | 'fast';

  mouse: 'onshape' | 'solidworks' | 'fusion' | 'blender';
  scroll: 'zoom' | 'pan';
  reverseZoom: boolean;
  zoomSpeed: number;
  turnSpeed: number;

  faceSketch: boolean;
  showConstraints: boolean;
  showExpressions: boolean;
}

export const DEFAULTS: Settings = {
  deviceName: '',
  newUnits: 'same',
  theme: 'mint-dark',
  accent: '',
  viewColor: '',
  partColor: '',
  custom: null,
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
  showConstraints: false,
  showExpressions: false,
};

const oneOf = (...list: string[]) => (v: unknown) => list.includes(v as string);
const HEX = /^#[0-9a-f]{6}$/i;
const color = (v: unknown) => v === '' || HEX.test(String(v));
/** A theme from storage or a file, if it is whole. */
export function ownTheme(raw: unknown): OwnTheme | null {
  const { name, colors } = (raw ?? {}) as Partial<OwnTheme>;
  if (typeof name !== 'string' || !colors) return null;
  const { bars, panel, text, accent, fill, view, part } = colors;
  const whole = { bars, panel, text, accent, fill, view, part };
  return Object.values(whole).every((c) => typeof c === 'string' && HEX.test(c)) ? { name: name.trim().slice(0, 40), colors: whole } : null;
}
const speed = (v: unknown) => Number(v) >= 0.25 && Number(v) <= 3;
const FITS: Partial<Record<keyof Settings, (v: unknown) => boolean>> = {
  newUnits: oneOf('same', 'mm', 'in'),
  theme: (v) => v === 'custom' || String(v).startsWith('my:') || THEME_PRESETS.some((p) => p.id === v),
  accent: color,
  viewColor: color,
  partColor: color,
  custom: (v) => v === null || ownTheme(v) !== null,
  saved: (v) => Array.isArray(v) && v.every((t) => ownTheme(t)?.name),
  visualStyle: oneOf('shadedEdges', 'shaded', 'unshaded', 'translucent'),
  tangentEdges: oneOf('visible', 'phantom', 'removed'),
  quality: oneOf('sharp', 'balanced', 'fast'),
  mouse: oneOf('onshape', 'solidworks', 'fusion', 'blender'),
  scroll: oneOf('zoom', 'pan'),
  zoomSpeed: speed,
  turnSpeed: speed,
};
/** Keeps what can be used of something read from a file or an older version. */
export function sane(raw: unknown): Settings {
  const from = { ...(raw && typeof raw === 'object' ? raw : {}) } as Record<string, unknown>;
  // What the first versions called this.
  if (from.visualStyle === 'wireframe') Object.assign(from, { visualStyle: 'unshaded', hiddenEdges: true });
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
export function setSettings(change: Partial<Settings>) {
  take({ ...now, ...change });
  try {
    localStorage.setItem(STORE, JSON.stringify(now));
  } catch {
    // Private windows keep nothing.
  }
}
// Another window of the same browser changed something.
window.addEventListener('storage', (e) => {
  if (e.key === STORE) take(load());
});
/** Draws a component again when a setting changes. */
export const useSettings = (): Settings =>
  useSyncExternalStore((w) => {
    watchers.add(w);
    return () => watchers.delete(w);
  }, settings);
