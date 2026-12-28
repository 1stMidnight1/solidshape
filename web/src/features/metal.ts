import type { Accept, DialogKind, SelectionItem, Vec3 } from '../types';
import { GAP, approx, centroidOf, profile, type Build, type FeatureDef, type Field, type Step, type Values } from './common';
import { SIZES } from './frameSizes';
import { curvesOf, sketchesOf } from './more';
import { add, bodyOf, cross, unit } from './shape';
import { tracesOf } from './trace';

/** Frames and sheet metal. */

const LINES: Accept = { kinds: ['sketchCurve', 'edge'] };
const modify = (command: string, params: Record<string, any>, more: Partial<Build> = {}): Build => ({ command, params, op: 'modify', consumes: [], ...more });
const face = (f: SelectionItem) => ({ face: f.point, body: f.body, index: f.index });

/* ---------------------------------------------------------------- frames */

const FAMILIES = [
  { id: 'SHS', label: 'Square tube' },
  { id: 'RHS', label: 'Rectangular tube' },
  { id: 'CHS', label: 'Round tube' },
  { id: 'RSA', label: 'Angle' },
  { id: 'PFC', label: 'Channel' },
  { id: 'RSC', label: 'Tapered channel' },
  { id: 'rect_tube', label: 'Rectangular tube, own size' },
  { id: 'round_tube', label: 'Round tube, own size' },
  { id: 'bar', label: 'Flat bar' },
  { id: 'round_bar', label: 'Round bar' },
  { id: 'i_beam', label: 'I-beam' },
];
const DIMS: Record<string, [string, string, string][]> = {
  rect_tube: [['width', 'Width', '40 mm'], ['height', 'Height', '40 mm'], ['wall', 'Wall thickness', '3 mm']],
  round_tube: [['diameter', 'Diameter', '42.4 mm'], ['wall', 'Wall thickness', '3.2 mm']],
  bar: [['width', 'Width', '40 mm'], ['height', 'Height', '10 mm']],
  round_bar: [['diameter', 'Diameter', '20 mm']],
  i_beam: [['height', 'Height', '100 mm'], ['width', 'Width', '50 mm'], ['web', 'Web thickness', '4.5 mm'], ['flange', 'Flange thickness', '7 mm']],
};
const dimKey = (family: string, k: string) => `${family}.${k}`;
const DIM_DEFAULTS = Object.fromEntries(Object.entries(DIMS).flatMap(([f, list]) => list.map(([k, , v]) => [dimKey(f, k), v])));

/* ---------------------------------------------------------------- sheet metal */

const ALIGN = [
  { id: 'inside', label: 'Inner' },
  { id: 'material_outside', label: 'Outer' },
  { id: 'middle', label: 'Middle' },
  { id: 'outside', label: 'Hold line' },
];
const BEND_AT = [
  { id: 'centerline', label: 'Bend line' },
  { id: 'start', label: 'Hold line' },
  { id: 'end', label: 'Hold other line' },
  { id: 'mould', label: 'Outer' },
  { id: 'inner', label: 'Inner', off: GAP },
  { id: 'middle', label: 'Middle', off: GAP },
];
const radiusFields = (v: Values): Field[] => [
  { t: 'check', key: 'modelRadius', label: 'Use model bend radius' },
  ...(v.modelRadius ? [] : [{ t: 'num', key: 'radius', label: 'Bend radius', unit: 'mm' } as Field]),
];
const bendRadius = (v: Values) => (v.modelRadius ? {} : { radius: v.radius });
const angleFields: Field[] = [
  { t: 'select', key: 'angleType', options: [{ id: 'angle', label: 'Bend angle' }, { id: 'geometry', label: 'Align to geometry', off: GAP }, { id: 'direction', label: 'Angle from direction', off: GAP }] },
  { t: 'num', key: 'angle', label: 'Bend angle', unit: 'deg' },
];
const LINE_BOX: Field = { t: 'box', key: 'line', label: 'Bend line', accept: { kinds: ['sketchCurve'], straight: true, flat: true }, max: 1 };
/** Which side of a bend line stays put: the one that was picked on the face. */
const lineOf = (s: SelectionItem) => ({ sketch: s.sketch, curve: s.ref });

