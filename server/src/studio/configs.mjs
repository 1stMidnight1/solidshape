/** The table of configurations: what it can hold of a feature, and keeping it, the design and the dialogs the same. */
import { desk } from '../desks.mjs';
import { activeTab, tm } from './base.mjs';

const table = async () => (await desk.bridge.ask([['config.table', {}]]))[0];
const bare = (x) => String(x ?? '').replace(/[#\s]/g, '');

/** The table for the window. A size belongs to a feature or a sketch, whose name stands above its column. */
export async function configurations(timeline, defs) {
  const now = await table();
  const named = (id) => timeline.find((t) => t.id === id)?.name;
  const ownerOf = new Map();
  for (const t of timeline) for (const x of defs.get(t.id)?.inputs || []) ownerOf.set(x.param, { id: t.partOf ?? t.id, label: x.label });
  const columns = (now?.targets || [])
    .map(({ key, target }) => {
      if (target.suppress != null) return { key, label: named(target.suppress) ?? key, feature: target.suppress };
      if (!target.param) return null;
      const said = tm().configured[target.param];
      const own = ownerOf.get(target.param);
      const of = own?.id ?? said?.feature;
      const group = of == null ? null : named(of);
      if (group == null) return { key, label: `#${target.param}`, param: target.param };
      const size = (said?.feature === of && said.label) || own?.label || target.param;
      return { key, label: `${group} ${size}`, param: target.param, size, of };
    })
    .filter(Boolean);
  return { active: now?.active ?? null, columns, rows: (now?.rows || []).map(({ id, name, values }) => ({ id, name, values })) };
}

/** Keeps the table and the design the same: what was changed in one is changed in the other. */
export async function matchConfig(command, params) {
  const now = await table();
  if (!now?.active || now.matches) return;
  if (/^config\./.test(command)) {
    if (command === 'config.row' && params.values) await desk.bridge.execute('config.activate', { row: now.active, reply: 'short' });
  } else await desk.bridge.execute('config.update_from_design', {});
}

/**
 * A size that was changed in a dialog or a sketch is changed in the configuration on screen too, and the column of a size that
 * is gone goes. Only sizes: features may be set aside for the moment, which does not make them suppressed.
 */
export async function matchSizes() {
  if (!activeTab().configs?.length) return;
  const [now, list] = await desk.bridge.ask([['config.table', {}], ['parameters.list', {}]]);
  const row = now?.rows?.find((r) => r.name === now.active);
  if (!row) return;
  const there = new Map((list?.parameters || []).map((p) => [p.name, p.expression]));
  const values = {};
  for (const { key, target } of now.targets || []) {
    if (!target.param) continue;
    if (!there.has(target.param)) await desk.bridge.execute('config.column', { param: target.param, delete: true });
    else if (bare(there.get(target.param)) !== bare(row.values[key])) values[key] = there.get(target.param);
  }
  if (Object.keys(values).length) await desk.bridge.execute('config.row', { name: now.active, values, reply: 'short' });
}

/** Another configuration gives a feature another size: its dialog, and what it is built anew from, say so too. */
export function keepDialogsUp(defs, params) {
  const names = params.filter((p) => p.source === 'user').map((p) => p.name);
  const spoken = (x) => x.replace(/(?<![\w.#])[\p{L}_][\p{L}\p{N}_]*/gu, (w) => (names.includes(w) ? `#${w}` : w));
  for (const [param, { feature, key }] of Object.entries(tm().configured)) {
    const ui = key && tm().featureUi[feature];
    const now = ui && [feature, ...(tm().parts[feature] || [])].flatMap((id) => defs.get(id)?.inputs || []).find((x) => x.param === param)?.expression;
    if (now == null || !(key in ui.values) || bare(ui.values[key]) === bare(now)) continue;
    const was = bare(ui.values[key]);
    tm().featureUi[feature] = { ...ui, values: { ...ui.values, [key]: spoken(String(now)) } };
    const built = tm().built[feature];
    const at = Object.keys(built?.params || {}).filter((k) => ['string', 'number'].includes(typeof built.params[k]) && bare(built.params[k]) === was);
    const label = defs.get(feature)?.inputs?.find((x) => x.param === param)?.label.toLowerCase().replace(/ /g, '_');
    const place = at.length > 1 ? at.find((k) => k === label) : at[0];
    if (place) tm().built[feature] = { ...built, params: { ...built.params, [place]: now } };
  }
}
