import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PreviewArrow, SelectionItem, SketchDetail, Vec2 } from '../types';
import type { CameraRig } from './rig';
import { toThree } from './rig';
import { patternNotes } from './pattern';
import type { PatternView, SketchTools } from './SketchTools';
import { numberOf } from '../features/sums';
import type { ShiftGrip } from './shift';
import { Icon, GLYPHS, glyphPath } from '../icons';
import { sharpCorners } from './modify';
import { dimTexts } from './spread';
import { bare, Basis, curvePoints, dimGraphics, dimShape, dimTextAt, fmt, hiddenPoints, isDrawn, isDriven, isPulled, linePair, middleAt, shownDims, sketchFrame, type DimShape } from './sketchGeom';
import { planeCorners, type PlaneDraw } from './scene';

type P = { x: number; y: number };
const pathOf = (pts: P[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('');

interface OverlayProps {
  rig: CameraRig;
  sketch: SketchTools;
  selection: SelectionItem[];
  hover: SelectionItem | null;
  planes: PlaneDraw[];
  /** Selected planes show corner handles outside dialogs. */
  handles: boolean;
  originVisible: boolean;
  arrow: PreviewArrow | null;
  showConstraints: boolean;
  showExpressions: boolean;
  /** Constraints listed in the constraint manager. */
  listedSigns?: string[];
  /** Ends the profile inspector found, and the one it stands on. */
  loose?: { ends: Array<{ at: Vec2; curve: string }>; at: number } | null;
  onFlip: () => void;
  onArrowDrag: (deltaMm: number, done: boolean) => void;
  onSelectDimension: (id: string) => void;
  onDimensionText: (id: string, at: Vec2) => void;
  /** A sketch whose dimensions are chosen for the configurations. */
  choice?: DimChoice | null;
}

export interface DimChoice {
  detail: SketchDetail;
  /** Ids of the dimensions in the table. */
  on: string[];
  onChoose: (id: string) => void;
}

/** Everything that keeps its size on screen: origin, point markers, dimensions, size boxes, the drag arrow. */
export const Overlay: React.FC<OverlayProps> = (props) => {
  const { rig, sketch, selection, hover, planes, handles, originVisible, arrow } = props;
  useSyncExternalStore(rig.subscribe, () => rig.version);
  useSyncExternalStore(sketch.subscribe, () => sketch.version);

  const at3 = (v: [number, number, number]) => rig.project(toThree(v));
  const origin = at3([0, 0, 0]);
  const dots: Array<{ p: P; cls: string }> = [];
  for (const s of [...selection.map((i) => ({ i, cls: 'sel' })), ...(hover ? [{ i: hover, cls: 'hot' }] : [])]) {
    if ((s.i.kind === 'vertex' || s.i.kind === 'sketchPoint') && s.i.point) dots.push({ p: at3(s.i.point), cls: s.cls });
    if (s.cls === 'hot' && s.i.kind === 'edge' && s.i.point && s.i.dir) dots.push({ p: at3(s.i.point), cls: 'mid' });
  }
  const originCls = selection.some((s) => s.kind === 'origin') ? 'sel' : hover?.kind === 'origin' ? 'hot' : '';

  return (
    <>
      <svg className="ss-overlay" width={rig.width} height={rig.height}>
        {originVisible ? (
          <g className={`ss-ov-origin ${originCls}`} transform={`translate(${origin.x} ${origin.y})`}>
            <circle r="4.2" />
            <circle r="1.6" className="dot" />
          </g>
        ) : null}
        {handles
          ? selection
              .filter((s) => s.kind === 'plane')
              .flatMap((s) => {
                const p = planes.find((x) => x.name === s.id);
                return p ? planeCorners(new Basis(p.frame), p.half) : [];
              })
              .map((v, i) => {
                const p = rig.project(v);
                return <circle key={i} className="ss-ov-handle" cx={p.x} cy={p.y} r="4" />;
              })
          : null}
        {dots.map(({ p, cls }, i) => (
          <circle key={i} className={`ss-ov-point ${cls}`} cx={p.x} cy={p.y} r={cls === 'mid' ? 3 : 5} />
        ))}
        {sketch.basis && sketch.detail ? <SketchLayer {...props} basis={sketch.basis} /> : null}
        {props.choice ? <ChoiceLayer rig={rig} {...props.choice} /> : null}
        {arrow ? <DragArrow rig={rig} arrow={arrow} onFlip={props.onFlip} onDrag={props.onArrowDrag} /> : null}
      </svg>
      {sketch.basis && sketch.detail ? <SizeBoxes sketch={sketch} basis={sketch.basis} rig={rig} /> : null}
    </>
  );
};

/** The dimensions of a finished sketch, to click on. */
const ChoiceLayer: React.FC<DimChoice & { rig: CameraRig }> = ({ rig, detail, on, onChoose }) => {
  const frame = sketchFrame(detail);
  if (!frame) return null;
  const basis = new Basis(frame);
  const px = 1 / rig.pose.ppm;
  const dims = shownDims(detail).filter((k) => k.param && !isDriven(k));
  return (
    <g>
      {(detail.curves || []).filter(isDrawn).map((c) => (
        <path key={String(c.id)} className="ss-ov-base" d={pathOf(curvePoints(c, px).map((p) => rig.project(basis.to3(p))))} />
      ))}
      {dims.map((k) => {
        const shape = dimShape(detail, k);
        return shape ? (
          <Dimension key={String(k.id)} shape={shape} text={dimTextAt(detail, k, shape, px)} label={expressionOf(k)} px={px} basis={basis} rig={rig} cls={on.includes(String(k.id)) ? 'choice on' : 'choice'} onDown={(e) => e.button === 0 && (e.stopPropagation(), onChoose(String(k.id)))} />
        ) : null;
      })}
    </g>
  );
};

const DragArrow: React.FC<{
  rig: CameraRig;
  arrow: PreviewArrow;
  onFlip: () => void;
  onDrag: (deltaMm: number, done: boolean) => void;
}> = ({ rig, arrow, onFlip, onDrag }) => {
  const o = toThree(arrow.origin);
  const d = toThree(arrow.dir).normalize();
  const a = rig.project(o);
  const b = rig.project(o.clone().addScaledVector(d, 1));
  const perMm = Math.hypot(b.x - a.x, b.y - a.y);
  const along = perMm / rig.pose.ppm;
  if (along < 0.05) return null;
  const u = { x: (b.x - a.x) / perMm, y: (b.y - a.y) / perMm };
  const angle = (Math.atan2(u.y, u.x) * 180) / Math.PI;
  const k = Math.max(0.35, along);

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const delta = (ev: PointerEvent) => ((ev.clientX - start.x) * u.x + (ev.clientY - start.y) * u.y) / perMm;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      onDrag(delta(ev), false);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) onDrag(delta(ev), true);
      else onFlip();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <g className="ss-ov-arrow" transform={`translate(${a.x} ${a.y}) rotate(${angle}) scale(${k} 1)`} onPointerDown={down}>
      <title>Drag to change, click to flip</title>
      <rect className="hit" x="0" y="-13" width="64" height="26" />
      <path className="edge" d="M0 0H29M29 -10L60 0L29 10Z" />
      <path className="shape" d="M0 0H29M29 -10L60 0L29 10Z" />
    </g>
  );
};

