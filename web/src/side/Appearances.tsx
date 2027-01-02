import React, { useEffect, useMemo, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { DialogFrame, SelectBox } from '../features/FeatureDialog';
import { setSettings, useSettings } from '../settings';
import type { AppState, BodySnapshot, MenuEntry, SelectionItem, TimelineItem } from '../types';
import { bodyModel, faceItem } from '../viewer/bodyModel';
import { SideDock } from './SideDock';
import { BASIC, PALETTE, clearOf, hexOf, hsvOf, ofHsv, rgbOf, withClear, type Hsv, type Rgb } from './colors';

/** What the appearance editor is open for: whole parts, or faces. */
export interface Coloring {
  title: string;
  bodies?: string[];
  faces?: SelectionItem[];
  /** Faces that had the color before; those that are taken out of the list lose it. */
  had?: SelectionItem[];
  color: string;
  opacity: number;
  /** A color was chosen, not just shown. */
  set: boolean;
  /** Accepted, and on its way. */
  done?: boolean;
}

interface FaceLook {
  name: string;
  color: string;
  faces: SelectionItem[];
}
/** Faces with a color of their own, those of one color together, numbered through all parts. */
export function faceLooks(bodies: BodySnapshot[], timeline: TimelineItem[]): Map<string, FaceLook[]> {
  let n = 0;
  return new Map(
    bodies.map((b) => {
      const by = new Map<string, number[]>();
      for (const [i, color] of Object.entries(b.faceColors ?? {})) by.set(color, [...(by.get(color) ?? []), Number(i)]);
      return [b.name, [...by].map(([color, list]) => ({ name: `Face appearance ${++n}`, color, faces: list.map((i) => faceItem(bodyModel(b), i, timeline)) }))];
    })
  );
}
const selections = (n: number) => `${n} selection${n === 1 ? '' : 's'}`;

interface PanelProps {
  state: AppState;
  /** What a part without a color of its own looks like. */
  usual: string;
  off: boolean;
  onState: (s: AppState) => void;
  onError: (e: unknown) => void;
  onEdit: (look: Coloring) => void;
  /** Starts a new appearance for the faces that are selected. */
  onAddFaces: (() => void) | null;
  onHover: (item: SelectionItem | null) => void;
  /** Parts that are selected. */
  lit: Set<string>;
  openMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

/** The parts with their colors, and under each the faces that have one of their own. */
export const Appearances: React.FC<PanelProps> = ({ state, usual, off, onState, onError, onEdit, onAddFaces, onHover, lit, openMenu }) => {
  const looks = useMemo(() => (state.assembly ? new Map<string, FaceLook[]>() : faceLooks(state.bodies.filter((b) => !b.rough), state.timeline)), [state.bodies, state.timeline, state.assembly]);
  const paint = (job: ReturnType<typeof api.paint>) => void job.then((r) => onState(r.state), onError);
  const row = (edit: () => void, more: MenuEntry[]) =>
    off
      ? {}
      : {
          onDoubleClick: edit,
          onContextMenu: (e: React.MouseEvent) => {
            e.preventDefault();
            openMenu(e.clientX, e.clientY, [{ label: 'Edit appearance…', onClick: edit }, ...more]);
          },
        };
  return (
    <SideDock
      title="Appearances"
      tools={
        onAddFaces && !off ? (
          <button type="button" className="ss-icon-btn" title="Add face appearance" onClick={onAddFaces}>
            <Icon name="addAppearance" size={19} />
          </button>
        ) : null
      }
    >
      {state.bodies.length ? null : <p className="ss-panel-note">There are no parts yet.</p>}
      {state.bodies.map((b) => {
        const edit = () => onEdit({ title: 'Appearance', bodies: [b.name], color: b.color ?? usual, opacity: b.opacity, set: false });
        return (
          <div key={b.name} className="ss-looks">
            <div className={`row part ${lit.has(b.name) ? 'on' : ''}`} {...row(edit, b.color || b.opacity < 1 ? [{ label: 'Reset to default', onClick: () => paint(api.paint([b.name], null)) }] : [])}>
              <b title={b.name}>{b.name}</b>
              <button type="button" className="swatch" title="Edit appearance" disabled={off} style={{ '--look': b.color ?? usual, '--clear': b.opacity } as React.CSSProperties} onClick={edit} />
            </div>
            {(looks.get(b.name) ?? []).map((f) => {
              const editFaces = () => onEdit({ title: f.name, faces: f.faces, had: f.faces, color: f.color, opacity: 1, set: false });
              return (
                <div key={f.color} className="row" onMouseEnter={() => onHover(f.faces[0])} onMouseLeave={() => onHover(null)} {...row(editFaces, [{ label: 'Delete', onClick: () => paint(api.paint([], null, undefined, f.faces)) }])}>
                  <span>{f.name}</span>
                  <span className="count">{selections(f.faces.length)}</span>
                  <button type="button" className="swatch" title="Edit appearance" disabled={off} style={{ '--look': f.color, '--clear': 1 } as React.CSSProperties} onClick={editFaces} />
                </div>
              );
            })}
          </div>
        );
      })}
    </SideDock>
  );
};

/** Saturation across, brightness up, and a bar for the hue. */
const Mixer: React.FC<{ color: string; onColor: (hex: string) => void }> = ({ color, onColor }) => {
  const [hsv, setHsv] = useState<Hsv>(() => hsvOf(color));
  // Gray has no hue, so the one that was chosen is kept while the color is the same.
  useEffect(() => setHsv((now) => (ofHsv(now) === color ? now : hsvOf(color))), [color]);
  const choose = (next: Hsv) => {
    setHsv(next);
    onColor(ofHsv(next));
  };
  const drag = (take: (x: number, y: number) => Hsv) => (e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget;
    const r = box.getBoundingClientRect();
    const part = (v: number, from: number, size: number) => Math.max(0, Math.min(1, (v - from) / size));
    const at = (ev: { clientX: number; clientY: number }) => choose(take(part(ev.clientX, r.left, r.width), part(ev.clientY, r.top, r.height)));
    box.setPointerCapture(e.pointerId);
    at(e);
    box.onpointermove = at;
    box.onpointerup = box.onpointercancel = () => (box.onpointermove = null);
  };
  return (
    <div className="mixer">
      <div className="field" style={{ background: `linear-gradient(transparent, #000), linear-gradient(90deg, #fff, ${ofHsv([hsv[0], 1, 1])})` }} onPointerDown={drag((x, y) => [hsv[0], x, 1 - y])}>
        <i style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }} />
      </div>
      <div className="hue" onPointerDown={drag((x) => [Math.min(x, 0.9999), hsv[1], hsv[2]])}>
        <i style={{ left: `${hsv[0] * 100}%` }} />
      </div>
    </div>
  );
};

