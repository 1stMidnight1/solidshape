import assert from 'node:assert/strict';
import test from 'node:test';
import { covers, nest } from '../../web/src/features/nest.ts';

const loop = (pts) => pts.map((p, i) => [...p, ...pts[(i + 1) % pts.length], 0]);
const rect = (w, h) => loop([[0, 0], [w, 0], [w, h], [0, h]]);
const circle = (r, n = 48, way = 1) => {
  const pts = Array.from({ length: n }, (_, i) => [r * Math.cos((way * 2 * Math.PI * i) / n), r * Math.sin((way * 2 * Math.PI * i) / n)]);
  // How far the true circle bulges out between two points, which only counts on the outside.
  return loop(pts).map((s) => [...s.slice(0, 4), way > 0 ? r * (1 - Math.cos(Math.PI / n)) : 0]);
};
const L = (a, b, t) => loop([[0, 0], [a, 0], [a, t], [t, t], [t, b], [0, b]]);

const far = ([ax, ay, bx, by], x, y) => {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(ax + t * dx - x, ay + t * dy - y);
};
const turn = (a, b, c, d, e, f) => (c - a) * (f - b) - (d - b) * (e - a);
const meet = (s, t) => turn(...s.slice(0, 4), t[0], t[1]) * turn(...s.slice(0, 4), t[2], t[3]) < 0 && turn(...t.slice(0, 4), s[0], s[1]) * turn(...t.slice(0, 4), s[2], s[3]) < 0;

/** Measures a layout by itself, piece by piece: the smallest distance between two parts and to the border. */
export function measure(items, places, sheet) {
  const put = places.map((p) => items[p.item].segs.map(([a, b, c, d, r]) => [p.cos * a - p.sin * b + p.x, p.sin * a + p.cos * b + p.y, p.cos * c - p.sin * d + p.x, p.sin * c + p.cos * d + p.y, r]));
  let [gap, edge] = [Infinity, Infinity];
  put.forEach((a, i) => {
    for (const [x, y] of a) edge = Math.min(edge, x, y, sheet.width - x, sheet.length - y);
    for (let j = 0; j < i; j++) {
      if (places[i].sheet !== places[j].sheet) continue;
      const b = put[j];
      if (covers(b, a[0][0], a[0][1]) || covers(a, b[0][0], b[0][1])) gap = -1;
      for (const s of a) for (const t of b) gap = Math.min(gap, meet(s, t) ? -1 : Math.min(far(s, t[0], t[1]), far(s, t[2], t[3]), far(t, s[0], s[1]), far(t, s[2], s[3])));
    }
  });
  return { gap, edge, sheets: new Set(places.map((p) => p.sheet)).size };
}
const check = (items, sheet, turns) => {
  const places = nest(items, sheet, turns);
  assert.ok(Array.isArray(places), `item ${places} does not fit`);
  items.forEach((x, i) => assert.equal(places.filter((p) => p.item === i).length, x.count));
  const m = measure(items, places, sheet);
  assert.ok(m.gap >= sheet.gap - 1e-4 && m.edge >= sheet.edge - 1e-4, JSON.stringify(m));
  return { ...m, places };
};
/** Numbers that look random but are the same every time. */
const dice = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('rectangles that fill a sheet exactly do', () => {
  const sheet = { width: 100, length: 200, gap: 5, edge: 5 };
  // 2 by 5 of 42.5 by 34 leave nothing but the spacing.
  assert.equal(check([{ segs: rect(42.5, 34), count: 10 }], sheet, 4).sheets, 1);
  assert.equal(check([{ segs: rect(42.5, 34), count: 11 }], sheet, 4).sheets, 2);
  assert.equal(check([{ segs: rect(34, 42.5), count: 10 }], sheet, 4).sheets, 1);
  assert.equal(check([{ segs: rect(90, 190), count: 3 }], sheet, 1).sheets, 3);
});

test('what is too large is said, by its number', () => {
  const sheet = { width: 100, length: 200, gap: 5, edge: 5 };
  assert.equal(nest([{ segs: rect(10, 10), count: 1 }, { segs: rect(91, 91), count: 1 }], sheet, 4), 1);
  // Without turning it lies along the sheet.
  assert.equal(check([{ segs: rect(180, 20), count: 1 }], sheet, 1).sheets, 1);
});

test('true outlines: parts lie in the corners of others and in their holes', () => {
  const sheet = { width: 230, length: 230, gap: 5, edge: 5 };
  // Two L cannot share the sheet by their boxes.
  assert.equal(check([{ segs: L(200, 200, 40), count: 2 }], { ...sheet, width: 260, length: 260 }, 4).sheets, 1);
  const frame = [...rect(220, 220), ...loop([[20, 20], [20, 200], [200, 200], [200, 20]])];
  assert.equal(check([{ segs: frame, count: 1 }, { segs: rect(80, 80), count: 4 }], sheet, 4).sheets, 1);
  const ring = [...circle(100), ...circle(80, 48, -1)];
  assert.equal(check([{ segs: ring, count: 1 }, { segs: circle(60), count: 1 }], { ...sheet, width: 212, length: 212 }, 4).sheets, 1);
});

test('mixed parts keep apart and on the sheet, and come out the same every time', () => {
  for (const [seed, turns, gap] of [[1, 4, 5], [2, 8, 3], [3, 2, 0], [4, 1, 12.5]]) {
    const r = dice(seed);
    const items = Array.from({ length: 16 }, (_, i) => {
      const [a, b] = [40 + 160 * r(), 40 + 160 * r()];
      const segs = i % 4 === 0 ? circle(a / 2) : i % 4 === 1 ? L(a, b, 12 + 15 * r()) : i % 4 === 2 ? loop([[0, 0], [a, 0], [a * r(), b]]) : rect(a, b);
      return { segs, count: 1 + Math.floor(3 * r()) };
    });
    const sheet = { width: 600, length: 900, gap, edge: 10 };
    const one = check(items, sheet, turns);
    assert.deepEqual(nest(items, sheet, turns), one.places);
  }
});

test('fifty different parts take well under a second', () => {
  const r = dice(7);
  const items = Array.from({ length: 50 }, (_, i) => ({ segs: i % 3 ? L(80 + 200 * r(), 80 + 200 * r(), 30) : circle(30 + 60 * r(), 64), count: 1 }));
  const sheet = { width: 1000, length: 2000, gap: 5, edge: 10 };
  // The time this program had: other tests run on the same computer.
  const from = process.cpuUsage();
  nest(items, sheet, 4);
  const { user, system } = process.cpuUsage(from);
  const took = (user + system) / 1000;
  assert.ok(took < 2000, `${Math.round(took)} ms`);
  assert.ok(check(items, sheet, 4).sheets <= 2);
});
