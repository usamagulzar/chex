// One Durable Object per game: the only place where that game exists.
//
// It sleeps between moves (WebSocket hibernation), so a slow game costs almost nothing.
// The state travels with the two connections; the disk gets a copy every few moves, when
// somebody leaves, and at the end. That keeps a game at about ten disk writes.
import { DurableObject } from 'cloudflare:workers';
import { Match, resultText } from './match.js';
import { saveOnlineGame } from './store.js';
import { accept, close, keepAlive, parse, send } from './sockets.js';

const SAVE_EVERY = 8;                 // moves
const MINUTE = 60000, DAY = 86400000;
const FORGET_AFTER = 7 * DAY;         // an unfinished game nobody has touched

export class Game extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    keepAlive(ctx);
    // Woken up: the newest copy wins, whether it was on a connection or on disk
    let state = ctx.storage.kv.get('state') || null;
    for (const ws of ctx.getWebSockets()) {
      const s = ws.deserializeAttachment()?.state;
      if (s && (!state || s.v > state.v)) state = s;
    }
    this.match = state && new Match(state);
    this.savedAt = this.match?.s.moves.length || 0;
  }

  // For near.js: how far is it to here, and which city is this?
  echo() { return true; }
  async where() {
    const trace = await (await fetch('https://cloudflare.com/cdn-cgi/trace')).text().catch(() => '');
    return /colo=(\w+)/.exec(trace)?.[1] || null;
  }

  // Called by the lobby
  async create(setup) {
    if (this.match) return;
    this.match = Match.create(setup, Date.now());
    this.toDisk();
    await this.ctx.storage.setAlarm(Date.now() + 10 * MINUTE);
  }

  socketOf(color) { return this.ctx.getWebSockets(color).find(ws => ws.readyState === WebSocket.OPEN); }

  async fetch(request) {
    const uid = request.headers.get('X-Uid'), m = this.match;
    const color = m && ['w', 'b'].find(c => m.s.players[c].uid === uid);
    if (!color) {
      const [client, ws] = Object.values(new WebSocketPair());
      ws.accept();
      send(ws, { t: 'none' });
      close(ws, 4004, 'no such game');
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'chex' } });
    }
    // The same player again (a refresh, or a second tab): the newest one plays on
    for (const old of this.ctx.getWebSockets(color)) close(old, 4001, 'opened elsewhere');
    const response = accept(this.ctx, [color], { color });
    m.s.gone[color] = null;
    m.touch();
    m.claimTime(Date.now());
    await this.changed();
    return response;
  }

  async webSocketMessage(ws, raw) {
    const msg = parse(ws, raw), m = this.match;
    const { color } = ws.deserializeAttachment() || {};
    if (!msg || !m || !color) return;
    const now = Date.now(), before = m.s.v;
    let no = null;
    switch (msg.t) {
      case 'move': no = m.play(color, msg.m, msg.n, now, msg.at); break;
      case 'brain': no = m.setBrain(color, msg.p, msg.n); break;
      case 'draft': no = m.lockDraft(color, msg.fen, now); break;
      case 'queen': no = m.hideQueen(color, msg.sq, now); break;
      case 'offer': no = m.offer(color, msg.k, now); break;
      case 'answer': no = m.answer(color, msg.yes === true, now); break;
      case 'resign': no = m.resign(color); break;
      case 'left': no = m.claimLeft(color, now); break;
      case 'time': m.claimTime(now) || (no = 'still time'); break;
      case 'clock': send(ws, { t: 'clock', c: msg.c, s: now }); return;
      case 'sync': no = 'sync'; break;
      default: return;
    }
    if (m.s.v !== before) await this.changed(no && { color, no });
    else this.tell(color, no);
  }

  async webSocketClose(ws) {
    const { color } = ws.deserializeAttachment() || {}, m = this.match;
    if (!m || !color || this.socketOf(color)) return;
    m.s.gone[color] = Date.now();
    m.touch();
    this.toDisk();
    this.tell(color === 'w' ? 'b' : 'w');
    // Nobody left to say that a clock ran out
    if (!m.s.result && m.timed && !this.socketOf('w') && !this.socketOf('b')) await this.ctx.storage.setAlarm(Date.now() + 10 * MINUTE);
  }
  webSocketError(ws) { return this.webSocketClose(ws); }

  // After every change: remember it and tell both players
  async changed(refused) {
    const m = this.match;
    // The players first, the one who waits for the move before the other: messages sent after
    // writing to disk are held back until that is done
    for (const c of [m.turn, m.turn === 'w' ? 'b' : 'w']) this.tell(c, refused?.color === c ? refused.no : null);
    if (m.s.result && !m.s.savedResult) {
      m.s.savedResult = true;
      this.toDisk();
      await this.ctx.storage.setAlarm(Date.now() + DAY);
      this.ctx.waitUntil(this.archive());
    } else if (m.s.moves.length >= this.savedAt + SAVE_EVERY || m.s.moves.length < this.savedAt) {
      this.toDisk();
    }
    for (const c of ['w', 'b']) this.socketOf(c)?.serializeAttachment({ color: c, state: m.s });
  }

  toDisk() {
    this.ctx.storage.kv.put('state', this.match.s);
    this.savedAt = this.match.s.moves.length;
  }

  tell(color, no = null) {
    const ws = this.socketOf(color), m = this.match;
    if (!ws) return;
    const now = Date.now(), opp = color === 'w' ? 'b' : 'w', { s } = m;
    send(ws, {
      t: 'game', no, id: s.id, me: color, names: { w: s.players.w.name, b: s.players.b.name },
      variants: s.variants, clock: s.clock,
      ...m.view(color, now),
      away: s.gone[opp] ? now - s.gone[opp] : null,
      text: s.result ? resultText(s.result, s.players) : null
    });
  }

  // The finished game goes into both players' online history
  async archive() {
    const { s } = this.match;
    if (this.ctx.storage.kv.get('archived')) return;
    const names = { w: s.players.w.name, b: s.players.b.name }, cap = n => n.charAt(0).toUpperCase() + n.slice(1);
    const list = [['diceChessEnabled', 'Dice Chess'], ['fogOfWarEnabled', 'Fog of War'], ['draftEnabled', 'Draft Mode'],
      ['identityTheftEnabled', 'Identity Theft'], ['handAndBrainEnabled', 'Hand and Brain'], ['chess960Enabled', 'Chess960'],
      ['hiddenQueenEnabled', 'Hidden Queen'], ['grasshopperEnabled', 'Grasshopper']];
    try {
      if (s.moves.length >= 4) {   // two each: shorter games aren't kept
        await saveOnlineGame(this.env, {
          id: s.id, date: s.createdAt, white: cap(names.w), black: cap(names.b), pgn: this.match.pgn(),
          result: resultText(s.result, s.players), winner: s.result.winner, why: s.result.why,
          variant: list.filter(([k]) => s.variants[k]).map(([, n]) => n).join(', ') || 'Standard',
          variants: s.variants, clock: s.clock, isMultiplayer: true
        }, s.players);
      }
      this.ctx.storage.kv.put('archived', true);
    } catch (err) {
      console.error('saving the game failed, trying again soon:', err.message);
      await this.ctx.storage.setAlarm(Date.now() + MINUTE);
    }
  }

  async alarm() {
    const m = this.match, { storage } = this.ctx;
    if (!m) return storage.deleteAll();
    if (m.s.result) {
      if (!storage.kv.get('archived')) {
        await this.archive();
        if (storage.kv.get('archived')) await storage.setAlarm(Date.now() + DAY);
        return;
      }
      for (const ws of this.ctx.getWebSockets()) close(ws, 1000, 'over');
      this.match = null;
      return storage.deleteAll();
    }
    const last = Math.max(m.s.gone.w || 0, m.s.gone.b || 0);
    const empty = !this.socketOf('w') && !this.socketOf('b');
    if (m.claimTime(Date.now())) return this.changed();
    if (empty && Date.now() - last > FORGET_AFTER) { m.end('aborted', null); return this.changed(); }
    // A clock is running and nobody is here: look again when it must be out
    const left = m.timed && m.started ? Math.max(MINUTE, m.timeLeft(m.turn, Date.now()) + 1000) : DAY;
    await storage.setAlarm(Date.now() + (empty ? Math.min(left, DAY) : DAY));
  }
}
