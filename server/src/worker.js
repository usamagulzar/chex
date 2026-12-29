// Chex on Cloudflare. The site's own files are served without running this;
// only /api/* comes here.
import { claimName, guestStillNamed, loginWithGoogle, makePass, newGuest, readPass } from './login.js';
import { measureNear, nearTable } from './near.js';
import { deleteGame, freeNumbers, readHistory, readProgress, saveProgress, starGame, uploadGames } from './store.js';
export { Game } from './game.js';
export { Lobby } from './lobby.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const MAX_BODY = 1_500_000;

async function body(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) return {};
  const text = await request.text();
  if (text.length > MAX_BODY) return {};
  try { const b = JSON.parse(text); return b && typeof b === 'object' ? b : {}; } catch { return {}; }
}

export default {
  async fetch(request, env, ctx) {
    try { return await handle(request, env, ctx); }
    catch (err) {
      console.error(err.stack || err);
      return json({ error: 'server' }, 500);
    }
  }
};

const lobby = env => env.LOBBY.get(env.LOBBY.idFromName('lobby'), { locationHint: env.REGION });
const tidyNames = env => freeNumbers(env, uids => lobby(env).online(uids)).catch(err => console.warn('freeing names failed:', err.message));

async function handle(request, env, ctx) {
  const url = new URL(request.url), path = url.pathname.slice('/api/'.length), { method } = request;
  if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
  // Only our own pages may talk to the server
  const origin = request.headers.get('Origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'origin' }, 403);

  // Live connections. The pass travels as a second "protocol": browsers can't add a header here.
  if (request.headers.get('Upgrade') === 'websocket') {
    const [, pass] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(/,\s*/);
    const me = await readPass(env, pass);
    if (!me?.name) return json({ error: 'login' }, 401);
    const headers = new Headers(request.headers);
    headers.set('X-Uid', me.uid);
    headers.set('X-Name', me.name);
    let target = null;
    if (path === 'lobby') {
      const [near, named] = await Promise.all([nearTable(env, request.cf?.colo).catch(() => null), !me.guest || guestStillNamed(env, me)]);
      if (!named) return json({ error: 'login' }, 401);   // the page then asks for a new pass
      if (me.guest) ctx.waitUntil(tidyNames(env));
      headers.set('X-Near', JSON.stringify(near?.ms || null));
    }
    if (path === 'lobby') target = lobby(env);
    const game = path.match(/^game\/([a-z0-5]{20})$/);
    if (game) target = env.GAME.get(env.GAME.idFromName(game[1]));
    return target ? target.fetch(new Request(request, { headers })) : json({ error: 'not found' }, 404);
  }

  if (method === 'POST') {
    const { success } = await env.LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' });
    if (!success) return json({ error: 'slow down' }, 429);
  }

  if (path === 'session' && method === 'POST') {
    const { pass, idToken } = await body(request);
    ctx.waitUntil(measureNear(env, request.cf?.colo).catch(err => console.warn('measuring failed:', err.message)));
    let me;
    if (idToken) {
      me = await loginWithGoogle(env, idToken);
      if (!me) return json({ error: 'login' }, 401);
    } else {
      me = await readPass(env, pass);
      if (!me?.guest || !await guestStillNamed(env, me)) me = await newGuest(env);
      ctx.waitUntil(tidyNames(env));
    }
    return json({ pass: await makePass(env, me), uid: me.uid, name: me.name, guest: me.guest });
  }

  const me = await readPass(env, (request.headers.get('Authorization') || '').replace(/^Bearer /, ''));
  if (!me || me.guest) return json({ error: 'login' }, 401);

  if (path === 'username' && method === 'POST') {
    const { name, idToken } = await body(request);
    const res = await claimName(env, me, name, idToken);
    return json(res.error ? res : { ...res, pass: await makePass(env, { uid: me.uid, name: res.name }) });
  }
  if (path === 'history' && method === 'GET') {
    return json(await readHistory(env, me.uid, Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER));
  }
  if (path === 'history' && method === 'POST') return json({ saved: await uploadGames(env, me.uid, (await body(request)).games) });
  if (path === 'history/star' && method === 'POST') {
    const { id, starred } = await body(request);
    await starGame(env, me.uid, String(id), !!starred);
    return json({ ok: true });
  }
  if (path === 'history/delete' && method === 'POST') {
    await deleteGame(env, me.uid, String((await body(request)).id));
    return json({ ok: true });
  }
  if (path === 'progress' && method === 'GET') return json({ data: await readProgress(env, me.uid) });
  if (path === 'progress' && method === 'POST') return json({ ok: await saveProgress(env, me.uid, await body(request)) });
  return json({ error: 'not found' }, 404);
}
