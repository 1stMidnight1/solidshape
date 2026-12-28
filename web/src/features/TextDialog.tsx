import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Lettering } from '../viewer/SketchTools';
import { DialogFrame, Dropdown } from './FeatureDialog';

const MOST = 250;
let fonts: Promise<string[]> | null = null;

/** Words, font and weight of a text in a sketch; opens once its rectangle is drawn. */
export const TextDialog: React.FC<{ start: Lettering; onAccept: (v: Lettering) => void; onCancel: () => void }> = ({ start, onAccept, onCancel }) => {
  const [v, setV] = useState(start);
  const [list, setList] = useState<string[]>([start.font]);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    area.current?.focus();
    area.current?.select();
    fonts ??= api.fonts();
    fonts.then((all) => all.length && setList(all)).catch(() => (fonts = null));
  }, []);
  const ok = v.text.trim().length > 0;
  return (
    <DialogFrame title="Text" invalid={!ok} canAccept={ok} onAccept={() => onAccept(v)} onCancel={onCancel}
      footer={
        <>
          <span className="spacer" />
          <span className="help" title="The text fills the height of its rectangle. Double-click a text to change it.">
            ?
          </span>
        </>
      }
    >
      <div className="ss-text-tools">
        <Dropdown value={v.font} options={list.map((f) => ({ id: f, label: f }))} onChange={(font) => setV({ ...v, font })} />
        <button type="button" className={v.bold ? 'on' : ''} title="Bold" onClick={() => setV({ ...v, bold: !v.bold })}>
          <b>B</b>
        </button>
        <button type="button" className={v.italic ? 'on' : ''} title="Italic" onClick={() => setV({ ...v, italic: !v.italic })}>
          <i>I</i>
        </button>
      </div>
      <div className="ss-text-show" style={{ fontFamily: `"${v.font}", sans-serif`, fontWeight: v.bold ? 700 : 400, fontStyle: v.italic ? 'italic' : 'normal' }}>
        {v.text || ' '}
      </div>
      <textarea
        ref={area}
        className="ss-text-words"
        maxLength={MOST}
        value={v.text}
        onChange={(e) => setV({ ...v, text: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="ss-text-count">
        {v.text.length}/{MOST} characters
      </div>
    </DialogFrame>
  );
};
