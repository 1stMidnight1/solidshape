import React, { useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { SHORTCUTS, clashes, comboOf, keysOf, ownKeys, refused, setOwnKeys, useKeys, type OwnKeys, type Shortcut } from '../keys';

const KEY_NAMES: Record<string, string> = { left: '←', right: '→', up: '↑', down: '↓', esc: 'escape' };
const Keys: React.FC<{ combo: string }> = ({ combo }) => (
  <span className="ss-keys">
    {combo.split('+').map((k) => (
      <kbd key={k}>{KEY_NAMES[k] ?? k}</kbd>
    ))}
  </span>
);

const SECTIONS = [...new Set(SHORTCUTS.map((s) => s.section))];
const names = (list: Shortcut[]) => list.map((s) => `“${s.label}”${s.section === 'General' ? '' : ` (${s.section})`}`).join(' and ');

/** Asks for the key of one action. */
const EditKey: React.FC<{ about: Shortcut; onKeys: (keys: string[] | null) => void; onClose: () => void }> = ({ about, onKeys, onClose }) => {
  const [combo, setCombo] = useState('');
  const now = keysOf(about.id);
  const why = combo ? refused(combo) : null;
  const other = combo && !why ? clashes(about, combo) : [];
  const done = (keys: string[] | null) => {
    onKeys(keys);
    onClose();
  };
  return (
    <div className="ss-modal-backdrop" onMouseDown={(e) => (e.stopPropagation(), onClose())}>
      <div className="ss-modal ss-key-edit" role="dialog" aria-label={`Edit shortcut: ${about.label}`} onMouseDown={(e) => e.stopPropagation()}>
        <h2>Edit shortcut: {about.label}</h2>
        <label>
          Press desired key combination and confirm
          <input
            autoFocus
            readOnly
            className="ss-input"
            value={combo}
            placeholder={now.join('  /  ') || 'Unassigned'}
            onKeyDown={(e) => {
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              // Tab goes on to the buttons.
              if (e.key === 'Tab') return;
              e.preventDefault();
              if (/^(Shift|Control|Alt|AltGraph|Meta)$/.test(e.key)) return;
              if (e.key === 'Escape') return onClose();
              if (e.key === 'Enter') return void (combo && !why && done([combo]));
              setCombo(comboOf(e.nativeEvent));
            }}
          />
        </label>
        <p className={why || other.length ? 'warn' : ''}>{why ?? (other.length ? `Also used by ${names(other)}.` : ' ')}</p>
        <div className="links">
          <button type="button" disabled={!now.length} onClick={() => done([])}>
            Disable shortcut
          </button>
          <button type="button" disabled={!ownKeys()[about.id]} onClick={() => done(null)}>
            Reset to default
          </button>
        </div>
        <footer>
          <button type="button" className="ss-primary-btn" disabled={!combo || Boolean(why)} onClick={() => done([combo])}>
            Confirm
          </button>
          {now.length && !now.includes(combo) ? (
            <button type="button" className="ss-secondary-btn" title="Keeps the keys it has as well" disabled={!combo || Boolean(why)} onClick={() => done([...now, combo])}>
              Add
            </button>
          ) : null}
          <button type="button" className="ss-secondary-btn" onClick={onClose}>
            Cancel
          </button>
        </footer>
      </div>
    </div>
  );
};

/** Every action with its keys, to look up and to change. */
export const ShortcutHelp: React.FC<{ onError: (e: unknown) => void; onClose: () => void }> = ({ onError, onClose }) => {
  const own = useKeys();
  const [section, setSection] = useState<Shortcut['section']>('General');
  const [find, setFind] = useState('');
  const [editing, setEditing] = useState<Shortcut | null>(null);
  const q = find.trim().toLowerCase();
  const rows = SHORTCUTS.filter((s) => (q ? `${s.label} ${s.group} ${keysOf(s.id).join(' ')}`.toLowerCase().includes(q) : s.section === section));
  const groups = [...new Set(rows.map((s) => `${q ? `${s.section} – ` : ''}${s.group}`))];
  const save = (next: OwnKeys) => {
    setOwnKeys(next);
    api.setPrefs({ keys: next }).catch(onError);
  };
  const change = (s: Shortcut, keys: string[] | null) => {
    const { [s.id]: _, ...rest } = own;
    save(keys && JSON.stringify(keys) !== JSON.stringify(s.keys) ? { ...rest, [s.id]: keys } : rest);
  };
  return (
    <div className="ss-modal-backdrop" onMouseDown={onClose}>
      <div className="ss-help" role="dialog" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <b>Keyboard shortcuts</b>
          <input className="ss-input" type="search" placeholder="Search actions or keys" value={find} onChange={(e) => setFind(e.target.value)} />
          <button type="button" className="ss-icon-btn" title="Close" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="ss-dlg-tabs" role="tablist">
          {SECTIONS.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              className={!q && s === section ? 'on' : ''}
              onClick={() => {
                setFind('');
                setSection(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="list">
          {groups.map((g) => (
            <section key={g}>
              <h4>{g}</h4>
              {rows
                .filter((s) => g === `${q ? `${s.section} – ` : ''}${s.group}`)
                .map((s) => {
                  const keys = keysOf(s.id);
                  const both = keys.flatMap((k) => clashes(s, k));
                  return (
                    <div key={s.id} className={`line ${own[s.id] ? 'own' : ''}`} data-id={s.id} onDoubleClick={() => !s.fixed && setEditing(s)}>
                      <span className="all">
                        {keys.map((k, i) => (
                          <React.Fragment key={k}>
                            {i ? ' / ' : ''}
                            <Keys combo={k} />
                          </React.Fragment>
                        ))}
                        {keys.length ? null : <em>{own[s.id] ? 'Disabled' : 'Unassigned'}</em>}
                      </span>
                      <span className="what">
                        {s.label}
                        {both.length ? (
                          <b className="clash" title={`Also used by ${names(both)}`}>
                            !
                          </b>
                        ) : null}
                      </span>
                      {s.fixed ? (
                        <span className="lock" title="This one cannot be changed">
                          <Icon name="lock" size={13} />
                        </span>
                      ) : (
                        <button type="button" className="ss-icon-btn small" title={`Edit shortcut: ${s.label}`} onClick={() => setEditing(s)}>
                          <Icon name="pencil" size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
            </section>
          ))}
          {rows.length ? null : <p className="ss-panel-note">Nothing found.</p>}
        </div>
        <footer>
          <span className="own ss-keys">
            <kbd>s</kbd> Customized
          </span>
          <span className="ss-keys">
            <kbd>s</kbd> Default
          </span>
          <span className="ss-keys">
            <b className="clash">!</b> Has conflict
          </span>
          <button type="button" className="ss-secondary-btn" disabled={!Object.keys(own).length} onClick={() => window.confirm('Reset every keyboard shortcut to its default?') && save({})}>
            Reset all to default
          </button>
        </footer>
      </div>
      {editing ? <EditKey about={editing} onKeys={(keys) => change(editing, keys)} onClose={() => setEditing(null)} /> : null}
    </div>
  );
};
