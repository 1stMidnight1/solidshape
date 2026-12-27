export interface ThemePreset {
  id: string;
  label: string;
  description: string;
  vars: Record<string, string>;
}

/**
 * Semantic theme presets for SolidShape.
 * Default: Linux Mint Cinnamon Dark (Mint-Y-Dark-Green inspired).
 */
export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'mint-dark',
    label: 'Mint Dark (Cinnamon)',
    description: 'Linux Mint Cinnamon / Mint-Y-Dark green palette',
    vars: {
      '--ss-bg-topbar': '#1c1d1c',
      '--ss-bg-rail': '#262826',
      '--ss-bg-panel': '#2a2c2a',
      '--ss-bg-canvas': '#323432',
      '--ss-bg-toolbar': '#2e302e',
      '--ss-bg-elevated': '#3b3e3b',
      '--ss-bg-control': '#464a46',
      '--ss-bg-control-hover': '#545954',
      '--ss-bg-tint-primary': '#1e2e21',
      '--ss-bg-tint-active': '#244529',
      '--ss-bg-tabbar': '#1c1d1c',
      '--ss-border-subtle': '#3f423f',
      '--ss-border': '#4e524e',
      '--ss-border-strong': '#646964',
      '--ss-border-focus-input': '#7fb887',
      '--ss-border-input': '#cfd6cf',
      '--ss-border-dialog-header': '#444844',
      '--ss-accent': '#68b873',
      '--ss-accent-solid': '#2e7d3b',
      '--ss-accent-solid-hover': '#389648',
      '--ss-accent-select': '#2d6336',
      '--ss-accent-hover': '#244c2b',
      '--ss-success': '#2f9e44',
      '--ss-success-hover': '#40c057',
      '--ss-viewport-bg': '#2f3230',
      '--ss-part-default': '#7fa898',
      '--ss-edge-color': '#141715',
      '--ss-plane-border': '#f2f5f2',
      '--ss-plane-active': '#68b873',
    },
  },
  {
    id: 'mint-sage',
    label: 'Mint Classic (Sage)',
    description: 'Muted classic Mint-Y sage green dark chrome',
    vars: {
      '--ss-bg-topbar': '#1f201f',
      '--ss-bg-rail': '#282a28',
      '--ss-bg-panel': '#2d2f2d',
      '--ss-bg-canvas': '#353735',
      '--ss-bg-toolbar': '#303230',
      '--ss-bg-elevated': '#3f423f',
      '--ss-bg-control': '#4a4e4a',
      '--ss-bg-control-hover': '#585d58',
      '--ss-bg-tint-primary': '#262d24',
      '--ss-bg-tint-active': '#364430',
      '--ss-bg-tabbar': '#1f201f',
      '--ss-border-subtle': '#424542',
      '--ss-border': '#525652',
      '--ss-border-strong': '#6a6f6a',
      '--ss-border-focus-input': '#92b372',
      '--ss-border-input': '#d2d6d0',
      '--ss-border-dialog-header': '#464946',
      '--ss-accent': '#92b372',
      '--ss-accent-solid': '#587840',
      '--ss-accent-solid-hover': '#6b914e',
      '--ss-accent-select': '#4a6337',
      '--ss-accent-hover': '#394d2a',
      '--ss-success': '#4e9a06',
      '--ss-success-hover': '#73d216',
      '--ss-viewport-bg': '#313331',
      '--ss-part-default': '#89a393',
      '--ss-edge-color': '#161816',
      '--ss-plane-border': '#f2f5f2',
      '--ss-plane-active': '#92b372',
    },
  },
  {
    id: 'onshape-dark',
    label: 'Classic Blue Dark',
    description: 'Exact audited dark-mode slate & blue palette',
    vars: {
      '--ss-bg-topbar': '#1c1c1c',
      '--ss-bg-rail': '#2c2c2c',
      '--ss-bg-panel': '#2c2c2c',
      '--ss-bg-canvas': '#333333',
      '--ss-bg-toolbar': '#333333',
      '--ss-bg-elevated': '#3b3b3b',
      '--ss-bg-control': '#555555',
      '--ss-bg-control-hover': '#666666',
      '--ss-bg-tint-primary': '#142434',
      '--ss-bg-tint-active': '#094174',
      '--ss-bg-tabbar': '#1c1c1c',
      '--ss-border-subtle': '#444444',
      '--ss-border': '#555555',
      '--ss-border-strong': '#6f6f6f',
      '--ss-border-focus-input': '#888888',
      '--ss-border-input': '#d7d7d7',
      '--ss-border-dialog-header': '#4a4a4a',
      '--ss-accent': '#3e94ff',
      '--ss-accent-solid': '#1651b0',
      '--ss-accent-solid-hover': '#1d64d4',
      '--ss-accent-select': '#134e96',
      '--ss-accent-hover': '#0a4780',
      '--ss-success': '#009400',
      '--ss-success-hover': '#35bc35',
      '--ss-viewport-bg': '#333333',
      '--ss-part-default': '#7aa3c4',
      '--ss-edge-color': '#1b1f24',
      '--ss-plane-border': '#f2f5f2',
      '--ss-plane-active': '#5aa7ff',
    },
  },
];

export interface SavedThemeConfig {
  presetId: string;
  customAccent?: string;
}

const STORAGE_KEY = 'solidshape.theme.v1';

export function loadThemeConfig(): SavedThemeConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedThemeConfig;
      if (THEME_PRESETS.some((p) => p.id === parsed.presetId)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return { presetId: 'mint-dark' };
}

export function saveThemeConfig(cfg: SavedThemeConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

function mixHex(hex: string, target: string, amount: number): string {
  const parse = (h: string) => {
    const clean = h.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const a = parse(hex);
  const b = parse(target);
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(a[0] + (b[0] - a[0]) * amount)}${toHex(a[1] + (b[1] - a[1]) * amount)}${toHex(a[2] + (b[2] - a[2]) * amount)}`;
}

export function applyThemeConfig(cfg: SavedThemeConfig): ThemePreset {
  const preset = THEME_PRESETS.find((p) => p.id === cfg.presetId) || THEME_PRESETS[0];
  const root = document.documentElement;
  for (const [k, v] of Object.entries(preset.vars)) {
    root.style.setProperty(k, v);
  }
  if (cfg.customAccent && /^#[0-9a-fA-F]{6}$/.test(cfg.customAccent)) {
    const acc = cfg.customAccent;
    root.style.setProperty('--ss-accent', acc);
    root.style.setProperty('--ss-plane-active', acc);
    root.style.setProperty('--ss-border-focus-input', mixHex(acc, '#ffffff', 0.25));
    root.style.setProperty('--ss-accent-solid', mixHex(acc, '#000000', 0.34));
    root.style.setProperty('--ss-accent-solid-hover', mixHex(acc, '#000000', 0.18));
    root.style.setProperty('--ss-accent-select', mixHex(acc, '#1a1c1a', 0.45));
    root.style.setProperty('--ss-accent-hover', mixHex(acc, '#1a1c1a', 0.6));
  }
  return preset;
}