/* ---------------------------------------------------------------- sketch */

/** Onshape's names for what the engine calls the constraint, by its type. */
const KINDS: Record<string, string> = {
  point_on_curve: 'Coincident',
  collinear: 'Coincident',
  midpoint: 'Midpoint',
  smooth: 'Curvature',
};


export interface Sign {
  id: string;
  name: string;
  at: Vec2;
  /** Which way the box stands off, on screen. */
  off: Vec2;
  slot: number;
  parts: string[];
  /** Holds on to something outside the sketch. */
  outer: boolean;
}

/** The constraints with a box in the view, what each one ties together and where its box goes. */
export function signsOf(detail: SketchDetail, p2: (p: Vec2) => P): Sign[] {
  const slots = new Map<string, number>();
  return (detail.constraints || []).flatMap((k): Sign[] => {
    if (/Dimension$/.test(String(k.name))) return [];
    let name = KINDS[String(k.type)] ?? String(k.name);
    const all = <T,>(list: T[] | undefined, keys: string[]) => keys.flatMap((key) => (typeof k[key] === 'number' && list?.[k[key]] ? [list[k[key]]] : []));
    const curves = all(detail.curves, ['a', 'b', 'c', 'l', 'm']);
    const points = all(detail.points, ['p', 'q']);
    // The square line that holds a curve normal to another, and the one between two points with a middle.
    if (curves.some((c) => c.helper && !c.link)) {
      if (k.type === 'perpendicular') name = 'Normal';
      else if (k.type !== 'midpoint') return [];
    }
    if (!Object.keys(GLYPHS).some((g) => name.toLowerCase().startsWith(g.slice(0, 6)))) return [];
    const own = curves.filter((c) => !c.helper);
    const seen = points.filter((p) => !p.helper && !/^corner/.test(String(p.id)));
    const outer = k.type === 'pierce' || [...curves, ...points].some((x) => x.helper && x.link) || points.some((p) => String(p.id) === 'origin');
    const parts = [...own, ...seen].map((x) => String(x.id));
    if (!parts.length) return [];
    const point = seen.find((p) => p.at && String(p.id) !== 'origin') ?? seen.find((p) => p.at);
    let at: Vec2 | undefined = point?.at;
    let off: Vec2 = [-0.71, -0.71];
    if (!at) {
      const pts = curvePoints(own[0]);
      const line = linePair(own[0]);
      if (!pts.length) return [];
      at = line ? [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2] : pts[pts.length >> 1];
      const [a, b] = line ? [p2(line[0]), p2(line[1])] : [p2(pts[Math.max(0, (pts.length >> 1) - 1)]), p2(pts[Math.min(pts.length - 1, (pts.length >> 1) + 1)])];
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      off = [-(b.y - a.y) / l, (b.x - a.x) / l];
      if (off[1] < -1e-6 || (Math.abs(off[1]) < 1e-6 && off[0] < 0)) off = [-off[0], -off[1]];
    }
    const key = at.map((v) => v.toFixed(3)).join();
    const slot = slots.get(key) ?? 0;
    slots.set(key, slot + 1);
    return [{ id: String(k.id), name, at, off, slot, parts, outer }];
  });
}

/** The same mark, for lists. */
export const SignIcon: React.FC<{ name: string }> = ({ name }) => (
  <svg className="ss-sign" width={16} height={16} viewBox="-6 -6 12 12">
    <path d={glyphPath(name)} />
  </svg>
);

const Glyph: React.FC<{ name: string; x: number; y: number; cls?: string }> = ({ name, x, y, cls = '' }) => (
  <g className={`ss-ov-glyph ${cls}`} transform={`translate(${x} ${y})`}>
    <title>{name}</title>
    <rect x="-9" y="-9" width="18" height="18" rx="1" />
    <path d={glyphPath(name)} />
  </g>
);

