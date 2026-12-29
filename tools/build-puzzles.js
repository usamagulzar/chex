// Builds data/puzzles/ from the Lichess puzzle database (CC0): https://database.lichess.org/#puzzles
// Run:  zstd -dc lichess_db_puzzle.csv.zst | node tools/build-puzzles.js
// One file for each theme and strength with the best liked puzzles, 'mix' files for solving
// anything, and a file of daily puzzles. After running it, give PUZZLE_CACHE in sw.js a new number.
const fs = require('fs'), path = require('path'), readline = require('readline');
const { THEME_NAMES, BANDS, bandOf } = require('../js/puzzles.js');
const EACH = 300, MIX = 1200, DAYS = 730;
const themes = Object.keys(THEME_NAMES), codes = {}, letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,-./:;<=>?@[]^_`{}~';
if (themes.length > letters.length) throw new Error('more themes than letters');
themes.forEach((t, i) => { codes[letters[i]] = t; });
const letterOf = Object.fromEntries(Object.entries(codes).map(([c, t]) => [t, c]));

const buckets = new Map();
const keep = (name, size, item) => {
  let b = buckets.get(name);
  if (!b) buckets.set(name, b = { size, list: [] });
  b.list.push(item);
  if (b.list.length >= size * 4) b.list = best(b);
};
const best = b => b.list.sort((x, y) => y.score - x.score).slice(0, b.size);

(async () => {
  const lines = readline.createInterface({ input: process.argv[2] ? fs.createReadStream(process.argv[2]) : process.stdin, crlfDelay: Infinity });
  let n = 0, head = null;
  for await (const line of lines) {
    const f = line.split(',');
    if (!head) { head = f; if (f[0] !== 'PuzzleId' || f[7] !== 'Themes') throw new Error('unexpected columns: ' + line); continue; }
    n++;
    const [id, fen, moves, rating, deviation, popularity, plays, tags] = f;
    if (+deviation > 95) continue;
    const list = tags.split(' ').map(t => (t === 'masterVsMaster' ? 'master' : t)), mine = [...new Set(list)].filter(t => letterOf[t]);
    // Well liked, and by many. Rare themes take what there is
    const score = +popularity + Math.min(12, Math.log2(+plays + 1));
    const p = { id, score, rating: +rating, text: `${id}|${fen.split(' ').slice(0, 4).join(' ')}|${moves}|${rating}|${mine.map(t => letterOf[t]).join('')}` };
    const band = bandOf(p.rating);
    for (const t of mine) keep(`${t}-${band}`, EACH, p);
    // For the mix: not only the easiest to like, so a fair share of everything
    if (+popularity >= 88 && +plays >= 800) keep(`mix-${band}`, MIX, { ...p, score: hash(id) });
    if (+popularity >= 95 && +plays >= 5000 && p.rating >= 1100 && p.rating <= 1900 && moves.split(' ').length >= 4) keep('daily', DAYS, { ...p, score: hash(id + 'd') });
  }
  const dir = path.join(__dirname, '../data/puzzles');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const counts = {}, all = new Set();
  let bytes = 0;
  for (const [name, b] of buckets) {
    const list = best(b), [theme, band] = name.split('-');
    if (theme !== 'daily') { (counts[theme] ||= Array(BANDS).fill(0))[band] = list.length; list.sort((x, y) => x.rating - y.rating); }
    list.forEach(p => all.add(p.id));
    const text = list.map(p => p.text).join('\n');
    bytes += text.length;
    fs.writeFileSync(path.join(dir, name + '.txt'), text);
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ total: all.size, codes, counts }));
  console.log(`${n} read, ${all.size} different puzzles in ${buckets.size} files, ${(bytes / 1e6).toFixed(1)} MB`);
  console.log(themes.map(t => `${t} ${counts[t] ? counts[t].join('/') : 'NONE'}`).join('\n'));
})();
function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h ^ (h >>> 15)) >>> 0; }
