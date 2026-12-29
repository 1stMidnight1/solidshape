import React, { useRef, useState } from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { keyOf, tipOf } from '../keys';
import type { MenuEntry, TabItem } from '../types';
import { AccountButton } from '../account/AccountButton';
import { Presence } from '../account/Presence';
import { Devices } from './Devices';

interface TopBarProps {
  docName: string;
  units: string;
  connected: boolean;
  engineVersion: string;
  onRename: (name: string) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onNew: () => void;
  onDocuments: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onTrash: () => void;
  onExport: () => void;
  onDocDetails: () => void;
  onToggleUnits: () => void;
  onHelp: () => void;
  host: boolean;
  onHost: (open: boolean) => void;
  onSettings: () => void;
  onAccount: () => void;
  onShare: () => void;
  tabs: TabItem[];
  /** Goes to the tab with this key. */
  onGo: (key: string) => void;
  onError: (e: unknown) => void;
}

const TopBarView: React.FC<TopBarProps> = ({
  docName,
  units,
  connected,
  engineVersion,
  onRename,
  onOpenMenu,
  onNew,
  onDocuments,
  onCopy,
  onDownload,
  onTrash,
  onExport,
  onDocDetails,
  onToggleUnits,
  onHelp,
  host,
  onHost,
  onSettings,
  onAccount,
  onShare,
  tabs,
  onGo,
  onError,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(docName);
  /** Escape takes the box away, and the blur that comes with it must keep nothing. */
  const dropped = useRef(false);

  const commit = () => {
    setEditing(false);
    if (dropped.current) return;
    const trimmed = draft.trim();
    if (trimmed && trimmed !== docName) onRename(trimmed);
  };

  const openHamburger = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.left, r.bottom + 2, [
      { label: 'New document…', shortcut: keyOf('newDoc'), onClick: onNew },
      { label: 'Documents', shortcut: keyOf('openFile'), onClick: onDocuments },
      { separator: true, label: '' },
      { label: 'Rename document', onClick: () => { setDraft(docName); setEditing(true); } },
      { label: 'Duplicate document', onClick: onCopy },
      { label: 'Share…', onClick: onShare },
      { label: 'Document details…', shortcut: keyOf('docDetails'), onClick: onDocDetails },
      { label: `Workspace units: ${units.toUpperCase()}`, shortcut: keyOf('units'), onClick: onToggleUnits },
      { separator: true, label: '' },
      { label: 'Export…', shortcut: keyOf('export'), onClick: onExport },
      { label: 'Download document', onClick: onDownload },
      { label: 'Switch to view only mode', disabled: true, tooltip: 'Not available' },
      { separator: true, label: '' },
      { label: 'Move to trash', danger: true, onClick: onTrash },
      { separator: true, label: '' },
      { label: 'Settings…', shortcut: keyOf('settings'), onClick: onSettings },
      { label: 'Keyboard shortcuts', shortcut: keyOf('help'), onClick: onHelp },
    ]);
  };

  return (
    <header className="ss-topbar">
      <div className="ss-topbar-left">
        <a
          className="ss-brand"
          href="/"
          title={tipOf('Documents', 'openFile')}
        >
          <Icon name="brand" size={22} />
          <span>solidshape</span>
        </a>
        <button type="button" className="ss-icon-btn" title="Document menu" onClick={openHamburger}>
          <Icon name="menu" size={18} />
        </button>

        {editing ? (
          <input
            type="text"
            autoFocus
            onFocus={(e) => {
              dropped.current = false;
              e.target.select();
            }}
            className="ss-doc-title-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                dropped.current = true;
                setEditing(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="ss-doc-title-btn"
            title="Click to rename document"
            onClick={() => { setDraft(docName); setEditing(true); }}
          >
            {docName}
          </button>
        )}

        <span className="ss-branch-badge" title="Active workspace">Main</span>
      </div>

      <div className="ss-topbar-right">
        <Presence tabs={tabs} onGo={onGo} />
        <button type="button" className="ss-secondary-btn ss-share-btn" title="Share document" onClick={onShare}>
          <Icon name="people" size={15} />
          <span>Share</span>
        </button>
        <Devices connected={connected} engine={`SolidCraft ${engineVersion}`} open={host} onOpen={onHost} settingsKey={keyOf('settings')} onSettings={onSettings} onError={onError} />
        <AccountButton onMenu={onOpenMenu} onAccount={onAccount} onSettings={onSettings} onError={onError} />
      </div>
    </header>
  );
};
export const TopBar = steady(TopBarView);
