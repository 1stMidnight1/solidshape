import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { Name } from '../components/AssemblyPanel';
import { DrawingToolbar, type ToolbarProps } from '../components/Toolbar';
import type { AppState, DrawingState, MenuEntry, SheetInfo, SheetObject } from '../types';
import { DatumDialog, DimensionDialog, FinishDialog, FrameDialog, type FinishPlace, type FramePlace, InsertView, NoteDialog, SheetDialog, ViewDialog, nameOf, type NewView, type NotePlace } from './dialogs';
import { SheetView, type SheetHandle, type SheetTool } from './SheetView';

const TOOLS: Record<string, SheetTool> = {
  insertView: 'insertView',
  projectedView: 'projectedView',
  auxiliaryView: 'auxiliaryView',
  sectionView: 'sectionView',
  detailView: 'detailView',
  drawDimension: 'dimension',
  geometricTolerance: 'frame',
  datum: 'datum',
  surfaceFinish: 'finish',
  note: 'note',
  centerMark: 'centerMark',
  centerLine: 'centerLine',
  balloon: 'balloon',
};
const VIEW_ICONS: Record<string, string> = { projected: 'viewProjected', section: 'section', detail: 'viewDetail', auxiliary: 'viewAuxiliary', pictorial: 'cube' };

/** Things with a dialog of their own. */
const EDITS: Record<string, 'view' | 'dimension' | 'note' | 'frame' | 'datum' | 'finish'> = { view: 'view', dimension: 'dimension', note: 'note', feature_frame: 'frame', datum_feature: 'datum', placed_symbol: 'finish' };
type Dialog = { kind: 'view' | 'dimension' | 'tolerance' | 'note' | 'frame' | 'datum' | 'finish'; id: string } | { kind: 'newNote'; place: NotePlace } | { kind: 'newFrame'; place: FramePlace } | { kind: 'newFinish'; place: FinishPlace } | { kind: 'sheet'; id: string } | null;

interface DrawingSpaceProps {
  drawing: DrawingState;
  toolbar: ToolbarProps;
  readOnly: boolean;
  width: number;
  collapsed: boolean;
  onWidth: (w: number) => void;
  onCollapse: () => void;
  /** Does what a shortcut stands for; false when that means nothing here. */
  perform: React.MutableRefObject<((id: string) => boolean) | null>;
  onState: (s: AppState) => void;
  onError: (e: unknown) => void;
  onInfo: (text: string) => void;
  /** Other panels beside the sheet list, and what lies over the sheet. */
  before?: React.ReactNode;
  children?: React.ReactNode;
}

