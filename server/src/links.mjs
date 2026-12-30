/**
 * Studios that take parts from other studios of the document.
 *
 * SolidCraft links a component to a file. Every studio that others take parts from has such a file, a copy of
 * its design named after its key, written when it is needed. `rev` tells one state of a studio from another; a
 * studio notes in `from` which state of its sources it was made with.
 *
 * When only some parts of a studio are wanted, or one of its configurations, there is a file of just that too: a
 * pick. The studio that wants it keeps it under a name in `picks`, as { key, parts, configuration }.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MONTH = 30 * 24 * 3600e3;

/** The state a studio is in. A Variable Studio is what its variables are. */
export const stateOf = (tab) =>
  tab.type === 'variable-studio' ? crypto.createHash('sha1').update(JSON.stringify((tab.vars || []).map((v) => [v.name, v.expression, v.unit, v.comment]))).digest('hex').slice(0, 12) : tab.rev ?? 'first';

export class Links {
  /** Key -> the state of the studio its file holds. */
  written = new Map();
  /** The same for files of studios with simplified patterns that hold all the copies. */
  whole = new Map();
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f);
      if (Date.now() - fs.statSync(file).mtimeMs > MONTH) fs.rmSync(file, { force: true });
    }
  }
  file(key, pick = null) {
    return path.join(this.dir, `${path.basename(String(key))}${pick ? `-${path.basename(pick)}` : ''}.sc`);
  }
  /** The key a linked file belongs to, and the name of its pick if it is one. */
  keyOf(file) {
    return path.basename(file, '.sc').split('-')[0];
  }
  pickOf(file) {
    return path.basename(file, '.sc').split('-')[1] ?? null;
  }
  /** Whether the file of a pick holds the studio as it is now. */
  has(tab, pick) {
    return this.written.get(`${tab.key}-${pick}`) === stateOf(tab) && fs.existsSync(this.file(tab.key, pick));
  }
  keep(tab, pick, from) {
    const file = this.file(tab.key, pick);
    fs.copyFileSync(from, file);
    this.written.set(`${tab.key}-${pick}`, stateOf(tab));
    return file;
  }
  isWhole(tab) {
    return this.whole.get(tab.key) === stateOf(tab) && this.written.get(tab.key) === stateOf(tab) && fs.existsSync(this.file(tab.key));
  }
  /** Puts a file with all the copies in the place of the one of a studio. */
  keepWhole(tab, from) {
    fs.copyFileSync(from, this.file(tab.key));
    for (const list of [this.written, this.whole]) list.set(tab.key, stateOf(tab));
  }
  /** Writes the file of a studio, if it is not up to date. */
  bring(tab) {
    const file = this.file(tab.key);
    const state = stateOf(tab);
    if (this.written.get(tab.key) === state && fs.existsSync(file)) return file;
    if (!tab.filePath || !fs.existsSync(tab.filePath)) throw new Error(`${tab.name} is empty.`);
    fs.copyFileSync(tab.filePath, file);
    this.written.set(tab.key, state);
    return file;
  }
}
