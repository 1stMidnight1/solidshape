/** A server of its own with nothing in it, and the tools of its MCP server. */
import { startServer } from './run.mjs';

export async function open(env) {
  const s = await startServer({ env });
  const { token } = await s.post('/api/account/connect', { name: 'Bench' });
  return { stop: () => s.stop(), stateOf: (id) => (s.turn(id), s.state()), chat: (way = '') => connect(s.base, token, way), base: s.base, token, token2: async (name) => (await s.post('/api/account/connect', { name })).token };
}
/** One conversation: the documents it opens are its own. */
export async function connect(base, token, way = '') {
  let session;
  let doc;
  let n = 0;
  const rpc = async (method, params = {}, signal) => {
    const send = () => fetch(`${base}/mcp${way}`, { signal, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...(session && { 'mcp-session-id': session }) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    // A connection that was closed for being idle is no answer yet.
    const r = await send().catch((e) => (/ECONNRESET|other side closed/.test(String(e.cause?.message ?? e.cause)) ? send() : Promise.reject(new Error(`${e.message}: ${e.cause?.message ?? ''}`))));
    session ??= r.headers.get('mcp-session-id');
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  const hello = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'bench', version: '1' } });
  const { tools } = await rpc('tools/list');
  const inside = new Set(tools.filter((t) => t.inputSchema.required?.[0] === 'document' && t.name !== 'open_document').map((t) => t.name));
  const call = async (name, args = {}, signal) => {
    if (doc && inside.has(name)) args = { document: doc, ...args };
    const r = await rpc('tools/call', { name, arguments: args }, signal).catch((e) => ({ content: [{ type: 'text', text: e.message }], isError: true }));
    doc = /^Document id: ([\w-]+)/.exec(r.content[0]?.text)?.[1] ?? doc;
    return { text: r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), images: r.content.filter((c) => c.type === 'image'), error: Boolean(r.isError) };
  };
  const use = async (name, args, signal) => {
    const r = await call(name, args, signal);
    if (r.error) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  return { instructions: hello.instructions, tools, call, use };
}
