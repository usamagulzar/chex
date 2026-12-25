// --- MOVE GRADES -------------------------------------------------------------------
// Turns engine scores into the grades of a game review. No page and no engine in here:
// js/review.js collects the scores, this file judges them (tests: tests/run-tests.js).
//
// A score is { cp } or { mate } from White's side, or { won: 'w' | 'b' } / { draw } once the
// game is over. What counts is how much winning chance a move gives away, not how many
// pawns: a pawn matters in a level game and hardly at all with a queen more.
//   Limits between the grades: the ones Chess.com publishes for its Game Review.
//   The curve, the finer rules and the accuracy: measured on public games with their grades.

const GRADES = {
  brilliant:  { name: 'Brilliant',  says: 'is brilliant',     color: '#19b3a6', mark: '!!' },
  great:      { name: 'Great',      says: 'is a great move',  color: '#4b87e8', mark: '!' },
  best:       { name: 'Best',       says: 'is the best move', color: '#5fae43', mark: 'star' },
  excellent:  { name: 'Excellent',  says: 'is excellent',     color: '#7fb34d', mark: 'check' },
  good:       { name: 'Good',       says: 'is good',          color: '#93a88a', mark: 'dot' },
  book:       { name: 'Book',       says: 'is a book move',   color: '#b08a62', mark: 'book' },
  forced:     { name: 'Forced',     says: 'is forced',        color: '#8b929d', mark: 'arrow' },
  inaccuracy: { name: 'Inaccuracy', says: 'is an inaccuracy', color: '#edb62f', mark: '?!' },
  mistake:    { name: 'Mistake',    says: 'is a mistake',     color: '#ee8836', mark: '?' },
  miss:       { name: 'Miss',       says: 'is a miss',        color: '#f0716a', mark: 'x' },
  blunder:    { name: 'Blunder',    says: 'is a blunder',     color: '#d8352c', mark: '??' }
};
const BAD_GRADES = ['inaccuracy', 'mistake', 'miss', 'blunder'];
const KEY_GRADES = ['brilliant', 'great', 'mistake', 'miss', 'blunder'];
const PIECE_NAMES = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };

const otherSide = c => (c === 'w' ? 'b' : 'w');

// Expected points, 0 to 1, for a lead in centipawns (this browser's Stockfish). Measured on
// 77,696 moves that Chess.com has graded: with this curve their published limits fit.
// Strong players turn a lead into points sooner, as Chess.com says too.
const CHANCES = [[0, 0.5], [50, 0.584], [100, 0.677], [150, 0.774], [200, 0.842], [300, 0.906], [400, 0.943], [600, 0.972], [1100, 0.98], [2500, 0.995], [5000, 1]];
const sharpness = rating => (rating ? Math.max(0.7, Math.min(1.3, 0.7 + (rating - 400) / 2700)) : 0.75);

function curve(points, x) {
  const i = points.findIndex(p => p[0] >= x);
  if (i < 0) return points[points.length - 1][1];
  if (!i) return points[0][1];
  const [x0, y0] = points[i - 1], [x1, y1] = points[i];
  return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
}

function winChance(score, side = 'w', rating) {
  let chance = 0.5;
  if (score.won) chance = score.won === 'w' ? 1 : 0;
  else if (score.mate) chance = score.mate > 0 ? 1 : 0;
  else if (score.cp) {
    const c = curve(CHANCES, Math.abs(score.cp) * sharpness(rating));
    chance = score.cp > 0 ? c : 1 - c;
  }
  return side === 'w' ? chance : 1 - chance;
}
// Moves until `side` mates, or 0
const mateFor = (score, side) => (score.mate && (score.mate > 0) === (side === 'w') ? Math.abs(score.mate) : 0);

// --- Material: what does a capture win once everything on that square is traded? ---
const NO_CASTLING = { wK: false, wQ: false, bK: false, bQ: false };

function capturesOn(b, side, target) {
  const list = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    if (b[r][c]?.color !== side) continue;
    for (const m of legalMovesForPiece(r, c, b, null, NO_CASTLING, true)) {
      const v = b[m.r][m.c];
      if (v && (!target || (m.r === target.r && m.c === target.c))) list.push({ from: { r, c }, to: { r: m.r, c: m.c }, m, takes: v.type, by: b[r][c].type });
    }
  }
  return list;
}
const promoAt = (type, r) => (type === 'P' && (r === 0 || r === 7) ? 'Q' : null);

function exchangeGain(b, cap) {
  const side = b[cap.from.r][cap.from.c].color;
  const next = applyMv(b, cap.from, cap.to, cap.m, promoAt(cap.by, cap.to.r));
  const worth = t => (t === 'K' ? 100 : PIECE_VALUES[t]);
  const back = capturesOn(next, otherSide(side), cap.to).sort((x, y) => worth(x.by) - worth(y.by))[0];
  return worth(cap.takes) - (back ? Math.max(0, exchangeGain(next, back)) : 0);
}

