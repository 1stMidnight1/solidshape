/** Meshes to try things with. */

/** A round post on the ground plane, as triangles. `rows`: how many its side has one above the other. */
export function tube(radius, height, sides = 96, rows = 1) {
  const at = (i, z) => [radius * Math.cos((2 * Math.PI * i) / sides), radius * Math.sin((2 * Math.PI * i) / sides), z];
  const tris = [];
  for (let i = 0; i < sides; i++) {
    const k = (i + 1) % sides;
    tris.push([[0, 0, 0], at(k, 0), at(i, 0)], [[0, 0, height], at(i, height), at(k, height)]);
    for (let r = 0; r < rows; r++) {
      const [lo, hi] = [(height * r) / rows, (height * (r + 1)) / rows];
      tris.push([at(i, lo), at(k, lo), at(k, hi)], [at(i, lo), at(k, hi), at(i, hi)]);
    }
  }
  return tris;
}

/** The same as a file. */
export function stl(tris) {
  const out = Buffer.alloc(84 + 50 * tris.length);
  out.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.flat().forEach((x, k) => out.writeFloatLE(x, 84 + 50 * i + 12 + 4 * k)));
  return out;
}
