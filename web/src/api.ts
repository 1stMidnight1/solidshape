import { beat } from './beat';
import { docId, gate } from './library';
import { plain } from './features/sums';
import { readMesh } from './mesh';
import { rowsFrom } from './rows';
import { setPresent, type Open, type Present } from './present';
import type { Build } from './features/common';
import type { HistoryList, AppState, BodySnapshot, FeatureUi, PreviewRequest, PreviewResponse, SelectionItem, TabItem, Travel, Vec2 } from './types';

/** Names this window to the server, which then sends only what the window does not have yet. */
export const BROWSER = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Requests about the document go to the process that has it open; a few are for the host. */
const at = (url: string) => (/^\/api\/prefs\b/.test(url) ? url : `/d/${docId()}${url}`);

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
  for (const [id, sent] of Object.entries(msg.shapes) as [string, any][]) {
    // One that builds on what did not get here yet is asked for in whole below.
    const data = sent?.$from ? rowsFrom(shapes.get(sent.$from)?.data, sent.$rows) : sent;
    if (data) shapes.set(Number(id), { data, tick });
  }
  delete msg.shapes;
  // A state comes by itself or along with an answer.
  const state = msg.state ?? (msg.timeline && msg.doc ? msg : null);
  const lists = [msg.bodies, msg.ghostBodies, msg.baseBodies, msg.state?.bodies].filter(Array.isArray) as Packed[][];
  const ids = [...lists.flat().map((b) => b.shape), ...(state?.sketches || []).map((s: Packed) => s.detail), ...(state ? PARTS.map((k) => state[k]) : [])].filter((x): x is number => typeof x === 'number');
  if (state) held = new Set(ids);
  const missing = ids.filter((id) => !shapes.has(id));
  if (missing.length) {
    const more = await fetch(at('/api/shapes'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: missing }) }).then(read);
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

