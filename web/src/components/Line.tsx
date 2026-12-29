import React from 'react';

/** One setting: what it is on the left, how to set it on the right. */
export const Line: React.FC<React.PropsWithChildren<{ label: string; note?: string }>> = ({ label, note, children }) => (
  <div className="line">
    <span className="what">
      {label}
      {note ? <small>{note}</small> : null}
    </span>
    <span className="set">{children}</span>
  </div>
);

export const Switch: React.FC<{ label: string; on: boolean; off?: boolean; onChange: (on: boolean) => void }> = ({ label, on, off, onChange }) => (
  <label className="ss-probe-switch">
    <input type="checkbox" role="switch" aria-label={label} checked={on} disabled={off} onChange={(e) => onChange(e.target.checked)} />
    <i />
  </label>
);
