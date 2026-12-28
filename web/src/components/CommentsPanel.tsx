import React, { useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import type { AppState, Comment, MenuEntry, SelectionItem } from '../types';
import { deviceName } from './Devices';
import { when } from './HistoryPanel';

interface CommentsPanelProps {
  state: AppState;
  /** What a new comment is about, if one wants. */
  selection: SelectionItem[];
  onMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  /** Opens the tab and selects what the comment is about. */
  onShow: (c: Comment) => void;
  onError: (e: unknown) => void;
  onClose: () => void;
}

/** A box that grows with its text. Ctrl+Enter sends. */
const Write: React.FC<{ hint: string; action: string; start?: string; focus?: boolean; onSend: (text: string) => void; onCancel?: () => void }> = ({ hint, action, start = '', focus, onSend, onCancel }) => {
  const [text, setText] = useState(start);
  const send = () => {
    if (!text.trim()) return;
    onSend(text.trim());
    setText('');
  };
  return (
    <div className="write">
      <textarea
        className="ss-input"
        autoFocus={focus}
        rows={Math.min(8, Math.max(2, text.split('\n').length))}
        maxLength={5000}
        placeholder={hint}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
          if (e.key === 'Escape') onCancel?.();
        }}
      />
      {text.trim() || onCancel ? (
        <span>
          <button type="button" className="ss-primary-btn" disabled={!text.trim()} onClick={send}>
            {action}
          </button>
          {onCancel ? (
            <button type="button" className="ss-secondary-btn" onClick={onCancel}>
              Cancel
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
};

/** "Comments", left of the feature list. */
export const CommentsPanel: React.FC<CommentsPanelProps> = ({ state, selection, onMenu, onShow, onError, onClose }) => {
  const [query, setQuery] = useState('');
  const [done, setDone] = useState(false);
  const [tag, setTag] = useState(true);
  /** The comment being answered or changed. */
  const [at, setAt] = useState<{ id: number; edit: boolean } | null>(null);
  const send = (job: Record<string, unknown>) => {
    setAt(null);
    void deviceName().then((by) => api.comment({ ...job, by })).catch(onError);
  };
  const q = query.trim().toLowerCase();
  const list = [...state.comments].reverse().filter((c) => (done || !c.done) && (!q || [c.text, c.by, ...c.replies.map((r) => r.text)].some((x) => x.toLowerCase().includes(q))));
  const closed = state.comments.filter((c) => c.done).length;
  const here = state.tabs.find((t) => t.id === state.activeTabId);
  const about = (c: { on: SelectionItem[] }) => (c.on.length > 1 ? `${c.on[0].label} and ${c.on.length - 1} more` : c.on[0]?.label);
  return (
    <section className="ss-history ss-comments" aria-label="Comments">
      <header>
        <span>Comments</span>
        <button type="button" title="Close" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </header>
      <Write hint="Add a comment" action="Add" onSend={(text) => send({ add: { text, tab: here?.key, on: tag ? selection : [] } })} />
      {selection.length ? (
        <label className="tag">
          <input type="checkbox" checked={tag} onChange={(e) => setTag(e.target.checked)} />
          About {about({ on: selection })}
        </label>
      ) : null}
      <input className="ss-input" type="search" placeholder="Search comments" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="rows">
        {list.map((c) => {
          const tab = state.tabs.find((t) => t.key === c.tab);
          return (
            <article
              key={c.id}
              className={c.done ? 'done' : ''}
              onContextMenu={(e) => {
                e.preventDefault();
                onMenu(e.clientX, e.clientY, [
                  { label: 'Reply', onClick: () => setAt({ id: c.id, edit: false }) },
                  { label: 'Edit', onClick: () => setAt({ id: c.id, edit: true }) },
                  { label: c.done ? 'Reopen' : 'Resolve', onClick: () => send({ id: c.id, done: !c.done }) },
                  { separator: true, label: '' },
                  { label: 'Delete', danger: true, onClick: () => window.confirm('Delete this comment and its replies?') && send({ id: c.id, remove: true }) },
                ]);
              }}
            >
              <div className="by">
                <b>{c.by}</b>
                <time>{when(c.t)}</time>
                <button type="button" title={c.done ? 'Reopen' : 'Resolve'} className={c.done ? 'on' : ''} onClick={() => send({ id: c.id, done: !c.done })}>
                  <Icon name="check" size={14} />
                </button>
              </div>
              {tab ? (
                <button type="button" className="about" onClick={() => onShow(c)}>
                  <Icon name={c.on.length ? 'select' : 'part'} size={13} />
                  {tab.name}
                  {c.on.length ? ` · ${about(c)}` : ''}
                </button>
              ) : null}
              {at?.id === c.id && at.edit ? <Write focus hint="" action="Save" start={c.text} onSend={(text) => send({ id: c.id, text })} onCancel={() => setAt(null)} /> : <p>{c.text}</p>}
              {c.replies.map((r) => (
                <div key={r.t} className="reply">
                  <div className="by">
                    <b>{r.by}</b>
                    <time>{when(r.t)}</time>
                  </div>
                  <p>{r.text}</p>
                </div>
              ))}
              {at?.id === c.id && !at.edit ? (
                <Write focus hint="Reply" action="Reply" onSend={(text) => send({ id: c.id, reply: text })} onCancel={() => setAt(null)} />
              ) : (
                <button type="button" className="answer" onClick={() => setAt({ id: c.id, edit: false })}>
                  Reply
                </button>
              )}
            </article>
          );
        })}
        {list.length ? null : <p className="ss-panel-note">{q ? 'Nothing found.' : closed && !done ? 'All comments are resolved.' : 'There are no comments yet.'}</p>}
      </div>
      {closed ? (
        <footer>
          <label className="tag">
            <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
            Show {closed} resolved
          </label>
        </footer>
      ) : null}
    </section>
  );
};