/** The tab this window is at: a change meant for it must not land in another one. After a reload the window goes back there. */
let tabId = '';
const PLACE = () => `solidshape.tab.${docId()}`;
export const tabHere = () => tabId;
function noteTab({ activeTabId, tabs }: AppState) {
  tabId = activeTabId;
  try {
    sessionStorage.setItem(PLACE(), tabs.find((t) => t.id === tabId)?.key ?? '');
  } catch {
    // Private windows keep nothing.
  }
}
const lastTab = () => {
  try {
    return sessionStorage.getItem(PLACE()) ?? '';
  } catch {
    return '';
  }
};
/** Somebody else draws in the sketch that is open: here it looks like any other, and `watched` tells of it. */
const seen = (state: AppState): AppState => (state.activeSketch == null || !state.drawers?.length || state.drawers.includes(BROWSER) ? state : { ...state, watched: state.activeSketch, activeSketch: null, activeSketchDetail: null });

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(at(url), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Browser': BROWSER,
      ...(init?.method === 'POST' && !/^\/api\/(tabs|history)/.test(url) ? { 'X-Tab': tabId } : {}),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) gate.out();
  const answer = await read(res).catch(() => null);
  // Half an answer must not take the place of the model on the screen.
  if (!answer && res.ok) throw new Error('The answer of the server was cut off.');
  const data = await unpack(answer ?? {});
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status });
  if (data.state) data.state = seen(data.state);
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
  /** The document as it was seen last, to look at while it is being opened. */
  lastView: async (): Promise<{ name: string; state: AppState | null }> => {
    const res = await fetch(at('/api/view'));
    return { name: decodeURIComponent(res.headers.get('X-Name') ?? ''), state: res.status === 200 ? (await unpack(await read(res))).state : null };
  },
  /** Sends the picture that stands for the document in lists. */
  setPicture: (picture: Blob) => fetch(at('/api/picture'), { method: 'POST', body: picture }),
  /** `due`: features that are worked out again after it, see `followers`. */
  execute: <R = Record<string, any>>(command: string, params: Record<string, unknown> = {}, ui?: FeatureUi, gesture?: string, due?: number[]) =>
    requestJson<{ result: R; state: AppState }>('/api/execute', {
      method: 'POST',
      body: JSON.stringify({ command, params, ui, gesture, due }),
    }),
  /** With `only`, the other bodies come without their shape. */
  inspectFeature: (feature: number | string, only?: string[], due?: number[]) =>
    requestJson<{
      info: Record<string, any>;
      position: number | null;
      featurePos: number | null;
      ui: FeatureUi | null;
      /** What it was built from, in short. */
      sig: string | null;
      baseBodies: BodySnapshot[];
      /** The model right before it, while the features after a change wait. */
      state?: AppState;
    }>('/api/feature/inspect', {
      method: 'POST',
      body: JSON.stringify({ feature, only, due }),
    }),
  commitFeature: (payload: {
    command: string;
    params: Record<string, unknown>;
    name: string;
    ui: FeatureUi;
    consumes: number[];
    before?: PreviewRequest['before'];
    or?: PreviewRequest['or'];
    full?: Build['full'];
    steps?: PreviewRequest['steps'];
    setup?: PreviewRequest['setup'];
    editing: number | null;
    sig?: string;
    /** It is worked out here, so it has to follow what comes before it. */
    follows?: boolean;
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
  /** Asks whether this window should let features follow what other tabs changed, or tells that it did, or that it had to leave the tab, or that it is `through` with a change. */
  follow: (how: { done?: string; again?: string; through?: string } = {}) => requestJson<{ due?: boolean; state?: AppState }>('/api/follow', { method: 'POST', keepalive: true, body: JSON.stringify(how) }),
  /** The parts of the last preview with their exact faces and edges. Accepting it is quick after this. */
  finePreview: () => requestJson<{ bodies?: BodySnapshot[]; stale?: boolean }>('/api/preview/fine', { method: 'POST', body: '{}' }),
  /** The part with the sketch that is open finished and every later feature applied. */
  finalBodies: () => requestJson<{ bodies: BodySnapshot[] }>('/api/final', { method: 'POST', body: '{}' }),
  manageParameter: async (payload: {
    action: 'add' | 'change' | 'delete' | 'move' | 'insert' | 'detach';
    name?: string;
    /** Key of a Variable Studio, to insert or detach it. */
    studio?: string;
    expression?: string;
    new_name?: string;
    comment?: string;
    /** '' is a plain number, 'text' a text. */
    unit?: string;
    /** Where it moves to. */
    before?: string;
    after?: string;
    /** Changes with the same mark are undone together. */
    gesture?: string;
    due?: number[];
  }) =>
    requestJson<{ result: unknown; state: AppState }>('/api/parameters', {
      method: 'POST',
      body: JSON.stringify({ ...payload, expression: payload.expression && plain(payload.expression) }),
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
  /** Settles a tab that was changed on two hosts with this version, or keeps both. */
  keepTab: (id: string, both: boolean) => requestJson<{ state: AppState }>('/api/tabs/keep', { method: 'POST', body: JSON.stringify({ id, both }) }),
  duplicateTab: (id: string) => requestJson<{ state: AppState }>('/api/tabs/duplicate', { method: 'POST', body: JSON.stringify({ id }) }),
  /** A STEP or mesh file, already sent with `upload`, as a new Part Studio. */
  importTab: (path: string, name: string, file: string) => requestJson<{ state: AppState }>('/api/tabs/import', { method: 'POST', body: JSON.stringify({ path, name, file }) }),
  closeTab: (id: string) =>
    requestJson<{ state: AppState }>('/api/tabs/close', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  /** Puts a tab of the document, or another instance like `occurrence`, into the open assembly. `inPlace`: where it was modelled, even if something stands there. */
  insertInstance: (what: ({ studio: string; parts?: string[]; configuration?: number } | { occurrence: number }) & { inPlace?: boolean; gesture?: string }) =>
    requestJson<{ result: Record<string, any>; state: AppState }>('/api/assembly/insert', { method: 'POST', body: JSON.stringify(what) }),
  /** What happens while a joint moves from one value to another. */
  travel: (what: { joint: number; unit: string; from: number | string; to: number | string }) => requestJson<{ result: Travel }>('/api/assembly/travel', { method: 'POST', body: JSON.stringify(what) }).then((r) => r.result),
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
  /** Colours parts or faces; without a colour they look like new ones again. Changes with the same mark are undone together. */
  paint: (bodies: string[], look: { color: string; opacity: number } | null, gesture?: string, faces?: SelectionItem[]) =>
    requestJson<{ state: AppState }>('/api/appearance', { method: 'POST', body: JSON.stringify({ bodies, ...look, gesture, faces: faces?.map((f) => ({ body: f.body, name: f.ref, point: f.point })) }) }),
  history: () => requestJson<HistoryList>('/api/history'),
  /** Names a state of the document, or with id null what it is like now. */
  nameVersion: (id: number | null, name: string, description: string) => requestJson<{ id: number }>('/api/history/version', { method: 'POST', body: JSON.stringify({ id, name, description }) }),
  /** Shows an older state; null goes back to the current one. */
  showHistory: (id: number | null) => requestJson<{ state: AppState }>('/api/history/show', { method: 'POST', body: JSON.stringify({ id }) }),
  restoreHistory: (id: number) => requestJson<{ state: AppState }>('/api/history/restore', { method: 'POST', body: JSON.stringify({ id }) }),
  /** What holds for every window and computer. */
  prefs: () => requestJson<Prefs>('/api/prefs'),
  setPrefs: (prefs: Partial<Prefs>) => requestJson<Prefs>('/api/prefs', { method: 'POST', body: JSON.stringify(prefs) }),
  /** Writes what is not in the file yet. */
  saveFile: () => requestJson<{ all: boolean }>('/api/file/save', { method: 'POST', body: '{}' }),
  /** Something else wrote the file: what is here replaces it, or it is read again. */
  settleFile: (keep: boolean) => requestJson<{ state: AppState }>('/api/file/outside', { method: 'POST', body: JSON.stringify({ keep }) }),
  exportFile: (job: ExportJob) => replacing((overwrite) => requestJson<{ path: string; name: string }>('/api/file/export', { method: 'POST', body: JSON.stringify({ ...job, overwrite }) })),
  /** Sends a file chosen in the browser to where the model is computed. */
  upload: (file: File) => requestJson<{ path: string }>(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }).then((r) => r.path),
  /** Font families installed where the model is computed. */
  fonts: () => requestJson<{ fonts: string[] }>('/api/fonts').then((r) => r.fonts),
  /** A question about the model that changes nothing. `whole`: with all the copies of simplified patterns; `face`: the name of the face it is about. */
  ask: <T,>(command: string, params: Record<string, unknown> = {}, how: { face?: string; whole?: boolean } = {}) =>
    requestJson<{ result: T }>('/api/ask', { method: 'POST', body: JSON.stringify({ command, params, ...how }) }).then((r) => r.result),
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
  materials: OwnMaterial[];
  keys: Record<string, string[]>;
}
/** Short messages from the server besides the state: `history`, `notice`, and `failed` or `bye` when the document cannot be opened or is closed. */
interface ServerMessage {
  type: string;
  text?: string;
  /** `doc`: what changed about the document at another tab. */
  tabs?: TabItem[];
  name?: string;
  path?: string | null;
  outside?: AppState['doc']['outside'];
  /** `late`: where the engine takes very long, null when that is over. */
  desk?: number | null;
  /** `building`: the feature the engine is at, null when it is done. */
  feature?: number | null;
  /** `present` */
  people?: Array<{ window: string; id: string; name: string; picture: number | null; tab: string | null; open: Open | null }>;
}
const listeners = new Set<(m: ServerMessage) => void>();
export function onServer(fn: (m: ServerMessage) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

let line: WebSocket | null = null;
let opened: Open | null = null;
const say = (what: object) => line?.readyState === 1 && line.send(JSON.stringify(what));
/** Tells the others which dialog is open here. */
export function sayOpen(open: Open | null) {
  if (JSON.stringify(open) === JSON.stringify(opened)) return;
  opened = open;
  say({ type: 'open', open });
}
let patience: number | null = null;
/** Tells the host after how many seconds to ask this window whether to go on waiting, 0 for never. Null leaves that to the host. */
export function sayPatience(seconds: number | null) {
  if (seconds === patience) return;
  patience = seconds;
  say({ type: 'patience', seconds });
}
/** Gives up what the engine takes so long for. `alone`: only if nobody else waits for it. */
export const stopWaiting = (desk: number, alone = false) => say({ type: 'stop', desk, alone });
/** Draws along in the sketch somebody else has open. */
export const joinSketch = () => say({ type: 'join' });

export function connectWebSocket(
  onState: (state: AppState) => void,
  onStatus: (connected: boolean) => void
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: number | undefined;
  deliver = (state) => (noteTab(state), onState(state));

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${window.location.host}${at('/ws')}?browser=${BROWSER}&tab=${encodeURIComponent(lastTab())}`);
    line = ws;
    beat(ws);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      onStatus(true);
      if (opened) say({ type: 'open', open: opened });
      if (patience != null) say({ type: 'patience', seconds: patience });
    };
    ws.onmessage = async (ev) => {
      try {
        const msg = await unpack(open(ev.data));
        if (msg.type === 'state' && msg.state) deliver?.(seen(msg.state));
        else if (msg.type === 'present') setPresent((msg.people as NonNullable<ServerMessage['people']>).map(({ name, ...p }): Present => ({ ...p, name, display: name })));
        else if (msg.type === 'signin') gate.out();
        else {
          // It would only be told the same again.
          if (msg.type === 'failed' || msg.type === 'bye') closed = true;
          for (const fn of listeners) fn(msg);
        }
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

  // A browser may keep a page that was left, for the way back, and the host would take its user to be here still.
  const left = () => ws?.close();
  window.addEventListener('pagehide', left);
  connect();
  return () => {
    window.removeEventListener('pagehide', left);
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
  a.href = `${at('/api/file/download')}?path=${encodeURIComponent(file.path)}`;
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