// The best a side can win right now with one capture (not on `except`, not by the piece on `by`)
function bestCapture(b, side, except, by) {
  let best = null;
  for (const cap of capturesOn(b, side)) {
    if (except && cap.to.r === except.r && cap.to.c === except.c) continue;
    if (by && cap.from.r === by.r && cap.from.c === by.c) continue;
    const gain = exchangeGain(b, cap);
    if (!best || gain > best.gain) best = { ...cap, gain };
  }
  return best;
}

// Does this move really give a piece away? Returns the piece, or null.
// `before` and `after` are boards, `mv` = { from, to, took } (took: the type captured, or null).
function sacrificedPiece(before, after, mv, side) {
  const foe = otherSide(side), got = mv.took ? PIECE_VALUES[mv.took] : 0;
  let offer = null;
  for (const cap of capturesOn(after, foe)) {
    if ('PK'.includes(cap.takes)) continue;
    let gain = exchangeGain(after, cap);
    // A piece that throws itself in with a capture: a knight for two pawns is a sacrifice too
    const thrownIn = mv.took && cap.to.r === mv.to.r && cap.to.c === mv.to.c && PIECE_VALUES[cap.takes] - got >= 2;
    const least = thrownIn ? 1 : 2;
    if (gain - got < least) continue;
    // Winning it back somewhere else at once makes it a trade, not a gift. But where the piece
    // threw itself in, what their taking opens up is the point of it (Nxg6, and hxg6 loses the
    // rook on h8), and only what hung anyway counts.
    const regain = thrownIn ? bestCapture(after, side, null, cap.to)
      : bestCapture(applyMv(after, cap.from, cap.to, cap.m, promoAt(cap.by, cap.to.r)), side, cap.to);
    if (regain?.gain >= 2) gain = Math.min(gain, PIECE_VALUES[cap.takes] - regain.gain);
    if (gain - got < least) continue;
    // It was lost anyway: attacked before the move, and nowhere to go
    const moved = cap.to.r === mv.to.r && cap.to.c === mv.to.c;
    if (wasLostAnyway(before, moved ? mv.from : cap.to, side)) continue;
    if (!offer || gain > offer.gain) offer = { type: cap.takes, gain };
  }
  return offer && offer.type;
}

function wasLostAnyway(b, sq, side) {
  const p = b[sq.r][sq.c];
  const hangs = board => capturesOn(board, otherSide(side), sq).some(cap => exchangeGain(board, cap) >= 2);
  if (!p || !hangs(b)) return false;
  return legalMovesForPiece(sq.r, sq.c, b, null, NO_CASTLING, true).every(m => {
    const next = applyMv(b, sq, m, m, null), took = b[m.r][m.c];
    const loses = capturesOn(next, otherSide(side), { r: m.r, c: m.c }).some(cap => exchangeGain(next, cap) - (took ? PIECE_VALUES[took.type] : 0) >= 2);
    return loses;
  });
}

// The search after a move sees further than the one before it. Where the played move turns out
// clearly worse than it looked, the earlier score is put right, from the end of the game back.
function backUpScores(positions, moves) {
  for (let i = moves.length - 1; i >= 0; i--) {
    const p = positions[i], next = positions[i + 1], line = p.lines?.find(l => l.uci === moves[i].uci);
    const found = next.end || next.lines?.[0]?.score;
    if (!line || !found || p.playedScore || winChance(line.score, p.turn) - winChance(found, p.turn) <= 0.05) continue;
    line.score = found;
    p.lines.sort((a, b) => winChance(b.score, p.turn) - winChance(a.score, p.turn));
  }
}

// --- Grades -------------------------------------------------------------------------
// positions[i]: { board, turn, check, legal (how many moves), lines: [{ uci, score }] best first,
//                 end (a score, if the game is over here), playedScore (Dice only) }
// moves[i]:     { from, to, took, promo, uci, book }
// Both may miss `lines` where the engine had no answer: that move gets no grade.
// Mistake, miss or blunder? The rules that fit Chess.com's own grades best:
//   Miss: a chance that was there (their error, or something to take) is let go.
//   Blunder: it loses material, or the game. Mistake: the rest.
function badGrade(p, next, mv, top, { loss, had, has, slip, rating }) {
  const side = p.turn;
  const hangs = (bestCapture(next.board, otherSide(side))?.gain || 0) - (mv.took ? PIECE_VALUES[mv.took] : 0) > 0;
  if (slip) {
    if (had <= 0.35) return hangs && loss > 0.2 ? 'blunder' : 'mistake';
    const worse = had - slip - has > 0.3;   // than before their error
    if ((hangs && (worse || has < 0.1)) || (worse && has < 0.05)) return 'blunder';
    return worse ? 'mistake' : 'miss';
  }
  const at = s => ({ r: 8 - s[1], c: s.charCodeAt(0) - 97 }), from = at(top.uci), to = at(top.uci.slice(2));
  const takes = capturesOn(p.board, side, to).find(x => x.from.r === from.r && x.from.c === from.c);
  if (takes && exchangeGain(p.board, takes) > 0) return hangs && loss > 0.3 ? 'blunder' : loss > 0.2 ? 'miss' : 'mistake';
  // A big loss without losing material yet: Chess.com is milder with strong players
  return loss > (rating > 1500 ? 0.5 : 0.25) || (loss > 0.25 && (hangs || has < 0.02)) ? 'blunder' : 'mistake';
}

