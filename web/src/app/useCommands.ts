import { useEffect } from 'react';
import { go } from '../library';
import { api, download } from '../api';
import { CONSTRAINTS } from '../toolbars';
import { jointItem } from '../components/AssemblyPanel';
import { isPlane } from './rows';
import { NO_MODEL, SHORTCUTS, actionsOf, comboOf } from '../keys';
import { allPlanes, allSketches, type Actions } from '../menus';
import { FEATURES } from '../features/defs';
import { accepts, nextName } from '../features/dialog';
import { setSettings, settings } from '../settings';
import type { DialogKind, SketchTool } from '../types';
import { bodyItem } from '../viewer/bodyModel';
import { canKeep } from '../side/Appearances';
import type { StandardView } from '../viewer/rig';
import { BOTH, READ_ONLY, SKETCH_TOOLS, TABLE_KEYS } from './state';
import type { AppParts } from './parts';
import type { usePicking } from './usePicking';

/** What the menus, the toolbars and the shortcuts do. */
export function useCommands(app: AppParts, picking: ReturnType<typeof usePicking>) {
  const {
    assembly, chooseFile, chooseTool, coloring, configuring, drawing, edit, editJoint, fail, feature, finishSketch, held, holdKeys, inDrawing, inSketch, keepColoring, keys, menu, meta,
    moving, notify, open, opening, others, pickedInstances, pickedJoints, place, popup, rig, run, searching, sectionWas, selected, selection,
    session, setColoring, setConfiguring, setConstruction, setDescribing, setDrawingOf, setEndAt, setExporting, setInspector, setLeftClosed, setLook, setMaking, setMenu,
    setOthers, setPast, setPerspective, setPopup, setRenaming, setSearching, setSection, setSelection, setShowConstraints, setShowExpressions,
    setSide, startColoring, setState, setSubject, setUtility, setVersionForm, setWaiting, sketch, state, theme, utility, view, viewing, waiting,
  } = app;
  const { steer, chooseConstraint, pickedBodies, openSettings, toTab, addTab, importTab, accept } = picking;

  const perform = (id: string): boolean => {
    // The model cannot be changed yet, but looked at.
    if (opening && !/^(openFile|settings|help|cancel|front|back|left|right|top|bottom|iso|dimetric|trimetric|turn|coarse|fine|pan|fit|zoom)/.test(id)) return false;
    const known = SHORTCUTS.find((s) => s.id === id);
    if (drawing) {
      const over = menu || popup || searching || utility;
      if (!(id === 'cancel' && over) && inDrawing.current?.(id)) return true;
      if (!known || NO_MODEL(known) || (known.section !== 'General' && id !== 'list')) return false;
    } else if (known?.section === 'Drawing') return false;
    if (steer(id)) return true;
    if (['front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'dimetric', 'trimetric'].includes(id)) {
      view.current?.standard(id as StandardView);
      return true;
    }
    if (id.startsWith('c.')) {
      const c = CONSTRAINTS.find((x) => `c.${x.command}` === id);
      if (c && inSketch) chooseConstraint(c);
      return inSketch;
    }
    if (place === 'variable-studio' && !TABLE_KEYS.test(known?.group ?? '')) return false;
    const shortcut = known?.section;
    if (shortcut === 'Assembly' && !assembly) return false;
    if (assembly && shortcut === 'Part Studio' && !BOTH.test(id)) return false;
    const bodies = pickedBodies();
    /** The selected rows of the feature list. */
    const rows = () => selection.filter((s) => s.kind === 'feature' || s.kind === 'sketch' || s.kind === 'plane').flatMap((s) => state.timeline.find((t) => (s.kind === 'plane' ? isPlane(t) && t.name === s.id : t.id === s.feature)) ?? []);
    const row = rows()[0];
    if (id.startsWith('j.')) {
      void open('joint', undefined, { type: id.slice(2) });
      return true;
    }
    if (FEATURES[id as DialogKind]) {
      void open(id as DialogKind);
      return true;
    }
    if (id.startsWith('t.') || SKETCH_TOOLS.has(id)) {
      if (inSketch) chooseTool(id.replace('t.', '') as SketchTool);
      return inSketch;
    }
    if (assembly && !session) {
      const [instances, joints] = [pickedInstances(), pickedJoints()];
      if (id === 'delete') {
        if (instances.length || joints.length) act.removeInstances(instances.map((o) => o.id), joints.map((j) => j.id));
        return true;
      }
      if (id === 'rename') {
        if (joints.length || instances.length) setRenaming(joints.length ? `j${joints[0].id}` : `i${instances[0].id}`);
        return true;
      }
      if (id === 'edit' || id === 'suppress') {
        if (joints.length && id === 'edit') editJoint(joints[0]);
        else for (const j of joints) act.changeJoint(j, { suppressed: !j.suppressed });
        return true;
      }
    }
    switch (id) {
      case 'rigidGroup': {
        const list = pickedInstances();
        if (list.length > 1) act.rigidGroup(list.map((o) => o.id));
        else notify('Select the instances that belong together first.');
        return true;
      }
      case 'ground': {
        const list = pickedInstances();
        if (list.length) act.ground(list.map((o) => o.id), !list.every((o) => o.grounded));
        else notify('Select the instances to ground first.');
        return true;
      }
      case 'insertParts':
      case 'gear':
      case 'rackPinion':
      case 'screw':
      case 'motionLink':
      case 'bom':
      case 'interference':
        void open(id);
        return true;
      case 'accept':
      case 'acceptRepeat': {
        if (coloring) {
          if (canKeep(coloring)) keepColoring();
          return true;
        }
        if (!session) {
          if (utility !== 'sectionView') return false;
          setUtility(null);
          return true;
        }
        const { kind, editing } = session;
        void feature.accept().then((s) => {
          if (s && id === 'acceptRepeat' && !editing) feature.open(kind, [], s);
        });
        return true;
      }
      case 'cancel':
        if (menu) setMenu(null);
        else if (popup) setPopup(null);
        else if (searching) setSearching(false);
        else if (others) setOthers(null);
        else if (session) feature.close();
        else if (coloring) setColoring(null);
        else if (configuring) {
          setConfiguring(null);
          setSelection([]);
        } else if (waiting) setWaiting(null);
        else if (utility === 'sectionView') {
          setSection(sectionWas.current);
          setUtility(null);
        } else if (utility) setUtility(null);
        else setSelection([]);
        return true;
      case 'clear':
        setSelection([]);
        return true;
      case 'delete':
        if (session) return false;
        if (inSketch) act.removeCurves(selection);
        else if (selection.length && selection.every((s) => s.kind === 'body')) act.removeBodies(bodies);
        else act.remove(selection.filter((s) => s.kind === 'feature' || s.kind === 'sketch' || s.kind === 'plane').flatMap((s) => s.feature ?? state.timeline.find((t) => isPlane(t) && t.name === s.id)?.id ?? []));
        return true;
      case 'undo':
      case 'redo':
        // While a dialog is open there is nothing of its own to take back yet.
        if (!session) sketch.back(() => run(`edit.${id}`)).catch((e) => /^Nothing to (un|re)do/.test(e?.message) || fail(e));
        return true;
      case 'search':
        setSearching((v) => !v);
        return true;
      case 'save':
        void save();
        return true;
      case 'openFile':
        go('/');
        return true;
      case 'help':
        openSettings('keys');
        return true;
      case 'tabs':
      case 'quickTabs':
        setPopup((v) => (v?.kind === 'tabs' ? null : { kind: 'tabs', x: 0, y: 0 }));
        return true;
      case 'toolbar': {
        if (session) return false;
        const at = view.current?.cursor();
        if (at) setPopup({ kind: 'tools', ...at });
        return true;
      }
      case 'selectOther': {
        const at = view.current?.cursor();
        if (at) act.other(at.x, at.y);
        return true;
      }
      case 'measure':
        void open('measure');
        return true;
      case 'rename': {
        const s = selection[0];
        const t = state.timeline.find((x) => (s?.kind === 'plane' ? isPlane(x) && x.name === s.id : (s?.kind === 'feature' || s?.kind === 'sketch') && x.id === s.feature));
        if (t) setRenaming(`f${t.id}`);
        else if (s?.body) setRenaming(`b${s.body}`);
        return true;
      }
      case 'section':
        void open('sectionView');
        return true;
      case 'togglePlanes': {
        const all = allPlanes(state);
        act.show({ planes: all }, all.some((n) => state.hiddenPlanes.includes(n)));
        return true;
      }
      case 'hideConstruction':
        act.show({ planes: ['Origin', ...allPlanes(state)], sketches: allSketches(state) }, false);
        return true;
      case 'toggleSketches': {
        const all = allSketches(state);
        if (all.length) act.show({ sketches: all }, all.every((n) => state.timeline.find((t) => t.id === n)?.hidden));
        return true;
      }
      case 'hideParts':
      case 'showParts':
        if (bodies.length) act.show({ bodies }, id === 'showParts');
        return true;
      case 'isolate':
        if (state.isolated || bodies.length) act.isolate(state.isolated ? null : bodies);
        return true;
      case 'transparent':
        if (bodies.length) act.opacity(bodies, state.bodies.some((b) => bodies.includes(b.name) && b.opacity >= 1) ? 0.35 : 1);
        return true;
      case 'fit':
        view.current?.fit();
        return true;
      case 'zoomWindow':
        view.current?.zoomWindow();
        return true;
      case 'zoomIn':
      case 'zoomOut':
        rig.animateTo({ ppm: rig.pose.ppm * (id === 'zoomIn' ? 1.4 : 1 / 1.4) }, 160);
        return true;
      case 'normal':
        view.current?.normalTo();
        return true;
      case 'sketch':
        void open(id);
        return true;
      case 'construction':
        toggleConstruction();
        return true;
      case 'autoConstrain':
        if (inSketch) constrainRest();
        return inSketch;
      case 'tangentArc':
        return sketch.switchLine();
      case 'insertDrawing':
      case 'insertImage':
        if (inSketch) chooseFile(id === 'insertImage' ? 'image' : 'drawing');
        return inSketch;
      case 'showConstraints':
        setShowConstraints((v) => !v);
        return true;
      case 'showExpressions':
        setShowExpressions((v) => !v);
        return true;
      case 'profileInspector':
        setEndAt(-1);
        setInspector((v) => (v === 'profile' ? null : 'profile'));
        return true;
      case 'constraintManager':
        setShowConstraints(true);
        setInspector((v) => (v === 'constraints' ? null : 'constraints'));
        return true;
      case 'newDoc':
        setMaking(true);
        return true;
      case 'history':
        setPast((v) => !v);
        return true;
      case 'version':
        if (!viewing) setVersionForm({});
        return true;
      case 'units':
        void run('document.units', { units: state.doc.units === 'mm' ? 'in' : 'mm' }).catch(fail);
        return true;
      case 'settings':
        openSettings();
        return true;
      case 'export':
        setExporting([...new Set(selected.current.map((s) => s.body).filter((b): b is string => Boolean(b)))]);
        return true;
      case 'docDetails':
      case 'massProps':
      case 'variables':
      case 'configurations':
      case 'appearances':
      case 'times':
      case 'cutList':
        void open(id);
        return true;
      case 'material': {
        const all = bodies.length ? bodies : state.bodies.length === 1 ? [state.bodies[0].name] : [];
        if (all.length) act.material(all);
        else notify('Select the parts that get the material first.');
        return true;
      }
      case 'nextTab':
      case 'prevTab': {
        const at = state.tabs.findIndex((t) => t.id === state.activeTabId);
        toTab(state.tabs[(at + (id === 'nextTab' ? 1 : -1) + state.tabs.length) % state.tabs.length].id);
        return true;
      }
      case 'newTab':
        addTab('part-studio');
        return true;
      case 'importTab':
        importTab();
        return true;
      case 'list':
        setLeftClosed((v) => !v);
        return true;
      case 'edit':
        if (row && !session) void edit(row);
        return true;
      case 'suppress':
        if (row && !session && !inSketch) act.suppress(rows().map((t) => t.id), !rows().every((t) => t.suppressed));
        return true;
      case 'toFolder':
        if (row && !session && !inSketch) act.toFolder(rows().map((t) => t.id));
        else if (!row) notify('Select the features that go into the folder first.');
        return true;
      case 'rollHere':
        if (row && !session && !inSketch) act.rollTo(row.pos);
        return true;
      case 'rollEnd':
        if (!session && !inSketch) act.rollTo('end');
        return true;
      case 'dependencies':
        if (row) act.dependencies(row);
        return true;
      case 'zoomTo':
        if (selection.length) view.current?.zoomTo(selection);
        return true;
      case 'shadedEdges':
      case 'shaded':
      case 'unshaded':
      case 'translucent':
        setLook((l) => ({ ...l, visualStyle: id }));
        return true;
      case 'hiddenEdges':
        setLook((l) => ({ ...l, hiddenEdges: !l.hiddenEdges }));
        return true;
      case 'faceSketch':
        setSettings({ faceSketch: !settings().faceSketch });
        return true;
      case 'perspective':
        setPerspective((v) => !v);
        return true;
    }
    return false;
  };

  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    const input = el?.tagName === 'INPUT' ? (el as HTMLInputElement).type : null;
    const typing = el && ((input && input !== 'checkbox') || ['TEXTAREA', 'SELECT'].includes(el.tagName));
    const combo = comboOf(e);
    // A box that had something to take back did that itself; the next Escape closes its dialog.
    if (typing && combo === 'esc' && el!.closest('.ss-dlg')) {
      el!.blur();
      perform('cancel');
      return;
    }
    if (typing && (!/^(ctrl|alt)\+/.test(combo) || e.getModifierState('AltGraph'))) return;
    // The keys of a text box itself: copying, undoing, moving by words.
    if (typing && /^(ctrl\+(shift\+)?([acvxyz]|left|right|up|down|home|end|delete|backspace)|alt\+(left|right|up|down))$/.test(combo)) return;
    // A button that has the focus is pressed by these itself.
    if (el?.tagName === 'BUTTON' && el.closest('.ss-dlg, .ss-menu, .ss-settings') && (combo === 'enter' || combo === 'space') && !session && !(coloring && combo === 'enter')) return;
    if (inSketch && !moving && sketch.key(e)) {
      e.preventDefault();
      return;
    }
    const own = assembly ? 'Assembly' : drawing ? 'Drawing' : inSketch ? 'Sketch' : null;
    for (const id of actionsOf(combo, [...(own ? [own] as const : []), 'Part Studio', 'General', '3D view'])) {
      if (!perform(id)) continue;
      e.preventDefault();
      return;
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (/^(Shift|Control|Alt|Meta)$/.test(e.key)) return;
      if (!held.current && sketch.busy) void holdKeys(() => sketch.idle());
      const queue = held.current;
      if (queue) {
        e.preventDefault();
        queue.push(e);
      } else keys.current(e);
    };
    // A click in the drawing area does not overtake a key that is still waiting: it may be meant for the tool of that key.
    let down = false;
    const click = (e: MouseEvent) => {
      const starts = e.type === 'pointerdown' || e.type === 'dblclick';
      if (!e.isTrusted || !held.current || !(starts ? e.button === 0 && held.current.length && e.target instanceof HTMLCanvasElement : down)) return;
      if (e.type !== 'dblclick') down = !/up$|cancel$/.test(e.type);
      e.stopImmediatePropagation();
      held.current.push(e);
    };
    const kinds = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'dblclick'] as const;
    window.addEventListener('keydown', on);
    for (const k of kinds) window.addEventListener(k, click, true);
    return () => {
      window.removeEventListener('keydown', on);
      for (const k of kinds) window.removeEventListener(k, click, true);
    };
  }, [sketch, holdKeys]);

  const save = () => api.saveFile().then((r) => notify(r.all ? 'All changes saved.' : 'Saved. The open sketch is saved when you finish it.')).catch(fail);

  const toggleConstruction = () => {
    const curves = selection.filter((s) => s.kind === 'sketchCurve' && s.ref).map((s) => s.ref);
    if (curves.length) {
      // Undo may still be on its way to take them away.
      sketch
        .idle()
        .then(() => curves.filter((c) => sketch.curve(String(c))))
        .then((there) => (there.length ? run('sketch.construction', { curves: there }) : undefined))
        .then(() => setSelection([]))
        .catch(fail);
    } else setConstruction((v) => !v);
  };

  /** Dimensions start at the selected point, if there is one. */
  const constrainRest = () => {
    const points = selection.filter((s) => s.kind === 'sketchPoint' && s.ref);
    void sketch.autoConstrain({ datum: points.length === 1 ? points[0].ref : undefined }).then((text) => {
      if (!text) return;
      setSelection([]);
      notify(text, false, 4000);
    });
  };

  /** Everything the menus and shortcuts do to the model and the view. */
  const act: Actions = {
    open: (kind, picked) => void open(kind, picked),
    sketchOn: (plane) => void open('sketch', [plane]),
    edit: (t) => void edit(t),
    rename: setRenaming,
    suppress: (features, suppressed) => void run('timeline.suppress', { features, suppressed }).catch(fail),
    configure: (feature) => void run('config.configure', { features: [feature] }).then(() => setSide('configurations'), fail),
    remove: (features) => {
      if (!features.length) return;
      setSelection([]);
      const names = new Map(state.timeline.map((t) => [t.id, t.name]));
      void run('timeline.delete', { features })
        .then((r) => {
          // The engine takes along what was built on it.
          const more = ((r.result as { deleted?: number[] }).deleted || []).filter((id) => !features.includes(id) && !state.timeline.find((t) => t.id === id)?.auto).map((id) => names.get(id));
          if (more.length) notify(`Deleted with it: ${more.join(', ')}.`);
        })
        .catch(fail);
    },
    removeBodies: (bodies) => {
      setSelection([]);
      void run('solid.remove', { bodies, name: nextName(state.timeline, 'Delete part') }).catch(fail);
    },
    editComposite: (c) => {
      if (state.doc.viewing) return notify(READ_ONLY, true);
      if (session) feature.close();
      setUtility(null);
      setSelection([]);
      feature.editComposite(c);
    },
    dissolve: (c) => void meta({ composite: { id: c.id, bodies: [] } }),
    removeCurves: (items) => {
      const refs = items.filter((s) => s.ref && s.kind !== 'origin' && s.sketch === state.activeSketch).map((s) => s.ref!);
      setSelection([]);
      const ends = refs.flatMap((r) => [sketch.curve(r)?.start, sketch.curve(r)?.end]).filter(Boolean);
      // A picture goes with its rectangle.
      const pictures = (state.images || []).filter((p) => p.sketch === state.activeSketch && p.frame.some((f) => ends.includes(f)));
      void (async () => {
        const gesture = `remove-${Date.now()}`;
        for (const p of pictures) await run('canvas.delete', { canvas: p.id }, gesture);
        if (refs.length) await sketch.remove(refs, gesture);
      })().catch(fail);
    },
    toFolder: (ids) => {
      const rows = state.timeline.filter((t) => !t.auto);
      const at = rows.flatMap((t, i) => (ids.includes(t.id) ? [i] : []));
      const name = `Folder ${state.folders.reduce((n, f) => Math.max(n, Number(f.name.match(/^Folder (\d+)$/)?.[1] ?? 0)), 0) + 1}`;
      void (async () => {
        const gesture = `folder-${Date.now()}`;
        // A folder holds features that follow each other, so scattered ones gather at the last of them.
        if (at[at.length - 1] - at[0] >= at.length) {
          const features = at.slice(0, -1).map((i) => rows[i].id);
          await run('timeline.move_many', { features, before: rows[at[at.length - 1]].id, allow_errors: true }, gesture);
        }
        const r = await run('timeline.group', { name, features: ids, parent: null }, gesture);
        setSelection([]);
        const made = r.state.folders.find((f) => f.name === name);
        if (made) setRenaming(`g${made.id}`);
      })().catch(fail);
    },
    unpack: (group) => void run('timeline.ungroup', { group }).catch(fail),
    removeFolder: (f) => {
      if (window.confirm(`Delete ${f.name} and everything in it?`)) void run('timeline.delete', { groups: [f.id] }).then(() => setSelection([])).catch(fail);
    },
    suppressFolder: (group, suppressed) => void run('timeline.suppress', { groups: [group], suppressed }).catch(fail),
    rollTo: (position) => void run('timeline.roll_to', { position: position === 'end' ? state.timeline.length : position }).catch(fail),
    show: (what, visible) => void meta({ show: { ...what, visible } }),
    isolate: (names) => void meta({ isolated: names }),
    opacity: (names, opacity) => {
      const of = (n: string) => state.bodies.find((b) => b.name === n)?.color ?? theme.part;
      const gesture = `look-${Date.now()}`;
      // Each keeps its colour.
      void (async () => {
        for (const color of new Set(names.map(of))) setState((await api.paint(names.filter((n) => of(n) === color), { color, opacity }, gesture)).state);
      })().catch(fail);
    },
    appearance: (names) => {
      const b = state.bodies.find((x) => names.includes(x.name));
      if (b) void startColoring({ title: 'Appearance', bodies: names, color: b.color ?? theme.part, opacity: b.opacity, set: false });
    },
    faceAppearance: (faces) => void startColoring({ title: 'Face appearance', faces, color: theme.part, opacity: 1, set: false }),
    material: (bodies) => {
      setSubject({ bodies, feature: null });
      setUtility('material');
    },
    exportBodies: setExporting,
    drawPart: (part) => setDrawingOf({ key: state.tabs.find((t) => t.id === state.activeTabId)!.key, part }),
    properties: setDescribing,
    exportSketch: (t) =>
      void api
        .ask<string | { dxf: string }>('sketch.export_dxf', { sketch: t.id, units: state.doc.units })
        .then((r) => download(`${t.name}.dxf`, typeof r === 'string' ? r : r.dxf))
        .catch(fail),
    exportFace: (s) =>
      void api
        .ask<string | { dxf: string }>('file.export_face_dxf', { body: s.body, point: s.point }, { face: s.ref })
        .then((r) => download(`${s.label}.dxf`, typeof r === 'string' ? r : r.dxf))
        .catch(fail),
    exportFlat: (body) =>
      void api
        .ask<string | { dxf: string }>('sheet.export_dxf', { body })
        .then((r) => download(`${body} flat pattern.dxf`, typeof r === 'string' ? r : r.dxf))
        .catch(fail),
    dependencies: (t) => {
      setSubject({ bodies: [], feature: t.id });
      setUtility('dependencies');
    },
    section: (on) => {
      setUtility(null);
      void open('sectionView', [on]);
    },
    zoomTo: (items) => view.current?.zoomTo(items),
    normalTo: (item) => view.current?.normalTo(item ?? undefined),
    fit: () => view.current?.fit(),
    iso: () => view.current?.standard('iso'),
    clear: () => setSelection([]),
    other: (x, y) => {
      const all = view.current?.under(x, y) ?? [];
      setOthers(accept ? all.filter((s) => accepts({ t: 'box', key: '', label: '', accept }, s)) : all);
    },
    finishSketch: () => void finishSketch().catch(fail),
    openTab: (id) => void toTab(id),
    duplicate: (occurrence) =>
      void api
        .insertInstance({ occurrence })
        .then((r) => {
          setState(r.state);
          setSelection((r.state.assembly?.instances.find((o) => o.id === r.result.occurrence)?.bodies ?? []).map(bodyItem));
        })
        .catch(fail),
    ground: (list, grounded) =>
      void (async () => {
        const gesture = `ground-${Date.now()}`;
        for (const occurrence of list) setState((await api.execute('occurrence.ground', { occurrence, grounded }, undefined, gesture)).state);
      })().catch(fail),
    rigidGroup: (occurrences) => void run('joint.rigid_group', { occurrences }).catch(fail),
    removeInstances: (occurrences, joints) => {
      setSelection([]);
      setUtility((u) => (u === 'jointValues' ? null : u));
      void run('selection.delete', { ...(occurrences.length ? { occurrences } : {}), ...(joints.length ? { joints } : {}) }).catch(fail);
    },
    editJoint,
    moveJoint: (j) => {
      const by = state?.assembly?.links.find((l) => l.b === j.id);
      const driver = by && state!.assembly!.joints.find((x) => x.id === by.a);
      if (driver) notify(`${j.name} follows ${driver.name}, so that is the one to move.`);
      j = driver ?? j;
      setSelection([jointItem(j)]);
      setUtility('jointValues');
    },
    changeJoint: (j, to) => void run('joint.edit', { joint: j.id, ...to }).catch(fail),
    construction: (curves) => void run('sketch.construction', { curves }).then(() => setSelection([])).catch(fail),
  };

  return { act, perform, toggleConstruction };
}