/** A number or hex value that is taken over once it makes sense. */
const Value: React.FC<{ label: string; name: string; value: string; onEnter: (v: string) => boolean }> = ({ label, name, value, onEnter }) => {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label>
      {label}
      <input
        aria-label={name}
        value={draft ?? value}
        spellCheck={false}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft != null) onEnter(draft);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
};

/** The appearance editor. What is chosen shows in the view at once and is kept with the check mark. */
export const AppearanceDialog: React.FC<{ look: Coloring; onLook: (l: Coloring) => void; onAccept: () => void; onCancel: () => void; openMenu: PanelProps['openMenu'] }> = ({ look, onLook, onAccept, onCancel, openMenu }) => {
  const [tab, setTab] = useState<'palette' | 'mixer'>('palette');
  const { customColors } = useSettings();
  const ready = canKeep(look);
  const color = (hex: string) => onLook({ ...look, color: hex.toLowerCase(), set: true });
  const rgb = rgbOf(look.color);
  const channel = (i: number) => (v: string) => {
    const n = Number(v);
    if (!/^\s*\d+\s*$/.test(v) || n > 255) return false;
    color(hexOf(rgb.map((x, k) => (k === i ? n : x)) as Rgb));
    return true;
  };
  const tile = (hex: string, key: string) => <button key={key} type="button" title={hex} aria-label={hex} className={look.color === hex ? 'on' : ''} style={{ background: hex }} onClick={() => color(hex)} />;
  // Faces have the opacity of their part, so only the color of theirs counts.
  const mine = withClear(look.color, look.faces ? 1 : look.opacity);
  const own = (kept: string, i: number) => {
    const [hex, opacity] = clearOf(kept);
    const name = opacity < 1 ? `${hex}, opacity ${opacity.toFixed(2)}` : hex;
    return (
      <button
        key={kept}
        type="button"
        title={name}
        aria-label={name}
        className={`swatch ${mine === kept ? 'on' : ''}`}
        style={{ '--look': hex, '--clear': opacity } as React.CSSProperties}
        onClick={() => onLook({ ...look, color: hex, opacity: look.faces ? look.opacity : opacity, set: true })}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, [
            { label: 'Update color', onClick: () => setSettings({ customColors: [...new Set(customColors.map((c, k) => (k === i ? mine : c)))] }) },
            { label: 'Delete', onClick: () => setSettings({ customColors: customColors.filter((_, k) => k !== i) }) },
          ]);
        }}
      />
    );
  };
  return (
    <DialogFrame title={look.title} cls="look" keepAt="appearance" canAccept={ready} onAccept={onAccept} onCancel={onCancel}>
      {look.faces ? (
        <div className="ss-dlg-row box">
          <SelectBox label="Faces" items={look.faces} active state={look.faces.length ? '' : 'needs'} onRemove={(i) => onLook({ ...look, faces: look.faces!.filter((_, k) => k !== i) })} />
        </div>
      ) : look.bodies!.length > 1 ? (
        <p className="ss-panel-note">{look.bodies!.length} parts</p>
      ) : null}
      <div className="ss-dlg-tabs" role="tablist">
        {(['palette', 'mixer'] as const).map((t) => (
          <button key={t} type="button" role="tab" className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'palette' ? 'Palette' : 'Mixer'}
          </button>
        ))}
      </div>
      {tab === 'palette' ? (
        <div className="palette">
          <div>{BASIC.map((hex, i) => tile(hex, `b${i}`))}</div>
          {PALETTE.map((line, k) => (
            <div key={k}>{line.map((hex, i) => tile(hex, `${k}-${i}`))}</div>
          ))}
        </div>
      ) : (
        <Mixer color={look.color} onColor={color} />
      )}
      <div className="values">
        <i className="swatch" style={{ '--look': look.color, '--clear': look.opacity } as React.CSSProperties} />
        {look.faces ? null : (
          <>
            <input type="range" min={0.05} max={1} step={0.01} aria-label="Opacity" value={look.opacity} onChange={(e) => onLook({ ...look, opacity: Number(e.target.value), set: true })} />
            <Value
              label="A"
              name="Opacity value"
              value={look.opacity.toFixed(2)}
              onEnter={(v) => {
                const n = Number(v);
                if (!v.trim() || !(n >= 0 && n <= 1)) return false;
                onLook({ ...look, opacity: Math.max(0.05, n), set: true });
                return true;
              }}
            />
          </>
        )}
      </div>
      <div className="values">
        <Value
          label="#"
          name="Hex value"
          value={look.color.slice(1)}
          onEnter={(v) => {
            const hex = v.trim().replace(/^#/, '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3');
            if (!/^[0-9a-f]{6}$/i.test(hex)) return false;
            color(`#${hex}`);
            return true;
          }}
        />
        {(['Red', 'Green', 'Blue'] as const).map((n, i) => (
          <Value key={n} label={n[0]} name={n} value={String(rgb[i])} onEnter={channel(i)} />
        ))}
      </div>
      <div className="own">
        <span>Custom colors</span>
        <div>
          {customColors.map(own)}
          {customColors.includes(mine) || customColors.length >= 40 ? null : (
            <button type="button" className="add" title="Add to custom colors" onClick={() => setSettings({ customColors: [...customColors, mine] })}>
              <Icon name="plus" size={12} />
            </button>
          )}
        </div>
      </div>
    </DialogFrame>
  );
};

