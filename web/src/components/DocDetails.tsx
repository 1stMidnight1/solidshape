import React from 'react';
import { DialogFrame } from '../features/FeatureDialog';
import type { AppState } from '../types';

/** What is known about the document. */
export const DocDetails: React.FC<{ state: AppState; onClose: () => void }> = ({ state, onClose }) => (
  <DialogFrame title="Document details" wide onCancel={onClose}>
    {(
      [
        ['Name', state.doc.name],
        ['Units', state.doc.units],
        ['File', state.doc.path ?? ''],
        ['Engine', `${state.engine.backend} ${state.engine.version}`],
      ] as Array<[string, string]>
    ).map(([k, v]) => (
      <div key={k} className="ss-panel-row">
        <span className="grow">{k}</span>
        <span className="value">{v}</span>
      </div>
    ))}
  </DialogFrame>
);
