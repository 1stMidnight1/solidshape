import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, shapeOfImage } from '../api';
import { Icon } from '../icons';
import type { SelectionItem } from '../types';
import { tidy, type Field } from './defs';
import type { FeatureApi } from './useFeature';
import { readable } from '../wording';

interface FrameProps {
  title: string;
  invalid?: boolean;
  canAccept?: boolean;
  wide?: boolean;
  cls?: string;
  /** Opens where it was dragged to last time, which is kept under this name. */
  keepAt?: string;
  onAccept?: () => void;
  onCancel: () => void;
  onRename?: (name: string) => void;
  /** Something to know about before anything is changed. */
  note?: string | null;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}

const PLACES = 'solidshape.dialogPlaces';
type Place = { x: number; y: number };
const START: Place = { x: 0, y: 0 };
function places(): Record<string, Place> {
  try {
    return JSON.parse(localStorage.getItem(PLACES) || '{}') ?? {};
  } catch {
    return {};
  }
}
function placeOf(name: string | undefined): Place {
  const p = name ? places()[name] : null;
  return p && p.x >= 0 && p.y >= 0 ? { x: p.x, y: p.y } : START;
}

/** The dialog shell: title, accept, cancel. Drags by its header, sits at the left edge of the canvas. */
export const DialogFrame: React.FC<FrameProps> = ({ title, invalid, canAccept = true, wide, cls = '', keepAt, onAccept, onCancel, onRename, note, footer, children }) => {
  const [offset, setOffset] = useState(() => placeOf(keepAt));
  const box = useRef<HTMLDivElement>(null);
  // The window may be smaller than it was then, and the header has to stay within reach.
  useLayoutEffect(() => {
    const [el, room] = [box.current!, box.current!.offsetParent];
    if (!keepAt || !room) return;
    const fit = (v: number, most: number) => Math.max(0, Math.min(v, most));
    setOffset((o) => ({ x: fit(o.x, room.clientWidth - el.offsetWidth), y: fit(o.y, room.clientHeight - el.offsetTop - 32) }));
  }, []);
  const [draft, setDraft] = useState<string | null>(null);
  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    const from = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    let at: Place | null = null;
    const move = (ev: PointerEvent) => setOffset((at = { x: Math.max(0, ev.clientX - from.x), y: Math.max(0, ev.clientY - from.y) }));
    const up = () => {
      if (at && keepAt) {
        try {
          localStorage.setItem(PLACES, JSON.stringify({ ...places(), [keepAt]: at }));
        } catch {
          // Private windows keep nothing.
        }
      }
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const commit = () => {
    if (draft?.trim()) onRename?.(draft.trim());
    setDraft(null);
  };
  return (
    <div ref={box} className={`ss-dlg ${wide ? 'wide' : ''} ${cls}`} style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}>
      <header className={invalid ? 'invalid' : ''} onPointerDown={startDrag}>
        {draft == null ? (
          <span className="title" title={title} onDoubleClick={() => onRename && setDraft(title)}>
            {title}
          </span>
        ) : (
          <input
            autoFocus
            className="title"
            value={draft}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setDraft(null);
            }}
          />
        )}
        {onAccept ? (
          <button type="button" className="ok" title="Accept" disabled={!canAccept} onClick={onAccept}>
            <Icon name="check" size={21} />
          </button>
        ) : null}
        <button type="button" className="no" title={onAccept ? 'Cancel' : 'Close'} onClick={onCancel}>
          <Icon name="x" size={18} />
        </button>
      </header>
      {note ? <div className="ss-dlg-note" role="status">{note}</div> : null}
      <div className="body">{children}</div>
      {footer ? <footer>{footer}</footer> : null}
    </div>
  );
};

