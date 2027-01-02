/** Answers the requests of the windows. */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { encode, shapesBy } from '../cache.mjs';
import { apart, at, desk, desks, hasDocument, thisDesk, withDocument } from '../desks.mjs';
import { holdAt, keepLimits, measure, pickLine } from '../drawing.mjs';
import { exportModel } from '../exports.mjs';
import { SHAPES, fileName, within } from '../files.mjs';
import { stateOf } from '../links.mjs';
import { modelDimensions } from '../model-dimensions.mjs';
import { FRAME } from '../pack.mjs';
import { writeWithDrawings } from '../scfile.mjs';
import { EXPORT_DIR, TAB_NAMES, UPLOAD_DIR, activeTab, checkAsked, history, links, makeTab, metaState, packTabMeta, people, personOf, tabsHere, tm, took } from './base.mjs';
import { bringMaterial, changeFeature, colorParts, followInstances, forgetLook, isSimplified, makeWhole, nameParts, noteRename, runFeature, syncRenames, takeBack } from './build.mjs';
import { opened, report } from './front.mjs';
import { asideStep, comeTo, going, learn, noteHeld, park, release, slowOnes, watch } from './held.mjs';
import { keepVersion } from './lending.mjs';
import { READS, bodiesBefore, computePreview, finalBodies, finePreview, onLoan, tryJoint } from './previews.mjs';
import { loadTab, openDocument, renameDocument, saveActiveTabSnapshot, saveDocument, tabSnapshotPath, touchDocument, working } from './saving.mjs';
import { appearancesIn, countAndSize, lookAfter, placements, readShapes, snapshotBodiesFrom, withHelpers } from './shapes.mjs';
import { matchConfig, matchSizes } from './configs.mjs';
import { gridResult, gridSteps } from './grid.mjs';
import { collectFullState, dialogsAt, faceSketches, keepOutline, markHelpers, noteBar, noteGesture, notePattern, setAside, sketchesIn } from './state.mjs';
import { bringOthers, canTravel, depthOf, edited, follow, keepNow, known, loadStudios, noteState, saveNow, settle, tabsOf, tellOf, tooLong, travel } from './steps.mjs';
import { addTab, bringFor, callOf, change, checkTab, deskWith, dropVariables, freshen, goTo, insertShape, moving, readPendingMeta, readyDesk, removeTab, tabOf, withNamesOfTabs, withStudio } from './tabs.mjs';
import { broadcast, deskOf, lead, present, refreshAll, seats, tell, tellCommon } from './windows.mjs';

/** What cannot be done to an older state. */
const CHANGING = /^\/api\/(feature\/(commit|edit)|execute|appearance|parameters|follow|tabs\/(create|import|duplicate|rename|close)|drawing\/(create|model))$/;

const PICTURES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };

/** Font families installed on this computer, asked for once. */
let fontList = null;
const listFonts = () =>
  new Promise((resolve) => {
    const [tool, args] =
      process.platform === 'win32'
        ? ['powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name']]
        : ['fc-list', ['--format', '%{family[0]}\n']];
    execFile(tool, args, { windowsHide: true, maxBuffer: 1 << 24 }, (error, out) => {
      if (error) fontList = null;
      resolve([...new Set(String(out || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)));
    });
  });

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      let asked;
      try {
        asked = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reject(new Error('Invalid JSON body'));
      }
      try {
        checkAsked(asked);
        resolve(asked);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export function sendJson(res, status, data) {
  const body = encode(data, res.browser);
  const packed = res.packed && body.length > 2048;
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'application/json; charset=utf-8' : FRAME,
    'Cache-Control': 'no-store',
    ...(packed && { 'Content-Encoding': 'gzip' }),
  });
  if (!packed) return void res.end(body);
  zlib.gzip(body, { level: 3 }, (_, data) => res.end(data));
}
/** Whether a feature takes parts from another tab. */
const takesFrom = (job) => /^@studio:/.test(job?.params?.path ?? '');

