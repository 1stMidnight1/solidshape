import React, { useMemo, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { changing, followAll } from '../features/follow';
import { DialogFrame } from '../features/FeatureDialog';
import { sizesIn, spoken, type Size } from '../features/configure';
import { tidy } from '../features/sums';
import { ownVariables } from '../features/variables';
import type { AppState, ConfigTable as Table, MenuEntry, TimelineItem } from '../types';
import { SideDock } from './SideDock';
import { GridCell, TableHead, copyRows, toCell } from './grid';

type Column = Table['columns'][number];
type Row = Table['rows'][number];
type Step = [command: string, params: Record<string, unknown>];

/** Changes the table. All steps are undone together, and what was worked out from the sizes follows. */
export async function changeConfigs(steps: Step[], onState: (s: AppState) => void, onError: (e: unknown) => void, said?: Record<string, unknown>) {
  const gesture = `config-${Date.now()}`;
  try {
    await changing(async () => {
      let state: AppState | null = null;
      if (said) onState((await api.updateMeta({ configured: said })).state);
      for (const [command, params] of steps) onState((state = (await api.execute(command, params, undefined, gesture)).state));
      if (state && steps.some(([command, params]) => command === 'config.activate' || (command === 'config.row' && params.values))) await followAll(state, 0, gesture, onState, onError);
    });
    return true;
  } catch (e) {
    onError(e);
    return false;
  }
}

/** Columns of one feature stand together under its name. */
interface Group {
  title: string;
  columns: Column[];
}
function groupsOf(columns: Column[], state: AppState): Group[] {
  const out = new Map<string, Group>();
  for (const c of columns) {
    const id = c.of ?? c.feature;
    const key = id == null ? '#' : String(id);
    if (!out.has(key)) out.set(key, { title: id == null ? 'Variables' : state.timeline.find((t) => t.id === id)?.name ?? c.label, columns: [] });
    out.get(key)!.columns.push(c);
  }
  return [...out.values()];
}
const captionOf = (c: Column) => c.size ?? (c.feature != null ? 'Unsuppressed' : c.label);

interface ConfigTableProps {
  state: AppState;
  off: boolean;
  configuring: boolean;
  /** In an assembly only variables go into the table. */
  features: boolean;
  onConfigure: (on: boolean) => void;
  onState: (s: AppState) => void;
  onError: (e: unknown) => void;
  openMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

/** One row for each configuration, one column for each size, variable or feature that differs between them. */
export const ConfigTable: React.FC<ConfigTableProps> = ({ state, off, configuring, features, onConfigure, onState, onError, openMenu }) => {
  const { columns, rows, active } = state.configs;
  const [open, setOpen] = useState(true);
  const [naming, setNaming] = useState<string | null>(null);
  const groups = groupsOf(columns, state);
  const order = groups.flatMap((g) => g.columns);
  const go = (...steps: Step[]) => changeConfigs(steps, onState, onError);
  const textOf = (r: Row, c: Column) => (c.param ? spoken(r.values[c.key] ?? '', state) : r.values[c.key] === 'true' ? 'FALSE' : 'TRUE');
  /** What was typed in a cell, as the engine takes it. */
  const valueFor = (c: Column, text: string): string => {
    if (!c.param) return String(/^(false|no|0|off|)$/i.test(text.trim()));
    const unit = state.params.find((p) => p.name === c.param)?.unit ?? '';
    return unit === 'text' ? text : tidy(text, /^(mm|cm|m|in|ft)$/.test(unit) ? state.doc.units : unit) ?? text;
  };
  const freeName = (name: string, taken: string[]) => {
    const has = (n: string) => taken.includes(n);
    if (!has(name)) return name;
    const [, stem] = name.match(/^(.*?)(?: \d+)?$/)!;
    let n = 2;
    while (has(`${stem} ${n}`)) n++;
    return `${stem} ${n}`;
  };
  /** Puts in what comes from a spreadsheet; rows that are missing are added. `at` is the first column, -1 the names. */
  const paste = (row: number, at: number, cells: string[][]) => {
    const names = rows.map((r) => r.name);
    const steps: Step[] = [];
    cells.forEach((line, i) => {
      const old = rows[row + i];
      const said = at < 0 ? line[0] : undefined;
      let name = old?.name ?? freeName(said || 'Configuration', names);
      if (!old) {
        names.push(name);
        steps.push(['config.row', { name }]);
      } else if (said && said !== old.name) {
        const next = freeName(said, names.filter((n) => n !== old.name));
        steps.push(['config.row', { name: old.name, rename: next }]);
        names[row + i] = name = next;
      }
      const values = Object.fromEntries((at < 0 ? line.slice(1) : line).flatMap((text, k) => (order[Math.max(at, 0) + k] && text !== '' ? [[order[Math.max(at, 0) + k].key, valueFor(order[Math.max(at, 0) + k], text)]] : [])));
      if (Object.keys(values).length) steps.push(['config.row', { name, values }]);
    });
    if (steps.length) void go(...steps);
  };
  const add = async (text: string) => {
    const name = text.trim();
    if (!name) return;
    if (rows.some((r) => r.name === name)) return void onError(new Error(`There is already a configuration named “${name}”.`));
    if (await go(['config.row', { name }])) toCell('config:new');
  };
  const rowMenu = (r: Row, i: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    const names = rows.map((x) => x.name);
    openMenu(e.clientX, e.clientY, [
      ...(r.name === active ? [] : [{ label: `Switch to “${r.name}”`, onClick: () => void go(['config.activate', { row: r.name }]) }]),
      ...(off
        ? []
        : [
            { label: 'Duplicate row', onClick: () => void go(['config.row', { name: freeName(r.name, names), from: r.name }], ['config.row', { name: freeName(r.name, names), index: i + 1 }]) },
            ...(i > 0 ? [{ label: 'Move up', onClick: () => void go(['config.row', { name: r.name, index: i - 1 }]) }] : []),
            ...(i < rows.length - 1 ? [{ label: 'Move down', onClick: () => void go(['config.row', { name: r.name, index: i + 1 }]) }] : []),
            ...(r.name === active ? [] : [{ label: 'Delete row', onClick: () => void go(['config.row', { name: r.name, delete: true }]) }]),
          ]),
    ]);
  };
  const drop = (c: Column): Step => ['config.column', { ...(c.param ? { param: c.param } : { feature: c.feature }), delete: true }];
  const columnMenu = (c: Column) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (off) return;
    openMenu(e.clientX, e.clientY, [...(c.of != null ? [{ label: 'Rename', onClick: () => setNaming(c.key) }] : []), { label: 'Delete column', onClick: () => void go(drop(c)) }]);
  };
  const rename = (c: Column, label: string) => {
    setNaming(null);
    if (label.trim() && label.trim() !== c.size) void api.updateMeta({ configured: { [c.param!]: { feature: c.of, label: label.trim() } } }).then((r) => onState(r.state), onError);
  };
  const variables = ownVariables(state.params).filter((v) => !columns.some((c) => c.param === v.name));
  const start = off || !features ? null : (
    <button type="button" className={`ss-side-btn ${configuring ? 'on' : ''}`} onClick={() => onConfigure(!configuring)}>
      <Icon name={columns.length ? 'plus' : 'config'} size={15} /> {columns.length ? 'Configure features' : 'Configure Part Studio'}
    </button>
  );
  const addVariable = (x: number, y: number) =>
    openMenu(x, y, variables.map((v) => ({ label: `#${v.name}`, onClick: () => void go(['config.configure', { params: [v.name] }]) })));

  if (!columns.length)
    return (
      <SideDock title="Configurations">
        <div className="ss-side-empty">
          {start}
          {variables.length && !off ? (
            <button type="button" className="ss-side-btn" onClick={(e) => addVariable(e.clientX, e.clientY)}>
              <Icon name="variable" size={15} /> Configure variable <i className="caret" />
            </button>
          ) : null}
          <Icon name="configured" size={120} className="picture" />
          <p>{features ? 'Add configurations to create different variants of a Part Studio using sketch dimensions, feature parameters, variables, or suppression states.' : `Add configurations to create different variants of an assembly using variables.${ownVariables(state.params).length ? '' : ' Create them in the variable table first.'}`}</p>
        </div>
      </SideDock>
    );
  return (
    <SideDock
      title="Configurations"
      footer={
        variables.length && !off ? (
          <button type="button" className="ss-side-btn" onClick={(e) => addVariable(e.currentTarget.getBoundingClientRect().left, e.currentTarget.getBoundingClientRect().top - 28 * variables.length - 10)}>
            <Icon name="variable" size={15} /> Configure variable <i className="caret" />
          </button>
        ) : null
      }
    >
      <TableHead
        title="Configuration"
        open={open}
        onToggle={() => setOpen(!open)}
        onMenu={(x, y) =>
          openMenu(x, y, [
            { label: 'Copy table', onClick: () => void copyRows([['', ...groups.flatMap((g) => g.columns.map((_, i) => (i ? '' : g.title)))], ['Name', ...order.map(captionOf)], ...rows.map((r) => [r.name, ...order.map((c) => textOf(r, c))])]).catch(onError) },
            ...(off ? [] : [{ label: 'Delete', onClick: () => void go(...order.map(drop), ...rows.filter((r) => r.name !== active).map((r): Step => ['config.row', { name: r.name, delete: true }])) }]),
          ])
        }
      >
        {start}
      </TableHead>
      {open ? (
        <div className="wide">
          <table className="ss-grid configs">
            <thead>
              <tr>
                <th rowSpan={2}>Name</th>
                {groups.map((g) => (
                  <th key={g.title} colSpan={g.columns.length}>
                    {g.title}
                  </th>
                ))}
              </tr>
              <tr>
                {order.map((c) => (
                  <th key={c.key} title={c.label} onContextMenu={columnMenu(c)}>
                    {naming === c.key ? (
                      <input
                        autoFocus
                        className="ss-cell"
                        aria-label="Column name"
                        defaultValue={captionOf(c)}
                        onFocus={(e) => e.target.select()}
                        onBlur={(e) => rename(c, e.target.value)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') e.currentTarget.blur();
                          if (e.key === 'Escape') setNaming(null);
                        }}
                      />
                    ) : (
                      captionOf(c)
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className={r.name === active ? 'on' : ''} onContextMenu={rowMenu(r, i)}>
                  <td className="name">
                    <button type="button" className="pick" title={r.name === active ? 'Current configuration' : `Switch to “${r.name}”`} aria-label={`Switch to ${r.name}`} onClick={() => r.name !== active && void go(['config.activate', { row: r.name }])} />
                    <GridCell label={`Name of ${r.name}`} value={r.name} off={off} onEnter={(v) => v && go(['config.row', { name: r.name, rename: v }])} onRows={(cells) => paste(i, -1, cells)} />
                  </td>
                  {order.map((c, k) => (
                    <td key={c.key} className={c.param ? '' : 'check'}>
                      {c.param ? (
                        <GridCell label={`${c.label} of ${r.name}`} value={textOf(r, c)} off={off} onEnter={(v) => v && go(['config.row', { name: r.name, values: { [c.key]: valueFor(c, v) } }])} onRows={(cells) => paste(i, k, cells)} />
                      ) : (
                        <input type="checkbox" aria-label={`${c.label} in ${r.name}`} disabled={off} checked={r.values[c.key] !== 'true'} onChange={(e) => void go(['config.row', { name: r.name, values: { [c.key]: String(!e.target.checked) } }])} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
              {off ? null : (
                <tr className="new">
                  <td className="name">
                    <GridCell id="config:new" label="New configuration" value="" hint="Name" onEnter={add} onRows={(cells) => paste(rows.length, -1, cells)} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : null}
    </SideDock>
  );
};

/** Puts a size in the table, or takes it out again. */
export function toggleSize(size: Size, t: TimelineItem, state: AppState, onState: (s: AppState) => void, onError: (e: unknown) => void) {
  const there = state.configs.columns.some((c) => c.param === size.param);
  return changeConfigs([there ? ['config.column', { param: size.param, delete: true }] : ['config.configure', { params: [size.param] }]], onState, onError, there ? undefined : { [size.param]: { feature: t.id, key: size.key, label: size.label } });
}

/** The sizes of a feature, to choose the ones that configurations have values of their own for. */
export const ConfigureDialog: React.FC<{ state: AppState; feature: TimelineItem; onState: (s: AppState) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ state, feature, onState, onError, onClose }) => {
  const sizes = useMemo(() => sizesIn(feature, state), [feature, state]);
  const { columns } = state.configs;
  const on = columns.some((c) => c.feature === feature.id);
  return (
    <DialogFrame title={feature.name} cls="configure" onCancel={onClose}>
      {sizes.map((s) => (
        <button key={s.param} type="button" className={`ss-dlg-row size ${columns.some((c) => c.param === s.param) ? 'on' : ''}`} aria-pressed={columns.some((c) => c.param === s.param)} onClick={() => void toggleSize(s, feature, state, onState, onError)}>
          <span className="lbl">{s.label}</span>
          <span className="value">{spoken(s.expression, state)}</span>
        </button>
      ))}
      <button type="button" className={`ss-dlg-row size ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => void changeConfigs([on ? ['config.column', { feature: feature.id, delete: true }] : ['config.configure', { features: [feature.id] }]], onState, onError)}>
        <input type="checkbox" tabIndex={-1} readOnly checked={!feature.suppressed} />
        <span>Unsuppressed</span>
      </button>
    </DialogFrame>
  );
};
