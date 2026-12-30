/**
 * Who may use this host. Accounts, sign-ins and links live in `accounts.json` of the data folder; of passwords, sign-ins
 * and links only hashes are kept. What an account carries along (settings, keys, materials) is in `accounts/<id>.json`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { readFile } from './files.mjs';
import { writeWhole } from './scfile.mjs';

const DAY = 24 * 3600e3;
/** A device stays signed in this long after it was used last. */
export const SIGNED_IN = 90 * DAY;
/** Links for new accounts and for new passwords work once, this long. */
const LINK = 7 * DAY;

const scrypt = promisify(crypto.scrypt);
const COST = { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 };
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const fail = (status, text) => Object.assign(new Error(text), { status });
const read = (file) => {
  try {
    return JSON.parse(readFile(file, 'utf8'));
  } catch (e) {
    // Accounts that cannot be read must not look like a host without any, where everybody could make themselves its owner.
    if (e.code !== 'ENOENT') throw e;
    return null;
  }
};

async function hashOf(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: (await scrypt(password, salt, 32, COST)).toString('hex') };
}
async function fits(password, kept) {
  // An unknown name takes as long as a wrong password.
  const { salt, hash } = kept ?? { salt: '00', hash: '00'.repeat(32) };
  return crypto.timingSafeEqual(await scrypt(String(password ?? ''), salt, 32, COST), Buffer.from(hash, 'hex')) && Boolean(kept);
}

function goodName(name) {
  const n = String(name ?? '').trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{1,31}$/u.test(n) || n.endsWith('.')) throw fail(400, 'Use 2 to 32 letters, numbers, dots, dashes or underscores for the username.');
  return n;
}
function goodPassword(password) {
  if (typeof password !== 'string' || password.length < 8) throw fail(400, 'Use at least 8 characters for the password.');
  if (password.length > 200) throw fail(400, 'This password is too long.');
  return password;
}

export class Accounts {
  /** Id -> { name, display, role, password, created, seen, folder, picture }. */
  users = new Map();
  /** Hash of the token -> { user, created, seen, device, address }, and `app` if it is not a browser that was signed in but an app that was connected. */
  sessions = new Map();
  /** Hash of the code -> { kind: 'invite' | 'reset', role, user, by, created }. */
  links = new Map();
  onChange = () => {};
  /** A sign-in ended: whatever it has open is to be closed. */
  onEnd = () => {};
  #wrong = new Map();
  #own = new Map();
  #saving = null;

  constructor(dir) {
    this.file = path.join(dir, 'accounts.json');
    this.dir = path.join(dir, 'accounts');
    const was = read(this.file) ?? {};
    for (const kind of ['users', 'sessions', 'links']) for (const [id, x] of Object.entries(was[kind] ?? {})) this[kind].set(id, x);
    this.tidy();
  }

  /** Nobody has set this host up yet. */
  get empty() {
    return !this.users.size;
  }
  get owner() {
    return [...this.users].find(([, u]) => u.role === 'owner')?.[0] ?? null;
  }
  get(id) {
    const u = this.users.get(id);
    if (!u) throw fail(404, 'This account no longer exists.');
    return u;
  }
  /** What others may know of an account. */
  card(id) {
    const u = this.users.get(id);
    return u ? { id, name: u.name, display: u.display || u.name, picture: u.picture ?? null } : null;
  }
  named(name) {
    const n = String(name ?? '').trim().toLowerCase();
    return [...this.users].find(([, u]) => u.name.toLowerCase() === n)?.[0] ?? null;
  }

