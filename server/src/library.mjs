/**
 * The documents this host knows: files in the folders it was given, and what people did with them here.
 *
 * A document is known by its id, which its file carries, so it stays the same one when the file is renamed or
 * moved. Folders, stars and the like are only in the library; the files stay where they are.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DESIGN, deleteFiles, nameOf, readFile, renameFiles, within } from './files.mjs';
import { readOwn, readZip, writeWhole } from './scfile.mjs';
import { pictureType } from './web.mjs';

const DAY = 24 * 3600e3;
/** How long the trash keeps documents. */
export const TRASH = 30 * DAY;
const DEPTH = 6;

const hashOf = (file) => `f-${crypto.createHash('sha1').update(path.resolve(file).toLowerCase()).digest('hex').slice(0, 20)}`;
const same = (a, b) => a && b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

export class Library {
  /** Id -> { path, name, owner, created, edited, editor, folder, shared, stars, opened: { user: time }, trashed, units, pic }. */
  docs = new Map();
  /** Id -> { name, owner, parent }. */
  folders = new Map();
  /** Called whenever something changed. */
  onChange = () => {};
  /** Whose a file is that was found; null while this host has no accounts. */
  ownerOf = () => null;
  #saving = null;
  #scanning = null;
  #scanned = 0;

  constructor(dir, roots) {
    this.dir = dir;
    this.file = path.join(dir, 'library.json');
    /** Gives the folders to look in. */
    this.roots = roots;
    try {
      const was = JSON.parse(readFile(this.file, 'utf8'));
      for (const [id, d] of Object.entries(was.docs)) this.docs.set(id, { ...d, there: Boolean(d.path) });
      for (const [id, f] of Object.entries(was.folders)) this.folders.set(id, f);
    } catch (e) {
      // A library that cannot be read is put aside rather than written over.
      if (e.code !== 'ENOENT') fs.copyFileSync(this.file, `${this.file}.${Date.now()}.bad`);
    }
  }

