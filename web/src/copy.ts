/** Puts text on the clipboard. Browsers offer the modern way only to safe addresses, which a host at home seldom has. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement('textarea');
    Object.assign(box.style, { position: 'fixed', opacity: '0' });
    box.value = text;
    // Inside an open dialog, which keeps the focus to itself.
    (document.querySelector('[role="dialog"]') ?? document.body).append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}
