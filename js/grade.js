// --- MOVE GRADES -------------------------------------------------------------------
// Turns engine scores into the grades of a game review. No page and no engine in here:
// js/review.js collects the scores, this file judges them (tests: tests/run-tests.js).
//
// A score is { cp } or { mate } from White's side, or { won: 'w' | 'b' } / { draw } once the
// game is over. What counts is how much winning chance a move gives away, not how many
// pawns: a pawn matters in a level game and hardly at all with a queen more.
//   Limits between the grades: the ones Chess.com publishes for its Game Review.
//   Winning chance and accuracy: the formulas Lichess publishes (lichess.org/page/accuracy).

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

// 0 to 1: how likely `side` is to win
function winChance(score, side = 'w') {
  let w = 0.5;
  if (score.won) w = score.won === 'w' ? 1 : 0;
  else if (score.mate) w = score.mate > 0 ? 1 : 0;
  else if (!score.draw) w = 1 / (1 + Math.exp(-0.00368208 * score.cp));
  return side === 'w' ? w : 1 - w;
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

// The best a side can win right now with one capture (elsewhere than on `except`)
function bestCapture(b, side, except) {
  let best = null;
  for (const cap of capturesOn(b, side)) {
    if (except && cap.to.r === except.r && cap.to.c === except.c) continue;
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
    if (gain - got < 2) continue;
    // Taking it back somewhere else at once makes it a trade, not a gift
    const next = applyMv(after, cap.from, cap.to, cap.m, promoAt(cap.by, cap.to.r));
    const regain = bestCapture(next, side, cap.to);
    if (regain) gain = Math.min(gain, PIECE_VALUES[cap.takes] - regain.gain);
    if (gain - got < 2) continue;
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
function gradeMoves(positions, moves) {
  const topOf = p => p.end || p.lines?.[0]?.score || null;
  const out = [];
  moves.forEach((mv, i) => {
    const p = positions[i], next = positions[i + 1], side = p.turn;
    const lines = p.lines || [], top = lines[0], reply = topOf(next);
    const isTop = !!top && top.uci === mv.uci;
    let after = p.playedScore || (isTop && !next.end ? top.score : reply);
    if (!top || !after) { out.push(null); return; }
    const second = lines.find(l => l.uci === mv.uci);
    // Two searches never agree exactly: the kinder one counts
    if (!p.playedScore && second && !next.end && winChance(second.score, side) > winChance(after, side)) after = second.score;

    const had = winChance(top.score, side), has = winChance(after, side);
    const loss = isTop ? 0 : Math.max(0, had - has);
    const g = { loss, best: top.uci, after: p.playedScore || reply || after, isTop, key: false };
    out.push(g);

    const prev = out[i - 1], other = lines.find(l => l.uci !== mv.uci);
    const otherChance = other ? winChance(other.score, side) : 0;
    const mates = next.end?.won === side;

    if (p.legal === 1) g.grade = 'forced';
    else if (mv.book && loss < 0.1) g.grade = 'book';
    else if (isTop || mates) g.grade = 'best';
    else if (loss <= 0.02) g.grade = 'excellent';
    else if (loss <= 0.05) g.grade = 'good';
    else if (loss <= 0.1) g.grade = 'inaccuracy';
    else if (loss <= 0.2) g.grade = 'mistake';
    else g.grade = 'blunder';

    // Walking into a quick mate is worse than the numbers say when the game was lost already
    const mated = mateFor(after, otherSide(side));
    if (mated && mated <= 3) g.grade = { inaccuracy: 'mistake', mistake: 'blunder' }[g.grade] || g.grade;

    // Close to a limit, or worth a second look: search these deeper
    g.unsure = loss > 0.03 || (isTop && had - otherChance > 0.1) || (reply && Math.abs(winChance(reply, side) - has) > 0.08);

    // Miss: the opponent slipped and got away with it
    if ((g.grade === 'mistake' || g.grade === 'blunder') && prev && has >= 0.4) {
      const hadBefore = 1 - winChance(topOf(positions[i - 1]) || after, otherSide(side));
      if (prev.loss >= 0.1 && has >= hadBefore - 0.08) g.grade = 'miss';
    }
    if (BAD_GRADES.includes(g.grade) && has >= 0.5 && mateFor(top.score, side) && mateFor(top.score, side) <= 5 && !mateFor(after, side)) g.grade = 'miss';

    if (mates || p.check || mv.promo || !['best', 'excellent'].includes(g.grade) || p.legal === 1) return;

    // Brilliant: a sound piece sacrifice, by someone who wasn't winning easily without it
    const easy = otherChance >= 0.93 || (mateFor(top.score, side) && other && mateFor(other.score, side));
    if (has >= 0.45 && !easy) {
      const gift = sacrificedPiece(p.board, next.board, mv, side);
      if (gift) { g.grade = 'brilliant'; g.gift = gift; g.unsure = true; return; }
    }
    // Great: the only good move, unless it is plain to see (taking back, taking what hangs)
    if (isTop && other && had - otherChance >= 0.15 && has >= 0.4 && otherChance < 0.93) {
      const last = moves[i - 1];
      const takesBack = mv.took && last?.took && last.to.r === mv.to.r && last.to.c === mv.to.c;
      const cap = mv.took && capturesOn(p.board, side, mv.to).find(x => x.from.r === mv.from.r && x.from.c === mv.from.c);
      const free = cap && exchangeGain(p.board, cap) >= 1;
      if (!takesBack && !free) g.grade = 'great';
    }
  });
  out.forEach(g => { if (g) g.key = KEY_GRADES.includes(g.grade); });
  return out;
}

// --- Accuracy, 0 to 100 -------------------------------------------------------------
const moveAccuracy = loss => (loss <= 0 ? 100 : Math.max(0, Math.min(100, 103.1668 * Math.exp(-4.354 * loss) - 3.1669 + 1)));

// chances: White's winning chance at each position. Moves in a wild part of the game weigh more.
function gameAccuracy(chances, grades, firstTurn = 'w') {
  const n = grades.length, size = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const spread = from => {
    const w = chances.slice(from, from + size).map(x => x * 100), avg = w.reduce((a, b) => a + b, 0) / w.length;
    return Math.max(0.5, Math.min(12, Math.sqrt(w.reduce((a, b) => a + (b - avg) ** 2, 0) / w.length)));
  };
  const result = {};
  for (const side of ['w', 'b']) {
    let sum = 0, weights = 0, inverse = 0, count = 0;
    grades.forEach((g, i) => {
      if (!g || (i % 2 === 0 ? firstTurn : otherSide(firstTurn)) !== side) return;
      const acc = moveAccuracy(g.loss), weight = spread(Math.max(0, Math.min(n + 1 - size, i - size + 2)));
      sum += acc * weight; weights += weight; inverse += 1 / Math.max(acc, 1); count++;
    });
    result[side] = count ? (sum / weights + count / inverse) / 2 : null;
  }
  return result;
}
