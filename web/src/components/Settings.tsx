import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { comboOf, keysOf, ownKeys, setOwnKeys } from '../keys';
import { DEFAULTS, ownTheme, sane, setSettings, useSettings, type Settings as All } from '../settings';
import { colorsOf, hardToRead, savedId, themeOf, themesOf, varsOf, type OwnTheme, type ThemeColors, type ThemePreset } from '../themes';
import { SCHEMES, gesturesOf } from '../viewer/navigation';
import { guess } from './Devices';
import { ShortcutList } from './ShortcutList';

export type SettingsTab = 'general' | 'appearance' | 'view' | 'mouse' | 'sketch' | 'keys';

/** The tabs, with the settings that "Restore defaults" puts back in each. */
const TABS: Array<{ id: SettingsTab; label: string; icon: string; holds: Array<keyof All> }> = [
  { id: 'general', label: 'General', icon: 'settings', holds: ['deviceName', 'newUnits'] },
  { id: 'appearance', label: 'Appearance', icon: 'appearance', holds: ['theme', 'accent', 'viewColor', 'partColor'] },
  { id: 'view', label: '3D view', icon: 'cube', holds: ['perspective', 'visualStyle', 'hiddenEdges', 'tangentEdges', 'animate', 'quality'] },
  { id: 'mouse', label: 'Mouse and touchpad', icon: 'mouse', holds: ['mouse', 'scroll', 'reverseZoom', 'zoomSpeed', 'turnSpeed'] },
  { id: 'sketch', label: 'Sketching', icon: 'sketch', holds: ['faceSketch', 'showConstraints', 'showExpressions'] },
  { id: 'keys', label: 'Keyboard shortcuts', icon: 'keyboard', holds: [] },
];
const ACCENTS = ['#68b873', '#92b372', '#35a7a0', '#3e94ff', '#b58be0', '#e05a6a', '#e08a4a'];

/** Where the window was left. */
let lastTab: SettingsTab = 'general';

interface SettingsProps {
  /** The tab to open with; the last one if none is asked for. */
  tab?: SettingsTab;
  onHost: () => void;
  onError: (e: unknown) => void;
  onNotice: (text: string) => void;
  onClose: () => void;
}

