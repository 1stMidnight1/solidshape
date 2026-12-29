import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { tipOf } from '../keys';
import { useSettings } from '../settings';

/** What the browser gives away about the device, for when nothing better is known. */
export function guess(): string {
  const ua = navigator.userAgent;
  return (
    ([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android device'], [/CrOS/, 'Chromebook'], [/Mac/, 'Mac'], [/Windows/, 'Windows PC'], [/Linux/, 'Linux PC']] as Array<[RegExp, string]>).find(([re]) => re.test(ua))?.[1] ?? 'This device'
  );
}

interface DevicesProps {
  connected: boolean;
  engine: string;
  projectsDir: string;
  /** The popup of the host is open. */
  open: boolean;
  onOpen: (open: boolean) => void;
  onSettings: () => void;
  onError: (m: string) => void;
}

/** The computer that does the work and the one in front of the user, each a way to its settings. */
export const Devices: React.FC<DevicesProps> = ({ connected, engine, projectsDir, open, onOpen, onSettings, onError }) => {
  const [found, setFound] = useState<{ host: string; client: string | null; same: boolean } | null>(null);
  const own = useSettings().deviceName.trim();
  useEffect(() => {
    if (connected) api.devices().then(setFound, () => {});
  }, [connected]);
  const host = found?.host ?? 'Host';
  const known = found?.client ?? guess();
  return (
    <div className="ss-devices">
      <button type="button" className={`ss-device ${open ? 'open' : ''}`} title={connected ? `Host: ${host} runs SolidCraft` : `Host: ${host} is not answering. Reconnecting…`} onClick={() => onOpen(!open)}>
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
      <button type="button" className="ss-device client" title={tipOf(`Settings of this device: ${own || known}`, 'settings')} onClick={onSettings}>
        <span className="badge">
          <Icon name="client" size={15} />
        </span>
        <span className="name">{own || known}</span>
        <Icon name="settings" size={14} />
      </button>

      {open ? (
        <Popover onClose={() => onOpen(false)}>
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
