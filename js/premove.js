// --- PREMOVES --------------------------------------------------------------------
// While the opponent thinks you can line up one move. It is played the moment it is
// your turn if it is legal then, and dropped if it isn't. Pawns become queens.
// Not offered where you can't know what you may move: Dice Chess, Hand and Brain.
Object.defineProperties(window.app, Object.getOwnPropertyDescriptors({
  premove: null,        // { from, to }
  premoveSel: null,     // the piece picked up for a premove

  get canPremove() {
    const v = window.variants;
    return this.waitingForOpponent && !window.pendingPowerSelection && !v.diceChessEnabled && !v.handAndBrainEnabled
      && document.getElementById('premoveToggle')?.checked !== false;
  },

  clearPremove() {
    const had = this.premove || this.premoveSel;
    this.premove = this.premoveSel = null;
    return !!had;
  },

  // Where a piece could go if nothing stood in its way. The position will change before
  // the premove is played, and in Fog of War this gives nothing away.
  premoveTargets(r, c) {
    const p = board[r][c], out = [];
    if (!p) return out;
    const add = (y, x) => { if (inBounds(y, x) && (y !== r || x !== c) && !out.some(t => t.r === y && t.c === x)) out.push({ r: y, c: x }); };
    const rays = dirs => dirs.forEach(([dy, dx]) => { for (let i = 1; i < 8; i++) add(r + dy * i, c + dx * i); });
    const straight = [[0, 1], [0, -1], [1, 0], [-1, 0]], diagonal = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (const t of [...(p.types || [p.type]), ...(p.hq ? ['Q'] : [])]) {
      if (t === 'R' || t === 'Q') rays(straight);
      if (t === 'B' || t === 'Q') rays(diagonal);
      if (t === 'G') [...straight, ...diagonal].forEach(([dy, dx]) => { for (let i = 2; i < 8; i++) add(r + dy * i, c + dx * i); });
      if (t === 'N') [[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]].forEach(([y, x]) => add(r + y, c + x));
      if (t === 'P') {
        const d = p.color === 'w' ? -1 : 1;
        add(r + d, c); add(r + d, c - 1); add(r + d, c + 1);
        if (r === (p.color === 'w' ? 6 : 1)) add(r + 2 * d, c);
      }
      if (t === 'K') {
        [...straight, ...diagonal].forEach(([y, x]) => add(r + y, c + x));
        const k = castling[p.color + 'K'], q = castling[p.color + 'Q'];
        if (window.variants.chess960Enabled) {
          // Castle by picking your own rook
          if (k) add(r, chess960Setup.rookKFile);
          if (q) add(r, chess960Setup.rookQFile);
        } else {
          if (k) add(r, c + 2);
          if (q) add(r, c - 2);
        }
      }
    }
    return out;
  },

  setPremove(from, to) {
    this.premove = { from, to };
    this.premoveSel = null;
    window.ui.announce(`Premove ${squareToAlg(from.r, from.c)} to ${squareToAlg(to.r, to.c)}`);
    this.renderBoard();
  },

  // A click or key press on a square. Returns true if it picked up a piece.
  premoveTap(r, c) {
    const sel = this.premoveSel;
    if (sel && this.premoveTargets(sel.r, sel.c).some(t => t.r === r && t.c === c)) {
      this.setPremove(sel, { r, c });
      return false;
    }
    const same = sel && sel.r === r && sel.c === c;
    this.clearPremove();
    const mine = board[r][c]?.color === this.myColor;
    if (mine && !same) this.premoveSel = { r, c };
    this.renderBoard();
    return mine && !same;
  },

  premovePointerDown(e) {
    if (viewIndex !== moveHistory.length) { jumpTo(moveHistory.length); return; }
    const from = sqFromXY(e.clientX, e.clientY);
    if (!from || !this.canPremove) return;
    if (e.button === 2) { if (this.clearPremove()) this.renderBoard(); return; }
    if (!this.premoveTap(from.r, from.c)) return;

    // Keep hold of it: it may be a drag. The board can be redrawn under the pointer
    // when the opponent moves, so look the piece up again each time.
    pointerId = e.pointerId;
    const x0 = e.clientX, y0 = e.clientY;
    let dragging = false;
    const pieceEl = () => boardEl.querySelector(`.sq[data-r="${from.r}"][data-c="${from.c}"] .piece`);
    const drop = () => { const el = pieceEl(); if (el) { el.classList.remove('dragging-active'); el.style.transform = ''; } };
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (Math.hypot(dx, dy) > TIMING.DRAG_THRESHOLD_PX) dragging = true;
      const el = dragging && pieceEl();
      if (el) { el.classList.add('dragging-active'); el.style.transform = `translate(${dx}px, ${dy}px)`; }
    };
    const end = ev => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      pointerId = null;
      drop();
      if (!dragging || ev.type === 'pointercancel') return;
      const to = sqFromXY(ev.clientX, ev.clientY);
      if (!to || (to.r === from.r && to.c === from.c)) return;
      if (this.canPremove) {
        const ok = this.premoveTargets(from.r, from.c).some(t => t.r === to.r && t.c === to.c);
        if (ok) this.setPremove(from, to);
        else { this.clearPremove(); this.renderBoard(); }
      } else if (!over && this.isMyTurn() && this.gameState === 'playing') {
        this.playIfLegal(from, to, false);   // the opponent moved while it was in the air
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  },

  playIfLegal(from, to, autoQueen) {
    const piece = board[from.r][from.c];
    if (!piece || piece.color !== turn) return false;
    selectedSquare = { ...from };
    legal = legalMovesForPiece(from.r, from.c, board, enPassantSquare, castling);
    if (this.castleOntoRook(selectedSquare, to.r, to.c)) return true;
    const mv = legal.find(m => m.r === to.r && m.c === to.c);
    clearHints();
    if (!mv) return false;
    if (!this.checkPromo(piece, to.r, to.c, mv)) this.execMove(from.r, from.c, to.r, to.c, mv);
    else if (autoQueen) this.execMove(from.r, from.c, to.r, to.c, mv, 'Q');
    else showPromo(piece.color, p => this.execMove(from.r, from.c, to.r, to.c, mv, p));
    return true;
  },

  // Call after the opponent's move is on the board
  runPremove() {
    const { premove, premoveSel } = this;
    if (!premove && !premoveSel) return;
    if (over || this.waitingForOpponent) { if (over) this.clearPremove(); return; }
    this.clearPremove();
    if (premoveSel) {
      // Picked up but not placed yet: carry on as a normal move
      selectedSquare = premoveSel;
      legal = legalMovesForPiece(premoveSel.r, premoveSel.c, board, enPassantSquare, castling);
      this.renderBoard();
      return;
    }
    this.renderBoard();
    const ply = moveHistory.length;
    // Let the opponent's move show for a moment first
    setTimeout(() => {
      if (over || moveHistory.length !== ply || !this.isMyTurn()) return;
      if (liveState) jumpTo(moveHistory.length);
      if (!this.playIfLegal(premove.from, premove.to, true)) this.renderBoard();
    }, 60);
  }
}));

boardEl.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (window.app.clearPremove()) window.app.renderBoard();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !document.querySelector('.overlay.show') && window.app.clearPremove()) window.app.renderBoard();
});
