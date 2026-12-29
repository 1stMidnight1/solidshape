/**
 * Sorting the triangles of a large part to its faces and edges takes a few hundred milliseconds. Here that is done in a
 * thread of its own, so that the server can answer meanwhile.
 */
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { classifyBodyGeometry } from './geometry.mjs';
import { packMesh } from './pack.mjs';

const flat = (Kind, rows) => {
  const out = new Kind(rows.length * 3);
  rows.forEach((r, i) => out.set(r, i * 3));
  return out;
};
const rows = (list) => Array.from({ length: list.length / 3 }, (_, i) => [list[3 * i], list[3 * i + 1], list[3 * i + 2]]);

let worker = null;
let count = 0;
const waiting = new Map();
function drop(error) {
  worker = null;
  for (const { reject } of waiting.values()) reject(error);
  waiting.clear();
}

/** The mesh of a part, sorted and packed. */
export function sortApart({ positions, triangles }, faces, edges) {
  if (!worker) {
    const own = (worker = new Worker(new URL(import.meta.url)));
    own.unref();
    own.on('message', ({ id, mesh, error }) => {
      const job = waiting.get(id);
      waiting.delete(id);
      if (error) job?.reject(new Error(error));
      else job?.resolve(Buffer.from(mesh));
    });
    own.on('error', (e) => worker === own && drop(e));
    own.on('exit', () => worker === own && drop(new Error('Sorting a part was stopped.')));
  }
  const [p, t] = [flat(Float64Array, positions), flat(Int32Array, triangles)];
  return new Promise((resolve, reject) => {
    waiting.set(++count, { resolve, reject });
    worker.postMessage({ id: count, p, t, shape: JSON.stringify([faces, edges]) }, [p.buffer, t.buffer]);
  });
}
/** Lets go of the thread and its memory. */
export function restSorting() {
  if (waiting.size) return;
  const own = worker;
  worker = null;
  void own?.terminate();
}

if (!isMainThread) {
  parentPort.on('message', ({ id, p, t, shape }) => {
    try {
      const [positions, triangles, [faces, edges]] = [rows(p), rows(t), JSON.parse(shape)];
      const mesh = new Uint8Array(packMesh({ positions, triangles, ...classifyBodyGeometry(positions, triangles, faces, edges) }));
      parentPort.postMessage({ id, mesh: mesh.buffer }, [mesh.buffer]);
    } catch (e) {
      parentPort.postMessage({ id, error: String(e?.message ?? e) });
    }
  });
}
