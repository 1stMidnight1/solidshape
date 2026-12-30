import React, { useEffect, useRef, useState } from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { AtTab } from '../account/Presence';
import { when } from '../account/when';
import type { MenuEntry, TabItem } from '../types';

export const TAB_ICONS: Record<TabItem['type'], string> = { 'part-studio': 'part', assembly: 'assembly', 'variable-studio': 'variable', drawing: 'drawing' };

interface BottomBarProps {
  tabs: TabItem[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onAddTab: (type: TabItem['type']) => void;
  onRenameTab: (id: string, name: string) => void;
  onTabProperties: (id: string) => void;
  onExportTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onDuplicateTab: (id: string) => void;
  onImport: () => void;
  onMaterials: () => void;
  /** A drawing of the tab with this key, or of one that is still to be chosen. */
  onDraw: (key: string | null) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

const BottomBarView: React.FC<BottomBarProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onAddTab,
  onRenameTab,
  onTabProperties,
  onExportTab,
  onCloseTab,
  onDuplicateTab,
  onImport,
  onMaterials,
  onDraw,
  onOpenMenu,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** Escape takes the box away, and the blur that comes with it must keep nothing. */
  const dropped = useRef(false);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => void bar.current?.querySelector('.ss-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [activeTabId]);

  const openPlus = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.left, r.top - 268, [
      { label: 'Material library…', icon: 'appearance', tooltip: 'Your own materials, for every document', onClick: onMaterials },
      { separator: true, label: '' },
      { label: 'Create Part Studio', icon: 'cube', onClick: () => onAddTab('part-studio') },
      { label: 'Create Assembly', icon: 'assembly', onClick: () => onAddTab('assembly') },
      { label: 'Create Variable Studio', icon: 'variable', onClick: () => onAddTab('variable-studio') },
      { label: 'Create Drawing…', icon: 'drawing', onClick: () => onDraw(null) },
      { separator: true, label: '' },
      { label: 'Import…', icon: 'export', tooltip: 'STEP, STL, 3MF or OBJ, into a new Part Studio', onClick: onImport },
    ]);
  };

  return (
    <footer ref={bar} className="ss-tabbar" onWheel={(e) => !e.deltaX && !e.ctrlKey && e.currentTarget.scrollBy({ left: e.deltaY })}>
      <button type="button" className="ss-tab-plus" title="Insert new tab" onClick={openPlus}>
        <Icon name="plus" size={15} />
      </button>
      {tabs.map((tab) => {
        // Firefox gives neither clicks nor the space bar to a box inside a button.
        const Tab = renamingId === tab.id ? 'div' : 'button';
        return (
          <Tab
            key={tab.id}
            type={renamingId === tab.id ? undefined : 'button'}
            className={`ss-tab ${tab.id === activeTabId ? 'active' : ''} ${tab.twin ? 'twin' : ''}`}
            onClick={() => onSelectTab(tab.id)}
            onDoubleClick={() => {
              if (renamingId === tab.id) return;
              setDraft(tab.name);
              setRenamingId(tab.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const drawable = tab.type === 'part-studio' || tab.type === 'assembly';
              onOpenMenu(e.clientX, e.clientY - (drawable ? 131 : 105), [
                {
                  label: 'Rename',
                  onClick: () => {
                    setDraft(tab.name);
                    setRenamingId(tab.id);
                  },
                },
                { label: 'Properties…', onClick: () => onTabProperties(tab.id) },
                ...(tab.type === 'variable-studio' ? [] : [{ label: 'Export…', onClick: () => onExportTab(tab.id) }]),
                ...(drawable ? [{ label: `Create drawing of ${tab.name}…`, onClick: () => onDraw(tab.key) }] : []),
                { label: 'Duplicate', onClick: () => onDuplicateTab(tab.id) },
                {
                  label: 'Delete',
                  disabled: tabs.length <= 1,
                  danger: true,
                  // Undo does not reach across studios.
                  onClick: () => window.confirm(`Delete ${tab.name}? This cannot be undone.`) && onCloseTab(tab.id),
                },
              ]);
            }}
          >
            <Icon name={TAB_ICONS[tab.type]} size={14} />
            {renamingId === tab.id ? (
              <input
                type="text"
                autoFocus
                className="ss-inline-rename"
                value={draft}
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
                  if (next && next !== tab.name) onRenameTab(tab.id, next);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    dropped.current = true;
                    setRenamingId(null);
                  }
                }}
              />
            ) : (
              <span title={tab.twin ? `${tab.name}\nChanged on ${tab.twin.on}, ${when(tab.twin.t)}` : tab.name}>{tab.name}</span>
            )}
            <AtTab tab={tab.key} />
          </Tab>
        );
      })}
    </footer>
  );
};
export const BottomBar = steady(BottomBarView);
