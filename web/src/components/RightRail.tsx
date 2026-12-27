import React from 'react';
import { Icon } from '../icons';
import type { DialogKind } from '../types';

interface RightRailProps {
  activeDialog: DialogKind | null;
  onOpenDialog: (kind: DialogKind) => void;
}

export const RightRail: React.FC<RightRailProps> = ({ activeDialog, onOpenDialog }) => (
  <aside className="ss-right-rail" aria-label="Studio panels">
    <button
      type="button"
      className={`ss-right-rail-btn ${activeDialog === 'appearances' ? 'active' : ''}`}
      title="Appearances"
      onClick={() => onOpenDialog('appearances')}
    >
      <Icon name="appearance" size={16} />
    </button>
    <button
      type="button"
      className="ss-right-rail-btn"
      disabled
      title="Configurations table — post-V1 (backend supported: config.*)"
    >
      <Icon name="config" size={16} />
    </button>
    <button
      type="button"
      className="ss-right-rail-btn"
      disabled
      title="Custom feature scripts — FeatureScript incompatible (SolidCraft uses Rhai/TS/WASM plugins)"
    >
      <Icon name="script" size={16} />
    </button>
    <button
      type="button"
      className="ss-right-rail-btn"
      disabled
      title="Model-Based Definition (MBD) — post-V1 gap (RFC 0025)"
    >
      <Icon name="cube" size={16} />
    </button>
    <button
      type="button"
      className={`ss-right-rail-btn ${activeDialog === 'variables' ? 'active' : ''}`}
      title="Variable Table (Parameters)"
      onClick={() => onOpenDialog('variables')}
    >
      <Icon name="variable" size={16} />
    </button>
  </aside>
);
