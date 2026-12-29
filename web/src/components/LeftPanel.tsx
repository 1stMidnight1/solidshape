import React, { useMemo, useRef, useState } from 'react';
import { steady } from '../steady';
import { OnFeature } from '../account/Presence';
import { Icon } from '../icons';
import { FEATURES } from '../features/defs';
import { readable } from '../wording';
import type { BodySnapshot, CompositePart, ConfigTable, FolderItem, SelectionItem, TimelineItem } from '../types';
import { bodyItem } from '../viewer/bodyModel';
import { ORIGIN_ITEM, planeItem } from '../viewer/pick';

type Row = Pick<BodySnapshot, 'name' | 'visible' | 'volumeMm3'>;
interface LeftPanelProps {
  /** Key of the tab. */
  tab: string;
  width: number;
  collapsed: boolean;
  onWidthChange: (w: number) => void;
  onToggleCollapse: () => void;
  timeline: TimelineItem[];
  folders: FolderItem[];
  bodies: Row[];
  composites: CompositePart[];
  configs: ConfigTable;
  onConfig: (row: string) => void;
  onConfigs: () => void;
  isolated: string[] | null;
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
  /** The row whose name is being typed: "f3", "bPart 1" or "g2". */
  renaming: string | null;
  /** Nothing can be moved while a dialog or a sketch is open. */
  busy: boolean;
  onRenaming: (key: string | null) => void;
  onSelect: (item: SelectionItem) => void;
  /** All rows between two clicks. */
  onSelectMany: (items: SelectionItem[]) => void;
  /** All parts of a composite part, as one click. */
  onSelectAll: (items: SelectionItem[]) => void;
  onHover: (item: SelectionItem | null) => void;
  onEdit: (item: TimelineItem) => void;
  onTogglePlane: (name: string) => void;
  onToggleSketch: (id: number) => void;
  onToggleBody: (name: string) => void;
  /** Hides or shows all parts of a composite part. */
  onShowBodies: (names: string[], visible: boolean) => void;
  onRenameComposite: (id: number, name: string) => Promise<unknown>;
  onEditComposite: (c: CompositePart) => void;
  onCompositeMenu: (c: CompositePart, names: string[], x: number, y: number) => void;
  onLeaveIsolate: () => void;
  onRenameFeature: (item: TimelineItem, name: string) => Promise<unknown>;
  onRenameBody: (name: string, next: string) => Promise<unknown>;
  onRenameFolder: (id: number, name: string) => Promise<unknown>;
  onRollTo: (position: number) => void;
  onRollToEnd: () => void;
  /** Puts features after another one, null being the top, inside or outside a folder. */
  onMove: (ids: number[], after: number | null, folder: number | null) => void;
  onAddFolder: () => void;
  onTimes: () => void;
  onFeatureMenu: (t: TimelineItem, x: number, y: number) => void;
  onPlaneMenu: (item: SelectionItem, x: number, y: number) => void;
  onBodyMenu: (name: string, x: number, y: number) => void;
  onFolderMenu: (f: FolderItem, x: number, y: number) => void;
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

/** Where dragged rows would land. */
interface Landing {
  after: number | null;
  folder: number | null;
  y: number;
}

const CLOSED = 'Closed composite parts';
const OPEN = 'Open composite parts';

const LeftPanelView: React.FC<LeftPanelProps> = (p) => {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(true);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<{ key: string; text: string } | null>(null);
  /** A new name on its way to the engine. */
  const [said, setSaid] = useState<{ key: string; text: string } | null>(null);
  const [barAt, setBarAt] = useState<number | null>(null);
  const [landing, setLanding] = useState<Landing | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const resting = useRef<number | null>(null);
  const lastRow = useRef<string | null>(null);
  /** The click that ends a drag selects nothing. */
  const dragged = useRef(false);
  /** Escape takes the name box away, and the blur that comes with it must keep nothing. */
  const dropped = useRef(false);

  const q = filter.trim().toLowerCase();
  const rows = useMemo(() => p.timeline.filter((t) => !t.auto && (!q || `${t.name} ${t.kind || ''}`.toLowerCase().includes(q))), [p.timeline, q]);
  const folderOf = useMemo(() => new Map(p.folders.flatMap((f) => f.features.map((id): [number, FolderItem] => [id, f]))), [p.folders]);
  const parts = p.bodies.filter((b) => !q || b.name.toLowerCase().includes(q));
  const curves = rows.filter((t) => isCurve(t) && !t.rolled_back);
  /** Composite parts with those of their parts that exist right now. */
  const groups = p.composites.map((c) => ({ c, inside: p.bodies.filter((b) => c.bodies.includes(b.name)) })).filter((g) => g.inside.length && (!q || g.c.name.toLowerCase().includes(q)));
  const taken = new Set(q ? [] : groups.flatMap((g) => (g.c.closed ? g.inside.map((b) => b.name) : [])));
  const surfaces = parts.filter((b) => b.volumeMm3 == null && !taken.has(b.name));
  const solids = parts.filter((b) => b.volumeMm3 != null && !taken.has(b.name));
  const open3 = p.bodies.filter((b) => b.volumeMm3 == null && !taken.has(b.name)).length;
  const lists: Array<[string, Row[], number]> = [['Parts', solids, p.bodies.length - taken.size - open3]];
  for (const closed of [true, false]) {
    const n = groups.filter((g) => g.c.closed === closed).length;
    if (n) lists.push([closed ? CLOSED : OPEN, [], n]);
  }
  if (open3) lists.push(['Surfaces', surfaces, open3]);
  if (curves.length) lists.push(['Curves', [], curves.length]);

  // The bar sits after the last row that is part of the model right now.
  // While something is being edited the bar stays where it was, although the model is rolled back to that feature.
  const live = rows.filter((t) => !t.rolled_back);
  const editing = p.active != null && p.active.id != null;
  if (!editing) resting.current = rows.length ? live[live.length - 1]?.pos ?? 0 : null;

  if (p.collapsed) {
    return (
      <button type="button" className="ss-panel-tab closed" title="Show feature list" onClick={p.onToggleCollapse}>
        <Icon name="listToggle" size={17} />
      </button>
    );
  }

  const follow = (move: (e: PointerEvent) => void, done?: (e: PointerEvent) => void) => {
    const up = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      done?.(e);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const resize = (e: React.PointerEvent) => {
    const from = { x: e.clientX, w: p.width };
    follow((ev) => p.onWidthChange(Math.max(160, Math.min(420, from.w + ev.clientX - from.x))));
  };

  const last = rows[rows.length - 1]?.pos ?? 0;
  // A feature that is being made for the first time goes above the bar at once.
  const own = editing ? rows.find((t) => t.id === p.active!.id)?.pos ?? 0 : 0;
  const barAfter = barAt ?? Math.min(resting.current == null ? last : Math.max(resting.current, own), last);
  const roll = (target: number) => {
    // Dropped after the last row means the end, engine-made helper sketches included.
    if (target >= last) p.onRollToEnd();
    else p.onRollTo(target);
  };
  const dragBar = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.currentTarget.focus();
    let target = barAfter;
    follow(
      (ev) => {
        target = 0;
        for (const el of listRef.current?.querySelectorAll<HTMLElement>('[data-pos]') || []) {
          const r = el.getBoundingClientRect();
          if (ev.clientY > r.top + r.height / 2) target = Number(el.dataset.pos);
        }
        setBarAt(target);
      },
      () => {
        setBarAt(null);
        if (target !== barAfter) roll(target);
      }
    );
  };
  const barKeys = (e: React.KeyboardEvent) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    const stops = [0, ...rows.map((t) => t.pos)];
    const next = stops[stops.indexOf(barAfter) + (e.key === 'ArrowUp' ? -1 : 1)];
    if (next != null) roll(next);
  };
  const bar = <div key="bar" className="ss-rollback" tabIndex={0} role="separator" aria-label="Rollback bar" title="Drag to roll the part back" onPointerDown={dragBar} onKeyDown={barKeys} />;

