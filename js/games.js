// --- REVIEW A GAME ---------------------------------------------------------------------
// Where the game comes from: a Chess.com or Lichess account, pasted text, or the games played
// here. The review itself is js/review.js.
const TIME_NAMES = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', daily: 'Daily' };
const tagOf = (pgn, name) => new RegExp(`\\[${name}\\s+"([^"]*)"]`).exec(pgn)?.[1] || '';

// One game, whatever site it is from:
// { id, pgn, mine: 'w'|'b', me: { rating, accuracy }, them: { name, rating }, result: 'win'|'loss'|'draw', time, clock, date, opening }
function fromChessCom(g, user) {
  const side = g.white.username.toLowerCase() === user.toLowerCase() ? 'w' : 'b', me = side === 'w' ? g.white : g.black, them = side === 'w' ? g.black : g.white;
  const [base, inc] = String(g.time_control || '').split('+').map(Number);
  return {
    id: g.url, pgn: g.pgn, mine: side, me: { rating: me.rating, accuracy: g.accuracies?.[side === 'w' ? 'white' : 'black'] }, them: { name: them.username, rating: them.rating },
    result: me.result === 'win' ? 'win' : them.result === 'win' ? 'loss' : 'draw', time: g.time_class,
    clock: g.time_class === 'daily' ? 'Daily' : base ? `${base < 60 ? base + ' sec' : +(base / 60).toFixed(1)}${inc ? '+' + inc : base < 60 ? '' : ' min'}` : '',
    date: g.end_time * 1000, opening: decodeURIComponent((g.eco || '').split('/openings/')[1] || '').replace(/-/g, ' ').replace(/\s*\d+\.+.*$/, '')
  };
}
function fromLichess(g, user) {
  const w = g.players.white, b = g.players.black, side = w.user?.name.toLowerCase() === user.toLowerCase() ? 'w' : 'b', me = side === 'w' ? w : b, them = side === 'w' ? b : w;
  const time = { ultraBullet: 'bullet', classical: 'rapid', correspondence: 'daily' }[g.speed] || g.speed;
  return {
    id: g.id, pgn: g.pgn, mine: side, me: { rating: me.rating, accuracy: me.analysis?.accuracy }, them: { name: them.user?.name || (them.aiLevel ? `Stockfish level ${them.aiLevel}` : 'Anonymous'), rating: them.rating },
    result: !g.winner ? 'draw' : (g.winner === 'white') === (side === 'w') ? 'win' : 'loss', time,
    clock: g.clock ? `${+(g.clock.initial / 60).toFixed(2)}${g.clock.increment ? '+' + g.clock.increment : ' min'}` : 'Daily', date: g.lastMoveAt || g.createdAt, opening: g.opening?.name || ''
  };
}
const gameMatches = (g, f) => (!f.result || g.result === f.result) && (!f.time || g.time === f.time) && (!f.side || g.mine === f.side)
  && (!f.text || (g.them.name + ' ' + g.opening).toLowerCase().includes(f.text.toLowerCase()));

