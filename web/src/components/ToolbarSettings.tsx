import React, { useState } from 'react';
import { Icon } from '../icons';
import { keyOf } from '../keys';
import { setSettings, type Settings } from '../settings';
import { BARS, DEFAULT_LAYOUT, barOf, catalog, isChanged, isStandard, layoutLabel, saveLayout, setBar, takeLayout, withTool, type BarId, type Tool } from '../toolbars';
import { Arrange } from './Arrange';
import { Line } from './Line';

/** Which tools the toolbars show, and layouts of them to go back and forth between. */
export const ToolbarSettings: React.FC<{ s: Settings; first: BarId }> = ({ s, first }) => {
  const [bar, setTab] = useState<BarId>(first);
  const [find, setFind] = useState('');
  const changed = isChanged(s);
  const ids = barOf(s, bar);
  const q = find.trim().toLowerCase();
  const { buttons, singles } = catalog(bar);
  const fits = (t: Tool) => `${t.name} ${(t.menu ?? []).map((m) => m.label).join(' ')}`.toLowerCase().includes(q);
  const rows = (title: string, list: Tool[]) =>
    list.length ? (
      <section>
        <h3>{title}</h3>
        <div className="ss-tool-list">
          {list.map((t) => (
            <label key={t.id} title={t.menu?.flatMap((m) => (m.id ? [m.label] : [])).join(', ')}>
              <input type="checkbox" checked={ids.includes(t.id)} onChange={(e) => setBar(bar, e.target.checked ? withTool(ids, t.id, bar) : ids.filter((id) => id !== t.id))} />
              <Icon name={t.icon} size={18} />
              <span>
                {t.name}
                {t.menu ? <small> + menu</small> : null}
              </span>
              {keyOf(t.id.replace('+', '')) ? <kbd>{keyOf(t.id.replace('+', ''))}</kbd> : null}
            </label>
          ))}
        </div>
      </section>
    ) : null;
  const [own, menus] = [buttons.filter(fits), singles.filter(fits)];
  return (
    <>
      <Line label="Layout" note={changed ? 'Has changes that are not saved in the layout.' : 'Holds all four toolbars.'}>
        <select className="ss-input" aria-label="Layout" value={s.layout} onChange={(e) => takeLayout(e.target.value)}>
          {['', ...s.layouts.map((l) => l.name)].map((name) => (
            <option key={name} value={name}>
              {layoutLabel(s, name)}
            </option>
          ))}
        </select>
      </Line>
      <SaveLayout key={s.layout} s={s} changed={changed} />
      <div className="ss-dlg-tabs bars" role="tablist">
        {BARS.map((b) => (
          <button key={b.id} type="button" role="tab" aria-selected={b.id === bar} className={b.id === bar ? 'on' : ''} onClick={() => setTab(b.id)}>
            {b.label}
          </button>
        ))}
      </div>
      <p className="lead">Drag tools and dividers to rearrange. The x hides a tool; it can still be found with Search tools and used by its shortcut.</p>
      <Arrange key={bar} bar={bar} ids={ids} onChange={(next) => setBar(bar, next)} />
      <div className="ss-arrange-more">
        <button type="button" className="ss-secondary-btn" title="Puts a divider at the end, to be dragged where it belongs" onClick={() => setBar(bar, [...ids, '|'])}>
          Add divider
        </button>
        <button type="button" className="ss-secondary-btn" disabled={isStandard(s, bar)} onClick={() => setBar(bar, null)}>
          Restore this toolbar
        </button>
        <input type="search" className="ss-input" aria-label="Search tools" placeholder="Search tools" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {rows('Tools', own)}
      {rows('From the menus, as buttons of their own', menus)}
      {own.length || menus.length ? null : <p className="lead">Nothing found.</p>}
    </>
  );
};

/** The layout solidshape comes with is never replaced: saving it changed makes a new one. */
const SaveLayout: React.FC<{ s: Settings; changed: boolean }> = ({ s, changed }) => {
  const [text, setText] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const mine = s.layout !== '';
  let free = `${DEFAULT_LAYOUT}*`;
  for (let i = 2; s.layouts.some((l) => l.name === free); i++) free = `${DEFAULT_LAYOUT} ${i}*`;
  const shown = text ?? (mine ? s.layout : changed ? free : DEFAULT_LAYOUT);
  const name = shown.trim();
  const reserved = name.toLowerCase() === DEFAULT_LAYOUT.toLowerCase();
  const other = name !== s.layout && s.layouts.some((l) => l.name === name);
  const idle = !name || reserved || (mine && name === s.layout && !changed);
  const save = () => !idle && saveLayout(name);
  const note = reserved ? (text === null ? 'Change a toolbar, or type a name, to make a layout of your own.' : 'This name belongs to the layout solidshape comes with.') : other ? 'Replaces your layout of this name.' : mine ? 'Another name saves a copy.' : 'Saves a layout of your own.';
  return (
    <Line label="Name" note={note}>
      <input type="text" className="ss-input" aria-label="Layout name" placeholder="My layout" maxLength={40} value={shown} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <button type="button" className="ss-secondary-btn" disabled={idle} onClick={save}>
        {other && !reserved ? 'Replace' : 'Save'}
      </button>
      {mine ? (
        <button
          type="button"
          className="ss-secondary-btn"
          onBlur={() => setSure(false)}
          onClick={() => (sure ? setSettings({ layouts: s.layouts.filter((l) => l.name !== s.layout), layout: '', bars: {} }) : setSure(true))}
        >
          {sure ? 'Delete for good' : 'Delete'}
        </button>
      ) : null}
    </Line>
  );
};