  /* ------------------------------------------------------------ moving rows */

  const land = (y: number, moving: number[]): Landing | null => {
    const list = listRef.current;
    if (!list) return null;
    const box = list.getBoundingClientRect();
    const els = [...list.querySelectorAll<HTMLElement>('[data-drop]')];
    const el = els.find((x) => y < x.getBoundingClientRect().bottom + 1) ?? els[els.length - 1];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const part = (y - r.top) / r.height;
    const place = (after: number | null, folder: number | null, line: number): Landing => {
      // A row cannot go after itself.
      let i = after == null ? -1 : rows.findIndex((t) => t.id === after);
      while (i >= 0 && moving.includes(rows[i].id)) i--;
      return { after: i < 0 ? null : rows[i].id, folder, y: line - box.top + list.scrollTop };
    };
    const before = (id: number) => rows[rows.findIndex((t) => t.id === id) - 1]?.id ?? null;
    if (el.dataset.folder) {
      const f = p.folders.find((x) => x.id === Number(el.dataset.folder))!;
      const inside = rows.filter((t) => folderOf.get(t.id) === f);
      if (!inside.length) return null;
      const end = inside[inside.length - 1].id;
      if (part < 0.3) return place(before(inside[0].id), null, r.top);
      if (shut.has(`g${f.id}`)) return part < 0.75 ? place(end, f.id, r.top + r.height / 2) : place(end, null, r.bottom);
      return place(before(inside[0].id), f.id, r.bottom);
    }
    const id = Number(el.dataset.drop);
    // Well below the last row is outside any folder.
    const folder = part > 1.2 ? null : folderOf.get(id)?.id ?? null;
    return part < 0.5 ? place(before(id), folder, r.top) : place(id, folder, r.bottom);
  };
  const dragRow = (e: React.PointerEvent, ids: number[]) => {
    if (e.button !== 0 || p.busy || q || (e.target as HTMLElement).closest('button, input')) return;
    const y0 = e.clientY;
    let to: Landing | null = null;
    let on = false;
    follow(
      (ev) => {
        if (!on && Math.abs(ev.clientY - y0) < 6) return;
        on = true;
        to = land(ev.clientY, ids);
        setLanding(to);
      },
      () => {
        setLanding(null);
        if (!on) return;
        dragged.current = true;
        window.setTimeout(() => (dragged.current = false), 0);
        if (!to) return;
        // Dropped where it already is.
        const at = rows.findIndex((t) => t.id === ids[0]);
        const same = ids.every((id, i) => rows[at + i]?.id === id) && (rows[at - 1]?.id ?? null) === to.after && ids.every((id) => (folderOf.get(id)?.id ?? null) === to!.folder);
        if (!same) p.onMove(ids, to.after, to.folder);
      }
    );
  };
  /** The selected rows if this is one of them, else it alone; in the order of the list. */
  const block = (t: TimelineItem) => {
    const picked = new Set(p.selection.map((s) => (s.kind === 'plane' ? rows.find((x) => isPlane(x) && x.name === s.id)?.id : s.kind === 'feature' || s.kind === 'sketch' ? s.feature : undefined)));
    return picked.has(t.id) ? rows.filter((x) => picked.has(x.id)).map((x) => x.id) : [t.id];
  };

