// --- AN ONLINE GAME ON THE BOARD ---------------------------------------------------
// The server sends the whole game after every change; this puts it on the screen.
// My own moves are shown at once and confirmed (or taken back) when the server answers.
const pgnMoves = pgn => String(pgn).replace(/^\s*\[[^\]]*\]\s*$/gm, '').replace(/\{[^}]*\}/g, ' ')
  .split(/\s+/).filter(t => t && !/^\d+\.+$/.test(t));
if (typeof module !== 'undefined') module.exports = { pgnMoves };

const nameOf = n => n.charAt(0).toUpperCase() + n.slice(1);

Object.assign(window.app, {
  onServerGame(m) {
    const first = this.onlineGame !== m.id;
    if (first) {
      if (m.result) return;   // resuming a finished game: checkAndRestoreSession says so
      this.beginOnlineGame(m);
    }
    if (over) return;

    // My last move is still on its way: this message is older than my board
    const p = multi.pendingMove;
    if (p && m.n === p.n && !m.no && !m.result) { this.renderStatus(); return; }
    if (p && m.result) this.closePowerSelect();
    multi.pendingMove = null;

    const moved = m.n !== this.onlinePly;
    this.onlinePly = m.n;
    if (!m.started) m.variants.hiddenQueenEnabled ? this.showHidingState(m) : this.showDraftState(m);
    else {
      const wasDrafting = window.variants.draftEnabled;
      if (wasDrafting) {
        window.variants.draftEnabled = false;
        if (!first) alert('Draft completed! The battle begins.');
      }
      // Which hidden queens I know of: my own, one that showed itself, both at the end
      const queens = /\[HiddenQueens [^\]]*\]/.exec(m.pgn || '')?.[0] || '';
      if (m.fog) this.showFogGame(m, moved && !first);
      else if (first || wasDrafting || m.no || queens !== this.queensKnown || pgnMoves(m.pgn).join(' ') !== moveHistory.map(x => x.san).join(' ')) {
        const inStep = !first && !wasDrafting && !m.no && queens === this.queensKnown;
        if (!inStep || !this.playRemoteMove(m)) this.onRemoteMove(m.pgn, moved && !first);
        this.queensKnown = queens;
      }
      window.variants.allowedDiceTypes = m.dice || [];
      window.variants.brainSuggestedPiece = m.brain;
    }

    this.showServerClock(m);
    if (m.result) { this.endOnlineGame(m); return; }
    this.showOffer(m);
    if (m.started && window.variants.handAndBrainEnabled && !m.brain && !m.fog && turn === multi.myColor && this.brainAsked !== m.v) {
      this.brainAsked = m.v;
      window.variants.askBrain(type => multi.send({ t: 'brain', n: m.n, p: type }));
    }
    this.saveSessionState();
    this.renderAll();
    if (moved) this.runPremove();
  },

  // The opponent's move on my board as it is: much faster than reading the whole game again.
  // Returns false if it doesn't fit; then the whole game is read.
  playRemoteMove(m) {
    const mv = m.last, sans = pgnMoves(m.pgn);
    if (!mv || mv.powers || liveState || viewIndex !== moveHistory.length || turn === multi.myColor || sans.length !== moveHistory.length + 1) return false;
    if (!moveHistory.every((x, i) => x.san === sans[i])) return false;
    const at = s => [8 - Number(s[1]), s.charCodeAt(0) - 97], [r, c] = at(mv.from), [tr, tc] = at(mv.to);
    const flags = legalMovesForPiece(r, c, board, enPassantSquare, castling, true).find(f => f.r === tr && f.c === tc && !!f.castle === mv.castle);
    if (!flags || board[r][c].color !== turn) return false;
    window.variants.allowedDiceTypes = mv.dice || [];
    if (this.undoPending) this.resetUndoButton();
    this.execMoveDirect(r, c, tr, tc, flags, mv.promo);
    return moveHistory[moveHistory.length - 1].san === sans[sans.length - 1];
  },

  beginOnlineGame(m) {
    this.onlineGame = m.id;
    this.onlinePly = null;
    this.brainAsked = this.offerSeen = this.queensKnown = this.hidingSetup = null;
    multi.active = true;
    multi.myColor = m.me;
    multi.opponentId = m.names[m.me === 'w' ? 'b' : 'w'];
    multi.lastMatchVariants = m.variants;
    multi.lastClockConfig = m.clock;
    this.onChallengeAccepted({ yourColor: m.me, variants: m.variants, clockConfig: m.clock });
    this.activeGameId = m.id;   // the same id as in the online history
    window.ui.showStep('stepGame');
  },

  showDraftState(m) {
    const me = multi.myColor, { draftLocked } = window.variants;
    if (m.locked[me] && !draftLocked[me] && m.myArmy) {
      this.applyDraftFen(me, m.myArmy);   // back after a refresh
      window.variants.draftPointsLeft[me] = board.flat().filter(p => p && p.color === me)
        .reduce((left, p) => left - window.variants.getPieceCost(p.type), window.variants.DRAFT_BUDGET);
    }
    window.variants.draftLocked = { ...m.locked };
  },

  // Fog of War: the server sends only what I can see, for every position so far
  showFogGame(m, sound) {
    const f = m.fog, me = multi.myColor;
    if (f.startFen && !this.fogSetup) { importFen(f.startFen, true); this.fogSetup = { ...chess960Setup }; }
    const setup = this.fogSetup || { kingFile: 4, rookKFile: 7, rookQFile: 0 };
    window.variants.hidingQueens = false;
    const states = f.boards.map((b, i) => ({
      board: [0, 1, 2, 3, 4, 5, 6, 7].map(r => [0, 1, 2, 3, 4, 5, 6, 7].map(c => {
        const ch = b.board[r * 8 + c], type = ch.toUpperCase();
        if (ch === '.') return null;
        const p = { color: ch === type ? 'w' : 'b', type, types: b.extra[r * 8 + c] ? b.extra[r * 8 + c].split('') : [type] };
        if (b.queen === r * 8 + c) p.hq = true;   // my hidden one
        return p;
      })),
      turn: i % 2 ? 'b' : 'w',
      castling: { wK: false, wQ: false, bK: false, bQ: false, [me + 'K']: f.castling.K, [me + 'Q']: f.castling.Q },
      enPassantSquare: null, halfMoveClock: 0, fullMoveNumber: Math.floor(i / 2) + 1,
      lastMove: b.last, dice: [], chess960Setup: setup,
      fogView: { seen: new Set(b.seen.map(s => `${s >> 3},${s & 7}`)), legal: [] }
    }));
    const now = states.pop();
    now.fogView.legal = f.legal.map(l => ({ from: l.from, r: l.to >> 3, c: l.to & 7, ...l.flags }));
    restoreState(now);
    boardHistory = states;
    moveHistory = f.moves.map(x => ({ ...x }));
    viewIndex = moveHistory.length;
    liveState = null;
    clearHints();
    if (this.undoPending) this.resetUndoButton();
    if (sound && turn === me) window.audio.playSound('move');
  },

  showServerClock(m) {
    const { timer } = window;
    if (!m.time || !timer.enabled) return;
    timer.stop();
    timer.whiteTime = m.time.w;
    timer.blackTime = m.time.b;
    if (m.side && !window.pendingPowerSelection) timer.start(m.side, m.at);   // counted from when the server wrote it
    timer.render();
  },

  showOffer(m) {
    const o = m.offer, was = this.offerSeen;
    this.offerSeen = o && { ...o, n: m.n };
    if (o && o.by !== multi.myColor) {
      if (this.pendingProposal !== o.type) this.showProposal(o.type, { plies: o.plies, ply: m.n });
      return;
    }
    if (this.pendingProposal) this.closeProposal();
    if (o) return;
    if (was && was.by === multi.myColor && was.n === m.n) {
      alert(was.type === 'draw' ? 'Opponent declined the draw offer.' : 'Opponent declined your undo request.');
    }
    if (m.no === 'already declined') alert('They have said no a few times. Make a move before you ask again.');
    if (this.undoPending) this.resetUndoButton();
  },

  endOnlineGame(m) {
    const { why, winner } = m.result, won = winner === multi.myColor;
    const them = nameOf(multi.opponentId), me = nameOf(multi.peerId);
    const [title, sub] = {
      king: [m.text, 'King Captured'],
      mate: [m.text, 'by checkmate'],
      stalemate: ['Draw', 'Stalemate'],
      50: ['Draw', '50-move rule'],
      repetition: ['Draw', 'Threefold repetition'],
      material: ['Draw', 'Insufficient material'],
      agreed: ['Draw', 'By agreement'],
      time: [`${won ? me : them} Wins!`, 'Won on time'],
      'time-material': ['Draw', 'Time out vs insufficient material'],
      resign: won ? ['You win!', `${them} Resigned`] : ['Opponent wins!', `${me} resigned`],
      left: won ? ['You win!', `${them} left the game`] : ['Opponent wins!', 'You were away too long'],
      aborted: ['Game Aborted', 'No result recorded.']
    }[why];
    over = true;
    this.isReviewMode = true;
    window.timer.stop();
    this.closeProposal();
    this.closePowerSelect();
    this.clearPremove();
    if (this.undoPending) this.resetUndoButton();
    document.getElementById('resultTitle').textContent = title;
    document.getElementById('resultSub').textContent = sub;
    document.getElementById('resultBanner').classList.add('show');
    window.audio.playSound('end');
    if (why !== 'aborted') this.saveGameToHistory(m.text);
    this.clearSessionState();
    multi.leaveLine();
    this.renderAll();
  },

  closePowerSelect() {
    window.pendingPowerSelection = null;
    document.getElementById('powerSelectOverlay').classList.remove('show');
  },

  onPlayedElsewhere() {
    over = true;
    window.timer.stop();
    document.getElementById('resultTitle').textContent = 'Playing in another tab';
    document.getElementById('resultSub').textContent = 'This game was opened somewhere else.';
    this.renderAll();
    alert('This game was opened in another tab or window, so it goes on there.');
  },

  // --- After a refresh ---
  async checkAndRestoreSession() {
    let id;
    try { id = JSON.parse(sessionStorage.getItem('chessology_session')).gameId; } catch (e) { /* none */ }
    if (!id) return;
    const resume = await window.ui.confirm('You were in an online game. Reconnect and keep playing?', { title: 'Resume your game?', ok: 'Resume', cancel: 'Leave it' });
    if (!resume) { this.clearSessionState(); return; }
    this.localReset(null, { keepSession: true });
    this.onlineGame = null;
    const m = await Promise.race([multi.joinGame(id), new Promise(r => setTimeout(r, 15000, 'slow'))]);
    if (m === 'slow') { alert("Still trying to reach the game server. The game comes back as soon as it answers."); return; }
    if (!m || m.result) {
      this.clearSessionState();
      multi.cleanupGame();
      alert(m ? `This game already ended: ${m.text}` : 'That game is no longer there.');
    }
  }
});
