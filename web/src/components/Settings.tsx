import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hostDevices } from '../library';
import { api } from '../api';
import { AccountSettings } from '../account/AccountSettings';
import '../account/account.css';
import { Icon } from '../icons';
import { comboOf, keysOf } from '../keys';
import { ownKeys, setOwnKeys } from '../ownkeys';
import { DEFAULTS, DEVICE, ownTheme, sane, setSettings, useSettings, type Settings as All } from '../settings';
import { builtIn, freeName, hardToRead, keptColors, savedId, themeOf, themesOf, type OwnTheme, type ThemeColors, type ThemePreset } from '../themes';
import type { BarId } from '../toolbars';
import { SCHEMES, gesturesOf } from '../viewer/navigation';
import { guess } from './Devices';
import { Line, Switch } from './Line';
import { useOnTop } from './onTop';
import { ShortcutList } from './ShortcutList';
import { ToolbarSettings } from './ToolbarSettings';

export type SettingsTab = 'account' | 'general' | 'appearance' | 'view' | 'mouse' | 'toolbars' | 'keys' | 'experimental';

/** The tabs, with the settings that "Restore defaults" puts back in each. */
const TABS: Array<{ id: SettingsTab; label: string; icon: string; holds: Array<keyof All> }> = [
  { id: 'account', label: 'Account', icon: 'person', holds: [] },
  { id: 'general', label: 'General', icon: 'settings', holds: ['deviceName', 'newUnits', 'patience'] },
  { id: 'appearance', label: 'Appearance', icon: 'appearance', holds: ['theme', 'draft'] },
  { id: 'view', label: '3D view', icon: 'cube', holds: ['perspective', 'visualStyle', 'hiddenEdges', 'tangentEdges', 'animate', 'quality'] },
  { id: 'mouse', label: 'Mouse and touchpad', icon: 'mouse', holds: ['mouse', 'scroll', 'reverseZoom', 'zoomSpeed', 'turnSpeed'] },
  { id: 'toolbars', label: 'Toolbars', icon: 'toolbar', holds: ['bars', 'layout'] },
  { id: 'keys', label: 'Keyboard shortcuts', icon: 'keyboard', holds: [] },
  { id: 'experimental', label: 'Experimental features', icon: 'flask', holds: ['experimental', 'fillPattern', 'advancedThreads', 'belt', 'autoLayout', 'spurGear', 'autoConstrain'] },
];

/** Where the window was left. */
let lastTab: SettingsTab = 'general';

interface SettingsProps {
  /** The tab to open with; the last one if none is asked for. */
  tab?: SettingsTab;
  /** The toolbar on screen. */
  bar: BarId;
  onError: (e: unknown) => void;
  onNotice: (text: string) => void;
  onClose: () => void;
}

