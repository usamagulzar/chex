// --- GAME REVIEW -------------------------------------------------------------------
// Runs Stockfish over a finished game, in this browser, and shows what js/grade.js makes
// of it: accuracy, a graph, a grade for every move, and a chance to do better.

// The engine, several times over: one position each
class EnginePool {
  constructor(size, chess960) {
    this.queue = []; this.closed = false;
    this.options = ['setoption name MultiPV value 2', ...(chess960 ? ['setoption name UCI_Chess960 value true'] : [])];
    this.engines = Array.from({ length: size }, () => ({}));
    this.engines.forEach(e => this.boot(e));
  }

  boot(e) {
    clearTimeout(e.timer);
    e.worker?.terminate();
    e.ready = false; e.job = null;
    if (this.closed) return;
    e.worker = new Worker('js/stockfish-19-lite-single.js');
    e.worker.onmessage = ev => this.heard(e, String(ev.data));
    // A position it can't handle: give that one up, not the review
    e.worker.onerror = ev => { ev.preventDefault?.(); this.giveUp(e); };
    for (const line of ['uci', ...this.options, 'isready']) e.worker.postMessage(line);
    e.timer = setTimeout(() => this.giveUp(e), 40000);
  }

  giveUp(e) {
    const job = e.job;
    e.failures = (e.failures || 0) + 1;
    if (e.failures > 3) { clearTimeout(e.timer); e.worker.terminate(); e.dead = true; e.job = null; }
    else this.boot(e);
    job?.resolve(null);
    if (this.engines.every(x => x.dead)) this.queue.splice(0).forEach(j => j.resolve(null));
  }

  // -> [{ uci, score }], best first, scores from White's side; null if there is no answer
  search(position, nodes, whiteToMove, only) {
    if (this.closed || this.engines.every(x => x.dead)) return Promise.resolve(null);
    return new Promise(resolve => {
      this.queue.push({ position, nodes, whiteToMove, only, resolve, depths: {} });
      this.engines.forEach(e => this.next(e));
    });
  }

  next(e) {
    if (!e.ready || e.job || !this.queue.length) return;
    const job = e.job = this.queue.shift();
    e.worker.postMessage(job.position);
    e.worker.postMessage(`go nodes ${job.nodes}${job.only ? ' searchmoves ' + job.only.join(' ') : ''}`);
    e.timer = setTimeout(() => this.giveUp(e), 30000);
  }

  heard(e, line) {
    if (line === 'readyok') { clearTimeout(e.timer); e.ready = true; this.next(e); return; }
    const job = e.job;
    if (!job) return;
    if (line.startsWith('info depth') && !line.includes('bound')) {
      const m = /^info depth (\d+).* multipv (\d+) score (cp|mate) (-?\d+).* pv (\S+)/.exec(line);
      if (!m) return;
      const value = +m[4] * (job.whiteToMove ? 1 : -1);
      (job.depths[m[1]] ||= [])[m[2] - 1] = { uci: m[5], score: { [m[3]]: value } };
    } else if (line.startsWith('bestmove')) {
      clearTimeout(e.timer);
      e.job = null;
      // The deepest search that finished all its lines
      const done = Object.keys(job.depths).map(Number).sort((a, b) => b - a).map(d => job.depths[d]);
      const most = Math.max(0, ...done.map(l => l.length));
      const lines = done.find(l => l.length === most && l[0] && l.every(Boolean));
      // Cut off halfway through a depth, it can name one move twice
      job.resolve(lines?.filter((l, i) => !i || l.uci !== lines[0].uci) || null);
      this.next(e);
    }
  }

  close() {
    this.closed = true;
    this.engines.forEach(e => { clearTimeout(e.timer); e.worker?.terminate(); });
  }
}

