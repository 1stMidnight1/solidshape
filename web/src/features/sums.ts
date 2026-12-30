/** Works out what is typed in a number box, as the engine does: units, fractions of an inch, variables, brackets and functions. */

/** A number and the power of length it carries. Lengths in mm, angles in degrees. */
type Value = [n: number, power: number];
/** What a name stands for. */
export type Named = (name: string) => Value | undefined;
interface Token {
  t: 'n' | 'id' | 'op';
  s: string;
  n: number;
  from: number;
  to: number;
}

const UNIT: Record<string, Value> = {
  mm: [1, 1], cm: [10, 1], m: [1000, 1], um: [0.001, 1], µm: [0.001, 1], in: [25.4, 1], inch: [25.4, 1], ft: [304.8, 1], yd: [914.4, 1], km: [1e6, 1], mil: [0.0254, 1], nm: [1e-6, 1],
  deg: [1, 0], rad: [180 / Math.PI, 0],
};
const SIGNS: Record<string, string> = { '°': 'deg', '"': 'in', '″': 'in', "'": 'ft', '′': 'ft', '×': '*', '·': '*', '÷': '/', '−': '-', ';': ',' };
const turn = Math.PI / 180;
/** Functions of plain numbers. */
const PLAIN: Record<string, (n: number) => number> = {
  sin: (a) => Math.sin(a * turn), cos: (a) => Math.cos(a * turn), tan: (a) => Math.tan(a * turn), asin: (x) => Math.asin(x) / turn, acos: (x) => Math.acos(x) / turn, atan: (x) => Math.atan(x) / turn,
  exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
};
/** A size worked out in inches misses a whole number by a hair. */
const whole = (n: number) => (Math.abs(n - Math.round(n)) < 1e-12 * Math.max(1, Math.abs(n)) ? Math.round(n) : n);
const ROUND: Record<string, (n: number) => number> = { floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, round: (n) => Math.sign(n) * Math.round(Math.abs(n)) };
const COMPARE: Record<string, (a: number, b: number) => boolean> = { lt: (a, b) => a < b, le: (a, b) => a <= b, gt: (a, b) => a > b, ge: (a, b) => a >= b, eq: (a, b) => a === b, ne: (a, b) => a !== b };
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  /** For each open bracket, whether it holds what a function takes: a comma parts that. */
  const calls: boolean[] = [];
  for (let i = 0; i < text.length; ) {
    const at = (re: RegExp) => {
      re.lastIndex = i;
      return re.exec(text);
    };
    const from = i;
    const put = (t: Token['t'], s: string, n = 0) => out.push({ t, s, n, from, to: i });
    const space = at(/\s+/y);
    if (space) {
      i += space[0].length;
      continue;
    }
    const digits = at(/(?:\d+\.?\d*|\.\d+)/y)?.[0];
    if (digits) {
      const inCall = Boolean(calls.at(-1));
      i += digits.length;
      const comma = !inCall && /^\d+$/.test(digits) ? at(/,\d+/y)?.[0] ?? '' : '';
      i += comma.length;
      const e = at(/e[-+]?\d+/iy)?.[0] ?? '';
      i += e.length;
      let n = Number(digits + comma.replace(',', '.') + e);
      // “2 1/8” is one number.
      const part = /^\d+$/.test(digits) && !comma && !e && at(inCall ? /[ \t]+(\d+)\/(\d+)(?![\d.]|e[-+\d])/iy : /[ \t]+(\d+)\/(\d+)(?![\d.]|e[-+\d]|,\d)/iy);
      if (part && Number(part[1]) < Number(part[2])) {
        i += part[0].length;
        n += Number(part[1]) / Number(part[2]);
      }
      put('n', '', n);
      continue;
    }
    const name = at(/#?([\p{L}_µ][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*)/uy);
    if (name) {
      i += name[0].length;
      put('id', name[1]);
      continue;
    }
    const sign = own(SIGNS, text[i]) ?? text[i];
    i++;
    if (sign.length > 1) {
      put('id', sign);
      continue;
    }
    if (!'+-*/^(),%'.includes(sign)) throw 0;
    if (sign === '(') calls.push(out.at(-1)?.t === 'id');
    if (sign === ')') calls.pop();
    put('op', sign);
  }
  return out;
}