/** Does what a window asks, at its desk. */
export async function answer(req, res, url, pathname, person) {
  const { seat } = req;
  {
    if (person && CHANGING.test(pathname)) desk.doers.set(person.id, person.name);
    if (CHANGING.test(pathname)) {
      const t0 = performance.now();
      res.on('finish', () => {
        took.push(Math.round(performance.now() - t0));
        if (took.length > 20) took.shift();
      });
    }
    if (desk.old && req.method === 'POST' && CHANGING.test(pathname)) return sendJson(res, 423, { error: 'This is an older state of the document. Restore it to change it.' });

    await opened;
    if (pathname === '/api/state' && req.method === 'GET') {
      const state = await desk.bridge.runSerial(() => collectFullState());
      return sendJson(res, 200, state);
    }

    // A browser that missed something asks for it by number.
    if (pathname === '/api/shapes' && req.method === 'POST') {
      const { ids } = await readJsonBody(req);
      res.browser = null;
      return sendJson(res, 200, { bodies: shapesBy(ids || [], desks.flatMap((d) => d.slots.all())).map((shape) => ({ shape })) });
    }

    if (pathname === '/api/commands' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const result = await desk.bridge.runSerial(() => desk.bridge.listCommands(q));
      return sendJson(res, 200, { commands: result });
    }

    if (pathname === '/api/preview' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body?.command) return sendJson(res, 400, { error: 'Missing preview command' });
      try {
        const preview = await computePreview(takesFrom(body) ? await withDocument(() => at(thisDesk(), () => withStudio(body))) : ['joint.create', 'timeline.edit'].includes(body.command) ? await withStudio(body) : body, seat);
        return sendJson(res, 200, preview);
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: withNamesOfTabs(err?.message || String(err)), bodies: null });
      }
    }

    if (pathname === '/api/preview/fine' && req.method === 'POST') return sendJson(res, 200, await finePreview(seat));

    if (pathname === '/api/final' && req.method === 'POST') {
      return sendJson(res, 200, { bodies: await finalBodies() });
    }

    if (pathname === '/api/feature/inspect' && req.method === 'POST') {
      const body = await readJsonBody(req);
      checkTab(req);
      learn(body.due);
      let there = null;
      if (tm().held) {
        // It is worked out from what comes before it, so that has to be there.
        watch();
        there = await at(thisDesk(), async () => (await comeTo(body.feature)) && { bodies: (await snapshotBodiesFrom(desk.bridge, true, readShapes, { only: body.only })).bodies, state: await collectFullState() });
      }
      const data = await desk.bridge.runSerial(async () => {
        const info = await desk.bridge.execute('timeline.inspect', { feature: body.feature });
        const d = await desk.bridge.inspect();
        const idx = (d?.timeline || []).findIndex((t) => t.id === info?.id);
        // Parts taken from another studio may have been renamed there.
        const pick = activeTab().picks?.[links.pickOf(tm().built[info?.id]?.params?.path ?? '')];
        const ui = tm().featureUi[info?.id];
        if (pick?.parts && ui?.values) {
          for (const k of Object.keys(ui.values)) if (k.startsWith('part:')) delete ui.values[k];
          for (const n of pick.parts) ui.values[`part:${n}`] = true;
        }
        return { info, position: idx >= 0 ? idx + 1 : null, featurePos: idx >= 0 ? idx + 1 : null, ui: tm().featureUi[info?.id] || null, sig: tm().sig[info?.id] || null };
      });
      // A feature that starts from a face owns a helper sketch right before it: roll back past that too.
      if (data.position != null) data.position -= faceSketches(data.info?.definition).length;
      data.position -= tm().parts[data.info?.id]?.length || 0;
      if (there) Object.assign(data, { baseBodies: there.bodies, state: there.state });
      else data.baseBodies = data.position != null ? await bodiesBefore(data.position, body.only) : [];
      return sendJson(res, 200, data);
    }

    if (pathname === '/api/feature/commit' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return change(req, res, async () => {
        const body = await withStudio(asked);
        const d = await desk.bridge.inspect();
        if (d?.active_sketch != null) await desk.bridge.execute('sketch.finish', {});
        let result;
        let id;
        // That may be more steps than the engine takes back; the history can then.
        if (body.before?.length > 25) {
          const write = await noteState();
          if (write) void history.then(write).catch(() => {});
        }
        if (body.editing != null) edited(body.editing);
        let before = await desk.bridge.inspect();
        const depth = depthOf(before);
        const refuse = async (e) => {
          await takeBack(depth).catch(() => {});
          throw e;
        };
        // A sketch it was made from already stays as it is, shown or hidden.
        const used = body.editing != null && body.consumes?.length ? sketchesIn((await desk.bridge.execute('timeline.inspect', { feature: body.editing }).catch(() => null))?.definition) : [];
        if (body.editing != null) {
          const slow = await slowOnes(body.gesture, before.timeline.findIndex((t) => t.id === body.editing));
          noteHeld(body.gesture, slow);
          if (slow.length) await desk.bridge.run(asideStep(slow)).catch(refuse);
          if (tm().held?.parked) await comeTo(body.editing, true).catch(refuse);
          else await park(body.gesture, before.timeline.findIndex((t) => t.id === body.editing), slow).catch(refuse);
          before = await desk.bridge.inspect();
          result = await changeFeature(body.editing, body).catch(refuse);
          id = body.editing;
          if (result?.canvas != null) {
            delete tm().featureUi[id];
            delete tm().built[id];
            id = result.feature;
          }
          const from = result.joint == null ? (await desk.bridge.inspect()).timeline.find((t) => t.id === id)?.name : null;
          if (body.name && result.joint != null) await desk.bridge.execute('joint.edit', { joint: id, name: body.name }).catch(() => {});
          else if (body.name && from !== body.name && (await desk.bridge.execute('timeline.rename', { feature: id, name: body.name }).then(() => true, () => false))) await noteRename({ kind: 'feature', id, from, to: body.name });
        } else {
          result = await runFeature(desk.bridge, body, body.name).catch(refuse);
          desk.built = true;
          id = result?.feature ?? result?.joint;
          if (result?.joint != null) desk.told.add(`Insert joint : ${body.name}`);
          if (result.parts?.length) {
            tm().parts[id] = result.parts;
            tm().partKinds[id] = JSON.stringify(body.before.map((s) => [s.command, Boolean(s.draw)]));
          }
        }
        // It stays a feature without a dialog of its own.
        const plain = body.command === 'timeline.edit';
        if (id != null && !plain) tm().built[id] = body.steps ? { steps: body.steps } : { command: body.command, params: result?.filled ?? (body.params || {}), ...(result?.canvas != null ? { canvas: result.canvas } : {}), ...(result?.component != null ? { component: result.component } : {}), ...(body.full ? { full: body.full } : {}) };
        if (body.source) (activeTab().from ??= {})[body.source] = stateOf(tabOf(body.source));
        if (body.command === 'canvas.decal') {
          tm().pictures = true;
          fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
        if (id != null && body.ui && !plain) tm().featureUi[id] = body.ui;
        if (id != null && body.sig && !plain) tm().sig[id] = body.sig;
        if (id != null) {
          if (body.follows) tm().follows[id] = true;
          else delete tm().follows[id];
        }
        for (const sid of (body.consumes || []).map(Number)) {
          if (tm().hiddenSketches.has(sid) || used.includes(sid)) continue;
          tm().hiddenSketches.add(sid);
          if (id != null) (tm().hid[id] ??= []).push(sid);
        }
        // Its slabs take the place of the sketches they are made of.
        if (result?.slabs?.length) for (const sid of result.sketches) tm().hiddenSketches.add(sid);
        const had = (before?.bodies || []).map((b) => b.name);
        // What is made of a mesh is called after it.
        if (id != null && !plain && !body.source && !body.command?.startsWith('mesh.') && activeTab().type !== 'assembly') await nameParts(id, had, result?.remade);
        else if (id != null && !body.source && activeTab().type === 'part-studio') await colorParts(had);
        // A new part may get the name of one that was hidden or coloured and is gone.
        if (body.editing == null) for (const { name } of (await desk.bridge.inspect())?.bodies || []) if (!had.includes(name)) forgetLook(name);
        if (body.editing != null) await matchSizes();
        const state = await collectFullState();
        noteGesture('feature', body.gesture || `feature-${Date.now()}`, depth, state.doc.undo);
        if (!going()) await noteBar('feature');
        return { result: { ...result, feature: id }, state };
      }, { whole: takesFrom(asked), during: asked.gesture });
    }

    /** One window lets the features it works out follow what other tabs changed. */
    if (pathname === '/api/follow' && req.method === 'POST') {
      const { done, again, through } = await readJsonBody(req);
      // Slow features that were set aside for a change and have not come back with it are as they were.
      if (through) return change(req, res, async () => (await release(), { state: await collectFullState() }), { during: through });
      if (again) {
        // It went to another tab before it was through.
        const tab = metaState.tabs.find((t) => t.id === again);
        if (!tab) return sendJson(res, 200, { due: false });
        await readPendingMeta(tab);
        tab.meta.late = true;
        const d = deskWith(tab);
        if (d) d.following = null;
        if (d && (present(d).length || tab.meta.held)) await at(d, async () => (await release(), broadcast({ type: 'state', state: await collectFullState() })));
        return sendJson(res, 200, { due: false });
      }
      if (!done) {
        const due = Boolean(tm().late) && !desk.old && !present(thisDesk()).includes(desk.following);
        if (due) desk.following = seat;
        return sendJson(res, 200, { due });
      }
      return change(req, res, async () => {
        tm().late = false;
        desk.following = null;
        // It is no step of the user's that could be undone.
        if (tm().gestures.length && tm().gestures.every(([, , id]) => id === done) && depthOf(await desk.bridge.inspect()) === tm().gestures.at(-1)[1]) {
          await saveActiveTabSnapshot();
          await loadTab(activeTab());
        }
        return { state: await collectFullState() };
      }, { whole: true });
    }

    if (pathname === '/api/feature/edit' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return change(req, res, async () => {
        const result = await desk.bridge.execute('timeline.edit', {
          feature: body.feature,
          set: body.set || {},
        }, { also: lookAfter('feature') });
        const state = await collectFullState();
        return { result, state };
      });
    }

    if (pathname === '/api/parameters' && req.method === 'GET') {
      const result = await desk.bridge.runSerial(() => desk.bridge.execute('parameters.list', {}));
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/parameters' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return change(req, res, async () => {
        const studio = body.studio && (metaState.tabs.find((t) => t.key === body.studio)?.name ?? 'Variable Studio');
        desk.told.add(studio ? `${body.action === 'insert' ? 'Insert' : 'Remove'} : ${studio}` : `Edit : Variable #${body.new_name || body.name}`);
        let result;
        const depth = depthOf(await desk.bridge.inspect());
        learn(body.due);
        const slow = body.action === 'change' && body.expression != null && desk.sketch == null ? await slowOnes(body.gesture, -1) : [];
        noteHeld(body.gesture, slow);
        if (slow.length) await desk.bridge.run(asideStep(slow));
        if (body.action === 'change' && body.expression != null && desk.sketch == null) await park(body.gesture, -1, slow);
        if (body.action === 'add') {
          result = await desk.bridge.execute('parameters.add', {
            name: body.name,
            expression: body.expression,
            ...(body.unit != null ? { unit: body.unit } : {}),
            comment: body.comment || '',
          });
        } else if (body.action === 'change') {
          result = await desk.bridge.execute('parameters.change', {
            name: body.name,
            ...(body.expression != null ? { expression: body.expression } : {}),
            ...(body.unit != null ? { unit: body.unit } : {}),
            ...(body.new_name ? { new_name: body.new_name } : {}),
            ...(body.comment != null ? { comment: body.comment } : {}),
          });
          const v = body.new_name && activeTab().vars?.find((x) => x.name === body.name);
          if (v) Object.assign(v, { name: body.new_name, was: [...(v.was || []), body.name] });
        } else if (body.action === 'move') {
          result = await desk.bridge.execute('parameters.move', { name: body.name, ...(body.before ? { before: body.before } : { after: body.after }) });
        } else if (body.action === 'delete') {
          result = await desk.bridge.execute('parameters.delete', { name: body.name });
        } else if (body.action === 'insert') {
          const from = metaState.tabs.find((t) => t.key === body.studio && t.type === 'variable-studio');
          if (!from) throw new Error('This Variable Studio was deleted.');
          const own = new Set((await desk.bridge.execute('parameters.list', { filter: 'user' })).parameters.map((p) => p.name));
          const clash = (from.vars || []).filter((v) => own.has(v.name)).map((v) => `#${v.name}`);
          if (clash.length) throw new Error(`${from.name} cannot be inserted: this studio has its own ${clash.join(', ')}.`);
          tm().uses[from.key] = (from.vars || []).map((v) => v.name);
          (activeTab().from ??= {})[from.key] = stateOf(from);
          if (from.vars?.length) result = await desk.bridge.execute('parameters.import', { text: JSON.stringify(from.vars) });
          touchDocument();
        } else if (body.action === 'detach') {
          await dropVariables(tm().uses[body.studio] || []);
          delete tm().uses[body.studio];
          delete activeTab().from?.[body.studio];
          touchDocument();
        } else {
          throw new Error(`Unknown parameter action: ${body.action}`);
        }
        if (body.expression != null) await matchConfig('parameters.change');
        const state = await collectFullState();
        noteGesture('parameters', body.gesture ?? `config-${Date.now()}`, depth, state.doc.undo);
        if (!going()) await noteBar('parameters');
        return { result, state };
      }, { during: body.gesture });
    }

    if (pathname.startsWith('/api/image/') && req.method === 'GET') {
      const file = path.join(UPLOAD_DIR, path.basename(decodeURIComponent(pathname)));
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'No such picture' });
      res.writeHead(200, { 'Content-Type': PICTURES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'max-age=31536000, immutable' });
      return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }

    if (pathname === '/api/upload' && req.method === 'POST') {
      const ext = path.extname(url.searchParams.get('name') || '').toLowerCase();
      if (!PICTURES[ext] && ext !== '.dxf' && !SHAPES.test(ext)) return sendJson(res, 400, { error: `Files of the kind "${ext || 'unknown'}" cannot be inserted.` });
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 64 << 20) return sendJson(res, 413, { error: 'The file is larger than 64 MB.' });
        chunks.push(c);
      }
      const data = Buffer.concat(chunks);
      const file = path.join(UPLOAD_DIR, crypto.createHash('sha256').update(data).digest('hex') + ext);
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      fs.writeFileSync(file, data);
      return sendJson(res, 200, { path: file });
    }

    if (pathname === '/api/fonts' && req.method === 'GET') {
      fontList ??= listFonts();
      return sendJson(res, 200, { fonts: await fontList });
    }

    if (pathname === '/api/execute' && req.method === 'POST') {
      const body = await readJsonBody(req);
      let { command } = body || {};
      // `$held` marks geometry that only holds a constraint to something outside the sketch: it stays invisible.
      // `$dropped` marks copies of a pattern that were deleted while others stay.
      const { $held: isHeld, $dropped: isDropped, ...params } = body?.params || {};
      if (!command || typeof command !== 'string') {
        return sendJson(res, 400, { error: 'Missing command id' });
      }
      const way = { 'edit.undo': -1, 'edit.redo': 1 }[command];
      // Where the engine knows no further the tab is loaded as it was, with what it takes from others.
      const design = way && (await desk.bridge.runSerial(() => desk.bridge.inspect()));
      return change(req, res, async () => {
        const depth = tm().undoDepth;
        if (way && tm().adopted.at(-1)?.[0] !== depth) {
          const design = await desk.bridge.inspect();
          if (!design?.[way < 0 ? 'undo' : 'redo'] || (way < 0 ? tooLong(design) : tm().refused === depth)) {
            if (!canTravel(way, design) || !hasDocument() || !(await travel(way))) throw new Error(`Nothing to ${way < 0 ? 'undo' : 'redo'}.`);
            tellOf(command, params);
            return { result: {}, state: await collectFullState() };
          }
        }
        // Nothing was changed in the sketch: it closes without a step to undo.
        const idle = /^sketch\.(cancel|finish)$/.test(command) && desk.entered === desk.bridge.revision;
        if (idle) command = 'sketch.finish';
        tellOf(command, params);
        if (command === 'material.assign') {
          await bringMaterial(params.material, personOf(req));
          body.gesture ||= `material-${Date.now()}`;
        }
        const adopted = command === 'edit.undo' && tm().adopted.at(-1)?.[0] === depth ? tm().adopted.pop() : null;
        if (adopted) {
          const [, sid, ids] = adopted;
          tm().used[sid] = (tm().used[sid] || []).filter((id) => !ids.includes(id));
          return { result: {}, state: await collectFullState() };
        }
        // Parts of a feature come and go with it.
        if (/^timeline\.(delete|suppress|group|move_many)$/.test(command)) {
          if (params.feature != null) params.features = [params.feature];
          delete params.feature;
          if (params.features) params.features = withHelpers(params.features);
          // A feature goes after the one before it, whose hidden steps come first; so nothing gets between them.
          if (command === 'timeline.move_many' && params.after === null) {
            delete params.after;
            params.position = 0;
          }
        }
        const renaming =
          command === 'body.rename'
            ? { kind: 'body', from: params.body, to: params.name }
            : command === 'timeline.rename'
            ? { kind: 'feature', id: params.feature, from: (await desk.bridge.inspect())?.timeline?.find((t) => t.id === params.feature)?.name, to: params.name }
            : null;
        const steps = /^edit\.(undo|redo)$/.test(command) ? new Set((await desk.bridge.inspect())?.timeline?.map((t) => t.id)) : null;
        const was = activeTab().type === 'assembly' && !steps ? (await placements(desk.bridge)).list : null;
        const run = tm().gestures.find(([from, to]) => (command === 'edit.undo' ? to === depth : command === 'edit.redo' && from === depth));
        const first = command === 'sketch.redefine' && desk.sketch != null ? await keepOutline(desk.sketch) : [];
        if (first.length) body.gesture ||= `plane-${Date.now()}`;
        // Someone else changed the model meanwhile, so the engine only knows the sketch as it was then.
        const cut = command === 'sketch.cancel' && desk.interrupted ? { fresh: desk.fresh === desk.sketch, id: desk.sketch } : null;
        learn(body.due);
        const drawn = command === 'sketch.finish' && !idle ? (await desk.bridge.inspect()).timeline.findIndex((t) => t.id === desk.sketch) : null;
        const slow = drawn != null ? await slowOnes(body.gesture, drawn) : [];
        noteHeld(body.gesture, slow);
        const grid = await gridSteps(command, params);
        if (grid) body.gesture ||= `grid-${Date.now()}`;
        let result = await desk.bridge.run(grid?.steps ?? [...first, ...asideStep(slow), ...Array(run ? run[1] - run[0] : 1).fill([command, params])], { also: lookAfter(command), all: Boolean(grid) });
        if (grid) result = await gridResult(grid, result);
        if (result?.lost) tell({ type: 'notice', text: 'Dimensions and constraints on copies of the pattern were removed.' }, [seat]);
        if (/^sketch\.create(3d)?$/.test(command)) desk.fresh = result?.sketch ?? null;
        else if (/^sketch\.(edit|open)$/.test(command)) {
          desk.fresh = null;
          desk.entered = desk.bridge.revision;
        }
        if (idle) result.unchanged = true;
        if (command === 'drawing.dimension.edit' && params.set?.tolerance?.upper != null) tm().limits = (await keepLimits(desk.bridge, tm().limits)).limits;
        if (cut?.fresh) {
          body.gesture ||= `cancel-${Date.now()}`;
          await desk.bridge.execute('timeline.delete', { features: [cut.id] }).catch(() => {});
        } else if (cut) tell({ type: 'notice', text: 'Someone else changed the model while the sketch was open. Changes from before that were kept.' }, [seat]);
        if (renaming) await noteRename(renaming);
        if (was) await followInstances(was);
        if (steps) {
          // Sketches a feature used up show again when it goes, and hide when it comes back.
          const design = await desk.bridge.inspect();
          syncRenames(depthOf(design));
          dialogsAt(depthOf(design));
          const now = new Set(design?.timeline?.map((t) => t.id));
          for (const [id, used] of Object.entries(tm().hid))
            if (steps.has(Number(id)) !== now.has(Number(id))) for (const sid of used) tm().hiddenSketches[now.has(Number(id)) ? 'add' : 'delete'](sid);
        }
        if (body.ui) {
          const id = result?.feature ?? result?.sketch;
          if (typeof id === 'number') tm().featureUi[id] = body.ui;
        }
        if (/^canvas\.(insert|decal)$/.test(command)) {
          tm().pictures = true;
          fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
        const open = desk.sketch;
        if (open != null) {
          notePattern(command, params, result, open);
          const made = [...(result?.created?.curves || []), ...(result?.created?.points || []), ...(result?.created?.dimensions || [])];
          // Undoing gives ids free again.
          if (tm().helpers[open]) tm().helpers[open] = tm().helpers[open].filter((id) => !made.includes(id));
          if (isDropped) ((tm().dropped ||= {})[open] ||= []).push(...params.curves, ...params.points);
          if (isHeld) (tm().helpers[open] ||= []).push(...made);
          else if (result?.links) (tm().used[open] ||= []).push(...(result.created?.curves || []), ...(result.created?.points || []));
        }
        // Ids of undone sizes are given out again; where the old one's text was says nothing about the new one.
        const texts = body.gesture && tm().dimText[open];
        if (texts) for (const id of [...(result?.created?.dimensions || []), ...(params.pattern || !result?.pattern ? [] : [result.pattern, `${result.pattern}:2`])]) delete texts[id];
        if (grid?.text && tm().dimText[open]?.[grid.text]) tm().dimText[open][result.created.dimensions.at(-1)] = tm().dimText[open][grid.text];
        if (command === 'timeline.suppress' || (command === 'config.row' && params.values)) {
          body.gesture ||= `config-${Date.now()}`;
          await matchConfig(command, params);
        } else if (/^(sketch\.finish|timeline\.(delete|edit))$/.test(command) && !idle && activeTab().configs?.length) {
          body.gesture ||= `config-${Date.now()}`;
          await matchSizes();
        }
        const done = drawn != null ? depthOf(await desk.bridge.inspect()) : null;
        if (drawn != null) await park(body.gesture, drawn, slow);
        const state = await collectFullState();
        noteGesture(command, body.gesture, depth, done ?? state.doc.undo);
        if (done != null) noteGesture('release', body.gesture, done, state.doc.undo);
        if (!going() && (await noteBar(command))) result.behind = true;
        if (command === 'sketch.rectangle.center' && state.activeSketchDetail) {
          const slanted = (c) => c.start_at && c.end_at && Math.abs(c.start_at[0] - c.end_at[0]) > 1e-9 && Math.abs(c.start_at[1] - c.end_at[1]) > 1e-9;
          const made = new Set(result?.created?.curves || []);
          const diagonals = state.activeSketchDetail.curves.filter((c) => made.has(c.id) && slanted(c)).map((c) => c.id);
          (tm().helpers[state.activeSketch] ||= []).push(...diagonals);
          markHelpers(state.activeSketchDetail, state.activeSketch);
        }
        // The axes that hold an ellipse and the second circle that holds a polygon are never shown.
        const props =
          command === 'sketch.ellipse'
            ? (result?.created?.curves || []).filter((id) => !(result.curves || []).includes(id))
            : command === 'sketch.polygon.circumscribed'
            ? (result?.created?.curves || []).filter((id) => ![...(result.curves || []), result.support_circle].includes(id))
            : // Cutting a corner of a polygon keeps the whole sides as construction lines beside the cut ones.
            command === 'sketch.fillet' || command === 'sketch.chamfer.two_distance'
            ? (result?.created?.curves || []).filter((id) => !result.curves?.includes(id) && state.activeSketchDetail?.curves?.some((c) => c.id === id && c.type === 'line' && c.construction))
            : [];
        if (props.length && state.activeSketchDetail) {
          (tm().helpers[state.activeSketch] ||= []).push(...props);
          markHelpers(state.activeSketchDetail, state.activeSketch);
        }
        // The engine does not keep where a dimension's text was put.
        const dim = command === 'sketch.dimension' && params.text_at ? result?.created?.dimensions?.[0] : null;
        if (dim && state.activeSketchDetail) {
          (tm().dimText[state.activeSketch] ||= {})[dim] = params.text_at;
          state.activeSketchDetail.dimText = tm().dimText[state.activeSketch];
        }
        if (way) tell({ type: 'notice', text: `${callOf(seat)} used ${way < 0 ? 'Undo' : 'Redo'}.` }, present(thisDesk()).filter((s) => s.person?.id !== seat.person?.id));
        return { result, state };
      }, { command, whole: Boolean(way && canTravel(way, design)) });
    }

    /** Puts a studio of the document, or another instance of one that is there, into the open assembly. */
    if (pathname === '/api/assembly/insert' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return change(req, res, async () => {
        const depth = depthOf(await desk.bridge.inspect());
        let result;
        if (asked.occurrence != null) {
          result = await desk.bridge.execute('occurrence.copy', { occurrence: asked.occurrence });
          desk.told.add('Duplicate instance');
        } else {
          const { params, source } = await withStudio({ params: { path: `@studio:${asked.studio}`, reuse: true, parts: asked.parts ?? null, ...(asked.configuration != null ? { configuration: asked.configuration } : {}) } });
          const from = tabOf(source);
          const config = from.configs?.find((c) => c.id === asked.configuration)?.name;
          const called = asked.parts?.length === 1 ? asked.parts[0] : from.name;
          result = await desk.bridge.execute('component.insert_design', { ...params, name: config ? `${called} ${config}` : called });
          tm().sources[result.component] = source;
          (activeTab().from ??= {})[source] = stateOf(from);
          desk.told.add(`Insert : ${called}`);
        }
        // The first one is what the others are placed against.
        if ((await placements(desk.bridge)).instances.length === 1) await desk.bridge.execute('occurrence.ground', { occurrence: result.occurrence, grounded: true });
        else if (!asked.inPlace) await setAside(result.occurrence);
        const state = await collectFullState();
        noteGesture('insert', asked.gesture || `insert-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      }, { whole: asked.occurrence == null });
    }

    // Moves a joint on the copy only, to see what happens on the way.
    if (pathname === '/api/assembly/travel' && req.method === 'POST') return sendJson(res, 200, { result: await tryJoint(await readJsonBody(req)) });

    if (pathname === '/api/tabs/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const type = body.type || 'part-studio';
      return moving(req, res, async () => {
        const taken = new Set(metaState.tabs.map((t) => t.name));
        let count = metaState.tabs.filter((t) => t.type === type).length + 1;
        while (taken.has(`${TAB_NAMES[type]} ${count}`)) count++;
        const tab = makeTab({ name: body.name || `${TAB_NAMES[type]} ${count}`, type });
        // An assembly starts with nothing but its origin.
        if (type === 'assembly') tab.meta.hiddenPlanes = new Set(['Top', 'Front', 'Right']);
        // Onshape puts the new tab right after the one you were on.
        return addTab(seat, tab, activeTab(), async () => void desk.told.add(`Insert new tab : ${tab.name}`));
      });
    }

    /** The parts of a studio that was not open yet. */
    if (pathname === '/api/tabs/parts' && req.method === 'POST') {
      const { key } = await readJsonBody(req);
      const state = await desk.bridge.runSerial(async () => {
        const tab = tabOf(key);
        if (tab && tab.type === 'part-studio' && !tab.parts) {
          if (tab.filePath && fs.existsSync(tab.filePath))
            await desk.twin.wait(
              async () => {
                await desk.copy.execute('doc.open', { path: tab.filePath });
                const names = ((await desk.copy.inspect()).bodies || []).map((b) => b.name);
                tab.parts = names.length ? [...(await countAndSize(desk.copy, names))].filter(([, m]) => m.volume_mm3).map(([n]) => n) : [];
              },
              { lend: true }
            );
          else tab.parts = [];
        }
        return collectFullState();
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    /** A new tab with a drawing of { source: key, parts, configuration }; with `dimensions`, those of the model are in it. */
    if (pathname === '/api/drawing/create' && req.method === 'POST') {
      const { source: key, configuration, parts, template, projection, views, dimensions } = await readJsonBody(req);
      return moving(req, res, async () => {
        const source = tabOf(key);
        if (!source) throw new Error('There is nothing to draw.');
        const names = new Set(metaState.tabs.map((t) => t.name));
        const title = parts?.length === 1 ? parts[0] : source.name;
        let name = `${title} drawing`;
        for (let i = 2; names.has(name); i++) name = `${title} drawing ${i}`;
        // Dimensions of the model can be shown only where the design itself is drawn, not a component made from it.
        const alone = source.type === 'part-studio';
        const { tab, file } = await at(thisDesk(), async () => {
          await saveActiveTabSnapshot();
          await freshen(source);
          const tab = makeTab({ name, type: 'drawing', from: { [key]: stateOf(source) } });
          const { file, pick } = alone ? await bringFor(tab, { key, parts, configuration }) : { file: links.bring(source) };
          if (alone) {
            tab.meta.drawn = { key, pick };
            await writeWithDrawings(file, null, tabSnapshotPath(tab.id), { ui: packTabMeta(tab.meta) });
            tab.filePath = tabSnapshotPath(tab.id);
          }
          return { tab, file };
        });
        return addTab(seat, tab, source, async () => {
          if (!alone) {
            const { component } = await desk.bridge.execute('component.insert_design', { path: file, name: source.name, structure: true, ...(configuration != null ? { configuration } : {}) });
            tab.meta.sources[component] = key;
          }
          const made = await desk.bridge.execute('drawing.create', { name, template, projection, standard_views: Boolean(views) });
          // The engine would print the names of the files it works with; what a drawing is filed under is for the user to say.
          const has = new Set((made.sheets[0].title_block_cells || []).map((c) => c.name));
          const texts = Object.entries({ title, reference: '' }).filter(([k]) => has.has(k));
          if (texts.length) await desk.bridge.execute('drawing.sheet.set', { sheet: made.sheets[0].id, title_block_overrides: Object.fromEntries(texts) });
          if (source.type === 'assembly' && !made.sheets[0].tables.length) await desk.bridge.execute('drawing.table.add', { sheet: made.sheets[0].id, kind: 'parts_list' });
          if (alone && dimensions) await modelDimensions(desk.bridge, { sheet: made.sheets[0].id });
          // Undo starts with the drawing as it is now.
          await saveActiveTabSnapshot();
          await loadTab(tab);
          desk.told.add(`Insert new tab : ${name}`);
        });
      });
    }

    /** Brings the dimensions of the model into the views of a sheet, or into one of them. */
    if (pathname === '/api/drawing/model' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return change(req, res, async () => {
        const depth = depthOf(await desk.bridge.inspect());
        const result = await modelDimensions(desk.bridge, asked);
        if (result.added.length) desk.told.add('Insert model dimensions');
        const state = await collectFullState();
        noteGesture('model', `model-${Date.now()}`, depth, state.doc.undo);
        return { result, state };
      });
    }

    /** Turns to another sheet. */
    if (pathname === '/api/drawing/sheet' && req.method === 'POST') {
      const { sheet } = await readJsonBody(req);
      const state = await desk.bridge.runSerial(() => {
        tm().sheet = sheet;
        return collectFullState();
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }
    if (pathname === '/api/drawing/measure' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return sendJson(res, 200, await desk.bridge.runSerial(() => measure(desk.bridge, asked)));
    }
    if (pathname === '/api/drawing/line' && req.method === 'POST') {
      const asked = await readJsonBody(req);
      return sendJson(res, 200, { line: await desk.bridge.runSerial(() => (asked.hold ? holdAt : pickLine)(desk.bridge, asked)) });
    }
    if (pathname === '/api/drawing/export' && req.method === 'POST') {
      const { name, format, sheet, dpi } = await readJsonBody(req);
      const file = path.join(EXPORT_DIR, crypto.randomUUID(), `${fileName(String(name))}.${format}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await desk.bridge.runSerial(() => desk.bridge.call('drawing.export', { format, path: file, ...(format === 'dxf' ? {} : { stamp: false }), ...(sheet ? { sheet } : {}), ...(format === 'png' ? { dpi } : {}) }));
      return sendJson(res, 200, { path: file, name: path.basename(file) });
    }

    if (pathname === '/api/tabs/import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return moving(req, res, () => {
        const tab = makeTab({ name: String(body.name || 'Import').slice(0, 60) });
        return addTab(seat, tab, activeTab(), async () => {
          await insertShape(body.path, body.file);
          tab.known = known(await desk.bridge.inspect());
          desk.told.add(`Import : ${body.file || tab.name}`);
        });
      });
    }

    if (pathname === '/api/tabs/duplicate' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return moving(req, res, async () => {
        const from = metaState.tabs.find((t) => t.id === body.id);
        if (!from) throw new Error('This tab was deleted.');
        const live = deskWith(from);
        if (live) await at(live, saveActiveTabSnapshot);
        const names = new Set(metaState.tabs.map((t) => t.name));
        let name = `Copy of ${from.name}`;
        for (let i = 2; names.has(name); i++) name = `Copy of ${from.name} (${i})`;
        const tab = makeTab({ name, type: from.type, vars: from.vars, from: from.from && { ...from.from }, rev: from.rev, picks: from.picks && structuredClone(from.picks) });
        if (from.filePath && fs.existsSync(from.filePath)) {
          tab.filePath = tabSnapshotPath(tab.id);
          fs.copyFileSync(from.filePath, tab.filePath);
          tab.metaPending = true;
        }
        return addTab(seat, tab, from, async () => void desk.told.add(`Insert new tab : ${name}`));
      });
    }

    if (pathname === '/api/tabs/switch' && req.method === 'POST') {
      const { id } = await readJsonBody(req);
      return moving(req, res, async () => {
        const target = tabsHere().find((t) => t.id === id);
        if (!target) throw new Error('This tab was deleted.');
        if (target === activeTab() && seat.desk === thisDesk()) return thisDesk();
        const d = await goTo(seat, target, { old: desk.old });
        // It may have been open at a desk where nobody was.
        void bringOthers();
        return d;
      });
    }

    if (pathname === '/api/tabs/rename' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const tab = metaState.tabs.find((t) => t.id === body.id);
      if (tab && body.name?.trim()) {
        const next = body.name.trim().slice(0, 60);
        desk.told.add(`Rename tab : ${tab.name} to ${next}`);
        tab.name = next;
        touchDocument();
      }
      const state = await desk.bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/tabs/close' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return moving(req, res, () => removeTab(seat, body.id));
    }

    // A tab that was changed on two hosts is there twice: one of them is kept, or both are.
    if (pathname === '/api/tabs/keep' && req.method === 'POST') {
      const { id, both = false } = await readJsonBody(req);
      return moving(req, res, async () => {
        const tab = metaState.tabs.find((t) => t.id === id);
        if (!tab) throw new Error('This tab was deleted.');
        const other = metaState.tabs.find((t) => t.key === tab.twin?.of);
        const { twin } = tab;
        tab.twin = undefined;
        if (other) other.twin = undefined;
        let d = deskOf(seat);
        if (other && !both) {
          const { key, name } = other;
          await goTo(seat, tab);
          d = await removeTab(seat, other.id);
          // What takes parts from the first one takes them from this one now.
          if (twin.copy) Object.assign(tab, { key, name, rev: crypto.randomUUID().slice(0, 12) });
          d.told.clear();
          d.told.add(`Keep version : ${tab.name}`);
          void bringOthers();
        } else {
          d.told.add('Keep both versions');
          d.tab.unsaved = true;
        }
        await refreshAll(d);
        return d;
      });
    }

    // Colours parts: { bodies, color, opacity }, or faces of them: { faces: [{ body, point or name }], color }; without a colour they look as the theme says.
    if (pathname === '/api/appearance' && req.method === 'POST') {
      const { bodies = [], faces = [], color = null, opacity = 1, gesture } = await readJsonBody(req);
      if (color != null && !/^#[0-9a-f]{6}$/i.test(color)) return sendJson(res, 400, { error: 'Not a color.' });
      const state = await desk.bridge.runSerial(async () => {
        const depth = tm().undoDepth;
        tellOf('appearance.assign');
        const clear = Math.max(0.05, Math.min(1, Number(opacity) || 1));
        const now = await appearancesIn(desk.bridge);
        // Each face is looked for on its own part.
        const byBody = [...Map.groupBy(faces, (f) => f.body)].map(([body, list]) => ['appearance.assign', { body, faces: list.map((f) => f.point ?? f.name), color }]);
        if (byBody.length) await desk.bridge.run(byBody, { also: lookAfter('appearance.assign'), all: true });
        for (const n of bodies) for (const old of [tm().bodyColors, tm().bodyOpacity]) delete old[n];
        // An instance in an assembly can look different from its part, which the design has no place for.
        if (activeTab().type === 'assembly') {
          if (color) for (const n of bodies) [tm().bodyColors[n], tm().bodyOpacity[n]] = [color, clear];
          touchDocument();
        } else if (color || bodies.some((n) => now.has(n))) {
          const list = (await desk.bridge.execute('appearance.list')).bodies || {};
          // How it shines stays the way it is.
          const groups = Map.groupBy(bodies, (n) => (clear === 1 && list[n]?.pbr ? JSON.stringify(list[n].pbr) : ''));
          const steps = [...groups].map(([pbr, names]) => ['appearance.assign', { bodies: names, ...(color && { color, opacity: clear, ...(pbr && { pbr: JSON.parse(pbr) }) }) }]);
          await desk.bridge.run(steps, { also: lookAfter('appearance.assign'), all: true });
        }
        const state = await collectFullState();
        noteGesture('appearance.assign', gesture ?? `look-${Date.now()}`, depth, state.doc.undo);
        return state;
      });
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/meta' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.displayName && desk.old) return sendJson(res, 423, { error: 'Go back to the current state to rename the document.' });
      if (body.composite && desk.old) return sendJson(res, 423, { error: 'Go back to the current state to change composite parts.' });
      if (body.displayName) {
        renameDocument(String(body.displayName).trim());
        report({});
      }
      if (body.toggleHideBody) {
        const name = String(body.toggleHideBody);
        if (tm().hiddenBodies.has(name)) tm().hiddenBodies.delete(name);
        else tm().hiddenBodies.add(name);
      }
      if (body.toggleHideSketch != null) {
        const sid = Number(body.toggleHideSketch);
        if (tm().hiddenSketches.has(sid)) tm().hiddenSketches.delete(sid);
        else tm().hiddenSketches.add(sid);
      }
      if (body.toggleHidePlane != null) {
        const pname = String(body.toggleHidePlane);
        if (tm().hiddenPlanes.has(pname)) tm().hiddenPlanes.delete(pname);
        else tm().hiddenPlanes.add(pname);
      }
      // Several at once: { bodies, sketches, planes: names or ids, visible }.
      if (body.show) {
        const change = body.show.visible ? 'delete' : 'add';
        for (const n of body.show.bodies || []) tm().hiddenBodies[change](String(n));
        for (const n of body.show.sketches || []) tm().hiddenSketches[change](Number(n));
        for (const n of body.show.planes || []) tm().hiddenPlanes[change](String(n));
      }
      if (body.dimText?.sketch != null && body.dimText?.id) {
        const sid = body.dimText.sketch;
        (tm().dimText[sid] ||= {})[body.dimText.id] = body.dimText.at;
      }
      if (body.adopt?.sketch != null && Array.isArray(body.adopt.ids)) {
        const { sketch, ids } = body.adopt;
        (tm().used[sketch] ||= []).push(...ids);
        tm().adopted.push([tm().undoDepth, sketch, ids]);
      }
      // Sizes of a feature that go into the table of configurations: name -> { feature, key, label }.
      if (body.configured) tm().configured = { ...tm().configured, ...body.configured };
      if ('isolated' in body) tm().isolated = body.isolated?.length ? body.isolated.map(String) : null;
      if (body.setProps?.props) {
        tm().props[String(body.setProps.name ?? '')] = body.setProps.props;
        desk.told.add(`Edit properties : ${body.setProps.name || activeTab().name}`);
      }
      // { id, name, closed, bodies }: without an id a new one, without parts it is dissolved.
      if (body.composite) {
        const { id, ...now } = body.composite;
        const list = tm().composites;
        const old = list.find((c) => c.id === id);
        if (!old) {
          list.push({ id: list.reduce((n, c) => Math.max(n, c.id), 0) + 1, closed: true, ...now });
          desk.told.add(`Insert : ${now.name}`);
        } else if (now.bodies && !now.bodies.length) {
          tm().composites = list.filter((c) => c !== old);
          desk.told.add(`Dissolve : ${old.name}`);
        } else {
          desk.told.add(now.name && now.name !== old.name ? `Rename : ${old.name} to ${now.name}` : `Edit : ${old.name}`);
          Object.assign(old, now);
        }
      }
      if (Object.keys(body).some((k) => k !== 'displayName')) touchDocument();
      const state = await desk.bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state }, res);
      return sendJson(res, 200, { state });
    }

    // What was not written yet is written now.
    if (pathname === '/api/file/save' && req.method === 'POST') {
      return sendJson(res, 200, { all: await saveNow() });
    }

    // Something else wrote the file: `keep` writes over it, otherwise it is read again.
    if (pathname === '/api/file/outside' && req.method === 'POST') {
      const { keep } = await readJsonBody(req);
      return moving(req, res, async () => {
        const main = lead();
        if (metaState.outside && keep) await at(main, () => saveDocument(metaState.currentFilePath));
        else if (metaState.outside) {
          // The history keeps what was here.
          await settle();
          await at(main, async () => {
            await openDocument(metaState.currentFilePath);
            desk.sketch = null;
            desk.told.add('Open the file again');
          });
          await follow(main);
        }
        tellCommon(true);
        return deskOf(seat);
      });
    }

    // Runs on the preview worker, so the document can be worked on meanwhile. With `folder` the file stays there.
    if (pathname === '/api/file/export' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const [home, ...others] = body.folder ? (people.get(person?.id)?.folders ?? []) : [];
      const folder = body.folder && path.resolve(home ?? '', String(body.folder));
      if (folder && (!home || !within(folder, [home, ...others]))) return sendJson(res, 403, { error: 'This folder is not available on the host. Add it to the host’s folders first.' });
      const meta = tm();
      const looks = Object.fromEntries(
        Object.keys({ ...meta.bodyColors, ...meta.bodyOpacity }).map((n) => [n, { color: meta.bodyColors[n] ?? '#8cb8d4', opacity: meta.bodyOpacity[n] ?? 1 }])
      );
      await at(thisDesk(), () => release());
      let file = await onLoan(async () => {
        await makeWhole(desk.copy, meta);
        return exportModel(desk.copy, EXPORT_DIR, { ...body, looks });
      });
      if (folder) {
        fs.mkdirSync(folder, { recursive: true });
        const target = path.join(folder, path.basename(file));
        if (fs.existsSync(target) && !body.overwrite) return sendJson(res, 409, { error: `${path.basename(target)} already exists in ${folder}.`, exists: true });
        fs.copyFileSync(file, target);
        fs.rmSync(path.dirname(file), { recursive: true, force: true });
        file = target;
      }
      return sendJson(res, 200, { path: file, name: path.basename(file) });
    }

    if (pathname === '/api/file/download' && req.method === 'GET') {
      const target = url.searchParams.get('path');
      if (!target || !fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found' });
      const resolved = path.resolve(target);
      if (!within(resolved, [EXPORT_DIR])) return sendJson(res, 403, { error: 'This file is not available.' });
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(resolved))}`,
      });
      // An export is made for one download.
      res.on('finish', () => fs.rm(path.dirname(resolved), { recursive: true, force: true }, () => {}));
      return fs.createReadStream(resolved).on('error', () => res.destroy()).pipe(res);
    }

    if (pathname === '/api/history' && req.method === 'GET') {
      if (!desk.old) readyDesk(req.seat);
      return sendJson(res, 200, {
        entries: history.entries.map(({ id, t, what, by, version }) => ({ id, t, what, by, version })),
      });
    }

    // Gives a state of the document a name: the one now, or an older one.
    if (pathname === '/api/history/version' && req.method === 'POST') {
      const body = await readJsonBody(req);
      for (const d of working()) await apart(d, keepNow);
      const entry = await history.then(async () => {
        if (body.id == null && !history.now) throw new Error('There is nothing in this document yet.');
        // A state has one name; the same state again gets a line of its own.
        let id = body.id ?? history.entries.at(-1)?.id;
        const last = history.entries.at(-1);
        if (body.id == null && (!last || last.version || JSON.stringify(last.studios) !== JSON.stringify(history.now.studios))) id = (await history.add('')).id;
        return history.name(id, body.name == null ? null : { name: String(body.name).trim().slice(0, 120) || 'Version', description: String(body.description || '').slice(0, 10000), ...(person && { by: person.name }) });
      });
      if (body.id == null) for (const d of working()) keepVersion(d);
      broadcast({ type: 'history' });
      return sendJson(res, 200, { id: entry.id });
    }

    // Shows an older state, or with id null the current one again. Restoring makes the older one the current one.
    if (/^\/api\/history\/(show|restore)$/.test(pathname) && req.method === 'POST') {
      const { id } = await readJsonBody(req);
      const restore = pathname.endsWith('restore');
      const turn = (seat.looks = (seat.looks ?? 0) + 1);
      return moving(req, res, async () => {
        // Someone who clicks through the list only waits for the last one.
        if (!restore && turn !== seat.looks) return thisDesk();
        await settle();
        if (id == null) {
          const back = metaState.tabs.includes(seat.before) ? seat.before : metaState.tabs.find((t) => t.key === activeTab()?.key) ?? metaState.tabs[0];
          return desk.old ? goTo(seat, back) : thisDesk();
        }
        const entry = history.entries.find((e) => e.id === id);
        if (!entry) throw new Error('This change is no longer in the history.');
        const label = entry.version?.name ?? entry.what;
        if (!restore) {
          if (!desk.old) seat.before = activeTab();
          const tabs = tabsOf(entry);
          return goTo(seat, tabs[entry.active] ?? tabs[0], { old: { tabs, id, name: label, t: entry.t } });
        }
        // It is put in the place of the present state, and everyone gets to see it.
        const main = desk.old ? working()[0] ?? thisDesk() : thisDesk();
        const { key } = main.tab;
        await at(main, async () => {
          await loadStudios(entry, key);
          desk.told.clear();
          desk.told.add(`Restore : ${label}`);
        });
        for (const t of metaState.tabs) t.unsaved = true;
        if (thisDesk() !== main) await goTo(seat, main.tab);
        await follow(main);
        tell({ type: 'notice', text: `${callOf(seat)} restored an earlier version: ${label}` }, [...seats.values()].filter((s) => s.person?.id !== seat.person?.id));
        return main;
      });
    }

    // Questions about the model. They change nothing, so nobody needs the model again.
    if (pathname === '/api/ask' && req.method === 'POST') {
      const { command, params, face, whole } = await readJsonBody(req);
      if (!READS.test(command || '')) return sendJson(res, 400, { error: `Not a question: ${command}` });
      // Copies that are only drawn have to be there for it.
      if ((whole || /^(file\.export_face_dxf|sheet\.export_dxf)$/.test(command)) && isSimplified(tm())) {
        const result = await onLoan(async () => {
          await makeWhole(desk.copy, tm());
          // The place it was picked at may be in a hole now.
          const at = face && (await desk.copy.execute('model.faces', { body: params.body })).faces.find((f) => f.name === face)?.point;
          return desk.copy.execute(command, { ...params, ...(at ? { point: at } : {}) });
        });
        return sendJson(res, 200, { result });
      }
      return sendJson(res, 200, { result: await desk.bridge.runSerial(() => desk.bridge.execute(command, params || {})) });
    }

    // How long each feature takes to build, measured on the second engine so nobody waits for it.
    if (pathname === '/api/times' && req.method === 'POST') {
      const times = await desk.twin.use(async () => {
        await desk.copy.execute('timeline.compute_all', {});
        // The design is the same, but every feature counts as built anew.
        desk.twin.at = null;
        return ((await desk.copy.inspect())?.timeline || []).map((t) => ({ id: t.id, ms: t.ms ?? null }));
      });
      // A feature takes as long as its hidden steps and itself.
      const ms = new Map(times.map((t) => [t.id, t.ms || 0]));
      for (const [id, list] of desk.helpersOf) for (const h of list) ms.set(id, (ms.get(id) || 0) + (ms.get(h) || 0));
      return sendJson(res, 200, { times: Object.fromEntries(ms) });
    }

    sendJson(res, 404, { error: 'Not found' });
  }
}
