import React, { useEffect, useMemo, useState } from 'react';
import { api, type OwnMaterial } from '../api';
import { Icon } from '../icons';
import { DialogFrame, Dropdown, NumberField, SelectBox } from '../features/FeatureDialog';
import { corners } from '../mesh';
import type { AppState, BodySnapshot, SelectionItem, TimelineItem, Vec3 } from '../types';
import { LENGTHS, readings, show, type Reading } from '../viewer/measure';
import { fmt } from '../viewer/sketchGeom';

export interface SectionPlane {
  item: SelectionItem;
  offset: number;
  flip: boolean;
}
export interface Section {
  on: boolean;
  planes: SectionPlane[];
  /** The plane whose arrow shows. */
  at: number;
  /** Parts that stay whole. */
  free: string[];
  /** The box that takes clicks. */
  taking: 'planes' | 'free';
}
export const NO_SECTION: Section = { on: false, planes: [], at: 0, free: [], taking: 'planes' };

interface PanelProps {
  state: AppState;
  selection: SelectionItem[];
  onSelection: (s: SelectionItem[]) => void;
  onClose: () => void;
}

/** Panels at the bottom right, over the buttons that open them. */
const Corner: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  <div className="ss-dlg corner">
    <header>
      <span className="title">{title}</span>
      <button type="button" className="no" title="Close" onClick={onClose}>
        <Icon name="x" size={18} />
      </button>
    </header>
    <div className="body">{children}</div>
  </div>
);

const UNITS = [
  { id: 'mm', label: 'Millimeter' },
  { id: 'cm', label: 'Centimeter' },
  { id: 'm', label: 'Meter' },
  { id: 'in', label: 'Inch' },
  { id: 'ft', label: 'Foot' },
];
/** Units chosen last, until the page is loaded again. */
const kept: { unit?: string; angle: 'deg' | 'rad'; type: string } = { angle: 'deg', type: 'all' };

export const MeasurePanel: React.FC<PanelProps> = ({ state, selection, onSelection, onClose }) => {
  const [list, setList] = useState<Reading[] | null>(null);
  const [error, setError] = useState('');
  const [unit, setUnit] = useState(kept.unit ?? state.doc.units);
  const [angle, setAngle] = useState(kept.angle);
  const [type, setType] = useState(kept.type);
  const items = useMemo(() => selection.filter((s) => s.kind !== 'feature' && s.kind !== 'region' && s.kind !== 'sketch'), [selection]);
  useEffect(() => {
    let on = true;
    setError('');
    if (!items.length) return setList(null);
    readings(items, state).then(
      (r) => on && setList(r),
      (e) => on && (setList([]), setError(e.message))
    );
    return () => {
      on = false;
    };
  }, [items, state]);
  const kinds = [...new Set((list || []).map((r) => r.label))];
  const rows = (list || []).filter((r) => type === 'all' || !kinds.includes(type) || r.label === type);
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {});
  return (
    <Corner title="Measure" onClose={onClose}>
      <div className="ss-dlg-row box">
        <SelectBox label="Select entities to measure" items={items} active onRemove={(i) => onSelection(selection.filter((s) => s !== items[i]))} />
      </div>
      <Pick label="Measure type" value={kinds.includes(type) ? type : 'all'} options={[{ id: 'all', label: 'Show all' }, ...kinds.map((k) => ({ id: k, label: k }))]} onChange={(v) => setType((kept.type = v))} />
      <Pick label="Length unit" value={unit in LENGTHS ? unit : 'mm'} options={UNITS} onChange={(v) => setUnit((kept.unit = v))} />
      <Pick label="Angle unit" value={angle} options={[{ id: 'deg', label: 'Degree' }, { id: 'rad', label: 'Radian' }]} onChange={(v) => setAngle((kept.angle = v as 'deg'))} />
      {rows.map((r) => (
        <div key={r.label} className="ss-reading">
          {r.xyz && !r.value && r.label !== 'Min distance' ? <b>{r.label}</b> : <Value label={r.label} text={show(r, unit, angle)} onCopy={copy} />}
          {r.xyz ? <Axes v={r.xyz} text={(n) => show({ value: n, power: 1 }, unit)} onCopy={copy} /> : null}
        </div>
      ))}
      {error ? <p className="ss-panel-note">{error}</p> : items.length && list && !rows.length ? <p className="ss-panel-note">There is nothing to measure between these.</p> : null}
    </Corner>
  );
};

