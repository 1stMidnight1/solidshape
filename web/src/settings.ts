import { useSyncExternalStore } from 'react';
import { THEME_PRESETS } from './themes';
import type { VisualStyle } from './types';

/** What belongs to this browser. The keys are apart, in `keys.ts`: those are the same on every device. */
export interface Settings {
  /** Shown in the top bar; empty for what the network calls it. */
  deviceName: string;
  /** Units of a new document. */
  newUnits: 'same' | 'mm' | 'in';

  theme: string;
  /** Colors that replace those of the theme; empty for its own. */
  accent: string;
  viewColor: string;
  partColor: string;

  /** What a window opens with. The view menu changes it for the moment only. */
  perspective: boolean;
  visualStyle: VisualStyle;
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
  perspective: false,
  visualStyle: 'shadedEdges',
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
const color = (v: unknown) => v === '' || /^#[0-9a-f]{6}$/i.test(String(v));
const speed = (v: unknown) => Number(v) >= 0.25 && Number(v) <= 3;
const FITS: Partial<Record<keyof Settings, (v: unknown) => boolean>> = {
  newUnits: oneOf('same', 'mm', 'in'),
  theme: (v) => THEME_PRESETS.some((p) => p.id === v),
  accent: color,
  viewColor: color,
  partColor: color,
  visualStyle: oneOf('shadedEdges', 'shaded', 'wireframe'),
  quality: oneOf('sharp', 'balanced', 'fast'),
  mouse: oneOf('onshape', 'solidworks', 'fusion', 'blender'),
  scroll: oneOf('zoom', 'pan'),
  zoomSpeed: speed,
  turnSpeed: speed,
};
/** Keeps what can be used of something read from a file or an older version. */
export function sane(raw: unknown): Settings {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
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
