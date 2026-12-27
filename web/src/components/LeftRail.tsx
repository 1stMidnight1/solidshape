import React from 'react';
import { Icon } from '../icons';

interface LeftRailProps {
  onOpenFiles: () => void;
  onDocDetails: () => void;
  onOpenMassProps: () => void;
  onToast: (msg: string) => void;
}

export const LeftRail: React.FC<LeftRailProps> = ({
  onOpenFiles,
  onDocDetails,
  onOpenMassProps,
  onToast,
}) => (
  <aside className="ss-left-rail" aria-label="Workspace tools">
    <div className="ss-rail-group">
      <button
        type="button"
        className="ss-rail-btn"
        title="Documents & History (.sc files)"
        onClick={onOpenFiles}
      >
        <Icon name="history" size={17} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        disabled
        title="Create Version / Branch — cloud SaaS feature (post-V1 gap)"
      >
        <Icon name="plus" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        disabled
        title="Comments — cloud collaboration feature (post-V1 gap)"
      >
        <Icon name="comment" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title="Document Details & Notes"
        onClick={onDocDetails}
      >
        <Icon name="notes" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title="Regeneration & Mass Properties"
        onClick={onOpenMassProps}
      >
        <Icon name="timer" size={16} />
      </button>
    </div>

    <div className="ss-rail-group">
      <button
        type="button"
        className="ss-rail-btn"
        title="Tab Manager"
        onClick={() => onToast('Use the bottom tab bar to switch or create Part Studios')}
      >
        <Icon name="panelList" size={16} />
      </button>
    </div>
  </aside>
);
