import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { PropertyValues } from '../types';
import { Modal } from './Modal';

const TEXTS: Array<[string, string]> = [
  ['partNumber', 'Part number'],
  ['revision', 'Revision'],
];
const MORE: Array<[string, string]> = [
  ['vendor', 'Vendor'],
  ['project', 'Project'],
  ['productLine', 'Product line'],
];
const TITLES: Array<[string, string]> = [
  ['title1', 'Title 1'],
  ['title2', 'Title 2'],
  ['title3', 'Title 3'],
];
const STATES = ['In progress', 'Pending', 'Released', 'Obsolete', 'Rejected', 'Discarded'];
const UNITS = ['Centimeter', 'Foot', 'Inch', 'Meter', 'Millimeter', 'Yard', 'Gram', 'Kilogram', 'Ounce', 'Pound', 'Liter', 'Gallon', 'Each', 'Fluid ounce', 'Milliliter', 'Centiliter', 'Package'];

export interface PropertyChange {
  name: string;
  props: PropertyValues;
  /** Only when they were changed; mass in kilograms, null to go by the material again. */
  material?: string;
  mass?: number | null;
}
interface PropertiesProps {
  /** A part, or null for the Part Studio. */
  part: string | null;
  name: string;
  props: PropertyValues;
  onSave: (change: PropertyChange) => Promise<void>;
  onClose: () => void;
}

export const Properties: React.FC<PropertiesProps> = ({ part, name: named, props, onSave, onClose }) => {
  const [name, setName] = useState(named);
  const [v, setV] = useState<PropertyValues>(props);
  const [kept, setKept] = useState({ name: named, v: props });
  const [materials, setMaterials] = useState<string[]>([]);
  const [now, setNow] = useState<{ material: string; grams: number } | null>(null);
  const [material, setMaterial] = useState('');
  const [own, setOwn] = useState(props.mass != null);
  const [mass, setMass] = useState(props.mass != null ? String(props.mass) : '');
  const [busy, setBusy] = useState(false);
  const first = useRef(true);
  const read = () =>
    part
      ? api.ask<{ bodies: Array<{ material: string; mass_g: number }> }>('inspect.measure', { bodies: [kept.name] }).then((r) => {
          const b = r.bodies?.[0];
          if (!b) return;
          setNow({ material: b.material, grams: b.mass_g });
          setMaterial((m) => (first.current ? b.material : m));
          first.current = false;
        }, () => {})
      : undefined;
  useEffect(() => {
    if (part) Promise.all([api.prefs(), api.ask<{ materials: Array<{ name: string }> }>('material.list')]).then(([p, r]) => setMaterials([...p.materials, ...r.materials].map((m) => m.name)), () => {});
  }, [part]);
  useEffect(() => void read(), [kept]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: string, value: string | boolean) => setV((x) => ({ ...x, [key]: value }));
  const kg = own && Number(mass) > 0 ? Number(mass) : null;
  const clean = (x: PropertyValues) => JSON.stringify(Object.entries(x).filter(([, y]) => y !== '' && y !== false && y != null).sort());
  const all: PropertyValues = { ...v, mass: kg ?? undefined };
  const newMaterial = now != null && material !== now.material;
  const changed = name.trim() !== kept.name || clean(all) !== clean(kept.v) || newMaterial;
  const bad = !name.trim() || (own && !(Number(mass) > 0));
  const save = async (close: boolean) => {
    if (busy || bad) return;
    if (!changed) return close ? onClose() : undefined;
    setBusy(true);
    try {
      await onSave({ name: name.trim(), props: all, ...(newMaterial ? { material } : {}), ...(kg !== (kept.v.mass ?? null) ? { mass: kg } : {}) });
      if (close) return onClose();
      first.current = true;
      setKept({ name: name.trim(), v: all });
    } catch {
      // The message is on screen; the dialog stays as it is.
    } finally {
      setBusy(false);
    }
  };
  const text = ([key, label]: [string, string]) => (
    <label key={key}>
      {label}
      <input className="ss-input" maxLength={256} value={String(v[key] ?? '')} onChange={(e) => set(key, e.target.value)} />
    </label>
  );
  const list = (key: string, label: string, options: string[], none?: string) => (
    <label>
      {label}
      <select className="ss-input" value={String(v[key] ?? (none == null ? options[0] : ''))} onChange={(e) => set(key, e.target.value)}>
        {none != null ? <option value="">{none}</option> : null}
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  return (
    <Modal
      wide
      title="Properties"
      action="Save"
      off={busy || bad || !changed}
      onAction={() => void save(true)}
      onClose={onClose}
      cancel="Close"
      left={
        <>
          <button
            type="button"
            className="ss-secondary-btn"
            disabled={!changed}
            onClick={() => {
              setName(kept.name);
              setV(kept.v);
              setMaterial(now?.material ?? '');
              setOwn(kept.v.mass != null);
              setMass(kept.v.mass != null ? String(kept.v.mass) : '');
            }}
          >
            Reset all
          </button>
          <span className="grow" />
        </>
      }
      more={
        <button type="button" className="ss-secondary-btn" disabled={busy || bad || !changed} onClick={() => void save(false)}>
          Apply
        </button>
      }
    >
      <h3>{kept.name}</h3>
      <label>
        <span>
          Name <em>*</em>
        </span>
        <input autoFocus className="ss-input" maxLength={256} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Description
        <textarea className="ss-input" rows={2} maxLength={10000} value={String(v.description ?? '')} onChange={(e) => set('description', e.target.value)} />
      </label>
      {TEXTS.map(text)}
      {list('state', 'State', STATES)}
      {MORE.map(text)}
      {part ? (
        <label>
          Material
          <select className="ss-input" value={material} disabled={!now} onChange={(e) => setMaterial(e.target.value)}>
            {[...new Set([now?.material ?? '', ...materials])].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      ) : null}
      {TITLES.map(text)}
      <label className="check">
        <input type="checkbox" checked={Boolean(v.unmanaged)} onChange={(e) => set('unmanaged', e.target.checked)} />
        Not revision managed
      </label>
      {part ? (
        <>
          <label className="check">
            <input type="checkbox" checked={Boolean(v.noBom)} onChange={(e) => set('noBom', e.target.checked)} />
            Exclude from all BOMs
          </label>
          {list('unitOfMeasure', 'Unit of measure', UNITS, '')}
          <div className="mass">
            <span>Mass</span>
            <label className="check">
              <input
                type="checkbox"
                checked={own}
                onChange={(e) => {
                  setOwn(e.target.checked);
                  if (e.target.checked && !mass && now) setMass(String(Number((now.grams / 1000).toPrecision(5))));
                }}
              />
              Override
            </label>
            <div className="field">
              <input className="ss-input" aria-label="Mass" inputMode="decimal" disabled={!own} value={own ? mass : now ? String(Number((now.grams / 1000).toPrecision(5))) : ''} onChange={(e) => setMass(e.target.value.replace(',', '.'))} />
              kg
            </div>
          </div>
        </>
      ) : null}
    </Modal>
  );
};
