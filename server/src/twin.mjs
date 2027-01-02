/**
 * The second engine as a living copy of the first.
 *
 * Every change to the document is made in both engines at the same time, so the copy is up to date the
 * moment a preview is wanted. A preview is run on the copy and taken back with undo before the next one.
 * Files are written from the copy too, so nobody waits for that.
 *
 * The two are compared before the copy is used. If they ever differ, the copy loads the document afresh.
 */
import { marksOf } from './cache.mjs';
import { WHOLE } from './solidcraft-bridge.mjs';

/** Thrown when the copy was no longer the same design. Asking again loads it afresh. */
export const OUT_OF_STEP = new Error('The preview engine has to load the document again. Try once more.');

const UNDO = ['edit.undo', {}];
const REDO = ['edit.redo', {}];
export const LOOK = [WHOLE, ['model.body_features', {}], ['model.threads', {}], ['appearance.list', {}]];
/** Changes that make no new feature. */
const NO_NEW = /^(edit|body|parameters|document|material|selection|appearance)\.|^(occurrence\.(move|drag|ground|enable)|joint\.(edit|drive|reach|limits|delete)|component\.rename)$|^timeline\.(rename|delete|suppress|edit|redefine|group|ungroup|rename_group|move_many|reorder|roll_to)$/;
const signature = (d) =>
  JSON.stringify([
    d.timeline.map((t) => [t.id, t.name, t.suppressed, t.rolled_back, Boolean(t.error)]),
    d.params?.map((p) => [p.name, p.expression]),
    d.bodies?.map((b) => b.name),
    d.sketches?.map((s) => [s.id, s.name, s.curves, s.dof]),
    d.active_sketch,
    d.marker,
    d.units,
  ]);

/** The colors of parts and faces, which the design does not tell. */
const paintOf = (list) => JSON.stringify([list.bodies, list.faces].map((all) => Object.entries(all ?? {}).map((one) => JSON.stringify(Array.isArray(all) ? one[1] : one)).sort()));

export class Twin {
  /** `save` writes the document from the main engine into `file` for the copy to load. */
  constructor(main, copy, file, save, rests = () => false) {
    // While `rests` says so nobody asks for previews, and the copy does nothing.
    Object.assign(this, { main, copy, file, save, rests });
    this.forget();
    main.mirror = (steps) => this.follow(steps);
  }
  /** How often the copy was told to load the document, the load it stands on now, and the last one that is no use any more. */
  loads = 0;
  now = 0;
  spoiled = 0;
  /** The load after which it was lent to something that leaves another design in it. */
  lent = 0;
  /** Whether what is asked of the copy from now on finds the document there. */
  get ok() {
    return this.loads > this.spoiled && this.loads > this.lent;
  }

  /** The copy has to load the document before it is used again. */
  forget() {
    this.spoiled = this.loads;
    this.clear();
  }
  clear() {
    /** Undo steps between the copy and the document: { position, steps } of a dialog that rolled it back, and of the preview after that. */
    this.rolled = null;
    this.left = 0;
    /** The sketch that is open in the document and was finished here for a preview. That is no step to undo. */
    this.shut = null;
    /** What a preview left in the copy: { steps, revision }. */
    this.standing = null;
    /** Previews used up feature numbers, so the two engines would number the next feature differently. */
    this.ahead = false;
    this.alias = new Map();
    /** The revision of the document the copy was compared with. */
    this.at = null;
    /** What the copy answered about the document at that revision: { at, memo, looks }. Undo brings back a design whose answers are known. */
    this.known = null;
  }

  /** Jobs under way in the copy that change it. */
  busy = 0;
  count(job) {
    this.busy++;
    const end = () => void this.busy--;
    job.then(end, end);
    return job;
  }

  /** Milliseconds it last took to take away what a preview left, for a job that puts it back. */
  shift = 0;

  /** Both have just opened the same file. */
  opened = false;

  /** The last preview that became part of the document: { first, mark }, its feature and that one's mark here. */
  taken = null;

  /** The highest feature number either engine is known to have given. */
  top = 0;
  saw(id) {
    this.top = Math.max(this.top, id);
  }
  seen(design) {
    for (const t of design.timeline || []) this.top = Math.max(this.top, t.id);
  }

