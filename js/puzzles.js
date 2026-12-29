// --- PUZZLES -----------------------------------------------------------------------
// The puzzles come from the open Lichess database (CC0), sorted by tools/build-puzzles.js
// into one small file for each theme and strength: data/puzzles/<theme>-<band>.txt
// A line: id | position | moves | rating | themes (one letter each)

const THEME_GROUPS = [
  ['Checkmate', { mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', mateIn4: 'Mate in 4', mateIn5: 'Mate in 5+' }],
  ['Tactics', { fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredAttack: 'Discovered attack', discoveredCheck: 'Discovered check', doubleCheck: 'Double check',
    sacrifice: 'Sacrifice', deflection: 'Deflection', attraction: 'Attraction', clearance: 'Clearance', interference: 'Interference', intermezzo: 'In-between move',
    capturingDefender: 'Capture the defender', hangingPiece: 'Hanging piece', trappedPiece: 'Trapped piece', xRayAttack: 'X-ray attack', quietMove: 'Quiet move', defensiveMove: 'Defence', zugzwang: 'Zugzwang' }],
  ['Attack', { kingsideAttack: 'Kingside attack', queensideAttack: 'Queenside attack', attackingF2F7: 'Attack on f2 and f7', exposedKing: 'Exposed king' }],
  ['Mating patterns', { backRankMate: 'Back rank mate', smotheredMate: 'Smothered mate', anastasiaMate: "Anastasia's mate", arabianMate: 'Arabian mate', balestraMate: 'Balestra mate', blindSwineMate: 'Blind swine mate', bodenMate: "Boden's mate",
    cornerMate: 'Corner mate', doubleBishopMate: 'Double bishop mate', dovetailMate: 'Dovetail mate', epauletteMate: 'Epaulette mate', hookMate: 'Hook mate', killBoxMate: 'Kill box mate', morphysMate: "Morphy's mate",
    operaMate: 'Opera mate', pillsburysMate: "Pillsbury's mate", swallowstailMate: "Swallow's tail mate", triangleMate: 'Triangle mate', vukovicMate: 'Vukovic mate' }],
  ['Pawns', { advancedPawn: 'Advanced pawn', promotion: 'Promotion', underPromotion: 'Underpromotion', enPassant: 'En passant' }],
  ['Endgames', { pawnEndgame: 'Pawn endgame', knightEndgame: 'Knight endgame', bishopEndgame: 'Bishop endgame', rookEndgame: 'Rook endgame', queenEndgame: 'Queen endgame', queenRookEndgame: 'Queen and rook' }],
  ['Part of the game', { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' }],
  ['Masters', { master: 'Master games', superGM: 'Top grandmasters' }]
];
const THEME_NAMES = Object.assign({}, ...THEME_GROUPS.map(g => g[1]));
// Strength of the files: up to 799, 800 to 999, ... , 2400 and up
const BANDS = 10, bandOf = rating => Math.max(0, Math.min(BANDS - 1, Math.floor(rating / 200) - 3));
const LEVELS = { auto: ['For you'], easy: ['Easy', 0, 2], medium: ['Medium', 3, 5], hard: ['Hard', 6, 7], expert: ['Expert', 8, 9] };

const readPuzzles = (text, codes) => text.split('\n').filter(Boolean).map(line => {
  const [id, fen, moves, rating, themes] = line.split('|');
  return { id, fen, moves: moves.split(' '), rating: +rating, themes: [...(themes || '')].map(c => codes[c]).filter(Boolean) };
});

const puzzleData = {
  files: {},
  async get(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(url + ': ' + res.status);
    return res;
  },
  index() { return this.info ||= this.get('data/puzzles/index.json').then(r => r.json()).catch(e => { this.info = null; throw e; }); },
  async file(name) {
    const { codes } = await this.index();
    return this.files[name] ||= this.get(`data/puzzles/${name}.txt`).then(r => r.text()).then(t => readPuzzles(t, codes)).catch(e => { this.files[name] = null; throw e; });
  },
  famous() { return this.old ||= this.get('data/famous.json').then(r => r.json()).catch(e => { this.old = null; throw e; }); },
  // One puzzle of a theme ('mix': all) close to a rating, or anywhere in a level
  async pick(theme, level, rating, skip = new Set()) {
    const { counts } = await this.index(), have = counts[theme], seen = window.progress.p.seen;
    const [, lo, hi] = LEVELS[level] || LEVELS.auto;
    const all = have.map((n, b) => b).filter(b => have[b]);
    let bands = level === 'auto' || lo === undefined ? [] : all.filter(b => b >= lo && b <= hi).sort(() => Math.random() - 0.5);
    const exact = bands.length > 0;
    if (!exact) { const at = level === 'auto' ? bandOf(rating) : (lo + hi) / 2; bands = all.sort((a, b) => Math.abs(a - at) - Math.abs(b - at)); }
    const old = new Set(seen);
    for (const b of bands) {
      const list = (await this.file(`${theme}-${b}`)).filter(p => !old.has(p.id) && !skip.has(p.id));
      if (!list.length) continue;
      const near = exact ? list : list.sort((x, y) => Math.abs(x.rating - rating) - Math.abs(y.rating - rating)).slice(0, 12);
      return near[Math.floor(Math.random() * near.length)];
    }
    // All of them done: start over with the ones seen longest ago
    const again = (await this.file(`${theme}-${bands[0]}`)).filter(p => !skip.has(p.id));
    return again.sort((x, y) => seen.indexOf(x.id) - seen.indexOf(y.id))[0];
  },
  async daily() {
    const list = await this.file('daily');
    return list[dayNumber() % list.length];
  }
};

const puzzlePages = {
  level: (() => { try { return localStorage.getItem('chex_puzzle_level') || 'auto'; } catch (e) { return 'auto'; } })(),

  // --- The puzzle page ---
  async page() {
    const el = document.getElementById('puzzlePage');
    let info;
    try { info = await puzzleData.index(); }
    catch (e) { el.innerHTML = '<div class="empty-state">Puzzles need a connection the first time.</div>'; return; }
    const { p, streak } = window.progress, done = p.daily[dayKey()];
    const tile = (go, icon, name, sub) => `<button class="tile" data-go="${go}">${window.icon(icon)}<b>${name}</b><small>${sub}</small></button>`;
    const levels = Object.entries(LEVELS).map(([k, [name]]) => `<button class="segmented-btn${k === this.level ? ' active' : ''}" data-level="${k}" aria-pressed="${k === this.level}">${name}</button>`).join('');
    const theme = (k, name) => { const v = p.themes[k]; return `<button class="theme-tile" data-go="theme" data-arg="${k}"><b>${name}</b>${v ? `<small>${Math.round(v[0] / v[1] * 100)}%</small>${ui$.meter(v[0], v[1])}` : ''}</button>`; };
    el.innerHTML = `<div class="stat-row"><div><b>${p.rating}</b><small>Rating</small></div><div><b>${window.progress.solved.toLocaleString('en')}</b><small>Solved</small></div><div><b>${streak}</b><small>Day streak</small></div></div>
      <div class="tile-grid">${tile('daily', 'calendar', 'Daily', done === 1 ? 'Solved' : done === 0 ? 'Missed' : 'New')}${tile('rush3', 'timer', 'Rush', p.best.rush3 ? `Best ${p.best.rush3}` : '3 min')}${tile('streak', 'flame', 'Streak', p.best.streak ? `Best ${p.best.streak}` : 'No misses')}
        ${tile('famous', 'trophy', 'Famous', `${p.famous.length} solved`)}${tile('missed', 'rotate-ccw', 'Mistakes', p.missed.length ? `${p.missed.length} to fix` : 'None')}${tile('rush5', 'timer', 'Long rush', p.best.rush5 ? `Best ${p.best.rush5}` : '5 min')}</div>
      <div class="segmented-control" role="group" aria-label="Level">${levels}</div>
      ${THEME_GROUPS.map(([name, list]) => { const have = Object.entries(list).filter(([k]) => info.counts[k]?.some(Boolean)); return have.length ? `<div class="theme-group"><span class="section-label">${name}</span><div class="theme-grid">${have.map(([k, n]) => theme(k, n)).join('')}</div></div>` : ''; }).join('')}
      <p class="fine">${info.total.toLocaleString('en')} puzzles from <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noopener">Lichess</a></p>`;
  },
  setLevel(level) {
    this.level = level;
    try { localStorage.setItem('chex_puzzle_level', level); } catch (e) {}
    document.querySelectorAll('#puzzlePage [data-level]').forEach(b => { const on = b.dataset.level === level; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  },

  go(what, arg) {
    if (what === 'famous') { window.famous.open(); return; }
    if (what === 'missed' && !window.progress.p.missed.length) { window.ui.toast('No mistakes to fix.'); return; }
    if (['rush3', 'rush5', 'streak'].includes(what)) this.start(rushTask(what));
    else this.start(puzzleTask(what, arg));
  },
  start(t) { window.task.start(t, 'stepPuzzles'); t.next(); },
  // From somewhere else: one position to solve
  solve(puzzle, t) { window.task.start(Object.assign(puzzleTask('one'), t), t.from); window.task.now.load(puzzle); }
};

// --- Solving one puzzle after another ---
function puzzleTask(mode, theme = 'mix') {
  return {
    title: { daily: 'Daily puzzle', missed: 'Mistakes', mix: 'Puzzles', one: 'Puzzle' }[mode] || THEME_NAMES[theme] || 'Puzzles',
    mode, theme, results: [], step: 0, state: 'wait',

    corner() { return this.puzzle?.rating && this.state === 'done' ? `<span class="head-note">${this.puzzle.rating}</span>` : ''; },

    async next() {
      const p = window.progress.p;
      this.state = 'wait';
      let puzzle;
      try {
        if (mode === 'daily') puzzle = await puzzleData.daily();
        else if (mode === 'missed') {
          // Oldest first
          puzzle = p.missed.filter(m => !this.results.some(r => r.id === m.id)).pop();
          if (!puzzle) { window.ui.toast(p.missed.length ? 'That was the last one for now.' : 'All mistakes fixed.'); window.task.back(); return; }
        } else puzzle = await puzzleData.pick(theme, theme === 'mix' ? 'auto' : window.puzzles.level, p.rating, new Set(this.results.map(r => r.id)));
      } catch (e) {
        console.warn(e);
        window.ui.toast("Couldn't load the puzzle. Check your connection.");
        if (window.task.now === this) window.task.back();
        return;
      }
      if (window.task.now === this) this.load(puzzle);
    },

    load(puzzle) {
      clearTimeout(this.timer);
      Object.assign(this, { puzzle, step: 0, state: 'wait', failed: false, wrong: null, hinted: 0, change: null });
      const mover = puzzle.fen.split(' ')[1], lead = !puzzle.noLead;   // first the other side makes a mistake
      this.side = lead ? otherSide(mover) : mover;
      window.task.setBoard(puzzle.fen, this.side);
      if (!lead) {
        if (puzzle.last) lastMove = { from: window.task.sq(puzzle.last), to: window.task.sq(puzzle.last.slice(2)) };
        this.state = 'solve';
        window.app.renderAll();
        return;
      }
      this.timer = setTimeout(() => {
        window.task.play(puzzle.moves[0]);
        this.step = 1; this.state = 'solve';
        window.app.renderAll();
      }, 500);
    },
    leave() { clearTimeout(this.timer); },

    canMove() { return this.state === 'solve'; },
    move(uci) {
      const want = this.puzzle.moves[this.step];
      if (uci !== want && !window.task.matesWith(uci)) {
        this.wrong = window.task.san(uci);
        window.task.mark = { sq: uci.slice(2, 4), grade: 'miss' };
        window.audio.playSound('capture');
        this.settle(false);
        return false;
      }
      this.wrong = null;
      this.advance(uci);
      return false;   // played already
    },
    advance(uci) {
      window.task.play(uci);
      window.task.mark = { sq: uci.slice(2, 4), grade: 'best' };
      this.step++;
      if (this.step >= this.puzzle.moves.length || window.task.isMate()) { this.finish(); return; }
      this.state = 'wait';
      this.timer = setTimeout(() => {
        window.task.play(this.puzzle.moves[this.step++]);
        this.state = this.step < this.puzzle.moves.length ? 'solve' : 'done';
        if (this.state === 'done') this.finish();
        window.app.renderAll();
      }, 420);
    },
    // The first answer counts
    settle(ok) {
      if (this.failed || this.settled === this.puzzle) return;
      this.settled = this.puzzle;
      this.failed = !ok;
      this.results.push({ id: this.puzzle.id, ok });
      this.count?.(ok);
      if (mode === 'one') return;
      this.change = window.progress.answered(this.puzzle, ok, { rated: mode !== 'missed' });
      if (mode === 'daily') { const d = window.progress.p.daily, k = dayKey(); if (d[k] === undefined) { d[k] = ok ? 1 : 0; window.progress.save(); } }
    },
    finish() {
      this.state = 'done';
      this.settle(true);
    },

    showHint() {
      const uci = this.puzzle.moves[this.step];
      this.settle(false);
      if (this.hinted++) window.task.arrows = [[uci.slice(0, 2), uci.slice(2, 4)]];
      else window.task.hint = uci.slice(0, 2);
      window.app.renderAll();
    },
    solution() {
      this.settle(false);
      this.wrong = null;
      const on = () => {
        if (window.task.now !== this || this.step >= this.puzzle.moves.length) { this.state = 'done'; window.app.renderAll(); return; }
        window.task.play(this.puzzle.moves[this.step++]);
        window.app.renderAll();
        this.timer = setTimeout(on, 650);
      };
      this.state = 'wait';
      on();
    },
    again() { this.settled = this.puzzle; this.load(this.puzzle); },
    study() { const { fen } = this.puzzle, { side } = this, line = moveHistory.map(m => m.san); window.analysisBoard.open({ fen, side, line, from: 'stepPuzzles' }); },

    body() {
      const { puzzle, side, state } = this;
      if (!puzzle) return '<div class="rv-loading"><div class="wait-spinner"></div></div>';
      const { btn, say, round } = ui$, dots = this.results.slice(-14).map(r => `<i class="${r.ok ? 'ok' : 'no'}"></i>`).join('');
      let top, buttons;
      const change = this.change ? `<span class="change ${this.change > 0 ? 'up' : 'down'}">${this.change > 0 ? '+' : ''}${this.change}</span>` : '';
      if (state === 'done') {
        top = say(gradeIcon(this.failed ? 'good' : 'best'), this.failed ? 'Finished' : 'Solved', this.failed && mode !== 'one' ? 'Saved to your mistakes.' : '', change);
        const more = !['daily', 'one'].includes(mode);
        buttons = `<div class="btn-row">${btn('again', 'Retry')}${btn('study', 'Analyse')}</div>` + (more ? btn('next', 'Next puzzle', 'primary lg block') : btn('back', 'Done', 'primary lg block'));
      } else {
        top = this.wrong ? say(gradeIcon('miss'), `${escapeHtml(this.wrong)} isn't it`, 'Try another move.', change)
          : say(ui$.king(side), `${ui$.sideName(side)} to move`, puzzle.goal || (puzzle.themes?.some(t => /^mateIn/.test(t)) && theme.startsWith('mateIn') ? THEME_NAMES[theme] : 'Find the best move.'), change);
        const off = state !== 'solve';
        buttons = `<div class="btn-row">${btn('showHint', this.hinted ? 'Show move' : 'Hint', 'lg', off)}${btn('solution', 'Solution', 'lg', off)}</div>`;
      }
      const chips = state === 'done' ? (puzzle.themes || []).filter(t => THEME_NAMES[t] && t !== 'middlegame').map(t => `<span class="chip">${THEME_NAMES[t]}</span>`).join('') : '';
      const stats = mode === 'one' ? (puzzle.about || '') : `<div class="task-stats"><div><b>${window.progress.p.rating}</b><small>Rating</small></div>${dots ? `<div class="dots" aria-label="This session">${dots}</div>` : ''}</div>`;
      return `<div class="task-body">${top}<div class="chips">${chips}</div><div class="task-fill">${stats}</div></div><div class="task-actions">${buttons}</div>`;
    }
  };
}

// --- Against the clock, or until the first miss ---
function rushTask(kind) {
  const minutes = { rush3: 3, rush5: 5 }[kind] || 0, strikes = minutes ? 3 : 1, base = puzzleTask(kind);
  return Object.assign(base, {
    title: { rush3: 'Rush', rush5: 'Long rush', streak: 'Streak' }[kind],
    score: 0, missed: 0, ended: false,

    async next() {
      if (!this.ends && minutes) { this.ends = Date.now() + minutes * 60000; this.clock = setInterval(() => this.tick(), 200); }
      // Easy at first, harder with every one solved
      const target = 600 + this.score * (minutes ? 45 : 60), used = new Set(this.results.map(r => r.id));
      let puzzle;
      try { puzzle = await puzzleData.pick('mix', 'auto', target, used); }
      catch (e) { window.ui.toast("Couldn't load the puzzle. Check your connection."); if (window.task.now === this) window.task.back(); return; }
      if (window.task.now !== this || this.ended) return;
      this.load(puzzle);
      if (this.score % 4 === 0) puzzleData.file(`mix-${bandOf(target + 250)}`).catch(() => {});   // the next ones, in advance
    },
    settle(ok) {
      if (this.settled === this.puzzle) return;
      this.settled = this.puzzle;
      this.results.push({ id: this.puzzle.id, ok });
      if (ok) this.score++; else this.missed++;
      window.progress.answered(this.puzzle, ok, { rated: false });
      this.state = 'wait';
      if (this.missed >= strikes) { this.timer = setTimeout(() => this.end(), 700); return; }
      this.timer = setTimeout(() => this.next(), ok ? 350 : 650);
    },
    finish() { this.settle(true); },
    tick() {
      const left = Math.max(0, this.ends - Date.now()), el = document.getElementById('rushClock');
      if (el) { el.textContent = clockText(left); el.classList.toggle('low', left < 20000); }
      if (!left) this.end();
    },
    end() {
      if (this.ended) return;
      this.ended = true;
      clearInterval(this.clock); clearTimeout(this.timer);
      this.record = window.progress.best(kind, this.score);
      this.state = 'done';
      window.audio.playSound('end');
      window.app.renderAll();
    },
    leave() { clearInterval(this.clock); clearTimeout(this.timer); },
    restart() { window.puzzles.start(rushTask(kind)); },
    fix() { window.puzzles.go('missed'); },

    body() {
      const { btn, say } = ui$, dots = this.results.slice(-40).map(r => `<i class="${r.ok ? 'ok' : 'no'}"></i>`).join('');
      if (this.ended) return `<div class="task-body"><div class="big-score"><b>${this.score}</b><span>${this.record ? 'New best' : `Best ${window.progress.p.best[kind] || 0}`}</span></div><div class="dots wide">${dots}</div></div>
        <div class="task-actions">${this.missed ? `<div class="btn-row">${btn('fix', 'Fix mistakes')}</div>` : ''}${btn('restart', 'Play again', 'primary lg block')}</div>`;
      if (!this.puzzle) return '<div class="rv-loading"><div class="wait-spinner"></div></div>';
      const left = minutes ? clockText(Math.max(0, this.ends - Date.now())) : '';
      return `<div class="task-body">${say(ui$.king(this.side), `${ui$.sideName(this.side)} to move`)}
        <div class="big-score">${minutes ? `<strong id="rushClock">${left}</strong>` : ''}<b>${this.score}</b>
        <span class="strikes" aria-label="${this.missed} of ${strikes} misses">${Array.from({ length: strikes }, (_, i) => `<i class="${i < this.missed ? 'no' : ''}">${window.icon('x')}</i>`).join('')}</span></div>
        <div class="dots wide">${dots}</div></div>`;
    }
  });
}

if (typeof window !== 'undefined') window.puzzles = puzzlePages;
if (typeof module !== 'undefined') module.exports = { THEME_GROUPS, THEME_NAMES, BANDS, bandOf, readPuzzles };
