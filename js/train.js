// --- TRAINING: openings, endgames, board vision -----------------------------------------

// --- Openings ---
// Every line is learned with arrows first, then played from memory. Three times right in a
// row and it is known; a slip starts the count again.
const KNOWN = 3;
if (typeof window !== 'undefined') window.openingTrainer = {
  load() { return this.data ||= puzzleData.get('data/lines.json').then(r => r.json()).catch(e => { this.data = null; throw e; }); },
  id: (o, i) => `${o.side}:${o.name}:${o.lines[i][0]}`,
  async page() {
    const el = document.getElementById('openingPage');
    let data;
    try { data = await this.load(); } catch (e) { el.innerHTML = '<div class="empty-state">Openings need a connection the first time.</div>'; return; }
    const { lines } = window.progress.p;
    el.innerHTML = [...new Set(data.map(o => o.group))].map(g => `<div class="theme-group"><span class="section-label">${g}</span><div class="theme-grid two">${data.map((o, i) => {
      if (o.group !== g) return '';
      const know = o.lines.reduce((n, l, j) => n + Math.min(KNOWN, Math.max(0, lines[this.id(o, j)] || 0)), 0), all = o.lines.length * KNOWN;
      return `<button class="theme-tile" data-opening="${i}"><b>${o.name}</b><small>${know ? Math.round(know / all * 100) + '%' : `${o.lines.length} lines`}</small>${know ? ui$.meter(know, all) : ''}</button>`;
    }).join('')}</div></div>`).join('');
    el.onclick = e => { const b = e.target.closest('[data-opening]'); if (b) { window.task.start(openingTask(data[b.dataset.opening]), 'stepOpenings'); window.task.now.choose(); } };
  }
};

