import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

  return (
    <div ref={ref} onContextMenu={(e) => e.preventDefault()}>
      <Panel entries={entries} onClose={onClose} place={(w, h) => [Math.min(x, window.innerWidth - w - 4), Math.min(y, window.innerHeight - h - 4)]} />
    </div>
  );
};

/** One list. An entry with a list of its own opens it beside itself. */
const Panel: React.FC<{ entries: MenuEntry[]; onClose: () => void; place: (w: number, h: number) => [x: number, y: number] }> = ({ entries, onClose, place }) => {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ at: number; row: DOMRect } | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const [x, y] = place(el.offsetWidth, el.offsetHeight);
    el.style.left = `${Math.max(4, x)}px`;
    el.style.top = `${Math.max(4, y)}px`;
  });
  const inner = open && entries[open.at]?.menu;

  return (
    <>
      <div ref={box} role="menu" className={`ss-menu ${entries[0]?.tall ? 'tools' : ''}`}>
        {entries.map((entry, idx) => {
          if (entry.separator) return <div key={`sep-${idx}`} className="ss-menu-sep" />;
          const show = (e: React.SyntheticEvent) => setOpen(entry.menu && !entry.disabled ? { at: idx, row: e.currentTarget.getBoundingClientRect() } : null);
          return (
            <button
              key={entry.id || `${entry.label}-${idx}`}
              type="button"
              role="menuitem"
              className={`ss-menu-item ${open?.at === idx ? 'open' : ''}`}
              disabled={entry.disabled}
              title={entry.tooltip}
              aria-haspopup={entry.menu ? 'menu' : undefined}
              aria-expanded={entry.menu ? open?.at === idx : undefined}
              style={entry.danger ? { color: 'var(--ss-error-hover)' } : undefined}
              onMouseEnter={show}
              onClick={(e) => {
                if (entry.menu) return show(e);
                entry.onClick?.();
                onClose();
              }}
            >
              <span className="ss-menu-label">
                <span className="mark">{entry.icon ? <Icon name={entry.icon} size={18} /> : entry.checked ? <Icon name="check" size={13} /> : null}</span>
                <span>{entry.label}</span>
              </span>
              {entry.menu ? <i className="more" /> : entry.shortcut ? <span className="ss-menu-meta">{entry.shortcut}</span> : null}
            </button>
          );
        })}
      </div>
      {inner ? (
        <Panel
          key={open.at}
          entries={inner}
          onClose={onClose}
          // To the left where the right has no room.
          place={(w, h) => [open.row.right + w + 4 > window.innerWidth ? open.row.left - w : open.row.right, Math.min(open.row.top - 5, window.innerHeight - h - 4)]}
        />
      ) : null}
    </>
  );
};