export const FeatureDialog: React.FC<{ f: FeatureApi; note: string | null }> = ({ f, note }) => {
  const s = f.session!;
  return (
    <DialogFrame
      key={`${s.kind}-${s.editing?.id ?? 'new'}`}
      title={s.name}
      note={note}
      // Accepted: it only comes back if the engine refuses.
      cls={f.busy && !f.error ? 'leaving' : ''}
      invalid={f.invalid}
      canAccept={Boolean(f.build) && !f.error && !f.busy}
      onAccept={() => void f.accept()}
      onCancel={f.close}
      onRename={(name) => f.update((x) => ({ ...x, name, renamed: true }))}
      footer={
        <>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(f.opacity * 100)}
            title="Preview opacity"
            onChange={(e) => f.setOpacity(Number(e.target.value) / 100)}
          />
          {f.hasLater ? (
            <button type="button" className={`final ${f.final ? 'on' : ''}`} title="Show the part with every later feature applied" onClick={() => f.setFinal(!f.final)}>
              Final
            </button>
          ) : null}
          <span className="help" title="Click a box, then click geometry in the view. Enter accepts a number.">
            ?
          </span>
        </>
      }
    >
      {f.fields.map((x) => (
        <FieldRow key={`${x.t}-${x.key}`} f={f} x={x} />
      ))}
      {f.lots ? (
        <div className="ss-dlg-warn">
          This pattern has {f.lots.toLocaleString()} instances. It may take several minutes to build and slow down the document.
          {f.fields.some((x) => x.key === 'simple') ? (
            <button type="button" className="main" title="Draws the instances without building them" onClick={() => f.setValue('simple', true)}>
              Simplify
            </button>
          ) : null}
          <button type="button" onClick={f.agree}>
            Continue
          </button>
        </div>
      ) : null}
      {f.error ? <div className="ss-dlg-error">{readable(f.error)}</div> : f.preview?.warning && !HARMLESS.test(f.preview.warning) ? <div className="ss-dlg-warn">{readable(f.preview.warning)}</div> : null}
    </DialogFrame>
  );
};

/** Warnings about what is meant to be so; smooth edges around a picked face are left as they are. */
const HARMLESS = /goes right through|^\d+ edges? skipped: their faces meet tangentially, so there is nothing to blend[^;]*$/;

const FlipButton: React.FC<{ on: boolean; turn?: boolean; onClick: () => void }> = ({ on, turn, onClick }) => (
  <button type="button" tabIndex={-1} className={`ss-dlg-side ${on ? 'on' : ''}`} title="Opposite direction" onClick={onClick}>
    <Icon name={turn ? 'flipTurn' : 'flipArrow'} size={18} />
  </button>
);

