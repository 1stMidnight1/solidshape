import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Avatar } from '../account/Avatar';
import { Modal } from '../components/Modal';
import { copyText } from '../copy';
import { library, onHost, type Doc } from '../library';
import { documentLink, people, useSession, type Person } from '../session';

const HostSettings = lazy(() => import('../host/HostSettings').then((m) => ({ default: m.HostSettings })));

/** Who has access to a document. Everybody who has can edit it. */
export const Share: React.FC<{ id: string; onError: (e: unknown) => void; onNotice: (text: string) => void; onClose: () => void }> = ({ id, onError, onNotice, onClose }) => {
  const { me, host } = useSession();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [all, setAll] = useState<Person[]>([]);
  const [find, setFind] = useState('');
  const [inviting, setInviting] = useState(false);
  const load = useCallback(
    () =>
      void Promise.all([library.list(), people()]).then(([l, p]) => {
        setDoc(l.docs.find((d) => d.id === id) ?? null);
        setAll(p);
      }, onError),
    [id, onError]
  );
  useEffect(() => {
    load();
    return onHost((m) => (m.type === 'library' || m.type === 'people') && load());
  }, [load]);
  if (inviting)
    return (
      <Suspense fallback={null}>
        <HostSettings host={host ?? 'Host'} tab="users" onClose={() => setInviting(false)} />
      </Suspense>
    );
  if (!doc) return null;
  const words = find.trim().toLowerCase();
  const others = all.filter((p) => p.id !== doc.owner?.id && !doc.shared.some((s) => s.id === p.id));
  const shown = others.filter((p) => `${p.display} ${p.name}`.toLowerCase().includes(words)).sort((a, b) => a.display.localeCompare(b.display));
  const share = (p: Person, on: boolean) => void library.share(id, [p.id], on).then(load, onError);
  const row = (p: Person, end: React.ReactNode) => (
    <div key={p.id} className="person">
      <Avatar of={p} size={30} />
      <div className="who">
        <span>
          {p.display}
          {p.id === me?.id ? ' (you)' : ''}
        </span>
        <small>{p.name}</small>
      </div>
      {end}
    </div>
  );
  const button = (label: string, run: () => void) => (
    <button type="button" className="ss-secondary-btn" onClick={run}>
      {label}
    </button>
  );
  return (
    <Modal
      title={`Share “${doc.name}”`}
      action="Copy link"
      cancel="Close"
      onAction={() => void copyText(documentLink(id)).then((ok) => onNotice(ok ? 'Link copied.' : documentLink(id)))}
      onClose={onClose}
    >
      <h3 className="plain">People with access</h3>
      <div className="ss-people">
        {doc.owner ? row(doc.owner, <span className="is">Owner</span>) : null}
        {doc.shared.map((p) => row(p, doc.mine ? button('Remove', () => share(p, false)) : <span className="is">Can edit</span>))}
      </div>
      {doc.mine ? (
        <>
          <h3 className="plain">Add people</h3>
          {others.length > 5 ? <input className="ss-input" type="search" placeholder="Search people" aria-label="Search people" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} /> : null}
          {others.length ? (
            <div className="ss-people">{shown.map((p) => row(p, button('Share', () => share(p, true))))}</div>
          ) : (
            <p>{all.length > 1 ? 'Everyone on this host has access.' : 'No one else has an account on this host yet.'}</p>
          )}
          {others.length || me?.role === 'member' ? null : button('Invite people…', () => setInviting(true))}
          <p className="note">People with access can edit the document. The link only works for them.</p>
        </>
      ) : null}
    </Modal>
  );
};
