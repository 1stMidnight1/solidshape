/** What an AI asks for, done in a window without a screen. */
import { billOfMaterials, editAssembly, interference } from './assembly';
import { changes, overview, SAME, sketchText, variablesOf } from './describe';
import { createDrawing, drawingText, editDrawing, sheetPicture } from './drawing';
import { add, describe, edit, look } from './features';
import { exportFile, runCommand, searchCommands, type Made } from './files';
import { changeFeatures, changeParts, configurations, history, mass, measure, tabs, undo, variables } from './model';
import { picture, type Shot } from './picture';
import { find, sketchNamed, tell, type Query } from './refs';
import { createSketch, editSketch } from './sketch';
import { exact, notices, peek, start, state, together } from './window';

export { isGone, leave } from './window';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string } | ({ type: 'made' } & Made);
const TOOLS: Record<string, (a: any) => Promise<string | Content[]>> = {
  get_overview: async () => {
    const s = await exact();
    return s.drawing ? `${overview(s)}\n\n${drawingText(s)}` : overview(s);
  },
  tabs,
  describe_features: async (a) => {
    const s = await exact();
    return Array.isArray(a.type) && a.type.length ? a.type.map((t: string) => describe(t, a.options, s)).join('\n\n') : describe(Array.isArray(a.type) ? undefined : a.type, a.options, s);
  },
  add_feature: (a) => add(a.type, a.name, a.options, a.selections),
  edit_feature: (a) => edit(a.feature, a.name, a.options, a.selections),
  get_feature: (a) => look(a.feature),
  // Joints are what an assembly has for features.
  change_features: async (a) => ((await state()).assembly && a.features?.length && /^(delete|(un)?suppress|rename)$/.test(a.action) ? editAssembly(a.features.map((joint: string) => ({ do: a.action, joint, name: a.name }))) : changeFeatures(a)),
  create_sketch: (a) => createSketch(a.on, a.name, a.steps ?? []),
  edit_sketch: (a) => editSketch(a.sketch, a.on, a.name, a.steps ?? []),
  get_sketch: async (a) => {
    const s = await exact();
    return sketchText(s, sketchNamed(s, a.sketch).id, 1000);
  },
  find_geometry: async (a) => {
    const s = await exact();
    const list = find(a as Query, s);
    return list.slice(0, 100).map((f) => tell(f, s)).join('\n') || 'Nothing fits.';
  },
  view_model: async (a: Shot) => {
    const s = await exact();
    return s.drawing ? [await sheetPicture(s, a.width)] : [{ type: 'image', data: picture(s, a), mimeType: 'image/png' }];
  },
  measure: (a) => measure(a.items),
  mass_properties: mass,
  variables,
  configurations,
  change_parts: changeParts,
  edit_assembly: (a) => editAssembly(a.steps),
  bill_of_materials: billOfMaterials,
  interference,
  create_drawing: createDrawing,
  edit_drawing: (a) => editDrawing(a.steps),
  undo,
  history,
  export: async (a) => [{ type: 'made', ...(await exportFile(a)) }],
  search_commands: async (a) => (await state(), searchCommands(String(a.query ?? ''))),
  run_command: runCommand,
};

start();
export async function call(tool: string, args: Record<string, unknown>): Promise<Content[]> {
  together();
  notices();
  const before = peek();
  const done = await TOOLS[tool](args ?? {}).catch(async (e) => {
    // What was done before it failed should not come as a surprise later.
    const now = before && (await exact().catch(() => null));
    const more = now && now !== before ? changes(before, now) : SAME;
    const lost = /unknown parameter `?([^`\s]+?)`?$/.exec(e.message)?.[1];
    const s = lost && peek();
    const said = s ? `There is no variable “${lost}” in this tab. ${variablesOf(s).length ? `It has: ${variablesOf(s).map((p) => p.name).join(', ')}.` : 'It has none.'} Tabs share the variables of a Variable Studio that is inserted in each of them with variables.` : e.message;
    if (more === SAME || /before it (is|are) done/.test(e.message)) throw s ? new Error(said) : e;
    throw new Error(`${said}\nThis much was done before that; undo takes it back:\n${more}`);
  });
  const list = typeof done === 'string' ? [{ type: 'text' as const, text: done }] : done;
  const more = notices();
  return more.length ? [...list, { type: 'text', text: `Note: ${more.join('\nNote: ')}` }] : list;
}
