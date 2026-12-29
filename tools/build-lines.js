// Builds data/lines.json: the main lines of the openings to practise. Run:  node tools/build-lines.js
// Checks that every move is legal and that Stockfish finds nothing wrong with the learner's side.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const W4 = 'White, e4', D4 = 'White, d4', B4 = 'Black against e4', BD = 'Black against d4';
const OPENINGS = [
  ['Italian Game', 'w', W4, {
    'Giuoco Pianissimo': 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3',
    'Giuoco Piano, centre attack': 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5 Qb3 Nce7 O-O O-O',
    'Two Knights, quiet': 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O Re1',
    'Two Knights, Ng5': 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Bd3',
    'Fried Liver Attack': 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7 Kxf7 Qf3+ Ke6 Nc3',
    'Evans Gambit': 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O' }],
  ['Ruy Lopez', 'w', W4, {
    'Closed, main line': 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3',
    'Berlin Defence': 'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8 Nc3',
    'Exchange Variation': 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5 Nb3',
    'Open Variation': 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6 c3',
    'Marshall, sidestepped': 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O a4 b4 d4',
    'Steinitz Defence': 'e4 e5 Nf3 Nc6 Bb5 d6 d4 Bd7 Nc3 Nf6 O-O Be7 Re1' }],
  ['Scotch Game', 'w', W4, {
    'Mieses Variation': 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4',
    'Classical Variation': 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4',
    'Classical, Nb3': 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Nxc6 Qf6 Qd2 dxc6 Nc3',
    'Four Knights Scotch': 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4 Nxc6 bxc6 Bd3 d5 exd5 cxd5 O-O O-O Bg5' }],
  ['Vienna Game', 'w', W4, {
    'Vienna Gambit': 'e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O Bd3 f5 exf6',
    'Gambit accepted': 'e4 e5 Nc3 Nf6 f4 exf4 e5 Ng8 Nf3 d6 d4 dxe5 Qe2',
    'Against Nc6': 'e4 e5 Nc3 Nc6 Bc4 Nf6 d3 Bc5 f4 d6 Nf3',
    'Frankenstein-Dracula': 'e4 e5 Nc3 Nf6 Bc4 Nxe4 Qh5 Nd6 Bb3 Nc6 Nb5 g6 Qf3 f5 Qd5 Qe7 Nxc7+ Kd8 Nxa8 b6' }],
  ['Open Sicilian', 'w', W4, {
    'Najdorf, English Attack': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O',
    'Dragon, Yugoslav Attack': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O',
    'Classical, Rauzer': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 a6 O-O-O',
    'Sveshnikov': 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Nd5 Be7 Bxf6 Bxf6 c3',
    'Taimanov': 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6 Qd2 Nf6 O-O-O',
    'Accelerated Dragon': 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Be3 Nf6 Nc3' }],
  ["Queen's Gambit", 'w', D4, {
    'Declined, Orthodox': 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4',
    'Declined, Exchange': 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 O-O Qc2 Nbd7 Nge2',
    'Accepted': 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 dxc5',
    'Accepted, holding the pawn': 'd4 d5 c4 dxc4 e4 b5 a4 c6 axb5 cxb5 Nc3',
    'Against the Slav': 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O',
    'Tarrasch Defence': 'd4 d5 c4 e6 Nc3 c5 cxd5 exd5 Nf3 Nc6 g3 Nf6 Bg2 Be7 O-O O-O' }],
  ['London System', 'w', D4, {
    'Main line': 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3',
    'Early Qb6': 'd4 d5 Bf4 c5 e3 Nc6 c3 Qb6 Qb3 c4 Qc2',
    "Against King's Indian": 'd4 Nf6 Bf4 g6 e3 Bg7 Nf3 O-O Be2 d6 h3 c5 c3',
    'Against Bf5': 'd4 d5 Bf4 Nf6 e3 Bf5 c4 e6 Nc3 c6 Qb3' }],
  ['Catalan Opening', 'w', D4, {
    'Open': 'd4 Nf6 c4 e6 g3 d5 Bg2 dxc4 Nf3 Be7 O-O O-O Qc2 a6 Qxc4 b5 Qc2 Bb7',
    'Closed': 'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O Nbd7 Qc2 c6 Nbd2',
    'With the check': 'd4 Nf6 c4 e6 g3 d5 Bg2 Bb4+ Bd2 Be7 Nf3 O-O O-O' }],
  ['English Opening', 'w', 'White, other', {
    'Four Knights': 'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 d3 O-O',
    'Symmetrical': 'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 Nf6 O-O O-O d4',
    "King's English": 'c4 e5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Nf3' }],
  ['Sicilian Najdorf', 'b', B4, {
    'English Attack': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7',
    'Bg5': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7',
    'Classical Be2': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O',
    'Fischer-Sozin': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bc4 e6 Bb3 b5 O-O Be7',
    'Against the Alapin': 'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6',
    'Against Bb5+': 'e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 c4 Nc6 Nc3 g6' }],
  ['Sicilian Dragon', 'b', B4, {
    'Yugoslav Attack': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O Rc8 Bb3 Ne5',
    'Castling at once': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 O-O-O d5',
    'Classical': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be2 Bg7 O-O O-O Be3 Nc6 Nb3 Be6' }],
  ['French Defence', 'b', B4, {
    'Winawer': 'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 O-O Bd3 Nbc6',
    'Classical, Steinitz': 'e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6 Be3 cxd4 Nxd4 Bc5',
    'Tarrasch': 'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6 Ne2 cxd4 cxd4 f6',
    'Advance': 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4',
    'Exchange': 'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Bd6 O-O O-O' }],
  ['Caro-Kann Defence', 'b', B4, {
    'Classical': 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6',
    'Advance': 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 cxd4 Nxd4 Ne7',
    'Exchange': 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4 Qb3 Qd7',
    'Panov Attack': 'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Bb4 cxd5 Nxd5',
    'Two Knights': 'e4 c6 Nf3 d5 Nc3 Bg4 h3 Bxf3 Qxf3 e6' }],
  ['Scandinavian Defence', 'b', B4, {
    'Main line': 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6',
    'Modern': 'e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 c4 Nb6 Nc3 Bg7',
    'Queen to d6': 'e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 c6' }],
  ['Petrov Defence', 'b', B4, {
    'Classical': 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7',
    'Nimzowitsch Attack': 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 Nc3 Nxc3 dxc3 Be7',
    'Steinitz Attack': 'e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7' }],
  ["Queen's Gambit Declined", 'b', BD, {
    'Orthodox': 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6',
    'Exchange': 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 O-O Qc2 Nbd7',
    'Bf4': 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bf4 O-O e3 c5 dxc5 Bxc5',
    'Against the London': 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6' }],
  ['Slav Defence', 'b', BD, {
    'Dutch Variation': 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O O-O',
    'Krause Attack': 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 Ne5 e6 f3 Bb4',
    'Exchange': 'd4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Bf4 Nc6 e3 Bf5',
    'Quiet e3': 'd4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6 Nh4 Bg6' }],
  ['Nimzo-Indian Defence', 'b', BD, {
    'Rubinstein': 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6',
    'Classical': 'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7',
    'Sämisch': 'd4 Nf6 c4 e6 Nc3 Bb4 a3 Bxc3+ bxc3 c5 e3 Nc6 Bd3 O-O' }],
  ["King's Indian Defence", 'b', BD, {
    'Mar del Plata': 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7',
    'Sämisch': 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 c5',
    'Fianchetto': 'd4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7 Nc3 e5',
    'Four Pawns Attack': 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f4 O-O Nf3 c5 d5 e6' }],
  ['Grünfeld Defence', 'b', BD, {
    'Exchange': 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2 Nc6 Be3 O-O',
    'Modern Exchange': 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O',
    'Russian System': 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4 Qxc4 O-O e4 a6' }],
  ["Queen's Indian Defence", 'b', BD, {
    'Fianchetto': 'd4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7',
    'Petrosian': 'd4 Nf6 c4 e6 Nf3 b6 a3 Bb7 Nc3 d5 cxd5 Nxd5',
    'Classical': 'd4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O Nc3 Ne4' }],
  ['Dutch Defence', 'b', BD, {
    'Leningrad': 'd4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6 Nc3 Qe8',
    'Stonewall': 'd4 f5 c4 Nf6 g3 e6 Bg2 d5 Nf3 c6 O-O Bd6',
    'Against Bg5': 'd4 f5 Bg5 g6 Nc3 d5 e3 Bg7' }]
];
const ctx = { console, alert: m => { throw new Error(m); }, document: { getElementById: () => null } };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['js/engine.js', 'js/variants.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
(async () => {
  const jobs = [], out = OPENINGS.map(([name, side, group, lines]) => ({ name, side, group, lines: Object.entries(lines) }));
  for (const o of out) for (const [line, moves] of o.lines) {
    ctx.pgn = moves;
    try { vm.runInContext('importPgn(pgn)', ctx); } catch (e) { console.log('BAD', o.name, line, e.message); continue; }
    jobs.push({ what: `${o.name}: ${line}`, side: o.side, fen: vm.runInContext('exportCurrentFen()', ctx) });
  }
  const total = jobs.length;
  await Promise.all([0, 1, 2].map(async () => {
    const sf = require('./uci.js')();
    for (let j; (j = jobs.pop());) {
      const [l] = await sf.lines(j.fen, 250000, 1), cp = (l.mate ? Math.sign(l.mate) * 9999 : l.cp) * (j.fen.split(' ')[1] === j.side ? 1 : -1);
      if (cp < -90) console.log('weak', j.what, cp);
    }
    sf.quit();
  }));
  fs.writeFileSync(path.join(root, 'data/lines.json'), JSON.stringify(out));
  console.log(total, 'lines in', out.length, 'openings');
})();
