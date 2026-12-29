/**
 * Shapes of parts in few bytes. As text they are mostly digits: a large design came to 40 MB, which takes long
 * to write, to send and to read.
 *
 * Numbers are written as differences to the one before, seven bits to a byte. `web/src/mesh.ts` reads them.
 */

class Bytes {
  buf = Buffer.allocUnsafe(1 << 14);
  at = 0;
  u(n) {
    if (this.at + 10 > this.buf.length) this.buf = Buffer.concat([this.buf], this.buf.length * 2);
    while (n > 127) {
      this.buf[this.at++] = (n % 128) + 128;
      n = Math.floor(n / 128);
    }
    this.buf[this.at++] = n;
  }
  /** With a sign. */
  s(n) {
    this.u(n < 0 ? -2 * n - 1 : 2 * n);
  }
  done() {
    return Buffer.from(this.buf.subarray(0, this.at));
  }
}

/** Digits after the point that still matter on a part of this size: a few millionths of it. */
function digitsFor(positions) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let k = 0; k < 3; k++) {
      if (p[k] < lo[k]) lo[k] = p[k];
      if (p[k] > hi[k]) hi[k] = p[k];
    }
  }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
  return Math.max(3, Math.min(9, 6 - Math.floor(Math.log10(size))));
}

/**
 * `sides` are the stretches between faces: [point, point, face, face]. `lines` has an entry for every edge: the numbers
 * of its stretches, or how it runs when the triangles do not show it: 0 not at all, 1 straight, 2 by its middle.
 */
export function packMesh({ positions, triangles, triFaceIds, sides, lines }) {
  const out = new Bytes();
  const digits = digitsFor(positions);
  const grain = 10 ** digits;
  for (const n of [positions.length, triangles.length, sides.length, lines.length, digits]) out.u(n);
  for (let k = 0; k < 3; k++) {
    let was = 0;
    for (const p of positions) {
      const n = Math.round(p[k] * grain);
      out.s(n - was);
      was = n;
    }
  }
  let was = 0;
  for (const [a, b, c] of triangles) {
    out.s(a - was);
    out.s(b - a);
    out.s(c - b);
    was = a;
  }
  for (let i = 0; i < triFaceIds.length; ) {
    let n = 1;
    while (triFaceIds[i + n] === triFaceIds[i]) n++;
    out.s(triFaceIds[i]);
    out.u(n);
    i += n;
  }
  was = 0;
  for (const [a, b, f, g] of sides) {
    out.s(a - was);
    out.s(b - a);
    out.s(f);
    out.s(g);
    was = a;
  }
  for (const line of lines) {
    if (typeof line === 'number') out.u(line);
    else {
      out.u(line.length + 2);
      let was = 0;
      for (const n of line) {
        out.s(n - was);
        was = n;
      }
    }
  }
  return out.done();
}

/** JSON and the bytes that belong to it in one piece: the length of the JSON first. */
export function frame(json, blobs) {
  const text = Buffer.from(json);
  const head = Buffer.alloc(4);
  head.writeUInt32LE(text.length);
  return Buffer.concat([head, text, ...blobs]);
}
export const FRAME = 'application/x-solidshape';
