import React, { useState } from 'react';
import type { DialogKind } from '../types';

interface SearchPaletteProps {
  onClose: () => void;
  onSelect: (kind: DialogKind) => void;
  onAction: (id: string) => void;
}

const PALETTE_ITEMS: Array<{ label: string; group: string; kind?: DialogKind; action?: string; hint?: string }> = [
  { label: 'Sketch', group: 'Create', kind: 'sketch' },
  { label: 'Extrude', group: 'Create', kind: 'extrude', hint: 'E' },
  { label: 'Revolve', group: 'Create', kind: 'revolve' },
  { label: 'Sweep', group: 'Create', kind: 'sweep' },
  { label: 'Loft', group: 'Create', kind: 'loft' },
  { label: 'Thicken', group: 'Create', kind: 'thicken' },
  { label: 'Fillet', group: 'Modify', kind: 'fillet', hint: 'Shift+F' },
  { label: 'Chamfer', group: 'Modify', kind: 'chamfer' },
  { label: 'Draft', group: 'Modify', kind: 'draft' },
  { label: 'Rib', group: 'Modify', kind: 'rib' },
  { label: 'Shell', group: 'Modify', kind: 'shell' },
  { label: 'Hole', group: 'Modify', kind: 'hole' },
  { label: 'Boolean (Union/Subtract/Intersect)', group: 'Modify', kind: 'boolean' },
  { label: 'Split part', group: 'Modify', kind: 'split' },
  { label: 'Transform (Move/Copy)', group: 'Modify', kind: 'transform' },
  { label: 'Delete part', group: 'Modify', kind: 'deletePart' },
  { label: 'Delete face', group: 'Direct Edit', kind: 'deleteFace' },
  { label: 'Move / Offset face', group: 'Direct Edit', kind: 'moveFace' },
  { label: 'Mirror', group: 'Pattern', kind: 'mirror' },
  { label: 'Linear pattern', group: 'Pattern', kind: 'linearPattern' },
  { label: 'Circular pattern', group: 'Pattern', kind: 'circularPattern' },
  { label: 'Offset Plane', group: 'Construct', kind: 'plane' },
  { label: 'Variable table (x)', group: 'Parametric', kind: 'variables' },
  { label: 'Appearances', group: 'View', kind: 'appearances' },
  { label: 'Settings & Themes', group: 'System', kind: 'settings' },
  { label: 'Measure', group: 'Inspect', kind: 'measure' },
  { label: 'Mass properties', group: 'Inspect', kind: 'massProps' },
  { label: 'Section view', group: 'View', kind: 'sectionView' },
  { label: 'Export STEP / STL / 3MF / OBJ', group: 'File', kind: 'export' },
  { label: 'Open / Save Project (.sc)', group: 'File', kind: 'openSave' },
  { label: 'Zoom to fit', group: 'View', action: 'fit', hint: 'F' },
  { label: 'Isometric view', group: 'View', action: 'iso', hint: 'Shift+7' },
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
              key={item.label}
              type="button"
              className="ss-menu-item"
              onClick={() => {
                if (item.kind) onSelect(item.kind);
                else if (item.action) onAction(item.action);
                onClose();
              }}
            >
              <span>{item.label}</span>
              <span className="ss-menu-meta">{item.hint || item.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
