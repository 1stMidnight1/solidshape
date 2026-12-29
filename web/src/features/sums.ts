/** Works out what is typed in a number box, as the engine does: units, variables, brackets and functions. */

/** Lengths in mm, angles in degrees. */
const UNIT: Record<string, number> = {
  mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4, ft: 304.8, '"': 25.4, deg: 1, '°': 1, rad: 180 / Math.PI,
};
const turn = Math.PI / 180;
const CALLS: Record<string, (...n: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, pow: Math.pow, exp: Math.exp, ln: Math.log, log: Math.log10,
  sin: (a) => Math.sin(a * turn), cos: (a) => Math.cos(a * turn), tan: (a) => Math.tan(a * turn),
  asin: (x) => Math.asin(x) / turn, acos: (x) => Math.acos(x) / turn, atan: (x) => Math.atan(x) / turn, atan2: (y, x) => Math.atan2(y, x) / turn,
};
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

/** The value of an expression, or null if it has none. `variable` gives the value of a name. */
export function worth(text: string, variable: (name: string) => number | undefined): number | null {
  const parts = text.match(/(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|#?[a-z_]\w*|[-+*/^(),"°]|\S/gi) || [];
  let i = 0;
  const take = (t: string) => parts[i] === t && Boolean(++i);
  const need = (t: string) => {
    if (!take(t)) throw 0;
  };
  const sum = (): number => {
    let n = product();
    for (;;) {
      if (take('+')) n += product();
      else if (take('-')) n -= product();
      else return n;
    }
  };
  const product = (): number => {
    let n = signed();
    for (;;) {
      if (take('*')) n *= signed();
      else if (take('/')) n /= signed();
      else return n;
    }
  };
  const signed = (): number => (take('-') ? -signed() : take('+') ? signed() : power());
  const power = (): number => {
    const n = single();
    return take('^') ? n ** signed() : n;
  };
  const single = (): number => {
    const t = parts[i++];
    if (t === undefined) throw 0;
    let n: number;
    if (t === '(') {
      n = sum();
      need(')');
    } else if (/^[\d.]/.test(t)) n = Number(t);
    else {
      const call = parts[i] === '(' ? own(CALLS, t) : undefined;
      if (call) {
        i++;
        const args = [sum()];
        while (take(',')) args.push(sum());
        need(')');
        n = call(...args);
      } else {
        const v = variable(t.replace(/^#/, '')) ?? (t.toLowerCase() === 'pi' ? Math.PI : undefined);
        if (v === undefined) throw 0;
        n = v;
      }
    }
    const u = own(UNIT, parts[i] ?? '');
    if (u === undefined) return n;
    i++;
    return n * u;
  };
  try {
    const n = sum();
    return i === parts.length && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
