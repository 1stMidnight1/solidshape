import React, { useEffect, useState } from 'react';
import { Modal } from '../components/Modal';
import { hostApi } from '../host/host';

/** Brings one's own documents back from a backup of the host, each as a new document. */
export const RestoreBackup: React.FC<{ onDone: (text: string) => void; onError: (e: unknown) => void; onClose: () => void }> = ({ onDone, onError, onClose }) => {
  const [list, setList] = useState<Array<{ name: string; t: number }> | null>(null);
  const [from, setFrom] = useState('');
  const [docs, setDocs] = useState<Array<{ id: string; name: string }> | null>(null);
  const [doc, setDoc] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => void hostApi.backup('').then((r) => (setList(r.list), setFrom(r.list[0]?.name ?? '')), onError), [onError]);
  useEffect(() => {
    if (!from) return;
    // Only what the backup chosen last says counts.
    let on = true;
    setDocs(null);
    void hostApi.backup(from).then((r) => on && (setDocs(r.docs.sort((a, b) => a.name.localeCompare(b.name))), setDoc((d) => (r.docs.some((x) => x.id === d) ? d : (r.docs[0]?.id ?? '')))), (e) => on && onError(e));
    return () => void (on = false);
  }, [from, onError]);
  if (!list) return null;
  const restore = () => {
    setBusy(true);
    hostApi.fetch(from, doc).then(
      () => (onDone(`“${docs?.find((d) => d.id === doc)?.name}” restored to My documents.`), onClose()),
      (e) => (setBusy(false), onError(e))
    );
  };
  return (
    <Modal title="Restore from backup" action="Restore" off={busy || !docs?.length || !doc} onAction={restore} onClose={onClose}>
      {list.length ? (
        <>
          <label>
            Backup
            <select className="ss-input" value={from} onChange={(e) => setFrom(e.target.value)}>
              {list.map((b) => (
                <option key={b.name} value={b.name}>
                  {new Date(b.t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                </option>
              ))}
            </select>
          </label>
          {!docs ? null : docs.length ? (
            <label>
              Document
              <select className="ss-input" value={doc} onChange={(e) => setDoc(e.target.value)}>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>You have no documents in this backup.</p>
          )}
          <p>The document is restored as a copy. Existing documents aren't changed.</p>
        </>
      ) : (
        <p>There are no backups on this host yet. Admins can turn on backups in Host settings.</p>
      )}
    </Modal>
  );
};
