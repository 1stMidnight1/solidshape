import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountButton } from '../account/AccountButton';
import { ago, when } from '../account/when';
import { ContextMenu } from '../components/ContextMenu';
import { Devices } from '../components/Devices';
import { Modal } from '../components/Modal';
import { Icon, Logo } from '../icons';
import { OPENS, downloadDoc, go, library, onHost, onMove, type Doc, type Folder, type Library } from '../library';
import { hostsApi, useHosts } from '../host/host';
import { syncing } from '../host/syncing';
import { useSession } from '../session';
import { useSettings } from '../settings';
import { applyTheme } from '../themes';
import type { MenuEntry } from '../types';
import type { SettingsTab } from '../components/Settings';
import { FolderChoice, NewDocument, tree } from './NewDocument';
import { RestoreBackup } from './RestoreBackup';
import { Share } from './Share';
import './documents.css';

/** Shares much with the editor, which is not loaded for the list. */
const Settings = lazy(() => import('../components/Settings').then((m) => ({ default: m.Settings })));

type Section = 'recent' | 'mine' | 'shared' | 'starred' | 'trash';
const SECTIONS: Array<{ id: Section; label: string; icon: string; empty: string }> = [
  { id: 'recent', label: 'Recent', icon: 'recent', empty: 'Documents you open will appear here.' },
  { id: 'mine', label: 'My documents', icon: 'folder', empty: 'This folder is empty.' },
  { id: 'shared', label: 'Shared with me', icon: 'people', empty: 'Documents shared with you will appear here.' },
  { id: 'starred', label: 'Starred', icon: 'star', empty: 'Star a document to find it here.' },
  { id: 'trash', label: 'Trash', icon: 'trash', empty: 'The trash is empty.' },
];
type Sort = 'opened' | 'edited' | 'name' | 'created';
const SORTS: Array<[Sort, string]> = [
  ['opened', 'Last opened'],
  ['edited', 'Last modified'],
  ['name', 'Name'],
  ['created', 'Date created'],
];
const LOOK = 'solidshape.documents';
interface Shown {
  grid: boolean;
  sort: Sort;
}
const kept = (): Shown => {
  try {
    const { grid = true, sort } = JSON.parse(localStorage.getItem(LOOK) || '{}');
    return { grid: Boolean(grid), sort: SORTS.some(([s]) => s === sort) ? sort : 'edited' };
  } catch {
    return { grid: true, sort: 'edited' };
  }
};

/** Where the page is, from its address. */
function place(): { section: Section; folder: string | null } {
  const q = new URLSearchParams(window.location.search);
  const view = q.get('view') as Section;
  return { section: SECTIONS.some((s) => s.id === view) ? view : q.get('folder') ? 'mine' : 'recent', folder: q.get('folder') };
}

const Picture: React.FC<{ doc: Doc }> = ({ doc }) => {
  const [none, setNone] = useState(false);
  useEffect(() => setNone(false), [doc.picture]);
  return (
    <span className="picture">
      {none ? <Icon name="part" size={34} /> : <img alt="" loading="lazy" draggable={false} src={`/api/library/picture/${doc.id}?v=${doc.picture}`} onError={() => setNone(true)} />}
    </span>
  );
};

type Ask =
  | { kind: 'new' }
  | { kind: 'rename'; doc: Doc }
  | { kind: 'share'; id: string }
  | { kind: 'backup' }
  | { kind: 'leave'; docs: Doc[] }
  | { kind: 'renameFolder'; folder: Folder }
  | { kind: 'newFolder'; parent: string | null }
  | { kind: 'move'; docs: string[]; folders: string[] }
  | { kind: 'destroy'; docs: Doc[] }
  | { kind: 'dropFolder'; folder: Folder };

const DRAG = 'application/x-solidshape-documents';

