import React, { useState } from 'react';
import { Icon } from '../icons';
import type { MenuEntry, TabItem } from '../types';

interface BottomBarProps {
  tabs: TabItem[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onAddTab: (type: TabItem['type']) => void;
  onRenameTab: (id: string, name: string) => void;
  onCloseTab: (id: string) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onAddTab,
  onRenameTab,
  onCloseTab,
  onOpenMenu,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const openPlus = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const off = (label: string, icon: string, tooltip: string): MenuEntry => ({ label, icon, disabled: true, tooltip });
    onOpenMenu(r.left, r.top - 268, [
      off('Applications', 'customFeature', 'Cloud applications do not exist here'),
      off('Create Material Library', 'appearance', 'Not available in SolidCraft'),
      off('Create Feature Studio', 'script', 'FeatureScript does not run in SolidCraft'),
      { separator: true, label: '' },
      { label: 'Create Part Studio', icon: 'cube', onClick: () => onAddTab('part-studio') },
      off('Create Assembly', 'boolean', 'Planned: SolidCraft supports assemblies and joints'),
      off('Create Variable Studio', 'variable', 'Use the variable table in the right rail'),
      off('Create Drawing…', 'notes', 'Planned: SolidCraft supports drawings'),
      off('Create folder', 'folder', 'Planned'),
      { separator: true, label: '' },
      off('Import…', 'export', 'Planned: SolidCraft reads STEP files'),
    ]);
  };

  return (
    <footer className="ss-tabbar">
      <button type="button" className="ss-tab-plus" title="Insert new tab" onClick={openPlus}>
        <Icon name="plus" size={15} />
      </button>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`ss-tab ${tab.id === activeTabId ? 'active' : ''}`}
          onClick={() => onSelectTab(tab.id)}
          onDoubleClick={() => {
            setDraft(tab.name);
            setRenamingId(tab.id);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onOpenMenu(e.clientX, e.clientY - 76, [
              {
                label: 'Rename',
                onClick: () => {
                  setDraft(tab.name);
                  setRenamingId(tab.id);
                },
              },
              { label: 'Close tab', disabled: tabs.length <= 1, danger: true, onClick: () => onCloseTab(tab.id) },
            ]);
          }}
        >
          <Icon name={tab.type === 'assembly' ? 'cube' : 'part'} size={14} />
          {renamingId === tab.id ? (
            <input
              type="text"
              autoFocus
              className="ss-inline-rename"
              value={draft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                setRenamingId(null);
                const next = draft.trim();
                if (next && next !== tab.name) onRenameTab(tab.id, next);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setRenamingId(null);
                  const next = draft.trim();
                  if (next && next !== tab.name) onRenameTab(tab.id, next);
                }
                if (e.key === 'Escape') setRenamingId(null);
              }}
            />
          ) : (
            <span>{tab.name}</span>
          )}
        </button>
      ))}
    </footer>
  );
};
