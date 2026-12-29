import { readMesh } from './mesh';
import type { HistoryList, AppState, BodySnapshot, FeatureUi, PreviewRequest, PreviewResponse, TabItem, Vec2 } from './types';

/** Names this window to the server, which then sends only what the window does not have yet. */
const BROWSER = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Large things the server sends once and then calls by number: parts and sketches. Those not named for a while go, except what the last state is made of. */
const shapes = new Map<number, { data: any; tick: number }>();
let held = new Set<number>();
const KEEP = 30;
let tick = 0;

/** What stands in an answer in place of a part's shape. */
type Packed = { shape?: number; detail?: unknown };

/** Fields of a state that the server sends only when they change. */
const PARTS = ['timeline', 'planes', 'params', 'folders', 'props', 'images', 'composites', 'configs', 'assembly', 'drawing'];

/** An answer is JSON, or a frame: the length of its JSON, the JSON, and the bytes of the parts it tells of. */
function open(data: string | ArrayBuffer): any {
  if (typeof data === 'string') return JSON.parse(data);
  const n = new DataView(data).getUint32(0, true);
  const msg = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n)));
  for (const s of Object.values(msg.shapes || {}) as any[]) if (s?.mesh) s.mesh = readMesh(new Uint8Array(data, 4 + n + s.mesh[0], s.mesh[1]));
  return msg;
}
const read = async (res: Response) => open(res.headers.get('Content-Type') === 'application/x-solidshape' ? await res.arrayBuffer() : await res.text());

