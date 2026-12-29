// Engine tests. Run from the project folder:  node tests/run-tests.js
// No packages needed. Loads js/engine.js and js/variants.js in a sandbox with a fake `window`.
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let failures = 0, passes = 0;

function sandbox() {
  const ctx = { console: { log() {}, warn() {}, error() {} }, alert: () => {}, document: { getElementById: () => null } };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['js/engine.js', 'js/variants.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}
const run = (ctx, code) => vm.runInContext(code, ctx);

function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { passes++; console.log(`  ok   ${name}`); }
  else { failures++; console.log(`  FAIL ${name}\n       expected ${JSON.stringify(expected)}\n       got      ${JSON.stringify(actual)}`); }
}

// --- Perft: counts every legal move sequence to a depth and compares with known values ---
const PERFT = `
function perft(b, col, ep, cas, d) {
  const ms = allLegalMoves(col, b, ep, cas, true);
  let n = 0;
  for (const m of ms) {
    const p = b[m.from.r][m.from.c];
    const promoting = p.type === 'P' && (m.to.r === 0 || m.to.r === 7);
    for (const promo of promoting ? ['Q', 'R', 'B', 'N'] : [null]) {
      if (d === 1) { n++; continue; }
      const nb = applyMv(b, m.from, m.to, m.flags, promo);
      const nc = { ...cas };
      if (p.type === 'K') { if (col === 'w') { nc.wK = nc.wQ = false; } else { nc.bK = nc.bQ = false; } }
      for (const s of [m.from, m.to]) {
        if (s.r === 7 && s.c === 7) nc.wK = false; if (s.r === 7 && s.c === 0) nc.wQ = false;
        if (s.r === 0 && s.c === 7) nc.bK = false; if (s.r === 0 && s.c === 0) nc.bQ = false;
      }
      const nep = m.flags.dp ? { r: (m.from.r + m.to.r) / 2, c: m.from.c } : null;
      n += perft(nb, col === 'w' ? 'b' : 'w', nep, nc, d - 1);
    }
  }
  return n;
}`;
console.log('Perft (move generation)');
for (const [name, fen, depth, expected] of [
  ['start position d3', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 3, 8902],
  ['kiwipete d2 (castling, pins)', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 2, 2039],
  ['position 3 d4 (en passant, checks)', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
  ['position 4 d3 (promotions)', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
]) {
  const ctx = sandbox();
  run(ctx, PERFT);
  run(ctx, `importFen(${JSON.stringify(fen)}, true)`);
  check(name, run(ctx, `perft(realBoard, turn, enPassantSquare, castling, ${depth})`), expected);
}

// --- PGN import ---
console.log('PGN import');
const sans = (ctx) => run(ctx, 'realMoveHistory.map(m => m.san)');
{
  const ctx = sandbox();
  run(ctx, `importPgn('[FEN "8/4P3/8/8/8/8/k7/4K3 w - - 0 1"]\\n1. e8=Q Kb2 2. Qe2+ *')`);
  check('promotion is imported', sans(ctx), ['e8=Q', 'Kb2', 'Qe2+']);
}
{
  const ctx = sandbox();
  run(ctx, `importPgn('1. e4! e5?! 2. Nf3 $1 Nc6 3. Bb5 {Ruy Lopez} a6 *')`);
  check('annotations, NAGs and comments are ignored', sans(ctx), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
}
{
  const ctx = sandbox();
  run(ctx, `importPgn('1. e4 e5 (1... c5 2. Nc3 (2. Nf3 d6)) 2. Nf3 Nc6 *')`);
  check('variations are skipped, main line kept', sans(ctx), ['e4', 'e5', 'Nf3', 'Nc6']);
}
{
  const ctx = sandbox();
  run(ctx, `importPgn('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0 Nf6 *')`);
  check('castling written with zeros', sans(ctx)[6], 'O-O');
}
{
  const ctx = sandbox();
  run(ctx, `importPgn('1. e4 e5 2. Nf3 Nc6 *')`);
  run(ctx, `importPgn('1. e4 e5 2. Ke3 *')`);
  check('an illegal move is refused and the previous game is kept', sans(ctx), ['e4', 'e5', 'Nf3', 'Nc6']);
}
{
  const ctx = sandbox();
  run(ctx, `variants.identityTheftEnabled = true; variants.identityTheftMode = 'append'; window.app = { gameState: 'playing' };`);
  run(ctx, `importPgn('[Variant "Identity Theft (append)"]\\n1. e4 d5 2. exd5 {Powers: Q,N} *')`);
  check('Identity Theft trimmed powers survive a replay', run(ctx, 'realBoard[3][3].types'), ['Q', 'N']);
}

// --- Fog of War: game logic must use the full board ---
console.log('Fog of War');
{
  const ctx = sandbox();
  run(ctx, `initBoard(INIT_FEN); window.app = { gameState: 'playing' }; window.multi = { active: true, myColor: 'w' }; variants.fogOfWarEnabled = true;`);
  run(ctx, `board = applyMv(board, { r: 6, c: 4 }, { r: 4, c: 4 }, { dp: true })`);
  check('hidden pieces stay on the board after a move', run(ctx, `realBoard.flat().filter(p => p && p.color === 'b').length`), 16);
  check('opponent still has 20 moves (no false stalemate)', run(ctx, `allLegalMoves('b', board, null, castling, true).length`), 20);
}

// --- Flag fall with insufficient material ---
console.log('Timeout rules');
{
  const ctx = sandbox();
  const can = (fen, color) => { run(ctx, `importFen(${JSON.stringify(fen)}, true)`); return run(ctx, `canStillMate('${color}', realBoard)`); };
  check('lone king cannot mate', can('8/8/8/4k3/8/8/8/4K2R w - - 0 1', 'b'), false);
  check('K+N vs lone K cannot mate', can('8/8/8/4k3/8/8/8/4KN2 w - - 0 1', 'w'), false);
  check('K+N vs K+P can mate (helpmate)', can('8/8/8/4k3/4p3/8/8/4KN2 w - - 0 1', 'w'), true);
  check('K+R can mate', can('8/8/8/4k3/8/8/8/4K2R w - - 0 1', 'w'), true);
}

// --- FEN validation ---
console.log('FEN validation');
{
  const ctx = sandbox();
  check('normal FEN accepted', run(ctx, `isValidFen(INIT_FEN, true)`), true);
  check('pawn on last rank rejected (strict)', run(ctx, `isValidFen('P3k3/8/8/8/8/8/8/4K3 w - - 0 1', true)`), false);
  check('side not to move in check rejected (strict)', run(ctx, `isValidFen('4k3/8/8/8/8/8/8/4K2R w - - 0 1', true) && isValidFen('4k3/4R3/8/8/8/8/8/4K3 w - - 0 1', true)`), false);
  check('initBoard ignores the fields after the placement', run(ctx, `initBoard(INIT_FEN); realBoard.flat().length`), 64);
  check('two white kings rejected', run(ctx, `isValidFen('4k3/8/8/8/8/8/8/3KK3 w - - 0 1')`), false);
}

// --- Online sync: reading the moves out of the server's PGN ---
console.log('Online sync');
{
  global.window = { app: {} };
  const { pgnMoves } = require('../js/online.js');
  delete global.window;
  check('no moves yet', pgnMoves('[Event "Online Game"]\n[FEN "8/8/8/8/8/8/8/8 w - - 0 1"]\n\n').length, 0);
  check('moves without numbers and comments', pgnMoves('[Event "x"]\n\n1. e4 {Dice: P,N} e5 2. Nxf3=NB+ {Powers: N,B}').join(' '), 'e4 e5 Nxf3=NB+');
}

// --- Hidden Queen and Grasshopper in saved games ---
console.log('Hidden Queen and Grasshopper');
{
  const ctx = sandbox();
  run(ctx, `importPgn('[Variant "Hidden Queen"]\\n[HiddenQueens "d2 e7"]\\n1. d4 a6 2. Qd4d6 Qe7g5 *')`);
  check('hidden queens are replayed', sans(ctx), ['d4', 'a6', 'Qd4d6', 'Qe7g5']);
  check('and become queens', run(ctx, `realBoard[2][3].type + realBoard[3][6].type`), 'QQ');
  run(ctx, `importPgn('[Variant "Grasshopper"]\\n[FEN "' + GRASSHOPPER_FEN + '"]\\n1. Gdd4 Gdd5 2. Gxd6 *')`);
  check('grasshopper game is replayed', sans(ctx), ['Gdd4', 'Gdd5', 'Gxd6']);
  run(ctx, `importPgn('[FEN "8/4P3/8/8/8/8/k7/4K3 w - - 0 1"]\\n1. e8=G *')`);
  check('promotion to a grasshopper', run(ctx, 'realBoard[0][4].type'), 'G');
  run(ctx, `importPgn('[Variant "Grasshopper"]\\n[Variant "Identity Theft (append)"]\\n[FEN "4k3/8/8/3g4/8/2N5/8/4K3 w - - 0 1"]\\n1. Nxd5=NG *')`);
  check('a knight that takes a grasshopper is both', run(ctx, 'realBoard[3][3].types.join("")') + sans(ctx), 'NGNxd5=NG');
  run(ctx, `window.app = { gameState: 'analysis' }`);
  run(ctx, `importPgn('[Variant "Identity Theft (steal)"]\\n[FEN "p3k3/8/1N6/8/8/8/8/4K3 w - - 0 1"]\\n1. Nxa8=Q *')`);
  check('stealing a pawn on the last rank promotes', run(ctx, 'realBoard[0][0].type'), 'Q');
}

// --- Computer opponents ---
console.log('Offline files');
{
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const sw = read('sw.js');
  const missing = [...read('index.html').matchAll(/<script src="(js\/[^"]+)"/g)].map(m => m[1]).filter(f => !sw.includes(`'${f}'`));
  check('every script of the page is in the service worker list', missing, []);
}

console.log('Rules text');
{
  const { gameRules } = require('../js/rules.js');
  const titles = (v, o) => gameRules(v, o).map(s => s.title);
  check('standard', titles({}), ['Standard chess']);
  check('every variant is explained', ['draftEnabled', 'chess960Enabled', 'grasshopperEnabled', 'hiddenQueenEnabled', 'fogOfWarEnabled', 'diceChessEnabled', 'handAndBrainEnabled', 'identityTheftEnabled'].every(k => titles({ [k]: true }).length >= 2), true);
  check('a mix gets its own section', titles({ diceChessEnabled: true, identityTheftEnabled: true }), ['Dice', 'Identity Theft', 'Together', 'Winning']);
  const text = JSON.stringify(gameRules({ fogOfWarEnabled: true, diceChessEnabled: true }));
  check('fog is won by taking the king', text.includes('Capture the king') && !text.includes('Checkmate wins') && !text.includes('In check'), true);
}

console.log('Computer opponents');
{
  const { BOTS, BOT_LINES, weakLevel, pickWeakMove } = require('../js/bots.js');
  check('bots go from weakest to strongest', BOTS.every((b, i) => !i || b.elo > BOTS[i - 1].elo), true);
  check('weak levels get steadier as the rating rises', [250, 500, 700, 900, 1100, 1300].every((e, i, a) => !i || weakLevel(e).noise <= weakLevel(a[i - 1]).noise), true);
  // Play every opening line through the real move generator
  const ctx = sandbox();
  run(ctx, `function playLine(line) {
    initBoard(INIT_FEN);
    let b = realBoard, t = 'w', ep = null;
    const all = { wK: true, wQ: true, bK: true, bQ: true };
    for (const uci of line.split(' ')) {
      const m = allLegalMoves(t, b, ep, all, true)
        .find(x => squareToAlg(x.from.r, x.from.c) + squareToAlg(x.to.r, x.to.c) === uci);
      if (!m) return uci;
      b = applyMv(b, m.from, m.to, m.flags, null);
      ep = m.flags.dp ? { r: (m.from.r + m.to.r) / 2, c: m.from.c } : null;
      t = t === 'w' ? 'b' : 'w';
    }
    return null;
  }`);
  const illegal = Object.entries(BOT_LINES).filter(([, line]) => run(ctx, `playLine(${JSON.stringify(line)})`)).map(([name]) => name);
  check('every opening line is legal', illegal, []);
  const moves = [{ uci: 'a2a3', cp: -900, piece: 'P' }, { uci: 'd1h5', cp: 2990, piece: 'Q' }];
  let best = 0;
  for (let i = 0; i < 200; i++) if (pickWeakMove(moves, 1300, null) === 'd1h5') best++;
  check('a 1300 bot nearly always takes a winning move', best > 180, true);
}

// --- Opening names ---
console.log('Opening names');
{
  const names = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'openings.json'), 'utf8'));
  const { positionKey } = require('../js/openings.js');
  check('Italian Game is recognised', names[positionKey('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3')], 'C50 Italian Game');
}


// --- Game review: grades, sacrifices and accuracy (js/grade.js) ---
{
  const ctx = sandbox();
  vm.runInContext(fs.readFileSync(path.join(root, 'js/grade.js'), 'utf8'), ctx);
  run(ctx, `
    const at = s => ({ r: 8 - s[1], c: 'abcdefgh'.indexOf(s[0]) });
    const boardOf = fen => { importFen(fen, true); return cloneBoard(realBoard); };
    // One move, from the position before it. scores: [best move, its score, second move, its score], reply: the score after
    function gradeOf(fen, mv, scores, reply, extra = {}) {
      const before = boardOf(fen), side = turn, from = at(mv.slice(0, 2)), to = at(mv.slice(2, 4));
      const took = before[to.r][to.c] ? before[to.r][to.c].type : null;
      const after = applyMv(before, from, to, {}, null);
      const pos = { board: before, turn: side, check: false, legal: 20, lines: [{ uci: scores[0], score: scores[1] }, { uci: scores[2], score: scores[3] }] };
      return gradeMoves([pos, { board: after, turn: otherSide(side), lines: [{ uci: 'a1a1', score: reply }] }], [{ from, to, took, promo: null, uci: mv, ...extra }])[0].grade;
    }`);
  const Q = '4k3/pp3ppp/8/8/8/8/PP3PPP/3QK3 w - - 0 1', cp = n => `{ cp: ${n} }`;
  const grade = (fen, mv, best, bestScore, second, secondScore, reply, extra = '') => run(ctx, `gradeOf('${fen}', '${mv}', ['${best}', ${bestScore}, '${second}', ${secondScore}], ${reply}${extra && ', ' + extra})`);
  check('review: best move', grade(Q, 'd1d5', 'd1d5', cp(30), 'd1d4', cp(25), cp(30)), 'best');
  check('review: excellent', grade(Q, 'd1d5', 'd1d4', cp(30), 'd1d3', cp(25), cp(20)), 'excellent');
  check('review: good', grade(Q, 'd1d5', 'd1d4', cp(30), 'd1d3', cp(25), cp(5)), 'good');
  check('review: inaccuracy', grade(Q, 'd1d5', 'd1d4', cp(30), 'd1d3', cp(25), cp(-20)), 'inaccuracy');
  check('review: mistake', grade(Q, 'd1d5', 'd1d4', cp(30), 'd1d3', cp(25), cp(-60)), 'mistake');
  check('review: blunder', grade(Q, 'd1d5', 'd1d4', cp(30), 'd1d3', cp(25), '{ mate: -5 }'), 'blunder');
  check('review: the same pawns matter less when winning', grade(Q, 'd1d5', 'd1d4', cp(1500), 'd1d3', cp(1400), cp(1100)), 'excellent');
  check('review: a slower win than the mate that was there is still good', grade(Q, 'd1d5', 'd1d4', '{ mate: 2 }', 'd1d3', cp(900), cp(800)), 'good');
  check('review: the only good move is great', grade(Q, 'd1d5', 'd1d5', cp(200), 'd1d4', cp(-100), cp(200)), 'great');
  check('review: book', grade(Q, 'd1d5', 'd1d4', cp(30), 'd1d3', cp(25), cp(10), '{ book: true }'), 'book');
  const GIFT = '4k3/ppp2ppp/8/3p4/8/8/PPP2PPP/3QK2R w - - 0 1';
  check('review: a queen for a pawn that works is brilliant', grade('3rk3/ppp2ppp/8/3p4/8/8/PPP2PPP/3QK2R w - - 0 1', 'd1d5', 'd1d5', cp(200), 'd1d4', cp(50), cp(200)), 'brilliant');
  check('review: no gift, not brilliant', grade(GIFT, 'd1d5', 'd1d5', cp(200), 'd1d4', cp(150), cp(200)), 'best');
  check('review: not brilliant when winning easily anyway', grade('3rk3/ppp2ppp/8/3p4/8/8/PPP2PPP/3QK2R w - - 0 1', 'd1d5', 'd1d5', cp(1500), 'd1d4', cp(1200), cp(1500)), 'best');
  check('review: an even queen trade is no sacrifice', grade('3qk3/ppp2ppp/8/8/8/8/PPP2PPP/3QK2R w - - 0 1', 'd1d8', 'd1d8', cp(100), 'd1d4', cp(50), cp(100)), 'best');
  // A real game (Chess.com's review of it: Nxg6 brilliant): the pawn that takes the knight opens the h-file
  check('review: a knight that throws itself in, with the rook behind the pawn', grade('rnb1kbnr/ppp1p2p/4qpp1/4N2Q/4pP2/2N5/PPPP2PP/R1B1KB1R w KQkq - 2 7', 'e5g6', 'e5g6', cp(200), 'h5h4', cp(-250), cp(190)), 'brilliant');
  check('review: a deeper look after the move corrects the score before it', run(ctx, `(() => {
    const ps = [{ turn: 'b', lines: [{ uci: 'f6d7', score: { cp: 233 } }, { uci: 'e6d7', score: { cp: 724 } }] }, { turn: 'w', lines: [{ uci: 'b3b8', score: { mate: 2 } }] }];
    backUpScores(ps, [{ uci: 'f6d7' }]); return ps[0].lines.map(l => l.uci); })()`), ['e6d7', 'f6d7']);
  // Forced moves don't count, a bad move takes points away
  check('review: accuracy of a perfect and a poor side', run(ctx, `(() => { const g = [0, 0.3, 0, 0.05, 0, 0].map((cost, i) => ({ cost, grade: i === 5 ? 'forced' : 'best' })); const a = gameAccuracy(g); return [a.w, a.b]; })()`), [100, 0]);
  check('review: accuracy is the average of the moves', run(ctx, `(() => { const g = [0, 0, 0.05, 0].map(cost => ({ cost, grade: 'good' })); return gameAccuracy(g); })()`), { w: 74.5, b: 100 });
}

// --- Puzzles, progress, imported games, training ---
{
  const { mergeProgress, freshProgress, dayStreak, newRating } = require('../js/progress.js');
  const { bandOf, readPuzzles, THEME_NAMES } = require('../js/puzzles.js');
  const { fromChessCom, gameMatches } = require('../js/games.js');
  const { knightMoves } = require('../js/train.js');
  const day = n => new Date(2026, 11, n, 9);
  check('progress: days in a row, today still open', dayStreak({ '2026-12-28': 2, '2026-12-27': 1, '2026-12-25': 4 }, day(29)), 2);
  check('progress: a missed day ends the streak', dayStreak({ '2026-12-26': 2 }, day(29)), 0);
  check('progress: rating goes up for a harder puzzle', newRating(1000, 1400, true, 50) > 1015 && newRating(1000, 1400, false, 50) >= 998, true);
  const a = { ...freshProgress(), at: 1, rating: 1100, days: { x: 3 }, best: { rush3: 9 }, seen: ['1', '2'], missed: [{ id: '2' }, { id: '3' }], themes: { fork: [3, 4] } };
  const b = { ...freshProgress(), at: 2, rating: 1200, days: { x: 1, y: 2 }, best: { rush3: 5 }, seen: ['3'], missed: [], themes: { fork: [1, 2], pin: [1, 1] } };
  const m = mergeProgress(a, b);
  check('progress: two devices put together', [m.rating, m.days, m.best.rush3, m.seen, m.missed.map(p => p.id), m.themes], [1200, { x: 3, y: 2 }, 9, ['1', '2', '3'], ['2'], { fork: [3, 4], pin: [1, 1] }]);
  check('progress: the order does not matter', mergeProgress(b, a), m);

  const dir = path.join(root, 'data/puzzles'), index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
  check('puzzles: every theme has puzzles', Object.keys(THEME_NAMES).filter(t => !index.counts[t]?.some(Boolean)), []);
  let wrong = 0, bad = 0;
  const ctx = sandbox();
  for (const [theme, counts] of Object.entries(index.counts)) counts.forEach((n, band) => {
    if (!n) return;
    const list = readPuzzles(fs.readFileSync(path.join(dir, `${theme}-${band}.txt`), 'utf8'), index.codes);
    if (list.length !== n || list.some(p => bandOf(p.rating) !== band || (theme !== 'mix' && !p.themes.includes(theme)))) wrong++;
    // One puzzle of each file played through: every move must be legal here
    ctx.p = list[Math.floor(n / 2)];
    if (!run(ctx, `(() => { importFen(p.fen + ' 0 1', true); let b = cloneBoard(realBoard), t = turn, ep = enPassantSquare, cas = { ...castling };
      return p.moves.every(u => { const at = s => ({ r: 8 - s[1], c: 'abcdefgh'.indexOf(s[0]) }), f = at(u.slice(0, 2)), to = at(u.slice(2, 4));
        const mv = allLegalMoves(t, b, ep, cas, true).find(m => m.from.r === f.r && m.from.c === f.c && m.to.r === to.r && m.to.c === to.c);
        if (!mv) return false;
        b = applyMv(b, f, to, mv.flags, u[4] ? u[4].toUpperCase() : null); ep = mv.flags.dp ? { r: (f.r + to.r) / 2, c: f.c } : null; t = t === 'w' ? 'b' : 'w'; return true; }); })()`)) bad++;
  });
  check('puzzles: files hold what they say', wrong, 0);
  check('puzzles: solutions are legal', bad, 0);

  const g = fromChessCom({ url: 'u', pgn: 'x', time_class: 'blitz', time_control: '180+2', end_time: 1, eco: 'https://www.chess.com/openings/Sicilian-Defense-2.Nf3-d6', white: { username: 'Ann', rating: 900, result: 'resigned' }, black: { username: 'Bob', rating: 950, result: 'win' } }, 'ann');
  check('games: a Chess.com game', [g.mine, g.result, g.them.name, g.clock, g.opening], ['w', 'loss', 'Bob', '3+2', 'Sicilian Defense']);
  check('games: filters', [gameMatches(g, { result: 'loss', time: 'blitz', text: 'sicil' }), gameMatches(g, { side: 'b' })], [true, false]);
  check('training: knight routes', [knightMoves('a1', 'b3'), knightMoves('a1', 'h8'), knightMoves('a1', 'b2')], [1, 6, 4]);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
