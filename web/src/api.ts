import type { AppState, BodySnapshot, FeatureUi, PreviewRequest, PreviewResponse } from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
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
  /** Asks before an action that would drop unsaved work. */
  mayDiscard: (dirty: boolean) => !dirty || window.confirm('This document has changes that are not saved. Continue without saving?'),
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
  saveFile: (filePath?: string) =>
    requestJson<{ path: string; state: AppState }>('/api/file/save', {
      method: 'POST',
      body: JSON.stringify({ path: filePath }),
    }),
  exportFile: (format: 'step' | 'stl' | '3mf' | 'obj', filePath?: string, quality?: string) =>
    requestJson<{ ok: boolean; path: string; format: string }>('/api/file/export', {
      method: 'POST',
      body: JSON.stringify({ format, path: filePath, quality }),
    }),
  /** Sends a file chosen in the browser to where the model is computed. */
  upload: (file: File) => requestJson<{ path: string }>(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }).then((r) => r.path),
  /** Font families installed where the model is computed. */
  fonts: () => requestJson<{ fonts: string[] }>('/api/fonts').then((r) => r.fonts),
  measure: (params: Record<string, unknown> = {}) =>
    requestJson<{ result: unknown }>('/api/measure', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  searchCommands: (q: string) =>
    requestJson<{ commands: unknown }>(`/api/commands?q=${encodeURIComponent(q)}`),
};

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
