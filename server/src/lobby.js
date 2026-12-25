// The one place where everybody on the site is connected: challenges and invite links.
// Who is here is simply who has a connection open. Nothing is written to disk except
// invite links and the number of games started today.
import { DurableObject } from 'cloudflare:workers';
import { cleanClock, cleanVariants } from './match.js';
import { keepNumbers, nameOwner } from './store.js';
import { bestRegion } from './near.js';
import { isGuestName } from './guests.js';
import { accept, close, keepAlive, parse, send } from './sockets.js';

const DAY = 86400000;
const newId = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghijklmnopqrstuvwxyz012345'[b % 32]).join('');
const today = () => new Date().toISOString().slice(0, 10);   // the free plan's day starts at 00:00 UTC

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    keepAlive(ctx);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, host TEXT, data TEXT, created INTEGER) WITHOUT ROWID');
  }

  fetch(request) {
    const uid = request.headers.get('X-Uid'), name = request.headers.get('X-Name');
    const response = accept(this.ctx, ['u:' + uid, 'n:' + name.toLowerCase()], { uid, name, near: JSON.parse(request.headers.get('X-Near') || 'null') });
    return response;
  }

  me(ws) { return ws.deserializeAttachment() || {}; }
  set(ws, change) { ws.serializeAttachment({ ...this.me(ws), ...change }); }
  open(tag) { return this.ctx.getWebSockets(tag).filter(ws => ws.readyState === WebSocket.OPEN); }

  // Which of these players are connected right now
  online(uids) { return uids.filter(uid => this.open('u:' + uid).length); }

  async webSocketMessage(ws, raw) {
    const msg = parse(ws, raw);
    if (!msg) return;
    const act = { challenge: 'challenge', cancel: 'cancel', accept: 'accept', decline: 'decline', 'invite-new': 'inviteNew',
      'invite-read': 'inviteRead', 'invite-join': 'inviteJoin', 'invite-watch': 'inviteWatch', 'invite-cancel': 'inviteCancel' }[msg.t];
    if (!act) return;
    let answer;
    try { answer = await this[act](ws, msg); }
    catch (err) { console.error(msg.t, err); answer = { error: 'server' }; }
    send(ws, { t: 'answer', q: msg.q, ...(answer || {}) });
  }

  webSocketClose(ws) { this.withdraw(ws); }
  webSocketError(ws) { this.withdraw(ws); }

  // --- Challenges ---
  async challenge(ws, msg) {
    const me = this.me(ws), to = String(msg.to || '').trim().toLowerCase();
    if (!/^[a-z0-9_.]{4,20}$/.test(to)) return { error: 'unknown' };
    if (to === me.name.toLowerCase()) return { error: 'self' };
    this.withdraw(ws);
    const targets = this.open('n:' + to);
    if (!targets.length) return { error: isGuestName(to) || await nameOwner(this.env, to) ? 'offline' : 'unknown' };
    const full = this.full();
    if (full) return full;
    const c = { id: newId(16), to, variants: cleanVariants(msg.variants), clock: cleanClock(msg.clock), color: ['w', 'b'].includes(msg.color) ? msg.color : 'random' };
    this.set(ws, { pending: c });
    for (const t of targets) send(t, { t: 'challenged', id: c.id, from: me.name, variants: c.variants, clock: c.clock, color: c.color });
    return { id: c.id };
  }
  cancel(ws) { this.withdraw(ws); this.set(ws, { join: null }); }

  withdraw(ws) {
    const { pending } = this.me(ws);
    if (!pending) return;
    try { this.set(ws, { pending: null }); } catch { /* closed */ }
    this.gone(pending);
  }
  gone(c, except) {
    for (const t of this.open('n:' + c.to)) if (t !== except) send(t, { t: 'challenge-gone', id: c.id });
  }
  // The challenger's connection behind a challenge that was made to me
  findChallenge(ws, id) {
    const mine = this.me(ws).name.toLowerCase();
    return this.ctx.getWebSockets().find(s => { const p = this.me(s).pending; return p && p.id === id && p.to === mine; });
  }

  async accept(ws, msg) {
    const from = this.findChallenge(ws, msg.id);
    if (!from) return { error: 'gone' };
    const c = this.me(from).pending;
    this.set(from, { pending: null });
    this.gone(c, ws);
    return this.start(from, ws, c);
  }
  decline(ws, msg) {
    const from = this.findChallenge(ws, msg.id);
    if (!from) return { error: 'gone' };
    this.gone(this.me(from).pending, ws);
    this.set(from, { pending: null });
    send(from, { t: 'declined', id: msg.id });
  }

  // --- Invite links ---
  row(id) {
    const [r] = this.sql.exec('SELECT * FROM invites WHERE id = ? AND created > ?', String(id), Date.now() - 7 * DAY).toArray();
    return r && { ...JSON.parse(r.data), id: r.id, host: r.host };
  }
  inviteNew(ws, msg) {
    const full = this.full();
    if (full) return full;
    const me = this.me(ws), id = newId(16);
    const data = { from: me.name, variants: cleanVariants(msg.variants), clock: cleanClock(msg.clock), color: ['w', 'b'].includes(msg.color) ? msg.color : 'random' };
    this.sql.exec('DELETE FROM invites WHERE host = ? OR created < ?', me.uid, Date.now() - 7 * DAY);
    this.sql.exec('INSERT INTO invites VALUES (?, ?, ?, ?)', id, me.uid, JSON.stringify(data), Date.now());
    this.set(ws, { invite: id });
    return { id };
  }
  inviteRead(ws, msg) {
    const i = this.row(msg.id);
    return { invite: i ? { from: i.from, variants: i.variants, clock: i.clock, color: i.color, mine: i.host === this.me(ws).uid } : null };
  }
  inviteCancel(ws, msg) {
    this.set(ws, { invite: null });
    this.sql.exec('DELETE FROM invites WHERE id = ? AND host = ?', String(msg.id), this.me(ws).uid);
  }
  async inviteJoin(ws, msg) {
    const i = this.row(msg.id), me = this.me(ws);
    if (!i || i.host === me.uid) return { error: 'gone' };
    const host = this.open('u:' + i.host).find(s => this.me(s).invite === i.id);
    if (!host) { this.set(ws, { join: i.id }); return { waiting: true }; }
    return this.startInvite(host, ws, i);
  }
  // The host's page is (back) on the waiting screen; perhaps a friend is already there
  async inviteWatch(ws, msg) {
    const i = this.row(msg.id);
    if (!i || i.host !== this.me(ws).uid) return { error: 'gone' };
    this.set(ws, { invite: i.id });
    const friend = this.ctx.getWebSockets().find(s => s.readyState === WebSocket.OPEN && this.me(s).join === i.id);
    if (friend) await this.startInvite(ws, friend, i);
  }
  async startInvite(host, friend, i) {
    const res = await this.start(host, friend, i);
    if (res?.error) return res;
    this.sql.exec('DELETE FROM invites WHERE id = ?', i.id);
    this.set(host, { invite: null });
    this.set(friend, { join: null });
    return res;
  }

  // --- Starting games ---
  // Chex stays within its share of the free plan by starting only so many games a day
  full() {
    const max = Number(this.env.MAX_GAMES_PER_DAY) || 2500, day = this.ctx.storage.kv.get('day');
    return day?.date === today() && day.games >= max ? { error: 'full', until: Date.parse(today()) + DAY } : null;
  }

  async start(host, guest, { variants, clock, color }) {
    const full = this.full();
    if (full) { send(host, { t: 'full', until: full.until }); return full; }
    const day = this.ctx.storage.kv.get('day');
    this.ctx.storage.kv.put('day', { date: today(), games: (day?.date === today() ? day.games : 0) + 1 });
    if (color === 'random') color = crypto.getRandomValues(new Uint8Array(1))[0] < 128 ? 'w' : 'b';
    const who = ws => { const { uid, name } = this.me(ws); return { uid, name }; };
    const players = color === 'w' ? { w: who(host), b: who(guest) } : { b: who(host), w: who(guest) };
    if (players.w.uid === players.b.uid) return { error: 'self' };
    const id = newId(20);
    const region = bestRegion(this.me(host).near, this.me(guest).near, this.env.REGION);
    await this.env.GAME.get(this.env.GAME.idFromName(id), { locationHint: region }).create({ id, players, variants, clock });
    const guests = [players.w.uid, players.b.uid].filter(uid => uid.startsWith('g:'));
    this.ctx.waitUntil(keepNumbers(this.env, guests).catch(err => console.warn('keeping names failed:', err.message)));
    // Neither of them is waiting for anything else any more
    for (const ws of [host, guest]) { this.withdraw(ws); send(ws, { t: 'start', id }); }
    return { game: id };
  }
}
