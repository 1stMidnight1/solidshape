import { useEffect, useRef, type RefObject } from 'react';

/**
 * Keys belong to the dialog on top. Once what had the focus in it is gone, or a click on its text took the focus away,
 * they would else reach what lies behind: Delete would delete features there, and Escape would not close the dialog.
 */
export function useOnTop(box: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = box.current;
      const all = document.querySelectorAll('.ss-modal-backdrop');
      if (!el || el.contains(e.target as Node) || !all[all.length - 1]?.contains(el) || document.querySelector('.ss-menu')) return;
      e.stopImmediatePropagation();
      if (e.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [box]);
}
