import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { jointValues } from './joints';
import type { AppState, BodySnapshot, CompositePart, DialogKind, JointItem, PreviewResponse, SelectionItem, TimelineItem } from '../types';
import { bodyModel, ownerFeature } from '../viewer/bodyModel';
import { asNow, followAll, signature } from './follow';
import { FEATURES, allFields, holeSize, hostBody, requiredBoxes, type Build, type Ctx, type Field, type Sels, type Values } from './defs';
import { bodyItem } from '../viewer/bodyModel';
import { turned } from '../viewer/pick';
import { startIn } from './common';

export interface Session {
  kind: DialogKind;
  name: string;
  renamed: boolean;
  values: Values;
  sels: Sels;
  /** The selection box that takes clicks. */
  focus: string | null;
  touched: Set<string>;
  /** Something was selected at least once, so empty boxes show as errors. */
  started: boolean;
  editing: { id: number; position: number; featurePos: number } | null;
  base: BodySnapshot[] | null;
}

/** Sizes that carry over to the next feature of the same kind; an extrude always starts afresh. */
const CARRY: DialogKind[] = ['fillet', 'chamfer', 'shell', 'thicken', 'draft', 'rib'];
const SIZES_KEY = 'solidshape.lastSizes';
const lastSizes: Partial<Record<DialogKind, Values>> = (() => {
  try {
    return JSON.parse(localStorage.getItem(SIZES_KEY) || '{}');
  } catch {
    return {};
  }
})();

/** Sizes typed in another unit stay behind. */
const carried = (kind: DialogKind, unit: string): Values =>
  Object.fromEntries(Object.entries(lastSizes[kind] ?? {}).filter(([, v]) => !/^[-\d.]+ (mm|in)$/.test(String(v)) || String(v).endsWith(unit)));

export function nextName(timeline: Array<{ name: string }>, title: string): string {
  let n = 0;
  for (const t of timeline) {
    const m = t.name.match(/^(.*) (\d+)$/);
    if (m && m[1] === title) n = Math.max(n, Number(m[2]));
  }
  return `${title} ${n + 1}`;
}

const boxFields = (fields: Field[], v: Values) => allFields(fields, v).filter((f): f is Extract<Field, { t: 'box' }> => f.t === 'box');

export function accepts(f: Extract<Field, { t: 'box' }>, s: SelectionItem): boolean {
  const a = f.accept;
  // A curve in space has no regions and no plane.
  if (s.kind === 'sketch') return Boolean(f.whole) && !(s.space && (a.flat || !a.kinds.some((k) => k === 'sketchCurve' || k === 'sketchPoint')));
  if (!a.kinds.includes(s.kind)) return false;
  if (s.kind === 'face') {
    if (a.planar && s.surfaceType !== 'plane') return false;
    if (a.axial && !s.axis) return false;
    if (a.round && !turned(s.surfaceType)) return false;
  }
  if ((s.kind === 'edge' || s.kind === 'sketchCurve') && a.straight && !s.dir) return false;
  if ((s.kind === 'edge' || s.kind === 'sketchCurve') && a.round && !s.axis) return false;
  if ((s.kind === 'edge' || s.kind === 'sketchCurve') && a.axial && !s.axis && !s.dir) return false;
  if (a.flat && s.space) return false;
  return true;
}

