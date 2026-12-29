import React from 'react';
import { BROWSER } from '../api';
import { names, persons, usePresent, type Present } from '../present';
import { useSession } from '../session';
import type { TabItem } from '../types';
import { Avatar } from './Avatar';
import './account.css';

/** The other people in this document. */
export const useOthers = (): Present[] => {
  const { me } = useSession();
  return usePresent().filter((p) => p.id !== me?.id);
};
/** Everyone at a tab but this window, so another device of the same person too. */
export const useElsewhere = (tab: string | undefined): Present[] => usePresent().filter((p) => p.window !== BROWSER && p.tab === tab);

const doing = (p: Present) => (p.open ? (p.open.kind === 'new' ? `Adding ${p.open.name}` : `Editing ${p.open.name}`) : null);
const SHOWN = 4;

/** Who else has the document open, in the top bar. A click goes to where they are. */
export const Presence: React.FC<{ tabs: TabItem[]; onGo: (key: string) => void }> = ({ tabs, onGo }) => {
  const all = persons(useOthers());
  if (!all.length) return null;
  const place = (p: Present) => (p.tab ? tabs.find((t) => t.key === p.tab)?.name ?? null : 'Viewing an earlier version');
  const about = (p: Present) => [p.display, place(p), doing(p)].filter(Boolean).join('\n');
  return (
    <div className="ss-present" aria-label="People in this document">
      {all.slice(0, SHOWN).map((p) => (
        <button key={p.id} type="button" title={about(p)} aria-label={about(p)} disabled={!p.tab} onClick={() => p.tab && onGo(p.tab)}>
          <Avatar of={p} />
        </button>
      ))}
      {all.length > SHOWN ? (
        <span className="more" title={names(all.slice(SHOWN))}>
          +{all.length - SHOWN}
        </span>
      ) : null}
    </div>
  );
};

const Small: React.FC<{ of: Present[]; title: string }> = ({ of, title }) =>
  of.length ? (
    <span className="ss-present small" title={title}>
      {of.slice(0, 3).map((p) => (
        <Avatar key={p.id} of={p} size={16} />
      ))}
    </span>
  ) : null;

/** Who else is at a tab. */
export const AtTab: React.FC<{ tab: string }> = ({ tab }) => {
  const here = persons(useOthers().filter((p) => p.tab === tab));
  return <Small of={here} title={names(here)} />;
};
/** Who else has a feature open. */
export const OnFeature: React.FC<{ id: number; tab: string }> = ({ id, tab }) => {
  const here = persons(useElsewhere(tab).filter((p) => p.open?.id === id));
  return <Small of={here} title={`${names(here)} ${here.length > 1 ? 'are' : 'is'} editing this`} />;
};
