import React, { useState } from 'react';
import { FEATURES } from '../features/defs';
import { Icon } from '../icons';
import { NO_MODEL, SHORTCUTS, keyOf, type Shortcut } from '../keys';
import type { DialogKind } from '../types';

interface SearchPaletteProps {
  place: Shortcut['section'];
  onClose: () => void;
  onAction: (id: string) => void;
}

/** Keys for things that are pointless to look up here. */
const NOT_HERE = /^(accept|acceptRepeat|cancel|search|toolbar|selectOther|bar(Up|Down)|(turn|coarse|fine|pan)(Left|Right|Up|Down)|clear|tangentArc)$/;

const ICONS: Record<string, string> = { insertView: 'viewInsert', projectedView: 'viewProjected', auxiliaryView: 'viewAuxiliary', sectionView: 'section', detailView: 'viewDetail', drawDimension: 'dimension', modelDimensions: 'modelDimension', tolerance: 'tolerance', geometricTolerance: 'gdtFrame', datum: 'datum', surfaceFinish: 'surfaceFinish', note: 'note', centerMark: 'centerMark', centerLine: 'centerLine', balloon: 'balloon', partsList: 'bom', addSheet: 'sheetAdd' };
const iconOf = (s: Shortcut) => ICONS[s.id] ?? (s.id === 'sketch' ? 'sketch' : FEATURES[s.id as DialogKind]?.icon);

export const SearchPalette: React.FC<SearchPaletteProps> = ({ place, onClose, onAction }) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  // What fits the moment comes first, then what starts with the words typed.
  const order: Array<Shortcut['section']> = place === 'Sketch' ? ['Sketch', 'Part Studio', 'General', '3D view'] : [place, 'General', '3D view'];
  const filtered = SHORTCUTS.filter((s) => order.includes(s.section) && (place !== 'Drawing' || !NO_MODEL(s)) && !NOT_HERE.test(s.id) && `${s.label} ${s.group}`.toLowerCase().includes(q)).sort(
    (a, b) => Number(b.label.toLowerCase().startsWith(q)) - Number(a.label.toLowerCase().startsWith(q)) || Number(b.label.toLowerCase().includes(q)) - Number(a.label.toLowerCase().includes(q)) || order.indexOf(a.section) - order.indexOf(b.section)
  );

  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div className="ss-palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          type="text"
          autoFocus
          placeholder="Search tools & commands…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && filtered[0]) {
              onAction(filtered[0].id);
              onClose();
            }
          }}
        />
        <div className="ss-palette-list">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              className="ss-menu-item"
              onClick={() => {
                onAction(item.id);
                onClose();
              }}
            >
              <span className="ss-menu-label">
                <span className="mark">{iconOf(item) ? <Icon name={iconOf(item)!} size={17} /> : null}</span>
                <span>{item.label}</span>
              </span>
              <span className="ss-menu-meta">{keyOf(item.id) || item.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
