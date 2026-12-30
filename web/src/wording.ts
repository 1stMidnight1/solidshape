/** What the engine says, without its own names for things. */
export function readable(e: unknown): string {
  const text = (e instanceof Error ? e.message : String(e))
    .replace(/\s*\(conflicts with [^)]*\)/, '')
    .replace(/^\s*invalid (input|parameters)( for `[^`]*`)?:\s*/i, '')
    .replace(/^not supported yet:\s*/i, 'Not possible yet: ')
    // Points are given in full, which tells nobody anything.
    .replace(/\s*\((-?\d+\.\d+, ){2}-?\d+\.\d+\)/g, '')
    // The engine's own names of curves, which nobody sees.
    .replace(/^\s*`?[a-z]\d+`? is the wrong kind of entity for this:\s*/i, '')
    .replace(/shrink `?[a-z]\d+`? to a point: its constraints.*/i, 'shrink a curve to a point')
    .replace(/`([^`]*)`/g, '$1')
    .trim();
  const full = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(full) ? full : `${full}.`;
}
