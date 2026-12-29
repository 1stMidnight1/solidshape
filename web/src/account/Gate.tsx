import React, { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { account, useSession, type Linked } from '../session';
import { settings } from '../settings';
import { applyTheme } from '../themes';
import './account.css';

/** Lets people in: whoever is signed in sees the app, everybody else what it takes to get there. */
export const Gate: React.FC<React.PropsWithChildren> = ({ children }) => {
  const s = useSession();
  const [, kind, code] = /^\/(invite|reset)\/([\w-]+)$/.exec(window.location.pathname) ?? [];
  const inside = s.state === 'in' && !kind;
  useEffect(() => void (inside || applyTheme(settings())), [inside]);
  // Without an answer for a moment the page says why it is empty.
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), 2500);
    return () => window.clearTimeout(t);
  }, []);
  if (inside) return <>{children}</>;
  if (s.state === 'unknown') return late ? <Page title="Connecting…" lead="The host isn't answering. Make sure it's turned on." /> : null;
  if (kind) return <UseLink kind={kind} code={code} />;
  if (s.setup === 'here') return <SetUp host={s.host} />;
  if (s.setup) return <Page title="Set up SolidShape" lead={`Open SolidShape on ${s.host} to create the first account.`} />;
  return <SignIn host={s.host} atHost={Boolean(s.atHost)} linked={s.linked ?? null} />;
};

const Page: React.FC<React.PropsWithChildren<{ title: string; lead?: string }>> = ({ title, lead, children }) => {
  useEffect(() => void (document.title = `${title} - SolidShape`), [title]);
  return (
    <main className="ss-enter">
      <div className="box">
        <div className="brand">
          <Icon name="brand" size={30} />
          <span>solidshape</span>
        </div>
        <h1>{title}</h1>
        {lead ? <p>{lead}</p> : null}
        {children}
      </div>
    </main>
  );
};

interface Field {
  id: string;
  label: string;
  type?: string;
  complete?: string;
  max?: number;
  optional?: boolean;
}
const NEW: Field[] = [
  { id: 'password', label: 'Password', type: 'password', complete: 'new-password' },
  { id: 'again', label: 'Confirm password', type: 'password', complete: 'new-password' },
];
const WHO: Field[] = [
  { id: 'display', label: 'Name', complete: 'name', max: 60 },
  { id: 'name', label: 'Username', complete: 'username', max: 32 },
];

/** The fields of one page and its button; what goes wrong is told above the button. */
export const Form: React.FC<React.PropsWithChildren<{ fields: Field[]; action: string; onDone: (values: Record<string, string>) => Promise<unknown> }>> = ({ fields, action, onDone, children }) => {
  const [v, setV] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (v.again !== undefined && v.again !== v.password) return setError('The passwords don’t match.');
    setBusy(true);
    setError('');
    try {
      await onDone(v);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => void send(e)}>
      {fields.map((f, i) => (
        <label key={f.id}>
          {f.label}
          <input
            className="ss-input"
            name={f.id}
            type={f.type ?? 'text'}
            autoComplete={f.complete}
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={i === 0}
            required
            minLength={f.complete === 'new-password' ? 8 : undefined}
            maxLength={f.max ?? 200}
            value={v[f.id] ?? ''}
            onChange={(e) => setV({ ...v, [f.id]: e.target.value })}
          />
        </label>
      ))}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="ss-primary-btn" disabled={busy}>
        {action}
      </button>
      {children}
    </form>
  );
};

const SignIn: React.FC<{ host?: string; atHost: boolean; linked: Linked | null }> = ({ host, atHost, linked }) => {
  const [forgot, setForgot] = useState(false);
  if (forgot && atHost)
    return (
      <Page title="Reset the owner's password" lead="All other devices of the owner will be signed out.">
        <Form key="forgot" fields={NEW} action="Reset password" onDone={(v) => account.forgot(v.password)}>
          <button type="button" className="link" onClick={() => setForgot(false)}>
            Back to sign in
          </button>
        </Form>
      </Page>
    );
  return (
    <Page title="Sign in" lead={!linked ? host : linked.online ? `Use your account on ${linked.name}.` : `${linked.name} is offline. You can sign in when it’s back.`}>
      <Form
        key="signin"
        fields={[
          { id: 'name', label: 'Username', complete: 'username', max: 60 },
          { id: 'password', label: 'Password', type: 'password', complete: 'current-password' },
        ]}
        action="Sign in"
        onDone={(v) => account.signIn(v.name, v.password)}
      >
        {forgot && linked ? (
          <p>Passwords are managed on {linked.name}.</p>
        ) : forgot ? (
          <p>Ask an admin of this host for a password reset link. The owner's password can be reset on {host}.</p>
        ) : (
          <button type="button" className="link" onClick={() => setForgot(true)}>
            Forgot password?
          </button>
        )}
      </Form>
    </Page>
  );
};

const JOIN: Field[] = [
  { id: 'address', label: 'Address' },
  { id: 'name', label: 'Username', complete: 'username', max: 60 },
  { id: 'password', label: 'Password', type: 'password', complete: 'current-password' },
];
/** Signs in to an account on another host, for this one to work for. */
export const Join: React.FC<React.PropsWithChildren<{ onDone: (values: Record<string, string>) => Promise<unknown> }>> = ({ onDone, children }) => (
  <Form key="join" fields={JOIN} action="Connect" onDone={onDone}>
    {children}
  </Form>
);

const SetUp: React.FC<{ host?: string }> = ({ host }) => {
  const [join, setJoin] = useState(false);
  const other = (text: string, to: boolean) => (
    <button type="button" className="link" onClick={() => setJoin(to)}>
      {text}
    </button>
  );
  return join ? (
    <Page title="Connect to an existing host" lead={`Enter the address of the other host and sign in with your account there. ${host} will keep synced copies of your documents.`}>
      <Join onDone={account.join}>{other('Create a new account instead', false)}</Join>
    </Page>
  ) : (
    <Page title="Set up SolidShape" lead={`Create the owner account for ${host}. Existing documents will belong to this account.`}>
      <Form key="setup" fields={[...WHO, ...NEW]} action="Create account" onDone={(v) => account.setUp({ name: v.name, display: v.display, password: v.password })}>
        {other('Connect to an existing host', true)}
      </Form>
    </Page>
  );
};

const UseLink: React.FC<{ kind: string; code: string }> = ({ kind, code }) => {
  const [link, setLink] = useState<{ name?: string; by: string | null } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => void account.link(code).then(setLink, (e) => setError(e.message)), [code]);
  if (error)
    return (
      <Page title="Link expired" lead={error}>
        <a href="/">Go to SolidShape</a>
      </Page>
    );
  if (!link) return null;
  return kind === 'reset' ? (
    <Page title="Reset password" lead={`Choose a new password for ${link.name}.`}>
      <Form fields={NEW} action="Reset password" onDone={(v) => account.useLink(code, { password: v.password })} />
    </Page>
  ) : (
    <Page title="Create your account" lead={link.by ? `${link.by} invited you to SolidShape.` : undefined}>
      <Form fields={[...WHO, ...NEW]} action="Create account" onDone={(v) => account.useLink(code, { name: v.name, display: v.display, password: v.password })} />
    </Page>
  );
};
