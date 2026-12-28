import React, { useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { FEATURES } from '../features/defs';
import type { BodySnapshot, MenuEntry, SelectionItem, TimelineItem } from '../types';
import { bodyItem } from '../viewer/bodyModel';
import { ORIGIN_ITEM, planeItem } from '../viewer/pick';

interface LeftPanelProps {
  width: number;
  collapsed: boolean;
  onWidthChange: (w: number) => void;
  onToggleCollapse: () => void;
  timeline: TimelineItem[];
  bodies: Array<Pick<BodySnapshot, 'name' | 'visible' | 'volumeMm3'>>;
  isolatedBody: string | null;
  hiddenPlanes: string[];
  selection: SelectionItem[];
  /** The feature whose dialog is open: an existing one, or a new row that is not in the timeline yet. */
  active: { id: number | null; name: string; icon: string; invalid: boolean } | null;
  /** Features and parts that the current selection belongs to. */
  related: { features: Set<number>; bodies: Set<string>; planes: Set<string> };
  /** Parts that only exist in the preview so far. */
  coming: Set<string>;
  underdefined: Set<number>;
  /** Later rows show as rolled back while a feature is edited. */
  rollPos: number | null;
  onSelect: (item: SelectionItem) => void;
  onHover: (item: SelectionItem | null) => void;
  onEdit: (item: TimelineItem) => void;
  onTogglePlane: (name: string) => void;
  onToggleSketch: (id: number) => void;
  onToggleBody: (name: string) => void;
  onIsolate: (name: string | null) => void;
  onNewSketch: (plane: SelectionItem) => void;
  onRenameFeature: (item: TimelineItem, name: string) => void;
  onRenameBody: (name: string, next: string) => void;
  onSuppress: (item: TimelineItem) => void;
  onDeleteFeature: (item: TimelineItem) => void;
  onDeleteBody: (name: string) => void;
  onRollTo: (position: number) => void;
  onAppearance: (name: string) => void;
  onExport: () => void;
  onRollToEnd: () => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

/** Curve features are sketches in space for the engine, but have a dialog of their own. */
export const isCurve = (t: TimelineItem) => t.kind === 'sketch' && Boolean(t.ui) && t.ui!.kind !== 'sketch' && t.ui!.kind !== 'decal';
export const isSketch = (t: TimelineItem) => isCurve(t) || t.ui?.kind === 'decal' ? false : t.kind === 'sketch' || /sketch/i.test(String(t.type || t.command || ''));
export const isPlane = (t: TimelineItem) => t.kind === 'construction_plane';

function iconOf(t: TimelineItem): string {
  if (isSketch(t)) return 'sketch';
  if (isPlane(t)) return 'plane';
  const known = t.ui && FEATURES[t.ui.kind]?.icon;
  if (known) return known;
  const k = `${t.kind || ''} ${t.type || ''} ${t.name}`.toLowerCase();
  for (const n of ['revolve', 'sweep', 'loft', 'thicken', 'fillet', 'chamfer', 'draft', 'rib', 'hole', 'shell', 'mirror', 'split']) if (k.includes(n)) return n;
  if (k.includes('circular')) return 'patternCircular';
  if (k.includes('pattern')) return 'patternLinear';
  if (k.includes('combine')) return 'boolean';
  if (k.includes('move')) return 'transform';
  return 'extrude';
}

/** What clicking a feature row selects. */
export function rowItem(t: TimelineItem): SelectionItem {
  if (isPlane(t)) return planeItem(t.name);
  if (isSketch(t) || isCurve(t)) return { kind: 'sketch', id: String(t.id), label: t.name, sketch: t.id, feature: t.id, ...(isCurve(t) ? { space: true } : {}) };
  return { kind: 'feature', id: t.name, label: t.name, feature: t.id };
}

export const LeftPanel: React.FC<LeftPanelProps> = (p) => {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(true);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<{ key: string; text: string } | null>(null);
  const [barAt, setBarAt] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return p.timeline.filter((t) => !t.auto && (!q || `${t.name} ${t.kind || ''}`.toLowerCase().includes(q)));
  }, [p.timeline, filter]);
  const parts = p.bodies.filter((b) => !filter.trim() || b.name.toLowerCase().includes(filter.trim().toLowerCase()));

  const curves = rows.filter((t) => isCurve(t) && !t.rolled_back);
  const surfaces = parts.filter((b) => b.volumeMm3 == null);
  const solids = parts.filter((b) => b.volumeMm3 != null);
  const open3 = p.bodies.filter((b) => b.volumeMm3 == null).length;
  const lists: Array<[string, LeftPanelProps['bodies'], number]> = [['Parts', solids, p.bodies.length - open3]];
  if (open3) lists.push(['Surfaces', surfaces, open3]);
  if (curves.length) lists.push(['Curves', [], curves.length]);

  if (p.collapsed) {
    return (
      <button type="button" className="ss-panel-tab closed" title="Show feature list" onClick={p.onToggleCollapse}>
        <Icon name="listToggle" size={17} />
      </button>
    );
  }

  const resize = (e: React.PointerEvent) => {
    const from = { x: e.clientX, w: p.width };
    const move = (ev: PointerEvent) => p.onWidthChange(Math.max(160, Math.min(420, from.w + ev.clientX - from.x)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // The bar sits after the last row that is part of the model right now.
  // While something is being edited the bar stays where it was, although the model is rolled back to that feature.
  const live = rows.filter((t) => !t.rolled_back);
  const resting = useRef<number | null>(null);
  const editing = p.active != null && p.active.id != null;
  if (!editing) resting.current = rows.length ? live[live.length - 1]?.pos ?? 0 : null;
  const last = rows[rows.length - 1]?.pos ?? 0;
  // A feature that is being made for the first time goes above the bar at once.
  const own = editing ? rows.find((t) => t.id === p.active!.id)?.pos ?? 0 : 0;
  const barAfter = barAt ?? Math.min(resting.current == null ? last : Math.max(resting.current, own), last);
  const dragBar = (e: React.PointerEvent) => {
    e.preventDefault();
    const rowsNow = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[data-pos]') || [])];
    let target = barAfter;
    const move = (ev: PointerEvent) => {
      target = 0;
      for (const el of rowsNow()) {
        const r = el.getBoundingClientRect();
        if (ev.clientY > r.top + r.height / 2) target = Number(el.dataset.pos);
      }
      setBarAt(target);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setBarAt(null);
      if (target !== barAfter) {
        // Dropped after the last row means the end, engine-made helper sketches included.
        if (target === rows[rows.length - 1]?.pos) p.onRollToEnd();
        else p.onRollTo(target);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const bar = <div key="bar" className="ss-rollback" title="Drag to roll the part back" onPointerDown={dragBar} />;

  const chosen = (item: SelectionItem) => p.selection.some((s) => s.kind === item.kind && s.id === item.id) || (item.kind === 'plane' && p.related.planes.has(item.id));
  const nameCell = (key: string, name: string, commit: (n: string) => void) =>
    renaming?.key === key ? (
      <input
        autoFocus
        className="ss-rename"
        value={renaming.text}
        onFocus={(e) => e.target.select()}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setRenaming({ key, text: e.target.value })}
        onBlur={() => {
          const t = renaming.text.trim();
          setRenaming(null);
          if (t && t !== name) commit(t);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setRenaming(null);
        }}
      />
    ) : (
      <span className="name">{name}</span>
    );
  const eye = (visible: boolean, name: string, toggle: () => void) => (
    <button
      type="button"
      className={`eye ${visible ? '' : 'shut'}`}
      title={visible ? `Hide ${name}` : `Show ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        toggle();
      }}
    >
      <Icon name={visible ? 'eye' : 'eyeOff'} size={15} />
    </button>
  );

  const featureMenu = (t: TimelineItem, e: React.MouseEvent) => {
    e.preventDefault();
    p.onOpenMenu(e.clientX, e.clientY, [
      { label: 'Rename', onClick: () => setRenaming({ key: `f${t.id}`, text: t.name }) },
      { label: 'Edit…', onClick: () => p.onEdit(t) },
      { separator: true, label: '' },
      ...(isSketch(t) || isPlane(t) || isCurve(t)
        ? [{ label: t.hidden ? 'Show' : 'Hide', onClick: () => (isPlane(t) ? p.onTogglePlane(t.name) : p.onToggleSketch(t.id)) }]
        : []),
      { label: t.suppressed ? 'Unsuppress' : 'Suppress', onClick: () => p.onSuppress(t) },
      { label: 'Roll to here', onClick: () => p.onRollTo(t.pos) },
      { label: 'Roll to end', onClick: p.onRollToEnd },
      { separator: true, label: '' },
      { label: 'Delete…', danger: true, onClick: () => p.onDeleteFeature(t) },
    ]);
  };

  const count = 4 + rows.length + (p.active && p.active.id == null ? 1 : 0);

  return (
    <aside className="ss-tree" style={{ width: p.width }}>
      <div className="filter">
        <Icon name="filter" size={17} />
        <input placeholder="Filter by name or type" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="head">
        {p.active?.invalid ? <span className="err" title={`${p.active.name} is not complete`}><Icon name="errorDot" size={14} /></span> : null}
        <span className="count">Features ({count})</span>
        <span className="tools">
          <span className="off" title="Folders are planned">
            <Icon name="folderAdd" size={17} />
          </span>
          <button type="button" title="Roll to end" onClick={p.onRollToEnd}>
            <Icon name="pause" size={16} />
          </button>
          <span className="off" title="Regeneration times are planned">
            <Icon name="timer" size={16} />
          </span>
        </span>
      </div>

      <div className="rows" ref={listRef} onPointerLeave={() => p.onHover(null)}>
        <div className="row group" onClick={() => setOpen(!open)}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={15} />
          <span className="name">Default geometry</span>
        </div>
        {open
          ? ['Origin', 'Top', 'Front', 'Right'].map((n) => {
              const item = n === 'Origin' ? ORIGIN_ITEM : planeItem(n);
              const visible = !p.hiddenPlanes.includes(n);
              return (
                <div
                  key={n}
                  className={`row sub ${visible ? '' : 'hidden'} ${chosen(item) ? 'selected' : ''}`}
                  onPointerEnter={() => p.onHover(item)}
                  onClick={() => p.onSelect(item)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    p.onOpenMenu(e.clientX, e.clientY, [
                      ...(n === 'Origin' ? [] : [{ label: 'New sketch…', onClick: () => p.onNewSketch(item) }]),
                      { label: visible ? 'Hide' : 'Show', onClick: () => p.onTogglePlane(n) },
                    ]);
                  }}
                >
                  <Icon name={n === 'Origin' ? 'origin' : 'planeSolid'} size={15} />
                  <span className="name">{n}</span>
                  {eye(visible, n, () => p.onTogglePlane(n))}
                </div>
              );
            })
          : null}

        {barAfter === 0 && rows.length ? bar : null}
        {rows.map((t) => {
          const item = rowItem(t);
          const active = p.active?.id === t.id;
          const back = t.rolled_back || (p.rollPos != null && t.pos > p.rollPos);
          const loose = p.underdefined.has(t.id);
          const cls = [
            'row',
            active ? 'active' : chosen(item) ? 'selected' : p.related.features.has(t.id) ? 'related' : '',
            t.hidden ? 'hidden' : '',
            t.suppressed ? 'suppressed' : '',
            back ? 'back' : '',
            t.error || t.failed || (active && p.active!.invalid) ? 'error' : '',
          ].join(' ');
          const tip = t.error || (loose ? `${t.name} is not fully defined` : `${t.name}${t.kind === 'hole' ? ' [Hole]' : ''}${t.parents?.length ? ` <- ${t.parents.join(', ')}` : ''}`);
          return (
            <React.Fragment key={t.id}>
              <div
                className={cls}
                data-pos={t.pos}
                title={tip}
                onPointerEnter={() => p.onHover(item)}
                onClick={() => p.onSelect(item)}
                onDoubleClick={() => p.onEdit(t)}
                onContextMenu={(e) => featureMenu(t, e)}
              >
                <span className="icon">
                  <Icon name={iconOf(t)} size={16} />
                  {loose ? <i className="loose" /> : null}
                </span>
                {nameCell(`f${t.id}`, active ? p.active!.name : t.name, (n) => p.onRenameFeature(t, n))}
                {isSketch(t) || isPlane(t) || isCurve(t) ? eye(!t.hidden, t.name, () => (isPlane(t) ? p.onTogglePlane(t.name) : p.onToggleSketch(t.id))) : null}
              </div>
              {barAfter === t.pos && !(p.active && p.active.id == null) ? bar : null}
            </React.Fragment>
          );
        })}
        {p.active && p.active.id == null ? (
          <>
            <div className={`row active ${p.active.invalid ? 'error' : ''}`}>
              <span className="icon">
                <Icon name={p.active.icon} size={16} />
              </span>
              <span className="name">{p.active.name}</span>
            </div>
            {bar}
          </>
        ) : !rows.length ? (
          bar
        ) : null}
      </div>

      <div className={`parts ${shut.has('Parts') ? 'shut' : ''}`} onPointerLeave={() => p.onHover(null)}>
        {lists.map(([title, rowsOf, count], at) => (
        <React.Fragment key={title}>
        <div className="row group" onClick={() => setShut((o) => new Set(o.has(title) ? [...o].filter((x) => x !== title) : [...o, title]))}>
          <Icon name={shut.has(title) ? 'chevronRight' : 'chevronDown'} size={15} />
          <span className="name">{title} ({count})</span>
          {!at && p.isolatedBody ? (
            <button
              type="button"
              className="leave"
              onClick={(e) => {
                e.stopPropagation();
                p.onIsolate(null);
              }}
            >
              Exit isolate
            </button>
          ) : null}
        </div>
        {shut.has(title) ? null : title === 'Curves' ? curves.map((t) => (
          <div key={t.id} className={`row sub ${chosen(rowItem(t)) ? 'selected' : p.related.features.has(t.id) ? 'related' : ''} ${t.hidden ? 'hidden' : ''}`} onPointerEnter={() => p.onHover(rowItem(t))} onClick={() => p.onSelect(rowItem(t))} onDoubleClick={() => p.onEdit(t)} onContextMenu={(e) => featureMenu(t, e)}>
            <Icon name={iconOf(t)} size={15} />
            <span className="name">{t.name}</span>
            {eye(!t.hidden, t.name, () => p.onToggleSketch(t.id))}
          </div>
        )) : rowsOf.map((b) => {
              const item = bodyItem(b.name);
              return (
                <div
                  key={b.name}
                  className={`row sub ${chosen(item) ? 'selected' : p.related.bodies.has(b.name) ? 'related' : ''} ${b.visible ? '' : 'hidden'} ${p.coming.has(b.name) ? 'coming' : ''}`}
                  onPointerEnter={() => p.onHover(item)}
                  onClick={() => p.onSelect(item)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    p.onOpenMenu(e.clientX, e.clientY, [
                      { label: 'Rename', onClick: () => setRenaming({ key: `b${b.name}`, text: b.name }) },
                      { label: 'Edit appearance…', onClick: () => p.onAppearance(b.name) },
                      { label: 'Export…', onClick: p.onExport },
                      { separator: true, label: '' },
                      { label: b.visible ? 'Hide' : 'Show', onClick: () => p.onToggleBody(b.name) },
                      { label: p.isolatedBody === b.name ? 'Exit isolate' : 'Isolate', onClick: () => p.onIsolate(p.isolatedBody === b.name ? null : b.name) },
                      { separator: true, label: '' },
                      { label: 'Delete…', danger: true, onClick: () => p.onDeleteBody(b.name) },
                    ]);
                  }}
                >
                  <Icon name={title === 'Surfaces' ? 'fill' : 'part'} size={15} />
                  {nameCell(`b${b.name}`, b.name, (n) => p.onRenameBody(b.name, n))}
                  {eye(b.visible, b.name, () => p.onToggleBody(b.name))}
                </div>
              );
            })}
        </React.Fragment>
        ))}
      </div>

      <div className="grip" onPointerDown={resize} />
      <button type="button" className="ss-panel-tab" title="Hide feature list" onClick={p.onToggleCollapse}>
        <Icon name="listToggle" size={17} />
      </button>
    </aside>
  );
};