/** The value of an expression, or null if it has none. A bare number next to a length is in units of `mm`. */
export function valueOf(text: string, named: Named = () => undefined, mm = 1): Value | null {
  let toks: Token[] = [];
  let i = 0;
  const is = (s: string, k = i) => toks[k]?.t === 'op' && toks[k].s === s;
  const take = (s: string) => is(s) && Boolean(++i);
  const need = (s: string) => {
    if (!take(s)) throw 0;
  };
  const unitAt = (k: number) => toks[k]?.t === 'id' && own(UNIT, toks[k].s) !== undefined && !is('(', k + 1);
  const inches = (k: number) => toks[k]?.t === 'id' && (toks[k].s === 'in' || toks[k].s === 'inch');
  /** Both in the same units: a bare number takes those of the other. */
  const alike = ([a, p]: Value, [b, q]: Value): [number, number, number] => {
    if (p === q) return [a, b, p];
    if (!p) return [a * mm ** q, b, q];
    if (!q) return [a, b * mm ** p, p];
    throw 0;
  };
  const plain = ([n, p]: Value) => {
    if (p) throw 0;
    return n;
  };
  const times = ([a, p]: Value, [b, q]: Value): Value => [a * b, p + q];
  const power = ([n, p]: Value, e: Value): Value => [n ** plain(e), p * e[0]];
  const over = (a: Value, b: Value): Value => {
    if (!b[0]) throw 0;
    return [a[0] / b[0], a[1] - b[1]];
  };
  const mod = (x: Value, y: Value): Value => {
    const [a, b, p] = alike(x, y);
    if (!b) throw 0;
    return [whole(a / b) === Math.round(a / b) ? 0 : a - Math.abs(b) * Math.floor(a / Math.abs(b)), p];
  };

  const sum = (): Value => {
    let n = product();
    for (;;) {
      const minus = is('-');
      if (!take('+') && !take('-')) return n;
      const [a, b, p] = alike(n, product());
      n = [minus ? a - b : a + b, p];
    }
  };
  const product = (): Value => {
    let n = signed();
    for (;;) {
      if (take('*')) n = times(n, signed());
      else if (take('/')) n = over(n, signed());
      else if (take('%')) n = mod(n, signed());
      else if (i < toks.length && (toks[i].t !== 'op' || is('('))) n = times(n, signed());
      else return n;
    }
  };
  /** `glue`: a number takes the unit written after it, which it does not in an exponent. */
  const signed = (glue = true): Value => {
    if (take('-')) {
      const [n, p] = signed(glue);
      return [-n, p];
    }
    return take('+') ? signed(glue) : raised(glue);
  };
  /** Whether what starts here is divided by, past any signs. */
  const under = (k: number) => {
    while (is('+', k - 1) || is('-', k - 1)) k--;
    return is('/', k - 1);
  };
  const raised = (glue: boolean): Value => {
    const at = i;
    let n = single();
    if (glue && toks[at].t === 'n') {
      // “1/2 in” is half an inch. Under a division only when it is written closed up.
      const top = toks[at + 2];
      if (is('/') && top?.t === 'n' && unitAt(at + 3) && (!under(at) || (toks[at].to === toks[at + 1].from && toks[at + 1].to === top.from))) {
        i += 2;
        n = over(n, [top.n, 0]);
      }
      if (unitAt(i)) {
        const feet = toks[i].s === 'ft';
        n = times(n, raised(false));
        // 5' 3" is one length.
        if (feet && n[1] === 1 && toks[i]?.t === 'n' && inches(is('/', i + 1) && toks[i + 2]?.t === 'n' ? i + 3 : i + 1)) {
          const back = i;
          const more = raised(true);
          if (more[1] === 1) n = [n[0] + more[0], 1];
          else i = back;
        }
        return n;
      }
    }
    return take('^') ? power(n, signed(false)) : n;
  };
  const single = (): Value => {
    const t = toks[i++];
    if (!t) throw 0;
    if (t.t === 'n') return [t.n, 0];
    if (t.t === 'op') {
      if (t.s !== '(') throw 0;
      const n = sum();
      need(')');
      return n;
    }
    if (take('(')) {
      const args = [sum()];
      while (take(',')) args.push(sum());
      need(')');
      return call(t.s, args);
    }
    const n = /^(pi|PI)$/.test(t.s) ? ([Math.PI, 0] as Value) : own(UNIT, t.s) ?? named(t.s);
    if (!n) throw 0;
    return n;
  };
  const call = (f: string, args: Value[]): Value => {
    const [x, y, z] = args;
    const takes = { min: args.length, max: args.length, atan2: 2, hypot: 2, pow: 2, mod: 2, if: 3 }[f] ?? (own(COMPARE, f) ? 2 : 1);
    if (args.length !== takes) throw 0;
    const one = own(PLAIN, f);
    if (one) return [one(plain(x)), 0];
    const round = own(ROUND, f);
    if (round) return [round(whole(x[0] / mm ** x[1])) * mm ** x[1], x[1]];
    const compare = own(COMPARE, f);
    if (compare) {
      const [a, b] = alike(x, y);
      const same = Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
      return [Number(compare(same ? b : a, b)), 0];
    }
    if (f === 'min' || f === 'max')
      return args.reduce((s, v) => {
        const [a, b, p] = alike(s, v);
        return [Math[f](a, b), p];
      });
    if (f === 'sqrt') return [Math.sqrt(x[0]), x[1] / 2];
    if (f === 'abs') return [Math.abs(x[0]), x[1]];
    if (f === 'sign') return [Math.sign(x[0]), 0];
    if (f === 'pow') return power(x, y);
    if (f === 'mod') return mod(x, y);
    if (f === 'if') {
      const [a, b, p] = alike(y, z);
      return [plain(x) ? a : b, p];
    }
    const [a, b, p] = f === 'atan2' || f === 'hypot' ? alike(x, y) : [NaN, 0, 0];
    return f === 'atan2' ? [Math.atan2(a, b) / turn, 0] : [Math.hypot(a, b), p];
  };
  try {
    toks = tokensOf(text);
    const n = sum();
    return i === toks.length && Number.isFinite(n[0]) ? n : null;
  } catch {
    return null;
  }
}