  /** Called when the main engine starts on some changes. Gives what to call when it is done with them. */
  follow(steps) {
    const { main, copy } = this;
    if (this.rests()) {
      this.spoiled = this.loads;
      this.opened = false;
      return null;
    }
    const opens = /^(doc\.open|file\.new)$/.test(steps[0][0]);
    this.opened = opens;
    if (opens) {
      this.clear();
      this.loads++;
      this.top = 0;
    }
    if (!this.ok) return null;
    const mine = this.loads;
    const drawing = main.loaded?.open != null && /^(sketch|edit)\./.test(steps[0][0]);
    // The preview that is standing is the very change being made.
    const taken = this.standing && !this.busy && steps.length === 1 && this.rolled == null && this.standing.revision === main.revision && this.standing.steps === JSON.stringify(steps[0]) ? this.standing : null;
    let number = null;
    if (taken) {
      number = taken.start - 1;
      this.taken = taken;
    } else if (this.taken && steps.some(([, p]) => p?.feature === this.taken.first) && !/rename$/.test(steps[0][0])) this.taken = null;
    if (!taken && this.ahead && !drawing && !NO_NEW.test(steps[0][0])) number = this.top = this.top + 50;
    // A preview of a changed feature had no number of its own, but others before it may have.
    if (number != null) this.ahead = steps[0][0] === 'timeline.redefine';
    this.standing = null;
    // What takes no time is done after the answer is out, so that the two do not get in each other's way.
    let go;
    // Closing a sketch works out everything after it, which both do side by side.
    const answered = (drawing && steps[0][0] !== 'sketch.finish') || /^(edit|body|timeline\.rename)/.test(steps[0][0]) ? new Promise((r) => (go = r)) : null;
    const job = this.count(copy.runSerial(async () => {
      await answered;
      if (opens) this.now = mine;
      if (this.spoiled >= mine) return -1;
      if (taken) {
        this.left = 0;
        return 1;
      }
      // Previews that were still under way when this was asked for have left something meanwhile.
      if (opens) Object.assign(this, { left: 0, rolled: null, standing: null, shut: null });
      else await this.back();
      if (number != null) await copy.renumber(number);
      return copy.run(steps, { also: drawing ? [] : LOOK }).then(
        () => copy.done,
        () => 0
      );
    }));
    return {
      // An empty design starts at 1 by itself.
      before: number ? () => main.renumber(number) : null,
      after: (done) => {
        if (go) setTimeout(go, 3);
        job.then(
          (n) => n !== done && this.drop('it did something else', mine),
          () => this.drop('it stopped', mine)
        );
      },
    };
  }
  /** Does something and tells how many undo steps that was. The engine keeps 100 or so and then counts no further. */
  async counted(work) {
    const was = await this.copy.inspect();
    const result = await work();
    const now = await this.copy.inspect();
    const steps = now.undo > was.undo ? now.undo - was.undo : signature(was) === signature(now) ? 0 : null;
    return { result, steps };
  }
  /** A preview of several steps. */
  async build(work) {
    this.ahead = true;
    const { result, steps } = await this.counted(work);
    if (steps == null) this.drop('it is not known how much to take back');
    this.left = steps ?? 0;
    return result;
  }
  /** What it holds since `load` is no use any more. A load that is still to come helps. */
  drop(why, load = this.now) {
    if (load > this.spoiled && process.env.SOLIDSHAPE_DEBUG) console.warn('[Twin]', why);
    this.spoiled = Math.max(this.spoiled, load);
  }

  /** The answers of the copy as it is now, for when it is like this again. Shapes are remembered elsewhere. */
  remember() {
    return { at: this.at, memo: new Map([...this.copy.memo].filter(([k]) => !/^(model\.(mesh|faces|edges)|inspect)/.test(k))), looks: this.copy.looks };
  }
  recall({ memo, looks }) {
    this.copy.memo = new Map(memo);
    this.copy.looks = looks;
  }

  /** Takes back what previews left. With `rolled` only as far as the dialog's place in the feature list. */
  async back(toRolled = false) {
    const steps = this.left + (toRolled ? 0 : this.rolled?.steps ?? 0);
    const known = !this.shut && !(toRolled && this.rolled) && this.known?.at === this.at ? this.known : null;
    try {
      if (steps) await this.copy.run(Array(steps).fill(UNDO), { also: known ? [] : LOOK, all: true });
      if (steps && known) this.recall(known);
    } catch (e) {
      this.drop(`${steps} steps could not be taken back: ${e.message}`);
      throw OUT_OF_STEP;
    }
    this.left = 0;
    this.standing = null;
    if (toRolled) return;
    this.rolled = null;
    if (this.shut != null) await this.copy.run([['sketch.edit', { sketch: this.shut }]], { also: LOOK });
    this.shut = null;
  }
  /** A feature would finish the open sketch, so that is done first. */
  async shutSketch(sketch) {
    if (sketch == null || this.shut != null) return;
    await this.back();
    await this.copy.run([['sketch.finish', {}]], { also: LOOK });
    this.shut = sketch;
  }

