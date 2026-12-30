/** Patterns of faces that leave copies out. */
import type { FaceInfo, SelectionItem, Vec3 } from '../types';
import { corners } from '../mesh';
import { amount, type Build, type Ctx, type Sels, type Step, type Values } from './common';
import { add, bodyOf, cross, dot, sub } from './shape';

type Part = Ctx['bodies'][number];
/** Faces that belong together: one hole, pocket or boss. */
export interface FaceGroup {
  body: string;
  faces: FaceInfo[];
}

/** The picked faces, part by part. */
export const pickedFaces = (list: SelectionItem[], c: Ctx): { b: Part; picked: FaceInfo[] }[] =>
  [...new Set(list.map((x) => x.body!))].flatMap((body) => {
    const b = bodyOf(c, body);
    return b ? [{ b, picked: list.filter((x) => x.body === body).flatMap((x) => b.faces.find((f) => f.name === x.ref) ?? b.faces.find((f) => f.index === x.index) ?? []) }] : [];
  });

/** From a face to those beside it, as long as `may` allows them. */
export function grower(b: Part) {
  const beside = new Map<number, Set<number>>();
  const { sides } = b.mesh;
  for (let i = 0; i < sides.length; i += 4) {
    const [p, q] = [sides[i + 2], sides[i + 3]];
    if (p < 0 || q < 0 || p === q) continue;
    for (const [k, o] of [[p, q], [q, p]]) (beside.get(k) ?? beside.set(k, new Set()).get(k)!).add(o);
  }
  return (from: FaceInfo, may: (f: FaceInfo) => boolean) => {
    const all = [from];
    for (let i = 0; i < all.length; i++)
      for (const k of beside.get(all[i].index) ?? []) {
        const f = b.faces.find((x) => x.index === k);
        if (f && !all.includes(f) && may(f)) all.push(f);
      }
    return all;
  };
}

/** Whether faces go round material that was added, not round a hole. */
function raised(b: Part, faces: FaceInfo[]): boolean {
  const all = faces.flatMap((f) => corners(b, f.index));
  const mid = all.flat().reduce((m, p) => add(m, p, 1 / (3 * all.length)), [0, 0, 0] as Vec3);
  return all.reduce((sum, [p, q, r]) => sum + dot(sub(p, mid), cross(sub(q, p), sub(r, p))), 0) > 0;
}

/**
 * The engine leaves no copies out of a pattern of faces. So each hole or boss becomes a part of its own: what the part
 * loses or gains when the faces are deleted from a copy of it. That is patterned, and cut from or joined to the part.
 */
export function byParts(groups: FaceGroup[], c: Ctx, command: string, ...layouts: Record<string, any>[]): Build {
  const { body } = groups[0];
  const before: Step[] = [];
  const step = (command: string, params: Record<string, any>) => `@${before.push({ command, params }) - 1}!`;
  const copy = () => step('solid.move', { bodies: [body], translate: [0, 0, 0], copy: true });
  const made: Record<'cut' | 'join', string[]> = { cut: [], join: [] };
  for (const { faces } of groups) {
    const bare = copy();
    step('face.delete', { faces: faces.map((f) => f.point ?? f.centroid), body: bare, heal: true });
    const up = raised(bodyOf(c, body)!, faces);
    const one = up ? copy() : bare;
    step('solid.combine', { target: one, tools: [up ? bare : body], operation: 'cut', keep_tools: !up });
    for (const layout of layouts) made[up ? 'join' : 'cut'].push(`${step(command, { bodies: [one], ...(/path|mirror/.test(command) ? {} : { join: false }), ...layout })}*`);
    step('solid.remove', { bodies: [one] });
  }
  const ends = (['cut', 'join'] as const).filter((k) => made[k].length).map((operation): Step => ({ command: 'solid.combine', params: { target: body, tools: made[operation], operation } }));
  return { ...ends[ends.length - 1], before: [...before, ...ends.slice(0, -1)], op: 'modify', consumes: [] };
}

/** A pattern as it is asked for, in the way that works when it is one of faces and copies are skipped, or `always`. */
export function skipping(v: Values, s: Sels, c: Ctx, build: Build, always = false): Build | string {
  if ([v.n, v.second && v.n2].some((n) => n && amount(n, c, 1) < 1)) return 'The instance count must be 1 or more.';
  const many = (n: unknown) => Math.max(1, amount(n, c, 1));
  build = { ...build, copies: (v.n ? many(v.n) : 1) * (v.second && v.n2 ? many(v.n2) : 1) };
  if (v.type !== 'face') return build;
  const parts = pickedFaces(s.faces, c);
  if (parts.length !== 1) return 'Pick faces of one part.';
  if (!build.params.skip && !always) return build;
  const [{ b, picked }] = parts;
  const grow = grower(b);
  const groups: FaceGroup[] = [];
  for (const f of picked) if (!groups.some((g) => g.faces.includes(f))) groups.push({ body: b.name, faces: grow(f, (x) => picked.includes(x)) });
  const { faces: _faces, body: _body, ...layout } = build.params;
  return { ...build, ...byParts(groups, c, build.command, layout), consumes: build.consumes };
}
