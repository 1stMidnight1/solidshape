import { useCallback, useEffect, useMemo, useRef } from 'react';
import { docId, go, library } from '../library';
import { api, chooseFiles } from '../api';
import type { ConstraintTool } from '../toolbars';
import type { SettingsTab } from '../components/Settings';
import { accepts } from '../features/dialog';
import type { Accept, SelectionItem, TabItem } from '../types';
import { bodyItem, bodyModel, findEdge, findFace } from '../viewer/bodyModel';
import { toThree } from '../viewer/rig';
import { brings } from '../viewer/SketchTools';
import { Basis, DEFAULT_FRAMES, sketchFrame } from '../viewer/sketchGeom';
import { CORNER, PLANE_BOX, READ_ONLY, SHAPE_FILES, WHOLE_PARTS, same } from './state';
import { isPlane, rowItem } from './rows';
import type { AppParts } from './parts';

/** What is selected and what a click in the model or in a list means; opening tabs and files. */
export function usePicking(app: AppParts) {
  const {
    assembly, coloring, configuring, constraint, createSketch, fail, feature, inSketch, instanceOf, moving, notify, place, resetDialogs, rig, section, selection, session,
    setColoring, setConfiguring, setConstraint, setNotice, setPopup, setSection, setSelection, setState, setTool, sketch, state, tool, utility, version, view, waiting,
  } = app;

  // What is selected may be gone after an undo or a change.
  useEffect(() => {
    const there = (s: SelectionItem): boolean => {
      if (s.kind === 'joint') return Boolean(state.assembly?.joints.some((j) => String(j.id) === s.id));
      if (s.body) {
        const b = state.bodies.find((x) => x.name === s.body);
        if (!b) return false;
        // Its faces and edges are on the way.
        if (b.rough) return true;
        if (s.kind === 'face') return Boolean(findFace([bodyModel(b)], s));
        if (s.kind === 'edge') return Boolean(findEdge([bodyModel(b)], s));
        return s.kind !== 'vertex' || !s.point || bodyModel(b).verts.some((v) => v.distanceTo(toThree(s.point!)) < 1e-3);
      }
      if (s.kind === 'plane') return s.id in DEFAULT_FRAMES || state.planes.some((x) => x.name === s.id);
      if (s.sketch != null) {
        const detail = s.sketch === state.activeSketch ? state.activeSketchDetail : state.sketches.find((x) => Number(x.id) === s.sketch)?.detail;
        if (!detail) return state.timeline.some((t) => t.id === s.sketch) && !s.ref;
        // Dimensions and signs are selected by their own ids, so only what looks like a curve or point is checked.
        if (s.kind === 'sketchCurve' && /^[lca]\d+$/.test(String(s.ref))) return (detail.curves || []).some((x) => String(x.id) === s.ref);
        return s.kind !== 'sketchPoint' || !/^p\d+$/.test(String(s.ref)) || (detail.points || []).some((x) => String(x.id) === s.ref);
      }
      return s.feature == null || state.timeline.some((t) => t.id === s.feature);
    };
    setSelection((list) => (list.every(there) ? list : list.filter(there)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, state.bodies.some((b) => b.rough)]);

  const applyConstraint = useCallback(
    (c: ConstraintTool, picks: SelectionItem[]): boolean => {
      if (!sketch.constrain(c.command, picks)) return false;
      setSelection([]);
      return true;
    },
    [sketch]
  );

  const toggle = (list: SelectionItem[], item: SelectionItem) => (list.some((s) => same(s, item)) ? list.filter((s) => !same(s, item)) : [...list, item]);
  const onPick = useCallback(
    (item: SelectionItem) => {
      if (waiting || moving) {
        if (item.kind === 'plane' || (item.kind === 'face' && item.surfaceType === 'plane')) void createSketch(item);
        return;
      }
      if (session) {
        feature.pick(item);
        return;
      }
      if (coloring) {
        setColoring((c) => {
          if (c?.faces) return item.kind === 'face' ? { ...c, faces: toggle(c.faces, item) } : c;
          if (!c?.bodies || !item.body) return c;
          const names = instanceOf(item.body)?.bodies ?? [item.body];
          const rest = c.bodies.filter((n) => !names.includes(n));
          return { ...c, bodies: rest.length === c.bodies.length ? [...rest, ...names] : rest.length ? rest : c.bodies };
        });
        return;
      }
      if (configuring) {
        const hit = state.timeline.find((t) => (item.kind === 'plane' ? isPlane(t) && t.name === item.id : t.id === (item.sketch ?? item.feature)));
        const t = hit?.partOf != null ? state.timeline.find((x) => x.id === hit.partOf) : hit;
        if (!t || t.auto) return;
        setConfiguring({ feature: t.id });
        setSelection([rowItem(t)]);
        return;
      }
      if (utility === 'sectionView') {
        setSection((s) => {
          if (s.taking === 'free') return item.body ? { ...s, free: s.free.includes(item.body) ? s.free.filter((n) => n !== item.body) : [...s.free, item.body] } : s;
          const at = s.planes.findIndex((p) => same(p.item, item));
          if (at >= 0) return { ...s, at: 0, planes: s.planes.filter((_, i) => i !== at) };
          return s.planes.length >= 3 ? s : { ...s, on: true, at: s.planes.length, planes: [...s.planes, { item, offset: 0, flip: false }] };
        });
        return;
      }
      if (inSketch && brings(tool)) {
        sketch.bring(item);
        return;
      }
      // A click on a part of an instance means all of it.
      const whole = item.kind === 'body' ? instanceOf(item.body)?.bodies.map(bodyItem) : undefined;
      if (whole) {
        const on = selection.some((s) => same(s, item));
        return setSelection([...selection.filter((s) => !whole.some((w) => same(w, s))), ...(on ? [] : whole)]);
      }
      const next = toggle(selection, item);
      setSelection(next);
      if (inSketch && tool === 'constraint' && constraint) applyConstraint(constraint, next);
    },
    [waiting, moving, session, feature, selection, inSketch, tool, constraint, createSketch, applyConstraint, sketch, utility, assembly, coloring, configuring, state.timeline]
  );

  /** A box adds to what is selected. */
  const onPickMany = useCallback(
    (items: SelectionItem[]) => {
      if (waiting || moving || configuring || utility === 'sectionView' || (inSketch && brings(tool))) return;
      if (coloring) {
        setColoring((c) => (c?.faces ? { ...c, faces: [...c.faces, ...items.filter((s) => s.kind === 'face' && !c.faces!.some((h) => same(h, s)))] } : c));
        return;
      }
      if (session) {
        const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
        if (box?.t !== 'box' || box.max === 1) return;
        const have = session.sels[box.key] || [];
        for (const s of items) if (!have.some((h) => same(h, s))) feature.pick(s);
        return;
      }
      const next = [...selection, ...items.filter((s) => !selection.some((h) => same(h, s)))];
      setSelection(next);
      if (inSketch && tool === 'constraint' && constraint) applyConstraint(constraint, next);
    },
    [waiting, moving, utility, inSketch, tool, session, feature, selection, constraint, applyConstraint, coloring, configuring]
  );

  /** A row in the feature list: while a dialog is open it goes into the box that wants it. */
  const onRow = useCallback(
    (item: SelectionItem) => {
      if (session) {
        const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
        if (box?.t === 'box' && !accepts(box, item) && item.feature != null) {
          const t = state.timeline.find((x) => x.id === item.feature);
          if (t && accepts(box, { kind: 'feature', id: t.name, label: t.name, feature: t.id })) {
            feature.pick({ kind: 'feature', id: t.name, label: t.name, feature: t.id });
            return;
          }
        }
        feature.pick(item);
        return;
      }
      if (inSketch && !moving) {
        if (!['plane', 'origin'].includes(item.kind)) return;
        // Of the planes only those that cross the sketch mean something in it, least of all its own.
        const frame = item.kind === 'plane' ? DEFAULT_FRAMES[item.id] ?? state.planes.find((p) => p.name === item.id)?.frame : null;
        const own = sketchFrame(state.activeSketchDetail);
        if (frame && own && Math.abs(new Basis(frame).n.dot(new Basis(own).n)) > 1 - 1e-6) return;
        if (tool === 'dimension' || tool === 'mirror') sketch.take(item);
        else if (tool !== 'select' && tool !== 'constraint') return;
        else onPick(item);
        return;
      }
      onPick(item);
    },
    [session, feature, state.timeline, state.planes, state.activeSketchDetail, inSketch, moving, tool, sketch, onPick]
  );

  const chooseConstraint = useCallback(
    (c: ConstraintTool) => {
      if (tool === 'constraint' && constraint?.command === c.command) return setTool('select');
      setConstraint(c);
      if (applyConstraint(c, selection)) return;
      setTool('constraint');
    },
    [applyConstraint, selection, tool, constraint]
  );

  const accept = useMemo<Accept | null>(() => {
    if (waiting || moving) return PLANE_BOX;
    if (coloring) return coloring.faces ? { kinds: ['face'] } : WHOLE_PARTS;
    if (!session && utility === 'sectionView') return section.taking === 'planes' ? PLANE_BOX : { kinds: ['body'] };
    // To measure, faces and edges count; else an instance is one thing.
    if (!session) return place === 'assembly' && !CORNER.includes(utility!) ? WHOLE_PARTS : null;
    const box = feature.fields.find((f) => f.t === 'box' && f.key === session.focus);
    if (box?.t === 'box') return box.accept;
    // Boxes inside an open checkbox group.
    for (const f of feature.fields) if (f.t === 'check') for (const k of f.kids || []) if (k.t === 'box' && k.key === session.focus) return k.accept;
    return { kinds: [] };
  }, [waiting, moving, session, feature.fields, utility, section.taking, place, coloring]);

  /* ------------------------------------------------------------ keyboard */

  /** Turns and moves of the view: which way, and how far for each kind of key. */
  const steer = (name: string): boolean => {
    const m = name.match(/^(turn|coarse|fine|pan)(Left|Right|Up|Down)$/);
    if (!m) return false;
    const [x, y] = ({ Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] } as Record<string, [number, number]>)[m[2]];
    if (m[1] === 'pan') rig.pan(x * 40, y * 40);
    else {
      const by = { turn: 15, coarse: 90, fine: 5 }[m[1] as 'turn'];
      rig.turn(x * by, y * by);
    }
    return true;
  };
  const pickedBodies = () => [...new Set(selection.map((s) => s.body).filter((b): b is string => Boolean(b)))];
  /** The tab that was asked for last and is not there yet. */
  const going = useRef<string | null>(null);
  const toTab = async (id: string) => {
    if (id === (going.current ?? state.activeTabId)) return;
    going.current = id;
    await leave();
    // Another tab was clicked meanwhile.
    if (going.current !== id) return;
    await api.switchTab(id).then((r) => setState(r.state)).catch(fail);
    if (going.current === id) going.current = null;
  };
  /** What was drawn or accepted here is on its way before the window goes to another tab. */
  const leave = async () => {
    if (inSketch) await sketch.settle();
    await feature.handOver();
    resetDialogs();
  };
  const addTab = (type: TabItem['type']) => {
    void leave().then(() => api.createTab(type)).then((r) => setState(r.state)).catch(fail);
  };
  const importTab = (dropped?: File) => {
    void (dropped ? Promise.resolve(dropped) : chooseFiles(SHAPE_FILES))
      .then(async (file) => {
        if (!file) return;
        await leave();
        notify(`Importing ${file.name}…`);
        setState((await api.importTab(await api.upload(file), file.name.replace(/\.\w+$/, ''), file.name)).state);
        setNotice(null);
        view.current?.fit();
      })
      .catch(fail);
  };
  // A file dropped on the window becomes a tab like an imported one; the browser would open or download it.
  const dropFile = useRef<(file: File) => void>(() => {});
  dropFile.current = (file) => {
    if (state.doc.viewing) return notify(READ_ONLY, true);
    if (!SHAPE_FILES.split(',').some((e) => file.name.toLowerCase().endsWith(e))) return notify('Only STEP, STL, 3MF and OBJ files can be imported into a document.', true);
    importTab(file);
  };
  useEffect(() => {
    const over = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files') || e.defaultPrevented) return;
      e.preventDefault();
      const [file] = e.dataTransfer.files;
      if (file) dropFile.current(file);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
  const openSettings = (tab?: SettingsTab) => setPopup({ kind: 'settings', x: 0, y: 0, tab });
  const duplicate = () =>
    library.duplicate(docId()!).then((r) => {
      notify(`“${state.doc.name}” duplicated.`, false, 7000);
      setNotice((n) => n && { ...n, action: { label: 'Open', run: () => go(`/d/${r.id}`) } });
    }, fail);
  const trash = () => {
    if (window.confirm(`Move “${state.doc.name}” to trash?`)) library.trash([docId()!]).then(() => go('/'), fail);
  };

  return { steer, chooseConstraint, pickedBodies, openSettings, toTab, leave, addTab, importTab, accept, duplicate, trash, onRow, onPick, onPickMany };
}