const SketchLayer: React.FC<OverlayProps & { basis: Basis }> = ({
  rig,
  sketch,
  basis,
  selection,
  hover,
  showConstraints,
  showExpressions,
  listedSigns,
  loose,
  onSelectDimension,
  onDimensionText,
}) => {
  const detail = sketch.detail!;
  const px = sketch.px;
  const p2 = (p: Vec2) => rig.project(basis.to3(p));
  const picked = new Set(selection.filter((s) => s.sketch === detail.id || s.sketch === detail.sketch).map((s) => s.ref));
  // While a number is typed the pattern's original is not marked.
  const dimRefs = new Set(sketch.tally && !sketch.shift ? [] : sketch.picks.flatMap((p) => (p.corner ? [p.corner.pair.a, p.corner.pair.b] : [p.ref])));

  const dims = shownDims(detail);
  const texts = dimTexts(detail, px);
  const defined = new Map<string, boolean>();
  for (const c of detail.curves || []) for (const e of ['start', 'end', 'center']) if (c[e]) defined.set(String(c[e]), Boolean(c.fully_constrained));
  const real = new Set(
    (detail.curves || []).filter(isDrawn).flatMap((c) => [c.start, c.end, c.center, `${c.id}.start`, `${c.id}.end`, `${c.id}.center`])
  );

  // The ends of the axes that hold an ellipse are not shown either.
  const hidden = hiddenPoints(detail);

  const cut = (detail.points || []).flatMap((p) => (p.at && /^corner/.test(String(p.id)) ? [p.at] : []));
  const corners = [...cut, ...sharpCorners(detail).map((c) => c.at).filter((c) => !cut.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 1e-4))];
  const snap = sketch.snap;
  const drafts = sketch.draft();
  const target = sketch.tool === 'select' ? null : sketch.hoverRef;
  const preview = sketch.preview();
  const pattern = sketch.patternView();
  const shift = sketch.shiftView();
  const sides = sketch.sideHandle();
  // Points that sit on a curve without ending it are open circles.
  const riding = new Set((detail.constraints || []).filter((k) => k.type === 'midpoint' || k.type === 'point_on_curve').map((k) => String(detail.points?.[k.p as number]?.id)));
  const pulls = new Set((detail.curves || []).flatMap((c) => (isPulled(c) ? c.points || [] : []).map(String)));
  const plan = sketch.tool === 'dimension' && !sketch.box && !sketch.rested ? sketch.plan(sketch.picks, sketch.cursor) : null;
  const box = sketch.box;
  const signs = signsOf(detail, p2);
  const [pointed, setPointed] = useState<string | null>(null);
  /** Constraints of what the cursor is on, shown beside it for a moment. */
  const [near, setNear] = useState<{ ids: string[]; x: number; y: number } | null>(null);
  const over = sketch.tool === 'select' && hover?.sketch === (detail.id ?? detail.sketch) ? hover?.ref : undefined;
  useEffect(() => {
    if (!over) {
      if (pointed) return;
      const t = window.setTimeout(() => setNear(null), 500);
      return () => window.clearTimeout(t);
    }
    const ids = signs.filter((g) => g.parts.includes(over)).map((g) => g.id);
    setNear(ids.length ? { ids, ...sketch.at } : null);
  }, [over, pointed]);
  const tied = signs.find((g) => g.id === pointed)?.parts ?? [];
  const lit = [...new Set([...dimRefs, ...tied, sketch.extending?.ref, target, ...(snap?.on || []), ...((box?.mode === 'edit' && box.lit) || [])])].filter((r): r is string => Boolean(r));
  // With the size box open the picked geometry shows what the size belongs to.
  const measured = box?.mode === 'new' ? [...new Set(sketch.picks.map((p) => p.ref))] : [];
  /** Follows the pointer until it is let go; one step at a time while the server is busy. */
  const dragOver = (to: (at: Vec2, done: boolean, id: string) => unknown, clicked?: () => void) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const area = (e.target as Element).ownerDocument.querySelector('.ss-overlay')!;
    const start = { x: e.clientX, y: e.clientY };
    const id = `${Date.now()}`;
    let moved = false;
    let busy = false;
    const where = (ev: PointerEvent) => {
      const r = area.getBoundingClientRect();
      return basis.hit(rig.ray(ev.clientX - r.left, ev.clientY - r.top).ray);
    };
    const move = (ev: PointerEvent) => {
      moved ||= Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= 4;
      const at = moved && !busy && where(ev);
      if (!at) return;
      busy = true;
      void Promise.resolve(to(at, false, id)).finally(() => (busy = false));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const at = moved && where(ev);
      if (at) void to(at, true, id);
      else clicked?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const dragText = (id: string) =>
    dragOver((at, done) => {
      sketch.textDrag = { id, at };
      sketch.emit();
      if (done) onDimensionText(id, at);
    });
  // A label only takes the pointer when nothing else could be meant.
  const labels = sketch.tool === 'select' || (sketch.tool === 'dimension' && !sketch.picks.length && !target);

  return (
    <g>
      {(detail.points || []).map((p) => {
        if (!p.at || hidden.has(String(p.id)) || (p.link && !p.used && !real.has(String(p.id)))) return null;
        const s = p2(p.at);
        if (Math.hypot(...p.at) < 1e-9 && !picked.has(String(p.id))) return null;
        const own = !real.has(String(p.id));
        if (/^corner/.test(String(p.id))) return null;
        const cls = picked.has(String(p.id)) ? 'sel' : (p.fully_constrained ?? defined.get(String(p.id))) ? 'done' : '';
        if (pulls.has(String(p.id)) && !cls) return <circle key={String(p.id)} className="ss-ov-corner" cx={s.x} cy={s.y} r="3.4" />;
        if (own && !cls && riding.has(String(p.id))) return <circle key={String(p.id)} className="ss-ov-corner" cx={s.x} cy={s.y} r="3.2" />;
        return <circle key={String(p.id)} className={`ss-ov-node ${cls}`} cx={s.x} cy={s.y} r={own ? 3.6 : 3.3} />;
      })}

      {/* Control points pull a Bezier curve, handles bend the ends of a spline. */}
      {(detail.curves || []).map((c) => (isPulled(c) && c.points_at ? <path key={String(c.id)} className="ss-ov-web" d={pathOf(c.points_at.map(p2))} /> : null))}
      {(detail.curves || []).map((c) => {
        if (!isPulled(c) || !c.points_at || sketch.tool !== 'select') return null;
        const pts = curvePoints(c);
        const tip = pts[pts.length >> 1];
        const id = `deg:${c.id}`;
        return <Leader key={id} text={`Deg ${c.degree}`} tip={tip} at={sketch.textDrag?.id === id ? sketch.textDrag.at : detail.dimText?.[id] ?? [tip[0] - 75 * px, tip[1] + 46 * px]} px={px} p2={p2} onDown={dragText(id)} />;
      })}
      {(detail.curves || []).map((c) => {
        if (c.type !== 'conic' || c.link || c.helper) return null;
        const id = `rho:${c.id}`;
        const open = box?.mode === 'rho' && box.curve === c.id;
        return (
          <Leader
            key={id}
            text={open ? '' : `Rho ${fmt(c.rho ?? 0.5)}`}
            tip={middleAt(c)}
            at={sketch.textDrag?.id === id ? sketch.textDrag.at : sketch.rhoAt(c)}
            px={px}
            p2={p2}
            onDown={labels ? dragText(id) : undefined}
            onDouble={() => sketch.editRho(String(c.id))}
          />
        );
      })}
      {sketch.splineEnds().map((h) => {
        const [a, b] = [p2(h.from), p2(h.at)];
        return (
          <g key={h.curve + h.last}>
            {h.bent ? <path className="ss-ov-web" d={pathOf([a, b])} /> : null}
            <circle
              className={`ss-ov-corner ${sketch.tool === 'select' ? 'grab' : ''}`}
              cx={b.x}
              cy={b.y}
              r="3.4"
              onPointerDown={sketch.tool === 'select' ? dragOver((at, done, id) => sketch.moveHandle(h.curve, h.last, at, done, id)) : undefined}
            />
          </g>
        );
      })}

      {/* Where a corner was before it was cut. */}
      {corners.map((at, i) => (
        <circle key={i} className="ss-ov-corner" cx={p2(at).x} cy={p2(at).y} r="3.4" />
      ))}

      {measured.map((ref) => {
        const c = ref.endsWith('.center') ? sketch.curve(ref.slice(0, -7)) : undefined;
        return c ? <path key={ref} className="ss-ov-lit owner" d={pathOf(curvePoints(c, px).map(p2))} /> : null;
      })}
      {lit.map((ref) => {
        const cls = (dimRefs.has(ref) && !measured.includes(ref)) || ref === sketch.extending?.ref ? 'sel' : 'hot';
        const c = sketch.curve(ref);
        if (c) return <path key={ref + cls} className={`ss-ov-lit ${cls} ${['offset', 'slot', 'patternLinear', 'patternCircular', 'transform'].includes(sketch.tool) && cls === 'sel' ? 'thick' : ''}`} d={pathOf(curvePoints(c, px).map(p2))} />;
        const at = sketch.pointAt(ref);
        if (!at) return null;
        const s = p2(at);
        return <circle key={ref + cls} className={`ss-ov-point pick ${cls}`} cx={s.x} cy={s.y} r="6" />;
      })}

      {sketch.tool === 'split' && sketch.picks[0]?.at ? <circle className="ss-ov-point pick" cx={p2(sketch.picks[0].at).x} cy={p2(sketch.picks[0].at).y} r="6" /> : null}
      {sketch.hoverAt ? <circle className="ss-ov-point pick hot" cx={p2(sketch.hoverAt).x} cy={p2(sketch.hoverAt).y} r="6" /> : null}

      {dims.map((k) => {
        const id = String(k.id);
        const shape = dimShape(detail, k);
        if (!shape || (box?.mode === 'edit' && box.id === id)) return null;
        const text = sketch.textDrag?.id === id ? sketch.textDrag.at : texts.get(id) ?? dimTextAt(detail, k, shape, px);
        return (
          <Dimension
            key={id}
            shape={shape}
            text={text}
            label={showExpressions ? expressionOf(k) : undefined}
            driven={isDriven(k)}
            px={px}
            basis={basis}
            rig={rig}
            cls={`${isDriven(k) ? 'driven' : ''} ${picked.has(id) ? 'sel' : hover?.ref === id ? 'hot' : ''}`}
            onMove={(e) => {
              const r = (e.target as Element).ownerDocument.querySelector('.ss-overlay')!.getBoundingClientRect();
              if (sketch.tool === 'dimension') sketch.move(e.clientX - r.left, e.clientY - r.top);
            }}
            onDown={!labels ? undefined : (e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              const area = (e.target as Element).ownerDocument.querySelector('.ss-overlay')!.getBoundingClientRect();
              if (sketch.tool === 'dimension' && sketch.entityAt(e.clientX - area.left, e.clientY - area.top)) {
                sketch.click(e.clientX - area.left, e.clientY - area.top);
                return;
              }
              const start = { x: e.clientX, y: e.clientY };
              const from = text;
              let at: Vec2 | null = null;
              const move = (ev: PointerEvent) => {
                if (!at && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
                const r = (e.target as Element).ownerDocument.querySelector('.ss-overlay')!.getBoundingClientRect();
                const a = basis.hit(rig.ray(start.x - r.left, start.y - r.top).ray);
                const b = basis.hit(rig.ray(ev.clientX - r.left, ev.clientY - r.top).ray);
                if (!a || !b) return;
                at = [from[0] + b[0] - a[0], from[1] + b[1] - a[1]];
                sketch.textDrag = { id, at };
                sketch.emit();
              };
              const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                if (at) onDimensionText(id, at);
                else onSelectDimension(id);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
            onDouble={() => sketch.editDimension(k, text)}
          />
        );
      })}

      {(showConstraints ? signs : near ? signs.filter((g) => near.ids.includes(g.id)) : []).map((g, i) => {
        const s = p2(g.at);
        // Side by side along the thing they belong to.
        const run: Vec2 = Math.abs(g.off[0]) > 0.9 ? [0, 1] : [1, 0];
        const [x, y] = showConstraints ? [s.x + g.off[0] * 23 + run[0] * g.slot * 21, s.y + g.off[1] * 23 + run[1] * g.slot * 21] : [near!.x - 39 - i * 21, near!.y - 14];
        const cls = `${picked.has(g.id) || listedSigns?.includes(g.id) ? 'sel' : pointed === g.id ? 'hot' : ''} ${g.outer ? 'outer' : ''} ${showConstraints ? '' : 'brief'}`;
        return (
          <g
            key={g.id}
            className={sketch.tool === 'select' ? 'ss-ov-sign' : undefined}
            onPointerEnter={() => setPointed(g.id)}
            onPointerLeave={() => setPointed(null)}
            onPointerDown={(e) => {
              if (e.button !== 0 || sketch.tool !== 'select') return;
              e.stopPropagation();
              onSelectDimension(g.id);
            }}
          >
            {showConstraints ? <line className="ss-ov-stalk" x1={s.x} y1={s.y} x2={x} y2={y} /> : null}
            <Glyph name={g.name} x={x} y={y} cls={cls} />
          </g>
        );
      })}

      {loose?.ends.map(({ at, curve }, i) => {
        const c = sketch.curve(curve);
        const s = p2(at);
        return (
          <g key={`loose${i}`} className={`ss-ov-loose ${i === loose.at ? 'on' : ''}`}>
            {c ? <path d={pathOf(curvePoints(c, px).map(p2))} /> : null}
            <circle cx={s.x} cy={s.y} r={i === loose.at ? 8 : 5} />
          </g>
        );
      })}

      {patternNotes(detail, px).map(({ pattern, labels, axes }) => (
        <g key={pattern.id}>
          {axes.map((c, i) => (
            <path key={i} className="ss-ov-axis" d={pathOf(curvePoints(c, px).map(p2))} />
          ))}
          {labels.map((l) =>
            sketch.tally?.id === l.id ? null : (
              <Leader
                key={l.id}
                text={`${l.count}x`}
                tip={l.tip}
                at={sketch.textDrag?.id === l.id ? sketch.textDrag.at : l.at}
                px={px}
                p2={p2}
                onDown={labels.length && sketch.tool === 'select' ? dragText(l.id) : undefined}
                onDouble={() => sketch.askCount(pattern.id, pattern.kind === 'circular', l)}
              />
            )
          )}
        </g>
      ))}
      {pattern ? <PatternLayer view={pattern} sketch={sketch} px={px} basis={basis} rig={rig} p2={p2} grab={(grip) => dragOver((at, done) => sketch.dragPattern(grip, at, done))} /> : null}

      {shift ? <ShiftLayer px={px} view={shift} sketch={sketch} p2={p2} grab={(grip) => (e) => {
        const r = (e.target as Element).ownerDocument.querySelector('.ss-overlay')!.getBoundingClientRect();
        const from = basis.hit(rig.ray(e.clientX - r.left, e.clientY - r.top).ray);
        if (e.button !== 0 || !from) return;
        sketch.grabShift(grip, from);
        dragOver((at, done) => sketch.dragShift(grip, at, done), () => sketch.letGo(e.clientX - r.left, e.clientY - r.top))(e);
      }} /> : null}

      {preview?.curves.map((c, i) => {
        const pts = curvePoints(c, px).map(p2);
        return (
          <g key={i}>
            <path className="ss-ov-draft" d={pathOf(pts)} />
            {['offset', 'slot'].includes(sketch.tool) && c.type !== 'circle' ? [pts[0], pts[pts.length - 1]].map((p, k) => <circle key={k} className="ss-ov-draft-end" cx={p.x} cy={p.y} r="2.8" />) : null}
          </g>
        );
      })}
      {sketch.tally?.id === 'width' ? null : preview?.dims.map((d, i) => (
        <Dimension key={i} shape={d.shape} text={d.text} px={px} basis={basis} rig={rig} cls="live" {...(sketch.tool === 'slot' ? { onDown: (e: React.PointerEvent) => e.button === 0 && e.stopPropagation(), onDouble: () => sketch.askWidth(d.text) } : {})} />
      ))}
      {preview?.label ? <CornerLabel {...preview.label} px={px} p2={p2} /> : null}
      {preview?.arrow ? (
        <DragArrow
          rig={rig}
          arrow={{ origin: fromThree(basis.to3(preview.arrow.at)), dir: fromThree(basis.to3(preview.arrow.dir).sub(basis.to3([0, 0]))) }}
          onFlip={() => sketch.flip()}
          onDrag={(d, done) => sketch.dragSize(d, done)}
        />
      ) : null}
      {sketch.trail.length > 1 ? <path className="ss-ov-draft" d={pathOf(sketch.trail.map(p2))} /> : null}

      {sketch.laid.flat().map((c, i) => (
        <path key={`laid${i}`} className={`ss-ov-laid ${c.construction ? 'dash' : ''}`} d={pathOf(curvePoints(c, px).map(p2))} />
      ))}
      {drafts.map((c, i) => {
        const pts = curvePoints(c, px).map(p2);
        const dash = c.construction || (sketch.construction && !['image', 'text'].includes(sketch.tool));
        return (
          <g key={i}>
            <path className={`ss-ov-draft ${dash ? 'dash' : ''}`} d={pathOf(pts)} />
            {['circle', 'ellipse', 'spline', 'path'].includes(String(c.type)) && !(sketch.tool === 'arcElliptical' && c.type === 'path') || c.construction ? null : [pts[0], pts[pts.length - 1]].map((p, k) => (p ? <circle key={k} className="ss-ov-draft-end" cx={p.x} cy={p.y} r="2.8" /> : null))}
          </g>
        );
      })}
      {sketch.draftPoints().map((v, i) => (
        <circle key={i} className="ss-ov-draft-end" cx={p2(v).x} cy={p2(v).y} r="2.8" />
      ))}
      {sides ? <SideCount {...sides} p2={p2} /> : null}
      {[...sketch.draftDims(), ...sketch.pendingDims().slice(1)].map((d, i) => (
        <Dimension key={i} shape={d.shape} text={d.text} px={px} basis={basis} rig={rig} cls="draft" valueOnly />
      ))}
      {plan && sketch.cursor ? <Dimension shape={plan.shape} text={sketch.cursor} px={px} basis={basis} rig={rig} cls="live" /> : null}
      {box?.mode === 'new' ? <Dimension shape={box.plan.shape} text={box.at} px={px} basis={basis} rig={rig} cls="live" bare /> : null}

      {snap ? <SnapMark snap={snap} p2={p2} line={sketch.tool === 'line'} /> : null}
    </g>
  );
};

/** The copies to come, with what changes them: squares and arrows to drag, numbers to double-click. */
const PatternLayer: React.FC<{
  view: PatternView;
  sketch: SketchTools;
  px: number;
  basis: Basis;
  rig: CameraRig;
  p2: (p: Vec2) => P;
  grab: (grip: string) => (e: React.PointerEvent) => void;
}> = ({ view, sketch, px, basis, rig, p2, grab }) => {
  const { fan } = view;
  const round = (r: number, from: number, to: number) => {
    const n = Math.max(2, Math.ceil(Math.abs(to - from) * 24));
    return pathOf(Array.from({ length: n + 1 }, (_, i) => p2(polar(fan!.c, r, fan!.a0 - from - ((to - from) * i) / n))));
  };
  const hold = (e: React.PointerEvent) => e.stopPropagation();
  const size = fan ? { r: fan.r + 72 * px, gap: 26 / ((fan.r + 72 * px) / px) } : null;
  return (
    <g>
      {fan ? (
        <>
          <path
            className={`ss-ov-fan ${sketch.held === 'sweep' ? 'on' : ''}`}
            d={round(fan.r + 36 * px, 0, fan.sweep) + [0, fan.sweep].map((a) => pathOf([p2(fan.c), p2(polar(fan.c, fan.r + 56 * px, fan.a0 - a))])).join('')}
          />
          {fan.measured && size ? (
            <g className="ss-ov-dim live">
              <path className="line" d={round(size.r, 0, Math.max(0, fan.sweep / 2 - size.gap)) + round(size.r, Math.min(fan.sweep, fan.sweep / 2 + size.gap), fan.sweep)} />
              {[0, fan.sweep].map((a, i) => {
                const tip = polar(fan.c, size.r, fan.a0 - a);
                const w = (i ? 1 : -1) * (15 / (size.r / px));
                const [b, c] = [-3.8, 3.8].map((o) => polar(fan.c, size.r + o * px, fan.a0 - a + w));
                return <path key={i} className="head" d={`${pathOf([tip, b, c].map(p2))}Z`} />;
              })}
              <text x={p2(polar(fan.c, size.r, fan.a0 - fan.sweep / 2)).x} y={p2(polar(fan.c, size.r, fan.a0 - fan.sweep / 2)).y} textAnchor="middle" dominantBaseline="central">
                {fmt((fan.sweep * 180) / Math.PI)}°
              </text>
            </g>
          ) : null}
        </>
      ) : null}
      {view.axes.map((c, i) => (
        <path key={i} className="ss-ov-draft long" d={pathOf(curvePoints(c, px).map(p2))} />
      ))}
      {view.copies.map((c, i) => (
        <path key={i} className="ss-ov-draft" d={pathOf(curvePoints(c, px).map(p2))} />
      ))}
      {view.dims.map((d) =>
        sketch.tally?.id === `step${d.way}` ? null : (
          <Dimension key={d.way} shape={d.shape} text={d.text} px={px} basis={basis} rig={rig} cls="live" onDown={hold} onDouble={() => sketch.askPattern('step', d.way, d.text)} />
        )
      )}
      {view.labels.map((l) =>
        sketch.tally?.id === `count${l.way}` ? null : (
          <Leader key={l.id} text={`${l.count}x`} tip={l.tip} at={l.at} px={px} p2={p2} onDown={hold} onDouble={() => sketch.askPattern('count', l.way, l.at)} />
        )
      )}
      {view.arrows.map((a) => {
        const [o, t] = [p2(a.at), p2([a.at[0] + a.dir[0], a.at[1] + a.dir[1]])];
        const angle = (Math.atan2(t.y - o.y, t.x - o.x) * 180) / Math.PI;
        const d = a.grip === 'sweep' ? 'M0 0H20M20 -9L49 1L20 9Z' : 'M8 0H39M39 -10L69 0L39 10Z';
        return (
          <g key={a.grip} className={`ss-ov-arrow ${sketch.held === a.grip ? 'on' : ''}`} transform={`translate(${o.x} ${o.y}) rotate(${angle})`} onPointerDown={grab(a.grip)}>
            <rect className="hit" x="10" y="-13" width="62" height="26" />
            <path className="edge" d={d} />
            <path className="shape" d={d} />
          </g>
        );
      })}
      {view.squares.map((s) => {
        const o = p2(s.at);
        return (
          <g key={s.grip ?? '-'} className={`ss-ov-square ${s.grip ? 'grab' : ''} ${s.grip && sketch.held === s.grip ? 'on' : ''}`} transform={`translate(${o.x} ${o.y})`} onPointerDown={s.grip ? grab(s.grip) : undefined}>
            <rect className="edge" x="-7" y="-7" width="14" height="14" />
            <rect className="shape" x="-7" y="-7" width="14" height="14" />
          </g>
        );
      })}
    </g>
  );
};
/** The handles of the Transform tool: two arrows, turning, moving freely and scaling. */
const ShiftLayer: React.FC<{ px: number; view: NonNullable<ReturnType<SketchTools['shiftView']>>; sketch: SketchTools; p2: (p: Vec2) => P; grab: (grip: ShiftGrip) => (e: React.PointerEvent) => void }> = ({ px, view, sketch, p2, grab }) => {
  const o = p2(view.at);
  const x = p2([view.at[0] + Math.cos(view.angle), view.at[1] + Math.sin(view.angle)]);
  const angle = (Math.atan2(x.y - o.y, x.x - o.x) * 180) / Math.PI;
  const arrow = 'M0 0H70M70 -9L99 0L70 9Z';
  const shapes: Record<ShiftGrip, { d: string; turn?: number; hit: [number, number, number, number] }> = {
    x: { d: arrow, hit: [12, -10, 84, 20] },
    y: { d: arrow, turn: -90, hit: [12, -10, 84, 20] },
    turn: { d: 'M106 -24A108 108 0 0 1 106 24M101 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', hit: [99, -26, 20, 52] },
    free: { d: 'M26 -40H40V-26H26Z', hit: [23, -43, 20, 20] },
    scale: { d: 'M58 -57H74V-73Z', hit: [55, -75, 22, 21] },
  };
  return (
    <g>
      {view.curves.map((c, i) => (
        <path key={i} className="ss-ov-draft" d={pathOf(curvePoints(c, px).map(p2))} />
      ))}
      <g transform={`translate(${o.x} ${o.y}) rotate(${angle})`}>
        {(Object.keys(shapes) as ShiftGrip[]).map((grip) => {
          const s = shapes[grip];
          const [hx, hy, w, h] = s.hit;
          return (
            <g key={grip} className={`ss-ov-arrow ${sketch.held === grip ? 'on' : sketch.held ? 'dim' : ''}`} transform={s.turn ? `rotate(${s.turn})` : undefined} onPointerDown={grab(grip)}>
              <rect className="hit" x={hx} y={hy} width={w} height={h} />
              <path className="edge" d={s.d} />
              <path className="shape" d={s.d} />
            </g>
          );
        })}
      </g>
    </g>
  );
};
const polar = (c: Vec2, r: number, a: number): Vec2 => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];

/** Number of sides between two arrowheads: moving out or in changes it. */
const SideCount: React.FC<{ at: Vec2; dir: Vec2; count: number; p2: (p: Vec2) => P }> = ({ at, dir, count, p2 }) => {
  const a = p2(at);
  const b = p2([at[0] + dir[0], at[1] + dir[1]]);
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const w = String(count).length * 9;
  const flip = Math.abs(angle) > 90;
  return (
    <g className="ss-ov-dim live" transform={`translate(${a.x} ${a.y}) rotate(${angle})`}>
      <path className="head" d={`M3 0L15 -5V5ZM${w + 36} 0L${w + 24} -5V5Z`} />
      <text x={(w + 39) / 2} y="0" textAnchor="middle" dominantBaseline="central" transform={flip ? `rotate(180 ${(w + 39) / 2} 0)` : undefined}>
        {count}
      </text>
    </g>
  );
};

const fromThree = (v: { x: number; y: number; z: number }): [number, number, number] => [v.x, -v.z, v.y];

/** The size of a corner that is about to be cut. */
const CornerLabel: React.FC<{ text: string; at: Vec2; tip: Vec2; dir: Vec2; px: number; p2: (p: Vec2) => P }> = ({ text, at, tip, dir, px, p2 }) => {
  const s = p2(at);
  const back: Vec2 = [tip[0] - dir[0] * 15 * px, tip[1] - dir[1] * 15 * px];
  const n: Vec2 = [-dir[1] * 3.8 * px, dir[0] * 3.8 * px];
  return (
    <g className="ss-ov-dim live">
      <path className="head" d={`${pathOf([tip, [back[0] + n[0], back[1] + n[1]], [back[0] - n[0], back[1] - n[1]]].map((p) => p2(p as Vec2)))}Z`} />
      <text x={s.x} y={s.y} textAnchor="middle" dominantBaseline="central">
        {text}
      </text>
    </g>
  );
};

/** A note with a line and an arrowhead to what it is about. */
const Leader: React.FC<{ text: string; at: Vec2; tip: Vec2; px: number; p2: (p: Vec2) => P; onDown?: (e: React.PointerEvent) => void; onDouble?: () => void }> = ({ text, at, tip, px, p2, onDown, onDouble }) => {
  const d: Vec2 = [tip[0] - at[0], tip[1] - at[1]];
  const l = Math.hypot(...d) || 1;
  const u: Vec2 = [d[0] / l, d[1] / l];
  const w = text.length * 9 + 8;
  // The line starts where it leaves the text's box.
  const out = Math.min(w / 2 / Math.max(1e-6, Math.abs(u[0])), 12 / Math.max(1e-6, Math.abs(u[1]))) * px;
  const back: Vec2 = [tip[0] - u[0] * 15 * px, tip[1] - u[1] * 15 * px];
  const n: Vec2 = [-u[1] * 3.8 * px, u[0] * 3.8 * px];
  const s = p2(at);
  return (
    <g className="ss-ov-dim">
      {l > out ? <path className="line" d={pathOf([p2([at[0] + u[0] * out, at[1] + u[1] * out]), p2(tip)])} /> : null}
      <path className="head" d={`${pathOf([tip, [back[0] + n[0], back[1] + n[1]], [back[0] - n[0], back[1] - n[1]]].map((p) => p2(p as Vec2)))}Z`} />
      <g className={onDown ? 'grab' : ''} transform={`translate(${s.x} ${s.y})`} onPointerDown={onDown} onDoubleClick={onDouble}>
        <rect x={-w / 2} y="-9" width={w} height="18" className="pad" />
        <text textAnchor="middle" dominantBaseline="central">
          {text}
        </text>
      </g>
    </g>
  );
};

const SnapMark: React.FC<{ snap: NonNullable<SketchTools['snap']>; p2: (p: Vec2) => P; line: boolean }> = ({ snap, p2, line }) => {
  const s = p2(snap.at);
  const names: string[] = [];
  if (snap.kind === 'mid') names.push('midpoint');
  else if (snap.kind !== 'free') names.push(...(snap.kind === 'cross' ? ['coincident', 'coincident'] : ['coincident']));
  if (line && snap.h) names.push('horizontal');
  if (line && snap.v) names.push('vertical');
  if (snap.kind === 'free' || snap.kind === 'curve') {
    if (snap.alignX && !names.includes('vertical')) names.push('vertical');
    if (snap.alignY && !names.includes('horizontal')) names.push('horizontal');
  }
  return (
    <g pointerEvents="none">
      {snap.guides.map(([a, b], i) => {
        const [p, q] = [p2(a), p2(b)];
        return (
          <g key={i}>
            <line className="ss-ov-guide" x1={p.x} y1={p.y} x2={q.x} y2={q.y} />
            <circle className="ss-ov-snap-dot" cx={p.x} cy={p.y} r="6.6" />
          </g>
        );
      })}
      {snap.kind === 'point' || snap.kind === 'mid' ? (
        <>
          {snap.point ? <circle className="ss-ov-snap-dot" cx={s.x} cy={s.y} r="6.6" /> : null}
          <rect className="ss-ov-snap" x={s.x - 8} y={s.y - 8} width="16" height="16" rx="1.5" />
        </>
      ) : null}
      {names.map((n, i) => (
        <Glyph key={n + i} name={n} x={s.x + 29 + i * 24} y={s.y + 30} cls="near" />
      ))}
    </g>
  );
};

/** What a dimension was typed as, when that is more than a number. */
function expressionOf(k: Record<string, any>): string | undefined {
  const typed = String(k.expression ?? '');
  const text = typed.match(/^\((.+)\) ?\/ ?2$/)?.[1] ?? typed;
  return /[a-z_#]\w*|[-+*/(]/i.test(text.replace(/\b(mm|cm|m|in|ft|deg|rad)\b/g, '').replace(/^-/, '')) ? text : undefined;
}

const Dimension: React.FC<{
  shape: DimShape;
  text: Vec2;
  px: number;
  basis: Basis;
  rig: CameraRig;
  cls?: string;
  /** The value sits in an input box instead of being drawn. */
  bare?: boolean;
  /** Just the number, while the size is still open. */
  valueOnly?: boolean;
  /** Written instead of the size. */
  label?: string;
  /** Only measures. */
  driven?: boolean;
  onDown?: (e: React.PointerEvent) => void;
  onMove?: (e: React.PointerEvent) => void;
  onDouble?: () => void;
}> = ({ shape, text, px, basis, rig, cls = '', bare, valueOnly, label, driven, onDown, onMove, onDouble }) => {
  const g = dimGraphics(shape, text, px, label, driven);
  const p2 = (p: Vec2) => rig.project(basis.to3(p));
  const arrows = g.arrows.map(({ at, dir }) => {
    const back: Vec2 = [at[0] - dir[0] * 15 * px, at[1] - dir[1] * 15 * px];
    const n: Vec2 = [-dir[1] * 3.8 * px, dir[0] * 3.8 * px];
    return pathOf([at, [back[0] + n[0], back[1] + n[1]], [back[0] - n[0], back[1] - n[1]]].map((p) => p2(p as Vec2))) + 'Z';
  });
  const arcs = g.arcs.map((a) => {
    const n = 32;
    return pathOf(
      Array.from({ length: n + 1 }, (_, i) => {
        const t = a.a0 + ((a.a1 - a.a0) * i) / n;
        return p2([a.c[0] + Math.cos(t) * a.r, a.c[1] + Math.sin(t) * a.r]);
      })
    );
  });
  const o = p2(g.text);
  const ex = p2([g.text[0] + 10 * px, g.text[1]]);
  const ey = p2([g.text[0], g.text[1] + 10 * px]);
  // Text lies in the sketch plane, but never reads backwards.
  const s = ex.x < o.x ? -1 : 1;
  const m = [((ex.x - o.x) / 10) * s, ((ex.y - o.y) / 10) * s, -(ey.x - o.x) / 10, -(ey.y - o.y) / 10].map((v) => v.toFixed(4));
  const w = g.label.length * 9.4 + 8;
  return (
    <g className={`ss-ov-dim ${cls}`}>
      {valueOnly ? null : (
        <>
          <path className="line" d={[...g.lines.map((l) => pathOf(l.map(p2))), ...arcs].join('')} />
          <path className="head" d={arrows.join('')} />
        </>
      )}
      {bare ? null : (
        <g transform={`matrix(${m.join(' ')} ${o.x} ${o.y})`} onPointerDown={onDown} onPointerMove={onDown && onMove} onDoubleClick={onDouble} className={onDown ? 'grab' : ''}>
          <rect x={-w / 2} y="-9" width={w} height="18" className="pad" />
          <text textAnchor="middle" dominantBaseline="central">
            {g.label}
          </text>
        </g>
      )}
    </g>
  );
};

/* ---------------------------------------------------------------- size boxes */

const SizeBoxes: React.FC<{ sketch: SketchTools; basis: Basis; rig: CameraRig }> = ({ sketch, basis, rig }) => {
  const first = sketch.pendingDims()[0];
  if (first && !sketch.box) {
    const s = rig.project(basis.to3(first.text));
    const value = ({ diameter: 'Ø', radius: 'R' } as Record<string, string>)[first.shape.kind] ?? '';
    return sketch.typed == null ? (
      <div className="ss-size-hint" style={{ left: s.x, top: s.y }}>
        {value + bare(first.shape.value)}
      </div>
    ) : (
      <SizeInput
        key={`p-${first.curve}`}
        className="ss-size-input"
        x={s.x}
        y={s.y}
        value={sketch.typed}
        onChange={(v) => {
          sketch.typed = v;
          sketch.emit();
        }}
        onEnter={() => sketch.applyPending()}
        onEscape={() => {
          sketch.typed = null;
          sketch.pending = [];
          sketch.emit();
        }}
      />
    );
  }
  if (sketch.tally) {
    const t = sketch.tally;
    const s = rig.project(basis.to3(t.at));
    return <TallyInput key={t.id} x={s.x} y={s.y} value={t.value} onEnd={(text) => sketch.endTally(text)} />;
  }
  const box = sketch.box;
  if (!box || box.mode === 'pending') return null;
  const s = rig.project(basis.to3(box.at));
  return <DimPopup key={box.mode + (box.mode === 'edit' ? box.id : '')} x={s.x} y={s.y} value={box.value} sketch={sketch} />;
};

const SizeInput: React.FC<{
  className: string;
  x: number;
  y: number;
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  onEscape: () => void;
}> = ({ className, x, y, value, onChange, onEnter, onEscape }) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <input
      ref={ref}
      className={className}
      style={{ left: x, top: y }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') onEnter();
        if (e.key === 'Escape') onEscape();
      }}
    />
  );
};