// Hands out an account's games, newest first, a month or a page at a time
const SOURCES = {
  chesscom: {
    name: 'Chess.com',
    async open(user) {
      const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`);
      if (res.status === 404) throw new Error('missing');
      if (!res.ok) throw new Error('busy');
      const months = (await res.json()).archives.reverse(), all = [...months];
      return {
        months: all.map(u => u.slice(-7)),
        from(month) { months.length = 0; months.push(...(month ? all.slice(all.findIndex(u => u.endsWith(month))) : all)); },
        more: () => months.length > 0,
        async next() {
          const url = months.shift(), r = await fetch(url);   // one at a time, as Chess.com asks
          if (!r.ok) { months.unshift(url); throw new Error('busy'); }
          return (await r.json()).games.filter(g => ['chess', 'chess960'].includes(g.rules) && g.pgn).reverse().map(g => fromChessCom(g, user));
        }
      };
    }
  },
  lichess: {
    name: 'Lichess',
    async open(user) {
      let until = null, since = null, more = true;
      const load = async () => {
        const q = new URLSearchParams({ max: 100, pgnInJson: true, opening: true, clocks: false, ...(until && { until }), ...(since && { since }) });
        const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${q}`, { headers: { Accept: 'application/x-ndjson' } });
        if (r.status === 404) throw new Error('missing');
        if (!r.ok) throw new Error('busy');
        const list = (await r.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
        more = list.length === 100;
        if (list.length) until = list[list.length - 1].createdAt - 1;
        return list.filter(g => ['standard', 'chess960', 'fromPosition'].includes(g.variant)).map(g => fromLichess(g, user));
      };
      let first = await load();
      const now = new Date(), months = Array.from({ length: 60 }, (_, i) => dayKey(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7).replace('-', '/'));
      return {
        months, more: () => !!first || more,
        from(month) { first = null; more = true; since = null; until = month ? new Date(+month.slice(0, 4), +month.slice(5), 1).getTime() - 1 : null; },
        async next() { const l = first || await load(); first = null; return l; }
      };
    }
  }
};