const Pick: React.FC<{ label: string; value: string; options: Array<{ id: string; label: string }>; onChange: (v: string) => void }> = ({ label, ...d }) => (
  <div className="ss-dlg-row select">
    <span className="lbl">{label}</span>
    <Dropdown {...d} />
  </div>
);
const Value: React.FC<{ label: React.ReactNode; text: string; onCopy: (t: string) => void }> = ({ label, text, onCopy }) => (
  <button type="button" className="ss-reading-row" title="Copy" onClick={() => onCopy(text)}>
    <span>{label}</span>
    <b>{text}</b>
  </button>
);
const Axes: React.FC<{ v: Vec3; text: (n: number) => string; onCopy: (t: string) => void }> = ({ v, text, onCopy }) => (
  <>
    {(['x', 'y', 'z'] as const).map((a, i) => (
      <Value key={a} label={<i className={`axis ${a}`}>{a.toUpperCase()}</i>} text={text(v[i])} onCopy={onCopy} />
    ))}
  </>
);

/* ---------------------------------------------------------------- mass */

type Inertia = [Vec3, Vec3, Vec3];
interface MassReading {
  mass: number;
  volume: number;
  area: number;
  center: Vec3 | null;
  inertia: Inertia | null;
  missing: string[];
  /** Some of it comes from the triangles on screen. */
  rough: boolean;
}

/** With more faces than this, the engine can take minutes for the exact volume of a part. The same limit as in server/src/studio/shapes.mjs. */
const MANY_FACES = 500;

function middleOf(b: BodySnapshot): Vec3 | null {
  const sum = [0, 0, 0];
  let six = 0;
  for (const [p, q, r] of corners(b)) {
    const v = p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
    six += v;
    for (let k = 0; k < 3; k++) sum[k] += v * (p[k] + q[k] + r[k]);
  }
  return six ? (sum.map((x) => x / (4 * six)) as Vec3) : null;
}
/** Parts weighed by their triangles. */
async function estimate(state: AppState, large: BodySnapshot[]): Promise<Array<Record<string, any>>> {
  const [looks, all, bom] = await Promise.all([
    api.ask<Record<string, any>>('appearance.list', {}),
    api.ask<{ materials: Array<{ name: string; density_g_cm3: number }> }>('material.list', {}),
    api.ask<{ rows: Array<{ material?: string }> }>('assembly.bom', { mass: false }).catch(() => ({ rows: [] })),
  ]);
  const known = new Map(((looks.in_design || []) as Array<{ name: string; material_bodies?: string[] }>).flatMap((d) => (d.material_bodies || []).map((n) => [n, d.name] as const)));
  // The engine names the parts of the materials it came with; of the others only that they are in use.
  const others = [...new Set(bom.rows.flatMap((r) => (r.material || '').split('; ')))].filter((m) => m && ![...known.values()].includes(m));
  return large.map((b) => {
    const material = known.get(b.name) ?? (others.length === 1 ? others[0] : undefined);
    const density = all.materials.find((m) => m.name === material)?.density_g_cm3;
    const own = state.props[b.name]?.mass;
    const mass = own != null ? own * 1000 : density != null && b.volumeMm3 != null ? (b.volumeMm3 * density) / 1000 : null;
    return { name: b.name, volume_mm3: b.volumeMm3, area_mm2: b.areaMm2, mass_g: mass, center_of_mass: b.volumeMm3 != null ? middleOf(b) : null };
  });
}

