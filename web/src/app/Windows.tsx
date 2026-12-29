import React from 'react';
import { docId, go } from '../library';
import { NewDocument } from '../documents/NewDocument';
import { Share } from '../documents/Share';
import { api } from '../api';
import { ExportDialog } from '../components/ExportDialog';
import { Properties } from '../components/Properties';
import { CreateDrawing, ExportDrawing } from '../drawing/dialogs';
import { VersionDialog } from '../components/HistoryPanel';
import { ContextMenu } from '../components/ContextMenu';
import { SearchPalette } from '../components/SearchPalette';
import { Settings } from '../components/Settings';
import { ShortcutBar, TabList } from '../components/Popups';
import type { AppParts } from './parts';
import type { useCommands } from './useCommands';

/** Menus, dialogs and popups over the whole window. */
export const Windows: React.FC<{ app: AppParts; perform: ReturnType<typeof useCommands>['perform']; quickTools: { icon: string; tip: string; run: () => void }[] }> = ({ app, perform, quickTools }) => {
  const {
    assembly, describing, drawing, drawingOf, exporting, fail, inSketch, making, menu, notify, popup, resetDialogs, run, searching, setDescribing,
    setDrawingOf, setExporting, setMaking, setMenu, setPopup, setSearching, setSharing, setState, setVersionForm, sharing, state, versionForm,
  } = app;
  return (
    <>
      {menu ? <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} /> : null}
      {drawingOf ? (
        <CreateDrawing
          state={state}
          from={drawingOf.key}
          part={drawingOf.part}
          onState={setState}
          onError={fail}
          onClose={() => setDrawingOf(null)}
          onDone={(s) => {
            setDrawingOf(null);
            resetDialogs();
            setState(s);
          }}
        />
      ) : null}
      {exporting && drawing ? (
        <ExportDrawing name={state.tabs.find((t) => t.id === state.activeTabId)!.name} drawing={drawing} onDone={notify} onError={fail} onClose={() => setExporting(null)} />
      ) : exporting ? <ExportDialog state={state} parts={exporting} onDone={notify} onError={fail} onClose={() => setExporting(null)} /> : null}
      {describing != null ? (
        <Properties
          key={describing}
          part={describing || null}
          name={describing || (state.tabs.find((t) => t.id === state.activeTabId)?.name ?? '')}
          props={state.props[describing] ?? {}}
          onClose={() => setDescribing(null)}
          onSave={async ({ name, props, material, mass }) => {
            try {
              if (!describing) {
                const tab = state.tabs.find((t) => t.id === state.activeTabId)!;
                if (tab.name !== name) setState((await api.renameTab(tab.id, name)).state);
                return void setState((await api.updateMeta({ setProps: { name: '', props } })).state);
              }
              // One name for each part, so what is stored under it cannot get mixed up.
              const body = name !== describing && state.bodies.some((b) => b.name === name) ? describing : name;
              if (body !== describing) await run('body.rename', { body: describing, name: body });
              if (material) await run('material.assign', { bodies: [body], material });
              if (mass !== undefined) await run('body.mass', { body, mass });
              setState((await api.updateMeta({ setProps: { name: body, props } })).state);
              if (body !== name) throw new Error(`There is already a part called ${name}.`);
              setDescribing((d) => (d == null ? d : body));
            } catch (e) {
              fail(e);
              throw e;
            }
          }}
        />
      ) : null}
      {versionForm ? (
        <VersionDialog
          {...versionForm}
          onError={fail}
          onClose={() => setVersionForm(null)}
          onDone={(name, made) => {
            setVersionForm(null);
            if (made) notify(`Created version “${name}”.`);
          }}
        />
      ) : null}
      {searching ? (
        <SearchPalette
          onClose={() => setSearching(false)}
          place={drawing ? 'Drawing' : inSketch ? 'Sketch' : assembly ? 'Assembly' : 'Part Studio'}
          onAction={(id) => void perform(id)}
        />
      ) : null}
      {sharing ? <Share id={docId()!} onError={fail} onNotice={notify} onClose={() => setSharing(false)} /> : null}
      {making ? <NewDocument onMade={(id) => go(`/d/${id}`)} onError={fail} onClose={() => setMaking(false)} /> : null}
      {popup?.kind === 'settings' ? (
        <Settings
          tab={popup.tab}
          bar={drawing ? 'drawing' : inSketch ? 'sketch' : assembly ? 'assembly' : 'part'}
          onError={fail}
          onNotice={notify}
          onClose={() => setPopup(null)}
        />
      ) : null}
      {popup?.kind === 'tabs' ? (
        <TabList
          tabs={state.tabs}
          activeId={state.activeTabId}
          onOpen={(id) => {
            resetDialogs();
            api.switchTab(id).then((r) => setState(r.state)).catch(fail);
          }}
          onClose={() => setPopup(null)}
        />
      ) : null}
      {popup?.kind === 'tools' ? <ShortcutBar x={popup.x} y={popup.y} tools={quickTools} onClose={() => setPopup(null)} /> : null}
    </>
  );
};
