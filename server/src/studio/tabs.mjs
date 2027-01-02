/** Desks and tabs: which studio is open where, and studios that use each other. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nextId, recallFile, rememberFile } from '../cache.mjs';
import { Desk, apart, at, desk, desks, inside, later, thisDesk, withDocument } from '../desks.mjs';
import { keepLimits } from '../drawing.mjs';
import { stampOf } from '../files.mjs';
import { stateOf } from '../links.mjs';
import { readOwn, writeWithDrawings, writeWithOwn } from '../scfile.mjs';
import { Twin } from '../twin.mjs';
import { TAB_CACHE_DIR, activeTab, allowPaths, cliPath, history, isDrawing, links, metaState, packTabMeta, recalled, tabsHere, tm, unpackTabMeta } from './base.mjs';
import { colorParts, isSimplified, makeWhole } from './build.mjs';
import { release } from './held.mjs';
import { learnEngine } from './lending.mjs';
import { syncPreviewFile } from './previews.mjs';
import { sendJson } from './routes.mjs';
import { isChanged, loadTab, noteRev, saveActiveTabSnapshot, tabSnapshotPath, touchDocument, working } from './saving.mjs';
import { withHelpers } from './shapes.mjs';
import { collectFullState } from './state.mjs';
import { noteState, renew, revive } from './steps.mjs';
import { askNoMore, askWhether, broadcast, deskOf, lead, leadWith, nextAsk, present, refresh, tell, tellBuilding, tellPeople } from './windows.mjs';

/** Sets up a desk with engines that hold nothing yet. */
export async function openDesk(warm = false) {
  const d = new Desk(cliPath, TAB_CACHE_DIR, allowPaths);
  d.twin = new Twin(d.bridge, d.copy, d.syncFile, () => syncPreviewFile(d.bridge), () => isDrawing(d.tab));
  d.bridge.onLost = () => inside(d, revive);
  d.copy.onLost = async () => {
    d.copy.stopped = false;
    d.twin.forget();
  };
  d.bridge.onLate = d.copy.onLate = (late) => (late ? askWhether(d) : askNoMore(d));
  d.bridge.onBuilding = (id) => tellBuilding(d, id);
  d.bridge.nextAsk = d.copy.nextAsk = (took) => nextAsk(d, took);
  await Promise.all([d.bridge, d.copy].map((br) => (warm ? warmUp(br, d.folder) : br.start())));
  desks.push(d);
  return d;
}

/** Where a tab is open now, if it is. */
export const deskWith = (tab) => desks.find((d) => !d.old && d.tab === tab);
/** Whether this computer has memory to spare for tabs that nobody looks at. */
const hasRoom = () => desks.length < 6 && os.freemem() > Math.max(4e9, os.totalmem() / 5);
/** Tabs that everybody has left, the one left first in front. They stay in their engines for a while, so that going back to one takes no time. */
const isLeft = (d) => !present(d).length && !d.asked;
const leftDesks = () => desks.filter(isLeft).sort((a, b) => a.leftAt - b.leftAt);
/** A desk that can be had for another tab, or null for a new one. */
function spareDesk(seat) {
  const own = deskOf(seat);
  const alone = present(own).every((s) => s === seat);
  // An older state of the document is not gone back to.
  if (alone && (own.old || !own.tab || !metaState.tabs.includes(own.tab))) return own;
  const left = leftDesks().filter((d) => d !== own);
  const empty = left.find((d) => d.old || !metaState.tabs.includes(d.tab));
  return empty ?? (hasRoom() ? null : left[0] ?? (alone ? own : null));
}

let coming = null;
/** Somebody is about to look at older states: has a desk ready for that, as starting one takes a while. */
export function readyDesk(seat) {
  if (coming || spareDesk(seat) || !hasRoom()) return;
  coming = openDesk().then((d) => {
    d.leftAt = Date.now();
    tidy();
    return d;
  });
  coming.catch((e) => console.warn('[Desks]', e.message)).finally(() => (coming = null));
}