/** What each user can set up on their own device. Everything holds at once, so there is nothing to confirm. */
export const Settings: React.FC<SettingsProps> = ({ tab: first, onHost, onError, onNotice, onClose }) => {
  const s = useSettings();
  const [tab, setTab] = useState<SettingsTab>(first ?? lastTab);
  lastTab = tab;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const { label, holds } = TABS.find((t) => t.id === tab)!;
  const changed = holds.some((k) => s[k] !== DEFAULTS[k]);

  const key = (e: React.KeyboardEvent) => {
    // The model behind the window gets none of this.
    e.stopPropagation();
    const at = e.target as HTMLInputElement;
    const typing = at.tagName === 'INPUT' && ['text', 'search'].includes(at.type);
    const combo = comboOf(e.nativeEvent);
    if (combo === 'esc' && !(at.type === 'search' && at.value)) return onClose();
    if (!typing && [...keysOf('settings'), ...keysOf('help')].includes(combo)) {
      e.preventDefault();
      return onClose();
    }
    // Nor does the browser open its own window for saving or opening a page.
    if (/^ctrl\+[sop]$/.test(combo)) e.preventDefault();
  };

  return (
    <div className="ss-modal-backdrop settings" onMouseDown={onClose}>
      <div ref={box} className="ss-settings" role="dialog" aria-label="Settings" tabIndex={-1} onMouseDown={(e) => e.stopPropagation()} onKeyDown={key}>
        <nav role="tablist" aria-orientation="vertical">
          <b>Settings</b>
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} size={17} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <div className="pane">
          <header>
            <h2>{label}</h2>
            <button type="button" className="ss-icon-btn" title="Close" onClick={onClose}>
              <Icon name="x" size={18} />
            </button>
          </header>
          {tab === 'keys' ? (
            <ShortcutList onError={onError} />
          ) : (
            <>
              <div className="body" key={tab}>
                {tab === 'general' ? <General s={s} onHost={onHost} onError={onError} onNotice={onNotice} /> : null}
                {tab === 'appearance' ? <Appearance s={s} onError={onError} onNotice={onNotice} /> : null}
                {tab === 'view' ? <View s={s} /> : null}
                {tab === 'mouse' ? <Mouse s={s} /> : null}
                {tab === 'sketch' ? <Sketching s={s} /> : null}
              </div>
              <footer>
                <span>Saved on this device</span>
                <button type="button" className="ss-secondary-btn" disabled={!changed} onClick={() => setSettings(Object.fromEntries(holds.map((k) => [k, DEFAULTS[k]])))}>
                  Restore defaults
                </button>
              </footer>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------------------------------------------------------------- tabs */

const General: React.FC<{ s: All } & Pick<SettingsProps, 'onHost' | 'onError' | 'onNotice'>> = ({ s, onHost, onError, onNotice }) => {
  const [known, setKnown] = useState(guess);
  useEffect(() => {
    api.devices().then((d) => d.client && setKnown(d.client), () => {});
  }, []);
  /** Everything but the name, which is of this device alone. */
  const save = () => {
    const { deviceName: _, ...rest } = s;
    keep('solidshape-settings.json', { settings: rest, keys: ownKeys() });
  };
  const load = async (file: File) => {
    try {
      const kept = await read(file);
      if (!kept.settings) throw new Error();
      const next = sane(kept.settings);
      // Themes saved here stay, unless the file has one of the same name.
      const saved = [...s.saved.filter((t) => !next.saved.some((n) => n.name === t.name)), ...next.saved];
      setSettings({ ...next, saved, deviceName: s.deviceName });
      if (kept.keys && typeof kept.keys === 'object') setOwnKeys((await api.setPrefs({ keys: kept.keys })).keys);
      onNotice('Settings imported.');
    } catch {
      onError(new Error(`The file ${file.name} does not hold solidshape settings.`));
    }
  };
  return (
    <>
      <Line label="Device name" note="Shown at the top right of the window.">
        <input type="text" className="ss-input" aria-label="Device name" placeholder={known} value={s.deviceName} maxLength={40} onChange={(e) => setSettings({ deviceName: e.target.value })} onBlur={() => setSettings({ deviceName: s.deviceName.trim() })} />
      </Line>
      <Line label="Units of new documents" note="The open document keeps its own units; the document menu changes them.">
        <Choice label="Units of new documents" value={s.newUnits} list={[['same', 'As the open one'], ['mm', 'Millimeters'], ['in', 'Inches']]} onPick={(newUnits) => setSettings({ newUnits })} />
      </Line>
      <h3>Backup</h3>
      <Line label="Settings file" note="Takes these settings and your keyboard shortcuts to another device.">
        <button type="button" className="ss-secondary-btn" onClick={save}>
          Export…
        </button>
        <ImportButton onFile={load} />
      </Line>
      <h3>Host</h3>
      <Line label="Saving and folders" note="These belong to the computer that runs SolidCraft and hold for every device.">
        <button type="button" className="ss-secondary-btn" onClick={onHost}>
          Host settings…
        </button>
      </Line>
    </>
  );
};

const Appearance: React.FC<{ s: All } & Pick<SettingsProps, 'onError' | 'onNotice'>> = ({ s, onError, onNotice }) => {
  const vars = varsOf({ ...s, accent: '', viewColor: '', partColor: '' });
  const pick = (theme: string) =>
    setSettings({
      theme,
      accent: '',
      viewColor: '',
      partColor: '',
      // The first own theme starts as what is on screen.
      ...(theme === 'custom' && !s.custom ? { custom: { name: '', colors: colorsOf(varsOf(s)) } } : {}),
    });
  return (
    <>
      <Line label="Theme" note="Brings its own colors for everything below.">
        <ThemeList list={themesOf(s)} value={themeOf(s).id} onPick={pick} />
      </Line>
      {themeOf(s).own ? (
        <OwnColors s={s} onError={onError} onNotice={onNotice} />
      ) : (
        <>
          <Line label="Accent" note="Buttons, selected rows and focus.">
            <span className="ss-swatches">
              {ACCENTS.map((hex) => (
                <button key={hex} type="button" title={hex} className={s.accent === hex ? 'on' : ''} style={{ background: hex }} onClick={() => setSettings({ accent: hex })} />
              ))}
            </span>
            <Color label="Accent" value={s.accent} own={vars['--ss-accent']} onPick={(accent) => setSettings({ accent })} />
          </Line>
          <Line label="3D view background">
            <Color label="3D view background" value={s.viewColor} own={vars['--ss-viewport-bg']} onPick={(viewColor) => setSettings({ viewColor })} />
          </Line>
          <Line label="New parts" note="Parts with a color of their own keep it.">
            <Color label="New parts" value={s.partColor} own={vars['--ss-part-default']} onPick={(partColor) => setSettings({ partColor })} />
          </Line>
        </>
      )}
    </>
  );
};

const PARTS: Array<[keyof ThemeColors, string, string]> = [
  ['bars', 'Bars', 'Top bar, tabs and the bar on the left.'],
  ['panel', 'Panels', 'Feature list, dialogs and menus.'],
  ['text', 'Text', 'Light text makes a dark theme, dark text a light one.'],
  ['accent', 'Accent', 'Highlights in icons, focus and the open tab.'],
  ['fill', 'Buttons and selected rows', 'Made darker if white letters cannot be read on it.'],
  ['view', '3D view background', ''],
  ['part', 'New parts', 'Parts with a color of their own keep it.'],
];
/** The colors of a theme of the user's own. A saved one only changes when it is saved again. */
const OwnColors: React.FC<{ s: All } & Pick<SettingsProps, 'onError' | 'onNotice'>> = ({ s, onError, onNotice }) => {
  const kept = s.saved.find((t) => savedId(t.name) === s.theme);
  const { name, colors }: OwnTheme = kept ?? s.custom ?? { name: '', colors: colorsOf(varsOf(s)) };
  const edit = (next: OwnTheme) => setSettings({ theme: 'custom', custom: next });

  const load = async (file: File) => {
    try {
      const theme = ownTheme((await read(file)).theme);
      if (!theme) throw new Error();
      const base = theme.name || 'Imported theme';
      let free = base;
      for (let i = 2; s.saved.some((t) => t.name === free); i++) free = `${base} (${i})`;
      setSettings({ saved: [...s.saved, { ...theme, name: free }], theme: savedId(free) });
      onNotice(`Theme ${free} imported.`);
    } catch {
      onError(new Error(`The file ${file.name} does not hold a solidshape theme.`));
    }
  };
  return (
    <>
      <SaveTheme key={name} s={s} theme={{ name, colors }} kept={Boolean(kept)} />
      <Line label="Theme file" note="Shares this theme or brings in another one.">
        <button type="button" className="ss-secondary-btn" onClick={() => keep(`${(name || 'custom').replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-theme.json`, { theme: { name, colors } })}>
          Export…
        </button>
        <ImportButton onFile={load} />
      </Line>
      <h3>Colors</h3>
      {hardToRead(colors) ? <p className="lead warn">The text is hard to read on the bars or panels.</p> : null}
      {PARTS.map(([k, label, note]) => (
        <Line key={k} label={label} note={note}>
          <Hex label={label} value={colors[k]} onPick={(hex) => edit({ name, colors: { ...colors, [k]: hex } })} />
        </Line>
      ))}
      <Line label="Start from another theme" note="Replaces the colors above.">
        <select
          className="ss-input"
          aria-label="Start from another theme"
          value=""
          onChange={(e) => edit({ name: '', colors: colorsOf(themesOf(s).find((t) => t.id === e.target.value)!.vars) })}
        >
          <option value="" disabled>
            Choose…
          </option>
          {themesOf(s)
            .filter((t) => t.id !== 'custom')
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
        </select>
      </Line>
    </>
  );
};

const SaveTheme: React.FC<{ s: All; theme: OwnTheme; kept: boolean }> = ({ s, theme, kept }) => {
  const [text, setText] = useState(theme.name);
  const name = text.trim();
  const taken = s.saved.some((t) => t.name === name);
  const idle = !name || (kept && name === theme.name);
  const save = () => {
    if (idle) return;
    const next = { name, colors: theme.colors };
    setSettings({
      saved: taken ? s.saved.map((t) => (t.name === name ? next : t)) : [...s.saved, next],
      theme: savedId(name),
      custom: kept ? s.custom : null,
    });
  };
  return (
    <Line label="Name" note={kept ? 'Saved. Another name saves a copy.' : 'Saved themes are in the list above.'}>
      <input type="text" className="ss-input" aria-label="Theme name" placeholder="My theme" maxLength={40} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <button type="button" className="ss-secondary-btn" disabled={idle} onClick={save}>
        {taken && name !== theme.name ? 'Replace' : 'Save'}
      </button>
      {kept ? (
        // Its colors stay as the unsaved theme, so this can be taken back.
        <button type="button" className="ss-secondary-btn" onClick={() => setSettings({ saved: s.saved.filter((t) => t.name !== theme.name), theme: 'custom', custom: theme })}>
          Delete
        </button>
      ) : null}
    </Line>
  );
};

const View: React.FC<{ s: All }> = ({ s }) => (
  <>
    <p className="lead">The first four are what a window opens with. The menu under the view cube changes them until the page is loaded again.</p>
    <Line label="Projection">
      <Choice label="Projection" value={s.perspective ? 'perspective' : 'flat'} list={[['flat', 'Orthographic'], ['perspective', 'Perspective']]} onPick={(v) => setSettings({ perspective: v === 'perspective' })} />
    </Line>
    <Line label="Display">
      <select className="ss-input" aria-label="Display" value={s.visualStyle} onChange={(e) => setSettings({ visualStyle: e.target.value as All['visualStyle'] })}>
        <option value="shadedEdges">Shaded with edges</option>
        <option value="shaded">Shaded without edges</option>
        <option value="unshaded">Unshaded</option>
        <option value="translucent">Translucent</option>
      </select>
    </Line>
    <Line label="Hidden edges" note="Edges behind something show as faint lines.">
      <Choice label="Hidden edges" value={s.hiddenEdges ? 'on' : 'off'} list={[['off', 'Removed'], ['on', 'Visible']]} onPick={(v) => setSettings({ hiddenEdges: v === 'on' })} />
    </Line>
    <Line label="Tangent edges" note="Where a fillet or another smooth face begins. Phantom is dashed.">
      <Choice label="Tangent edges" value={s.tangentEdges} list={[['visible', 'Visible'], ['phantom', 'Phantom'], ['removed', 'Removed']]} onPick={(tangentEdges) => setSettings({ tangentEdges })} />
    </Line>
    <Line label="Animate view changes" note="Off, the view jumps to its new position.">
      <Switch label="Animate view changes" on={s.animate} onChange={(animate) => setSettings({ animate })} />
    </Line>
    <Line label="Sharpness" note="Less is faster on high-resolution screens with a weak graphics card. On other screens it makes no difference.">
      <Choice label="Sharpness" value={s.quality} list={[['sharp', 'Full'], ['balanced', 'Balanced'], ['fast', 'Fast']]} onPick={(quality) => setSettings({ quality })} />
    </Line>
  </>
);

const Mouse: React.FC<{ s: All }> = ({ s }) => (
  <>
    <Line label="Mouse buttons" note="Works like the program you are used to.">
      <select className="ss-input" aria-label="Mouse buttons" value={s.mouse} onChange={(e) => setSettings({ mouse: e.target.value as All['mouse'] })}>
        {Object.entries(SCHEMES).map(([id, { label }]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </Line>
    <dl className="gestures">
      {gesturesOf(s.mouse, s.scroll).map(([what, how]) => (
        <React.Fragment key={what}>
          <dt>{what}</dt>
          <dd>{how}</dd>
        </React.Fragment>
      ))}
    </dl>
    <Line label="Scrolling" note="Choose Pan for a touchpad: two fingers move the view and a pinch zooms.">
      <Choice label="Scrolling" value={s.scroll} list={[['zoom', 'Zoom'], ['pan', 'Pan']]} onPick={(scroll) => setSettings({ scroll })} />
    </Line>
    <Line label="Reverse zoom direction" note="Scrolling down zooms in.">
      <Switch label="Reverse zoom direction" on={s.reverseZoom} onChange={(reverseZoom) => setSettings({ reverseZoom })} />
    </Line>
    <Line label="Zoom speed">
      <Speed label="Zoom speed" value={s.zoomSpeed} onChange={(zoomSpeed) => setSettings({ zoomSpeed })} />
    </Line>
    <Line label="Rotation speed">
      <Speed label="Rotation speed" value={s.turnSpeed} onChange={(turnSpeed) => setSettings({ turnSpeed })} />
    </Line>
  </>
);

const Sketching: React.FC<{ s: All }> = ({ s }) => (
  <>
    <Line label="Orient normal to sketch on edit" note="Looks straight at the plane whenever a sketch opens.">
      <Switch label="Orient normal to sketch on edit" on={s.faceSketch} onChange={(faceSketch) => setSettings({ faceSketch })} />
    </Line>
    <Line label="Show constraints" note="The sketch dialog has the same box, for the moment only.">
      <Switch label="Show constraints" on={s.showConstraints} onChange={(showConstraints) => setSettings({ showConstraints })} />
    </Line>
    <Line label="Show expressions" note="Dimensions show the formula they were typed as.">
      <Switch label="Show expressions" on={s.showExpressions} onChange={(showExpressions) => setSettings({ showExpressions })} />
    </Line>
  </>
);

/* ---------------------------------------------------------------- parts of the tabs */

const Line: React.FC<React.PropsWithChildren<{ label: string; note?: string }>> = ({ label, note, children }) => (
  <div className="line">
    <span className="what">
      {label}
      {note ? <small>{note}</small> : null}
    </span>
    <span className="set">{children}</span>
  </div>
);

const Switch: React.FC<{ label: string; on: boolean; onChange: (on: boolean) => void }> = ({ label, on, onChange }) => (
  <label className="ss-probe-switch">
    <input type="checkbox" role="switch" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} />
    <i />
  </label>
);

function Choice<T extends string>({ label, value, list, onPick }: { label: string; value: T; list: Array<[T, string]>; onPick: (v: T) => void }) {
  return (
    <span className="ss-choice" role="radiogroup" aria-label={label}>
      {list.map(([id, name]) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} className={id === value ? 'on' : ''} onClick={() => onPick(id)}>
          {name}
        </button>
      ))}
    </span>
  );
}

const Speed: React.FC<{ label: string; value: number; onChange: (v: number) => void }> = ({ label, value, onChange }) => (
  <>
    <input type="range" aria-label={label} min={0.25} max={3} step={0.25} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    <output>{Math.round(value * 100)}%</output>
  </>
);

const Color: React.FC<{ label: string; value: string; own: string; onPick: (hex: string) => void }> = ({ label, value, own, onPick }) => (
  <>
    <button type="button" className="ss-secondary-btn" disabled={!value} title="Back to the color of the theme" onClick={() => onPick('')}>
      Reset
    </button>
    <input type="color" aria-label={label} title="Any color" value={value || own} onChange={(e) => onPick(e.target.value)} />
  </>
);

/** A color to type or to choose. */
const Hex: React.FC<{ label: string; value: string; onPick: (hex: string) => void }> = ({ label, value, onPick }) => {
  const [text, setText] = useState<string | null>(null);
  const type = (raw: string) => {
    setText(raw);
    const [, hex] = /^\s*#?([0-9a-f]{6}|[0-9a-f]{3})\s*$/i.exec(raw) ?? [];
    // Three digits may be the start of six; they count once the field is left.
    if (hex?.length === 6) onPick(`#${hex.toLowerCase()}`);
  };
  const leave = () => {
    const [, hex] = /^\s*#?([0-9a-f]{3})\s*$/i.exec(text ?? '') ?? [];
    if (hex) onPick(`#${[...hex.toLowerCase()].map((c) => c + c).join('')}`);
    setText(null);
  };
  return (
    <>
      <input type="text" className="ss-input hex" aria-label={`${label}, hex`} spellCheck={false} value={text ?? value} onChange={(e) => type(e.target.value)} onBlur={leave} onKeyDown={(e) => e.key === 'Enter' && leave()} />
      <input type="color" aria-label={label} title="Any color" value={value} onChange={(e) => onPick(e.target.value)} />
    </>
  );
};

/** Saves a file on this device. */
const keep = (name: string, what: object) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'solidshape', ...what }, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const read = async (file: File) => {
  const kept = JSON.parse(await file.text());
  if (kept?.app !== 'solidshape') throw new Error();
  return kept;
};
const ImportButton: React.FC<{ onFile: (file: File) => Promise<void> }> = ({ onFile }) => (
  <label className="ss-secondary-btn" tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.currentTarget.click()}>
    Import…
    <input
      type="file"
      accept=".json"
      hidden
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) void onFile(file);
        e.target.value = '';
      }}
    />
  </label>
);

