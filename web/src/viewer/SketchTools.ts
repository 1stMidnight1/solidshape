import type { Frame, SelectionItem, SketchCurve, SketchDetail, SketchTool, Vec2 } from '../types';
import { toThree, type CameraRig } from './rig';
import {
  Basis,
  sketchFrame,
  add2,
  arcSweep,
  closestOnCurve,
  curvePoints,
  dimShape,
  dimTextAt,
  dist2,
  dot2,
  bare,
  fmt,
  len,
  LENGTH,
  hiddenPoints,
  isImprint,
  isRound,
  middleAt,
  lineAngle,
  linePair,
  norm2,
  pointLine,
  roundGap,
  spacingText,
  sub2,
  type DimShape,
  isDriven,
} from './sketchGeom';
import { lengthIn, numberOf, plain } from '../features/sums';
import { autoConstrain, type AutoOptions } from './autoConstrain';
import { laidOffsets, stiffCaps, type Laid } from './renew';
import { clearPlace, dimTexts } from './spread';
import {
  chainOf,
  chainsOf,
  type Run,
  beyond,
  cornerAt,
  cornerOf,
  cornerCut,
  startSize,
  editable,
  crossingOf,
  sharpCorners,
  extension,
  freeEnd,
  legText,
  middleOf,
  offsetPreview,
  outerSide,
  outward,
  slotCaps,
  smooth,
  tangentArc,
  type Corner,
  type FreeEnd,
} from './modify';
import { copies, countLabels, middleOfAll, newPattern, sweepOf, turned, type CountLabel, type PatternDraft } from './pattern';
import { MAX_DEGREE, elevated, naturalHandles } from './spline';
import { GRIPS, STILL, applied, axesOf, dragged, shifted, type Shift, type ShiftGrip } from './shift';
import { boxed } from './box';
import { planConstraint, type Held, type Shape, type Step } from './constrain';

/** Tools that change what is already drawn, instead of drawing. */
const MODIFY: SketchTool[] = ['trim', 'extend', 'split', 'sketchFillet', 'sketchChamfer', 'offset', 'slot', 'mirror', 'patternLinear', 'patternCircular', 'splinePoint', 'transform'];
export const modifies = (t: SketchTool) => MODIFY.includes(t);
/** Tools that place points. */
export const draws = (t: SketchTool) => !['select', 'constraint', 'dimension'].includes(t) && !modifies(t) && !brings(t);
/** A box dragged over the view, from where it was started. Drawn to the left it also takes what it only touches. */
export type Box = { x0: number; y0: number; x1: number; y1: number };
/** Tools that take something of the model into the sketch. */
export const brings = (t: SketchTool) => t === 'use' || t === 'intersect' || t === 'meshSection';
const patterns = (t: SketchTool) => t === 'patternLinear' || t === 'patternCircular';
const threads = (t: SketchTool) => t === 'spline' || t === 'bezier';
const startsAt = () => (LENGTH.name === 'in' ? 0.25 * 25.4 : 5);
const slotWidth = () => (LENGTH.name === 'in' ? 0.75 * 25.4 : 20);
const START_SIDES = 6;

export interface SketchHost {
  /** Steps with the same `gesture` are undone together. */
  run(command: string, params: Record<string, unknown>, gesture?: string): Promise<{ result: Record<string, any>; detail: SketchDetail | null }>;
  error(message: string): void;
  /** Tells what the tool waits for; null takes it away. */
  hint(message: string | null): void;
  setTool(tool: SketchTool): void;
  /** Whether later features may be built on this sketch. */
  used(): boolean;
  /** Where a plane of the Part Studio lies. */
  frame(plane: string): Frame | null;
  /** Makes curves of the outline of the sketch's face part of the drawing. */
  adopt(sketch: number, ids: string[]): Promise<void>;
  /** Keeps where the texts of sizes and labels are. */
  place(sketch: number, texts: Record<string, Vec2>): Promise<void>;
}

/** A plain box over a label, for a number of copies or a spacing. */
export interface Tally {
  id: string;
  value: string;
  at: Vec2;
  apply(text: string): void;
}

/** A pattern before it is made. */
export interface PatternView {
  copies: SketchCurve[];
  axes: SketchCurve[];
  dims: Array<{ way: 0 | 1; shape: DimShape; text: Vec2 }>;
  labels: CountLabel[];
  /** Square handles; the ones without a name only mark a place. */
  squares: Array<{ grip: 'step0' | 'step1' | 'center' | null; at: Vec2 }>;
  arrows: Array<{ grip: 'step0' | 'step1' | 'sweep'; at: Vec2; dir: Vec2 }>;
  /** Round a centre: from the original clockwise to the last copy. */
  fan: { c: Vec2; r: number; a0: number; sweep: number; measured: boolean } | null;
}

/** Where the next click lands and what it attaches to. */
export interface Snap {
  at: Vec2;
  /** What the engine gets: an existing point, a point on a curve, or plain coordinates. */
  ref: string | Vec2;
  /** Existing sketch point. */
  point?: string;
  kind: 'free' | 'point' | 'mid' | 'curve' | 'cross';
  /** The curves it lies on: two where they cross. */
  on?: string[];
  /** Level or plumb with the previous point. */
  h?: boolean;
  v?: boolean;
  /** Lined up with some other point, which gets a constraint. */
  alignX?: string;
  alignY?: string;
  guides: Array<[Vec2, Vec2]>;
  /** The engine's name for the point once it exists. */
  made?: string;
}

/** A size box offered right after drawing. */
export interface PendingDim {
  curve: string;
  /** Drawn with the line tool. */
  drawn?: boolean;
  /** Where a circle was grabbed, seen from its centre; the size goes on the other side. */
  rim?: Vec2;
  /** The line runs the other way than it was drawn. */
  flip?: boolean;
  /** Curve on the other side of the shape: the size goes away from it. */
  across?: string;
  /** The size sits at an arc's centre, or halfway along the line. */
  middle?: boolean;
  /** Curve that takes the size over once the one before it is set. */
  then?: string;
}

/** A text being written, in a rectangle that is drawn or already there. */
export interface Lettering {
  link?: string;
  text: string;
  font: string;
  bold: boolean;
  italic: boolean;
}

export interface DimPick {
  /** Something outside the sketch; it gets a name in the sketch when the dimension is made. */
  item?: SelectionItem;
  ref: string;
  at?: Vec2;
  line?: [Vec2, Vec2];
  curve?: SketchCurve;
  /** Two curves clicked with the fillet or chamfer tool. */
  corner?: Corner;
}
export interface DimPlan {
  shape: DimShape;
  entities: string[];
  orientation?: 'aligned' | 'horizontal' | 'vertical';
}

export type ValueBox =
  | { mode: 'pending' }
  | { mode: 'rho'; curve: string; at: Vec2; value: string }
  | { mode: 'new'; plan: DimPlan; at: Vec2; value: string }
  | {
      mode: 'edit';
      param: string;
      at: Vec2;
      value: string;
      id: string;
      /** Opened by the tool that just made this dimension: leaving the box drops the dimension. */
      fresh?: boolean;
      lit?: string[];
      /** The box shows twice what the parameter holds: a slot's width. */
      /** The engine's size is worked out from the shown one: half of it, or what is left of a full turn. */
      wrap?: 'half' | 'turn';
      /** Dimension asked for after this one. */
      then?: string;
      /** An offset to look at once its size is there. */
      free?: { source: string[]; made: string[] };
    };

/** What the current tool would do, with an arrow to drag its size. */
export interface SizePreview {
  curves: SketchCurve[];
  arrow: { at: Vec2; dir: Vec2 } | null;
  dims: Array<{ shape: DimShape; text: Vec2 }>;
  /** Radii are only a label with an arrowhead. */
  label: { text: string; at: Vec2; tip: Vec2; dir: Vec2 } | null;
}

const POINT_PX = 9;
const CURVE_PX = 7;
const LEVEL_PX = 6;

/**
 * The sketcher's state machine: what has been clicked, what the cursor snaps to, which size box is open.
 * Drawing it is the overlay's job.
 */
const endsOf = (c: SketchCurve) => [c.start, c.end].filter(Boolean).map(String);

export class SketchTools {
  detail: SketchDetail | null = null;
  basis: Basis | null = null;
  tool: SketchTool = 'select';
  construction = false;
  points: Snap[] = [];
  snap: Snap | null = null;
  pending: PendingDim[] = [];
  /** Curves that are drawn but not in the sketch yet: they stay on the screen until it has them. */
  laid: SketchCurve[][] = [];
  /** Where the last click was, while the cursor still rests there. */
  rested: { x: number; y: number } | null = null;
  /** Text being typed into the current size box; null shows the measured size. */
  typed: string | null = null;
  picks: DimPick[] = [];
  cursor: Vec2 | null = null;
  hoverRef: string | null = null;
  box: ValueBox | null = null;
  tally: Tally | null = null;
  pattern: PatternDraft | null = null;
  /** The pattern handle being dragged. */
  held: string | null = null;
  lettering: Lettering | null = null;
  /** The file the image tool puts down; height over width. */
  picture: { path: string; ratio: number } | null = null;
  /** Font and weight stay as last used. */
  private style = { font: 'Arial', bold: true, italic: false };
  /** The Transform tool: what was picked first anchors its handles. */
  shift: { origin: Vec2; base: Shift; now: Shift; from: Vec2 } | null = null;
  textDrag: { id: string; at: Vec2 } | null = null;
  /** Point marked along with `hoverRef`: a corner, the end to extend, the place to split. */
  hoverAt: Vec2 | null = null;
  /** Curves or points selected before the tool was chosen. */
  preset: string[] = [];
  /** Fillet radius, chamfer distance or offset before it is made. */
  size = startsAt();
  /** The size was set by dragging the arrow. */
  private sized = false;
  side: 1 | -1 = 1;
  /** How many sides the last polygon of each kind had. */
  private sides: Partial<Record<SketchTool, number>> = {};
  /** How far the cursor went round the centre of the arc being drawn. */
  private turn = { from: 0, sum: 0 };
  private axis: DimPick | null = null;
  private grabbed: { size: number; side: 1 | -1 } | null = null;
  extending: FreeEnd | null = null;
  /** Dragged across curves with the trim tool. */
  trail: Vec2[] = [];
  private woken: string[] = [];
  /** Finds edges, vertices, planes and other sketches under the cursor. Set by the view. */
  outside: (x: number, y: number) => SelectionItem | null = () => null;
  /** Where the cursor was last seen, on screen. */
  at = { x: 0, y: 0 };
  /** What the dimension tool would take from outside the sketch. */
  hoverItem: SelectionItem | null = null;
  private queue: Promise<void> = Promise.resolve();
  /** Commands on their way to the server. */
  busy = 0;
  private listeners = new Set<() => void>();
  version = 0;

  constructor(readonly rig: CameraRig, private host: SketchHost) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get px() {
    return 1 / this.rig.pose.ppm;
  }

  setContext(detail: SketchDetail | null, basis: Basis | null) {
    const other = (detail?.id ?? detail?.sketch) !== (this.detail?.id ?? this.detail?.sketch);
    const was = this.detail;
    this.detail = detail;
    this.basis = basis;
    if (!detail || other) {
      this.reset();
      this.laid = [];
    } else if (was !== detail) this.forget(was!);
    if (detail && !other && !this.busy) {
      // Undo can take away what is being drawn on.
      const gone = (id?: string) => Boolean(id && id !== FIRST && !this.pointAt(id));
      this.points = this.points.flatMap((s, i) => (!gone(s.made ?? s.point) ? [s] : i || gone(s.point) ? [] : [{ ...s, made: undefined }]));
      this.pending = this.pending.filter((d) => this.curve(d.curve));
    }
    this.emit();
  }

  /** Undo can take away what is picked, or the size that is being typed. */
  private forget(was: SketchDetail) {
    const had = new Set([...(was.curves || []), ...(was.points || [])].map((x) => String(x.id)));
    const gone = (ref: string) => had.has(ref.split('.')[0]) && !this.curve(ref) && !this.pointAt(ref);
    const lost = (p: DimPick) => gone(p.ref) || (p.corner && [p.corner.pair.a, p.corner.pair.b].some(gone));
    if (this.picks.some(lost)) this.picks = this.picks.filter((p) => !lost(p));
    if (!this.picks.length) this.pattern = null;
    if (this.axis && !this.axis.item && gone(this.axis.ref)) this.axis = null;
    const { box } = this;
    const sizes = (d: SketchDetail) => d.constraints?.some((k) => box?.mode === 'edit' && String(k.id) === box.id);
    if (sizes(was) && !sizes(this.detail!)) this.box = null;
  }

  setTool(tool: SketchTool) {
    if (tool === this.tool) return;
    if (this.tool === 'mirror' || this.tool === 'slot') this.host.hint(null);
    this.endSpline();
    if (this.tool === 'slot') this.make();
    this.release();
    this.tool = tool;
    this.reset();
    if (tool === 'mirror') this.host.hint('Select a mirror line.');
    if (tool === 'slot' && !this.preset.length) this.host.hint('Select lines, arcs or splines.');
    if (tool === 'offset' || tool === 'slot') {
      for (const ref of this.preset) {
        const c = this.curve(ref);
        if (c && editable(c)) this.pickOffset(c);
      }
    } else if (patterns(tool) || tool === 'transform') {
      for (const ref of this.preset) {
        const c = this.curve(ref);
        const at = patterns(tool) && !c ? this.loosePoints().find((p) => String(p.id) === ref)?.at : null;
        if (at) this.pickPattern(ref, at);
        else if (c && editable(c)) patterns(tool) ? this.pickPattern(ref) : this.pickShift(c);
      }
    } else if (tool === 'sketchFillet' || tool === 'sketchChamfer') {
      for (const ref of this.preset) {
        const at = this.pointAt(ref);
        if (at && this.corner(at)) this.picks = [...this.picks, { ref, at }];
      }
    }
    this.preset = [];
    this.emit();
  }

  /** Turns a line under way into a tangent arc or back; the arc hands over to a line again when it is done. */
  switchLine(): boolean {
    const to = this.tool === 'line' ? 'arcTangent' : this.tool === 'arcTangent' ? 'line' : null;
    if (!to) return false;
    const last = this.points[this.points.length - 1];
    this.tool = to;
    this.reset();
    if (last) this.points = [last];
    this.chained = to === 'arcTangent' && Boolean(last);
    this.host.setTool(to);
    this.emit();
    return true;
  }
  /** An arc drawn in the middle of a chain of lines. */
  private chained = false;

  reset() {
    this.points = [];
    this.snap = null;
    this.pending = [];
    this.typed = null;
    this.picks = [];
    this.box = null;
    this.tally = null;
    this.pattern = null;
    this.shift = null;
    this.lettering = null;
    this.held = null;
    this.hoverRef = null;
    this.hoverItem = null;
    this.hoverAt = null;
    this.extending = null;
    this.trail = [];
    this.size = this.tool === 'slot' ? slotWidth() : startsAt();
    this.sized = false;
    this.grabbed = null;
    this.axis = null;
    this.woken = [];
  }

  /** One click or drag can take several engine steps; they are undone together. */
  private gesture = '';
  private direct(command: string, params: Record<string, unknown>) {
    return this.host.run(command, params, this.gesture);
  }
  /** One engine step. An offset or slot that stands in its way only because of how it was made is made again. */
  async run(command: string, params: Record<string, unknown>) {
    if (command === 'sketch.drag') await this.loosen();
    try {
      return await this.direct(command, params);
    } catch (e) {
      const said = String(e);
      if (/over-constrain|already determine|neither entity can move/.test(said) && (await this.loosen())) return this.direct(command, params);
      // Sides that are made again are other curves, which a later feature would not find.
      if (!/shape changed at this distance/.test(said) || !this.detail || this.host.used()) throw e;
      const list = laidOffsets(this.detail).filter((o) => o.held);
      if (command === 'sketch.drag' && list.length) {
        const { entity, from, to } = params;
        return this.renew(list, () => this.direct(command, params), () => this.direct(command, { entity, from: to, to: from }));
      }
      const own = this.detail.constraints?.filter((k) => k.type === 'offset_distance' && k.param === params.name).map((k) => String(k.output));
      const one = list.filter((o) => o.sides.some((id) => own?.includes(id)));
      if (command !== 'parameters.change' || !one.length) throw e;
      return this.renew(one, undefined, undefined, String(params.expression));
    }
  }
  /** Frees slots whose round ends hold the curve in their middle. Says whether there were any. */
  private async loosen(): Promise<boolean> {
    const list = this.detail ? stiffCaps(this.detail) : [];
    for (const { cap, point, side } of list) {
      await this.direct('sketch.detach_point', { curve: cap, point });
      await this.direct('sketch.constraint.tangent', { a: side, b: cap });
    }
    return list.length > 0;
  }
  /** Takes offsets away, does something, and lays them again; if that fails everything is as it was. */
  private async renew(list: Laid[], job?: () => Promise<unknown>, back?: () => Promise<unknown>, text?: string) {
    let last = await this.direct('sketch.delete', { entities: list.flatMap((o) => [...o.sides, ...o.caps]) });
    let left = list;
    const lay = async (size?: string) => {
      while (left.length) {
        last = await this.layAgain(left[0], size);
        left = left.slice(1);
      }
    };
    try {
      await job?.();
    } catch (e) {
      await lay();
      throw e;
    }
    try {
      await lay(text);
    } catch (e) {
      await back?.();
      await lay();
      throw e;
    }
    return last;
  }
  private async layAgain(o: Laid, text = o.text) {
    const chain = o.chain.map((c) => this.curve(String(c.id))!);
    let made: string | undefined;
    if (o.both) made = await this.layBoth(chainOf(chain)!, text, o.construction);
    else {
      const { result } = await this.direct('sketch.offset', { curves: chain.map((c) => c.id), distance: text, chain: false, side: o.at, construction: o.construction || undefined });
      made = result.created?.dimensions?.[0];
    }
    if (o.label && made && this.detail) await this.host.place(Number(this.detail.id ?? this.detail.sketch), { [made]: o.label });
    return { result: {} as Record<string, any>, detail: this.detail };
  }

