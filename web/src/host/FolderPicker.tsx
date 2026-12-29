import React, { useCallback, useEffect, useState } from 'react';
import { Modal } from '../components/Modal';
import { Icon } from '../icons';
import { hostApi } from './host';

/** Chooses a folder of the host computer. */
export const FolderPicker: React.FC<{ title: string; start?: string | null; onPick: (path: string) => void; onClose: () => void }> = ({ title, start, onPick, onClose }) => {
  const [at, setAt] = useState<Awaited<ReturnType<typeof hostApi.folders>> | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [name, setName] = useState<string | null>(null);
  const go = useCallback(
    (path: string) =>
      hostApi.folders(path).then(
        (r) => (setAt(r), setText(r.path), setError(''), setName(null)),
        (e) => setError((e as Error).message)
      ),
    []
  );
  useEffect(() => {
    hostApi.folders(start ?? '').then(
      (r) => (setAt(r), setText(r.path)),
      () => void go('')
    );
  }, [start, go]);
  const make = () => at && name?.trim() && hostApi.newFolder(at.path, name).then(go, (e) => setError((e as Error).message));
  const enter = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    fn();
  };
  return (
    <Modal
      title={title}
      action="Select folder"
      off={!at?.path || text !== at.path}
      onAction={() => (onPick(at!.path), onClose())}
      onClose={onClose}
      left={
        name === null ? (
          <button type="button" className="ss-secondary-btn" style={{ marginRight: 'auto' }} disabled={!at?.path} onClick={() => setName('')}>
            New folder…
          </button>
        ) : undefined
      }
    >
      <div className="ss-folder-path">
        <button type="button" className="ss-icon-btn" title="Up one folder" disabled={at?.up == null} onClick={() => void go(at!.up!)}>
          <Icon name="arrowLeft" size={17} />
        </button>
        <input className="ss-input" aria-label="Path" placeholder="This computer" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={enter(() => void go(text))} />
      </div>
      {error ? <p className="error">{error}</p> : null}
      <div className="ss-folder-list" role="listbox" aria-label="Folders">
        {name !== null ? (
          <div className="new">
            <Icon name="folder" size={16} />
            <input className="ss-input" autoFocus aria-label="Folder name" placeholder="Folder name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={enter(() => void make())} />
            <button type="button" className="ss-secondary-btn" disabled={!name.trim()} onClick={() => void make()}>
              Create
            </button>
          </div>
        ) : null}
        {at?.folders.map((f) => (
          <button key={f.path} type="button" role="option" aria-selected={false} onClick={() => void go(f.path)}>
            <Icon name="folder" size={16} />
            <span>{f.name}</span>
          </button>
        ))}
        {at && !at.folders.length ? <p>No folders here.</p> : null}
      </div>
    </Modal>
  );
};
