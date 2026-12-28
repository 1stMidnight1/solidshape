import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { THEME_PRESETS, type SavedThemeConfig } from '../themes';

export type DeviceMenu = 'host' | 'client' | null;

const ACCENT_SWATCHES = ['#68b873', '#92b372', '#3e94ff', '#35a7a0', '#b58be0', '#e08a4a', '#e05a6a'];
const NAME_KEY = 'solidshape.deviceName';

/** What the browser gives away about the device, for when nothing better is known. */
function guess(): string {
  const ua = navigator.userAgent;
  return (
    ([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android device'], [/CrOS/, 'Chromebook'], [/Mac/, 'Mac'], [/Windows/, 'Windows PC'], [/Linux/, 'Linux PC']] as Array<[RegExp, string]>).find(([re]) => re.test(ua))?.[1] ?? 'This device'
  );
}

/** What this device is called, for others to see. */
export async function deviceName(): Promise<string> {
  return localStorage.getItem(NAME_KEY) || (await api.devices().catch(() => null))?.client || guess();
}

interface DevicesProps {
  connected: boolean;
  engine: string;
  projectsDir: string;
  menu: DeviceMenu;
  onMenu: (m: DeviceMenu) => void;
  theme: SavedThemeConfig;
  onTheme: (cfg: SavedThemeConfig) => void;
  onKeys: () => void;
  onError: (m: string) => void;
}

/** The computer that does the work and the one in front of the user, each with its settings. */
export const Devices: React.FC<DevicesProps> = ({ connected, engine, projectsDir, menu, onMenu, theme, onTheme, onKeys, onError }) => {
  const [found, setFound] = useState<{ host: string; client: string | null; same: boolean } | null>(null);
  const [own, setOwn] = useState(() => localStorage.getItem(NAME_KEY) || '');
  useEffect(() => {
    if (connected) api.devices().then(setFound, () => {});
  }, [connected]);
  const host = found?.host ?? 'Host';
  const known = found?.client ?? guess();
  const toggle = (m: 'host' | 'client') => onMenu(menu === m ? null : m);
  return (
    <div className="ss-devices">
      <button type="button" className={`ss-device ${menu === 'host' ? 'open' : ''}`} title={connected ? `Host: ${host} runs SolidCraft` : `Host: ${host} is not answering. Reconnecting…`} onClick={() => toggle('host')}>
        <span className="badge">
          <Icon name="host" size={15} />
          <i className={connected ? '' : 'offline'} />
        </span>
        <span className="name">{host}</span>
        <Icon name="caret" size={9} />
      </button>
      <span className="to" aria-hidden="true">
        <Icon name="arrowRight" size={16} />
      </span>
      <button type="button" className={`ss-device ${menu === 'client' ? 'open' : ''}`} title={`Client: this window runs on ${own || known}`} onClick={() => toggle('client')}>
        <span className="badge">
          <Icon name="client" size={15} />
        </span>
        <span className="name">{own || known}</span>
        <Icon name="caret" size={9} />
      </button>

      {menu === 'host' ? (
        <Popover onClose={() => onMenu(null)}>
          <header>
            <b>{host}</b>
            <small>Host: opens the files and runs SolidCraft</small>
          </header>
          <Row label="Engine">{connected ? engine : 'Reconnecting…'}</Row>
          <Row label="Default folder">
            <span title={projectsDir}>{projectsDir}</span>
          </Row>
          <AutoSave onError={onError} />
          <p className="ss-panel-note">More host settings, such as remote access, will come here.</p>
        </Popover>
      ) : null}

      {menu === 'client' ? (
        <Popover onClose={() => onMenu(null)}>
          <header>
            <b>{own || known}</b>
            <small>Client: these settings stay on this device</small>
          </header>
          <label className="ss-panel-row">
            <span className="grow">Device name</span>
            <input
              className="ss-input"
              placeholder={known}
              value={own}
              maxLength={40}
              onChange={(e) => {
                setOwn(e.target.value);
                if (e.target.value.trim()) localStorage.setItem(NAME_KEY, e.target.value.trim());
                else localStorage.removeItem(NAME_KEY);
              }}
            />
          </label>
          <div className="ss-panel-row">
            <span className="grow">Keyboard shortcuts</span>
            <button
              type="button"
              className="ss-secondary-btn"
              onClick={() => {
                onMenu(null);
                onKeys();
              }}
            >
              Customize…
            </button>
          </div>
          <div className="ss-panel-head">Color scheme</div>
          {THEME_PRESETS.map((p) => (
            <button key={p.id} type="button" className={`ss-theme-card ${theme.presetId === p.id ? 'active' : ''}`} onClick={() => onTheme({ presetId: p.id })}>
              <span className="row">
                <b>{p.label}</b>
                <i style={{ background: p.vars['--ss-accent'] }} />
              </span>
              <small>{p.description}</small>
            </button>
          ))}
          <div className="ss-panel-head">Accent color</div>
          <div className="ss-swatches">
            {ACCENT_SWATCHES.map((hex) => (
              <button key={hex} type="button" title={hex} className={theme.customAccent === hex ? 'on' : ''} style={{ background: hex }} onClick={() => onTheme({ ...theme, customAccent: hex })} />
            ))}
            <input type="color" title="Any color" value={theme.customAccent || '#68b873'} onChange={(e) => onTheme({ ...theme, customAccent: e.target.value })} />
            <button type="button" className="ss-secondary-btn reset" onClick={() => onTheme({ presetId: theme.presetId })}>
              Reset
            </button>
          </div>
        </Popover>
      ) : null}
    </div>
  );
};

const Row: React.FC<React.PropsWithChildren<{ label: string }>> = ({ label, children }) => (
  <div className="ss-panel-row">
    <span className="grow">{label}</span>
    <span className="value">{children}</span>
  </div>
);

/** Saving by itself is a setting of the host: it holds for every window. */
const AutoSave: React.FC<{ onError: (m: string) => void }> = ({ onError }) => {
  const [on, setOn] = useState<boolean | null>(null);
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    api.prefs().then((p) => setOn(p.autoSave), fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <label className="ss-panel-row" title="Changes are always kept in the history. This also brings the document's own file up to date.">
      <span className="grow">Save files automatically</span>
      <input type="checkbox" checked={on ?? false} disabled={on == null} onChange={(e) => void api.setPrefs({ autoSave: e.target.checked }).then((p) => setOn(p.autoSave), fail)} />
    </label>
  );
};

/** A panel under the button that opened it. A click elsewhere or Escape closes it. */
const Popover: React.FC<React.PropsWithChildren<{ onClose: () => void }>> = ({ onClose, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const at = e.target as Element;
      if (!ref.current?.contains(at) && !at.closest?.('.ss-device')) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
  return (
    <div className="ss-device-menu" ref={ref} role="dialog">
      {children}
    </div>
  );
};