  /**
   * Runs something on the copy as the document is now. Call it from a job of the main engine, which need not wait
   * for it: gives { done }, a promise. `first` is told of the design while that job goes on. With `keep` what a preview left stays, for the
   * next preview to deal with; with `aside` it is taken back and put there again afterwards. `reads` says that nothing is changed,
   * `lend` that something else is in the copy afterwards. Whoever comes next then loads the document again.
   */
  async start(fn, { keep = false, reads = false, aside = false, lend = false, first = null } = {}) {
    const design = await this.main.inspect();
    // In a sketch no colors change, and asking would take time.
    const looks = design.active_sketch == null ? await this.main.execute('appearance.list', {}).catch(() => null) : null;
    const paint = looks && paintOf(looks);
    first?.(design);
    this.seen(design);
    const load = !this.ok;
    if (load) {
      await this.save();
      this.clear();
      this.loads++;
    }
    const mine = this.loads;
    if (lend) this.lent = mine;
    const done = this.copy.runSerial(async () => {
      if (load) {
        this.now = mine;
        // What was still under way when this was asked for may have left something.
        this.clear();
        await this.copy.execute('doc.open', { path: this.file });
        // A file does not tell that a sketch is open.
        if (design.active_sketch != null && (await this.copy.inspect()).active_sketch !== design.active_sketch) await this.copy.run([['sketch.edit', { sketch: design.active_sketch }]], { also: LOOK });
        this.ahead = true;
      }
      const { left, rolled, standing, shut } = this;
      const steps = aside && shut == null && !load && this.at === design.revision ? left + (rolled?.steps ?? 0) : 0;
      const shown = steps ? this.remember() : null;
      const t0 = performance.now();
      if (!keep || load || this.at !== design.revision) {
        if (!load) await this.back();
        const own = await this.copy.inspect();
        // Just loaded, it has the colors that are in the file.
        const faded = !load && paint && own.active_sketch == null && paintOf(await this.copy.execute('appearance.list', {})) !== paint;
        if (this.spoiled >= mine || faded || signature(own) !== signature(design)) {
          this.top += 1000;
          this.drop(faded ? 'its colors differ' : 'it differs');
          if (process.env.SOLIDSHAPE_DEBUG) {
            const [a, b] = [signature(own), signature(design)];
            const i = [...a].findIndex((c, k) => c !== b[k]);
            console.warn(a.slice(Math.max(0, i - 60), i + 80), '\n', b.slice(Math.max(0, i - 60), i + 80));
          }
          throw OUT_OF_STEP;
        }
        this.at = design.revision;
        const marks = marksOf(this.copy, own);
        for (const [id, mark] of marksOf(this.main, design)) this.alias.set(marks.get(id), mark);
        this.known = this.remember();
      }
      this.shift = steps ? performance.now() - t0 : 0;
      const result = await fn(design);
      const good = !lend && this.spoiled < mine;
      if (good && !this.left && !this.rolled && !this.shut) this.known = this.remember();
      if (steps && good) {
        await this.copy.run(Array(steps).fill(REDO));
        if (this.copy.done === steps) {
          Object.assign(this, { left, rolled, standing });
          this.recall(shown);
        }
        else this.drop('a preview could not be put back');
      }
      return result;
    });
    if (!reads) this.count(done);
    done.catch(() => {});
    return { done };
  }

  /** The same from inside a job of the main engine, which waits for it. */
  async wait(fn, options) {
    for (let again = 0; ; again++) {
      try {
        return await (await this.start(fn, options)).done;
      } catch (e) {
        if (e !== OUT_OF_STEP || again > 1) throw e;
      }
    }
  }
  /** The same from anywhere else. The main engine goes on with its work meanwhile. */
  async use(fn, options) {
    for (let again = 0; ; again++) {
      try {
        const { done } = await this.main.runSerial(() => this.start(fn, options));
        return await done;
      } catch (e) {
        if (e !== OUT_OF_STEP || again > 1) throw e;
      }
    }
  }

  /** Stands before the feature at `position`, as its dialog sees the model; null for the end. */
  async stand(position) {
    if (position == null ? !this.rolled : this.rolled?.position === position) return this.back(true);
    await this.back();
    if (position == null) return;
    const { steps } = await this.counted(() => this.copy.run([['timeline.roll_to', { position }]], { also: LOOK }));
    this.rolled = { position, steps: steps ?? 1 };
  }

  /** Runs one command as a preview, in one message with what stands in its way. */
  async show(step, position, also) {
    const { copy } = this;
    if (position == null ? this.rolled : this.rolled?.position !== position) await this.stand(position);
    const undo = Array(this.left).fill(UNDO);
    this.standing = null;
    this.ahead = true;
    // Should it fail, only the undoing was done.
    this.left = 0;
    const result = await copy.run([...undo, step], { also: [...LOOK, ...also], all: true });
    this.left = 1;
    const design = await copy.inspect();
    this.seen(design);
    this.saw(result?.joint ?? 0);
    this.standing = { steps: JSON.stringify(step), revision: this.at, first: result?.feature ?? null };
    // A linked design gets numbers for its component and its place before the one of its feature.
    this.standing.start = result?.component != null ? Math.min(result.component, this.standing.first) : this.standing.first;
    if (this.standing.first == null) this.standing = null;
    else this.standing.mark = this.marks(copy, design).get(result.feature);
    return result;
  }

  /** A name for a build of a feature that means the same in both engines. */
  marks(br, design) {
    const own = marksOf(br, design);
    if (br !== this.copy) return own;
    return new Map([...own].map(([id, mark]) => [id, this.alias.get(mark) ?? `T:${mark}`]));
  }
}
