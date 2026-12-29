import { readable } from '../wording';
import React, { useRef, useState } from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { jointType } from '../features/joints';
import type { AssemblyState, BodySnapshot, InstanceItem, JointItem, LinkItem, SelectionItem, TabItem } from '../types';
import { bodyItem } from '../viewer/bodyModel';
import { ORIGIN_ITEM, planeItem } from '../viewer/pick';

export const jointItem = (j: JointItem): SelectionItem => ({ kind: 'joint', id: String(j.id), label: j.name, point: j.at?.origin });
const LINKS: Record<string, string> = { gear: 'Gear', rack_pinion: 'Rack and pinion', screw: 'Screw' };
const LINK_ICONS: Record<string, string> = { gear: 'relationGear', rack_pinion: 'relationRack', screw: 'relationScrew' };

interface AssemblyPanelProps {
  width: number;
  collapsed: boolean;
  assembly: AssemblyState;
  bodies: Array<Pick<BodySnapshot, 'name' | 'visible'>>;
  tabs: TabItem[];
  hiddenPlanes: string[];
  isolated: string[] | null;
  selection: SelectionItem[];
  /** The joint whose dialog is open; id null while it is new. */
  active: { id: number | null; name: string; icon: string; invalid: boolean } | null;
  related: Set<string>;
  /** The row whose name is being typed: "i3" for an instance, "j4" for a joint. */
  renaming: string | null;
  onRenaming: (key: string | null) => void;
  onWidthChange: (w: number) => void;
  onToggleCollapse: () => void;
  onInsert: () => void;
  /** All of an instance, or one part of it. */
  onSelect: (items: SelectionItem[]) => void;
  onHover: (item: SelectionItem | null) => void;
  onShow: (what: { bodies?: string[]; planes?: string[] }, visible: boolean) => void;
  onLeaveIsolate: () => void;
  onEditJoint: (j: JointItem) => void;
  onRenameInstance: (o: InstanceItem, name: string) => Promise<unknown>;
  onRenameJoint: (j: JointItem, name: string) => Promise<unknown>;
  onInstanceMenu: (o: InstanceItem, x: number, y: number) => void;
  onJointMenu: (j: JointItem, x: number, y: number) => void;
  onLinkMenu: (l: LinkItem, x: number, y: number) => void;
}

/** A name that becomes a text box while it is changed. */
export const Name: React.FC<{ name: string; edited: string; editing: boolean; onDone: () => void; onCommit: (n: string) => Promise<unknown> }> = ({ name, edited, editing, onDone, onCommit }) => {
  const [said, setSaid] = useState<string | null>(null);
  const dropped = useRef(false);
  if (!editing) return <span className="name">{said ?? name}</span>;
  return (
    <input
      autoFocus
      className="ss-rename"
      defaultValue={edited}
      onFocus={(e) => {
        dropped.current = false;
        e.target.select();
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const text = e.target.value.trim();
        onDone();
        if (dropped.current || !text || text === edited) return;
        setSaid(name.startsWith(edited) ? text + name.slice(edited.length) : text);
        void onCommit(text).finally(() => setSaid(null));
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          dropped.current = true;
          onDone();
        }
      }}
    />
  );
};

