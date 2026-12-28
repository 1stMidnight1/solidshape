import React, { useEffect, useRef, useState } from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import type { MenuEntry, TabFolder, TabItem } from '../types';

export const TAB_ICONS: Record<TabItem['type'], string> = { 'part-studio': 'part', assembly: 'assembly', 'variable-studio': 'variable', drawing: 'drawing' };

interface BottomBarProps {
  tabs: TabItem[];
  folders: TabFolder[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onAddTab: (type: TabItem['type']) => void;
  onRenameTab: (id: string, name: string) => void;
  onTabProperties: (id: string) => void;
  onExportTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onDuplicateTab: (id: string) => void;
  onImport: () => void;
  /** Moves tabs, before another one (null: to the end) or into a folder (null: out of it). */
  onArrange: (ids: string[], to: { before?: string | null; folder?: string | null }) => void;
  /** Makes a folder with these tabs in it and gives its id. */
  onAddFolder: (ids: string[]) => Promise<string | null>;
  onRenameFolder: (id: string, name: string) => void;
  onUnpackFolder: (id: string) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

const BottomBarView: React.FC<BottomBarProps> = (p) => {
  const { tabs, folders, activeTabId, onOpenMenu } = p;
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** Escape takes the box away, and the blur that comes with it must keep nothing. */
  const dropped = useRef(false);
  /** The folder whose tabs are listed. */
  const [inside, setInside] = useState<string | null>(null);
  /** Where a dragged tab would land: "<tab" before it, ">tab" after it, "+folder" in it, "+" out of the folder. */
  const [target, setTarget] = useState<string | null>(null);
  const dragged = useRef(false);
  const bar = useRef<HTMLElement>(null);

  const active = tabs.find((t) => t.id === activeTabId);
  const home = active?.folder ?? null;
  useEffect(() => setInside(home), [activeTabId, home]);
  const folder = folders.find((f) => f.id === inside) ?? null;
  const listed = tabs.filter((t) => (t.folder ?? null) === (folder?.id ?? null));

  const rename = (id: string, name: string) => {
    setDraft(name);
    setRenamingId(id);
  };
  const pack = (ids: string[]) =>
    void p.onAddFolder(ids).then((id) => {
      if (id) rename(id, '');
    });

  const openPlus = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const off = (label: string, icon: string, tooltip: string): MenuEntry => ({ label, icon, disabled: true, tooltip });
    onOpenMenu(r.left, r.top - 268, [
      off('Applications', 'customFeature', 'Cloud applications do not exist here'),
      off('Create Material Library', 'appearance', 'Not available in SolidCraft'),
      off('Create Feature Studio', 'script', 'FeatureScript does not run in SolidCraft'),
      { separator: true, label: '' },
      { label: 'Create Part Studio', icon: 'cube', onClick: () => p.onAddTab('part-studio') },
      off('Create Assembly', 'boolean', 'Planned: SolidCraft supports assemblies and joints'),
      off('Create Variable Studio', 'variable', 'Use the variable table in the right rail'),
      off('Create Drawing…', 'notes', 'Planned: SolidCraft supports drawings'),
      { label: 'Create folder', icon: 'folder', disabled: Boolean(folder), tooltip: folder ? 'Folders cannot hold folders' : undefined, onClick: () => pack([]) },
      { separator: true, label: '' },
      { label: 'Import…', icon: 'export', tooltip: 'STEP, STL, 3MF or OBJ, into a new Part Studio', onClick: p.onImport },
    ]);
  };

  const tabMenu = (tab: TabItem): MenuEntry[] => [
    { label: 'Rename', onClick: () => rename(tab.id, tab.name) },
    { label: 'Properties…', onClick: () => p.onTabProperties(tab.id) },
    { label: 'Export…', onClick: () => p.onExportTab(tab.id) },
    { label: 'Duplicate', onClick: () => p.onDuplicateTab(tab.id) },
    { separator: true, label: '' },
    ...folders.filter((f) => f.id !== tab.folder).map((f): MenuEntry => ({ label: `Move to ${f.name}`, icon: 'folder', onClick: () => p.onArrange([tab.id], { folder: f.id }) })),
    { label: 'Move to new folder', icon: 'folderAdd', onClick: () => pack([tab.id]) },
    ...(tab.folder ? [{ label: 'Move out of folder', onClick: () => p.onArrange([tab.id], { folder: null }) }] : []),
    { separator: true, label: '' },
    {
      label: 'Delete',
      disabled: tabs.length <= 1,
      danger: true,
      // Undo does not reach across studios.
      onClick: () => window.confirm(`Delete ${tab.name}? This cannot be undone.`) && p.onCloseTab(tab.id),
    },
  ];

  const startDrag = (e: React.PointerEvent, tab: TabItem) => {
    if (e.button !== 0 || renamingId) return;
    const x0 = e.clientX;
    let to: string | null = null;
    let on = false;
    const move = (ev: PointerEvent) => {
      if (!on && Math.abs(ev.clientX - x0) < 6) return;
      on = true;
      to = null;
      for (const el of bar.current?.querySelectorAll<HTMLElement>('[data-tab], [data-folder]') ?? []) {
        const r = el.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right) continue;
        if (el.dataset.folder != null) to = `+${el.dataset.folder}`;
        else if (el.dataset.tab !== tab.id) to = `${ev.clientX < r.left + r.width / 2 ? '<' : '>'}${el.dataset.tab}`;
      }
      setTarget(to);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setTarget(null);
      if (!on) return;
      dragged.current = true;
      window.setTimeout(() => (dragged.current = false), 0);
      if (!to) return;
      const id = to.slice(1);
      if (to[0] === '+') return p.onArrange([tab.id], { folder: id || null });
      const at = tabs.findIndex((t) => t.id === id) + (to[0] === '>' ? 1 : 0);
      const next = tabs.slice(at).find((t) => t.id !== tab.id);
      if (next !== tabs[tabs.indexOf(tab) + 1]) p.onArrange([tab.id], { before: next?.id ?? null });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const nameOf = (id: string, name: string, commit: (n: string) => void) =>
    renamingId === id ? (
      <input
        type="text"
        autoFocus
        className="ss-inline-rename"
        value={draft}
        placeholder={name}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => {
          dropped.current = false;
          e.target.select();
        }}
        onBlur={() => {
          setRenamingId(null);
          if (dropped.current) return;
          const next = draft.trim();
          if (next && next !== name) commit(next);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          // A key for a button would press it.
          if (e.key === ' ') {
            e.preventDefault();
            const at = e.currentTarget.selectionStart ?? draft.length;
            setDraft(`${draft.slice(0, at)} ${draft.slice(e.currentTarget.selectionEnd ?? at)}`);
          }
          if (e.key === 'Escape') {
            dropped.current = true;
            setRenamingId(null);
          }
        }}
      />
    ) : (
      <span>{name}</span>
    );

  return (
    <footer className="ss-tabbar" ref={bar}>
      <button type="button" className="ss-tab-plus" title="Insert new tab" onClick={openPlus}>
        <Icon name="plus" size={15} />
      </button>
      {folder ? (
        <button type="button" data-folder="" className={`ss-tab folder ${target === '+' ? 'into' : ''}`} title="Back to all tabs" onClick={() => setInside(null)}>
          <Icon name="chevronLeft" size={14} />
          <span>{folder.name}</span>
        </button>
      ) : (
        folders.map((f) => {
          const held = tabs.filter((t) => t.folder === f.id);
          return (
            <button
              key={f.id}
              type="button"
              data-folder={f.id}
              className={`ss-tab folder ${target === `+${f.id}` ? 'into' : ''} ${f.id === home ? 'active' : ''}`}
              title={held.length ? held.map((t) => t.name).join(', ') : 'Empty'}
              onClick={() => renamingId !== f.id && setInside(f.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                onOpenMenu(e.clientX, e.clientY - 105, [
                  { label: 'Open', onClick: () => setInside(f.id) },
                  { label: 'Rename', onClick: () => rename(f.id, f.name) },
                  { separator: true, label: '' },
                  { label: held.length ? 'Unpack folder' : 'Delete', danger: !held.length, onClick: () => p.onUnpackFolder(f.id) },
                ]);
              }}
            >
              <Icon name="folder" size={14} />
              {nameOf(f.id, f.name, (n) => p.onRenameFolder(f.id, n))}
              <small>{held.length}</small>
            </button>
          );
        })
      )}
      {listed.map((tab) => (
        <button
          key={tab.id}
          type="button"
          data-tab={tab.id}
          className={`ss-tab ${tab.id === activeTabId ? 'active' : ''} ${target === `<${tab.id}` ? 'before' : target === `>${tab.id}` ? 'after' : ''}`}
          onPointerDown={(e) => startDrag(e, tab)}
          onClick={() => !dragged.current && p.onSelectTab(tab.id)}
          onDoubleClick={() => rename(tab.id, tab.name)}
          onContextMenu={(e) => {
            e.preventDefault();
            onOpenMenu(e.clientX, e.clientY - 105, tabMenu(tab));
          }}
        >
          <Icon name={TAB_ICONS[tab.type]} size={14} />
          {nameOf(tab.id, tab.name, (n) => p.onRenameTab(tab.id, n))}
        </button>
      ))}
    </footer>
  );
};
export const BottomBar = steady(BottomBarView);
