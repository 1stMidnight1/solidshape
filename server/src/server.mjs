import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { SolidCraftBridge, findSolidCraftCli } from './solidcraft-bridge.mjs';

const PORT = Number(process.env.PORT || 4040);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');
const DEFAULT_PROJECTS_DIR = process.env.SOLIDSHAPE_PROJECTS_DIR || path.join(ROOT_DIR, 'projects');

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
const allowPaths = [
  DEFAULT_PROJECTS_DIR,
  process.env.USERPROFILE,
  ...extraAllowPaths,
].filter(Boolean);
const bridge = new SolidCraftBridge(cliPath, allowPaths);

const metaState = {
  hiddenBodies: new Set(),
  isolatedBody: null,
  bodyColors: {}, // bodyName -> hex
  bodyOpacity: {}, // bodyName -> 0..1
  displayName: 'Untitled document',
  units: 'mm',
  tabs: [{ id: 'ps-1', name: 'Part Studio 1', type: 'part-studio' }],
  activeTabId: 'ps-1',
  currentFilePath: null,
  defaultProjectsDir: DEFAULT_PROJECTS_DIR,
  lastSketchId: null,
  sketchColors: {},
};

const wsClients = new Set();

function broadcast(payload) {
  const data = JSON.stringify(payload);
  for (const ws of wsClients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

async function collectFullState() {
  const design = await bridge.inspect(true);
  const bodyEntries = Array.isArray(design?.bodies) ? design.bodies : [];
  const bodySnapshots = [];
  for (const b of bodyEntries) {
    const name = typeof b === 'string' ? b : b.name;
    if (!name) continue;
    try {
      const snap = await bridge.getBodySnapshot(name);
      bodySnapshots.push({
        name,
        volumeMm3: b.volume ?? b.volume_mm3 ?? null,
        areaMm2: b.surface_area ?? b.area_mm2 ?? null,
        bounds: b.bounds ?? b.bbox ?? null,
        visible: !metaState.hiddenBodies.has(name) && (!metaState.isolatedBody || metaState.isolatedBody === name),
        color: metaState.bodyColors[name] || '#7aa3c4',
        opacity: metaState.bodyOpacity[name] ?? 1,
        positions: snap.mesh?.positions || [],
        triangles: snap.mesh?.triangles || [],
        faces: snap.faces || [],
        edges: snap.edges || [],
      });
    } catch {
      bodySnapshots.push({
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
      });
    }
  }

  // Inspect active sketch (if any) so the 2D sketcher renders exact curves/points/dims
  let activeSketchDetail = null;
  if (design?.active_sketch != null) {
    try {
      activeSketchDetail = await bridge.execute('sketch.inspect', { sketch: design.active_sketch });
    } catch {
      activeSketchDetail = null;
    }
  }

  // Collect lightweight sketch previews for non-active sketches
  const sketchDetails = [];
  const sketches = Array.isArray(design?.sketches) ? design.sketches : [];
  for (const s of sketches) {
    const sid = s.id ?? s.sketch ?? s.feature ?? s.index;
    if (sid == null) continue;
    try {
      const detail = await bridge.execute('sketch.inspect', { sketch: sid });
      sketchDetails.push({ ...s, detail });
    } catch {
      sketchDetails.push({ ...s, detail: null });
    }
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
      name: design?.name && design.name !== 'Untitled' ? design.name : metaState.displayName,
      path: design?.path || metaState.currentFilePath,
      dirty: Boolean(design?.dirty),
      revision: design?.revision ?? 0,
      units: design?.units || metaState.units,
      undo: design?.undo ?? 0,
      redo: design?.redo ?? 0,
      marker: design?.marker ?? 0,
      defaultProjectsDir: metaState.defaultProjectsDir,
    },
    tabs: metaState.tabs,
    activeTabId: metaState.activeTabId,
    activeSketch: design?.active_sketch ?? null,
    activeSketchDetail,
    timeline: Array.isArray(design?.timeline) ? design.timeline : [],
    sketches: sketchDetails,
    bodies: bodySnapshots,
    isolatedBody: metaState.isolatedBody,
    massProperties,
    params: Array.isArray(design?.params) ? design.params : [],
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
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

async function seedSampleIfEmpty() {
  // Check if user wants a blank start; default starts clean with metric units.
  if (process.env.SOLIDSHAPE_SAMPLE === '1') {
    await bridge.execute('document.units', { units: 'mm' }).catch(() => {});
    await bridge.execute('sketch.create', { plane: 'XY', name: 'Sketch 1' });
    await bridge.execute('sketch.rectangle.center', { center: [0, 0], corner: [30, 20] });
    await bridge.execute('sketch.finish');
    await bridge.execute('solid.extrude', { distance: 12, name: 'Extrude 1', body_name: 'Part 1' });
  } else {
    await bridge.execute('document.units', { units: 'mm' }).catch(() => {});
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

    if (pathname === '/api/execute' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { command, params = {} } = body || {};
      if (!command || typeof command !== 'string') {
        return sendJson(res, 400, { error: 'Missing command id' });
      }
      const outcome = await bridge.runSerial(async () => {
        const result = await bridge.execute(command, params);
        const state = await collectFullState();
        return { result, state };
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
      if (body.setBodyVisible && body.setBodyVisible.name) {
        const { name, visible } = body.setBodyVisible;
        if (visible) metaState.hiddenBodies.delete(name);
        else metaState.hiddenBodies.add(name);
      }
      if ('isolatedBody' in body) {
        metaState.isolatedBody = body.isolatedBody || null;
      }
      if (body.setBodyColor?.name && body.setBodyColor?.color) {
        metaState.bodyColors[body.setBodyColor.name] = body.setBodyColor.color;
      }
      if (body.setBodyOpacity?.name != null && typeof body.setBodyOpacity?.opacity === 'number') {
        metaState.bodyOpacity[body.setBodyOpacity.name] = Math.max(0.05, Math.min(1, body.setBodyOpacity.opacity));
      }
      if (Array.isArray(body.tabs)) metaState.tabs = body.tabs;
      if (body.activeTabId) metaState.activeTabId = body.activeTabId;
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
        metaState.isolatedBody = null;
        metaState.bodyColors = {};
        metaState.bodyOpacity = {};
        metaState.displayName = body.name || 'Untitled document';
        metaState.currentFilePath = null;
        metaState.units = units;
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
        metaState.isolatedBody = null;
        metaState.currentFilePath = filePath;
        metaState.displayName = path.basename(filePath, path.extname(filePath));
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
      const target = safeResolveProjectPath(
        body.path || `${metaState.displayName}${entry.ext}`,
        entry.ext
      );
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
      if (!target || !fs.existsSync(target)) {
        return sendJson(res, 404, { error: 'File not found' });
      }
      const allowedExt = /\.(sc|solidcraft|json|step|stp|stl|3mf|obj)$/i;
      if (!allowedExt.test(target)) {
        return sendJson(res, 403, { error: 'Disallowed file extension' });
      }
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

    // Serve built web app
    if (fs.existsSync(WEB_DIST)) {
      let filePath = path.join(WEB_DIST, pathname === '/' ? 'index.html' : pathname);
      if (!filePath.startsWith(WEB_DIST)) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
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
  await bridge.start();
  await bridge.runSerial(() => seedSampleIfEmpty());
  server.listen(PORT, HOST, () => {
    console.log(`[solidshape-server] Listening on http://${HOST}:${PORT}`);
    console.log(`[solidshape-server] SolidCraft CLI: ${cliPath}`);
    console.log(`[solidshape-server] Default projects dir: ${DEFAULT_PROJECTS_DIR}`);
  });
}

process.on('SIGINT', async () => {
  await bridge.close();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  await bridge.close();
  process.exit(0);
});

main().catch((err) => {
  console.error('[solidshape-server] Startup failed:', err);
  process.exit(1);
});
