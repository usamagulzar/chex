// --- ONLINE PLAY: THE CONNECTION TO THE SERVER ------------------------------------
// Two live connections: the lobby (always, for challenges and invite links) and the
// game being played. The server owns the game: it checks every move and keeps the
// clocks. What the board does with its answers is in online.js.

// A WebSocket that comes back by itself
class Line {
  constructor(path, { onMessage, onOpen, onDown }) {
    Object.assign(this, { path, onMessage, onOpen, onDown, tries: 0, up: false, ended: false });
    this.open();
  }

  async open() {
    clearTimeout(this.timer);
    this.timer = null;
    let pass;
    try { pass = await (this.refused >= 2 ? window.auth.passRefused() : window.auth.ready()); } catch (e) { /* offline */ }
    if (this.ended || this.up) return;
    if (!pass) return this.retry();
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/${this.path}`, ['chex', pass]);
    let opened = false;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      opened = this.up = true;
      this.tries = this.refused = 0;
      this.heard = Date.now();
      this.ping = setInterval(() => this.beat(), 25000);
      this.onOpen();
    };
    ws.onmessage = e => {
      this.heard = Date.now();
      if (e.data !== 'pong') this.onMessage(JSON.parse(e.data));
    };
    ws.onclose = e => {
      if (ws !== this.ws) return;
      if (!opened) this.refused = (this.refused || 0) + 1;
      this.down();
      if (e.code === 4001 || e.code === 4004) this.end();   // played in another tab / no such game
      else this.retry();
      if (opened) this.onDown(e.code);
    };
  }

  down() {
    this.up = false;
    clearInterval(this.ping);
  }

  // A dead connection can look alive for minutes; no answer to a ping gives it away
  beat() {
    if (!this.up) return;
    if (Date.now() - this.heard > 40000) { this.again(); return; }
    this.ws.send('ping');
  }

  again() {
    const { ws } = this, was = this.up;
    this.ws = null;
    this.down();
    if (ws) ws.close();
    if (was) this.onDown(0);
    if (!this.ended) this.open();
  }

  retry() {
    if (this.ended || this.timer) return;
    this.timer = setTimeout(() => this.open(), Math.min(30000, 500 * 2 ** this.tries++) * (0.75 + Math.random() / 2));
  }

  // The page is looked at again, or the network is back: don't wait
  wake() {
    if (this.ended) return;
    if (this.up) {
      this.ws.send('ping');
      const { ws, heard } = this;
      setTimeout(() => { if (ws === this.ws && this.up && this.heard === heard) this.again(); }, 5000);
    } else if (this.timer) { this.tries = 0; this.open(); }
  }

  send(msg) {
    if (!this.up) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  end() {
    this.ended = true;
    clearTimeout(this.timer);
    this.down();
    if (this.ws) this.ws.close();
  }
}

const NO_CONNECTION = "Couldn't connect to the game server. Check your connection and try again.";
const PROBLEMS = {
  server: NO_CONNECTION,
  self: "You can't send a challenge to yourself.",
  gone: 'That challenge is no longer available.'
};
function explain(res, name) {
  if (res.error === 'unknown') return `No player called "${name}". Check the spelling.`;
  if (res.error === 'offline') return `${name} isn't online right now. Send them an invite link instead.`;
  if (res.error === 'full') {
    const time = new Date(res.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `Chex has reached today's limit of online games. New games start again at ${time}.`;
  }
  return PROBLEMS[res.error] || NO_CONNECTION;
}

window.multi = {
  active: false,
  myColor: 'w',
  peerId: '',        // my name
  opponentId: '',
  gameId: null,
  lastMatchVariants: null,
  lastClockConfig: null,
  disconnectTimeRemaining: null,
  pendingMove: null, // my move the server hasn't confirmed: { n, m, ready }

  // --- Lobby ---
  lobby: null,
  asked: new Map(),
  challenge: null,   // my unanswered challenge: { id, name, noAnswer }
  invite: null,      // { id, url, summary } while I wait for a friend

  connect() {
    if (this.lobby) return;
    this.lobby = new Line('lobby', {
      onMessage: m => this.onLobby(m),
      onOpen: () => {
        if (this.invite) this.ask({ t: 'invite-watch', id: this.invite.id });
        if (this.joining) this.joinInvite(this.joining);
      },
      onDown: () => {
        for (const done of [...this.asked.values()]) done({ error: 'server' });
        // The server takes a challenge back when its sender drops out
        if (this.challenge) this.challengeOver('The connection was lost, so your challenge was taken back. Please send it again.');
        window.app.closeChallengePopup();
      }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
    window.addEventListener('online', () => this.wake());
  },

  // After signing in or out: be known by the new name
  reconnect() { this.lobby ? (this.lobby.refused = 0, this.lobby.again()) : this.connect(); },

  wake() {
    this.lobby.wake();
    if (this.line) this.line.wake();
  },

  // Sends a question to the lobby and waits for the answer. Never rejects.
  async ask(msg) {
    for (let i = 0; i < 40 && !(this.lobby && this.lobby.up); i++) await new Promise(r => setTimeout(r, 200));
    const q = this._q = (this._q || 0) + 1;
    return new Promise(resolve => {
      const done = res => { clearTimeout(timer); this.asked.delete(q); resolve(res); };
      const timer = setTimeout(() => done({ error: 'server' }), 10000);
      this.asked.set(q, done);
      if (!this.lobby || !this.lobby.send({ ...msg, q })) done({ error: 'server' });
    });
  },

  onLobby(m) {
    switch (m.t) {
      case 'answer': { const done = this.asked.get(m.q); if (done) done(m); break; }
      case 'challenged':
        // Don't interrupt a game in progress with a popup
        if (this.active && window.app.gameState === 'playing' && !over) return;
        window.app.onReceiveChallenge({ challengeId: m.id, sender: m.from, variants: m.variants, colorReq: m.color, clockConfig: m.clock });
        break;
      case 'challenge-gone': {
        const shown = window.app.pendingChallenge;
        if (shown && shown.challengeId === m.id && !window.app.accepting) window.app.closeChallengePopup();
        break;
      }
      case 'declined': if (this.challenge && this.challenge.id === m.id) this.challengeOver(); break;
      case 'full': this.challengeOver(explain({ error: 'full', until: m.until })); break;
      case 'start': this.joining = false; this.joinGame(m.id); break;
    }
  },

  // Returns nothing when the challenge is out, or a message saying why it isn't
  async sendChallenge(name, variants, color, clock, { waitMs = 30000, noAnswer = 'No answer to your challenge.' } = {}) {
    name = String(name || '').trim();
    if (!name) return 'Please enter a username to challenge.';
    const mine = this.challenge = { id: null, noAnswer };
    const res = await this.ask({ t: 'challenge', to: name, variants, clock, color });
    if (this.challenge !== mine) { if (!this.challenge) this.lobby.send({ t: 'cancel' }); return; }
    if (res.error) { this.challenge = null; return explain(res, name); }
    mine.id = res.id;
    clearTimeout(this.challengeTimer);
    this.challengeTimer = setTimeout(() => {
      if (this.challenge !== mine) return;
      this.lobby.send({ t: 'cancel' });
      this.challengeOver(noAnswer);
    }, waitMs);
  },

  challengeOver(message) {
    this.challenge = null;
    clearTimeout(this.challengeTimer);
    window.app.onChallengeDeclined(message);
  },

  cancelChallenge() {
    if ((this.challenge && this.challenge.id) || this.joining) this.lobby.send({ t: 'cancel' });
    this.joining = false;
    this.challenge = null;
    clearTimeout(this.challengeTimer);
  },

  // true, 'gone', or a message
  async acceptChallenge(id) {
    const res = await this.ask({ t: 'accept', id });
    if (res.error === 'gone') return 'gone';
    return res.error ? explain(res) : true;
  },
  async declineChallenge(id) { return !(await this.ask({ t: 'decline', id })).error; },

  // --- Invite links ---
  async createInvite(variants, color, clock, summary) {
    this.cancelInvite();
    const res = await this.ask({ t: 'invite-new', variants, clock, color });
    if (res.error) throw new Error(explain(res));
    this.setInvite({ id: res.id, url: `${location.origin}${location.pathname}?invite=${res.id}`, summary });
    return this.invite;
  },
  setInvite(invite) {
    this.invite = invite;
    sessionStorage.setItem('chex_invite', JSON.stringify(invite));   // survives a refresh
  },
  watchInvite(invite) {
    this.setInvite(invite);
    this.ask({ t: 'invite-watch', id: invite.id });
  },
  cancelInvite() {
    const { invite } = this;
    this.invite = null;
    sessionStorage.removeItem('chex_invite');
    if (invite && this.lobby) this.lobby.send({ t: 'invite-cancel', id: invite.id });
  },
  // The invite behind a link, or null if it is used up or taken back
  async readInvite(id) {
    const res = await this.ask({ t: 'invite-read', id });
    if (res.error) throw new Error(explain(res));
    return res.invite;
  },
  // { game }, { waiting } or { error }
  async joinInvite(id) {
    this.joining = id;
    const res = await this.ask({ t: 'invite-join', id });
    if (!res.waiting) this.joining = false;
    return res;
  },

  // --- The server's clock ---
  // Each answer to a "clock" question gives the difference between the two clocks, wrong by
  // at most half its way there and back. The quickest answer is the most exact one.
  offset: null,       // server time = performance.now() + offset
  quickest: Infinity,
  askedAt: -Infinity,

  serverNow() { return this.offset === null ? Date.now() : performance.now() + this.offset; },

  askClock(times = 1) {
    this.askedAt = performance.now();
    if (this.line) this.line.send({ t: 'clock', c: this.askedAt });
    clearTimeout(this.clockTimer);
    if (times > 1) this.clockTimer = setTimeout(() => this.askClock(times - 1), 250);
  },
  onClock(m) {
    const now = performance.now(), trip = now - m.c;
    this.quickest += 1;      // an old answer slowly counts for less: clocks drift
    if (trip > this.quickest) return;
    this.quickest = trip;
    this.offset = m.s + trip / 2 - now;
    if (window.timer.active) window.timer.tick();
  },
  // A message can't come from the future: then this device's clock stood still (asleep)
  checkClock(at) {
    if (this.offset !== null && at <= this.serverNow() + 1 && this.serverNow() - at < 5000) return;
    this.offset = at - performance.now();
    this.quickest = Infinity;
    this.askClock(3);
  },
  // A piece is picked up: wakes the game on the server, so it is ready when the move comes
  warm() { if (performance.now() - this.askedAt > 5000) this.askClock(); },

  // --- The game ---
  line: null,

  // Resolves with the server's first word about the game, or null if it doesn't exist
  joinGame(id) {
    this.cancelChallenge();
    this.leaveLine();
    this.gameId = id;
    this.pendingMove = null;
    this.waitingToSend = [];
    return new Promise(resolve => {
      const line = this.line = new Line('game/' + id, {
        onOpen: () => {
          this.offline = false;
          this.waitingToSend.splice(0).forEach(m => line.send(m));
          this.quickest = Infinity;
          this.askClock(5);
          line.fresh = true;
        },
        onMessage: m => {
          if (line !== this.line) return;
          if (m.t === 'clock') { this.onClock(m); return; }
          if (m.t === 'game') {
            this.checkClock(m.at);
            this.watchAway(m);
            const resend = line.fresh && this.pendingMove;
            line.fresh = false;
            window.app.onServerGame(m);
            if (resend && resend === this.pendingMove) this.flushMove();
          }
          resolve(m.t === 'game' ? m : null);
        },
        onDown: code => {
          if (line !== this.line) return;
          this.offline = true;
          if (code === 4001 && !over) window.app.onPlayedElsewhere();
          window.app.renderStatus();
        }
      });
    });
  },

  send(msg) {
    if (!this.line || this.line.ended) return;
    if (!this.line.send(msg)) this.waitingToSend.push(msg);
  },

  // Called when my move is on my own board. It goes out at once, unless the player
  // still has to choose which powers the piece keeps.
  sendMove(m, ready = true) {
    this.pendingMove = { n: moveHistory.length - 1, m, ready };
    if (ready) this.flushMove();
  },
  flushMove() {
    const p = this.pendingMove;
    if (!p || !p.ready || !this.line) return;
    p.at = p.at || Math.round(this.serverNow());
    this.line.send({ t: 'move', n: p.n, m: p.m, at: p.at });   // offline: sent again on reconnect
  },

  // Counts down while the opponent is away; the server decides if they are really gone
  watchAway(m) {
    clearInterval(this.awayTimer);
    this.disconnectTimeRemaining = null;
    if (m.away === null || m.result) return;
    const until = Date.now() + 90000 - m.away;
    const tick = () => {
      this.disconnectTimeRemaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      if (Date.now() > until + 300) this.send({ t: 'left' });
      window.app.renderStatus();
    };
    this.awayTimer = setInterval(tick, 1000);
    tick();
  },

  leaveLine() {
    clearInterval(this.awayTimer);
    clearTimeout(this.clockTimer);
    this.disconnectTimeRemaining = null;
    this.offline = false;
    this.pendingMove = null;
    if (this.line) this.line.end();
    this.line = null;
  },

  // Leaving the game for the menu
  cleanupGame() {
    this.cancelChallenge();
    this.leaveLine();
    this.active = false;
    this.gameId = null;
  }
};
