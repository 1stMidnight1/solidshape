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
