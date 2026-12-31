import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { changing, followAll, followers } from '../features/follow';
import { DialogFrame } from '../features/FeatureDialog';
import { readable } from '../wording';
import type { AppState, DialogKind, SelectionItem } from '../types';
import { Configurations } from './Configurations';
import { Cell, ownVariables, resultOf } from './VariableStudio';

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
      return <Configurations state={props.state} run={(command, params) => configure(props, command, params)} onClose={props.onClose} />;
    case 'appearances':
      return <Appearances {...props} />;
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
      return true;
    } catch (e) {
      onNotice(readable(e), true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
};

/** Another configuration has other sizes, which what was worked out from them follows. */
async function configure({ onState, onNotice }: UtilityPanelProps, command: string, params: Record<string, unknown>) {
  const gesture = `config-${Date.now()}`;
  try {
    await changing(async () => {
      const { state } = await api.execute(command, params, undefined, gesture);
      if (/^config\.(activate|row)$/.test(command)) await followAll(state, 0, gesture, onState, (m) => onNotice(m, true));
    });
  } catch (e) {
    onNotice(readable(e), true);
    throw e;
  }
}

const Variables: React.FC<UtilityPanelProps> = ({ state, onState, onNotice, onClose }) => {
  const [name, setName] = useState('');
  const [expr, setExpr] = useState('10 mm');
  const { run } = useRun(onNotice);
  const manage = (payload: Parameters<typeof api.manageParameter>[0]) => run(() => changing(async () => {
      const gesture = `variable-${Date.now()}`;
      const r = await api.manageParameter({ ...payload, gesture, due: followers(state.timeline) });
      onState(r.state);
      await followAll(r.state, 0, gesture, onState, (m) => onNotice(m, true));
    }));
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
          if (name.trim()) void manage({ action: 'add', name: name.trim().replace(/^#/, ''), expression: expr.trim() }).then((ok) => ok && setName(''));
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
          <Cell mono label={`Value of ${p.name}`} value={p.expression} onEnter={(v) => v && manage({ action: 'change', name: p.name, expression: v })} />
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
  const [chosen, setChosen] = useState<string[]>([]);
  const { run } = useRun(onNotice);
  // What is selected in the model is what gets the color, also while this is open.
  const picked = [...new Set(selection.flatMap((s) => s.body ?? []))].join('\n');
  useEffect(() => {
    if (picked) setChosen(picked.split('\n'));
  }, [picked]);
  const there = state.bodies.filter((b) => chosen.includes(b.name));
  const bodies = there.length ? there : state.bodies.slice(0, 1);
  const body = bodies[0];
  const names = bodies.map((b) => b.name);
  const gesture = useMemo(() => `look-${names.join()}-${Date.now()}`, [names.join()]);
  // Dragging the slider asks faster than the parts can be drawn: only the latest counts.
  const jobs = useRef<{ busy: boolean; next: Map<string, () => Promise<{ state: AppState }>> }>({ busy: false, next: new Map() }).current;
  const paint = (look: { color: string; opacity: number } | null) => {
    // For the parts chosen now, whatever is chosen by the time it is their turn.
    jobs.next.set(gesture, () => api.paint(names, look, gesture));
    if (jobs.busy) return;
    jobs.busy = true;
    void run(async () => {
      try {
        for (let first; (first = jobs.next.entries().next().value); ) {
          jobs.next.delete(first[0]);
          onState((await first[1]()).state);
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
        <select className="ss-input" value={bodies.length > 1 ? '' : body.name} onChange={(e) => setChosen([e.target.value])}>
          {bodies.length > 1 ? <option value="">{bodies.length} parts</option> : null}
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
        <button type="button" className="ss-secondary-btn" disabled={!bodies.some((b) => b.color)} onClick={() => paint(null)}>
          Reset to default
        </button>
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
        ['File', state.doc.path ?? ''],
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