/** The window leaves the sketch it draws in. If nobody else does, the sketch is closed. */
async function leaveSketch(seat, d) {
  d.drawers.delete(seat.browser);
  if (d.sketch == null || d.drawers.size) return;
  await at(d, () => desk.bridge.execute('sketch.finish', {}));
  await refresh(d);
}

/**
 * Takes a window to a tab: to the desk that has it open, or to one that is opened for it. With `old` the tab is one
 * of an older state of the document. `first` is done with the tab before anyone sees it; if that fails, all stays as it was.
 * It needs the document.
 */
export async function goTo(seat, tab, { old = null, first = null } = {}) {
  const from = desks.includes(seat.desk) ? seat.desk : null;
  let d = old ? null : deskWith(tab);
  for (const other of working()) noteRev(other.tab, { revision: other.bridge.revision });
  if (!d) {
    if (coming) await coming.catch(() => {});
    const made = !(d = spareDesk(seat)) && (d = await openDesk());
    await at(d, async () => {
      const was = { tab: d.tab, old: d.old };
      if (was.tab && !was.old && metaState.tabs.includes(was.tab)) {
        const write = await noteState();
        if (write) void history.then(write);
        await saveActiveTabSnapshot();
      }
      d.drawers.clear();
      d.old = old;
      // Planes are mostly where they are now.
      if (old) for (const [name, was] of from?.planeFrames ?? []) if (!d.planeFrames.has(name)) d.planeFrames.set(name, was);
      try {
        await showTab(tab);
        await first?.();
      } catch (e) {
        Object.assign(d, was);
        if (was.tab) await loadTab(was.tab);
        throw e;
      }
      if (was.old && was.old !== old) dropSnapshots(was.old.tabs);
    }).catch(async (e) => {
      if (made) void d.close();
      throw e;
    });
  }
  // What it takes from other tabs may have changed since everybody left it.
  else if (!present(d).length && (isStale(tab) || Object.keys(tab.meta.uses).length)) await at(d, renew);
  if (from && from !== d) {
    await leaveSketch(seat, from).catch((e) => console.warn('[Sketch]', e.message));
    from.leftAt = Date.now();
  }
  seat.desk = d;
  seat.open = null;
  if (!d.old && !present(lead()).length) await takeLead(d);
  tidy();
  tellPeople();
  return d;
}

/** The tab at this desk is written into the document's own file from now on, as the one that was opened last. It needs the document. */
async function takeLead(d) {
  const { tab, bridge } = lead();
  if (tab === d.tab) return;
  leadWith(d);
  // What is not in the file yet gets a file next to it when the document is saved. The rest has to get out of there.
  if (!metaState.tabs.includes(tab) || tab.unsaved || isChanged(tab, { revision: bridge.revision })) return;
  // The file still holds another tab if nothing was saved while this one was open. This one is where it was then.
  if (metaState.fileTab !== tab && tab.filePath && fs.existsSync(tab.filePath)) return;
  const file = metaState.currentFilePath;
  try {
    if (metaState.fileTab !== tab) throw new Error('not in the file');
    if (!file || stampOf(file) !== metaState.fileTime) throw new Error('not the file it was');
    const snap = tabSnapshotPath(tab.id);
    await writeWithOwn(file, snap, { ui: packTabMeta(tab.meta) });
    const marks = recallFile(file);
    if (marks) rememberFile(snap, marks);
    tab.filePath = snap;
  } catch {
    tab.unsaved = true;
  }
}