export const Documents: React.FC = () => {
  const look = useSettings();
  const { me, linked } = useSession();
  useEffect(() => void applyTheme(look), [look.theme, look.draft, look.saved]);
  useEffect(() => void (document.title = 'Documents - SolidShape'), []);
  const [lib, setLib] = useState<Library | null>(null);
  const [online, setOnline] = useState(false);
  const [at, setAt] = useState(place);
  const { section } = at;
  // One that was deleted in another window is no longer shown.
  const folder = at.folder && (!lib || lib.folders.some((f) => f.id === at.folder)) ? at.folder : null;
  const [{ grid, sort }, setShown] = useState(kept);
  const [find, setFind] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean; undo?: () => void } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ tab?: SettingsTab } | null>(null);
  const [host, setHost] = useState(false);
  const last = useRef<string | null>(null);

  const timer = useRef(0);
  const say = useCallback((text: string, error = false, undo?: () => void) => {
    window.clearTimeout(timer.current);
    setNotice({ text, error, undo });
    timer.current = window.setTimeout(() => setNotice(null), error || undo ? 7000 : 3000);
  }, []);
  const fail = useCallback((e: unknown) => say(e instanceof Error ? e.message : String(e), true), [say]);
  const load = useCallback(() => library.list().then(setLib, fail), [fail]);
  const [hosts] = useHosts(fail);
  const act = (job: Promise<unknown>, then?: () => void) => void job.then(() => (then?.(), load()), fail);

  useEffect(() => {
    void load();
    return onHost((m) => {
      if (m.type === 'online') {
        setOnline(true);
        void load();
      }
      if (m.type === 'offline') setOnline(false);
      if (m.type === 'library') void load();
    });
  }, [load]);
  useEffect(() => onMove(() => (setAt(place()), setPicked(new Set()), setFind(''))), []);
  // The editor is large; it is fetched before it is needed.
  useEffect(() => {
    const t = window.setTimeout(() => void import('../App'), 600);
    return () => window.clearTimeout(t);
  }, []);
  // "5 min ago" moves on.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 60e3);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => localStorage.setItem(LOOK, JSON.stringify({ grid, sort })), [grid, sort]);

  const goTo = (s: Section, f: string | null = null) => go(f ? `/?folder=${f}` : `/?view=${s}`);
  const words = find.trim().toLowerCase();
  const docs = useMemo(() => {
    if (!lib) return [];
    const list = lib.docs.filter((d) => {
      if (Boolean(d.trashed) !== (section === 'trash')) return false;
      if (words) return d.name.toLowerCase().includes(words);
      if (section === 'mine') return d.mine && d.folder === folder;
      if (section === 'shared') return !d.mine;
      if (section === 'starred') return d.starred;
      if (section === 'recent') return d.opened != null;
      return section === 'trash';
    });
    const by = section === 'recent' && !words ? 'opened' : section === 'trash' ? 'trashed' : sort;
    return list.sort((a, b) => (by === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : (b[by] ?? 0) - (a[by] ?? 0)));
  }, [lib, section, folder, words, sort]);
  const folders = useMemo(() => (lib && section === 'mine' && !words ? lib.folders.filter((f) => f.parent === folder).sort((a, b) => a.name.localeCompare(b.name)) : []), [lib, section, folder, words]);
  const path = useMemo(() => {
    const out: Folder[] = [];
    for (let at = folder; at; at = out[0]?.parent ?? null) {
      const f = lib?.folders.find((x) => x.id === at);
      if (!f || out.includes(f)) break;
      out.unshift(f);
    }
    return out;
  }, [lib, folder]);
  const chosen = docs.filter((d) => picked.has(d.id));

  const pick = (id: string, e: React.MouseEvent) => {
    const next = new Set(e.ctrlKey || e.metaKey ? picked : []);
    const ids = docs.map((d) => d.id);
    const from = last.current ? ids.indexOf(last.current) : -1;
    if (e.shiftKey && from >= 0) {
      const [a, b] = [from, ids.indexOf(id)].sort((x, y) => x - y);
      for (const x of ids.slice(a, b + 1)) next.add(x);
    } else if ((e.ctrlKey || e.metaKey) && next.has(id)) next.delete(id);
    else next.add(id);
    if (!e.shiftKey || from < 0) last.current = id;
    setPicked(next);
  };
  const open = (id: string) => go(`/d/${id}`);

  const trash = (list: Doc[]) => {
    if (list.some((d) => !d.mine)) return say('Only the owner of a document can move it to the trash.', true);
    const ids = list.map((d) => d.id);
    const used = list.filter((d) => d.windows);
    if (used.length && !window.confirm(`${used.length === 1 ? `“${used[0].name}” is` : `${used.length} documents are`} open in another window. Move to trash anyway?`)) return;
    act(library.trash(ids), () => {
      setPicked(new Set());
      say(ids.length === 1 ? `“${list[0].name}” moved to trash.` : `${ids.length} documents moved to trash.`, false, () => act(library.restore(ids)));
    });
  };
  const bring = async (files: File[]) => {
    const to = section === 'mine' ? folder : null;
    let first: string | null = null;
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `Importing ${f.name} (${i + 1} of ${files.length})…` : `Importing ${f.name}…`);
      try {
        first ??= (await library.bring(f, to)).id;
      } catch (e) {
        fail(e);
      }
    }
    setBusy(null);
    if (first && files.length === 1) open(first);
    else void load();
  };
  const choose = () => {
    const input = document.createElement('input');
    Object.assign(input, { type: 'file', accept: OPENS, multiple: true, onchange: () => input.files?.length && void bring([...input.files]) });
    input.click();
  };

  const docMenu = (list: Doc[]): MenuEntry[] => {
    const [d] = list;
    const one = list.length === 1;
    const ids = list.map((x) => x.id);
    if (section === 'trash')
      return [
        { label: 'Restore', onClick: () => act(library.restore(ids), () => say(one ? `“${d.name}” restored.` : `${ids.length} documents restored.`)) },
        { separator: true, label: '' },
        { label: 'Delete permanently…', danger: true, onClick: () => setAsk({ kind: 'destroy', docs: list }) },
      ];
    const starred = list.every((x) => x.starred);
    const mine = list.every((x) => x.mine);
    return [
      ...(one
        ? [
            { label: 'Open', onClick: () => open(d.id) },
            { label: 'Open in new tab', onClick: () => void window.open(`/d/${d.id}`, '_blank') },
            ...(hosts?.hosts.length
              ? [
                  {
                    label: 'Open on',
                    menu: [{ id: null, name: hosts.home, online: true }, ...hosts.hosts].map((h) => ({ label: h.online ? h.name : `${h.name} (offline)`, disabled: !h.online, onClick: () => void hostsApi.open(d.id, h.id).then(() => open(d.id), fail) })),
                  },
                ]
              : []),
            { separator: true, label: '' },
            { label: 'Rename…', onClick: () => setAsk({ kind: 'rename', doc: d }) },
            { label: 'Share…', onClick: () => setAsk({ kind: 'share', id: d.id }) },
            { label: 'Duplicate', onClick: () => act(library.duplicate(d.id), () => say(`“${d.name}” duplicated.`)) },
          ]
        : []),
      ...(mine ? [{ label: 'Move to folder…', onClick: () => setAsk({ kind: 'move', docs: ids, folders: [] }) }] : []),
      { label: starred ? 'Remove star' : 'Add star', onClick: () => act(library.star(ids, !starred)) },
      ...(one
        ? [
            { separator: true, label: '' },
            { label: 'Download', onClick: () => downloadDoc(d.id) },
            { label: 'Versions and history', onClick: () => go(`/d/${d.id}?history`) },
          ]
        : []),
      { separator: true, label: '' },
      ...(mine ? [{ label: 'Move to trash', danger: true, onClick: () => trash(list) }] : []),
      ...(list.some((x) => x.mine) ? [] : [{ label: 'Remove from my documents…', danger: true, onClick: () => setAsk({ kind: 'leave', docs: list }) }]),
    ];
  };
  const folderMenu = (f: Folder): MenuEntry[] => [
    { label: 'Open', onClick: () => goTo('mine', f.id) },
    { separator: true, label: '' },
    { label: 'Rename…', onClick: () => setAsk({ kind: 'renameFolder', folder: f }) },
    { label: 'Move to folder…', onClick: () => setAsk({ kind: 'move', docs: [], folders: [f.id] }) },
    { label: 'New folder…', onClick: () => setAsk({ kind: 'newFolder', parent: f.id }) },
    { separator: true, label: '' },
    { label: 'Delete folder…', danger: true, onClick: () => setAsk({ kind: 'dropFolder', folder: f }) },
  ];
  const onDocMenu = (d: Doc, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const list = picked.has(d.id) ? chosen : [d];
    if (!picked.has(d.id)) setPicked(new Set([d.id]));
    setMenu({ x: e.clientX, y: e.clientY, entries: docMenu(list) });
  };
  const create = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({
      x: r.left,
      y: r.bottom + 3,
      entries: [
        { label: 'Document…', onClick: () => setAsk({ kind: 'new' }) },
        { label: 'Folder…', onClick: () => setAsk({ kind: 'newFolder', parent: section === 'mine' ? folder : null }) },
        { separator: true, label: '' },
        { label: 'Import files…', onClick: choose },
      ],
    });
  };

  /* Documents and folders are dragged onto folders, files from this computer onto the page. */
  const dragDocs = (d: Doc) => (e: React.DragEvent) => {
    const ids = picked.has(d.id) ? chosen.map((x) => x.id) : [d.id];
    e.dataTransfer.setData(DRAG, JSON.stringify({ ids, folders: [] }));
    e.dataTransfer.effectAllowed = 'move';
  };
  const dragFolder = (f: Folder) => (e: React.DragEvent) => {
    e.dataTransfer.setData(DRAG, JSON.stringify({ ids: [], folders: [f.id] }));
    e.dataTransfer.effectAllowed = 'move';
  };
  const target = (key: string, drop: (what: { ids: string[]; folders: string[] }) => void) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      setOver(key);
    },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => {
      const what = e.dataTransfer.getData(DRAG);
      setOver(null);
      if (!what) return;
      e.preventDefault();
      e.stopPropagation();
      drop(JSON.parse(what));
    },
  });
  const intoFolder = (id: string | null) => target(`f:${id ?? ''}`, ({ ids, folders }) => folders.includes(id ?? '') || act(library.move(ids, folders, id)));

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (ask || menu || setup || /^(input|select|textarea)$/i.test((e.target as Element).tagName ?? '')) return;
      if (e.key === 'Escape') setPicked(new Set());
      if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setPicked(new Set(docs.map((d) => d.id)));
      }
      if (!chosen.length) return;
      if (e.key === 'Enter' && chosen.length === 1 && section !== 'trash') open(chosen[0].id);
      if (e.key === 'F2' && chosen.length === 1 && section !== 'trash') setAsk({ kind: 'rename', doc: chosen[0] });
      if (e.key === 'Delete') section === 'trash' ? setAsk({ kind: 'destroy', docs: chosen }) : trash(chosen);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const { label, empty } = SECTIONS.find((s) => s.id === section)!;
  const placeOf = (d: Doc) => (!d.mine ? `Shared by ${d.owner?.display ?? 'the owner'}` : d.folder ? lib?.folders.find((f) => f.id === d.folder)?.name ?? 'My documents' : 'My documents');
  const star = (d: Doc) => (
    <button type="button" className={`star ${d.starred ? 'on' : ''}`} title={d.starred ? 'Remove star' : 'Add star'} onClick={(e) => (e.stopPropagation(), act(library.star([d.id], !d.starred)))}>
      <Icon name={d.starred ? 'starOn' : 'star'} size={16} />
    </button>
  );
  const more = (entries: () => MenuEntry[]) => (
    <button
      type="button"
      className="more"
      title="More actions"
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setMenu({ x: r.left, y: r.bottom + 2, entries: entries() });
      }}
    >
      <Icon name="more" size={16} />
    </button>
  );
  const nameOf = (d: Doc) =>
    section === 'trash' ? (
      <span className="name">{d.name}</span>
    ) : (
      <a
        className="name"
        href={`/d/${d.id}`}
        draggable={false}
        title={d.place ?? undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          open(d.id);
        }}
      >
        {d.name}
      </a>
    );
  const about = (d: Doc) => {
    const [what, t] = section === 'trash' ? ['Deleted', d.trashed] : section === 'recent' && !words ? ['Opened', d.opened] : ['Modified', d.edited];
    return `${what} ${when(t)}${what === 'Modified' ? by(d) : ''}`;
  };
  /** Who it was, where it could have been somebody else. */
  const by = (d: Doc) => (d.editor && (!d.mine || d.shared.length) ? ` by ${d.editor}` : '');
  const row = (d: Doc) => ({
    className: `doc ${picked.has(d.id) ? 'on' : ''}`,
    draggable: section !== 'trash' && d.mine,
    onDragStart: dragDocs(d),
    onClick: (e: React.MouseEvent) => (e.stopPropagation(), pick(d.id, e)),
    onDoubleClick: () => section !== 'trash' && open(d.id),
    onContextMenu: (e: React.MouseEvent) => onDocMenu(d, e),
  });
  const shared = (d: Doc) =>
    d.mine && !d.shared.length ? null : (
      <span className="shared" title={d.mine ? `Shared with ${d.shared.map((p) => p.display).join(', ')}` : placeOf(d)}>
        <Icon name="people" size={14} />
      </span>
    );
  const live = (d: Doc) => (d.windows || d.at ? <i className="live" title={d.at ? `Open on ${d.at}` : 'Open now'} /> : null);
  const flags = (d: Doc) => (d.away && linked && !linked.online ? <small title={`This document isn’t on this computer yet. It can be opened when ${linked.name} is back.`}>Not available offline</small> : d.missing ? <small className="gone" title="The file was deleted or moved. Opening the document creates it again.">File missing</small> : null);

  return (
    <div
      className={`ss-docs ${over === 'files' ? 'dropping' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver('files');
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setOver(null)}
      onDrop={(e) => {
        setOver(null);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void bring([...e.dataTransfer.files]);
      }}
    >
      <header className="ss-topbar">
        <div className="ss-topbar-left">
          <div className="ss-brand">
            <Logo size={22} />
          </div>
        </div>
        <label className="search">
          <Icon name="search" size={15} />
          <input type="search" placeholder="Search documents" aria-label="Search documents" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFind('')} />
        </label>
        <div className="ss-topbar-right">
          <Devices connected={online} open={host} onOpen={setHost} onSettings={() => setSetup({})} onError={fail} />
          <AccountButton onMenu={(x, y, entries) => setMenu({ x, y, entries })} onAccount={() => setSetup({ tab: 'account' })} onSettings={() => setSetup({})} onError={fail} />
        </div>
      </header>

      <nav aria-label="Sections">
        <button type="button" className="ss-primary-btn create" onClick={create}>
          <Icon name="plus" size={15} /> Create
        </button>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`section ${section === s.id && !words && !folder ? 'on' : ''} ${over === `f:` && s.id === 'mine' ? 'over' : over === s.id ? 'over' : ''}`}
            onClick={() => (setFind(''), goTo(s.id))}
            {...(s.id === 'mine' ? intoFolder(null) : s.id === 'starred' ? target('starred', ({ ids }) => act(library.star(ids, true))) : s.id === 'trash' ? target('trash', ({ ids }) => ids.length && trash(lib!.docs.filter((d) => ids.includes(d.id)))) : {})}
          >
            <Icon name={s.icon} size={16} />
            <span>{s.label}</span>
          </button>
        ))}
        {lib?.folders.length ? (
          <div className="folders" role="tree" aria-label="Folders">
            {tree(lib.folders).map((f) => (
              <button
                key={f.id}
                type="button"
                role="treeitem"
                aria-selected={f.id === folder}
                className={`section ${f.id === folder && !words ? 'on' : ''} ${over === `f:${f.id}` ? 'over' : ''}`}
                style={{ paddingLeft: 26 + f.depth * 14 }}
                onClick={() => (setFind(''), goTo('mine', f.id))}
                onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, entries: folderMenu(f) }))}
                {...intoFolder(f.id)}
              >
                <Icon name="folder" size={15} />
                <span>{f.name}</span>
              </button>
            ))}
          </div>
        ) : null}
        {linked ? (
          <button type="button" className={`section sync ${linked.online ? '' : 'off'}`} title={syncing(linked).long} onClick={() => setHost(true)}>
            <Icon name="host" size={16} />
            <span>{syncing(linked).short}</span>
          </button>
        ) : null}
      </nav>

      <main onClick={() => setPicked(new Set())}>
        <div className="bar">
          <h1>
            {words ? (
              'Search results'
            ) : path.length ? (
              <>
                <button type="button" onClick={() => goTo('mine')} {...intoFolder(null)}>
                  My documents
                </button>
                {path.map((f, i) => (
                  <React.Fragment key={f.id}>
                    <Icon name="chevronRight" size={13} />
                    {i < path.length - 1 ? (
                      <button type="button" onClick={() => goTo('mine', f.id)} {...intoFolder(f.id)}>
                        {f.name}
                      </button>
                    ) : (
                      <span>{f.name}</span>
                    )}
                  </React.Fragment>
                ))}
              </>
            ) : (
              label
            )}
          </h1>
          {section === 'trash' ? <small className="note">Documents are deleted after 30 days in the trash.</small> : null}
          {section === 'trash' && !words ? (
            <button type="button" className="ss-secondary-btn" onClick={() => setAsk({ kind: 'backup' })}>
              Restore from backup…
            </button>
          ) : null}
          {chosen.length > 1 ? (
            <button type="button" className="ss-secondary-btn" onClick={(e) => (e.stopPropagation(), setMenu({ x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().bottom + 3, entries: docMenu(chosen) }))}>
              {chosen.length} selected
              <Icon name="chevronDown" size={12} />
            </button>
          ) : null}
          {section === 'recent' && !words ? null : section === 'trash' ? null : (
            <label className="sort">
              Sort by
              <select className="ss-input" value={sort} onChange={(e) => setShown({ grid, sort: e.target.value as Sort })}>
                {SORTS.map(([id, text]) => (
                  <option key={id} value={id}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="views" role="group" aria-label="View">
            <button type="button" className={grid ? 'on' : ''} title="Grid view" onClick={() => setShown({ grid: true, sort })}>
              <Icon name="grid" size={16} />
            </button>
            <button type="button" className={grid ? '' : 'on'} title="List view" onClick={() => setShown({ grid: false, sort })}>
              <Icon name="panelList" size={16} />
            </button>
          </div>
        </div>

        <div className="scroll">
          {folders.length ? (
            <div className="folderlist">
              {folders.map((f) => (
                <div key={f.id} role="button" tabIndex={0} className={`folder ${over === `f:${f.id}` ? 'over' : ''}`} draggable onDragStart={dragFolder(f)} onClick={(e) => (e.stopPropagation(), goTo('mine', f.id))} onKeyDown={(e) => e.key === 'Enter' && goTo('mine', f.id)} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, entries: folderMenu(f) }))} {...intoFolder(f.id)}>
                  <Icon name="folder" size={18} />
                  <span>{f.name}</span>
                  {more(() => folderMenu(f))}
                </div>
              ))}
            </div>
          ) : null}
          {!lib ? null : docs.length === 0 ? (
            folders.length ? null : (
              <div className="empty">
                <Icon name={words ? 'search' : SECTIONS.find((s) => s.id === section)!.icon} size={34} />
                <p>{words ? `No documents match “${find.trim()}”.` : empty}</p>
                {!words && (section === 'recent' || section === 'mine') ? (
                  <div>
                    <button type="button" className="ss-primary-btn" onClick={() => setAsk({ kind: 'new' })}>
                      New document
                    </button>
                    {section === 'recent' && lib.docs.some((d) => !d.trashed) ? (
                      <button type="button" className="ss-secondary-btn" onClick={() => goTo('mine')}>
                        My documents
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          ) : grid ? (
            <div className="grid">
              {docs.map((d) => (
                <div key={d.id} {...row(d)}>
                  <a
                    href={`/d/${d.id}`}
                    tabIndex={-1}
                    aria-hidden="true"
                    draggable={false}
                    onClick={(e) => {
                      if (section === 'trash') return e.preventDefault();
                      if (e.ctrlKey || e.metaKey || e.shiftKey) return e.preventDefault();
                      e.preventDefault();
                      e.stopPropagation();
                      open(d.id);
                    }}
                  >
                    <Picture doc={d} />
                  </a>
                  <div className="text">
                    {nameOf(d)}
                    <small>
                      {live(d)}
                      {shared(d)}
                      {about(d)} {flags(d)}
                    </small>
                  </div>
                  {section === 'trash' ? null : star(d)}
                  {more(() => docMenu([d]))}
                </div>
              ))}
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th className="where">Location</th>
                  <th>{section === 'trash' ? 'Deleted' : 'Modified'}</th>
                  <th className="opened">Opened</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} {...row(d)}>
                    <td>
                      <div>
                        <Picture doc={d} />
                        {nameOf(d)}
                        {live(d)}
                        {shared(d)}
                        {flags(d)}
                      </div>
                    </td>
                    <td className="where">{placeOf(d)}</td>
                    <td>
                      {ago(section === 'trash' ? d.trashed : d.edited)}
                      {section === 'trash' ? '' : by(d)}
                    </td>
                    <td className="opened">{ago(d.opened) || 'Never'}</td>
                    <td className="acts">
                      {section === 'trash' ? null : star(d)}
                      {more(() => docMenu([d]))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>

      {busy ? (
        <div className="ss-docs-note" role="status">
          {busy}
        </div>
      ) : notice ? (
        <div className={`ss-docs-note ${notice.error ? 'error' : ''}`} role="status">
          <span>{notice.text}</span>
          {notice.undo ? (
            <button type="button" onClick={() => (notice.undo!(), setNotice(null))}>
              Undo
            </button>
          ) : null}
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ) : null}
      {over === 'files' ? <div className="ss-docs-drop">Drop files to import them</div> : null}

      {ask?.kind === 'new' ? <NewDocument folder={section === 'mine' ? folder : null} onMade={open} onError={fail} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'rename' ? <NameDialog title="Rename document" action="Rename" value={ask.doc.name} onDone={(name) => act(library.rename(ask.doc.id, name))} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'share' ? <Share id={ask.id} onError={fail} onNotice={say} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'backup' ? <RestoreBackup onDone={say} onError={fail} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'leave' ? (
        <Modal
          title={ask.docs.length === 1 ? `Remove “${ask.docs[0].name}”?` : `Remove ${ask.docs.length} documents?`}
          action="Remove"
          onAction={() => (act(Promise.all(ask.docs.map((d) => library.share(d.id, [me!.id], false)))), setAsk(null))}
          onClose={() => setAsk(null)}
        >
          <p>You will lose access until the owner shares it with you again. The document itself isn't deleted.</p>
        </Modal>
      ) : null}
      {ask?.kind === 'renameFolder' ? <NameDialog title="Rename folder" action="Rename" value={ask.folder.name} onDone={(name) => act(library.renameFolder(ask.folder.id, name))} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'newFolder' ? <NameDialog title="New folder" action="Create" value="New folder" onDone={(name) => act(library.addFolder(name, ask.parent), () => section !== 'mine' && goTo('mine', ask.parent))} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'move' && lib ? <MoveDialog folders={lib.folders} moving={ask.folders} onDone={(to) => act(library.move(ask.docs, ask.folders, to), () => setPicked(new Set()))} onClose={() => setAsk(null)} /> : null}
      {ask?.kind === 'destroy' ? (
        <Modal
          title={ask.docs.length === 1 ? `Delete “${ask.docs[0].name}” permanently?` : `Delete ${ask.docs.length} documents permanently?`}
          action="Delete"
          onAction={() => (act(library.destroy(ask.docs.map((d) => d.id))), setAsk(null))}
          onClose={() => setAsk(null)}
        >
          <p>This also deletes the file and its version history. It can't be undone.</p>
        </Modal>
      ) : null}
      {ask?.kind === 'dropFolder' ? (
        <Modal title={`Delete the folder “${ask.folder.name}”?`} action="Delete" onAction={() => (act(library.dropFolder(ask.folder.id), () => folder === ask.folder.id && goTo('mine', ask.folder.parent)), setAsk(null))} onClose={() => setAsk(null)}>
          <p>Its documents are kept and move up one folder.</p>
        </Modal>
      ) : null}
      {menu ? <ContextMenu {...menu} onClose={() => setMenu(null)} /> : null}
      {setup ? (
        <Suspense fallback={null}>
          <Settings tab={setup.tab} bar="part" onError={fail} onNotice={say} onClose={() => setSetup(null)} />
        </Suspense>
      ) : null}
    </div>
  );
};

const NameDialog: React.FC<{ title: string; action: string; value: string; onDone: (name: string) => void; onClose: () => void }> = ({ title, action, value, onDone, onClose }) => {
  const [name, setName] = useState(value);
  return (
    <Modal title={title} action={action} off={!name.trim()} onAction={() => (onDone(name.trim()), onClose())} onClose={onClose}>
      <label>
        Name
        <input className="ss-input" autoFocus maxLength={120} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </label>
    </Modal>
  );
};

const MoveDialog: React.FC<{ folders: Folder[]; moving: string[]; onDone: (to: string | null) => void; onClose: () => void }> = ({ folders, moving, onDone, onClose }) => {
  const [to, setTo] = useState<string | null>(null);
  return (
    <Modal title="Move to folder" action="Move" onAction={() => (onDone(to), onClose())} onClose={onClose}>
      <label>
        Folder
        <FolderChoice folders={folders} value={to} onPick={setTo} without={moving} />
      </label>
    </Modal>
  );
};
