/** The documents of the host, and the messages it has for every window. */
import { beat } from './beat';
import type { Person } from './session';

export interface Doc {
  id: string;
  name: string;
  created: number;
  edited: number;
  /** Who changed it last. */
  editor: string | null;
  owner: Person | null;
  /** It belongs to who is signed in. */
  mine: boolean;
  /** Who else can edit it. */
  shared: Person[];
  opened: number | null;
  starred: boolean;
  folder: string | null;
  /** When it went to the trash. */
  trashed: number | null;
  units: string | null;
  /** Changes with the picture. */
  picture: number;
  /** Its file on the host, for its owner. */
  place: string | null;
  /** The file is gone; the history still has the document. */
  missing: boolean;
  /** Another host it is open on. */
  at: string | null;
  /** There is no copy on this host yet. */
  away: boolean;
  /** How many windows show it now. */
  windows: number;
}
export interface Folder {
  id: string;
  name: string;
  parent: string | null;
}
export interface Library {
  docs: Doc[];
  folders: Folder[];
}

/** Told when the host no longer knows who is asking. */
export const gate = { out: () => {} };
export async function call<T = { ok: true }>(url: string, body?: unknown, more?: RequestInit): Promise<T> {
  const file = body instanceof Blob;
  const res = await fetch(url, body === undefined ? undefined : { ...more, method: 'POST', body: file ? body : JSON.stringify(body), headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json' } }).catch(() => {
    throw new Error('The host is not answering.');
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) gate.out();
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data as T;
}

export const library = {
  list: () => call<Library>('/api/library'),
  create: (name: string, folder: string | null, units: string) => call<{ id: string }>('/api/library/new', { name, folder, units }),
  /** Makes a document of a file from this computer. */
  bring: (file: File, folder: string | null) => call<{ id: string }>(`/api/library/import?name=${encodeURIComponent(file.name)}${folder ? `&folder=${folder}` : ''}`, file),
  rename: (id: string, name: string) => call('/api/library/rename', { id, name }),
  duplicate: (id: string, name?: string) => call<{ id: string }>('/api/library/duplicate', { id, name }),
  star: (ids: string[], on: boolean) => call('/api/library/star', { ids, on }),
  move: (ids: string[], folders: string[], to: string | null) => call('/api/library/move', { ids, folders, to }),
  /** Gives people access to a document, or takes it back. */
  share: (id: string, users: string[], on: boolean) => call('/api/library/share', { id, users, on }),
  trash: (ids: string[]) => call('/api/library/trash', { ids }),
  restore: (ids: string[]) => call('/api/library/restore', { ids }),
  destroy: (ids: string[]) => call('/api/library/destroy', { ids }),
  addFolder: (name: string, parent: string | null) => call<{ id: string }>('/api/library/newfolder', { name, parent }),
  renameFolder: (id: string, name: string) => call('/api/library/folder', { id, name }),
  dropFolder: (id: string) => call('/api/library/dropfolder', { id }),
};

/** Names of the computer the host runs on, of the one asking, and of another host if the document runs there. */
export const hostDevices = (doc?: string | null) => call<{ host: string; client: string | null; same: boolean; at: string | null }>(`/api/devices${doc ? `?doc=${doc}` : ''}`);

/** Files a document can be made of. */
export const OPENS = '.sc,.solidcraft,.zip,.step,.stp,.stl,.3mf,.obj';

/** Brings the file of a document, or a zip with all of its tabs, to this computer. */
export function downloadDoc(id: string) {
  const a = document.createElement('a');
  a.href = `/api/library/download/${id}`;
  a.download = '';
  a.click();
}

/* ------------------------------------------------------------------ addresses */

/** The document of this window. */
export const docId = () => /^\/d\/([\w-]+)/.exec(window.location.pathname)?.[1] ?? null;
const movers = new Set<() => void>();
/** Goes to another address without loading the page anew. A window that has a document open lets go of it by loading. */
export function go(path: string) {
  if (docId()) return window.location.assign(path);
  window.history.pushState(null, '', path);
  for (const fn of movers) fn();
}
export function onMove(fn: () => void): () => void {
  const back = () => fn();
  movers.add(fn);
  window.addEventListener('popstate', back);
  return () => (movers.delete(fn), window.removeEventListener('popstate', back));
}

/* ------------------------------------------------------------------ messages */

export interface HostMessage {
  type: string;
  text?: string;
}
const listeners = new Set<(m: HostMessage) => void>();
let socket: WebSocket | null = null;
let online = false;

/** After an update the host may no longer understand an old page, so the page loads itself again, once. */
function renew(script: string | null) {
  const own = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  if (!import.meta.env.PROD || !script || !own || own.endsWith(script) || sessionStorage.getItem('solidshape.renewed') === script) return;
  sessionStorage.setItem('solidshape.renewed', script);
  window.location.reload();
}
function connect() {
  const ws = new WebSocket(`${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`);
  socket = ws;
  beat(ws);
  const tell = (m: HostMessage) => {
    for (const fn of listeners) fn(m);
  };
  ws.onopen = () => {
    online = true;
    tell({ type: 'online' });
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data) as HostMessage;
    if (m.type === 'signin') gate.out();
    else if (m.type === 'build') renew(m.text ?? null);
    else tell(m);
  };
  ws.onclose = () => {
    socket = null;
    if (online) tell({ type: 'offline' });
    online = false;
    window.setTimeout(() => socket ?? connect(), 1800);
  };
}
/** `library`, `prefs`, `people`, `online` and `offline`. */
export function onHost(fn: (m: HostMessage) => void): () => void {
  listeners.add(fn);
  if (!socket) connect();
  else if (online) fn({ type: 'online' });
  return () => void listeners.delete(fn);
}
