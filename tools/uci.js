// Stockfish for the build tools: await engine.lines(fen, nodes, multipv) -> [{ uci, cp, mate, pv }], from the mover's side
const { spawn } = require('child_process'), path = require('path');
module.exports = function engine() {
  const p = spawn(process.execPath, [path.join(__dirname, '../js/stockfish-19-lite-single.js')], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = '', job = null;
  const send = s => p.stdin.write(s + '\n');
  p.stdout.on('data', d => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!job) continue;
      const m = /^info depth (\d+).* multipv (\d+) score (cp|mate) (-?\d+)(?! \w*bound).* pv (.+)$/.exec(line);
      if (m) job.found[m[2] - 1] = { uci: m[5].split(' ')[0], [m[3]]: +m[4], pv: m[5].split(' '), depth: +m[1] };
      else if (line.startsWith('bestmove')) { const j = job; job = null; j.done(j.found); }
    }
  });
  send('uci');
  return {
    lines: (fen, nodes = 1e6, n = 2) => new Promise(done => {
      job = { found: [], done };
      send(`setoption name MultiPV value ${n}`); send(`position fen ${fen}`); send(`go nodes ${nodes}`);
    }),
    quit: () => p.kill()
  };
};
