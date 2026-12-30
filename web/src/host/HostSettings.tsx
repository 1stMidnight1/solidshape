import qrcode from 'qrcode-generator';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../account/account.css';
import { Avatar } from '../account/Avatar';
import { LinkBox } from '../account/LinkBox';
import { ago, when } from '../account/when';
import { Line, Switch } from '../components/Line';
import { useOnTop } from '../components/onTop';
import { Icon } from '../icons';
import { onHost } from '../library';
import { useSession } from '../session';
import { FolderPicker } from './FolderPicker';
import './host.css';
import { HostList } from './Hosts';
import { Sure } from './Sure';
import { hostApi, size, span, type Host, type HostChange } from './host';
import { usePulse } from './usePulse';
import { Users } from './Users';

export type HostTab = 'general' | 'storage' | 'remote' | 'hosts' | 'users' | 'performance' | 'backups' | 'activity';
const TABS: Array<{ id: HostTab; label: string; icon: string }> = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'storage', label: 'Storage', icon: 'folder' },
  { id: 'remote', label: 'Remote access', icon: 'client' },
  { id: 'hosts', label: 'Hosts', icon: 'host' },
  { id: 'users', label: 'Users', icon: 'people' },
  { id: 'performance', label: 'Performance', icon: 'gauge' },
  { id: 'backups', label: 'Backups', icon: 'backup' },
  { id: 'activity', label: 'Activity', icon: 'history' },
];
let lastTab: HostTab = 'general';

interface PartProps {
  host: Host;
  /** Sends a change and shows what the host makes of it. */
  set: (what: HostChange) => void;
  /** The same for anything else that answers with the state of the host. */
  act: (job: Promise<Host>) => void;
  onError: (e: unknown) => void;
}

/** What the owner and the admins set up for everybody. Members see how the host is doing. */
export const HostSettings: React.FC<{ host: string; tab?: HostTab; onClose: () => void }> = ({ host: name, tab: first, onClose }) => {
  const { me, linked } = useSession();
  const member = me?.role === 'member';
  // Accounts are managed where they are kept.
  const tabs = TABS.filter((t) => (member ? t.id === 'hosts' || t.id === 'performance' : t.id !== 'users' || !linked));
  const [picked, setTab] = useState<HostTab>(first ?? (member ? 'performance' : lastTab));
  const tab = tabs.some((t) => t.id === picked) ? picked : 'performance';
  const [error, setError] = useState('');
  const [host, setHost] = useState<Host | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useOnTop(box, onClose);
  if (!member) lastTab = tab;
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  const act = useCallback((job: Promise<Host>) => void job.then((h) => (setHost(h), setError('')), fail), [fail]);
  useEffect(() => {
    box.current?.focus();
    if (member) return;
    act(hostApi.state());
    // Who is connected and what a backup is doing changes by itself.
    const t = window.setInterval(() => void hostApi.state().then(setHost, () => {}), 5000);
    return () => window.clearInterval(t);
  }, [act, member]);
  useEffect(() => setError(''), [tab]);
  const part = host && { host, act, onError: fail, set: (what: HostChange) => act(hostApi.set(what)) };
  return createPortal(
    <div className="ss-modal-backdrop settings" onMouseDown={onClose}>
      <div
        ref={box}
        className="ss-settings"
        role="dialog"
        aria-label="Host settings"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
        }}
      >
        <nav role="tablist" aria-orientation="vertical">
          <b>{name}</b>
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} size={17} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <div className="pane">
          <header>
            <h2>{TABS.find((t) => t.id === tab)!.label}</h2>
            <button type="button" className="ss-icon-btn" title="Close" onClick={onClose}>
              <Icon name="x" size={18} />
            </button>
          </header>
          <div className="body" key={tab}>
            {error ? (
              <p className="lead warn" role="alert">
                {error}
              </p>
            ) : null}
            {tab === 'hosts' ? <HostList onError={fail} /> : null}
            {tab === 'users' ? <Users onError={fail} /> : null}
            {tab === 'performance' ? <Performance /> : null}
            {tab === 'activity' ? <Activity onError={fail} /> : null}
            {part && tab === 'general' ? <General {...part} name={name} /> : null}
            {part && tab === 'storage' ? <Storage {...part} /> : null}
            {part && tab === 'remote' ? <Remote {...part} /> : null}
            {part && tab === 'backups' ? <Backups {...part} /> : null}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

