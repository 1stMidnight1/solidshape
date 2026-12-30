import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type DimensionLayout as Layout } from '../api';
import type { DrawingState, SheetObject } from '../types';
import { wheelOf } from '../viewer/navigation';

type P2 = [number, number];
export type SheetTool = 'insertView' | 'projectedView' | 'auxiliaryView' | 'sectionView' | 'detailView' | 'dimension' | 'note' | 'centerMark' | 'centerLine' | 'balloon' | 'tolerance' | 'frame' | 'datum' | 'finish';
/** What a tolerance or a datum is on: an edge, a face or a dimension. `round`: a circle, so that its axis can be meant. */
export interface Holds {
  view: string;
  controls: Record<string, unknown>;
  round: boolean;
}
/** A click on a line, or on the corner where two of them meet. */
export type Pick = { at: P2 } | { corner: [P2, P2] };
export interface SheetHandle {
  fit: () => void;
  zoom: (by: number) => void;
  /** Takes back the last click of a tool. False when there was none. */
  back: () => boolean;
}
type Run = (command: string, params: Record<string, unknown>, gesture?: string) => Promise<{ result: Record<string, any> }>;

interface SheetViewProps {
  drawing: DrawingState;
  tool: SheetTool | null;
  selection: string[];
  readOnly: boolean;
  handle: React.MutableRefObject<SheetHandle | null>;
  /** What the dialog for a new view says. */
  insert: Record<string, unknown>;
  run: Run;
  fail: (e: unknown) => void;
  onTool: (t: SheetTool | null) => void;
  onSelect: (ids: string[]) => void;
  onEdit: (o: SheetObject) => void;
  onMenu: (o: SheetObject | null, x: number, y: number) => void;
  onNote: (where: { anchor: Record<string, unknown>; at: P2 }) => void;
  onFrame: (where: Holds & { at: P2 }) => void;
  onFinish: (where: { anchor: Record<string, unknown>; at: P2; angle: number }) => void;
  onTolerance: (dimension: string) => void;
}

const VIEWS = new Set(['view']);
const TABLES = new Set(['parts_list', 'revision_table']);
const HINTS: Record<SheetTool, string[]> = {
  insertView: ['Click where the view goes'],
  projectedView: ['Click the view to project from', 'Click where the projected view goes'],
  auxiliaryView: ['Click a straight edge; the new view looks square to it'],
  sectionView: ['Click where the section line starts', 'Click where it ends', 'Click the side the section view goes to'],
  detailView: ['Click the center of the detail', 'Click how far it reaches', 'Click where the detail view goes'],
  dimension: ['Click a line, circle or corner to measure', 'Click where the dimension goes, or another line or corner'],
  note: ['Click where the note goes, or a line it points at', 'Click where the text goes'],
  centerMark: ['Click a circle'],
  centerLine: ['Click the first of two edges', 'Click the second edge'],
  balloon: ['Click an edge of the part', 'Click where the balloon goes'],
  tolerance: ['Click a dimension'],
  frame: ['Click a line or a dimension that the tolerance is for', 'Click where the tolerance goes'],
  datum: ['Click a line or a dimension that is the datum', 'Click where the datum letter goes'],
  finish: ['Click the edge of the surface', 'Click the side the symbol stands on'],
};
/** Tools that work on dimensions. */
const DIMENSION_TOOLS = new Set<SheetTool>(['tolerance', 'frame', 'datum']);
const LINE_TOOLS = new Set<SheetTool>(['frame', 'datum', 'finish', 'dimension', 'auxiliaryView', 'centerMark', 'centerLine', 'balloon', 'note', 'sectionView', 'detailView']);

const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const far = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const center = (o: { min: P2; max: P2 }) => mid(o.min, o.max);
const inside = (o: { min: P2; max: P2 }, p: P2, by = 0) => p[0] >= o.min[0] - by && p[0] <= o.max[0] + by && p[1] >= o.min[1] - by && p[1] <= o.max[1] + by;
const area = (o: { min: P2; max: P2 }) => (o.max[0] - o.min[0]) * (o.max[1] - o.min[1]);

/** Runs one job at a time, and of those that wait only the newest. */
function newest() {
  let busy = false;
  let next: (() => Promise<unknown>) | null = null;
  return (job: (() => Promise<unknown>) | null) => {
    next = job;
    if (busy || !job) return;
    busy = true;
    void (async () => {
      while (next) {
        const now: () => Promise<unknown> = next;
        next = null;
        await now().catch(() => {});
      }
      busy = false;
    })();
  };
}

interface Line {
  el: SVGPathElement;
  a: P2;
  b: P2;
  mid: P2;
  /** Where the center of a whole circle is. */
  ring: P2 | null;
}