  changed() {
    this.#saving ??= setTimeout(() => void this.save(), 300);
    this.onChange();
  }
  async save() {
    clearTimeout(this.#saving);
    this.#saving = null;
    const docs = Object.fromEntries([...this.docs].map(([id, { there, ...d }]) => [id, d]));
    this.writing = (this.writing ?? Promise.resolve()).then(() => writeWhole(this.file, JSON.stringify({ docs, folders: Object.fromEntries(this.folders) }))).catch((e) => console.warn('[Library]', e.message));
    await this.writing;
  }

  get(id) {
    const d = this.docs.get(id);
    if (!d) throw Object.assign(new Error('This document no longer exists.'), { status: 404 });
    return d;
  }
  /** Whether a document belongs to somebody, or is shared with them. */
  /** Its folder was not taken away from the host. */
  inReach(d) {
    return Boolean(d.loose) || !d.path || within(d.path, this.roots());
  }
  isOf(id, user) {
    return this.get(id).owner === user;
  }
  may(id, user) {
    const d = this.get(id);
    return this.inReach(d) && (d.owner === user || (d.shared.includes(user) && !d.trashed));
  }
  /** What was here before there were accounts belongs to the first one. */
  adopt(user) {
    for (const d of this.docs.values()) {
      d.owner ??= user;
      d.stars = d.stars.map((u) => (u === '-' ? user : u));
      if (d.opened['-']) d.opened = { [user]: d.opened['-'] };
    }
    for (const f of this.folders.values()) if (!f.owner || f.owner === '-') f.owner = user;
    this.changed();
  }
  /** This host belongs to an account of another one now. What is here is new there. */
  takeOver(from, to) {
    for (const d of this.docs.values()) {
      const swap = (list) => (list.includes(from) ? [to] : []);
      const opened = d.opened[from];
      Object.assign(d, { owner: to, shared: [], stars: swap(d.stars), opened: opened ? { [to]: opened } : {}, folder: null, fresh: true });
    }
    this.folders.clear();
    this.changed();
  }
  /** The documents of an account that is removed go to another one, in a folder of their own. */
  handOver(from, to, name) {
    const mine = [...this.docs.values()].filter((d) => d.owner === from);
    // Without documents their folders are of no use.
    const folder = mine.length ? this.addFolder({ name, owner: to }) : null;
    for (const [id, f] of this.folders) {
      if (f.owner !== from) continue;
      if (folder) Object.assign(f, { owner: to, parent: f.parent ?? folder });
      else this.folders.delete(id);
    }
    for (const d of mine) Object.assign(d, { owner: to, folder: d.folder ?? folder, shared: d.shared.filter((u) => u !== to) });
    for (const d of this.docs.values()) {
      d.shared = d.shared.filter((u) => u !== from);
      d.stars = d.stars.filter((u) => u !== from);
      delete d.opened[from];
    }
    this.changed();
  }
  add(id, doc) {
    const now = Date.now();
    this.docs.set(id, { name: nameOf(doc.path), owner: null, created: now, edited: now, editor: null, folder: null, shared: [], stars: [], opened: {}, trashed: null, there: true, ...doc });
    this.changed();
    return id;
  }
  set(id, change) {
    Object.assign(this.get(id), change);
    this.changed();
  }

  /** Looks through the folders for files that came, went or were moved. Several who ask at once get the same answer. */
  scan({ soon = false } = {}) {
    if (soon && Date.now() - this.#scanned < 3000) return Promise.resolve();
    return (this.#scanning ??= this.#look()
      .catch((e) => console.warn('[Library]', e.message))
      .finally(() => {
        this.#scanning = null;
        this.#scanned = Date.now();
      }));
  }
  async #look() {
    const found = [];
    const walk = async (dir, depth) => {
      let list;
      try {
        list = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      const names = new Set(list.map((e) => e.name.toLowerCase()));
      for (const e of list) {
        if (e.name.startsWith('.')) continue;
        const at = path.join(dir, e.name);
        if (e.isDirectory()) {
          // The app's own files.
          if (same(at, this.dir) || e.name.startsWith('SolidShape backup ')) continue;
          // The other tabs of a document.
          const of = / studios$/i.test(e.name) && e.name.slice(0, -8).toLowerCase();
          if (of && ['.sc', '.solidcraft', '.scprt'].some((x) => names.has(of + x))) continue;
          if (depth < DEPTH && !/^(node_modules|\$recycle\.bin|system volume information)$/i.test(e.name)) await walk(at, depth + 1);
        } else if (e.isFile() && DESIGN.test(e.name)) found.push(at);
      }
    };
    const seen = new Set();
    for (const root of this.roots()) await walk(root, 0);
    const byPath = new Map([...this.docs].filter(([, d]) => d.path).map(([id, d]) => [path.resolve(d.path).toLowerCase(), id]));
    let news = false;
    const fresh = [];
    for (const file of found) {
      const key = path.resolve(file).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const id = byPath.get(key);
      if (id) {
        const d = this.docs.get(id);
        if (!d.there) news = d.there = true;
        // Written by another program.
        const stat = await fs.promises.stat(file).catch(() => null);
        if (stat && Math.abs(stat.mtimeMs - (d.time ?? 0)) > 1) {
          if (d.time && stat.mtimeMs > d.edited + 60e3 && !this.isOpen?.(id)) Object.assign(d, { edited: stat.mtimeMs, editor: null });
          news = true;
          d.time = stat.mtimeMs;
        }
      } else fresh.push(file);
    }
    for (const [key, id] of byPath) {
      const d = this.docs.get(id);
      // The file of a new one is still to be written.
      const coming = d.time == null && (this.isOpen?.(id) || Date.now() - d.created < 60e3);
      if (d.there && !coming && !seen.has(key) && !fs.existsSync(d.path)) {
        d.there = false;
        news = true;
      }
    }
    for (const file of fresh) {
      let own;
      try {
        own = readOwn(file)?.id;
      } catch {
        // It cannot be read now; the next look finds it again.
        continue;
      }
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      const known = own && this.docs.get(own);
      news = true;
      if (known && (!known.path || !fs.existsSync(known.path))) {
        // The same document in another place.
        Object.assign(known, { path: file, name: nameOf(file), there: true, time: stat.mtimeMs });
        continue;
      }
      // A copy of a file carries the original's id.
      const id = own && !known && /^[\w-]{4,64}$/.test(own) ? own : hashOf(file);
      if (this.docs.has(id) && !same(this.docs.get(id).path, file)) Object.assign(this.docs.get(id), { path: file, name: nameOf(file), there: true });
      else this.docs.set(id, { path: file, name: nameOf(file), owner: this.ownerOf(file), created: Math.round(stat.birthtimeMs || stat.mtimeMs), edited: Math.round(stat.mtimeMs), editor: null, folder: null, shared: [], stars: [], opened: {}, trashed: null, there: true, time: stat.mtimeMs });
    }
    if (news) this.changed();
  }

  /** Where the file of a document is now, if it is not where it was. */
  async find(id) {
    await this.scan();
    const d = this.docs.get(id);
    return d?.path && fs.existsSync(d.path) ? d.path : null;
  }

  rename(id, name) {
    const d = this.get(id);
    if (!String(name).trim()) throw new Error('Enter a name.');
    const to = renameFiles(d.path, name);
    this.set(id, { path: to, name: nameOf(to) });
  }

  /** Removes a document for good, with its file and its history. */
  destroy(id) {
    const d = this.get(id);
    // Another document may have taken its place.
    if (d.path && fs.existsSync(d.path) && within(d.path, this.roots())) deleteFiles(d.path);
    this.docs.delete(id);
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
    this.changed();
  }
  /** Empties the trash of what has been in it long enough. */
  tidy() {
    for (const [id, d] of this.docs) if (d.trashed && Date.now() - d.trashed > TRASH) this.destroy(id);
  }

  /** A picture of the document: the one a window made of it, or the one SolidCraft put in the file. */
  picture(id) {
    const d = this.get(id);
    const own = path.join(this.dir, id, 'picture.webp');
    if (fs.existsSync(own)) {
      const data = fs.readFileSync(own);
      return { type: pictureType(data) ?? 'image/webp', data };
    }
    try {
      const data = readZip(d.path).get('cache/thumbnail.png')?.();
      if (data) return { type: 'image/png', data };
    } catch {}
    return null;
  }

  addFolder({ name, owner = null, parent = null }) {
    const id = crypto.randomUUID().slice(0, 12);
    if (parent && !this.folders.has(parent)) parent = null;
    this.folders.set(id, { name: String(name).trim().slice(0, 120) || 'New folder', owner, parent });
    this.changed();
    return id;
  }
  /** A folder, if it exists and belongs to `user`. */
  folderOf(id, user) {
    const f = this.folders.get(id);
    if (!f || (user && f.owner !== user)) throw Object.assign(new Error('This folder no longer exists.'), { status: 404 });
    return f;
  }
  /** Whether a folder lies in another one, or is it. */
  isIn(id, other) {
    for (let at = id, n = 0; at && n < 100; at = this.folders.get(at)?.parent, n++) if (at === other) return true;
    return false;
  }
  setFolder(id, { name, parent }) {
    const f = this.folderOf(id);
    if (name != null && String(name).trim()) f.name = String(name).trim().slice(0, 120);
    if (parent !== undefined) {
      if (parent && (!this.folders.has(parent) || this.isIn(parent, id))) throw new Error('A folder cannot be moved into itself.');
      f.parent = parent;
    }
    this.changed();
  }
  /** What was in a deleted folder moves up to the one it was in. */
  dropFolder(id) {
    const f = this.folders.get(id);
    if (!f) return;
    for (const d of this.docs.values()) if (d.folder === id) d.folder = f.parent;
    for (const x of this.folders.values()) if (x.parent === id) x.parent = f.parent;
    this.folders.delete(id);
    this.changed();
  }
}