let tidying = null;
const STAY = 10 * 60e3;
/** Desks that nobody has been at for a while are cleared, earlier if memory runs short. */
export function tidy() {
  tidying ??= later(() => {
    tidying = null;
    if (desks.length < 2 || !leftDesks().length) return;
    void withDocument(async () => {
      for (const d of leftDesks()) {
        if (desks.length < 2 || !isLeft(d)) continue;
        if ((d.old || !d.tab || metaState.tabs.includes(d.tab)) && Date.now() - d.leftAt < STAY && hasRoom()) continue;
        if (!d.old && metaState.tabs.includes(d.tab)) {
          await at(d, async () => {
            const write = await noteState();
            if (write) void history.then(write);
            await saveActiveTabSnapshot();
          });
          if (!isLeft(d)) continue;
        } else if (d.old) dropSnapshots(d.old.tabs);
        void d.close();
      }
      tidy();
    }).catch((e) => console.warn('[Desks]', e.message));
  }, 30000);
  tidying.unref();
}

/** Names a person for a message to the others. */
export const callOf = (seat) => seat?.person?.name || 'Someone';
/** The windows that draw in the sketch at this desk, as far as they are still there. */
export const sketchers = (d = thisDesk()) => (d.sketch == null ? [] : present(d).filter((s) => d.drawers.has(s.browser)));
const refuse = (text, status = 409) => Object.assign(new Error(text), { status });
/** What someone else does while a sketch is drawn goes in between: the sketch is closed for that moment, which is no step to undo. */
async function stepIn(seat) {
  const others = sketchers();
  if (!others.length || others.includes(seat)) return;
  const id = desk.sketch;
  desk.atEnd = (await desk.bridge.inspect()).timeline.at(-1)?.id === id;
  await desk.bridge.execute('sketch.finish', {});
  desk.reopen = id;
  desk.sketch = null;
}
export async function stepOut() {
  const id = desk.reopen;
  desk.reopen = null;
  if (id == null) return;
  const { timeline } = await desk.bridge.inspect();
  if (!timeline.some((t) => t.id === id)) return;
  // What comes after an open sketch is not shown, so the last one stays the last, unless something is made from it already.
  if (desk.atEnd && timeline.at(-1).id !== id) await desk.bridge.execute('timeline.move_many', { features: withHelpers([id]), after: timeline.at(-1).id }).catch(() => {});
  await desk.bridge.execute('sketch.edit', { sketch: id });
  desk.interrupted = true;
}
/** What only those who draw in the open sketch can do, or nobody while it is open. */
function checkSketch(seat, command) {
  const others = sketchers();
  if (!others.length || others.includes(seat) || !/^(sketch|edit)\./.test(command)) return;
  const [who, what] = [callOf(others[0]), desk.sketchName ?? 'a sketch'];
  throw refuse(/^edit/.test(command) ? `Undo and redo are available again when ${who} finishes ${what}.` : `${who} is editing ${what}. Only one sketch can be open in a tab at a time.`);
}

/** Puts a new tab behind another one and takes the window there. `first` fills it. It needs the document. */
export async function addTab(seat, tab, after, first) {
  metaState.tabs.splice(metaState.tabs.indexOf(after) + 1, 0, tab);
  try {
    return await goTo(seat, tab, {
      first: async () => {
        await first();
        touchDocument();
      },
    });
  } catch (e) {
    metaState.tabs.splice(metaState.tabs.indexOf(tab), 1);
    throw e;
  }
}

/** Deletes a tab. Who is there goes to the one before it. It needs the document. */
export async function removeTab(seat, id) {
  if (metaState.tabs.length <= 1) throw new Error('A document needs at least one tab.');
  const idx = metaState.tabs.findIndex((t) => t.id === id);
  if (idx === -1) throw new Error('This tab was deleted.');
  const [removed] = metaState.tabs.splice(idx, 1);
  const d = deskWith(removed);
  if (d) {
    const next = metaState.tabs[Math.max(0, idx - 1)];
    const there = present(d);
    if (d === deskOf(seat) && !there.includes(seat)) there.push(seat);
    for (const s of there) {
      const to = await goTo(s, next);
      if (s !== seat) tell({ type: 'notice', text: `${callOf(seat)} deleted ${removed.name}.` }, [s]);
      if (to !== d && s !== seat) await refresh(to);
    }
    // Another desk has the next one open already.
    if (d.tab === removed) {
      if (there.length || desks.length > 1) await d.close();
    } else if (there.some((s) => s !== seat)) await refresh(d);
  }
  if (removed.filePath) fs.rmSync(removed.filePath, { force: true });
  const now = deskOf(seat);
  now.told.add(`Delete tab : ${removed.name}`);
  // Closing a studio is a change to the document as well.
  now.tab.unsaved = true;
  return now;
}