const docs = (n: number) => (n === 1 ? '1 document' : `${n} documents`);

/** A number that counts once it was typed in full. */
const Amount: React.FC<{ label: string; value: number; min: number; max: number; unit?: string; onPick: (n: number) => void }> = ({ label, value, min, max, unit, onPick }) => {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const keep = () => {
    const n = Math.round(Number(text));
    if (!text.trim() || !(n >= min && n <= max)) return setText(String(value));
    if (n !== value) onPick(n);
  };
  return (
    <>
      <input type="number" className="ss-input number" aria-label={label} min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={keep} onKeyDown={(e) => e.key === 'Enter' && keep()} />
      {unit ? <span className="unit">{unit}</span> : null}
    </>
  );
};

const WAITS: Array<[number, string]> = [
  [10, 'Sleep after 10 min idle'],
  [30, 'Sleep after 30 min idle'],
  [60, 'Sleep after 1 hr idle'],
  [120, 'Sleep after 2 hr idle'],
  [240, 'Sleep after 4 hr idle'],
  [0, 'Never sleep'],
];
const General: React.FC<PartProps & { name: string }> = ({ host, set, onError, name }) => {
  const [gone, setGone] = useState('');
  // Told at once as well, when the host is there already.
  const back = useRef(false);
  useEffect(() => onHost((m) => (m.type === 'offline' ? (back.current = true) : m.type === 'online' && back.current && setGone(''))), []);
  const { minutes } = host.awake;
  const waits = WAITS.some(([m]) => m === minutes) ? WAITS : [...WAITS, [minutes, `Sleep after ${minutes} min idle`] as [number, string]];
  const others = host.connected.length - 1;
  if (gone) return <p className="lead">{gone}</p>;
  return (
    <>
      {host.autostart === null ? null : (
        <Line label="Start automatically" note={`Starts SolidShape in the background when you sign in to ${name}.${host.app ? ' It keeps running when you close the window.' : ''}`}>
          <Switch label="Start automatically" on={host.autostart} onChange={(autostart) => set({ autostart })} />
        </Line>
      )}
      <Line label="Keep computer awake" note="Prevents sleep while documents are open. The display can still turn off.">
        {host.awake.on ? (
          <select className="ss-input" aria-label="When to allow sleep" value={minutes} onChange={(e) => set({ awake: { minutes: Number(e.target.value) } })}>
            {waits.map(([m, text]) => (
              <option key={m} value={m}>
                {text}
              </option>
            ))}
          </select>
        ) : null}
        <Switch label="Keep computer awake" on={host.awake.on} onChange={(on) => set({ awake: { on } })} />
      </Line>
      <Line label="Restart SolidShape" note={`Saves and closes all documents, then reopens them.${others > 0 ? ` ${others} other ${others === 1 ? 'device is' : 'devices are'} connected.` : ''}`}>
        <Sure label="Restart" sure="Confirm restart" onDone={() => void hostApi.restart().then(() => setGone('Restarting. This page reconnects automatically.'), onError)} />
      </Line>
      {host.atHost ? (
        <Line label="Stop SolidShape" note={`To use it again, start SolidShape on ${name}.`}>
          <Sure label="Stop" sure="Confirm stop" onDone={() => void hostApi.stop().then(() => setGone('SolidShape has been stopped.'), onError)} />
        </Line>
      ) : null}
      <h3>About</h3>
      <Line label="SolidShape">{host.version}</Line>
      <Line label="SolidCraft engine">{host.engine}</Line>
    </>
  );
};

