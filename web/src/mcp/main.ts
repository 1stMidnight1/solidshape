/** What an AI asks for, done in a window without a screen. */
import { overview, sketchText } from './describe';
import { add, describe, edit, look } from './features';
import { find, sketchNamed, tell, type Query } from './refs';
import { createSketch, editSketch } from './sketch';
import { exact, notices, start, together } from './window';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
const TOOLS: Record<string, (a: any) => Promise<string | Content[]>> = {
  get_overview: async () => overview(await exact()),
  describe_features: async (a) => describe(a.type, a.options, await exact()),
  add_feature: (a) => add(a.type, a.name, a.options, a.selections),
  edit_feature: (a) => edit(a.feature, a.name, a.options, a.selections),
  get_feature: async (a) => look(a.feature),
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
};

start();
export async function call(tool: string, args: Record<string, unknown>): Promise<Content[]> {
  together();
  notices();
  const done = await TOOLS[tool](args ?? {});
  const list = typeof done === 'string' ? [{ type: 'text' as const, text: done }] : done;
  const more = notices();
  return more.length ? [...list, { type: 'text', text: `Note: ${more.join('\nNote: ')}` }] : list;
}