/** What was meant for the tab a window showed must not land in another one. */
export function checkTab(req) {
  const seen = req.headers['x-tab'];
  if (seen && seen !== activeTab().id) throw refuse('This tab was changed in the meantime. Try again.');
}
/** Answers a request that changes the open tab: does it, shows it to everyone at the desk and gives the one who asked the new state. `whole`: it concerns other tabs too. */
export async function change(req, res, work, { whole = false, command = '', during = null } = {}) {
  const { seat } = req;
  const job = () =>
    at(thisDesk(), async () => {
      checkTab(req);
      desk.by = seat;
      try {
        checkSketch(seat, command);
        await stepIn(seat);
        // Another change than the one that slow features were set aside for.
        if (tm().held && tm().held.gesture !== during) await release();
        return await work();
      } catch (e) {
        if (!(tm().held?.going && tm().held.gesture === during)) await release().catch(() => {});
        await stepOut().catch(() => {});
        throw e;
      } finally {
        desk.by = null;
      }
    });
  const outcome = await (whole ? withDocument(job) : job());
  broadcast({ type: 'state', state: outcome.state }, res);
  return sendJson(res, 200, outcome);
}
/** The same for one that takes the window to another tab: `work` gives the desk it is at then. */
export async function moving(req, res, work) {
  const outcome = await withDocument(async () => {
    const d = await work();
    return { d, state: await at(d, () => collectFullState()) };
  });
  return apart(outcome.d, () => {
    broadcast({ type: 'state', state: outcome.state }, res);
    return sendJson(res, 200, { state: outcome.state });
  });
}

/** Brings the parts of a STEP or mesh file into the open studio, as one feature. */
export async function insertShape(file, called = path.basename(file)) {
  const had = ((await desk.bridge.inspect())?.bodies || []).map((b) => b.name);
  const r = await desk.bridge.execute(/\.st(e?)p$/i.test(file) ? 'file.insert_step' : 'file.insert_mesh', { path: file }).catch((e) => {
    const why = String(e.message).replaceAll(file, '').replace(/^[\s:]*(invalid input[\s:]*)?/i, '');
    throw new Error(`${called} could not be read: ${why}`);
  });
  const n = ((await desk.bridge.inspect())?.timeline || []).filter((t) => /^Import \d+$/.test(t.name)).length + 1;
  await desk.bridge.execute('timeline.rename', { feature: r.feature, name: `Import ${n}` }).catch(() => {});
  // A mesh has no name of its own, and the engine only knows the file by the name it has here.
  const [body] = r.created_bodies || [];
  const name = path.parse(called).name.trim().slice(0, 60);
  if (!/\.st(e?)p$/i.test(file) && r.created_bodies?.length === 1 && body === path.parse(file).name && name) await desk.bridge.execute('body.rename', { body, name }).catch(() => {});
  await colorParts(had);
}

/** Working copies of the studios that are not on screen. */
export function dropSnapshots(tabs = metaState.tabs) {
  for (const t of tabs) {
    if (!t.filePath) continue;
    try {
      fs.unlinkSync(t.filePath);
    } catch {}
  }
}

