import React, { useEffect, useRef } from 'react';
import { Icon } from '../icons';
import type { MenuEntry } from '../types';

interface ContextMenuProps {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, entries, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const left = Math.min(x, window.innerWidth - 225);
  const top = Math.min(y, window.innerHeight - Math.min(entries.length * 29 + 20, window.innerHeight * 0.72));

  return (
    <div
      ref={ref}
      className={`ss-menu ${entries[0]?.tall ? 'tools' : ''}`}
      style={{ left: Math.max(4, left), top: Math.max(4, top) }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, idx) =>
        entry.separator ? (
          <div key={`sep-${idx}`} className="ss-menu-sep" />
        ) : (
          <button
            key={entry.id || `${entry.label}-${idx}`}
            type="button"
            className="ss-menu-item"
            disabled={entry.disabled}
            title={entry.tooltip}
            style={entry.danger ? { color: 'var(--ss-error-hover)' } : undefined}
            onClick={() => {
              if (entry.disabled) return;
              entry.onClick?.();
              onClose();
            }}
          >
            <span className="ss-menu-label">
              <span className="mark">{entry.icon ? <Icon name={entry.icon} size={18} /> : entry.checked ? <Icon name="check" size={13} /> : null}</span>
              <span>{entry.label}</span>
            </span>
            {entry.shortcut ? <span className="ss-menu-meta">{entry.shortcut}</span> : null}
          </button>
        )
      )}
    </div>
  );
};
