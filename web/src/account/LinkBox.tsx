import React, { useState } from 'react';
import { copyText } from '../copy';

/** A link to give to somebody, or something else that is needed elsewhere, ready to copy. */
export const LinkBox: React.FC<{ link: string; note: string; what?: string }> = ({ link, note, what = 'link' }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ss-linkbox">
      <div>
        <input className="ss-input" readOnly aria-label={what} value={link} onFocus={(e) => e.target.select()} />
        <small>{note}</small>
      </div>
      <button type="button" className="ss-secondary-btn" onClick={() => void copyText(link).then(setCopied)}>
        {copied ? 'Copied' : `Copy ${what}`}
      </button>
    </div>
  );
};
