/** Rose, clay, apricot, straw, sage, teal, sky, blue, lavender, mauve, light gray and gray. */
export const PART_COLORS = ['#d3a09b', '#c48f76', '#dfbb92', '#d3c98f', '#a6c097', '#8cbab2', '#97bfd4', '#97a8cf', '#b5a3cd', '#cfa0bd', '#d0d0ce', '#9fa1a4'];
/** One of the colors the studio has least of, but not the one that was given last. */
export function pickColor(used) {
  const count = (c) => used.filter((u) => u === c).length;
  const least = Math.min(...PART_COLORS.map(count));
  const free = PART_COLORS.filter((c) => count(c) === least);
  const other = free.filter((c) => c !== used.at(-1));
  const from = other.length ? other : PART_COLORS.filter((c) => c !== used.at(-1));
  return from[Math.floor(Math.random() * from.length)];
}
