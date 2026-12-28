import React, { useState } from 'react';
import { FEATURES } from '../features/defs';
import { Icon } from '../icons';
import { keyOf } from '../keys';
import type { DialogKind } from '../types';

interface SearchPaletteProps {
  onClose: () => void;
  onSelect: (kind: DialogKind) => void;
  onAction: (id: string) => void;
}

interface Entry {
  label: string;
  group: string;
  icon?: string;
  kind?: DialogKind;
  action?: string;
  hint?: string;
}
const tools: Entry[] = Object.entries(FEATURES)
  .filter(([, d]) => d)
  .map(([kind, d]) => ({ label: d!.title, group: 'Feature', icon: d!.icon, kind: kind as DialogKind, hint: keyOf(kind) }))
  .sort((a, b) => a.label.localeCompare(b.label));
const panel = (label: string, kind: DialogKind, id?: string): Entry => ({ label, group: 'Panel', kind, hint: id && keyOf(id) });
const action = (label: string, id: string): Entry => ({ label, group: 'View', action: id, hint: keyOf(id) });
const PALETTE_ITEMS: Entry[] = [
  { label: 'Sketch', group: 'Feature', icon: 'sketch', kind: 'sketch', hint: keyOf('sketch') },
  ...tools,
  panel('Variable table', 'variables'),
  panel('Appearances', 'appearances'),
  panel('Measure', 'measure', 'measure'),
  panel('Mass and section properties', 'massProps'),
  panel('Section view', 'sectionView', 'section'),
  panel('Regeneration times', 'times'),
  panel('Export', 'export'),
  panel('Open and save', 'openSave', 'openFile'),
  panel('Settings', 'settings'),
  action('Zoom to fit', 'fit'),
  action('Zoom to window', 'zoomWindow'),
  action('View normal to', 'normal'),
  action('Isometric view', 'iso'),
  action('Hide/show planes', 'togglePlanes'),
  action('Hide/show sketches', 'toggleSketches'),
  action('Keyboard shortcuts', 'help'),
  action('Tab manager', 'tabs'),
];

export const SearchPalette: React.FC<SearchPaletteProps> = ({ onClose, onSelect, onAction }) => {
  const [query, setQuery] = useState('');
  const filtered = PALETTE_ITEMS.filter((i) =>
    `${i.label} ${i.group}`.toLowerCase().includes(query.trim().toLowerCase())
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
              if (filtered[0].kind) onSelect(filtered[0].kind);
              else if (filtered[0].action) onAction(filtered[0].action);
              onClose();
            }
          }}
        />
        <div className="ss-palette-list">
          {filtered.map((item) => (
            <button
              key={`${item.group}-${item.kind ?? item.action}`}
              type="button"
              className="ss-menu-item"
              onClick={() => {
                if (item.kind) onSelect(item.kind);
                else if (item.action) onAction(item.action);
                onClose();
              }}
            >
              <span className="ss-menu-label">
                <span className="mark">{item.icon ? <Icon name={item.icon} size={17} /> : null}</span>
                <span>{item.label}</span>
              </span>
              <span className="ss-menu-meta">{item.hint || item.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
