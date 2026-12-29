import os from 'node:os';
import net from 'node:net';
import { execFile } from 'node:child_process';

/** Names of the devices that opened the studio, by address. */
const names = new Map();
const TAILSCALE = process.platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale';

const plain = (ip) => String(ip || '').trim().replace(/^::ffff:/, '');
export const own = (ip) => ip === '127.0.0.1' || ip === '::1' || Object.values(os.networkInterfaces()).some((list) => list.some((i) => i.address === ip));

/** The address a request really comes from; only a proxy on this computer, like `tailscale serve`, is believed. */
export function addressOf(req) {
  const ip = plain(req.socket.remoteAddress);
  const sent = plain(String(req.headers['x-forwarded-for'] || '').split(',')[0]);
  return own(ip) && net.isIP(sent) ? sent : ip;
}

/** What Tailscale calls the device at an address. */
const whois = (ip) =>
  new Promise((done) => {
    execFile(TAILSCALE, ['whois', '--json', ip], { timeout: 3000, windowsHide: true }, (err, out) => {
      try {
        const node = JSON.parse(out).Node;
        done(node.ComputedName || node.Hostinfo?.Hostname || String(node.Name).split('.')[0] || null);
      } catch {
        done(null);
      }
    });
  });

/** The computer that does the work, and the one looking at it; its name is null when nothing tells it. */
export async function devices(req) {
  const ip = addressOf(req);
  if (own(ip)) return { host: os.hostname(), client: os.hostname(), same: true };
  if (net.isIP(ip) && !names.get(ip)) names.set(ip, await whois(ip));
  return { host: os.hostname(), client: names.get(ip) ?? null, same: false };
}