  private enqueue(job: () => Promise<void>, gesture?: string): Promise<void> {
    this.busy++;
    this.queue = this.queue
      .then(() => {
        this.gesture = gesture ?? `${Date.now()}`;
        return job();
      })
      .then(() => this.fitTexts())
      .catch((e) => {
        // Other tools let go of their points with the last click; what is there now belongs to the next shape.
        if (this.tool === 'line') this.points = [];
        this.pending = [];
        this.laid = [];
        this.extending = null;
        const said = e instanceof Error ? e.message : String(e);
        // Clicked while the sketch was already being finished.
        if (this.basis && !/no sketch is being edited/.test(said)) this.host.error(said);
        this.emit();
      })
      .finally(() => {
        this.busy--;
      });
    return this.queue;
  }
  /** Keeps curves on the screen until what was just queued is done and drawn. */
  private lay(curves: SketchCurve[]) {
    if (!curves.length) return;
    const mine = this.construction ? curves.map((c) => ({ ...c, construction: true })) : curves;
    this.laid = [...this.laid, mine];
    const off = () => {
      this.laid = this.laid.filter((c) => c !== mine);
      this.emit();
    };
    void this.queue.then(() => requestAnimationFrame(() => requestAnimationFrame(off)));
  }
  /** What was drawn or changed so far is done. Undo waits for it, or it would take back what came before. */
  idle() {
    return this.queue;
  }
  /** Undo and redo: done after the steps before, and the steps after wait for the sketch as it is then. */
  back(job: () => Promise<{ state: { activeSketchDetail: SketchDetail | null } }>): Promise<unknown> {
    this.busy++;
    const done = this.queue.then(job).then(({ state }) => {
      const frame = sketchFrame(state.activeSketchDetail);
      if (state.activeSketchDetail && frame) this.setContext(state.activeSketchDetail, new Basis(frame));
    });
    this.queue = done.catch(() => {}).finally(() => {
      this.busy--;
    });
    return done;
  }

  curve(id: string): SketchCurve | null {
    return (this.detail?.curves || []).find((c) => c.id === id) ?? null;
  }
  pointAt(id: string): Vec2 | null {
    if (id === 'origin') return [0, 0];
    const p = (this.detail?.points || []).find((q) => q.id === id)?.at;
    if (p) return p;
    const [c, end] = id.split('.');
    const curve = this.curve(c);
    return (end === 'start' ? curve?.start_at : end === 'end' ? curve?.end_at : end === 'center' ? curve?.center_at : null) ?? null;
  }

  private screen(p: Vec2) {
    return this.rig.project(this.basis!.to3(p));
  }

  /* -------------------------------------------------------------- snapping */

  private findSnap(x: number, y: number): Snap | null {
    if (!this.basis || !this.detail) return null;
    const hit = this.basis.hit(this.rig.ray(x, y).ray);
    if (!hit) return null;
    const d = (p: Vec2) => {
      const s = this.screen(p);
      return Math.hypot(s.x - x, s.y - y);
    };
    const last = this.points[this.points.length - 1];
    const from = last ? this.where(last) : null;

    let best: { d: number; snap: Snap } | null = null;
    const offer = (at: Vec2, snap: Omit<Snap, 'at' | 'guides'>, reach: number) => {
      const r = d(at);
      if (r <= reach && (!best || r < best.d - 1e-6)) best = { d: r, snap: { ...snap, at, guides: [] } };
    };
    offer([0, 0], { ref: 'origin', point: 'origin', kind: 'point' }, POINT_PX);
    // Back at its first point a spline closes.
    if (threads(this.tool) && this.points.length > 2) offer(this.where(this.points[0]), { ref: FIRST, point: FIRST, kind: 'point' }, POINT_PX);
    const hidden = hiddenPoints(this.detail);
    for (const p of this.detail.points || []) {
      if (p.at && String(p.id) !== 'origin' && !hidden.has(String(p.id))) offer(p.at, { ref: String(p.id), point: String(p.id), kind: 'point' }, POINT_PX);
    }
    if (best) {
      const s = (best as { snap: Snap }).snap;
      this.woken = [...this.woken.filter((w) => w !== s.point), s.point!].slice(-4);
      if (from && this.tool === 'line') {
        s.h = Math.abs(s.at[1] - from[1]) < 1e-6;
        s.v = Math.abs(s.at[0] - from[0]) < 1e-6;
      }
      return s;
    }
    for (const c of this.detail.curves || []) {
      const l = !c.helper && linePair(c);
      if (l) offer([(l[0][0] + l[1][0]) / 2, (l[0][1] + l[1][1]) / 2], { ref: `mid:${c.id}`, kind: 'mid', on: [String(c.id)] }, POINT_PX);
    }
    const near = (this.detail.curves || []).flatMap((c) => {
      const q = !c.helper && closestOnCurve(c, hit);
      return q && d(q.at) <= POINT_PX ? [{ c, at: q.at }] : [];
    });
    near.forEach(({ c: a }, i) => {
      for (const { c: b } of near.slice(i + 1)) {
        const x = crossingOf(a, b, hit);
        // The engine holds a point on two lines, circles or arcs by itself; other curves are tied one by one.
        if (x) offer(x.at, { ref: `${x.exact ? `x:${a.id}+${b.id}` : `on:${a.id}`}:${x.at[0]},${x.at[1]}`, kind: 'cross', on: [String(a.id), String(b.id)] }, POINT_PX);
      }
    });
    for (const { at, on } of sharpCorners(this.detail)) offer(at, { ref: `on:${on[0]}:${at[0]},${at[1]}`, kind: 'cross', on }, POINT_PX);
    if (best) return (best as { snap: Snap }).snap;
    for (const { c, at } of near) offer(at, { ref: `on:${c.id}:${at[0]},${at[1]}`, kind: 'curve', on: [String(c.id)] }, CURVE_PX);
    const reach = LEVEL_PX * this.px;
    if (best) return this.linedUp((best as { snap: Snap }).snap, hit, last, reach);

    const at: Vec2 = [...hit];
    const snap: Snap = { at, ref: at, kind: 'free', guides: [] };
    if (from && this.tool === 'line') {
      if (Math.abs(at[1] - from[1]) < reach) {
        at[1] = from[1];
        snap.h = true;
      } else if (Math.abs(at[0] - from[0]) < reach) {
        at[0] = from[0];
        snap.v = true;
      }
    } else if (from && this.levels) {
      if (Math.abs(at[1] - from[1]) < reach) {
        at[1] = from[1];
        snap.h = true;
      } else if (Math.abs(at[0] - from[0]) < reach) {
        at[0] = from[0];
        snap.v = true;
      }
      if (snap.h || snap.v) snap.guides.push([from, at]);
    }
    if (this.tool !== 'circle' || !from) {
      for (const { ref, p } of this.lineUps(last, reach)) {
        if (!snap.v && !snap.alignX && Math.abs(at[0] - p[0]) < reach) {
          at[0] = p[0];
          snap.alignX = ref;
          snap.guides.push([p, at]);
        } else if (!snap.h && !snap.alignY && Math.abs(at[1] - p[1]) < reach) {
          at[1] = p[1];
          snap.alignY = ref;
          snap.guides.push([p, at]);
        }
      }
    }
    return snap;
  }

  /** Points a new one can be lined up with: those the cursor was on lately, and where the shape began. */
  private lineUps(last: Snap | undefined, reach: number): Array<{ ref: string; p: Vec2 }> {
    const from = last && this.where(last);
    const refs = new Set(this.woken);
    const first = this.points[0]?.made ?? this.points[0]?.point;
    if (first) refs.add(first);
    if (last) refs.delete(last.made ?? last.point ?? '');
    return [...refs].flatMap((ref) => {
      const p = this.pointAt(ref);
      // Lined up with its own first corner a rectangle would be flat.
      return p && !(from && this.boxy && (Math.abs(p[0] - from[0]) < reach || Math.abs(p[1] - from[1]) < reach)) ? [{ ref, p }] : [];
    });
  }

  /** On a curve there is one way left to go, so it can also be level or plumb with the previous point, or lined up with another one. */
  private linedUp(snap: Snap, hit: Vec2, last: Snap | undefined, reach: number): Snap {
    const c = this.curve(snap.on![0]);
    const from = last ? this.where(last) : null;
    if (!c || (this.tool === 'circle' && from)) return snap;
    const far = 40 * this.px;
    const ways: Array<{ p: Vec2; axis: 0 | 1; ref?: string }> = [];
    for (const axis of [1, 0] as const) {
      if (from && (this.tool === 'line' || this.levels)) ways.push({ p: from, axis });
      for (const x of this.lineUps(last, reach)) ways.push({ ...x, axis });
    }
    let best: { d: number; way: (typeof ways)[number]; at: Vec2 } | null = null;
    for (const way of ways) {
      const { p, axis } = way;
      if (Math.abs(hit[axis] - p[axis]) >= reach) continue;
      const end = (k: number): Vec2 => (axis ? [hit[0] + k * far, p[1]] : [p[0], hit[1] + k * far]);
      const x = crossingOf(c, { id: 'guide', type: 'line', start_at: end(-1), end_at: end(1) }, hit);
      // A curve that runs along the guide meets it anywhere or nowhere.
      if (!x || dist2(x.at, p) < reach || dist2(x.at, hit) > 2 * reach) continue;
      const d = dist2(x.at, hit);
      if (!best || d < best.d - 1e-9) best = { d, way, at: x.at };
    }
    if (!best) return snap;
    const { way: { p, axis, ref }, at } = best;
    return {
      ...snap, at, ref: `on:${c.id}:${at[0]},${at[1]}`,
      ...(ref ? (axis ? { alignY: ref } : { alignX: ref }) : axis ? { h: true } : { v: true }),
      guides: ref || this.tool !== 'line' ? [[p, at]] : [],
    };
  }

  /** Where a clicked point is now: sizing the previous line may have moved it. */
  where(s: Snap): Vec2 {
    const id = s.made ?? s.point;
    return (id && this.pointAt(id)) || s.at;
  }

  move(x: number, y: number) {
    if (!this.basis) return;
    this.cursor = this.basis.hit(this.rig.ray(x, y).ray);
    if (this.box || this.tally || this.lettering) return;
    if (this.rested && Math.hypot(x - this.rested.x, y - this.rested.y) < 3) return;
    this.rested = null;
    if (this.tool === 'dimension') {
      const e = this.entityAt(x, y);
      this.hoverItem = e?.item ?? null;
      this.hoverRef = e && !e.item ? e.ref : null;
    }
    else if (modifies(this.tool)) this.hoverModify(x, y);
    else if (this.tool !== 'select' && this.tool !== 'constraint') {
      this.snap = this.findSnap(x, y);
      this.track();
      if (this.counting && this.cursor) this.snap = { at: this.cursor, ref: this.cursor, kind: 'free', guides: [] };
    }
    this.emit();
  }

  /** The next point can be level with the last one or straight above it, and then stays so. */
  private get levels() {
    return LEVELS.includes(this.tool) && this.points.length === 1;
  }
  /** Keeps what the click was level with. The engine refuses what is implied already, which is fine. */
  private async level(s: Snap, what: { line: string } | { points: string[] } | null) {
    if (what && (s.h || s.v)) await this.run(`sketch.constraint.${s.h ? 'horizontal' : 'vertical'}`, what).catch(() => {});
  }

  private get boxy() {
    return this.tool === 'rectCorner' || this.tool === 'rectCenter';
  }
  /** A polygon's size is set and the cursor now picks the number of sides. */
  get counting() {
    return (this.tool === 'polygon' || this.tool === 'polygonOuter') && this.points.length === 2;
  }
  /** Moving away from the circle adds a side every five pixels, moving in takes them off. */
  sideCount() {
    const base = this.sides[this.tool] ?? START_SIDES;
    if (!this.counting || !this.snap) return base;
    const [c, v] = this.points;
    return Math.max(3, Math.min(100, base + Math.round((dist2(this.snap.at, c.at) - dist2(v.at, c.at)) / (5 * this.px))));
  }
  private track() {
    if (!(this.tool === 'arcCenter' && this.points.length === 2) && !(this.tool === 'arcElliptical' && this.points.length === 3)) return;
    if (!this.snap) return;
    const c = this.where(this.points[0]);
    const v = sub2(this.snap.at, c);
    const now = Math.atan2(v[1], v[0]);
    this.turn.sum += Math.atan2(Math.sin(now - this.turn.from), Math.cos(now - this.turn.from));
    this.turn.from = now;
  }

  leave() {
    this.hoverItem = null;
    this.snap = null;
    this.cursor = null;
    this.hoverRef = null;
    this.hoverAt = null;
    this.emit();
  }

  /* -------------------------------------------------------------- drawing */

  /** "Select other" while a tool is on: the tool gets just this, as if it had been clicked. */
  takeOther(item: SelectionItem): boolean {
    if (!this.listed || !(modifies(this.tool) || this.tool === 'dimension')) return false;
    this.only = item;
    this.click(this.listed.x, this.listed.y);
    this.only = null;
    return true;
  }
  /** Where the list of everything under the cursor was asked for. */
  listed: { x: number; y: number } | null = null;
  private only: SelectionItem | null = null;
  private beyond(x: number, y: number) {
    if (!this.only) return this.outside(x, y);
    return this.isOwn(this.only) || this.only.kind === 'origin' ? null : this.only;
  }

