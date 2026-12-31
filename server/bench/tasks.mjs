/**
 * What the models are asked. `ref` builds the same by hand, `volume` is worked out on paper to check that.
 * `before` is what the document holds already, `set` changes variables afterwards: the part has to follow.
 * `final` ones are only for the last comparison, so that nothing is tuned to them.
 */
const PI = Math.PI;
const region = (sketch, ...at) => at.map((p) => `region:${sketch}@${p}`);
const upright = { kind: 'edge', part: 'Part 1', direction: 'z', shape: 'line' };

/** Shorthands for building by hand. */
export const hand = (use) => {
  let n = 0;
  const h = {
    use,
    sketch: async (on, steps) => {
      const name = `K${++n}`;
      await use('create_sketch', { on, name, steps });
      return name;
    },
    feature: (type, options, selections, name) => use('add_feature', { type, options, selections, ...(name && { name }) }),
    extrude: (profiles, depth, options = {}) => h.feature('extrude', { depth, ...options }, { profiles }),
    cut: (profiles, options = {}) => h.feature('extrude', { op: 'remove', end: 'all', ...(options.end ? {} : { symmetric: true }), ...options }, { profiles }),
    box: async (x, y, w, d, height, options = {}) => h.extrude(await h.sketch('Top', [{ op: 'rectangle', corner: [x, y], width: w, height: d }]), height, options),
    rod: async (x, y, dia, height, options = {}) => h.extrude(await h.sketch('Top', [{ op: 'circle', center: [x, y], diameter: dia }]), height, options),
    holes: async (at, dia, options = {}) => h.cut(await h.sketch('Top', at.map((center) => ({ op: 'circle', center, diameter: dia }))), options),
    fillet: (edges, radius) => h.feature('fillet', { radius }, { edges }),
    variables: (all) => use('variables', { set: Object.entries(all).map(([name, value]) => ({ name, value })) }),
  };
  return h;
};
const corners = (x, y) => [[x, y], [-x, y], [-x, -y], [x, -y]];
const round = (r, n, a = 0) => Array.from({ length: n }, (_, i) => [r * Math.cos(a + (2 * PI * i) / n), r * Math.sin(a + (2 * PI * i) / n)]);
/** What two circles have in common. */
const lens = (R, r, d) => r * r * Math.acos((d * d + r * r - R * R) / (2 * d * r)) + R * R * Math.acos((d * d + R * R - r * r) / (2 * d * R)) - Math.sqrt((-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R)) / 2;

