import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { NO_MODEL, SHORTCUTS, isOffered, keyOf, type Shortcut } from '../keys';
import { iconOf } from '../toolbars';
import { useOnTop } from './onTop';

interface SearchPaletteProps {
  place: Shortcut['section'];
  onClose: () => void;
  onAction: (id: string) => void;
}

/** Keys for things that are pointless to look up here. */
const NOT_HERE = /^(accept|acceptRepeat|cancel|search|toolbar|selectOther|bar(Up|Down)|(turn|coarse|fine|pan)(Left|Right|Up|Down)|clear|tangentArc)$/;

export const SearchPalette: React.FC<SearchPaletteProps> = ({ place, onClose, onAction }) => {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useOnTop(box, onClose);
  useEffect(() => void box.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }), [at]);
  const q = query.trim().toLowerCase();
  // What fits the moment comes first, then what starts with the words typed.
  const order: Array<Shortcut['section']> = place === 'Sketch' ? ['Sketch', 'Part Studio', 'General', '3D view'] : [place, 'General', '3D view'];
  const filtered = SHORTCUTS.filter((s) => order.includes(s.section) && isOffered(s.id) && (place !== 'Drawing' || !NO_MODEL(s)) && !NOT_HERE.test(s.id) && `${s.label} ${s.group}`.toLowerCase().includes(q)).sort(
    (a, b) => Number(b.label.toLowerCase().startsWith(q)) - Number(a.label.toLowerCase().startsWith(q)) || Number(b.label.toLowerCase().includes(q)) - Number(a.label.toLowerCase().includes(q)) || order.indexOf(a.section) - order.indexOf(b.section)
  );
  const go = (s: Shortcut) => {
    onAction(s.id);
    onClose();
  };

  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div ref={box} className="ss-palette" role="dialog" aria-label="Search tools" onMouseDown={(e) => e.stopPropagation()}>
        <input
          type="text"
          autoFocus
          placeholder="Search tools & commands…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && filtered[at]) go(filtered[at]);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + filtered.length) % Math.max(1, filtered.length));
            }
          }}
        />
        <div className="ss-palette-list">
          {filtered.map((item, i) => (
            <button key={item.id} type="button" className={`ss-menu-item ${i === at ? 'on' : ''}`} onPointerMove={() => setAt(i)} onClick={() => go(item)}>
              <span className="ss-menu-label">
                <span className="mark">{iconOf(item.id) ? <Icon name={iconOf(item.id)!} size={17} /> : null}</span>
                <span>{item.label}</span>
              </span>
              <span className="ss-menu-meta">{keyOf(item.id) || item.group}</span>
            </button>
          ))}
          {filtered.length ? null : <p className="ss-panel-note">No matching tools.</p>}
        </div>
      </div>
    </div>
  );
};