const AssemblyPanelView: React.FC<AssemblyPanelProps> = (p) => {
  const [filter, setFilter] = useState('');
  /** Lists that are not as they start: the planes and the parts of an instance start closed, the rest open. */
  const [turned, setTurned] = useState<Set<string>>(new Set());
  if (p.collapsed) {
    return (
      <button type="button" className="ss-panel-tab closed" title="Show instance list" onClick={p.onToggleCollapse}>
        <Icon name="listToggle" size={17} />
      </button>
    );
  }
  const { instances, joints, links } = p.assembly;
  const q = filter.trim().toLowerCase();
  const fits = (name: string) => !q || name.toLowerCase().includes(q);
  const shown = new Map(p.bodies.map((b) => [b.name, b.visible]));
  const turn = (key: string) => setTurned((o) => new Set(o.has(key) ? [...o].filter((x) => x !== key) : [...o, key]));
  const chosen = (s: SelectionItem) => p.selection.some((x) => x.kind === s.kind && x.id === s.id);
  const at = (fn: (x: number, y: number) => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    fn(e.clientX, e.clientY);
  };
  const eye = (visible: boolean, name: string, what: Parameters<typeof p.onShow>[0]) => (
    <button
      type="button"
      className={`eye ${visible ? '' : 'shut'}`}
      title={visible ? `Hide ${name}` : `Show ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        p.onShow(what, !visible);
      }}
    >
      <Icon name={visible ? 'eye' : 'eyeOff'} size={15} />
    </button>
  );
  const group = (key: string, title: string, open: boolean, more?: React.ReactNode) => (
    <div className="row group" onClick={() => turn(key)}>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={15} />
      <span className="name">{title}</span>
      {more}
    </div>
  );
  const instanceRow = (o: InstanceItem) => {
    const items = o.bodies.map(bodyItem);
    const visible = o.bodies.some((n) => shown.get(n));
    const many = o.bodies.length > 1;
    const open = turned.has(`i${o.id}`);
    const from = p.tabs.find((t) => t.key === o.source);
    return (
      <React.Fragment key={o.id}>
        <div
          className={`row instance ${items.length && items.every(chosen) ? 'selected' : o.bodies.some((n) => p.related.has(n)) ? 'related' : ''} ${visible ? '' : 'hidden'}`}
          title={`${o.name}${from ? ` from ${from.name}` : ''}${o.grounded ? ', grounded' : o.free ? `, free to move in ${o.free} ${o.free === 1 ? 'way' : 'ways'}` : ', held by its joints'}`}
          onPointerEnter={() => p.onHover(items.length === 1 ? items[0] : null)}
          onClick={() => p.onSelect(items)}
          onDoubleClick={() => p.onRenaming(`i${o.id}`)}
          onContextMenu={at((x, y) => p.onInstanceMenu(o, x, y))}
        >
          {many ? (
            <button
              type="button"
              className="twist"
              title={open ? 'Hide its parts' : 'Show its parts'}
              onClick={(e) => {
                e.stopPropagation();
                turn(`i${o.id}`);
              }}
            >
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
            </button>
          ) : (
            <span className="twist" />
          )}
          <Icon name={from?.type === 'assembly' ? 'assembly' : many ? 'cube' : 'part'} size={15} />
          <Name name={o.name} edited={o.name.replace(/:\d+$/, '')} editing={p.renaming === `i${o.id}`} onDone={() => p.onRenaming(null)} onCommit={(n) => p.onRenameInstance(o, n)} />
          {eye(visible, o.name, { bodies: o.bodies })}
          {o.grounded ? <Icon name="ground" size={14} className="ground" /> : null}
        </div>
        {many && open
          ? o.bodies.map((n) => (
              <div key={n} className={`row sub deep ${chosen(bodyItem(n)) ? 'selected' : ''} ${shown.get(n) ? '' : 'hidden'}`} onPointerEnter={() => p.onHover(bodyItem(n))} onClick={() => p.onSelect([bodyItem(n)])} onContextMenu={at((x, y) => p.onInstanceMenu(o, x, y))}>
                <Icon name="part" size={15} />
                <span className="name">{n.replace(` (${o.name})`, '')}</span>
                {eye(Boolean(shown.get(n)), n, { bodies: [n] })}
              </div>
            ))
          : null}
      </React.Fragment>
    );
  };
  const names = new Map(instances.map((o) => [o.id, o.name]));
  const jointRow = (j: JointItem) => {
    const active = p.active?.id === j.id;
    return (
      <div
        key={j.id}
        className={`row sub ${active ? 'active' : chosen(jointItem(j)) ? 'selected' : ''} ${j.suppressed ? 'suppressed' : ''} ${j.error || (active && p.active!.invalid) ? 'error' : ''}`}
        title={j.error ? readable(j.error) : `${j.name}: ${names.get(j.a) ?? 'the assembly'} and ${names.get(j.b) ?? 'the assembly'}`}
        onPointerEnter={() => p.onHover(null)}
        onClick={() => p.onSelect([jointItem(j)])}
        onDoubleClick={() => p.onEditJoint(j)}
        onContextMenu={at((x, y) => p.onJointMenu(j, x, y))}
      >
        <Icon name={jointType(j.type)?.icon ?? 'jointRigid'} size={15} />
        <Name name={active ? p.active!.name : j.name} edited={j.name} editing={p.renaming === `j${j.id}`} onDone={() => p.onRenaming(null)} onCommit={(n) => p.onRenameJoint(j, n)} />
      </div>
    );
  };
  const jointName = (id: number) => joints.find((j) => j.id === id)?.name ?? '?';
  const fresh = p.active && p.active.id == null;
  const [planes, held, tied] = [turned.has('planes'), !turned.has('joints'), !turned.has('links')];
  return (
    <aside className="ss-tree" style={{ width: p.width }}>
      <div className="filter">
        <Icon name="filter" size={17} />
        <input placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFilter('')} />
      </div>
      <div className="head">
        <span className="count">Instances ({instances.length})</span>
        <span className="tools">
          {p.isolated ? (
            <button type="button" className="leave" onClick={p.onLeaveIsolate}>
              Exit isolate
            </button>
          ) : null}
          <button type="button" title="Insert parts and assemblies" onClick={p.onInsert}>
            <Icon name="insertParts" size={17} />
          </button>
        </span>
      </div>
      <div className="rows" onPointerLeave={() => p.onHover(null)}>
        {group('planes', 'Default geometry', planes)}
        {planes
          ? ['Origin', 'Top', 'Front', 'Right'].map((n) => (
              <div key={n} className={`row sub ${p.hiddenPlanes.includes(n) ? 'hidden' : ''}`} onPointerEnter={() => p.onHover(n === 'Origin' ? ORIGIN_ITEM : planeItem(n))}>
                <Icon name={n === 'Origin' ? 'origin' : 'planeSolid'} size={15} />
                <span className="name">{n}</span>
                {eye(!p.hiddenPlanes.includes(n), n, { planes: [n] })}
              </div>
            ))
          : null}
        {instances.filter((o) => fits(o.name)).map(instanceRow)}
        {instances.length ? null : <p className="ss-panel-note">Insert parts from the Part Studios of this document. The first one stays where it is; joints hold the others to it.</p>}
      </div>
      <div className="parts" onPointerLeave={() => p.onHover(null)}>
        {group('joints', `Joints (${joints.length + (fresh ? 1 : 0)})`, held)}
        {held ? joints.filter((j) => fits(j.name)).map(jointRow) : null}
        {held && fresh ? (
          <div className={`row sub active ${p.active!.invalid ? 'error' : ''}`}>
            <Icon name={p.active!.icon} size={15} />
            <span className="name">{p.active!.name}</span>
          </div>
        ) : null}
        {links.length ? group('links', `Relations (${links.length})`, tied) : null}
        {links.length && tied
          ? links.map((l) => (
              <div key={l.index} className="row sub" title={`${jointName(l.a)} drives ${jointName(l.b)}`} onContextMenu={at((x, y) => p.onLinkMenu(l, x, y))}>
                <Icon name={LINK_ICONS[l.coupling?.type ?? ''] ?? 'relationLink'} size={15} />
                <span className="name">
                  {LINKS[l.coupling?.type ?? ''] ?? 'Motion link'}: {jointName(l.a)}, {jointName(l.b)}
                </span>
              </div>
            ))
          : null}
      </div>
      <div
        className="grip"
        onPointerDown={(e) => {
          const from = { x: e.clientX, w: p.width };
          const move = (ev: PointerEvent) => p.onWidthChange(Math.max(160, Math.min(420, from.w + ev.clientX - from.x)));
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      />
      <button type="button" className="ss-panel-tab" title="Hide instance list" onClick={p.onToggleCollapse}>
        <Icon name="listToggle" size={17} />
      </button>
    </aside>
  );
};
export const AssemblyPanel = steady(AssemblyPanelView);
