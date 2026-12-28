import type { HistoryList, AppState, BodySnapshot, FeatureUi, PreviewRequest, PreviewResponse } from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status });
  return data as T;
}

export interface ExportJob {
  format: 'step' | 'iges' | '3dm' | 'glb' | 'usd' | 'obj' | '3mf' | 'stl';
  name: string;
  /** Empty for all of them. */
  bodies: string[];
  yUp: boolean;
  ascii: boolean;
  unit: string;
  quality: 'coarse' | 'medium' | 'fine' | 'custom';
  /** Millimetres a mesh may be off, for custom quality. */
  chord: number;
  separate: boolean;
  /** Where on the host the file stays; without it the file waits for one download. */
  folder?: string;
}

async function replacing<T>(send: (overwrite: boolean) => Promise<T>): Promise<T | null> {
  try {
    return await send(false);
  } catch (e) {
    if ((e as { status?: number }).status !== 409) throw e;
    return window.confirm(`${(e as Error).message} Replace it?`) ? send(true) : null;
  }
}

export const api = {
  getState: () => requestJson<AppState>('/api/state'),
  execute: <R = Record<string, any>>(command: string, params: Record<string, unknown> = {}, ui?: FeatureUi, gesture?: string) =>
    requestJson<{ result: R; state: AppState }>('/api/execute', {
      method: 'POST',
      body: JSON.stringify({ command, params, ui, gesture }),
    }),
  inspectFeature: (feature: number | string) =>
    requestJson<{
      info: Record<string, any>;
      position: number | null;
      featurePos: number | null;
      ui: FeatureUi | null;
      /** What it was built from, in short. */
      sig: string | null;
      baseBodies: BodySnapshot[];
    }>('/api/feature/inspect', {
      method: 'POST',
      body: JSON.stringify({ feature }),
    }),
  commitFeature: (payload: {
    command: string;
    params: Record<string, unknown>;
    name: string;
    ui: FeatureUi;
    consumes: number[];
    before?: PreviewRequest['before'];
    or?: PreviewRequest['or'];
    steps?: PreviewRequest['steps'];
    setup?: PreviewRequest['setup'];
    editing: number | null;
    sig?: string;
    /** Changes with the same mark are undone together. */
    gesture?: string;
  }) =>
    requestJson<{ result: Record<string, any>; state: AppState }>('/api/feature/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewFeature: (payload: PreviewRequest, signal?: AbortSignal) =>
    requestJson<PreviewResponse>('/api/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  /** The part with the sketch that is open finished and every later feature applied. */
  finalBodies: () => requestJson<{ bodies: BodySnapshot[] }>('/api/final', { method: 'POST', body: '{}' }),
  manageParameter: (payload: {
    action: 'add' | 'change' | 'delete';
    name: string;
    expression?: string;
    new_name?: string;
    comment?: string;
  }) =>
    requestJson<{ result: unknown; state: AppState }>('/api/parameters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createTab: (type: 'part-studio' | 'assembly' | 'variable-studio' = 'part-studio', name?: string) =>
    requestJson<{ state: AppState }>('/api/tabs/create', {
      method: 'POST',
      body: JSON.stringify({ type, name }),
    }),
  switchTab: (id: string) =>
    requestJson<{ state: AppState }>('/api/tabs/switch', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  renameTab: (id: string, name: string) =>
    requestJson<{ state: AppState }>('/api/tabs/rename', {
      method: 'POST',
      body: JSON.stringify({ id, name }),
    }),
  duplicateTab: (id: string) => requestJson<{ state: AppState }>('/api/tabs/duplicate', { method: 'POST', body: JSON.stringify({ id }) }),
  /** A STEP or mesh file, already sent with `upload`, as a new Part Studio. */
  importTab: (path: string, name: string, file: string) => requestJson<{ state: AppState }>('/api/tabs/import', { method: 'POST', body: JSON.stringify({ path, name, file }) }),
  closeTab: (id: string) =>
    requestJson<{ state: AppState }>('/api/tabs/close', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  updateMeta: (payload: Record<string, unknown>) =>
    requestJson<{ state: AppState }>('/api/meta', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  history: () => requestJson<HistoryList>('/api/history'),
  /** Names a state of the document, or with id null what it is like now. */
  nameVersion: (id: number | null, name: string, description: string) => requestJson<{ id: number }>('/api/history/version', { method: 'POST', body: JSON.stringify({ id, name, description }) }),
  /** Shows an older state; null goes back to the current one. */
  showHistory: (id: number | null) => requestJson<{ state: AppState }>('/api/history/show', { method: 'POST', body: JSON.stringify({ id }) }),
  restoreHistory: (id: number) => requestJson<{ state: AppState }>('/api/history/restore', { method: 'POST', body: JSON.stringify({ id }) }),
  /** Opens a document that was left with work that is in no file. */
  recover: (doc: string) => requestJson<{ state: AppState }>('/api/history/recover', { method: 'POST', body: JSON.stringify({ doc }) }),
  /** Drops such a document for good. */
  forget: (doc: string) => requestJson<Pick<HistoryList, 'loose'>>('/api/history/forget', { method: 'POST', body: JSON.stringify({ doc }) }),
  /** What holds for every window and computer: saving by itself, and the keys that were changed. */
  /** Names of the computer the server runs on and of the one asking. */
  devices: () => requestJson<{ host: string; client: string | null; same: boolean }>('/api/devices'),
  prefs: () => requestJson<Prefs>('/api/prefs'),
  setPrefs: (prefs: Partial<Prefs>) => requestJson<Prefs>('/api/prefs', { method: 'POST', body: JSON.stringify(prefs) }),
  newFile: (name = 'Untitled document', units = 'mm') =>
    requestJson<{ state: AppState }>('/api/file/new', {
      method: 'POST',
      body: JSON.stringify({ name, units }),
    }),
  listProjects: (dir?: string) =>
    requestJson<{
      dir: string;
      defaultDir: string;
      exists: boolean;
      files: Array<{ name: string; path: string; size: number; modifiedAt: string; ext: string }>;
    }>(`/api/projects${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),
  openFile: (filePath: string) =>
    requestJson<{ state: AppState }>('/api/file/open', {
      method: 'POST',
      body: JSON.stringify({ path: filePath }),
    }),
  /** Asks before it writes over another file; null when the answer was no. */
  saveFile: (filePath?: string) =>
    replacing((overwrite) =>
      requestJson<{ path: string; state: AppState }>('/api/file/save', {
        method: 'POST',
        body: JSON.stringify({ path: filePath, overwrite }),
      })
    ),
  exportFile: (job: ExportJob) => replacing((overwrite) => requestJson<{ path: string; name: string }>('/api/file/export', { method: 'POST', body: JSON.stringify({ ...job, overwrite }) })),
  /** Sends a file chosen in the browser to where the model is computed. */
  upload: (file: File) => requestJson<{ path: string }>(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }).then((r) => r.path),
  /** Font families installed where the model is computed. */
  fonts: () => requestJson<{ fonts: string[] }>('/api/fonts').then((r) => r.fonts),
  /** A question about the model that changes nothing. */
  ask: <T,>(command: string, params: Record<string, unknown> = {}) =>
    requestJson<{ result: T }>('/api/ask', { method: 'POST', body: JSON.stringify({ command, params }) }).then((r) => r.result),
  /** Milliseconds each feature takes to build. */
  times: () => requestJson<{ times: Record<string, number> }>('/api/times', { method: 'POST', body: '{}' }),
  searchCommands: (q: string) =>
    requestJson<{ commands: unknown }>(`/api/commands?q=${encodeURIComponent(q)}`),
};

interface Prefs {
  autoSave: boolean;
  keys: Record<string, string[]>;
}
/** Short messages from the server besides the state: `saved`, `history`, `notice`, `prefs`. */
interface ServerMessage {
  type: string;
  text?: string;
}
const listeners = new Set<(m: ServerMessage) => void>();
export function onServer(fn: (m: ServerMessage) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function connectWebSocket(
  onState: (state: AppState) => void,
  onStatus: (connected: boolean) => void
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: number | undefined;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.onopen = () => onStatus(true);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'state' && msg.state) onState(msg.state);
        else for (const fn of listeners) fn(msg);
      } catch {
        // ignore malformed frame
      }
    };
    ws.onclose = () => {
      onStatus(false);
      if (!closed) timer = window.setTimeout(connect, 1800);
    };
    ws.onerror = () => onStatus(false);
  };

  connect();
  return () => {
    closed = true;
    if (timer) window.clearTimeout(timer);
    ws?.close();
  };
}

/** Height over width of a picture file. */
export const shapeOfImage = (file: File) =>
  new Promise<number>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img.naturalHeight / (img.naturalWidth || 1) || 1);
    img.onerror = () => reject(new Error('This file is not a picture.'));
    img.src = url;
  });

/** Saves text as a file on the computer the browser runs on. */
export function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Lets the user choose a file. */
export const chooseFiles = (accept: string) =>
  new Promise<File | null>((resolve) => {
    document.querySelector('.ss-file')?.remove();
    const input = document.createElement('input');
    input.type = 'file';
    input.className = 'ss-file';
    input.accept = accept;
    input.style.display = 'none';
    const done = (f: File | null) => {
      input.remove();
      resolve(f);
    };
    input.onchange = () => done(input.files?.[0] ?? null);
    input.oncancel = () => done(null);
    document.body.append(input);
    input.click();
  });
