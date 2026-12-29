import React, { useCallback, useEffect, useState } from 'react';
import { Avatar } from '../account/Avatar';
import { LinkBox } from '../account/LinkBox';
import { when } from '../account/when';
import { Line } from '../components/Line';
import { onHost } from '../library';
import { useSession, users, type Invite, type Role, type User } from '../session';

const ROLES: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

/** Who has an account, and links for new ones. */
export const Users: React.FC<{ onError: (e: unknown) => void }> = ({ onError }) => {
  const { me } = useSession();
  const [list, setList] = useState<{ users: User[]; invites: Invite[] } | null>(null);
  const [role, setRole] = useState<Role>('member');
  const [link, setLink] = useState<{ link: string; note: string } | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const load = useCallback(() => void users.list().then(setList, onError), [onError]);
  useEffect(() => {
    load();
    return onHost((m) => m.type === 'people' && load());
  }, [load]);
  const act = (job: Promise<unknown>) => void job.then(load, onError);
  const owner = me?.role === 'owner';
  return (
    <>
      <Line label="Invite people" note="Each link creates one account and works for 7 days. People also need access to this host through Tailscale.">
        {owner ? (
          <select className="ss-input" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
        ) : null}
        <button type="button" className="ss-secondary-btn" onClick={() => act(users.invite(role).then((l) => setLink({ link: l, note: `Send this link to the person you want to invite. It creates one ${role} account.` })))}>
          Create link
        </button>
      </Line>
      {link ? <LinkBox key={link.link} {...link} /> : null}
      {list?.invites.map((i) => (
        <Line key={i.id} label={`Unused invite (${ROLES[i.role]})`} note={`Created ${when(i.created)}${i.by ? ` by ${i.by}` : ''}. Expires ${new Date(i.until).toLocaleDateString([], { month: 'short', day: 'numeric' })}.`}>
          <button type="button" className="ss-secondary-btn" onClick={() => act(users.dropInvite(i.id).then(() => setLink(null)))}>
            Revoke
          </button>
        </Line>
      ))}
      <h3>Accounts</h3>
      <div className="ss-people">
        {list?.users.map((u) => (
          <div key={u.id} className="person">
            <Avatar of={u} size={32} />
            <div className="who">
              <span>
                {u.display}
                {u.mine ? ' (you)' : ''}
              </span>
              <small>
                {u.name}
                {u.seen ? ` · Last active ${when(u.seen)}` : ''}
              </small>
            </div>
            {u.manage && owner ? (
              <select className="ss-input fit" aria-label={`Role of ${u.display}`} value={u.role} onChange={(e) => act(users.role(u.id, e.target.value as Role))}>
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
            ) : (
              <span className="is">{ROLES[u.role]}</span>
            )}
            {u.manage ? (
              <>
                <button type="button" className="ss-secondary-btn" onClick={() => act(users.reset(u.id).then((l) => setLink({ link: l, note: `Send this link to ${u.display} to choose a new password. It works once, for 7 days.` })))}>
                  Reset password
                </button>
                <button type="button" className="ss-secondary-btn" title={`Signs ${u.display} out and moves their documents to the owner's account.`} onBlur={() => setSure(null)} onClick={() => (sure === u.id ? act(users.remove(u.id)) : setSure(u.id))}>
                  {sure === u.id ? 'Confirm remove' : 'Remove'}
                </button>
              </>
            ) : null}
          </div>
        ))}
      </div>
      <p className="lead">Admins can invite and remove members and change host settings. When an account is removed, its documents move to the owner's account.</p>
    </>
  );
};