/** Faces have to be chosen, or taken out. */
export const canKeep = (look: Coloring) => !look.faces || look.faces.length > 0 || Boolean(look.had?.length);

/** How a part looks with what is chosen in the editor. */
export function painted(look: Coloring) {
  const of = (list: SelectionItem[] | undefined, b: BodySnapshot) => (list ?? []).filter((f) => f.body === b.name);
  return (b: BodySnapshot): Pick<BodySnapshot, 'color' | 'opacity' | 'faceColors'> => {
    if (look.bodies) return look.set && look.bodies.includes(b.name) ? { ...b, color: look.color, opacity: look.opacity } : b;
    const [had, faces] = [of(look.had, b), of(look.faces, b)];
    if (!had.length && !faces.length) return b;
    const faceColors = { ...b.faceColors };
    for (const f of had) delete faceColors[f.index!];
    for (const f of faces) faceColors[f.index!] = look.color;
    return { color: b.color, opacity: b.opacity, faceColors };
  };
}

/** Keeps what was chosen in the editor, as one step. */
export async function keepLook(look: Coloring): Promise<AppState | null> {
  const gesture = `look-${Date.now()}`;
  if (look.bodies) return look.set ? (await api.paint(look.bodies, { color: look.color, opacity: look.opacity }, gesture)).state : null;
  const same = (a: SelectionItem, b: SelectionItem) => a.body === b.body && a.index === b.index;
  const gone = (look.had ?? []).filter((f) => !look.faces!.some((x) => same(x, f)));
  let state: AppState | null = null;
  if (gone.length) state = (await api.paint([], null, gesture, gone)).state;
  if (look.faces!.length) state = (await api.paint([], { color: look.color, opacity: 1 }, gesture, look.faces)).state;
  return state;
}
