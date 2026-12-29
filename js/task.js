// --- TASKS -------------------------------------------------------------------------
// Anything on the board that isn't a game: a puzzle, an opening drill, an endgame, the
// analysis board. A task is an object; every part is optional:
//   title       heading of the panel
//   canMove()   may the player move now?
//   move(uci)   the player moved. Return true and the board plays it.
//   square(sq)  every tap on the board goes here instead
//   body()      the panel under the heading, as HTML. Buttons: data-do="name" calls task.name()
//   drawn(el)   after the panel is drawn
//   back()      the back arrow; default: the page the task came from
//   leave()     clean up
window.task = {
  now: null,
  mark: null,    // { sq: 'e4', grade: 'best' } an icon on a square
  hint: null,    // a square that lights up
  arrows: [],    // [['e2', 'e4'], ...]

  start(t, from) {
    this.quit();
    this.home = from || window.ui.step;
    this.now = t;
  },
  // Puts up a position. state 'analysis' has the engine and a move list, 'task' has neither.
  setBoard(fen, side, state = 'task') {
    const t = this.now;
    this.now = null;              // localReset ends tasks
    if (multi.active) multi.cleanupGame();
    window.app.localReset();
    window.app.noVariants();
    window.timer.stop();
    window.timer.init(0, 0, 0, 0);
    this.now = t;
    this.mark = this.hint = null;
    this.arrows = [];
    window.app.gameState = state;
    window.app.editorTool = 'move';
    flipped = side === 'b';
    importFen(fen || INIT_FEN, true);
  },
  quit() {
    const t = this.now;
    this.now = this.mark = this.hint = null;
    this.arrows = [];
    t?.leave?.();
  },
  back() {
    const t = this.now;
    if (t?.back && t.back() !== true) return;
    this.quit();
    flipped = false;
    window.app.localReset();
    window.ui.showStep(this.home || 'stepHome');
  },

  fen: () => boardToFen(board, turn, castling, enPassantSquare),
  sq: s => ({ r: 8 - s[1], c: s.charCodeAt(0) - 97 }),
  find(uci) {
    const from = uci.slice(0, 2), to = uci.slice(2, 4);
    return allLegalMoves(turn, board, enPassantSquare, castling, true)
      .find(m => squareToAlg(m.from.r, m.from.c) === from && squareToAlg(m.to.r, m.to.c) === to);
  },
  // Plays a move on the board, for either side
  play(uci) {
    if (viewIndex !== moveHistory.length) jumpTo(moveHistory.length);
    const m = this.find(uci);
    if (!m) return false;
    this.mark = this.hint = null;
    this.arrows = [];
    window.app.execMoveDirect(m.from.r, m.from.c, m.to.r, m.to.c, m.flags, uci[4]?.toUpperCase() || null);
    return true;
  },
  isMate: () => !allLegalMoves(turn, board, enPassantSquare, castling, true).length && inCheck(turn, board),
  matesWith(uci) {
    const m = this.find(uci);
    if (!m) return false;
    const next = applyMv(board, m.from, m.to, m.flags, uci[4]?.toUpperCase() || null), foe = otherSide(turn);
    const ep = m.flags.dp ? { r: (m.from.r + m.to.r) / 2, c: m.from.c } : null;
    return inCheck(foe, next) && !allLegalMoves(foe, next, ep, NO_CASTLING, true).length;
  },
  // "Nf3" for a move on the board as it stands
  san(uci) { return this.sans([uci])[0] || uci; },
  // The same for a whole line, starting from here
  sans(ucis, max = 12) {
    let b = board, t = turn, ep = enPassantSquare, cas = { ...castling };
    const out = [];
    for (const uci of ucis.slice(0, max)) {
      const from = this.sq(uci), to = this.sq(uci.slice(2)), promo = uci[4]?.toUpperCase() || null;
      const m = legalMovesForPiece(from.r, from.c, b, ep, cas, true).find(x => x.r === to.r && x.c === to.c);
      if (!m) break;
      const piece = b[from.r][from.c], cap = m.enp ? { type: 'P', color: otherSide(t) } : m.castle ? null : b[to.r][to.c];
      const next = applyMv(b, from, to, m, promo), foe = otherSide(t), nextEp = m.dp ? { r: (from.r + to.r) / 2, c: from.c } : null;
      const check = inCheck(foe, next), nextCas = { ...cas };
      if (piece.type === 'K') nextCas[t + 'K'] = nextCas[t + 'Q'] = false;
      for (const s of [from, to]) if (s.r % 7 === 0 && s.c % 7 === 0) nextCas[(s.r ? 'w' : 'b') + (s.c ? 'K' : 'Q')] = false;
      const mate = check && !allLegalMoves(foe, next, nextEp, nextCas, true).length;
      out.push(moveToSAN(from, to, piece, cap, m, b, mate, check, promo, ep, cas));
      b = next; t = foe; ep = nextEp; cas = nextCas;
    }
    return out;
  },

  // --- Called by the board ---
  canMove() { return viewIndex === moveHistory.length && (this.now.canMove ? this.now.canMove() : true); },
  // True: the task has dealt with this move
  takesMove(from, to, promo) {
    const t = this.now;
    if (!t?.move) return false;
    const uci = squareToAlg(from.r, from.c) + squareToAlg(to.r, to.c) + (promo ? promo.toLowerCase() : '');
    clearHints();
    this.mark = this.hint = null;
    if (t.move(uci)) this.play(uci);
    window.app.renderAll();
    return true;
  },

  // --- Drawing: at the end of every renderAll ---
  render() {
    const card = document.getElementById('taskCard'), t = this.now, wrap = document.querySelector('.game-wrap');
    const editing = window.app.editorTool === 'edit';
    wrap.classList.toggle('in-task', !!t && window.app.gameState === 'task');
    wrap.classList.toggle('in-analysis', !!t && window.app.gameState === 'analysis' && !editing);
    wrap.classList.toggle('plain-board', !!t?.plain);
    card.style.display = t && !editing ? 'flex' : 'none';
    if (!t) { card.replaceChildren(); return; }
    this.draw();
    const el = s => boardEl.querySelector(`.sq[data-r="${this.sq(s).r}"][data-c="${this.sq(s).c}"]`);
    if (this.hint) el(this.hint)?.classList.add('hinted');
    if (this.mark) {
      const { r, c } = this.sq(this.mark.sq), s = el(this.mark.sq);
      s.insertAdjacentHTML('beforeend', gradeIcon(this.mark.grade, 'on-board'));
      if ((flipped ? 7 - c : c) === 7) s.lastElementChild.classList.add('at-right');
      if ((flipped ? 7 - r : r) === 0) s.lastElementChild.classList.add('at-top');
    }
    document.querySelectorAll('.task-arrow').forEach(a => a.remove());
    this.arrows.forEach(([a, b]) => {
      window.review.arrow(this.sq(a), this.sq(b), GRADES.best.color);
      document.getElementById('arrowOverlay').lastElementChild.setAttribute('class', 'task-arrow');
    });
  },
  // Only the panel
  draw() {
    const t = this.now, card = document.getElementById('taskCard');
    if (!t) return;
    card.innerHTML = `<div class="step-head"><button class="icon-btn" data-do="back" title="Back" aria-label="Back">${window.icon('chevron-left')}</button><h2>${escapeHtml(t.title || '')}</h2>${t.corner ? t.corner() : ''}</div>${t.body ? t.body() : ''}`;
    t.drawn?.(card);
  },

  init() {
    document.getElementById('taskCard').addEventListener('click', e => {
      const b = e.target.closest('[data-do]');
      if (!b || b.disabled || !this.now) return;
      if (b.dataset.do === 'back') this.back();
      else this.now[b.dataset.do]?.(b.dataset.arg, b);
    });
    // Enter or space presses the main button
    document.addEventListener('keydown', e => {
      if (!this.now || !['Enter', ' '].includes(e.key) || document.querySelector('.overlay.show')) return;
      if (e.target.closest('button, input, textarea, select, .board')) return;
      const b = document.querySelector('#taskCard .btn.primary:not(:disabled)');
      if (b) { e.preventDefault(); b.click(); }
    });
  }
};

