// Builds data/famous.json: famous games to replay, and the great move of each as a puzzle.
// Run:  node tools/build-famous.js
// The first move is history. Stockfish decides how far the puzzle goes on: only while there is one good move.
const fs = require('fs'), path = require('path'), vm = require('vm');
const games = require('./famous-games.js'), engine = require('./uci.js');
const root = path.join(__dirname, '..');
const ctx = { console, alert: m => { throw new Error(m); }, document: { getElementById: () => null } };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['js/engine.js', 'js/variants.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const run = code => vm.runInContext(code, ctx);

// Every position and move of a game: [{ fen, uci }]
function replay(pgn) {
  ctx.pgn = pgn;
  run('importPgn(pgn)');
  return run(`(() => { const s = [...boardHistory, cloneState()];
    return s.map((x, i) => { const n = s[i + 1], m = n?.lastMove; return { fen: boardToFen(x.board, x.turn, x.castling, x.enPassantSquare),
      uci: m && squareToAlg(m.from.r, m.from.c) + squareToAlg(m.to.r, m.to.c)
        + (x.board[m.from.r][m.from.c].type === 'P' && m.to.r % 7 === 0 ? n.board[m.to.r][m.to.c].type.toLowerCase() : '') }; }); })()`);
}

// Studies and endings: [title, who and when, FEN, moves, goal]. Some are too deep for a quick engine check.
const STUDIES = [
  ["Réti's king chase", 'Richard Réti, 1921', '7K/8/k1P5/7p/8/8/8/8 w - - 0 1', 'h8g7 h5h4 g7f6 a6b6 f6e5 h4h3 e5d6', 'draw'],
  ['The Saavedra position', 'Fernando Saavedra, 1895', '8/8/1KP5/3r4/8/8/8/k7 w - - 0 1', 'c6c7 d5d6 b6b5 d6d5 b5b4 d5d4 b4b3 d4d3 b3c2 d3d4 c7c8r d4a4 c2b3', 'win'],
  ['Excelsior', 'Sam Loyd, 1861', 'n1rb4/1p3p1p/1p6/1R5K/8/p3p1PN/1PP1R3/N6k w - - 0 1', 'b2b4 c8c5 b4c5 a3a2 c5c6 d8c7 c6b7 h7h6 b7a8q', 'mate in 5'],
  ["Plaskett's puzzle", 'Gijs van Breukelen, 1970s', '8/3P3k/n2K3p/2p3n1/1b4N1/2p1p1P1/8/3B4 w - - 0 1', 'g4f6 h7g7 f6h5 g7g6 d1c2 g6h5 d7d8q g5f7 d6e6 f7d8 e6f5', 'win'],
  ["Shirov's bishop", 'Topalov against Shirov, 1998', '8/8/4kpp1/3p1b2/p6P/2B5/6P1/6K1 b - - 0 47', 'f5h3 g2h3 e6f5 g1f2 f5e4', 'win'],
  ['Building a bridge', 'Lucena position', '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1', 'c1d1 d8e7 d1d4', 'win']
];

(async () => {
  const out = games.map(([title, white, black, where, side, at, pgn]) => {
    const all = replay(pgn);
    if ((all[at].fen.split(' ')[1]) !== side) throw new Error(title + ': wrong side');
    return { title, white, black, where, side, pgn, at, all, last: at ? all[at - 1].uci : null };
  });
  const queue = [...out], judge = async () => {
    const sf = engine();
    for (let g; (g = queue.shift());) {
      const moves = [];
      for (let i = g.at; i < g.all.length - 1 && i <= g.at + 6; i += 2) {
        const [a, b] = await sf.lines(g.all[i].fen + ' 0 1', 700000, 2), worth = l => (l.mate ? (l.mate > 0 ? 1e4 - l.mate : -1e4 - l.mate) : l.cp);
        const only = a.uci === g.all[i].uci && (!b || worth(a) > 9e3 || worth(a) - worth(b) > 120);
        if (i === g.at) console.log(only ? 'ok   ' : 'check', g.title, g.all[i].uci, 'engine:', a.uci, worth(a), b && b.uci, b && worth(b));
        else if (!only) break;
        moves.push(g.all[i].uci, ...(g.all[i + 1].uci ? [g.all[i + 1].uci] : []));
      }
      g.moves = moves.slice(0, moves.length - (moves.length % 2 ? 0 : 1)).join(' ');
    }
    sf.quit();
  };
  await Promise.all([judge(), judge(), judge()]);
  const data = {
    games: out.map(({ title, white, black, where, side, pgn, at, all, last, moves }) => ({ title, white, black, where, side, pgn, fen: all[at].fen, last, moves })),
    studies: STUDIES.map(([title, by, fen, moves, goal]) => {
      ctx.fen = fen;
      run('importFen(fen, true)');
      for (const m of moves.split(' ')) {   // legal, every one of them
        ctx.m = m;
        run(`(() => { const x = allLegalMoves(turn, realBoard, enPassantSquare, castling, true).find(x => squareToAlg(x.from.r, x.from.c) + squareToAlg(x.to.r, x.to.c) === m.slice(0, 4));
          if (!x) throw new Error('${title.replace(/'/g, '')}: ' + m);
          realBoard = applyMv(realBoard, x.from, x.to, x.flags, m[4] ? m[4].toUpperCase() : null); turn = turn === 'w' ? 'b' : 'w'; enPassantSquare = null; })()`);
      }
      return { title, by, fen, moves, goal };
    })
  };
  fs.writeFileSync(path.join(root, 'data/famous.json'), JSON.stringify(data));
  console.log(out.map(g => g.title + ': ' + g.moves).join('\n'));
})();