function openingTask(o) {
  const level = i => window.progress.p.lines[window.openingTrainer.id(o, i)];
  return {
    title: o.name, state: 'wait', done: new Set(),
    // The line that needs it most: new ones first, then the weakest
    choose(i) {
      const open = o.lines.map((l, j) => j).filter(j => !this.done.has(j));
      if (i === undefined && !open.length) { this.done.clear(); open.push(...o.lines.keys()); }
      this.line = i !== undefined ? +i : open.sort((a, b) => (level(a) ?? -1) - (level(b) ?? -1) || a - b)[0];
      this.sans = o.lines[this.line][1].split(' ');
      this.learning = level(this.line) === undefined;
      this.begin();
    },
    begin() {
      clearTimeout(this.timer);
      Object.assign(this, { at: 0, slips: 0, wrong: null, state: 'wait' });
      window.task.setBoard(null, o.side);
      this.follow();
    },
    leave() { clearTimeout(this.timer); },
    follow() {
      if (this.at >= this.sans.length) { this.finish(); return; }
      if (turn === o.side) {
        this.state = 'solve';
        this.missedHere = false;
        if (this.learning) this.point();
        window.app.renderAll();
        return;
      }
      this.state = 'wait';
      window.app.renderAll();
      this.timer = setTimeout(() => { window.analysisBoard.playSan(this.sans[this.at++]); this.follow(); }, this.at ? 450 : 700);
    },
    point() {
      const clean = s => s.replace(/[+#]/g, ''), want = clean(this.sans[this.at]);
      const m = allLegalMoves(turn, board, enPassantSquare, castling, true).find(x => clean(window.task.san(squareToAlg(x.from.r, x.from.c) + squareToAlg(x.to.r, x.to.c))) === want);
      if (m) window.task.arrows = [[squareToAlg(m.from.r, m.from.c), squareToAlg(m.to.r, m.to.c)]];
    },
    canMove() { return this.state === 'solve'; },
    move(uci) {
      const clean = s => s.replace(/[+#]/g, ''), san = window.task.san(uci);
      if (clean(san) !== clean(this.sans[this.at])) {
        this.wrong = san;
        if (!this.missedHere && !this.learning) this.slips++;
        this.missedHere = true;
        window.task.mark = { sq: uci.slice(2, 4), grade: 'miss' };
        this.point();
        return false;
      }
      this.wrong = null;
      this.at++;
      window.task.play(uci);
      window.task.mark = { sq: uci.slice(2, 4), grade: 'book' };
      this.state = 'wait';
      this.timer = setTimeout(() => this.follow(), 250);
      return false;
    },
    finish() {
      this.state = 'done';
      const { lines } = window.progress.p, id = window.openingTrainer.id(o, this.line);
      if (this.learning) lines[id] = 0; else { lines[id] = this.slips ? 0 : Math.min(KNOWN, (lines[id] || 0) + 1); this.done.add(this.line); }
      window.progress.didSomething();
      window.app.renderAll();
    },
    test() { this.learning = false; this.begin(); },
    next() { this.choose(); },
    study() { window.analysisBoard.open({ side: o.side, line: this.sans, from: 'stepOpenings' }); },

    body() {
      const { say, btn, king, sideName } = ui$, [name] = o.lines[this.line];
      const list = o.lines.map(([n], i) => { const v = level(i) || 0; return `<button class="line-row${i === this.line ? ' on' : ''}" data-do="choose" data-arg="${i}"><span>${n}</span><span class="pips" aria-label="${v} of ${KNOWN}">${Array.from({ length: KNOWN }, (_, k) => `<i class="${k < v ? 'ok' : ''}"></i>`).join('')}</span></button>`; }).join('');
      let top, buttons;
      if (this.state === 'done') {
        top = say(gradeIcon(this.slips ? 'inaccuracy' : 'best'), this.learning ? 'Now from memory' : this.slips ? `${this.slips} slip${this.slips > 1 ? 's' : ''}` : 'All correct', name);
        buttons = `<div class="btn-row">${btn('study', 'Analyse')}${this.learning ? '' : btn('begin', 'Again')}</div>` + (this.learning ? btn('test', 'Play it', 'primary lg block') : btn('next', 'Next line', 'primary lg block'));
      } else {
        top = this.wrong ? say(gradeIcon('miss'), `Not ${escapeHtml(this.wrong)}`, 'Follow the arrow.') : say(king(o.side), name, this.learning ? 'Follow the arrows.' : `Play ${sideName(o.side)}'s moves.`);
        buttons = '';
      }
      return `<div class="task-body">${top}<div class="task-bar">${ui$.meter(this.at, this.sans.length)}</div><div class="line-list">${list}</div></div>${buttons ? `<div class="task-actions">${buttons}</div>` : ''}`;
    }
  };
}

// --- Endgames ---
// id, name, goal, position. All checked with Stockfish (or known from theory).
const ENDGAMES = [
  ['Checkmates', [['q', 'Queen', 'win', '8/8/8/4k3/8/8/8/3QK3 w - - 0 1'], ['rr', 'Two rooks', 'win', '8/8/8/4k3/8/8/8/R3K2R w - - 0 1'], ['r', 'Rook', 'win', '8/8/8/4k3/8/8/8/R3K3 w - - 0 1'],
    ['bb', 'Two bishops', 'win', '8/8/8/4k3/8/8/8/2B1KB2 w - - 0 1'], ['bn', 'Bishop and knight', 'win', '8/8/8/4k3/8/8/8/2B1K1N1 w - - 0 1']]],
  ['Pawns', [['kp1', 'King in front', 'win', '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1'], ['kp2', 'Win the opposition', 'win', '8/8/4k3/8/4K3/8/4P3/8 w - - 0 1'], ['kp3', 'Hold the opposition', 'draw', '8/8/8/4k3/4P3/4K3/8/8 b - - 0 1'],
    ['kp4', 'Pawn breakthrough', 'win', '7k/ppp5/8/PPP5/8/8/8/7K w - - 0 1'], ['kp5', 'Outside passed pawn', 'win', '8/5p2/4k1p1/7p/P6P/4K1P1/5P2/8 w - - 0 1'], ['reti', "Réti's king", 'draw', '7K/8/k1P5/7p/8/8/8/8 w - - 0 1']]],
  ['Rooks', [['luc', 'Lucena: build a bridge', 'win', '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1'], ['phi', 'Philidor: hold the draw', 'draw', '4k3/7R/8/3KP3/8/r7/8/8 b - - 0 1'], ['rp', 'Rook against pawn', 'win', '8/8/8/8/1pk5/8/8/K6R w - - 0 1']]],
  ['Queens and others', [['qp', 'Queen against pawn', 'win', '8/8/8/8/8/2Q3K1/3pk3/8 w - - 0 1'], ['qr', 'Queen against rook', 'win', '3k4/3r4/8/3K4/8/8/8/Q7 w - - 0 1'], ['wb', 'Wrong bishop', 'draw', '8/5k2/8/6KP/8/3B4/8/8 b - - 0 1'], ['np', 'Knight against pawn', 'draw', '8/8/8/3K4/8/p1k5/8/2N5 w - - 0 1']]]
];
if (typeof window !== 'undefined') window.endgames = {
  page() {
    const el = document.getElementById('endgamePage'), done = window.progress.p.ends;
    el.innerHTML = ENDGAMES.map(([name, list]) => `<div class="theme-group"><span class="section-label">${name}</span><div class="nav-list">${list.map(([id, n, goal]) =>
      ui$.row(`data-end="${id}"`, done[id] ? 'check' : goal === 'win' ? 'trophy' : 'shield', n, '', `<span class="head-note">${goal === 'win' ? 'Win' : 'Draw'}</span>`)).join('')}</div></div>`).join('');
    el.onclick = e => { const b = e.target.closest('[data-end]'); if (b) this.play(b.dataset.end); };
  },
  all: ENDGAMES.flatMap(g => g[1]),
  play(id) { window.task.start(endgameTask(this.all.find(e => e[0] === id)), 'stepEndgames'); window.task.now.begin(); }
};
const HOLD = 20;   // moves without losing a drawn position

function endgameTask([id, name, goal, fen]) {
  const side = fen.split(' ')[1];
  return {
    title: name, state: 'solve', run: 0,
    begin() {
      this.run++;
      window.botEngine.cancel();
      Object.assign(this, { state: 'solve', moves: 0, result: null });
      window.task.setBoard(fen, side);
      window.app.renderAll();
    },
    leave() { this.run++; window.botEngine.cancel(); clearTimeout(this.timer); },
    canMove() { return this.state === 'solve'; },
    move(uci) {
      window.task.play(uci);
      this.moves++;
      if (!this.check()) this.reply();
      return false;
    },
    // Is it over? how: what the player reads
    check() {
      const stuck = !allLegalMoves(turn, board, enPassantSquare, castling, true).length, mate = stuck && inCheck(turn, board);
      const draw = stuck && !mate ? 'Stalemate' : isInsufficientMaterial(board) ? 'Not enough pieces left to mate' : halfMoveClock >= 100 ? '50 moves without progress' : positionHistory()[window.task.fen()] >= 3 ? 'The same position three times' : null;
      if (mate) return this.end(turn !== side, turn !== side ? `Checkmate in ${this.moves} moves.` : 'You were mated.');
      if (draw) return this.end(goal === 'draw', `${draw}.`);
      if (goal === 'draw' && this.moves >= HOLD) return this.end(true, `Held for ${HOLD} moves.`);
      return false;
    },
    end(ok, how) {
      this.state = 'done';
      this.result = { ok, how };
      if (ok) { window.progress.p.ends[id] = 1; window.progress.didSomething(); }
      window.audio.playSound('end');
      return true;
    },
    async reply() {
      this.state = 'wait';
      const run = this.run;
      const best = await window.botEngine.think({ fen: exportCurrentFen(), bot: { elo: 3000, max: true }, legal: [], chess960: false, movetime: 500 });
      if (this.run !== run || window.task.now !== this) return;
      if (!best || !window.task.play(best)) { const m = allLegalMoves(turn, board, enPassantSquare, castling, true)[0]; window.task.play(squareToAlg(m.from.r, m.from.c) + squareToAlg(m.to.r, m.to.c) + (board[m.from.r][m.from.c].type === 'P' && m.to.r % 7 === 0 ? 'q' : '')); }
      this.state = 'solve';
      this.check();
      window.app.renderAll();
    },
    next() { const all = window.endgames.all; window.endgames.play(all[(all.findIndex(e => e[0] === id) + 1) % all.length][0]); },
    study() { window.analysisBoard.open({ fen, side, line: moveHistory.map(m => m.san), from: 'stepEndgames' }); },
    body() {
      const { say, btn, king, sideName } = ui$, { result } = this;
      const top = result ? say(gradeIcon(result.ok ? 'best' : 'blunder'), result.ok ? (goal === 'win' ? 'Won' : 'Draw held') : 'Not this time', result.how)
        : say(king(side), goal === 'win' ? `${sideName(side)} wins` : `${sideName(side)} holds the draw`, this.state === 'wait' ? 'Stockfish is thinking.' : 'Your move against Stockfish.');
      return `<div class="task-body">${top}<div class="big-score"><b>${this.moves || 0}</b><span>${goal === 'draw' ? `of ${HOLD} moves` : 'moves'}</span></div></div>
        <div class="task-actions"><div class="btn-row">${btn('begin', 'Restart', 'lg')}${btn('study', 'Analyse', 'lg')}</div>${result?.ok ? btn('next', 'Next endgame', 'primary lg block') : ''}</div>`;
    }
  };
}

// --- Board vision ---
if (typeof window !== 'undefined') window.vision = {
  page() {
    const { best } = window.progress.p;
    document.getElementById('visionPage').innerHTML = `<div class="nav-list">${ui$.row('data-vision="w"', 'crosshair', 'Find the square, as White', best.visionw ? `Best ${best.visionw}` : '')}${ui$.row('data-vision="b"', 'crosshair', 'Find the square, as Black', best.visionb ? `Best ${best.visionb}` : '')}${ui$.row('data-vision="knight"', 'route', 'Knight routes', best.knight ? `Best ${best.knight}` : '')}</div>`;
    document.getElementById('visionPage').onclick = e => { const b = e.target.closest('[data-vision]'); if (b) this.go(b.dataset.vision); };
  },
  go(kind) { window.task.start(visionTask(kind), 'stepVision'); window.task.now.begin(); }
};
const VISION_SECONDS = 30, KNIGHT_SECONDS = 60;
const randomSquare = not => { let s; do { s = FILES[Math.floor(Math.random() * 8)] + (1 + Math.floor(Math.random() * 8)); } while (s === not); return s; };
// Knight moves from one square to another
function knightMoves(from, to) {
  let ring = [from], n = 0;
  const seen = new Set(ring);
  while (!ring.includes(to)) {
    ring = ring.flatMap(s => { const f = s.charCodeAt(0), r = +s[1]; return [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]].map(([a, b]) => String.fromCharCode(f + a) + (r + b)); })
      .filter(s => /^[a-h][1-8]$/.test(s) && !seen.has(s) && seen.add(s));
    n++;
  }
  return n;
}
function visionTask(kind) {
  const knight = kind === 'knight', seconds = knight ? KNIGHT_SECONDS : VISION_SECONDS, best = knight ? 'knight' : 'vision' + kind;
  return {
    title: knight ? 'Knight routes' : 'Find the square', plain: !knight, state: 'ready', score: 0, missed: 0,
    begin() {
      window.task.setBoard(knight ? '8/8/8/8/8/8/8/8 w - - 0 1' : INIT_FEN, knight ? 'w' : kind);
      this.empty();
      window.app.renderAll();
    },
    // Nothing but the board (and a knight)
    empty() { for (const row of board) row.fill(null); if (this.at) { const s = window.task.sq(this.at); board[s.r][s.c] = { color: 'w', type: 'N', types: ['N'] }; } },
    go() {
      Object.assign(this, { state: 'run', score: 0, missed: 0, ends: Date.now() + seconds * 1000 });
      if (knight) this.at = randomSquare();
      this.ask();
      this.clock = setInterval(() => {
        const left = Math.max(0, this.ends - Date.now()), el = document.getElementById('visionClock');
        if (el) { el.textContent = clockText(left); el.classList.toggle('low', left < 10000); }
        if (!left) this.end();
      }, 100);
      window.app.renderAll();
    },
    ask() {
      this.want = randomSquare(knight ? this.at : this.want);
      if (knight) { this.need = knightMoves(this.at, this.want); this.steps = 0; this.empty(); window.task.hint = this.want; }
    },
    square({ r, c }) {
      if (this.state !== 'run') return;
      const s = squareToAlg(r, c);
      if (knight) {
        if (knightMoves(this.at, s) !== 1) return;
        this.at = s; this.steps++;
        window.audio.playSound('move');
        this.empty();
        window.task.mark = null;
        if (s === this.want) { const ok = this.steps === this.need; if (ok) this.score++; else this.missed++; window.task.mark = { sq: s, grade: ok ? 'best' : 'inaccuracy' }; this.ask(); }
      } else {
        const ok = s === this.want;
        window.task.mark = { sq: s, grade: ok ? 'best' : 'miss' };
        if (ok) { this.score++; window.audio.playSound('move'); this.ask(); } else this.missed++;
      }
      window.app.renderAll();
    },
    end() {
      clearInterval(this.clock);
      this.state = 'over';
      this.record = window.progress.best(best, this.score);
      window.audio.playSound('end');
      window.app.renderAll();
    },
    leave() { clearInterval(this.clock); },
    body() {
      const { btn, say, round } = ui$;
      if (this.state === 'run') return `<div class="task-body"><div class="big-score"><strong id="visionClock">${clockText(this.ends - Date.now())}</strong><b class="ask">${this.want}</b><span>${this.score} ${knight ? 'shortest' : 'found'}</span></div></div>`;
      if (this.state === 'over') return `<div class="task-body"><div class="big-score"><b>${this.score}</b><span>${this.record ? 'New best' : `Best ${window.progress.p.best[best] || 0}`}</span></div></div><div class="task-actions">${btn('go', 'Again', 'primary lg block')}</div>`;
      return `<div class="task-body">${say(round(knight ? 'route' : 'crosshair'), knight ? 'Take the shortest route' : 'Tap the square you are told', `${seconds} seconds.`)}</div><div class="task-actions">${btn('go', 'Start', 'primary lg block')}</div>`;
    }
  };
}

if (typeof module !== 'undefined') module.exports = { knightMoves };