if (typeof window !== 'undefined') window.games = {
  tab: 'chesscom', filter: {}, list: [], shown: 0, users: {},
  PAGE: 40,

  init() {
    try { this.users = JSON.parse(localStorage.getItem('chex_accounts')) || {}; this.tab = this.users.tab || 'chesscom'; } catch (e) {}
    const page = document.getElementById('stepReview'), $ = s => page.querySelector(s);
    page.querySelectorAll('[data-src]').forEach(b => b.addEventListener('click', () => this.show(b.dataset.src)));
    $('#accountForm').addEventListener('submit', e => { e.preventDefault(); this.load($('#accountName').value.trim()); });
    $('#gameFilters').addEventListener('input', e => {
      const { name, value } = e.target;
      this.filter[name] = value;
      if (name === 'month') this.jump(value); else { clearTimeout(this.typing); this.typing = setTimeout(() => this.redraw(), name === 'text' ? 250 : 0); }
    });
    $('#accountGames').addEventListener('click', e => {
      const row = e.target.closest('[data-game]');
      if (row) this.review(this.list[row.dataset.game]);
      else if (e.target.closest('[data-more]')) this.fill();
    });
    $('#accountGames').addEventListener('scroll', e => { if (e.target.scrollTop + e.target.clientHeight > e.target.scrollHeight - 200) this.fill(); });
    $('#pasteReview').addEventListener('click', () => this.paste());
    $('#openAnalysis').addEventListener('click', () => window.analysisBoard.open());
    $('#openFamous').addEventListener('click', () => window.famous.open('stepReview'));
  },

  page() { this.show(this.tab); },
  show(tab) {
    const other = tab !== this.tab;
    this.tab = tab;
    this.remember();
    const page = document.getElementById('stepReview');
    page.querySelectorAll('[data-src]').forEach(b => { const on = b.dataset.src === tab; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    const account = !!SOURCES[tab];
    document.getElementById('accountPane').hidden = !account;
    document.getElementById('pastePane').hidden = account;
    if (!account) return;
    const input = document.getElementById('accountName');
    input.placeholder = `${SOURCES[tab].name} username`;
    if (other || !this.source) {
      input.value = this.users[tab] || '';
      this.reset();
      if (input.value) this.load(input.value);
    }
  },
  remember() { try { localStorage.setItem('chex_accounts', JSON.stringify({ ...this.users, tab: this.tab })); } catch (e) {} },
  reset() {
    this.run = {}; this.source = null; this.list = []; this.shown = 0; this.busy = false;
    document.getElementById('gameFilters').hidden = true;
    document.getElementById('accountGames').replaceChildren();
  },

  async load(user) {
    if (!user) { document.getElementById('accountName').focus(); return; }
    this.reset();
    const run = this.run, box = document.getElementById('accountGames'), tab = this.tab;
    box.innerHTML = '<div class="empty-state"><div class="wait-spinner"></div></div>';
    try {
      const source = await SOURCES[tab].open(user);
      if (this.run !== run) return;
      this.source = source;
      this.users[tab] = user;
      this.remember();
      const form = document.getElementById('gameFilters');
      form.elements.month.innerHTML = '<option value="">Any month</option>' + source.months.map(m => `<option value="${m}">${new Date(+m.slice(0, 4), m.slice(5) - 1).toLocaleDateString('en', { month: 'short', year: 'numeric' })}</option>`).join('');
      form.reset();
      this.filter = {};
      form.hidden = false;
      this.redraw();
    } catch (e) {
      if (this.run === run) this.failed(e, user);
    }
  },
  failed(e, user) {
    const box = document.getElementById('accountGames'), text = document.createElement('div');
    text.className = 'empty-state';
    text.textContent = e.message === 'missing' ? `No player called ${user} on ${SOURCES[this.tab].name}.` : `${SOURCES[this.tab].name} didn't answer. Try again in a minute.`;
    box.querySelector('.empty-state')?.remove();
    box.append(text);
  },
  jump(month) {
    this.run = {};
    this.busy = false;
    this.source.from(month);
    this.list = [];
    this.redraw();
  },
  redraw() {
    document.getElementById('accountGames').replaceChildren();
    this.shown = 0; this.at = 0;
    this.fill();
  },
  // Adds a page of matching games, fetching older ones as long as it takes
  async fill() {
    if (this.busy || !this.source) return;
    const { run, source } = this, box = document.getElementById('accountGames'), goal = this.shown + this.PAGE;
    this.busy = true;
    box.querySelector('.more-games')?.remove();
    const wait = document.createElement('div');
    wait.className = 'empty-state more-games';
    wait.innerHTML = '<div class="wait-spinner"></div>';
    try {
      while (this.shown < goal) {
        if (this.at < this.list.length) {
          const g = this.list[this.at];
          if (gameMatches(g, this.filter)) { wait.remove(); box.insertAdjacentHTML('beforeend', this.row(g, this.at)); this.shown++; }
          this.at++;
          continue;
        }
        if (!source.more()) break;
        box.append(wait);
        const next = await source.next();
        if (this.run !== run) return;
        this.list.push(...next);
      }
      wait.remove();
      if (!this.shown) box.innerHTML = '<div class="empty-state">No games found.</div>';
    } catch (e) {
      if (this.run !== run) return;
      wait.remove();
      console.warn(e);
      box.insertAdjacentHTML('beforeend', `<button class="btn more-games" data-more>${this.shown ? 'Load more' : 'Try again'}</button>`);
    } finally { if (this.run === run) this.busy = false; }
  },
  row(g, i) {
    const date = new Date(g.date), year = date.getFullYear() !== new Date().getFullYear();
    return `<button class="game-row" data-game="${i}"><i class="res ${g.result}" title="${{ win: 'Won', loss: 'Lost', draw: 'Drawn' }[g.result]}">${{ win: '+', loss: '−', draw: '=' }[g.result]}</i>
      <span class="nav-text"><b><i class="side-dot ${g.mine}"></i>${escapeHtml(g.them.name)}${g.them.rating ? ` <em>${g.them.rating}</em>` : ''}</b><small>${escapeHtml(g.opening || TIME_NAMES[g.time] || '')}</small></span>
      <span class="game-when">${date.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(year && { year: '2-digit' }) })}<small>${g.me.accuracy ? Math.round(g.me.accuracy) + '%' : escapeHtml(g.clock)}</small></span></button>`;
  },

  paste() {
    const box = document.getElementById('reviewPgn'), text = box.value.trim();
    if (!text) { box.focus(); return; }
    if (isValidFen(text)) {
      if (!isValidFen(text, true)) { window.ui.toast("That position can't happen in a real game."); return; }
      window.analysisBoard.open({ fen: text, side: text.split(/\s+/)[1] === 'b' ? 'b' : 'w' });
      return;
    }
    this.review({ pgn: text });
  },

  // Puts a finished game on the board and grades it
  review(g, { from = 'stepReview', grade = true } = {}) {
    const app = window.app, pgn = g.pgn.replace(/\r/g, '');
    app.localReset();
    app.gameState = 'playing';
    app.noVariants();
    if (!importPgn(pgn) || !moveHistory.length) {
      app.localReset();
      window.ui.showStep(from);
      if (!moveHistory.length) window.ui.toast('No moves found in that text.');
      return;
    }
    over = true;
    app.isReviewMode = true;
    app.reviewFrom = from;
    viewIndex = moveHistory.length;
    liveState = null;
    flipped = g.mine === 'b';
    const result = tagOf(pgn, 'Result');
    document.getElementById('resultTitle').textContent = { '1-0': 'White wins', '0-1': 'Black wins', '1/2-1/2': 'Draw' }[result] || 'Game';
    document.getElementById('resultSub').textContent = tagOf(pgn, 'Termination').replace(/^.* (won|drawn)/i, (m, w) => w[0].toUpperCase() + w.slice(1)) || '';
    const name = t => { const n = tagOf(pgn, t); return n && n !== '?' ? n : ''; };
    app.pastNames = { w: name('White'), b: name('Black'), ratings: { w: +tagOf(pgn, 'WhiteElo') || 0, b: +tagOf(pgn, 'BlackElo') || 0 } };
    app.renderAll();
    if (grade && window.review.available()) window.review.start();
  }
};

// --- Famous games ---
if (typeof window !== 'undefined') window.famous = {
  async open(from = 'stepPuzzles') {
    this.from = from;
    const el = document.getElementById('famousPage');
    window.ui.showStep('stepFamous', from);
    let data;
    try { data = await puzzleData.famous(); }
    catch (e) { el.innerHTML = '<div class="empty-state">Famous games need a connection the first time.</div>'; return; }
    const done = new Set(window.progress.p.famous), last = s => s.split(' ').pop();
    const item = (kind, x, i, sub) => ui$.row(`data-${kind}="${i}"`, done.has(x.title) ? 'check' : kind === 'study' ? 'graduation-cap' : 'trophy', escapeHtml(x.title), escapeHtml(sub));
    el.innerHTML = `<div class="nav-list">${data.games.map((g, i) => item('famous', g, i, `${last(g.white)} – ${last(g.black)}, ${g.where}`)).join('')}</div>
      <span class="section-label">Studies</span><div class="nav-list">${data.studies.map((s, i) => item('study', s, i, s.by)).join('')}</div>`;
    el.onclick = e => {
      const b = e.target.closest('[data-famous], [data-study]');
      if (!b) return;
      if (b.dataset.famous) this.play(data.games[b.dataset.famous]); else this.study(data.studies[b.dataset.study]);
    };
  },
  solved(title) { const { p } = window.progress; if (!p.famous.includes(title)) p.famous.push(title); window.progress.didSomething(); },
  study(s) {
    window.puzzles.solve({ id: null, fen: s.fen, moves: s.moves.split(' '), noLead: true, goal: `${escapeHtml(s.by)}. ${{ win: 'Win.', draw: 'Draw.' }[s.goal] || 'Mate in 5.'}` },
      { title: s.title, from: 'stepFamous', count: ok => ok && this.solved(s.title) });
  },
  play(g) {
    window.puzzles.solve({ id: null, fen: g.fen, last: g.last, moves: g.moves.split(' '), noLead: true, goal: `Find ${escapeHtml((g.side === 'w' ? g.white : g.black).split(' ').pop())}'s move.`,
      about: `<div class="about"><b>${escapeHtml(g.white)} – ${escapeHtml(g.black)}</b><small>${escapeHtml(g.where)}</small>${ui$.btn('whole', 'Review the game')}${ui$.btn('guess', 'Play it as ' + escapeHtml((g.side === 'w' ? g.white : g.black).split(' ').pop()))}</div>` }, {
      title: g.title, from: 'stepFamous', count: ok => ok && this.solved(g.title),
      whole() { window.games.review({ pgn: `[White "${g.white}"]\n[Black "${g.black}"]\n[Result "${g.side === 'w' ? '1-0' : '0-1'}"]\n\n${g.pgn}`, mine: g.side }, { from: 'stepFamous' }); },
      guess() { window.task.start(guessTask(g), 'stepFamous'); window.task.now.begin(); }
    });
  }
};

// Guess the move: play the winner's side of a famous game
function guessTask(g) {
  const sans = g.pgn.replace(/\d+\.+\s*/g, '').trim().split(/\s+/), first = Math.min(12, Math.max(0, sans.length - 12));
  return {
    title: g.title, right: 0, tried: 0, results: [], tries: 0, state: 'wait',
    begin() {
      window.task.setBoard(null, g.side);
      for (const s of sans.slice(0, first)) window.analysisBoard.playSan(s);
      this.at = first;
      this.follow();
    },
    leave() { clearTimeout(this.timer); },
    // The other side's move, if it is their turn
    follow() {
      if (this.at >= sans.length) { this.state = 'done'; window.famous.solved(g.title); window.app.renderAll(); return; }
      if (turn === g.side) { this.state = 'solve'; this.tries = 0; window.app.renderAll(); return; }
      this.state = 'wait';
      window.app.renderAll();
      this.timer = setTimeout(() => { window.analysisBoard.playSan(sans[this.at++]); this.follow(); }, 600);
    },
    canMove() { return this.state === 'solve'; },
    move(uci) {
      const clean = s => s.replace(/[+#]/g, ''), san = window.task.san(uci), want = sans[this.at];
      if (clean(san) === clean(want)) {
        if (!this.tries) this.right++;
        this.results.push(!this.tries);
        this.played(uci.slice(2, 4), 'best');
      } else {
        this.tries++;
        this.wrong = san;
        window.task.mark = { sq: uci.slice(2, 4), grade: 'miss' };
        if (this.tries >= 2) this.show();
      }
      return false;
    },
    show() {
      this.results.push(false);
      this.played(null, null);
    },
    played(sq, grade) {
      this.wrong = null;
      window.analysisBoard.playSan(sans[this.at++]);
      if (sq) window.task.mark = { sq, grade };
      this.state = 'wait';
      this.timer = setTimeout(() => this.follow(), 700);
      window.app.renderAll();
    },
    body() {
      const { say, btn, king, sideName } = ui$, dots = `<div class="dots wide">${this.results.map(ok => `<i class="${ok ? 'ok' : 'no'}"></i>`).join('')}</div>`;
      if (this.state === 'done') return `<div class="task-body"><div class="big-score"><b>${this.right}/${this.results.length}</b><span>moves found</span></div>${dots}</div><div class="task-actions">${btn('back', 'Done', 'primary lg block')}</div>`;
      return `<div class="task-body">${this.wrong ? say(gradeIcon('miss'), `Not ${escapeHtml(this.wrong)}`, 'One more try.') : say(king(g.side), `${sideName(g.side)} to move`, `What did ${escapeHtml((g.side === 'w' ? g.white : g.black).split(' ').pop())} play?`)}
        <div class="big-score"><b>${this.right}</b></div>${dots}</div><div class="task-actions">${btn('show', 'Show the move', 'lg block', this.state !== 'solve')}</div>`;
    }
  };
}

if (typeof module !== 'undefined') module.exports = { fromChessCom, fromLichess, gameMatches };