export function useFeature(state: AppState, onState: (s: AppState) => void, onError: (m: string) => void) {
  const [session, setSession] = useState<Session | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [opacity, setOpacity] = useState(0.7);
  const [final, setFinal] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The same at once, so that a double click does not build the feature twice. */
  const sending = useRef(false);
  const seq = useRef(0);
  /** The preview that is asked for next, whether one is on its way, and which dialog they are for. */
  const waiting = useRef<(() => Promise<void>) | null>(null);
  const running = useRef(false);
  const era = useRef(0);
  const quiet = useRef(0);

  const ctx = useMemo<Ctx>(
    () => ({ state, bodies: session?.base ?? state.bodies, editing: Boolean(session?.editing) }),
    [state, session?.base, session?.editing]
  );
  const def = session ? FEATURES[session.kind] ?? null : null;
  const fields = useMemo(() => (session && def ? def.fields(session.values, session.sels, ctx) : []), [session, def, ctx]);
  const missing = useMemo(
    () => (session ? requiredBoxes(fields, session.values).filter((f) => !session.sels[f.key]?.length).map((f) => f.key) : []),
    [fields, session]
  );
  const built = useMemo<Build | string | null>(
    () => (session && def && !missing.length ? def.build(session.values, session.kind === 'joint' ? asNow(session.sels, ctx.bodies.map(bodyModel), state) : session.sels, ctx) : null),
    [session, def, missing, ctx, state]
  );
  const build = built && typeof built !== 'string' ? built : null;

  const stopPreview = useCallback(() => {
    seq.current++;
    era.current++;
    waiting.current = null;
    window.clearTimeout(quiet.current);
    setPreview(null);
  }, []);

  // Live preview, rerun whenever what would be sent changes.
  const editing = session?.editing ?? null;
  const naming = session?.name;
  const key = build ? JSON.stringify([build.command, build.params, build.before, build.steps, build.setup, build.iso, editing, final]) : '';
  useEffect(() => {
    if (!build || build.keep) {
      stopPreview();
      return;
    }
    const mine = ++seq.current;
    const now = era.current;
    /** Whether there is another way to build it, which is tried next. */
    const mend = (error?: string | null) => {
      const more = session && def?.mend?.(session.values, session.sels, ctx, error ?? '');
      if (more) setSession((s) => (s?.kind === session.kind ? { ...s, values: { ...s.values, ...more } } : s));
      return Boolean(more);
    };
    const ask = async () => {
      const tool = ['add', 'remove', 'intersect'].includes(build.op) && !final && 'operation' in build.params;
      const { targets, ...rest } = build.params;
      void targets;
      // The part keeps its name while its feature is being edited.
      const before = new Set(ctx.bodies.map((b) => b.name));
      const own =
        editing && !final && build.params.operation === 'new_body'
          ? ctx.state.bodies.find((b) => !before.has(b.name) && b.faces.some((f) => ownerFeature(f.name) === editing.id))?.name
          : undefined;
      try {
        const r = await api.previewFeature({
            command: build.command,
            name: naming,
            params: own ? { ...build.params, body_name: own } : build.params,
            before: build.before,
            or: build.or,
            steps: build.steps,
            setup: build.setup,
            editing: editing && { id: editing.id, position: editing.position },
            finalPreview: final,
            iso: build.iso,
            ghost: tool ? { command: build.command, params: { ...rest, operation: 'new_body' } } : null,
          });
        // While something is dragged, one that is a step behind still shows where it is going.
        if (now !== era.current || r.stale || (mine !== seq.current && r.ok === false)) return;
        // The engine still holds the name for the rolled-back part and answers with "Part 1 (2)".
        const made = own && r.created?.length === 1 ? r.created[0] : null;
        const named = (list: PreviewResponse['bodies']) => (made ? list?.map((b) => (b.name === made ? { ...b, name: own! } : b)) : list);
        if (r.ok === false && mine === seq.current && mend(r.error)) return;
        const shown = { ...r, bodies: named(r.bodies), created: made ? [own!] : r.created, op: build.op };
        setPreview(shown);
        if (!r.rough || mine !== seq.current) return;
        // Once things are quiet it gets its exact faces and edges.
        window.clearTimeout(quiet.current);
        quiet.current = window.setTimeout(async () => {
          if (mine !== seq.current || running.current) return;
          const f = await api.finePreview().catch(() => null);
          if (f?.bodies && mine === seq.current) setPreview((p) => (p === shown ? { ...shown, bodies: named(f.bodies) } : p));
        }, 50);
      } catch (e) {
        if (mine === seq.current && !mend((e as Error).message)) setPreview({ ok: false, error: (e as Error).message });
      }
    };
    // One at a time, always the newest: the next starts the moment the last is back.
    waiting.current = ask;
    if (!running.current) {
      running.current = true;
      void (async () => {
        while (waiting.current) {
          const next = waiting.current;
          waiting.current = null;
          await next();
        }
        running.current = false;
      })();
    }
    // Somebody else may change the model under an open dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, state.doc.revision]);

  const close = useCallback(() => {
    stopPreview();
    setSession(null);
    setFinal(false);
  }, [stopPreview]);

  /** Applies what follows from a new set of selections: operation, scope, titles. */
  const settle = useCallback(
    (s: Session, c: Ctx): Session => {
      const d = FEATURES[s.kind]!;
      let values = s.values;
      if (d.adapt && (!s.editing || s.kind === 'thread' || s.kind === 'advancedThread')) values = { ...values, ...d.adapt(values, s.sels, c, s.touched) };
      let sels = s.sels;
      if (!s.editing && !s.touched.has('scope') && 'op' in values && values.op !== 'new') {
        const host = hostBody(s.sels.profiles, c) ?? Object.values(s.sels).flat().find((x) => x.body)?.body ?? c.bodies.filter((b) => b.visible)[0]?.name;
        // Faces to thicken bring all the parts they are on.
        const all = s.kind === 'thicken' ? [...new Set((s.sels.seeds || []).filter((x) => x.kind === 'face').map((x) => x.body!))] : [];
        const hosts = all.length ? all : host ? [host] : [];
        if (hosts.length && (sels.scope?.[0]?.body !== hosts[0] || (all.length && sels.scope.length !== all.length))) sels = { ...sels, scope: hosts.map(bodyItem) };
      }
      if (s.kind === 'hole' && !s.touched.has('scope') && sels.points?.length && !sels.scope?.length) {
        const all = c.bodies.filter((b) => b.visible);
        if (all.length === 1) sels = { ...sels, scope: [bodyItem(all[0].name)] };
      }
      const name = d.autoTitle && !s.renamed ? d.autoTitle(values, c, s.name) : s.name;
      return { ...s, values, sels, name };
    },
    []
  );

  const open = useCallback(
    (kind: DialogKind, picked: SelectionItem[], from: AppState = state, preset: Values = {}) => {
      const d = FEATURES[kind];
      if (!d) return;
      const values = { ...startIn(d.defaults, kind, from.doc.units), ...carried(kind, from.doc.units), ...preset };
      const c: Ctx = { state: from, bodies: from.bodies, editing: false };
      const boxes = boxFields(d.fields(values, {}, c), values);
      const sels: Sels = {};
      for (const item of picked) {
        const box = boxes.find((b) => b.key !== 'scope' && accepts(b, item) && !(b.max && (sels[b.key]?.length ?? 0) >= b.max));
        if (box) sels[box.key] = [...(sels[box.key] || []), item];
      }
      const focus = boxes.find((b) => b.key !== 'scope' && !sels[b.key]?.length)?.key ?? boxes[0]?.key ?? null;
      const started = Object.keys(sels).length > 0;
      setPreview(null);
      setFinal(false);
      setSession(
        settle(
          { kind, name: nextName([...from.timeline, ...from.composites], d.title), renamed: false, values, sels, focus: started ? (boxes[0]?.key ?? focus) : focus, touched: new Set(), started, editing: null, base: null },
          c
        )
      );
    },
    [state, settle]
  );

  const editComposite = useCallback(
    (c: CompositePart) => {
      setPreview(null);
      setFinal(false);
      const parts = c.bodies.filter((n) => state.bodies.some((b) => b.name === n)).map(bodyItem);
      setSession({ kind: 'compositePart', name: c.name, renamed: true, values: { id: c.id, closed: c.closed }, sels: { parts }, focus: 'parts', touched: new Set(), started: true, editing: null, base: null });
    },
    [state]
  );

  const editJoint = useCallback(
    (j: JointItem) => {
      setPreview(null);
      setFinal(false);
      setSession({
        kind: 'joint',
        name: j.name,
        renamed: false,
        values: jointValues(j, state),
        sels: j.ui ? asNow(j.ui.sels, state.bodies.map(bodyModel), state) : {},
        focus: 'a',
        touched: new Set(),
        started: true,
        editing: { id: j.id, position: 0, featurePos: Infinity },
        base: null,
      });
    },
    [state]
  );

  const edit = useCallback(
    async (item: TimelineItem) => {
      const r = await api.inspectFeature(item.id);
      const ui = r.ui;
      const kind = ui?.kind;
      const d = kind && FEATURES[kind];
      if (/^Import /.test(item.name) && !ui) throw new Error(`${item.name} holds an imported shape. There is nothing to edit in it, but other features can change it.`);
      if (!ui || !kind || !d) throw new Error(`${item.name} was not made in SolidShape, so its dialog cannot be reopened.`);
      const models = r.baseBodies.map(bodyModel);
      const sels = asNow(ui.sels, models, state);
      const values = { ...d.defaults, ...ui.values };
      const c: Ctx = { state, bodies: r.baseBodies, editing: true };
      const boxes = boxFields(d.fields(values, sels, c), values);
      setPreview(null);
      setFinal(false);
      setSession({
        kind,
        name: item.name,
        renamed: d.autoTitle?.(values, c, item.name) !== item.name,
        values,
        sels,
        focus: boxes[0]?.key ?? null,
        touched: new Set(['op', 'scope', 'flip', 'size', 'pitch', 'diameter']),
        started: true,
        editing: { id: item.id, position: r.position ?? item.pos, featurePos: r.featurePos ?? item.pos },
        base: r.baseBodies,
      });
    },
    [state]
  );

  // What an edited feature is built on may be changed by somebody else, and the feature itself deleted.
  const based = useRef(state.doc.revision);
  useEffect(() => {
    const was = based.current;
    based.current = state.doc.revision;
    const id = session?.base ? session.editing?.id : null;
    if (id == null || was === state.doc.revision) return;
    if (!state.timeline.some((t) => t.id === id)) {
      close();
      return onError(`${session!.name} was deleted.`);
    }
    void api.inspectFeature(id).then(
      (r) => {
        const models = r.baseBodies.map(bodyModel);
        setSession((s) => (s?.editing?.id === id ? { ...s, base: r.baseBodies, sels: asNow(s.sels, models, state), editing: { ...s.editing, position: r.position ?? s.editing.position, featurePos: r.featurePos ?? s.editing.featurePos } } : s));
      },
      () => {}
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.doc.revision]);

  const update = useCallback(
    (fn: (s: Session) => Session) => setSession((s) => (s ? settle(fn(s), { state, bodies: s.base ?? state.bodies, editing: Boolean(s.editing) }) : s)),
    [settle, state]
  );

  const setValue = useCallback(
    (key: string, value: unknown) =>
      update((s) => {
        const values: Values = { ...s.values, [key]: value };
        const touched = new Set(s.touched).add(key);
        // A cut goes into the material, so choosing Remove turns the arrow round until the user turns it back.
        if (key === 'op' && s.kind === 'extrude' && !touched.has('flip')) values.flip = value === 'remove' || value === 'intersect';
        if (s.kind === 'hole' && ['standard', 'type', 'size', 'bolt', 'fit', 'pitch', 'tap'].includes(key)) Object.assign(values, holeSize(values, key));
        const had = boxFields(FEATURES[s.kind]!.fields(s.values, s.sels, ctx), s.values);
        const fs = boxFields(FEATURES[s.kind]!.fields(values, s.sels, ctx), values);
        // A box that now asks for something else lets go of what it held.
        const sels = { ...s.sels };
        for (const f of fs) {
          const before = had.find((h) => h.key === f.key);
          if (before && before.label !== f.label && sels[f.key]?.length) sels[f.key] = sels[f.key].filter((x) => accepts(f, x));
        }
        const next = { ...s, values, touched, sels };
        // What a choice asks for is picked next.
        const asked = fs.find((f) => f.key !== 'scope' && !f.optional && !sels[f.key]?.length && had.find((h) => h.key === f.key)?.label !== f.label);
        if (asked && (sels[s.focus!]?.length || !fs.some((f) => f.key === s.focus))) return { ...next, focus: asked.key };
        const keep = fs.some((f) => f.key === s.focus);
        const empty = fs.find((f) => f.key !== 'scope' && !s.sels[f.key]?.length);
        return { ...next, focus: keep && !(empty && !['depth', 'flip'].includes(key) && !s.sels[s.focus!]?.length) ? s.focus : empty?.key ?? fs[0]?.key ?? null };
      }),
    [update, ctx]
  );

  /** A click in the view or the feature list, while a dialog is open. */
  const pick = useCallback(
    (item: SelectionItem) =>
      update((s) => {
        const boxes = boxFields(FEATURES[s.kind]!.fields(s.values, s.sels, ctx), s.values);
        const box = boxes.find((b) => b.key === s.focus);
        if (!box || !accepts(box, item)) return s;
        const list = s.sels[box.key] || [];
        const have = list.some((x) => x.kind === item.kind && x.id === item.id);
        const next = have ? list.filter((x) => !(x.kind === item.kind && x.id === item.id)) : box.max === 1 ? [item] : [...list, item];
        const sels = { ...s.sels, [box.key]: next };
        const touched = box.key === 'scope' ? new Set(s.touched).add('scope') : s.touched;
        // A box for a single entity is done after one click: the next empty one takes over.
        let focus = s.focus;
        if (!have && box.max === 1) focus = boxes.find((b) => b.key !== 'scope' && !sels[b.key]?.length)?.key ?? s.focus;
        return { ...s, sels, touched, focus, started: true };
      }),
    [update, ctx]
  );

  const removePick = useCallback(
    (key: string, index: number) =>
      update((s) => ({
        ...s,
        sels: { ...s.sels, [key]: index < 0 ? [] : s.sels[key].filter((_, i) => i !== index) },
        touched: key === 'scope' ? new Set(s.touched).add('scope') : s.touched,
        focus: key,
      })),
    [update]
  );

  /** Gives the model as it is then, or nothing when it did not work. */
  const accept = useCallback(async (): Promise<AppState | undefined> => {
    if (!session || !build || sending.current) return;
    sending.current = true;
    setBusy(true);
    waiting.current = null;
    window.clearTimeout(quiet.current);
    try {
      if (build.keep) {
        const r = await api.updateMeta({ composite: { ...build.keep, name: session.name } });
        onState(r.state);
        close();
        return r.state;
      }
      const f = allFields(fields, session.values);
      lastSizes[session.kind] = {
        ...lastSizes[session.kind],
        ...Object.fromEntries(f.filter((x) => x.t === 'num' && x.unit !== '').map((x) => [(x as { key: string }).key, session.values[(x as { key: string }).key]])),
      };
      if (!CARRY.includes(session.kind)) delete lastSizes[session.kind];
      localStorage.setItem(SIZES_KEY, JSON.stringify(lastSizes));
      const gesture = `feature-${Date.now()}`;
      const r = await api.commitFeature({
        command: build.command,
        params: build.params,
        name: session.name,
        ui: { kind: session.kind, values: session.values, sels: session.sels },
        consumes: build.consumes,
        before: build.before,
        or: build.or,
        steps: build.steps,
        setup: build.setup,
        editing: session.editing?.id ?? null,
        sig: signature(build),
        gesture,
      });
      onState(r.state);
      close();
      return session.editing ? await followAll(r.state, r.state.timeline.find((t) => t.id === (r.result.feature ?? session.editing!.id))?.pos ?? 0, gesture, onState, onError) : r.state;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setPreview((p) => ({ ...(p || {}), ok: false, error: m }));
      onError(m);
    } finally {
      // The dialog is gone once React has drawn.
      setTimeout(() => (sending.current = false), 50);
      setBusy(false);
    }
  }, [session, build, fields, onState, onError, close]);

  const error = typeof built === 'string' ? built : preview && preview.ok === false ? preview.error || 'This cannot be built.' : null;
  const invalid = Boolean(session) && (!build || Boolean(error));

  /** Whether anything comes after the feature being edited, so "Final" has something to show. */
  const hasLater = Boolean(session?.editing && state.timeline.some((t) => t.pos > session.editing!.featurePos));

  return {
    /** What a bare number stands for. */
    unit: state.doc.units,
    session, hasLater, def, fields, missing, build, preview, error, invalid, busy, opacity, final,
    setOpacity, setFinal, open, edit, editComposite, editJoint, close, accept, setValue, pick, removePick, update,
  };
}
export type FeatureApi = ReturnType<typeof useFeature>;
