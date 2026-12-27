import React from 'react';
import { Icon } from '../icons';
import type { MenuEntry, TabItem } from '../types';

interface BottomBarProps {
  tabs: TabItem[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onAddTab: (type: TabItem['type']) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onAddTab,
  onOpenMenu,
}) => {
  const openPlus = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.left, r.top - 130, [
      { label: 'Create Part Studio', onClick: () => onAddTab('part-studio') },
      {
        label: 'Create Assembly',
        disabled: true,
        tooltip: 'Post-V1 workspace (backend supported: assembly.*, joint.*)',
      },
      {
        label: 'Create Variable Studio',
        disabled: true,
        tooltip: 'Post-V1 workspace (backend supported: parameters.*)',
      },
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
        >
          <Icon name={tab.type === 'assembly' ? 'cube' : 'part'} size={14} />
          <span>{tab.name}</span>
        </button>
      ))}
    </footer>
  );
};
