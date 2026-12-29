import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { known, type BarId } from '../toolbars';

interface Place {
  /** Tells dividers apart, too. */
  key: string;
  id: string;
}
let dividers = 0;
const placed = (ids: string[]): Place[] => ids.map((id) => ({ id, key: id === '|' ? `|${dividers++}` : id }));
const same = (a: Place[], ids: string[]) => a.length === ids.length && a.every((p, i) => p.id === ids[i]);

/**
 * The tools of a toolbar to move around, as on the home screen of a phone: the one held follows the pointer, the
 * others make room for it, and each has an x that hides it.
 */
export const Arrange: React.FC<{ bar: BarId; ids: string[]; onChange: (ids: string[]) => void }> = ({ bar, ids, onChange }) => {
  const [list, setList] = useState(() => placed(ids));
  const [held, setHeld] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  /** Where the pointer is, and how far from it the middle of what it holds. */
  const at = useRef({ x: 0, y: 0, dx: 0, dy: 0 });
  const now = useRef(list);
  now.current = list;
  if (!held && !same(list, ids)) setList(placed(ids));

  const boxes = () => new Map([...strip.current!.children].map((c) => c as HTMLElement).map((c) => [c.dataset.key!, { el: c, x: c.offsetLeft + c.offsetWidth / 2, y: c.offsetTop + c.offsetHeight / 2 }]));
  /** Where the held tool is, inside the strip. */
  const spot = () => {
    const r = strip.current!.getBoundingClientRect();
    return { x: at.current.x - r.left - at.current.dx, y: at.current.y - r.top - at.current.dy };
  };
  const follow = () => {
    const b = held && boxes().get(held);
    const p = spot();
    if (b) b.el.style.transform = `translate(${p.x - b.x}px, ${p.y - b.y}px)`;
  };

  // What moved over slides there.
  const before = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const next = boxes();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const [key, b] of next) {
      const was = before.current.get(key);
      if (key === held || still || !was || (was.x === b.x && was.y === b.y)) continue;
      b.el.animate([{ transform: `translate(${was.x - b.x}px, ${was.y - b.y}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
    }
    before.current = next;
    follow();
  }, [list]);

  useEffect(() => {
    if (!held) return;
    const move = (e: PointerEvent) => {
      Object.assign(at.current, { x: e.clientX, y: e.clientY });
      follow();
      const p = spot();
      const all = boxes();
      const half = all.get(held)!.el.offsetWidth / 2;
      const rest = now.current.filter((t) => t.key !== held);
      if (!rest.length) return;
      const from = now.current.findIndex((t) => t.key === held);
      const row = rest.map((t) => all.get(t.key)!.y).reduce((a, b) => (Math.abs(b - p.y) < Math.abs(a - p.y) ? b : a));
      // Another tool gives way as soon as the edge of the held one is over its middle.
      const i = rest.filter((t, k) => {
        const b = all.get(t.key)!;
        return Math.abs(b.y - row) > 2 ? b.y < row : b.x < p.x + (k < from ? -half : half);
      }).length;
      const next = [...rest.slice(0, i), now.current.find((t) => t.key === held)!, ...rest.slice(i)];
      if (next.some((t, k) => t !== now.current[k])) setList(next);
    };
    const drop = () => {
      const el = boxes().get(held)?.el;
      if (el) el.style.transform = '';
      onChange(now.current.map((t) => t.id));
      setHeld(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);

  const change = (next: Place[]) => {
    setList(next);
    onChange(next.map((t) => t.id));
  };
  const hide = (key: string) => change(list.filter((t) => t.key !== key));
  const step = (key: string, by: number) => {
    const from = list.findIndex((t) => t.key === key);
    const to = from + by;
    if (to < 0 || to >= list.length) return;
    const next = [...list];
    [next[from], next[to]] = [next[to], next[from]];
    change(next);
  };

  return (
    <div ref={strip} className="ss-arrange" role="group" aria-label="Rearrange the toolbar">
      {list.map(({ key, id }) => {
        const t = known(bar).get(id);
        const name = t?.name ?? 'Divider';
        return (
          <div
            key={key}
            data-key={key}
            className={`place ${t ? '' : 'divider'} ${t?.label ? 'wide' : ''} ${key === held ? 'held' : ''}`}
            role="button"
            tabIndex={0}
            title={name}
            aria-label={`${name}. Arrow keys move it, Delete hides it.`}
            onPointerDown={(e) => {
              if (e.button) return;
              const r = e.currentTarget.getBoundingClientRect();
              at.current = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left - r.width / 2, dy: e.clientY - r.top - r.height / 2 };
              e.currentTarget.focus({ preventScroll: true });
              e.preventDefault();
              setHeld(key);
            }}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (by) step(key, by);
              else if (e.key === 'Delete' || e.key === 'Backspace') hide(key);
              else return;
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
            }}
          >
            <span className="face">
              {t ? <Icon name={t.icon} size={20} /> : <i />}
              {t?.label ? <span>{t.label}</span> : null}
              {t?.menu ? <b /> : null}
            </span>
            <button type="button" className="x" tabIndex={-1} title={t ? `Hide ${name}` : 'Remove this divider'} onPointerDown={(e) => e.stopPropagation()} onClick={() => hide(key)}>
              <Icon name="x" size={9} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