/** Cross-sections of a hole with the size in question marked. */
const Picture: React.FC<{ name: string }> = ({ name }) => {
  const [kind, size] = name.split(/(?=[A-Z])/);
  const bore = 'M7 4V17L13 23L19 17V4Z';
  const shape = kind === 'cbore' ? 'M4 4V11H8V19L13 23L18 19V11H22V4Z' : kind === 'csink' ? 'M2.5 4 9 11V19L13 23L17 19V11L23.5 4Z' : bore;
  const mark = {
    holeDiameter: 'M7 5V16.5M19 5V16.5M8.4 1.6H17.6M10.2 .2 8.4 1.6l1.8 1.4M15.8 .2l1.8 1.4-1.8 1.4',
    holeDepth: 'M7 4.5V17M19 4.5V17M13 6V19.4M11.4 8 13 6l1.6 2M11.4 17.4l1.6 2 1.6-2',
    holeTap: 'M7 5V16.5M19 5V16.5M9 8.5 17 5.5M9 12.5l8-3M9 16.5l8-3M8.4 1.6H17.6M10.2 .2 8.4 1.6l1.8 1.4M15.8 .2l1.8 1.4-1.8 1.4',
    holeTip: 'M7 17l6 5.6L19 17M8.6 15.2q4.4-4.6 8.8 0M8.4 12.6l.2 2.6 2.4-.4M17.6 12.6l-.2 2.6-2.4-.4',
    cboreDiameter: 'M4 5V11M22 5V11M5.4 1.6H20.6M7.2 .2 5.4 1.6l1.8 1.4M18.8 .2l1.8 1.4-1.8 1.4',
    cboreDepth: 'M4 11H8M18 11H22M13 4.6V11M11.6 6.4 13 4.6l1.4 1.8M11.6 9.2 13 11l1.4-1.8',
    csinkDiameter: 'M3.6 1.6H22.4M5.4 .2 3.6 1.6l1.8 1.4M20.6 .2l1.8 1.4-1.8 1.4',
    csinkAngle: 'M3 4.5 9 11M23 4.5 17 11M7.4 7.6q5.6-4 11.2 0',
  }[`${kind}${size}`];
  return (
    <svg className="pic" width={26} height={26} viewBox="0 0 26 26" fill="none">
      <path d="M0 4H26V25H0Z" fill="#d6d6d6" />
      <path d={shape} fill="var(--ss-bg-panel)" />
      <path d={mark} stroke="var(--ss-accent)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

const FieldRow: React.FC<{ f: FeatureApi; x: Field }> = ({ f, x }) => {
  const v = f.session!.values;
  switch (x.t) {
    case 'tabs':
      return (
        <div className={`ss-dlg-tabs ${x.tight ? 'tight' : ''}`} role="tablist">
          {x.options.map((o) => (
            <button key={o.id} type="button" role="tab" className={v[x.key] === o.id ? 'on' : ''} onClick={() => f.setValue(x.key, o.id)}>
              {o.label}
            </button>
          ))}
        </div>
      );
    case 'box': {
      const s = f.session!;
      const items = s.sels[x.key] || [];
      const empty = f.missing.includes(x.key);
      const active = s.focus === x.key;
      return (
        <div className="ss-dlg-row box">
          <SelectBox
            label={x.label}
            items={items}
            active={active}
            state={empty ? (active ? 'needs' : s.started ? 'missing' : '') : ''}
            onFocus={() => f.update((q) => ({ ...q, focus: x.key }))}
            onRemove={(i) => f.removePick(x.key, i)}
            inside={x.list}
            turns={x.turns}
            onTurn={(i) => f.update((q) => ({ ...q, sels: { ...q.sels, [x.key]: q.sels[x.key].map((k, n) => (n === i ? { ...k, flip: !k.flip } : k)) } }))}
            onCount={x.counts ? (i, count) => f.update((q) => ({ ...q, sels: { ...q.sels, [x.key]: q.sels[x.key].map((s, k) => (k === i ? { ...s, count } : s)) } })) : undefined}
            onMove={(from, to) =>
              f.update((q) => {
                const next = [...(q.sels[x.key] || [])];
                next.splice(to, 0, ...next.splice(from, 1));
                return { ...q, sels: { ...q.sels, [x.key]: next } };
              })
            }
          />
          {x.flip ? <FlipButton on={Boolean(s.values[x.flip])} onClick={() => f.setValue(x.flip!, !s.values[x.flip!])} /> : null}
          {x.clock ? (
            <span className="ss-dlg-side" title="Uses the geometry as it is at this point in the feature list">
              <Icon name="clock" size={21} />
            </span>
          ) : null}
        </div>
      );
    }
    case 'select':
      return (
        <div className={`ss-dlg-row select ${x.stack ? 'stack' : ''} ${x.right ? 'right' : ''} ${x.icon ? 'pic' : ''} ${x.label ? '' : 'bare'}`} title={x.icon ? x.label : undefined}>
          {x.icon ? <Picture name={x.icon} /> : x.label ? <span className="lbl">{x.label}</span> : null}
          <Dropdown value={v[x.key]} options={x.options} onChange={(id) => f.setValue(x.key, id)} />
          {x.flip ? <FlipButton on={Boolean(v[x.flip])} onClick={() => f.setValue(x.flip!, !v[x.flip!])} /> : null}
        </div>
      );
    case 'num':
      return (
        <div className={`ss-dlg-row num ${x.icon ? 'pic' : ''}`} title={x.icon ? x.label : undefined}>
          {x.icon ? <Picture name={x.icon} /> : <span className="lbl">{x.label}</span>}
          <NumberField value={String(v[x.key] ?? x.preset ?? '')} unit={(x.unit ?? 'mm') === 'mm' ? f.unit : x.unit!} onCommit={(t) => f.setValue(x.key, t)} onAccept={() => void f.accept()} />
          {x.flip ? <FlipButton on={Boolean(v[x.flip])} turn={x.turn} onClick={() => f.setValue(x.flip!, !v[x.flip!])} /> : null}
        </div>
      );
    case 'facing':
      return (
        <div className="ss-dlg-row facing">
          <button type="button" tabIndex={-1} className={`ss-dlg-side ${v[x.key] ? 'on' : ''}`} title="Flip primary axis" onClick={() => f.setValue(x.key, !v[x.key])}>
            <Icon name="flipArrow" size={18} />
          </button>
          <button type="button" tabIndex={-1} className={`ss-dlg-side ${Number(v[x.quarter]) ? 'on' : ''}`} title="Reorient secondary axis" onClick={() => f.setValue(x.quarter, String((Number(v[x.quarter] || 0) + 90) % 360))}>
            <Icon name="flipTurn" size={18} />
          </button>
        </div>
      );
    case 'text':
      return (
        <label className="ss-dlg-row num text">
          <span className="lbl">{x.label}</span>
          <input
            type="text"
            className="ss-num"
            placeholder={x.hint}
            defaultValue={String(v[x.key] ?? '')}
            onChange={(e) => f.setValue(x.key, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
      );
    case 'info':
      return (
        <div className="ss-dlg-row info" title={x.tip}>
          <span className="lbl">{x.label}</span>
          <output>{x.text}</output>
        </div>
      );
    case 'file':
      return <FileRow f={f} x={x} />;
    case 'group':
      return <Group f={f} x={x} />;
    case 'check': {
      const on = Boolean(v[x.key]);
      return (
        <>
          <label className={`ss-dlg-row check ${x.expand ? 'expand' : ''}`}>
            {x.expand ? <span className={`chev ${on ? (x.kids ? 'open' : '') : 'dim'}`} /> : null}
            <input type="checkbox" checked={on} onChange={(e) => f.setValue(x.key, e.target.checked)} />
            <span>{x.label}</span>
          </label>
          {on && x.kids?.length ? (
            <div className="ss-dlg-kids">
              {x.kids.map((k) => (
                <FieldRow key={`${k.t}-${k.key}`} f={f} x={k} />
              ))}
            </div>
          ) : null}
        </>
      );
    }
  }
};

/** A file on this computer that goes into the design. */
const FileRow: React.FC<{ f: FeatureApi; x: Extract<Field, { t: 'file' }> }> = ({ f, x }) => {
  const [busy, setBusy] = useState(false);
  const chosen = f.session!.values[x.key] as { path: string; name: string } | null;
  return (
    <div className="ss-dlg-row file">
      <label className="ss-file-pick">
        <Icon name="decal" size={16} />
        <span>{busy ? 'Loading…' : chosen?.name ?? x.label}</span>
        <input
          type="file"
          accept={x.types}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setBusy(true);
            try {
              const [path, ratio] = await Promise.all([api.upload(file), shapeOfImage(file)]);
              f.setValue(x.key, { path, name: file.name, ratio });
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
    </div>
  );
};

const Group: React.FC<{ f: FeatureApi; x: Extract<Field, { t: 'group' }> }> = ({ f, x }) => {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" className="ss-dlg-row group" onClick={() => setOpen(!open)}>
        <span className={`chev ${open ? 'open' : ''}`} />
        <span>{x.label}</span>
      </button>
      {open ? (
        <div className="ss-dlg-group">
          {x.kids.map((k) => (
            <FieldRow key={`${k.t}-${k.key}`} f={f} x={k} />
          ))}
        </div>
      ) : null}
    </>
  );
};

export const SelectBox: React.FC<{
  label: string;
  items: SelectionItem[];
  active: boolean;
  state?: '' | 'needs' | 'missing';
  onFocus?: () => void;
  onRemove?: (index: number) => void;
  inside?: string;
  onMove?: (from: number, to: number) => void;
  turns?: string;
  onTurn?: (index: number) => void;
  /** Items have a quantity of their own. */
  onCount?: (index: number, count: string) => void;
}> = ({ inside, ...p }) => (inside && p.items.length ? <ListBox {...p} inside={inside} /> : <PlainBox {...p} />);

type BoxProps = Omit<React.ComponentProps<typeof SelectBox>, 'inside'>;

const RemoveButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    tabIndex={-1}
    title="Remove"
    onPointerDown={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
  >
    ×
  </button>
);

/** Rows that open to show what they hold, and can be put in another order. */
const ListBox: React.FC<BoxProps & { inside: string }> = ({ label, items, active, onFocus, onRemove, onMove, turns, onTurn, inside }) => {
  const [open, setOpen] = useState<string | null>(null);
  const [ordering, setOrdering] = useState(false);
  const from = useRef<number | null>(null);
  return (
    <div className={`ss-selbox list ${active ? 'active' : ''}`} onPointerDown={onFocus}>
      <div className="cap">
        <span>{label}</span>
        {items.length > 1 || ordering ? (
          <button type="button" tabIndex={-1} className={ordering ? 'done' : ''} title={ordering ? 'Done reordering' : 'Reorder'} onClick={() => setOrdering(!ordering)}>
            {ordering ? 'DONE' : <Icon name="reorder" size={16} />}
          </button>
        ) : null}
      </div>
      {items.map((s, i) => {
        const id = `${s.kind}-${s.id}`;
        return (
          <div
            key={id}
            className="row"
            draggable={ordering}
            onDragStart={(e) => {
              from.current = i;
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (from.current == null) return;
              e.preventDefault();
              if (from.current !== i) {
                onMove?.(from.current, i);
                from.current = i;
              }
            }}
            onDragEnd={() => (from.current = null)}
          >
            <div className="item">
              <button type="button" tabIndex={-1} className="open" onClick={() => setOpen(open === id ? null : id)}>
                <span className={`chev ${open === id ? 'open' : ''}`} />
              </button>
              <span title={s.label}>{s.label}</span>
              {turns && !ordering ? (
                <button type="button" tabIndex={-1} className={`turn ${s.flip ? 'on' : ''}`} title={turns} onClick={() => onTurn?.(i)}>
                  <Icon name="flipArrow" size={16} />
                </button>
              ) : null}
              {ordering ? <i className="grip" /> : onRemove ? <RemoveButton onClick={() => onRemove(i)} /> : null}
            </div>
            {open === id ? (
              <div className="ss-selbox inner">
                <div className="cap">{inside}</div>
                <div className="item">
                  <span title={s.label}>{s.label}</span>
                  {onRemove ? <RemoveButton onClick={() => onRemove(i)} /> : null}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};

const PlainBox: React.FC<BoxProps> = ({ label, items, active, state = '', onFocus, onRemove, onCount }) => (
  <div className={`ss-selbox ${active ? 'active' : ''} ${state}`} onPointerDown={onFocus}>
    <div className="cap">{label}</div>
    {items.map((s, i) => (
      <div key={`${s.kind}-${s.id}`} className="item">
        <span title={s.label}>{s.label}</span>
        {onCount ? <label>Qty<NumberField value={s.count ?? '1'} unit="" onCommit={(t) => onCount(i, t)} onAccept={() => {}} /></label> : null}
        {onRemove ? <RemoveButton onClick={() => onRemove(i)} /> : null}
      </div>
    ))}
  </div>
);

export const Dropdown: React.FC<{ value: string; options: Array<{ id: string; label: string }>; onChange: (id: string) => void }> = ({ value, options, onChange }) => {
  // The list hangs outside the scrolling part of the dialog, so it is placed relative to the dialog itself.
  const [open, setOpen] = useState<React.CSSProperties | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const show = () => {
    const b = ref.current!.getBoundingClientRect();
    const d = ref.current!.closest('.ss-dlg')!.getBoundingClientRect();
    setOpen({ left: b.left - d.left, top: b.bottom - d.top, width: b.width });
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  return (
    <div className="ss-drop" ref={ref}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={Boolean(open)}
        onClick={() => (open ? setOpen(null) : show())}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(null);
          }
        }}
      >
        <span>{options.find((o) => o.id === value)?.label ?? (value || 'Select…')}</span>
        <i />
      </button>
      {open ? (
        <div className="list" role="listbox" style={open} ref={(el) => void el?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })}>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="option"
              aria-selected={o.id === value}
              className={o.id === value ? 'on' : ''}
              onClick={() => {
                setOpen(null);
                onChange(o.id);
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};

/** Selects everything on focus. Enter applies the number; Enter again accepts the dialog. */
export const NumberField: React.FC<{ value: string; unit: string; onCommit: (text: string) => void; onAccept: () => void }> = ({ value, unit, onCommit, onAccept }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setDraft(null);
    setBad(false);
  }, [value]);
  const commit = (): boolean => {
    if (draft == null) return true;
    const t = tidy(draft, unit);
    if (t == null) {
      setBad(true);
      return false;
    }
    setBad(false);
    setDraft(null);
    if (t !== value) onCommit(t);
    return true;
  };
  return (
    <input
      type="text"
      className={`ss-num ${bad ? 'bad' : ''}`}
      value={draft ?? value}
      spellCheck={false}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setDraft(e.target.value);
        setBad(false);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (draft == null) onAccept();
          else if (commit()) {
            const el = e.currentTarget;
            requestAnimationFrame(() => el.select());
          }
        } else if (e.key === 'Escape' && draft != null) {
          e.stopPropagation();
          setDraft(null);
          setBad(false);
        }
      }}
    />
  );
};
