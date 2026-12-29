/** How long ago, in the words of other apps. */
export function ago(t: number | null) {
  if (!t) return '';
  const min = Math.floor((Date.now() - t) / 60e3);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} hr ago`;
  const d = new Date(t);
  const days = Math.floor(min / 60 / 24);
  if (days < 7) return days === 1 ? 'Yesterday' : `${days} days ago`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
/** The same inside a sentence. */
export const when = (t: number | null) => ago(t).replace(/^(Just|Yesterday)/, (w) => w.toLowerCase());
