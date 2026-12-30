import React, { useState } from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { readable } from '../wording';
import type { ParameterItem } from '../types';

/** Sizes the engine names itself (d1, d2…) belong to sketches and features, not to a table. */
export const ownVariables = (params: ParameterItem[]) => params.filter((p) => !p.source || p.source === 'user');

/** What an expression comes to, in its own unit. */
export function resultOf(p: ParameterItem): string {
  if (p.error) return readable(p.error);
  if (p.unit === 'text') return p.expression;
  const v = p.display_value ?? p.value;
  return v == null ? '' : `${Number(v.toFixed(4))}${p.unit ? ` ${p.unit}` : ''}`;
}

/** Keeps what is typed until it is entered. What is refused, or nothing where something has to be, gives way to what was there. */
export const Cell: React.FC<{ value: string; label: string; mono?: boolean; onEnter: (v: string) => unknown }> = ({ value, label, mono, onEnter }) => (
  <input
    key={value}
    className={`ss-input ${mono ? 'mono' : ''}`}
    aria-label={label}
    defaultValue={value}
    onKeyDown={(e) => {
      e.stopPropagation();
      if (e.key === 'Enter') e.currentTarget.blur();
      if (e.key === 'Escape') {
        e.currentTarget.value = value;
        e.currentTarget.blur();
      }
    }}
    onBlur={(e) => {
      const box = e.target;
      const next = box.value.trim();
      const back = () => void (box.value = value);
      if (next !== value) Promise.resolve(onEnter(next)).then((ok) => (ok === '' || ok === false) && back(), back);
    }}
  />
);

export interface VariableChange {
  action: 'add' | 'change' | 'delete';
  name: string;
  expression?: string;
  new_name?: string;
  comment?: string;
}

const VariableStudioView: React.FC<{ params: ParameterItem[]; name: string; onChange: (c: VariableChange) => Promise<unknown> }> = ({ params, name, onChange }) => {
  const [fresh, setFresh] = useState({ name: '', expression: '', comment: '' });
  const list = ownVariables(params);
  const add = () => {
    const called = fresh.name.trim().replace(/^#/, '');
    if (!called || !fresh.expression.trim()) return;
    void onChange({ action: 'add', name: called, expression: fresh.expression.trim(), comment: fresh.comment.trim() }).then(() => setFresh({ name: '', expression: '', comment: '' }), () => {});
  };
  const box = (key: keyof typeof fresh, hint: string, mono = false) => (
    <input
      className={`ss-input ${mono ? 'mono' : ''}`}
      placeholder={hint}
      value={fresh[key]}
      onChange={(e) => setFresh({ ...fresh, [key]: e.target.value })}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') add();
      }}
    />
  );
  return (
    <div className="ss-variables" role="region" aria-label={name}>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Value</th>
            <th>Result</th>
            <th>Description</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.name}>
              <td>
                <Cell mono label={`Name of ${p.name}`} value={p.name} onEnter={(v) => v && onChange({ action: 'change', name: p.name, new_name: v.replace(/^#/, '') })} />
              </td>
              <td>
                <Cell mono label={`Value of ${p.name}`} value={p.expression} onEnter={(v) => v && onChange({ action: 'change', name: p.name, expression: v })} />
              </td>
              <td className={p.error ? 'error' : ''}>{resultOf(p)}</td>
              <td>
                <Cell label={`Description of ${p.name}`} value={p.comment ?? ''} onEnter={(v) => onChange({ action: 'change', name: p.name, comment: v })} />
              </td>
              <td>
                <button type="button" className="ss-icon-btn small" title={`Delete #${p.name}`} onClick={() => void onChange({ action: 'delete', name: p.name }).catch(() => {})}>
                  <Icon name="x" size={12} />
                </button>
              </td>
            </tr>
          ))}
          <tr className="new">
            <td>{box('name', 'New variable', true)}</td>
            <td>{box('expression', '10 mm', true)}</td>
            <td />
            <td>{box('comment', 'Description')}</td>
            <td>
              <button type="button" className="ss-icon-btn small" title="Add variable" disabled={!fresh.name.trim() || !fresh.expression.trim()} onClick={add}>
                <Icon name="plus" size={13} />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="ss-panel-note">Insert this studio in the variable table of a Part Studio to use these there. Changes follow when that studio is opened.</p>
    </div>
  );
};
export const VariableStudio = steady(VariableStudioView);
