/** A short account of what happened on this host: sign-ins, shares, deletions, settings. One line each in `activity.jsonl`. */
import fs from 'node:fs';
import path from 'node:path';

const MOST = 1000;

export class Activity {
  constructor(dir) {
    this.file = path.join(dir, 'activity.jsonl');
    this.lines = [];
    try {
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        try {
          if (line) this.lines.push(JSON.parse(line));
        } catch {}
      }
    } catch {}
    if (this.lines.length > MOST) {
      this.lines = this.lines.slice(-MOST);
      fs.writeFileSync(this.file, this.lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    }
  }
  /** `who` is a name as it is now: the account may be gone later. */
  note(who, what) {
    const line = { t: Date.now(), who, what };
    this.lines.push(line);
    fs.appendFile(this.file, `${JSON.stringify(line)}\n`, () => {});
  }
  list() {
    return this.lines.slice(-300).reverse();
  }
}
