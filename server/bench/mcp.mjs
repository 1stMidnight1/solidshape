/** A server of its own with nothing in it, and the tools of its MCP server. */
import { startServer } from '../test/run.mjs';

export async function open(env) {
  const s = await startServer({ env });
  const { token } = await s.post('/api/account/connect', { name: 'Bench' });
  return { stop: () => s.stop(), chat: (way = '') => connect(s.base, token, way), base: s.base, token };
}
/** One conversation: the documents it opens are its own. */
export async function connect(base, token, way = '') {
  let session;
  let n = 0;
  const rpc = async (method, params = {}) => {
    const send = () => fetch(`${base}/mcp${way}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...(session && { 'mcp-session-id': session }) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    // A connection that was closed for being idle is no answer yet.
    const r = await send().catch((e) => (/ECONNRESET|other side closed/.test(String(e.cause?.message ?? e.cause)) ? send() : Promise.reject(new Error(`${e.message}: ${e.cause?.message ?? ''}`))));
    session ??= r.headers.get('mcp-session-id');
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  const hello = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'bench', version: '1' } });
  const { tools } = await rpc('tools/list');
  const call = async (name, args = {}) => {
    const r = await rpc('tools/call', { name, arguments: args }).catch((e) => ({ content: [{ type: 'text', text: e.message }], isError: true }));
    return { text: r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), images: r.content.filter((c) => c.type === 'image'), error: Boolean(r.isError) };
  };
  const use = async (name, args) => {
    const r = await call(name, args);
    if (r.error) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  return { instructions: hello.instructions, tools, call, use };
}
