import assert from 'node:assert/strict';
import test from 'node:test';
import { bore, boreReach, dxf, gear, points } from '../../web/src/features/gear.ts';
import { startServer } from './run.mjs';

const RAD = Math.PI / 180;
const plain = { teeth: 25, module: 1, pressure: 20 * RAD, dedendum: 1.25, fillet: 1 / 3, backlash: 0, root: 0, tip: 0, turn: 0 };
const make = (more = {}) => {
  const g = gear({ ...plain, ...more });
  assert.equal(typeof g, 'object', g);
  return g;
};
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b} ± ${by}`);
const area = (pts) => pts.reduce((s, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return s + (x * v - y * u) / 2; }, 0);
const inv = (a) => Math.tan(a) - a;
/** Half the angle the first tooth takes at a radius; it points along x. */
function halfTooth(pts, r) {
  for (let i = 0; i < pts.length; i++) {
    const [p, q] = [pts[i], pts[(i + 1) % pts.length]];
    const [a, b] = [Math.hypot(...p), Math.hypot(...q)];
    if (p[0] < 0 || Math.atan2(q[1], q[0]) < 0 || !(a >= r && b < r)) continue;
    const t = (a - r) / (a - b);
    return Math.atan2(p[1] + (q[1] - p[1]) * t, p[0] + (q[0] - p[0]) * t);
  }
}
/** How deep a point lies inside an outline, 0 outside of it. */
function depthIn([x, y], pts) {
  let inside = false;
  for (let i = 0; i < pts.length; i++) {
    const [[a, b], [c, d]] = [pts[i], pts[(i + 1) % pts.length]];
    if (b > y !== d > y && x < a + ((y - b) * (c - a)) / (d - b)) inside = !inside;
  }
  if (!inside) return 0;
  let off = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [[a, b], [c, d]] = [pts[i], pts[(i + 1) % pts.length]];
    const l = (c - a) ** 2 + (d - b) ** 2;
    const t = l ? Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / l)) : 0;
    off = Math.min(off, Math.hypot(a + (c - a) * t - x, b + (d - b) * t - y));
  }
  return off;
}

test('diameters and tooth thickness are those of the standard', () => {
  for (const [teeth, module, deg] of [[12, 2, 20], [17, 1, 20], [25, 1, 20], [40, 0.5, 14.5], [100, 3, 25], [250, 1, 20]]) {
    const g = make({ teeth, module, pressure: deg * RAD });
    const pts = points(g.outline, 40);
    const far = pts.map((p) => Math.hypot(...p));
    near(g.pitch, teeth * module, 1e-9);
    near(2 * Math.max(...far), (teeth + 2) * module, 1e-6 * module);
    near(2 * Math.min(...far), (teeth - 2.5) * module, 1e-3 * module);
    near(g.base, teeth * module * Math.cos(deg * RAD), 1e-9);
    near(2 * halfTooth(pts, g.pitch / 2) * (g.pitch / 2), (Math.PI * module) / 2, 2e-4 * module);
    // The flanks are involutes of the base circle.
    const from = Math.max(g.base / 2, g.pitch / 2 - 0.5 * module);
    for (let i = 1; i < 9; i++) {
      const r = from + ((g.tip / 2 - from) * i) / 9;
      near(r * halfTooth(pts, r), r * (Math.PI / 2 / teeth + inv(deg * RAD) - inv(Math.acos(g.base / 2 / r))), 2e-4 * module);
    }
  }
});

test('the outline is one closed loop without crossings', () => {
  for (const more of [{}, { teeth: 4 }, { teeth: 7 }, { teeth: 17, fillet: 0 }, { teeth: 60, fillet: Infinity }, { teeth: 30, turn: 1 }]) {
    const { outline, root, tip } = make(more);
    const ends = outline.map((c) => ('arc' in c ? c.arc : [c.cubic[0], c.cubic.at(-1)]));
    ends.forEach(([, b], i) => near(Math.hypot(b[0] - ends[(i + 1) % ends.length][0][0], b[1] - ends[(i + 1) % ends.length][0][1]), 0, 1e-9));
    const pts = points(outline, 5);
    const a = area(pts);
    assert.ok(a > (Math.PI * root ** 2) / 4 && a < (Math.PI * tip ** 2) / 4);
    for (let i = 0; i < pts.length / 4; i++)
      for (let j = i + 2; j < pts.length - 1; j++) {
        const [p, q, u, v] = [pts[i], pts[i + 1], pts[j], pts[j + 1]];
        const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        assert.ok(!(side(p, q, u) * side(p, q, v) < -1e-18 && side(u, v, p) * side(u, v, q) < -1e-18), `${JSON.stringify(more)} crosses itself`);
      }
  }
});

test('two gears at the right distance touch and do not overlap', () => {
  for (const [z, w, more] of [[25, 25], [17, 40], [12, 12], [8, 30], [5, 13], [12, 100], [20, 31, { pressure: 14.5 * RAD }], [18, 45, { fillet: 0 }], [25, 30, { fillet: Infinity }], [16, 24, { fillet: 0.25, dedendum: 1.157 }], [16, 24, { backlash: 0.1 }]]) {
    let [deep, gap] = [0, Infinity];
    for (let k = 0; k < 5; k++) {
      const turn = ((2 * Math.PI) / z) * (k / 5);
      const a = points(make({ ...more, teeth: z, turn }).outline, 6);
      // The other one turns against it, a space towards the first gear's tooth.
      const b = points(make({ ...more, teeth: w, turn: Math.PI + Math.PI / w - (turn * z) / w }).outline, 6).map(([x, y]) => [x + (z + w) / 2, y]);
      const [na, nb] = [a, b].map((s) => s.filter(([x, y]) => Math.abs(x - z / 2) < 1.5 && Math.abs(y) < 8));
      for (const p of na) deep = Math.max(deep, depthIn(p, b));
      for (const p of nb) deep = Math.max(deep, depthIn(p, a));
      for (const p of na) for (const q of nb) gap = Math.min(gap, Math.hypot(p[0] - q[0], p[1] - q[1]));
    }
    assert.ok(deep < 1e-3, `${z} and ${w} teeth overlap by ${deep}`);
    assert.ok(gap < (more?.backlash ? 0.15 : 0.05), `${z} and ${w} teeth stay ${gap} apart`);
  }
});

test('few teeth are undercut, and a larger fillet leaves more', () => {
  const g = make({ teeth: 8 });
  const pts = points(g.outline, 60);
  // An undercut tooth is thinner below the base circle than on it.
  assert.ok(halfTooth(pts, g.base / 2 - 0.35) * (g.base / 2 - 0.35) < halfTooth(pts, g.base / 2 + 0.1) * (g.base / 2 + 0.1));
  const size = (fillet) => area(points(make({ fillet }).outline, 20));
  assert.ok(size(0) < size(0.25) && size(0.25) < size(1 / 3) && size(1 / 3) < size(Infinity));
});

test('offsets change what they name', () => {
  const g = make({ root: 0.2, tip: -0.3, backlash: 0.1 });
  near(g.root, 22.7, 1e-9);
  near(g.tip, 26.7, 1e-9);
  near(2 * halfTooth(points(g.outline, 40), 12.5) * 12.5, Math.PI / 2 - 0.1, 2e-4);
  near(make({ dedendum: 1.157 }).root, 25 - 2 * 1.157, 1e-9);
});

test('what cannot be made is said', () => {
  for (const [more, what] of [
    [{ teeth: 3 }, /from 4 to 250/], [{ teeth: 251 }, /from 4 to 250/], [{ teeth: 12.5 }, /whole/], [{ teeth: NaN }, /whole/], [{ module: 0 }, /more than 0/], [{ module: NaN }, /more than 0/],
    [{ pressure: 40 * RAD }, /pressure angle/], [{ teeth: 4, pressure: 30 * RAD }, /pointed/], [{ pressure: 33 * RAD }, /room|pointed/], [{ backlash: 2 }, /backlash/], [{ root: 3 }, /root diameter/], [{ tip: -2 }, /tip diameter/], [{ root: -23 }, /root|room/],
  ])
    assert.match(String(gear({ ...plain, ...more })), what);
  // Whatever is typed, the answer is a gear or a sentence.
  for (let teeth = 4; teeth < 40; teeth++) for (let deg = 5; deg <= 35; deg += 2.5) for (const fillet of [0, 1 / 3, Infinity]) assert.doesNotThrow(() => gear({ ...plain, teeth, pressure: deg * RAD, fillet }));
});

test('a bore with a keyway', () => {
  assert.deepEqual(bore(10), [{ circle: 5 }]);
  const pts = points(bore(10, { width: 3, depth: 1.4 }), 2000);
  near(Math.max(...pts.map((p) => p[1])), 6.4, 1e-9);
  const cap = 25 * Math.asin(0.3) - 1.5 * Math.sqrt(25 - 2.25);
  near(area(pts), 25 * Math.PI + 3 * (6.4 - Math.sqrt(25 - 2.25)) - cap, 1e-3);
  near(boreReach(10, { width: 3, depth: 1.4 }), Math.hypot(1.5, 6.4), 1e-9);
  assert.match(bore(0), /more than 0/);
  assert.match(bore(10, { width: 10, depth: 1 }), /wider/);
});

test('the drawing holds every curve once', () => {
  const g = make();
  const text = dxf([...g.outline, ...bore(10)]);
  const n = (what) => text.split('\n').filter((l) => l === what).length;
  assert.deepEqual([n('ARC'), n('SPLINE'), n('CIRCLE')], [50, 100, 1]);
  assert.ok(!/NaN|Infinity|e-/.test(text));
});

test('the engine builds it, and a change keeps the faces that later features are on', async () => {
  const s = await startServer();
  try {
    await s.create('Gear');
    const g = make({ teeth: 12 });
    const face = area(points([...g.outline], 40)) - 9 * Math.PI;
    const body = async () => (await s.run('inspect.measure')).result.bodies[0];
    // Half of it, and its mirror image: the body of the second hidden step is known as "@1!".
    const job = (depth) => ({
      before: [
        { command: 'sketch.create', params: { plane: 'XY' }, draw: [{ command: 'sketch.insert_dxf', params: { text: dxf([...g.outline, ...bore(6)]) } }] },
        { command: 'solid.extrude', params: { sketch: '@0', distance: depth / 2, direction: 'positive', operation: 'new_body' } },
      ],
    });
    const mirror = (depth) => ({ bodies: ['@1!'], plane: { origin: [0, 0, depth / 2], normal: [0, 0, 1] }, combine: true });
    const made = await s.feature('solid.mirror', mirror(8), job(8));
    let b = await body();
    near(b.volume_mm3, face * 8, 0.01);
    assert.ok(b.closed);
    near(b.bbox.max[0], 7, 1e-6);
    await s.feature('solid.chamfer', { body: b.name, edges: [[3, 0, 0]], distance: 0.5 });
    const cut = face * 8 - (await body()).volume_mm3;
    const { state } = await s.feature('solid.mirror', mirror(10), { ...job(10), editing: made.result.feature });
    assert.deepEqual(state.timeline.filter((t) => t.error), []);
    b = await body();
    near(b.volume_mm3, face * 10 - cut, 0.01);
    // What cannot be built leaves everything as it was.
    await assert.rejects(s.feature('solid.mirror', { ...mirror(12), bodies: ['Nothing'] }, { ...job(12), editing: made.result.feature }));
    near((await body()).volume_mm3, b.volume_mm3, 1e-6);
    // Made in another way, it is still the same part.
    await s.run('body.rename', { body: b.name, name: 'Wheel' });
    await s.feature('solid.extrude', { sketch: '@0', distance: 10, direction: 'positive', operation: 'new_body' }, { before: job(10).before.slice(0, 1), editing: made.result.feature });
    assert.equal((await body()).name, 'Wheel');
  } finally {
    await s.stop();
  }
});
