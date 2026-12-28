import React from 'react';
import { Icon } from '../icons';
import { keyOf } from '../keys';

interface LeftRailProps {
  historyOpen: boolean;
  viewing: boolean;
  onHistory: () => void;
  onVersion: () => void;
  onOpenFiles: () => void;
  onDocDetails: () => void;
  onTimes: () => void;
  onTabs: () => void;
}

export const LeftRail: React.FC<LeftRailProps> = ({
  historyOpen,
  viewing,
  onHistory,
  onVersion,
  onOpenFiles,
  onDocDetails,
  onTimes,
  onTabs,
}) => (
  <aside className="ss-left-rail" aria-label="Workspace tools">
    <div className="ss-rail-group">
      <button
        type="button"
        className={`ss-rail-btn ${historyOpen ? 'active' : ''}`}
        title="Versions and history"
        onClick={onHistory}
      >
        <Icon name="history" size={17} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        disabled={viewing}
        title="Create version"
        onClick={onVersion}
      >
        <Icon name="plus" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        disabled
        title="Comments (not available in SolidCraft)"
      >
        <Icon name="comment" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title="Open and save"
        onClick={onOpenFiles}
      >
        <Icon name="folder" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title="Document details"
        onClick={onDocDetails}
      >
        <Icon name="notes" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title="Regeneration times"
        onClick={onTimes}
      >
        <Icon name="timer" size={16} />
      </button>
    </div>

    <div className="ss-rail-group">
      <button
        type="button"
        className="ss-rail-btn"
        title={`Tab manager (${keyOf('tabs')})`}
        onClick={onTabs}
      >
        <Icon name="panelList" size={16} />
      </button>
    </div>
  </aside>
);
