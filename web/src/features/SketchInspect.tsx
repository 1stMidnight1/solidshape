import React, { useEffect, useMemo, useState } from 'react';
import { Icon } from '../icons';
import type { SelectionItem, SketchCurve, SketchDetail, Vec2 } from '../types';
import { SignIcon, signsOf, type Sign } from '../viewer/Overlay';
import { curvePoints, isDrawn } from '../viewer/sketchGeom';
import { DialogFrame } from './FeatureDialog';

/* ---------------------------------------------------------------- loose ends */

export interface LooseEnd {
  at: Vec2;
  curve: string;
}
const far = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function fromLine(p: Vec2, a: Vec2, b: Vec2): number {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const l = d[0] ** 2 + d[1] ** 2;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l)) : 0;
  return far(p, [a[0] + d[0] * t, a[1] + d[1] * t]);
}

/** Ends of curves that meet nothing, so the outline they belong to is open. */
export function looseEnds(detail: SketchDetail | null): LooseEnd[] {
  const curves = (detail?.curves || []).filter((c) => isDrawn(c) && !c.construction && !c.link);
  const lines = new Map<SketchCurve, Vec2[]>(curves.map((c) => [c, curvePoints(c)]));
  const near = 1e-3;
  return curves.flatMap((c) => {
    if (!c.start_at || !c.end_at || c.periodic || far(c.start_at, c.end_at) < near) return [];
    return [c.start_at, c.end_at]
      .filter((p) => !curves.some((o) => o !== c && lines.get(o)!.some((q, i, all) => (i ? fromLine(p, all[i - 1], q) : far(p, q)) < near * (o.type === 'line' ? 1 : 20))))
      .map((at) => ({ at, curve: String(c.id) }));
  });
}

export const ProfileInspector: React.FC<{ ends: LooseEnd[]; at: number; onAt: (i: number) => void; onClose: () => void }> = ({ ends, at, onAt, onClose }) => {
  const step = (by: number) => ends.length && onAt((Math.max(at, by > 0 ? -1 : 0) + by + ends.length) % ends.length);
  return (
    <DialogFrame title="Profile inspector" cls="probe ends" onCancel={onClose}>
      <div className="ss-dlg-row box">
        <div className="ss-selbox">
          <div className="cap">{ends.length ? 'Loose ends' : 'No loose ends'}</div>
          {ends.map((_, i) => (
            <button key={i} type="button" className={`ss-probe-row ${i === at ? 'on' : ''}`} onClick={() => onAt(i)}>
              Loose end
            </button>
          ))}
        </div>
      </div>
      <div className="ss-probe-buttons">
        <button type="button" className="ss-primary-btn" disabled={!ends.length} onClick={() => step(-1)}>
          Previous
        </button>
        <button type="button" className="ss-primary-btn" disabled={!ends.length} onClick={() => step(1)}>
          Next
        </button>
      </div>
    </DialogFrame>
  );
};

/* ---------------------------------------------------------------- constraints */

const TYPES = ['Coincident', 'Concentric', 'Parallel', 'Tangent', 'Horizontal', 'Vertical', 'Perpendicular', 'Equal', 'Midpoint', 'Normal', 'Pierce', 'Symmetric', 'Fix', 'Curvature'];
const typeOf = (name: string) => TYPES.find((t) => name.toLowerCase().startsWith(t.toLowerCase().slice(0, 6))) ?? 'Coincident';
const flip = <T,>(set: Set<T>, x: T) => {
  const next = new Set(set);
  if (!next.delete(x)) next.add(x);
  return next;
};
const flat = (p: Vec2) => ({ x: p[0], y: -p[1] });

interface ManagerProps {
  detail: SketchDetail;
  selection: SelectionItem[];
  /** The constraints in the list light up in the view. */
  onListed: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
  onClose: () => void;
}

