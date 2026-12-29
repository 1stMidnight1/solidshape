import React, { useState } from 'react';

/** A button that asks once more before it does something. */
export const Sure: React.FC<{ label: string; sure: string; onDone: () => void; off?: boolean }> = ({ label, sure, onDone, off }) => {
  const [asked, setAsked] = useState(false);
  return (
    <button type="button" className="ss-secondary-btn" disabled={off} onBlur={() => setAsked(false)} onClick={() => (asked ? (setAsked(false), onDone()) : setAsked(true))}>
      {asked ? sure : label}
    </button>
  );
};
