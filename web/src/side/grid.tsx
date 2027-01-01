import React, { useRef, useState } from 'react';

interface CellProps {
  label: string;
  value: string;
  /** What is read while nobody types, when that is not the value itself. */
  shown?: string;
  hint?: string;
  tip?: string;
  /** To find it again once a row is there. */
  id?: string;
  off?: boolean;
  bad?: boolean;
  /** Takes what was typed. Refused, or false, and the old value is back. */
  onEnter: (v: string) => unknown;
  /** Rows of cells from a spreadsheet, put in from this cell on. */
  onRows?: (rows: string[][]) => void;
}

/** One cell of a table. Enter goes to the one below, Tab to the next. */
export const GridCell: React.FC<CellProps> = ({ label, value, shown, hint, tip, id, off, bad, onEnter, onRows }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const left = useRef(false);
  const commit = async () => {
    setTyping(false);
    const next = (draft ?? value).trim();
    if (left.current || next === value) {
      left.current = false;
      return setDraft(null);
    }
    // What was typed stays until the answer is here.
    await Promise.resolve(onEnter(next)).catch(() => {});
    setDraft(null);
  };
  return (
    <input
      className={`ss-cell ${bad ? 'bad' : ''}`}
      aria-label={label}
      data-cell={id}
      title={tip}
      placeholder={hint}
      disabled={off}
      spellCheck={false}
      value={draft ?? (typing ? value : shown ?? value)}
      onFocus={(e) => {
        const box = e.currentTarget;
        setTyping(true);
        requestAnimationFrame(() => document.activeElement === box && box.select());
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onPaste={(e) => {
        const text = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '');
        if (!onRows || !/[\t\n]/.test(text)) return;
        e.preventDefault();
        onRows(text.split('\n').map((r) => r.split('\t').map((c) => c.trim())));
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const box = e.currentTarget;
        if (e.key === 'Escape') {
          left.current = true;
          box.blur();
        }
        if (e.key !== 'Enter') return;
        const cell = box.closest('td');
        const below = (cell?.parentElement?.nextElementSibling as HTMLTableRowElement | null)?.cells[cell!.cellIndex]?.querySelector('input');
        if (below) below.focus();
        else box.blur();
      }}
    />
  );
};

/** Goes to a cell as soon as it is there. */
export function toCell(id: string, tries = 40) {
  const cell = document.querySelector<HTMLInputElement>(`[data-cell="${CSS.escape(id)}"]`);
  if (cell) cell.focus();
  else if (tries) setTimeout(() => toCell(id, tries - 1), 50);
}

/** The bar over a table: opens and closes it, and holds its menu. */
export const TableHead: React.FC<{ title: string; note?: string; open: boolean; onToggle: () => void; onMenu?: (x: number, y: number) => void; children?: React.ReactNode }> = ({ title, note, open, onToggle, onMenu, children }) => (
  <div className="table-head">
    <button type="button" className="name" aria-expanded={open} onClick={onToggle}>
      <i className={`chev ${open ? 'open' : ''}`} />
      <b>{title}</b>
      {note ? <span>{note}</span> : null}
    </button>
    {children}
    {onMenu ? (
      <button
        type="button"
        className="more"
        title="More"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onMenu(r.right - 170, r.bottom + 2);
        }}
      >
        <i />
        <i />
        <i />
      </button>
    ) : null}
  </div>
);

export const copyRows = (rows: string[][]) => navigator.clipboard.writeText(rows.map((r) => r.join('\t')).join('\n'));
