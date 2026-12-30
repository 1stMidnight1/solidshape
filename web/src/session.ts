/** Who is signed in, and what their account carries from device to device. */
import { useSyncExternalStore } from 'react';
import { call, gate, onHost } from './library';
import { ownKeys, setOwnKeys, type OwnKeys } from './ownkeys';
import { carried, forgetCarried, onCarried, settings, setSettings, takeCarried, type Settings } from './settings';

export interface Person {
  id: string;
  name: string;
  display: string;
  /** Changes with the picture; null without one. */
  picture: number | null;
}
export type Role = 'owner' | 'admin' | 'member';
export interface Me extends Person {
  role: Role;
}
interface Answer {
  me: Me | null;
  host: string;
  /** Where exports to the host go. */
  home?: string;
  /** How other devices reach this host. */
  address?: string | null;
  settings?: Partial<Settings> | null;
  keys?: OwnKeys;
  /** The host has no accounts yet, and they can be made on this device or not. */
  setup?: 'here' | 'elsewhere';
  atHost?: boolean;
  /** The host with the accounts, if this is another one of somebody's. */
  linked?: Linked | null;
}
export interface Linked {
  name: string;
  url: string;
  online: boolean;
  /** Why it cannot connect, if that does not mend itself. */
  error: string | null;
  /** Documents with changes that are not there yet. */
  waiting: number;
  last: number | null;
  busy: boolean;
}
export interface Session extends Partial<Omit<Answer, 'me'>> {
  /** `unknown` until the host answered; somebody who was signed in here need not wait for that. */
  state: 'unknown' | 'in' | 'out';
  me: Me | null;
}

const STORE = 'solidshape.me';
const read = (): Me | null => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || 'null');
  } catch {
    return null;
  }
};
const known = read();
let now: Session = known ? { state: 'in', me: known } : { state: 'unknown', me: null };
const watchers = new Set<() => void>();
function set(next: Session) {
  now = next;
  try {
    if (now.me) localStorage.setItem(STORE, JSON.stringify(now.me));
  } catch {
    // Private windows keep nothing.
  }
  for (const w of watchers) w();
}
export const session = () => now;
export const useSession = (): Session =>
  useSyncExternalStore((w) => {
    watchers.add(w);
    return () => watchers.delete(w);
  }, session);

/* ---------------------------------------------------------------- settings of the account */

let pushing = 0;
let timer = 0;
/** Sends what changed here, once nothing changes any more. */
function push() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => send(), 500);
}
function send(leaving = false) {
  timer = 0;
  if (!now.me) return;
  pushing++;
  void call('/api/prefs', { settings: carried() }, { keepalive: leaving })
    .catch(() => {})
    .finally(() => pushing--);
}
onCarried(push);
window.addEventListener('pagehide', () => {
  if (!timer) return;
  window.clearTimeout(timer);
  send(true);
});

const named = <T extends { name: string }>(theirs: T[] = [], mine: T[]) => [...theirs, ...mine.filter((m) => !theirs.some((t) => t.name === m.name))];
function take(a: Answer) {
  const before = read();
  if (!a.me) {
    if (before) forget();
    return set({ ...a, state: 'out' });
  }
  if (a.keys) setOwnKeys(a.keys);
  // Somebody else used this browser.
  if (before && before.id !== a.me.id) forgetCarried();
  if (!a.settings) push();
  else if (!timer && !pushing) {
    const { saved, layouts } = settings();
    takeCarried(a.settings);
    // Themes and toolbars made on this device before there were accounts come along.
    if (!before && (saved.length || layouts.length)) setSettings({ saved: named(settings().saved, saved), layouts: named(settings().layouts, layouts) });
  }
  set({ ...a, state: 'in', me: a.me });
}
/** Asks the host again who is signed in; keeps trying while it does not answer. */
export async function refresh(): Promise<void> {
  try {
    take(await call<Answer>('/api/me'));
  } catch {
    window.setTimeout(() => void refresh(), 2000);
  }
}
function forget() {
  localStorage.removeItem(STORE);
  forgetCarried();
  if (Object.keys(ownKeys()).length) setOwnKeys({});
}
gate.out = () => now.state === 'in' && void refresh();
export function startSession() {
  void refresh();
  let late = 0;
  onHost((m) => {
    if (m.type === 'prefs' || m.type === 'people' || m.type === 'hosts') void refresh();
    // What waits to be synced changes with the documents.
    else if (m.type === 'library' && now.linked && !late) late = window.setTimeout(() => ((late = 0), void refresh()), 1500);
  });
}

/* ---------------------------------------------------------------- what can be asked */

/** Everything begins anew for whoever comes in. */
const enter = async (how: string, body: object, to = window.location.pathname + window.location.search) => {
  await call(`/api/account/${how}`, body);
  window.location.assign(to);
};
export const account = {
  signIn: (name: string, password: string) => enter('signin', { name, password }),
  setUp: (who: { name: string; display: string; password: string }) => enter('setup', who, '/'),
  join: (who: Record<string, string>) => enter('join', who, '/'),
  forgot: (password: string) => enter('forgot', { password }),
  link: (code: string) => call<{ kind: 'invite' | 'reset'; name?: string; by: string | null }>(`/api/account/link/${code}`),
  useLink: (code: string, who: { name?: string; display?: string; password: string }) => enter('link', { code, ...who }, '/'),
  async signOut() {
    await call('/api/account/signout', {});
    forget();
    window.location.assign('/');
  },
  profile: (what: { name?: string; display?: string }) => call('/api/account/profile', what).then(refresh),
  picture: (file: Blob | null) => (file ? call('/api/account/picture', file) : call('/api/account/nopicture', {})).then(refresh),
  password: (old: string, password: string) => call('/api/account/password', { old, password }),
  devices: () => call<{ devices: SignIn[] }>('/api/account/devices', {}).then((r) => r.devices),
  /** One of them, or with null all but this one. */
  signOutDevice: (id: string | null) => call('/api/account/signoutdevice', { id }),
  /** Lets an app work in one's documents; the token is not told again. */
  connect: (name: string) => call<{ token: string }>('/api/account/connect', { name }).then((r) => r.token),
};
export interface SignIn {
  id: string;
  device: string;
  /** An app that was connected, not a browser. */
  app: boolean;
  seen: number;
  created: number;
  current: boolean;
}

export interface User extends Person {
  role: Role;
  created: number;
  seen: number | null;
  mine: boolean;
  /** Whether the one asking may change it. */
  manage: boolean;
}
export interface Invite {
  id: string;
  role: Role;
  by: string | null;
  created: number;
  until: number;
}
/** The address of this host for people on other devices. */
const linkTo = (path: string, address?: string | null) => `${/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) && address ? address : window.location.origin}${path}`;
export const documentLink = (id: string) => linkTo(`/d/${id}`, now.address);
export const users = {
  list: () => call<{ users: User[]; invites: Invite[] }>('/api/users'),
  invite: (role: Role) => call<{ code: string; address: string | null }>('/api/users/invite', { role }).then((r) => linkTo(`/invite/${r.code}`, r.address)),
  dropInvite: (id: string) => call('/api/users/dropinvite', { id }),
  role: (id: string, role: Role) => call('/api/users/role', { id, role }),
  reset: (id: string) => call<{ code: string; address: string | null }>('/api/users/reset', { id }).then((r) => linkTo(`/reset/${r.code}`, r.address)),
  remove: (id: string) => call('/api/users/remove', { id }),
};
export const people = () => call<{ people: Person[] }>('/api/people').then((r) => r.people);
