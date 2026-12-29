/** What the host tells of itself and what can be set up on it. */
import { call } from '../library';
import type { Person } from '../session';

export interface Host {
  version: string;
  engine: string;
  /** The page is open on the host computer itself. */
  atHost: boolean;
  /** Null where it cannot be set up. */
  autostart: boolean | null;
  awake: { on: boolean; minutes: number; now: boolean };
  limit: number;
  idle: number;
  folder: string;
  folders: Array<{ path: string; docs: number; missing: boolean; fixed: boolean }>;
  data: string;
  backup: { folder: string | null; keep: number; busy: boolean; error: string | null; list: Array<{ name: string; t: number; bytes: number; docs: number }> };
  remote: { state: 'missing' | 'stopped' | 'running'; address: string | null };
  connected: Array<{ person: Person; device: string }>;
}
export interface Stats {
  cpu: number | null;
  cores: number;
  processor: string;
  total: number;
  used: number;
  /** What SolidShape and its engines use. */
  own: number;
  since: number;
  limit: number;
  documents: Array<{ name: string | null; windows: number; memory: number; last: number | null; average: number | null }>;
}
export type HostChange = Partial<{ autostart: boolean; awake: Partial<{ on: boolean; minutes: number }>; limit: number; idle: number; folder: string; addfolder: string; dropfolder: string; backupfolder: string | null; keep: number }>;

export const hostApi = {
  state: () => call<Host>('/api/host'),
  set: (what: HostChange) => call<Host>('/api/host/set', what),
  stats: () => call<Stats>('/api/host/stats'),
  activity: () => call<{ lines: Array<{ t: number; who: string | null; what: string }> }>('/api/host/activity').then((r) => r.lines),
  remote: (on: boolean) => call<Host>('/api/host/remote', { on }),
  backUp: () => call<Host>('/api/host/backup', {}),
  restart: () => call('/api/host/restart', {}),
  stop: () => call('/api/host/stop', {}),
  folders: (path: string) => call<{ path: string; up: string | null; folders: Array<{ name: string; path: string }> }>(`/api/host/folders?path=${encodeURIComponent(path)}`),
  newFolder: (path: string, name: string) => call<{ path: string }>('/api/host/newfolder', { path, name }).then((r) => r.path),
  /** One's own documents in a backup. */
  backup: (name: string) => call<{ docs: Array<{ id: string; name: string }>; list: Array<{ name: string; t: number }> }>(`/api/host/backup?name=${encodeURIComponent(name)}`),
  fetch: (name: string, id: string) => call<{ id: string }>('/api/host/fetch', { name, id }),
};

/** Milliseconds until the host answers. */
export async function latency() {
  const t0 = performance.now();
  await fetch('/api/health', { cache: 'no-store' });
  return performance.now() - t0;
}
export const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
export const span = (ms: number | null) => (ms == null ? '–' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
