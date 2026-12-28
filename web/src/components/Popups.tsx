import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { SHORTCUTS, type Shortcut } from '../keys';
import type { SelectionItem, TabItem } from '../types';

/** Closes a popup on a click anywhere else. */
function useAway(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [ref, onClose]);
}

/** The tools used most, at the cursor. */
export const ShortcutBar: React.FC<{ x: number; y: number; tools: Array<{ icon: string; tip: string; run: () => void }>; onClose: () => void }> = ({ x, y, tools, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  useAway(ref, onClose);
  return (
    <div ref={ref} className="ss-quick" style={{ left: Math.min(x, window.innerWidth - 190), top: Math.min(y, window.innerHeight - 90) }}>
      {tools.map((t) => (
        <button
          key={t.tip}
          type="button"
          title={t.tip}
          onClick={() => {
            onClose();
            t.run();
          }}
        >
          <Icon name={t.icon} size={20} />
        </button>
      ))}
    </div>
  );
};

const KIND_ICONS: Partial<Record<SelectionItem['kind'], string>> = { face: 'fill', region: 'fill', body: 'part', plane: 'planeSolid', edge: 'line', sketchCurve: 'line', vertex: 'point', sketchPoint: 'point', origin: 'origin' };
/** Everything under the cursor, to get at what something else covers. */
export const SelectOther: React.FC<{ items: SelectionItem[]; onHover: (s: SelectionItem | null) => void; onPick: (s: SelectionItem) => void; onClose: () => void }> = ({ items, onHover, onPick, onClose }) => (
  <div className="ss-other" onPointerLeave={() => onHover(null)}>
    <header>
      <span>Select other</span>
      <button type="button" title="Close" onClick={onClose}>
        <Icon name="x" size={16} />
      </button>
    </header>
    {items.map((s) => (
      <button key={`${s.kind}-${s.id}`} type="button" className="ss-menu-item" onPointerEnter={() => onHover(s)} onClick={() => onPick(s)}>
        <span className="ss-menu-label">
          <Icon name={KIND_ICONS[s.kind] ?? 'part'} size={15} />
          <span>{s.label}</span>
        </span>
      </button>
    ))}
    {items.length ? null : <p className="ss-panel-note">There is nothing under the cursor.</p>}
  </div>
);

const KEY_NAMES: Record<string, string> = { left: '←', right: '→', up: '↑', down: '↓', esc: 'escape' };
export const Keys: React.FC<{ combo: string }> = ({ combo }) => (
  <span className="ss-keys">
    {combo.split('+').map((k) => (
      <kbd key={k}>{KEY_NAMES[k] ?? k}</kbd>
    ))}
  </span>
);

const SECTIONS = [...new Set(SHORTCUTS.map((s) => s.section))];
export const ShortcutHelp: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [section, setSection] = useState<Shortcut['section']>('General');
  const rows = SHORTCUTS.filter((s) => s.section === section);
  const groups = [...new Set(rows.map((s) => s.group))];
  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div className="ss-help" role="dialog" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <b>Keyboard shortcuts</b>
          <button type="button" className="ss-icon-btn" title="Close" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="ss-dlg-tabs" role="tablist">
          {SECTIONS.map((s) => (
            <button key={s} type="button" role="tab" className={s === section ? 'on' : ''} onClick={() => setSection(s)}>
              {s}
            </button>
          ))}
        </div>
        <div className="list">
          {groups.map((g) => (
            <section key={g}>
              <h4>{g}</h4>
              {rows
                .filter((s) => s.group === g)
                .map((s) => (
                  <div key={s.id} className="line">
                    <span>{s.label}</span>
                    <span className="all">
                      {s.keys.map((k, i) => (
                        <React.Fragment key={k}>
                          {i ? ' / ' : ''}
                          <Keys combo={k} />
                        </React.Fragment>
                      ))}
                    </span>
                  </div>
                ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

/** Part Studios of the document, to find and open one. */
export const TabList: React.FC<{ tabs: TabItem[]; activeId: string; onOpen: (id: string) => void; onClose: () => void }> = ({ tabs, activeId, onOpen, onClose }) => {
  const [find, setFind] = useState('');
  const shown = tabs.filter((t) => t.name.toLowerCase().includes(find.trim().toLowerCase()));
  const [at, setAt] = useState(Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  const go = (id: string) => {
    onClose();
    if (id !== activeId) onOpen(id);
  };
  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div className="ss-palette" role="dialog" aria-label="Tab manager" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Search tabs…"
          value={find}
          onChange={(e) => {
            setFind(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && shown[at]) go(shown[at].id);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length));
            }
          }}
        />
        <div className="ss-palette-list">
          {shown.map((t, i) => (
            <button
              key={t.id}
              type="button"
              className={`ss-menu-item ${i === at ? 'on' : ''}`}
              onPointerEnter={() => setAt(i)}
              onClick={() => go(t.id)}
            >
              <span className="ss-menu-label">
                <Icon name="part" size={15} />
                <span>{t.name}</span>
              </span>
              {t.id === activeId ? <span className="ss-menu-meta">open</span> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
