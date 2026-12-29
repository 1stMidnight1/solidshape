/**
 * What the engine answered about the design at each undo step, so that undo and redo need not ask again.
 *
 * Undo brings a design back exactly as it was, so the answers of that step hold again. Steps are counted along
 * with the engine. Where that is not possible, everything is forgotten.
 */
const ABOUT = ['parameters.list{}', 'config.table{}', 'timeline.inspect{"features":"all"}', 'model.body_features{}', 'model.threads{}', 'appearance.list{}'];
/** Answers about this many features are kept in all, but always those of a few steps. */
const ROOM = 20000;
const FEW = 6;

/** The design without what differs each time it is asked for. */
const print = ({ undo, redo, revision, dirty, selection, path, name, ...design }) => JSON.stringify(design);

export class Trail {
  constructor() {
    this.forget();
  }
  forget() {
    /** Step -> { whole, answers }. */
    this.steps = new Map();
    this.at = 0;
    /** Undo steps the engine had after the last change; null when that is not known. */
    this.depth = null;
  }

  /** Called before a change, with the design as it is and the answers about it so far. */
  note(whole, memo) {
    if (!whole || this.depth == null || whole.undo !== this.depth) return;
    const answers = ABOUT.filter((k) => memo.get(k) != null).map((k) => [k, memo.get(k)]);
    this.steps.set(this.at, { whole, answers });
    const most = Math.max(FEW, Math.floor(ROOM / (whole.timeline.length + 1)));
    if (this.steps.size > most) this.steps.delete([...this.steps.keys()].reduce((a, b) => (Math.abs(b - this.at) > Math.abs(a - this.at) ? b : a)));
  }

  /** Called after it, with the design `before` and now. `travels`: it was undo or redo. */
  move(before, whole, travels) {
    let by = whole ? whole.undo - (this.depth ?? NaN) : NaN;
    // The engine keeps 200 steps and drops the first for each new one. That there was one shows in the design.
    if (!travels && by === 0 && whole.undo >= 200) by = before && print(before) !== print(whole) ? 1 : 0;
    // A change that is no undo step leaves the others as they are.
    else if (!travels && by === 0 && before && before.undo === whole.undo && before.redo === whole.redo) return void this.steps.delete(this.at);
    if (!(travels ? by : by > 0)) this.forget();
    else {
      this.at += by;
      if (!travels) for (const k of this.steps.keys()) if (k >= this.at) this.steps.delete(k);
    }
    this.depth = whole?.undo ?? null;
  }

  /** Called instead of it when the engine refused. Steps are counted on, but near the most it keeps that would not be certain. */
  refused() {
    if (this.depth == null || this.depth > 190) this.forget();
    else this.steps.delete(this.at);
  }

  /** The answers that hold again. */
  recall(whole) {
    const step = this.steps.get(this.at);
    return step && print(step.whole) === print(whole) ? step.answers : [];
  }
}
