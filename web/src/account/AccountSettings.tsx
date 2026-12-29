import React, { useCallback, useEffect, useState } from 'react';
import { chooseFiles } from '../api';
import { Line } from '../components/Line';
import { account, useSession, type SignIn } from '../session';
import { Avatar } from './Avatar';
import { ConnectedApps } from './ConnectedApps';
import { when } from './when';

/** The middle of a picture, small enough for its place. */
async function square(file: File): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => {
    throw new Error('This file is not a picture.');
  });
  const side = Math.min(img.width, img.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: 192, height: 192 });
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 192, 192);
  const made = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.88));
  // Safari writes no WebP.
  if (made?.type !== 'image/webp') throw new Error('This browser can’t convert the picture. Try another browser.');
  return made;
}

/** One's own account: what others see, the password, and the devices that are signed in. */
export const AccountSettings: React.FC<{ onError: (e: unknown) => void; onNotice: (text: string) => void }> = ({ onError, onNotice }) => {
  const { me } = useSession();
  const [name, setName] = useState(me?.name ?? '');
  const [display, setDisplay] = useState(me?.display ?? '');
  const [pass, setPass] = useState<{ old: string; next: string; again: string } | null>(null);
  const [all, setAll] = useState<SignIn[] | null>(null);
  const devices = (all ?? []).filter((d) => !d.app);
  const load = useCallback(() => void account.devices().then(setAll, onError), [onError]);
  useEffect(load, [load]);
  if (!me) return null;
  const done = (job: Promise<unknown>, text?: string, then?: () => void) => void job.then(() => (text && onNotice(text), then?.()), onError);
  const keep = (what: { name?: string; display?: string }) => {
    const [k, v] = Object.entries(what)[0];
    if (!v.trim()) return k === 'name' ? setName(me.name) : setDisplay(me.display);
    if (v.trim() !== me[k as 'name' | 'display'])
      account.profile(what).then(
        () => onNotice('Saved.'),
        (e) => (onError(e), setName(me.name), setDisplay(me.display))
      );
  };
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur();
  const choose = async () => {
    const file = await chooseFiles('image/*');
    if (file) done(square(file).then(account.picture));
  };
  const off = !pass || !pass.old || pass.next.length < 8 || pass.next !== pass.again;
  const change = (e: React.FormEvent) => {
    e.preventDefault();
    if (!off) done(account.password(pass.old, pass.next), 'Password changed. Other devices and apps have been signed out.', () => (setPass(null), load()));
  };
  return (
    <>
      <Line label="Picture" note="Shown to people you share documents with.">
        <Avatar of={me} size={44} />
        <button type="button" className="ss-secondary-btn" onClick={() => void choose()}>
          Change…
        </button>
        {me.picture ? (
          <button type="button" className="ss-secondary-btn" onClick={() => done(account.picture(null))}>
            Remove
          </button>
        ) : null}
      </Line>
      <Line label="Name">
        <input type="text" className="ss-input" aria-label="Name" maxLength={60} value={display} onChange={(e) => setDisplay(e.target.value)} onBlur={() => keep({ display })} onKeyDown={enter} />
      </Line>
      <Line label="Username" note="Used to sign in.">
        <input type="text" className="ss-input" aria-label="Username" maxLength={32} spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => keep({ name })} onKeyDown={enter} />
      </Line>
      <Line label="Password" note="Changing it signs out your other devices and apps.">
        <button type="button" className="ss-secondary-btn" onClick={() => setPass(pass ? null : { old: '', next: '', again: '' })}>
          {pass ? 'Cancel' : 'Change password…'}
        </button>
      </Line>
      {pass ? (
        <form className="ss-password" onSubmit={change}>
          <input type="text" autoComplete="username" readOnly hidden value={me.name} />
          {(
            [
              ['old', 'Current password', 'current-password'],
              ['next', 'New password', 'new-password'],
              ['again', 'Confirm new password', 'new-password'],
            ] as const
          ).map(([k, label, complete], i) => (
            <label key={k}>
              {label}
              <input type="password" className="ss-input" autoComplete={complete} autoFocus={i === 0} maxLength={200} value={pass[k]} onChange={(e) => setPass({ ...pass, [k]: e.target.value })} />
            </label>
          ))}
          <div>
            <small>{pass.next && pass.next.length < 8 ? 'Use at least 8 characters.' : pass.again && pass.next !== pass.again ? 'The passwords don’t match.' : ''}</small>
            <button type="submit" className="ss-primary-btn" disabled={off}>
              Change password
            </button>
          </div>
        </form>
      ) : null}
      <h3>Signed-in devices</h3>
      {devices.map((d) => (
        <Line key={d.id} label={d.device} note={d.current ? 'This device' : `Last active: ${when(d.seen)}`}>
          <button type="button" className="ss-secondary-btn" onClick={() => done(d.current ? account.signOut() : account.signOutDevice(d.id), undefined, load)}>
            Sign out
          </button>
        </Line>
      ))}
      {devices.length > 2 ? (
        <Line label="All other devices">
          <button type="button" className="ss-secondary-btn" onClick={() => done(account.signOutDevice(null), 'Other devices have been signed out.', load)}>
            Sign out all
          </button>
        </Line>
      ) : null}
      <ConnectedApps apps={(all ?? []).filter((d) => d.app)} onChange={load} onError={onError} />
    </>
  );
};