export const ConstraintManager: React.FC<ManagerProps> = ({ detail, selection, onListed, onDelete, onClose }) => {
  const [open, setOpen] = useState(true);
  const [auto, setAuto] = useState(true);
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [modes, setModes] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<'constraint' | 'entity'>('constraint');
  const [dropped, setDropped] = useState<Set<string>>(new Set());

  const named = useMemo(() => {
    const seen = new Map<string, number>();
    return signsOf(detail, flat).map((s) => {
      const type = typeOf(s.name);
      const n = (seen.get(type) ?? 0) + 1;
      seen.set(type, n);
      return { ...s, type, label: `${type} ${n}` };
    });
  }, [detail]);
  const things = useMemo(() => {
    const list = new Map<string, string>([['origin', 'Origin']]);
    for (const [kind, all] of [['curve', detail.curves], ['point', detail.points]] as const)
      for (const x of all || []) {
        const type = kind === 'point' ? 'point' : String((x as SketchCurve).type || 'curve');
        if (!list.has(String(x.id))) list.set(String(x.id), `${type[0].toUpperCase()}${type.slice(1).replace('_', ' ')} ${String(x.id).replace(/\D+/g, '')}`.trim());
      }
    return list;
  }, [detail]);

  const refs = selection.map((s) => String(s.ref ?? ''));
  const key = refs.join();
  useEffect(() => setDropped(new Set()), [key]);
  const passes = (s: Sign & { type: string }) => (!types.size || types.has(s.type)) && (!modes.size || modes.has(s.outer ? 'out' : 'in'));
  const filtering = types.size > 0 || modes.size > 0;
  const listed = named.filter(
    (s) => !dropped.has(s.id) && passes(s) && (refs.includes(s.id) || (auto && s.parts.some((p) => refs.includes(p))) || (auto && filtering && !refs.length))
  );
  const ids = listed.map((s) => s.id);
  const mark = ids.join();
  useEffect(() => onListed(mark ? mark.split(',') : []), [mark]);
  useEffect(() => () => onListed([]), []);

  const row = (s: (typeof named)[number], head: boolean) => (
    <div key={s.id} className={`ss-probe-row ${head ? '' : 'in'}`}>
      <SignIcon name={s.name} />
      <span>{s.label}</span>
      <button type="button" className="ss-icon-btn small" title="Delete constraint" onClick={() => onDelete([s.id])}>
        <Icon name="trash" size={13} />
      </button>
      <button type="button" className="ss-icon-btn small" title="Remove from the list" onClick={() => setDropped((d) => new Set(d).add(s.id))}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
  const parts = [...new Set(listed.flatMap((s) => s.parts))];
  return (
    <DialogFrame title="Constraint manager" cls="probe signs" onCancel={onClose}>
      <button type="button" className="ss-probe-head" onClick={() => setOpen(!open)}>
        Filters <i className={open ? 'open' : ''} />
      </button>
      {open ? (
        <div className="ss-probe-filters">
          <label className="ss-probe-switch">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <i />
            <span>Automatically select constraints</span>
          </label>
          <b>Type</b>
          <div className="grid">
            {TYPES.map((t) => (
              <button key={t} type="button" title={t} className={types.has(t) ? 'on' : ''} onClick={() => setTypes(flip(types, t))}>
                <SignIcon name={t} />
              </button>
            ))}
          </div>
          <b>Mode</b>
          <div className="grid">
            <button type="button" title="Within the sketch" className={modes.has('in') ? 'on' : ''} onClick={() => setModes(flip(modes, 'in'))}>
              <Icon name="modeIn" size={16} />
            </button>
            <button type="button" title="To something outside the sketch" className={modes.has('out') ? 'on' : ''} onClick={() => setModes(flip(modes, 'out'))}>
              <Icon name="modeOut" size={16} />
            </button>
          </div>
        </div>
      ) : null}
      <div className="ss-dlg-tabs" role="tablist">
        {(['constraint', 'entity'] as const).map((k) => (
          <button key={k} type="button" role="tab" className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>
            Sort by {k}
          </button>
        ))}
      </div>
      <div className="ss-dlg-row box">
        <div className="ss-selbox active">
          <div className="cap">Entities and constraints</div>
          <div className="ss-probe-list">
            {sort === 'constraint'
              ? listed.map((s) => (
                  <section key={s.id}>
                    {row(s, true)}
                    {s.parts.map((p) => (
                      <div key={p} className="ss-probe-row in">
                        <span>{things.get(p) ?? p}</span>
                      </div>
                    ))}
                  </section>
                ))
              : parts.map((p) => (
                  <section key={p}>
                    <div className="ss-probe-row">
                      <span>{things.get(p) ?? p}</span>
                    </div>
                    {listed.filter((s) => s.parts.includes(p)).map((s) => row(s, false))}
                  </section>
                ))}
          </div>
        </div>
      </div>
      <div className="ss-probe-buttons mid">
        <button type="button" className="ss-danger-btn" disabled={!ids.length} onClick={() => onDelete(ids)}>
          Delete all
        </button>
      </div>
    </DialogFrame>
  );
};
