/** Both ends say something every ten seconds. One that three times did not answer is gone: asleep, or out of reach. */
export const BEAT = 10e3;
export function watch(ws, onGone = () => {}) {
  // Turns are counted, not seconds, or whoever was busy or asleep for a while would take everybody else to be gone.
  let missed = 0;
  for (const e of ['message', 'ping', 'pong']) ws.on(e, () => (missed = 0));
  const timer = setInterval(() => {
    if (++missed > 3) return ws.terminate();
    if (ws.readyState === 1) ws.ping();
  }, BEAT);
  timer.unref();
  ws.on('error', () => {});
  ws.on('close', () => (clearInterval(timer), onGone()));
}
