import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { zip } from './scfile.mjs';

/** What can be written. `mesh`: triangles, as fine as asked; `bare`: numbers without a unit. */
export const FORMATS = {
  step: { ext: '.step' },
  iges: { ext: '.igs' },
  '3dm': { ext: '.3dm', mesh: true },
  glb: { ext: '.glb', mesh: true },
  usd: { ext: '.usdz', mesh: true },
  obj: { ext: '.obj', mesh: true, bare: true },
  '3mf': { ext: '.3mf', mesh: true },
  stl: { ext: '.stl', mesh: true, bare: true },
};
const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, yd: 914.4 };
const QUALITY = { coarse: 'standard', medium: 'fine', fine: 'finest' };

export const plainName = (name) => String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');

/**
 * Writes parts of the design open in `br`, which is a copy: turning, scaling and painting them there
 * leaves the document alone. Gives the file it made, a zip when there are several.
 */
export async function exportModel(br, dir, job) {
  const kind = FORMATS[job.format];
  if (!kind) throw new Error(`Unsupported export format: ${job.format}`);
  const all = ((await br.inspect(true))?.bodies || []).map((b) => b.name);
  const bodies = job.bodies?.length ? all.filter((n) => job.bodies.includes(n)) : all;
  if (!bodies.length) throw new Error('There is nothing to export yet.');
  for (const name of bodies) {
    const look = job.looks?.[name];
    if (look) await br.execute('appearance.assign', { bodies: [name], ...look }).catch(() => {});
  }
  if (job.yUp && job.format !== 'glb' && job.format !== 'usd') await br.execute('solid.move', { bodies, axis: [1, 0, 0], origin: [0, 0, 0], angle: '-90 deg' });
  const factor = kind.bare ? 1 / (UNITS[job.unit] ?? 1) : 1;
  if (factor !== 1) await br.execute('solid.scale', { bodies, factor, origin: [0, 0, 0] });
  const chord = Number(job.chord);
  const fine = !kind.mesh ? {} : job.quality === 'custom' && chord > 0 ? { chord: Math.min(1000, Math.max(0.001, chord * factor)) } : { quality: QUALITY[job.quality] ?? 'standard' };
  const out = path.join(dir, crypto.randomUUID());
  fs.mkdirSync(out, { recursive: true });
  const name = plainName(job.name) || 'Export';
  const write = (file, list) =>
    br.execute('file.export', { path: path.join(out, `${file}${kind.ext}`), format: job.format === 'stl' && job.ascii ? 'stla' : job.format, ...fine, ...(list.length < all.length ? { bodies: list } : {}) });
  if (job.separate && bodies.length > 1) {
    const used = new Set();
    for (const b of bodies) {
      let file = plainName(b) || 'Part';
      for (let n = 2; used.has(file.toLowerCase()); n++) file = `${plainName(b)} (${n})`;
      used.add(file.toLowerCase());
      await write(file, [b]);
    }
  } else await write(name, bodies);
  const files = fs.readdirSync(out);
  if (files.length === 1) return path.join(out, files[0]);
  const packed = path.join(out, `${name}.zip`);
  await fs.promises.writeFile(packed, zip(files.map((f) => ({ name: f, data: fs.readFileSync(path.join(out, f)) }))));
  return packed;
}
