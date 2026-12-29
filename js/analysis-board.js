// --- THE ANALYSIS BOARD --------------------------------------------------------------
// A free board with the engine running: its best lines, the names of known openings, and
// everything from here on: play it out, edit it, copy it.
window.analysisBoard = {
  // fen: the start. line: moves to put on the board, as SAN. pgn: a whole game instead.
  open({ fen, side = 'w', line = [], from = 'stepReview' } = {}) {
    window.task.start(this.make(), from);
    window.task.setBoard(fen, side, 'analysis');
    for (const san of line) if (!this.playSan(san)) break;
    window.openings.load().then(() => window.app.renderAll());
    window.app.renderAll();
  },
  // A move was made on the menu's board: go on from there
  adopt() {
    window.task.start(this.make(), 'stepHome');
    window.app.gameState = 'analysis';
    window.app.noVariants();
    window.openings.load().then(() => window.app.renderAll());
  },
  playSan(san) {
    const clean = s => s.replace(/[+#!?]/g, '');
    for (const m of allLegalMoves(turn, board, enPassantSquare, castling, true)) {
      const uci = squareToAlg(m.from.r, m.from.c) + squareToAlg(m.to.r, m.to.c);
      const promo = board[m.from.r][m.from.c].type === 'P' && m.to.r % 7 === 0 ? (/=([QRBN])/.exec(san)?.[1] || 'Q').toLowerCase() : '';
      if (clean(window.task.san(uci + promo)) === clean(san)) return window.task.play(uci + promo);
    }
    return false;
  },

  make: () => ({
    title: 'Analysis',
    back() {
      // On the way out of the board editor first
      if (window.app.editorTool === 'edit') { window.app.toggleBoardEditor(); return; }
      return true;
    },
    corner() {
      const l = window.analysis.lines[0];
      return `<span class="head-note" id="engineDepth">${l ? `Depth ${l.depth}` : ''}</span>`;
    },
    body: () => `<div class="lines" id="engineLines">${window.analysisBoard.linesHtml()}</div><div class="book" id="bookMoves">${window.analysisBoard.bookHtml()}</div>
      <div class="btn-row analysis-actions">${ui$.btn('bot', 'Play AI from here')}${ui$.btn('paste', 'Paste')}</div>`,
    drawn(el) {
      el.querySelector('#bookMoves').onclick = e => { const b = e.target.closest('[data-san]'); if (b) { window.analysisBoard.playSan(b.dataset.san); window.app.renderAll(); } };
      el.querySelector('#engineLines').onclick = e => { const b = e.target.closest('[data-uci]'); if (b) { window.task.play(b.dataset.uci); window.app.renderAll(); } };
    },
    paste() { document.getElementById('importOv').classList.add('show'); },
    bot() {
      if (!allLegalMoves(turn, board, enPassantSquare, castling, true).length) { window.ui.toast('This game is over.'); return; }
      const app = window.app;
      app.startBotGame(app.chosenBot(), { myColor: turn, clock: { wTime: 0, bTime: 0, wInc: 0, bInc: 0 }, chess960: false, fen: exportCurrentFen() });
    }
  }),

  score(l) { return l.mate !== undefined ? `${l.mate < 0 ? '-' : ''}M${Math.abs(l.mate)}` : (l.cp > 0 ? '+' : '') + (l.cp / 100).toFixed(1); },
  linesHtml() {
    const { lines, currentFen } = window.analysis;
    if (!allLegalMoves(turn, board, enPassantSquare, castling, true).length) return `<div class="line none">${inCheck(turn, board) ? 'Checkmate' : 'Stalemate'}</div>`;
    return Array.from({ length: Math.min(3, allLegalMoves(turn, board, enPassantSquare, castling, true).length) }, (_, i) => {
      const l = currentFen === window.task.fen() && lines[i];
      if (!l) return '<div class="line none">&nbsp;</div>';
      const sans = window.task.sans(l.pv, 10);
      let n = fullMoveNumber, black = turn === 'b', text = '';
      sans.forEach((s, j) => { if (!black) text += `${n}. `; else if (!j) text += `${n}... `; text += s + ' '; if (black) n++; black = !black; });
      return `<button class="line" data-uci="${l.pv[0]}"><span class="rv-eval${(l.mate ?? l.cp) >= 0 ? ' w' : ''}">${this.score(l)}</span><span>${text}</span></button>`;
    }).join('');
  },
  // The engine has something new to say
  linesChanged() {
    const el = document.getElementById('engineLines');
    if (!el || this.waiting) return;
    this.waiting = requestAnimationFrame(() => {
      this.waiting = null;
      if (!el.isConnected) return;
      el.innerHTML = this.linesHtml();
      const l = window.analysis.lines[0];
      if (l) document.getElementById('engineDepth').textContent = `Depth ${l.depth}`;
    });
  },

  // Moves from here that lead to an opening with a name
  bookHtml() {
    const { names } = window.openings;
    if (!names || moveHistory.length > 24) return '';
    const named = (b, side, m) => names[positionKey(boardToFen(applyMv(b, m.from, m.to, m.flags, null), otherSide(side), castling, null))];
    const seen = [];
    for (const m of allLegalMoves(turn, board, enPassantSquare, castling, true)) {
      const hit = named(board, turn, m);
      if (!hit) continue;
      // The more named openings follow, the more it is played
      const after = applyMv(board, m.from, m.to, m.flags, null), side = otherSide(turn);
      const next = allLegalMoves(side, after, null, castling, true).filter(n => named(after, side, n)).length;
      seen.push({ san: window.task.san(squareToAlg(m.from.r, m.from.c) + squareToAlg(m.to.r, m.to.c)), name: hit.slice(4), next });
    }
    return seen.sort((a, b) => b.next - a.next || a.name.length - b.name.length).map(x => `<button data-san="${x.san}" title="${escapeHtml(x.name)}"><b>${x.san}</b>${escapeHtml(x.name)}</button>`).join('');
  }
};