/** Puts the large things back into an answer of the server. */
async function unpack(msg: any): Promise<any> {
  if (!msg?.shapes) return msg;
  tick++;
  for (const [id, data] of Object.entries(msg.shapes)) shapes.set(Number(id), { data, tick });
  delete msg.shapes;
  // A state comes by itself or along with an answer.
  const state = msg.state ?? (msg.timeline && msg.doc ? msg : null);
  const lists = [msg.bodies, msg.ghostBodies, msg.baseBodies, msg.state?.bodies].filter(Array.isArray) as Packed[][];
  const ids = [...lists.flat().map((b) => b.shape), ...(state?.sketches || []).map((s: Packed) => s.detail), ...(state ? PARTS.map((k) => state[k]) : [])].filter((x): x is number => typeof x === 'number');
  if (state) held = new Set(ids);
  const missing = ids.filter((id) => !shapes.has(id));
  if (missing.length) {
    const more = await fetch('/api/shapes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: missing }) }).then(read);
    for (const [id, data] of Object.entries(more.shapes || {})) shapes.set(Number(id), { data, tick });
  }
  const take = (id: number) => {
    const s = shapes.get(id);
    if (!s) throw new Error('A part did not arrive. Reload the page.');
    s.tick = tick;
    return s.data;
  };
  if (state) for (const k of PARTS) if (typeof state[k] === 'number') state[k] = take(state[k]);
  for (const list of lists) for (const [i, { shape, ...rest }] of list.entries()) if (typeof shape === 'number') list[i] = { ...rest, ...take(shape) };
  for (const s of state?.sketches || []) s.detail = s.detail === 'open' ? state.activeSketchDetail : typeof s.detail === 'number' ? take(s.detail) : s.detail;
  for (const [id, s] of shapes) if (s.tick < tick - KEEP && !held.has(id)) shapes.delete(id);
  return msg;
}

/** Shows a state the server sent, set with the connection. */
let deliver: ((state: AppState) => void) | null = null;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Browser': BROWSER,
      ...(init?.headers || {}),
    },
  });
  const answer = await read(res).catch(() => null);
  // Half an answer must not take the place of the model on the screen.
  if (!answer && res.ok) throw new Error('The answer of the server was cut off.');
  const data = await unpack(answer ?? {});
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status });
  // Other windows hear of a change by themselves; the one that made it gets it here.
  if (data.state && init?.method === 'POST') deliver?.(data.state);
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
  /** The parts of the last preview with their exact faces and edges. Accepting it is quick after this. */
  finePreview: () => requestJson<{ bodies?: BodySnapshot[]; stale?: boolean }>('/api/preview/fine', { method: 'POST', body: '{}' }),
  /** The part with the sketch that is open finished and every later feature applied. */
  finalBodies: () => requestJson<{ bodies: BodySnapshot[] }>('/api/final', { method: 'POST', body: '{}' }),
  manageParameter: (payload: {
    action: 'add' | 'change' | 'delete' | 'insert' | 'detach';
    name?: string;
    /** Key of a Variable Studio, to insert or detach it. */
    studio?: string;
    expression?: string;
    new_name?: string;
    comment?: string;
  }) =>
    requestJson<{ result: unknown; state: AppState }>('/api/parameters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createTab: (type: TabItem['type'] = 'part-studio', name?: string) =>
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
  /** Puts a tab of the document, or another instance like `occurrence`, into the open assembly. */
  insertInstance: (what: { studio: string; parts?: string[]; configuration?: number } | { occurrence: number }) =>
    requestJson<{ result: Record<string, any>; state: AppState }>('/api/assembly/insert', { method: 'POST', body: JSON.stringify(what) }),
  /** A new tab with a drawing of another one. */
  createDrawing: (what: { source: string; parts?: string[]; configuration?: number; template: string; projection: string; views: boolean; dimensions: boolean }) => requestJson<{ state: AppState }>('/api/drawing/create', { method: 'POST', body: JSON.stringify(what) }),
  /** Turns to a sheet. */
  /** Shows the dimensions of the model in all views of a sheet, or in one. */
  drawingModel: (what: { sheet: string; view?: string }) => requestJson<{ result: { added: string[]; left: Array<{ feature: string; what: string }> }; state: AppState }>('/api/drawing/model', { method: 'POST', body: JSON.stringify(what) }),
  /** Finds out which parts a studio has that was not open yet. */
  tabParts: (key: string) => requestJson<{ state: AppState }>('/api/tabs/parts', { method: 'POST', body: JSON.stringify({ key }) }),
  drawingSheet: (sheet: string) => requestJson<{ state: AppState }>('/api/drawing/sheet', { method: 'POST', body: JSON.stringify({ sheet }) }),
  /** The dimension that clicks on lines and corners mean, and what it looks like with its text at `at`. */
  drawingMeasure: (what: { sheet: string; picks: unknown[]; at: Vec2 | null; band: number }) =>
    requestJson<{ params: Record<string, unknown>; text: string; layout: DimensionLayout | null }>('/api/drawing/measure', { method: 'POST', body: JSON.stringify(what) }),
  /** The edge or outline that is drawn at a point. */
  drawingLine: (what: { sheet: string; at: Vec2; band: number }) => requestJson<{ line: { view: string; edge?: Record<string, unknown>; face?: Record<string, unknown> } | null }>('/api/drawing/line', { method: 'POST', body: JSON.stringify(what) }),
  /** The same for a tolerance or a datum. */
  drawingHold: (what: { sheet: string; at: Vec2; band: number }) => requestJson<{ line: { view: string; controls: Record<string, unknown>; round: boolean } | null }>('/api/drawing/line', { method: 'POST', body: JSON.stringify({ ...what, hold: true }) }),
  exportDrawing: (what: { name: string; format: string; sheet?: string; dpi: number }) => requestJson<{ path: string; name: string }>('/api/drawing/export', { method: 'POST', body: JSON.stringify(what) }),
  updateMeta: (payload: Record<string, unknown>) =>
    requestJson<{ state: AppState }>('/api/meta', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  /** Colours parts; without a colour they look like new ones again. Changes with the same mark are undone together. */
  paint: (bodies: string[], look: { color: string; opacity: number } | null, gesture?: string) => requestJson<{ state: AppState }>('/api/appearance', { method: 'POST', body: JSON.stringify({ bodies, ...look, gesture }) }),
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

/** Where the lines of a dimension lie on paper. */
export interface DimensionLayout {
  extension_lines?: Vec2[][];
  dimension_lines?: Vec2[][];
  arrows?: Array<{ tip: Vec2; points: Vec2 }>;
  text_boxes?: Vec2[][];
}
export interface OwnMaterial {
  name: string;
  /** g/cm³ */
  density: number;
}
interface Prefs {
  autoSave: boolean;
  materials: OwnMaterial[];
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

/** After an update the host may no longer understand an old page, so the page loads itself again, once. */
function renew(script: string | null) {
  if (!import.meta.env.PROD || !script || import.meta.url.endsWith(script) || sessionStorage.getItem('solidshape.renewed') === script) return;
  sessionStorage.setItem('solidshape.renewed', script);
  window.location.reload();
}

export function connectWebSocket(
  onState: (state: AppState) => void,
  onStatus: (connected: boolean) => void
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: number | undefined;
  deliver = onState;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${window.location.host}/ws?browser=${BROWSER}`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => onStatus(true);
    ws.onmessage = async (ev) => {
      try {
        const msg = await unpack(open(ev.data));
        if (msg.type === 'state' && msg.state) onState(msg.state);
        else if (msg.type === 'build') renew(msg.text);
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
    deliver = null;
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

/** Brings a file that the server wrote to the computer the browser runs on. */
export function save(file: { path: string; name: string }) {
  const a = document.createElement('a');
  a.href = `/api/file/download?path=${encodeURIComponent(file.path)}`;
  a.download = file.name;
  a.click();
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
