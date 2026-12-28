import React, { useState } from 'react';
import { api, type ExportJob } from '../api';
import type { AppState } from '../types';
import { Modal } from './Modal';

const FORMATS: Array<{ id: ExportJob['format']; label: string; mesh?: boolean; bare?: boolean; version?: string; up?: boolean }> = [
  { id: 'step', label: 'STEP', version: 'AP242' },
  { id: 'iges', label: 'IGES', version: '5.3' },
  { id: '3dm', label: 'RHINO', mesh: true, version: '8' },
  { id: 'glb', label: 'GLB', mesh: true, up: true },
  { id: 'usd', label: 'USD', mesh: true, up: true },
  { id: 'obj', label: 'OBJ', mesh: true, bare: true },
  { id: '3mf', label: '3MF', mesh: true },
  { id: 'stl', label: 'STL', mesh: true, bare: true },
];
const LENGTHS: Array<[string, string]> = [['cm', 'Centimeter'], ['ft', 'Foot'], ['in', 'Inch'], ['m', 'Meter'], ['mm', 'Millimeter'], ['yd', 'Yard']];
const LAST = 'solidshape.export';
type Choice = Omit<ExportJob, 'name' | 'bodies' | 'folder' | 'overwrite'> & { keep: boolean; folder: string };

/** `parts`: the ones to write; empty for the whole studio. */
export const ExportDialog: React.FC<{ state: AppState; parts: string[]; onDone: (message: string) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ state, parts, onDone, onError, onClose }) => {
  const studio = state.tabs.find((t) => t.id === state.activeTabId)?.name ?? 'Part Studio';
  const [name, setName] = useState(parts.length === 1 ? `${studio} - ${parts[0]}` : studio);
  const [o, setO] = useState<Choice>(() => {
    const base: Choice = { format: 'step', yUp: false, ascii: false, unit: state.doc.units, quality: 'fine', chord: 0.1, separate: false, keep: false, folder: state.doc.defaultProjectsDir };
    try {
      return { ...base, ...JSON.parse(localStorage.getItem(LAST) || '{}') };
    } catch {
      return base;
    }
  });
  const [busy, setBusy] = useState(false);
  const f = FORMATS.find((x) => x.id === o.format) ?? FORMATS[0];
  const set = (p: Partial<Choice>) => setO((x) => ({ ...x, ...p }));
  const count = parts.length || state.bodies.length;
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      localStorage.setItem(LAST, JSON.stringify(o));
      const { keep, folder, ...rest } = o;
      const job: ExportJob = { ...rest, name: name.trim(), bodies: parts, ...(keep ? { folder } : {}) };
      const r = await api.exportFile(job);
      if (!r) return setBusy(false);
      if (!keep) {
        const a = document.createElement('a');
        a.href = `/api/file/download?path=${encodeURIComponent(r.path)}`;
        a.download = r.name;
        a.click();
      }
      onDone(keep ? `Exported to ${r.path}` : `Exported ${r.name}`);
      onClose();
    } catch (e) {
      setBusy(false);
      onError(e);
    }
  };
  return (
    <Modal wide title="Export" action={busy ? 'Exporting…' : 'Export'} off={busy || !name.trim() || !count || (o.quality === 'custom' && f.mesh && !(o.chord > 0))} onAction={() => void run()} onClose={onClose}>
      <label>
        File name
        <input autoFocus className="ss-input" value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Format
        <select className="ss-input" value={o.format} onChange={(e) => set({ format: e.target.value as Choice['format'] })}>
          {FORMATS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      <label className="check" title={f.up ? 'This format always has the Y axis up' : undefined}>
        <input type="checkbox" checked={f.up || o.yUp} disabled={f.up} onChange={(e) => set({ yUp: e.target.checked })} />
        Export models oriented Y axis up
      </label>
      {o.format === 'stl' ? (
        <label>
          STL Format
          <select className="ss-input" value={o.ascii ? 'text' : 'binary'} onChange={(e) => set({ ascii: e.target.value === 'text' })}>
            <option value="text">Text</option>
            <option value="binary">Binary</option>
          </select>
        </label>
      ) : null}
      {f.bare ? (
        <label>
          Units
          <select className="ss-input" value={o.unit} onChange={(e) => set({ unit: e.target.value })}>
            {LENGTHS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {f.version ? (
        <label>
          Version
          <select className="ss-input" disabled title="The version SolidCraft writes">
            <option>{f.version}</option>
          </select>
        </label>
      ) : null}
      {f.mesh ? (
        <label>
          Resolution
          <select className="ss-input" value={o.quality} onChange={(e) => set({ quality: e.target.value as Choice['quality'] })}>
            <option value="coarse">Coarse</option>
            <option value="medium">Medium</option>
            <option value="fine">Fine</option>
            <option value="custom">Custom</option>
          </select>
        </label>
      ) : null}
      {f.mesh && o.quality === 'custom' ? (
        <label>
          Chordal tolerance (mm)
          <input className="ss-input" type="number" min={0.001} max={1000} step="any" value={o.chord} onChange={(e) => set({ chord: Number(e.target.value) })} />
        </label>
      ) : null}
      {count > 1 ? (
        <label className="check">
          <input type="checkbox" checked={o.separate} onChange={(e) => set({ separate: e.target.checked })} />
          Export unique parts as individual files
        </label>
      ) : null}
      <label>
        Options
        <select className="ss-input" value={o.keep ? 'keep' : 'download'} onChange={(e) => set({ keep: e.target.value === 'keep' })}>
          <option value="download">Download</option>
          <option value="keep">Store file on the host</option>
        </select>
      </label>
      {o.keep ? (
        <label>
          Folder on the host
          <input className="ss-input" value={o.folder} onChange={(e) => set({ folder: e.target.value })} />
        </label>
      ) : null}
    </Modal>
  );
};
