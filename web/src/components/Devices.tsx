import React, { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { docId, hostDevices } from '../library';
import { hostsApi, size, useHosts } from '../host/host';
import { syncing } from '../host/syncing';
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
  onError: (e: unknown) => void;
}

type Found = Awaited<ReturnType<typeof hostDevices>>;
/** The names of the last time stand there from the start, so that the bar does not move when the answer comes. */
const STORE = 'solidshape.devices';
const lastFound = (): Found | null => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || 'null');
  } catch {
    return null;
  }
};

/** The computer that does the work and the one in front of the user, each a way to its settings. */
export const Devices: React.FC<DevicesProps> = ({ connected, engine = 'SolidCraft', open, onOpen, settingsKey, onSettings, onError }) => {
  const [found, setFound] = useState(lastFound);
  const [setup, setSetup] = useState<'performance' | 'hosts' | null>(null);
  const { me, host: named, linked } = useSession();
  const doc = docId();
  const pulse = usePulse(open, doc);
  const [list, act] = useHosts(onError, open);
  const own = useSettings().deviceName.trim();
  useEffect(() => {
    if (!connected) return;
    const take = (now: Found) => {
      setFound(now);
      localStorage.setItem(STORE, JSON.stringify(now));
    };
    hostDevices(doc).then(take, () => {});
  }, [connected, doc]);
  const here = found?.host ?? named ?? 'Host';
  const host = found?.at ?? here;
  const runs = list && (list.hosts.find((h) => h.name === host)?.id ?? '');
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
          {linked ? <Row label="Sync">{syncing(linked).short}</Row> : null}
          {doc && list?.hosts.length ? (
            <label className="ss-panel-row">
              <span className="grow">Open on</span>
              <select className="ss-input" value={runs ?? ''} onChange={(e) => act(hostsApi.open(doc, e.target.value || null))}>
                <option value="">{list.home}</option>
                {list.hosts.map((h) => (
                  <option key={h.id} value={h.id} disabled={!h.online}>
                    {h.name}
                    {h.online ? '' : ' (offline)'}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Row label="Engine">{connected ? engine : 'Reconnecting…'}</Row>
          <Row label="Latency">{pulse.ping == null ? '–' : `${Math.round(pulse.ping)} ms`}</Row>
          <Row label="CPU">{pulse.stats?.cpu == null ? '–' : `${pulse.stats.cpu}%`}</Row>
          <Row label="Memory">{pulse.stats ? `${size(pulse.stats.used)} of ${size(pulse.stats.total)}` : '–'}</Row>
          <div className="ss-panel-row">
            <button type="button" className="ss-secondary-btn" onClick={() => (onOpen(false), setSetup('performance'))}>
              {me?.role === 'member' ? 'Performance…' : 'Host settings…'}
            </button>
            <button type="button" className="ss-secondary-btn" onClick={() => (onOpen(false), setSetup('hosts'))}>
              Hosts…
            </button>
          </div>
        </Popover>
      ) : null}
      {setup ? (
        <Suspense fallback={null}>
          <HostSettings host={here} tab={setup === 'hosts' || me?.role === 'member' ? setup : undefined} onClose={() => setSetup(null)} />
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
