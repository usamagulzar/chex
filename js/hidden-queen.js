// --- HIDDEN QUEEN: CHOOSING THE PAWN --------------------------------------------
// Before the first move each player taps one of their pawns. It looks like a pawn to
// everybody else until it makes a move only a queen can make.
Object.defineProperties(window.app, Object.getOwnPropertyDescriptors({
  // Who is choosing now, or null
  get hidingColor() {
    const v = window.variants;
    if (!v.isHidingQueen) return null;
    if (multi.active) return multi.myColor;
    return v.hiddenPicks.w ? 'b' : 'w';
  },

  // On one screen the queen's own squares can't be shown: the other player is looking
  get keepQueenSecret() {
    return window.variants.hiddenQueenEnabled && !multi.active && this.gameState === 'playing' && !over;
  },

  async pickHiddenQueen(r, c) {
    const v = window.variants, color = this.hidingColor, p = board[r][c];
    if (!color || v.hiddenPicks[color] || p?.color !== color || p.type !== 'P') return;
    const square = squareToAlg(r, c);
    const dialog = document.getElementById('confirmOv');
    dialog.classList.toggle('faces-across', this.sitsAcross(color));
    const yes = await window.ui.confirm('It looks like a pawn until it moves like a queen.', { title: `Hide your queen on ${square}?`, ok: 'Hide it' });
    dialog.classList.remove('faces-across');
    if (!yes || this.hidingColor !== color || v.hiddenPicks[color]) return;
    v.hiddenPicks[color] = square;
    if (multi.active) {
      markHiddenQueens({ [color]: square });
      multi.send({ t: 'queen', sq: square });
    } else this.finishHiding();
    this.renderAll();
  },

  finishHiding() {
    const v = window.variants;
    if (!v.hiddenPicks.w || !v.hiddenPicks.b) return;
    markHiddenQueens(v.hiddenPicks);
    v.hidingQueens = false;
    if (window.timer.enabled) window.timer.start(turn);
    if (v.diceChessEnabled) v.rollDice(turn);
  },

  // Online, while not both have chosen
  showHidingState(m) {
    const v = window.variants;
    if (m.setup && this.hidingSetup !== m.id) { this.hidingSetup = m.id; importFen(m.setup, true); }
    if (m.myQueen && !v.hiddenPicks[multi.myColor]) {   // back after a refresh
      v.hiddenPicks[multi.myColor] = m.myQueen;
      markHiddenQueens({ [multi.myColor]: m.myQueen });
    }
  },

  hidingStatus() {
    const color = this.hidingColor;
    if (window.variants.hiddenPicks[color]) return 'Queen hidden. Waiting for opponent…';
    return multi.active ? 'Tap a pawn to hide your queen' : `${color === 'w' ? 'White' : 'Black'}: tap a pawn to hide your queen`;
  }
}));
