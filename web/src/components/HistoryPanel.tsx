import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from './Modal';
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

/** A row that is not a change itself, with the changes that led to it: Main with those since the last version, a version with those since the one before. */
interface Group {
  /** Null for Main. */
  entry: HistoryEntry | null;
  changes: HistoryEntry[];
}
function groupsOf(entries: HistoryEntry[]): Group[] {
  const groups: Group[] = [{ entry: null, changes: [] }];
  for (const e of [...entries].reverse()) {
    if (e.version) groups.push({ entry: e, changes: [] });
    else groups.at(-1)!.changes.push(e);
  }
  return groups;
}
const STEP = 50;
const nameIn = (e: HistoryEntry) => e.version?.name ?? (e.what || 'Change');
const peopleIn = (e?: HistoryEntry) => e?.version?.by ?? e?.by?.join(', ') ?? '';

/** "Versions and history", left of the feature list. */
export const HistoryPanel: React.FC<HistoryPanelProps> = ({ viewing, onVersion, onMenu, onState, onNotice, onError, onClose }) => {
  const [list, setList] = useState<HistoryList | null>(null);
  const [query, setQuery] = useState('');
  /** Id of a version, 0 for Main -> how many of its changes show. */
  const [counts, setCounts] = useState<Record<number, number>>({ 0: STEP });
  const [restoring, setRestoring] = useState<HistoryEntry | null>(null);
  /** The row that was clicked, until the model is there. Null is Main. */
  const [going, setGoing] = useState<{ id: number | null } | null>(null);
  const turn = useRef(0);
  const load = useCallback(() => void api.history().then(setList).catch(onError), [onError]);
  useEffect(() => {
    load();
    return onServer((m) => m.type === 'history' && load());
  }, [load]);

  const entries = useMemo(() => list?.entries ?? [], [list]);
  const groups = useMemo(() => groupsOf(entries), [entries]);
  const q = query.trim().toLowerCase();
  const found = useMemo(() => (q ? [...entries].reverse().filter((e) => `${e.version?.name ?? ''} ${e.version?.description ?? ''} ${e.what}`.toLowerCase().includes(q)).slice(0, 500) : []), [entries, q]);

  const here = going ? going.id : viewing?.id ?? null;
  const show = (id: number | null) => {
    if (id === here) return;
    const mine = ++turn.current;
    setGoing({ id });
    api
      .showHistory(id)
      // Another row may have been clicked since.
      .then((r) => mine === turn.current && onState(r.state))
      .catch((e) => mine === turn.current && onError(e))
      .finally(() => mine === turn.current && setGoing(null));
  };
  const menuOf = (e: HistoryEntry): MenuEntry[] => [
    { label: 'Open', disabled: here === e.id, onClick: () => show(e.id) },
    { separator: true, label: '' },
    { label: 'Restore to Main…', onClick: () => setRestoring(e) },
    e.version ? { label: 'Properties…', onClick: () => onVersion({ entry: e }) } : { label: 'Create version here…', onClick: () => onVersion({ entry: e }) },
  ];
  const mainMenu = (): MenuEntry[] => [
    { label: 'Open', disabled: here === null, onClick: () => show(null) },
    { label: 'Create version…', disabled: Boolean(viewing), onClick: () => onVersion({}) },
  ];
  const first = entries[0];
  const last = entries.at(-1);

  const row = (e: HistoryEntry | null, more: React.ReactNode = null) => {
    const id = e?.id ?? null;
    const t = e ? e.version?.t ?? e.t : last?.t;
    const by = peopleIn(e ?? last);
    return (
      <div
        key={id ?? 'main'}
        className={`row ${!e ? 'main' : e.version ? 'version' : ''} ${here === id ? 'on' : ''}`}
        aria-current={here === id || undefined}
        title={(e?.version?.description || (e?.version ? e.what : '')) || undefined}
        onClick={() => show(id)}
        onContextMenu={(ev) => {
          ev.preventDefault();
          onMenu(ev.clientX, ev.clientY, e ? menuOf(e) : mainMenu());
        }}
      >
        <i />
        <span className="name">
          {e ? nameIn(e) : <b>Main</b>}
          {more}
        </span>
        <span className="when">
          {going && going.id === id ? <i className="ss-spin" /> : null}
          {by ? <span>{by}</span> : null}
          <time>{t ? when(t) : ''}</time>
        </span>
      </div>
    );
  };
  const group = ({ entry, changes }: Group) => {
    const key = entry?.id ?? 0;
    // What is open is always to be seen.
    const at = changes.findIndex((e) => e.id === here);
    const count = Math.min(changes.length, Math.max(counts[key] ?? 0, at + 1));
    const set = (n: number) => setCounts((was) => ({ ...was, [key]: n }));
    return (
      <React.Fragment key={key}>
        {row(
          entry,
          changes.length ? (
            <button
              type="button"
              className="ss-changes"
              aria-expanded={count > 0}
              onClick={(e) => {
                e.stopPropagation();
                set(count ? 0 : STEP);
              }}
            >
              <Icon name={count ? 'chevronDown' : 'chevronRight'} size={12} />
              {count ? `Showing ${count} ${count === 1 ? 'change' : 'changes'}` : 'Show changes…'}
            </button>
          ) : null
        )}
        {changes.slice(0, count).map((e) => row(e))}
        {count && count < changes.length ? (
          <button type="button" className="more" onClick={() => set(count + 4 * STEP)}>
            Show more changes
          </button>
        ) : null}
      </React.Fragment>
    );
  };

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
        {q ? found.map((e) => row(e)) : groups.map(group)}
        {q || !first ? null : (
          <div className="row start">
            <i />
            <span className="name">Start</span>
            <span className="when">
              <time>{when(first.t)}</time>
            </span>
          </div>
        )}
        {q && !found.length ? <p className="ss-panel-note">Nothing found.</p> : null}
      </div>
      <footer>
        <span className="legend">
          <i className="main" /> Workspace <i className="version" /> Version <i /> Change
        </span>
        Right-click on a row for more actions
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
