import React, { useEffect, useState } from 'react';
import { api, save } from '../api';
import { Modal } from '../components/Modal';
import { DialogFrame, Dropdown } from '../features/FeatureDialog';
import type { AppState, DrawingState, SheetInfo, SheetObject } from '../types';
import type { Holds } from './SheetView';

type P2 = [number, number];
type Run = (command: string, params: Record<string, unknown>, gesture?: string) => Promise<{ result: Record<string, any> }>;
interface Shared {
  run: Run;
  fail: (e: unknown) => void;
  onClose: () => void;
}
type Options = Array<{ id: string; label: string }>;

const SIZES = ['a4', 'a3', 'a2', 'a1', 'a0'];
const PAPER: Record<string, P2> = { a4: [297, 210], a3: [420, 297], a2: [594, 420], a1: [841, 594], a0: [1189, 841] };
export const VIEW_SIDES: Options = [
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'iso', label: 'Isometric' },
];
const STYLES: Options = [
  { id: 'visible', label: 'Hidden edges removed' },
  { id: 'visible_hidden', label: 'Hidden edges visible' },
  { id: 'shaded', label: 'Shaded without edges' },
  { id: 'shaded_visible', label: 'Shaded' },
];
const SCALES = ['50:1', '20:1', '10:1', '5:1', '2:1', '1.5:1', '1:1', '1:2', '1:3', '1:4', '1:5', '1:10', '1:20', '1:50', '1:100', '1:200', '1:500', '1:1000'];
const PROJECTIONS: Options = [
  { id: 'third', label: 'Third angle' },
  { id: 'first', label: 'First angle' },
];

const Select: React.FC<{ label: string; value: string; options: Options; onChange: (id: string) => void }> = ({ label, value, options, onChange }) => (
  <div className="ss-dlg-row select">
    <span className="lbl">{label}</span>
    <Dropdown value={value} options={options} onChange={onChange} />
  </div>
);
const Text: React.FC<{ label: string; value: string; hint?: string; focus?: boolean; onChange: (v: string) => void; onAccept: () => void }> = ({ label, value, hint, focus, onChange, onAccept }) => (
  <label className="ss-dlg-row words">
    <span className="lbl">{label}</span>
    <input
      autoFocus={focus}
      value={value}
      placeholder={hint}
      onFocus={(e) => e.target.select()}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onAccept();
      }}
    />
  </label>
);
const Check: React.FC<{ label: string; on: boolean; onChange: (on: boolean) => void }> = ({ label, on, onChange }) => (
  <label className="ss-dlg-row check">
    <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
    <span>{label}</span>
  </label>
);

/* ------------------------------------------------------------------ a new drawing */

const LAST = 'solidshape.drawing';
interface Choice {
  size: string;
  projection: string;
  views: boolean;
  dimensions: boolean;
}

