/** Sketches, drawn step by step in one call. What a step cannot do by itself goes through the tools of the sketcher. */
import { api } from '../api';
import { isSketch, isUsed } from '../app/rows';
import { approx, planeFrame, planeRef, tidy } from '../features/common';
import { followAll, followers } from '../features/follow';
import { nextName } from '../features/dialog';
import type { AppState, FeatureUi, SelectionItem, SketchDetail, SketchTool, Vec2 } from '../types';
import { sketchCurveItem, sketchPointItem } from '../viewer/pick';
import type { CameraRig } from '../viewer/rig';
import { Basis, DEFAULT_FRAMES, dist2, hiddenPoints, insidePolygon, curvePoints, isDrawn, sketchFrame, slotCap } from '../viewer/sketchGeom';
import { editable, outerSide } from '../viewer/modify';
import { SketchTools, type Snap } from '../viewer/SketchTools';
import { changes, sketchText } from './describe';
import { featureNamed, refOf, resolve, round, type Ref } from './refs';
import { exact, mark, say, take } from './window';

type Op = Record<string, any> & { op: string };
/** A place, or a point that is there. */
type At = Array<number | string> | string;
type Made = Record<string, string>;

const CONSTRAINTS = ['coincident', 'concentric', 'parallel', 'tangent', 'horizontal', 'vertical', 'perpendicular', 'equal', 'midpoint', 'normal', 'pierce', 'symmetry', 'symmetric', 'fix', 'curvature'];

class Sketcher {
  detail!: SketchDetail;
  basis!: Basis;
  tools: SketchTools;
  state: AppState;
  /** What the steps called things. */
  names: Made = { origin: 'origin' };
  /** What a step has to tell besides names. */
  notes: string[] = [];
  private failed: string | null = null;

  constructor(state: AppState) {
    this.state = state;
    // The size of a pixel only matters to somebody who looks at it.
    this.tools = new SketchTools({ pose: { ppm: 10 } } as unknown as CameraRig, {
      run: (command, params) => this.step(command, params),
      error: (m) => void (this.failed ??= m),
      hint: () => {},
      setTool: () => {},
      used: () => isUsed(this.state),
      frame: (plane) => DEFAULT_FRAMES[plane] ?? this.state.planes.find((p) => p.name === plane)?.frame ?? null,
      adopt: async (sketch, ids) => this.show((await api.updateMeta({ adopt: { sketch, ids } })).state),
      place: async (sketch, texts) => {
        for (const [id, at] of Object.entries(texts)) this.show((await api.updateMeta({ dimText: { sketch, id, at } })).state);
      },
    });
  }
  show(state: AppState) {
    this.state = take(state);
    const detail = state.activeSketchDetail;
    const frame = sketchFrame(detail);
    if (!detail || !frame) return;
    this.detail = detail;
    this.basis = new Basis(frame);
    this.tools.setContext(detail, this.basis);
  }
  run(command: string, params: Record<string, unknown>, ui?: FeatureUi) {
    return ui ? this.step(command, params, ui) : this.tools.run(command, params);
  }
  private async step(command: string, params: Record<string, unknown>, ui?: FeatureUi) {
    const r = await api.execute(command, params, ui, mark());
    this.show(r.state);
    return { result: r.result, detail: r.state.activeSketchDetail };
  }
  /** Something the sketcher does by itself; it only tells afterwards that it went wrong. */
  async byTool(start: () => unknown) {
    this.failed = null;
    const done = start();
    await this.tools.idle();
    await done;
    if (this.failed) throw new Error(this.failed);
    return done;
  }

  get id() {
    return Number(this.detail.id ?? this.detail.sketch);
  }
  number(v: unknown, what: string): number {
    const n = typeof v === 'number' ? v : approx(v, { state: this.state, bodies: [], editing: false }, NaN);
    if (!Number.isFinite(n)) throw new Error(`${what} cannot be “${String(v)}”. Give a number in mm or an expression.`);
    return n;
  }
  size(v: unknown, what: string, unit = 'mm'): string {
    const t = tidy(String(v ?? ''), unit);
    if (t == null) throw new Error(`${what} cannot be “${String(v)}”. Give a number, one with a unit or an expression.`);
    return t;
  }

  /* -------------------------------------------------- names of curves and points */