/** The sheet as SolidCraft draws it, on a table that can be moved and zoomed. */
export const SheetView: React.FC<SheetViewProps> = (p) => {
  const { drawing: d, tool } = p;
  const sheet = d.sheets.find((s) => s.id === d.sheet)!;
  const [W, H] = sheet.size;
  const box = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const hit = useRef<HTMLDivElement>(null);
  /** `own`: moved or zoomed by hand, and no longer what fits. */
  const cam = useRef({ x: 0, y: 0, k: 2, own: false });
  const live = useRef(p);
  live.current = p;

  const [over, setOver] = useState<SheetObject | null>(null);
  /** Clicks of a tool so far, and where the pointer is. */
  const viewOf = (id: string | undefined) => d.objects.find((o) => o.id === id);
  const [taken, setClicks] = useState<Array<{ p: P2; pick?: Pick; view?: string; holds?: Holds; along?: P2 }>>([]);
  // A view that was clicked may be deleted, by undo or by somebody else, before the tool is done.
  const clicks = taken.every((c) => !c.view || viewOf(c.view)) ? taken : [];
  const [pointer, setPointer] = useState<P2 | null>(null);
  const [snap, setSnap] = useState<{ corner: P2 } | { point: P2 } | null>(null);
  const [ghost, setGhost] = useState<{ layout?: Layout | null; text?: string; box?: { min: P2; max: P2 }; label?: string; place?: Record<string, unknown>; side?: string } | null>(null);
  const ask = useRef(newest()).current;
  useEffect(() => {
    setClicks([]);
    setGhost(null);
    setSnap(null);
    ask(null);
  }, [tool, d.sheet, ask]);

  /* -------------------------------------------------------------- the picture */

  /** What is on the sheet, by its number in the picture. */
  const things = useRef(new Map<string, SheetObject>());
  const groups = useRef(new Map<string, SVGGElement[]>());
  const twins = useRef(new WeakMap<Element, SVGPathElement>());
  const lines = useRef(new Map<string, Line[]>());
  const lastSvg = useRef<string | null>(null);
  useLayoutEffect(() => {
    things.current = new Map(d.objects.map((o) => [o.n, o]));
    // While a view cannot be drawn the engine gives no picture; the last one stays then.
    if (!d.svg && lastSvg.current?.startsWith(d.sheet)) return;
    const key = d.sheet + d.svg;
    if (lastSvg.current === key) return;
    lastSvg.current = key;
    page.current!.innerHTML = (d.svg ?? '').replace(/^<\?xml[^>]*>\s*/, '');
    const svg = page.current!.querySelector('svg');
    groups.current.clear();
    lines.current.clear();
    hit.current!.replaceChildren();
    if (!svg) return;
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    for (const g of svg.querySelectorAll<SVGGElement>('g[data-object]')) {
      const n = g.dataset.object!;
      groups.current.set(n, [...(groups.current.get(n) ?? []), g]);
    }
    // A copy with wide unseen lines takes the clicks.
    const copy = svg.cloneNode(true) as SVGSVGElement;
    const [own, theirs] = [svg.querySelectorAll('path'), copy.querySelectorAll('path')];
    theirs.forEach((x, i) => twins.current.set(x, own[i]));
    for (const g of copy.querySelectorAll('g[data-kind=title_block], g[data-kind=drawing_border]')) g.remove();
    hit.current!.append(copy);
  }, [d]);

  /** The lines of a view, on paper. */
  const linesOf = (view: SheetObject): Line[] => {
    let list = lines.current.get(view.n);
    if (list) return list;
    list = (groups.current.get(view.n) ?? []).flatMap((g) =>
      [...g.querySelectorAll<SVGPathElement>('path:not([fill])')].map((el) => {
        const length = el.getTotalLength();
        const at = (s: number): P2 => {
          const q = el.getPointAtLength(s);
          return [q.x, H - q.y];
        };
        const [a, b, m] = [at(0), at(length), at(length / 2)];
        const round = far(a, b) < 1e-3 && /[AQC]/.test(el.getAttribute('d')!);
        return { el, a, b, mid: m, ring: round ? mid(a, m) : null };
      })
    );
    lines.current.set(view.n, list);
    return list;
  };

  const mark = (cls: string, ids: string[]) => {
    for (const [n, list] of groups.current) {
      const o = things.current.get(n);
      const on = Boolean(o && !VIEWS.has(o.kind) && ids.includes(o.id));
      for (const g of list) g.classList.toggle(cls, on);
    }
  };
  useLayoutEffect(() => mark('sel', p.selection));
  useLayoutEffect(() => mark('hot', over && (!tool || DIMENSION_TOOLS.has(tool)) ? [over.id] : []));

  /* -------------------------------------------------------------- moving about */

  const settle = useRef(0);
  const show = () => {
    const el = paper.current!;
    const { x, y, k } = cam.current;
    el.style.willChange = 'transform';
    el.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
    el.style.setProperty('--px', String(1 / k));
    window.clearTimeout(settle.current);
    // Standing still it is drawn sharp again.
    settle.current = window.setTimeout(() => (el.style.willChange = ''), 120);
  };
  const fit = () => {
    const r = box.current!.getBoundingClientRect();
    const k = Math.min((r.width - 48) / W, (r.height - 48) / H);
    cam.current = { k, x: (r.width - W * k) / 2, y: (r.height - H * k) / 2, own: false };
    show();
  };
  const moveBy = (x: number, y: number) => {
    const c = cam.current;
    cam.current = { ...c, own: true, x: c.x + x, y: c.y + y };
    show();
  };
  const zoomAt = (x: number, y: number, by: number) => {
    const c = cam.current;
    const k = Math.max(0.2, Math.min(80, c.k * by));
    cam.current = { k, own: true, x: x - ((x - c.x) * k) / c.k, y: y - ((y - c.y) * k) / c.k };
    show();
  };
  useLayoutEffect(fit, [d.id, d.sheet, W, H]);
  useEffect(() => {
    const el = box.current!;
    const sees = new ResizeObserver(() => box.current && !cam.current.own && fit());
    sees.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const { pan, zoom } = wheelOf(e);
      if (pan || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        return moveBy(pan ? pan[0] : -e.deltaX * (e.deltaMode === 1 ? 30 : 1), pan ? pan[1] : 0);
      }
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(zoom / (e.ctrlKey ? 100 : 500)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      sees.disconnect();
      el.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H]);
  p.handle.current = {
    fit,
    zoom: (by) => {
      const r = box.current!.getBoundingClientRect();
      zoomAt(r.width / 2, r.height / 2, by);
    },
    back: () => {
      if (!clicks.length) return false;
      setClicks([]);
      setGhost(null);
      return true;
    },
  };

  /* -------------------------------------------------------------- what is where */

  const paperAt = (e: { clientX: number; clientY: number }): P2 => {
    const r = box.current!.getBoundingClientRect();
    const { x, y, k } = cam.current;
    return [(e.clientX - r.left - x) / k, H - (e.clientY - r.top - y) / k];
  };
  const px = () => 1 / cam.current.k;
  const viewAt = (q: P2) => d.objects.filter((o) => VIEWS.has(o.kind) && inside(o, q, 4 * px())).sort((a, b) => area(a) - area(b))[0] ?? null;
  const objectAt = (e: { target: EventTarget | null }, q: P2): SheetObject | null => {
    const g = (e.target as Element).closest?.('.hit g[data-object]') as SVGGElement | null;
    return (g && things.current.get(g.dataset.object!)) || (d.objects.find((o) => TABLES.has(o.kind) && inside(o, q)) ?? viewAt(q) ?? d.objects.find((o) => o.kind === 'title_block' && inside(o, q)) ?? null);
  };
  /** The line under the pointer, or a corner near it. */
  const aim = (e: { target: EventTarget | null }, q: P2): { line: Line; view: SheetObject; near: P2 } | { corner: P2; of: [P2, P2]; view: SheetObject } | null => {
    const el = (e.target as Element).closest?.('.hit g[data-kind=view] path');
    const view = el && things.current.get((el.parentElement as unknown as SVGGElement).dataset.object!);
    if (!view) return null;
    const list = linesOf(view);
    const reach = 7 * px();
    const line = list.find((l) => l.el === twins.current.get(el!));
    if (!line) return null;
    for (const end of [line.a, line.b]) {
      if (line.ring || far(end, q) > reach) continue;
      const other = list.find((l) => l !== line && !l.ring && (far(l.a, end) < 0.02 || far(l.b, end) < 0.02));
      if (other) return { corner: end, of: [line.mid, other.mid], view };
    }
    // The nearest point of the line itself.
    const length = line.el.getTotalLength();
    let [best, dist] = [line.mid, Infinity];
    for (let i = 0; i <= 80; i++) {
      const c = line.el.getPointAtLength((length * (i + 0.5)) / 81);
      const s: P2 = [c.x, H - c.y];
      if (far(s, q) < dist) [best, dist] = [s, far(s, q)];
    }
    return { line, view, near: best };
  };
  /** The dimension under the pointer. */
  const dimensionAt = (e: { target: EventTarget | null }) => {
    const g = (e.target as Element).closest?.('.hit g[data-kind=dimension]') as SVGGElement | null;
    return (g && things.current.get(g.dataset.object!)) || null;
  };
  /** Which way a line runs at a point on it. */
  const alongAt = (line: Line, q: P2): P2 => {
    const length = line.el.getTotalLength();
    const at = (s: number): P2 => {
      const c = line.el.getPointAtLength(Math.max(0, Math.min(length, s)));
      return [c.x, H - c.y];
    };
    let [best, dist] = [0, Infinity];
    for (let i = 0; i <= 80; i++) if (far(at((length * i) / 80), q) < dist) [best, dist] = [(length * i) / 80, far(at((length * i) / 80), q)];
    const [a, b] = [at(best - length / 400), at(best + length / 400)];
    const n = far(a, b) || 1;
    return [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
  };
  /** How a surface symbol stands on a line: on the side of the pointer, but never upside down. */
  const standing = ({ p: tip, along = [1, 0] }: { p: P2; along?: P2 }, q: P2) => {
    let n: P2 = [-along[1], along[0]];
    if ((q[0] - tip[0]) * n[0] + (q[1] - tip[1]) * n[1] < 0) n = [-n[0], -n[1]];
    if (n[1] < -0.01) n = [-n[0], -n[1]];
    return Math.round((Math.atan2(-n[0], n[1]) * 180) / Math.PI);
  };
  /** Points of a view that a section line or the center of a detail holds on to. */
  const holdOn = (view: SheetObject | null, q: P2): P2 | null => {
    if (!view) return null;
    let [best, dist]: [P2 | null, number] = [null, 9 * px()];
    for (const l of linesOf(view)) for (const c of l.ring ? [l.ring] : [l.a, l.b, l.mid]) if (far(c, q) < dist) [best, dist] = [c, far(c, q)];
    return best;
  };

  /* -------------------------------------------------------------- tools */

  const lineFor = async (q: P2) => {
    const { line } = await api.drawingLine({ sheet: d.sheet, at: q, band: 0.6 });
    if (!line?.edge) throw new Error('Click on a line of a view.');
    return line;
  };
  /** The section line from one click to another, straight and across the whole view. */
  const across = (view: SheetObject, a: P2, b: P2): [P2, P2] => {
    const n = far(a, b) || 1;
    let u: P2 = [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
    if (Math.abs(u[0]) < 0.09) u = [0, Math.sign(u[1]) || 1];
    else if (Math.abs(u[1]) < 0.09) u = [Math.sign(u[0]), 0];
    const reach = (s: number) => Math.min(...[0, 1].map((k) => (Math.abs(u[k]) < 1e-9 ? Infinity : Math.abs(((u[k] * s > 0 ? view.max[k] : view.min[k]) - a[k]) / u[k])))) + 5;
    const [f, t] = [reach(-1), reach(1)];
    return [
      [a[0] - u[0] * f, a[1] - u[1] * f],
      [a[0] + u[0] * t, a[1] + u[1] * t],
    ];
  };
  const sideOf = (a: P2, b: P2, q: P2) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0;

  const done = () => {
    setClicks([]);
    setGhost(null);
    setSnap(null);
    ask(null);
  };
  /** Shows what a click here would do. */
  const foresee = (q: P2) => {
    const [one] = clicks;
    if (tool === 'dimension' && one?.pick && !('corner' in one.pick && clicks.length < 2)) {
      const picks = clicks.map((c) => c.pick!);
      ask(async () => {
        const r = await api.drawingMeasure({ sheet: d.sheet, picks, at: q, band: 0.6 });
        if (live.current.tool === 'dimension') setGhost({ layout: r.layout, text: r.text });
      });
    }
    if (tool === 'projectedView' && one) {
      const parent = viewOf(one.view)!;
      const c = center(parent);
      ask(async () => {
        const r = await api.ask<{ kind: string; side?: string; lined_up?: boolean }>('drawing.view.projection_for', { parent: parent.id, offset_mm: [q[0] - c[0], q[1] - c[1]] });
        if (live.current.tool !== 'projectedView') return;
        if (!r.side) return setGhost(null);
        const level = r.side === 'left' || r.side === 'right';
        const at: P2 = !r.lined_up ? q : level ? [q[0], c[1]] : [c[0], q[1]];
        const half: P2 = [(parent.max[0] - parent.min[0]) / 2, (parent.max[1] - parent.min[1]) / 2];
        setGhost({ box: { min: [at[0] - half[0], at[1] - half[1]], max: [at[0] + half[0], at[1] + half[1]] }, label: r.side.replace('_', ' '), side: r.side, place: r.lined_up ? { aligned: level ? q[0] : q[1] } : { at: q } });
      });
    }
  };

  const step = async (e: { target: EventTarget | null }, q: P2) => {
    const n = clicks.length;
    const aimed = LINE_TOOLS.has(tool!) ? aim(e, q) : null;
    const on = aimed && ('corner' in aimed ? aimed.corner : aimed.near);
    switch (tool) {
      case 'insertView': {
        const view = { sheet: d.sheet, position_mm: q, ...p.insert };
        // The engine finds no scale for a view close to the border.
        await p.run('drawing.view.base', view).catch((e) => (/no preset scale/.test(String(e)) ? p.run('drawing.view.base', { ...view, scale: '1:1' }) : Promise.reject(e)));
        return p.onTool(null);
      }
      case 'projectedView': {
        if (!n) {
          const view = viewAt(q);
          if (view) setClicks([{ p: q, view: view.id }]);
          return;
        }
        if (!ghost?.side) return;
        await p.run('drawing.view.projected', { parent: clicks[0].view, side: ghost.side, place: ghost.place });
        // The next one can start from the same view.
        return setGhost(null);
      }
      case 'auxiliaryView': {
        if (!on) return;
        const { view, edge } = await lineFor(on);
        if (!edge) throw new Error('Click a straight edge.');
        await p.run('drawing.view.auxiliary', { parent: view, edge });
        return p.onTool(null);
      }
      case 'sectionView': {
        const at = holdOn(n ? viewOf(clicks[0].view) ?? null : viewAt(q), q) ?? q;
        if (!n) {
          const view = viewAt(q);
          if (view) setClicks([{ p: at, view: view.id }]);
          return;
        }
        const parent = viewOf(clicks[0].view)!;
        if (n === 1) {
          if (far(at, clicks[0].p) > 0.5) setClicks([clicks[0], { p: at }]);
          return;
        }
        const points = across(parent, clicks[0].p, clicks[1].p);
        const left = sideOf(...points, q);
        const gesture = `section-${Date.now()}`;
        // In third angle projection a view stands on the side it is seen from, so the arrows point away from it.
        const { result } = await p.run('drawing.view.section', { parent: parent.id, line_mm: { kind: 'full', points, arrows: left === (d.projection === 'third') ? 'right' : 'left' } }, gesture);
        const c = center(parent);
        const u: P2 = [(points[1][0] - points[0][0]) / far(...points), (points[1][1] - points[0][1]) / far(...points)];
        const away = -(q[0] - c[0]) * u[1] + (q[1] - c[1]) * u[0];
        await p.run('drawing.view.move', { view: result.view, to_mm: [c[0] - u[1] * away, c[1] + u[0] * away] }, gesture);
        return p.onTool(null);
      }
      case 'detailView': {
        if (!n) {
          const view = viewAt(q);
          if (view) setClicks([{ p: holdOn(view, q) ?? q, view: view.id }]);
          return;
        }
        if (n === 1) {
          if (far(q, clicks[0].p) > 0.5) setClicks([clicks[0], { p: q }]);
          return;
        }
        await p.run('drawing.view.detail', { parent: clicks[0].view, boundary_mm: { circle: { centre: clicks[0].p, radius: far(clicks[0].p, clicks[1].p) } }, place: { at: q } });
        return p.onTool(null);
      }
      case 'dimension': {
        const pick: Pick | null = aimed && ('corner' in aimed ? { corner: aimed.of } : { at: aimed.near });
        const again = pick && clicks.some((c) => JSON.stringify(c.pick) === JSON.stringify(pick));
        if (pick && !again && n < 2) {
          const picks = [...clicks, { p: on!, pick, view: aimed!.view.id }];
          // Two that cannot be measured together are refused at once, and the first stays.
          if (n || !('corner' in pick)) {
            const r = await api.drawingMeasure({ sheet: d.sheet, picks: picks.map((c) => c.pick!), at: null, band: 0.6 });
            setGhost({ layout: r.layout, text: r.text });
          }
          return setClicks(picks);
        }
        if (!n || (n === 1 && 'corner' in clicks[0].pick!)) return;
        const { params } = await api.drawingMeasure({ sheet: d.sheet, picks: clicks.map((c) => c.pick!), at: q, band: 0.6 });
        await p.run('drawing.dimension.add', params);
        return done();
      }
      case 'note':
      case 'balloon': {
        if (!n && on) {
          await lineFor(on);
          return setClicks([{ p: on }]);
        }
        if (!n) {
          if (tool === 'note') p.onNote({ anchor: { sheet: d.sheet }, at: q });
          return;
        }
        const { view, edge } = await lineFor(clicks[0].p);
        if (!edge) throw new Error('Click an edge, not the outline of a round face.');
        const c = center(viewOf(view)!);
        const at: P2 = [q[0] - c[0], q[1] - c[1]];
        if (tool === 'note') p.onNote({ anchor: { edge: { view, edge } }, at });
        else await p.run('drawing.balloon.add', { view, edge, at });
        return done();
      }
      case 'tolerance': {
        const o = dimensionAt(e);
        if (o) p.onTolerance(o.id);
        return;
      }
      case 'frame':
      case 'datum': {
        if (!n) {
          const o = dimensionAt(e);
          const view = o && sheet.views.find((v) => v.holds.includes(o.id));
          if (view) return setClicks([{ p: q, holds: { view: view.id, controls: { dimension: o.id }, round: false } }]);
          if (!on) return;
          const { line } = await api.drawingHold({ sheet: d.sheet, at: on, band: 0.6 });
          if (!line) throw new Error('Click on a line of a view.');
          return setClicks([{ p: on, holds: line }]);
        }
        const { holds } = clicks[0];
        const c = center(viewOf(holds!.view)!);
        // The box is where the pointer is; what is asked for is its foot.
        const at: P2 = [q[0] - c[0], q[1] - c[1] - 3.5];
        if (tool === 'frame') p.onFrame({ ...holds!, at });
        else await p.run('drawing.gdt.datum.add', { view: holds!.view, controls: holds!.controls, at });
        return done();
      }
      case 'finish': {
        if (!n) {
          if (!aimed || !('line' in aimed)) return;
          await lineFor(aimed.near);
          return setClicks([{ p: aimed.near, along: alongAt(aimed.line, aimed.near) }]);
        }
        const { view, edge } = await lineFor(clicks[0].p);
        if (!edge) throw new Error('Click an edge, not the outline of a round face.');
        const c = center(viewOf(view)!);
        p.onFinish({ anchor: { edge: { view, edge } }, at: [clicks[0].p[0] - c[0], clicks[0].p[1] - c[1]], angle: standing(clicks[0], q) });
        return done();
      }
      case 'centerMark': {
        if (!on) return;
        const { view, edge } = await lineFor(on);
        await p.run('drawing.center_mark.add', { view, edge, overshoot_mm: 2 });
        return;
      }
      case 'centerLine': {
        if (!on) return;
        if (!n) return setClicks([{ p: on }]);
        const [a, b] = [await lineFor(clicks[0].p), await lineFor(on)];
        if (a.view !== b.view) throw new Error('Both edges have to be in the same view.');
        await p.run('drawing.center_line.between', { view: a.view, a: a.edge, b: b.edge, overshoot_mm: 3 });
        return done();
      }
    }
  };

  const latest = useRef(step);
  latest.current = step;
  const steps = useRef(Promise.resolve());
  /** Quick clicks wait for each other, and what comes after the tool is done no longer counts. */
  const after = (t: SheetTool, x: number, y: number, q: P2) => {
    steps.current = steps.current
      .then(async () => {
        // The click before this one has to be on the screen.
        await new Promise((r) => window.setTimeout(r));
        if (live.current.tool === t && box.current) await latest.current({ target: document.elementFromPoint(x, y) }, q);
      })
      .catch(p.fail);
  };

  /* -------------------------------------------------------------- the pointer */

  /** What moves with a view: what is on it, and the views in line with it. */
  const shifts = (ids: string[], by: P2) => {
    const all = new Map<string, P2>();
    const views = sheet.views;
    const go = (id: string, [x, y]: P2) => {
      const v = views.find((o) => o.id === id);
      if (v?.kind === 'projected' && !all.has(v.id) && ids.includes(id)) [x, y] = /left|right/.test(v.side ?? '') ? [x, 0] : [0, y];
      all.set(id, [x, y]);
      if (!v) return;
      for (const h of v.holds) all.set(h, [x, y]);
      for (const c of views) if (c.parent === id && c.kind === 'projected' && !ids.includes(c.id)) go(c.id, /left|right/.test(c.side ?? '') ? [0, y] : [x, 0]);
    };
    for (const id of ids) go(id, by);
    return all;
  };
  const slide = (ids: string[], by: P2 | null) => {
    const all = by ? shifts(ids, by) : new Map<string, P2>();
    for (const [n, list] of groups.current) {
      const o = things.current.get(n);
      const s = o && all.get(o.id);
      for (const g of list) s ? g.setAttribute('transform', `translate(${s[0]} ${-s[1]})`) : g.removeAttribute('transform');
    }
  };
  const drag = useRef<{ from: P2; x: number; y: number; kind: 'pan' | 'click' | 'move' | 'dimension'; ids: string[]; started: boolean; button: number; gesture: string; at: P2 } | null>(null);
  const mover = useRef(newest()).current;
  const [slid, setSlid] = useState<{ ids: string[]; by: P2 } | null>(null);

  const down = (e: React.PointerEvent) => {
    const q = paperAt(e);
    const pan = e.button !== 0 || e.shiftKey;
    const o = tool || pan ? null : objectAt(e, q);
    const movable = o && o.kind !== 'title_block' && !p.readOnly;
    const ids = o ? (p.selection.includes(o.id) ? p.selection : [o.id]) : [];
    drag.current = { from: q, x: e.clientX, y: e.clientY, at: [e.clientX, e.clientY], button: e.button, started: false, ids, gesture: `drag-${Date.now()}`, kind: pan ? 'pan' : movable ? (o.kind === 'dimension' && ids.length === 1 ? 'dimension' : 'move') : 'click' };
    box.current!.setPointerCapture(e.pointerId);
  };
  const moveTo = (e: React.PointerEvent) => {
    const q = paperAt(e);
    const g = drag.current;
    if (g && !g.started && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 3) g.started = true;
    if (g?.started) {
      if (g.kind === 'pan') {
        moveBy(e.clientX - g.at[0], e.clientY - g.at[1]);
        g.at = [e.clientX, e.clientY];
      } else if (g.kind === 'move') {
        const by: P2 = [q[0] - g.from[0], q[1] - g.from[1]];
        slide(g.ids, by);
        setSlid({ ids: g.ids, by });
      } else if (g.kind === 'dimension') mover(() => p.run('drawing.dimension.edit', { dimension: g.ids[0], set: { text_to_mm: q } }, g.gesture));
      return;
    }
    if (g) return;
    if (!tool) {
      const o = objectAt(e, q);
      if (o?.id !== over?.id) setOver(o);
      return;
    }
    setPointer(q);
    for (const el of page.current!.querySelectorAll('.aim')) el.classList.remove('aim');
    const dim = DIMENSION_TOOLS.has(tool) && !clicks.length ? dimensionAt(e) : null;
    if ((dim?.id ?? null) !== (over?.id ?? null)) setOver(dim);
    if (LINE_TOOLS.has(tool)) {
      const a = dim ? null : tool === 'sectionView' || tool === 'detailView' ? null : aim(e, q);
      if (a && 'line' in a) a.line.el.classList.add('aim');
      const held = tool === 'sectionView' && clicks.length < 2 ? holdOn(clicks.length ? viewOf(clicks[0].view) ?? null : viewAt(q), q) : tool === 'detailView' && !clicks.length ? holdOn(viewAt(q), q) : null;
      setSnap(a && 'corner' in a ? { corner: a.corner } : held ? { point: held } : null);
    }
    foresee(q);
  };
  const up = (e: React.PointerEvent) => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    const q = paperAt(e);
    if (g.started) {
      if (g.kind !== 'move') return;
      const by: P2 = [q[0] - g.from[0], q[1] - g.from[1]];
      void p
        .run('drawing.object.move', { objects: g.ids, by_mm: by })
        .catch(p.fail)
        .finally(() => {
          slide([], null);
          setSlid(null);
        });
      if (!p.selection.includes(g.ids[0])) p.onSelect(g.ids);
      return;
    }
    // While the pointer is captured the target is the table, so what is under it has to be looked up.
    const at = { target: document.elementFromPoint(e.clientX, e.clientY) };
    const o = objectAt(at, q);
    if (g.button === 2) return p.onMenu(o, e.clientX, e.clientY);
    if (g.button !== 0) return;
    if (tool) return p.readOnly ? undefined : after(tool, e.clientX, e.clientY, q);
    if (!o || o.kind === 'title_block') return p.onSelect([]);
    if (e.ctrlKey || e.metaKey) p.onSelect(p.selection.includes(o.id) ? p.selection.filter((x) => x !== o.id) : [...p.selection, o.id]);
    else p.onSelect([o.id]);
  };

  /* -------------------------------------------------------------- what lies over it */

  const Y = (y: number) => H - y;
  const rect = (o: { min: P2; max: P2 }, cls: string, key: string, by: P2 = [0, 0]) => <rect key={key} className={cls} x={o.min[0] + by[0]} y={Y(o.max[1] + by[1])} width={o.max[0] - o.min[0]} height={o.max[1] - o.min[1]} />;
  const stroke = (a: P2, b: P2, key: string | number, cls = 'sketch') => <line key={key} className={cls} x1={a[0]} y1={Y(a[1])} x2={b[0]} y2={Y(b[1])} />;
  const arrow = (tip: P2, to: P2, key: string | number) => {
    const n = Math.hypot(...to) || 1;
    const [x, y] = [to[0] / n, to[1] / n];
    const at = (s: number, t: number) => `${tip[0] - x * s - y * t},${Y(tip[1] - y * s + x * t)}`;
    return <polygon key={key} className="tip" points={`${at(0, 0)} ${at(3.5, 0.6)} ${at(3.5, -0.6)}`} />;
  };
  const moved = slid && shifts(slid.ids, slid.by);
  const boxed = d.objects.filter((o) => (VIEWS.has(o.kind) || TABLES.has(o.kind)) && p.selection.includes(o.id));
  const hovered = tool === 'projectedView' && !clicks.length && pointer ? viewAt(pointer) : !tool && over && (VIEWS.has(over.kind) || TABLES.has(over.kind)) ? over : null;
  const first = d.objects.find((o) => VIEWS.has(o.kind));
  const dimmed = ghost?.layout;
  const [c0, c1] = clicks;
  const cut = tool === 'sectionView' && c0 && pointer ? across(viewOf(c0.view)!, c0.p, c1?.p ?? (snap && 'point' in snap ? snap.point : pointer)) : null;
  const reach = tool === 'detailView' && c0 && pointer ? far(c0.p, c1?.p ?? pointer) : 0;

  return (
    <div
      ref={box}
      className={`ss-sheetview ${tool ? 'busy' : ''}`}
      onPointerDown={down}
      onPointerMove={moveTo}
      onPointerUp={up}
      onPointerCancel={() => ((drag.current = null), slide([], null), setSlid(null))}
      onPointerLeave={() => (setOver(null), setPointer(null))}
      onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => {
        const o = !tool && objectAt({ target: document.elementFromPoint(e.clientX, e.clientY) }, paperAt(e));
        if (o) p.onEdit(o);
      }}
    >
      <div ref={paper} className="paper" style={{ width: W, height: H }}>
        <div ref={page} className="page" />
        <div ref={hit} className={`hit ${!tool ? 'marks' : clicks.length && tool !== 'dimension' && tool !== 'centerLine' ? '' : `${LINE_TOOLS.has(tool) ? 'lines' : ''} ${DIMENSION_TOOLS.has(tool) ? 'dims' : ''}`}`} />
        <svg className="over" viewBox={`0 0 ${W} ${H}`}>
          {hovered && !p.selection.includes(hovered.id) ? rect(hovered, 'hover', 'hover') : null}
          {boxed.map((o) => rect(o, 'chosen', o.id, moved?.get(o.id)))}
          {d.objects.filter((o) => o.why && VIEWS.has(o.kind)).map((o) => rect(o, 'broken', `b${o.id}`))}
          {tool === 'insertView' && pointer
            ? rect({ min: [pointer[0] - (first ? (first.max[0] - first.min[0]) / 2 : 25), pointer[1] - (first ? (first.max[1] - first.min[1]) / 2 : 20)], max: [pointer[0] + (first ? (first.max[0] - first.min[0]) / 2 : 25), pointer[1] + (first ? (first.max[1] - first.min[1]) / 2 : 20)] }, 'ghost', 'new')
            : null}
          {ghost?.box ? rect(ghost.box, 'ghost', 'ghost') : null}
          {dimmed ? (
            <g>
              {[...(dimmed.extension_lines ?? []), ...(dimmed.dimension_lines ?? [])].map((l, i) => <polyline key={i} className="sketch" points={l.map(([x, y]) => `${x},${Y(y)}`).join(' ')} />)}
              {(dimmed.arrows ?? []).map((a, i) => arrow(a.tip, a.points, `a${i}`))}
              {(dimmed.text_boxes ?? []).slice(0, 1).map((b, i) => {
                const m = mid(b[0], b[2]);
                const turn = (-Math.atan2(b[1][1] - b[0][1], b[1][0] - b[0][0]) * 180) / Math.PI;
                return (
                  <text key={i} className="value" fontSize={far(b[1], b[2]) * 1.38} transform={`translate(${m[0]} ${Y(m[1])}) rotate(${turn})`} textAnchor="middle" dominantBaseline="central">
                    {ghost?.text}
                  </text>
                );
              })}
            </g>
          ) : null}
          {cut ? (
            <g>
              {stroke(...cut, 'cut', 'cutting')}
              {c1 && pointer
                ? cut.map((end, i) => {
                    const u: P2 = [(cut[1][0] - cut[0][0]) / far(...cut), (cut[1][1] - cut[0][1]) / far(...cut)];
                    const s = sideOf(...cut, pointer) === (d.projection === 'third') ? 1 : -1;
                    const to: P2 = [u[1] * s, -u[0] * s];
                    return (
                      <g key={i}>
                        {stroke(end, [end[0] + to[0] * 7, end[1] + to[1] * 7], 's')}
                        {arrow([end[0] + to[0] * 7, end[1] + to[1] * 7], to, 't')}
                      </g>
                    );
                  })
                : null}
            </g>
          ) : null}
          {reach ? <circle className="sketch" cx={c0.p[0]} cy={Y(c0.p[1])} r={reach} /> : null}
          {reach && c1 && pointer ? <circle className="ghost" cx={pointer[0]} cy={Y(pointer[1])} r={reach * 2} /> : null}
          {(tool === 'note' || tool === 'balloon') && c0 && pointer ? stroke(c0.p, pointer, 'leader') : null}
          {(tool === 'frame' || tool === 'datum') && c0 && pointer ? (
            <g>
              {stroke(c0.p, pointer, 'leader')}
              {rect(tool === 'frame' ? { min: [pointer[0], pointer[1] - 3.5], max: [pointer[0] + 34, pointer[1] + 3.5] } : { min: [pointer[0] - 3.5, pointer[1] - 3.5], max: [pointer[0] + 3.5, pointer[1] + 3.5] }, 'ghost', 'box')}
            </g>
          ) : null}
          {tool === 'finish' && c0 && pointer ? <path className="sketch" d="M-2.5 -4.33H2.5M-2.5 -4.33 0 0 5 -8.66H16" transform={`translate(${c0.p[0]} ${Y(c0.p[1])}) rotate(${-standing(c0, pointer)})`} /> : null}
          {tool === 'balloon' && c0 && pointer ? <circle className="ghost" cx={pointer[0]} cy={Y(pointer[1])} r={5} /> : null}
          {clicks.map((c, i) => (c.view && tool === 'projectedView' ? rect(viewOf(c.view)!, 'chosen', `c${i}`) : <circle key={`c${i}`} className="spot" cx={c.p[0]} cy={Y(c.p[1])} />))}
          {snap ? <circle className="spot open" cx={('corner' in snap ? snap.corner : snap.point)[0]} cy={Y(('corner' in snap ? snap.corner : snap.point)[1])} /> : null}
        </svg>
      </div>
      {tool ? <div className="ss-sheet-hint">{HINTS[tool][Math.min(clicks.length, HINTS[tool].length - 1)]}</div> : null}
      {d.refused ? <div className="ss-sheet-hint error">{d.refused}</div> : null}
    </div>
  );
};
