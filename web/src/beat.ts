/** A page cannot tell a quiet host from one it lost, say while the computer was asleep. What it sends to the latter fails, which closes the line. */
export function beat(ws: WebSocket) {
  const timer = window.setInterval(() => ws.readyState === 1 && ws.send('{"type":"beat"}'), 20e3);
  ws.addEventListener('close', () => window.clearInterval(timer));
}