  /** The engine's name for something in this sketch, or null when it is outside of it. */
  known(ref: string): string | null {
    const t = ref.trim();
    const own = new RegExp(`^(?:curve|point):(?:${escaped(this.state.timeline.find((x) => x.id === this.id)?.name ?? '')}|${this.id})/(.+)$`).exec(t)?.[1] ?? t;
    if (this.names[own]) return this.names[own];
    // The sides of a rectangle go by their number as well, like the pieces of anything else.
    const side = /^(.+)\[([1-4])\](\..+)?$/.exec(own);
    if (side && this.names[`${side[1]}.bottom`]) return this.known(`${side[1]}.${['bottom', 'right', 'top', 'left'][Number(side[2]) - 1]}${side[3] ?? ''}`);
    const dot = own.lastIndexOf('.');
    const base = dot > 0 ? this.names[own.slice(0, dot)] ?? own.slice(0, dot) : own;
    const end = dot > 0 ? own.slice(dot + 1) : '';
    const c = this.detail.curves?.find((x) => String(x.id) === base);
    if (c && !end) return base;
    if (c && ['start', 'end', 'center'].includes(end) && c[end]) return String(c[end]);
    return this.detail.points?.some((p) => String(p.id) === own) || this.detail.constraints?.some((k) => String(k.id) === own) ? own : null;
  }
  /** One of its curves or points as something to pick. */
  item(id: string): SelectionItem {
    const k = { id: this.id, name: '', detail: this.detail, basis: this.basis };
    if (id === 'origin') return resolve('origin', this.state)[0];
    return this.detail.curves?.some((c) => String(c.id) === id) ? sketchCurveItem(k, id) : sketchPointItem(k, id);
  }
  pick(ref: Ref): SelectionItem[] {
    if (typeof ref === 'string') {
      const id = this.known(ref);
      if (id) return [this.item(id)];
    }
    try {
      return resolve(ref, this.state);
    } catch (e) {
      if (typeof ref === 'string' && !/[:/]/.test(ref)) throw new Error(`There is nothing called “${ref}” in this sketch. It has ${this.list()}.`);
      throw e;
    }
  }
  private list() {
    const own = Object.keys(this.names).filter((n) => n !== 'origin');
    return [...own.slice(0, 60), ...(this.detail.curves || []).filter(isDrawn).map((c) => c.id)].join(', ') || 'nothing yet';
  }
  /** Curves given to a step; all of them must be of this sketch. */
  curves(refs: unknown, what: string): string[] {
    const list = [refs ?? []].flat() as string[];
    const out = list.flatMap((r) => {
      const many = Object.entries(this.names).filter(([n]) => n.startsWith(`${r}.`) || n.startsWith(`${r}[`));
      const id = typeof r === 'string' ? this.known(r) : null;
      if (id) return [id];
      const all = many.map(([, x]) => x).filter((x) => this.detail.curves?.some((c) => String(c.id) === x));
      if (all.length) return all;
      throw new Error(`${what}: there is nothing called “${typeof r === 'string' ? r : JSON.stringify(r)}” in this sketch. It has ${this.list()}.`);
    });
    if (!out.length) throw new Error(`${what} is missing.`);
    return [...new Set(out)];
  }
  /** Where a point is, and which one if it is there already. */
  at(p: At, what = 'A point'): { at: Vec2; id?: string } {
    // A pair written as text.
    if (typeof p === 'string' && /^\s*\[.*\]\s*$/.test(p) && !this.known(p)) p = p.trim().slice(1, -1).split(',').map((x) => x.trim().replace(/^"|"$/g, '')) as At;
    if (typeof p === 'string') {
      const id = this.known(p);
      const at = id === 'origin' ? ([0, 0] as Vec2) : id && this.detail.points?.find((x) => String(x.id) === id)?.at;
      if (!id || !at) throw new Error(`${what}: there is no point “${p}” in this sketch. Give [x, y], or a point such as “line1.end” or “origin”.`);
      return { at, id };
    }
    if (!Array.isArray(p) || p.length !== 2) throw new Error(`${what} is [x, y] or the name of a point.`);
    const at = p.map((x) => this.number(x, what)) as Vec2;
    if (Math.hypot(...at) < 1e-7) return { at: [0, 0], id: 'origin' };
    const hidden = hiddenPoints(this.detail);
    // A point that is there already is the same one, as when one clicks on it.
    const there = this.detail.points?.find((x) => x.at && !x.helper && !hidden.has(String(x.id)) && dist2(x.at, at) < 1e-6);
    return { at, id: there && String(there.id) };
  }
  /** Ties a new point to the one it was drawn on. */
  async tie(made: string | undefined, to: { id?: string }) {
    if (!to.id || !made) return;
    const own = this.known(made) ?? made;
    if (own === to.id) return;
    const p = this.detail.points?.find((x) => String(x.id) === own)?.at;
    const q = to.id === 'origin' ? [0, 0] : this.detail.points?.find((x) => String(x.id) === to.id)?.at;
    if (p && q && dist2(p, q as Vec2) > 1e-4) return;
    await this.run('sketch.constraint.coincident', { a: own, b: to.id }).catch(() => {});
  }
  async dimension(entities: string[], value: string, more: Record<string, unknown> = {}): Promise<string | undefined> {
    const done = await this.run('sketch.dimension', { entities, value, ...more }).catch((e) => {
      // It follows from what is there, such as the outline of the face: no reason to give up the whole sketch.
      if (!/already determined/.test(e.message)) throw e;
      this.notes.push(`The dimension ${value} of ${entities.join(' and ')} was left out: that size already follows from other constraints.`);
      return null;
    });
    if (!done) return undefined;
    const { result } = done;
    return result.created?.dimensions?.[0] ?? result.dimension ?? result.id ?? result.constraint;
  }
  /** A point goes to the engine by its name if it is there, so that both become one. */
  ref = (p: { at: Vec2; id?: string }) => (p.id && p.id !== 'origin' ? p.id : p.at);
  length = (v: unknown) => (v == null ? NaN : this.number(v, 'size'));
}
const escaped = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const need = (o: Op, ...keys: string[]) => {
  for (const k of keys) if (o[k] == null) throw new Error(`${k} is missing.`);
};
const snap = (at: Vec2, id?: string): Snap => ({ at, ref: id ?? at, kind: id ? 'point' : 'free', ...(id ? { point: id } : {}), guides: [] });
const made = (result: Record<string, any>): string[] => (result.created?.curves ?? []).map(String);