/** A studio from a saved document carries its dialog values and hidden parts in its own file. */
/** Brings inserted variables up to date with the Variable Studios they come from. */
async function syncVariables(br, tab) {
  const { uses } = tab.meta;
  if (!Object.keys(uses).length) return;
  const now = new Map((await br.execute('parameters.list', { filter: 'user' })).parameters.map((p) => [p.name, p]));
  const change = [];
  for (const [key, names] of Object.entries(uses)) {
    const from = tabOf(key)?.vars ?? [];
    // Renamed ones keep their uses.
    for (const v of from) {
      const was = now.has(v.name) ? null : names.find((n) => v.was?.includes(n) && now.has(n) && !from.some((x) => x.name === n));
      if (!was) continue;
      await br.execute('parameters.change', { name: was, new_name: v.name });
      now.set(v.name, now.get(was));
      now.delete(was);
      names[names.indexOf(was)] = v.name;
    }
    for (const v of from) {
      const old = now.get(v.name);
      // One of the studio's own keeps its name.
      if (old && !names.includes(v.name)) continue;
      if (!old || old.expression !== v.expression || (old.comment || '') !== (v.comment || '')) change.push(v);
    }
    const gone = names.filter((n) => !from.some((v) => v.name === n) && now.has(n));
    uses[key] = from.filter((v) => !now.has(v.name) || names.includes(v.name)).map((v) => v.name);
    await dropVariables(gone, br);
    if (!tabOf(key)) delete uses[key];
  }
  if (change.length) await br.execute('parameters.import', { text: JSON.stringify(change) });
}

export const tabOf = (key) => tabsHere().find((t) => t.key === key);
/** The engine knows a studio by its file only. */
export const withNamesOfTabs = (text) => metaState.tabs.reduce((t, { key, name }) => t.replaceAll(path.resolve(links.file(key)), name), String(text));
const sources = (tab) => Object.keys(tab.from || {}).map((key) => tabOf(key)).filter(Boolean);
const statesOf = (tab) => JSON.stringify(sources(tab).map(stateOf));
/** Whether something this studio takes from others has changed there, or in what those take from others. One that somebody works on is brought up to date there. */
export const isStale = (tab, seen = new Set([tab])) =>
  sources(tab).some((t) => {
    if (stateOf(t) !== tab.from[t.key]) return true;
    const there = deskWith(t);
    if (seen.has(t) || t.stuck === statesOf(t) || (there && present(there).length)) return false;
    return isStale(t, seen.add(t));
  });
/** Whether a studio takes parts from another, directly or through others. */
const dependsOn = (tab, key) => Object.keys(tab.from || {}).some((k) => k === key || (tabOf(k) && dependsOn(tabOf(k), key)));

