import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api, onServer } from '../api';
import type { AppState, HistoryEntry, HistoryList, MenuEntry } from '../types';

/** "7:15 PM Yesterday", as Onshape writes it. */
export function when(t: number) {
  const d = new Date(t);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 864e5);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${time} ${ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

/** A question or form in the middle of the screen. */
const Modal: React.FC<{ title: string; action: string; onAction: () => void; onClose: () => void; children: React.ReactNode }> = ({ title, action, onAction, onClose, children }) => (
  <div className="ss-modal-backdrop" onMouseDown={onClose}>
    <form
      className="ss-modal"
      role="dialog"
      aria-label={title}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        if (e.key === 'Escape') onClose();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        onAction();
      }}
    >
      <h2>{title}</h2>
      {children}
      <footer>
        <button type="submit" className="ss-primary-btn">
          {action}
        </button>
        <button type="button" className="ss-secondary-btn" onClick={onClose}>
          Cancel
        </button>
      </footer>
    </form>
  </div>
);

/** What the "Create version" and "Properties" forms are about: a change, a version, or with no entry the state now. */
export interface VersionForm {
  entry?: HistoryEntry;
}

export const VersionDialog: React.FC<VersionForm & { onDone: (name: string, made: boolean) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ entry, onDone, onError, onClose }) => {
  const old = entry?.version;
  const [name, setName] = useState(old?.name ?? '');
  const [text, setText] = useState(old?.description ?? '');
  const box = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  useEffect(() => {
    if (old) return box.current?.select();
    // The next free number, ready to be typed over.
    api
      .history()
      .then((h) => {
        const taken = new Set(h.entries.map((e) => e.version?.name));
        let n = 1;
        while (taken.has(`V${n}`)) n++;
        setName((was) => was || `V${n}`);
        setTimeout(() => box.current?.select(), 0);
      })
      .catch(onError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Modal
      title={old ? 'Version properties' : 'Create version from Main'}
      action={old ? 'Save' : 'Create'}
      onClose={onClose}
      onAction={() => {
        if (!name.trim() || busy.current) return;
        busy.current = true;
        api
          .nameVersion(entry?.id ?? null, name.trim(), text)
          .then(() => onDone(name.trim(), !old))
          .catch((e) => {
            busy.current = false;
            onError(e);
          });
      }}
    >
      <label>
        Name
        <input ref={box} autoFocus className="ss-input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Description
        <textarea className="ss-input" rows={4} maxLength={10000} placeholder="(Maximum of 10000 characters)" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {entry && !old ? <p>{entry.what}</p> : null}
    </Modal>
  );
};

interface HistoryPanelProps {
  viewing: AppState['doc']['viewing'];
  onVersion: (form: VersionForm) => void;
  onMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onState: (s: AppState) => void;
  onNotice: (text: string) => void;
  onError: (e: unknown) => void;
  onClose: () => void;
}

/** "Versions and history", left of the feature list. */
export const HistoryPanel: React.FC<HistoryPanelProps> = ({ viewing, onVersion, onMenu, onState, onNotice, onError, onClose }) => {
  const [list, setList] = useState<HistoryList | null>(null);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(50);
  const [restoring, setRestoring] = useState<HistoryEntry | null>(null);
  const load = useCallback(() => void api.history().then(setList).catch(onError), [onError]);
  useEffect(() => {
    load();
    return onServer((m) => m.type === 'history' && load());
  }, [load]);

  const q = query.trim().toLowerCase();
  const { shown, more } = useMemo(() => {
    const all = [...(list?.entries ?? [])].reverse();
    if (q) return { shown: all.filter((e) => `${e.version?.name ?? ''} ${e.version?.description ?? ''} ${e.what}`.toLowerCase().includes(q)).slice(0, 500), more: 0 };
    // Versions always show; the changes between them only as far as asked for.
    let n = 0;
    return { shown: all.filter((e) => e.version || n++ < count), more: Math.max(0, all.filter((e) => !e.version).length - count) };
  }, [list, q, count]);
  const changes = list?.entries.filter((e) => !e.version).length ?? 0;

  const show = (id: number | null) => void api.showHistory(id).then((r) => onState(r.state)).catch(onError);
  const menuOf = (e: HistoryEntry): MenuEntry[] => [
    { label: 'Open', onClick: () => show(e.id) },
    { separator: true, label: '' },
    { label: 'Restore to Main…', onClick: () => setRestoring(e) },
    e.version ? { label: 'Properties…', onClick: () => onVersion({ entry: e }) } : { label: 'Create version here…', onClick: () => onVersion({ entry: e }) },
  ];
  const first = list?.entries[0];
  const last = list?.entries.at(-1);

  return (
    <section className="ss-history" aria-label="Versions and history">
      <header>
        <span>Versions and history</span>
        <button type="button" title="Create version" disabled={Boolean(viewing)} onClick={() => onVersion({})}>
          <Icon name="plus" size={15} />
        </button>
        <button type="button" title="Close" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </header>
      <input className="ss-input" type="search" placeholder="Search history" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="cols">
        <span>Name</span>
        <span>Modified</span>
      </div>
      <div className="rows">
        {q ? null : (
          <div
            className={`row main ${viewing ? '' : 'on'}`}
            onClick={() => viewing && show(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              onMenu(e.clientX, e.clientY, [
                { label: 'Open', disabled: !viewing, onClick: () => show(null) },
                { label: 'Create version…', disabled: Boolean(viewing), onClick: () => onVersion({}) },
              ]);
            }}
          >
            <i />
            <span className="name">
              <b>Main</b>
              {changes ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCount((n) => (n ? 0 : 50));
                  }}
                >
                  {count ? `⌄ Showing ${Math.min(count, changes)} ${Math.min(count, changes) === 1 ? 'change' : 'changes'}` : '› Show changes…'}
                </button>
              ) : null}
            </span>
            <time>{last ? when(last.t) : ''}</time>
          </div>
        )}
        {shown.map((e) => (
          <div
            key={e.id}
            className={`row ${e.version ? 'version' : ''} ${viewing?.id === e.id ? 'on' : ''}`}
            title={e.version?.description || (e.version ? e.what : undefined)}
            onDoubleClick={() => show(e.id)}
            onContextMenu={(ev) => {
              ev.preventDefault();
              onMenu(ev.clientX, ev.clientY, menuOf(e));
            }}
          >
            <i />
            <span className="name">{e.version?.name ?? (e.what || 'Change')}</span>
            <time>{when(e.version?.t ?? e.t)}</time>
          </div>
        ))}
        {more && count ? (
          <button type="button" className="more" onClick={() => setCount((n) => n + 200)}>
            Show more changes
          </button>
        ) : null}
        {q || !first ? null : (
          <div className="row start">
            <i />
            <span className="name">Start</span>
            <time>{when(first.t)}</time>
          </div>
        )}
        {q && !shown.length ? <p className="ss-panel-note">Nothing found.</p> : null}
      </div>
      <footer>
        <span className="legend">
          <i className="main" /> Workspace <i className="version" /> Version <i /> Change
        </span>
        Right-click on a row to perform actions
      </footer>
      {restoring ? (
        <Modal
          title="Restore to Main"
          action="Restore"
          onClose={() => setRestoring(null)}
          onAction={() => {
            const e = restoring;
            setRestoring(null);
            api
              .restoreHistory(e.id)
              .then((r) => {
                onState(r.state);
                onNotice(`Restored “${e.version?.name ?? e.what}”.`);
              })
              .catch(onError);
          }}
        >
          <p>
            The document goes back to “{restoring.version?.name ?? restoring.what}” from {when(restoring.t)}. What it is like now stays in the history.
          </p>
        </Modal>
      ) : null}
    </section>
  );
};