export const CreateDrawing: React.FC<{ state: AppState; from: string | null; part?: string; onError: (e: unknown) => void; onClose: () => void; onState: (s: AppState) => void; onDone: (s: AppState) => void }> = ({ state, from, part: first, onError, onClose, onState, onDone }) => {
  const list = state.tabs.filter((t) => t.type === 'part-studio' || t.type === 'assembly');
  const [source, setSource] = useState(() => (list.find((t) => t.key === from) ?? list.find((t) => t.id === state.activeTabId) ?? list[0])?.key ?? '');
  const [config, setConfig] = useState('');
  const [part, setPart] = useState(first ?? '');
  const [o, setO] = useState<Choice>(() => {
    const base = { size: 'a3', projection: 'third', views: true, dimensions: true };
    try {
      return { ...base, ...JSON.parse(localStorage.getItem(LAST) || '{}') };
    } catch {
      return base;
    }
  });
  const [busy, setBusy] = useState(false);
  const tab = list.find((t) => t.key === source);
  const parts = tab?.parts;
  useEffect(() => {
    if (parts === null) api.tabParts(source).then((r) => onState(r.state), onError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, parts]);
  const set = (p: Partial<Choice>) => setO((x) => ({ ...x, ...p }));
  const create = () => {
    if (!tab || busy) return;
    setBusy(true);
    localStorage.setItem(LAST, JSON.stringify(o));
    api
      .createDrawing({ source, dimensions: o.dimensions && tab.type === 'part-studio', ...(part ? { parts: [part] } : {}), ...(config ? { configuration: Number(config) } : {}), template: `iso-${o.size}-${tab.type === 'assembly' ? 'assembly' : 'part'}`, projection: o.projection, views: o.views })
      .then((r) => onDone(r.state))
      .catch((e) => {
        setBusy(false);
        onError(e);
      });
  };
  return (
    <Modal title="Create drawing" action={busy ? 'Creating…' : 'Create'} off={busy || !tab} onAction={create} onClose={onClose}>
      <label>
        Drawing of
        <select className="ss-input" value={source} onChange={(e) => (setSource(e.target.value), setConfig(''), setPart(''))}>
          {list.length ? null : <option value="">There is no Part Studio or assembly</option>}
          {list.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {parts && parts.length > 1 ? (
        <label>
          Parts
          <select className="ss-input" value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="">All parts</option>
            {parts.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {tab?.configs.length ? (
        <label>
          Configuration
          <select className="ss-input" value={config} onChange={(e) => setConfig(e.target.value)}>
            <option value="">The one shown there</option>
            {tab.configs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        Sheet size
        <select className="ss-input" value={o.size} onChange={(e) => set({ size: e.target.value })}>
          {SIZES.map((s) => (
            <option key={s} value={s}>
              {s.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      <label>
        Projection
        <select className="ss-input" value={o.projection} onChange={(e) => set({ projection: e.target.value })}>
          {PROJECTIONS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={o.views} onChange={(e) => set({ views: e.target.checked })} />
        Start with front, top, right and isometric views
      </label>
      {tab?.type === 'part-studio' ? (
        <label className="check">
          <input type="checkbox" checked={o.views && o.dimensions} disabled={!o.views} onChange={(e) => set({ dimensions: e.target.checked })} />
          Show the dimensions of the model
        </label>
      ) : null}
    </Modal>
  );
};

/* ------------------------------------------------------------------ views */

export interface NewView {
  view: string;
  scale: string;
  visual_style: string;
}
export const InsertView: React.FC<{ value: NewView; onChange: (v: NewView) => void; onClose: () => void }> = ({ value, onChange, onClose }) => (
  <DialogFrame title="Insert view" onCancel={onClose}>
    <Select label="Orientation" value={value.view} options={VIEW_SIDES} onChange={(view) => onChange({ ...value, view })} />
    <Select label="Scale" value={value.scale} options={[{ id: '', label: 'Automatic' }, ...SCALES.map((s) => ({ id: s, label: s }))]} onChange={(scale) => onChange({ ...value, scale })} />
    <Select label="Display" value={value.visual_style} options={STYLES} onChange={(visual_style) => onChange({ ...value, visual_style })} />
    <p className="ss-panel-note">Click on the sheet to place the view.</p>
  </DialogFrame>
);

interface ViewFacts {
  kind: string;
  direction: { named?: string };
  parent?: string;
  settings: Record<'scale' | 'visual_style' | 'tangent_edges', { set: string | null; value: string }>;
}
export const ViewDialog: React.FC<Shared & { id: string; label: string }> = ({ id, label, run, fail, onClose }) => {
  const [facts, setFacts] = useState<ViewFacts | null>(null);
  const [set, setSet] = useState<Record<string, string | null>>({});
  useEffect(() => {
    api.ask<ViewFacts>('drawing.view.inspect', { view: id }).then(setFacts, (e) => (fail(e), onClose()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const accept = () => {
    const changed = Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v || null]));
    if (!Object.keys(changed).length) return onClose();
    void run('drawing.view.edit', { view: id, set: changed }).then(onClose, fail);
  };
  if (!facts) return null;
  const child = Boolean(facts.parent);
  const value = (k: keyof ViewFacts['settings']) => (k in set ? set[k] ?? '' : facts.settings[k].set ?? '');
  const pick = (k: string) => (v: string) => setSet((s) => ({ ...s, [k]: v }));
  const like = (what: string) => ({ id: '', label: child ? 'Like its parent' : what });
  const own = facts.settings.scale.set;
  const scales = own && !SCALES.includes(own) ? [own, ...SCALES] : SCALES;
  return (
    <DialogFrame title={label} onAccept={accept} onCancel={onClose}>
      {facts.kind === 'base' ? (
        <Select
          label="Orientation"
          value={set.view ?? facts.direction.named ?? ''}
          options={[...(facts.direction.named ? [] : [{ id: '', label: 'Its own' }]), ...VIEW_SIDES, ...(facts.direction.named && !VIEW_SIDES.some((v) => v.id === facts.direction.named) ? [{ id: facts.direction.named, label: facts.direction.named.replace(/_/g, ' ') }] : [])]}
          onChange={pick('view')}
        />
      ) : null}
      <Select label="Scale" value={value('scale')} options={[...(facts.kind === 'detail' ? [] : [like('Like the sheet')]), ...scales.map((s) => ({ id: s, label: s }))]} onChange={pick('scale')} />
      {facts.kind === 'detail' ? null : <Select label="Display" value={value('visual_style')} options={[like('Hidden edges removed'), ...STYLES.filter((s) => child || s.id !== 'visible')].filter((s) => facts.kind !== 'section' || !/^shaded/.test(s.id))} onChange={pick('visual_style')} />}
      <Select
        label="Tangent edges"
        value={value('tangent_edges')}
        options={[like('Like the drawing'), { id: 'show', label: 'Shown' }, { id: 'hide', label: 'Hidden' }]}
        onChange={pick('tangent_edges')}
      />
    </DialogFrame>
  );
};

/* ------------------------------------------------------------------ dimensions */

const TOLERANCES: Options = [
  { id: 'none', label: 'None' },
  { id: 'symmetric', label: 'Symmetrical' },
  { id: 'deviation', label: 'Deviation' },
  { id: 'limits', label: 'Limits' },
  { id: 'fit', label: 'Fit' },
];
const ROLES: Options = [
  { id: 'normal', label: 'Normal' },
  { id: 'auxiliary', label: 'Reference' },
  { id: 'exact', label: 'Basic' },
];
interface DimensionFacts {
  measured_text?: string;
  text?: string;
  record: { override_text?: string | null; decimals?: number | null; tolerance?: Record<string, any> | null; role?: string };
}
/** With `tolerance` it was opened to give the dimension one. */
export const DimensionDialog: React.FC<Shared & { id: string; tolerance?: boolean }> = ({ id, tolerance: wanted, run, fail, onClose }) => {
  const [facts, setFacts] = useState<DimensionFacts | null>(null);
  const [v, setV] = useState({ text: '', decimals: '', role: 'normal', tolerance: 'none', plus: '0.1', minus: '0.1', fit: 'H7' });
  const [was, setWas] = useState(v);
  useEffect(() => {
    api.ask<DimensionFacts>('drawing.dimension.inspect', { dimension: id }).then(
      (f) => {
        const t = f.record.tolerance ?? null;
        const plus = t?.plus ?? t?.upper;
        const minus = t?.minus ?? t?.lower;
        const now = {
          text: f.record.override_text ?? '',
          decimals: f.record.decimals == null ? '' : String(f.record.decimals),
          role: f.record.role ?? 'normal',
          tolerance: !t ? 'none' : t.fit ? 'fit' : t.upper != null ? 'limits' : plus === minus ? 'symmetric' : 'deviation',
          plus: String(plus ?? 0.1),
          minus: String(minus ?? 0.1),
          fit: t?.fit ?? 'H7',
        };
        setFacts(f);
        setV(wanted && !t ? { ...now, role: 'normal', tolerance: 'symmetric' } : now);
        setWas(now);
      },
      (e) => (fail(e), onClose())
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!facts) return null;
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const number = (t: string) => (t.trim() !== '' && Number.isFinite(Number(t)) ? Number(t) : null);
  const tolerance = (): Record<string, unknown> | null => {
    const [plus, minus] = [number(v.plus), number(v.tolerance === 'symmetric' ? v.plus : v.minus)];
    return v.tolerance === 'none' ? null : v.tolerance === 'fit' ? { fit: v.fit.trim() } : v.tolerance === 'limits' ? { upper: plus, lower: minus } : { plus, minus };
  };
  const fine = v.tolerance === 'none' || (v.tolerance === 'fit' ? v.fit.trim() !== '' : number(v.plus) != null && (v.tolerance === 'symmetric' || number(v.minus) != null));
  const accept = () => {
    if (!fine) return;
    const change: Record<string, unknown> = {};
    if (v.text !== was.text) change.override_text = v.text || null;
    if (v.decimals !== was.decimals) change.decimals = Number(v.decimals || 2);
    if (v.role !== was.role) change.role = v.role;
    if (['tolerance', 'plus', 'minus', 'fit'].some((k) => v[k as keyof typeof v] !== was[k as keyof typeof v])) change.tolerance = tolerance();
    if (!Object.keys(change).length) return onClose();
    void run('drawing.dimension.edit', { dimension: id, set: change }).then(onClose, fail);
  };
  return (
    <DialogFrame title="Dimension" canAccept={fine} onAccept={accept} onCancel={onClose}>
      <Text label="Text" focus={!wanted} value={v.text} hint={facts.measured_text} onChange={(text) => set({ text })} onAccept={accept} />
      <Select label="Type" value={v.role} options={ROLES} onChange={(role) => set({ role, ...(role === 'normal' ? {} : { tolerance: 'none' }) })} />
      <Select label="Decimals" value={v.decimals} options={[...(was.decimals === '' ? [{ id: '', label: 'Like the drawing' }] : []), ...['0', '1', '2', '3', '4'].map((d) => ({ id: d, label: d === '0' ? '0' : `0.${'0'.repeat(Number(d))}` }))]} onChange={(decimals) => set({ decimals })} />
      {v.role === 'normal' ? <Select label="Tolerance" value={v.tolerance} options={TOLERANCES} onChange={(tolerance) => set({ tolerance })} /> : null}
      {v.role !== 'normal' || v.tolerance === 'none' ? null : v.tolerance === 'fit' ? (
        <Text label="Fit" value={v.fit} onChange={(fit) => set({ fit })} onAccept={accept} />
      ) : (
        <>
          <Text focus={wanted} label={v.tolerance === 'limits' ? 'Upper limit' : v.tolerance === 'symmetric' ? 'Plus/minus' : 'Plus'} value={v.plus} onChange={(plus) => set({ plus })} onAccept={accept} />
          {v.tolerance === 'symmetric' ? null : <Text label={v.tolerance === 'limits' ? 'Lower limit' : 'Minus'} value={v.minus} onChange={(minus) => set({ minus })} onAccept={accept} />}
        </>
      )}
      <p className="ss-panel-note">{'{value}'} in the text stands for the measured size.</p>
    </DialogFrame>
  );
};

/* ------------------------------------------------------------------ geometric tolerances */

const CHARACTERISTICS: Array<{ id: string; label: string; sign: string }> = [
  { id: 'straightness', label: 'Straightness', sign: '⏤' },
  { id: 'flatness', label: 'Flatness', sign: '⏥' },
  { id: 'roundness', label: 'Circularity', sign: '○' },
  { id: 'cylindricity', label: 'Cylindricity', sign: '⌭' },
  { id: 'line_profile', label: 'Profile of a line', sign: '⌒' },
  { id: 'surface_profile', label: 'Profile of a surface', sign: '⌓' },
  { id: 'parallelism', label: 'Parallelism', sign: '∥' },
  { id: 'perpendicularity', label: 'Perpendicularity', sign: '⟂' },
  { id: 'angularity', label: 'Angularity', sign: '∠' },
  { id: 'position', label: 'Position', sign: '⌖' },
  { id: 'concentricity', label: 'Concentricity', sign: '◎' },
  { id: 'symmetry', label: 'Symmetry', sign: '⌯' },
  { id: 'circular_runout', label: 'Circular runout', sign: '↗' },
  { id: 'total_runout', label: 'Total runout', sign: '⌰' },
];
const CONDITIONS: Options = [
  { id: 'none', label: 'None' },
  { id: 'maximum', label: 'Maximum material' },
  { id: 'least', label: 'Least material' },
];
const CIRCLED: Record<string, string> = { maximum: 'Ⓜ', least: 'Ⓛ' };
/** The engine's reasons, in the words used here. */
const WHY_NOT: Array<[RegExp, string]> = [
  [/derived feature of size/, 'Click a round hole or a dimension for this one'],
  [/controls a surface/, 'Click a line for this one, not a dimension'],
  [/form tolerances/, 'Click a line for this one, not a dimension'],
  [/ISO only|ASME/i, 'Not part of ASME Y14.5'],
];
interface GdtChoices {
  characteristics: Array<{ name: string; why_not?: string }>;
  options: Array<{ name: 'diameter' | 'material' | 'projected' | 'datums'; why_not?: string }>;
  needs_datum: boolean;
  letters: string[];
  next_letter: string;
  standard: string;
}
interface FrameRecord {
  view: string;
  controls: Record<string, unknown>;
  characteristic: string;
  zone: { value_mm: number; shape: string; material: string | null; projected_height_mm: number | null };
  datums?: Array<{ identifier: string; material?: string | null }>;
}
export type FramePlace = Holds & { at: P2 };
const LAST_FRAME = 'solidshape.frame';
export const FrameDialog: React.FC<Shared & { id?: string; place?: FramePlace }> = ({ id, place, run, fail, onClose }) => {
  /** What the tolerance is on, as the engine's questions put it. */
  const [on, setOn] = useState<Array<'surface' | 'diameter' | 'size'> | null>(null);
  const [v, setV] = useState({ characteristic: 'flatness', tolerance: '0.1', diameter: false, material: 'none', projected: '', datums: ['', '', ''] });
  const [allowed, setAllowed] = useState<GdtChoices | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  useEffect(() => {
    void (async () => {
      let controls = place?.controls;
      let round = place?.round ?? false;
      if (id) {
        const { record: r } = await api.ask<{ record: FrameRecord }>('drawing.gdt.frame.inspect', { frame: id });
        controls = r.controls;
        round = 'axis' in r.controls || 'face' in r.controls;
        set({
          characteristic: r.characteristic,
          tolerance: String(r.zone.value_mm),
          diameter: r.zone.shape === 'diameter',
          material: r.zone.material ?? 'none',
          projected: r.zone.projected_height_mm ? String(r.zone.projected_height_mm) : '',
          datums: [0, 1, 2].map((i) => (r.datums?.[i] ? `${r.datums[i].identifier}:${r.datums[i].material ?? 'none'}` : '')),
        });
      } else {
        try {
          const last = JSON.parse(localStorage.getItem(LAST_FRAME) || '{}');
          set({ ...(last.characteristic ? { characteristic: last.characteristic } : {}), ...(last.tolerance ? { tolerance: last.tolerance } : {}) });
        } catch {}
      }
      if (controls && 'dimension' in controls) {
        const { record } = await api.ask<{ record: { kind: Record<string, any> } }>('drawing.dimension.inspect', { dimension: controls.dimension });
        const across = 'cylinder' in record.kind || record.kind.radial?.diameter;
        setOn([across ? 'diameter' : 'size']);
      } else setOn(round || (controls && 'axis' in controls) ? ['surface', 'diameter'] : ['surface']);
    })().catch((e) => (fail(e), onClose()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (!on) return;
    let current = true;
    void Promise.all(on.map((pick) => api.ask<GdtChoices>('drawing.gdt.choices', { pick, characteristic: v.characteristic }))).then(([surface, axis]) => {
      if (!current) return;
      // Through a round edge the axis is meant where the surface has no such tolerance.
      const byAxis = /^(position|concentricity)$/;
      const list = surface.characteristics.map((c) => (axis && byAxis.test(c.name) ? axis.characteristics.find((x) => x.name === c.name)! : c));
      setAllowed({ ...(axis && byAxis.test(v.characteristic) ? axis : surface), characteristics: list });
    }, fail);
    return () => void (current = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, v.characteristic]);
  if (!allowed) return null;
  const why = (name: string) => {
    const text = allowed.characteristics.find((c) => c.name === name)?.why_not;
    return text ? WHY_NOT.find(([re]) => re.test(text))?.[1] ?? text : undefined;
  };
  const can = (name: GdtChoices['options'][number]['name']) => !allowed.options.find((o) => o.name === name)?.why_not;
  const amount = Number(v.tolerance);
  const datums = can('datums') ? v.datums.filter(Boolean) : [];
  const twice = new Set(datums.map((d) => d.split(':')[0])).size < datums.length;
  const missing = allowed.needs_datum && !datums.length;
  const fine = v.tolerance.trim() !== '' && amount > 0 && !why(v.characteristic) && !missing && !twice;
  const accept = () => {
    if (!fine) return;
    const record = {
      characteristic: v.characteristic,
      tolerance_mm: amount,
      diameter: can('diameter') && v.diameter,
      material: can('material') ? v.material : 'none',
      ...(can('projected') && Number(v.projected) > 0 ? { projected_height_mm: Number(v.projected) } : id ? { projected_height_mm: 0 } : {}),
      datums: datums.map((d) => {
        const [letters, material] = d.split(':');
        return { letters, ...(can('material') && material !== 'none' ? { material } : {}) };
      }),
    };
    localStorage.setItem(LAST_FRAME, JSON.stringify({ characteristic: v.characteristic, tolerance: v.tolerance }));
    setBad(null);
    void run(id ? 'drawing.gdt.frame.edit' : 'drawing.gdt.frame.add', id ? { frame: id, set: record } : { view: place!.view, controls: place!.controls, at: place!.at, ...record }).then(onClose, (e) => (setBad(e instanceof Error ? e.message : String(e)), fail(e)));
  };
  const letters = (i: number): Options => [
    { id: '', label: i ? 'None' : allowed.letters.length ? 'None' : 'There is no datum yet' },
    ...allowed.letters.flatMap((l) => [{ id: `${l}:none`, label: l }, ...(can('material') ? ['maximum', 'least'].map((m) => ({ id: `${l}:${m}`, label: `${l} ${CIRCLED[m]}` })) : [])]),
    // Its datum was deleted.
    ...(v.datums[i] && !allowed.letters.includes(v.datums[i].split(':')[0]) ? [{ id: v.datums[i], label: `${v.datums[i].split(':')[0]} (missing)` }] : []),
  ];
  const sign = CHARACTERISTICS.find((c) => c.id === v.characteristic)!.sign;
  const cells = [sign, `${can('diameter') && v.diameter ? '⌀' : ''}${v.tolerance}${can('material') && v.material !== 'none' ? ` ${CIRCLED[v.material]}` : ''}${can('projected') && Number(v.projected) > 0 ? ` Ⓟ ${v.projected}` : ''}`, ...datums.map((d) => { const [l, m] = d.split(':'); return `${l}${CIRCLED[m] && can('material') ? ` ${CIRCLED[m]}` : ''}`; })];
  return (
    <DialogFrame title="Geometric tolerance" invalid={Boolean(bad)} canAccept={fine} onAccept={accept} onCancel={onClose}>
      <div className="ss-gdt" aria-label="How it reads">
        {cells.map((c, i) => (
          <span key={i}>{c}</span>
        ))}
      </div>
      <Select label="Type" value={v.characteristic} options={CHARACTERISTICS.filter((c) => c.id === v.characteristic || !why(c.id)).map((c) => ({ id: c.id, label: `${c.sign}  ${c.label}` }))} onChange={(characteristic) => set({ characteristic })} />
      <Text label="Tolerance (mm)" focus value={v.tolerance} onChange={(tolerance) => set({ tolerance })} onAccept={accept} />
      {can('diameter') ? <Check label="Diameter zone ⌀" on={v.diameter} onChange={(diameter) => set({ diameter })} /> : null}
      {can('material') ? <Select label="Condition" value={v.material} options={CONDITIONS} onChange={(material) => set({ material })} /> : null}
      {can('projected') ? <Text label="Projected height" value={v.projected} hint="None" onChange={(projected) => set({ projected })} onAccept={accept} /> : null}
      {can('datums')
        ? ['Primary datum', 'Secondary datum', 'Tertiary datum'].map((label, i) =>
            i && !v.datums[i - 1] ? null : (
              <Select
                key={label}
                label={label}
                value={v.datums[i]}
                options={letters(i)}
                onChange={(d) => set({ datums: v.datums.map((x, k) => (k === i ? d : k > i && !d ? '' : x)) })}
              />
            )
          )
        : null}
      {missing || twice ? <p className="ss-panel-note">{twice ? 'Each datum can be named once.' : allowed.letters.length ? 'This one is measured from a datum. Choose which.' : 'This one is measured from a datum. Place one with the Datum tool first.'}</p> : null}
    </DialogFrame>
  );
};

export const DatumDialog: React.FC<Shared & { id: string }> = ({ id, run, fail, onClose }) => {
  const [was, setWas] = useState<string | null>(null);
  const [letters, setLetters] = useState('');
  useEffect(() => {
    api.ask<{ record: { letters: string } }>('drawing.gdt.datum.inspect', { datum: id }).then(({ record }) => (setWas(record.letters), setLetters(record.letters)), (e) => (fail(e), onClose()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (was == null) return null;
  const fine = /^[A-HJ-NPR-Z]{1,2}$/.test(letters);
  const accept = () => {
    if (!fine) return;
    if (letters === was) return onClose();
    void (async () => {
      const gesture = `datum-${Date.now()}`;
      const { result } = await run('drawing.gdt.datum.edit', { datum: id, set: { letters } }, gesture);
      // The tolerances that are measured from it go along.
      for (const frame of (result.needs_attention || []) as string[]) {
        const { record } = await api.ask<{ record: FrameRecord }>('drawing.gdt.frame.inspect', { frame });
        await run('drawing.gdt.frame.edit', { frame, set: { datums: record.datums!.map((d) => ({ letters: d.identifier === was ? letters : d.identifier, ...(d.material ? { material: d.material } : {}) })) } }, gesture);
      }
    })().then(onClose, fail);
  };
  return (
    <DialogFrame title="Datum" invalid={!fine} canAccept={fine} onAccept={accept} onCancel={onClose}>
      <Text label="Letter" focus value={letters} onChange={(t) => setLetters(t.toUpperCase().trim())} onAccept={accept} />
      {fine ? null : <p className="ss-panel-note">One or two letters, but not I, O or Q.</p>}
    </DialogFrame>
  );
};

/* ------------------------------------------------------------------ surface finish */

const line = (a: P2, b: P2) => ({ type: 'line', a, b });
const HOOK = { stroke: { path: [line([-2.5, 4.33], [0, 0]), line([0, 0], [5, 8.66]), line([5, 8.66], [19, 8.66])], line: 'thin' } };
/** The symbols of ISO 21920, drawn for the engine, which has none of its own. */
const FINISHES = [
  { id: 'Surface finish, machined', label: 'Machined', extra: [{ stroke: { path: [line([-2.5, 4.33], [2.5, 4.33])], line: 'thin' } }] },
  { id: 'Surface finish, any process', label: 'Any process', extra: [] },
  { id: 'Surface finish, not machined', label: 'Not machined', extra: [{ stroke: { path: [{ type: 'arc', center: [0, 2.9], radius: 1.44, start: 0, sweep: 2 * Math.PI }], closed: true, line: 'thin' } }] },
];
export type FinishPlace = { anchor: Record<string, unknown>; at: P2; angle: number };
const LAST_FINISH = 'solidshape.finish';
export const FinishDialog: React.FC<Shared & { id?: string; place?: FinishPlace; drawing: DrawingState }> = ({ id, place, drawing, run, fail, onClose }) => {
  const [kind, setKind] = useState(FINISHES[0].id);
  const [value, setValue] = useState<string | null>(id ? null : localStorage.getItem(LAST_FINISH) || 'Ra 3.2');
  useEffect(() => {
    if (id) api.ask<{ record: { answers: Record<string, string> } }>('drawing.symbol.placed.inspect', { placement: id }).then(({ record }) => setValue(record.answers.value ?? ''), (e) => (fail(e), onClose()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (value == null) return null;
  const accept = () => {
    void (async () => {
      const answers = { value: value.trim() };
      if (id) return void (await run('drawing.symbol.placed.edit', { placement: id, set: { answers } }));
      localStorage.setItem(LAST_FINISH, value.trim());
      const gesture = `finish-${Date.now()}`;
      const made = drawing.symbols.find((s) => s.name === kind)?.id;
      const pieces = [HOOK, ...FINISHES.find((f) => f.id === kind)!.extra, { text: { at: [5.8, 5], cap_mm: 2.5, align: 'left', content: [{ field: { source: 'prompt', key: 'value' } }] } }];
      const symbol = made ?? (await run('drawing.symbol.define', { name: kind, pieces }, gesture)).result.symbol;
      await run('drawing.symbol.place', { symbol, ...place, answers }, gesture);
    })().then(onClose, fail);
  };
  return (
    <DialogFrame title="Surface finish" onAccept={accept} onCancel={onClose}>
      <Text label="Roughness" focus value={value} hint="Ra 3.2" onChange={setValue} onAccept={accept} />
      {id ? null : <Select label="Surface" value={kind} options={FINISHES.map(({ id, label }) => ({ id, label }))} onChange={setKind} />}
    </DialogFrame>
  );
};

/* ------------------------------------------------------------------ notes */

export type NotePlace = { anchor: Record<string, unknown>; at: P2 };
export const NoteDialog: React.FC<Shared & { id?: string; place?: NotePlace }> = ({ id, place, run, fail, onClose }) => {
  const [v, setV] = useState<{ content: string; cap: string; align: string } | null>(id ? null : { content: '', cap: '3.5', align: 'left' });
  useEffect(() => {
    if (id)
      api
        .ask<{ text: string; align?: string; record: { cap_mm?: number | null } }>('drawing.note.inspect', { note: id })
        .then((n) => setV({ content: n.text, cap: String(n.record.cap_mm ?? 3.5), align: n.align ?? 'left' }), (e) => (fail(e), onClose()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!v) return null;
  const cap = Number(v.cap);
  const fine = v.content.trim() !== '' && cap >= 0.5 && cap <= 100;
  const accept = () => {
    if (!fine) return;
    const text = { content: v.content, cap_mm: cap, align: v.align };
    void run(id ? 'drawing.note.edit' : 'drawing.note.add', id ? { note: id, set: text } : { ...place, ...text }).then(onClose, fail);
  };
  return (
    <DialogFrame title="Note" invalid={!fine} canAccept={fine} onAccept={accept} onCancel={onClose}>
      <textarea
        autoFocus
        className="ss-dlg-area"
        rows={4}
        aria-label="Text"
        placeholder="Text"
        value={v.content}
        onChange={(e) => setV({ ...v, content: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) accept();
        }}
      />
      <Text label="Text height (mm)" value={v.cap} onChange={(c) => setV({ ...v, cap: c })} onAccept={accept} />
      <Select label="Alignment" value={v.align} options={[{ id: 'left', label: 'Left' }, { id: 'centre', label: 'Center' }, { id: 'right', label: 'Right' }]} onChange={(align) => setV({ ...v, align })} />
    </DialogFrame>
  );
};

/* ------------------------------------------------------------------ sheets */

const CELLS: Record<string, string> = {
  title: 'Title',
  reference: 'Drawing number',
  document_type: 'Document type',
  created_by: 'Created by',
  approved_by: 'Approved by',
  date_of_issue: 'Date of issue',
  language: 'Language',
  material: 'Material',
  finish: 'Finish',
  mass: 'Mass',
  legal_owner: 'Legal owner',
  general_tolerances: 'General tolerances',
  revision: 'Revision',
  status: 'Status',
  department: 'Department',
};
/** The paper of a sheet: a size with a name, and which way it lies. */
const paperOf = (size: P2) => {
  const [long, short] = [Math.max(...size), Math.min(...size)];
  return { size: SIZES.find((s) => Math.abs(PAPER[s][0] - long) < 1 && Math.abs(PAPER[s][1] - short) < 1) ?? '', orientation: size[0] >= size[1] ? 'landscape' : 'portrait' };
};
export const SheetDialog: React.FC<Shared & { drawing: DrawingState; sheet: SheetInfo }> = ({ drawing, sheet, run, fail, onClose }) => {
  const start = { name: sheet.name, ...paperOf(sheet.size), scale: sheet.scale ?? '', projection: drawing.projection, tangent: drawing.tangentEdges, standard: drawing.standard };
  const [v, setV] = useState(start);
  const [cells, setCells] = useState<Record<string, string>>({});
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const accept = () => {
    const change: Record<string, unknown> = {};
    if (v.name.trim() && v.name !== start.name) change.name = v.name.trim();
    if (v.size !== start.size) change.size = { standard: v.size };
    if (v.orientation !== start.orientation) change.orientation = v.orientation;
    if (v.scale !== start.scale) change.scale = v.scale || null;
    if (Object.keys(cells).length) change.title_block_overrides = cells;
    const whole: Record<string, unknown> = {};
    if (v.projection !== start.projection) whole.projection = v.projection;
    if (v.tangent !== start.tangent) whole.tangent_edges = v.tangent;
    const gesture = `sheet-${Date.now()}`;
    void (async () => {
      if (Object.keys(whole).length) await run('drawing.set', whole, gesture);
      if (v.standard !== start.standard) await run('drawing.gdt.standard', { standard: v.standard }, gesture);
      if (Object.keys(change).length) await run('drawing.sheet.set', { sheet: sheet.id, ...change }, gesture);
    })().then(onClose, fail);
  };
  const scales = v.scale && !SCALES.includes(v.scale) ? [v.scale, ...SCALES] : SCALES;
  return (
    <DialogFrame wide title="Sheet properties" onAccept={accept} onCancel={onClose}>
      <Text label="Name" value={v.name} onChange={(name) => set({ name })} onAccept={accept} />
      <Select label="Size" value={v.size} options={[...(start.size ? [] : [{ id: '', label: 'Its own' }]), ...SIZES.map((s) => ({ id: s, label: s.toUpperCase() }))]} onChange={(size) => set({ size })} />
      <Select label="Orientation" value={v.orientation} options={[{ id: 'landscape', label: 'Landscape' }, { id: 'portrait', label: 'Portrait' }]} onChange={(orientation) => set({ orientation })} />
      <Select label="Scale" value={v.scale} options={[{ id: '', label: 'Each view its own' }, ...scales.map((s) => ({ id: s, label: s }))]} onChange={(scale) => set({ scale })} />
      <Select label="Projection" value={v.projection} options={PROJECTIONS} onChange={(projection) => set({ projection })} />
      <Select label="Tangent edges" value={v.tangent} options={[{ id: 'hide', label: 'Hidden' }, { id: 'show', label: 'Shown' }]} onChange={(tangent) => set({ tangent })} />
      <Select label="Tolerances" value={v.standard} options={[{ id: 'iso', label: 'ISO 1101' }, { id: 'asme', label: 'ASME Y14.5' }]} onChange={(standard) => set({ standard })} />
      {sheet.cells.some((c) => CELLS[c.name]) ? <div className="ss-dlg-row head">Title block</div> : null}
      {sheet.cells.filter((c) => CELLS[c.name]).map((c) => (
        <Text key={c.name} label={CELLS[c.name]} value={cells[c.name] ?? c.text} onChange={(t) => setCells({ ...cells, [c.name]: t })} onAccept={accept} />
      ))}
    </DialogFrame>
  );
};

/* ------------------------------------------------------------------ export */

const FORMATS = [
  { id: 'pdf', label: 'PDF', all: true },
  { id: 'dxf', label: 'DXF' },
  { id: 'svg', label: 'SVG' },
  { id: 'png', label: 'PNG' },
];
export const ExportDrawing: React.FC<{ name: string; drawing: DrawingState; onDone: (m: string) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ name: tab, drawing, onDone, onError, onClose }) => {
  const [name, setName] = useState(tab);
  const [format, setFormat] = useState('pdf');
  const [sheet, setSheet] = useState(drawing.sheets.length > 1 ? '' : drawing.sheet);
  const [dpi, setDpi] = useState('300');
  const [busy, setBusy] = useState(false);
  const all = FORMATS.find((f) => f.id === format)!.all;
  const run = () => {
    setBusy(true);
    api
      .exportDrawing({ name: name.trim(), format, sheet: (all ? sheet : sheet || drawing.sheet) || undefined, dpi: Number(dpi) })
      .then((r) => {
        save(r);
        onDone(`Exported ${r.name}`);
        onClose();
      })
      .catch((e) => {
        setBusy(false);
        onError(e);
      });
  };
  return (
    <Modal wide title="Export" action={busy ? 'Exporting…' : 'Export'} off={busy || !name.trim()} onAction={run} onClose={onClose}>
      <label>
        File name
        <input autoFocus className="ss-input" value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Format
        <select className="ss-input" value={format} onChange={(e) => setFormat(e.target.value)}>
          {FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      {drawing.sheets.length > 1 ? (
        <label>
          Sheets
          <select className="ss-input" value={all ? sheet : sheet || drawing.sheet} onChange={(e) => setSheet(e.target.value)}>
            {all ? <option value="">All sheets</option> : null}
            {drawing.sheets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {format === 'png' ? (
        <label>
          Resolution
          <select className="ss-input" value={dpi} onChange={(e) => setDpi(e.target.value)}>
            {['150', '300', '600'].map((d) => (
              <option key={d} value={d}>
                {d} dpi
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </Modal>
  );
};

/** What is said about a thing on the sheet where it has no name of its own. */
export const NAMES: Record<string, string> = {
  dimension: 'Dimension',
  note: 'Note',
  balloon: 'Balloon',
  parts_list: 'Parts list',
  revision_table: 'Revision table',
  centre_mark: 'Center mark',
  centre_line: 'Center line',
  title_block: 'Title block',
  feature_frame: 'Geometric tolerance',
  datum_feature: 'Datum',
  placed_symbol: 'Surface finish',
};
export const nameOf = (o: SheetObject, sheet: SheetInfo) => sheet.views.find((v) => v.id === o.id)?.label ?? NAMES[o.kind] ?? 'Annotation';
