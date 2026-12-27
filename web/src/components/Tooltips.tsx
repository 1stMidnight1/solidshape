import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

const DELAY = 450;

/** Shows every `title` in the page as a small label, beside list rows and dialog fields and under tools. */
export const Tooltips: React.FC = () => {
  const [tip, setTip] = useState<{ text: string; at: DOMRect; side: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer = 0;
    let owner: Element | null = null;
    const hide = () => {
      window.clearTimeout(timer);
      owner = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      const el = e.pointerType === 'touch' ? null : (e.target as Element).closest?.('[title], [data-tip]');
      if (el === owner) return;
      hide();
      if (!(el instanceof HTMLElement)) return;
      // The browser would show its own label as well.
      if (el.title) {
        el.dataset.tip = el.title;
        if (!el.textContent?.trim() && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', el.title);
        el.removeAttribute('title');
      }
      owner = el;
      timer = window.setTimeout(() => {
        const text = el.title || el.dataset.tip;
        if (!text || !el.isConnected) return;
        const side = Boolean(el.closest('.ss-tree, .ss-dlg'));
        const box = (el.closest('.ss-tree .row, .ss-dlg-row') ?? el).getBoundingClientRect();
        setTip({ text, at: box, side });
      }, DELAY);
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('keydown', hide, true);
    window.addEventListener('wheel', hide, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('keydown', hide, true);
      window.removeEventListener('wheel', hide, true);
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !tip) return;
    const { width, height } = el.getBoundingClientRect();
    const x = tip.side ? tip.at.right + 3 : tip.at.left + tip.at.width / 2 - width / 2;
    let y = tip.side ? tip.at.top + tip.at.height / 2 - height / 2 : tip.at.bottom + 5;
    if (y + height > window.innerHeight - 4) y = tip.at.top - height - 5;
    el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
    el.style.top = `${Math.max(4, y)}px`;
  }, [tip]);

  return tip ? (
    <div ref={ref} className="ss-tip" role="tooltip">
      {tip.text}
    </div>
  ) : null;
};
