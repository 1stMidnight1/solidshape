import React, { useEffect, useRef, useState } from 'react';
import { Avatar } from '../account/Avatar';
import { Join } from '../account/Gate';
import { LinkBox } from '../account/LinkBox';
import { when } from '../account/when';
import { Line } from '../components/Line';
import { Modal } from '../components/Modal';
import { useOnTop } from '../components/onTop';
import { onHost } from '../library';
import { people, useSession, type Person } from '../session';
import { hostApi, hostsApi, useHosts, type LinkedHost } from './host';
import { Sure } from './Sure';
import { syncing } from './syncing';

const documents = (n: number) => (n === 1 ? '1 document open' : `${n} documents open`);

/** The computers documents can run on: this one, one's own others, and those somebody else lets one use. */
export const HostList: React.FC<{ onError: (e: unknown) => void }> = ({ onError }) => {
  const { me, linked, address, host } = useSession();
  const [list, act] = useHosts(onError);
  const [ask, setAsk] = useState<{ kind: 'share' | 'rename'; id: string } | { kind: 'join' } | null>(null);
  const admin = me?.role !== 'member';
  const at = ask && 'id' in ask ? list?.hosts.find((h) => h.id === ask.id) : null;
  const mine = list?.hosts.filter((h) => h.mine) ?? [];
  const lent = list?.hosts.filter((h) => !h.mine) ?? [];
  const row = (h: LinkedHost) => (
    <Line
      key={h.id}
      label={h.name}
      note={[h.mine ? null : `Shared by ${h.owner?.display ?? 'its owner'}`, h.online ? 'Online' : `Last seen ${when(h.seen)}`, h.open ? documents(h.open) : null, h.shared.length ? `Shared with ${h.shared.map((p) => p.display).join(', ')}` : null].filter(Boolean).join(' · ')}
    >
      {h.mine ? (
        <>
          <button type="button" className="ss-secondary-btn" onClick={() => setAsk({ kind: 'share', id: h.id })}>
            Share…
          </button>
          <button type="button" className="ss-secondary-btn" onClick={() => setAsk({ kind: 'rename', id: h.id })}>
            Rename…
          </button>
        </>
      ) : null}
      {h.mine || admin ? <Sure label="Remove" sure="Confirm remove" onDone={() => act(hostsApi.drop(h.id))} /> : null}
    </Line>
  );
  return (
    <>
      {linked ? (
        <Line label={`Connected to ${linked.name}`} note={syncing(linked).long}>
          <a className="ss-secondary-btn" href={linked.url} target="_blank" rel="noreferrer">
            Open {linked.name}
          </a>
          <Sure label="Disconnect" sure="Confirm disconnect" onDone={() => void hostApi.leave().catch(onError)} />
        </Line>
      ) : null}
      {list?.offline ? <p className="lead">Hosts can be managed when {list.home} is back online.</p> : null}
      {list && !list.offline ? (
        <>
          {list.hosts.length ? (
          <Line label="Default host" note={`Where your documents run when you open them from ${list.home}. If it’s offline, they run on ${list.home}.`}>
            <select className="ss-input" aria-label="Default host" value={list.runsOn ?? ''} onChange={(e) => act(hostsApi.use(e.target.value || null))}>
              <option value="">{list.home}</option>
              {list.hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                  {h.online ? '' : ' (offline)'}
                </option>
              ))}
            </select>
          </Line>
          ) : null}
          <h3>My hosts</h3>
          {mine.length ? mine.map(row) : <p className="lead">No other hosts are connected to your account.</p>}
          {lent.length ? <h3>Shared with me</h3> : null}
          {lent.map(row)}
          {linked ? null : (
            <>
              <h3>Add a host</h3>
              <p className="lead">Install SolidShape on another computer, open it there, and select Connect to an existing host. Your own hosts keep synced copies of your documents, so you can keep working when {list.home} is off.</p>
              {address ? <LinkBox link={address} note="Enter this address on the other computer." /> : <p className="lead">Turn on remote access first so other computers can reach this host.</p>}
              {admin && me?.role === 'owner' && !list.hosts.length ? (
                <Line label="Connect to an existing host" note={`Uses ${host} as an additional host for an account on another computer. Documents here are added to that account.`}>
                  <button type="button" className="ss-secondary-btn" onClick={() => setAsk({ kind: 'join' })}>
                    Connect…
                  </button>
                </Line>
              ) : null}
            </>
          )}
        </>
      ) : null}
      {ask?.kind === 'join' ? <Connect onClose={() => setAsk(null)} /> : null}
      {at && ask?.kind === 'share' ? <ShareHost host={at} onShare={(p, on) => act(hostsApi.share(at.id, [p.id], on))} onError={onError} onClose={() => setAsk(null)} /> : null}
      {at && ask?.kind === 'rename' ? <Rename name={at.name} onDone={(name) => (act(hostsApi.rename(at.id, name)), setAsk(null))} onClose={() => setAsk(null)} /> : null}
    </>
  );
};

const Connect: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const box = useRef<HTMLDivElement>(null);
  useOnTop(box, onClose);
  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div ref={box} className="ss-modal ss-join" role="dialog" aria-label="Connect to an existing host" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Escape' && onClose())}>
        <h2>Connect to an existing host</h2>
        <p>Sign in with your account on the other host. Your account there replaces the one on this computer.</p>
        <Join onDone={(v) => hostApi.join(v).then(() => window.location.assign('/'))}>
          <button type="button" className="ss-secondary-btn" onClick={onClose}>
            Cancel
          </button>
        </Join>
      </div>
    </div>
  );
};

const Rename: React.FC<{ name: string; onDone: (name: string) => void; onClose: () => void }> = ({ name: was, onDone, onClose }) => {
  const [name, setName] = useState(was);
  return (
    <Modal title="Rename host" action="Rename" off={!name.trim()} onAction={() => onDone(name.trim())} onClose={onClose}>
      <label>
        Name
        <input className="ss-input" autoFocus maxLength={60} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </label>
    </Modal>
  );
};

/** Who else can have their documents worked on by a host. */
const ShareHost: React.FC<{ host: LinkedHost; onShare: (p: Person, on: boolean) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ host, onShare, onError, onClose }) => {
  const { me } = useSession();
  const [all, setAll] = useState<Person[]>([]);
  useEffect(() => {
    const load = () => void people().then(setAll, onError);
    load();
    return onHost((m) => m.type === 'people' && load());
  }, [onError]);
  const others = all.filter((p) => p.id !== me?.id).sort((a, b) => a.display.localeCompare(b.display));
  return (
    <Modal title={`Share “${host.name}”`} action="Done" cancel={null} onAction={onClose} onClose={onClose}>
      <p>People you share this host with can run their documents on it. They can’t see your documents, and no copies of theirs are kept here.</p>
      {others.length ? (
        <div className="ss-people">
          {others.map((p) => {
            const on = host.shared.some((s) => s.id === p.id);
            return (
              <div key={p.id} className="person">
                <Avatar of={p} size={30} />
                <div className="who">
                  <span>{p.display}</span>
                  <small>{p.name}</small>
                </div>
                <button type="button" className="ss-secondary-btn" onClick={() => onShare(p, !on)}>
                  {on ? 'Remove' : 'Share'}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p>No one else has an account yet.</p>
      )}
    </Modal>
  );
};
