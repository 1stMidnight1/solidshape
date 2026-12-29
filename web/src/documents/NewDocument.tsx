import React, { useEffect, useState } from 'react';
import { Modal } from '../components/Modal';
import { library, type Folder } from '../library';
import { useSettings } from '../settings';

/** Folders as a list, each with how deep it lies. */
export function tree(folders: Folder[], parent: string | null = null, depth = 0): Array<Folder & { depth: number }> {
  return folders
    .filter((f) => f.parent === parent)
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((f) => [{ ...f, depth }, ...tree(folders, f.id, depth + 1)]);
}

export const FolderChoice: React.FC<{ folders: Folder[]; value: string | null; onPick: (id: string | null) => void; without?: string[] }> = ({ folders, value, onPick, without = [] }) => (
  <select className="ss-input" value={value ?? ''} onChange={(e) => onPick(e.target.value || null)}>
    <option value="">My documents</option>
    {tree(folders.filter((f) => !without.includes(f.id))).map((f) => (
      <option key={f.id} value={f.id}>
        {`${'\u2003'.repeat(f.depth + 1)}${f.name}`}
      </option>
    ))}
  </select>
);

/** Asks for what a new document needs. */
export const NewDocument: React.FC<{ folder?: string | null; onMade: (id: string) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ folder = null, onMade, onError, onClose }) => {
  const [name, setName] = useState('Untitled document');
  const [to, setTo] = useState(folder);
  const [units, setUnits] = useState<string>(useSettings().newUnits);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => void library.list().then((l) => setFolders(l.folders), () => {}), []);
  const make = () => {
    setBusy(true);
    library.create(name.trim(), to, units).then(
      (r) => onMade(r.id),
      (e) => (setBusy(false), onError(e))
    );
  };
  return (
    <Modal title="New document" action="Create" off={busy || !name.trim()} onAction={make} onClose={onClose}>
      <label>
        Name
        <input className="ss-input" autoFocus maxLength={120} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Folder
        <FolderChoice folders={folders} value={to} onPick={setTo} />
      </label>
      <label>
        Units
        <select className="ss-input" value={units} onChange={(e) => setUnits(e.target.value)}>
          <option value="mm">Millimeters</option>
          <option value="in">Inches</option>
        </select>
      </label>
    </Modal>
  );
};
