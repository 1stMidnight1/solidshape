import React, { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hostDevices } from '../library';
import { size } from '../host/host';
import { usePulse } from '../host/usePulse';
import { Icon } from '../icons';
import { useSession } from '../session';
import { useSettings } from '../settings';

const HostSettings = lazy(() => import('../host/HostSettings').then((m) => ({ default: m.HostSettings })));

/** What the browser gives away about the device, for when nothing better is known. */
export function guess(): string {
  const ua = navigator.userAgent;
  return (
    ([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android device'], [/CrOS/, 'Chromebook'], [/Mac/, 'Mac'], [/Windows/, 'Windows PC'], [/Linux/, 'Linux PC']] as Array<[RegExp, string]>).find(([re]) => re.test(ua))?.[1] ?? 'This device'
  );
}

interface DevicesProps {
  connected: boolean;
  engine?: string;
  /** The popup of the host is open. */
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The key that opens the settings, where there is one. */
  settingsKey?: string;
  onSettings: () => void;
}

/** The computer that does the work and the one in front of the user, each a way to its settings. */
export const Devices: React.FC<DevicesProps> = ({ connected, engine = 'SolidCraft', open, onOpen, settingsKey, onSettings }) => {
  const [found, setFound] = useState<{ host: string; client: string | null; same: boolean } | null>(null);
  const [setup, setSetup] = useState(false);
  const { me, host: named } = useSession();
  const pulse = usePulse(open);
  const own = useSettings().deviceName.trim();
  useEffect(() => {
    if (connected) hostDevices().then(setFound, () => {});
  }, [connected]);
  const host = found?.host ?? named ?? 'Host';
  const known = found?.client ?? guess();
  return (
    <div className="ss-devices">
      <button type="button" className={`ss-device ${open ? 'open' : ''}`} title={connected ? `Host: ${host} runs SolidCraft` : `Host: ${host} is not answering. Reconnecting…`} onClick={() => onOpen(!open)}>
        <span className="badge">
          <Icon name="host" size={15} />
          <i className={connected ? '' : 'offline'} />
        </span>
        <span className="name">{host}</span>
      </button>
      <span className="to" aria-hidden="true">
        <Icon name="arrowRight" size={16} />
      </span>
      <button type="button" className="ss-device client" title={`Settings of this device: ${own || known}${settingsKey ? ` (${settingsKey})` : ''}`} onClick={onSettings}>
        <span className="badge">
          <Icon name="client" size={15} />
        </span>
        <span className="name">{own || known}</span>
      </button>

      {open ? (
        <Popover onClose={() => onOpen(false)}>
          <header>
            <b>{host}</b>
            <small>Host: opens the files and runs SolidCraft</small>
          </header>
          <Row label="Engine">{connected ? engine : 'Reconnecting…'}</Row>
          <Row label="Latency">{pulse.ping == null ? '–' : `${Math.round(pulse.ping)} ms`}</Row>
          <Row label="CPU">{pulse.stats?.cpu == null ? '–' : `${pulse.stats.cpu}%`}</Row>
          <Row label="Memory">{pulse.stats ? `${size(pulse.stats.used)} of ${size(pulse.stats.total)}` : '–'}</Row>
          <div className="ss-panel-row">
            <button type="button" className="ss-secondary-btn" onClick={() => (onOpen(false), setSetup(true))}>
              {me?.role === 'member' ? 'Performance…' : 'Host settings…'}
            </button>
          </div>
        </Popover>
      ) : null}
      {setup ? (
        <Suspense fallback={null}>
          <HostSettings host={host} onClose={() => setSetup(false)} />
        </Suspense>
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