function gradeMoves(positions, moves, ratings = {}) {
  const topOf = p => p.end || p.lines?.[0]?.score || null;
  const out = [];
  moves.forEach((mv, i) => {
    const p = positions[i], next = positions[i + 1], side = p.turn, rating = ratings[side];
    const chance = score => winChance(score, side, rating);
    const lines = p.lines || [], top = lines[0], reply = topOf(next);
    const isTop = !!top && top.uci === mv.uci;
    let after = p.playedScore || (isTop && !next.end ? top.score : reply);
    if (!top || !after) { out.push(null); return; }
    const second = lines.find(l => l.uci === mv.uci);
    // Two searches never agree exactly: the kinder one counts
    if (!p.playedScore && second && !next.end && chance(second.score) > chance(after)) after = second.score;

    const had = chance(top.score), has = chance(after);
    const loss = isTop ? 0 : Math.max(0, had - has);
    const g = { loss, cost: isTop ? 0 : moveCost(top.score, after, side), best: top.uci, after: p.playedScore || reply || after, isTop, key: false };
    out.push(g);

    const prev = out[i - 1], slip = prev?.loss >= 0.1 ? prev.loss : 0;
    const other = lines.find(l => l.uci !== mv.uci);
    const otherChance = other ? chance(other.score) : 0;
    const mates = next.end?.won === side;

    if (p.legal === 1) g.grade = 'forced';
    else if (mv.book && loss < 0.1) { g.grade = 'book'; g.cost = 0; }
    else if (isTop || mates) g.grade = 'best';
    else if (loss <= 0.02) g.grade = 'excellent';
    else if (loss <= 0.05) g.grade = 'good';
    else if (loss <= 0.1) g.grade = 'inaccuracy';
    else g.grade = badGrade(p, next, mv, top, { loss, had, has, slip, rating });

    // Close to a limit, or worth a second look: search these deeper
    g.unsure = loss > 0.03 || (isTop && had - otherChance > 0.05) || (reply && Math.abs(chance(reply) - has) > 0.08);

    if (mates || mv.promo || !['best', 'excellent'].includes(g.grade) || p.legal === 1) return;

    // Brilliant: a sound piece sacrifice, by someone who wasn't winning easily without it
    const easy = otherChance >= 0.975 || (mateFor(top.score, side) && other && mateFor(other.score, side));
    if (has >= 0.45 && !easy && !p.check) {
      const gift = sacrificedPiece(p.board, next.board, mv, side);
      if (gift) { g.grade = 'brilliant'; g.gift = gift; g.unsure = true; return; }
    }
    // Great: the only good move, unless it is plain to see (taking back, taking a piece that hangs)
    if (isTop && other && had > 0.35 && had - otherChance >= 0.1 && otherChance < 0.93) {
      const last = moves[i - 1];
      const takesBack = mv.took && last?.took && last.to.r === mv.to.r && last.to.c === mv.to.c;
      const cap = mv.took && capturesOn(p.board, side, mv.to).find(x => x.from.r === mv.from.r && x.from.c === mv.from.c);
      const free = cap && exchangeGain(p.board, cap) >= 2;
      if (!takesBack && !free) g.grade = 'great';
    }
  });
  out.forEach(g => { if (g) g.key = KEY_GRADES.includes(g.grade); });
  return out;
}

// --- Accuracy, 0 to 100 -------------------------------------------------------------
// Chess.com doesn't publish its formula. This one is measured on games with their accuracy:
// every move earns points by the winning chance it costs, a bad one takes points away, and
// the accuracy is the plain average. (Chances here are flatter than the ones for the grades.)
const ACCURACY_PER_CP = 0.0027;
const MOVE_POINTS = [[0, 100], [0.02, 83.5], [0.05, 45.5], [0.1, -4], [0.2, -79], [1, -82]];

function moveCost(best, played, side) {
  const c = s => (s.cp !== undefined && !s.won ? 1 / (1 + Math.exp(-ACCURACY_PER_CP * s.cp)) : winChance(s));
  return Math.max(0, (c(best) - c(played)) * (side === 'w' ? 1 : -1));
}

function gameAccuracy(grades, firstTurn = 'w') {
  const result = {};
  for (const side of ['w', 'b']) {
    const own = grades.filter((g, i) => g && (i % 2 === 0 ? firstTurn : otherSide(firstTurn)) === side);
    // A forced move says nothing about the player
    const chosen = own.filter(g => g.grade !== 'forced'), points = (chosen.length ? chosen : own).map(g => curve(MOVE_POINTS, g.cost));
    result[side] = points.length ? Math.max(0, points.reduce((a, b) => a + b, 0) / points.length) : null;
  }
  return result;
}
