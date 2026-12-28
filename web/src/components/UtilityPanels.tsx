import React, { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { followAll } from '../features/follow';
import { DialogFrame } from '../features/FeatureDialog';
import { THEME_PRESETS, type SavedThemeConfig } from '../themes';
import type { AppState, DialogKind, SelectionItem } from '../types';
import { fmt } from '../viewer/sketchGeom';

const PART_SWATCHES = ['#8cb8d4', '#7fa898', '#c4a47a', '#b97f7f', '#9a8fc0', '#a8a8a8', '#d4c46a', '#6fb07a', '#5a7fa8', '#e0e0e0'];
const ACCENT_SWATCHES = ['#68b873', '#92b372', '#3e94ff', '#35a7a0', '#b58be0', '#e08a4a', '#e05a6a'];

export interface Section {
  on: boolean;
  axis: 'x' | 'y' | 'z';
  offset: number;
}

interface UtilityPanelProps {
  kind: DialogKind;
  state: AppState;
  selection: SelectionItem[];
  section: Section;
  theme: SavedThemeConfig;
  onSection: (s: Section) => void;
  onTheme: (cfg: SavedThemeConfig) => void;
  onState: (s: AppState) => void;
  onNotice: (msg: string, error?: boolean) => void;
  onClose: () => void;
}

/** Panels that show or set something without adding a feature. */
export const UtilityPanel: React.FC<UtilityPanelProps> = (props) => {
  switch (props.kind) {
    case 'variables':
      return <Variables {...props} />;
    case 'settings':
      return <Settings {...props} />;
    case 'appearances':
      return <Appearances {...props} />;
    case 'sectionView':
      return <SectionPanel {...props} />;
    case 'measure':
    case 'massProps':
      return <Measurements {...props} />;
    case 'export':
      return <Export {...props} />;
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
  // Sizes the engine names itself (d1, d2…) belong to sketches and features, not to this table.
  const own = state.params.filter((p) => !/^d\d+$/.test(p.name));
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
      {own.length ? null : <p className="ss-panel-note">No variables yet. Use one in any number field by its name, for example #width / 2.</p>}
    </DialogFrame>
  );
};

const Settings: React.FC<UtilityPanelProps> = ({ theme, onTheme, onClose }) => (
  <DialogFrame title="Settings" wide onCancel={onClose}>
    <div className="ss-panel-head">Color theme</div>
    {THEME_PRESETS.map((p) => (
      <button key={p.id} type="button" className={`ss-theme-card ${theme.presetId === p.id ? 'active' : ''}`} onClick={() => onTheme({ presetId: p.id })}>
        <span className="row">
          <b>{p.label}</b>
          <i style={{ background: p.vars['--ss-accent'] }} />
        </span>
        <small>{p.description}</small>
      </button>
    ))}
    <div className="ss-panel-head">Accent color</div>
    <div className="ss-swatches">
      {ACCENT_SWATCHES.map((hex) => (
        <button key={hex} type="button" title={hex} className={theme.customAccent === hex ? 'on' : ''} style={{ background: hex }} onClick={() => onTheme({ ...theme, customAccent: hex })} />
      ))}
      <input type="color" title="Any color" value={theme.customAccent || '#68b873'} onChange={(e) => onTheme({ ...theme, customAccent: e.target.value })} />
      <button type="button" className="ss-secondary-btn reset" onClick={() => onTheme({ presetId: theme.presetId })}>
        Reset
      </button>
    </div>
  </DialogFrame>
);

const Appearances: React.FC<UtilityPanelProps> = ({ state, selection, onState, onNotice, onClose }) => {
  const [name, setName] = useState(selection.find((s) => s.body)?.body ?? state.bodies[0]?.name ?? '');
  const { run } = useRun(onNotice);
  const body = state.bodies.find((b) => b.name === name);
  const set = (payload: Record<string, unknown>) => run(async () => onState((await api.updateMeta(payload)).state));
  const color = (hex: string) => void set({ setBodyColor: { name, color: hex } });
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
        <input type="range" min={0.1} max={1} step={0.05} value={body.opacity} onChange={(e) => void set({ setBodyOpacity: { name, opacity: Number(e.target.value) } })} />
      </label>
    </DialogFrame>
  );
};

const SectionPanel: React.FC<UtilityPanelProps> = ({ section, onSection, onClose }) => (
  <DialogFrame title="Section view" onCancel={onClose}>
    <label className="ss-panel-row">
      <input type="checkbox" checked={section.on} onChange={(e) => onSection({ ...section, on: e.target.checked })} />
      <span className="grow">Cut the model</span>
    </label>
    <div className="ss-panel-row">
      <span className="grow">Plane</span>
      <select className="ss-input" value={section.axis} onChange={(e) => onSection({ ...section, axis: e.target.value as Section['axis'] })}>
        <option value="z">Top</option>
        <option value="y">Front</option>
        <option value="x">Right</option>
      </select>
    </div>
    <label className="ss-panel-row">
      <span className="grow">Offset {section.offset} mm</span>
      <input type="range" min={-150} max={150} step={1} value={section.offset} onChange={(e) => onSection({ ...section, offset: Number(e.target.value) })} />
    </label>
  </DialogFrame>
);

const NAMES: Record<string, string> = { volume: 'Volume', surface_area: 'Surface area', area: 'Area', mass: 'Mass', center_of_mass: 'Center of mass', centroid: 'Center' };
const Measurements: React.FC<UtilityPanelProps> = ({ kind, state, selection, onClose }) => {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const picked = [...new Set(selection.map((s) => s.body).filter((b): b is string => Boolean(b)))];
  const key = picked.join('|');
  useEffect(() => {
    if (!state.bodies.length) return;
    api
      .measure({ bodies: key ? key.split('|') : state.bodies.map((b) => b.name) })
      .then((r) => setData(r.result as Record<string, unknown>))
      .catch(() => setData(null));
  }, [key, state.bodies]);
  const source = (kind === 'massProps' ? state.massProperties : data) ?? {};
  const rows = Object.entries(source).filter(([, v]) => typeof v === 'number' || (Array.isArray(v) && v.length <= 3 && v.every((n) => typeof n === 'number')));
  return (
    <DialogFrame title={kind === 'measure' ? 'Measure' : 'Mass properties'} wide onCancel={onClose}>
      {rows.map(([k, v]) => (
        <div key={k} className="ss-panel-row">
          <span className="grow">{NAMES[k] ?? k.replace(/_/g, ' ')}</span>
          <span className="mono">{Array.isArray(v) ? (v as number[]).map((n) => fmt(n)).join(', ') : fmt(v as number)}</span>
        </div>
      ))}
      {rows.length ? null : <p className="ss-panel-note">There is no part to measure yet.</p>}
    </DialogFrame>
  );
};

const Export: React.FC<UtilityPanelProps> = ({ state, onNotice, onClose }) => {
  const [format, setFormat] = useState<'step' | 'stl' | '3mf' | 'obj'>('step');
  const [path, setPath] = useState(`${state.doc.name}.step`);
  const [done, setDone] = useState('');
  const { busy, run } = useRun(onNotice);
  return (
    <DialogFrame
      title="Export"
      wide
      canAccept={!busy}
      onAccept={() =>
        void run(async () => {
          const r = await api.exportFile(format, path || undefined, 'standard');
          setDone(r.path);
          onNotice(`Exported to ${r.path}`);
        })
      }
      onCancel={onClose}
    >
      <div className="ss-panel-row">
        <span className="grow">Format</span>
        <select
          className="ss-input"
          value={format}
          onChange={(e) => {
            const f = e.target.value as typeof format;
            setFormat(f);
            setPath(path.replace(/\.\w+$/, `.${f}`));
          }}
        >
          <option value="step">STEP</option>
          <option value="stl">STL</option>
          <option value="3mf">3MF</option>
          <option value="obj">OBJ</option>
        </select>
      </div>
      <div className="ss-panel-row">
        <input className="ss-input" title="File name, or a full path anywhere on this computer" value={path} onChange={(e) => setPath(e.target.value)} />
      </div>
      {done ? (
        <a className="ss-secondary-btn" href={`/api/file/download?path=${encodeURIComponent(done)}`}>
          Download {done.split(/[\\/]/).pop()}
        </a>
      ) : null}
    </DialogFrame>
  );
};

const Projects: React.FC<UtilityPanelProps> = ({ state, onState, onNotice, onClose }) => {
  const [dir, setDir] = useState('');
  const [path, setPath] = useState(state.doc.path || `${state.doc.name}.sc`);
  const [files, setFiles] = useState<Array<{ name: string; path: string; size: number }>>([]);
  const { run } = useRun(onNotice);
  const list = async (d: string) => {
    const r = await api.listProjects(d || undefined);
    setDir(r.dir);
    setFiles(r.files);
  };
  useEffect(() => {
    void run(() => list(''));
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
      <div className="ss-file-list">
        {files.map((f) => (
          <button
            key={f.path}
            type="button"
            onClick={() =>
              void run(async () => {
                if (!api.mayDiscard(state.doc.dirty)) return;
                onState((await api.openFile(f.path)).state);
                onClose();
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
