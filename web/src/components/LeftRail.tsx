import React from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { tipOf } from '../keys';

interface LeftRailProps {
  historyOpen: boolean;
  commentsOpen: boolean;
  /** Comments nobody has resolved. */
  comments: number;
  viewing: boolean;
  onHistory: () => void;
  onComments: () => void;
  onVersion: () => void;
  onOpenFiles: () => void;
  onDocDetails: () => void;
  onTimes: () => void;
  onTabs: () => void;
}

const LeftRailView: React.FC<LeftRailProps> = ({
  historyOpen,
  commentsOpen,
  comments,
  viewing,
  onHistory,
  onComments,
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
        title={tipOf('Versions and history', 'history')}
        onClick={onHistory}
      >
        <Icon name="history" size={17} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        disabled={viewing}
        title={tipOf('Create version', 'version')}
        onClick={onVersion}
      >
        <Icon name="plus" size={16} />
      </button>
      <button
        type="button"
        className={`ss-rail-btn ${commentsOpen ? 'active' : ''}`}
        title={tipOf(comments ? `Comments (${comments} open)` : 'Comments', 'comments')}
        onClick={onComments}
      >
        <Icon name="comment" size={16} />
        {comments ? <i className="count">{comments}</i> : null}
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title={tipOf('Open and save', 'openFile')}
        onClick={onOpenFiles}
      >
        <Icon name="folder" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title={tipOf('Document details', 'docDetails')}
        onClick={onDocDetails}
      >
        <Icon name="notes" size={16} />
      </button>
      <button
        type="button"
        className="ss-rail-btn"
        title={tipOf('Regeneration times', 'times')}
        onClick={onTimes}
      >
        <Icon name="timer" size={16} />
      </button>
    </div>

    <div className="ss-rail-group">
      <button
        type="button"
        className="ss-rail-btn"
        title={tipOf('Tab manager', 'tabs')}
        onClick={onTabs}
      >
        <Icon name="panelList" size={16} />
      </button>
    </div>
  </aside>
);
export const LeftRail = steady(LeftRailView);
