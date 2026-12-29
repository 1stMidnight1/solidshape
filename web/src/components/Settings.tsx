import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { comboOf, keysOf, ownKeys, setOwnKeys } from '../keys';
import { DEFAULTS, sane, setSettings, useSettings, type Settings as All } from '../settings';
import { THEME_PRESETS, type ThemePreset } from '../themes';
import { SCHEMES, gesturesOf } from '../viewer/navigation';
import { guess } from './Devices';
import { ShortcutList } from './ShortcutList';

export type SettingsTab = 'general' | 'appearance' | 'view' | 'mouse' | 'sketch' | 'keys';

/** The tabs, with the settings that "Restore defaults" puts back in each. */
const TABS: Array<{ id: SettingsTab; label: string; icon: string; holds: Array<keyof All> }> = [
  { id: 'general', label: 'General', icon: 'settings', holds: ['deviceName', 'newUnits'] },
  { id: 'appearance', label: 'Appearance', icon: 'appearance', holds: ['theme', 'accent', 'viewColor', 'partColor'] },
  { id: 'view', label: '3D view', icon: 'cube', holds: ['perspective', 'visualStyle', 'animate', 'quality'] },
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
                {tab === 'appearance' ? <Appearance s={s} /> : null}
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
    const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'solidshape', settings: rest, keys: ownKeys() }, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'solidshape-settings.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const load = async (file?: File) => {
    if (!file) return;
    try {
      const kept = JSON.parse(await file.text().then((t) => t || '{}'));
      if (kept?.app !== 'solidshape') throw new Error();
      setSettings({ ...sane(kept.settings), deviceName: s.deviceName });
      if (kept.keys && typeof kept.keys === 'object') setOwnKeys((await api.setPrefs({ keys: kept.keys })).keys);
      onNotice('Settings imported.');
    } catch {
      onError(new Error(`${file.name} is not a file with solidshape settings.`));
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
        <label className="ss-secondary-btn" tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.currentTarget.click()}>
          Import…
          <input
            type="file"
            accept=".json"
            hidden
            onChange={(e) => {
              void load(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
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

const Appearance: React.FC<{ s: All }> = ({ s }) => {
  const { vars } = THEME_PRESETS.find((p) => p.id === s.theme)!;
  return (
    <>
      <Line label="Theme" note="Brings its own colors for everything below.">
        <ThemeList value={s.theme} onPick={(theme) => setSettings({ theme, accent: '', viewColor: '', partColor: '' })} />
      </Line>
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
  );
};

const View: React.FC<{ s: All }> = ({ s }) => (
  <>
    <p className="lead">The first two are what a window opens with. The menu under the view cube changes them until the page is loaded again.</p>
    <Line label="Projection">
      <Choice label="Projection" value={s.perspective ? 'perspective' : 'flat'} list={[['flat', 'Orthographic'], ['perspective', 'Perspective']]} onPick={(v) => setSettings({ perspective: v === 'perspective' })} />
    </Line>
    <Line label="Display">
      <Choice label="Display" value={s.visualStyle} list={[['shadedEdges', 'Shaded'], ['shaded', 'Without edges'], ['wireframe', 'Wireframe']]} onPick={(visualStyle) => setSettings({ visualStyle })} />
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
    <Line label="Turn to the sketch plane" note="Looks straight at the plane whenever a sketch opens.">
      <Switch label="Turn to the sketch plane" on={s.faceSketch} onChange={(faceSketch) => setSettings({ faceSketch })} />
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

/** A theme by its name and a few of its colors. */
const Theme: React.FC<{ theme: ThemePreset }> = ({ theme: { label, vars } }) => (
  <>
    <span>{label}</span>
    <span className="palette" aria-hidden="true">
      {['--ss-bg-topbar', '--ss-bg-panel', '--ss-accent-solid', '--ss-accent', '--ss-part-default'].map((k) => (
        <i key={k} style={{ background: vars[k] }} />
      ))}
    </span>
  </>
);

/** The arrow keys go through the themes and show each one at once. */
const ThemeList: React.FC<{ value: string; onPick: (id: string) => void }> = ({ value, onPick }) => {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const at = THEME_PRESETS.findIndex((p) => p.id === value);
  useEffect(() => {
    if (open) list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [open, value]);

  const key = (e: React.KeyboardEvent) => {
    const last = THEME_PRESETS.length - 1;
    const to = { ArrowDown: Math.min(at + 1, last), ArrowUp: Math.max(at - 1, 0), Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      if (to !== at) onPick(THEME_PRESETS[to].id);
    } else if (open && e.key === 'Escape') {
      // Closes the list, not the window.
      e.stopPropagation();
      setOpen(false);
    } else if (/^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const next = [...THEME_PRESETS.slice(at + 1), ...THEME_PRESETS.slice(0, at + 1)].find((p) => p.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (next) onPick(next.id);
    }
  };
  return (
    <div className="ss-theme-list" onKeyDown={key} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button type="button" role="combobox" aria-label="Theme" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Theme theme={THEME_PRESETS[at]} />
        <Icon name="chevronDown" size={14} />
      </button>
      {open ? (
        // Pressing the mouse here must not take the focus from the button.
        <div ref={list} role="listbox" aria-label="Theme" onMouseDown={(e) => e.preventDefault()}>
          {THEME_PRESETS.map((p, i) => (
            <React.Fragment key={p.id}>
              {!i || p.light !== THEME_PRESETS[i - 1].light ? <b>{p.light ? 'Light' : 'Dark'}</b> : null}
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