const Storage: React.FC<PartProps> = ({ host, set }) => {
  const [pick, setPick] = useState<'folder' | 'addfolder' | null>(null);
  return (
    <>
      <Line label="Documents folder" note={host.folder}>
        <button type="button" className="ss-secondary-btn" onClick={() => setPick('folder')}>
          Change…
        </button>
      </Line>
      <p className="lead">New documents are saved here. Changing the folder doesn't move existing documents.</p>
      <h3>Folders</h3>
      {host.folders.map((f) => (
        <Line key={f.path} label={f.path} note={f.missing ? 'This folder can’t be found.' : docs(f.docs)}>
          {f.fixed ? null : <Sure label="Remove" sure="Confirm remove" onDone={() => set({ dropfolder: f.path })} />}
        </Line>
      ))}
      <Line label="Add a folder" note="Documents in these folders, including subfolders, appear in SolidShape. Removing a folder doesn't delete its files.">
        <button type="button" className="ss-secondary-btn" onClick={() => setPick('addfolder')}>
          Add…
        </button>
      </Line>
      <h3>Open documents</h3>
      <Line label="Maximum open documents" note="Each open document uses about 0.5 GB of memory.">
        <Amount label="Maximum open documents" value={host.limit} min={1} max={32} onPick={(limit) => set({ limit })} />
      </Line>
      <Line label="Close unused documents after">
        <Amount label="Close unused documents after" value={host.idle} min={1} max={1440} unit="min" onPick={(idle) => set({ idle })} />
      </Line>
      <Line label="App data" note={host.data} />
      {pick ? <FolderPicker title={pick === 'folder' ? 'Choose documents folder' : 'Add folder'} start={pick === 'folder' ? host.folder : null} onPick={(path) => set(pick === 'folder' ? { folder: path } : { addfolder: path })} onClose={() => setPick(null)} /> : null}
    </>
  );
};

const Remote: React.FC<PartProps> = ({ host, act }) => {
  const { state, address } = host.remote;
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  const code = useMemo(() => {
    if (!address) return null;
    const qr = qrcode(0, 'M');
    qr.addData(address);
    qr.make();
    const n = qr.getModuleCount();
    let path = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    return { n, path };
  }, [address]);
  return (
    <>
      <Line label="Tailscale" note={state === 'missing' ? 'Tailscale isn’t installed on this computer.' : state === 'stopped' ? 'Tailscale is turned off or signed out on this computer.' : address ? 'Devices with access to this computer in Tailscale can open SolidShape.' : 'SolidShape can only be opened on this computer.'}>
        {state === 'missing' ? (
          <a className="ss-secondary-btn" href="https://tailscale.com/download" target="_blank" rel="noreferrer">
            Get Tailscale
          </a>
        ) : state === 'running' ? (
          address && !local ? (
            <Sure label="Turn off" sure="Confirm: this disconnects you" onDone={() => act(hostApi.remote(false))} />
          ) : (
            <Switch label="Remote access" on={Boolean(address)} onChange={(on) => act(hostApi.remote(on))} />
          )
        ) : null}
      </Line>
      {address ? (
        <>
          <LinkBox link={address} note="Open this address on any device signed in to Tailscale." />
          {code ? (
            <svg className="ss-qr" role="img" aria-label="QR code of the address" viewBox={`-2 -2 ${code.n + 4} ${code.n + 4}`} shapeRendering="crispEdges">
              <rect x={-2} y={-2} width={code.n + 4} height={code.n + 4} fill="#fff" />
              <path d={code.path} fill="#000" />
            </svg>
          ) : null}
        </>
      ) : null}
      <h3>Connected now</h3>
      <div className="ss-people">
        {host.connected.map((c, i) => (
          <div key={i} className="person">
            <Avatar of={c.person} size={30} />
            <div className="who">
              <span>{c.person.display}</span>
              <small>{c.device}</small>
            </div>
          </div>
        ))}
      </div>
    </>
  );
};

