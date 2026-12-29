import os from 'node:os';
import net from 'node:net';
import { HOST_NAME } from './host.mjs';
import { nameAt, owner } from './tailscale.mjs';

/** Names of the devices that opened the studio, by address. */
const names = new Map();

const plain = (ip) => String(ip || '').trim().replace(/^::ffff:/, '');
export const own = (ip) => ip === '127.0.0.1' || ip === '::1' || Object.values(os.networkInterfaces()).some((list) => list.some((i) => i.address === ip));

/** The address a request really comes from; only a proxy on this computer, like `tailscale serve`, is believed. */
export function addressOf(req) {
  const ip = plain(req.socket.remoteAddress);
  const sent = plain(String(req.headers['x-forwarded-for'] || '').split(',')[0]);
  return own(ip) && net.isIP(sent) ? sent : ip;
}

/** Whether a request comes from this very computer. `tailscale serve` passes requests on from here and names the real sender in a header. */
export const isNear = (req) => !req.headers['x-forwarded-for'] && own(plain(req.socket.remoteAddress));
const hostOf = (req) => String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
/** The same, and the page was opened as one of this computer: a name of the internet that leads here does not count. */
export const isAtHost = (req) => isNear(req) && ['localhost', '127.0.0.1', '[::1]'].includes(hostOf(req));
/** Whether it comes from a device of the person whose computer this is, as far as Tailscale knows. */
export async function isHostUser(req) {
  if (isAtHost(req)) return true;
  // Tailscale writes this header itself and drops one that was sent along.
  const login = req.headers['tailscale-user-login'];
  return Boolean(login) && own(plain(req.socket.remoteAddress)) && hostOf(req).endsWith('.ts.net') && login === (await owner());
}

/** The computer that does the work, and the one looking at it; its name is null when nothing tells it. */
export async function devices(req) {
  const ip = addressOf(req);
  if (own(ip)) return { host: HOST_NAME, client: HOST_NAME, same: true };
  if (net.isIP(ip) && !names.get(ip)) names.set(ip, await nameAt(ip));
  return { host: HOST_NAME, client: names.get(ip) ?? null, same: false };
}

const first = (ua, list) => list.find(([re]) => re.test(ua))?.[1];
/** How a sign-in is told apart from others: the device and its browser. */
export async function signOf(req) {
  const ua = String(req.headers['user-agent'] || '');
  const { client } = await devices(req);
  const kind = client ?? first(ua, [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android device'], [/CrOS/, 'Chromebook'], [/Mac/, 'Mac'], [/Windows/, 'Windows PC'], [/Linux/, 'Linux PC']]) ?? 'Unknown device';
  const browser = first(ua, [[/Edg/, 'Edge'], [/OPR/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]);
  return { device: browser ? `${kind}, ${browser}` : kind, address: addressOf(req) };
}