  /* ------------------------------------------------------------ rows */

  const chosen = (item: SelectionItem) => p.selection.some((s) => s.kind === item.kind && s.id === item.id) || (item.kind === 'plane' && p.related.planes.has(item.id));
  const click = (e: React.MouseEvent, item: SelectionItem, among: SelectionItem[]) => {
    if (dragged.current) return;
    const key = `${item.kind}:${item.id}`;
    const from = among.findIndex((s) => `${s.kind}:${s.id}` === lastRow.current);
    const to = among.findIndex((s) => s.kind === item.kind && s.id === item.id);
    if (e.shiftKey && from >= 0 && to >= 0) {
      p.onSelectMany(among.slice(Math.min(from, to), Math.max(from, to) + 1));
      return;
    }
    lastRow.current = key;
    p.onSelect(item);
  };
  const nameCell = (key: string, name: string, commit: (n: string) => Promise<unknown>) =>
    p.renaming === key ? (
      <input
        autoFocus
        className="ss-rename"
        value={draft?.key === key ? draft.text : name}
        onFocus={(e) => {
          dropped.current = false;
          e.target.select();
        }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft({ key, text: e.target.value })}
        onBlur={(e) => {
          const text = e.target.value.trim();
          const keep = draft?.key === key && !dropped.current;
          setDraft(null);
          p.onRenaming(null);
          if (!keep || !text || text === name) return;
          setSaid({ key, text });
          void commit(text).finally(() => setSaid(null));
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            dropped.current = true;
            setDraft(null);
            p.onRenaming(null);
          }
        }}
      />
    ) : (
      <span className="name">{said?.key === key ? said.text : name}</span>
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
  const flip = (key: string) => setShut((o) => new Set(o.has(key) ? [...o].filter((x) => x !== key) : [...o, key]));
  const at = (fn: (x: number, y: number) => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    fn(e.clientX, e.clientY);
  };

  const rowItems = rows.map(rowItem);
  const showBar = !(p.active && p.active.id == null);
  const featureRow = (t: TimelineItem, folder: FolderItem | undefined) => {
    const item = rowItem(t);
    const active = p.active?.id === t.id;
    const back = t.rolled_back || (p.rollPos != null && t.pos > p.rollPos);
    const loose = p.underdefined.has(t.id);
    const cls = [
      'row',
      folder ? 'sub' : '',
      active ? 'active' : chosen(item) ? 'selected' : p.related.features.has(t.id) ? 'related' : '',
      t.hidden ? 'hidden' : '',
      t.suppressed ? 'suppressed' : '',
      back ? 'back' : '',
      t.error || t.failed || (active && p.active!.invalid) ? 'error' : '',
    ].join(' ');
    const tip = (t.error && readable(t.error)) || (loose ? `${t.name} is not fully defined` : `${t.name}${t.kind === 'hole' ? ' [Hole]' : ''}${t.parents?.length ? ` <- ${t.parents.join(', ')}` : ''}`);
    return (
      <React.Fragment key={t.id}>
        <div
          className={cls}
          data-pos={t.pos}
          data-drop={t.id}
          title={tip}
          onPointerEnter={() => p.onHover(item)}
          onPointerDown={(e) => dragRow(e, block(t))}
          onClick={(e) => click(e, item, rowItems)}
          onDoubleClick={() => p.onEdit(t)}
          onContextMenu={at((x, y) => p.onFeatureMenu(t, x, y))}
        >
          <span className="icon">
            <Icon name={iconOf(t)} size={16} />
            {loose ? <i className="loose" /> : null}
          </span>
          {nameCell(`f${t.id}`, active ? p.active!.name : t.name, (n) => p.onRenameFeature(t, n))}
          <OnFeature id={t.id} tab={p.tab} />
          {isSketch(t) || isPlane(t) || isCurve(t) ? eye(!t.hidden, t.name, () => (isPlane(t) ? p.onTogglePlane(t.name) : p.onToggleSketch(t.id))) : null}
        </div>
        {barAfter === t.pos && showBar ? bar : null}
      </React.Fragment>
    );
  };
  const list: React.ReactNode[] = [];
  for (let i = 0; i < rows.length; ) {
    const folder = q ? undefined : folderOf.get(rows[i].id);
    if (!folder) {
      list.push(featureRow(rows[i++], undefined));
      continue;
    }
    const inside: TimelineItem[] = [];
    while (i < rows.length && folderOf.get(rows[i].id) === folder) inside.push(rows[i++]);
    const key = `g${folder.id}`;
    const closed = shut.has(key);
    const [first, end] = [inside[0].pos, inside[inside.length - 1].pos];
    list.push(
      <React.Fragment key={`${key}-${first}`}>
        <div
          className={`row folder ${inside.every((t) => t.suppressed) ? 'suppressed' : ''} ${closed && inside.some((t) => t.error || t.failed) ? 'error' : ''} ${inside.every((t) => t.rolled_back) ? 'back' : ''}`}
          data-pos={closed ? end : undefined}
          data-drop={key}
          data-folder={folder.id}
          onPointerEnter={() => p.onHover(null)}
          onPointerDown={(e) => dragRow(e, inside.map((t) => t.id))}
          onClick={() => !dragged.current && flip(key)}
          onContextMenu={at((x, y) => p.onFolderMenu(folder, x, y))}
        >
          <Icon name={closed ? 'chevronRight' : 'chevronDown'} size={13} />
          <Icon name="folder" size={15} />
          {nameCell(key, folder.name, (n) => p.onRenameFolder(folder.id, n))}
        </div>
        {closed ? (barAfter >= first && barAfter <= end && showBar ? bar : null) : inside.map((t) => featureRow(t, folder))}
      </React.Fragment>
    );
  }

  const count = 4 + rows.length + (p.active && p.active.id == null ? 1 : 0);
  const bodyItems = [...solids, ...surfaces].map((b) => bodyItem(b.name));
  const bodyRow = (b: Row, cls = '') => {
    const item = bodyItem(b.name);
    return (
      <div
        key={b.name}
        className={`row sub ${cls} ${chosen(item) ? 'selected' : p.related.bodies.has(b.name) ? 'related' : ''} ${b.visible ? '' : 'hidden'} ${p.coming.has(b.name) ? 'coming' : ''}`}
        onPointerEnter={() => p.onHover(item)}
        onClick={(e) => click(e, item, bodyItems)}
        onDoubleClick={() => !p.busy && p.onRenaming(`b${b.name}`)}
        onContextMenu={at((x, y) => p.onBodyMenu(b.name, x, y))}
      >
        <Icon name={b.volumeMm3 == null ? 'fill' : 'part'} size={15} />
        {nameCell(`b${b.name}`, b.name, (n) => p.onRenameBody(b.name, n))}
        {eye(b.visible, b.name, () => p.onToggleBody(b.name))}
      </div>
    );
  };
  const compositeRow = ({ c, inside }: (typeof groups)[number]) => {
    const names = inside.map((b) => b.name);
    const items = names.map(bodyItem);
    const visible = inside.some((b) => b.visible);
    const key = `c${c.id}`;
    // Its parts are out of the way until somebody asks for them.
    const wide = shut.has(key);
    return (
      <React.Fragment key={key}>
        <div
          className={`row sub composite ${items.every(chosen) ? 'selected' : names.some((n) => p.related.bodies.has(n)) ? 'related' : ''} ${visible ? '' : 'hidden'}`}
          title={names.join(', ')}
          onPointerEnter={() => p.onHover(null)}
          onClick={() => p.onSelectAll(items)}
          onDoubleClick={() => !p.busy && p.onEditComposite(c)}
          onContextMenu={at((x, y) => p.onCompositeMenu(c, names, x, y))}
        >
          <button
            type="button"
            className="twist"
            title={wide ? 'Hide its parts' : 'Show its parts'}
            onClick={(e) => {
              e.stopPropagation();
              flip(key);
            }}
          >
            <Icon name={wide ? 'chevronDown' : 'chevronRight'} size={13} />
          </button>
          <Icon name="compositePart" size={15} />
          {nameCell(key, c.name, (n) => p.onRenameComposite(c.id, n))}
          {eye(visible, c.name, () => p.onShowBodies(names, !visible))}
        </div>
        {wide ? inside.map((b) => bodyRow(b, 'deep')) : null}
      </React.Fragment>
    );
  };

  return (
    <aside className="ss-tree" style={{ width: p.width }}>
      <div className="filter">
        <Icon name="filter" size={17} />
        <input placeholder="Filter by name or type" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFilter('')} />
      </div>
      <div className="head">
        {p.active?.invalid ? <span className="err" title={`${p.active.name} is not complete`}><Icon name="errorDot" size={14} /></span> : null}
        <span className="count">Features ({count})</span>
        <span className="tools">
          <button type="button" title="Add selection to folder" onClick={p.onAddFolder}>
            <Icon name="folderAdd" size={17} />
          </button>
          <button type="button" title="Roll to end" onClick={p.onRollToEnd}>
            <Icon name="pause" size={16} />
          </button>
          <button type="button" title="Regeneration times" onClick={p.onTimes}>
            <Icon name="timer" size={16} />
          </button>
        </span>
      </div>

      {p.configs.rows.length ? (
        <div className="config">
          <button type="button" title="Configurations" onClick={p.onConfigs}>
            <Icon name="config" size={15} />
          </button>
          <select className="ss-input" aria-label="Configuration" value={p.configs.active ?? ''} onChange={(e) => p.onConfig(e.target.value)}>
            {p.configs.rows.map((r) => (
              <option key={r.id} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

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
                  onClick={(e) => click(e, item, [])}
                  onContextMenu={at((x, y) => p.onPlaneMenu(item, x, y))}
                >
                  <Icon name={n === 'Origin' ? 'origin' : 'planeSolid'} size={15} />
                  <span className="name">{n}</span>
                  {eye(visible, n, () => p.onTogglePlane(n))}
                </div>
              );
            })
          : null}

        {barAfter === 0 && rows.length ? bar : null}
        {list}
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
        {landing ? <div className="land" style={{ top: landing.y - 1, left: landing.folder != null ? 24 : 4 }} /> : null}
      </div>

      <div className={`parts ${shut.has('Parts') ? 'shut' : ''}`} onPointerLeave={() => p.onHover(null)}>
        {lists.map(([title, rowsOf, count], i) => (
          <React.Fragment key={title}>
            <div className="row group" onClick={() => flip(title)}>
              <Icon name={shut.has(title) ? 'chevronRight' : 'chevronDown'} size={15} />
              <span className="name">
                {title} ({count})
              </span>
              {!i && p.isolated ? (
                <button
                  type="button"
                  className="leave"
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onLeaveIsolate();
                  }}
                >
                  Exit isolate
                </button>
              ) : null}
            </div>
            {shut.has(title)
              ? null
              : title === 'Curves'
              ? curves.map((t) => (
                  <div
                    key={t.id}
                    className={`row sub ${chosen(rowItem(t)) ? 'selected' : p.related.features.has(t.id) ? 'related' : ''} ${t.hidden ? 'hidden' : ''}`}
                    onPointerEnter={() => p.onHover(rowItem(t))}
                    onClick={(e) => click(e, rowItem(t), curves.map(rowItem))}
                    onDoubleClick={() => p.onEdit(t)}
                    onContextMenu={at((x, y) => p.onFeatureMenu(t, x, y))}
                  >
                    <Icon name={iconOf(t)} size={15} />
                    <span className="name">{t.name}</span>
                    {eye(!t.hidden, t.name, () => p.onToggleSketch(t.id))}
                  </div>
                ))
              : title === CLOSED || title === OPEN
              ? groups.filter((g) => g.c.closed === (title === CLOSED)).map(compositeRow)
              : rowsOf.map((b) => bodyRow(b))}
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
export const LeftPanel = steady(LeftPanelView);