export const METAL_FEATURES: Partial<Record<DialogKind, FeatureDef>> = {
  decal: {
    title: 'Decal',
    icon: 'decal',
    defaults: { file: null, angle: '0 deg', u: '0 mm', v: '0 mm', aspect: true, by: 'width', width: '25 mm' },
    fields: (v) => [
      { t: 'file', key: 'file', label: 'Choose a picture…', types: 'image/png,image/jpeg,image/svg+xml' },
      { t: 'box', key: 'face', label: 'Face', accept: { kinds: ['face'], planar: true }, max: 1 },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      { t: 'num', key: 'u', label: 'U shift', unit: 'mm' },
      { t: 'num', key: 'v', label: 'V shift', unit: 'mm' },
      { t: 'check', key: 'aspect', label: 'Maintain aspect ratio', off: 'SolidCraft always keeps the shape of the picture' },
      { t: 'select', key: 'by', options: [{ id: 'width', label: 'Width' }, { id: 'height', label: 'Height' }] },
      { t: 'num', key: 'width', label: v.by === 'width' ? 'Width' : 'Height', unit: 'mm' },
    ],
    build: (v, s, c) => {
      const f = s.face?.[0];
      if (!f?.point || !f.normal) return null;
      if (!v.file) return 'Choose a picture.';
      const n = unit(f.normal);
      const x = Math.abs(n[2]) > 0.999 ? ([1, 0, 0] as Vec3) : unit(cross([0, 0, 1], n));
      const middle = centroidOf(f, c) ?? f.point;
      const at = add(add(middle, x, approx(v.u, c, 0)), cross(n, x), approx(v.v, c, 0));
      const size = approx(v.width, c, 25);
      return modify('canvas.decal', { path: v.file.path, face: at, width: v.by === 'width' ? size : size / (v.file.ratio || 1), angle: approx(v.angle, c, 0) });
    },
  },

  frame: {
    title: 'Frame',
    icon: 'frame',
    defaults: { family: 'SHS', size: '40x40x3.2', corner: 'mitre', angle: '0 deg', flip: false, tangent: true, fit: false, anchor: 'center', ...DIM_DEFAULTS },
    adapt: (v) => (SIZES[v.family] && !SIZES[v.family].includes(v.size) ? { size: SIZES[v.family][0] } : {}),
    fields: (v) => [
      { t: 'select', key: 'family', label: 'Profile', stack: true, options: FAMILIES },
      ...(SIZES[v.family]
        ? [{ t: 'select', key: 'size', label: 'Size', options: SIZES[v.family].map((id) => ({ id, label: id.replace(/x/g, ' x ') })) } as Field]
        : (DIMS[v.family] || []).map(([k, label]) => ({ t: 'num', key: dimKey(v.family, k), label, unit: 'mm' } as Field))),
      { t: 'box', key: 'lines', label: 'Selections', accept: LINES, whole: true },
      { t: 'check', key: 'lock', label: 'Lock profile faces', off: GAP },
      { t: 'check', key: 'tangent', label: 'Merge tangent segments' },
      { t: 'num', key: 'angle', label: 'Angle', unit: 'deg' },
      {
        t: 'select', key: 'anchor', label: 'Profile point on the line', stack: true,
        options: [['center', 'Center'], ['centroid', 'Centroid'], ['top_left', 'Top left'], ['top', 'Top'], ['top_right', 'Top right'], ['left', 'Left'], ['right', 'Right'], ['bottom_left', 'Bottom left'], ['bottom', 'Bottom'], ['bottom_right', 'Bottom right']].map(([id, label]) => ({ id, label })),
      },
      { t: 'select', key: 'corner', label: 'Default corner type', stack: true, flip: v.corner === 'butt' || v.corner === 'coped' ? 'flip' : undefined, options: [{ id: 'mitre', label: 'Miter' }, { id: 'butt', label: 'Butt' }, { id: 'coped', label: 'Coped butt' }, { id: 'none', label: 'None' }] },
      { t: 'check', key: 'overrides', label: 'Corner overrides', off: GAP },
      { t: 'check', key: 'fit', label: 'Limit frame ends' },
    ],
    build: (v, s, c) => {
      const list = s.lines || [];
      if (!list.length) return null;
      const sketches = sketchesOf(list);
      if (sketches.length > 1) return 'The lines of one frame must come from the same sketch. Add another frame for the rest.';
      const params: Record<string, any> = {
        profile: SIZES[v.family] ? { size: `${v.family} ${v.size}` } : { kind: v.family, ...Object.fromEntries(DIMS[v.family].map(([k]) => [k, v[dimKey(v.family, k)]])) },
        anchor: v.anchor,
        angle: v.angle,
      };
      const drawn = list.filter((x) => x.kind !== 'edge');
      let bent = false;
      if (drawn.length) {
        const ids = drawn.flatMap((x) => curvesOf(c, x));
        const traces = drawn.flatMap((x) => tracesOf(c, x));
        bent = traces.some((t) => t.kind !== 'line');
        if (traces.some((t) => t.kind === 'free')) return 'Frames follow lines and arcs only.';
        Object.assign(params, { sketch: sketches[0], lines: ids });
      }
      const edges = list.filter((x) => x.kind === 'edge');
      if (edges.length) {
        if (bent) return 'Edges and arcs need a frame each.';
        if (edges.some((e) => !e.ends)) return 'Frames follow straight edges only.';
        params.pairs = edges.map((e) => ({ a: { vertex: e.ends![0] }, b: { vertex: e.ends![1] } }));
      }
      if (bent) {
        if (!v.tangent) return 'Arcs need Merge tangent segments.';
        Object.assign(params, { continuous: true, corner: 'none' });
      } else Object.assign(params, { corner: v.corner === 'coped' ? 'butt' : v.corner, ...(v.corner === 'coped' ? { coped: true } : {}), ...(v.flip && v.corner !== 'mitre' ? { flip: true } : {}), ...(v.fit ? { fit_ends: true } : {}) });
      return { command: 'frame.member', params, op: 'new', flip: 'flip', consumes: sketches };
    },
  },

  frameTrim: {
    title: 'Frame trim',
    icon: 'frameTrim',
    defaults: { gap: '0 mm' },
    fields: () => [
      { t: 'box', key: 'members', label: 'Frames to trim', accept: { kinds: ['body'] } },
      { t: 'box', key: 'to', label: 'Trim to', accept: { kinds: ['body', 'face', 'plane'] } },
      { t: 'num', key: 'gap', label: 'Gap', unit: 'mm' },
    ],
    build: (v, s, c) => {
      if (!s.members?.length || !s.to?.length) return null;
      const frames = new Set(c.state.timeline.filter((t) => t.ui?.kind === 'frame').map((t) => t.id));
      const own = (name: string | undefined) => bodyOf(c, name)?.faces.some((f) => frames.has(Number(String(f.name).match(/^F(\d+)/)?.[1])));
      if (s.members.some((m) => !own(m.body))) return 'Pick frame members to trim.';
      const to = s.to.map((t) => (t.kind === 'body' ? (own(t.body) ? { member: t.body } : { body: t.body }) : t.kind === 'plane' ? { plane: ({ Top: 'XY', Front: 'XZ', Right: 'YZ' } as Record<string, string>)[t.id] ?? t.id } : { plane: { face: t.point } }));
      return modify('frame.trim', { members: s.members.map((m) => m.body), to, ...(approx(v.gap, c, 0) ? { gap: v.gap } : {}) });
    },
  },

  gusset: {
    title: 'Gusset',
    icon: 'gusset',
    defaults: { shape: 'triangle', length: '25 mm', thick: '25 mm', place: 'center', offset: '0 mm', flip: false },
    fields: (v) => [
      { t: 'box', key: 'faces', label: 'Two faces that meet at the edge', accept: { kinds: ['face'], planar: true }, max: 2 },
      { t: 'select', key: 'shape', options: [{ id: 'triangle', label: 'Triangle' }, { id: 'rectangle', label: 'Rectangle', off: GAP }] },
      { t: 'num', key: 'length', label: 'Length', unit: 'mm' },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm' },
      { t: 'select', key: 'place', options: [{ id: 'center', label: 'Centered' }, { id: 'positive', label: 'Aligned' }], flip: v.place === 'positive' ? 'flip' : undefined },
      { t: 'num', key: 'offset', label: 'Offset', unit: 'mm' },
    ],
    build: (v, s) =>
      s.faces?.length === 2
        ? { command: 'frame.gusset', params: { supports: s.faces.map(face), leg1: v.length, leg2: v.length, thickness: v.thick, offset: v.offset, placement: v.place === 'positive' && v.flip ? 'negative' : v.place }, op: 'new', flip: 'flip', consumes: [] }
        : s.faces?.length
        ? 'Pick the second face.'
        : null,
  },

  endCap: {
    title: 'End cap',
    icon: 'endCap',
    defaults: { shape: 'match', thick: '5 mm', offset: '0 mm', inward: false },
    fields: () => [
      { t: 'box', key: 'faces', label: 'Faces', accept: { kinds: ['face'], planar: true } },
      { t: 'select', key: 'shape', options: [{ id: 'match', label: 'Match profile' }, { id: 'rect', label: 'Rectangle', off: GAP }, { id: 'circle', label: 'Circle', off: GAP }, { id: 'internal', label: 'Internal', off: GAP }] },
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm', flip: 'inward' },
      { t: 'num', key: 'offset', label: 'Offset', unit: 'mm' },
    ],
    build: (v, s) => (s.faces?.length ? { command: 'frame.end_cap', params: { faces: s.faces.map(face), thickness: v.thick, offset: v.offset, direction: v.inward ? 'inward' : 'outward' }, op: 'new', flip: 'inward', consumes: [] } : null),
  },

  sheetMetal: {
    title: 'Sheet metal model',
    icon: 'sheetMetal',
    defaults: { type: 'convert', thick: '1.5 mm', radius: '2.75 mm', k: '0.44', gap: '1 mm', flip: false, keep: false, end: 'blind', depth: '25 mm', symmetric: false, side: 'side1', corner: 'round', cornerSize: '5 mm', bend: 'rectangular' },
    adapt: (v, _s, c) => (v.rule ? {} : { rule: `Sheet metal ${c.state.timeline.filter((t) => t.ui?.kind === 'sheetMetal').length + 1}` }),
    fields: (v) => [
      { t: 'tabs', key: 'type', options: [{ id: 'convert', label: 'Convert' }, { id: 'extrude', label: 'Extrude' }, { id: 'thicken', label: 'Thicken' }] },
      ...((v.type === 'convert'
        ? [
            { t: 'box', key: 'seeds', label: 'Parts and surfaces to convert', accept: { kinds: ['body'] }, max: 1 },
            { t: 'box', key: 'skip', label: 'Faces to exclude', accept: { kinds: ['face'] }, optional: true },
            { t: 'box', key: 'bends', label: 'Edges or cylinders to bend', accept: { kinds: ['edge', 'face'] }, optional: true },
            { t: 'check', key: 'keep', label: 'Keep input parts' },
          ]
        : v.type === 'extrude'
        ? [
            { t: 'box', key: 'curves', label: 'Sketch curves to extrude', accept: { kinds: ['sketchCurve'], flat: true }, whole: true },
            { t: 'select', key: 'end', options: [{ id: 'blind', label: 'Blind' }, { id: 'next', label: 'Up to next', off: GAP }, { id: 'face', label: 'Up to face', off: GAP }, { id: 'part', label: 'Up to part', off: GAP }, { id: 'vertex', label: 'Up to vertex', off: GAP }] },
            { t: 'num', key: 'depth', label: 'Depth', unit: 'mm', flip: 'reverse' },
            { t: 'check', key: 'symmetric', label: 'Symmetric' },
          ]
        : [{ t: 'box', key: 'profiles', label: 'Sketch regions to thicken', accept: { kinds: ['region'] }, whole: true }]) as Field[]),
      { t: 'num', key: 'thick', label: 'Thickness', unit: 'mm', flip: 'flip' },
      { t: 'num', key: 'radius', label: 'Bend radius', unit: 'mm' },
      { t: 'num', key: 'k', label: 'K Factor', unit: '' },
      { t: 'num', key: 'gap', label: 'Minimal gap', unit: 'mm' },
      {
        t: 'select', key: 'corner', label: 'Corner relief', stack: true,
        options: [{ id: 'rectangular', label: 'Square - Sized' }, { id: 'round', label: 'Round - Sized' }, { id: 'notch', label: 'Simple' }, { id: 'tear', label: 'Closed' }],
      },
      ...(v.corner === 'rectangular' || v.corner === 'round' ? [{ t: 'num', key: 'cornerSize', label: 'Relief size', unit: 'mm' } as Field] : []),
      { t: 'select', key: 'bend', label: 'Bend relief', stack: true, options: [{ id: 'rectangular', label: 'Rectangle' }, { id: 'obround', label: 'Obround' }, { id: 'tear', label: 'Tear' }] },
    ],
    build: (v, s, c) => {
      const rule = v.rule ?? 'Sheet metal 1';
      const setup: Step[] = [
        {
          command: 'sheet.manage_rules',
          params: {
            name: rule, thickness: v.thick, bend_radius: v.radius, k_factor: v.k, gap: v.gap, corner_relief_shape: v.corner, bend_relief_shape: v.bend, active: true,
            ...(v.corner === 'rectangular' || v.corner === 'round' ? { corner_relief: v.cornerSize } : {}),
          },
        },
      ];
      if (v.type === 'convert') {
        const b = bodyOf(c, s.seeds?.[0]?.body);
        if (!b) return null;
        if (!s.bends?.length) return 'Pick the edges to bend.';
        return {
          setup, command: 'sheet.convert',
          params: { body: b.name, rule, bends: (s.bends || []).map((e) => e.point), ...(s.skip?.length ? { skip: s.skip.map((f) => f.point) } : {}), keep_body: v.keep, direction: v.flip ? 'outside' : 'inside' },
          op: 'modify', flip: 'flip', consumes: [],
        };
      }
      if (v.type === 'extrude') {
        const ids = sketchesOf(s.curves);
        if (!ids.length) return null;
        if (ids.length > 1) return 'All curves must come from the same sketch.';
        const curves = s.curves.flatMap((x) => curvesOf(c, x));
        // A symmetric contour takes the distance each way.
        return {
          setup, command: 'sheet.flange',
          params: { type: 'contour', sketch: ids[0], curves, distance: v.symmetric ? `(${v.depth}) / 2` : v.depth, symmetric: v.symmetric || undefined, orientation: v.flip ? 'side2' : 'side1', reverse: v.reverse || undefined, rule },
          op: 'new', flip: 'flip', consumes: ids,
        };
      }
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      if (!p.params.sketch) return 'Pick sketch regions.';
      const { exact_regions, ...picks } = p.params;
      return { setup, command: 'sheet.flange', params: { type: 'base', ...picks, rule, flip: v.flip }, op: 'new', flip: 'flip', consumes: p.consumes };
    },
  },

  flange: {
    title: 'Flange',
    icon: 'flange',
    defaults: { align: 'inside', end: 'blind', dist: '25 mm', angleType: 'angle', angle: '90 deg', flip: false, miter: true, modelRadius: true, radius: '2.75 mm', partial: false, from: '0 mm', to: '0 mm' },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Edges or side faces to flange', accept: { kinds: ['edge'] } },
      { t: 'select', key: 'align', label: 'Flange alignment', stack: true, options: ALIGN },
      { t: 'select', key: 'end', options: [{ id: 'blind', label: 'Blind' }, { id: 'to', label: 'Up to entity', off: GAP }, { id: 'offset', label: 'Up to entity with offset', off: GAP }] },
      { t: 'num', key: 'dist', label: 'Distance', unit: 'mm', flip: 'flip' },
      ...angleFields,
      { t: 'check', key: 'miter', label: 'Automatic miter', off: 'SolidCraft always closes the corners between flanges' },
      ...radiusFields(v),
      { t: 'check', key: 'partial', label: 'Partial flange', kids: [{ t: 'num', key: 'from', label: 'Start offset', unit: 'mm' }, { t: 'num', key: 'to', label: 'End offset', unit: 'mm' }] },
    ],
    build: (v, s) => {
      if (!s.edges?.length) return null;
      return modify('sheet.flange', {
        type: 'edge', body: s.edges[0].body, edges: s.edges.map((e) => e.point), height: v.dist, angle: v.angle, position: v.align, flip: v.flip, ...bendRadius(v),
        ...(v.partial ? { start_setback: v.from, end_setback: v.to } : {}),
      }, { flip: 'flip' });
    },
  },

  hem: {
    title: 'Hem',
    icon: 'hem',
    defaults: { shape: 'straight', flat: true, length: '12.5 mm', gap: '1 mm', flip: false },
    fields: (v) => [
      { t: 'box', key: 'edges', label: 'Edges to hem', accept: { kinds: ['edge'] } },
      { t: 'select', key: 'shape', options: [{ id: 'straight', label: 'Straight' }, { id: 'rolled', label: 'Rolled', off: GAP }, { id: 'tear', label: 'Tear drop', off: GAP }], flip: 'flip' },
      { t: 'check', key: 'flat', label: 'Flattened' },
      ...(v.flat ? [] : [{ t: 'num', key: 'gap', label: 'Gap', unit: 'mm' } as Field]),
      { t: 'num', key: 'length', label: 'Total length', unit: 'mm' },
      { t: 'select', key: 'align', label: 'Hem alignment', options: [{ id: 'outer', label: 'Outer' }, { id: 'place', label: 'In place', off: GAP }] },
      { t: 'select', key: 'corner', label: 'Corner type', options: [{ id: 'simple', label: 'Simple' }, { id: 'closed', label: 'Closed', off: GAP }] },
    ],
    build: (v, s) => (s.edges?.length ? modify('sheet.hem', { edges: s.edges.map((e) => e.point), body: s.edges[0].body, length: v.length, flip: v.flip, ...(v.flat ? {} : { gap: v.gap }) }, { flip: 'flip' }) : null),
  },

  tab: {
    title: 'Tab',
    icon: 'tab',
    defaults: { offset: '0 mm' },
    fields: () => [
      { t: 'box', key: 'profiles', label: 'Tab profile', accept: { kinds: ['region'] }, whole: true },
      { t: 'box', key: 'merge', label: 'Flange to merge', accept: { kinds: ['face', 'body'] }, max: 1, optional: true },
      { t: 'num', key: 'offset', label: 'Subtraction offset', unit: 'mm', off: GAP },
    ],
    build: (_v, s, c) => {
      const p = profile(s.profiles, c);
      if (!p || typeof p === 'string') return p;
      if (!p.params.sketch) return 'Pick sketch regions.';
      return modify('sheet.tab', { ...p.params, ...(s.merge?.[0] ? { body: s.merge[0].body } : {}) }, { consumes: p.consumes });
    },
  },

  bend: {
    title: 'Bend',
    icon: 'bend',
    defaults: { align: 'centerline', angleType: 'angle', angle: '90 deg', flip: false, other: false, modelRadius: true, radius: '2.75 mm', modelK: true },
    fields: (v) => [
      LINE_BOX,
      { t: 'box', key: 'face', label: 'Sheet metal face', accept: { kinds: ['face'], planar: true }, max: 1, flip: 'other' },
      { t: 'select', key: 'align', label: 'Bend alignment', stack: true, options: BEND_AT },
      ...angleFields.map((f) => (f.t === 'num' ? { ...f, flip: 'flip' } : f)),
      ...radiusFields(v),
      { t: 'check', key: 'modelK', label: 'Use model K Factor', off: 'Bends take the K Factor of the sheet metal model' },
    ],
    build: (v, s) => (s.line?.[0] && s.face?.[0] ? modify('sheet.fold', { ...lineOf(s.line[0]), body: s.face[0].body, angle: v.angle, position: v.align, stays: v.other ? 'right' : 'left', flip: v.flip, ...bendRadius(v) }, { flip: 'flip', consumes: [s.line[0].sketch!] }) : null),
  },

  jog: {
    title: 'Jog',
    icon: 'jog',
    defaults: { align: 'start', end: 'blind', dist: '10 mm', measure: 'outside', angleType: 'angle', angle: '90 deg', flip: false, other: false, modelRadius: true, radius: '2.75 mm', preserve: true },
    fields: (v) => [
      LINE_BOX,
      { t: 'box', key: 'face', label: 'Sheet metal face', accept: { kinds: ['face'], planar: true }, max: 1, flip: 'other' },
      { t: 'select', key: 'align', label: 'Bend alignment', stack: true, options: [{ id: 'start', label: 'Hold line' }, { id: 'middle', label: 'Middle' }, { id: 'end', label: 'Hold other line' }] },
      { t: 'select', key: 'end', label: 'Bounding type', options: [{ id: 'blind', label: 'Blind' }, { id: 'to', label: 'Up to entity', off: GAP }, { id: 'thickness', label: 'Thickness', off: GAP }] },
      { t: 'num', key: 'dist', label: 'Jog offset', unit: 'mm', flip: 'flip' },
      { t: 'select', key: 'measure', label: 'Jog offset anchor', stack: true, options: [{ id: 'inside', label: 'Inside' }, { id: 'faces', label: 'Nominal' }, { id: 'outside', label: 'Outside' }] },
      ...angleFields,
      ...radiusFields(v),
      { t: 'check', key: 'preserve', label: 'Preserve material', off: 'SolidCraft always keeps the length of the sheet' },
    ],
    build: (v, s) => (s.line?.[0] && s.face?.[0] ? modify('sheet.jog', { ...lineOf(s.line[0]), body: s.face[0].body, offset: v.dist, measure: v.measure, angle: v.angle, position: v.align, stays: v.other ? 'right' : 'left', flip: v.flip, ...bendRadius(v) }, { flip: 'flip', consumes: [s.line[0].sketch!] }) : null),
  },
};