/** A drawing: its sheets on the left, the sheet that is open beside them, and the tools above both. */
export const DrawingSpace: React.FC<DrawingSpaceProps> = (p) => {
  const { drawing: d, onError: fail } = p;
  const sheet = d.sheets.find((s) => s.id === d.sheet)!;
  const view = useRef<SheetHandle | null>(null);
  const [tool, setTool] = useState<SheetTool | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const sending = useRef(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<NewView>({ view: 'front', scale: '', visual_style: 'visible' });

  // What is gone cannot stay selected.
  useEffect(() => {
    setSelection((s) => (s.every((id) => d.objects.some((o) => o.id === id)) ? s : s.filter((id) => d.objects.some((o) => o.id === id))));
  }, [d.objects]);

  const run = async (command: string, params: Record<string, unknown>, gesture?: string) => {
    const r = await api.execute(command, params, undefined, gesture);
    p.onState(r.state);
    return r;
  };
  const choose = (t: SheetTool | null) => {
    if (t && p.readOnly) return;
    setDialog(null);
    setSelection([]);
    setTool(t);
  };
  const toSheet = (id: string) => {
    if (id === d.sheet) return;
    setSelection([]);
    setDialog(null);
    setTool(null);
    return api.drawingSheet(id).then((r) => p.onState(r.state)).catch(fail);
  };
  const addSheet = () => {
    const [w, h] = sheet.size;
    // It starts with the title block texts of the sheet before it, except those that are its own.
    const texts = Object.fromEntries(sheet.cells.filter((c) => c.own).map((c) => [c.name, c.text]));
    void run('drawing.sheet.add', { after: d.sheet, orientation: w >= h ? 'landscape' : 'portrait', ...(Object.keys(texts).length ? { title_block_overrides: texts } : {}) })
      .then((r) => toSheet(r.result.sheet))
      .catch(fail);
  };
  const removeSheet = (s: SheetInfo) => {
    const next = d.sheets[d.sheets.indexOf(s) + 1] ?? d.sheets[d.sheets.indexOf(s) - 1];
    void (async () => {
      if (s.id === d.sheet) p.onState((await api.drawingSheet(next.id)).state);
      await run('drawing.sheet.delete', { sheet: s.id, contents: 'delete' });
    })().catch(fail);
  };
  const remove = (ids: string[]) => {
    if (!ids.length || p.readOnly) return;
    setDialog(null);
    void run('selection.delete', { items: ids.map((object) => ({ type: 'drawing', drawing: d.id, object })), contents: 'delete' }).catch(fail);
  };
  const edit = (o: SheetObject) => {
    if (p.readOnly) return;
    setTool(null);
    if (EDITS[o.kind]) {
      setSelection([o.id]);
      setDialog({ kind: EDITS[o.kind], id: o.id });
    } else if (o.kind === 'title_block') setDialog({ kind: 'sheet', id: d.sheet });
  };
  /** Gives a dimension a tolerance: the one that is selected, or the one that is clicked next. */
  const tolerance = (id = selection.length === 1 ? d.objects.find((o) => o.id === selection[0] && o.kind === 'dimension')?.id : undefined) => {
    if (!id) return choose(tool === 'tolerance' ? null : 'tolerance');
    setTool(null);
    setSelection([id]);
    setDialog({ kind: 'tolerance', id });
  };
  /** Shows the model's dimensions: in the view that is selected, or in all. */
  const modelDimensions = (view = selection.length === 1 ? sheet.views.find((v) => v.id === selection[0])?.id : undefined) => {
    if (!d.model) return p.onInfo('Model dimensions are for drawings of a Part Studio.');
    if (!sheet.views.length) return p.onInfo('Insert a view first.');
    choose(null);
    api
      .drawingModel({ sheet: d.sheet, view })
      .then(({ result: { added, left }, state }) => {
        p.onState(state);
        const names = [...new Set(left.map((x) => (x.what === 'Dimension' ? `one of ${x.feature}` : `${x.what} of ${x.feature}`)))];
        const rest = left.length ? ` No line on the sheet shows ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.` : '';
        p.onInfo(`${added.length ? `${added.length} dimension${added.length > 1 ? 's' : ''} of the model added.` : 'All dimensions of the model that can be shown are there already.'}${rest}`);
      })
      .catch(fail);
  };
  const partsList = () => {
    void run('drawing.table.add', { sheet: d.sheet, kind: 'parts_list' }).catch(fail);
  };
  const menu = (o: SheetObject | null, x: number, y: number) => {
    if (p.readOnly) return;
    if (!o || o.kind === 'title_block')
      return p.toolbar.onOpenMenu(x, y, [
        { label: 'Sheet properties…', onClick: () => setDialog({ kind: 'sheet', id: d.sheet }) },
        { label: 'Insert view…', onClick: () => choose('insertView') },
        { label: 'Note', onClick: () => choose('note') },
        { separator: true, label: '' },
        { label: 'Zoom to fit', onClick: () => view.current?.fit() },
      ]);
    const ids = selection.includes(o.id) ? selection : [o.id];
    setSelection(ids);
    const can = o.kind in EDITS;
    p.toolbar.onOpenMenu(x, y, [
      ...(can && ids.length === 1 ? [{ label: 'Edit…', onClick: () => edit(o) }] : []),
      ...(o.kind === 'dimension' && ids.length === 1 ? [{ label: 'Tolerance…', onClick: () => tolerance(o.id) }] : []),
      ...(o.kind === 'view' && d.model && ids.length === 1 ? [{ label: 'Model dimensions', onClick: () => modelDimensions(o.id) }] : []),
      ...(o.kind === 'view' ? viewTools() : []),
      { label: 'Delete', danger: true, onClick: () => remove(ids) },
    ]);
  };
  const viewTools = (): MenuEntry[] => [
    { label: 'Projected view', onClick: () => choose('projectedView') },
    { label: 'Section view', onClick: () => choose('sectionView') },
    { label: 'Detail view', onClick: () => choose('detailView') },
    { separator: true, label: '' },
  ];
  const sheetMenu = (s: SheetInfo, x: number, y: number) =>
    p.toolbar.onOpenMenu(x, y, [
      { label: 'Rename', disabled: p.readOnly, onClick: () => setRenaming(s.id) },
      { label: 'Sheet properties…', disabled: p.readOnly, onClick: () => void Promise.resolve(toSheet(s.id)).then(() => setDialog({ kind: 'sheet', id: s.id })) },
      { label: 'Delete', danger: true, disabled: p.readOnly || d.sheets.length < 2, onClick: () => removeSheet(s) },
    ]);

  p.perform.current = (id) => {
    if (d.model && (id === 'balloon' || id === 'partsList')) {
      p.onInfo('Balloons and parts lists are for drawings of an assembly.');
      return true;
    }
    if (TOOLS[id]) {
      choose(tool === TOOLS[id] ? null : TOOLS[id]);
      return true;
    }
    switch (id) {
      case 'cancel':
        if (dialog) setDialog(null);
        else if (view.current?.back()) return true;
        else if (tool) setTool(null);
        else if (selection.length) setSelection([]);
        else return false;
        return true;
      case 'clear':
        setSelection([]);
        return true;
      case 'delete':
        remove(selection);
        return true;
      case 'edit':
      case 'rename': {
        const o = d.objects.find((x) => x.id === selection[0]);
        if (o) edit(o);
        else if (id === 'rename') setRenaming(d.sheet);
        return true;
      }
      case 'fit':
        view.current?.fit();
        return true;
      case 'zoomIn':
      case 'zoomOut':
        view.current?.zoom(id === 'zoomIn' ? 1.4 : 1 / 1.4);
        return true;
      case 'modelDimensions':
        if (!p.readOnly) modelDimensions();
        return true;
      case 'tolerance':
        if (!p.readOnly) tolerance();
        return true;
      case 'partsList':
        if (!p.readOnly) partsList();
        return true;
      case 'addSheet':
        if (!p.readOnly) addSheet();
        return true;
      case 'sheetProperties':
        if (!p.readOnly) setDialog({ kind: 'sheet', id: d.sheet });
        return true;
      case 'nextSheet':
      case 'prevSheet':
        toSheet(d.sheets[(d.sheets.indexOf(sheet) + (id === 'nextSheet' ? 1 : -1) + d.sheets.length) % d.sheets.length].id);
        return true;
    }
    return false;
  };
  useEffect(
    () => () => {
      p.perform.current = null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  /** The one thing that is selected, if something is the matter with it. */
  const wrong = selection.length === 1 ? d.objects.find((o) => o.id === selection[0] && o.why) : undefined;
  const send = (job: () => Promise<unknown>, onFail = fail) => {
    // Enter pressed twice, or held, is one.
    if (sending.current) return;
    sending.current = true;
    void job()
      .then(() => setDialog((now) => (now === dialog ? null : now)), onFail)
      .finally(() => (sending.current = false));
  };
  const shared = { run, fail, send, onClose: () => setDialog(null) };
  const turn = (id: string) => setClosed((o) => new Set(o.has(id) ? [...o].filter((x) => x !== id) : [...o, id]));
  return (
    <>
      <DrawingToolbar {...p.toolbar} canUndo={p.toolbar.canUndo && !p.readOnly} canRedo={p.toolbar.canRedo && !p.readOnly} off={p.readOnly} model={d.model} tool={tool} onTool={(id) => void p.perform.current?.(id)} />
      <div className="ss-stage">
        {p.before}
        {p.collapsed ? (
          <button type="button" className="ss-panel-tab closed" title="Show sheet list" onClick={p.onCollapse}>
            <Icon name="listToggle" size={17} />
          </button>
        ) : (
          <aside className="ss-tree" style={{ width: p.width }}>
            <div className="head">
              <span className="count">Sheets ({d.sheets.length})</span>
              <span className="tools">
                <button type="button" title="Add sheet" disabled={p.readOnly} onClick={addSheet}>
                  <Icon name="plus" size={16} />
                </button>
              </span>
            </div>
            <div className="rows">
              {d.sheets.map((s) => {
                const open = !closed.has(s.id);
                return (
                  <React.Fragment key={s.id}>
                    <div
                      className={`row folder ${s.id === d.sheet ? 'selected' : ''}`}
                      title={`${s.name}, ${Math.round(s.size[0])} × ${Math.round(s.size[1])} mm`}
                      onClick={() => toSheet(s.id)}
                      onDoubleClick={() => !p.readOnly && setRenaming(s.id)}
                      onContextMenu={(e) => (e.preventDefault(), sheetMenu(s, e.clientX, e.clientY))}
                    >
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          turn(s.id);
                        }}
                      >
                        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={15} />
                      </span>
                      <Icon name="drawing" size={15} />
                      <Name name={s.name} edited={s.name} editing={renaming === s.id} onDone={() => setRenaming(null)} onCommit={(name) => run('drawing.sheet.set', { sheet: s.id, name }).catch(fail)} />
                    </div>
                    {open
                      ? [
                          ...s.views.map((v) => ({ id: v.id, label: v.label, icon: VIEW_ICONS[v.kind] ?? 'viewInsert', why: v.why })),
                          ...s.tables.map((id) => ({ id, label: 'Parts list', icon: 'bom', why: null as string | null })),
                        ].map((x) => (
                          <div
                            key={x.id}
                            className={`row sub ${selection.includes(x.id) ? 'selected' : ''} ${x.why ? 'error' : ''}`}
                            title={x.why ?? x.label}
                            onClick={(e) => {
                              if (s.id !== d.sheet) return toSheet(s.id);
                              setSelection(e.ctrlKey || e.metaKey ? (selection.includes(x.id) ? selection.filter((i) => i !== x.id) : [...selection, x.id]) : [x.id]);
                            }}
                            onDoubleClick={() => {
                              const o = d.objects.find((i) => i.id === x.id);
                              if (o) edit(o);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              const o = d.objects.find((i) => i.id === x.id);
                              if (o) menu(o, e.clientX, e.clientY);
                            }}
                          >
                            <Icon name={x.icon} size={15} />
                            <span className="name">{x.label}</span>
                          </div>
                        ))
                      : null}
                  </React.Fragment>
                );
              })}
            </div>
            <div
              className="grip"
              onPointerDown={(e) => {
                const from = { x: e.clientX, w: p.width };
                const move = (ev: PointerEvent) => p.onWidth(Math.max(160, Math.min(420, from.w + ev.clientX - from.x)));
                const up = () => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
              }}
            />
            <button type="button" className="ss-panel-tab" title="Hide sheet list" onClick={p.onCollapse}>
              <Icon name="listToggle" size={17} />
            </button>
          </aside>
        )}
        <div className="ss-canvas">
          <SheetView
            drawing={d}
            tool={tool}
            selection={selection}
            readOnly={p.readOnly}
            handle={view}
            insert={{ view: fresh.view, visual_style: fresh.visual_style, ...(fresh.scale ? { scale: fresh.scale } : {}) }}
            run={run}
            fail={fail}
            onTool={setTool}
            onSelect={setSelection}
            onEdit={edit}
            onMenu={menu}
            onNote={(place) => {
              setTool(null);
              setDialog({ kind: 'newNote', place });
            }}
            onFrame={(place) => {
              setTool(null);
              setDialog({ kind: 'newFrame', place });
            }}
            onFinish={(place) => {
              setTool(null);
              setDialog({ kind: 'newFinish', place });
            }}
            onTolerance={tolerance}
          />
          {selection.length > 1 || wrong ? <div className="ss-readout">{wrong ? `${nameOf(wrong, sheet)}: ${wrong.why}` : `${selection.length} selected`}</div> : null}
          {tool === 'insertView' ? <InsertView value={fresh} onChange={setFresh} onClose={() => setTool(null)} /> : null}
          {dialog?.kind === 'view' ? <ViewDialog key={dialog.id} id={dialog.id} label={nameOf({ id: dialog.id, kind: 'view' } as SheetObject, sheet)} {...shared} /> : null}
          {dialog?.kind === 'dimension' ? <DimensionDialog key={dialog.id} id={dialog.id} {...shared} /> : null}
          {dialog?.kind === 'tolerance' ? <DimensionDialog key={`t${dialog.id}`} id={dialog.id} tolerance {...shared} /> : null}
          {dialog?.kind === 'frame' ? <FrameDialog key={dialog.id} id={dialog.id} {...shared} /> : null}
          {dialog?.kind === 'newFrame' ? <FrameDialog key="frame" place={dialog.place} {...shared} /> : null}
          {dialog?.kind === 'datum' ? <DatumDialog key={dialog.id} id={dialog.id} {...shared} /> : null}
          {dialog?.kind === 'finish' ? <FinishDialog key={dialog.id} id={dialog.id} drawing={d} {...shared} /> : null}
          {dialog?.kind === 'newFinish' ? <FinishDialog key="finish" place={dialog.place} drawing={d} {...shared} /> : null}
          {dialog?.kind === 'note' ? <NoteDialog key={dialog.id} id={dialog.id} {...shared} /> : null}
          {dialog?.kind === 'newNote' ? <NoteDialog key="new" place={dialog.place} {...shared} /> : null}
          {dialog?.kind === 'sheet' && dialog.id === d.sheet ? <SheetDialog key={dialog.id} drawing={d} sheet={sheet} {...shared} /> : null}
          {p.children}
        </div>
      </div>
    </>
  );
};