/** A theme by its name and a few of its colors. */
const Theme: React.FC<{ theme: ThemePreset }> = ({ theme: { label, vars } }) => (
  <>
    <span className="name">{label}</span>
    <span className="palette" aria-hidden="true">
      {['--ss-bg-topbar', '--ss-bg-panel', '--ss-accent-solid', '--ss-accent', '--ss-part-default'].map((k) => (
        <i key={k} style={{ background: vars[k] }} />
      ))}
    </span>
  </>
);

/** The arrow keys go through the themes and show each one at once. */
const groupOf = (t?: ThemePreset) => t && (t.own ? 'Custom' : t.light ? 'Light' : 'Dark');
const ThemeList: React.FC<{ list: ThemePreset[]; value: string; onPick: (id: string) => void }> = ({ list: themes, value, onPick }) => {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const at = themes.findIndex((p) => p.id === value);
  useEffect(() => {
    if (open) list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [open, value]);

  const key = (e: React.KeyboardEvent) => {
    const last = themes.length - 1;
    const to = { ArrowDown: Math.min(at + 1, last), ArrowUp: Math.max(at - 1, 0), Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      if (to !== at) onPick(themes[to].id);
    } else if (open && e.key === 'Escape') {
      // Closes the list, not the window.
      e.stopPropagation();
      setOpen(false);
    } else if (/^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const next = [...themes.slice(at + 1), ...themes.slice(0, at + 1)].find((p) => p.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (next) onPick(next.id);
    }
  };
  return (
    <div className="ss-theme-list" onKeyDown={key} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button type="button" role="combobox" aria-label="Theme" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Theme theme={themes[at]} />
        <Icon name="chevronDown" size={14} />
      </button>
      {open ? (
        // Pressing the mouse here must not take the focus from the button.
        <div ref={list} role="listbox" aria-label="Theme" onMouseDown={(e) => e.preventDefault()}>
          {themes.map((p, i) => (
            <React.Fragment key={p.id}>
              {groupOf(p) !== groupOf(themes[i - 1]) ? <b>{groupOf(p)}</b> : null}
              <div
                role="option"
                aria-selected={p.id === value}
                className={p.id === value ? 'on' : ''}
                onClick={() => {
                  if (p.id !== value) onPick(p.id);
                  setOpen(false);
                }}
              >
                <Theme theme={p} />
              </div>
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
};
