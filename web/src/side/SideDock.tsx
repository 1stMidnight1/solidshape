import React, { useState } from 'react';
import type { DialogKind } from '../types';

/** The panels that stand at the right of the view. */
export type SideKind = Extract<DialogKind, 'appearances' | 'configurations' | 'variables'>;
export const SIDES: DialogKind[] = ['appearances', 'configurations', 'variables'];

const KEY = 'solidshape.sideWidth';
const [LEAST, USUAL] = [260, 430];

/** The place at the right of the view. The view gets narrower for it. */
export const SideDock: React.FC<{ title: string; tools?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode }> = ({ title, tools, footer, children }) => {
  const [width, setWidth] = useState(() => Math.max(LEAST, Number(localStorage.getItem(KEY)) || USUAL));
  const resize = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    const from = { x: e.clientX, w: e.currentTarget.parentElement!.getBoundingClientRect().width };
    let now = from.w;
    const move = (ev: PointerEvent) => setWidth((now = Math.max(LEAST, Math.min(window.innerWidth * 0.6, from.w + from.x - ev.clientX))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      localStorage.setItem(KEY, String(Math.round(now)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  return (
    <aside className="ss-side" aria-label={title} style={{ width }}>
      <div className="grip" onPointerDown={resize} />
      <header>
        <h2>{title}</h2>
        {tools}
      </header>
      <div className="body">{children}</div>
      {footer ? <footer>{footer}</footer> : null}
    </aside>
  );
};
