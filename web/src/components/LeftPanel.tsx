import React, { useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import type { BodySnapshot, MenuEntry, PlaneVisibility, TimelineItem } from '../types';

interface LeftPanelProps {
  width: number;
  collapsed: boolean;
  onWidthChange: (w: number) => void;
  onToggleCollapse: () => void;
  timeline: TimelineItem[];
  marker: number;
  bodies: BodySnapshot[];
  isolatedBody: string | null;
  planeVisibility: PlaneVisibility;
  selectedBody: string | null;
  selectedPlane: string | null;
  onTogglePlane: (plane: keyof PlaneVisibility) => void;
  onSelectPlane: (plane: string) => void;
  onSelectBody: (name: string) => void;
  onToggleBodyVisibility: (name: string) => void;
  onIsolateBody: (name: string | null) => void;
  onRenameBody: (name: string) => void;
  onDeleteBody: (name: string) => void;
  onOpenAppearance: (name: string) => void;
  onSuppressFeature: (item: TimelineItem) => void;
  onDeleteFeature: (item: TimelineItem) => void;
  onRenameFeature: (item: TimelineItem) => void;
  onRollTo: (position: number) => void;
  onEditFeature: (item: TimelineItem) => void;
  onExportPart: (name: string) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onToast: (msg: string) => void;
}

function featureIcon(item: TimelineItem): string {
  const k = `${item.type || ''} ${item.kind || ''} ${item.command || ''} ${item.name || ''}`.toLowerCase();
  if (k.includes('sketch')) return 'sketch';
  if (k.includes('revolve')) return 'revolve';
  if (k.includes('fillet')) return 'fillet';
  if (k.includes('chamfer')) return 'chamfer';
  if (k.includes('shell')) return 'shell';
  if (k.includes('mirror')) return 'mirror';
  if (k.includes('pattern')) return 'patternLinear';
  if (k.includes('combine') || k.includes('bool')) return 'boolean';
  if (k.includes('plane')) return 'plane';
  return 'extrude';
}

export const LeftPanel: React.FC<LeftPanelProps> = ({
  width,
  collapsed,
  onWidthChange,
  onToggleCollapse,
  timeline,
  marker,
  bodies,
  isolatedBody,
  planeVisibility,
  selectedBody,
  selectedPlane,
  onTogglePlane,
  onSelectPlane,
  onSelectBody,
  onToggleBodyVisibility,
  onIsolateBody,
  onRenameBody,
  onDeleteBody,
  onOpenAppearance,
  onSuppressFeature,
  onDeleteFeature,
  onRenameFeature,
  onRollTo,
  onEditFeature,
  onExportPart,
  onOpenMenu,
  onToast,
}) => {
  const [filter, setFilter] = useState('');
  const [defaultOpen, setDefaultOpen] = useState(true);
  const [partsOpen, setPartsOpen] = useState(true);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  const filteredTimeline = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return timeline;
    return timeline.filter((t) => `${t.name} ${t.type || ''} ${t.command || ''}`.toLowerCase().includes(q));
  }, [timeline, filter]);

  const filteredBodies = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return bodies;
    return bodies.filter((b) => b.name.toLowerCase().includes(q));
  }, [bodies, filter]);

  const startResize = (e: React.PointerEvent) => {
    dragRef.current = { startX: e.clientX, startW: width };
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const next = Math.max(165, Math.min(360, dragRef.current.startW + (ev.clientX - dragRef.current.startX)));
      onWidthChange(next);
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (collapsed) {
    return (
      <div style={{ position: 'relative', width: 0, zIndex: 20 }}>
        <button
          type="button"
          className="ss-left-panel-collapse-tab"
          style={{ right: -24 }}
          title="Expand Feature list"
          onClick={onToggleCollapse}
        >
          <Icon name="panelList" size={14} />
        </button>
      </div>
    );
  }

  const featureCount = 4 + timeline.length;

  return (
    <aside className="ss-left-panel" style={{ width }}>
      <div className="ss-filter-row">
        <button
          type="button"
          className="ss-icon-btn"
          style={{ width: 26, height: 26 }}
          title="Clear filter"
          onClick={() => setFilter('')}
        >
          <Icon name="filter" size={14} />
        </button>
        <input
          type="text"
          className="ss-filter-input"
          placeholder="Filter by name or type"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <div className="ss-section-header">
        <span>Features ({featureCount})</span>
        <div className="ss-section-actions">
          <button
            type="button"
            className="ss-icon-btn"
            style={{ width: 24, height: 24 }}
            title="New feature folder (post-V1)"
            onClick={() => onToast('Feature folders planned post-V1 (backend: timeline.group)')}
          >
            <Icon name="folder" size={13} />
          </button>
          <button
            type="button"
            className="ss-icon-btn"
            style={{ width: 24, height: 24 }}
            title="Roll history to end"
            onClick={() => onRollTo(timeline.length)}
          >
            <Icon name="pause" size={13} />
          </button>
          <button
            type="button"
            className="ss-icon-btn"
            style={{ width: 24, height: 24 }}
            title="Regeneration timings (coming post-V1)"
            onClick={() => onToast('SolidCraft evaluates features synchronously per command')}
          >
            <Icon name="timer" size={13} />
          </button>
        </div>
      </div>

      <div className="ss-tree-scroll">
        {/* Default geometry folder */}
        <div className="ss-tree-row" onClick={() => setDefaultOpen((v) => !v)}>
          <Icon name={defaultOpen ? 'chevronDown' : 'chevronRight'} size={12} />
          <span className="ss-tree-label">Default geometry</span>
        </div>

        {defaultOpen
          ? (['Origin', 'Top', 'Front', 'Right'] as Array<keyof PlaneVisibility>).map((item) => {
              const vis = planeVisibility[item];
              return (
                <div
                  key={item}
                  className={`ss-tree-row indent ${!vis ? 'hidden-item' : ''} ${selectedPlane === item ? 'selected' : ''}`}
                  onClick={() => item !== 'Origin' && onSelectPlane(item)}
                >
                  <Icon name={item === 'Origin' ? 'origin' : 'plane'} size={14} />
                  <span className="ss-tree-label">{item}</span>
                  <button
                    type="button"
                    className="ss-tree-eye"
                    title={vis ? `Hide ${item}` : `Show ${item}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePlane(item);
                    }}
                  >
                    <Icon name={vis ? 'eye' : 'eyeOff'} size={13} />
                  </button>
                </div>
              );
            })
          : null}

        {/* Parametric timeline features */}
        {filteredTimeline.map((item, idx) => {
          const pos = idx + 1;
          const rolledBack = item.rolled_back || (marker > 0 && pos > marker && marker < timeline.length);
          const openFeatureMenu = (e: React.MouseEvent) => {
            e.preventDefault();
            onOpenMenu(e.clientX, e.clientY, [
              { label: 'Rename', onClick: () => onRenameFeature(item) },
              { label: 'Edit…', onClick: () => onEditFeature(item) },
              { separator: true, label: '' },
              { label: item.suppressed ? 'Unsuppress' : 'Suppress', onClick: () => onSuppressFeature(item) },
              { label: 'Roll to here', onClick: () => onRollTo(pos) },
              { separator: true, label: '' },
              { label: 'Delete', danger: true, onClick: () => onDeleteFeature(item) },
            ]);
          };

          return (
            <React.Fragment key={item.id ?? item.feature ?? `${item.name}-${idx}`}>
              <div
                className={`ss-tree-row ${item.suppressed ? 'suppressed' : ''} ${rolledBack ? 'rolled-back' : ''} ${item.failed || item.error ? 'error' : ''}`}
                title={item.error || `${item.name} (double-click to edit, right-click for menu)`}
                onDoubleClick={() => onEditFeature(item)}
                onContextMenu={openFeatureMenu}
              >
                <Icon name={featureIcon(item)} size={14} />
                <span className="ss-tree-label">{item.name}</span>
              </div>
              {marker === pos && marker < timeline.length ? (
                <div className="ss-rollback-bar" title="Rollback bar (click a feature → Roll to here, or top pause icon to roll to end)" />
              ) : null}
            </React.Fragment>
          );
        })}

        {marker === 0 || marker >= timeline.length ? (
          <div className="ss-rollback-bar" title="Rollback bar — right-click any feature → Roll to here" />
        ) : null}
      </div>

      {/* Parts folder */}
      <div className="ss-parts-divider">
        <div className="ss-section-header" style={{ cursor: 'pointer', borderBottom: 'none' }} onClick={() => setPartsOpen((v) => !v)}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Icon name={partsOpen ? 'chevronDown' : 'chevronRight'} size={12} />
            Parts ({bodies.length})
          </span>
          {isolatedBody ? (
            <button
              type="button"
              className="ss-secondary-btn"
              style={{ height: 20, fontSize: 10, padding: '0 6px' }}
              onClick={(e) => {
                e.stopPropagation();
                onIsolateBody(null);
              }}
            >
              Exit isolate
            </button>
          ) : null}
        </div>
        {partsOpen ? (
          <div className="ss-parts-list">
            {filteredBodies.length === 0 ? (
              <div style={{ padding: '4px 12px', fontSize: 11, color: 'var(--ss-text-muted)', fontStyle: 'italic' }}>
                No parts yet — create a Sketch and Extrude.
              </div>
            ) : (
              filteredBodies.map((body) => {
                const openPartMenu = (e: React.MouseEvent) => {
                  e.preventDefault();
                  onOpenMenu(e.clientX, e.clientY, [
                    { label: 'Rename', onClick: () => onRenameBody(body.name) },
                    { label: 'Edit appearance…', onClick: () => onOpenAppearance(body.name) },
                    { label: 'Export…', onClick: () => onExportPart(body.name) },
                    { separator: true, label: '' },
                    { label: body.visible ? 'Hide' : 'Show', onClick: () => onToggleBodyVisibility(body.name) },
                    {
                      label: isolatedBody === body.name ? 'Exit isolate' : 'Isolate',
                      onClick: () => onIsolateBody(isolatedBody === body.name ? null : body.name),
                    },
                    { separator: true, label: '' },
                    { label: 'Delete…', danger: true, onClick: () => onDeleteBody(body.name) },
                  ]);
                };

                return (
                  <div
                    key={body.name}
                    className={`ss-tree-row indent ${!body.visible ? 'hidden-item' : ''} ${selectedBody === body.name ? 'selected' : ''}`}
                    onClick={() => onSelectBody(body.name)}
                    onContextMenu={openPartMenu}
                  >
                    <span className="ss-part-swatch" style={{ background: body.color }} />
                    <span className="ss-tree-label">{body.name}</span>
                    <button
                      type="button"
                      className="ss-tree-eye"
                      title={body.visible ? `Hide ${body.name}` : `Show ${body.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleBodyVisibility(body.name);
                      }}
                    >
                      <Icon name={body.visible ? 'eye' : 'eyeOff'} size={13} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        ) : null}
      </div>

      <div className="ss-panel-resize-handle" onPointerDown={startResize} />
      <button
        type="button"
        className="ss-left-panel-collapse-tab"
        title="Collapse Feature list"
        onClick={onToggleCollapse}
      >
        <Icon name="panelList" size={14} />
      </button>
    </aside>
  );
};