/** Each gives names for what it made: '' is the thing itself. */
const OPS: Record<string, (k: Sketcher, o: Op) => Promise<Made | void>> = {
  async line(k, o) {
    const list: At[] = o.points ?? [o.from, o.to];
    if (!Array.isArray(list) || list.length < 2 || list.some((p) => p == null)) throw new Error('A line needs from and to, or points.');
    const ids: string[] = [];
    let last: { at: Vec2; id?: string } = k.at(list[0], 'from');
    const first = last;
    const ends = o.closed ? [...list, null] : list;
    for (const p of ends.slice(1)) {
      const to: { at: Vec2; id?: string } = p === null ? first : k.at(p, 'to');
      if (dist2(last.at, to.at) < 1e-9) throw new Error(`A line from ${last.at.map((x) => round(x))} to the same place has no length.`);
      const { result } = await k.run('sketch.line', { points: [k.ref(last), k.ref(to)], infer: o.infer !== false, construction: o.construction || undefined });
      const id = made(result)[0];
      if (last.id === 'origin') await k.tie(`${id}.start`, last);
      if (to.id === 'origin') await k.tie(`${id}.end`, to);
      if (last === first && !first.id) first.id = k.known(`${id}.start`) ?? undefined;
      last = { at: to.at, id: k.known(`${id}.end`) ?? to.id };
      ids.push(id);
    }
    return ids.length === 1 ? { '': ids[0] } : Object.fromEntries(ids.map((id, i) => [`[${i + 1}]`, id]));
  },
  async rectangle(k, o) {
    const construction = o.construction || undefined;
    let result: Record<string, any>;
    const [w, h] = (['width', 'height'] as const).map((x) => (o[x] == null ? null : k.number(o[x], x)));
    if (o.points) {
      if (o.points.length !== 3) throw new Error('A turned rectangle needs three points: two corners of one side and one of the other side.');
      const [a, b, c] = (o.points as At[]).map((p) => k.at(p));
      result = (await k.run('sketch.rectangle.three_point', { p0: a.at, p1: b.at, p2: c.at, construction })).result;
    } else if (o.center != null) {
      const c = k.at(o.center, 'center');
      if (!o.corner && !(w && h)) throw new Error('A rectangle round its center needs width and height, or a corner.');
      const corner = o.corner ? k.at(o.corner, 'corner').at : ([c.at[0] + w! / 2, c.at[1] + h! / 2] as Vec2);
      result = (await k.run('sketch.rectangle.center', { center: c.at, corner, construction })).result;
      if (c.id) await k.tie(result.center_point ?? result.center ?? pointAt(k, c.at, c.id), c);
    } else {
      if (o.from != null) o = { ...o, corner: o.from, opposite: o.to };
      need(o, 'corner');
      const a = k.at(o.corner, 'corner');
      if (!o.opposite && !(w && h)) throw new Error('A rectangle needs the opposite corner, or width and height.');
      const b = o.opposite ? k.at(o.opposite, 'opposite') : { at: [a.at[0] + w!, a.at[1] + h!] as Vec2 };
      result = (await k.run('sketch.rectangle.two_point', { p0: a.at, p1: b.at, construction })).result;
      for (const p of [a, b]) if (p.id) await k.tie(pointAt(k, p.at, p.id), p);
    }
    const { sides = {}, corners = {} } = result;
    const ids: Made = { ...sides, ...corners };
    if (!Object.keys(sides).length) made(result).forEach((id, i) => (ids[`[${i + 1}]`] = id));
    // Sizes that were asked for stay; those that only come from places do not.
    if (o.width != null && sides.bottom) ids.width = (await k.dimension([sides.bottom], k.size(o.width, 'width')))!;
    if (o.height != null && (sides.left ?? sides.right)) ids.height = (await k.dimension([sides.left ?? sides.right], k.size(o.height, 'height')))!;
    return ids;
  },
  async circle(k, o) {
    const construction = o.construction || undefined;
    if (o.points) {
      if (o.points.length !== 3) throw new Error('A circle through points needs three of them.');
      const [a, b, c] = (o.points as At[]).map((p) => k.at(p));
      const { result } = await k.run('sketch.circle.three_point', { p0: k.ref(a), p1: k.ref(b), p2: k.ref(c), construction });
      return { '': made(result)[0] };
    }
    need(o, 'center');
    const c = k.at(o.center, 'center');
    const through = o.through != null ? k.at(o.through, 'through') : null;
    const r = through ? dist2(c.at, through.at) : o.diameter != null ? k.length(o.diameter) / 2 : k.length(o.radius);
    if (!(r > 0)) throw new Error('A circle needs a diameter or a radius.');
    const { result } = await k.run('sketch.circle.center', { center: k.ref(c), radius: r, construction });
    const id = made(result)[0];
    if (c.id === 'origin') await k.tie(`${id}.center`, c);
    if (through?.id) await k.run('sketch.constraint.coincident', { a: through.id, b: id }).catch(() => {});
    const size = o.diameter != null ? await k.dimension([id], k.size(o.diameter, 'diameter')) : o.radius != null ? await k.dimension([id], k.size(o.radius, 'radius'), { type: 'radius' }) : null;
    return { '': id, ...(size ? { [o.diameter != null ? 'diameter' : 'radius']: size } : {}) };
  },
  async arc(k, o) {
    const construction = o.construction || undefined;
    need(o, 'start', 'end');
    const [a, b] = [k.at(o.start, 'start'), k.at(o.end, 'end')];
    let result: Record<string, any>;
    if (o.center != null) {
      const c = k.at(o.center, 'center');
      const [r, far] = [dist2(a.at, c.at), dist2(b.at, c.at)];
      if (Math.abs(r - far) > Math.max(0.01, r * 1e-3)) throw new Error(`start is ${round(r)} mm from the center and end ${round(far)} mm. On an arc both are equally far from it.`);
      result = (await k.run('sketch.arc.center_point', { center: k.ref(c), start: k.ref(a), end: k.ref(b), clockwise: Boolean(o.clockwise), construction })).result;
      if (c.id === 'origin') await k.tie(`${made(result)[0]}.center`, c);
    } else if (o.through != null) result = (await k.run('sketch.arc.three_point', { start: k.ref(a), end: k.ref(b), through: k.at(o.through, 'through').at, construction })).result;
    else if (o.tangent) {
      if (!a.id) throw new Error('A tangent arc starts at the end of a curve that is there: give start as a point such as “line1.end”.');
      result = (await k.run('sketch.arc.tangent', { start: a.id, end: b.id ?? b.at })).result;
    } else throw new Error('An arc needs a point it goes through, its center, or tangent: true.');
    const id = made(result)[0];
    const size = o.radius != null ? await k.dimension([id], k.size(o.radius, 'radius')) : null;
    // The engine draws arcs one way round only: start and end stay the ones that were given.
    const c = k.detail.curves?.find((x) => String(x.id) === id);
    const turned = c?.start_at && c.end_at && dist2(c.start_at, a.at) > dist2(c.end_at, a.at);
    return { '': id, ...(turned ? { start: String(c.end), end: String(c.start) } : {}), ...(size ? { radius: size } : {}) };
  },
  async ellipse(k, o) {
    need(o, 'center', 'major', 'minor');
    const [c, m] = [k.at(o.center, 'center'), k.at(o.major, 'major')];
    const { result } = await k.run('sketch.ellipse', { center: k.ref(c), major: k.ref(m), minor_radius: k.length(o.minor), construction: o.construction || undefined });
    const id = made(result)[0];
    await k.tie(`${id}.center`, c);
    return { '': id };
  },
  async polygon(k, o) {
    need(o, 'center', 'sides');
    const c = k.at(o.center, 'center');
    const size = o.diameter ?? o.radius;
    const r = o.diameter != null ? k.length(o.diameter) / 2 : k.length(o.radius);
    if (!(r > 0)) throw new Error('A polygon needs a diameter or a radius.');
    const { result } = await k.run(o.across === 'corners' ? 'sketch.polygon.inscribed' : 'sketch.polygon.circumscribed', { center: c.at, radius: r, sides: Math.round(Number(o.sides)), angle: Number(o.angle) || 0 });
    const round = result.support_circle && String(result.support_circle);
    if (round) await k.tie(`${round}.center`, c);
    const ids: Made = round ? { circle: round, size: (await k.dimension([round], k.size(size, 'size'), o.diameter == null ? { type: 'radius' } : {}))! } : {};
    made(result).filter((id) => id !== round && !k.detail.curves?.find((c) => String(c.id) === id)?.helper).forEach((id, i) => (ids[`[${i + 1}]`] = id));
    return ids;
  },
  async slot(k, o) {
    need(o, 'width');
    const ids: Made = {};
    let along: string[];
    if (o.along) along = k.curves(o.along, 'along');
    else {
      need(o, 'from', 'to');
      const line = await OPS.line(k, { op: 'line', from: o.from, to: o.to, construction: true });
      along = [(line as Made)['']];
      ids.line = along[0];
    }
    const before = new Set((k.detail.curves || []).map((c) => String(c.id)));
    k.tools.construction = Boolean(o.construction);
    await k.tools.makeSlot((k.detail.curves || []).filter((c) => along.includes(String(c.id))), k.length(o.width), k.size(o.width, 'width'));
    k.tools.construction = false;
    (k.detail.curves || []).filter((c) => !before.has(String(c.id)) && !c.helper).forEach((c, i) => (ids[`[${i + 1}]`] = String(c.id)));
    return ids;
  },
  async spline(k, o) {
    need(o, 'points');
    const pts = (o.points as At[]).map((p) => k.at(p));
    const { result } = await k.run('sketch.spline.fit_point', { points: pts.map(k.ref), periodic: Boolean(o.closed), construction: o.construction || undefined });
    return { '': made(result)[0] };
  },
  async bezier(k, o) {
    need(o, 'points');
    const pts = (o.points as At[]).map((p) => k.at(p));
    const { result } = await k.run('sketch.spline.control_point', { points: pts.map(k.ref), degree: Math.min(5, pts.length - 1), control_polygon: true, construction: o.construction || undefined });
    return { '': made(result)[0] };
  },
  async conic(k, o) {
    need(o, 'start', 'end', 'apex');
    const { result } = await k.run('sketch.conic', { start: k.ref(k.at(o.start)), end: k.ref(k.at(o.end)), apex: k.ref(k.at(o.apex)), rho: Number(o.rho) || 0.5, construction: o.construction || undefined });
    return { '': made(result)[0] };
  },
  async point(k, o) {
    need(o, 'at');
    const p = k.at(o.at, 'at');
    const { result } = await k.run('sketch.point', { point: p.at, connect: false });
    const id = String(result.point ?? result.created?.points?.[0]);
    if (p.id) await k.tie(id, p);
    return { '': id };
  },
  async text(k, o) {
    need(o, 'text', 'at', 'height');
    const [p, h] = [k.at(o.at, 'at'), k.length(o.height)];
    if (!(h > 0)) throw new Error('height must be more than 0.');
    const before = new Set((k.detail.curves || []).map((c) => String(c.id)));
    k.tools.points = [snap(p.at, p.id), snap([p.at[0] + h, p.at[1] + h])];
    await k.byTool(() => k.tools.writeText({ text: String(o.text), font: String(o.font ?? 'Arial'), bold: Boolean(o.bold), italic: Boolean(o.italic) }));
    // The line it stands on, and the side that gives its height.
    const fresh = (k.detail.curves || []).filter((c) => !before.has(String(c.id)) && c.type === 'line' && !c.link && !c.helper);
    const base = fresh.find((c) => Math.abs(c.start_at![1] - p.at[1]) < 1e-3 && Math.abs(c.end_at![1] - p.at[1]) < 1e-3);
    const side = fresh.find((c) => Math.abs(c.start_at![0] - c.end_at![0]) < 1e-3);
    const size = side ? await k.dimension([String(side.id)], k.size(o.height, 'height')) : null;
    return { ...(base ? { baseline: String(base.id) } : {}), ...(side ? { side: String(side.id) } : {}), ...(size ? { height: size } : {}) };
  },
  async image(k, o) {
    need(o, 'file', 'at', 'width');
    const file = o.file as { path: string; ratio?: number };
    if (!file?.path) throw new Error('Give a file from send_file.');
    const [p, w] = [k.at(o.at, 'at'), k.length(o.width)];
    await k.tools.addPicture(file.path, [p.at, [p.at[0] + w, p.at[1] + w * (file.ratio || 1)]], snap(p.at, p.id));
  },
  async insert(k, o) {
    need(o, 'file');
    if (!o.file?.path) throw new Error('Give a DXF or SVG file from send_file.');
    const before = new Set((k.detail.curves || []).map((c) => String(c.id)));
    await k.byTool(() => k.tools.insertDrawing(o.file.path));
    return Object.fromEntries((k.detail.curves || []).filter((c) => !before.has(String(c.id)) && editable(c)).map((c, i) => [`[${i + 1}]`, String(c.id)]));
  },
  use: (k, o) => bring(k, o, 'use'),
  intersect: (k, o) => bring(k, o, 'intersect'),
  mesh_section: (k, o) => bring(k, o, 'meshSection'),
  async offset(k, o) {
    need(o, 'distance');
    const ids = k.curves(o.curves, 'curves');
    const c = k.detail.curves!.find((x) => String(x.id) === ids[0])!;
    const d = k.length(o.distance);
    let side: Vec2;
    if (Array.isArray(o.side)) side = k.at(o.side, 'side').at;
    else {
      const pts = curvePoints(c);
      const i = Math.max(1, pts.length >> 1);
      const [a, b] = [pts[i - 1], pts[i]];
      const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const n: Vec2 = [-(b[1] - a[1]), b[0] - a[0]];
      const s = outerSide(k.detail, c, null) * (o.side === 'in' ? -1 : 1) * (d / Math.hypot(...n));
      side = [mid[0] + n[0] * s, mid[1] + n[1] * s];
      // Of a ring the side that lies outside of it can be told for certain.
      const ring = ids.length > 1 || c.type === 'circle' ? ringOf(k, ids) : null;
      if (ring && insidePolygon(side, ring) !== (o.side === 'in')) side = [mid[0] - n[0] * s, mid[1] - n[1] * s];
    }
    const { result } = await k.run('sketch.offset', { curves: ids, distance: k.size(o.distance, 'distance'), chain: false, side, construction: o.construction || undefined });
    const out = Object.fromEntries(made(result).map((id, i) => [`[${i + 1}]`, id]));
    return { ...out, ...(result.created?.dimensions?.[0] ? { distance: String(result.created.dimensions[0]) } : {}) };
  },
  async fillet(k, o) {
    need(o, 'radius');
    const { result } = await k.run('sketch.fillet', { points: corners(k, o), radius: k.size(o.radius, 'radius') });
    return { ...Object.fromEntries(made(result).map((id, i) => [i ? `[${i + 1}]` : '', id])), ...(result.created?.dimensions?.[0] ? { radius: String(result.created.dimensions[0]) } : {}) };
  },
  async chamfer(k, o) {
    need(o, 'distance');
    const d = k.length(o.distance);
    const { result } = await k.run('sketch.chamfer.two_distance', { points: corners(k, o), distance: d, distance2: o.distance2 != null ? k.length(o.distance2) : d });
    return Object.fromEntries(made(result).map((id, i) => [i ? `[${i + 1}]` : '', id]));
  },
  async mirror(k, o) {
    need(o, 'line');
    const entities = k.curves(o.curves, 'curves');
    const line = await k.tools.hold(k.pick(o.line)[0]);
    const { result } = await k.run('sketch.mirror', { entities, line });
    return Object.fromEntries(made(result).map((id, i) => [`[${i + 1}]`, id]));
  },
  async linear_pattern(k, o) {
    need(o, 'count', 'spacing');
    const entities = k.curves(o.curves, 'curves');
    const way = (d: unknown, key: string) => (d == null ? {} : Array.isArray(d) ? { [key]: d.map(Number) } : { [key === 'dir' ? 'direction' : 'direction2']: k.curves(d, 'direction')[0] });
    const { result } = await k.run('sketch.pattern.rectangular', {
      entities, count: Math.round(k.number(o.count, 'count')), spacing: k.size(o.spacing, 'spacing'), ...way(o.direction, 'dir'),
      ...(o.count2 != null ? { count2: Math.round(k.number(o.count2, 'count2')), spacing2: k.size(o.spacing2 ?? o.spacing, 'spacing2'), ...way(o.direction2, 'dir2') } : {}),
    });
    return { pattern: String(result.pattern ?? ''), ...Object.fromEntries(made(result).map((id, i) => [`[${i + 1}]`, id])) };
  },
  async circular_pattern(k, o) {
    need(o, 'count');
    const entities = k.curves(o.curves, 'curves');
    const c = k.at(o.center ?? 'origin', 'center');
    const { result } = await k.run('sketch.pattern.circular', { entities, center: c.id ?? c.at, count: Math.round(k.number(o.count, 'count')), angle: o.angle == null ? 360 : k.length(o.angle), reversed: Boolean(o.clockwise) });
    return { pattern: String(result.pattern ?? ''), ...Object.fromEntries(made(result).map((id, i) => [`[${i + 1}]`, id])) };
  },
  async transform(k, o) {
    const entities = k.curves(o.curves, 'curves');
    const center = o.center != null ? k.at(o.center, 'center').at : [0, 0];
    const translate = o.move ? k.at(o.move, 'move').at : undefined;
    if (o.copy) {
      const { result } = await k.run('sketch.move', { entities, translate: translate ?? [0, 0], angle: Number(o.angle) || 0, center, copy: true });
      return Object.fromEntries(made(result).map((id, i) => [`[${i + 1}]`, id]));
    }
    await k.run('sketch.transform', { entities, factor: Number(o.scale) || 1, angle: Number(o.angle) || 0, center, translate: translate ?? [0, 0] });
  },
  async trim(k, o) {
    need(o, 'curve', 'at');
    await k.run('sketch.trim', { curve: k.curves(o.curve, 'curve')[0], at: k.at(o.at, 'at').at });
  },
  async extend(k, o) {
    need(o, 'point', 'to');
    const [p, to] = [k.at(o.point, 'point'), typeof o.to === 'string' && k.known(o.to) && k.detail.curves?.some((c) => String(c.id) === k.known(o.to)) ? null : k.at(o.to, 'to')];
    if (!p.id) throw new Error('point is the loose end of a curve, such as “line1.end”.');
    if (to) {
      await k.run('sketch.drag', { entity: p.id, from: p.at, to: to.at });
      if (to.id) await k.tie(p.id, to);
    } else await k.run('sketch.constraint.coincident', { a: p.id, b: k.known(o.to) });
  },
  async split(k, o) {
    need(o, 'curve', 'at');
    const pts = (Array.isArray(o.at[0]) || (typeof o.at !== 'string' && typeof o.at[0] === 'string' && k.known(o.at[0])) ? o.at : [o.at]) as At[];
    const { result } = await k.run('sketch.break', { curve: k.curves(o.curve, 'curve')[0], points: pts.map((p) => k.at(p, 'at').at) });
    return Object.fromEntries(made(result).map((id, i) => [`[${i + 1}]`, id]));
  },
  async construction(k, o) {
    const ids = k.curves(o.curves, 'curves');
    await k.run('sketch.construction', { curves: ids, value: o.on !== false });
  },
  async delete(k, o) {
    const ids = k.curves(o.items ?? o.curves, 'items');
    await k.byTool(() => k.tools.remove(ids));
  },
  async move_point(k, o) {
    need(o, 'point', 'to');
    const p = k.at(o.point, 'point');
    if (!p.id || p.id === 'origin') throw new Error('point is a point of the sketch, such as “line1.end”.');
    await k.run('sketch.drag', { entity: p.id, from: p.at, to: k.at(o.to, 'to').at });
  },
  async constrain(k, o) {
    const type = o.type === 'collinear' ? 'coincident' : String(o.type ?? '');
    if (!CONSTRAINTS.includes(type)) throw new Error(`There is no constraint “${type}”. There are: ${CONSTRAINTS.filter((c) => c !== 'symmetry').join(', ')}.`);
    const items = ([o.items ?? []].flat() as Ref[]).flatMap((r) => k.pick(r));
    const before = new Set((k.detail.constraints || []).map((c) => String(c.id)));
    let enough = true;
    await k.byTool(() => void (enough = k.tools.constrain(type, items)));
    if (!enough) throw new Error(`${type} needs more than ${items.length === 1 ? 'one item' : `${items.length} items`}${/^symm/.test(type) ? ': two like things and the line they are symmetric about, last' : ''}.`);
    const id = (k.detail.constraints || []).find((c) => !before.has(String(c.id)) && !c.helper)?.id;
    return id ? { '': String(id) } : undefined;
  },
  async auto_constrain(k, o) {
    const datum = o.point != null ? k.at(o.point, 'point') : null;
    if (datum && !datum.id) throw new Error('point is a point of the sketch, such as “line1.end”.');
    k.notes.push('auto_constrain: ' + String(await k.byTool(() => k.tools.autoConstrain({ datum: datum?.id, dimensions: o.dimensions !== false }))));
  },
  async dimension(k, o) {
    const items = ([o.items ?? []].flat() as Ref[]).flatMap((r) => k.pick(r));
    if (!items.length) throw new Error('items is missing: one curve, or two things to measure between.');
    const entities: string[] = [];
    for (const i of items) entities.push(await k.tools.hold(i));
    const angle = o.type === 'angle' || (items.length === 2 && items.every((i) => i.dir) && Math.abs(items[0].dir!.reduce((n, x, j) => n + x * items[1].dir![j], 0)) < 1 - 1e-6);
    const more = { ...(o.type ? { type: o.type } : {}), ...(o.orientation ? { orientation: o.orientation } : {}) };
    if (o.value == null) {
      const { result } = await k.run('sketch.dimension', { entities, driven: true, ...more });
      return { '': String(result.created?.dimensions?.[0] ?? result.dimension ?? result.id ?? '') };
    }
    const id = await k.dimension(entities, k.size(o.value, 'value', angle ? 'deg' : 'mm'), more);
    return id ? { '': String(id) } : undefined;
  },
  async set_dimension(k, o) {
    need(o, 'dimension', 'value');
    const id = k.known(String(o.dimension)) ?? String(o.dimension);
    const c = k.detail.constraints?.find((x) => String(x.id) === id || x.param === id);
    if (!c?.param) throw new Error(`There is no dimension “${o.dimension}” that can be set.`);
    const value = k.size(o.value, 'value', /angle/.test(String(c.type ?? c.kind)) ? 'deg' : 'mm');
    // The width of a slot is kept as half of it.
    await k.run('parameters.change', { name: c.param, expression: slotCap(k.detail, c) ? `(${value})/2` : value });
  },
};

