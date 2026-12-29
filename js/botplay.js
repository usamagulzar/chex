// --- PLAYING AGAINST THE COMPUTER ----------------------------------------------
// Adds bot games to window.app. The bots themselves live in bots.js.
// app.bot is { ...profile, myColor, clock, chess960, done } during and after such a game.
Object.defineProperties(window.app, Object.getOwnPropertyDescriptors({
  bot: null,
  chosenBotId: 'talha',
  customElo: 1000,

  get botActive() {
    return !!this.bot && !this.bot.done && !multi.active && this.gameState === 'playing' && !over;
  },

  // The side to move in the real game, also while an earlier move is on screen
  get liveTurn() { return liveState ? liveState.turn : turn; },

  // True while the other side (a bot or an online opponent) is to move
  get waitingForOpponent() {
    if (this.gameState !== 'playing' || over || window.variants.isDraftActive || window.variants.isHidingQueen) return false;
    if (multi.active) return this.liveTurn !== multi.myColor;
    return this.botActive && this.liveTurn !== this.bot.myColor;
  },

  get myColor() {
    return multi.active ? multi.myColor : (this.bot ? this.bot.myColor : null);
  },

  clearBot() {
    this.pastNames = null;
    if (this.bot) window.botEngine.cancel();
    clearTimeout(this._botTimer);
    this._botSeq = (this._botSeq || 0) + 1;
    this.bot = null;
  },

  // --- Choosing a bot ---
  setupBots() {
    const grid = document.getElementById('botGrid');
    BOTS.forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bot-tile';
      btn.dataset.bot = b.id;
      btn.setAttribute('role', 'radio');
      btn.innerHTML = `<span class="bot-face">${botPortrait(b.face)}</span><b>${b.name}</b><small>${botRating(b)}</small>`;
      btn.addEventListener('click', () => this.chooseBot(b.id));
      grid.appendChild(btn);
    });
    grid.addEventListener('keydown', e => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const i = BOTS.findIndex(b => b.id === this.chosenBotId);
      const next = BOTS[(i + step + BOTS.length) % BOTS.length].id;
      this.chooseBot(next);
      grid.querySelector(`[data-bot="${next}"]`).focus();
    });

    const slider = document.getElementById('botEloSlider');
    slider.min = BOT_MIN_ELO;
    slider.max = ENGINE_MAX_ELO;
    slider.addEventListener('input', () => { this.customElo = +slider.value; this.chooseBot('custom'); });
    document.querySelectorAll('#botColorSeg .segmented-btn').forEach((btn, i, all) => {
      btn.addEventListener('click', () => all.forEach(b => b.classList.toggle('active', b === btn)));
    });
    document.getElementById('startBotBtn').addEventListener('click', () => this.startBotGameFromSetup());

    try {
      const saved = JSON.parse(localStorage.getItem('chexBot') || '{}');
      if (saved.elo >= BOT_MIN_ELO && saved.elo <= ENGINE_MAX_ELO) this.customElo = saved.elo;
      if (saved.id === 'custom' || BOTS.some(b => b.id === saved.id)) this.chosenBotId = saved.id;
    } catch (e) {}
    this.chooseBot(this.chosenBotId);
  },

  chosenBot() {
    return BOTS.find(b => b.id === this.chosenBotId) || customBot(this.customElo);
  },

  chooseBot(id) {
    this.chosenBotId = id;
    const bot = this.chosenBot();
    document.querySelectorAll('#botGrid .bot-tile').forEach((t, i) => {
      const on = t.dataset.bot === id;
      t.setAttribute('aria-checked', String(on));
      t.tabIndex = on || (id === 'custom' && i === 0) ? 0 : -1;
    });
    document.getElementById('botFace').innerHTML = botPortrait(bot.face);
    document.getElementById('botName').textContent = bot.name;
    document.getElementById('botElo').textContent = botRating(bot);
    document.getElementById('botAbout').textContent = bot.about;
    const slider = document.getElementById('botEloSlider');
    slider.value = bot.elo;
    slider.style.setProperty('--fill', `${(bot.elo - slider.min) / (slider.max - slider.min) * 100}%`);
    try { localStorage.setItem('chexBot', JSON.stringify({ id, elo: this.customElo })); } catch (e) {}
  },

  // --- Starting ---
  startBotGameFromSetup() {
    const want = document.querySelector('#botColorSeg .segmented-btn.active').dataset.color;
    this.startBotGame(this.chosenBot(), {
      myColor: want === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : want,
      clock: this.readClockConfig('Bot'),
      chess960: document.getElementById('chess960ToggleBot').checked
    });
  },

  startBotGame(profile, { myColor, clock, chess960, fen }) {
    multi.active = false;
    this.localReset(chess960 ? generateChess960StartFen() : null);
    if (fen) importFen(fen, true);
    const v = window.variants;
    v.diceChessEnabled = v.fogOfWarEnabled = v.draftEnabled = v.identityTheftEnabled = v.handAndBrainEnabled = false;
    v.hiddenQueenEnabled = v.grasshopperEnabled = false;
    v.chess960Enabled = chess960;
    this.bot = { ...profile, myColor, clock, chess960, done: false };
    window.botEngine.evalCp = null;
    this.activeGameId = 'game-' + Date.now();
    this.gameState = 'playing';
    flipped = myColor === 'b';
    v.init();
    this.startClockAndVariants(clock);
    this.renderAll();
    this.botTurn();
  },

  // --- The bot's move ---
  botMoves() {
    const list = [];
    for (const m of allLegalMoves(turn, board, enPassantSquare, castling, true)) {
      const piece = board[m.from.r][m.from.c].type;
      // Chess960 engines write castling as "king takes own rook"
      const toCol = m.flags.castle && this.bot.chess960 ? m.flags.rookFrom : m.to.c;
      const uci = squareToAlg(m.from.r, m.from.c) + squareToAlg(m.to.r, toCol);
      const promos = piece === 'P' && (m.to.r === 0 || m.to.r === 7) ? ['Q', 'R', 'B', 'N'] : [null];
      for (const promo of promos) {
        const after = applyMv(board, m.from, m.to, m.flags, promo);
        list.push({
          uci: uci + (promo ? promo.toLowerCase() : ''), move: m, promo, piece,
          capture: !!board[m.to.r][m.to.c] && !m.flags.castle || !!m.flags.enp,
          check: inCheck(turn === 'w' ? 'b' : 'w', after),
          castle: !!m.flags.castle
        });
      }
    }
    return list;
  },

  playedUci() {
    return [...boardHistory.slice(1).map(s => s.lastMove), lastMove].filter(Boolean)
      .map(m => squareToAlg(m.from.r, m.from.c) + squareToAlg(m.to.r, m.to.c));
  },

  async botTurn() {
    if (!this.botActive || this.liveTurn === this.bot.myColor) return;
    if (liveState) jumpTo(moveHistory.length);   // the game goes on from the latest move
    const seq = this._botSeq = (this._botSeq || 0) + 1;
    const bot = this.bot, legalList = this.botMoves();
    const fen = `${boardToFen(board, turn, castling, enPassantSquare)} ${halfMoveClock} ${fullMoveNumber}`;
    const left = !window.timer.enabled ? Infinity : (turn === 'w' ? window.timer.whiteTime : window.timer.blackTime);

    // A human pace, but never at the cost of losing on time
    const pause = Math.min(500 + Math.random() * 900, left / 40);
    const standardStart = !bot.chess960 && boardToFen((boardHistory[0] || { board }).board, 'w', { wK: true, wQ: true, bK: true, bQ: true }, null) === INIT_FEN.split(' ').slice(0, 4).join(' ');
    const t0 = performance.now();
    let uci = standardStart ? bookMove(bot.lines, this.playedUci()) : null;
    if (!legalList.some(m => m.uci === uci)) {
      uci = await window.botEngine.think({
        fen, bot, chess960: bot.chess960,
        legal: legalList.map(({ move, promo, ...facts }) => facts),
        movetime: Math.max(30, Math.min(bot.max ? 1000 : 400, left / 40))
      });
    }
    if (seq !== this._botSeq) return;
    this._botTimer = setTimeout(() => {
      if (seq !== this._botSeq || !this.botActive) return;
      if (liveState) jumpTo(moveHistory.length);
      // If the engine failed twice, any legal move keeps the game alive
      const pick = legalList.find(m => m.uci === uci) || legalList[Math.floor(Math.random() * legalList.length)];
      if (!pick) return;
      const { from, to, flags } = pick.move;
      this.execMove(from.r, from.c, to.r, to.c, flags, pick.promo);
      this.runPremove();
    }, Math.max(0, pause - (performance.now() - t0)));
  },

  // --- Undo, draw, rematch, names ---
  undoVsBot() {
    if (!this.botActive) return;
    if (liveState) jumpTo(moveHistory.length);
    window.botEngine.cancel();
    clearTimeout(this._botTimer);
    this._botSeq++;
    this.clearPremove();
    const plies = turn === this.bot.myColor ? 2 : 1;
    for (let i = 0; i < plies; i++) this.localUndo();
    this.botTurn();
  },

  // Bots agree to a draw when they are worse, or when a long game is level
  botAcceptsDraw() {
    const cp = window.botEngine.evalCp;
    return cp !== null && (cp <= -150 || (Math.abs(cp) <= 30 && moveHistory.length >= 60));
  },

  rematchBot() {
    const { myColor, clock, chess960, done, ...profile } = this.bot;
    this.startBotGame(profile, { myColor: myColor === 'w' ? 'b' : 'w', clock, chess960 });
  },

  // "White Wins!" reads better as "You win!" when only one side is you
  resultTitleFor(title) {
    const m = this.bot && title.match(/^(White|Black) Wins!$/i);
    if (!m) return title;
    return m[1][0].toLowerCase() === this.bot.myColor ? 'You win!' : `${this.bot.name} wins!`;
  },

  syncAvatars() {
    for (const c of ['w', 'b']) {
      const el = document.querySelector(`.p-avatar.${c}`);
      const face = this.bot && !multi.active && this.bot.myColor !== c ? this.bot.id : '';
      if (el.dataset.face === face) continue;
      el.dataset.face = face;
      el.classList.toggle('has-face', !!face);
      el.innerHTML = face ? botPortrait(this.bot.face) : SVG[c + 'K'];
    }
  }
}));