/** The name `tab` has for some parts of another studio, or for one of its configurations. */
function pickFor(tab, { key, parts = null, configuration = null }) {
  const picks = (tab.picks ??= {});
  const same = (p) => p.key === key && p.configuration === configuration && JSON.stringify(p.parts) === JSON.stringify(parts);
  let id = Object.keys(picks).find((k) => same(picks[k]));
  if (!id) picks[(id = crypto.randomUUID().slice(0, 8))] = { key, parts, configuration };
  return id;
}
/** The file of a studio for others to take parts from, with all the copies of its simplified patterns. `inside` a job of the preview engine, that holds something else afterwards. */
async function bringWhole(tab, inside = false) {
  await readPendingMeta(tab);
  if (!isSimplified(tab.meta) || !tab.filePath || links.isWhole(tab)) return links.bring(tab);
  const make = async () => {
    await desk.copy.execute('doc.open', { path: tab.filePath });
    await makeWhole(desk.copy, tab.meta);
    await desk.copy.execute('file.save_as', { path: desk.wiresFile, overwrite: true });
    links.keepWhole(tab, desk.wiresFile);
  };
  await (inside ? make() : desk.twin.wait(make, { lend: true }));
  return links.bring(tab);
}
/** Writes the file of a pick. The preview engine makes it, which afterwards holds something else. */
async function cutPick(id, { key, parts, configuration }) {
  const source = tabOf(key);
  if (links.has(source, id)) return links.file(key, id);
  const br = desk.copy;
  await readPendingMeta(source);
  const drawn = isSimplified(source.meta) && source.filePath;
  await br.execute('doc.open', { path: drawn ? source.filePath : links.bring(source) });
  if (configuration != null) await br.execute('config.activate', { row: configuration });
  if (drawn) await makeWhole(br, source.meta);
  if (parts) {
    const names = ((await br.inspect()).bodies || []).map((b) => b.name);
    const gone = parts.filter((n) => !names.includes(n));
    if (gone.length) throw new Error(`There is no ${gone.join(', ')} in ${source.name}${configuration != null ? ' in this configuration' : ' any more'}.`);
    const rest = names.filter((n) => !parts.includes(n));
    if (rest.length) await br.execute('solid.remove', { bodies: rest });
  }
  await br.execute('file.save_as', { path: desk.wiresFile, overwrite: true });
  return links.keep(source, id, desk.wiresFile);
}
/** The same from a job of the main engine. */
async function bringPick(id, pick) {
  if (links.has(tabOf(pick.key), id)) return links.file(pick.key, id);
  return desk.twin.wait(() => cutPick(id, pick), { lend: true });
}
/** The file with what is wanted of a studio: { key, parts, configuration }. */
export async function bringFor(tab, want) {
  if (!want.parts && want.configuration == null) return { file: await bringWhole(tabOf(want.key)), pick: null };
  const pick = pickFor(tab, want);
  return { file: await bringPick(pick, tab.picks[pick]), pick };
}
/** Brings the picks up to date that a studio `br` has open is made with. What cannot be made stays as it was. */
async function syncPicks(br, tab) {
  if (!Object.values(tab.picks || {}).some((p) => tabOf(p.key) && stateOf(tabOf(p.key)) !== tab.from?.[p.key])) return;
  const ids = (await br.execute('component.links', {})).links.map((l) => links.pickOf(l.file ?? l.path)).filter((id) => tab.picks[id] && tabOf(tab.picks[id].key));
  for (const id of ids) {
    if (links.has(tabOf(tab.picks[id].key), id)) continue;
    await (br === desk.bridge ? bringPick : cutPick)(id, tab.picks[id]).catch((e) => broadcast({ type: 'notice', text: `${tab.name} keeps the part it had: ${withNamesOfTabs(e.message)}` }));
  }
  if (br !== desk.bridge && ids.length) await br.execute('doc.open', { path: tab.filePath });
}

/** Writes the files of studios with simplified patterns that a studio `br` has open takes parts from. */
async function syncWhole(br, tab) {
  let made = false;
  for (const key of Object.keys(tab.from || {})) {
    const source = tabOf(key);
    if (!source || source.type === 'variable-studio' || stateOf(source) === tab.from[key]) continue;
    await readPendingMeta(source);
    if (!isSimplified(source.meta) || links.isWhole(source)) continue;
    await bringWhole(source, br !== desk.bridge);
    made = true;
  }
  if (made && br !== desk.bridge) await br.execute('doc.open', { path: tab.filePath });
}
/** Brings the parts of other studios up to date in a studio that `br` has open. */
async function syncLinks(br, tab) {
  const stale = (key) => tabOf(key) && tabOf(key).type !== 'variable-studio' && stateOf(tabOf(key)) !== tab.from[key];
  if (!Object.keys(tab.from || {}).some(stale)) return;
  const { links: held } = await br.execute('component.links', {});
  const again = [];
  for (const l of held) {
    const key = links.keyOf(l.file ?? l.path);
    if (!stale(key)) continue;
    const pick = links.pickOf(l.file ?? l.path);
    const file = pick ? links.file(key, pick) : links.bring(tabOf(key));
    if (pick && !fs.existsSync(file)) continue;
    // The document comes from another computer.
    if (!l.found || path.resolve(l.file).toLowerCase() !== path.resolve(file).toLowerCase()) await br.execute('component.relink', { component: l.component, path: file });
    else again.push(l.component);
  }
  if (again.length) await br.execute('component.update_links', { components: again, allow_failing_features: true });
}
/** Brings a studio that `br` has open up to date with all it takes from others. */
async function syncTab(br, tab) {
  try {
    await syncPicks(br, tab);
    await syncWhole(br, tab);
    await syncVariables(br, tab);
    await syncLinks(br, tab);
  } catch (e) {
    tab.stuck = statesOf(tab);
    return console.warn('[Links]', e.message);
  }
  tab.stuck = null;
  for (const key of new Set([...Object.keys(tab.from || {}), ...Object.keys(tab.meta.uses)])) if (tabOf(key)) (tab.from ??= {})[key] = stateOf(tabOf(key));
}