const pointAt = (k: Sketcher, at: Vec2, not: string) => {
  const p = (k.detail.points || []).find((x) => x.at && String(x.id) !== not && dist2(x.at, at) < 1e-6);
  return p && String(p.id);
};
function ringOf(k: Sketcher, ids: string[]): Vec2[] | null {
  const left = (k.detail.curves || []).filter((c) => ids.includes(String(c.id))).map(curvePoints).filter((p) => p.length > 1);
  const out = [...(left.shift() ?? [])];
  while (left.length) {
    const end = out[out.length - 1];
    const i = left.findIndex((p) => dist2(p[0], end) < 1e-4 || dist2(p[p.length - 1], end) < 1e-4);
    if (i < 0) return null;
    const [p] = left.splice(i, 1);
    out.push(...(dist2(p[0], end) < 1e-4 ? p : [...p].reverse()).slice(1));
  }
  return out.length > 2 && dist2(out[0], out[out.length - 1]) < 1e-4 ? out : null;
}
function corners(k: Sketcher, o: Op): unknown[] {
  const list = o.corners ?? o.at;
  if (list == null) throw new Error('corners is missing: points where two curves meet, or pairs of curves.');
  const many = (Array.isArray(list) && !list.every((x: unknown) => typeof x === 'number') ? list : [list]) as unknown[];
  return many.map((c) => {
    if (Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'string' && k.detail.curves?.some((y) => String(y.id) === k.known(x)))) return { a: k.known(c[0]), b: k.known(c[1]) };
    const p = k.at(c as At, 'A corner');
    if (!p.id) throw new Error(`There is no corner at ${JSON.stringify(c)}.`);
    return p.id;
  });
}
async function bring(k: Sketcher, o: Op, by: SketchTool): Promise<Made> {
  const items = ([o.items ?? []].flat() as Ref[]).flatMap((r) => resolve(r, k.state));
  if (!items.length) throw new Error('items is missing: edges, faces or curves of the model.');
  const before = new Set((k.detail.curves || []).filter(isDrawn).map((c) => String(c.id)));
  for (const i of items) await k.byTool(() => k.tools.bring(i, by));
  return Object.fromEntries((k.detail.curves || []).filter((c) => isDrawn(c) && !before.has(String(c.id))).map((c, i) => [`[${i + 1}]`, String(c.id)]));
}
export const STEPS = Object.keys(OPS);

