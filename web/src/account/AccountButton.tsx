import React from 'react';
import { account, useSession } from '../session';
import type { MenuEntry } from '../types';
import { Avatar } from './Avatar';
import './account.css';

interface AccountButtonProps {
  onMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onAccount: () => void;
  onSettings: () => void;
  onError: (e: unknown) => void;
}
/** Who is signed in, at the end of the top bar. */
export const AccountButton: React.FC<AccountButtonProps> = ({ onMenu, onAccount, onSettings, onError }) => {
  const { me } = useSession();
  if (!me) return null;
  return (
    <button
      type="button"
      className="ss-account-btn"
      title={`${me.display} (${me.name})`}
      aria-label="Account"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(r.right, r.bottom + 4, [
          { label: 'Account…', onClick: onAccount },
          { label: 'Settings…', onClick: onSettings },
          { separator: true, label: '' },
          { label: 'Sign out', onClick: () => void account.signOut().catch(onError) },
        ]);
      }}
    >
      <Avatar of={me} />
    </button>
  );
};