/** Brings a studio that is not open up to date, and first those it takes from. Call it from a job of the main engine. */
export async function freshen(tab, seen = new Set()) {
  if (seen.has(tab)) return;
  seen.add(tab);
  const there = desk.old ? null : deskWith(tab);
  if (there && there !== thisDesk()) {
    // Someone works on it; it is taken as it is at this moment. One that everybody left is still as they left it.
    if (!present(there).length && isStale(tab)) await at(there, renew);
    if (tab.unsaved || there.bridge.revision !== tab.loaded?.revision) await at(there, saveActiveTabSnapshot);
    return;
  }
  for (const key of Object.keys(tab.from || {})) if (tabOf(key) && tabOf(key) !== activeTab()) await freshen(tabOf(key), seen);
  if (!isStale(tab) || !tab.filePath) return;
  await readPendingMeta(tab);
  await desk.twin.wait(
    async () => {
      const next = `${tabSnapshotPath(tab.id)}.next`;
      await desk.copy.execute('doc.open', { path: tab.filePath });
      await syncTab(desk.copy, tab);
      tab.meta.late = true;
      await desk.copy.execute('file.save_as', { path: desk.wiresFile, overwrite: true });
      await writeWithOwn(desk.wiresFile, next, { ui: packTabMeta(tab.meta) });
      fs.renameSync(next, tabSnapshotPath(tab.id));
    },
    { lend: true }
  );
  Object.assign(tab, { filePath: tabSnapshotPath(tab.id), mark: null, unsaved: true, rev: crypto.randomUUID().slice(0, 12) });
}

/** Puts a drawing on the model as it is now. The drawing is part of the file of a design, a copy of what it shows. */
async function updateDrawing(tab) {
  const { key, pick } = tab.meta.drawn;
  const source = tabOf(key);
  if (!source || tab.from?.[key] === stateOf(source)) return;
  tab.from = { ...tab.from, [key]: stateOf(source) };
  const file = pick ? await bringPick(pick, tab.picks[pick]) : await bringWhole(source);
  const next = `${tabSnapshotPath(tab.id)}.next`;
  await writeWithDrawings(file, tab.filePath, next, { ui: packTabMeta(tab.meta) });
  fs.renameSync(next, tabSnapshotPath(tab.id));
  Object.assign(tab, { filePath: tabSnapshotPath(tab.id), mark: null, unsaved: true });
}

/** Opens a studio of the document, with everything it takes from others as it is there now. */
export async function showTab(tab) {
  await bringTab(tab);
  if (desk.old || !isDrawing(tab)) return;
  const kept = await keepLimits(desk.bridge, tab.meta.limits).catch((e) => console.warn('[Limits]', e.message));
  if (!kept) return;
  tab.meta.limits = kept.limits;
  if (!kept.moved) return;
  await saveActiveTabSnapshot();
  await loadTab(tab);
}
async function bringTab(tab) {
  desk.tab = tab;
  if (!desk.old) for (const key of Object.keys(tab.from || {})) if (tabOf(key)) await freshen(tabOf(key)).catch((e) => console.warn('[Links]', e.message));
  if (!desk.old)
    for (const t of sources(tab))
      if (t.meta?.late && Object.keys(t.meta.follows || {}).length) broadcast({ type: 'notice', text: `Open ${t.name} to finish updating ${tab.name}.` });
  await readPendingMeta(tab);
  if (tab.meta.drawn) {
    if (!desk.old) await updateDrawing(tab).catch((e) => broadcast({ type: 'notice', text: `${tab.name} shows the model as it was: ${withNamesOfTabs(e.message)}` }));
    return loadTab(tab);
  }
  await loadTab(tab);
  if (desk.old || !(isStale(tab) || Object.keys(tab.meta.uses).length)) return;
  if (isDrawing(tab)) await desk.bridge.execute('drawing.close', {});
  await syncTab(desk.bridge, tab);
  const now = await desk.bridge.inspect();
  if (now.revision === tab.loaded.revision) return;
  tab.meta.late = true;
  // It is no step of the user's that could be undone.
  await saveActiveTabSnapshot();
  await loadTab(tab);
}