  click(x: number, y: number) {
    if (!this.basis || !this.detail || this.lettering) return;
    if (this.tally) {
      this.tally = null;
      this.emit();
      if (this.tool !== 'transform') return;
    }
    if (this.box) {
      this.closeBox();
      return;
    }
    if (modifies(this.tool)) {
      this.clickModify(x, y);
      if (!this.sized && (this.tool === 'sketchFillet' || this.tool === 'sketchChamfer')) this.size = startSize(this.corners(), (ref) => this.curve(ref) ?? undefined, this.tool === 'sketchFillet', startsAt());
      // A pick shows as picked, not as hovered, until the cursor moves on.
      if (this.tool !== 'extend' || !this.extending) this.hoverAt = this.hoverRef = null;
      this.rested = { x, y };
      this.emit();
      return;
    }
    if (this.tool === 'dimension') {
      this.clickDimension(x, y);
      this.emit();
      return;
    }
    const s = this.findSnap(x, y);
    if (!s) return;
    if (this.pending.length && this.tool !== 'line') this.points = [];
    this.pending = [];
    this.typed = null;
    // Nothing follows the cursor until it moves again.
    this.snap = null;
    this.rested = { x, y };
    const prev = this.points[this.points.length - 1];
    if ((this.tool === 'arcCenter' && this.points.length === 2) || (this.tool === 'arcElliptical' && this.points.length === 3)) {
      this.snap = s;
      this.track();
      this.snap = null;
    }
    if (threads(this.tool) && prev && (s.ref === FIRST || dist2(this.where(prev), s.at) < this.px * 0.5)) {
      this.endSpline(s.ref === FIRST);
      return;
    }
    if (prev && !this.counting && dist2(this.where(prev), s.at) < this.px * 0.5) {
      this.points = [];
      this.emit();
      return;
    }
    if (prev && this.boxy && Math.min(Math.abs(s.at[0] - this.where(prev)[0]), Math.abs(s.at[1] - this.where(prev)[1])) < this.px * 0.5) {
      this.emit();
      return;
    }
    this.snap = s;
    // The oval an elliptical arc lies on is only a help.
    const drawn = this.draft().filter((c) => this.tool !== 'arcElliptical' || c.type === 'path');
    this.snap = null;
    const under = this.busy;
    let follow: Snap | null = null;
    const pts = [...this.points, s];
    this.points = pts;
    const construction = this.construction || undefined;
    switch (this.tool) {
      case 'line':
        if (pts.length > 1) void this.enqueue(() => this.addLine(pts[0], pts[pts.length - 2], s, construction));
        break;
      case 'rectCenter':
      case 'rectCorner': {
        const center = this.tool === 'rectCenter';
        if (pts.length === 2) void this.enqueue(() => this.addRect(center, pts[0], s, construction));
        break;
      }
      case 'circle':
        if (pts.length === 2) void this.enqueue(() => this.addCircle(pts[0], s, construction));
        break;
      case 'polygon':
      case 'polygonOuter':
        if (pts.length === 3) {
          const outer = this.tool === 'polygonOuter';
          this.points = pts.slice(0, 2);
          this.snap = { at: this.cursorAt(x, y) ?? s.at, ref: '', kind: 'free', guides: [] };
          const sides = this.sideCount();
          this.snap = null;
          this.sides[this.tool] = sides;
          this.points = pts;
          void this.enqueue(async () => {
            const v = sub2(pts[1].at, pts[0].at);
            // Named after the polygon, not the circle: "Inscribed" has its sides touching the circle.
            const { result } = await this.run(outer ? 'sketch.polygon.inscribed' : 'sketch.polygon.circumscribed', {
              center: pts[0].at,
              radius: dist2(pts[0].at, pts[1].at),
              sides,
              angle: (Math.atan2(v[1], v[0]) * 180) / Math.PI,
            });
            if (construction && result.curves?.length) await this.run('sketch.construction', { curves: result.curves, value: true });
            await this.attach(pts[0], result.support_circle && `${result.support_circle}.center`);
            // The clicked point is a corner, or the middle of a side, which is square to the way there.
            const lines = ((result.curves || []) as string[]).map((id) => this.curve(id)).filter((c): c is SketchCurve => c?.type === 'line');
            const corner = lines.flatMap((c) => [{ id: c.start, at: c.start_at! }, { id: c.end, at: c.end_at! }]).find((c) => dist2(c.at, pts[1].at) < 1e-4);
            const side = lines.find((c) => dist2([(c.start_at![0] + c.end_at![0]) / 2, (c.start_at![1] + c.end_at![1]) / 2], pts[1].at) < 1e-4);
            if (corner) await this.level(pts[1], { points: [`${result.support_circle}.center`, String(corner.id)] });
            else if (side) await this.level({ ...pts[1], h: pts[1].v, v: pts[1].h }, { line: String(side.id) });
            this.offer([{ curve: result.support_circle }]);
          });
        }
        break;
      case 'lineMid':
        if (pts.length === 2) {
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.line.midpoint', { mid: ref(pts[0]), end: s.at, construction });
            const id = result.created?.curves?.[0];
            await this.second(pts[0]);
            await this.level(s, { line: String(id) });
            await this.attach(s, `${id}.end`);
            this.offer([{ curve: id, drawn: true, flip: true }]);
          });
        }
        break;
      case 'rectAligned':
        if (pts.length === 3) {
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.rectangle.three_point', { p0: pts[0].at, p1: pts[1].at, p2: s.at, construction });
            const [a, b, c, d]: string[] = result.created?.curves || [];
            const made = this.curve(a);
            if (made) {
              await this.attach(pts[0], String(made.start));
              await this.attach(pts[1], String(made.end));
              await this.level(pts[1], { line: a });
            }
            this.offer([
              { curve: a, across: c },
              { curve: b, across: d },
            ]);
          });
        }
        break;
      case 'circle3':
        if (pts.length === 3) {
          void this.enqueue(async () => {
            const at = (p: Snap) => p.point ?? p.at;
            const { result } = await this.run('sketch.circle.three_point', { p0: at(pts[0]), p1: at(pts[1]), p2: at(s), construction });
            const id = result.created?.curves?.[0];
            // The three clicked points stay on the circle.
            for (const p of pts) {
              const made = p.point ?? (await this.run('sketch.point', { point: p.at })).result.point;
              if (made) await this.run('sketch.constraint.coincident', { a: made, b: id }).catch(() => {});
            }
            this.offer([{ curve: id, rim: [-1, 0] }]);
          });
        }
        break;
      case 'ellipse':
        if (pts.length === 3) {
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.ellipse', { center: pts[0].at, major: pts[1].at, minor_radius: minorOf(pts[0].at, pts[1].at, s.at), construction });
            const [oval, major, minor]: string[] = result.created?.curves || [];
            const made = this.curve(oval);
            if (made) {
              await this.attach(pts[0], String(made.center));
              await this.attach(pts[1], String(made.major));
              await this.level(pts[1], { points: [String(made.center), String(made.major)] });
            }
            this.offer([major, minor].filter(Boolean).map((curve) => ({ curve, middle: true })));
          });
        }
        break;
      case 'arcElliptical':
        if (pts.length === 3) {
          const v = sub2(s.at, this.where(pts[0]));
          this.turn = { from: Math.atan2(v[1], v[0]), sum: 0 };
        }
        if (pts.length === 4) {
          const [c, major, start] = pts.map((p) => this.where(p));
          const minor = minorOf(c, major, start);
          const piece = ovalPiece(c, major, minor, start, s.at, this.turn.sum < 0);
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.ellipse', { center: c, major, minor_radius: minor, axes: false, construction });
            const oval = result.created?.curves?.[0];
            const cut = await this.run('sketch.break', { curve: oval, points: [piece[0], piece[piece.length - 1]] });
            const made = (cut.result.created?.curves || []).map((id: string) => this.curve(id)).filter(Boolean) as SketchCurve[];
            const mid = piece[piece.length >> 1];
            const off = (k: SketchCurve) => closestOnCurve(k, mid)?.d ?? Infinity;
            const [arc, ...others] = made.sort((a, b) => off(a) - off(b));
            if (!arc) return;
            if (others.length) await this.run('sketch.delete', { entities: others.map((k) => k.id) });
            const end = (at: Vec2) => {
              const k = this.curve(String(arc.id));
              const ids = k?.points?.map(String) || [];
              // A short piece comes back as a conic, which has ends and no points.
              const [a, b] = [ids[0] ?? String(k?.start), ids[ids.length - 1] ?? String(k?.end)];
              return dist2(this.pointAt(a) ?? at, at) < dist2(this.pointAt(b) ?? at, at) ? a : b;
            };
            const center = pts[0].point ?? (await this.run('sketch.point', { point: pts[0].kind === 'free' ? c : pts[0].ref })).result.point;
            if (center) await this.align(pts[0], String(center));
            await this.attach(pts[2], end(start));
            await this.attach(s, end(s.at));
          });
        }
        break;
      case 'image':
        if (pts.length === 2 && this.picture) {
          const { path, ratio } = this.picture;
          const box = pictureBox(this.where(pts[0]), s.at, ratio);
          this.picture = null;
          this.points = [];
          this.host.setTool('select');
          void this.enqueue(() => this.addPicture(path, box, pts[0]));
        }
        break;
      case 'text':
        if (pts.length === 2) this.lettering = { ...this.style, text: 'Default text' };
        break;
      case 'conic':
        if (pts.length === 3) {
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.conic', { start: ref(pts[0]), end: ref(pts[1]), apex: ref(s), rho: 0.5, construction });
            const id = String(result.created?.curves?.[0]);
            const c = this.curve(id);
            if (!c) return;
            await this.align(pts[0], c.start);
            await this.align(pts[1], c.end);
            await this.align(s, c.apex);
            if (this.waiting) this.editRho(id);
          });
        }
        break;
      case 'arcTangent': {
        const from = this.detail && outward(this.detail, this.where(pts[0]));
        if (!from) this.points = [];
        else if (pts.length === 2) {
          // In a chain the next line starts where the arc ends.
          const next = (follow = this.chained ? { ...s } : null);
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.arc.tangent', { start: from.ref, end: s.point ?? s.at, curve: from.curve });
            const id = result.created?.curves?.[0];
            if (construction) await this.run('sketch.construction', { curves: [id], value: true });
            if (!s.point) await this.attach(s, this.freeEndOf(id, s.at));
            if (next) next.made = s.point ?? this.freeEndOf(id, s.at) ?? undefined;
            else this.offer([{ curve: id, middle: true }]);
            this.emit();
          });
        }
        break;
      }
      case 'arcCenter':
        if (pts.length === 2) {
          const v = sub2(s.at, this.where(pts[0]));
          this.turn = { from: Math.atan2(v[1], v[0]), sum: 0 };
        }
        if (pts.length === 3) {
          const clockwise = this.turn.sum < 0;
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.arc.center_point', { center: ref(pts[0]), start: ref(pts[1]), end: s.at, clockwise, construction });
            const id = result.created?.curves?.[0];
            await this.second(pts[0], pts[1]);
            await this.level(pts[1], { points: [`${id}.center`, String(this.freeEndOf(id, pts[1].at))] });
            await this.attach(s, this.freeEndOf(id, s.at));
            this.offer([{ curve: id }]);
          });
        }
        break;
      case 'arc3pt':
        if (pts.length === 3) {
          void this.enqueue(async () => {
            const { result } = await this.run('sketch.arc.three_point', {
              start: ref(pts[0]),
              end: ref(pts[1]),
              through: s.at,
              construction,
            });
            await this.second(pts[0], pts[1]);
            // Drawn through a point it stays on it.
            const id = result.created?.curves?.[0];
            await this.level(pts[1], { points: [`${id}.start`, `${id}.end`] });
            if (s.point && id) await this.run('sketch.constraint.coincident', { a: s.point, b: id }).catch(() => {});
            this.offer((result.created?.curves || []).slice(0, 1).map((curve: string) => ({ curve })));
          });
        }
        break;
      case 'point':
        void this.enqueue(async () => {
          // On a point that is there already goes one of its own, held to it.
          const { result } = await this.run('sketch.point', s.point ? { point: s.at, connect: false } : { point: s.kind === 'free' ? s.at : s.ref });
          const made = result.created?.points?.[0] ?? result.point;
          if (s.point && made) await this.run('sketch.constraint.coincident', { a: made, b: s.point });
          await this.align(s, made);
        });
        break;
    }
    if (this.busy > under) {
      this.lay(drawn);
      // The shape is complete: the next click starts another, however long the engine takes for this one.
      if (follow) {
        this.switchLine();
        this.points = [follow];
      } else if (this.tool !== 'line') this.points = [];
    }
    this.emit();
  }

  /** Lays the spline through what was clicked so far; a single point is dropped. */
  endSpline(closed = false) {
    const pts = this.points;
    if (!threads(this.tool) || !pts.length) return;
    const bezier = this.tool === 'bezier';
    const construction = this.construction || undefined;
    this.snap = null;
    const drawn = this.draft();
    this.points = [];
    this.emit();
    if (pts.length < 2) return;
    void this.enqueue(async () => {
      const points = pts.map((s) => this.where(s));
      if (closed && bezier) points.push(points[0]);
      const { result } = bezier
        ? await this.run('sketch.spline.control_point', { points, degree: Math.min(MAX_DEGREE, points.length - 1), control_polygon: true, construction })
        : await this.run('sketch.spline.fit_point', { points, periodic: closed, construction });
      const made = (result.created?.curves || []).map((id: string) => this.curve(id)).find((c: SketchCurve | null) => c?.type === 'spline');
      if (!made) return;
      const ids = made.points.map(String);
      if (closed && bezier) await this.run('sketch.constraint.coincident', { a: ids[ids.length - 1], b: ids[0] }).catch(() => {});
      for (let i = 0; i < pts.length; i++) {
        await this.attach(pts[i], ids[i]);
        await this.align(pts[i], ids[i]);
      }
    });
    if (!closed) this.lay(drawn);
  }
  /** Everything drawn is in the sketch. */
  settle() {
    this.endSpline();
    if (this.tool === 'slot') this.make();
    this.release();
    return this.queue;
  }

  /** The handles at both ends of an open spline, which bend it. The engine only has them once one was moved. */
  splineEnds(): Array<{ curve: string; last: boolean; from: Vec2; at: Vec2; bent: boolean }> {
    return (this.detail?.curves || []).flatMap((c) => {
      const p = c.points_at;
      if (c.type !== 'spline' || c.control || c.periodic || c.helper || !p || p.length < 2) return [];
      const own = c.tangent_handles?.length === p.length ? c.tangent_handles : null;
      const h = own ? null : naturalHandles(p);
      const n = p.length - 1;
      return [false, true].map((last) => {
        const i = last ? n : 0;
        const at = own ? own[i].at : add2(p[i], h![i], last ? -1 : 1);
        return { curve: String(c.id), last, from: p[i], at, bent: Boolean(own) && (closestOnCurve(c, at)?.d ?? 0) > 1.5 * this.px };
      });
    });
  }
  moveHandle(id: string, last: boolean, to: Vec2, done: boolean, gesture: string) {
    return this.enqueue(async () => {
      if (!this.curve(id)?.tangent_handles?.length) await this.run('sketch.spline.handles', { curve: id });
      const all = this.curve(id)?.tangent_handles;
      const k = all?.[last ? all.length - 1 : 0];
      if (!k) return;
      if (dist2(k.at, to) > 1e-9) await this.run('sketch.drag', { entity: k.point, from: k.at, to });
      if (done) await this.relax(id);
    }, gesture);
  }
  /** Between its ends the spline runs as smoothly as it can: the engine would hold the directions there. */
  private async relax(id: string) {
    const c = this.curve(id);
    const all = c?.tangent_handles;
    const p = c?.points_at;
    if (!c || !p || !all || c.periodic || all.length !== p.length || p.length < 3) return;
    const n = p.length - 1;
    const want = naturalHandles(p, false, sub2(all[0].at, p[0]), sub2(p[n], all[n].at));
    for (let i = 1; i < n; i++) {
      const to = add2(p[i], want[i]);
      if (dist2(to, all[i].at) > 1e-6) await this.run('sketch.drag', { entity: all[i].point, from: all[i].at, to });
    }
  }

  private cursorAt(x: number, y: number) {
    return this.basis!.hit(this.rig.ray(x, y).ray);
  }

  /** A new point clicked on something existing is held there. The engine refuses what already holds. */
  private async attach(s: Snap, made: string | undefined | null) {
    if (!made || s.kind === 'free') return;
    if (s.kind === 'cross') {
      for (const b of s.on!) await this.run('sketch.constraint.coincident', { a: made, b }).catch(() => {});
      return;
    }
    if (s.kind === 'mid') {
      await this.run('sketch.constraint.midpoint', { point: made, line: s.on![0] }).catch(() => {});
      return;
    }
    const to = s.point ?? (typeof s.ref === 'string' ? s.ref.split(':')[1] : null);
    if (!to || to === made) return;
    const now = this.pointAt(made);
    const there = s.point && this.pointAt(s.point);
    // Already the same point.
    if (now && there && dist2(now, there) < 1e-9 && (this.detail?.constraints || []).some((k) => k.type === 'coincident' && [k.p, k.q].some((i) => this.detail?.points?.[i as number]?.id === made))) return;
    await this.run('sketch.constraint.coincident', { a: made, b: to }).catch(() => {});
  }

  /** What was given to the engine as a place on the first curve of a crossing also belongs on the second. */
  private async second(...snaps: Snap[]) {
    for (const s of snaps) {
      if (s.kind !== 'cross' || !String(s.ref).startsWith('on:')) continue;
      const off = (p: { at?: Vec2 }) => (p.at ? dist2(p.at, s.at) : Infinity);
      const made = [...(this.detail?.points || [])].sort((p, q) => off(p) - off(q))[0];
      if (made && off(made) < 2 * this.px) await this.run('sketch.constraint.coincident', { a: String(made.id), b: s.on![1] }).catch(() => {});
    }
  }

  /** The end of a new arc that is nearest to where it was clicked. */
  private freeEndOf(id: string, near: Vec2): string | null {
    const c = this.curve(id);
    if (!c?.start_at || !c.end_at) return null;
    return String(dist2(c.start_at, near) < dist2(c.end_at, near) ? c.start : c.end);
  }

  /** Nothing was started since the shape that is being added. */
  private get waiting() {
    return !this.points.length && this.busy < 2 && draws(this.tool);
  }
  /** Size boxes for the shape just added. */
  private offer(sizes: PendingDim[]) {
    if (this.waiting) this.pending = sizes.filter((d) => d.curve);
    this.emit();
  }

  /** Points lined up on a guide keep that alignment. Already implied ones are refused, which is fine. */
  private async align(s: Snap, made: string | undefined) {
    if (!made) return;
    await this.second(s);
    if (s.alignX) await this.run('sketch.constraint.vertical', { points: [s.alignX, made] }).catch(() => {});
    if (s.alignY) await this.run('sketch.constraint.horizontal', { points: [s.alignY, made] }).catch(() => {});
  }

  private async addLine(first: Snap, from: Snap, to: Snap, construction?: boolean) {
    const start = from.made ?? (from.kind === 'free' ? from.at : from.ref);
    if (!to.point && to.kind === 'free') {
      // The start may have moved since the click: keep a level line level.
      const now = this.where(from);
      if (to.h) to.at[1] = now[1];
      if (to.v) to.at[0] = now[0];
    }
    const { result } = await this.run('sketch.line', {
      points: [start, to.kind === 'free' ? to.at : to.ref],
      infer: true,
      construction,
    });
    const id: string = result.created?.curves?.[0];
    if (!from.made) {
      from.made = from.point ?? `${id}.start`;
      await this.second(from);
    }
    to.made = to.point ?? `${id}.end`;
    if (!to.point) await this.align(to, to.made);
    // On a curve the engine does not see by itself that the line is meant to be level.
    if (to.kind === 'curve') await this.level(to, { line: id });
    const closed = to.point != null && to.point === (first.made ?? first.point);
    if (this.points[this.points.length - 1] === to) {
      if (closed) this.points = [];
      this.pending = [{ curve: id, drawn: true }];
    }
    this.emit();
  }

  private async addRect(center: boolean, from: Snap, to: Snap, construction?: boolean) {
    // Corners on a curve stay on it; the engine joins the ones on a point itself.
    const [a, b] = [from, to].map((s) => (s.on ? s.ref : s.at));
    const { result, detail } = await this.run(
      center ? 'sketch.rectangle.center' : 'sketch.rectangle.two_point',
      center ? { center: a, corner: b, construction } : { p0: a, p1: b, construction }
    );
    const made = new Set<string>(result.created?.curves || []);
    const lines = (detail?.curves || []).filter((c) => made.has(String(c.id)) && linePair(c) && (construction || !c.construction));
    const level = lines.filter((c) => Math.abs(c.start_at![1] - c.end_at![1]) < 1e-6).sort((p, q) => p.start_at![1] - q.start_at![1]);
    const plumb = lines.filter((c) => Math.abs(c.start_at![0] - c.end_at![0]) < 1e-6).sort((p, q) => p.start_at![0] - q.start_at![0]);
    await this.second(from, to);
    const sizes: PendingDim[] = [level[0], plumb[0]].filter(Boolean).map((c) => ({ curve: String(c.id) }));
    // A corner rectangle keeps its height on the far side once the width is set.
    if (!center && plumb.length === 2 && sizes[1]) sizes[1].then = String(plumb[1].id);
    this.offer(sizes);
  }

  private async addCircle(c: Snap, rim: Snap, construction?: boolean) {
    const { result } = await this.run('sketch.circle.center', {
      center: c.kind === 'free' || c.point === 'origin' ? c.at : c.ref,
      radius: dist2(c.at, rim.at),
      construction,
    });
    const id = result.created?.curves?.[0];
    if (!c.point) await this.align(c, `${id}.center`);
    this.offer([{ curve: id, rim: norm2(sub2(rim.at, c.at)) }]);
  }

  /** The curve being drawn right now, as curves the overlay can trace. */
  draft(): SketchCurve[] {
    if (this.extending) {
      const p = this.stretch();
      return p ? [p.piece] : [];
    }
    const p = this.points;
    if (threads(this.tool)) {
      const at = [...p.map((s) => this.where(s)), ...(this.snap ? [this.snap.at] : [])].filter((q, i, all) => !i || dist2(q, all[i - 1]) > 1e-9);
      if (at.length < 2) return [];
      if (at.length === 2) return [{ type: 'line', start_at: at[0], end_at: at[1] }];
      if (this.tool === 'bezier') {
        return [
          { type: 'spline', control: true, points_at: at },
          { type: 'path', points: at, construction: true },
        ];
      }
      return [{ type: 'spline', periodic: this.snap?.ref === FIRST, points_at: at }];
    }
    // After the second of three clicks the shape so far stays up.
    const cur = this.snap?.at ?? (p.length === 2 && HOLD.includes(this.tool) ? this.where(p[1]) : undefined);
    if (!p.length || !cur) return [];
    const a = this.where(p[p.length - 1]);
    const line = (s: Vec2, e: Vec2): SketchCurve => ({ type: 'line', start_at: s, end_at: e });
    switch (this.tool) {
      case 'line':
        return [line(a, cur)];
      case 'image': {
        const [s, e] = pictureBox(a, cur, this.picture?.ratio ?? 1);
        return [line(s, [e[0], s[1]]), line([e[0], s[1]], e), line(e, [s[0], e[1]]), line([s[0], e[1]], s)];
      }
      case 'text': {
        const [s, e] = [this.where(p[0]), p.length > 1 ? this.where(p[1]) : cur];
        return ([[s, [e[0], s[1]]], [[e[0], s[1]], e], [e, [s[0], e[1]]], [[s[0], e[1]], s]] as Array<[Vec2, Vec2]>).map(([a, b]) => ({ ...line(a, b), construction: true }));
      }
      case 'rectCorner':
      case 'rectCenter': {
        const o = this.tool === 'rectCorner' ? a : ([2 * a[0] - cur[0], 2 * a[1] - cur[1]] as Vec2);
        const [x0, x1] = [Math.min(o[0], cur[0]), Math.max(o[0], cur[0])];
        const [y0, y1] = [Math.min(o[1], cur[1]), Math.max(o[1], cur[1])];
        return [line([x0, y0], [x1, y0]), line([x0, y0], [x0, y1]), line([x1, y0], [x1, y1]), line([x0, y1], [x1, y1])];
      }
      case 'circle':
        return [{ type: 'circle', center_at: a, radius: dist2(a, cur) }];
      case 'polygon':
      case 'polygonOuter': {
        const c = this.where(p[0]);
        const rim = p.length > 1 ? p[1].at : cur;
        const n = this.sideCount();
        const step = (Math.PI * 2) / n;
        const inner = this.tool === 'polygon';
        const r = dist2(c, rim) / (inner ? Math.cos(step / 2) : 1);
        const a0 = Math.atan2(rim[1] - c[1], rim[0] - c[0]) + (inner ? step / 2 : 0);
        const v = Array.from({ length: n }, (_, i): Vec2 => [c[0] + r * Math.cos(a0 + i * step), c[1] + r * Math.sin(a0 + i * step)]);
        return [{ type: 'circle', center_at: c, radius: dist2(c, rim), construction: true }, ...v.map((q, i) => line(q, v[(i + 1) % n]))];
      }
      case 'lineMid':
        return [line(cur, [2 * a[0] - cur[0], 2 * a[1] - cur[1]])];
      case 'rectAligned': {
        if (p.length === 1) return [line(a, cur)];
        const [q0, q1] = [this.where(p[0]), this.where(p[1])];
        const u = norm2(sub2(q1, q0));
        const n: Vec2 = [-u[1], u[0]];
        const h = dot2(sub2(cur, q0), n);
        if (Math.abs(h) < 1e-6) return [line(q0, q1)];
        const [q2, q3] = [add2(q1, n, h), add2(q0, n, h)];
        return [line(q0, q1), line(q1, q2), line(q2, q3), line(q3, q0)];
      }
      case 'circle3': {
        const arc = p.length === 2 ? arcThrough(p[0].at, cur, p[1].at) : null;
        if (arc) return [{ type: 'circle', center_at: arc.center_at, radius: arc.radius }];
        const b = p.length === 2 ? p[1].at : cur;
        const c = p[0].at;
        return [{ type: 'circle', center_at: [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2], radius: dist2(b, c) / 2 }];
      }
      case 'ellipse': {
        const c = this.where(p[0]);
        const m = p.length === 2 ? p[1].at : cur;
        if (dist2(c, m) < 1e-9) return [];
        return [{ type: 'ellipse', center_at: c, major_at: m, minor_radius: p.length === 2 && this.snap ? minorOf(c, m, cur) : dist2(c, m) / 2 }];
      }
      case 'arcElliptical': {
        const c = this.where(p[0]);
        const m = p.length > 1 ? this.where(p[1]) : cur;
        if (dist2(c, m) < 1e-9) return [];
        const through = p.length > 2 ? this.where(p[2]) : p.length === 2 && this.snap ? cur : null;
        const minor = through ? minorOf(c, m, through) : dist2(c, m) / 2;
        const oval: SketchCurve = { type: 'ellipse', center_at: c, major_at: m, minor_radius: minor, construction: true };
        if (p.length < 3) return [oval, { ...line(c, cur), construction: true }];
        if (!this.snap || Math.abs(this.turn.sum) < 1e-6) return [oval];
        return [oval, { type: 'path', points: ovalPiece(c, m, minor, this.where(p[2]), cur, this.turn.sum < 0) }];
      }
      case 'conic': {
        const s = this.where(p[0]);
        const e = p.length > 1 ? this.where(p[1]) : cur;
        const d = sub2(e, s);
        const up: Vec2 = d[0] < 0 ? [d[1], -d[0]] : [-d[1], d[0]];
        const apex = p.length > 1 && this.snap ? cur : add2([(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], up, 0.5);
        return dist2(s, e) < 1e-9 ? [] : [{ type: 'conic', start_at: s, end_at: e, apex_at: apex, rho: 0.5 }];
      }
      case 'arcTangent': {
        const from = this.detail && outward(this.detail, a);
        const arc = from && tangentArc(a, from.dir, cur);
        return arc ? [arc] : [line(a, cur)];
      }
      case 'arcCenter': {
        const c = this.where(p[0]);
        if (p.length === 1) {
          return [
            { type: 'circle', center_at: c, radius: dist2(c, cur), construction: true },
            { ...line(c, cur), construction: true },
          ];
        }
        if (!this.snap || Math.abs(this.turn.sum) < 1e-6) return [];
        const r = dist2(c, a);
        const e = add2(c, norm2(sub2(cur, c)), r);
        return [{ type: 'arc', center_at: c, radius: r, start_at: this.turn.sum > 0 ? a : e, end_at: this.turn.sum > 0 ? e : a }];
      }
      case 'arc3pt': {
        if (p.length === 1) return [line(a, cur)];
        const arc = arcThrough(p[0].at, cur, p[1].at);
        return arc ? [arc] : [line(p[0].at, p[1].at)];
      }
      default:
        return [];
    }
  }

  /** Points worth showing while drawing, besides the ends of the curves. */
  draftPoints(): Vec2[] {
    const p = this.points;
    if (threads(this.tool)) return p.map((s) => this.where(s));
    if (!p.length || (!this.snap && p.length < 2)) return [];
    if (this.tool === 'circle3') return p.map((s) => s.at);
    if (['lineMid', 'polygon', 'polygonOuter', 'ellipse'].includes(this.tool)) return [this.where(p[0])];
    if (this.tool === 'arcCenter' && p.length === 2) return p.map((s) => this.where(s));
    if (this.tool === 'arcElliptical') return [this.where(p[0]), ...(p.length > 2 ? [this.where(p[2])] : [])];
    if (this.tool === 'conic') return this.draft().flatMap((c) => (c.apex_at ? [c.apex_at] : []));
    if (this.tool === 'arcTangent') return this.draft().flatMap((c) => (c.center_at ? [c.center_at] : []));
    return [];
  }

  /** Where the number of a polygon's sides is shown, pointing away from its centre. */
  sideHandle(): { at: Vec2; dir: Vec2; count: number } | null {
    if (!this.counting) return null;
    const [c, v] = this.points.map((s) => s.at);
    return { at: v, dir: norm2(sub2(v, c)), count: this.sideCount() };
  }

  /** Sizes shown while drawing, before anything is committed. */
  draftDims(): Array<{ shape: DimShape; text: Vec2 }> {
    const curves = this.draft();
    const sized = (c: SketchCurve | undefined, more: Omit<PendingDim, 'curve'>) => {
      const s = c && sizeOf(c, this.px, { ...more, away: more.across ? this.draftMiddle(curves) : undefined });
      return s && s.shape.value > 1e-6 ? [s] : [];
    };
    switch (this.tool) {
      case 'lineMid':
        return sized(curves[0], { drawn: true });
      case 'rectAligned':
        return curves.length === 1 ? sized(curves[0], { drawn: true }) : curves.slice(0, 2).flatMap((c) => sized(c, { across: '-' }));
      case 'circle3':
        return sized(curves[0], { rim: [-1, 0] });
      case 'polygon':
      case 'polygonOuter':
      case 'arcCenter':
        if (this.tool === 'arcCenter' && this.points.length === 2) {
          const [c, a] = this.points.map((s) => this.where(s));
          return sized({ type: 'arc', center_at: c, radius: dist2(c, a) }, {});
        }
        return sized(curves[0] && this.tool === 'arcCenter' ? { ...curves[0], type: 'arc' } : curves[0], {});
      case 'arcTangent':
        return sized(curves[0]?.type === 'arc' ? curves[0] : undefined, { middle: true });
      case 'arcElliptical':
      case 'ellipse': {
        const e = curves[0];
        if (!e || this.points.length > 2) return [];
        const c = e.center_at!;
        const u = sub2(e.major_at as Vec2, c);
        const n = norm2(u);
        const minor = Number(e.minor_radius);
        const axis = (d: Vec2): SketchCurve => ({ type: 'line', start_at: add2(c, d, -1), end_at: add2(c, d, 1) });
        return [
          ...sized(axis(u), { middle: true }),
          ...(this.points.length > 1 ? sized(axis([-n[1] * minor, n[0] * minor]), { middle: true }) : []),
        ];
      }
    }
    const count = ({ line: 1, rectCorner: 2, rectCenter: 2, circle: 1 } as Partial<Record<SketchTool, number>>)[this.tool] ?? 0;
    // Right after the first click the curve has no size yet, so nothing to show.
    const rim = this.snap && this.points.length ? norm2(sub2(this.snap.at, this.where(this.points[0]))) : undefined;
    return curves.slice(0, count).flatMap((c) => sized(c, { drawn: this.tool === 'line', rim }));
  }
  private draftMiddle(curves: SketchCurve[]): Vec2 {
    const pts = curves.flatMap((c) => (c.start_at ? [c.start_at] : []));
    return [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length];
  }
  private pendingSize(d: PendingDim, c: SketchCurve, placed = Boolean(d.drawn && !d.flip)) {
    const far = d.across ? linePair(this.curve(d.across) ?? {}) : null;
    const away: Vec2 | undefined = far ? [(far[0][0] + far[1][0]) / 2, (far[0][1] + far[1][1]) / 2] : undefined;
    return sizeOf(d.flip ? { ...c, start_at: c.end_at, end_at: c.start_at } : c, this.px, { ...d, placed, away });
  }

  pendingDims(): Array<{ curve: string; shape: DimShape; text: Vec2 }> {
    return this.pending.flatMap((d) => {
      const c = this.curve(d.curve);
      const s = c && this.pendingSize(d, c);
      return s ? [{ curve: d.curve, ...s }] : [];
    });
  }

  /** Enter in a size box: applies it and moves on to the next one. */
  applyPending() {
    const cur = this.pending[0];
    if (!cur) return;
    const size = this.pendingDims()[0];
    const value = this.typed ?? (size ? bare(size.shape.value, 5) : '');
    this.typed = null;
    this.pending = this.pending.slice(1).map((d) => (d.then ? { curve: d.then } : d));
    this.emit();
    void this.enqueue(async () => {
      const c = this.curve(cur.curve);
      if (!c || !value.trim()) return;
      const size = lengthOf(value) ?? 0;
      const far = this.pendingSize(cur, c.type === 'circle' && size > 0 ? { ...c, radius: size / 2 } : c, true);
      await this.setSize({ entities: [cur.curve], value: withUnit(value), text_at: far && clearPlace(this.detail!, far.shape, far.text, this.px) });
    });
  }

  /* -------------------------------------------------------------- changing curves */

  private curveAt(x: number, y: number, but?: SketchCurve): { c: SketchCurve; at: Vec2 } | null {
    const hit = this.basis!.hit(this.rig.ray(x, y).ray);
    if (!hit) return null;
    let best: { c: SketchCurve; at: Vec2; d: number } | null = null;
    // An offset can also follow the outline of the sketch's own face.
    const outline = this.tool === 'offset' || this.tool === 'slot';
    for (const c of this.detail!.curves || []) {
      const q = c.id !== but?.id && (!this.only || (this.isOwn(this.only) && this.only.ref === String(c.id))) && (editable(c) || (outline && isImprint(c))) && closestOnCurve(c, hit);
      if (!q) continue;
      const s = this.screen(q.at);
      const d = Math.hypot(s.x - x, s.y - y) + (isImprint(c) ? 0.5 : 0);
      if (d < CURVE_PX && (!best || d < best.d)) best = { c, at: q.at, d };
    }
    return best;
  }

  private cornerUnder(x: number, y: number): { ref: string; at: Vec2 } | null {
    let best: { ref: string; at: Vec2; d: number } | null = null;
    for (const p of this.detail!.points || []) {
      if (!p.at) continue;
      const s = this.screen(p.at);
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < POINT_PX && (!best || d < best.d) && this.corner(p.at)) best = { ref: String(p.id), at: p.at, d };
    }
    return best;
  }

  private hoverModify(x: number, y: number) {
    this.hoverRef = null;
    this.hoverAt = null;
    this.hoverItem = null;
    this.snap = null;
    if (!this.detail || this.tool === 'trim') return;
    if (this.tool === 'mirror') {
      const t = this.mirrorable(x, y);
      if (t?.item) this.hoverItem = t.item;
      else if (t?.at) this.hoverAt = t.at;
      else this.hoverRef = t?.ref ?? null;
      return;
    }
    if (this.tool === 'sketchFillet' || this.tool === 'sketchChamfer') {
      this.hoverAt = this.cornerUnder(x, y)?.at ?? null;
      const c = this.hoverAt ? null : this.curveAt(x, y);
      this.hoverRef = c && this.cuttable(c.c) ? String(c.c.id) : null;
      return;
    }
    const hit = this.curveAt(x, y, this.extending?.curve);
    if (this.extending) {
      this.hoverRef = hit ? String(hit.c.id) : null;
      const p = this.stretch();
      if (hit && p?.met) this.snap = { at: p.to, ref: String(hit.c.id), kind: 'curve', guides: [] };
      return;
    }
    if (!hit) {
      if (this.tool === 'offset' || this.tool === 'slot') this.hoverItem = this.edgeUnder(x, y);
      return;
    }
    if (this.tool === 'extend') {
      const end = freeEnd(this.detail, hit.c, hit.at);
      if (!end) return;
      this.hoverAt = end.at;
    } else if (this.tool === 'split') this.hoverAt = hit.at;
    else if (this.tool === 'splinePoint') {
      if (!this.takesPoint(hit)) return;
      this.hoverAt = hit.at;
    }
    this.hoverRef = String(hit.c.id);
  }

  /** The extension under way, up to the cursor or the curve it is over. */
  private stretch() {
    if (!this.extending || !this.cursor) return null;
    return extension(this.extending, this.cursor, this.hoverRef ? this.curve(this.hoverRef) : null);
  }

  private clickModify(x: number, y: number) {
    this.cursor = this.basis!.hit(this.rig.ray(x, y).ray);
    this.hoverModify(x, y);
    if (this.tool === 'sketchFillet' || this.tool === 'sketchChamfer') {
      const k = this.cornerUnder(x, y);
      const half = this.picks.find((p) => p.curve);
      const rest = this.picks.filter((p) => !p.curve);
      if (!k) {
        const c = this.curveAt(x, y);
        if (!c || !this.cuttable(c.c)) this.picks = [];
        else if (!half) this.picks = [...rest, { ref: String(c.c.id), at: c.at, curve: c.c }];
        else if (half.ref === String(c.c.id)) this.picks = rest;
        else {
          const corner = cornerOf(half.curve!, half.at!, c.c, c.at);
          if (corner) this.picks = [...rest, { ref: `${half.ref}+${c.c.id}`, corner }];
          else this.host.hint('These two do not meet.');
        }
        return;
      }
      this.picks = rest;
      if (rest.some((p) => p.ref === k.ref)) this.picks = rest.filter((p) => p.ref !== k.ref);
      else this.picks = [...rest, k];
      return;
    }
    if (this.extending) {
      const end = this.extending;
      const p = this.stretch();
      const target = p?.met ? this.hoverRef : null;
      this.extending = null;
      this.snap = null;
      this.hoverRef = null;
      if (!p) return;
      void this.enqueue(async () => {
        await this.run('sketch.drag', { entity: end.ref, from: end.at, to: p.to });
        if (target) await this.run('sketch.constraint.coincident', { a: end.ref, b: target });
      });
      return;
    }
    if (this.tool === 'mirror') {
      const t = this.mirrorable(x, y);
      if (t && !this.axis) this.setAxis(t);
      else if (t) this.mirror([t.ref]);
      return;
    }
    const hit = this.curveAt(x, y);
    if (this.tool === 'transform') {
      if (hit) this.pickShift(hit.c);
      else this.makeShift();
      return;
    }
    if (patterns(this.tool)) {
      const p = this.looseAt(x, y);
      if (p) this.pickPattern(String(p.id), p.at!);
      else if (hit) this.pickPattern(String(hit.c.id));
      else this.makePattern();
      return;
    }
    if (this.tool === 'offset' || this.tool === 'slot') {
      const edge = hit ? null : this.edgeUnder(x, y);
      if (hit) this.pickOffset(hit.c);
      else if (edge)
        void this.enqueue(async () => {
          const c = this.curve(await this.hold(edge));
          if (c) this.pickOffset(c);
          this.emit();
        });
      // A click beside everything takes the slot as it is.
      else if (this.tool === 'slot') this.make();
      else this.picks = [];
      return;
    }
    if (!hit) return;
    this.hoverRef = null;
    this.hoverAt = null;
    if (this.tool === 'splinePoint') {
      if (this.takesPoint(hit)) void this.enqueue(() => this.addSplinePoint(hit.c, hit.at));
      return;
    }
    if (this.tool === 'extend') this.extending = freeEnd(this.detail!, hit.c, hit.at);
    else if (this.tool === 'trim') void this.enqueue(async () => void (await this.run('sketch.trim', { curve: hit.c.id, at: hit.at })));
    else {
      // A closed curve falls apart at two places: the first one waits for the second.
      const ref = String(hit.c.id);
      const first = this.picks.find((p) => p.ref === ref)?.at;
      const closed = hit.c.type === 'circle' || hit.c.type === 'ellipse' || Boolean(hit.c.periodic);
      if (closed && first && dist2(first, hit.at) < POINT_PX * this.px) return;
      this.picks = closed && !first ? [{ ref, at: hit.at }] : [];
      if (!this.picks.length) void this.enqueue(async () => void (await this.run('sketch.break', { curve: ref, points: first ? [first, hit.at] : [hit.at] })));
    }
  }

  /** A spline, away from the points it already has. */
  private takesPoint({ c, at }: { c: SketchCurve; at: Vec2 }) {
    return c.type === 'spline' && !isRound(c) && !c.link && !c.offset && !(!c.control && c.points_at?.some((p) => dist2(p, at) < POINT_PX * this.px));
  }
  private async addSplinePoint(c: SketchCurve, at: Vec2) {
    if (!c.control) {
      await this.run('sketch.spline.insert_point', { curve: c.id, at });
      return;
    }
    // A pulled curve keeps its shape when it gets one control point and one degree more.
    const p = c.points_at!;
    if (c.degree !== p.length - 1 || p.length > MAX_DEGREE) throw new Error('This curve cannot take another control point.');
    const ids = c.points!.map(String);
    const points = elevated(p).map((q, i) => (i === 0 ? ids[0] : i === p.length ? ids[p.length - 1] : q));
    await this.run('sketch.spline.control_point', { points, degree: p.length, control_polygon: true, construction: c.construction || undefined });
    await this.run('sketch.delete', { entities: [c.id] });
  }

  /* -------------------------------------------------------------- text */

  /** The text a curve belongs to, and the rectangle that carries it. */
  private textOf(ref: string) {
    const c = this.curve(ref);
    const link = c?.link && this.detail?.links?.find((l) => l.id === c.link && l.kind === 'text');
    return link ? this.textBox(link.id) : null;
  }
  private textBox(id: string) {
    const link = this.detail?.links?.find((l) => l.id === id);
    const base = link?.source.style?.path && this.curve(link.source.style.path);
    if (!link || !base) return null;
    const from = String(base.start);
    const beside = (this.detail!.curves || []).filter((c) => c !== base && c.type === 'line' && !c.link && [c.start, c.end].includes(from));
    const side = beside.find((c) => !c.helper);
    if (!side) return null;
    const up = side.start === from ? { id: String(side.end), at: side.end_at! } : { id: String(side.start), at: side.start_at! };
    return { link, base, side, diagonal: beside.find((c) => c.helper), from: base.start_at!, up, height: dist2(base.start_at!, up.at) };
  }
  /** How far the letters reach along their line, with the same air behind them as before them. */
  private textWidth(id: string, base: SketchCurve) {
    const u = norm2(sub2(base.end_at!, base.start_at!));
    const x = (this.detail!.curves || []).filter((c) => c.link === id).flatMap((c) => curvePoints(c).map((p) => dot2(sub2(p, base.start_at!), u)));
    return Math.max(...x) + Math.max(0, Math.min(...x));
  }
  /** Letters follow the height of their rectangle, whatever changed it. */
  private async fitTexts() {
    for (const l of this.detail?.links || []) {
      const box = l.kind === 'text' && this.textBox(l.id);
      if (box && Math.abs(box.height * CAPITALS - Number(l.source.height)) > 1e-4) await this.run('sketch.edit_text', { link: l.id, height: box.height * CAPITALS });
    }
  }
  /** Double-click on a letter. */
  editText(ref: string) {
    const box = this.textOf(ref);
    if (!box) return;
    const s = box.link.source;
    this.lettering = { link: box.link.id, text: String(s.text ?? ''), font: String(s.font ?? this.style.font), bold: Boolean(s.style?.bold), italic: Boolean(s.style?.italic) };
    this.emit();
  }
  cancelText() {
    this.lettering = null;
    this.points = [];
    this.emit();
  }
  writeText(v: Lettering) {
    const corners = this.points;
    this.cancelText();
    this.style = { font: v.font, bold: v.bold, italic: v.italic };
    const face = { text: v.text, font: v.font, bold: v.bold, italic: v.italic };
    void this.enqueue(async () => {
      if (v.link) {
        await this.run('sketch.edit_text', { link: v.link, ...face });
        const box = this.textBox(v.link);
        if (!box) return;
        // The rectangle becomes as long as the new words, and keeps its height.
        const ratio = (this.detail?.constraints || []).find((k) => k.helper && k.param && [k.a, k.b].some((i) => this.detail?.curves?.[i as number]?.id === box.diagonal?.id));
        if (!ratio) return;
        const width = this.textWidth(v.link, box.base);
        const [from, to] = [box.base.start_at!, box.base.end_at!];
        const u = norm2(sub2(to, from));
        await this.run('sketch.delete', { entities: [ratio.id] });
        await this.run('sketch.drag', { entity: box.base.end, from: to, to: add2(from, u, width) }).catch(() => {});
        await this.run('sketch.dimension', { entities: [box.base.id, box.diagonal!.id], value: slope(box.height, width), text_at: add2(add2(from, u, width / 2), sub2(box.up.at, from), 0.25), $held: true });
        return;
      }
      const [p, q] = corners.map((s) => this.where(s));
      const at: Vec2 = [Math.min(p[0], q[0]), Math.min(p[1], q[1])];
      const height = Math.abs(p[1] - q[1]);
      const { result } = await this.run('sketch.rectangle.two_point', { p0: at, p1: [Math.max(p[0], q[0]), at[1] + height], construction: true });
      const { corners: c, sides } = result;
      try {
        const link = String((await this.run('sketch.text', { ...face, at, path: sides.bottom, height: height * CAPITALS })).result.link);
        const width = this.textWidth(link, this.curve(sides.bottom)!);
        await this.run('sketch.drag', { entity: c.bottom_right, from: this.pointAt(c.bottom_right), to: [at[0] + width, at[1]] });
        const diagonal = (await this.run('sketch.line', { points: [c.bottom_left, c.top_right], construction: true, $held: true })).result.created.curves[0];
        await this.run('sketch.dimension', { entities: [sides.bottom, diagonal], value: slope(height, width), text_at: [at[0] + width / 2, at[1] + height / 4], $held: true });
      } catch (e) {
        await this.run('sketch.delete', { entities: Object.values(sides) }).catch(() => {});
        throw e;
      }
      await this.attach(corners[0], c[`${p[1] > q[1] ? 'top' : 'bottom'}_${p[0] > q[0] ? 'right' : 'left'}`]);
    });
  }
  async addPicture(path: string, [a, b]: [Vec2, Vec2], first: Snap) {
    const [x0, x1, y0, y1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    const made = await this.run('canvas.insert', { path, plane: this.detail!.plane, center: [(x0 + x1) / 2, (y0 + y1) / 2], width: x1 - x0, opacity: 1, frame: true });
    const { result } = made;
    let { detail } = made;
    let f = result.frame;
    const placed = detail?.points?.find((p) => p.id === f.bottom_left)?.at;
    if (!placed || dist2(placed, [x0, y0]) > 1e-3) {
      // On a face the engine takes the outline of the face for the frame, so the picture gets one of its own.
      const { corners } = (await this.run('sketch.rectangle.two_point', { p0: [x0, y0], p1: [x1, y1], construction: true, $held: true })).result;
      f = { ...corners, sketch: f.sketch };
      detail = (await this.run('canvas.edit', { canvas: result.canvas, anchor: { sketch: f.sketch, bottom_left: f.bottom_left, bottom_right: f.bottom_right, top_left: f.top_left } })).detail;
    }
    const base = detail?.curves?.find((c) => c.start === f.bottom_left && c.end === f.bottom_right);
    const corner = detail?.curves?.find((c) => c.start === f.bottom_right)?.end;
    if (!base || !corner) return;
    // It stays level and keeps its proportions.
    await this.run('sketch.constraint.horizontal', { line: base.id }).catch(() => {});
    const diagonal = (await this.run('sketch.line', { points: [f.bottom_left, corner], construction: true, $held: true })).result.created.curves[0];
    await this.run('sketch.dimension', { entities: [base.id, diagonal], value: slope(y1 - y0, x1 - x0), text_at: [(x0 + x1) / 2, y0 + (y1 - y0) / 4], $held: true });
    const near = [f.bottom_left, f.bottom_right, corner, f.top_left].map(String).find((id) => dist2(this.pointAt(id)!, first.at) < 1e-6);
    await this.attach(first, near);
  }
  /** Curves of a file, ready to be moved, turned and scaled. */
  insertDrawing(path: string) {
    return this.enqueue(async () => {
      const before = new Set((this.detail?.curves || []).map((c) => c.id));
      await this.run(/\.svg$/i.test(path) ? 'sketch.insert_svg' : 'sketch.insert_dxf', { path });
      const made = (this.detail?.curves || []).filter((c) => !before.has(c.id) && editable(c)).map((c) => String(c.id));
      if (!made.length) throw new Error('The file has nothing a sketch can hold.');
      this.preset = made;
      this.host.setTool('transform');
    });
  }
  /** Deletes things of the sketch. An offset that loses its size stays an offset, at whatever distance the rest gives it. */
  remove(refs: string[], gesture?: string) {
    return this.enqueue(async () => {
      const { constraints = [], curves = [] } = this.detail!;
      const sizes = constraints.filter((k) => k.type === 'offset_distance' && !refs.includes(String(k.output)));
      const gone = new Set(sizes.filter((k) => refs.includes(String(k.id))).map((k) => k.param));
      const freed = sizes.filter((k) => gone.has(k.param) && k.output != null);
      const chains = freed.map((k) => {
        const chain = curves.filter((c) => c.id === k.output);
        for (let i = 0; i < chain.length; i++) chain.push(...curves.filter((c) => !c.helper && !chain.includes(c) && endsOf(c).some((p) => endsOf(chain[i]).includes(p))));
        return chain;
      });
      const dropped = this.dropped(refs);
      if (dropped.length) await this.run('sketch.construction', { curves: dropped.filter((r) => this.curve(r)), points: dropped.filter((r) => !this.curve(r)), value: true, $dropped: true });
      const rest = refs.filter((r) => !dropped.includes(r) && !gone.has(sizes.find((k) => String(k.id) === r)?.param));
      if (rest.length) await this.run('sketch.delete', { entities: this.whole(rest) });
      for (const chain of chains) await this.unbind(chain);
    }, gesture);
  }
  /**
   * Holds an offset by ordinary constraints. The engine places a copy after its original and nothing else can move it,
   * so an offset without a size, or one whose original depends on where the copy ends up, needs this.
   */
  private async unbind(chain: SketchCurve[]) {
    const { constraints = [], curves = [] } = this.detail!;
    const source = (c: SketchCurve) =>
      curves.find((o) => !chain.includes(o) && (c.center ? o.center === c.center : constraints.some((k) => k.type === 'parallel' && curves[Number(k.b)] === c && curves[Number(k.a)] === o)));
    const from = new Map(chain.map((c) => [c, source(c)]));
    // The engine lets go of an offset altogether; only its lines stay parallel.
    await this.run('sketch.offset.break', { curve: chain[0].id });
    for (const c of chain) if (c.center && from.get(c)) await this.run('sketch.constraint.concentric', { a: from.get(c)!.id, b: c.id });
    for (const [i, a] of chain.entries()) for (const b of chain.slice(i + 1)) if (smooth(a, b)) await this.run('sketch.constraint.tangent', { a: a.id, b: b.id }).catch(() => {});
    // The ends of an open chain stay straight across from the ends of the original.
    for (const c of chain) {
      const o = from.get(c);
      for (const k of ['start', 'end'] as const) {
        const [p, at] = [c[k], c[`${k}_at`]];
        if (!o || !p || !at || chain.some((x) => x !== c && endsOf(x).includes(String(p)))) continue;
        const near = o.start_at && o.end_at && dist2(at, o.start_at) < dist2(at, o.end_at) ? o.start : o.end;
        const line = (await this.run('sketch.line', { points: [near, p], construction: true, $held: true })).result.created?.curves?.[0];
        if (!line) continue;
        if (o.center) await this.run('sketch.constraint.coincident', { a: o.center, b: line, $held: true });
        else await this.run('sketch.constraint.perpendicular', { a: o.id, b: line, $held: true });
      }
    }
    return from;
  }

  /**
   * Copies of a pattern that go while others stay. The engine would end the pattern with any of them,
   * so they only become invisible.
   */
  private dropped(refs: string[]): string[] {
    const { constraints = [], curves = [], points = [], patterns: made = [] } = this.detail!;
    const name = (i: unknown) => String(points[Number(i)]?.id);
    const ends = (c: SketchCurve) => (c.start ? [c.start, c.end] : [c.center]).map(String);
    const held = constraints.filter((k) => k.type === 'pattern_point');
    return made.flatMap((p) => {
      const from = new Set([...p.source, ...curves.filter((c) => p.source.includes(String(c.id))).flatMap(ends)]);
      const next = (of: Set<string>) => held.filter((k) => of.has(name(k.p))).map((k) => name(k.q));
      const to = new Set(next(from));
      // The second direction copies the whole row.
      if (p.rows) for (const q of next(to)) to.add(q);
      const copies = curves.filter((c) => !c.helper && !p.source.includes(String(c.id)) && ends(c).every((e) => to.has(e))).map((c) => String(c.id));
      copies.push(...this.loosePoints().map((q) => String(q.id)).filter((q) => to.has(q)));
      const out = copies.filter((c) => refs.includes(c));
      return out.length < copies.length ? out : [];
    });
  }

  /** Letters are deleted with their whole text. */
  whole(refs: string[]): string[] {
    const out = new Set(refs);
    for (const ref of refs) {
      const box = this.textOf(ref);
      if (!box) continue;
      const far = [String(box.base.end), box.up.id];
      for (const c of this.detail!.curves || []) {
        if (c.link === box.link.id || c === box.base || c === box.side || c === box.diagonal || (c.type === 'line' && !c.link && far.some((f) => c.start === f || c.end === f) && c.construction)) out.add(String(c.id));
      }
    }
    return [...out];
  }

  /* -------------------------------------------------------------- transform */

  private pickShift(c: SketchCurve) {
    const box = this.textOf(String(c.id));
    if (box) c = box.base;
    const ref = String(c.id);
    this.picks = this.picks.some((p) => p.ref === ref) ? this.picks.filter((p) => p.ref !== ref) : [...this.picks, { ref, curve: c }];
    const first = this.picks[0] && this.curve(this.picks[0].ref);
    const origin = first && (first.start_at ?? first.center_at ?? curvePoints(first)[0]);
    this.shift = origin ? (this.shift ? { ...this.shift, origin } : { origin, base: STILL, now: STILL, from: origin }) : null;
  }

  /** What the picked curves become, and where the handles are. */
  shiftView(): { curves: SketchCurve[]; at: Vec2; angle: number } | null {
    const s = this.shift;
    if (!s) return null;
    const lines = new Set(this.picks.map((p) => p.ref));
    // A text goes where its line goes.
    const letters = (this.detail?.links || []).filter((l) => lines.has(l.source.style?.path ?? '')).map((l) => l.id);
    const curves = (this.detail?.curves || []).filter((c) => lines.has(String(c.id)) || (c.link && letters.includes(c.link)));
    return { curves: s.now === STILL ? [] : shifted(curves, s.now, s.origin), at: add2(s.origin, s.now.move), angle: s.now.angle };
  }
  grabShift(grip: ShiftGrip, from: Vec2) {
    if (!this.shift) return;
    this.tally = null;
    this.held = grip;
    this.shift = { ...this.shift, base: this.shift.now, from };
    this.emit();
  }
  dragShift(grip: ShiftGrip, to: Vec2, done: boolean) {
    const s = this.shift;
    if (!s) return;
    const { now, value } = dragged(s.base, grip, s.origin, s.from, to);
    this.shift = { ...s, now };
    if (grip !== 'free') {
      const text = grip === 'turn' ? `${fmt(value)} deg` : grip === 'scale' ? fmt(value, 8) : len(value);
      this.askShift(grip, value, text);
    }
    if (done) this.held = null;
    this.emit();
  }
  /** A handle was clicked without moving it: the click is for the curve below it. */
  letGo(x: number, y: number) {
    this.held = null;
    const hit = this.curveAt(x, y);
    if (hit) this.pickShift(hit.c);
    this.emit();
  }
  /** The number belonging to a handle, until something else is done. */
  private askShift(grip: ShiftGrip, value: number, text: string) {
    const s = this.shift!;
    const [x, y] = axesOf(s.now);
    const [gx, gy] = GRIPS[grip];
    const at = add2(add2(add2(s.origin, s.now.move), x, (gx + (grip === 'x' ? 30 : 0)) * this.px), y, (gy + (grip === 'x' ? 0 : 24)) * this.px);
    this.tally = {
      id: `shift:${grip}:${this.held ? 'live' : ''}`,
      value: text,
      at,
      apply: (typed) => {
        const v = grip === 'turn' || grip === 'scale' ? numberOf(typed) : signedLength(typed);
        if (v == null || (grip === 'scale' && v <= 0)) return this.host.error('Enter a number.');
        if (this.shift && Math.abs(v - value) > 5e-4) this.shift = { ...this.shift, now: applied(this.shift.base, grip, v) };
      },
    };
  }
  private makeShift() {
    const s = this.shift;
    const texts = (this.detail?.links || []).filter((l) => this.picks.some((p) => p.ref === l.source.style?.path));
    const entities = [...new Set([...this.picks.map((p) => p.ref), ...texts.flatMap((l) => {
      const letter = this.detail!.curves!.find((c) => c.link === l.id);
      return letter ? this.whole([String(letter.id)]).filter((id) => !this.curve(id)?.link) : [];
    })])];
    this.picks = [];
    this.shift = null;
    this.tally = null;
    this.host.setTool('select');
    if (!s || s.now === STILL) return;
    const { now, origin } = s;
    void this.enqueue(async () => void (await this.run('sketch.transform', { entities, factor: now.scale, angle: (now.angle * 180) / Math.PI, center: origin, translate: now.move })));
  }

  /* -------------------------------------------------------------- conics */

  /** Where the note about a conic's shape goes by itself. */
  rhoAt(c: SketchCurve): Vec2 {
    const tip = middleAt(c);
    const placed = this.detail?.dimText?.[`rho:${c.id}`];
    if (placed) return placed;
    const base: Vec2 = [(c.start_at![0] + c.end_at![0]) / 2, (c.start_at![1] + c.end_at![1]) / 2];
    return add2(tip, norm2(sub2(tip, base)), 90 * this.px);
  }
  editRho(id: string) {
    const c = this.curve(id);
    if (!c) return;
    this.box = { mode: 'rho', curve: id, at: this.rhoAt(c), value: fmt(c.rho ?? 0.5) };
    this.emit();
  }
  /** The engine has no way to change a conic's shape, so it is laid again on the same points. */
  private async setRho(id: string, text: string) {
    const c = this.curve(id);
    const rho = numberOf(text);
    if (rho == null || rho <= 0 || rho >= 1) throw new Error('Rho has to be between 0 and 1.');
    if (!c || Math.abs(rho - (c.rho ?? 0.5)) < 1e-9) return;
    await this.run('sketch.conic', { start: c.start, end: c.end, apex: c.apex, rho, construction: c.construction || undefined });
    await this.run('sketch.delete', { entities: [id] });
  }

  /** First the mirror line, which may be a plane or an edge of the model; then every curve or point clicked is mirrored at once. */
  private mirrorable(x: number, y: number): DimPick | null {
    if (this.axis) {
      const near = this.looseAt(x, y);
      if (near) return { ref: String(near.id), at: near.at };
    }
    const c = this.curveAt(x, y)?.c;
    if (c && this.axis) return String(c.id) === this.axis.ref ? null : { ref: String(c.id), curve: c };
    const line = c && linePair(c);
    if (line) return { ref: String(c.id), curve: c, line };
    const item = this.axis || c ? null : this.beyond(x, y);
    const p = item && this.asPick(item);
    return p?.line ? p : null;
  }
  private setAxis(p: DimPick) {
    this.axis = p;
    this.picks = [p];
    this.hoverItem = null;
    this.host.hint('Select entities to be mirrored.');
  }
  private mirror(entities: string[]) {
    const axis = this.axis!;
    const list = entities.filter((ref) => ref !== axis.ref);
    this.picks = [];
    if (list.length) void this.enqueue(async () => void (await this.run('sketch.mirror', { entities: list, line: axis.item ? await this.hold(axis.item) : axis.ref })));
  }

  /** Points that are not the end or the middle of a curve. */
  private loosePoints() {
    const d = this.detail!;
    const hidden = hiddenPoints(d);
    const used = new Set((d.curves || []).filter((c) => !c.helper).flatMap((c) => [c.start, c.end, c.center, ...(c.points || [])].map(String)));
    return (d.points || []).filter((p) => p.at && !p.link && String(p.id) !== 'origin' && !hidden.has(String(p.id)) && !used.has(String(p.id)));
  }
  private looseAt(x: number, y: number) {
    return this.loosePoints().find((p) => {
      if (this.only && !(this.only.kind === 'sketchPoint' && this.isOwn(this.only) && this.only.ref === String(p.id))) return false;
      const s = this.screen(p.at!);
      return Math.hypot(s.x - x, s.y - y) < POINT_PX;
    });
  }
  /** Tools that work on what a box is drawn around. */
  get boxes() {
    return (this.tool === 'mirror' && Boolean(this.axis)) || patterns(this.tool) || this.tool === 'transform';
  }
  /** What lies in a box on the screen, or, when it was drawn to the left, touches it. */
  inBox(b: Box): { curves: string[]; points: string[] } {
    const d = this.detail;
    if (!d || !this.basis) return { curves: [], points: [] };
    const curves = (d.curves || []).filter((c) => editable(c) && !c.link && boxed(curvePoints(c).map((p) => this.screen(p)), b));
    const hidden = hiddenPoints(d);
    const points = (d.points || []).filter((p) => p.at && !p.link && String(p.id) !== 'origin' && !hidden.has(String(p.id)) && boxed([this.screen(p.at)], b));
    return { curves: curves.map((c) => String(c.id)), points: points.map((p) => String(p.id)) };
  }
  /** A box was drawn while one of the tools that take curves is on. */
  takeBox(b: Box) {
    const { curves, points } = this.inBox(b);
    if (this.tool === 'mirror') {
      const loose = new Set(this.loosePoints().map((p) => String(p.id)));
      this.mirror([...curves, ...points.filter((p) => loose.has(p))]);
    } else for (const ref of curves) if (!this.picks.some((p) => p.ref === ref)) patterns(this.tool) ? this.pickPattern(ref) : this.pickShift(this.curve(ref)!);
    if (patterns(this.tool)) for (const p of this.loosePoints()) if (points.includes(String(p.id)) && !this.picks.some((q) => q.ref === String(p.id))) this.pickPattern(String(p.id), p.at!);
    this.emit();
  }

  /** A slot is an offset to both sides with an arc round each end. */
  async makeSlot(picked: SketchCurve[], size: number, text = len(size)) {
    // Undo may have taken away what was picked.
    const curves = picked.map((c) => this.curve(String(c.id))).filter((c): c is SketchCurve => Boolean(c));
    for (const chain of chainsOf(curves)) await this.layBoth(chain, halved(text), this.construction, size / 2);
  }
  /** Lays both sides and the round ends along a chain. Returns the id of the size. */
  private async layBoth(chain: Run[], half: string, construction: boolean, radius?: number): Promise<string | undefined> {
    const open = Boolean(chain[0].c.start_at) && slotCaps(chain, 1).length > 0;
    // Ends that are held where the offset puts them would hold the curve in the middle as well once an arc
    // goes round it: it could not be turned or dimensioned any more. So they are free, and tangent to the arc.
    const free = open && chain.every((r) => r.c.type === 'line' || r.c.type === 'arc');
    const { result } = await this.direct('sketch.offset', {
      curves: chain.map((r) => r.c.id),
      distance: half,
      chain: false,
      symmetric: true,
      free_ends: free || undefined,
      construction: construction || undefined,
    });
    const size: string | undefined = result.created?.dimensions?.[0];
    const r = radius ?? Math.abs(Number(this.detail?.constraints?.find((k) => String(k.id) === size)?.value));
    const sides = (result.created?.curves || []) as string[];
    const ends = sides.flatMap((id) => [this.curve(id)?.start, this.curve(id)?.end]).filter(Boolean).map(String);
    for (const { curve, center } of open ? slotCaps(chain, r) : []) {
      // How a spline leaves its end is only known roughly, but no other end of the sides is anywhere near.
      const near = (at: Vec2) => {
        const all = ends.map((id) => ({ id, d: dist2(this.pointAt(id) ?? [Infinity, 0], at) })).sort((a, b) => a.d - b.d);
        return all[0]?.d < r / 4 ? all[0].id : undefined;
      };
      const [start, end] = [near(curve.start_at!), near(curve.end_at!)];
      if (!start || !end) continue;
      const cap = (await this.direct('sketch.arc.center_point', { center, start, end, construction: construction || undefined })).result.created?.curves?.[0];
      if (!free || !cap) continue;
      for (const p of [start, end]) {
        const side = sides.find((id) => [this.curve(id)?.start, this.curve(id)?.end].map(String).includes(p));
        if (side) await this.direct('sketch.constraint.tangent', { a: side, b: String(cap) });
      }
    }
    if (!free) await this.loosen();
    return size;
  }

  /** An edge of the model for Offset and Slot. */
  private edgeUnder(x: number, y: number) {
    const item = this.beyond(x, y);
    return item?.kind === 'edge' ? item : null;
  }

  private pickOffset(c: SketchCurve) {
    const ref = String(c.id);
    const picks = this.picks.some((p) => p.ref === ref) ? this.picks.filter((p) => p.ref !== ref) : [...this.picks, { ref, curve: c }];
    if (this.tool === 'offset' && picks.length > 1 && !chainOf(picks.map((p) => p.curve!))) {
      this.host.error('Can only offset a single chain at once.');
      return;
    }
    if (!this.picks.length) this.side = outerSide(this.detail!, c, this.cursor);
    this.picks = picks;
  }

  /* -------------------------------------------------------------- from the model */

  /** A click with Use, Intersection or Mesh section. */
  bring(item: SelectionItem, by: SketchTool = this.tool) {
    const { body } = item;
    if (by === 'meshSection') {
      if (body) void this.enqueue(async () => void (await this.run('sketch.fit_curves_to_section', { body })));
      return;
    }
    const use = by === 'use';
    const ref = modelRef(item);
    if (!ref) return;
    void this.enqueue(async () => {
      try {
        const { result } = await this.run(use ? 'sketch.project' : 'sketch.intersect', { refs: [ref] });
        if (result.already_projected?.length) await this.adopt(item, null);
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        // The outline of the sketch's own face is there from the start.
        if (/already projected/.test(text)) await this.adopt(item, text.match(/reference (j\d+)/)?.[1] ?? null);
        else throw new Error(use ? 'Could not project the selected entities into the current sketch.' : 'The selected entities do not cross the sketch plane.');
      }
    });
  }
  private async adopt(item: SelectionItem, link: string | null) {
    const id = this.detail?.id ?? this.detail?.sketch;
    const outline = (this.detail?.curves || []).filter((c) => isImprint(c) && (!link || c.link === link));
    const at = item.kind === 'face' || !item.point ? null : this.basis!.to2(toThree(item.point));
    const mine = at ? outline.filter((c) => (closestOnCurve(c, at)?.d ?? 1) < 0.02).slice(0, 1) : outline;
    if (id != null && mine.length) await this.host.adopt(Number(id), mine.map((c) => String(c.id)));
  }

  /* -------------------------------------------------------------- patterns */

  private pickPattern(ref: string, at?: Vec2) {
    this.picks = this.picks.some((p) => p.ref === ref) ? this.picks.filter((p) => p.ref !== ref) : [...this.picks, at ? { ref, at } : { ref, curve: this.curve(ref)! }];
    this.pattern = this.picks.length ? this.pattern ?? newPattern() : null;
  }

  /** The middle of what is picked for a pattern. */
  private patternFrom() {
    return middleOfAll(this.picks.flatMap((p): SketchCurve[] => (p.at ? [{ type: 'line', start_at: p.at, end_at: p.at } as SketchCurve] : [this.curve(p.ref)!].filter(Boolean))));
  }

  patternView(): PatternView | null {
    const d = this.pattern;
    const curves = this.picks.map((p) => this.curve(p.ref)).filter((c): c is SketchCurve => Boolean(c));
    const from = this.patternFrom();
    if (!d || !from) return null;
    const { px } = this;
    const circular = this.tool === 'patternCircular';
    const labels = countLabels(circular, d.counts, d.steps, from, d.center.at, px, 'n');
    const base = { copies: copies(curves, circular, d), labels };
    if (circular) {
      const c = d.center.at;
      const r = dist2(from, c);
      const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
      const sweep = sweepOf(d);
      const end = turned(from, c, -sweep);
      const out = r > 1e-6 ? norm2(sub2(end, c)) : ([0, 1] as Vec2);
      return {
        ...base,
        axes: [{ type: 'circle', center_at: c, radius: r, construction: true }],
        dims: [],
        squares: [{ grip: null, at: from }, { grip: 'center', at: c }],
        arrows: [{ grip: 'sweep', at: add2(end, out, 36 * px), dir: [out[1], -out[0]] }],
        fan: { c, r, a0, sweep, measured: this.held === 'sweep' },
      };
    }
    const ways = ([0, 1] as const).map((way) => {
      const u: Vec2 = way ? [0, 1] : [1, 0];
      const to = add2(from, u, d.steps[way]);
      const dir: Vec2 = d.steps[way] < 0 ? [-u[0], -u[1]] : u;
      return { way, u, to, dir, on: way === 0 || d.counts[1] > 1 };
    });
    return {
      ...base,
      axes: ways.filter((w) => w.on).map((w) => ({ type: 'line', start_at: from, end_at: w.to, construction: true })),
      dims: ways.filter((w) => w.on).map((w) => ({ way: w.way, shape: { kind: 'linear', a: from, b: w.to, u: w.u, value: Math.abs(d.steps[w.way]) }, text: spacingText(from, w.to, w.way === 1, px) })),
      squares: [{ grip: null, at: from }, ...ways.map((w) => ({ grip: `step${w.way}` as const, at: w.to }))],
      arrows: ways.map((w) => ({ grip: `step${w.way}` as const, at: w.to, dir: w.dir })),
      fan: null,
    };
  }

  /** A handle of the pattern was dragged to here. */
  dragPattern(grip: string, to: Vec2, done: boolean) {
    const d = this.pattern;
    const from = this.patternFrom();
    if (!d || !from) return;
    this.held = done ? null : grip;
    if (grip === 'center') {
      const near = (at: Vec2) => dist2(at, to) < POINT_PX * this.px;
      const hidden = hiddenPoints(this.detail!);
      const hit = (this.detail!.points || []).find((p) => p.at && String(p.id) !== 'origin' && !hidden.has(String(p.id)) && near(p.at));
      const center = near([0, 0]) ? { at: [0, 0] as Vec2, ref: 'origin' } : hit ? { at: hit.at!, ref: String(hit.id) } : { at: to, ref: to };
      this.pattern = { ...d, center };
    } else if (grip === 'sweep') {
      const angle = (p: Vec2) => Math.atan2(p[1] - d.center.at[1], p[0] - d.center.at[0]);
      const sweep = (angle(from) - angle(to) + Math.PI * 4) % (Math.PI * 2);
      const even = (Math.PI * 2 * (d.counts[0] - 1)) / d.counts[0];
      // Near the original, or near where a full turn puts the last copy, they spread evenly.
      const full = sweep < 0.09 || sweep > Math.PI * 2 - 0.09 || Math.abs(sweep - even) < 0.03;
      this.pattern = { ...d, sweep: full ? null : sweep };
    } else {
      const way = grip === 'step1' ? 1 : 0;
      const steps: [number, number] = [...d.steps];
      const v = Number((to[way] - from[way]).toFixed(3));
      if (Math.abs(v) > this.px) steps[way] = v;
      this.pattern = { ...d, steps };
    }
    this.emit();
  }

  /** Double click on a number of the pattern being made. */
  askPattern(what: 'count' | 'step', way: 0 | 1, at: Vec2) {
    const d = this.pattern;
    if (!d) return;
    this.tally = {
      id: what + way,
      value: what === 'count' ? String(d.counts[way]) : len(Math.abs(d.steps[way])),
      at,
      apply: (text) => {
        const now = this.pattern;
        if (!now) return;
        if (what === 'count') {
          const n = countOf(text);
          if (n == null) return this.host.error('Enter a whole number of copies.');
          if (tooMany(n, this.tool === 'patternCircular' ? null : now.counts[way ? 0 : 1])) return this.host.error(TOO_MANY);
          this.pattern = { ...now, counts: way ? [now.counts[0], n] : [n, now.counts[1]] };
        } else {
          const v = lengthOf(text);
          if (!v) return this.host.error('Enter a length.');
          const signed = Math.sign(now.steps[way]) * v;
          this.pattern = { ...now, steps: way ? [now.steps[0], signed] : [signed, now.steps[1]] };
        }
      },
    };
    this.emit();
  }
  /** Double click on the number of a pattern that is in the sketch. */
  askCount(id: string, circular: boolean, label: CountLabel) {
    this.tally = {
      id: label.id,
      value: String(label.count),
      at: label.at,
      apply: (text) => {
        const n = countOf(text);
        if (n == null || n < 2) return this.host.error('Enter a whole number of copies, 2 or more.');
        if (tooMany(n, circular ? null : this.detail?.patterns?.find((p) => p.id === id)?.counts[label.way ? 0 : 1] ?? 1)) return this.host.error(TOO_MANY);
        if (n === label.count) return;
        void this.enqueue(async () => void (await this.run(circular ? 'sketch.pattern.circular' : 'sketch.pattern.rectangular', { pattern: id, [label.way ? 'count2' : 'count']: n })));
      },
    };
    this.emit();
  }
  endTally(text?: string) {
    const t = this.tally;
    this.tally = null;
    if (t && text != null) t.apply(text);
    this.emit();
  }

  /** A click beside everything takes the pattern as it is. */
  private makePattern() {
    const d = this.pattern;
    const view = this.patternView();
    if (!d || !view) return;
    const entities = this.picks.map((p) => p.ref);
    const circular = this.tool === 'patternCircular';
    const [n, m] = d.counts;
    this.picks = [];
    this.pattern = null;
    this.host.setTool('select');
    if (n * (circular ? 1 : m) < 2) return;
    const step = (way: 0 | 1) => len(Math.abs(d.steps[way]));
    void this.enqueue(async () => {
      const { result, detail } = circular
        ? await this.run('sketch.pattern.circular', { entities, center: d.center.ref, count: n, angle: d.sweep == null ? 360 : (d.sweep * 180) / Math.PI, reversed: true })
        : await this.run('sketch.pattern.rectangular', {
            entities,
            count: n,
            spacing: step(0),
            reversed: d.steps[0] < 0 || undefined,
            ...(m > 1 ? { count2: m, spacing2: step(1), reversed2: d.steps[1] < 0 || undefined } : {}),
          });
      const id = detail?.id ?? detail?.sketch;
      if (id == null || !result.pattern) return;
      const texts: Record<string, Vec2> = {};
      for (const l of view.labels) if (l.count > 1) texts[l.way ? `${result.pattern}:2` : result.pattern] = l.at;
      (result.created?.dimensions || []).forEach((k: string, i: number) => {
        if (view.dims[i]) texts[k] = view.dims[i].text;
      });
      await this.host.place(Number(id), texts);
    });
  }

  /** A corner the current tool can cut: a chamfer needs two straight lines. */
  private corner(at: Vec2): Corner | null {
    const k = this.detail && cornerAt(this.detail, at);
    return k && (k.lines || this.tool !== 'sketchChamfer') ? k : null;
  }
  private cuttable(c: SketchCurve) {
    return editable(c) && (c.type === 'line' || (this.tool === 'sketchFillet' && (c.type === 'arc' || c.type === 'circle')));
  }
  private corners(): Corner[] {
    return this.picks.map((p) => p.corner ?? (p.at && !p.curve && this.corner(p.at))).filter((k): k is Corner => Boolean(k));
  }

  preview(): SizePreview | null {
    if (!this.detail || this.box || !this.picks.length) return null;
    if (this.tool === 'sketchChamfer') {
      const all = this.corners().map((k) => ({ k, p: add2(k.at, k.dirs[0], this.size), q: add2(k.at, k.dirs[1], this.size) }));
      if (!all.length) return null;
      const { k, p, q } = all[0];
      const leg = (a: Vec2, b: Vec2, u: Vec2) => ({ shape: { kind: 'linear' as const, a: k.at, b: a, u, value: this.size }, text: legText(k.at, a, b, this.px) });
      return {
        curves: all.map((c) => ({ type: 'line', start_at: c.p, end_at: c.q })),
        arrow: { at: p, dir: k.dirs[0] },
        dims: [leg(p, q, k.dirs[0]), leg(q, p, k.dirs[1])],
        label: null,
      };
    }
    if (this.tool === 'sketchFillet') {
      const cuts = this.corners().map((k) => cornerCut(k, this.size));
      if (!cuts.length) return null;
      const { mid, dir, tip, up } = cuts[0];
      return {
        curves: cuts.map((c) => c.curve),
        arrow: { at: mid, dir },
        dims: [],
        label: { text: `R${bare(this.size)}`, at: add2(tip, up, 11 * this.px), tip, dir: up },
      };
    }
    if (this.tool !== 'offset' && this.tool !== 'slot') return null;
    const curves = this.picks.map((p) => this.curve(p.ref)).filter((c): c is SketchCurve => Boolean(c));
    if (!curves.length) return null;
    if (this.tool === 'slot') {
      const r = this.size / 2;
      const chains = chainsOf(curves);
      const top = chains[0][0].a;
      const caps = chains.map((c) => slotCaps(c, r).map((k) => k.curve));
      return {
        curves: chains.flatMap((c, i) => [...offsetPreview(c, c[0].c, 1, r), ...offsetPreview(c, c[0].c, -1, r), ...caps[i]]),
        arrow: null,
        dims: caps[0].length ? [{ shape: { kind: 'diameter', c: top, r, value: this.size }, text: [top[0], top[1] + r + 94 * this.px] }] : [],
        label: null,
      };
    }
    const chain = chainOf(curves);
    if (!chain) return null;
    const { at, left } = middleOf(curves[0]);
    const dir: Vec2 = [left[0] * this.side, left[1] * this.side];
    const to = add2(at, dir, this.size);
    return {
      curves: offsetPreview(chain, curves[0], this.side, this.size),
      arrow: { at: to, dir },
      dims: [{ shape: { kind: 'linear', a: at, b: to, u: dir, value: this.size }, text: add2(at, dir, this.size / 2) }],
      label: null,
    };
  }

  /** Double click on the width of a slot that is not there yet. */
  askWidth(at: Vec2) {
    this.tally = {
      id: 'width',
      value: len(this.size),
      at,
      apply: (text) => {
        const v = lengthOf(text);
        if (!v || v <= 0) return this.host.error('Enter a length.');
        this.size = v;
      },
    };
    this.emit();
  }

  /** The preview's arrow was dragged this far from where it was grabbed. */
  dragSize(delta: number, done: boolean) {
    this.grabbed ??= { size: this.size, side: this.side };
    const k = this.tool === 'offset' ? null : this.corners()[0];
    const rate = k && this.tool === 'sketchFillet' ? cornerCut(k, 1).rate : 1;
    const step = (this.px > 0.5 ? 1 : this.px > 0.05 ? 0.1 : 0.01) * (LENGTH.name === 'in' ? 1.27 : 1);
    const v = Math.round((this.grabbed.size + delta / rate) / step) * step;
    this.size = Math.max(step, k ? v : Math.abs(v));
    this.sized = true;
    if (!k) this.side = (v < 0 ? -this.grabbed.side : this.grabbed.side) as 1 | -1;
    if (done) this.grabbed = null;
    this.emit();
  }
  flip() {
    if (this.tool === 'offset') this.side = -this.side as 1 | -1;
    this.emit();
  }

  /** Enter: make the fillets, chamfers or offset, then ask for the size. */
  private make() {
    const { tool, size, picks } = this;
    const view = this.preview();
    if (!view) return;
    const cut = this.corners();
    const curves = picks.map((p) => this.curve(p.ref)).filter((c): c is SketchCurve => Boolean(c));
    this.picks = [];
    this.hoverAt = null;
    this.hoverRef = null;
    this.sized = false;
    // The next slot is as wide as this one.
    if (tool === 'slot') {
      void this.enqueue(() => this.makeSlot(curves, size));
      this.emit();
      return;
    }
    this.size = startsAt();
    void this.enqueue(async () => {
      const corners: unknown[] = [];
      const now = new Map<string, string>();
      for (const k of tool === 'offset' ? [] : cut) {
        for (const c of k.cuts ?? []) now.set(c.ref, await this.cutBack(now.get(c.ref) ?? c.ref, k, c.keep));
        const pair = { a: now.get(k.pair.a) ?? k.pair.a, b: now.get(k.pair.b) ?? k.pair.b };
        corners.push(tool === 'sketchFillet' && typeof k.target === 'string' ? k.target : k.side ? { ...pair, at: k.side } : pair);
      }
      let { result, detail } =
        tool === 'offset'
          ? await this.run('sketch.offset', {
              curves: picks.map((p) => p.ref),
              distance: len(size),
              chain: false,
              side: view.dims[0].text,
              construction: this.construction || undefined,
            })
          : tool === 'sketchFillet'
          ? await this.run('sketch.fillet', { points: corners, radius: len(size) })
          : await this.run('sketch.chamfer.two_distance', { points: corners, distance: size, distance2: size });
      if (tool !== 'offset' && result.created?.curves?.length === cut.length) {
        // Between construction lines it is construction as well.
        const thin = result.created.curves.filter((_: string, i: number) => [cut[i].pair.a, cut[i].pair.b].every((r) => curves.find((c) => String(c.id) === r)?.construction ?? this.curve(r)?.construction));
        if (thin.length) detail = (await this.run('sketch.construction', { curves: thin, value: true })).detail;
      }
      const made: string[] = result.created?.dimensions || [];
      // The engine takes the distances of a chamfer in mm only.
      if (tool === 'sketchChamfer' && LENGTH.mm !== 1) {
        const names = (detail?.constraints || []).filter((k) => made.includes(String(k.id)) && k.param).map((k) => String(k.param));
        for (const name of new Set(names)) detail = (await this.run('parameters.change', { name, expression: len(size) })).detail;
      }
      const free = tool === 'offset' ? { source: picks.map((p) => p.ref), made: result.created?.curves || [] } : undefined;
      if (free && this.tool !== tool && made[0]) await this.freeOffset(made[0], free);
      if (!made[0] || !detail || this.tool !== tool) return;
      this.ask(made[0], {
        lit: tool === 'offset' ? [...picks.map((p) => p.ref), ...(result.created?.curves || [])] : undefined,
        then: tool === 'sketchChamfer' ? made[1] : undefined,
        free,
      });
    });
    this.emit();
  }

  /** Takes away what a curve has past a corner, piece by piece; a used line is replaced by a shorter one. */
  private async cutBack(ref: string, k: Corner, keep: Vec2): Promise<string> {
    // Trimming needs something that crosses there.
    const [u, v] = k.dirs;
    const w = norm2(sub2(u, v));
    const helper = (await this.run('sketch.line', { points: [add2(k.at, w, -0.5), add2(k.at, w, 0.5)], construction: true, $held: true })).result.created.curves[0];
    for (let i = 0; i < 30; i++) {
      const c = this.curve(ref);
      const at = c && beyond(c, k.at, keep);
      if (!at) break;
      const { result } = await this.run('sketch.trim', { curve: ref, at });
      const left = result.result?.trimmed ?? result.trimmed;
      if (!left) break;
      ref = String(left);
    }
    await this.run('sketch.delete', { entities: [helper], $held: true });
    return ref;
  }

  /** An offset of something that can still move must be able to move it. */
  private async freeOffset(id: string, { source, made }: { source: string[]; made: string[] }) {
    const size = this.detail!.constraints?.find((k) => String(k.id) === id);
    const now = (this.detail!.curves || []).filter((c) => source.includes(String(c.id)));
    const chain = (this.detail!.curves || []).filter((c) => made.includes(String(c.id)));
    const run = chainOf(now);
    if (!size || !run || now.every((c) => c.fully_constrained) || chain.length !== now.length) return;
    // At a sharp corner every line would need a size of its own.
    if (run.some((r, i) => i > 0 && !smooth(run[i - 1].c, r.c)) || (run.length > 2 && dist2(run[0].a, run[run.length - 1].b) < 1e-6 && !smooth(run[0].c, run[run.length - 1].c))) return;
    if (!chain.some((c) => c.type === 'line') || chain.some((c) => c.type !== 'line' && c.type !== 'arc')) return;
    const shape = dimShape(this.detail!, size);
    const at = this.detail!.dimText?.[id] ?? (shape ? dimTextAt(this.detail!, size, shape, this.px) : undefined);
    const from = await this.unbind(chain);
    const line = [...from].find(([c, o]) => c.type === 'line' && o);
    if (line) await this.run('sketch.dimension', { entities: [String(line[1]!.id), String(line[0].id)], value: String(size.expression), text_at: at });
  }

  private async setSize(params: Record<string, unknown>) {
    try {
      await this.run('sketch.dimension', params);
    } catch (e) {
      // What the sketch settles already is only measured.
      if (!/already determined|only projected geometry/.test(String(e))) throw e;
      await this.run('sketch.dimension', { ...params, value: undefined, driven: true });
    }
  }

  /** Opens the size box on a dimension a tool just made. */
  private ask(id: string, more: { lit?: string[]; then?: string; free?: { source: string[]; made: string[] } } = {}) {
    const k = this.detail?.constraints?.find((c) => String(c.id) === id);
    const shape = k && dimShape(this.detail!, k);
    if (!shape) return;
    this.box = { mode: 'edit', id, param: String(k.param), at: dimTexts(this.detail!, this.px).get(id) ?? dimTextAt(this.detail!, k, shape, this.px), value: String(k.expression ?? len(shape.value)), fresh: true, ...more };
    this.emit();
  }

  /** Dragging with the trim tool removes everything the trail crosses. */
  trimAlong(x: number, y: number) {
    const p = this.basis?.hit(this.rig.ray(x, y).ray);
    if (p) this.trail = [...this.trail, p];
    this.emit();
  }
  trimEnd() {
    const points = this.trail;
    this.trail = [];
    this.emit();
    if (points.length > 1) void this.enqueue(async () => void (await this.run('sketch.trim.path', { points })));
  }

  /* -------------------------------------------------------------- dimension tool */

  /** Sketch geometry under the cursor that a dimension can hold on to. */
  entityAt(x: number, y: number): DimPick | null {
    if (!this.basis || !this.detail) return null;
    const hit = this.basis.hit(this.rig.ray(x, y).ray);
    if (!hit) return null;
    const d = (p: Vec2) => {
      const s = this.screen(p);
      return Math.hypot(s.x - x, s.y - y);
    };
    const { only } = this;
    if (only ? only.kind === 'origin' : d([0, 0]) < POINT_PX) return { ref: 'origin', at: [0, 0] };
    const wanted = (kind: string, id: unknown) => !only || (only.kind === kind && this.isOwn(only) && only.ref === String(id));
    const hidden = hiddenPoints(this.detail);
    let best: { d: number; pick: DimPick } | null = null;
    for (const p of this.detail.points || []) {
      if (!p.at || hidden.has(String(p.id)) || !wanted('sketchPoint', p.id)) continue;
      const r = d(p.at);
      if (r < POINT_PX && (!best || r < best.d)) best = { d: r, pick: { ref: String(p.id), at: p.at } };
    }
    if (best) return (best as { pick: DimPick }).pick;
    for (const c of this.detail.curves || []) {
      const q = !c.helper && wanted('sketchCurve', c.id) && closestOnCurve(c, hit);
      if (!q) continue;
      const r = d(q.at) + (isImprint(c) ? 0.5 : 0);
      if (r < CURVE_PX && (!best || r < best.d)) best = { d: r, pick: { ref: String(c.id), line: linePair(c) ?? undefined, curve: c } };
    }
    if (best) return (best as { pick: DimPick }).pick;
    const item = this.beyond(x, y);
    return item && this.asPick(item);
  }

  /** Something outside the sketch as it falls on the sketch plane. */
  private asPick(item: SelectionItem): DimPick | null {
    const b = this.basis!;
    const to = (p: [number, number, number]) => b.to2(toThree(p));
    const base = { item, ref: `${item.kind}:${item.id}` };
    const shape = this.shapeOf(item);
    if (shape === 'point') return item.point ? { ...base, at: to(item.point) } : null;
    if (shape === 'line') {
      const line = item.kind === 'plane' ? this.crossing(item.id) : item.ends ? ([to(item.ends[0]), to(item.ends[1])] as [Vec2, Vec2]) : null;
      return line && { ...base, line };
    }
    if (shape === 'round' && item.axis && item.rim) {
      const c = to(item.axis.origin);
      return { ...base, curve: { type: 'circle', center_at: c, radius: dist2(c, to(item.rim)) } };
    }
    return null;
  }

  /** The line a plane makes on the sketch plane; null when it is parallel to it. */
  private crossing(plane: string): [Vec2, Vec2] | null {
    const frame = this.host.frame(plane);
    const b = this.basis;
    if (!frame || !b) return null;
    const p = new Basis(frame);
    const n: Vec2 = [p.n.dot(b.x), p.n.dot(b.y)];
    const l = Math.hypot(...n);
    if (l < 1e-6) return null;
    const u: Vec2 = [n[0] / l, n[1] / l];
    // How far the plane is from the sketch's origin, measured in the sketch plane.
    const d = p.to3([0, 0]).sub(b.to3([0, 0])).dot(p.n) / l;
    const at: Vec2 = [u[0] * d, u[1] * d];
    return [add2(at, [-u[1], u[0]], -75), add2(at, [-u[1], u[0]], 75)];
  }

  shapeOf(item: SelectionItem): Shape | null {
    if (item.kind === 'origin' || item.kind === 'vertex' || item.kind === 'sketchPoint') return 'point';
    if (item.kind === 'plane') return this.crossing(item.id) ? 'line' : null;
    if (this.isOwn(item)) {
      const c = this.curve(item.ref!);
      return !c ? null : c.type === 'line' ? 'line' : c.type === 'circle' || c.type === 'arc' ? 'round' : c.type === 'ellipse' ? 'ellipse' : 'spline';
    }
    if (item.kind !== 'edge' && item.kind !== 'sketchCurve') return null;
    const n = this.basis!.n;
    if (item.dir) return Math.abs(toThree(item.dir).dot(n)) > 1 - 1e-6 ? 'point' : 'line';
    if (item.axis) return Math.abs(toThree(item.axis.dir).dot(n)) > 1 - 1e-6 ? 'round' : 'ellipse';
    return 'spline';
  }
  private isOwn(item: SelectionItem) {
    return (item.kind === 'sketchCurve' || item.kind === 'sketchPoint') && item.sketch === Number(this.detail?.id ?? this.detail?.sketch);
  }

  /* -------------------------------------------------------------- constraints */

  /** Applies a constraint to what is selected. False: it needs more entities. */
  constrain(command: string, items: SelectionItem[]): boolean {
    if (!this.detail || !this.basis) return false;
    const held: Held[] = [];
    for (const item of items) {
      const shape = this.shapeOf(item);
      if (shape) held.push({ item, shape, own: this.isOwn(item) || item.kind === 'origin' });
    }
    const plan = held.length < items.length ? { error: 'This constraint cannot be applied to the selected entities.' } : planConstraint(command, held);
    if (!plan) return false;
    if (!Array.isArray(plan)) {
      this.host.error(plan.error);
      return true;
    }
    void this.enqueue(async () => {
      const made: string[] = [];
      try {
        for (const step of plan) await this.constrainStep(step, held, made);
      } catch (e) {
        // References that hold nothing would only be in the way.
        if (made.length) await this.run('sketch.delete', { entities: made }).catch(() => {});
        throw e;
      }
    });
    return true;
  }

  /** Tells what was added; nothing if it did not work. */
  async autoConstrain(how: AutoOptions): Promise<string> {
    let text = '';
    await this.enqueue(async () => {
      text = await autoConstrain({ run: (command, params) => this.run(command, params), detail: () => this.detail! }, how);
    });
    return text;
  }

  private async constrainStep(step: Step, held: Held[], made: string[]) {
    const id = (i: number) => this.hold(held[i].item, made);
    const constrain = (command: string, params: Record<string, unknown>) => this.run(`sketch.constraint.${command}`, params);
    if (step.do === 'constrain') {
      const refs: Record<string, string> = {};
      for (const [k, i] of Object.entries(step.refs)) refs[k] = await id(i);
      // The engine takes no ellipse here, but its centre is a point like any other.
      if (step.command === 'concentric' && Object.values(refs).some((r) => this.curve(r)?.type === 'ellipse')) {
        const [a, b] = Object.values(refs).map((r) => this.curve(r)?.center ?? r);
        await constrain('coincident', { a, b });
        return;
      }
      await constrain(step.command, { ...refs, ...step.extra });
    } else if (step.do === 'list') {
      const refs: string[] = [];
      for (const i of step.refs) refs.push(await id(i));
      await constrain(step.command, { [step.key]: refs, ...step.extra });
    } else if (step.do === 'center') {
      const line = await id(step.on);
      const round = await id(step.round);
      await constrain('coincident', { a: this.curve(round)?.center ?? `${round}.center`, b: line });
    } else if (step.do === 'middle') {
      await constrain('symmetry', { a: await id(step.a), b: await id(step.b), point: await id(step.point), $held: true });
    } else if (step.do === 'pierce') {
      const point = await id(step.point);
      const { item } = held[step.curve];
      if (item.kind === 'sketchCurve') await constrain('pierce', { point, curve: { sketch: item.sketch, curve: item.ref } });
      else {
        const b = this.basis!;
        // Where an edge only touches the plane with its end there is nothing to intersect, but the corner can be projected.
        const end = item.ends?.find((p) => Math.abs(toThree(p).sub(b.to3([0, 0])).dot(b.n)) < 1e-6);
        const done = await (end ? this.run('sketch.project', { refs: [{ vertex: end, body: item.body }], $held: true }) : this.run('sketch.intersect', { refs: [modelRef(item)], $held: true })).catch(() => null);
        const at = done?.result.created?.points?.[0];
        if (!at) throw new Error('The selected edge does not cross the sketch plane at a point.');
        made.push(at);
        await constrain('coincident', { a: at, b: point });
      }
    } else {
      const line = this.curve(await id(step.line));
      const spline = this.curve(await id(step.spline));
      const near = (p?: Vec2, q?: Vec2) => Boolean(p && q && dist2(p, q) < 1e-6);
      const end = [spline?.start_at, spline?.end_at].find((p) => near(p, line?.start_at) || near(p, line?.end_at));
      const pair = line && linePair(line);
      if (!line || !pair || !spline || !end) throw new Error('The line has to end on an end of the spline.');
      // An unseen line square to the picked one, as long as it, that the spline is tangent to.
      const d = sub2(pair[1], pair[0]);
      const from = String(near(spline.start_at, end) ? spline.start : spline.end);
      const { result } = await this.run('sketch.line', { points: [from, [end[0] - d[1], end[1] + d[0]]], construction: true, $held: true });
      const square = String(result.created?.curves?.[0]);
      made.push(square);
      await constrain('perpendicular', { a: line.id, b: square });
      await constrain('equal', { curves: [line.id, square] });
      await constrain('tangent', { a: square, b: spline.id });
    }
  }

  /** The name of a pick inside this sketch. Things outside it are projected first, and stay invisible. */
  async hold(item: SelectionItem, made: string[] = []): Promise<string> {
    if (item.kind === 'origin') return 'origin';
    if (this.isOwn(item)) return item.ref!;
    const flat = this.asPick(item);
    const near = (p?: Vec2 | null, q?: Vec2 | null) => Boolean(p && q && dist2(p, q) < 1e-5);
    if (flat?.at) {
      const have = (this.detail?.points || []).find((p) => p.link && near(p.at, flat.at));
      if (have) return String(have.id);
    }
    const linked = (this.detail?.curves || []).filter((c) => c.link && c.fixed);
    const have = linked.find((c) => {
      if (flat?.curve) return near(c.center_at, flat.curve.center_at) && Math.abs((c.radius ?? 0) - flat.curve.radius!) < 1e-5;
      const l = flat?.line && linePair(c);
      if (!l) return false;
      if (item.kind !== 'plane') return (near(l[0], flat!.line![0]) && near(l[1], flat!.line![1])) || (near(l[0], flat!.line![1]) && near(l[1], flat!.line![0]));
      const u = norm2(sub2(flat!.line![1], flat!.line![0]));
      return c.helper && l.every((p) => Math.abs((p[0] - flat!.line![0][0]) * u[1] - (p[1] - flat!.line![0][1]) * u[0]) < 1e-5);
    });
    if (have) return String(have.id);
    const { result } = await this.run('sketch.project', { refs: [item.kind === 'plane' ? { plane: planeName(item.id) } : modelRef(item)], construction: true, $held: true });
    const id = result.created?.curves?.[0] ?? result.created?.points?.[0];
    if (!id) throw new Error('Could not project the selected entities into the current sketch.');
    made.push(String(id));
    return String(id);
  }

  plan(picks: DimPick[], text: Vec2 | null): DimPlan | null {
    if (!text) return null;
    const [a, b] = picks;
    if (!a) return null;
    if (!b) {
      if (a.line) return this.spanPlan(a.line[0], a.line[1], text, [a.ref]);
      const c = a.curve;
      if (c?.center_at && c.radius) {
        const kind = c.type === 'circle' ? 'diameter' : 'radius';
        return { shape: { kind, c: c.center_at, r: c.radius, value: kind === 'diameter' ? c.radius * 2 : c.radius }, entities: [a.ref] };
      }
      return null;
    }
    // Clicked on its line a circle is measured to its edge; its centre is a point of its own.
    const edge = this.edgePlan(a, b);
    if (edge) return edge;
    const pt = (p: DimPick): { at: Vec2; ref: string } | null =>
      p.at ? { at: p.at, ref: p.ref } : p.curve?.center_at ? { at: p.curve.center_at, ref: `${p.ref}.center` } : null;
    if (a.line && b.line) {
      const u = norm2(sub2(a.line[1], a.line[0]));
      const v = norm2(sub2(b.line[1], b.line[0]));
      const entities = [a.ref, b.ref];
      if (Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-6) return { shape: pointLine(b.line[0], a.line), entities };
      const shape = lineAngle(a.line, b.line, text);
      return shape && { shape, entities };
    }
    const line = a.line ? a : b.line ? b : null;
    const other = line ? pt(line === a ? b : a) : null;
    if (line && other) return { shape: pointLine(other.at, line.line!), entities: [other.ref, line.ref] };
    const p = pt(a);
    const q = pt(b);
    return p && q ? this.spanPlan(p.at, q.at, text, [p.ref, q.ref]) : null;
  }

  /** The gap between a circle or arc and something else, as narrow as it is. */
  private edgePlan(a: DimPick, b: DimPick): DimPlan | null {
    const round = (p: DimPick) => (!p.at && !p.line && p.curve?.center_at && p.curve.radius && ['circle', 'arc'].includes(p.curve.type ?? '') ? { c: p.curve.center_at, r: p.curve.radius } : null);
    if (!round(a) && round(b)) [a, b] = [b, a];
    const k = round(a);
    if (!k) return null;
    const to = b.line ?? b.at ?? round(b);
    if (!to || ('c' in to && a.curve!.type === 'arc' && b.curve!.type === 'arc' && this.capped(a.curve!, b.curve!))) return null;
    return { shape: roundGap(k, to), entities: [a.ref, b.ref], orientation: b.line ? undefined : 'aligned' };
  }
  /** Both ends of a slot: two lines run from one arc to the other. */
  private capped(a: SketchCurve, b: SketchCurve) {
    const joins = (p: unknown, k: SketchCurve) => p === k.start || p === k.end;
    return (this.detail?.curves || []).filter((c) => c.type === 'line' && ((joins(c.start, a) && joins(c.end, b)) || (joins(c.start, b) && joins(c.end, a)))).length === 2;
  }

  /** Beside the pair the dimension is vertical, above or below it horizontal, otherwise along it. */
  private spanPlan(p: Vec2, q: Vec2, text: Vec2, entities: string[]): DimPlan {
    const d = sub2(q, p);
    const flat = Math.abs(d[1]) < 1e-6;
    const plumb = Math.abs(d[0]) < 1e-6;
    const inX = text[0] > Math.min(p[0], q[0]) && text[0] < Math.max(p[0], q[0]);
    const inY = text[1] > Math.min(p[1], q[1]) && text[1] < Math.max(p[1], q[1]);
    if (!flat && !plumb && inX !== inY) {
      const u: Vec2 = inX ? [1, 0] : [0, 1];
      return {
        shape: { kind: 'linear', a: p, b: q, u, value: Math.abs(dot2(d, u)) },
        entities,
        orientation: inX ? 'horizontal' : 'vertical',
      };
    }
    return { shape: { kind: 'linear', a: p, b: q, u: norm2(d), value: dist2(p, q) }, entities };
  }

  /** A plane or the origin chosen in the feature list while dimensioning. */
  take(item: SelectionItem) {
    const e = this.asPick(item);
    if (this.tool === 'mirror' && !this.axis && e?.line) {
      this.setAxis(e);
      this.emit();
      return;
    }
    if (this.tool !== 'dimension' || !e || this.box || this.picks.length > 1) return;
    this.picks = [...this.picks, e.item?.kind === 'origin' ? { ref: 'origin', at: [0, 0] } : e];
    this.emit();
  }

  private clickDimension(x: number, y: number) {
    const e = this.entityAt(x, y);
    const at = this.basis!.hit(this.rig.ray(x, y).ray);
    if (e && this.picks.length < 2 && !this.picks.some((p) => p.ref === e.ref)) {
      this.picks = [...this.picks, e];
      this.rested = { x, y };
      return;
    }
    const plan = this.plan(this.picks, at);
    if (plan && at) this.box = { mode: 'new', plan, at, value: plan.shape.kind === 'angle' ? `${fmt(plan.shape.value, 5)} deg` : len(plan.shape.value, 5) };
    else if (!e) this.picks = [];
  }

  editDimension(k: Record<string, any>, at: Vec2) {
    if (isDriven(k)) return;
    const text = String(k.expression ?? len(k.value, 5));
    const half = text.match(/^\((.+)\) ?\/ ?2$/)?.[1];
    const shape = dimShape(this.detail!, k);
    const rest = text.match(/^360 deg ?- ?\((.+)\)$/)?.[1];
    const turn = shape?.kind === 'angle' && shape.reflex ? rest ?? `${fmt(shape.value, 5)} deg` : null;
    this.box = { mode: 'edit', id: String(k.id), param: String(k.param), at, value: turn ?? half ?? text, wrap: turn ? 'turn' : half ? 'half' : undefined };
    this.emit();
  }

  acceptBox(value: string) {
    const box = this.box;
    if (!box || box.mode === 'pending') return;
    const { picks } = this;
    void this.enqueue(async () => {
      if (box.mode === 'rho') return this.setRho(box.curve, value);
      const angle = box.mode === 'new' && box.plan.shape.kind === 'angle';
      const size = box.mode === 'edit' && this.detail?.constraints?.find((k) => String(k.id) === box.id);
      const unit = size && dimShape(this.detail!, size)?.kind === 'angle' ? 'deg' : LENGTH.name;
      if (box.mode === 'new') {
        const entities = [...box.plan.entities];
        for (const p of picks) {
          if (!p.item) continue;
          const id = await this.hold(p.item);
          entities.forEach((e, i) => {
            if (e === p.ref) entities[i] = id;
            else if (e === `${p.ref}.center`) entities[i] = this.curve(id)?.center ?? `${id}.center`;
          });
        }
        const size = {
          entities,
          value: box.plan.shape.kind === 'angle' && box.plan.shape.reflex ? rest(withUnit(value, 'deg')) : withUnit(value, angle ? 'deg' : LENGTH.name),
          orientation: box.plan.orientation,
          text_at: box.at,
        };
        await this.setSize(size);
      } else if (withUnit(value, unit) !== box.value) {
        // A size keeps the unit it was made with, and a sum without one would count in that.
        const other = LENGTH.name === 'in' || / in\b/.test(box.value);
        const sized = other && unit !== 'deg' && /^[\d\s.,+\-*/()]*[\s+\-*/()][\d\s.,+\-*/()]*$/.test(value.trim()) ? `(${value.trim()}) ${unit}` : withUnit(value, unit);
        await this.run('parameters.change', { name: box.param, expression: box.wrap === 'turn' ? rest(withUnit(value, 'deg')) : box.wrap ? halved(sized) : sized });
      }
      if (box.mode === 'edit' && box.free) await this.freeOffset(box.id, box.free);
      if (box.mode === 'edit' && box.then) this.ask(box.then);
    });
    this.box = null;
    this.picks = [];
    if (this.tool === 'offset') this.host.setTool('select');
    this.emit();
  }
  /** A new offset whose size box is still open keeps its size and can move. */
  private release() {
    if (this.box?.mode === 'edit' && this.box.free) this.closeBox();
  }
  closeBox() {
    const { box } = this;
    if (box?.mode === 'edit' && box.fresh && this.tool === 'sketchFillet') {
      void this.enqueue(async () => void (await this.run('sketch.delete', { entities: [box.id] })));
    }
    if (box?.mode === 'edit' && box.free) void this.enqueue(() => this.freeOffset(box.id, box.free!));
    this.box = null;
    this.picks = [];
    this.emit();
  }

  /* -------------------------------------------------------------- keys */

  /** Returns true when the key was the sketcher's to handle. */
  key(e: KeyboardEvent): boolean {
    if (!this.detail || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (this.lettering && e.key === 'Escape') {
      this.cancelText();
      return true;
    }
    if (threads(this.tool) && this.points.length && (e.key === 'Escape' || e.key === 'Enter')) {
      this.endSpline();
      return true;
    }
    if (e.key === 'Escape') {
      if (this.tally || this.box || this.pending.length || this.points.length || this.picks.length || this.extending) {
        // A slot is there from the click on; undo takes it back.
        if (this.tool === 'slot' && !this.tally) this.make();
        this.closeBox();
        this.tally = null;
        this.pattern = null;
        this.shift = null;
        this.held = null;
        this.extending = null;
        this.pending = [];
        this.typed = null;
        this.points = [];
        this.picks = [];
        this.emit();
        return true;
      }
      if (this.tool !== 'select') {
        this.host.setTool('select');
        return true;
      }
      return false;
    }
    if (e.key === 'Enter' && patterns(this.tool)) return true;
    if (e.key === 'Enter' && this.tool === 'transform') {
      this.makeShift();
      return true;
    }
    if (e.key === 'Enter' && modifies(this.tool) && this.picks.length && !this.tally) {
      this.make();
      return true;
    }
    if (this.pending.length) {
      // The box takes over once it has the focus; until then its text arrives here.
      if (this.typed == null ? /^[0-9.(\-]$/.test(e.key) : e.key.length === 1) {
        this.typed = (this.typed ?? '') + e.key;
        this.emit();
        return true;
      }
      if (e.key === 'Enter') {
        this.applyPending();
        return true;
      }
    }
    return false;
  }

  drag(entity: string, from: Vec2, to: Vec2, gesture?: string) {
    entity = String(this.textOf(entity)?.base.id ?? entity);
    return this.enqueue(async () => {
      await this.run('sketch.drag', { entity, from, to });
    }, gesture);
  }
  /** After dragging a point of a spline that was bent by hand. */
  dragged(entity: string, gesture?: string) {
    const bent = (this.detail?.curves || []).filter((c) => c.tangent_handles?.length && (c.id === entity || c.points?.includes(entity)));
    for (const c of bent) void this.enqueue(() => this.relax(String(c.id)), gesture);
  }
}

/**
 * Size of a freshly drawn curve and where its text goes; a placed dimension sits a little further out.
 * Lines drawn one by one carry it on the left of the way they were drawn.
 */
function sizeOf(
  c: SketchCurve,
  px: number,
  { placed = false, drawn = false, rim = [1, 0], middle = false, away }: { placed?: boolean; drawn?: boolean; rim?: Vec2; middle?: boolean; away?: Vec2 } = {}
): { shape: DimShape; text: Vec2 } | null {
  const l = linePair(c);
  if (l) {
    const u = norm2(sub2(l[1], l[0]));
    let n: Vec2 = [u[1], -u[0]];
    // Otherwise below a level line, left of an upright one.
    if (drawn) n = [-u[1], u[0]];
    else if (n[1] > 0.7 || (Math.abs(n[1]) <= 0.7 && n[0] > 0)) n = [-n[0], -n[1]];
    const mid: Vec2 = [(l[0][0] + l[1][0]) / 2, (l[0][1] + l[1][1]) / 2];
    const value = dist2(l[0], l[1]);
    // Across an ellipse: halfway from the centre to the rim.
    if (middle) return { shape: { kind: 'linear', a: l[0], b: l[1], u, value }, text: add2(mid, u, value / 4) };
    if (away && dot2(sub2(mid, away), n) < 0) n = [-n[0], -n[1]];
    const beside = Math.abs(n[0]);
    const off = placed ? 26 + 15 * beside : 22 + 14 * beside;
    return { shape: { kind: 'linear', a: l[0], b: l[1], u, value }, text: add2(mid, n, off * px) };
  }
  if (c.center_at && c.radius) {
    const kind = c.type === 'arc' ? 'radius' : 'diameter';
    const shape: DimShape = { kind, c: c.center_at, r: c.radius, value: kind === 'radius' ? c.radius : c.radius * 2 };
    if (middle) return { shape, text: add2(c.center_at, [0, 1], 1e-6) };
    // A circle carries it across from the cursor, always straight left, right, above or below.
    const side: Vec2 = kind === 'radius' ? rim : Math.abs(rim[0]) >= Math.abs(rim[1]) ? [Math.sign(rim[0]) || 1, 0] : [0, Math.sign(rim[1])];
    return { shape, text: add2(c.center_at, side, -c.radius - (29 + 16 * Math.abs(side[0])) * px) };
  }
  return null;
}

/** Minor radius of the ellipse that passes through a point. */
function minorOf(c: Vec2, major: Vec2, p: Vec2): number {
  const u = sub2(major, c);
  const a = Math.hypot(...u);
  const n = norm2(u);
  const w = sub2(p, c);
  const x = Math.min(0.98, Math.abs(dot2(w, n)) / a);
  return Math.max(a * 1e-3, Math.abs(w[1] * n[0] - w[0] * n[1]) / Math.sqrt(1 - x * x));
}

/** Stands for the first point of the spline being drawn, which the engine does not know yet. */
const FIRST = 'first';
/** Tools whose second point snaps level with the first. */
const LEVELS: SketchTool[] = ['lineMid', 'polygon', 'polygonOuter', 'rectAligned', 'ellipse', 'arcElliptical', 'arcCenter', 'arc3pt'];
const HOLD: SketchTool[] = ['polygon', 'polygonOuter', 'circle3', 'ellipse', 'rectAligned', 'arcElliptical', 'conic', 'text'];
/** Capitals over the whole height of a text's rectangle. */
const CAPITALS = 0.96;

/** Part of an ellipse between two points on it, or the points of it nearest to them. */
function ovalPiece(c: Vec2, major: Vec2, minor: number, from: Vec2, to: Vec2, clockwise: boolean): Vec2[] {
  const u = sub2(major, c);
  const a = Math.hypot(...u);
  const n = norm2(u);
  const angle = (p: Vec2) => {
    const w = sub2(p, c);
    return Math.atan2((w[1] * n[0] - w[0] * n[1]) / minor, dot2(w, n) / a);
  };
  const a0 = angle(from);
  let sweep = (angle(to) - a0 + Math.PI * 4) % (Math.PI * 2);
  if (clockwise) sweep -= Math.PI * 2;
  return Array.from({ length: 65 }, (_, i) => {
    const t = a0 + (sweep * i) / 64;
    return add2(add2(c, u, Math.cos(t)), [-n[1], n[0]], Math.sin(t) * minor);
  });
}

/** A whole number, possibly worked out: "2*3". */
export function countOf(text: string): number | null {
  const v = numberOf(text);
  return v != null && Number.isInteger(v) && v >= 1 ? v : null;
}
/** The engine does not take more in one direction, nor solve many more circles than this at once. */
/** `other`: how many the pattern has in its other direction, null round a center. */
const tooMany = (n: number, other: number | null) => (other == null ? n > 1300 : n > 500 || n * other > 1300);
const TOO_MANY = 'A pattern in a sketch can have up to 500 copies in one direction and 1,300 in total. For more, pattern the feature instead.';
/** In mm; a bare number is in the unit of the document. */
const signedLength = (text: string) => lengthIn(text, LENGTH.mm);
const lengthOf = (text: string) => {
  const v = signedLength(text);
  return v == null ? null : Math.abs(v);
};

/** What the engine calls a picked piece of the model or of another sketch. */
const planeName = (id: string) => ({ Top: 'XY', Front: 'XZ', Right: 'YZ' })[id] ?? id;
function modelRef(s: SelectionItem): Record<string, unknown> | string | null {
  if (s.kind === 'edge' || s.kind === 'face' || s.kind === 'vertex') return s.point ? { [s.kind]: s.point, body: s.body } : null;
  if (s.kind === 'sketchCurve') return { sketch: s.sketch, curve: s.ref };
  if (s.kind === 'sketchPoint') return { sketch: s.sketch, point: s.ref };
  return null;
}

/** What a command takes for a clicked point. */
const ref = (s: Snap) => (s.kind === 'free' || s.point === 'origin' ? s.at : s.ref);
/** A rectangle from one corner towards the cursor with the proportions of a picture. */
function pictureBox(a: Vec2, to: Vec2, ratio: number): [Vec2, Vec2] {
  const w = Math.max(Math.abs(to[0] - a[0]), Math.abs(to[1] - a[1]) / ratio);
  return [a, [a[0] + (Math.sign(to[0] - a[0]) || 1) * w, a[1] + (Math.sign(to[1] - a[1]) || 1) * w * ratio]];
}
const slope = (height: number, width: number) => `${((Math.atan2(height, width) * 180) / Math.PI).toFixed(9)} deg`;
const halved = (size: string) => `(${size})/2`;
const rest = (angle: string) => `360 deg - (${angle})`;

function arcThrough(a: Vec2, m: Vec2, b: Vec2): SketchCurve | null {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-9) return null;
  const s = (p: Vec2) => p[0] * p[0] + p[1] * p[1];
  const c: Vec2 = [
    (s(a) * (m[1] - b[1]) + s(m) * (b[1] - a[1]) + s(b) * (a[1] - m[1])) / d,
    (s(a) * (b[0] - m[0]) + s(m) * (a[0] - b[0]) + s(b) * (m[0] - a[0])) / d,
  ];
  const arc: SketchCurve = { type: 'arc', center_at: c, radius: dist2(c, a), start_at: a, end_at: b };
  const { a0, sweep } = arcSweep(arc);
  const am = (Math.atan2(m[1] - c[1], m[0] - c[0]) - a0 + Math.PI * 4) % (Math.PI * 2);
  return am < sweep ? arc : { ...arc, start_at: b, end_at: a };
}

export function withUnit(text: string, unit = LENGTH.name): string {
  const t = plain(text).trim().replace(/^#/, '');
  return /^[-+]?[\d.,]+(e[-+]?\d+)?$/i.test(t) ? `${t} ${unit}` : t;
}
