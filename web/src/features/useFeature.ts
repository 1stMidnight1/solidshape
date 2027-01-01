import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { AppState, CompositePart, DialogKind, JointItem, PreviewResponse, SelectionItem, TimelineItem } from '../types';
import { bodyModel, ownerFeature } from '../viewer/bodyModel';
import { accepts, begin, boxFields, buildOf, commit, contextOf, isAsWas, missingIn, reopen, reopenComposite, reopenJoint, settle, withValue, type Session } from './dialog';
import { asNow, stopFollowing } from './follow';
import { copiesIn } from './simple';
import { FEATURES, allFields, type Build, type Ctx, type Values } from './defs';
import { NEW, startWork, working } from '../work';

/** Sizes that carry over to the next feature of the same kind; an extrude always starts afresh. */
const CARRY: DialogKind[] = ['fillet', 'chamfer', 'shell', 'thicken', 'draft', 'rib', 'autoLayout'];
const SIZES_KEY = 'solidshape.lastSizes';
const lastSizes: Partial<Record<DialogKind, Values>> = (() => {
  try {
    return JSON.parse(localStorage.getItem(SIZES_KEY) || '{}');
  } catch {
    return {};
  }
})();

/** A pattern with more instances than this is only built once the user says so. */
const LOTS = 1000;

