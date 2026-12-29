/** What the host tells of itself and what can be set up on it. */
import { useCallback, useEffect, useState } from 'react';
import { call, onHost } from '../library';
import type { Person } from '../session';

export interface Host {
  version: string;
  engine: string;
  /** The page is open on the host computer itself. */
  atHost: boolean;
  /** Null where it cannot be set up. */
  autostart: boolean | null;
  /** It runs in the desktop app. */
  app?: boolean;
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
  /** Those of the host a document runs on, if one is given. */
  stats: (doc?: string | null) => call<Stats>(`/api/host/stats${doc ? `?doc=${doc}` : ''}`),
  /** Makes this host one of an account on another. */
  join: (who: Record<string, string>) => call<Host>('/api/host/home', who),
  leave: () => call<Host>('/api/host/home', { off: true }),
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

/** Another computer that documents can run on. */
export interface LinkedHost {
  id: string;
  name: string;
  system: string;
  online: boolean;
  seen: number;
  mine: boolean;
  owner: Person | null;
  shared: Person[];
  /** How many documents run there now. */
  open: number;
}
export interface HostList {
  /** The host with the accounts. */
  home: string;
  offline?: boolean;
  /** Where one's documents are opened; null for the host with the accounts. */
  runsOn?: string | null;
  hosts: LinkedHost[];
}
export const hostsApi = {
  list: () => call<HostList>('/api/hosts'),
  share: (id: string, users: string[], on: boolean) => call<HostList>('/api/hosts/share', { id, users, on }),
  rename: (id: string, name: string) => call<HostList>('/api/hosts/rename', { id, name }),
  drop: (id: string) => call<HostList>('/api/hosts/drop', { id }),
  use: (id: string | null) => call<HostList>('/api/hosts/use', { id }),
  /** Moves a document to a host; null for the one with the accounts. */
  open: (doc: string, id: string | null) => call<HostList>('/api/hosts/open', { doc, id }),
};
/** The hosts as they are now, and a way to show what a change made of them. */
export function useHosts(onError: (e: unknown) => void, on = true): [HostList | null, (job: Promise<HostList>) => void] {
  const [list, setList] = useState<HostList | null>(null);
  const act = useCallback((job: Promise<HostList>) => void job.then(setList, onError), [onError]);
  useEffect(() => {
    if (!on) return;
    const load = () => void hostsApi.list().then(setList, () => {});
    load();
    return onHost((m) => (m.type === 'hosts' || m.type === 'online') && load());
  }, [on]);
  return [list, act];
}

/** Milliseconds until the host answers. */
export async function latency() {
  const t0 = performance.now();
  await fetch('/api/health', { cache: 'no-store' });
  return performance.now() - t0;
}
export const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
export const span = (ms: number | null) => (ms == null ? '–' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
