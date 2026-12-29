type P2 = [number, number];
const line = (a: P2, b: P2) => ({ type: 'line', a, b });
const HOOK = { stroke: { path: [line([-2.5, 4.33], [0, 0]), line([0, 0], [5, 8.66]), line([5, 8.66], [19, 8.66])], line: 'thin' } };
/** The symbols of ISO 21920, drawn for the engine, which has none of its own. */
export const FINISHES = [
  { id: 'Surface finish, machined', label: 'Machined', extra: [{ stroke: { path: [line([-2.5, 4.33], [2.5, 4.33])], line: 'thin' } }] },
  { id: 'Surface finish, any process', label: 'Any process', extra: [] },
  { id: 'Surface finish, not machined', label: 'Not machined', extra: [{ stroke: { path: [{ type: 'arc', center: [0, 2.9], radius: 1.44, start: 0, sweep: 2 * Math.PI }], closed: true, line: 'thin' } }] },
];
/** What the engine needs to draw one of them. */
export const finishPieces = (kind: string) => [HOOK, ...FINISHES.find((f) => f.id === kind)!.extra, { text: { at: [5.8, 5], cap_mm: 2.5, align: 'left', content: [{ field: { source: 'prompt', key: 'value' } }] } }];