export const TASKS = [
  {
    id: 'plate',
    ask: 'Make a mounting plate, 80 mm in X, 50 mm in Y and 6 mm thick, centered on the origin with its bottom on the Top plane. Round the four vertical corners with 6 mm radius and put a 5.5 mm through hole near each corner, 8 mm in from both edges.',
    volume: (80 * 50 - (4 - PI) * 36 - 4 * PI * 2.75 ** 2) * 6,
    ref: async (h) => {
      await h.box(-40, -25, 80, 50, 6);
      await h.fillet(upright, 6);
      await h.holes(corners(32, 17), 5.5);
    },
  },
  {
    id: 'bushing',
    ask: 'I need a flanged bushing standing upright on the Z axis. The flange is at the bottom, 36 mm diameter and 5 mm thick, sitting on z = 0. The body above it is 20 mm diameter and the whole bushing is 30 mm tall. A 12 mm bore goes all the way through.',
    volume: PI * (18 ** 2 * 5 + 10 ** 2 * 25 - 6 ** 2 * 30),
    ref: async (h) => {
      await h.rod(0, 0, 20, 30);
      await h.rod(0, 0, 36, 5, { op: 'add' });
      await h.holes([[0, 0]], 12);
    },
  },
  {
    id: 'l-bracket',
    ask: 'Model an L bracket from 4 mm thick material, 40 mm wide in Y (from y = -20 to y = 20). The base leg lies on the Top plane and runs from x = 0 to x = 60. The upright leg stands at x = 0, is 4 mm thick (x = 0 to 4) and reaches z = 50. Inside corner fillet 5 mm. Two 6 mm holes through the base at x = 45, y = ±10, and one 8 mm hole through the upright leg at z = 35, y = 0.',
    volume: (60 * 4 + 46 * 4 + (1 - PI / 4) * 25) * 40 - 2 * PI * 9 * 4 - PI * 16 * 4,
    ref: async (h) => {
      await h.box(0, -20, 60, 40, 4);
      await h.box(0, -20, 4, 40, 50, { op: 'add' });
      await h.fillet({ kind: 'edge', near: [4, 0, 4] }, 5);
      await h.holes([[45, 10], [45, -10]], 6);
      await h.cut(await h.sketch('Right', [{ op: 'circle', center: [0, 35], diameter: 8 }]));
    },
  },
  {
    id: 'tray',
    ask: 'Make an open-top box: outside 100 x 60 x 30 mm (X, Y, Z), centered on the origin with the bottom at z = 0, walls and floor 2 mm thick. The four outside vertical corners are rounded with 5 mm, and the wall has to stay 2 mm in the corners too.',
    volume: (6000 - (4 - PI) * 25) * 30 - (96 * 56 - (4 - PI) * 9) * 28,
    ref: async (h) => {
      await h.box(-50, -30, 100, 60, 30);
      await h.fillet(upright, 5);
      await h.feature('shell', { thick: 2 }, { faces: { direction: '+z', most: '+z' } });
    },
  },
  {
    id: 'standoff',
    ask: 'Hex standoff, 10 mm across flats with two of the flats facing +Y and -Y, 25 mm tall from z = 0, on the Z axis, with a 4.2 mm hole all the way through.',
    volume: ((Math.sqrt(3) / 2) * 100 - PI * 2.1 ** 2) * 25,
    ref: async (h) => {
      const s = 10 / Math.sqrt(3);
      await h.extrude(await h.sketch('Top', [{ op: 'line', points: round(s, 6), closed: true }]), 25);
      await h.holes([[0, 0]], 4.2);
    },
  },
  {
    id: 'slots',
    ask: 'Make an adjustment plate 90 x 40 x 5 mm (X, Y, Z) centered on the origin, bottom at z = 0. It has two through slots running along X, 7 mm wide, each 27 mm long overall including the round ends. Their centers are at (-22, 0) and (22, 0).',
    volume: (3600 - 2 * (20 * 7 + PI * 3.5 ** 2)) * 5,
    ref: async (h) => {
      await h.box(-45, -20, 90, 40, 5);
      await h.cut(await h.sketch('Top', [-22, 22].map((x) => ({ op: 'slot', from: [x - 10, 0], to: [x + 10, 0], width: 7 }))));
    },
  },
  {
    id: 'shaft',
    ask: 'Create a stepped shaft along the Z axis starting at z = 0. First 20 mm long at 12 mm diameter, then 40 mm long at 18 mm diameter, then 15 mm long at 10 mm diameter. Put a 1 mm x 45° chamfer on the outer edge of both end faces.',
    volume: PI * (36 * 20 + 81 * 40 + 25 * 15) - PI * (6 - 1 / 3) - PI * (5 - 1 / 3),
    ref: async (h) => {
      await h.feature('revolve', {}, { profiles: await h.sketch('Front', [{ op: 'line', points: [[0, 0], [5, 0], [6, 1], [6, 20], [9, 20], [9, 60], [5, 60], [5, 74], [4, 75], [0, 75]], closed: true }]), axis: { kind: 'curve', sketch: 'K1', near: [0, 0, 40] } });
    },
  },
  {
    id: 'flange',
    ask: 'Pipe flange: a disc of 120 mm diameter, 12 mm thick, lying on z = 0 and centered on the origin. 40 mm bore in the middle. Six 9 mm through holes evenly spaced on a 90 mm bolt circle, the first one on the +X axis.',
    volume: PI * (3600 - 400 - 6 * 4.5 ** 2) * 12,
    ref: async (h) => {
      await h.rod(0, 0, 120, 12);
      await h.holes([[0, 0]], 40);
      await h.holes(round(45, 6), 9);
    },
  },
  {
    id: 'counterbore',
    ask: 'Make a block 60 x 60 x 20 mm centered on the origin with its bottom at z = 0. In the top face, at (20, 20), (-20, 20), (-20, -20) and (20, -20), put counterbored holes: 6.6 mm through, with an 11 mm counterbore 6.5 mm deep.',
    volume: 72000 - 4 * PI * (3.3 ** 2 * 13.5 + 5.5 ** 2 * 6.5),
    ref: async (h) => {
      await h.box(-30, -30, 60, 60, 20);
      await h.holes(corners(20, 20), 6.6);
      await h.feature('extrude', { op: 'remove', depth: 6.5, startOn: false }, { profiles: await h.sketch({ direction: '+z', most: '+z' }, corners(20, 20).map((center) => ({ op: 'circle', center, diameter: 11 }))) });
    },
  },
  {
    id: 'channel',
    ask: 'U channel, 200 mm long along X from x = 0 to x = 200, centered on Y. Outside 50 mm wide in Y and 30 mm high from z = 0, open at the top. All walls 3 mm. No fillets.',
    volume: (50 * 30 - 44 * 27) * 200,
    ref: async (h) => {
      await h.box(0, -25, 200, 50, 30);
      await h.cut(await h.sketch('Right', [{ op: 'rectangle', corner: [-22, 3], width: 44, height: 27 }]), { flip: false, end: 'blind', depth: 200, symmetric: false });
    },
  },
  {
    id: 'pipe',
    ask: 'Bent tube: outer diameter 16 mm, inner diameter 12 mm. Its centerline starts at the origin, goes straight up along Z for 40 mm, then makes a 90° bend with 30 mm centerline radius towards +X, then goes straight along X for another 50 mm.',
    volume: PI * (64 - 36) * (40 + 50 + 15 * PI),
    ref: async (h) => {
      const path = await h.sketch('Front', [{ op: 'line', from: [0, 0], to: [0, 40], id: 'a' }, { op: 'arc', start: [0, 40], end: [30, 70], center: [30, 40], clockwise: true }, { op: 'line', from: [30, 70], to: [80, 70] }]);
      const profile = await h.sketch('Top', [{ op: 'circle', center: 'origin', diameter: 16 }, { op: 'circle', center: 'origin', diameter: 12 }]);
      await h.feature('sweep', {}, { profiles: region(profile, '7,0'), path: `sketch:${path}` });
    },
  },
  {
    id: 'gusset',
    ask: 'Make a base plate 80 x 60 x 8 mm (X, Y, Z) from x = 0 to 80, y = -30 to 30, z = 0 to 8. On it stands a wall 8 mm thick from x = 0 to 8, the full width in Y, up to z = 60. In the middle a triangular gusset 6 mm thick (y = -3 to 3) joins them: it runs from the wall face out to x = 58 on the plate, and up to z = 48 on the wall. Everything is one part.',
    volume: 80 * 60 * 8 + 8 * 60 * 52 + (50 * 40 * 6) / 2,
    ref: async (h) => {
      await h.box(0, -30, 80, 60, 8);
      await h.box(0, -30, 8, 60, 60, { op: 'add' });
      await h.extrude(await h.sketch('Front', [{ op: 'line', points: [[8, 8], [58, 8], [8, 48]], closed: true }]), 6, { op: 'add', symmetric: true });
    },
  },
  {
    id: 'box-lid',
    ask: 'Make two separate parts in this Part Studio. A box called "Box": outside 70 x 50 x 25 mm, centered on the origin, bottom at z = 0, open at the top, 2 mm walls and floor. And a lid called "Lid": 70 x 50 x 3 mm, lying right on top of the box from z = 25 to z = 28. They must not be joined.',
    volume: 70 * 50 * 25 - 66 * 46 * 23 + 70 * 50 * 3,
    names: ['Box', 'Lid'],
    ref: async (h) => {
      await h.box(-35, -25, 70, 50, 25);
      await h.feature('shell', { thick: 2 }, { faces: { direction: '+z', most: '+z' } });
      await h.extrude(region(await h.sketch({ direction: '+z', most: '+z' }, [{ op: 'rectangle', corner: [-35, -25], width: 70, height: 50 }]), '0,0', '34,0'), 3, { op: 'new' });
    },
  },
  {
    id: 'variables',
    ask: 'Make a plate driven by variables named length = 100, width = 40, thick = 8 and hole = 10. It is centered on the origin with the bottom at z = 0, length along X. Two holes of diameter "hole" go through it on the X axis, each 15 mm from the short edges. When I change a variable, the whole part has to follow.',
    volume: (4000 - 2 * PI * 25) * 8,
    set: { length: 140, width: 50, thick: 5, hole: 12 },
    after: (7000 - 2 * PI * 36) * 5,
    ref: async (h, v = { length: 100, width: 40, thick: 8, hole: 10 }) => {
      await h.box(-v.length / 2, -v.width / 2, v.length, v.width, v.thick);
      await h.holes([[v.length / 2 - 15, 0], [15 - v.length / 2, 0]], v.hole);
    },
  },
  {
    id: 'funnel',
    ask: 'Hopper: on the Top plane a 60 x 60 mm square centered on the origin, and 50 mm above it a circle of 30 mm diameter centered on the Z axis. Make a solid loft between the two.',
    ref: async (h) => {
      const a = await h.sketch('Top', [{ op: 'rectangle', center: 'origin', width: 60, height: 60 }]);
      await h.feature('plane', { dist: 50 }, { base: 'Top' }, 'P');
      const b = await h.sketch('P', [{ op: 'circle', center: 'origin', diameter: 30 }]);
      await h.feature('loft', {}, { profiles: [`region:${a}`, `region:${b}`] });
    },
    loose: true,
  },
  {
    id: 'grid',
    ask: 'Perforated plate, 120 x 80 x 3 mm (X, Y, Z), with one corner at the origin and the plate in the positive X and Y direction, bottom at z = 0. It has a grid of 7 x 4 through holes of 8 mm, 15 mm apart in X and 18 mm apart in Y. The first hole is at (15, 13).',
    volume: (9600 - 28 * PI * 16) * 3,
    ref: async (h) => {
      await h.box(0, 0, 120, 80, 3);
      await h.holes(Array.from({ length: 28 }, (_, i) => [15 + 15 * (i % 7), 13 + 18 * Math.floor(i / 7)]), 8);
    },
  },
  {
    id: 'knob',
    ask: 'Make a control knob: a cylinder 40 mm in diameter and 18 mm tall on the Z axis from z = 0. Cut 8 grip notches into the side, evenly spaced and going the full height, each made by a 10 mm diameter circle centered 22 mm from the axis, the first one on the +X axis. On the bottom there is a blind 6 mm hole on the axis, 12 mm deep with a flat end.',
    volume: 18 * (PI * 400 - 8 * lens(20, 5, 22)) - PI * 9 * 12,
    ref: async (h) => {
      await h.rod(0, 0, 40, 18);
      await h.holes(round(22, 8), 10);
      await h.holes([[0, 0]], 6, { end: 'blind', depth: 12, flip: false });
    },
  },
  {
    id: 'enclosure',
    ask: 'Electronics enclosure bottom: outside 90 x 60 x 25 mm (X, Y, Z), centered on the origin, bottom at z = 0, open top, 2.5 mm walls and floor. Inside, four round posts 7 mm in diameter stand on the floor at (±36, ±21) and reach z = 10. Each post has a 2.5 mm hole from its top, 6 mm deep with a flat end. All one part.',
    volume: 90 * 60 * 25 - 85 * 55 * 22.5 + 4 * PI * (3.5 ** 2 * 7.5 - 1.25 ** 2 * 6),
    ref: async (h) => {
      await h.box(-45, -30, 90, 60, 25);
      await h.feature('shell', { thick: 2.5 }, { faces: { direction: '+z', most: '+z' } });
      await h.extrude(await h.sketch('Top', corners(36, 21).map((center) => ({ op: 'circle', center, diameter: 7 }))), 10, { op: 'add' });
      await h.feature('plane', { dist: 10 }, { base: 'Top' }, 'P');
      await h.feature('extrude', { op: 'remove', depth: 6 }, { profiles: await h.sketch('P', corners(36, 21).map((center) => ({ op: 'circle', center, diameter: 2.5 }))) });
    },
  },
  {
    id: 'edit-hole',
    ask: 'The document that is open has a plate with one hole. Make the hole 12 mm instead of 8 mm, and the plate 10 mm thick instead of 6 mm. Change what is there rather than adding new features.',
    features: 2,
    volume: (3200 - PI * 36) * 10,
    before: async (h) => {
      await h.use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 80, height: 40 }, { op: 'circle', center: [20, 0], diameter: 8 }] });
      await h.feature('extrude', { depth: 6 }, { profiles: region('Base', '0,0') }, 'Plate');
    },
    ref: async (h) => {
      await h.box(-40, -20, 80, 40, 10);
      await h.holes([[20, 0]], 12);
    },
  },
  {
    id: 'edit-round',
    ask: 'Take the block that is open and round all four edges around its top face with 3 mm. Then add an 8 mm through hole in the middle, going straight down.',
    ref: async (h) => {
      await h.box(-30, -20, 60, 40, 15);
      await h.fillet({ kind: 'edge', most: '+z' }, 3);
      await h.holes([[0, 0]], 8);
    },
    before: async (h) => {
      await h.use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 60, height: 40 }] });
      await h.feature('extrude', { depth: 15 }, { profiles: 'sketch:Base' }, 'Block');
    },
  },
  {
    id: 'repair',
    ask: 'Something is wrong in the open document: a feature shows an error. Find out what it is. The rounding should be 4 mm; fix that feature so that everything builds again.',
    volume: (50 * 30 - (4 - PI) * 16) * 12,
    before: async (h) => {
      await h.variables({ corner: 4 });
      await h.use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 50, height: 30 }] });
      await h.feature('extrude', { depth: 12 }, { profiles: 'sketch:Base' }, 'Block');
      await h.feature('fillet', { radius: '#corner' }, { edges: upright }, 'Corners');
      await h.variables({ corner: 40 }).catch(() => {});
    },
    ref: async (h) => {
      await h.box(-25, -15, 50, 30, 12);
      await h.fillet(upright, 4);
    },
  },
  {
    id: 'question',
    ask: 'Look at the part in the open document and tell me: how many through holes does it have, what is their diameter, and what is the volume of the part in cubic millimetres? Do not change anything.',
    answer: [/\b(5|five)\b/i, /\b7(\.0+)?\s*mm\b|[⌀Øø]\s*7\b|diameter[^.\n]{0,20}\b7\b/i, /38\s?[, ]?460\b|38\s?[, ]?460\.\d+|38\s?[, ]?461\b/],
    volume: (5000 - 5 * PI * 3.5 ** 2) * 8,
    before: async (h) => {
      await h.box(-50, -25, 100, 50, 8);
      await h.holes([...corners(40, 15), [0, 0]], 7);
    },
    ref: async (h) => {
      await h.box(-50, -25, 100, 50, 8);
      await h.holes([...corners(40, 15), [0, 0]], 7);
    },
  },
  {
    id: 'gear',
    ask: 'Make a steel spur gear: module 2, 20 teeth, 20 degree pressure angle, 10 mm thick, with an 8 mm bore, centered on the origin and lying on the Top plane.',
    // Teeth may be drawn in more than one way: sizes that hold for all of them.
    near: { volume: [PI * 400 * 10 * 0.93 - PI * 160, PI * 400 * 10 * 1.05 - PI * 160], box: [[-22, -22, 0], [22, 22, 10]], within: 0.4 },
  },
  {
    id: 'ribs',
    ask: 'Heat sink: base 80 x 60 x 5 mm (X, Y, Z), centered on the origin, bottom at z = 0. On top of it stand 11 fins, each 2 mm thick in X, the full 60 mm long in Y, and 25 mm high above the base. The fins are evenly spaced 7.8 mm apart, the first one flush with the left edge of the base at x = -40. All one part.',
    volume: 80 * 60 * 5 + 11 * 2 * 60 * 25,
    ref: async (h) => {
      await h.box(-40, -30, 80, 60, 5);
      await h.extrude(await h.sketch('Top', Array.from({ length: 11 }, (_, i) => ({ op: 'rectangle', corner: [-40 + 7.8 * i, -30], width: 2, height: 60 }))), 30, { op: 'add' });
    },
  },

  /* ------------------------------------------------------------------ harder ones */
  {
    id: 'pillow',
    hard: true,
    ask: 'Pillow block bearing housing, one part. Base: 120 x 40 x 12 mm (X, Y, Z), centered on X and Y, bottom at z = 0. On it stands a housing: a cylinder of 56 mm diameter with its axis along Y at x = 0, z = 45, 40 mm long (y = -20 to 20), and below it a solid web 56 mm wide in X from the base up to the height of the axis. Bearing bore: 35 mm diameter, all the way through along Y, and from the front (y = -20) a counterbore 42 mm in diameter and 11 mm deep. In the base two slots for bolts, each 11 mm wide and 19 mm long overall including the round ends, running along X, centered at x = ±45, y = 0. A 5 mm lubrication hole goes from the very top straight down into the bore.',
    volume: null,
    ref: async (h) => {
      await h.box(-60, -20, 120, 40, 12);
      await h.extrude(await h.sketch('Front', [{ op: 'circle', center: [0, 45], diameter: 56 }]), 40, { op: 'add', symmetric: true });
      await h.box(-28, -20, 56, 40, 45, { op: 'add' });
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [0, 45], diameter: 35 }]));
      await h.feature('plane', { dist: 20 }, { base: 'Front' }, 'P');
      await h.cut(await h.sketch('P', [{ op: 'circle', center: [0, 45], diameter: 42 }]), { end: 'blind', depth: 11 });
      await h.cut(await h.sketch('Top', [-45, 45].map((x) => ({ op: 'slot', from: [x - 4, 0], to: [x + 4, 0], width: 11 }))));
      await h.feature('plane', { dist: 45 }, { base: 'Top' }, 'Q');
      await h.cut(await h.sketch('Q', [{ op: 'circle', center: [0, 0], diameter: 5 }]), { end: 'blind', depth: 40, flip: false });
    },
  },
  {
    id: 'motor-bracket',
    hard: true,
    ask: 'Motor bracket for a NEMA 17 motor, one part, 4 mm thick material. The base plate lies on the Top plane: x = -30 to 30, y = 0 to 50, z = 0 to 4. The face plate stands at the front: x = -30 to 30, y = 0 to 4, z = 0 to 56. Two triangular side gussets, each 4 mm thick, stand on the base against the face plate at x = -30 to -26 and x = 26 to 30; seen from the side each is a right triangle from the corner (y = 4, z = 4) to (y = 44, z = 4) and to (y = 4, z = 50). In the face plate: a 22.5 mm hole centered at x = 0, z = 30, and four 3.4 mm holes around it in a 31 x 31 mm square. In the base: two slots 5.5 mm wide, running along Y, with the centers of their round ends at (±15, 20) and (±15, 38).',
    volume: 60 * 50 * 4 + 60 * 4 * 52 + 2 * 4 * (40 * 46) / 2 - PI * (11.25 ** 2 + 4 * 1.7 ** 2) * 4 - 2 * (5.5 * 18 + PI * 2.75 ** 2) * 4,
    ref: async (h) => {
      await h.box(-30, 0, 60, 50, 4);
      await h.box(-30, 0, 60, 4, 56, { op: 'add' });
      for (const x of [-30, 26]) {
        await h.feature('plane', { dist: Math.abs(x), flip: x < 0 }, { base: 'Right' }, `P${x}`);
        await h.extrude(await h.sketch(`P${x}`, [{ op: 'line', points: [[4, 4], [44, 4], [4, 50]], closed: true }]), 4, { op: 'add', flip: false });
      }
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [0, 30], diameter: 22.5 }, ...corners(15.5, 15.5).map(([x, y]) => ({ op: 'circle', center: [x, y + 30], diameter: 3.4 }))]));
      await h.cut(await h.sketch('Top', [-15, 15].map((x) => ({ op: 'slot', from: [x, 20], to: [x, 38], width: 5.5 }))));
    },
  },
  {
    id: 'wheel',
    hard: true,
    ask: 'Spoked wheel on the Z axis, one part, symmetric about z = 0. Rim: a ring with 100 mm outer and 84 mm inner diameter, 16 mm wide (z = -8 to 8). Hub: 30 mm diameter, 24 mm long (z = -12 to 12), with a 12 mm through bore. Five spokes join hub and rim, evenly spaced, the first along +X: each is a flat bar 10 mm wide and 6 mm thick (z = -3 to 3).',
    ref: async (h) => {

      await h.extrude(region(await h.sketch('Top', [{ op: 'circle', center: [0, 0], diameter: 100 }, { op: 'circle', center: [0, 0], diameter: 84 }]), '46,0'), 16, { symmetric: true });
      const a = (2 * PI) / 5;
      const bars = Array.from({ length: 5 }, (_, i) => {
        const [c, s] = [Math.cos(a * i), Math.sin(a * i)];
        return { op: 'line', closed: true, points: [[10, -5], [44, -5], [44, 5], [10, 5]].map(([x, y]) => [x * c - y * s, x * s + y * c]) };
      });
      for (const b of bars) await h.extrude(await h.sketch('Top', [b]), 6, { symmetric: true, op: 'add' });
      await h.extrude(await h.sketch('Top', [{ op: 'circle', center: [0, 0], diameter: 30 }]), 24, { symmetric: true, op: 'add' });
      await h.holes([[0, 0]], 12);

    },
  },
  {
    id: 'case',
    hard: true,
    ask: 'A case in two parts. "Body": outside 80 x 56 x 24 mm (X, Y, Z), centered on X and Y, bottom at z = 0, open at the top, wall and floor 2 mm; the outside vertical corners have a radius of 6 mm and the inside ones 4 mm. On its floor stand four round posts of 6 mm diameter at (±31, ±19), up to z = 22, each with a 2.5 mm hole 10 mm deep from its top with a flat end. In the wall at +X there is a cable hole of 8 mm diameter, centered at y = 0, z = 12. In the floor there are 6 vent slots, each 2 mm wide in X and 24 mm long in Y with square ends, centered on y = 0, at x = -12.5, -7.5, -2.5, 2.5, 7.5 and 12.5. "Lid": the same outline of 80 x 56 mm with 6 mm corners, 3 mm thick, lying on the body from z = 24 to z = 27, with four 3.2 mm through holes above the posts.',
    names: ['Body', 'Lid'],
    volume: (80 * 56 - (4 - PI) * 36) * 24 - (76 * 52 - (4 - PI) * 16) * 22 + 4 * PI * (9 * 20 - 1.25 ** 2 * 10) - PI * 16 * 2 - 6 * 2 * 24 * 2 + (80 * 56 - (4 - PI) * 36 - 4 * PI * 1.6 ** 2) * 3,
    ref: async (h) => {
      await h.box(-40, -28, 80, 56, 24);
      await h.fillet(upright, 6);
      await h.feature('shell', { thick: 2 }, { faces: { direction: '+z', most: '+z' } });
      await h.extrude(await h.sketch('Top', corners(31, 19).map((center) => ({ op: 'circle', center, diameter: 6 }))), 22, { op: 'add' });
      await h.feature('plane', { dist: 22 }, { base: 'Top' }, 'P');
      await h.cut(await h.sketch('P', corners(31, 19).map((center) => ({ op: 'circle', center, diameter: 2.5 }))), { end: 'blind', depth: 10 });
      await h.cut(await h.sketch('Right', [{ op: 'circle', center: [0, 12], diameter: 8 }]), { end: 'blind', depth: 60, flip: false });
      await h.cut(await h.sketch('Top', Array.from({ length: 6 }, (_, i) => ({ op: 'rectangle', corner: [-13.5 + 5 * i, -12], width: 2, height: 24 }))), { end: 'blind', depth: 2, flip: false });
      await h.feature('plane', { dist: 24 }, { base: 'Top' }, 'Q');
      await h.extrude(await h.sketch('Q', [{ op: 'rectangle', corner: [-40, -28], width: 80, height: 56 }]), 3);
      await h.fillet({ ...upright, part: 'Part 2' }, 6);
      await h.cut(await h.sketch('Q', corners(31, 19).map((center) => ({ op: 'circle', center, diameter: 3.2 }))), { end: 'blind', depth: 3, flip: false });
    },
  },
  {
    id: 'manifold',
    hard: true,
    ask: 'Manifold block 90 x 40 x 40 mm (X, Y, Z), with one corner at the origin and the block in the positive X, Y and Z direction. A main channel of 12 mm diameter runs along X at y = 20, z = 20, from x = 0 to x = 78 with a flat end; it does not come out at the far end. Three ports of 8 mm diameter go from the top face straight down into the main channel and end at its axis (z = 20), at x = 20, 45 and 70, all at y = 20. Each port has a counterbore on the top face, 14 mm in diameter and 10 mm deep. Two mounting holes of 6.5 mm go through the block along Y at z = 6, at x = 10 and x = 80. All twelve outer edges of the block stay sharp except the four that run along X, which get a 2 mm x 45° chamfer.',
    ref: async (h) => {
      await h.box(0, 0, 90, 40, 40);
      await h.feature('chamfer', { type: 'equal', d1: 2 }, { edges: { kind: 'edge', direction: 'x', shape: 'line' } });
      await h.cut(await h.sketch('Right', [{ op: 'circle', center: [20, 20], diameter: 12 }]), { end: 'blind', depth: 78, flip: false });
      await h.feature('plane', { dist: 40 }, { base: 'Top' }, 'P');
      const at = [20, 45, 70].map((x) => [x, 20]);
      await h.cut(await h.sketch('P', at.map((center) => ({ op: 'circle', center, diameter: 8 }))), { end: 'blind', depth: 20 });
      await h.cut(await h.sketch('P', at.map((center) => ({ op: 'circle', center, diameter: 14 }))), { end: 'blind', depth: 10 });
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [10, 6], diameter: 6.5 }, { op: 'circle', center: [80, 6], diameter: 6.5 }]));
    },
  },
  {
    id: 'rework',
    hard: true,
    ask: 'The open document has a finished mounting plate with a boss. Please rework it: the plate becomes 100 mm long in X instead of 80 (still centered), the four corner holes move out with it so that they stay 8 mm from the edges, the boss becomes 30 mm in diameter instead of 24, and its bore becomes a stepped one: 10 mm through as it is, plus a counterbore 16 mm in diameter and 5 mm deep from the top of the boss. Everything else stays.',
    volume: (100 * 50 - (4 - PI) * 25 - 4 * PI * 9) * 8 + PI * 225 * 12 - PI * 25 * 20 - PI * (64 - 25) * 5,
    before: async (h) => {
      await h.use('create_sketch', { on: 'Top', name: 'Plate sketch', steps: [{ op: 'rectangle', center: 'origin', width: 80, height: 50 }] });
      await h.feature('extrude', { depth: 8 }, { profiles: 'sketch:Plate sketch' }, 'Plate');
      await h.feature('fillet', { radius: 5 }, { edges: upright }, 'Corners');
      await h.use('create_sketch', { on: 'Top', name: 'Boss sketch', steps: [{ op: 'circle', center: 'origin', diameter: 24, id: 'boss' }] });
      await h.feature('extrude', { depth: 20, op: 'add' }, { profiles: 'sketch:Boss sketch' }, 'Boss');
      await h.use('create_sketch', { on: 'Top', name: 'Bore sketch', steps: [{ op: 'circle', center: 'origin', diameter: 10 }] });
      await h.feature('extrude', { op: 'remove', end: 'all', symmetric: true }, { profiles: 'sketch:Bore sketch' }, 'Bore');
      await h.use('create_sketch', { on: 'Top', name: 'Hole sketch', steps: [...corners(32, 17).map((center) => ({ op: 'circle', center, diameter: 6 })), { op: 'auto_constrain' }] });
      await h.feature('extrude', { op: 'remove', end: 'all', symmetric: true }, { profiles: 'sketch:Hole sketch' }, 'Holes');
    },
    ref: async (h) => {
      await h.box(-50, -25, 100, 50, 8);
      await h.fillet(upright, 5);
      await h.rod(0, 0, 30, 20, { op: 'add' });
      await h.holes([[0, 0]], 10);
      await h.holes(corners(42, 17), 6);
      await h.feature('plane', { dist: 20 }, { base: 'Top' }, 'P');
      await h.cut(await h.sketch('P', [{ op: 'circle', center: [0, 0], diameter: 16 }]), { end: 'blind', depth: 5 });
    },
  },

  /* ------------------------------------------------------------------ only for the last comparison */
  {
    id: 'motor-mount',
    final: true,
    ask: 'NEMA 17 motor plate: 50 x 50 mm, 5 mm thick, centered on the origin, bottom at z = 0. Center hole 22.5 mm. Four 3.4 mm screw holes in a square pattern, 31 mm apart. Vertical corners rounded with 4 mm.',
    volume: (2500 - (4 - PI) * 16 - PI * (11.25 ** 2 + 4 * 1.7 ** 2)) * 5,
    ref: async (h) => {
      await h.box(-25, -25, 50, 50, 5);
      await h.fillet(upright, 4);
      await h.holes([[0, 0]], 22.5);
      await h.holes(corners(15.5, 15.5), 3.4);
    },
  },
  {
    id: 'pulley',
    final: true,
    ask: 'Make a V-belt pulley on the Z axis from z = 0 to z = 20: 80 mm outer diameter, 10 mm bore through. Around the rim, in the middle of its height, is a symmetric V groove: 12 mm wide at the outer surface, 4 mm wide at the bottom, 10 mm deep.',
    volume: PI * 20 * (1600 - 25) - 2 * PI * (4 * 10 * 35 + (8 * 10 * (30 + 20 / 3)) / 2),
    ref: async (h) => {
      const s = await h.sketch('Front', [{ op: 'line', points: [[5, 0], [40, 0], [40, 4], [30, 8], [30, 12], [40, 16], [40, 20], [5, 20]], closed: true }, { op: 'line', from: [0, 0], to: [0, 20], construction: true }]);
      await h.feature('revolve', {}, { profiles: `sketch:${s}`, axis: { kind: 'curve', sketch: s, near: [0, 0, 10] } });
    },
  },
  {
    id: 't-nut',
    final: true,
    ask: 'T-slot nut, 20 mm long in Y (y = -10 to 10), symmetric about the YZ plane. Its T-shaped cross section: the lower part is 16 mm wide and 5 mm high from z = 0, the neck on top of it is 8 mm wide and reaches z = 10. A 5 mm hole goes straight down through the middle.',
    volume: (16 * 5 + 8 * 5) * 20 - PI * 6.25 * 10,
    ref: async (h) => {
      await h.box(-8, -10, 16, 20, 5);
      await h.box(-4, -10, 8, 20, 10, { op: 'add' });
      await h.holes([[0, 0]], 5);
    },
  },
  {
    id: 'angle',
    final: true,
    ask: 'Angle bracket 50 mm wide in X, centered on x = 0. The horizontal flange lies on the Top plane from y = 0 to y = 45 and is 5 mm thick. The vertical flange is at y = 0 to 5 and goes up to z = 70. Outside corner edge rounded with 6 mm, inside corner edge with 1 mm so the wall stays 5 mm. Two 9 mm holes through the vertical flange at x = ±15, z = 50.',
    volume: (45 * 5 + 65 * 5 - (1 - PI / 4) * 36 + (1 - PI / 4) * 1) * 50 - 2 * PI * 4.5 ** 2 * 5,
    ref: async (h) => {
      await h.box(-25, 0, 50, 45, 5);
      await h.box(-25, 0, 50, 5, 70, { op: 'add' });
      await h.fillet({ kind: 'edge', near: [0, 0, 0] }, 6);
      await h.fillet({ kind: 'edge', near: [0, 5, 5] }, 1);
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [15, 50], diameter: 9 }, { op: 'circle', center: [-15, 50], diameter: 9 }]), { symmetric: true });
    },
  },
  {
    id: 'cup',
    final: true,
    ask: 'A tapered cup on the Z axis: outside 50 mm diameter at the bottom (z = 0) and 70 mm at the top (z = 80). The floor is 4 mm thick. The inside is a cone too: 42 mm diameter at the floor (z = 4) and 64 mm at the top. Open at the top.',
    volume: (PI / 3) * 80 * (25 ** 2 + 25 * 35 + 35 ** 2) - (PI / 3) * 76 * (21 ** 2 + 21 * 32 + 32 ** 2),
    ref: async (h) => {
      const s = await h.sketch('Front', [{ op: 'line', points: [[0, 0], [25, 0], [35, 80], [32, 80], [21, 4], [0, 4]], closed: true }]);
      await h.feature('revolve', {}, { profiles: `sketch:${s}`, axis: { kind: 'curve', sketch: s, near: [0, 0, 2] } });
    },
  },
  {
    id: 'hook',
    final: true,
    ask: 'Bent round rod, 8 mm diameter. The centerline lies in the XZ plane: it starts at (0, 0, 0), goes 60 mm in +X, then turns up in a 90° bend with a 20 mm centerline radius, then goes 30 mm straight up in +Z. Then put a flat round disc, 25 mm diameter and 3 mm thick, on the start end from x = -3 to x = 0, joined to the rod.',
    volume: PI * 16 * (60 + 30 + 10 * PI) + PI * 12.5 ** 2 * 3,
    ref: async (h) => {
      const path = await h.sketch('Front', [{ op: 'line', from: [0, 0], to: [60, 0] }, { op: 'arc', start: [60, 0], end: [80, 20], center: [60, 20] }, { op: 'line', from: [80, 20], to: [80, 50] }]);
      await h.feature('sweep', {}, { profiles: `sketch:${await h.sketch('Right', [{ op: 'circle', center: 'origin', diameter: 8 }])}`, path: `sketch:${path}` });
      await h.extrude(`sketch:${await h.sketch('Right', [{ op: 'circle', center: 'origin', diameter: 25 }])}`, 3, { op: 'add', flip: true });
    },
  },
  {
    id: 'cover',
    final: true,
    ask: 'Two parts for a round case, both on the Z axis. "Base": outside diameter 60 mm, 20 mm tall from z = 0, wall and floor 3 mm, open at the top. "Cover": a 60 mm disc, 4 mm thick, from z = 20 to z = 24, with a ring below it that fits into the base: outside diameter 53.6 mm, inside diameter 48 mm, from z = 17 to z = 20. The cover with its ring is one part, the base another.',
    volume: PI * (900 * 20 - 27 ** 2 * 17) + PI * (900 * 4 + (26.8 ** 2 - 24 ** 2) * 3),
    names: ['Base', 'Cover'],
    ref: async (h) => {
      await h.rod(0, 0, 60, 20);
      await h.feature('shell', { thick: 3 }, { faces: { direction: '+z', most: '+z' } });
      await h.feature('plane', { dist: 17 }, { base: 'Top' }, 'P');
      const ring = await h.sketch('P', [{ op: 'circle', center: 'origin', diameter: 53.6 }, { op: 'circle', center: 'origin', diameter: 48 }]);
      await h.extrude(region(ring, '25,0'), 3);
      await h.feature('plane', { dist: 20 }, { base: 'Top' }, 'Q');
      const s = await h.sketch('Q', [{ op: 'circle', center: 'origin', diameter: 60 }]);
      await h.feature('extrude', { depth: 4, op: 'add' }, { profiles: `sketch:${s}`, scope: 'Part 2' });
    },
  },
  {
    id: 'clamp',
    final: true,
    ask: 'Pillow block driven by variables bore = 20, wide = 70 and tall = 45: a block "wide" in X, 25 mm in Y and "tall" in Z, centered on X and Y, bottom at z = 0. A hole of diameter "bore" runs through it along Y at half of its height. Two 7 mm holes go straight down through it, each 9 mm from the ends in X, on the X axis. Changing the variables must change the part.',
    volume: 70 * 25 * 45 - PI * 100 * 25 - 2 * PI * 3.5 ** 2 * 45,
    set: { bore: 26, wide: 90, tall: 60 },
    after: 90 * 25 * 60 - PI * 169 * 25 - 2 * PI * 3.5 ** 2 * 60,
    ref: async (h, v = { bore: 20, wide: 70, tall: 45 }) => {
      await h.box(-v.wide / 2, -12.5, v.wide, 25, v.tall);
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [0, v.tall / 2], diameter: v.bore }]), { symmetric: true });
      await h.holes([[v.wide / 2 - 9, 0], [9 - v.wide / 2, 0]], 7);
    },
  },
  {
    id: 'comb',
    final: true,
    ask: 'Cable comb: a bar 100 x 12 x 10 mm (X, Y, Z), centered on the origin, bottom at z = 0. From the top, 9 slots are cut all the way through in Y: each 6 mm wide in X, 7 mm deep with a flat bottom, spaced 10.5 mm apart, the middle one at x = 0.',
    volume: 12000 - 9 * 6 * 7 * 12,
    ref: async (h) => {
      await h.box(-50, -6, 100, 12, 10);
      await h.cut(await h.sketch('Front', Array.from({ length: 9 }, (_, i) => ({ op: 'rectangle', corner: [-45 + 10.5 * i, 3], width: 6, height: 7 }))), { symmetric: true });
    },
  },
  {
    id: 'hex-bolt',
    final: true,
    ask: 'Simplified bolt without threads on the Z axis: hexagon head 13 mm across flats, with two flats facing +X and -X, 5.3 mm high from z = 0 to z = 5.3. The shank is 8 mm in diameter and continues up to z = 45.3. The end of the shank has a 1 mm x 45° chamfer.',
    volume: (Math.sqrt(3) / 2) * 169 * 5.3 + PI * 16 * 40 - PI * (4 - 1 / 3),
    ref: async (h) => {
      await h.extrude(await h.sketch('Top', [{ op: 'line', points: round(13 / Math.sqrt(3), 6, PI / 6), closed: true }]), 5.3);
      await h.rod(0, 0, 8, 45.3, { op: 'add' });
      await h.feature('chamfer', { type: 'equal', d1: 1 }, { edges: { kind: 'edge', shape: 'circle', most: '+z' } });
    },
  },
  {
    id: 'fork',
    final: true,
    ask: 'Clevis fork: a block 30 x 24 x 50 mm (X, Y, Z), centered on X and Y, from z = 0 to z = 50. A slot 10 mm wide in Y, centered, is cut from the top down to z = 20, all the way through in X. A 10 mm pin hole runs through both arms along Y at x = 0, z = 38. From the bottom, a blind 8 mm hole on the Z axis, 15 mm deep with a flat end.',
    volume: 30 * 24 * 50 - 30 * 10 * 30 - PI * 25 * 14 - PI * 16 * 15,
    ref: async (h) => {
      await h.box(-15, -12, 30, 24, 50);
      await h.cut(await h.sketch('Right', [{ op: 'rectangle', corner: [-5, 20], width: 10, height: 30 }]), { symmetric: true });
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [0, 38], diameter: 10 }]), { symmetric: true });
      await h.holes([[0, 0]], 8, { end: 'blind', depth: 15, flip: false });
    },
  },
  {
    id: 'edit-pattern',
    final: true,
    ask: 'The open document has a disc with 4 holes on a bolt circle. Change it to 8 holes of the same size on the same circle, still evenly spaced, and make the disc 10 mm thick. Keep the features that are there.',
    volume: PI * (2500 - 8 * 9) * 10,
    features: 5,
    before: async (h) => {
      await h.use('create_sketch', { on: 'Top', name: 'Disc sketch', steps: [{ op: 'circle', center: 'origin', diameter: 100 }] });
      await h.feature('extrude', { depth: 6 }, { profiles: 'sketch:Disc sketch' }, 'Disc');
      await h.use('create_sketch', { on: 'Top', name: 'Hole sketch', steps: [{ op: 'circle', center: [38, 0], diameter: 6 }] });
      await h.cut('sketch:Hole sketch');
      await h.feature('circularPattern', { type: 'feature', n: 4 }, { features: 'feature:Extrude 1', axis: { surface: 'cylinder', radius: 50 } }, 'Bolt circle');
    },
    ref: async (h) => {
      await h.rod(0, 0, 100, 10);
      await h.holes(round(38, 8), 6);
    },
  },
  {
    id: 'edit-shell',
    final: true,
    ask: 'The open document has a solid block. Turn it into a box that is open at the top, with 3 mm walls and floor, keeping the outside size. Then cut a 20 x 10 mm window (20 mm wide in X, 10 mm high in Z) through the front wall only, the one facing -Y, centered at x = 0, z = 20.',
    volume: 80 * 50 * 40 - 74 * 44 * 37 - 20 * 10 * 3,
    before: async (h) => {
      await h.use('create_sketch', { on: 'Top', name: 'Base', steps: [{ op: 'rectangle', center: 'origin', width: 80, height: 50 }] });
      await h.feature('extrude', { depth: 40 }, { profiles: 'sketch:Base' }, 'Block');
    },
    ref: async (h) => {
      await h.box(-40, -25, 80, 50, 40);
      await h.feature('shell', { thick: 3 }, { faces: { direction: '+z', most: '+z' } });
      await h.cut(await h.sketch({ direction: '-y', most: '-y' }, [{ op: 'rectangle', corner: [-10, 15], width: 20, height: 10 }]), { end: 'blind', depth: 5 });
    },
  },
  {
    id: 'measure',
    final: true,
    ask: 'In the open document there is a part with a round boss on a plate. What is the diameter of the boss, how high is it above the plate, and what would the part weigh in grams if it were made of a material with 2.7 g/cm³? Do not change anything.',
    answer: [/\b24(\.0+)?\b/, /\b18(\.0+)?\b/, /\b108(\.\d+)?\b/],
    volume: 4000 * 8 + PI * 144 * 18,
    before: async (h) => {
      await h.box(-40, -25, 80, 50, 8);
      await h.rod(10, 5, 24, 26, { op: 'add' });
    },
    ref: async (h) => {
      await h.box(-40, -25, 80, 50, 8);
      await h.rod(10, 5, 24, 26, { op: 'add' });
    },
  },
  {
    id: 'crank',
    final: true,
    hard: true,
    ask: 'Crank arm, one part, lying on the Top plane. Big end: a cylinder of 40 mm diameter and 20 mm height at the origin with an 18 mm through bore. Small end: a cylinder of 24 mm diameter and 14 mm height at x = 80, y = 0 with a 10 mm through bore. Both stand on z = 0. They are joined by an arm 10 mm thick (z = 0 to 10) whose sides are straight lines tangent to both cylinders. In the bore of the big end there is a keyway along the full height: 6 mm wide in Y, centered on y = 0, on the +X side, its flat bottom at x = 11.8.',
    ref: async (h) => {
      const s = (20 - 12) / 80;
      const c = Math.sqrt(1 - s * s);
      const p = [[20 * s, 20 * c], [80 + 12 * s, 12 * c], [80 + 12 * s, -12 * c], [20 * s, -20 * c]];
      await h.extrude(await h.sketch('Top', [{ op: 'line', points: p, closed: true }]), 10);
      await h.rod(0, 0, 40, 20, { op: 'add' });
      await h.rod(80, 0, 24, 14, { op: 'add' });
      await h.holes([[0, 0]], 18);
      await h.holes([[80, 0]], 10);
      await h.cut(await h.sketch('Top', [{ op: 'rectangle', corner: [0, -3], width: 11.8, height: 6 }]));
    },
  },
  {
    id: 'hinge',
    final: true,
    hard: true,
    ask: 'One leaf of a hinge, one part. The leaf is a plate 60 mm long in Y (y = -30 to 30), from x = 0 to x = 40, 3 mm thick (z = 0 to 3). Along the edge at x = 0 are the knuckles: a cylinder of 9 mm diameter with its axis along Y at x = 0, z = 4.5, but only in three places: y = -30 to -18, y = -6 to 6, and y = 18 to 30; between them the leaf is cut back to x = 5.5 so that the other leaf has room. A pin hole of 4 mm runs along the axis through all three knuckles. The leaf has four countersunk holes at (15, ±20) and (32, ±20): 4.5 mm through, countersink 9 mm in diameter at the top face with 90°.',
    ref: async (h) => {
      await h.box(0, -30, 40, 60, 3);
      await h.holes([[15, 20], [15, -20], [32, 20], [32, -20]], 4.5);
      await h.feature('plane', { dist: 3 }, { base: 'Top' }, 'P');
      for (const p of [[15, 20], [15, -20], [32, 20], [32, -20]]) await h.feature('chamfer', { type: 'equal', d1: 2.25 }, { edges: { kind: 'edge', shape: 'circle', near: [p[0] + 2.25, p[1], 3] } });
      await h.feature('extrude', { op: 'add', depth: 60, symmetric: true }, { profiles: await h.sketch('Front', [{ op: 'circle', center: [0, 4.5], diameter: 9 }]) });
      const gap = await h.sketch('Top', [[-18, 12], [6, 12]].map(([y, d]) => ({ op: 'rectangle', corner: [-10, y], width: 15.5, height: d })));
      await h.cut(gap);
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [0, 4.5], diameter: 4 }]));
    },
  },
  {
    id: 'nozzle',
    final: true,
    hard: true,
    ask: 'Turned nozzle on the Z axis. Outside, from the bottom: a hexagon 24 mm across flats (two flats facing +Y and -Y) from z = 0 to z = 10; then a cylinder of 20 mm diameter from z = 10 to z = 22; then a cone from 20 mm diameter at z = 22 down to 8 mm diameter at z = 40. Inside: a bore of 12 mm diameter from z = 0 to z = 20, then a cone from 12 mm at z = 20 to 3 mm at z = 32, then a 3 mm hole on to the tip. In the cylindrical part two 4 mm cross holes at z = 16, one along X and one along Y, each through both walls.',
    ref: async (h) => {
      await h.extrude(await h.sketch('Top', [{ op: 'line', points: round(24 / Math.sqrt(3), 6), closed: true }]), 10);
      const turn = async (points, op) => {
        const s = await h.sketch('Front', [{ op: 'line', points, closed: true }]);
        await h.feature('revolve', { op }, { profiles: `sketch:${s}`, axis: { kind: 'curve', sketch: s, near: [0, 0, 20] } });
      };
      await turn([[0, 5], [10, 5], [10, 22], [4, 40], [0, 40]], 'add');
      await turn([[0, 0], [6, 0], [6, 20], [1.5, 32], [1.5, 40], [0, 40]], 'remove');
      await h.cut(await h.sketch('Front', [{ op: 'circle', center: [0, 16], diameter: 4 }]));
      await h.cut(await h.sketch('Right', [{ op: 'circle', center: [0, 16], diameter: 4 }]));
    },
  },
  {
    id: 'rework-box',
    final: true,
    hard: true,
    ask: 'The open document has a finished open box. Please rework it: make it 35 mm high instead of 25, make the walls and the floor 3 mm instead of 2 with the outside unchanged, and add a round boss in the middle of the floor inside: 16 mm in diameter, its top at z = 12, with a 6 mm hole through boss and floor. Everything else stays as it is.',
    volume: (90 * 60 - (4 - PI) * 64) * 35 - (84 * 54 - (4 - PI) * 25) * 32 + PI * 64 * 9 - PI * 9 * 12,
    before: async (h) => {
      await h.use('create_sketch', { on: 'Top', name: 'Outline', steps: [{ op: 'rectangle', center: 'origin', width: 90, height: 60 }] });
      await h.feature('extrude', { depth: 25 }, { profiles: 'sketch:Outline' }, 'Body');
      await h.feature('fillet', { radius: 8 }, { edges: upright }, 'Corners');
      await h.feature('shell', { thick: 2 }, { faces: { direction: '+z', most: '+z' } }, 'Hollow');
    },
    ref: async (h) => {
      await h.box(-45, -30, 90, 60, 35);
      await h.fillet(upright, 8);
      await h.feature('shell', { thick: 3 }, { faces: { direction: '+z', most: '+z' } });
      await h.rod(0, 0, 16, 12, { op: 'add' });
      await h.holes([[0, 0]], 6);
    },
  },
];