/** Sizes in another unit stay behind, and those with variables, which another document does not have. */
const carried = (kind: DialogKind, unit: string): Values =>
  Object.fromEntries(Object.entries(lastSizes[kind] ?? {}).filter(([, v]) => !/[a-z"]/i.test(String(v).replace(new RegExp(`^([-\\d./ ]+) (${unit}|deg)$`), '$1'))));

/** A box of the dialog holds what is not a number, while the feature still has the one before. Leads there. */
export function wrongNumber(): boolean {
  const box = document.querySelector<HTMLInputElement>('.ss-dlg .ss-num.bad');
  box?.focus();
  return Boolean(box);
}

export function useFeature(state: AppState, onState: (s: AppState) => void, onError: (m: string) => void) {
  const [session, setSession] = useState<Session | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [opacity, setOpacity] = useState(0.7);
  const [final, setFinal] = useState(false);
  /** The dialog that is being accepted. */
  const [sent, setSent] = useState<number | null>(null);
  /** How many instances the user has agreed to in this dialog. */
  const [agreed, setAgreed] = useState(LOTS);
  /** The same at once, so that a double click does not build the feature twice; who asks again gets the same answer. */
  const sending = useRef<{ dialog: number; done: Promise<AppState | undefined>; sent: Promise<void> | null } | null>(null);
  const seq = useRef(0);
  /** The preview that is asked for next, whether one is on its way, and which dialog they are for. */
  const waiting = useRef<{ ask: () => Promise<void>; of: number } | null>(null);
  const running = useRef(false);
  const era = useRef(0);
  const quiet = useRef(0);
  /** Counts the dialogs that were opened: a late answer closes only the one it is for. */
  const dialogs = useRef(0);

  const ctx = useMemo<Ctx>(
    () => contextOf(state, session),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, session?.base, session?.editing]
  );
  const def = session ? FEATURES[session.kind] ?? null : null;
  const fields = useMemo(() => (session && def ? def.fields(session.values, session.sels, ctx) : []), [session, def, ctx]);
  const missing = useMemo(() => (session ? missingIn(session, fields).map((f) => f.key) : []), [fields, session]);
  const built = useMemo<Build | string | null>(() => (session && !missing.length ? buildOf(session, ctx) : null), [session, missing, ctx]);
  const whole = built && typeof built !== 'string' ? built : null;
  const copies = whole?.full ? 0 : whole?.copies ?? 0;
  // One that is there already was agreed to when it was made.
  const reopened = useRef(false);
  useEffect(() => {
    if (!whole || !reopened.current) return;
    reopened.current = false;
    if (copies > LOTS) setAgreed(copies);
  }, [whole, copies]);
  /** Waits for an answer. */
  const lots = copies > agreed ? copies : null;
  const build = lots ? null : whole;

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
  const key = build ? JSON.stringify([build.command, build.params, build.before, build.steps, build.setup, build.iso, build.full, editing, final]) : '';
  useEffect(() => {
    if (!build || build.keep) {
      stopPreview();
      return;
    }
    // Nothing to ask the engine: the copies are only drawn.
    if (build.full && !final) {
      stopPreview();
      setPreview({ ok: true, op: build.op, bodies: ctx.bodies, created: [] });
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
            // Drawn copies find their place by the names of faces.
            exact: copiesIn(ctx.state.timeline).length > 0 || undefined,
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
    waiting.current = { ask, of: editing?.id ?? NEW };
    if (!running.current) {
      running.current = true;
      void (async () => {
        while (waiting.current) {
          const next = waiting.current;
          waiting.current = null;
          await working(next.of, next.ask);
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

  const show = useCallback((s: Session | null) => {
    if (!s) return;
    dialogs.current++;
    setPreview(null);
    setFinal(false);
    setAgreed(LOTS);
    reopened.current = Boolean(s.editing);
    setSession(s);
  }, []);
  const open = useCallback(
    (kind: DialogKind, picked: SelectionItem[], from: AppState = state, preset: Values = {}) => show(begin(kind, picked, from, { ...carried(kind, from.doc.units), ...preset })),
    [state, show]
  );
  const editComposite = useCallback((c: CompositePart) => show(reopenComposite(c, state)), [state, show]);
  const editJoint = useCallback((j: JointItem) => show(reopenJoint(j, state)), [state, show]);
  const edit = useCallback(async (item: TimelineItem) => show(await reopen(item, state)), [state, show]);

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

  const update = useCallback((fn: (s: Session) => Session) => setSession((s) => (s ? settle(fn(s), contextOf(state, s)) : s)), [state]);

  const setValue = useCallback((key: string, value: unknown) => update((s) => withValue(s, key, value, ctx)), [update, ctx]);

  /** A click in the view or the feature list, while a dialog is open. */
  const pick = useCallback(
    (item: SelectionItem) =>
      update((s) => {
        const boxes = boxFields(FEATURES[s.kind]!.fields(s.values, s.sels, ctx), s.values);
        const box = boxes.find((b) => b.key === s.focus);
        if (!box || !accepts(box, item)) return s;
        const list = s.sels[box.key] || [];
        const have = list.some((x) => x.kind === item.kind && x.id === item.id);
        const next = have ? list.filter((x) => !(x.kind === item.kind && x.id === item.id)) : [...(box.max ? list.slice(0, box.max - 1) : list), item];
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
  const send = async (): Promise<AppState | undefined> => {
    if (!session || !build) return;
    const mine = dialogs.current;
    setSent(mine);
    waiting.current = null;
    window.clearTimeout(quiet.current);
    const work = startWork(editing?.id ?? NEW);
    // What follows from it says so itself.
    const made = () => {
      work.done();
      if (mine === dialogs.current) close();
    };
    try {
      if (isAsWas(session, build)) {
        close();
        return state;
      }
      const f = allFields(fields, session.values);
      if (!build.keep) {
        lastSizes[session.kind] = {
          ...lastSizes[session.kind],
          ...Object.fromEntries(f.filter((x) => x.t === 'num' && x.unit !== '').map((x) => [(x as { key: string }).key, session.values[(x as { key: string }).key]])),
        };
        if (!CARRY.includes(session.kind)) delete lastSizes[session.kind];
        localStorage.setItem(SIZES_KEY, JSON.stringify(lastSizes));
      }
      return (await commit(session, build, onState, onError, made)).state;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (mine === dialogs.current) setPreview((p) => ({ ...(p || {}), ok: false, error: m }));
      onError(m);
    } finally {
      work.done();
      // The dialog is gone once React has drawn.
      setTimeout(() => {
        if (sending.current?.dialog === mine) sending.current = null;
      }, 50);
      setSent((n) => (n === mine ? null : n));
    }
  };
  const latest = useRef(send);
  latest.current = send;
  const accept = useCallback(() => {
    const [mine, before] = [dialogs.current, sending.current];
    if (before?.dialog === mine) return before.done;
    if (!session || !build || wrongNumber()) return Promise.resolve(undefined);
    // What follows from the last feature may still be worked out; this one comes after that.
    let went = () => {};
    const sent = before ? new Promise<void>((done) => (went = done)) : null;
    const done = before
      ? before.done.then(() => {
          const now = mine === dialogs.current ? latest.current() : undefined;
          went();
          return now;
        })
      : send();
    if (before) setSent(mine);
    const job = { dialog: mine, done, sent };
    sending.current = job;
    void sent?.then(() => (job.sent = null));
    return done;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, build, fields, onState, onError, close]);

  /** A dialog that was accepted while the last feature was still worked out is sent before the window goes to another tab. */
  const handOver = useCallback(async () => {
    if (!sending.current?.sent) return;
    stopFollowing();
    await sending.current.sent;
  }, []);

  const error = typeof built === 'string' ? built : preview && preview.ok === false ? preview.error || 'This cannot be built.' : null;
  const invalid = Boolean(session) && (!build || Boolean(error));

  /** Whether anything comes after the feature being edited, so "Final" has something to show. */
  const hasLater = Boolean(session?.editing && state.timeline.some((t) => t.pos > session.editing!.featurePos));

  return {
    /** What a bare number stands for. */
    unit: state.doc.units,
    session, hasLater, def, fields, missing, build, preview, error, invalid, busy: sent != null && sent === dialogs.current, opacity, final, lots,
    agree: () => setAgreed(copies),
    setOpacity, setFinal, open, edit, editComposite, editJoint, close, accept, handOver, setValue, pick, removePick, update,
  };
}
export type FeatureApi = ReturnType<typeof useFeature>;