const gradeIcon = (name, cls = '') => {
  const g = GRADES[name];
  const shapes = {
    star: '<path d="m12 5.6 1.95 4.1 4.5.6-3.3 3.1.85 4.45L12 15.7l-4 2.15.85-4.45-3.3-3.1 4.5-.6z" fill="#fff"/>',
    check: '<path d="m7.2 12.5 3.3 3.3 6.4-7" class="gi-line"/>',
    dot: '<circle cx="12" cy="12" r="3.4" fill="#fff"/>',
    book: '<path d="M12 8.2c-1.6-1.2-3.4-1.5-5.6-1.4v9c2.2-.1 4 .2 5.6 1.4 1.6-1.2 3.4-1.5 5.6-1.4v-9c-2.2-.1-4 .2-5.6 1.4zm0 0v9" class="gi-line thin"/>',
    arrow: '<path d="M6.8 12h10m-4-4 4 4-4 4" class="gi-line"/>',
    x: '<path d="m8 8 8 8m0-8-8 8" class="gi-line"/>'
  };
  const n = g.mark.length;
  // Drawn, not typed: phones have their own idea of font sizes in pictures
  const signs = {
    '!': x => `<path d="M${x} 5.9v7.4M${x} 17.6v.1" class="gi-line"/>`,
    '?': x => `<path d="M${x - 2.6} 8.7a2.65 2.65 0 1 1 4.2 2.3c-1 .7-1.6 1.2-1.6 2.4M${x} 17.6v.1" class="gi-line${n > 1 ? ' mid' : ''}"/>`
  };
  const inside = shapes[g.mark] || [...g.mark].map((ch, i) => signs[ch](n === 1 ? 12 : g.mark === '!!' ? 9.6 + i * 4.8 : g.mark === '??' ? 8 + i * 8 : 9 + i * 7)).join('');
  return `<svg class="gi ${cls}" viewBox="0 0 24 24" role="img" aria-label="${g.name}"><circle cx="12" cy="12" r="12" fill="${g.color}"/>${inside}</svg>`;
};

