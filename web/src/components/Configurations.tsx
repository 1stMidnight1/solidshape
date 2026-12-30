import React, { useState } from 'react';
import { Icon } from '../icons';
import { DialogFrame } from '../features/FeatureDialog';
import type { AppState } from '../types';
import { Cell, ownVariables } from './VariableStudio';

type Run = (command: string, params: Record<string, unknown>) => Promise<unknown>;

/** One row for each configuration, one column for each variable or feature that differs between them. */
export const Configurations: React.FC<{ state: AppState; run: Run; onClose: () => void }> = ({ state, run, onClose }) => {
  const { columns, rows, active } = state.configs;
  const [fresh, setFresh] = useState('');
  const go = (command: string, params: Record<string, unknown>) => run(command, params).then(() => true, () => false);
  const variables = ownVariables(state.params).filter((v) => !columns.some((c) => c.param === v.name));
  const features = state.timeline.filter((t) => !t.auto && !columns.some((c) => c.feature === t.id));
  const add = () => {
    const name = fresh.trim();
    if (name) void run('config.row', { name }).then(() => setFresh(''), () => {});
  };
  return (
    <DialogFrame title="Configurations" wide onCancel={onClose}>
      {columns.length ? (
        <div className="ss-configs">
          <table>
            <thead>
              <tr>
                <th />
                <th>Name</th>
                {columns.map((c) => (
                  <th key={c.key} title={c.param ? `Variable #${c.param}` : 'Whether the feature is there'}>
                    <span className="cap">
                      <span>{c.label}</span>
                      <button type="button" className="ss-icon-btn small" title={`Stop configuring ${c.label}`} onClick={() => go('config.column', { ...(c.param ? { param: c.param } : { feature: c.feature }), delete: true })}>
                        <Icon name="x" size={11} />
                      </button>
                    </span>
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.name === active ? 'on' : ''}>
                  <td>
                    <input type="radio" name="ss-config" title={`Show ${r.name}`} checked={r.name === active} onChange={() => go('config.activate', { row: r.name })} />
                  </td>
                  <td>
                    <Cell label={`Name of ${r.name}`} value={r.name} onEnter={(v) => v && go('config.row', { name: r.name, rename: v })} />
                  </td>
                  {columns.map((c) => (
                    <td key={c.key}>
                      {c.param ? (
                        <Cell mono label={`${c.label} of ${r.name}`} value={r.values[c.key] ?? ''} onEnter={(v) => v && go('config.row', { name: r.name, values: { [c.key]: v.replace(/#/g, '') } })} />
                      ) : (
                        <input type="checkbox" title={`${c.label} in ${r.name}`} checked={r.values[c.key] !== 'true'} onChange={(e) => go('config.row', { name: r.name, values: { [c.key]: String(!e.target.checked) } })} />
                      )}
                    </td>
                  ))}
                  <td>
                    <button type="button" className="ss-icon-btn small" title={r.name === active ? 'The configuration on screen cannot be deleted' : `Delete ${r.name}`} disabled={r.name === active} onClick={() => go('config.row', { name: r.name, delete: true })}>
                      <Icon name="x" size={12} />
                    </button>
                  </td>
                </tr>
              ))}
              <tr>
                <td />
                <td>
                  <input
                    className="ss-input"
                    placeholder="New…"
                    aria-label="New configuration"
                    value={fresh}
                    onChange={(e) => setFresh(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') add();
                    }}
                  />
                </td>
                <td colSpan={columns.length} />
                <td>
                  <button type="button" className="ss-icon-btn small" title="Add configuration" disabled={!fresh.trim()} onClick={add}>
                    <Icon name="plus" size={13} />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ss-panel-note">Choose a variable, or a feature that not every configuration has. Each configuration then gets a value of its own for it.</p>
      )}
      <div className="ss-panel-row">
        <select
          className="ss-input grow"
          aria-label="Configure"
          value=""
          onChange={(e) => {
            const [kind, id] = [e.target.value[0], e.target.value.slice(1)];
            if (kind) go('config.configure', kind === '#' ? { params: [id] } : { features: [Number(id)] });
          }}
        >
          <option value="">Configure a variable or feature…</option>
          {variables.length ? (
            <optgroup label="Variables">
              {variables.map((v) => (
                <option key={v.name} value={`#${v.name}`}>
                  #{v.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {features.length ? (
            <optgroup label="Features">
              {features.map((t) => (
                <option key={t.id} value={`:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </div>
    </DialogFrame>
  );
};
