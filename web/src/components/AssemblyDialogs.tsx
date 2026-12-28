import React, { useEffect, useState } from 'react';
import { api, download } from '../api';
import { DialogFrame, Dropdown, NumberField } from '../features/FeatureDialog';
import { sources } from '../features/defs';
import { jointType } from '../features/joints';
import { Icon } from '../icons';
import type { AppState, DialogKind, JointItem } from '../types';
import { show } from '../viewer/measure';
import { TAB_ICONS } from './BottomBar';

type Run = (command: string, params: Record<string, unknown>) => Promise<unknown>;
interface Shared {
  state: AppState;
  onError: (e: unknown) => void;
  onClose: () => void;
}

/** Each click puts in one more. */
export const InsertParts: React.FC<Shared & { onInsert: (studio: string, configuration?: number, parts?: string[]) => Promise<unknown> }> = ({ state, onInsert, onError, onClose }) => {
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState<Record<string, string>>({});
  const from = sources(state);
  const put = (key: string, part?: string) => {
    if (busy) return;
    setBusy(true);
    onInsert(key, config[key] ? Number(config[key]) : undefined, part ? [part] : undefined)
      .catch(onError)
      .finally(() => setBusy(false));
  };
  return (
    <DialogFrame title="Insert parts and assemblies" onAccept={onClose} onCancel={onClose}>
      {from.length ? (
        <div className="ss-insert">
          {from.map((t) => (
            <div key={t.key}>
              <button type="button" title={`Insert ${t.name}`} disabled={busy} onClick={() => put(t.key)}>
                <Icon name={TAB_ICONS[t.type]} size={16} />
                <span>{t.name}</span>
                <Icon name="plus" size={13} />
              </button>
              {t.parts && t.parts.length > 1
                ? t.parts.map((n) => (
                    <button key={n} type="button" className="part" title={`Insert ${n} of ${t.name}`} disabled={busy} onClick={() => put(t.key, n)}>
                      <Icon name="part" size={15} />
                      <span>{n}</span>
                      <Icon name="plus" size={13} />
                    </button>
                  ))
                : null}
              {t.configs.length ? (
                <div className="ss-dlg-row select">
                  <span className="lbl">Configuration</span>
                  <Dropdown value={config[t.key] ?? ''} options={[{ id: '', label: 'The one shown there' }, ...t.configs.map((c) => ({ id: String(c.id), label: c.name }))]} onChange={(id) => setConfig({ ...config, [t.key]: id })} />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="ss-panel-note">There is no Part Studio in this document that could be inserted.</p>
      )}
    </DialogFrame>
  );
};

const RELATIONS = [
  { id: 'gear', label: 'Gear', command: 'joint.gear' },
  { id: 'rackPinion', label: 'Rack and pinion', command: 'joint.rack_pinion' },
  { id: 'screw', label: 'Screw', command: 'joint.screw' },
  { id: 'motionLink', label: 'Motion link', command: 'joint.motion_link' },
];
/** One joint that drives another. */
export const Relation: React.FC<Shared & { kind: DialogKind; run: Run }> = ({ kind: first, state, run, onError, onClose }) => {
  const [kind, setKind] = useState<string>(first);
  const joints = state.assembly?.joints ?? [];
  const of = (...types: string[]) => joints.filter((j) => types.includes(j.type));
  const [left, right] =
    kind === 'gear' ? [of('revolute'), of('revolute')] : kind === 'rackPinion' ? [of('revolute'), of('slider')] : kind === 'screw' ? [of('cylindrical', 'revolute'), of('slider')] : [joints.filter((j) => j.values.length), joints.filter((j) => j.values.length)];
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [v, setV] = useState<Record<string, string>>({ ra: '10 mm', rb: '20 mm', radius: '10 mm', pitch: '2 mm', ratio: '1', offset: '0' });
  const [reverse, setReverse] = useState(false);
  const [one, two] = [left.find((j) => String(j.id) === a), right.find((j) => String(j.id) === b)];
  const alone = kind === 'screw' && one?.type === 'cylindrical';
  const ready = one && (alone || (two && two !== one));
  const accept = () => {
    if (!ready) return;
    const pair = alone ? { joint: one.id } : { a: one.id, b: two!.id };
    const size = kind === 'gear' ? { ra: v.ra, rb: v.rb, reverse } : kind === 'rackPinion' ? { radius: v.radius, reverse } : kind === 'screw' ? { pitch: v.pitch, reverse } : { ratio: Number(v.ratio), offset: Number(v.offset) };
    void run(RELATIONS.find((r) => r.id === kind)!.command, { ...pair, ...size }).then(onClose, onError);
  };
  const list = (label: string, value: string, set: (id: string) => void, from: JointItem[]) => (
    <div className="ss-dlg-row select stack">
      <span className="lbl">{label}</span>
      <Dropdown value={from.some((j) => String(j.id) === value) ? value : ''} options={from.length ? from.map((j) => ({ id: String(j.id), label: j.name })) : [{ id: '', label: 'There is no such joint yet', off: 'Make the joint first' }]} onChange={set} />
    </div>
  );
  const num = (key: string, label: string, unit = 'mm') => (
    <div className="ss-dlg-row num">
      <span className="lbl">{label}</span>
      <NumberField value={v[key]} unit={unit && state.doc.units} onCommit={(t) => setV({ ...v, [key]: t })} onAccept={accept} />
    </div>
  );
  const flip = (label: string) => (
    <label className="ss-dlg-row check">
      <input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
  return (
    <DialogFrame title={RELATIONS.find((r) => r.id === kind)!.label} invalid={!ready} canAccept={Boolean(ready)} onAccept={accept} onCancel={onClose}>
      <div className="ss-dlg-row select">
        <span className="lbl">Relation type</span>
        <Dropdown value={kind} options={RELATIONS} onChange={setKind} />
      </div>
      {list(kind === 'gear' ? 'First gear (revolute joint)' : kind === 'rackPinion' ? 'Pinion (revolute joint)' : kind === 'screw' ? 'Screw (cylindrical or revolute joint)' : 'Driving joint', a, setA, left)}
      {alone ? null : list(kind === 'gear' ? 'Second gear (revolute joint)' : kind === 'rackPinion' ? 'Rack (slider joint)' : kind === 'screw' ? 'What it moves (slider joint)' : 'Driven joint', b, setB, right.filter((j) => j !== one))}
      {kind === 'gear' ? (
        <>
          {num('ra', 'First pitch radius')}
          {num('rb', 'Second pitch radius')}
          {flip('Same direction')}
        </>
      ) : kind === 'rackPinion' ? (
        <>
          {num('radius', 'Pitch radius')}
          {flip('Reverse direction')}
        </>
      ) : kind === 'screw' ? (
        <>
          {num('pitch', 'Travel per turn')}
          {flip('Left-hand thread')}
        </>
      ) : (
        <>
          {num('ratio', 'Ratio', '')}
          {num('offset', 'Offset', '')}
        </>
      )}
    </DialogFrame>
  );
};

/** Moves a joint by its values: the slider shows it at once, letting go keeps it. */
export const JointValues: React.FC<{ joint: JointItem; onPreview: (params: Record<string, unknown>) => void; onCommit: (params: Record<string, unknown>) => void; onClose: () => void }> = ({ joint, onPreview, onCommit, onClose }) => {
  const [moving, setMoving] = useState<{ i: number; x: number } | null>(null);
  useEffect(() => setMoving(null), [joint]);
  const params = (index: number, value: number | string) => ({ joint: joint.id, index, value });
  const names = jointType(joint.type)?.moves ?? [];
  return (
    <DialogFrame title={joint.name} onCancel={onClose}>
      {joint.values.map((x, i) => {
        const reach = x.unit === 'deg' ? 180 : 100;
        const [min, max] = [x.limits?.[0] ?? Math.min(-reach, x.value), x.limits?.[1] ?? Math.max(reach, x.value)];
        const now = moving?.i === i ? moving.x : x.value;
        const done = () => moving?.i === i && onCommit(params(i, moving.x));
        return (
          <React.Fragment key={x.name}>
            <div className="ss-dlg-row num">
              <span className="lbl">{names[i]?.label ?? x.name[0].toUpperCase() + x.name.slice(1)}</span>
              <NumberField value={`${Number(now.toFixed(2))} ${x.unit}`} unit={x.unit} onCommit={(t) => onCommit(params(i, t))} onAccept={onClose} />
            </div>
            <div className="ss-panel-row">
              <input
                type="range"
                className="grow"
                aria-label={`${joint.name} ${x.name}`}
                min={min}
                max={max}
                step={x.unit === 'deg' ? 1 : 0.5}
                value={now}
                onChange={(e) => {
                  const to = Number(e.target.value);
                  setMoving({ i, x: to });
                  onPreview(params(i, to));
                }}
                onPointerUp={done}
                onKeyUp={done}
              />
            </div>
          </React.Fragment>
        );
      })}
    </DialogFrame>
  );
};

interface BomRow {
  item: number | string;
  definition: string;
  part_number: string;
  description: string;
  material: string;
  count: number;
  mass_g?: number | null;
}
const COLUMNS: Array<[string, (r: BomRow) => string | number]> = [
  ['Item', (r) => r.item],
  ['Name', (r) => r.definition],
  ['Quantity', (r) => r.count],
  ['Material', (r) => (r.material === 'Default' ? '' : r.material)],
  ['Mass each (g)', (r) => (r.mass_g == null ? '' : Number(r.mass_g.toFixed(2)))],
  ['Mass (g)', (r) => (r.mass_g == null ? '' : Number((r.mass_g * r.count).toFixed(2)))],
];
export const BillOfMaterials: React.FC<Shared> = ({ state, onError, onClose }) => {
  const [rows, setRows] = useState<BomRow[] | null>(null);
  useEffect(() => {
    let on = true;
    api.ask<{ rows: BomRow[] }>('assembly.bom', { mass: true }).then((r) => on && setRows(r.rows), (e) => on && onError(e));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.doc.revision, state.activeTabId]);
  const cell = (x: string | number) => (/[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x));
  const name = state.tabs.find((t) => t.id === state.activeTabId)?.name ?? 'Assembly';
  return (
    <DialogFrame title="Bill of materials" wide onCancel={onClose}>
      {rows?.length ? (
        <>
          <div className="ss-configs ss-bom">
            <table>
              <thead>
                <tr>
                  {COLUMNS.map(([title]) => (
                    <th key={title}>{title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.item}>
                    {COLUMNS.map(([title, of]) => (
                      <td key={title}>{of(r)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ss-panel-row">
            <span className="grow" />
            <button type="button" className="ss-secondary-btn" onClick={() => download(`${name} bill of materials.csv`, [COLUMNS.map(([t]) => cell(t)).join(','), ...rows.map((r) => COLUMNS.map(([, of]) => cell(of(r))).join(','))].join('\r\n'))}>
              Download CSV
            </button>
          </div>
        </>
      ) : (
        <p className="ss-panel-note">{rows ? 'There is nothing in this assembly yet.' : 'Counting…'}</p>
      )}
    </DialogFrame>
  );
};

interface Overlap {
  a: string;
  b: string;
  volume_mm3?: number;
}
/** Parts that take up the same space. */
export const Interference: React.FC<Shared & { onShow: (names: string[]) => void }> = ({ state, onError, onClose, onShow }) => {
  const [found, setFound] = useState<Overlap[] | null>(null);
  useEffect(() => {
    let on = true;
    setFound(null);
    api.ask<{ interferences: Overlap[] }>('inspect.interference', {}).then((r) => on && setFound(r.interferences), (e) => on && onError(e));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.doc.revision, state.activeTabId]);
  return (
    <DialogFrame title="Interference detection" onCancel={onClose}>
      {found?.length ? (
        <div className="ss-insert">
          {found.map((x) => (
            <button key={`${x.a}|${x.b}`} type="button" title="Show the two parts" onClick={() => onShow([x.a, x.b])}>
              <Icon name="interference" size={16} />
              <span>
                {x.a} and {x.b}
              </span>
              {x.volume_mm3 != null ? <small>{show({ value: x.volume_mm3, power: 3 }, state.doc.units)}</small> : null}
            </button>
          ))}
        </div>
      ) : (
        <p className="ss-panel-note">{found ? 'No two parts overlap.' : 'Checking…'}</p>
      )}
    </DialogFrame>
  );
};