window.review = {
  open: false,
  view: 'summary',       // or 'moves'
  game: null,            // what is being reviewed: { sans, moves, positions, ... }
  grades: null,
  trying: null,          // Retry: { ply, tried, solved }

  $: id => document.getElementById(id),

  // Stockfish has to know the pieces
  supported() {
    const v = window.variants;
    return !v.identityTheftEnabled && !v.hiddenQueenEnabled && !v.grasshopperEnabled
      && moveHistory.length >= 2 && !boardHistory.concat(this.lastState()).some(s => s.board.flat().some(p => p?.type === 'G'));
  },
  available() { return over && !this.open && window.app.currentBranchId !== undefined && this.onMainLine() && this.supported(); },
  onMainLine: () => !window.app.branches || window.app.currentBranchId === 'main',
  lastState: () => (viewIndex === moveHistory.length || !liveState ? cloneState() : liveState),

  // --- Reading the game ---
  readGame() {
    const v = window.variants, states = [...boardHistory, this.lastState()];
    const dice = v.diceChessEnabled, strict = !dice && !v.fogOfWarEnabled, c960 = v.chess960Enabled;
    const sq = p => squareToAlg(p.r, p.c);
    const uciOf = (from, to, m, promo) => sq(from) + (m?.castle && c960 ? sq({ r: from.r, c: m.rookFrom }) : sq(to)) + (promo ? promo.toLowerCase() : '');
    const seen = {};
    const positions = states.map((s, i) => {
      const { board: b, turn: t } = s, foe = otherSide(t);
      const fen = boardToFen(b, t, s.castling, s.enPassantSquare);
      seen[fen] = (seen[fen] || 0) + 1;
      const p = { board: b, turn: t, fen, state: s };
      const kings = ['w', 'b'].filter(c => b.flat().some(x => x?.type === 'K' && x.color === c));
      if (kings.length < 2) { p.end = kings.length ? { won: kings[0] } : { draw: true }; return p; }
      const legal = allLegalMoves(t, b, s.enPassantSquare, s.castling, true);
      p.check = inCheck(t, b);
      // In Fog of War and Dice Chess you may leave your king to be taken
      const take = legal.find(m => b[m.to.r][m.to.c]?.type === 'K');
      if (take) p.lines = [{ uci: uciOf(take.from, take.to, take.flags), score: { won: t } }];
      else if (inCheck(foe, b)) p.end = { won: t };   // the dice don't allow it
      else if (!legal.length) p.end = p.check ? { won: foe } : { draw: true };
      else if (i === states.length - 1 && (seen[fen] >= 3 || s.halfMoveClock >= 100 || (!v.fogOfWarEnabled && isInsufficientMaterial(b)))) p.end = { draw: true };
      const rolled = dice && moveHistory[i]?.dice?.length ? legal.filter(m => moveHistory[i].dice.includes(b[m.from.r][m.from.c].type)) : legal;
      p.legalMoves = rolled;
      p.legal = rolled.length;
      if (dice && i < moveHistory.length) {
        p.only = rolled.flatMap(m => (promoAt(b[m.from.r][m.from.c].type, m.to.r) ? ['Q', 'R', 'B', 'N'] : [null]).map(x => uciOf(m.from, m.to, m.flags, x)));
      }
      return p;
    });
    const named = window.openings.names, fromStart = positions[0].fen.split(' ')[0] === INIT_FEN.split(' ')[0] && !c960;
    let lastBook = -1;
    if (named && fromStart) positions.slice(0, 40).forEach((p, i) => { if (i && named[positionKey(boardToFen(p.board, p.turn, p.state.castling, null))]) lastBook = i - 1; });
    const moves = moveHistory.map((h, i) => {
      const p = positions[i], { from, to } = states[i + 1].lastMove, piece = p.board[from.r][from.c];
      const castle = h.san.startsWith('O-O-O') ? 'Q' : h.san.startsWith('O-O') ? 'K' : undefined;
      const m = (p.legalMoves || []).find(x => x.from.r === from.r && x.from.c === from.c && x.to.r === to.r && x.to.c === to.c && x.flags.castle === castle);
      const promo = piece.type === 'P' && promoAt('P', to.r) ? states[i + 1].board[to.r][to.c].type : null;
      const took = m?.flags.enp ? 'P' : castle ? null : p.board[to.r][to.c]?.type || null;
      return { from, to, took, promo, castle, san: h.san, uci: uciOf(from, to, m?.flags, promo), book: i <= lastBook };
    });
    // Pawns on the first or last rank can't be searched
    const odd = positions.some(p => [0, 7].some(r => p.board[r].some(x => x?.type === 'P')));
    const start = `position fen ${positions[0].fen} 0 1`;
    positions.forEach((p, i) => {
      // With the moves before it, the engine sees repetitions coming
      p.command = strict ? start + (i ? ' moves ' + moves.slice(0, i).map(m => m.uci).join(' ') : '') : `position fen ${p.fen} 0 1`;
    });
    return { sans: moveHistory.map(h => h.san), positions, moves, dice, c960, odd, uciOf, key: this.keyFor(positions[0].fen, moves) };
  },

  // --- Reviews are kept, so the second time is instant. The 19: scores by Stockfish 19 ---
  keyFor: (fen, moves) => positionKey(`${fen.replace(/ /g, '_')}:${moves.map(m => m.uci).join('')} x`),
  saved() { try { return JSON.parse(localStorage.getItem('chex_reviews19')) || []; } catch (e) { return []; } },
  load(key) { return this.saved().find(r => r.k === key)?.p; },
  save() {
    const p = this.game.positions.map(x => ({ l: x.lines, s: x.playedScore }));
    const all = [{ k: this.game.key, p }, ...this.saved().filter(r => r.k !== this.game.key)].slice(0, 20);
    try { localStorage.setItem('chex_reviews19', JSON.stringify(all)); } catch (e) { /* full: it is only a shortcut */ }
  },

  // --- Running it ---
  async start() {
    if (!this.available()) return;
    window.app.hideResultBanner();
    this.close();
    this.open = true; this.view = 'summary'; this.progress = 0; this.refining = false;
    const run = this.run = {};
    window.app.renderAll();
    await window.openings.load();
    if (this.run !== run) return;
    const game = this.game = this.readGame();
    if (game.odd) { this.close(); alert("Stockfish can't review this position."); window.app.renderAll(); return; }

    const known = this.load(game.key);
    if (known && known.length === game.positions.length) {
      game.positions.forEach((p, i) => { p.lines = known[i].l; p.playedScore = known[i].s; });
      this.judge();
      return;
    }
    const phone = matchMedia('(pointer: coarse)').matches, cores = navigator.hardwareConcurrency || 2;
    const size = Math.max(1, Math.min(phone ? 2 : 4, cores - 1, (navigator.deviceMemory || 8) <= 2 ? 1 : 4));
    const pool = this.pool = new EnginePool(size, game.c960);
    const todo = game.positions.map((p, i) => i).filter(i => !game.positions[i].end && !game.positions[i].lines && !(game.dice && !game.moves[i]));
    let done = 0;
    await Promise.all(todo.map(i => this.searchAt(pool, i, phone ? 60000 : 100000).then(() => {
      if (this.run !== run) return;
      this.progress = ++done / todo.length;
      this.drawProgress();
    })));
    if (this.run !== run) return;
    if (!todo.some(i => game.positions[i].lines)) {
      this.close(); window.app.renderAll();
      alert("The engine couldn't start. Reload the page and try again.");
      return;
    }
    // The grades are there. Look longer at the moves that are close, or special.
    const unsure = new Set();
    this.judge();
    this.grades.forEach((g, i) => { if (g?.unsure) { unsure.add(i); unsure.add(i + 1); } });
    const again = todo.filter(i => unsure.has(i));
    if (again.length) {
      this.refining = true; this.render();
      await Promise.all(again.map(i => this.searchAt(pool, i, phone ? 200000 : 400000)));
      if (this.run !== run) return;
      this.refining = false;
    }
    pool.close();
    this.pool = null;
    this.judge();
    if (!todo.some(i => !game.positions[i].lines)) this.save();
  },

  async searchAt(pool, i, nodes) {
    const p = this.game.positions[i], mv = this.game.moves[i], white = p.turn === 'w';
    const lines = await pool.search(p.command, nodes, white, p.only);
    if (lines) p.lines = lines;
    if (!this.game?.dice || !mv || !lines) return;
    // The dice decide what comes next, so a move is judged from its own position
    const played = lines.find(l => l.uci === mv.uci) || (await pool.search(p.command, nodes, white, [mv.uci]))?.[0];
    if (played) p.playedScore = played.score;
  },

  judge() {
    const { positions, moves, dice } = this.game;
    if (!dice) backUpScores(positions, moves);
    this.grades = gradeMoves(positions, moves, window.app.pastNames?.ratings);
    let last = 0.5;
    this.scores = positions.map((p, i) => (p.end || (dice && i ? positions[i - 1].playedScore : p.lines?.[0]?.score) || null));
    this.chances = this.scores.map(s => (last = s ? winChance(s) : last));
    this.accuracy = gameAccuracy(this.grades, positions[0].turn);
    window.app.renderAll();
  },

  close() {
    this.run = null;
    this.pool?.close();
    this.pool = null;
    this.open = false; this.game = null; this.grades = null; this.trying = null; this.refining = false;
  },
  quit() {
    if (window.app.reviewFrom) { window.app.goToMenu(); return; }   // back to the list of games
    this.leaveTry(); this.close(); window.app.renderAll();
  },

  // --- What is on the board now? ---
  // The move that led here, if it belongs to the reviewed game: 0 is the start, -1 a side line
  ply() {
    if (!this.game) return -1;
    for (let i = 0; i < viewIndex; i++) if (moveHistory[i]?.san !== this.game.sans[i]) return -1;
    return viewIndex;
  },
  gradeAt(ply) { return ply > 0 ? this.grades?.[ply - 1] || null : null; },

  // For the evaluation bar: undefined = not mine, null = no score
  scoreHere() {
    if (!this.open) return undefined;
    if (!this.grades) return null;
    const ply = this.ply();
    return ply < 0 ? undefined : this.scores[ply];
  },

  sanOf(i, uci) {
    const p = this.game.positions[i], s = p.state;
    const hit = p.legalMoves?.find(m => this.game.uciOf(m.from, m.to, m.flags) === uci.slice(0, 4));
    if (!hit) return uci;
    const piece = p.board[hit.from.r][hit.from.c], promo = uci[4]?.toUpperCase() || null;
    const cap = hit.flags.enp ? { type: 'P' } : p.board[hit.to.r][hit.to.c];
    const next = applyMv(p.board, hit.from, hit.to, hit.flags, promo), foe = otherSide(p.turn);
    const check = inCheck(foe, next), mate = check && !allLegalMoves(foe, next, null, NO_CASTLING, true).length;
    const san = moveToSAN(hit.from, hit.to, piece, hit.flags.castle ? null : cap, hit.flags, p.board, mate, check, promo, s.enPassantSquare, s.castling);
    return san;
  },
  squaresOf(i, uci) {
    const m = this.game.positions[i].legalMoves?.find(x => this.game.uciOf(x.from, x.to, x.flags) === uci.slice(0, 4));
    return m && { from: m.from, to: m.to, flags: m.flags };
  },

  // One short sentence about a move
  why(ply) {
    const i = ply - 1, g = this.grades[i], { positions, moves } = this.game;
    const p = positions[i], next = positions[i + 1], mv = moves[i], side = p.turn;
    const top = p.lines?.[0]?.score, best = g.isTop ? '' : `${this.sanOf(i, g.best)} was best.`;
    const had = top ? mateFor(top, side) : 0, gets = mateFor(g.after, otherSide(side));
    if (next.end?.won === side) return 'Checkmate.';
    if (g.grade === 'forced') return 'The only legal move.';
    if (g.grade === 'book') return this.openingAt(ply) || 'A known opening move.';
    if (g.grade === 'brilliant') return `Gives up the ${PIECE_NAMES[g.gift]}${had ? ` to force mate in ${had}` : ', and it works'}.`;
    if (g.grade === 'great') return had ? `The only move that forces mate, in ${had}.` : (this.grades[i - 1]?.loss >= 0.1 ? 'Makes the most of the last move.' : 'The only good move here.');
    if (g.isTop) return had ? `Mate in ${had}.` : 'Nothing better here.';
    if (!BAD_GRADES.includes(g.grade)) return best;
    if (next.end?.won || next.lines?.[0]?.score.won) return `It lets the king be taken. ${best}`;
    if (next.end?.draw) return `It lets the win go: a draw. ${best}`;
    if (top.won) return `Misses the king. ${best}`;
    if (gets && !mateFor(top, otherSide(side))) return `Allows mate in ${gets}. ${best}`;
    if (had && !mateFor(g.after, side)) return `Misses mate in ${had}. ${best}`;
    const got = mv.took ? PIECE_VALUES[mv.took] : 0;
    const wins = (at, uci, paid) => {   // what a capture picks up
      const m = uci && this.squaresOf(at, uci), pos = positions[at], took = m && !m.flags.castle && pos.board[m.to.r][m.to.c];
      if (!took || took.type === 'P') return null;
      const gain = exchangeGain(pos.board, { from: m.from, to: m.to, m: m.flags, takes: took.type, by: pos.board[m.from.r][m.from.c].type });
      return gain - paid >= 2 ? took.type : null;
    };
    const reply = next.lines?.[0]?.uci, lost = !this.game.dice && wins(i + 1, reply, got);
    if (lost) return `${this.sanOf(i + 1, reply)} wins a ${PIECE_NAMES[lost]}. ${best}`;
    const missed = wins(i, g.best, got);
    if (missed) return `Misses a free ${PIECE_NAMES[missed]}. ${best}`;
    return best;
  },
  openingAt(ply) {
    const fens = this.game.positions.slice(1, ply + 1).map(p => boardToFen(p.board, p.turn, p.state.castling, null));
    return window.openings.find(fens)?.name;
  },
  scoreText(s) {
    if (!s) return '';
    if (s.won) return s.won === 'w' ? '1-0' : '0-1';
    if (s.draw) return '½-½';
    if (s.mate) return `${s.mate < 0 ? '-' : ''}M${Math.abs(s.mate)}`;
    return (s.cp > 0 ? '+' : '') + (s.cp / 100).toFixed(1);
  },

  // --- Moving through it ---
  go(ply) {
    this.trying = null;
    if (!this.onMainLine()) window.app.switchBranch('main');
    this.view = 'moves';
    if (boardEl.getBoundingClientRect().top < 0) window.scrollTo(0, 0);   // phones: the button was below the board
    jumpTo(Math.max(0, Math.min(this.game.sans.length, ply)));
  },
  nextKey(from = Math.max(0, this.ply())) { return this.grades.findIndex((g, i) => i >= from && g?.key) + 1; },   // 0: none left
  showSummary() { this.leaveTry(); this.view = 'summary'; window.app.renderAll(); },

  // --- Retry: find the better move yourself ---
  canTry(ply) { const g = this.gradeAt(ply); return !!g && BAD_GRADES.includes(g.grade) && !this.refining; },
  tryAgain() {
    const ply = this.ply();
    if (!this.canTry(ply)) return;
    this.go(ply - 1);
    this.trying = { ply };
    window.app.renderAll();
  },
  leaveTry() {
    const t = this.trying;
    if (!t) return;
    this.trying = null;
    jumpTo(t.ply);
  },
  // The board asks before it plays a move. While retrying, the move is judged instead.
  async takesMove(from, to, flags, promo) {
    const t = this.trying, i = t.ply - 1, p = this.game.positions[i];
    if (t.busy || t.solved) return;
    const uci = this.game.uciOf(from, to, flags, promo), san = this.sanOf(i, uci);
    const show = verdict => {
      Object.assign(t, verdict, { busy: false, san });
      if (t.solved) {
        board = applyMv(p.board, from, to, flags, promo);
        lastMove = { from, to };
      } else {
        restoreState(p.state);
      }
      window.app.renderAll();
    };
    window.audio.playSound(p.board[to.r][to.c] && !flags.castle ? 'capture' : 'move');
    if (uci === p.lines[0].uci) { show({ solved: 'best', wrong: null }); return; }
    if (uci === this.game.moves[i].uci) { show({ wrong: `${san} is what was played.` }); return; }
    t.busy = true;
    board = applyMv(p.board, from, to, flags, promo);
    lastMove = { from, to };
    window.app.renderAll();
    const pool = new EnginePool(1, this.game.c960);
    const line = p.lines.find(l => l.uci === uci) || (await pool.search(p.command, 300000, p.turn === 'w', [uci]))?.[0];
    pool.close();
    if (this.trying !== t) return;
    if (!line) { show({ wrong: "The engine didn't answer. Try again." }); return; }
    const loss = winChance(p.lines[0].score, p.turn) - winChance(line.score, p.turn);
    show(loss <= 0.05 ? { solved: 'good', wrong: null } : { wrong: `${san} isn't it. Try another.` });
  },
  showAnswer() {
    const t = this.trying, i = t.ply - 1, p = this.game.positions[i], uci = p.lines[0].uci, m = this.squaresOf(i, uci);
    if (!m) { this.leaveTry(); return; }
    board = applyMv(p.board, m.from, m.to, m.flags, uci[4]?.toUpperCase() || null);
    lastMove = { from: m.from, to: m.to };
    Object.assign(t, { solved: 'shown', san: this.sanOf(i, uci), wrong: null });
    window.app.renderAll();
  },

  // --- Drawing ---
  // Called at the end of every renderAll
  render() {
    const card = this.$('reviewCard'), wrap = document.querySelector('.game-wrap');
    // Another game has begun
    if (this.open && (window.app.gameState === 'setup' || !moveHistory.length || (!over && this.onMainLine()))) this.close();
    if (this.trying && viewIndex !== this.trying.ply - 1) this.trying = null;
    wrap.classList.toggle('reviewing', this.open);
    wrap.classList.toggle('rv-summary', this.open && this.view === 'summary');
    this.$('reviewGameBtn').style.display = this.available() ? 'block' : 'none';
    card.style.display = this.open ? 'block' : 'none';
    if (!this.open) { card.replaceChildren(); return; }
    const ready = !!this.grades;
    card.innerHTML = `<div class="rv-head">${ready && this.view === 'moves' ? `<button class="icon-btn" data-rv="summary" title="Summary" aria-label="Summary">${window.icon('chevron-left')}</button>` : ''}
        <h2>Game review</h2>${this.refining ? '<span class="rv-busy">Looking deeper</span>' : ''}
        <button class="icon-btn" data-rv="quit" title="Close review" aria-label="Close review">${window.icon('x')}</button></div>`
      + (!ready ? this.progressHtml() : this.view === 'summary' ? this.summaryHtml() : this.movesHtml());
    if (!ready) { this.drawProgress(); return; }
    this.bindGraph(card.querySelector('.rv-graph'));
    this.markBoard();
    if (this.view === 'moves') this.markMoves();
  },

  progressHtml: () => `<div class="rv-loading"><div class="rv-pct" id="rvPct">0%</div><div class="rv-bar"><i id="rvBar"></i></div><p>Stockfish is checking every move</p></div>`,
  drawProgress() {
    const pct = Math.round((this.progress || 0) * 100), bar = this.$('rvBar');
    if (bar) { bar.style.width = pct + '%'; this.$('rvPct').textContent = pct + '%'; }
  },

  graphHtml() {
    const n = this.game.sans.length, x = i => (i / n * 100).toFixed(2), ply = this.view === 'moves' ? this.trying ? this.trying.ply : this.ply() : -1;
    const line = this.chances.map((c, i) => `${x(i)},${(100 - c * 100).toFixed(1)}`).join(' ');
    const dots = this.grades.map((g, i) => (g?.key ? `<i style="left:clamp(7px, ${x(i + 1)}%, 100% - 7px);top:clamp(7px, ${(100 - this.chances[i + 1] * 100).toFixed(1)}%, 100% - 7px);background:${GRADES[g.grade].color}"></i>` : '')).join('');
    return `<div class="rv-graph" role="img" aria-label="Who was winning, move by move. Click to go to a move."><div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,100 ${line} 100,100"/><path d="M0 50H100"/></svg>
      ${dots}${ply >= 0 ? `<b style="left:${x(ply)}%"></b>` : ''}</div></div>`;
  },
  bindGraph(el) {
    if (!el) return;
    el.onclick = e => {
      const b = el.firstElementChild.getBoundingClientRect();
      this.go(Math.round((e.clientX - b.left) / b.width * this.game.sans.length));
    };
  },

  summaryHtml() {
    const name = c => escapeHtml(this.$(c === 'w' ? 'nameW' : 'nameB').textContent);
    const first = this.game.positions[0].turn;
    const count = (side, grade) => this.grades.filter((g, i) => g?.grade === grade && ((i % 2 === 0) === (side === first))).length;
    const score = c => `<div class="rv-player"><span class="rv-name"><i class="side-dot ${c}"></i>${name(c)}</span><strong class="${c}">${this.accuracy[c] === null ? '–' : this.accuracy[c].toFixed(1)}</strong></div>`;
    const rows = Object.keys(GRADES).map(k => [k, count('w', k), count('b', k)]).filter(([k, w, b]) => w + b || ['brilliant', 'great', 'best', 'mistake', 'blunder'].includes(k))
      .map(([k, w, b]) => `<div class="rv-row${w + b ? '' : ' none'}" style="--g:${GRADES[k].color}"><span>${GRADES[k].name}</span><b>${w}</b>${gradeIcon(k)}<b>${b}</b></div>`).join('');
    const note = window.variants.fogOfWarEnabled ? 'Graded as if the whole board was visible.' : this.game.dice ? 'Compared with the moves your dice allowed.' : '';
    return `<div class="rv-body">${this.graphHtml()}
      <div class="rv-scores">${score('w')}<span>Accuracy</span>${score('b')}</div>
      <div class="rv-rows">${rows}</div>${note ? `<p class="rv-note">${note}</p>` : ''}</div>
      <div class="rv-actions"><button class="btn primary lg block" data-rv="begin">Go through the game</button></div>`;
  },

  movesHtml() {
    const t = this.trying, ply = this.ply(), g = this.gradeAt(ply);
    const coach = (icon, title, text, extra = '') => `<div class="rv-coach">${icon}<div><b>${title}</b><p>${text}</p></div>${extra}</div>`;
    const btn = (act, label, cls = '', off = false) => `<button class="btn ${cls}" data-rv="${act}"${off ? ' disabled' : ''}>${label}</button>`;
    const more = this.nextKey(t ? t.ply : Math.max(0, ply)) > 0, next = btn('key', more ? 'Next key move' : 'Last move', 'primary', !more && ply === this.game.sans.length);
    let body, buttons;
    if (t) {
      const who = this.game.positions[t.ply - 1].turn === 'w' ? 'White' : 'Black';
      if (t.solved) {
        body = coach(gradeIcon(t.solved === 'good' ? 'excellent' : 'best'), t.solved === 'shown' ? `${t.san} was best` : t.solved === 'best' ? `Correct, ${t.san}!` : `${t.san} works too`,
          t.solved === 'good' ? `${this.sanOf(t.ply - 1, this.game.positions[t.ply - 1].lines[0].uci)} is a little stronger.` : t.solved === 'best' ? 'That is the best move.' : '');
        buttons = btn('leave', 'Back') + next;
      } else {
        body = coach(`<span class="rv-ask">${window.icon('rotate-ccw')}</span>`, 'Find a better move', t.busy ? 'Checking...' : t.wrong || `${who} to move.`);
        buttons = btn('leave', 'Cancel') + btn('answer', 'Show answer', '', t.busy);
      }
    } else if (ply < 0) {
      body = coach(`<span class="rv-ask">${window.icon('square-pen')}</span>`, 'Your own line', 'Try out any moves you like.');
      buttons = btn('back', 'Back to the game', 'primary');
    } else if (!g) {
      body = coach(`<span class="rv-ask">${window.icon('swords')}</span>`, ply ? `${this.game.sans[ply - 1]}` : 'The start', ply ? 'No grade for this move.' : 'Step through with the arrows below.');
      buttons = btn('retry', 'Retry', '', true) + next;
    } else {
      body = coach(gradeIcon(g.grade), `${this.game.sans[ply - 1]} ${GRADES[g.grade].says}`, escapeHtml(this.why(ply)), `<span class="rv-eval${(this.chances[ply] >= 0.5) ? ' w' : ''}">${this.scoreText(this.scores[ply])}</span>`);
      buttons = btn('retry', 'Retry', '', !this.canTry(ply)) + next;
    }
    return `<div class="rv-body">${this.graphHtml()}${body}<div class="btn-row">${buttons}</div></div>`;
  },

  act(name) {
    const key = () => this.go(this.nextKey(this.trying?.ply) || this.game.sans.length);
    ({ quit: () => this.quit(), summary: () => this.showSummary(), begin: () => this.go(1), key,
      retry: () => this.tryAgain(), leave: () => this.leaveTry(), answer: () => this.showAnswer(), back: () => this.go(this.common()) })[name]?.();
  },
  // How far a side line follows the game
  common() { let i = 0; while (i < moveHistory.length && moveHistory[i].san === this.game.sans[i]) i++; return i; },

  // The grade on the square, and an arrow for the better move
  markBoard() {
    document.querySelectorAll('.review-arrow').forEach(a => a.remove());
    const t = this.trying, ply = this.ply(), g = t ? null : this.gradeAt(ply);
    const kind = t?.solved ? (t.solved === 'good' ? 'excellent' : 'best') : g?.grade;
    if (!kind || !lastMove) return;
    const el = p => boardEl.querySelector(`.sq[data-r="${p.r}"][data-c="${p.c}"]`), to = el(lastMove.to);
    for (const s of [el(lastMove.from), to]) s.style.setProperty('--mark', GRADES[kind].color + '99');
    to.insertAdjacentHTML('beforeend', gradeIcon(kind, 'on-board'));
    const badge = to.lastElementChild, col = flipped ? 7 - lastMove.to.c : lastMove.to.c, row = flipped ? 7 - lastMove.to.r : lastMove.to.r;
    if (col === 7) badge.classList.add('at-right');
    if (row === 0) badge.classList.add('at-top');
    if (g && !g.isTop && BAD_GRADES.includes(g.grade)) {
      const m = this.squaresOf(ply - 1, g.best);
      if (m) this.arrow(m.from, m.to, GRADES.best.color);
    }
  },
  arrow(from, to, color) {
    const at = p => ({ x: ((flipped ? 7 - p.c : p.c) + 0.5) * 12.5, y: ((flipped ? 7 - p.r : p.r) + 0.5) * 12.5 });
    const a = at(from), b = at(to), len = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const pt = (along, across) => `${(a.x + ux * along - uy * across).toFixed(2)},${(a.y + uy * along + ux * across).toFixed(2)}`;
    const head = len - 4.6, el = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    el.setAttribute('points', [pt(3.6, -1.1), pt(head, -1.1), pt(head, -2.9), pt(len, 0), pt(head, 2.9), pt(head, 1.1), pt(3.6, 1.1)].join(' '));
    el.setAttribute('fill', color);
    el.setAttribute('class', 'review-arrow');
    this.$('arrowOverlay').appendChild(el);
  },

  markMoves() {
    document.querySelectorAll('#histBody .mcell').forEach((cell, i) => {
      const g = this.grades[i];
      if (!g || !moveHistory[i] || moveHistory[i].san !== this.game.sans[i] || ['excellent', 'good', 'forced'].includes(g.grade)) return;
      cell.insertAdjacentHTML('afterbegin', gradeIcon(g.grade, 'in-list'));
    });
  }
};

document.getElementById('reviewCard').addEventListener('click', e => {
  const b = e.target.closest('[data-rv]');
  if (b) window.review.act(b.dataset.rv);
});
