/** A browser window as the server sees it: the socket with what it was told, and requests in its name. */
import assert from 'node:assert/strict';
import WebSocket from '../node_modules/ws/wrapper.mjs';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** The computers of GitHub can be many times slower. */
const patience = process.env.CI ? 6 : 1;
export const until = async (what, ms = 8000) => {
  ms *= patience;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(30)) {
    const v = await what();
    if (v) return v;
  }
  assert.fail(`never happened: ${what}`);
};
export const volume = (state) => Math.round(state.bodies.reduce((v, b) => v + (b.volumeMm3 ?? 0), 0));

const windows = [];
/** So that nothing keeps a test from ending. */
export const closeWindows = () => windows.forEach((w) => w.close());

/** It tries until it has the document, and with `stay` it comes back by itself later too, like a real one. */
export async function openWindow(s, doc, user, { tab = '', stay = false } = {}) {
  s.as(user);
  const cookie = s.cookie();
  const browser = `${user}-${Math.random().toString(36).slice(2, 8)}`;
  const w = { browser, state: null, people: [], notices: [], doc: null, closed: false };
  let ws;
  const connect = () => {
    ws = new WebSocket(`${s.base.replace('http', 'ws')}/d/${doc}/ws?browser=${browser}&tab=${tab}`, { headers: { cookie } });
    ws.on('error', () => {});
    ws.on('close', () => (stay || !w.state) && !w.closed && setTimeout(connect, 200));
    ws.on('message', (data, binary) => {
      const n = binary ? data.readUInt32LE(0) : 0;
      const m = JSON.parse(binary ? data.subarray(4, 4 + n).toString() : data.toString());
      if (m.type === 'state') [w.state, w.times] = [m.state, (w.times ?? 0) + 1];
      if (m.type === 'present') w.people = m.people;
      if (m.type === 'notice') w.notices.push(m.text);
      if (m.type === 'late') w.late = m.desk;
      if (m.type === 'doc') w.doc = m;
      if (m.type === 'failed') w.failed = m.text;
    });
  };
  connect();
  windows.push(w);
  w.close = () => ((w.closed = true), ws.close());
  await until(() => w.state || w.failed, 20000);
  w.post = async (url, body) => {
    const r = await fetch(`${s.base}/d/${doc}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-browser': browser, ...(/tabs|history/.test(url) ? {} : { 'x-tab': w.state.activeTabId }) }, body: JSON.stringify(body ?? {}) });
    let bytes = Buffer.from(await r.arrayBuffer());
    if (r.headers.get('content-type') === 'application/x-solidshape') bytes = bytes.subarray(4, 4 + bytes.readUInt32LE(0));
    const json = JSON.parse(bytes.toString());
    if (!r.ok) throw Object.assign(new Error(json.error), { status: r.status });
    if (json.state) w.state = json.state;
    return json;
  };
  w.run = (command, params = {}) => w.post('/api/execute', { command, params });
  w.box = (name, size, x = 0) => w.post('/api/feature/commit', { command: 'solid.box', params: { length: size, width: size, height: size, corner: [x, 0, 0], operation: 'new' }, name, ui: { values: {}, picks: {} }, consumes: [], editing: null });
  w.go = (name) => w.post('/api/tabs/switch', { id: w.state.tabs.find((t) => t.name === name).id });
  w.names = () => w.state.tabs.map((t) => t.name);
  w.say = (m) => ws.send(JSON.stringify(m));
  return w;
}