/** What each user can set up for themselves. Everything holds at once, so there is nothing to confirm. */
export const Settings: React.FC<SettingsProps> = ({ tab: first, bar, onError, onNotice, onClose }) => {
  const s = useSettings();
  const [tab, setTab] = useState<SettingsTab>(first ?? lastTab);
  lastTab = tab;
  const box = useRef<HTMLDivElement>(null);
  useOnTop(box, onClose);
  useEffect(() => {
    box.current?.focus();
    // Colors that were not saved go back to those of the theme.
    return () => setSettings({ draft: null });
  }, []);
  const { label, holds } = TABS.find((t) => t.id === tab)!;
  const changed = holds.some((k) => JSON.stringify(s[k]) !== JSON.stringify(DEFAULTS[k]));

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

  return createPortal(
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
          ) : tab === 'account' ? (
            <div className="body">
              <AccountSettings onError={onError} onNotice={onNotice} />
            </div>
          ) : (
            <>
              <div className="body" key={tab}>
                {tab === 'general' ? <General s={s} onError={onError} onNotice={onNotice} /> : null}
                {tab === 'appearance' ? <Appearance s={s} onError={onError} onNotice={onNotice} /> : null}
                {tab === 'view' ? <View s={s} /> : null}
                {tab === 'mouse' ? <Mouse s={s} /> : null}
                {tab === 'toolbars' ? <ToolbarSettings s={s} first={bar} /> : null}
                {tab === 'experimental' ? <Experimental s={s} /> : null}
              </div>
              <footer>
                <span>{tab === 'mouse' ? 'Saved on this device' : tab === 'view' ? 'Saved to your account. Rendering quality is saved on this device.' : 'Saved to your account'}</span>
                <button type="button" className="ss-secondary-btn" disabled={!changed} onClick={() => setSettings(Object.fromEntries(holds.map((k) => [k, DEFAULTS[k]])))}>
                  Restore defaults
                </button>
              </footer>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

/* ---------------------------------------------------------------- tabs */

const General: React.FC<{ s: All } & Pick<SettingsProps, 'onError' | 'onNotice'>> = ({ s, onError, onNotice }) => {
  const [known, setKnown] = useState(guess);
  useEffect(() => {
    hostDevices().then((d) => d.client && setKnown(d.client), () => {});
  }, []);
  /** Everything but the name, which is of this device alone. */
  const save = () => {
    const { deviceName: _, draft: __, ...rest } = s;
    keep('solidshape-settings.json', { settings: rest, keys: ownKeys() });
  };
  const load = async (file: File) => {
    try {
      const kept = await read(file);
      if (!kept.settings) throw new Error();
      const next = sane(kept.settings);
      // Themes and toolbar layouts saved here stay, unless the file has one of the same name.
      const saved = [...s.saved.filter((t) => !next.saved.some((n) => n.name === t.name)), ...next.saved];
      const layouts = [...s.layouts.filter((l) => !next.layouts.some((n) => n.name === l.name)), ...next.layouts];
      setSettings({ ...next, saved, layouts, ...Object.fromEntries(DEVICE.filter((k) => !(k in kept.settings) || k === 'deviceName').map((k) => [k, s[k]])) });
      if (kept.keys && typeof kept.keys === 'object') setOwnKeys((await api.setPrefs({ keys: kept.keys })).keys);
      onNotice('Settings imported.');
    } catch {
      onError(new Error(`${file.name} isn't a solidshape settings file.`));
    }
  };
  return (
    <>
      <Line label="Device name" note="Shown at the top right of the window.">
        <input type="text" className="ss-input" aria-label="Device name" placeholder={known} value={s.deviceName} maxLength={40} onChange={(e) => setSettings({ deviceName: e.target.value })} onBlur={() => setSettings({ deviceName: s.deviceName.trim() })} />
      </Line>
      <Line label="Default units" note="Used for new documents. To change the units of the open document, use the document menu.">
        <Choice label="Default units" value={s.newUnits} list={[['mm', 'Millimeters'], ['in', 'Inches']]} onPick={(newUnits) => setSettings({ newUnits })} />
      </Line>
      <Line label="Long operation warning" note="How long to wait before asking whether to keep waiting or stop.">
        <Patience value={s.patience} onChange={(patience) => setSettings({ patience })} />
      </Line>
      <h3>Backup</h3>
      <Line label="Settings file" note="Save your settings and keyboard shortcuts to a file, or import them.">
        <button type="button" className="ss-secondary-btn" onClick={save}>
          Export…
        </button>
        <ImportButton onFile={load} />
      </Line>
    </>
  );
};

/** Every theme can be changed. The changes last until they are saved as a theme of the user's own or the window closes. */
const Appearance: React.FC<{ s: All } & Pick<SettingsProps, 'onError' | 'onNotice'>> = ({ s, onError, onNotice }) => {
  const shown = themeOf(s);
  const { id } = shown;
  const mine = s.saved.find((t) => savedId(t.name) === id);
  const kept = keptColors(s, id);
  const colors = s.draft ?? kept;
  const theme: OwnTheme = { name: mine?.name ?? (s.draft ? freeName(shown.label, s.saved) : shown.label), colors, base: mine ? mine.base : id };
  const edit = (next: ThemeColors) => setSettings({ draft: PARTS.every(([k]) => next[k] === kept[k]) ? null : next });

  const load = async (file: File) => {
    try {
      const got = ownTheme((await read(file)).theme);
      if (!got) throw new Error();
      const name = freeName(got.name || 'Imported theme', s.saved);
      setSettings({ saved: [...s.saved, { ...got, name }], theme: savedId(name) });
      onNotice(`Theme ${name} imported.`);
    } catch {
      onError(new Error(`${file.name} isn't a solidshape theme file.`));
    }
  };
  return (
    <>
      <Line label="Theme" note={s.draft ? 'Unsaved changes are discarded when you close this window or switch themes.' : undefined}>
        <ThemeList list={themesOf(s)} shown={shown} changed={Boolean(s.draft)} onPick={(theme) => setSettings({ theme })} />
      </Line>
      <SaveTheme key={id} s={s} theme={theme} mine={Boolean(mine)} />
      <Line label="Theme file" note="Export this theme or import one from a file.">
        <button type="button" className="ss-secondary-btn" onClick={() => keep(`${theme.name.replace('*', '').replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-theme.json`, { theme })}>
          Export…
        </button>
        <ImportButton onFile={load} />
      </Line>
      <h3>Colors</h3>
      {hardToRead(colors) ? <p className="lead warn">Low contrast: text may be hard to read on the bars or panels.</p> : null}
      {PARTS.map(([k, label, note]) => (
        <Line key={k} label={label} note={note}>
          {colors[k] !== kept[k] ? (
            <button type="button" className="ss-secondary-btn" title="Reset to theme color" onClick={() => edit({ ...colors, [k]: kept[k] })}>
              Reset
            </button>
          ) : null}
          <Hex label={label} value={colors[k]} onPick={(hex) => edit({ ...colors, [k]: hex })} />
        </Line>
      ))}
    </>
  );
};

const PARTS: Array<[keyof ThemeColors, string, string]> = [
  ['bars', 'Bars', 'Top bar, tab bar and left sidebar.'],
  ['panel', 'Panels', 'Feature list, dialogs and menus.'],
  ['text', 'Text', 'Light text creates a dark theme; dark text creates a light theme.'],
  ['accent', 'Accent', 'Icon highlights, focus outlines and the active tab.'],
  ['fill', 'Buttons and selected rows', 'Adjusted automatically if text on it would be hard to read.'],
  ['view', '3D view background', ''],
  ['part', 'Uncolored parts', 'Parts without a color of their own. New parts get a random one.'],
];
/** Built-in themes are never replaced: saving always makes or changes one of the user's own. */
const SaveTheme: React.FC<{ s: All; theme: OwnTheme; mine: boolean }> = ({ s, theme, mine }) => {
  const [text, setText] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const name = (text ?? theme.name).trim();
  const taken = builtIn(name);
  const other = name !== theme.name && s.saved.some((t) => t.name === name);
  const idle = !name || taken || (mine && name === theme.name && !s.draft);
  const save = () => {
    if (idle) return;
    const next = { ...theme, name };
    setSettings({ saved: s.saved.some((t) => t.name === name) ? s.saved.map((t) => (t.name === name ? next : t)) : [...s.saved, next], theme: savedId(name) });
  };
  const note = taken ? (text === null ? 'Change a color to create a custom theme.' : 'This name is used by a built-in theme.') : other ? 'Replaces your existing theme with this name.' : mine ? 'Enter a new name to save a copy.' : 'Saves to Custom Themes.';
  return (
    <Line label="Name" note={note}>
      <input type="text" className="ss-input" aria-label="Theme name" placeholder="My theme" maxLength={40} value={text ?? theme.name} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <button type="button" className="ss-secondary-btn" disabled={idle} onClick={save}>
        {other && !taken ? 'Replace' : 'Save'}
      </button>
      {s.draft ? (
        <button type="button" className="ss-secondary-btn" title="Discard changes" onClick={() => setSettings({ draft: null })}>
          Discard
        </button>
      ) : null}
      {mine ? (
        <button
          type="button"
          className="ss-secondary-btn"
          onBlur={() => setSure(false)}
          onClick={() => (sure ? setSettings({ saved: s.saved.filter((t) => t.name !== theme.name), theme: theme.base ?? DEFAULTS.theme }) : setSure(true))}
        >
          {sure ? 'Confirm delete' : 'Delete'}
        </button>
      ) : null}
    </Line>
  );
};

const View: React.FC<{ s: All }> = ({ s }) => (
  <>
    <p className="lead">Projection, display and edge settings are defaults. Changes made in the view cube menu last until you reload.</p>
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
    <Line label="Hidden edges" note="Show edges behind other faces as faint lines.">
      <Choice label="Hidden edges" value={s.hiddenEdges ? 'on' : 'off'} list={[['off', 'Removed'], ['on', 'Visible']]} onPick={(v) => setSettings({ hiddenEdges: v === 'on' })} />
    </Line>
    <Line label="Tangent edges" note="Edges where faces meet smoothly, such as fillets. Phantom shows them dashed.">
      <Choice label="Tangent edges" value={s.tangentEdges} list={[['visible', 'Visible'], ['phantom', 'Phantom'], ['removed', 'Removed']]} onPick={(tangentEdges) => setSettings({ tangentEdges })} />
    </Line>
    <Line label="Animate view changes" note="Move smoothly between views.">
      <Switch label="Animate view changes" on={s.animate} onChange={(animate) => setSettings({ animate })} />
    </Line>
    <Line label="Sharpness" note="Lower settings improve performance on high-resolution displays.">
      <Choice label="Sharpness" value={s.quality} list={[['sharp', 'Full'], ['balanced', 'Balanced'], ['fast', 'Fast']]} onPick={(quality) => setSettings({ quality })} />
    </Line>
  </>
);

const Mouse: React.FC<{ s: All }> = ({ s }) => (
  <>
    <Line label="Mouse buttons" note="Match the mouse controls of another CAD program.">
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
    <Line label="Scrolling" note="For touchpads, choose Pan: scroll with two fingers to pan, pinch to zoom.">
      <Choice label="Scrolling" value={s.scroll} list={[['zoom', 'Zoom'], ['pan', 'Pan']]} onPick={(scroll) => setSettings({ scroll })} />
    </Line>
    <Line label="Reverse zoom direction" note="Scroll down to zoom in.">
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

const Experimental: React.FC<{ s: All }> = ({ s }) => (
  <>
    <Line label="Use experimental features" note="Early features that may change or be removed.">
      <Tick label="Use experimental features" on={s.experimental} onChange={(experimental) => setSettings({ experimental })} />
    </Line>
    {s.experimental ? (
      <>
        <h3>Features</h3>
        <Line label="Fill Pattern" note="Fills a face or sketch region with copies. In the pattern menu.">
          <Tick label="Fill Pattern" on={s.fillPattern} onChange={(fillPattern) => setSettings({ fillPattern })} />
        </Line>
        <Line label="Advanced Threads" note="More standards, custom profiles, multiple starts and clearance. In the thread menu.">
          <Tick label="Advanced Threads" on={s.advancedThreads} onChange={(advancedThreads) => setSettings({ advancedThreads })} />
        </Line>
        <Line label="Belt" note="A flat belt around two or more pulleys, with its length. In the sweep menu.">
          <Tick label="Belt" on={s.belt} onChange={(belt) => setSettings({ belt })} />
        </Line>
        <Line label="Auto Layout" note="Lays copies of flat parts onto sheets for cutting. In the transform menu.">
          <Tick label="Auto Layout" on={s.autoLayout} onChange={(autoLayout) => setSettings({ autoLayout })} />
        </Line>
        <Line label="Spur Gear" note="Involute gears with bore, keyway, chamfer and helical teeth. In the thread menu.">
          <Tick label="Spur Gear" on={s.spurGear} onChange={(spurGear) => setSettings({ spurGear })} />
        </Line>
        <Line label="Auto Constrain" note="Adds the constraints and dimensions a sketch still needs. In the constraint menu.">
          <Tick label="Auto Constrain" on={s.autoConstrain} onChange={(autoConstrain) => setSettings({ autoConstrain })} />
        </Line>
      </>
    ) : null}
  </>
);

/* ---------------------------------------------------------------- parts of the tabs */

const Tick: React.FC<{ label: string; on: boolean; onChange: (on: boolean) => void }> = ({ label, on, onChange }) => <input type="checkbox" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} />;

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

/** A number of seconds or minutes, or never. */
const Patience: React.FC<{ value: number; onChange: (seconds: number) => void }> = ({ value, onChange }) => {
  const [text, setText] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(value >= 60 && value % 30 === 0);
  const each = minutes ? 60 : 1;
  const take = () => {
    const n = Math.round(Number((text ?? '').replace(',', '.')) * each);
    if (text?.trim() && n > 0) onChange(Math.max(5, Math.min(3600, n)));
    setText(null);
  };
  return (
    <>
      {value ? (
        <input
          type="text"
          inputMode="decimal"
          className="ss-input short"
          aria-label="Time before the warning"
          value={text ?? String(Math.round((value / each) * 100) / 100)}
          onChange={(e) => setText(e.target.value)}
          onBlur={take}
          onKeyDown={(e) => e.key === 'Enter' && take()}
        />
      ) : null}
      <select
        className="ss-input"
        aria-label="Unit of the time before the warning"
        value={!value ? 'never' : minutes ? 'min' : 's'}
        onChange={(e) => {
          const to = e.target.value;
          setText(null);
          if (to === 'never') return onChange(0);
          setMinutes(to === 'min');
          if (!value) onChange(DEFAULTS.patience);
        }}
      >
        <option value="s">seconds</option>
        <option value="min">minutes</option>
        <option value="never">Never</option>
      </select>
    </>
  );
};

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
const groupOf = (t?: ThemePreset) => t && (t.custom ? 'Custom Themes' : t.light ? 'Light' : 'Dark');
const ThemeList: React.FC<{ list: ThemePreset[]; shown: ThemePreset; changed: boolean; onPick: (id: string) => void }> = ({ list: themes, shown, changed, onPick }) => {
  const value = shown.id;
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
      <button type="button" role="combobox" aria-label="Theme" aria-haspopup="listbox" aria-expanded={open} onClick={(e) => (e.currentTarget.focus(), setOpen(!open))}>
        <Theme theme={shown} />
        <Icon name="chevronDown" size={14} />
      </button>
      {open ? (
        // Pressing the mouse here must not take the focus from the button. On a Mac a click does not give it either.
        <div ref={list} role="listbox" aria-label="Theme" onMouseDown={(e) => e.preventDefault()}>
          {themes.map((p, i) => (
            <React.Fragment key={p.id}>
              {groupOf(p) !== groupOf(themes[i - 1]) ? <b>{groupOf(p)}</b> : null}
              <div
                role="option"
                aria-selected={p.id === value}
                className={p.id === value ? 'on' : ''}
                onClick={() => {
                  // Choosing the theme that was changed takes the changes back.
                  if (p.id !== value || changed) onPick(p.id);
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
