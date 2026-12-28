import React, { useRef, useState } from 'react';
import { Icon } from '../icons';
import { keyOf } from '../keys';
import type { MenuEntry } from '../types';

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
  onOpenSettings: () => void;
  onHelp: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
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
  onOpenSettings,
  onHelp,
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
      { label: 'Rename document', onClick: () => { setDraft(docName); setEditing(true); } },
      { label: 'Document details…', shortcut: keyOf('docDetails'), onClick: onDocDetails },
      { label: `Workspace units: ${units.toUpperCase()}`, shortcut: keyOf('units'), onClick: onToggleUnits },
      { separator: true, label: '' },
      { label: 'Export STEP / STL / 3MF / OBJ…', shortcut: keyOf('export'), onClick: onExport },
      { label: 'Copy workspace…', disabled: true, tooltip: 'Use Open / Save As to make a copy' },
      { label: 'Switch to view only mode', disabled: true, tooltip: 'Not available' },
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
            onClick={() => { setDraft(docName); setEditing(true); }}
          >
            {docName}
            {dirty ? ' *' : ''}
          </button>
        )}

        <span className="ss-branch-badge" title="Active workspace">Main</span>
      </div>

      <div className="ss-topbar-right">
        <span
          className="ss-engine-pill"
          title={connected ? `Connected to SolidCraft v${engineVersion} compute host (${units})` : 'Reconnecting…'}
        >
          <span className={`ss-dot ${connected ? '' : 'offline'}`} />
          {units}
        </span>

        <button type="button" className="ss-secondary-btn" title="Save project (.sc)" onClick={onSaveQuick}>
          <Icon name="save" size={14} />
          Save
        </button>

        <button type="button" className="ss-primary-btn" title="Export STEP, STL, 3MF, or OBJ" onClick={onExport}>
          <Icon name="export" size={14} />
          Export
        </button>

        <button type="button" className="ss-icon-btn" title="Settings & Themes" onClick={onOpenSettings}>
          <Icon name="settings" size={17} />
        </button>
      </div>
    </header>
  );
};
