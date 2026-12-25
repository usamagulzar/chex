// Shared by the two kinds of live connection (lobby and game).
export const MAX_MESSAGE = 2000;

export function send(ws, msg) {
  try { ws.send(JSON.stringify(msg)); } catch { /* already closed */ }
}
export function close(ws, code, reason) {
  try { ws.close(code, reason); } catch { /* already closed */ }
}

// Stops a connection that floods the server: at most 40 messages in 10 seconds
const seen = new WeakMap();
export function tooMany(ws) {
  const now = Date.now();
  let s = seen.get(ws);
  if (!s || now - s.since > 10000) seen.set(ws, s = { since: now, n: 0 });
  return ++s.n > 40;
}

// Answers the browser's "ping" without waking the object, so idle players cost nothing
export function keepAlive(ctx) {
  ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
}

export function parse(ws, raw) {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE || tooMany(ws)) { close(ws, 4008, 'too much'); return null; }
  try { const m = JSON.parse(raw); return m && typeof m === 'object' ? m : null; } catch { return null; }
}

export function accept(ctx, tags, attachment) {
  const [client, server] = Object.values(new WebSocketPair());
  ctx.acceptWebSocket(server, tags);
  server.serializeAttachment(attachment);
  return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'chex' } });
}
