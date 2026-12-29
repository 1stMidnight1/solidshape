import React, { useState } from 'react';
import { copyText } from '../copy';

/** A link to give to somebody, ready to copy. */
export const LinkBox: React.FC<{ link: string; note: string }> = ({ link, note }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ss-linkbox">
      <div>
        <input className="ss-input" readOnly aria-label="Link" value={link} onFocus={(e) => e.target.select()} />
        <small>{note}</small>
      </div>
      <button type="button" className="ss-secondary-btn" onClick={() => void copyText(link).then(setCopied)}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
};
