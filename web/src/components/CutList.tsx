import React, { useMemo } from 'react';
import { download } from '../api';
import { cutList, type CutRow } from '../features/cutlist';
import { DialogFrame } from '../features/FeatureDialog';
import type { AppState } from '../types';
import { show } from '../viewer/measure';

/** The members of the frames in this studio, to saw them. */
export const CutList: React.FC<{ state: AppState; onShow: (parts: string[]) => void; onClose: () => void }> = ({ state, onShow, onClose }) => {
  const rows = useMemo(() => cutList(state), [state]);
  const angle = (r: CutRow, i: 0 | 1) => (r.angles ? show({ value: r.angles[i], power: 0 }, state.doc.units) : '');
  const columns: Array<[string, (r: CutRow) => string | number]> = [
    ['Item', (r) => r.item],
    ['Qty', (r) => r.parts.length],
    ['Description', (r) => r.description],
    ['Length', (r) => (r.length == null ? '' : show({ value: r.length, power: 1 }, state.doc.units))],
    ['Angle 1', (r) => angle(r, 0)],
    ['Angle 2', (r) => angle(r, 1)],
  ];
  const cell = (x: string | number) => (/[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x));
  const name = state.tabs.find((t) => t.id === state.activeTabId)?.name ?? 'Part Studio';
  return (
    <DialogFrame title="Cut list" wide onCancel={onClose}>
      {rows.length ? (
        <>
          <div className="ss-configs ss-cuts">
            <table>
              <thead>
                <tr>
                  {columns.map(([title]) => (
                    <th key={title} className={title === 'Description' ? '' : 'num'}>{title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.item} className="pick" onClick={() => onShow(r.parts)}>
                    {columns.map(([title, of]) => (
                      <td key={title} className={title === 'Description' ? '' : 'num'}>{of(r)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ss-panel-row">
            <span className="grow" />
            <button type="button" className="ss-secondary-btn" onClick={() => download(`${name} cut list.csv`, [columns, ...rows].map((r) => columns.map(([title, of]) => cell(Array.isArray(r) ? title : of(r))).join(',')).join('\r\n'))}>
              Download CSV
            </button>
          </div>
        </>
      ) : (
        <p className="ss-panel-note">There are no frames in this Part Studio.</p>
      )}
    </DialogFrame>
  );
};
