import React, { useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { changing, followAll, followers } from '../features/follow';
import { spoken } from '../features/configure';
import { numberOf, tidy } from '../features/sums';
import { ownVariables, resultOf, type VariableChange } from '../features/variables';
import { readable } from '../wording';
import type { AppState, MenuEntry, ParameterItem } from '../types';
import { SideDock } from './SideDock';
import { GridCell, TableHead, copyRows, toCell } from './grid';

const TYPES = ['Length', 'Angle', 'Number', 'Text'] as const;
type VariableType = (typeof TYPES)[number];
const isLength = (unit: string) => /^(mm|cm|m|in|ft)$/.test(unit);
const typeOf = (p: ParameterItem): VariableType | null => (p.unit === 'text' ? 'Text' : !p.unit ? 'Number' : isLength(p.unit) ? 'Length' : /^(deg|rad)$/.test(p.unit) ? 'Angle' : null);
const unitOf = (type: VariableType, units: string) => ({ Length: units, Angle: 'deg', Number: '', Text: 'text' })[type];

interface RowsProps {
  list: ParameterItem[];
  params: ParameterItem[];
  units: string;
  off?: boolean;
  /** Only to read: from a Variable Studio. */
  fixed?: boolean;
  onChange: (c: VariableChange) => Promise<unknown>;
  onMenu?: (p: ParameterItem, x: number, y: number) => void;
  onHover?: (name: string | null) => void;
}

/** Variables, one in a row: name, type, value and description. */
export const VariableRows: React.FC<RowsProps> = ({ list, params, units, off, fixed, onChange, onMenu, onHover }) => {
  const change = (name: string, more: Partial<VariableChange>) => onChange({ action: 'change', name, ...more });
  const add = async (text: string) => {
    const name = text.replace(/^#/, '').trim();
    if (!name) return;
    await onChange({ action: 'add', name, expression: `0 ${units}`, unit: units });
    toCell(`value:${name}`);
  };
  const setType = (p: ParameterItem, type: VariableType) => {
    const n = numberOf(p.expression.replace(/\s*[a-z°"]+$/i, '')) ?? 0;
    const unit = unitOf(type, units);
    void Promise.resolve(change(p.name, { expression: type === 'Text' ? p.expression : `${n}${unit ? ` ${unit}` : ''}`, unit })).then(() => toCell(`value:${p.name}`), () => {});
  };
  return (
    <table className="ss-grid variables">
      <thead>
        <tr>
          <th>Name</th>
          <th>Variable type</th>
          <th>Value</th>
          <th>Description</th>
        </tr>
      </thead>
      <tbody>
        {list.map((p) => {
          const type = typeOf(p);
          const value = spoken(p.expression, { params });
          const plain = p.unit === 'text' || /^-?[\d.]+\s*\D*$/.test(p.expression);
          return (
            <tr
              key={p.name}
              onMouseEnter={() => onHover?.(p.name)}
              onMouseLeave={() => onHover?.(null)}
              onContextMenu={(e) => {
                if (!onMenu) return;
                e.preventDefault();
                onMenu(p, e.clientX, e.clientY);
              }}
            >
              <td className="name">{fixed ? <span className="still">{p.name}</span> : <GridCell label={`Name of ${p.name}`} value={p.name} off={off} onEnter={(v) => v && change(p.name, { new_name: v.replace(/^#/, '') })} />}</td>
              <td className="kind">
                {fixed || !type ? (
                  <span className="still">{type ?? p.unit}</span>
                ) : (
                  <select aria-label={`Type of ${p.name}`} value={type} disabled={off} onChange={(e) => setType(p, e.target.value as VariableType)}>
                    {TYPES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                )}
              </td>
              <td className={p.error ? 'error' : ''}>
                {fixed ? (
                  <span className="still">{resultOf(p)}</span>
                ) : (
                  <GridCell
                    id={`value:${p.name}`}
                    label={`Value of ${p.name}`}
                    value={value}
                    shown={plain ? undefined : p.error ? value : resultOf(p)}
                    tip={p.error ? readable(p.error) : plain ? undefined : value}
                    bad={Boolean(p.error)}
                    off={off}
                    onEnter={(v) => v && change(p.name, { expression: type === 'Text' || !type ? v : tidy(v, type === 'Number' ? '' : p.unit!) ?? v })}
                  />
                )}
              </td>
              <td>{fixed ? <span className="still">{p.comment}</span> : <GridCell label={`Description of ${p.name}`} value={p.comment ?? ''} off={off} onEnter={(v) => change(p.name, { comment: v })} />}</td>
            </tr>
          );
        })}
        {fixed || off ? null : (
          <tr className="new">
            <td className="name">
              <GridCell label="New variable name" value="" hint="Name" onEnter={add} />
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
};

/** What can be done with a variable of one's own. */
export const variableMenu = (list: ParameterItem[], p: ParameterItem, go: (c: VariableChange) => void): MenuEntry[] => {
  const at = list.indexOf(p);
  return [
    { label: 'Delete', onClick: () => go({ action: 'delete', name: p.name }) },
    ...(at > 0 ? [{ label: 'Move up', onClick: () => go({ action: 'move', name: p.name, before: list[at - 1].name }) }] : []),
    ...(at < list.length - 1 ? [{ label: 'Move down', onClick: () => go({ action: 'move', name: p.name, after: list[at + 1].name }) }] : []),
  ];
};

interface VariableTableProps {
  state: AppState;
  off: boolean;
  onState: (s: AppState) => void;
  onError: (e: unknown) => void;
  openMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  /** The features a variable has a part in light up. */
  onLit: (name: string | null) => void;
  /** Null where there is no feature list. */
  onFilter: ((name: string) => void) | null;
  onTab: (id: string) => void;
  onNewStudio: () => void;
}

/** The variables of a Part Studio and those it has from Variable Studios. */
export const VariableTable: React.FC<VariableTableProps> = ({ state, off, onState, onError, openMenu, onLit, onFilter, onTab, onNewStudio }) => {
  const [shut, setShut] = useState<string[]>([]);
  const flip = (key: string) => setShut((l) => (l.includes(key) ? l.filter((k) => k !== key) : [...l, key]));
  const manage = async (payload: Parameters<typeof api.manageParameter>[0]) => {
    try {
      await changing(async () => {
        const gesture = `variable-${Date.now()}`;
        const r = await api.manageParameter({ ...payload, gesture, due: followers(state.timeline) });
        onState(r.state);
        await followAll(r.state, 0, gesture, onState, onError);
      });
    } catch (e) {
      onError(e);
      throw e;
    }
  };
  const go = (payload: Parameters<typeof manage>[0]) => void manage(payload).catch(() => {});
  const all = ownVariables(state.params);
  const brought = new Set(Object.values(state.uses).flat());
  const own = all.filter((p) => !brought.has(p.name));
  const studios = state.tabs.filter((t) => t.type === 'variable-studio');
  const left = studios.filter((t) => !state.uses[t.key]);
  const here = state.tabs.find((t) => t.id === state.activeTabId)?.name ?? '';
  const copy = (list: ParameterItem[]) => void copyRows([['Name', 'Variable type', 'Value', 'Description'], ...list.map((p) => [p.name, typeOf(p) ?? p.unit ?? '', spoken(p.expression, state), p.comment ?? ''])]).catch(onError);
  const rowMenu = (list: ParameterItem[], mine: boolean) => (p: ParameterItem, x: number, y: number) =>
    openMenu(x, y, [...(onFilter ? [{ label: 'Filter feature list', onClick: () => onFilter(p.name) }] : []), ...(mine && !off ? variableMenu(list, p, go) : [])]);
  return (
    <SideDock
      title="Variable table"
      footer={
        off ? null : (
          <button
            type="button"
            className="ss-side-btn"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(r.left, r.top - 30 * (left.length + 1) - 12, [...left.map((t) => ({ label: t.name, icon: 'variable', onClick: () => go({ action: 'insert', studio: t.key }) })), ...(left.length ? [{ separator: true, label: '' }] : []), { label: 'Create Variable Studio', icon: 'plus', onClick: onNewStudio }]);
            }}
          >
            <Icon name="variable" size={16} /> Insert Variable Studio <i className="caret" />
          </button>
        )
      }
    >
      <TableHead title={here} open={!shut.includes('')} onToggle={() => flip('')} onMenu={own.length ? (x, y) => openMenu(x, y, [{ label: 'Copy table', onClick: () => copy(own) }]) : undefined} />
      {shut.includes('') ? null : <VariableRows list={own} params={state.params} units={state.doc.units} off={off} onChange={manage} onMenu={rowMenu(own, true)} onHover={onLit} />}
      {studios
        .filter((t) => state.uses[t.key])
        .map((t) => {
          const list = all.filter((p) => state.uses[t.key].includes(p.name));
          return (
            <React.Fragment key={t.key}>
              <TableHead
                title={t.name}
                open={!shut.includes(t.key)}
                onToggle={() => flip(t.key)}
                onMenu={(x, y) =>
                  openMenu(x, y, [
                    { label: `Switch to ${t.name}`, onClick: () => onTab(t.id) },
                    { label: 'Copy table', onClick: () => copy(list) },
                    ...(off ? [] : [{ label: 'Remove reference', onClick: () => go({ action: 'detach', studio: t.key }) }]),
                  ])
                }
              />
              {shut.includes(t.key) ? null : <VariableRows fixed list={list} params={state.params} units={state.doc.units} onChange={manage} onMenu={rowMenu(list, false)} onHover={onLit} />}
            </React.Fragment>
          );
        })}
    </SideDock>
  );
};
