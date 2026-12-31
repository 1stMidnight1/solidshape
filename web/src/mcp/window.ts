/** The document as a window has it, without a screen: the same connection, the same requests. */
import { api, connectWebSocket, onServer, stopWaiting } from '../api';
import { mergeState } from '../app/state';
import { catchUp } from '../features/follow';
import type { AppState } from '../types';
import { noteSteps } from '../viewer/bodyModel';
import { setLength } from '../viewer/sketchGeom';

let now: AppState | null = null;
let gone: string | null = null;
let online = false;
const waiting = new Set<() => void>();
/** Short messages of the host, told with the next answer. */
let heard: string[] = [];
export const notices = () => heard.splice(0);
export const say = (text: string) => void heard.push(text);

/** It was closed or taken away, and does not come back by itself. */
export const isGone = () => gone != null;
/** What is known of it without waiting. */
export const peek = () => now;
export function take(next: AppState): AppState {
  now = now ? mergeState(now, next) : next;
  noteSteps(now.timeline);
  setLength(now.doc.units);
  for (const w of [...waiting]) w();
  return now;
}
async function until<T>(what: () => T | null | false | undefined, ms: number, late: string): Promise<T> {
  for (const t0 = Date.now(); ; ) {
    if (gone) throw new Error(gone);
    const v = what();
    if (v) return v;
    const left = t0 + ms - Date.now();
    if (left <= 0) throw new Error(late);
    await new Promise<void>((done) => {
      const end = () => (waiting.delete(end), clearTimeout(timer), done());
      const timer = setTimeout(end, Math.min(left, 1000));
      waiting.add(end);
    });
  }
}

/** The desk where the engine takes very long, and whether whoever asked for it has left. */
let late: number | null = null;
let left = false;
/** Nobody waits for what is being done any more. It is stopped once it takes very long. */
export function leave(on: boolean) {
  left = on;
  if (left && late != null) stopWaiting(late, true);
}

export function start() {
  onServer((m) => {
    if (m.type === 'late') {
      late = m.desk ?? null;
      leave(left);
    }
    if (m.type === 'notice' && m.text) say(m.text);
    if (m.type === 'failed' || m.type === 'bye') gone = m.text || 'This document was closed.';
    for (const w of [...waiting]) w();
  });
  connectWebSocket(take, (on) => (online = on));
}
/** The document as it is now, opened if it is not yet. */
export async function state() {
  const s = await until(() => online && now, 120e3, 'The document is taking too long to open. Try again in a moment.');
  if (!s.late || s.activeSketch != null || following) return s;
  following = true;
  try {
    await catchUp(await worked(), take, say);
  } finally {
    following = false;
  }
  return now!;
}
let following = false;
const worked = () => until(() => !now!.bodies.some((b) => b.rough) && now, 120e3, 'The parts are still being worked out. Try again in a moment.');
/** The same once the exact faces and edges of every part are there. */
export const exact = async () => (await state(), worked());

/** Every step of one call is undone together. */
let gesture = '';
export const together = () => void (gesture = `mcp-${Date.now()}`);
export const mark = () => gesture;
export async function run(command: string, params: Record<string, unknown> = {}) {
  const r = await api.execute(command, params, undefined, gesture);
  return { result: r.result, state: take(r.state) };
}
