export interface ThemePreset {
  id: string;
  label: string;
  light?: boolean;
  /** Listed with the user's own themes: those, and the one everyone starts with. */
  custom?: boolean;
  /** Buttons and chosen rows are bright and have dark letters. */
  ink?: boolean;
  vars: Record<string, string>;
}
/** The colors a theme is made from; the rest follows from them. */
export interface ThemeColors {
  /** Bars at the top, left and bottom. */
  bars: string;
  /** Lists and dialogs. */
  panel: string;
  text: string;
  accent: string;
  /** Buttons and chosen rows. */
  fill: string;
  view: string;
  part: string;
}
export interface OwnTheme {
  name: string;
  colors: ThemeColors;
  /** The built-in theme it was made from, for the shades its colors do not say. */
  base?: string;
}

/* ---------------------------------------------------------------- colors */

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function mix(hex: string, target: string, amount: number): string {
  const b = rgb(target);
  return `#${rgb(hex).map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}
const glow = (hex: string) => rgb(hex).reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v <= 10 ? v / 3295 : ((v / 255 + 0.055) / 1.055) ** 2.4), 0);
function contrast(a: string, b: string): number {
  const [x, y] = [glow(a), glow(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** Moves a color towards another one until it can be read on `on`. */
function readable(hex: string, on: string, towards: string, least: number): string {
  let c = hex;
  for (let i = 0; i < 40 && contrast(c, on) < least; i++) c = mix(c, towards, 0.05);
  return c;
}

/** The letters on a bright button. */
const INK = '#1b1512';
/** The colors that go with an accent. `fill` is for what has white letters on it, or dark ones with `ink`. */
function accentVars(accent: string, panel: string, light?: boolean, fill = accent, ink = false): Record<string, string> {
  const line = readable(accent, panel, light ? '#000000' : '#ffffff', 4);
  const solid = ink ? fill : readable(fill, '#ffffff', '#000000', 4.8);
  const base = {
    '--ss-accent': line,
    '--ss-plane-active': line,
    '--ss-border-focus-input': light ? line : mix(line, '#ffffff', 0.2),
    '--ss-accent-solid': solid,
    '--ss-accent-solid-hover': light ? mix(solid, '#000000', 0.18) : mix(solid, '#ffffff', 0.12),
  };
  // Towards the panel a bright color turns gray and brown; towards black it stays what it is.
  if (ink)
    return {
      ...base,
      '--ss-on-accent': INK,
      '--ss-accent-select': mix(solid, '#000000', 0.06),
      '--ss-accent-hover': mix(solid, '#0a0400', 0.65),
      '--ss-bg-tint-primary': mix(solid, panel, 0.86),
      '--ss-bg-tint-active': mix(solid, '#0a0400', 0.74),
      '--ss-row-hover': mix(solid, '#0a0400', 0.65),
    };
  return light
    ? {
        ...base,
        '--ss-accent-select': mix(fill, panel, 0.62),
        '--ss-accent-hover': mix(fill, panel, 0.8),
        '--ss-bg-tint-primary': mix(fill, panel, 0.86),
        '--ss-bg-tint-active': mix(fill, panel, 0.72),
        '--ss-row-hover': mix(fill, panel, 0.74),
      }
    : {
        ...base,
        '--ss-accent-select': mix(solid, panel, 0.25),
        '--ss-accent-hover': mix(solid, panel, 0.5),
        '--ss-bg-tint-primary': mix(solid, panel, 0.8),
        '--ss-bg-tint-active': mix(solid, panel, 0.55),
        '--ss-row-hover': mix(solid, panel, 0.35),
      };
}

/** What every light theme has to turn around. */
const LIGHT: Record<string, string> = {
  '--ss-error-bg': '#fadbdb',
  '--ss-error-text': '#c3262f',
  '--ss-error-hover': '#c3262f',
  '--ss-warn-bg': '#ffe8b5',
  '--ss-ink': '#1d211e',
  '--ss-ink-paper': '#ffffff',
  '--ss-hot': '#d77f12',
  '--ss-ok-off': '#bcd9bd',
  '--ss-success': '#2f9e44',
  '--ss-success-hover': '#2f9e44',
  '--ss-handle': '#333b36',
  '--ss-handle-edge': 'rgba(255, 255, 255, 0.75)',
  '--ss-shadow-dialog': '0 5px 12px 0 rgba(0, 0, 0, 0.22)',
  '--ss-shadow-menu': '0 4px 14px rgba(0, 0, 0, 0.24)',
};

/** A theme from a few colors: like a set of keycaps, one for the letters, one for the keys around them and one that stands out. */
type Seed = Omit<ThemeColors, 'fill'> & { light?: boolean; /** Where that is not the accent. */ fill?: string; /** Dark letters on it, if they can be read there. */ ink?: boolean };
function make(label: string, { light, bars, panel, text, accent, fill, view, part, ...more }: Seed): ThemePreset {
  const ink = Boolean(more.ink && !light && contrast(fill ?? accent, INK) >= 4.8);
  /** The panel, moved towards the letters. */
  const p = (amount: number) => mix(panel, text, amount);
  const vars: Record<string, string> = {
    ...(light ? LIGHT : {}),
    ...accentVars(accent, panel, light, fill, ink),
    '--ss-bg-topbar': bars,
    '--ss-bg-tabbar': bars,
    '--ss-bg-rail': mix(bars, panel, 0.5),
    '--ss-bg-panel': panel,
    '--ss-bg-toolbar': light ? mix(bars, panel, 0.65) : p(0.025),
    '--ss-bg-canvas': light ? mix(panel, '#ffffff', 0.6) : p(0.04),
    '--ss-bg-elevated': p(0.08),
    '--ss-bg-control': p(light ? 0.12 : 0.14),
    '--ss-bg-control-hover': p(0.21),
    '--ss-border-subtle': p(light ? 0.14 : 0.1),
    '--ss-border': p(light ? 0.23 : 0.17),
    '--ss-border-strong': p(light ? 0.4 : 0.28),
    '--ss-border-input': p(light ? 0.65 : 0.8),
    '--ss-border-dialog-header': p(light ? 0.18 : 0.12),
    '--ss-text-primary': text,
    '--ss-text-secondary': readable(p(0.82), bars, text, 4.6),
    '--ss-text-muted': readable(p(0.66), p(0.08), text, 3.8),
    '--ss-text-disabled': p(0.48),
    '--ss-box-bg': light ? mix(panel, '#ffffff', 0.7) : panel,
    '--ss-box-line': p(light ? 0.55 : 0.75),
    '--ss-cube': light ? mix(panel, '#ffffff', 0.6) : p(0.08),
    '--ss-cube-text': text,
    ...(light ? { '--ss-cube-corner': p(0.2) } : {}),
    '--ss-viewport-bg': view,
    '--ss-part-default': part,
    '--ss-edge-color': mix(light ? text : view, '#000000', 0.55),
    '--ss-plane-border': light ? mix(text, view, 0.3) : text,
  };
  return { id: label.toLowerCase().replace('é', 'e').replace(/ /g, '-'), label, light, ink, vars };
}

/* ---------------------------------------------------------------- themes */

const THEMES: ThemePreset[] = [
  {
    id: 'mint-dark',
    label: 'Mint Dark',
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
    label: 'Mint Sage',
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
    label: 'Classic Blue',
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
  {
    id: 'mint-light',
    label: 'Mint Light',
    light: true,
    vars: {
      ...LIGHT,
      '--ss-bg-topbar': '#dfe4df',
      '--ss-bg-rail': '#e8ece8',
      '--ss-bg-panel': '#f3f6f3',
      '--ss-bg-canvas': '#fbfcfb',
      '--ss-bg-toolbar': '#edf1ed',
      '--ss-bg-elevated': '#e3e8e3',
      '--ss-bg-control': '#dae0da',
      '--ss-bg-control-hover': '#cbd3cb',
      '--ss-bg-tint-primary': '#e4f3e7',
      '--ss-bg-tint-active': '#d0ead5',
      '--ss-bg-tabbar': '#dfe4df',
      '--ss-border-subtle': '#d8ded8',
      '--ss-border': '#c3cbc3',
      '--ss-border-strong': '#a2aba3',
      '--ss-border-focus-input': '#2e7d3b',
      '--ss-border-input': '#5f675f',
      '--ss-border-dialog-header': '#cfd6cf',
      '--ss-accent': '#2b8a3e',
      '--ss-accent-solid': '#2e7d3b',
      '--ss-accent-solid-hover': '#25682f',
      '--ss-accent-select': '#b9e0c0',
      '--ss-accent-hover': '#d9eedd',
      '--ss-success': '#2f9e44',
      '--ss-success-hover': '#2f9e44',
      '--ss-viewport-bg': '#e6ebe7',
      '--ss-part-default': '#8fb5a6',
      '--ss-edge-color': '#141715',
      '--ss-plane-border': '#5d665f',
      '--ss-plane-active': '#2b8a3e',
      '--ss-text-primary': '#1b1f1c',
      '--ss-text-secondary': '#444a45',
      '--ss-text-muted': '#6b726c',
      '--ss-text-disabled': '#969d97',
      '--ss-row-hover': '#cfe8d4',
      '--ss-box-bg': '#ffffff',
      '--ss-box-line': '#7b837c',
      '--ss-cube': '#fbfcfb',
      '--ss-cube-text': '#2a2e2b',
      '--ss-cube-corner': '#cdd3ce',
    },
  },

  { ...make('Default', { bars: '#161515', panel: '#21201f', text: '#f4f0ec', accent: '#ea8846', fill: '#ea8846', ink: true, view: '#2d2b2a', part: '#a9b8c4' }), custom: true },
  make('Nord', { bars: '#272c36', panel: '#2e3440', text: '#eceff4', accent: '#88c0d0', fill: '#5e81ac', view: '#3b4252', part: '#a3be8c' }),
  make('Dracula', { bars: '#191a21', panel: '#282a36', text: '#f8f8f2', accent: '#ff79c6', fill: '#7d5bbe', view: '#2f3142', part: '#bd93f9' }),
  make('Gruvbox', { bars: '#1d2021', panel: '#282828', text: '#ebdbb2', accent: '#fabd2f', fill: '#af3a03', view: '#32302f', part: '#8ec07c' }),
  make('Catppuccin Mocha', { bars: '#11111b', panel: '#1e1e2e', text: '#cdd6f4', accent: '#cba6f7', view: '#262637', part: '#f5c2e7' }),
  make('Tokyo Night', { bars: '#13131a', panel: '#1a1b26', text: '#c8d3f5', accent: '#7aa2f7', fill: '#3d59a1', view: '#24283b', part: '#bb9af7' }),
  make('Rosé Pine', { bars: '#14121f', panel: '#1f1d2e', text: '#e0def4', accent: '#ebbcba', fill: '#31748f', view: '#26233a', part: '#c4a7e7' }),
  make('One Dark', { bars: '#1c1f24', panel: '#282c34', text: '#d7dae0', accent: '#61afef', view: '#2f343e', part: '#98c379' }),
  make('Monokai', { bars: '#1b1c18', panel: '#272822', text: '#f8f8f2', accent: '#a6e22e', fill: '#d01c5e', view: '#30312a', part: '#66d9ef' }),
  make('Everforest', { bars: '#232a2e', panel: '#2d353b', text: '#e4dcc4', accent: '#a7c080', view: '#343f44', part: '#7fbbb3' }),
  make('Solarized Dark', { bars: '#00212b', panel: '#073642', text: '#eee8d5', accent: '#2aa198', fill: '#268bd2', view: '#0b3f4d', part: '#b9a04c' }),
  make('Blurple', { bars: '#1e1f22', panel: '#2b2d31', text: '#f2f3f5', accent: '#949cf7', fill: '#5865f2', view: '#36393f', part: '#7fc4a2' }),
  make('Aubergine', { bars: '#350d36', panel: '#3f1a40', text: '#fbf2fb', accent: '#ecb22e', fill: '#1164a3', view: '#4a2a4c', part: '#5cc2a0' }),
  make('Night Radio', { bars: '#000000', panel: '#161616', text: '#ffffff', accent: '#1ed760', view: '#212121', part: '#9aa39c' }),
  make('Solarized Light', { light: true, bars: '#e6dfc8', panel: '#fdf6e3', text: '#3b525a', accent: '#cb4b16', fill: '#268bd2', view: '#eee8d5', part: '#6fb5ae' }),
  make('Catppuccin Latte', { light: true, bars: '#dce0e8', panel: '#eff1f5', text: '#3f425c', accent: '#8839ef', fill: '#1e66f5', view: '#e2e5ec', part: '#a9b6ee' }),
  make('Paper White', { light: true, bars: '#eaeef2', panel: '#ffffff', text: '#1f2328', accent: '#0969da', fill: '#1f883d', view: '#f3f5f8', part: '#a9bfd6' }),
  make('Carbon', { bars: '#1f1f20', panel: '#2d2d2f', text: '#f1e9d6', accent: '#ff7f3f', fill: '#c24a12', view: '#38383a', part: '#d9cfb8' }),
  make('Rose Gold', { bars: '#191718', panel: '#262324', text: '#f6e7e1', accent: '#eebfae', fill: '#a8604f', view: '#322d2e', part: '#d6cbc2' }),
  make('Deep Sea', { bars: '#0c1a2e', panel: '#14263f', text: '#eef3f7', accent: '#ffc94d', fill: '#1b7a8c', view: '#1b3150', part: '#5fb3b3' }),
  make('Pink Slate', { bars: '#2a2e3a', panel: '#363b4a', text: '#eef0f6', accent: '#ff85ab', fill: '#c93a6b', view: '#414759', part: '#a9b4cf' }),
  make('Synthwave', { bars: '#1b1037', panel: '#261a4a', text: '#f6eeff', accent: '#ff5fb0', fill: '#b32a86', view: '#2e2159', part: '#3cc8dc' }),
  make('Samurai', { bars: '#181516', panel: '#272223', text: '#f3e9d9', accent: '#d9b260', fill: '#a3262d', view: '#322b2c', part: '#c96a62' }),
  make('Espresso', { bars: '#1f1713', panel: '#2f241e', text: '#f5e9da', accent: '#e0ac74', fill: '#8f5a30', view: '#3a2e27', part: '#cdb795' }),
  make('Lagoon', { bars: '#0a2a2d', panel: '#123a3d', text: '#eaf7f4', accent: '#ff9478', fill: '#c04a35', view: '#1a484b', part: '#7fd1c0' }),
  make('Grape Soda', { bars: '#20143a', panel: '#2e1f4f', text: '#f3edff', accent: '#bfe84f', fill: '#7a45d0', view: '#382860', part: '#b99aee' }),
  make('Amber Terminal', { bars: '#0f0d09', panel: '#1b1710', text: '#ffd89a', accent: '#ffb000', fill: '#8f5b00', view: '#241f16', part: '#b7a079' }),
  make('Greenhouse', { light: true, bars: '#b7cfb4', panel: '#f6f3e7', text: '#23382b', accent: '#a8741a', fill: '#3d7a55', view: '#e9ebdc', part: '#86b08c' }),
  make('Bento', { light: true, bars: '#f4b3a5', panel: '#f7f5f2', text: '#2b3a46', accent: '#cf4f3a', fill: '#2b7a90', view: '#ece9e4', part: '#7fb6bf' }),
  make('Miami', { light: true, bars: '#9fe1e2', panel: '#f4fbfb', text: '#1f3a47', accent: '#e0408c', fill: '#0f8a94', view: '#e2f3f3', part: '#f2a3c6' }),
  make('Moon Landing', { light: true, bars: '#a9c5de', panel: '#f7f1e1', text: '#22344a', accent: '#c8502d', fill: '#2c5fa3', view: '#ebe5d3', part: '#dca93c' }),
  make('Cherry Blossom', { light: true, bars: '#f6cbd5', panel: '#fff7f7', text: '#46303a', accent: '#c2476d', fill: '#5a8558', view: '#f8eaea', part: '#a8c5a0' }),
  make('Retro Beige', { light: true, bars: '#cdc3ab', panel: '#ece6d6', text: '#35312a', accent: '#a4452f', fill: '#4d6273', view: '#dfd8c5', part: '#a9b3a8' }),
];
/** The built-in themes as the settings list them. The first is what everyone starts with. */
export const THEME_PRESETS = [...THEMES.filter((t) => t.custom), ...THEMES.filter((t) => !t.custom && !t.light), ...THEMES.filter((t) => t.light)];

const NAMES = new Set(THEME_PRESETS.flatMap((p) => Object.keys(p.vars)));

/* ---------------------------------------------------------------- the user's own */

/** What the settings say about colors. */
export interface ThemeChoice {
  theme: string;
  /** The colors of the theme on screen, changed and not saved. Gone with the settings window or another theme. */
  draft: ThemeColors | null;
  saved: OwnTheme[];
}
export const savedId = (name: string) => `my:${name}`;
/** The colors a theme could have been made from. */
export const colorsOf = ({ vars }: ThemePreset): ThemeColors => ({
  bars: vars['--ss-bg-topbar'],
  panel: vars['--ss-bg-panel'],
  text: vars['--ss-text-primary'] ?? '#ffffff',
  accent: vars['--ss-accent'],
  fill: vars['--ss-accent-solid'],
  view: vars['--ss-viewport-bg'],
  part: vars['--ss-part-default'],
});
/** A theme from its colors. What they have in common with those of `base` looks exactly as it does there. */
function build(colors: ThemeColors, base?: ThemePreset): Pick<ThemePreset, 'light' | 'ink' | 'vars'> {
  // Dark letters on something lighter make a light theme.
  const light = glow(colors.panel) > glow(colors.text);
  const { ink, vars } = make('', { ...colors, light, ink: base?.ink });
  // With other letters on the buttons, nothing about the accent is as it was.
  if (!base || Boolean(base.light) !== light || Boolean(base.ink) !== ink) return { light, ink, vars };
  const was = make('', { ...colorsOf(base), light, ink }).vars;
  return { light, ink, vars: { ...base.vars, ...Object.fromEntries(Object.entries(vars).filter(([k, v]) => v !== was[k])) } };
}
const preset = (id?: string) => THEME_PRESETS.find((t) => t.id === id);
/** The colors a theme is kept with. */
export const keptColors = (s: Pick<ThemeChoice, 'saved'>, id: string): ThemeColors => s.saved.find((t) => savedId(t.name) === id)?.colors ?? colorsOf(preset(id) ?? THEME_PRESETS[0]);
/** Every theme there is to choose. */
export const themesOf = ({ saved }: Pick<ThemeChoice, 'saved'>): ThemePreset[] => [
  THEME_PRESETS[0],
  ...saved.map((t) => ({ id: savedId(t.name), label: t.name, custom: true, ...build(t.colors, preset(t.base)) })),
  ...THEME_PRESETS.slice(1),
];
/** The theme on screen, with the changes being made to it and a star for them. */
export function themeOf(s: ThemeChoice): ThemePreset {
  const theme = themesOf(s).find((t) => t.id === s.theme) ?? THEME_PRESETS[0];
  return s.draft ? { ...theme, ...build(s.draft, preset(s.saved.find((t) => savedId(t.name) === theme.id)?.base ?? theme.id)), label: starred(theme.label) } : theme;
}
export const starred = (name: string) => `${name.replace(/\*$/, '')}*`;
/** `name` if no theme is called that. What comes from a built-in theme gets a star, and a number if that is not enough. */
export function freeName(name: string, saved: OwnTheme[]): string {
  const taken = (n: string) => builtIn(n) || saved.some((t) => t.name === n);
  const star = builtIn(name) || name.endsWith('*') ? '*' : '';
  const plain = name.replace(/\*$/, '');
  let free = taken(name) ? plain + star : name;
  for (let i = 2; taken(free); i++) free = `${plain} ${i}${star}`;
  return free;
}
export const builtIn = (name: string) => THEME_PRESETS.some((t) => t.label.toLowerCase() === name.toLowerCase());
export const hardToRead = ({ text, panel, bars }: ThemeColors) => contrast(text, panel) < 3 || contrast(text, bars) < 3;

/** Drawn over the 3D view, so these follow its background and not the panels. */
const OVER_VIEW = ['--ss-ink', '--ss-ink-paper', '--ss-hot', '--ss-handle', '--ss-handle-edge'];
let icon: Promise<string> | null = null;
/** The icon in the browser tab has the colors of the theme. In its file it has those of the first one. */
async function colorTab() {
  const link = document.querySelector<HTMLLinkElement>('link[rel=icon]');
  if (!link) return;
  icon ??= fetch('/icon.svg').then((r) => (r.ok ? r.text() : Promise.reject(new Error())));
  const svg = await icon;
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue(name).trim();
  const own = svg.replace(/#ea8846|#21201f|#fff\b/g, (c) => color({ '#ea8846': '--ss-accent', '#21201f': '--ss-bg-panel' }[c] ?? '--ss-text-primary'));
  const href = `data:image/svg+xml,${encodeURIComponent(own)}`;
  if (link.href !== href) link.href = href;
}

/** Colors the page and returns what it used. `light` is about the 3D view. */
export function applyTheme(s: ThemeChoice): { vars: Record<string, string>; light: boolean } {
  const { light: page, ink, vars: own } = themeOf(s);
  const vars = { ...own };
  const view = vars['--ss-viewport-bg'];
  const light = glow(view) > 0.2;
  if (light !== Boolean(page)) {
    for (const k of OVER_VIEW) {
      if (light) vars[k] = LIGHT[k];
      else delete vars[k];
    }
    vars['--ss-plane-border'] = light ? mix('#1d211e', view, 0.3) : '#f2f5f2';
    vars['--ss-edge-color'] = '#141715';
  }
  const { style } = document.documentElement;
  // What a theme leaves out is as the style sheet has it.
  for (const k of NAMES) if (!(k in vars)) style.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) style.setProperty(k, v);
  document.documentElement.toggleAttribute('data-ink', Boolean(ink));
  style.colorScheme = page ? 'light' : 'dark';
  colorTab().catch(() => (icon = null));
  return { vars, light };
}
