// Builds data/openings.json from the public-domain (CC0) opening list at
// https://github.com/lichess-org/chess-openings
// Run:  node tools/build-openings.js <folder with a.tsv ... e.tsv>
// Uses the app's own engine, so the keys match the positions the app produces.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { positionKey } = require('../js/openings.js');
const root = path.join(__dirname, '..');
const ctx = { console, alert: m => { throw new Error(m); }, document: { getElementById: () => null } };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['js/engine.js', 'js/variants.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);

const out = {};
let clash = 0;
for (const f of 'abcde') {
  for (const line of fs.readFileSync(path.join(process.argv[2], f + '.tsv'), 'utf8').trim().split('\n').slice(1)) {
    const [eco, name, pgn] = line.split('\t');
    ctx.pgn = pgn;
    const fen = vm.runInContext('if (importPgn(pgn) === false) throw new Error(pgn); boardToFen(realBoard, turn, castling, enPassantSquare)', ctx);
    const key = positionKey(fen);
    if (out[key]) clash++;
    out[key] = `${eco} ${name}`;
  }
}
fs.writeFileSync(path.join(root, 'data/openings.json'), JSON.stringify(out));
console.log(Object.keys(out).length, 'positions,', clash, 'repeated');
