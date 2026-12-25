// Plays against a running server:
//   npx wrangler dev --port 8787 --var GOOGLE_KEYS_URL:http://localhost:9911/keys --var FIRESTORE_URL:http://localhost:9911
//   node server/test/server.test.mjs
// Port 9911 is a stand-in for Google that this file starts itself.
import http from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const HOST = process.env.CHEX_HOST || 'localhost:8787';
const { subtle } = crypto;
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : (fail++, console.log('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300))); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = Date.now().toString(36);

// --- Pretend Google ---
const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const forged = await subtle.generateKey(alg, true, ['sign', 'verify']);
// Kept between runs: the server remembers Google's keys for a while
const keyFile = join(tmpdir(), 'chex-test-key.json'), kid = 'k1';
if (!existsSync(keyFile)) {
  const k = await subtle.generateKey(alg, true, ['sign', 'verify']);
  writeFileSync(keyFile, JSON.stringify(await subtle.exportKey('jwk', k.privateKey)));
}
const priv = JSON.parse(readFileSync(keyFile, 'utf8'));
const real = { privateKey: await subtle.importKey('jwk', priv, alg, true, ['sign']) };
const jwk = { kty: 'RSA', alg: 'RS256', n: priv.n, e: priv.e, kid };
const oldUsers = { ['old' + run]: 'Purana_' + run };
const google = http.createServer((q, r) => {
  const p = decodeURIComponent(q.url);
  r.setHeader('Content-Type', 'application/json');
  if (p === '/keys') return r.end(JSON.stringify({ keys: [jwk] }));
  const u = p.match(/users\/(.+)$/)?.[1], n = p.match(/usernames\/(.+)$/)?.[1];
  if (oldUsers[u]) return r.end(JSON.stringify({ fields: { username: { stringValue: oldUsers[u] } } }));
  const owner = Object.keys(oldUsers).find(k => oldUsers[k].toLowerCase() === n);
  if (owner) return r.end(JSON.stringify({ fields: { uid: { stringValue: owner } } }));
  r.statusCode = 404; r.end('{}');
}).listen(9911);
const b = x => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
async function idToken(sub, over = {}, key = real) {
  const now = Math.floor(Date.now() / 1000);
  const body = b({ alg: 'RS256', kid }) + '.' + b({ iss: 'https://securetoken.google.com/chex-6369e', aud: 'chex-6369e', sub, iat: now, exp: now + 3600, firebase: { sign_in_provider: 'google.com' }, ...over });
  return body + '.' + Buffer.from(await subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(body))).toString('base64url');
}

// --- A player ---
async function post(path, data, token, headers = {}) {
  const r = await fetch(`http://${HOST}/api/${path}`, { method: 'POST', body: JSON.stringify(data), headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  return { status: r.status, ...await r.json() };
}
const get = async (path, token) => (await fetch(`http://${HOST}/api/${path}`, { headers: { Authorization: 'Bearer ' + token } })).json();
function open(path, token) {
  const ws = new WebSocket(`ws://${HOST}/api/${path}`, ['chex', token]);
  const c = { ws, all: [], waits: [], q: 0, code: null };
  ws.onmessage = e => {
    if (e.data === 'pong') { c.pong = true; return; }
    const m = JSON.parse(e.data);
    c.all.push(m); c.last = m;
    c.waits = c.waits.filter(w => !(w.test(m) && (w.done(m), true)));
  };
  ws.onclose = e => { c.code = e.code; };
  c.ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('refused')); });
  c.wait = (test, ms = 4000) => new Promise((done, no) => { const t = setTimeout(() => no(new Error('waited too long: ' + test + ' last ' + JSON.stringify(c.last))), ms); c.waits.push({ test, done: m => { clearTimeout(t); done(m); } }); });
  c.send = m => ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  c.ask = m => { const q = ++c.q; const p = c.wait(x => x.t === 'answer' && x.q === q); c.send({ ...m, q }); return p; };
  c.close = () => ws.close();
  return c;
}
async function guest() { const s = await post('session', {}); const p = { ...s, lobby: open('lobby', s.pass) }; await p.lobby.ready; return p; }
async function enter(p, id) { const g = open('game/' + id, p.pass); p.g = g; const first = g.wait(m => m.t === 'game'); await g.ready; return first; }
async function startGame(a, b, extra = {}) {
  const got = b.lobby.wait(m => m.t === 'challenged');
  await a.lobby.ask({ t: 'challenge', to: b.name, color: 'w', variants: {}, clock: {}, ...extra });
  const c = await got, began = a.lobby.wait(m => m.t === 'start');
  const ans = await b.lobby.ask({ t: 'accept', id: c.id });
  ok('both sent to the same game', (await began).id === ans.game);
  await enter(a, ans.game); await enter(b, ans.game);
  return ans.game;
}
const mv = (g, s, n) => { const p = g.wait(m => m.t === 'game'); g.send({ t: 'move', n, m: { from: s.slice(0, 2), to: s.slice(2, 4), castle: s[4] === 'o', promo: 'QRBN'.includes(s[4]) ? s[4] : undefined } }); return p; };

