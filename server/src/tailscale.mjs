/** What the Tailscale program on this computer says. Without it everything here is empty. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';

/** Programs that start by themselves on a Mac have a short search path. */
const TAILSCALE = process.platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'].find((f) => fs.existsSync(f)) ?? 'tailscale';

/** Runs it and reads its answer; null if that does not work. */
export const ask = (...args) =>
  new Promise((done) => {
    execFile(TAILSCALE, args, { timeout: 5000, windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => {
      try {
        done(err ? null : JSON.parse(out));
      } catch {
        done(null);
      }
    });
  });

/** What it calls the device at an address. */
export async function nameAt(ip) {
  const node = (await ask('whois', '--json', ip))?.Node;
  return node ? node.ComputedName || node.Hostinfo?.Hostname || String(node.Name).split('.')[0] || null : null;
}

/** Who this computer belongs to. */
export async function owner() {
  const s = await ask('status', '--json');
  return s?.User?.[s.Self?.UserID]?.LoginName ?? null;
}

/** The address others reach a port of this computer at, if Tailscale passes it on. */
export async function addressFor(port) {
  const s = await ask('serve', 'status', '--json');
  const all = Object.entries(s?.Web ?? {}).filter(([, w]) => new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${port}/?$`).test(w.Handlers?.['/']?.Proxy ?? ''));
  const ways = all.map(([at]) => {
    const [, name, p] = /^(.*):(\d+)$/.exec(at);
    const safe = Boolean(s.TCP?.[p]?.HTTPS);
    return { p, url: `${safe ? 'https' : 'http'}://${name}${p === (safe ? '443' : '80') ? '' : `:${p}`}` };
  });
  return (ways.find((w) => w.p === String(port)) ?? ways[0])?.url ?? null;
}

const run = (...args) =>
  new Promise((done, fail) => {
    execFile(TAILSCALE, args, { timeout: 20000, windowsHide: true }, (err, out, text) => (err ? fail(new Error(String(text || err.message).trim().split('\n')[0])) : done()));
  });

/** Whether Tailscale is there and running, and what it passes on to a port of this computer. */
export async function remote(port) {
  const s = await ask('status', '--json');
  if (!s) return { state: 'missing', address: null };
  if (s.BackendState !== 'Running') return { state: 'stopped', address: null };
  return { state: 'running', address: await addressFor(port) };
}
/** Lets the devices of the tailnet reach a port of this computer, or no longer. */
export async function setRemote(port, on) {
  if (on) return void (await run('serve', '--bg', `--http=${port}`, `http://127.0.0.1:${port}`));
  const s = await ask('serve', 'status', '--json');
  for (const [at, w] of Object.entries(s?.Web ?? {})) {
    if (!new RegExp(`:${port}/?$`).test(w.Handlers?.['/']?.Proxy ?? '')) continue;
    const p = at.split(':').pop();
    await run('serve', `--${s.TCP?.[p]?.HTTPS ? 'https' : 'http'}=${p}`, 'off');
  }
}
