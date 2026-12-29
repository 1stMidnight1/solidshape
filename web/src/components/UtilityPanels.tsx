import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { followAll } from '../features/follow';
import { DialogFrame } from '../features/FeatureDialog';
import type { AppState, DialogKind, HistoryList, SelectionItem } from '../types';
import { when } from './HistoryPanel';
import { Configurations } from './Configurations';
import { ownVariables, resultOf } from './VariableStudio';

const PART_SWATCHES = ['#8cb8d4', '#7fa898', '#c4a47a', '#b97f7f', '#9a8fc0', '#a8a8a8', '#d4c46a', '#6fb07a', '#5a7fa8', '#e0e0e0'];

interface UtilityPanelProps {
  kind: DialogKind;
  state: AppState;
  selection: SelectionItem[];
  onState: (s: AppState) => void;
  onNotice: (msg: string, error?: boolean) => void;
  onClose: () => void;
}

/** Panels that show or set something without adding a feature. */
export const UtilityPanel: React.FC<UtilityPanelProps> = (props) => {
  switch (props.kind) {
    case 'variables':
      return <Variables {...props} />;
    case 'configurations':
      return <Configurations state={props.state} run={(command, params) => api.execute(command, params).catch((e) => (props.onNotice(e instanceof Error ? e.message : String(e), true), Promise.reject(e)))} onClose={props.onClose} />;
    case 'appearances':
      return <Appearances {...props} />;
    case 'openSave':
      return <Projects {...props} />;
    case 'docDetails':
      return <Details {...props} />;
    default:
      return null;
  }
};