/** Adds up parts, each from its own numbers, so any set of them can be weighed. */
async function weigh(state: AppState, names: string[], exact: boolean): Promise<MassReading> {
  const large = exact ? [] : state.bodies.filter((b) => names.includes(b.name) && b.faces.length > MANY_FACES);
  const small = names.filter((n) => !large.some((b) => b.name === n));
  const [m, more] = await Promise.all([small.length ? api.ask<Record<string, any>>('inspect.measure', { bodies: small }) : null, large.length ? estimate(state, large) : []]);
  const list = [...((m?.bodies || []) as Array<Record<string, any>>), ...more];
  const solid = list.filter((b) => b.mass_g != null && b.center_of_mass);
  const mass = solid.reduce((n, b) => n + b.mass_g, 0);
  const center = mass ? ([0, 1, 2].map((k) => solid.reduce((n, b) => n + b.mass_g * b.center_of_mass[k], 0) / mass) as Vec3) : null;
  return {
    mass,
    volume: list.reduce((n, b) => n + (b.volume_mm3 ?? 0), 0),
    area: list.reduce((n, b) => n + (b.area_mm2 ?? 0), 0),
    center,
    inertia: null,
    missing: list.filter((b) => b.volume_mm3 != null && b.mass_g == null).map((b) => b.name ?? b.body),
    rough: large.length > 0,
  };
}