try {
  console.log('Login');
  const A = await guest(), B = await guest(), C = await guest();
  // An older account owns the next guest name: it must be skipped
  const { guestName } = await import('../src/guests.js');
  const count = Array.from({ length: 1e5 }, (_, i) => i).find(i => guestName(i) === C.name);
  for (let i = -20; i <= 40; i++) if (guestName(count + i) !== C.name && count + i >= 0) oldUsers['skip' + i] = guestName(count + i);
  const next = (await guest()).name;
  ok('a registered name is never given to a guest', !Object.values(oldUsers).includes(next), next);
  for (let i = -20; i <= 40; i++) delete oldUsers['skip' + i];
  ok('guest names', /^[A-Z][a-z]+\d+$/.test(A.name) && A.name !== B.name);
  ok('a pass is kept', (await post('session', { pass: A.pass })).name === A.name);
  const evil = b({ u: 'someone', n: 'Magnus', x: Date.now() * 2 }) + '.' + A.pass.split('.')[1];
  ok('a made-up pass is refused', await open('lobby', evil).ready.then(() => false, () => true) && (await post('session', { pass: evil })).name !== 'Magnus');
  ok('another website is refused', (await post('session', {}, null, { Origin: 'https://evil.example' })).status === 403);
  const uid = 'new' + run;
  ok('forged Google login', (await post('session', { idToken: await idToken(uid, {}, forged) })).status === 401);
  ok('login for another app', (await post('session', { idToken: await idToken(uid, { aud: 'x' }) })).status === 401);
  ok('expired login', (await post('session', { idToken: await idToken(uid, { exp: 1000 }) })).status === 401);
  ok('unsigned login', (await post('session', { idToken: b({ alg: 'none' }) + '.' + b({ sub: uid }) + '.' })).status === 401);
  const G = await post('session', { idToken: await idToken(uid) });
  ok('new account has no name yet', G.status === 200 && G.name === null && !G.guest, G);
  const O = await post('session', { idToken: await idToken('old' + run) });
  ok('old account keeps its username', O.name === 'Purana_' + run, O);
  const claim = async (n, who = G, u = uid) => post('username', { name: n, idToken: await idToken(u) }, who.pass);
  ok('name taken here', (await claim('purana_' + run)).error?.includes('taken'));
  oldUsers['ghost' + run] = 'Ghost_' + run;
  ok('name taken on the old server', (await claim('ghost_' + run)).error?.includes('taken'));
  ok('guest-like name', !!(await claim('chexabcdef')).error && !!(await claim('Guest12345')).error && !!(await claim('knight99')).error && !!(await claim('a b c d e')).error);
  ok('guest cannot claim', !!(await claim('Whatever1', A)).error);
  const named = await claim('Naya_' + run);
  ok('claim', named.name === 'Naya_' + run && named.pass, named);
  ok('only one name', (await claim('Second_' + run)).name === 'Naya_' + run);

  console.log('Challenges');
  ok('unknown player', (await A.lobby.ask({ t: 'challenge', to: 'nobody_' + run })).error === 'unknown');
  ok('offline player', (await A.lobby.ask({ t: 'challenge', to: 'Purana_' + run })).error === 'offline');
  ok('yourself', (await A.lobby.ask({ t: 'challenge', to: A.name })).error === 'self');
  let got = B.lobby.wait(m => m.t === 'challenged'), c1 = await A.lobby.ask({ t: 'challenge', to: B.name, color: 'b' });
  ok('challenge arrives', (await got).id === c1.id);
  ok("someone else can't accept it", (await C.lobby.ask({ t: 'accept', id: c1.id })).error === 'gone');
  let gone = B.lobby.wait(m => m.t === 'challenge-gone');
  A.lobby.send({ t: 'cancel' }); ok('cancel reaches the other player', (await gone).id === c1.id);
  ok('accepting too late', (await B.lobby.ask({ t: 'accept', id: c1.id })).error === 'gone');
  got = B.lobby.wait(m => m.t === 'challenged'); await A.lobby.ask({ t: 'challenge', to: B.name });
  let said = A.lobby.wait(m => m.t === 'declined'); B.lobby.send({ t: 'decline', id: (await got).id }); await said; ok('decline', true);
  const D = await guest(); got = B.lobby.wait(m => m.t === 'challenged'); await D.lobby.ask({ t: 'challenge', to: B.name }); await got;
  gone = B.lobby.wait(m => m.t === 'challenge-gone'); D.lobby.close(); await gone; ok('leaving takes it back', true);

  console.log('A game');
  const id = await startGame(A, B, { clock: { wTime: 60, bTime: 60, wInc: 0, bInc: 0 } });
  ok('colours', A.g.last.me === 'w' && B.g.last.me === 'b');
  A.g.send('ping'); await sleep(100); ok('ping', A.g.pong);
  ok('illegal move', (await mv(A.g, 'e2e5', 0)).no === 'illegal');
  ok('playing for the opponent', (await mv(B.g, 'e2e4', 0)).no === 'not your turn');
  const seen = B.g.wait(m => m.n === 1); await mv(A.g, 'e2e4', 0); ok('legal move reaches the other', (await seen).pgn.includes('1. e4'));
  ok('sent twice', (await mv(A.g, 'e2e4', 0)).no === 'stale');
  await Promise.race([enter(C, id).catch(() => null), sleep(400)]); const spy = C.g.all.some(m => m.t === 'game'); ok('a stranger sees nothing', !spy && C.g.all.every(m => m.t === 'none') && C.g.code === 4004, [C.g.all, C.g.code]);
  B.g.send({ t: 'time' }); B.g.send({ t: 'left' }); B.g.send({ t: 'answer', yes: true }); B.g.send('garbage'); B.g.send({ t: 'hack' }); await sleep(200);
  ok('false claims do nothing', B.g.last.result === null);
  const old = B.g, back = await enter(B, id); await sleep(200); ok('the older tab is closed', old.code === 4001, old.code); ok('refresh', back.n === 1 && back.pgn.includes('e4'));
  const away = A.g.wait(m => m.away !== null); B.g.close(); await away; ok('leaving is seen', true);
  await enter(B, id); await sleep(100); ok('coming back is seen', A.g.last.away === null);
  await mv(B.g, 'e7e5', 1);
  const offer = B.g.wait(m => m.offer); A.g.send({ t: 'offer', k: 'draw' }); await offer;
  const end = A.g.wait(m => m.result); B.g.send({ t: 'answer', yes: true }); ok('draw', (await end).text === 'Draw');
  ok('no moves afterwards', (await mv(A.g, 'd2d4', 2)).no === 'over');

  console.log('Invite links');
  const inv = await A.lobby.ask({ t: 'invite-new', color: 'w', variants: { fogOfWarEnabled: true } });
  const info = await B.lobby.ask({ t: 'invite-read', id: inv.id });
  ok('friend reads it', info.invite?.from === A.name && info.invite.variants.fogOfWarEnabled && !info.invite.mine);
  A.lobby.close(); await sleep(150);
  ok('host away: friend waits', (await B.lobby.ask({ t: 'invite-join', id: inv.id })).waiting);
  A.lobby = open('lobby', A.pass); await A.lobby.ready;
  const s1 = A.lobby.wait(m => m.t === 'start'), s2 = B.lobby.wait(m => m.t === 'start');
  A.lobby.ask({ t: 'invite-watch', id: inv.id }); const fogId = (await s1).id;
  ok('starts when the host is back', (await s2).id === fogId);
  ok('used up', (await C.lobby.ask({ t: 'invite-read', id: inv.id })).invite === null && (await C.lobby.ask({ t: 'invite-join', id: inv.id })).error === 'gone');
  await enter(A, fogId); await enter(B, fogId);
  await mv(A.g, 'g1h3', 0); await sleep(100);
  ok('fog: the move is not in what the opponent receives', !JSON.stringify(B.g.all).includes('Nh3') && B.g.last.fog.moves[0].san === '???' && B.g.last.pgn === undefined);
  const e2 = B.g.wait(m => m.result); A.g.send({ t: 'resign' }); ok('early resign is an abort', (await e2).text === 'Aborted');

  console.log('History');
  const N = { pass: named.pass, name: named.name }; N.lobby = open('lobby', N.pass); await N.lobby.ready;
  const hid = await startGame(N, B);
  for (const [i, m] of ['f2f3', 'e7e5', 'g2g4', 'd8h4'].entries()) await mv(i % 2 ? B.g : N.g, m, i);
  await sleep(200);
  ok('mate', N.g.last.text === 'Black Wins!' && N.g.last.result.why === 'mate', N.g.last);
  await sleep(300);
  let h = await get('history', N.pass);
  ok('saved online', h.games.length === 1 && h.games[0].id === hid && h.games[0].pgn.includes('Qh4#') && h.games[0].myColor === 'w' && h.games[0].winner === 'b', h);
  ok('guests have none', (await get('history', B.pass)).error === 'login');
  const mine = { id: 'game_123456', date: 1000, pgn: '1. e4', white: 'You', black: 'Hina', result: 'Draw', variant: 'Standard', variants: {}, bot: { name: 'Hina', rating: 1500 } };
  ok('upload', (await post('history', { games: [mine, { id: hid, date: 5, pgn: 'fake' }, { id: 'x' }, null] }, N.pass)).saved.length === 2);
  h = await get('history', N.pass);
  ok("an upload can't replace a real game", h.games.length === 2 && h.games[0].pgn.includes('Qh4#') && h.games[1].bot.name === 'Hina', h);
  await post('history', { games: [mine] }, N.pass); ok('no doubles', (await get('history', N.pass)).games.length === 2);
  await post('history/star', { id: hid, starred: true }, N.pass); ok('star', (await get('history', N.pass)).games[0].starred);
  await post('history/delete', { id: hid }, N.pass); ok('delete', (await get('history', N.pass)).games.length === 1);
  const flood = await guest(); for (let i = 0; i < 60; i++) flood.lobby.send({ t: 'cancel' }); await sleep(300);
  ok('flooding is cut off', flood.lobby.code === 4008, flood.lobby.code);
} catch (err) { fail++; console.log('  STOPPED', err.stack); }
console.log(`\n${pass} passed, ${fail} failed`);
google.close();
process.exit(fail ? 1 : 0);