/** The number alone: mm, degrees, or as many as it says. */
export const worth = (text: string, named?: Named, mm?: number): number | null => valueOf(text, named, mm)?.[0] ?? null;
/** The number of something that has no unit. */
export function numberOf(text: string): number | null {
  const v = valueOf(text);
  return v && !v[1] ? v[0] : null;
}
/** A length in mm; a bare number is in units of `mm`. */
export function lengthIn(text: string, mm: number, named?: Named): number | null {
  const v = valueOf(text, named, mm);
  return !v || (v[1] && v[1] !== 1) ? null : v[1] ? v[0] : v[0] * mm;
}
/** How many mm a unit of length is. */
export const mmIn = (unit: string) => own(UNIT, unit)?.[0] ?? 1;

/** What a variable of the design stands for, by the unit it has. */
export const namedIn =
  (params: Array<{ name: string; value?: number; unit?: string }>): Named =>
  (name) => {
    const p = params.find((x) => x.name === name);
    const unit = p?.unit ?? '';
    return p?.value == null ? undefined : [p.value, own(UNIT, unit)?.[1] ?? (/²$/.test(unit) ? 2 : /³$|^ml$/.test(unit) ? 3 : 0)];
  };

/** Is "1,000" a thousand or one? Better asked than guessed; the engine takes it for one. */
export const unclear = (text: string) => /(^|[^\d.,])[1-9]\d{0,2}(,\d{3})+(?![\d,])/.test(text) && !/\(|^\s*"/.test(text);
/** Refuses that. */
export function plain(text: string): string {
  if (unclear(text)) throw new Error('Enter the number without a comma, for example 1000 or 1.0.');
  return text;
}

/** Finishes what was typed: what has no unit gets that of its box. Null: not something that can be worked out. */
export function tidy(text: string, unit: string): string | null {
  const t = text.trim().replace(/#/g, '');
  if (!t) return null;
  if (unclear(t)) return null;
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return unit ? `${Number(t)} ${unit}` : String(Number(t));
  if (/^[-+]?(\d+\.?\d*|\.\d+)\s*(mm|cm|m|in|ft|deg|rad|°|")$/.test(t)) return t.replace(/^([-+]?[\d.]+)\s*/, '$1 ').replace('°', 'deg').replace('"', 'in');
  if (!/^[\p{L}\p{N}_\s.+\-*/()^,;%"″'′°×·÷−]+$/u.test(t) || !/[\p{L}\p{N}_)"″'′°]$/u.test(t)) return null;
  if (!unit || /[\p{L}_"″'′°]/u.test(t)) return t;
  return /^[-+]?(\d+[ \t]+)?\d+\/\d+$/.test(t) || /^[-+]?\d+,\d+$/.test(t) ? `${t} ${unit}` : `(${t}) ${unit}`;
}
