import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { SolidCraftBridge, findSolidCraftCli } from './solidcraft-bridge.mjs';
import { classifyBodyGeometry } from './geometry.mjs';

const PORT = Number(process.env.PORT || 4040);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');
const DEFAULT_PROJECTS_DIR = process.env.SOLIDSHAPE_PROJECTS_DIR || path.join(ROOT_DIR, 'projects');
const TAB_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'solidshape-tabs-'));
const PREVIEW_SYNC_FILE = path.join(TAB_CACHE_DIR, '_preview_sync.sc');

fs.mkdirSync(DEFAULT_PROJECTS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const cliPath = findSolidCraftCli();
const extraAllowPaths = (process.env.SOLIDSHAPE_ALLOW_PATHS || '')
  .split(path.delimiter)
  .map((s) => s.trim())
  .filter(Boolean);
const allowPaths = Array.from(
  new Set([DEFAULT_PROJECTS_DIR, TAB_CACHE_DIR, process.env.USERPROFILE, ...extraAllowPaths].filter(Boolean))
);

// Primary authoritative session + isolated warm preview worker
const bridge = new SolidCraftBridge(cliPath, allowPaths);
const previewBridge = new SolidCraftBridge(cliPath, allowPaths);
let syncedPreviewKey = null;
let previewSeq = 0;

const metaState = {
  hiddenBodies: new Set(),
  hiddenSketches: new Set(),
  hiddenPlanes: new Set(),
  isolatedBody: null,
  bodyColors: {},
  bodyOpacity: {},
  displayName: 'Untitled document',
  units: 'mm',
  tabs: [{ id: 'ps-1', name: 'Part Studio 1', type: 'part-studio', filePath: null }],
  activeTabId: 'ps-1',
  currentFilePath: null,
  defaultProjectsDir: DEFAULT_PROJECTS_DIR,
};

const wsClients = new Set();

function broadcast(payload) {
  const data = JSON.stringify(payload);
  for (const ws of wsClients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

function tabSnapshotPath(tabId) {
  return path.join(TAB_CACHE_DIR, `${tabId.replace(/[^a-zA-Z0-9_-]/g, '_')}.sc`);
}

async function saveActiveTabSnapshot() {
  const snap = tabSnapshotPath(metaState.activeTabId);
  try {
    await bridge.execute('file.save_as', { path: snap, overwrite: true });
    const tab = metaState.tabs.find((t) => t.id === metaState.activeTabId);
    if (tab) tab.filePath = snap;
  } catch {
    // empty/transient state
  }
}

async function snapshotBodiesFrom(targetBridge, includeHidden = false) {
  const design = await targetBridge.inspect(true);
  const bodyEntries = Array.isArray(design?.bodies) ? design.bodies : [];
  const bodies = [];
  for (const b of bodyEntries) {
    const name = typeof b === 'string' ? b : b.name;
    if (!name) continue;
    try {
      const snap = await targetBridge.getBodySnapshot(name);
      const positions = snap.mesh?.positions || [];
      const triangles = snap.mesh?.triangles || [];
      const faces = snap.faces || [];
      const edges = snap.edges || [];
      const geo = classifyBodyGeometry(positions, triangles, faces, edges);
      const visible = includeHidden
        ? true
        : !metaState.hiddenBodies.has(name) && (!metaState.isolatedBody || metaState.isolatedBody === name);
      bodies.push({
        name,
        volumeMm3: b.volume ?? b.volume_mm3 ?? null,
        areaMm2: b.surface_area ?? b.area_mm2 ?? null,
        bounds: b.bounds ?? b.bbox ?? null,
        visible,
        color: metaState.bodyColors[name] || '#7aa3c4',
        opacity: metaState.bodyOpacity[name] ?? 1,
        positions,
        triangles,
        faces,
        edges,
        triFaceIds: geo.triFaceIds,
        edgeSegments: geo.edgeSegments,
        edgePolylines: geo.edgePolylines,
      });
    } catch {
      bodies.push({
        name,
        volumeMm3: null,
        areaMm2: null,
        bounds: null,
        visible: !metaState.hiddenBodies.has(name),
        color: metaState.bodyColors[name] || '#7aa3c4',
        opacity: metaState.bodyOpacity[name] ?? 1,
        positions: [],
        triangles: [],
        faces: [],
        edges: [],
        triFaceIds: [],
        edgeSegments: [],
        edgePolylines: [],
      });
    }
  }
  return { design, bodies };
}

async function collectFullState() {
  const { design, bodies: bodySnapshots } = await snapshotBodiesFrom(bridge, false);

  let activeSketchDetail = null;
  if (design?.active_sketch != null) {
    try {
      activeSketchDetail = await bridge.execute('sketch.inspect', { sketch: design.active_sketch });
    } catch {
      activeSketchDetail = null;
    }
  }

  const sketchDetails = [];
  const sketches = Array.isArray(design?.sketches) ? design.sketches : [];
  for (const s of sketches) {
    const sid = s.id ?? s.sketch ?? s.feature ?? s.index;
    if (sid == null) continue;
    let detail = null;
    try {
      detail = await bridge.execute('sketch.inspect', { sketch: sid });
    } catch {
      detail = null;
    }
    sketchDetails.push({
      ...s,
      id: sid,
      hidden: metaState.hiddenSketches.has(Number(sid)),
      detail,
    });
  }

  let paramsList = [];
  try {
    const pr = await bridge.execute('parameters.list', {});
    if (Array.isArray(pr?.parameters)) paramsList = pr.parameters;
  } catch {
    paramsList = Array.isArray(design?.params) ? design.params : [];
  }

  let massProperties = null;
  if (bodySnapshots.length > 0) {
    try {
      massProperties = await bridge.execute('assembly.mass_properties', {});
    } catch {
      massProperties = null;
    }
  }

  return {
    engine: {
      connected: bridge.ready,
      version: '0.75.0',
      backend: 'solidcraft-cli',
    },
    doc: {
      name:
        design?.name && design.name !== 'Untitled' && !/^ps-\d+$/.test(design.name) && design.name !== '_preview_sync'
          ? design.name
          : metaState.displayName,
      path: design?.path || metaState.currentFilePath,
      dirty: Boolean(design?.dirty),
      revision: design?.revision ?? 0,
      units: design?.units || metaState.units,
      undo: design?.undo ?? 0,
      redo: design?.redo ?? 0,
      marker: design?.marker ?? 0,
      defaultProjectsDir: metaState.defaultProjectsDir,
    },
    tabs: metaState.tabs.map((t) => ({ id: t.id, name: t.name, type: t.type })),
    activeTabId: metaState.activeTabId,
    activeSketch: design?.active_sketch ?? null,
    activeSketchDetail,
    timeline: (Array.isArray(design?.timeline) ? design.timeline : []).map((item) => ({
      ...item,
      hidden: metaState.hiddenSketches.has(Number(item.id ?? item.feature)) || metaState.hiddenPlanes.has(String(item.name)),
    })),
    sketches: sketchDetails,
    bodies: bodySnapshots,
    isolatedBody: metaState.isolatedBody,
    massProperties,
    params: paramsList,
  };
}

/**
 * Computes a TRUE live SolidCraft B-rep preview on an isolated preview worker
 * without ever touching the user's real document, undo stack, or dirty flag.
 */
async function computePreview({ command, params = {}, editingFeatureId = null, editingPosition = null, finalPreview = false }) {
  const mySeq = ++previewSeq;
  // Serialize snapshot read from main bridge
  const mainDesign = await bridge.runSerial(async () => {
    const d = await bridge.inspect(false);
    const revKey = `${metaState.activeTabId}:${d?.revision ?? 0}:${d?.active_sketch ?? 'none'}`;
    if (revKey !== syncedPreviewKey) {
      // Save main session snapshot (if inside an active sketch, temporarily note it cleanly)
      await bridge.execute('file.save_as', { path: PREVIEW_SYNC_FILE, overwrite: true });
      syncedPreviewKey = revKey;
    }
    return { d, revKey };
  });

  if (mySeq !== previewSeq) return { stale: true };

  return previewBridge.runSerial(async () => {
    if (mySeq !== previewSeq) return { stale: true };
    await previewBridge.ensureReady();
    // Always open clean snapshot so prior previews never stack
    await previewBridge.execute('doc.open', { path: PREVIEW_SYNC_FILE });

    let result = null;
    if (editingFeatureId != null) {
      result = await previewBridge.execute('timeline.redefine', {
        feature: editingFeatureId,
        command,
        params,
      });
      if (!finalPreview && editingPosition != null) {
        await previewBridge.execute('timeline.roll_to', { position: editingPosition }).catch(() => {});
      }
    } else {
      // If main document has an active sketch open, finish it inside preview worker first if needed
      const pd = await previewBridge.inspect(false);
      if (pd?.active_sketch != null && (command === 'solid.extrude' || command === 'solid.revolve')) {
        await previewBridge.execute('sketch.finish', {}).catch(() => {});
      }
      result = await previewBridge.execute(command, params);
    }

    const { bodies } = await snapshotBodiesFrom(previewBridge, true);
    return {
      ok: true,
      bodies,
      result,
      warning: result?.warning || null,
      editingFeatureId,
      finalPreview,
    };
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function safeResolveProjectPath(rawPath, ext = '.sc') {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new Error('File path is required');
  }
  const normalized = path.isAbsolute(rawPath)
    ? path.normalize(rawPath)
    : path.join(DEFAULT_PROJECTS_DIR, rawPath);
  if (ext && !path.extname(normalized)) {
    return `${normalized}${ext}`;
  }
  return normalized;
}

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => !e.isDirectory() && /\.(sc|solidcraft|json|step|stp|stl|3mf|obj)$/i.test(e.name))
    .map((e) => {
      const full = path.join(dir, e.name);
      const st = fs.statSync(full);
      return {
        name: e.name,
        path: full,
        size: st.size,
        modifiedAt: st.mtime.toISOString(),
        ext: path.extname(e.name).toLowerCase(),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

async function seedSampleIfEnabled() {
  await bridge.execute('document.units', { units: 'mm' }).catch(() => {});
  if (process.env.SOLIDSHAPE_SAMPLE === '1') {
    await bridge.execute('sketch.create', { plane: 'XY', name: 'Sketch 1' });
    await bridge.execute('sketch.rectangle.center', { center: [0, 0], corner: [30, 20] });
    await bridge.execute('sketch.circle.center', { center: [12, 0], radius: 5 });
    await bridge.execute('sketch.finish');
    await bridge.execute('solid.extrude', { distance: 12, name: 'Extrude 1', body_name: 'Part 1' });
    const edgesRes = await bridge.execute('model.edges', { body: 'Part 1' });
    const edges = edgesRes?.edges || [];
    const topLeft = edges.find((e) => e.mid && e.mid[0] < -25 && e.mid[2] > 10);
    if (topLeft) {
      await bridge.execute('solid.fillet', {
        edges: [{ body: 'Part 1', index: topLeft.index }],
        radius: 4,
        name: 'Fillet 1',
      }).catch(() => {});
    }
    metaState.hiddenSketches.add(1);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        engineConnected: bridge.ready,
        previewConnected: previewBridge.ready,
        cliFound: Boolean(cliPath),
        defaultProjectsDir: DEFAULT_PROJECTS_DIR,
      });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const state = await bridge.runSerial(() => collectFullState());
      return sendJson(res, 200, state);
    }

    if (pathname === '/api/commands' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const result = await bridge.runSerial(() => bridge.listCommands(q));
      return sendJson(res, 200, { commands: result });
    }

    if (pathname === '/api/preview' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body?.command) return sendJson(res, 400, { error: 'Missing preview command' });
      try {
        const preview = await computePreview(body);
        return sendJson(res, 200, preview);
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: err?.message || String(err), bodies: null });
      }
    }

    if (pathname === '/api/feature/inspect' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const data = await bridge.runSerial(async () => {
        const info = await bridge.execute('timeline.inspect', { feature: body.feature });
        const d = await bridge.inspect(false);
        const idx = (d?.timeline || []).findIndex((t) => (t.id ?? t.feature) === info?.id || t.name === info?.name);
        return { info, position: idx >= 0 ? idx + 1 : null };
      });
      return sendJson(res, 200, data);
    }

    if (pathname === '/api/feature/redefine' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const result = await bridge.execute('timeline.redefine', {
          feature: body.feature,
          command: body.command,
          params: body.params || {},
        });
        if (body.name) {
          await bridge.execute('timeline.rename', { feature: body.feature, name: body.name }).catch(() => {});
        }
        syncedPreviewKey = null;
        const state = await collectFullState();
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/feature/edit' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        const result = await bridge.execute('timeline.edit', {
          feature: body.feature,
          set: body.set || {},
        });
        syncedPreviewKey = null;
        const state = await collectFullState();
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/parameters' && req.method === 'GET') {
      const result = await bridge.runSerial(() => bridge.execute('parameters.list', {}));
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/parameters' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        let result;
        if (body.action === 'add') {
          result = await bridge.execute('parameters.add', {
            name: body.name,
            expression: body.expression,
            comment: body.comment || '',
          });
        } else if (body.action === 'change') {
          result = await bridge.execute('parameters.change', {
            name: body.name,
            ...(body.expression != null ? { expression: body.expression } : {}),
            ...(body.new_name ? { new_name: body.new_name } : {}),
            ...(body.comment != null ? { comment: body.comment } : {}),
          });
        } else if (body.action === 'delete') {
          result = await bridge.execute('parameters.delete', { name: body.name });
        } else {
          throw new Error(`Unknown parameter action: ${body.action}`);
        }
        syncedPreviewKey = null;
        const state = await collectFullState();
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/execute' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { command, params = {} } = body || {};
      if (!command || typeof command !== 'string') {
        return sendJson(res, 400, { error: 'Missing command id' });
      }
      const outcome = await bridge.runSerial(async () => {
        const result = await bridge.execute(command, params);
        if ((command === 'solid.extrude' || command === 'solid.revolve') && params.sketch != null && !params.face && !params.faces) {
          metaState.hiddenSketches.add(Number(params.sketch));
        }
        syncedPreviewKey = null;
        const state = await collectFullState();
        return { result, state };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const type = body.type || 'part-studio';
      const outcome = await bridge.runSerial(async () => {
        await saveActiveTabSnapshot();
        const count = metaState.tabs.filter((t) => t.type === type).length + 1;
        const newTab = { id: `ps-${Date.now()}`, name: body.name || `Part Studio ${count}`, type, filePath: null };
        metaState.tabs.push(newTab);
        metaState.activeTabId = newTab.id;
        metaState.hiddenBodies.clear();
        metaState.hiddenSketches.clear();
        metaState.isolatedBody = null;
        await bridge.execute('file.new', {});
        await bridge.execute('document.units', { units: metaState.units }).catch(() => {});
        syncedPreviewKey = null;
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/switch' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const targetId = body.id;
      const outcome = await bridge.runSerial(async () => {
        if (targetId === metaState.activeTabId) return { state: await collectFullState() };
        const target = metaState.tabs.find((t) => t.id === targetId);
        if (!target) throw new Error(`Tab not found: ${targetId}`);
        await saveActiveTabSnapshot();
        metaState.activeTabId = target.id;
        metaState.hiddenBodies.clear();
        metaState.isolatedBody = null;
        if (target.filePath && fs.existsSync(target.filePath)) {
          await bridge.execute('doc.open', { path: target.filePath });
        } else {
          await bridge.execute('file.new', {});
          await bridge.execute('document.units', { units: metaState.units }).catch(() => {});
        }
        syncedPreviewKey = null;
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/tabs/rename' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const tab = metaState.tabs.find((t) => t.id === body.id);
      if (tab && body.name?.trim()) tab.name = body.name.trim().slice(0, 60);
      const state = await bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state });
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/tabs/close' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const outcome = await bridge.runSerial(async () => {
        if (metaState.tabs.length <= 1) throw new Error('Cannot close the last tab');
        const idx = metaState.tabs.findIndex((t) => t.id === body.id);
        if (idx === -1) throw new Error('Tab not found');
        const [removed] = metaState.tabs.splice(idx, 1);
        if (removed.filePath && fs.existsSync(removed.filePath)) {
          try { fs.unlinkSync(removed.filePath); } catch {}
        }
        if (metaState.activeTabId === body.id) {
          const next = metaState.tabs[Math.max(0, idx - 1)];
          metaState.activeTabId = next.id;
          if (next.filePath && fs.existsSync(next.filePath)) {
            await bridge.execute('doc.open', { path: next.filePath });
          } else {
            await bridge.execute('file.new', {});
            await bridge.execute('document.units', { units: metaState.units }).catch(() => {});
          }
        }
        syncedPreviewKey = null;
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/meta' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.displayName) metaState.displayName = String(body.displayName).slice(0, 120);
      if (body.toggleHideBody) {
        const name = String(body.toggleHideBody);
        if (metaState.hiddenBodies.has(name)) metaState.hiddenBodies.delete(name);
        else metaState.hiddenBodies.add(name);
      }
      if (body.toggleHideSketch != null) {
        const sid = Number(body.toggleHideSketch);
        if (metaState.hiddenSketches.has(sid)) metaState.hiddenSketches.delete(sid);
        else metaState.hiddenSketches.add(sid);
      }
      if (body.toggleHidePlane != null) {
        const pname = String(body.toggleHidePlane);
        if (metaState.hiddenPlanes.has(pname)) metaState.hiddenPlanes.delete(pname);
        else metaState.hiddenPlanes.add(pname);
      }
      if (body.setBodyVisible?.name) {
        const { name, visible } = body.setBodyVisible;
        if (visible) metaState.hiddenBodies.delete(name);
        else metaState.hiddenBodies.add(name);
      }
      if ('isolatedBody' in body) metaState.isolatedBody = body.isolatedBody || null;
      if (body.setBodyColor?.name && body.setBodyColor?.color) {
        metaState.bodyColors[body.setBodyColor.name] = body.setBodyColor.color;
      }
      if (body.setBodyOpacity?.name != null && typeof body.setBodyOpacity?.opacity === 'number') {
        metaState.bodyOpacity[body.setBodyOpacity.name] = Math.max(0.05, Math.min(1, body.setBodyOpacity.opacity));
      }
      const state = await bridge.runSerial(() => collectFullState());
      broadcast({ type: 'state', state });
      return sendJson(res, 200, { state });
    }

    if (pathname === '/api/projects' && req.method === 'GET') {
      const dir = url.searchParams.get('dir') || DEFAULT_PROJECTS_DIR;
      const resolved = path.resolve(dir);
      return sendJson(res, 200, {
        dir: resolved,
        defaultDir: DEFAULT_PROJECTS_DIR,
        exists: fs.existsSync(resolved),
        files: listFilesRecursive(resolved),
      });
    }

    if (pathname === '/api/file/new' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const units = body.units || 'mm';
      const outcome = await bridge.runSerial(async () => {
        await bridge.execute('file.new', {});
        await bridge.execute('document.units', { units }).catch(() => {});
        metaState.hiddenBodies.clear();
        metaState.hiddenSketches.clear();
        metaState.hiddenPlanes.clear();
        metaState.isolatedBody = null;
        metaState.bodyColors = {};
        metaState.bodyOpacity = {};
        metaState.displayName = body.name || 'Untitled document';
        metaState.currentFilePath = null;
        metaState.units = units;
        syncedPreviewKey = null;
        return { state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/file/open' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const filePath = safeResolveProjectPath(body.path, '');
      const outcome = await bridge.runSerial(async () => {
        const res = await bridge.execute('doc.open', { path: filePath });
        metaState.hiddenBodies.clear();
        metaState.hiddenSketches.clear();
        metaState.isolatedBody = null;
        metaState.currentFilePath = filePath;
        metaState.displayName = path.basename(filePath, path.extname(filePath));
        syncedPreviewKey = null;
        return { result: res, state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/file/save' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const target = safeResolveProjectPath(
        body.path || metaState.currentFilePath || `${metaState.displayName}.sc`,
        '.sc'
      );
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const outcome = await bridge.runSerial(async () => {
        const res = await bridge.execute('file.save_as', { path: target, overwrite: true });
        metaState.currentFilePath = target;
        metaState.displayName = path.basename(target, path.extname(target));
        return { path: target, result: res, state: await collectFullState() };
      });
      broadcast({ type: 'state', state: outcome.state });
      return sendJson(res, 200, outcome);
    }

    if (pathname === '/api/file/export' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const format = String(body.format || 'step').toLowerCase();
      const cmdMap = {
        step: { cmd: 'file.export_step', ext: '.step' },
        stl: { cmd: 'file.export_stl', ext: '.stl' },
        '3mf': { cmd: 'file.export_3mf', ext: '.3mf' },
        obj: { cmd: 'file.export_obj', ext: '.obj' },
      };
      const entry = cmdMap[format];
      if (!entry) return sendJson(res, 400, { error: `Unsupported export format: ${format}` });
      const target = safeResolveProjectPath(body.path || `${metaState.displayName}${entry.ext}`, entry.ext);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const result = await bridge.runSerial(() =>
        bridge.execute(entry.cmd, {
          path: target,
          ...(body.bodies?.length ? { bodies: body.bodies } : {}),
          ...(body.quality ? { quality: body.quality } : {}),
        })
      );
      return sendJson(res, 200, { ok: true, path: target, format, result });
    }

    if (pathname === '/api/file/download' && req.method === 'GET') {
      const target = url.searchParams.get('path');
      if (!target || !fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found' });
      const allowedExt = /\.(sc|solidcraft|json|step|stp|stl|3mf|obj)$/i;
      if (!allowedExt.test(target)) return sendJson(res, 403, { error: 'Disallowed file extension' });
      const resolved = path.resolve(target);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${path.basename(resolved)}"`,
      });
      return fs.createReadStream(resolved).pipe(res);
    }

    if (pathname === '/api/measure' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await bridge.runSerial(() => bridge.execute('inspect.measure', body || {}));
      return sendJson(res, 200, { result });
    }

    if (fs.existsSync(WEB_DIST)) {
      let filePath = path.join(WEB_DIST, pathname === '/' ? 'index.html' : pathname);
      if (!filePath.startsWith(WEB_DIST)) return sendJson(res, 403, { error: 'Forbidden' });
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(WEB_DIST, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }

    sendJson(res, 404, { error: 'Web build not found. Run npm --prefix web run build.' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || String(err) });
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', async (ws) => {
  wsClients.add(ws);
  ws.on('close', () => wsClients.delete(ws));
  try {
    const state = await bridge.runSerial(() => collectFullState());
    ws.send(JSON.stringify({ type: 'state', state }));
  } catch (err) {
    ws.send(JSON.stringify({ type: 'error', error: err?.message || String(err) }));
  }
});

async function main() {
  if (!cliPath) {
    console.error('[solidshape-server] ERROR: solidcraft-cli not found in bin/');
    process.exit(1);
  }
  await Promise.all([bridge.start(), previewBridge.start()]);
  await bridge.runSerial(() => seedSampleIfEnabled());
  server.listen(PORT, HOST, () => {
    console.log(`[solidshape-server] Listening on http://${HOST}:${PORT}`);
    console.log(`[solidshape-server] Dual SolidCraft workers active (main + isolated preview)`);
  });
}

async function shutdown() {
  await Promise.all([bridge.close(), previewBridge.close()]);
  try { fs.rmSync(TAB_CACHE_DIR, { recursive: true, force: true }); } catch {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
  console.error('[solidshape-server] Startup failed:', err);
  process.exit(1);
});