/** Where a command names a studio of the document, it gets the file that studio is in. */
export async function withStudio(job) {
  // A joint is changed as such, and where its parts are now.
  if (job?.command === 'joint.create' && job.editing != null) {
    const { limits, ...params } = job.params;
    return { ...job, again: { command: 'joint.edit', params: { ...params, joint: job.editing.id ?? job.editing } }, always: true, limits };
  }
  // Only the sizes of a feature that was not made with a dialog.
  if (job?.command === 'timeline.edit') return { ...job, again: { command: job.command, params: job.params }, always: true };
  const key = /^@studio:(.+)$/.exec(job?.params?.path ?? '')?.[1];
  if (!key) return job;
  const source = tabOf(key);
  if (!source) throw new Error('This Part Studio was deleted.');
  if (source === activeTab() || dependsOn(source, activeTab().key)) throw new Error(`${source.name} itself takes parts from this studio.`);
  await freshen(source);
  let { path: _, parts = null, ...params } = job.params;
  const { file, pick } = await bringFor(activeTab(), { key, parts, configuration: parts ? params.configuration : null });
  // The file of a pick is that configuration already.
  if (pick) delete params.configuration;
  const component = job.editing != null ? tm().built[job.editing?.id ?? job.editing]?.component : null;
  // The component stays the same one, with whatever comes after it.
  const again = component != null ? { command: 'component.relink', params: { component, path: file, parameters: params.parameters ?? null, configuration: params.configuration ?? null, ...(pick ? { names: 'sync' } : {}) } } : null;
  // An assembly comes as one thing, not as the components it is made of.
  return { ...job, params: { ...params, path: file, ...(source.type === 'assembly' ? { structure: false } : {}) }, again, source: key };
}
/** Takes inserted variables out again. Those still in use stay, as this studio's own. */
export async function dropVariables(names, br = desk.bridge) {
  for (let left = names, before = Infinity; left.length && left.length < before; ) {
    before = left.length;
    const still = [];
    for (const name of left) await br.execute('parameters.delete', { name }).catch(() => still.push(name));
    left = still;
  }
}

export async function readPendingMeta(tab) {
  if (!tab.metaPending) return;
  tab.metaPending = false;
  tab.meta = unpackTabMeta(readOwn(tab.filePath)?.ui ?? recalled(metaState.docId, tab.filePath, tab.key));
}

/** A thread that is only noted stands on a face that is still round; a modelled one has replaced it. */
export const isCut = ({ cylinder: c }, t) => {
  if (!c || Math.abs(c.radius - t.radius) > 1e-3 * t.radius) return false;
  const off = t.axis_point.map((x, k) => x - c.origin[k]);
  const along = off.reduce((n, x, k) => n + x * t.axis[k], 0);
  return Math.hypot(...off.map((x, k) => x - along * t.axis[k])) < 1e-3;
};

/** Starts an engine. Its first save of a part loads the writer and takes about a second, which nobody should have to wait for later. */
async function warmUp(br, folder) {
  await br.start();
  const file = path.join(folder, `warm-${nextId()}.sc`);
  try {
    await br.execute('solid.box', { length: 1, width: 1, height: 1 });
    await br.execute('file.save_as', { path: file, overwrite: true });
    learnEngine(file);
  } catch (e) {
    console.warn('[Engine] could not warm up:', e.message);
  }
  await br.execute('file.new', {});
  fs.rmSync(file, { force: true });
}