export const MassPanel: React.FC<PanelProps & { onMaterial: (names: string[]) => void }> = ({ state, selection, onSelection, onClose, onMaterial }) => {
  const [tab, setTab] = useState<'part' | 'face'>('part');
  const [data, setData] = useState<MassReading | null>(null);
  const [busy, setBusy] = useState(false);
  /** The parts whose exact numbers were asked for. */
  const [exact, setExact] = useState('');
  useEffect(() => setExact(''), [state.bodies]);
  const [face, setFace] = useState<Record<string, any> | null>(null);
  const picked = [...new Set(selection.filter((s) => s.body).map((s) => s.body!))];
  const all = state.bodies.map((b) => b.name);
  const names = (picked.length ? picked : all).filter((n) => all.includes(n));
  const key = names.join('|');
  const flat = selection.find((s) => s.kind === 'face');
  const unit = state.doc.units;
  useEffect(() => {
    let on = true;
    if (tab === 'part') {
      if (!key) return setData(null);
      const list = key.split('|');
      setBusy(true);
      weigh(state, list, exact === key)
        .then(async (m) => {
          if (!on) return;
          setData(m);
          // The engine gives the moments of the whole studio only.
          if (m.rough || list.length !== state.bodies.length) return;
          const a = await api.ask<Record<string, any>>('assembly.mass_properties', {}).catch(() => null);
          if (on) setData({ ...m, inertia: a?.groups?.[0]?.mass?.inertia_world_kg_mm2 ?? null });
        })
        .catch(() => on && setData(null))
        .finally(() => on && setBusy(false));
    } else {
      setFace(null);
      if (flat) readings([flat], state).then((r) => on && setFace(Object.fromEntries(r.map((x) => [x.label, x]))));
    }
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tab, flat?.id, state.bodies, exact]);
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {});
  const items = picked.map((n) => ({ kind: 'body' as const, id: n, label: n, body: n }));
  return (
    <Corner title="Mass and section properties" onClose={onClose}>
      <div className="ss-dlg-tabs" role="tablist">
        {(['part', 'face'] as const).map((t) => (
          <button key={t} type="button" role="tab" className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'part' ? 'Part' : 'Face'}
          </button>
        ))}
      </div>
      {tab === 'part' ? (
        <>
          <div className="ss-dlg-row box">
            <SelectBox label={picked.length ? 'Parts to measure' : 'Parts to measure (all)'} items={items} active onRemove={(i) => onSelection(selection.filter((s) => s.body !== items[i].body))} />
          </div>
          {data ? (
            <div className="ss-reading">
              <Value label="Mass" text={data.missing.length ? '–' : data.mass >= 1000 ? `${fmt(data.mass / 1000, 4)} kg` : `${fmt(data.mass)} g`} onCopy={copy} />
              <Value label="Volume" text={show({ value: data.volume, power: 3 }, unit)} onCopy={copy} />
              <Value label="Surface area" text={show({ value: data.area, power: 2 }, unit)} onCopy={copy} />
              {data.center ? (
                <>
                  <b>Center of mass</b>
                  <Axes v={data.center} text={(n) => show({ value: n, power: 1 }, unit)} onCopy={copy} />
                </>
              ) : null}
              {data.inertia ? (
                <>
                  <b>Mass moments of inertia (g mm²)</b>
                  <table className="ss-inertia">
                    <tbody>
                      {data.inertia.map((row, i) => (
                        <tr key={i}>
                          {row.map((v, k) => (
                            <td key={k}>
                              <small>L{'xyz'[i]}{'xyz'[k]}</small> {fmt(v * 1000, 1)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : null}
              {data.rough ? (
                <>
                  <p className="ss-panel-note">These values are approximate, because a part has more than {MANY_FACES} faces.</p>
                  <button type="button" className="ss-secondary-btn" disabled={exact === key} onClick={() => setExact(key)}>
                    {exact === key ? 'Calculating…' : 'Calculate exact values'}
                  </button>
                </>
              ) : null}
              <button type="button" className="ss-secondary-btn" onClick={() => onMaterial(names)}>
                Assign material…
              </button>
            </div>
          ) : (
            <p className="ss-panel-note">{busy ? 'Calculating…' : 'There is no part to measure yet.'}</p>
          )}
        </>
      ) : (
        <>
          <div className="ss-dlg-row box">
            <SelectBox label="Face to measure" items={flat ? [flat] : []} active onRemove={() => onSelection([])} />
          </div>
          {face ? (
            <div className="ss-reading">
              {Object.values(face as Record<string, Reading>).filter((r) => !r.xyz).map((r) => (
                <Value key={r.label} label={r.label} text={show(r, unit)} onCopy={copy} />
              ))}
            </div>
          ) : null}
        </>
      )}
    </Corner>
  );
};

/* ---------------------------------------------------------------- material */

/** g/cm³ goes with each name, as in Onshape's list. Without parts it is only there to look after one's own materials. */
export const MaterialPanel: React.FC<{ names: string[]; onDone: (material: string) => void; /** One that this design uses was changed. */ onEdit: (name: string, m: OwnMaterial) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ names, onDone, onEdit, onError, onClose }) => {
  const [list, setList] = useState<Array<{ name: string; density_g_cm3: number; user?: boolean }>>([]);
  const [own, setOwn] = useState<OwnMaterial[]>([]);
  const [find, setFind] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  /** The form for a new material, or for the one called `was`. */
  const [form, setForm] = useState<{ was: string | null; name: string; density: string } | null>(null);
  const assigns = names.length > 0;
  useEffect(() => {
    api.ask<{ materials: typeof list }>('material.list').then((r) => setList(r.materials || []), () => {});
    api.prefs().then((p) => setOwn(p.materials), () => {});
  }, []);
  const keep = (materials: OwnMaterial[]) => api.setPrefs({ materials }).then((p) => setOwn(p.materials), onError);
  const q = find.trim().toLowerCase();
  const mine = new Set(own.map((m) => m.name.toLowerCase()));
  const shown = list.filter((m) => !mine.has(m.name.toLowerCase()) && m.name.toLowerCase().includes(q));
  const density = Number(form?.density.replace(',', '.'));
  const called = form?.name.trim() ?? '';
  const taken = form != null && called.toLowerCase() !== form.was?.toLowerCase() && (mine.has(called.toLowerCase()) || list.some((m) => !m.user && m.name.toLowerCase() === called.toLowerCase()));
  const ready = Boolean(called) && density > 0 && density <= 1000 && !taken;
  const save = () => {
    if (!form || !ready) return;
    const m = { name: called, density };
    void keep([...own.filter((x) => x.name !== form.was), m].sort((a, b) => a.name.localeCompare(b.name)));
    if (form.was && list.some((x) => x.user && x.name === form.was)) onEdit(form.was, m);
    setPick(called);
    setForm(null);
  };
  const row = (m: { name: string; density: number }, more?: React.ReactNode) => (
    <div key={m.name}>
      <button type="button" className={assigns && pick === m.name ? 'on' : ''} onClick={() => setPick(m.name)} onDoubleClick={() => assigns && onDone(m.name)}>
        <span>{m.name}</span>
        <small>{fmt(m.density)} g/cm³</small>
      </button>
      {more}
    </div>
  );
  return (
    <DialogFrame title={assigns ? 'Assign material' : 'Material library'} wide canAccept={Boolean(pick) && !form} onAccept={assigns ? () => pick && onDone(pick) : undefined} onCancel={onClose}>
      {assigns ? <p className="ss-panel-note">{names.join(', ')}</p> : null}
      <div className="ss-panel-row">
        <input className="ss-input" autoFocus placeholder="Search materials" value={find} onChange={(e) => setFind(e.target.value)} />
        <button type="button" className="ss-secondary-btn" onClick={() => setForm({ was: null, name: '', density: '' })}>
          New…
        </button>
      </div>
      {form ? (
        <form
          className="ss-panel-row"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input className="ss-input" autoFocus placeholder="Name" maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="ss-input" style={{ width: 70 }} inputMode="decimal" placeholder="g/cm³" title="Density in g/cm³" value={form.density} onChange={(e) => setForm({ ...form, density: e.target.value })} />
          <button type="submit" className="ss-primary-btn" disabled={!ready}>
            {form.was ? 'Save' : 'Add'}
          </button>
          <button type="button" className="ss-icon-btn small" title="Cancel" onClick={() => setForm(null)}>
            <Icon name="x" size={12} />
          </button>
        </form>
      ) : null}
      {taken ? <div className="ss-dlg-error">There is already a material called {called}.</div> : null}
      <div className="ss-file-list">
        {own.length ? <div className="ss-panel-head">My materials</div> : null}
        {own
          .filter((m) => m.name.toLowerCase().includes(q))
          .map((m) =>
            row(
              m,
              <>
                <button type="button" className="drop" title={`Edit ${m.name}`} onClick={() => setForm({ was: m.name, name: m.name, density: String(m.density) })}>
                  <Icon name="pencil" size={13} />
                </button>
                <button type="button" className="drop" title={`Delete ${m.name} from the library. Parts keep it.`} onClick={() => void keep(own.filter((x) => x !== m))}>
                  <Icon name="x" size={12} />
                </button>
              </>
            )
          )}
        {own.length ? <div className="ss-panel-head">SolidCraft</div> : null}
        {shown.map((m) => row({ name: m.name, density: m.density_g_cm3 }))}
      </div>
    </DialogFrame>
  );
};

/* ---------------------------------------------------------------- section view */

export const SectionPanel: React.FC<{ state: AppState; section: Section; onSection: (s: Section) => void; onClose: () => void; onCancel: () => void }> = ({ state, section, onSection, onClose, onCancel }) => {
  const [more, setMore] = useState(section.free.length > 0);
  const { taking } = section;
  const setTaking = (t: Section['taking']) => taking !== t && onSection({ ...section, taking: t });
  const change = (i: number, p: Partial<SectionPlane>) => onSection({ ...section, at: i, planes: section.planes.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  const unit = state.doc.units in LENGTHS ? state.doc.units : 'mm';
  return (
    <DialogFrame title="Section view" onAccept={onClose} onCancel={onCancel}>
      <div className="ss-dlg-row box">
        <div className={`ss-selbox list ${taking === 'planes' ? 'active' : ''}`} onPointerDown={() => setTaking('planes')}>
          <div className="cap">Section planes</div>
          {section.planes.map((p, i) => (
            <div key={i} className="row" onPointerDown={(e) => (e.stopPropagation(), onSection({ ...section, at: i, taking: 'planes' }))}>
              <div className="item">
                <span style={i === section.at && section.planes.length > 1 ? { fontWeight: 600 } : undefined}>
                  Section plane {i + 1} ({p.item.label.replace(/ plane$/, '')})
                </span>
                <button type="button" title="Remove" onClick={() => onSection({ ...section, at: 0, planes: section.planes.filter((_, k) => k !== i) })}>
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {section.planes[section.at] ? (
        <div className="ss-dlg-row num">
          <span className="lbl">Offset distance</span>
          <NumberField
            key={section.at}
            value={`${fmt(section.planes[section.at].offset / LENGTHS[unit])} ${unit}`}
            unit={unit}
            onCommit={(t) => {
              const m = t.match(/^\s*([-+]?[\d.]+)\s*([a-z]*)\s*$/i);
              if (m) change(section.at, { offset: Number(m[1]) * (LENGTHS[m[2] || unit] ?? 1) });
            }}
            onAccept={onClose}
          />
          <button type="button" className={`ss-dlg-side ${section.planes[section.at].flip ? 'on' : ''}`} title="Flip which side is cut away" onClick={() => change(section.at, { flip: !section.planes[section.at].flip })}>
            <Icon name="flip" size={16} />
          </button>
        </div>
      ) : null}
      <button type="button" className="ss-dlg-row group" onClick={() => (setMore(!more), setTaking(more ? 'planes' : 'free'))}>
        <span className={`chev ${more ? 'open' : ''}`} />
        Exclude
      </button>
      {more ? (
        <div className="ss-dlg-row box">
          <SelectBox
            label="Items to exclude"
            items={section.free.map((n) => ({ kind: 'body', id: n, label: n, body: n }))}
            active={taking === 'free'}
            onFocus={() => setTaking('free')}
            onRemove={(i) => onSection({ ...section, free: section.free.filter((_, k) => k !== i) })}
          />
        </div>
      ) : null}
    </DialogFrame>
  );
};

/* ---------------------------------------------------------------- regeneration times */

export const TimesPanel: React.FC<{ timeline: TimelineItem[]; revision: string; onSelect: (t: TimelineItem) => void; onClose: () => void }> = ({ timeline, revision, onSelect, onClose }) => {
  const [times, setTimes] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    setTimes(null);
    api.times().then((r) => setTimes(r.times), () => setTimes({}));
  }, [revision]);
  const rows = timeline.filter((t) => !t.auto).map((t) => ({ t, ms: times?.[t.id] ?? 0 })).sort((a, b) => b.ms - a.ms);
  const total = rows.reduce((n, r) => n + r.ms, 0);
  return (
    <DialogFrame title="Regeneration times" wide onCancel={onClose}>
      {times ? (
        <table className="ss-times">
          <thead>
            <tr>
              <th>Feature</th>
              <th>Time</th>
              <th>%</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ t, ms }) => (
              <tr key={t.id} onClick={() => onSelect(t)}>
                <td>{t.name}</td>
                <td>{ms < 1000 ? `${fmt(ms, ms < 10 ? 1 : 0)} ms` : `${fmt(ms / 1000, 2)} s`}</td>
                <td>{total ? Math.round((ms / total) * 100) : 0}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td>{total < 1000 ? `${fmt(total, 0)} ms` : `${fmt(total / 1000, 2)} s`}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      ) : (
        <p className="ss-panel-note">Rebuilding every feature to time it…</p>
      )}
    </DialogFrame>
  );
};

/* ---------------------------------------------------------------- dependencies */

/** What a feature is built on and what is built on it. */
export const Dependencies: React.FC<{ timeline: TimelineItem[]; id: number; onSelect: (t: TimelineItem) => void; onShow: (t: TimelineItem) => void; onClose: () => void }> = ({ timeline, id, onSelect, onShow, onClose }) => {
  const t = timeline.find((x) => x.id === id);
  if (!t) return null;
  const uses = timeline.filter((x) => !x.auto && t.parentIds?.includes(x.id));
  const used = timeline.filter((x) => !x.auto && x.parentIds?.includes(id));
  const list = (title: string, rows: TimelineItem[]) => (
    <>
      <div className="ss-panel-head">{title}</div>
      <div className="ss-file-list">
        {rows.map((x) => (
          <button key={x.id} type="button" onClick={() => onSelect(x)} onDoubleClick={() => onShow(x)}>
            <span>{x.name}</span>
          </button>
        ))}
        {rows.length ? null : <p className="ss-panel-note">None</p>}
      </div>
    </>
  );
  return (
    <DialogFrame title={`Dependencies of ${t.name}`} wide onCancel={onClose}>
      {list('Depends on', uses)}
      {list('Used by', used)}
    </DialogFrame>
  );
};