  async save() {
    clearTimeout(this.#saving);
    this.#saving = null;
    const all = Object.fromEntries(['users', 'sessions', 'links'].map((k) => [k, Object.fromEntries(this[k])]));
    this.writing = (this.writing ?? Promise.resolve()).catch(() => {}).then(() => writeWhole(this.file, JSON.stringify(all)));
    await this.writing;
  }
  async changed() {
    await this.save();
    this.onChange();
  }
  tidy() {
    const now = Date.now();
    for (const [h, s] of this.sessions) if (now - s.seen > SIGNED_IN || !this.users.has(s.user)) this.sessions.delete(h);
    for (const [h, l] of this.links) if (now - l.created > LINK) this.links.delete(h);
    for (const [k, w] of this.#wrong) if (w.until < now - 15 * 60e3) this.#wrong.delete(k);
  }

  /* -------------------------------------------------------------- signing in */

  /** Starts a sign-in and gives its token, which only the browser keeps. */
  begin(user, { device, address, app }) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.sessions.set(sha(token), { user, created: now, seen: now, device, address, ...(app && { app }) });
    this.get(user).seen = now;
    return token;
  }
  /** The sign-in a token belongs to; `renew` if the browser should keep it for longer. */
  session(token) {
    if (!token) return null;
    const id = sha(token);
    const s = this.sessions.get(id);
    const user = s && this.users.get(s.user);
    const now = Date.now();
    if (!user || now - s.seen > SIGNED_IN) return null;
    const renew = now - s.seen > DAY;
    if (now - s.seen > 10 * 60e3) {
      s.seen = user.seen = now;
      this.#saving ??= setTimeout(() => void this.save().catch((e) => console.warn('[Accounts]', e.message)), 2000);
    }
    return { id, user: s.user, role: user.role, renew, app: s.app ? s.device : null };
  }
  /** Lets an app work for a person. Its token is told once. */
  async connect(user, name, address) {
    const device = String(name ?? '').trim().slice(0, 40);
    if (!device) throw fail(400, 'Enter a name.');
    const token = this.begin(user, { device, address, app: true });
    await this.changed();
    return token;
  }
  /** Whose name and password these are. */
  async check(name, password, from) {
    // Guessing gets slower with every wrong password, for the name as well as for who tries.
    const keys = [`n:${String(name ?? '').trim().toLowerCase()}|${from.address}`, `a:${from.address}`];
    const now = Date.now();
    const wait = Math.max(...keys.map((k) => this.#wrong.get(k)?.until ?? 0)) - now;
    if (wait > 0) throw fail(429, `Too many attempts. Try again in ${wait > 90e3 ? `${Math.ceil(wait / 60e3)} minutes` : `${Math.ceil(wait / 1000)} seconds`}.`);
    // Counted before it is checked, so that many at once are no way around it.
    for (const [i, k] of keys.entries()) {
      const n = (this.#wrong.get(k)?.n ?? 0) + 1;
      const free = i ? 20 : 5;
      this.#wrong.set(k, { n, until: n < free ? 0 : now + Math.min(15 * 60e3, 5000 * 2 ** (n - free)) });
    }
    const id = this.named(name);
    if (!(await fits(password, id && this.users.get(id).password))) throw fail(403, 'Incorrect username or password.');
    for (const k of keys) this.#wrong.delete(k);
    return id;
  }
  async signIn(name, password, from) {
    const id = await this.check(name, password, from);
    const token = this.begin(id, from);
    await this.changed();
    return { token, user: id };
  }
  async signOut(session) {
    this.#end((id) => id === session);
    await this.save();
  }
  #end(which) {
    for (const [id, s] of this.sessions) {
      if (!which(id, s)) continue;
      this.sessions.delete(id);
      this.onEnd(id);
    }
  }
  devices(user, mine) {
    return [...this.sessions].filter(([, s]) => s.user === user).map(([id, s]) => ({ id: id.slice(0, 16), device: s.device, app: Boolean(s.app), seen: s.seen, created: s.created, current: id === mine })).sort((a, b) => b.current - a.current || b.seen - a.seen);
  }
  /** Signs out one device or app of a person, or with no id all devices but the one asking. */
  async signOutDevice(user, id, mine) {
    this.#end((h, s) => s.user === user && (id ? h.startsWith(id) && id.length === 16 : h !== mine && !s.app));
    await this.save();
  }

  /* -------------------------------------------------------------- accounts */

  async #make(role, { name, display, password }) {
    const good = goodName(name);
    if (this.named(good)) throw fail(409, 'This username is taken.');
    const kept = await hashOf(goodPassword(password));
    // Someone else may have taken it meanwhile.
    if (this.named(good)) throw fail(409, 'This username is taken.');
    if (role === 'owner' && !this.empty) throw fail(409, 'This host is already set up.');
    const id = crypto.randomUUID().slice(0, 13);
    this.users.set(id, { name: good, display: String(display ?? '').trim().slice(0, 60) || good, role, password: kept, created: Date.now(), seen: null, picture: null });
    return id;
  }
  /** The first account; it owns the host. */
  async setUp(who, from) {
    if (!this.empty) throw fail(409, 'This host is already set up.');
    const user = await this.#make('owner', who);
    const token = this.begin(user, from);
    await this.changed();
    return { token, user };
  }
  async profile(user, { display, name, picture }) {
    const u = this.get(user);
    if (name != null && String(name).trim() !== u.name) {
      const good = goodName(name);
      const other = this.named(good);
      if (other && other !== user) throw fail(409, 'This username is taken.');
      u.name = good;
    }
    if (display != null) u.display = String(display).trim().slice(0, 60) || u.name;
    if (picture !== undefined) u.picture = picture;
    await this.changed();
  }
  /** Other devices are signed out with the old password. */
  async changePassword(user, old, next, mine) {
    if (!(await fits(old, this.get(user).password))) throw fail(403, 'The current password is incorrect.');
    await this.setPassword(user, next, mine);
  }
  async setPassword(user, next, mine = null) {
    const kept = await hashOf(goodPassword(next));
    this.get(user).password = kept;
    this.#end((id, s) => s.user === user && id !== mine);
    for (const [h, l] of this.links) if (l.user === user) this.links.delete(h);
    await this.changed();
  }
  pictureFile(user) {
    return path.join(this.dir, `${user}.webp`);
  }

  /* -------------------------------------------------------------- on a host that is linked to another */

  /** Account -> the time of its picture that is here. */
  pictures = new Map();
  /** A password as it is kept, for when this host is on its own again. */
  noted = (password) => hashOf(password);
  /** The host belongs to an account of the home host from now on, which keeps the password. */
  takeOver(old, user, { name, display, picture }) {
    this.users = new Map([[user, { name, display, role: 'owner', password: null, created: Date.now(), seen: null, picture }]]);
    for (const [h, s] of this.sessions) old && s.user === old ? (s.user = user) : this.sessions.delete(h);
    this.links.clear();
  }
  /** Everybody the home host knows, and what the owner of this one carries along. */
  async mirror(owner, people, own) {
    for (const p of people) this.users.set(p.id, { created: Date.now(), seen: null, ...this.users.get(p.id), name: p.name, display: p.display, picture: p.picture, role: p.id === owner ? 'owner' : 'member', password: null });
    const there = new Set(people.map((p) => p.id));
    for (const id of this.users.keys()) if (!there.has(id)) this.users.delete(id);
    await this.setOwn(owner, own);
    await this.changed();
  }

  /* -------------------------------------------------------------- managing */

  /** Whether one may change the account of another. Nobody but the owner touches the owner or other admins. */
  over(by, user) {
    const [mine, theirs] = [this.get(by).role, this.get(user).role];
    return by !== user && theirs !== 'owner' && (mine === 'owner' || (mine === 'admin' && theirs === 'member'));
  }
  #check(by, user) {
    if (!this.over(by, user)) throw fail(403, 'You can’t change this account.');
  }
  list(by) {
    return [...this.users].map(([id, u]) => ({ ...this.card(id), role: u.role, created: u.created, seen: u.seen, mine: id === by, manage: this.over(by, id) }));
  }
  async setRole(by, user, role) {
    this.#check(by, user);
    if (this.get(by).role !== 'owner' || !['admin', 'member'].includes(role)) throw fail(403, 'Only the owner can change roles.');
    this.get(user).role = role;
    if (role === 'member') this.#dropInvites(user);
    await this.changed();
  }
  async remove(by, user) {
    this.#check(by, user);
    this.#end((_, s) => s.user === user);
    this.users.delete(user);
    this.#own.delete(user);
    for (const [h, l] of this.links) if (l.user === user) this.links.delete(h);
    this.#dropInvites(user);
    for (const f of [this.pictureFile(user), path.join(this.dir, `${user}.json`)]) fs.rmSync(f, { force: true });
    await this.changed();
  }

  /** Who may no longer invite people must not get in with an invitation made before. */
  #dropInvites(by) {
    for (const [h, l] of this.links) if (l.by === by) this.links.delete(h);
  }
  async #link(what) {
    const code = crypto.randomBytes(18).toString('base64url');
    this.links.set(sha(code), { ...what, created: Date.now() });
    await this.changed();
    return code;
  }
  async invite(by, role = 'member') {
    if (!['admin', 'member'].includes(role) || (role === 'admin' && this.get(by).role !== 'owner')) throw fail(403, 'Only the owner can invite admins.');
    return this.#link({ kind: 'invite', role, by });
  }
  async reset(by, user) {
    this.#check(by, user);
    for (const [h, l] of this.links) if (l.user === user) this.links.delete(h);
    return this.#link({ kind: 'reset', user, by });
  }
  openLinks() {
    return [...this.links].filter(([, l]) => l.kind === 'invite').map(([id, l]) => ({ id: id.slice(0, 16), role: l.role, by: this.card(l.by)?.display ?? null, created: l.created, until: l.created + LINK }));
  }
  async dropLink(id) {
    for (const h of this.links.keys()) if (String(id).length === 16 && h.startsWith(id)) this.links.delete(h);
    await this.changed();
  }
  /** What a link is for. */
  link(code) {
    const l = this.links.get(sha(String(code ?? '')));
    if (!l || Date.now() - l.created > LINK) throw fail(404, 'This link has expired or was already used. Ask for a new one.');
    return { kind: l.kind, ...(l.user ? { name: this.get(l.user).name } : {}), by: this.card(l.by)?.display ?? null };
  }
  async useLink(code, who, from) {
    this.link(code);
    const id = sha(String(code));
    const l = this.links.get(id);
    // It is used up at once, and given back if something is wrong with the name or the password.
    this.links.delete(id);
    try {
      let { user } = l;
      if (l.kind === 'invite') user = await this.#make(l.role, who);
      else await this.setPassword(user, who.password);
      const token = this.begin(user, from);
      await this.changed();
      return { token, user, made: l.kind === 'invite' };
    } catch (e) {
      this.links.set(id, l);
      throw e;
    }
  }

  /* -------------------------------------------------------------- what an account carries along */

  own(user) {
    let o = this.#own.get(user);
    if (!o) {
      let was = null;
      try {
        was = read(path.join(this.dir, `${user}.json`));
      } catch {}
      this.#own.set(user, (o = { settings: null, keys: {}, materials: [], ...was }));
    }
    return o;
  }
  async setOwn(user, change) {
    const o = this.own(user);
    if (Array.isArray(change.materials)) o.materials = change.materials.filter((m) => m?.name?.trim() && m.density > 0 && m.density <= 1000).slice(0, 500).map((m) => ({ name: String(m.name).trim().slice(0, 80), density: Number(m.density) }));
    if (change.keys && typeof change.keys === 'object') o.keys = Object.fromEntries(Object.entries(change.keys).filter(([, k]) => Array.isArray(k)).slice(0, 1000).map(([id, k]) => [id, k.map(String).slice(0, 6)]));
    // The page checks what it reads; here only the size matters.
    if (change.settings && typeof change.settings === 'object' && JSON.stringify(change.settings).length < 1 << 20) o.settings = change.settings;
    fs.mkdirSync(this.dir, { recursive: true });
    await (this.saved = (this.saved ?? Promise.resolve()).catch(() => {}).then(() => writeWhole(path.join(this.dir, `${user}.json`), JSON.stringify(o))));
    return o;
  }
}
