/** Assemblies: what is in them, how it moves, what comes out of them. */
import { api } from '../api';
import type { AppState, InstanceItem, JointItem } from '../types';
import { show } from '../viewer/measure';
import { changes } from './describe';
import { partsIn, sized, tabNamed } from './model';
import { round } from './refs';
import { exact, mark, run, state, take } from './window';

const instanceNamed = (s: AppState, name: string | number): InstanceItem => {
  const all = s.assembly!.instances;
  const own = String(name).replace(/^(part|instance):/, '');
  const hit = all.find((i) => `#${i.id}` === own || String(i.id) === own) ?? all.filter((i) => i.name === own)[0] ?? all.find((i) => i.bodies.includes(own));
  if (!hit) throw new Error(`There is no instance “${name}”. There are: ${all.map((i) => `#${i.id} ${i.name}`).join(', ') || 'none'}.`);
  if (hit.name === own && all.filter((i) => i.name === own).length > 1) throw new Error(`Several instances are called “${own}”. Use one of ${all.filter((i) => i.name === own).map((i) => `#${i.id}`).join(', ')}.`);
  return hit;
};
const jointNamed = (s: AppState, name: string | number): JointItem => {
  const own = String(name).replace(/^joint:/, '');
  const hit = s.assembly!.joints.find((j) => j.name === own || `#${j.id}` === own || String(j.id) === own);
  if (!hit) throw new Error(`There is no joint “${name}”. There are: ${s.assembly!.joints.map((j) => j.name).join(', ') || 'none'}.`);
  return hit;
};

const RELATIONS: Record<string, { command: string; a: string[]; b: string[]; size: (o: Change) => Record<string, unknown> }> = {
  gear: { command: 'joint.gear', a: ['revolute'], b: ['revolute'], size: (o) => ({ ra: sized(o.radius_a ?? 10), rb: sized(o.radius_b ?? 20), reverse: Boolean(o.reverse) }) },
  rack_pinion: { command: 'joint.rack_pinion', a: ['revolute'], b: ['slider'], size: (o) => ({ radius: sized(o.radius_a ?? 10), reverse: Boolean(o.reverse) }) },
  screw: { command: 'joint.screw', a: ['cylindrical', 'revolute'], b: ['slider'], size: (o) => ({ pitch: sized(o.pitch ?? 2), reverse: Boolean(o.reverse) }) },
  motion_link: { command: 'joint.motion_link', a: [], b: [], size: (o) => ({ ratio: Number(o.ratio ?? 1), offset: Number(o.offset ?? 0) }) },
};
export interface Change {
  do: string;
  from?: string;
  parts?: string[];
  configuration?: string;
  separate?: boolean;
  instance?: string | number;
  instances?: Array<string | number>;
  joint?: string | number;
  other?: string | number;
  name?: string;
  value?: number | string;
  values?: Array<number | string>;
  relation?: string | number;
  radius_a?: number | string;
  radius_b?: number | string;
  pitch?: number | string;
  ratio?: number;
  offset?: number;
  reverse?: boolean;
}

async function step(o: Change): Promise<void> {
  const s = await state();
  const several = () => {
    const l = o.instances ?? (o.instance != null ? [o.instance] : []);
    if (!l.length) throw new Error('Give the instances this is for.');
    return l.map((n) => instanceNamed(s, n));
  };
  const joint = () => {
    if (o.joint == null) throw new Error('Give the joint this is for.');
    return jointNamed(s, o.joint);
  };
  switch (o.do) {
    case 'insert': {
      if (!o.from) throw new Error('Give the Part Studio or assembly to insert in from.');
      const t = tabNamed(s, o.from, ['part-studio', 'assembly']);
      const config = o.configuration && t.configs.find((c) => c.name === o.configuration);
      if (o.configuration && !config) throw new Error(`${t.name} has no configuration “${o.configuration}”. There are: ${t.configs.map((c) => c.name).join(', ') || 'none'}.`);
      const parts = t.type === 'part-studio' ? await partsIn(t, o.parts ?? []) : [];
      const how = { studio: t.key, ...(config ? { configuration: config.id } : {}), gesture: mark() };
      if (o.separate) {
        if (t.type !== 'part-studio') throw new Error('separate is for the parts of a Part Studio. An assembly comes in as it is.');
        // Where they were modelled, so that they stand to each other as they do there.
        for (const p of parts.length ? parts : await partsIn(t)) take((await api.insertInstance({ ...how, parts: [p], inPlace: true })).state);
      } else take((await api.insertInstance({ ...how, ...(parts.length ? { parts } : {}) })).state);
      return;
    }
    case 'duplicate':
      for (const i of several()) take((await api.insertInstance({ occurrence: i.id, gesture: mark() })).state);
      return;
    case 'delete':
      if (o.relation != null) {
        await run('joint.delete', { link: Number(String(o.relation).replace(/^#/, '')) });
        return;
      }
      await run('selection.delete', o.joint != null ? { joints: [joint().id] } : { occurrences: several().map((i) => i.id) });
      return;
    case 'ground':
    case 'unground':
      for (const i of several()) await run('occurrence.ground', { occurrence: i.id, grounded: o.do === 'ground' });
      return;
    case 'rigid_group':
      if (several().length < 2) throw new Error('A rigid group needs two or more instances.');
      await run('joint.rigid_group', { occurrences: several().map((i) => i.id) });
      return;
    case 'rename':
      if (!o.name) throw new Error('Give the new name.');
      if (o.joint != null) await run('joint.edit', { joint: joint().id, name: o.name });
      else await run('component.rename', { component: several()[0].component, name: o.name });
      return;
    case 'suppress':
    case 'unsuppress':
      await run('joint.edit', { joint: joint().id, suppressed: o.do === 'suppress' });
      return;
    case 'flip':
      await run('joint.edit', { joint: joint().id, flip: !joint().flip });
      return;
    case 'move_joint': {
      const j = joint();
      const driver = s.assembly!.links.find((l) => l.b === j.id);
      if (driver) throw new Error(`${j.name} follows ${s.assembly!.joints.find((x) => x.id === driver.a)?.name}. Move that one instead.`);
      const values = o.values ?? (o.value != null ? [o.value] : []);
      if (!values.length) throw new Error(`Give a value for ${j.values.map((v) => `${v.name} (${v.unit})`).join(' and ') || 'it; but this joint does not move'}.`);
      for (const [index, value] of values.entries()) {
        const v = j.values[index];
        if (!v) throw new Error(`${j.name} moves in ${j.values.length} way${j.values.length === 1 ? '' : 's'}: ${j.values.map((x) => x.name).join(', ') || 'none'}.`);
        await run('joint.drive', { joint: j.id, index, value: typeof value === 'number' ? `${value} ${v.unit}` : value });
      }
      return;
    }
    case 'relate': {
      const r = RELATIONS[String(o.relation)];
      if (!r) throw new Error(`relation is one of: ${Object.keys(RELATIONS).join(', ')}.`);
      const a = joint();
      const alone = o.relation === 'screw' && a.type === 'cylindrical';
      const b = alone ? null : o.other != null ? jointNamed(s, o.other) : null;
      if (!alone && !b) throw new Error('Give the driven joint in other.');
      for (const [j, types] of [[a, r.a], [b, r.b]] as const) if (j && types.length && !types.includes(j.type)) throw new Error(`${j.name} is a ${j.type} joint. This takes a ${types.join(' or ')} one there.`);
      await run(r.command, { ...(alone ? { joint: a.id } : { a: a.id, b: b!.id }), ...r.size(o) });
      return;
    }
    default:
      throw new Error('do is one of: insert, duplicate, delete, ground, unground, rigid_group, rename, suppress, unsuppress, flip, move_joint, relate. Joints are made with add_feature, type joint.');
  }
}
export async function editAssembly(steps: Change[]): Promise<string> {
  const before = await exact();
  if (!before.assembly) throw new Error('No assembly is open. Open one, or make one with the tabs tool: {"action": "create", "type": "assembly"}.');
  if (!steps?.length) throw new Error('Give one or more steps.');
  for (const [i, o] of steps.entries()) {
    try {
      await step(o);
    } catch (e) {
      const done = i ? ` ${i} step${i > 1 ? 's' : ''} before it ${i > 1 ? 'are' : 'is'} done:\n${changes(before, await exact())}` : ' Nothing was changed.';
      throw new Error(`Step ${i + 1} (${o.do}): ${(e as Error).message}${done}`);
    }
  }
  return changes(before, await exact());
}

/* ------------------------------------------------------------------ reports */

export async function billOfMaterials(): Promise<string> {
  await exact();
  const { rows } = await api.ask<{ rows: Array<Record<string, any>> }>('assembly.bom', { mass: true });
  if (!rows.length) return 'There is nothing in this assembly yet.';
  return ['Item | Name | Quantity | Material | Mass each (g) | Mass (g)', ...rows.map((r) => [r.item, r.definition, r.count, r.material === 'Default' ? '' : r.material, r.mass_g == null ? '' : round(r.mass_g, 2), r.mass_g == null ? '' : round(r.mass_g * r.count, 2)].join(' | '))].join('\n');
}
interface Sweep {
  stopped_at: number | null;
  stopped_by: { a: string; b: string; at?: number[] } | null;
  /** Pairs of instances. */
  touching_at_start: Array<[string, string]>;
  budget_exceeded?: boolean;
}
/** Whether parts meet while a joint moves. The assembly itself stays as it is. */
async function along(s: AppState, a: { joint?: string | number; from?: number | string; to?: number | string }): Promise<string> {
  if (!s.assembly) throw new Error('Joints move in an assembly. Open one first.');
  const j = jointNamed(s, a.joint!);
  const v = j.values[0];
  if (!v) throw new Error(`${j.name} does not move.`);
  const [low, high] = v.limits ?? [null, null];
  const [from, to] = [a.from ?? low, a.to ?? high];
  if (from == null || to == null) throw new Error(`Give from and to for ${v.name}, in ${v.unit}: ${j.name} has no limits.`);
  const value = (x: number | string) => (typeof x === 'number' ? `${x} ${v.unit}` : x);
  const r = await api.ask<Sweep>('joint.sweep', { joint: j.id, from: value(from), to: value(to), budget_s: 60 });
  const way = `${j.name}, ${v.name} from ${value(from)} to ${value(to)}`;
  const start = r.touching_at_start.map(([x, y]) => `${x} and ${y}`).join('; ');
  return [
    r.stopped_at == null ? `${way}: nothing runs into anything${r.budget_exceeded ? ' as far as it was looked at; it took too long to finish, so ask for a shorter way' : ''}.` : `${way}: at ${round(r.stopped_at, 2)} ${v.unit} ${r.stopped_by ? `${r.stopped_by.a} meets ${r.stopped_by.b}${r.stopped_by.at ? ` at (${r.stopped_by.at.map((x) => round(x, 2)).join(', ')})` : ''}` : 'parts meet'}. What comes after that was not looked at.`,
    start && `Touching or overlapping already at the start: ${start}. Without joint you get by how much parts overlap as they stand now.`,
  ].filter(Boolean).join('\n');
}
export async function interference(a: { joint?: string | number; from?: number | string; to?: number | string } = {}): Promise<string> {
  const s = await exact();
  if (a.joint != null) return along(s, a);
  const { interferences } = await api.ask<{ interferences: Array<{ a: string; b: string; volume_mm3?: number }> }>('inspect.interference', {});
  return overlaps(interferences);
}
const overlaps = (list: Array<{ a: string; b: string; volume_mm3?: number }>) => list.map((x) => `${x.a} and ${x.b} overlap${x.volume_mm3 != null ? ` by ${show({ value: x.volume_mm3, power: 3 }, 'mm')}` : ''}`).join('\n') || 'No two parts overlap.';