/** Does the steps and closes the sketch; if one of them fails, everything is as it was before. */
async function draw(k: Sketcher, ops: Op[], before: AppState, name: string, pos: number | null): Promise<string> {
  const told: string[] = [];
  let i = 0;
  try {
    for (const o of ops) {
      i++;
      const f = Object.hasOwn(OPS, String(o?.op)) ? OPS[o.op] : null;
      if (!f) throw new Error(`There is no step “${o?.op}”. There are: ${STEPS.join(', ')}.`);
      const ids = await f(k, o);
      if (!ids) continue;
      const own = o.id != null ? String(o.id) : null;
      if (own && !/^[\w -]+$/.test(own)) throw new Error('An id has only letters, numbers, spaces, - and _.');
      const list = Object.entries(ids).filter(([, x]) => x);
      if (own) for (const [part, x] of list) k.names[part ? `${own}${part.startsWith('[') ? '' : '.'}${part}` : own] = x;
      if (list.length) told.push(`${own ? '' : `step ${i} (${o.op}): `}${list.slice(0, 40).map(([p, x]) => (own ? `${own}${p.startsWith('[') || !p ? '' : '.'}${p} = ${x}` : p && !p.startsWith('[') ? `${p} ${x}` : x)).join(', ')}${list.length > 40 ? ' …' : ''}`);
    }
  } catch (e) {
    const { activeSketch } = k.state;
    if (activeSketch != null) await api.execute('sketch.cancel', {}, undefined, mark()).then((r) => take(r.state), () => {});
    throw new Error(`Step ${i} (${ops[i - 1]?.op}) did not work, so nothing was changed: ${(e as Error).message}`);
  }
  const id = k.id;
  const r = await api.execute('sketch.finish', {}, undefined, mark(), followers(k.state.timeline));
  take(r.state);
  if (pos != null) await followAll(r.state, pos, mark(), take, say);
  const now = await exact();
  const more = pos == null ? '' : changes(before, now);
  return `${sketchText(now, id)}${k.notes.map((n) => `\n\n${n}`).join('')}${told.length ? `\n\nNames of what was made:\n${told.map((t) => `  ${t}`).join('\n')}` : ''}${more && !/^Nothing/.test(more) ? `\n\n${more}` : ''}`;
}