// 2:05, and tenths at the end: 4.3
const clockText = ms => (ms < 10000 ? (ms / 1000).toFixed(1) : `${Math.floor(Math.ceil(ms / 1000) / 60)}:${String(Math.ceil(ms / 1000) % 60).padStart(2, '0')}`);

// Pieces of a panel
const ui$ = {
  // An icon, a line in bold and a line under it
  say: (icon, title, text = '', extra = '') => `<div class="rv-coach">${icon}<div><b>${title}</b>${text ? `<p>${text}</p>` : ''}</div>${extra}</div>`,
  round: (name, cls = '') => `<span class="rv-ask ${cls}">${window.icon(name)}</span>`,
  btn: (act, label, cls = '', off = false) => `<button class="btn ${cls}" data-do="${act}"${off ? ' disabled' : ''}>${label}</button>`,
  king: side => `<span class="say-piece">${SVG[side + 'K']}</span>`,
  // A row that opens something
  row: (attrs, icon, title, sub = '', end = '') => `<button class="nav-row" ${attrs}>${icon ? `<span class="nav-ic">${window.icon(icon)}</span>` : ''}<span class="nav-text"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${end || window.icon('chevron-right', 'nav-go')}</button>`,
  sideName: c => (c === 'w' ? 'White' : 'Black'),
  meter: (part, whole) => `<i class="meter" style="--p:${whole ? Math.min(100, Math.round(part / whole * 100)) : 0}%"></i>`
};
