/** A long list from the one before it: new rows, and [from, count] for rows that were in that one. */
export const rowsFrom = (was: unknown[] | undefined, rows: unknown[]) => was && rows.flatMap((r) => (Array.isArray(r) ? was.slice(r[0], r[0] + r[1]) : [r]));
