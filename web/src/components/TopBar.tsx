import React, { useRef, useState } from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { keyOf } from '../keys';
import type { MenuEntry } from '../types';
import { Devices, type DeviceMenu } from './Devices';
import type { SavedThemeConfig } from '../themes';

interface TopBarProps {
  docName: string;
  dirty: boolean;
  units: string;
  connected: boolean;
  engineVersion: string;
  onRename: (name: string) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onNew: () => void;
  onOpenSave: () => void;
  onSaveQuick: () => void;
  onExport: () => void;
  onDocDetails: () => void;
  onToggleUnits: () => void;
  onHelp: () => void;
  projectsDir: string;
  device: DeviceMenu;
  onDevice: (m: DeviceMenu) => void;
  theme: SavedThemeConfig;
  onTheme: (cfg: SavedThemeConfig) => void;
  onError: (m: string) => void;
  /** This window only looks. */
  viewOnly: boolean;
  onViewOnly: (on: boolean) => void;
}

const TopBarView: React.FC<TopBarProps> = ({
  docName,
  dirty,
  units,
  connected,
  engineVersion,
  onRename,
  onOpenMenu,
  onNew,
  onOpenSave,
  onSaveQuick,
  onExport,
  onDocDetails,
  onToggleUnits,
  onHelp,
  projectsDir,
  device,
  onDevice,
  theme,
  onTheme,
  onError,
  viewOnly,
  onViewOnly,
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
      { label: 'New document', shortcut: keyOf('newDoc'), onClick: onNew },
      { label: 'Open / Save As…', shortcut: keyOf('openFile'), onClick: onOpenSave },
      { label: 'Save', shortcut: keyOf('save'), onClick: onSaveQuick },
      { separator: true, label: '' },
      { label: 'Rename document', disabled: viewOnly, onClick: () => { setDraft(docName); setEditing(true); } },
      { label: 'Document details…', shortcut: keyOf('docDetails'), onClick: onDocDetails },
      { label: `Workspace units: ${units.toUpperCase()}`, shortcut: keyOf('units'), onClick: onToggleUnits },
      { separator: true, label: '' },
      { label: 'Export…', shortcut: keyOf('export'), onClick: onExport },
      { label: 'Copy workspace…', tooltip: 'Save it under another name', onClick: onOpenSave },
      { label: viewOnly ? 'Leave view only mode' : 'Switch to view only mode', tooltip: 'For this window; ?view at the end of the address opens one like that', onClick: () => onViewOnly(!viewOnly) },
      { separator: true, label: '' },
      { label: 'Keyboard shortcuts', shortcut: keyOf('help'), onClick: onHelp },
    ]);
  };

  return (
    <header className="ss-topbar">
      <div className="ss-topbar-left">
        <div className="ss-brand" title="solidshape — Part Studio">
          <Icon name="brand" size={22} />
          <span>solidshape</span>
        </div>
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
            disabled={viewOnly}
            onClick={() => { setDraft(docName); setEditing(true); }}
          >
            {docName}
            {dirty ? ' *' : ''}
          </button>
        )}

        <span className="ss-branch-badge" title="Active workspace">Main</span>
        {viewOnly ? (
          <button type="button" className="ss-view-only" title="Nothing can be changed in this window. Click to edit again." onClick={() => onViewOnly(false)}>
            <Icon name="eye" size={14} />
            View only
          </button>
        ) : null}
      </div>

      <Devices connected={connected} engine={`SolidCraft ${engineVersion}`} projectsDir={projectsDir} menu={device} onMenu={onDevice} theme={theme} onTheme={onTheme} onKeys={onHelp} onError={onError} />
    </header>
  );
};
export const TopBar = steady(TopBarView);