/** The value on the right, and what it works out to beside the box. */
const TallyInput: React.FC<{ x: number; y: number; value: string; onEnd: (text?: string) => void }> = ({ x, y, value, onEnd }) => {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  // The number follows a handle that is being dragged.
  useEffect(() => {
    if (value === text) return;
    setText(value);
    requestAnimationFrame(() => ref.current?.select());
  }, [value]);
  const worth = /[\p{L}°]/u.test(text) ? null : numberOf(text);
  return (
    <div className="ss-tally" style={{ left: x, top: y }}>
      <input
        ref={ref}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') onEnd(text);
          if (e.key === 'Escape') onEnd();
        }}
      />
      {worth == null ? null : <span>{fmt(worth)}</span>}
    </div>
  );
};

const DimPopup: React.FC<{ x: number; y: number; value: string; sketch: SketchTools }> = ({ x, y, value, sketch }) => {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const [moved, setMoved] = useState({ x: 0, y: 0 });
  useEffect(() => ref.current?.select(), []);
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const from = { x: e.clientX - moved.x, y: e.clientY - moved.y };
    const move = (ev: PointerEvent) => setMoved({ x: ev.clientX - from.x, y: ev.clientY - from.y });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div className="ss-dim-popup" style={{ left: x + moved.x, top: y + moved.y }}>
      <span className="grip" onPointerDown={drag}>
        <i />
        <i />
        <i />
      </span>
      <input
        ref={ref}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') sketch.acceptBox(text);
          if (e.key === 'Escape') sketch.closeBox();
        }}
      />
      <button type="button" className="ok" title="Accept" onClick={() => sketch.acceptBox(text)}>
        <Icon name="check" size={15} />
      </button>
      <button type="button" className="no" title="Cancel" onClick={() => sketch.closeBox()}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
};
