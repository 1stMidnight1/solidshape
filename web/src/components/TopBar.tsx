import React, { useState } from 'react';
import { Icon } from '../icons';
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
  onToast: (msg: string) => void;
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
  onToast,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(docName);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== docName) onRename(trimmed);
  };

  const openHamburger = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.left, r.bottom + 2, [
      { label: 'New document', shortcut: 'Ctrl+N', onClick: onNew },
      { label: 'Open / Save As…', shortcut: 'Ctrl+O', onClick: onOpenSave },
      { label: 'Save', shortcut: 'Ctrl+S', onClick: onSaveQuick },
      { separator: true, label: '' },
      { label: 'Rename document', onClick: () => { setDraft(docName); setEditing(true); } },
      { label: 'Document details…', onClick: onDocDetails },
      {
        label: `Workspace units: ${units.toUpperCase()}`,
        tooltip: 'Default is metric (mm, deg, g)',
        onClick: onToggleUnits,
      },
      { separator: true, label: '' },
      { label: 'Export STEP / STL / 3MF / OBJ…', onClick: onExport },
      {
        label: 'Copy workspace…',
        disabled: true,
        tooltip: 'Git/branching workspaces are cloud-only (post-V1 gap)',
      },
      {
        label: 'Switch to view only mode',
        disabled: true,
        tooltip: 'Post-V1 feature',
      },
      { separator: true, label: '' },
      {
        label: 'Print…',
        onClick: () => window.print(),
      },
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
            className="ss-doc-title-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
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
          title={connected ? `Connected to SolidCraft v${engineVersion} compute host` : 'Reconnecting to server…'}
        >
          <span className={`ss-dot ${connected ? '' : 'offline'}`} />
          {connected ? `SolidCraft ${engineVersion} · ${units}` : 'Disconnected'}
        </span>

        <button
          type="button"
          className="ss-secondary-btn"
          title="Save project (.sc)"
          onClick={onSaveQuick}
        >
          <Icon name="save" size={14} />
          Save
        </button>

        <button
          type="button"
          className="ss-primary-btn"
          title="Export STEP, STL, 3MF, or OBJ"
          onClick={onExport}
        >
          <Icon name="export" size={14} />
          Export
        </button>

        <button
          type="button"
          className="ss-icon-btn"
          title="Settings & custom themes (planned post-V1)"
          onClick={() => onToast('Custom theme / color picker arrives post-V1 (all CSS tokens are already wired!)')}
        >
          <Icon name="settings" size={17} />
        </button>
      </div>
    </header>
  );
};