const Performance: React.FC = () => {
  const { stats: s, ping } = usePulse();
  if (!s) return <p className="lead">Measuring…</p>;
  const bar = (part: number) => <progress max={1} value={Math.min(1, part)} />;
  return (
    <>
      <Line label="Latency" note="Between this device and the host.">
        {ping == null ? '–' : `${Math.round(ping)} ms`}
      </Line>
      <Line label="CPU" note={`${s.processor}, ${s.cores} threads`}>
        {s.cpu == null ? '–' : bar(s.cpu / 100)}
        <output>{s.cpu == null ? '' : `${s.cpu}%`}</output>
      </Line>
      <Line label="Memory" note={`SolidShape uses ${size(s.own)}`}>
        {bar(s.used / s.total)}
        <output>
          {size(s.used)} / {size(s.total)}
        </output>
      </Line>
      <Line label="Running since">{new Date(s.since).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Line>
      <h3>
        Open documents ({s.documents.length} of {s.limit})
      </h3>
      {s.documents.length ? (
        <table className="ss-stats">
          <thead>
            <tr>
              <th>Document</th>
              <th>Windows</th>
              <th>Memory</th>
              <th title="Time the last change took on the host">Last change</th>
              <th title="Average of the last 20 changes">Average</th>
            </tr>
          </thead>
          <tbody>
            {s.documents.map((d, i) => (
              <tr key={i}>
                <td>{d.name ?? <i>Another user's document</i>}</td>
                <td>{d.windows}</td>
                <td>{size(d.memory)}</td>
                <td>{span(d.last)}</td>
                <td>{span(d.average)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="lead">No documents are open.</p>
      )}
    </>
  );
};

const Backups: React.FC<PartProps> = ({ host, set, act }) => {
  const { folder, keep, list, busy, error } = host.backup;
  const [pick, setPick] = useState(false);
  const [now, setNow] = useState(false);
  return (
    <>
      <Line label="Backup folder" note={folder ?? 'Backups are off. Choose a folder to turn them on.'}>
        <button type="button" className="ss-secondary-btn" onClick={() => setPick(true)}>
          {folder ? 'Change…' : 'Choose…'}
        </button>
        {folder ? <Sure label="Turn off" sure="Confirm turn off" onDone={() => set({ backupfolder: null })} /> : null}
      </Line>
      <p className="lead">All documents, version histories and accounts are backed up once a day. For protection against drive failure, choose a folder on another drive.</p>
      {folder ? (
        <>
          {error ? <p className="lead warn">{error}</p> : null}
          <Line label="Backups to keep" note="Older backups are deleted.">
            <Amount label="Backups to keep" value={keep} min={1} max={365} onPick={(n) => set({ keep: n })} />
          </Line>
          <Line label="Last backup" note={list.length ? `${when(list[0].t)}, ${docs(list[0].docs)}, ${size(list[0].bytes)}`.replace(/^./, (c) => c.toUpperCase()) : 'No backups yet'}>
            <button type="button" className="ss-secondary-btn" disabled={busy || now} onClick={() => (setNow(true), act(hostApi.backUp().finally(() => setNow(false))))}>
              {busy || now ? 'Backing up…' : 'Back up now'}
            </button>
          </Line>
          {list.length ? <h3>Backups</h3> : null}
          {list.map((b) => (
            <Line key={b.name} label={new Date(b.t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} note={docs(b.docs)}>
              {size(b.bytes)}
            </Line>
          ))}
          <p className="lead">To restore a document, open the Trash on the Documents page and select Restore from backup.</p>
        </>
      ) : null}
      {pick ? <FolderPicker title="Choose backup folder" start={folder} onPick={(path) => set({ backupfolder: path })} onClose={() => setPick(false)} /> : null}
    </>
  );
};

const Activity: React.FC<{ onError: (e: unknown) => void }> = ({ onError }) => {
  const [lines, setLines] = useState<Awaited<ReturnType<typeof hostApi.activity>> | null>(null);
  useEffect(() => void hostApi.activity().then(setLines, onError), [onError]);
  if (!lines) return null;
  if (!lines.length) return <p className="lead">No activity yet.</p>;
  return (
    <table className="ss-stats activity">
      <tbody>
        {lines.map((l, i) => (
          <tr key={i}>
            <td title={new Date(l.t).toLocaleString()}>{ago(l.t)}</td>
            <td>{l.who ?? 'SolidShape'}</td>
            <td>{l.what}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