const useRun = (onNotice: UtilityPanelProps['onNotice']) => {
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } catch (e) {
      onNotice(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
};

const Variables: React.FC<UtilityPanelProps> = ({ state, onState, onNotice, onClose }) => {
  const [name, setName] = useState('');
  const [expr, setExpr] = useState('10 mm');
  const { run } = useRun(onNotice);
  const manage = (payload: Parameters<typeof api.manageParameter>[0]) => run(async () => {
      const r = await api.manageParameter(payload);
      onState(r.state);
      await followAll(r.state, 0, `follow-${Date.now()}`, onState, (m) => onNotice(m, true));
    });
  const all = ownVariables(state.params);
  const brought = new Set(Object.values(state.uses).flat());
  const own = all.filter((p) => !brought.has(p.name));
  const studios = state.tabs.filter((t) => t.type === 'variable-studio');
  const left = studios.filter((t) => !state.uses[t.key]);
  return (
    <DialogFrame title="Variable table" wide onCancel={onClose}>
      <form
        className="ss-panel-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void manage({ action: 'add', name: name.trim().replace(/^#/, ''), expression: expr.trim() }).then(() => setName(''));
        }}
      >
        <input className="ss-input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="ss-input" placeholder="Value" value={expr} onChange={(e) => setExpr(e.target.value)} />
        <button type="submit" className="ss-secondary-btn" disabled={!name.trim()}>
          Add
        </button>
      </form>
      {own.map((p) => (
        <div key={p.name} className="ss-panel-row">
          <span className="grow mono">#{p.name}</span>
          <input
            key={p.expression}
            className="ss-input mono"
            defaultValue={p.expression}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== p.expression) void manage({ action: 'change', name: p.name, expression: next });
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <button type="button" className="ss-icon-btn small" title={`Delete #${p.name}`} onClick={() => void manage({ action: 'delete', name: p.name })}>
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
      {studios
        .filter((t) => state.uses[t.key])
        .map((t) => (
          <React.Fragment key={t.key}>
            <div className="ss-panel-head ss-panel-row">
              <span className="grow">{t.name}</span>
              <button type="button" className="ss-icon-btn small" title={`Remove ${t.name}. Variables that are in use stay.`} onClick={() => void manage({ action: 'detach', studio: t.key })}>
                <Icon name="x" size={12} />
              </button>
            </div>
            {all
              .filter((p) => state.uses[t.key].includes(p.name))
              .map((p) => (
                <div key={p.name} className="ss-panel-row" title={p.comment || undefined}>
                  <span className="grow mono">#{p.name}</span>
                  <span className="value mono">{resultOf(p)}</span>
                </div>
              ))}
          </React.Fragment>
        ))}
      {left.length ? (
        <div className="ss-panel-row">
          <select className="ss-input grow" value="" onChange={(e) => e.target.value && void manage({ action: 'insert', studio: e.target.value })}>
            <option value="">Insert Variable Studio…</option>
            {left.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {all.length ? null : <p className="ss-panel-note">No variables yet. Use one in any number field by its name, for example #width / 2.</p>}
    </DialogFrame>
  );
};

const Appearances: React.FC<UtilityPanelProps> = ({ state, selection, onState, onNotice, onClose }) => {
  const [name, setName] = useState(selection.find((s) => s.body)?.body ?? state.bodies[0]?.name ?? '');
  const { run } = useRun(onNotice);
  const body = state.bodies.find((b) => b.name === name);
  const gesture = useMemo(() => `look-${name}-${Date.now()}`, [name]);
  // Dragging the slider asks faster than the parts can be drawn: only the latest counts.
  const jobs = useRef<{ busy: boolean; next: { color: string; opacity: number } | null | undefined }>({ busy: false, next: undefined }).current;
  const paint = (look: { color: string; opacity: number } | null) => {
    jobs.next = look;
    if (jobs.busy) return;
    jobs.busy = true;
    void run(async () => {
      try {
        while (jobs.next !== undefined) {
          const now = jobs.next;
          jobs.next = undefined;
          onState((await api.paint([name], now, gesture)).state);
        }
      } finally {
        jobs.busy = false;
      }
    });
  };
  const color = (hex: string) => paint({ color: hex, opacity: body?.opacity ?? 1 });
  if (!body) {
    return (
      <DialogFrame title="Appearances" onCancel={onClose}>
        <p className="ss-panel-note">There is no part to color yet.</p>
      </DialogFrame>
    );
  }
  return (
    <DialogFrame title="Appearances" onCancel={onClose}>
      <div className="ss-panel-row">
        <select className="ss-input" value={name} onChange={(e) => setName(e.target.value)}>
          {state.bodies.map((b) => (
            <option key={b.name}>{b.name}</option>
          ))}
        </select>
      </div>
      <div className="ss-swatches">
        {PART_SWATCHES.map((hex) => (
          <button key={hex} type="button" title={hex} className={body.color === hex ? 'on' : ''} style={{ background: hex }} onClick={() => color(hex)} />
        ))}
        <input type="color" title="Any color" value={body.color || '#8cb8d4'} onChange={(e) => color(e.target.value)} />
      </div>
      <label className="ss-panel-row">
        <span className="grow">Opacity</span>
        <input type="range" min={0.1} max={1} step={0.05} value={body.opacity} onChange={(e) => paint({ color: body.color ?? '#8cb8d4', opacity: Number(e.target.value) })} />
      </label>
      <div className="ss-panel-row">
        <button type="button" className="ss-secondary-btn" disabled={!body.color} onClick={() => paint(null)}>
          Reset to default
        </button>
      </div>
    </DialogFrame>
  );
};

const Projects: React.FC<UtilityPanelProps> = ({ state, onState, onNotice, onClose }) => {
  const [dir, setDir] = useState('');
  const [path, setPath] = useState(state.doc.path || `${state.doc.name}.sc`);
  const [files, setFiles] = useState<Array<{ name: string; path: string; size: number }>>([]);
  const { run } = useRun(onNotice);
  const [loose, setLoose] = useState<HistoryList['loose']>([]);
  const kept = () => {
    if (state.doc.dirty) onNotice(`“${state.doc.name}” is kept under Open and save.`);
  };
  const list = async (d: string) => {
    const r = await api.listProjects(d || undefined);
    setDir(r.dir);
    setFiles(r.files);
  };
  useEffect(() => {
    void run(() => list(''));
    void run(async () => setLoose((await api.history()).loose));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <DialogFrame title="Open and save" wide onCancel={onClose}>
      <div className="ss-panel-row">
        <input className="ss-input" title="Save as: a file name, or a full path anywhere" value={path} onChange={(e) => setPath(e.target.value)} />
        <button
          type="button"
          className="ss-secondary-btn"
          onClick={() =>
            void run(async () => {
              const r = await api.saveFile(path);
              if (!r) return;
              onState(r.state);
              onNotice(`Saved ${r.path}`);
              await list(dir);
            })
          }
        >
          Save as
        </button>
      </div>
      <div className="ss-panel-row">
        <input className="ss-input" title="Folder" value={dir} onChange={(e) => setDir(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void run(() => list(dir))} />
        <button type="button" className="ss-secondary-btn" onClick={() => void run(() => list(dir))}>
          Browse
        </button>
      </div>
      {loose.length ? (
        <>
          <div className="ss-panel-head">Not saved</div>
          <div className="ss-file-list">
            {loose.map((d) => (
              <div key={d.doc}>
              <button
                type="button"
                title={d.path ?? 'Never saved to a file'}
                onClick={() =>
                  void run(async () => {
                    onState((await api.recover(d.doc)).state);
                    onClose();
                    kept();
                  })
                }
              >
                <Icon name="history" size={14} />
                <span>{d.name}</span>
                <small>{when(d.t)}</small>
              </button>
              <button
                type="button"
                className="drop"
                title="Delete for good"
                onClick={() => {
                  if (window.confirm(`Delete the unsaved work in “${d.name}” from ${when(d.t)}? This cannot be undone.`)) void run(async () => setLoose((await api.forget(d.doc)).loose));
                }}
              >
                <Icon name="x" size={12} />
              </button>
              </div>
            ))}
          </div>
          <div className="ss-panel-head">Files</div>
        </>
      ) : null}
      <div className="ss-file-list">
        {files.map((f) => (
          <button
            key={f.path}
            type="button"
            onClick={() =>
              void run(async () => {
                onState((await api.openFile(f.path)).state);
                onClose();
                kept();
              })
            }
          >
            <Icon name="part" size={14} />
            <span>{f.name}</span>
            <small>{Math.max(1, Math.round(f.size / 1024))} KB</small>
          </button>
        ))}
        {files.length ? null : <p className="ss-panel-note">No CAD files in this folder.</p>}
      </div>
    </DialogFrame>
  );
};

const Details: React.FC<UtilityPanelProps> = ({ state, onClose }) => (
  <DialogFrame title="Document details" wide onCancel={onClose}>
    {(
      [
        ['Name', state.doc.name],
        ['Units', state.doc.units],
        ['File', state.doc.path || 'Not saved yet'],
        ['Default folder', state.doc.defaultProjectsDir],
        ['Engine', `${state.engine.backend} ${state.engine.version}`],
      ] as Array<[string, string]>
    ).map(([k, v]) => (
      <div key={k} className="ss-panel-row">
        <span className="grow">{k}</span>
        <span className="value">{v}</span>
      </div>
    ))}
  </DialogFrame>
);