const closed = (s: AppState) => {
  if (s.activeSketch != null) throw new Error('A sketch is open in this window.');
  if (s.doc.viewing) throw new Error('This is an older state of the document. Restore it to change it.');
};
export async function createSketch(on: Ref, name: string | undefined, ops: Op[]): Promise<string> {
  const state = await exact();
  closed(state);
  const [plane, ...rest] = resolve(on, state);
  if (rest.length || (plane.kind !== 'plane' && !(plane.kind === 'face' && plane.surfaceType === 'plane'))) throw new Error(`A sketch lies on one plane or flat face, such as “Top” or “face:Part 1/F1:+z”, but this is ${[plane, ...rest].slice(0, 5).map((x) => refOf(x, state)).join('; ')}.`);
  const c = { state, bodies: state.bodies, editing: false };
  const frame = planeFrame(c, plane);
  const at = plane.kind === 'plane' && frame && ['Top', 'Front', 'Right'].includes(plane.id) ? frame : planeRef(c, plane);
  const k = new Sketcher(state);
  const called = name || nextName(state.timeline, 'Sketch');
  await k.run('sketch.create', { plane: at, name: called }, { kind: 'sketch', values: {}, sels: { plane: [plane] } });
  return draw(k, ops, state, called, null);
}
export async function editSketch(sketch: string, on: Ref | undefined, name: string | undefined, ops: Op[]): Promise<string> {
  const state = await exact();
  closed(state);
  const t = featureNamed(state, sketch.replace(/^sketch:/, ''));
  if (!isSketch(t)) throw new Error(`${t.name} is no sketch. Use edit_feature for it.`);
  const k = new Sketcher(state);
  await k.run('sketch.edit', { sketch: t.id });
  if (on) {
    const [plane] = resolve(on, state);
    const c = { state, bodies: state.bodies, editing: false };
    const frame = planeFrame(c, plane);
    await k.run('sketch.redefine', { sketch: t.id, plane: plane.kind === 'plane' && frame && ['Top', 'Front', 'Right'].includes(plane.id) ? frame : planeRef(c, plane) }, { kind: 'sketch', values: {}, sels: { plane: [plane] } });
  }
  const text = await draw(k, ops, state, t.name, t.pos);
  if (!name || name === t.name) return text;
  take((await api.execute('timeline.rename', { feature: t.id, name }, undefined, mark())).state);
  return `${text}\n\nRenamed: ${t.name} is now ${name}.`;
}
