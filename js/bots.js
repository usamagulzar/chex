// --- CHEX COMPUTER OPPONENTS -------------------------------------------------
// From 1320 up, Stockfish limits itself with its own UCI_Elo setting. That is the
// lowest rating it supports, so weaker bots are ours: a shallow search scores every
// legal move, then the choice is blurred by an amount that depends on the rating.
// WEAK_LEVELS was measured by playing the settings against each other and against
// Stockfish at 1320. All ratings are estimates on the engine's scale.

const ENGINE_MIN_ELO = 1320;
const ENGINE_MAX_ELO = 3190;
const BOT_MIN_ELO = 250;

// noise: spread in centipawns; blunder: chance of any legal move at all
const WEAK_LEVELS = [
  { elo: 250, noise: 500, blunder: 0.25, depth: 2 },
  { elo: 470, noise: 320, blunder: 0.10, depth: 3 },
  { elo: 800, noise: 200, blunder: 0.03, depth: 4 },
  { elo: 1220, noise: 120, blunder: 0, depth: 5 },
  { elo: 1320, noise: 106, blunder: 0, depth: 5 }
];

function weakLevel(elo) {
  const L = WEAK_LEVELS;
  if (elo <= L[0].elo) return { ...L[0] };
  const i = Math.max(1, L.findIndex(l => l.elo >= elo));
  const a = L[i - 1], b = L[i], t = Math.min(1, (elo - a.elo) / (b.elo - a.elo));
  return {
    noise: a.noise + (b.noise - a.noise) * t,
    blunder: a.blunder + (b.blunder - a.blunder) * t,
    depth: t < 0.5 ? a.depth : b.depth
  };
}

// What each style likes, in centipawns. Small enough not to change the rating much.
const STYLE_BONUS = {
  pawns: m => (m.piece === 'P' ? 45 : 0),
  trader: m => (m.capture ? 60 : 0),
  knights: m => (m.piece === 'N' ? 45 : 0),
  attacker: m => (m.check ? 60 : 0) + (m.capture ? 25 : 0),
  defender: m => (m.castle ? 80 : 0) + (m.capture || m.check ? 0 : 15)
};

// moves: [{ uci, cp, piece, capture, check, castle }]
function pickWeakMove(moves, elo, style, random = Math.random) {
  if (!moves.length) return null;
  const { noise, blunder } = weakLevel(elo);
  if (random() < blunder) return moves[Math.floor(random() * moves.length)].uci;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const bonus = STYLE_BONUS[style] || (() => 0);
  let best = null, bestScore = -Infinity;
  for (const m of moves) {
    const score = Math.max(-1500, Math.min(1500, m.cp)) + bonus(m) + gauss() * noise;
    if (score > bestScore) { bestScore = score; best = m.uci; }
  }
  return best;
}

// Openings a bot likes, as the moves of both sides. It follows one while the game does.
const BOT_LINES = {
  italian: 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6',
  kingsGambit: 'e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4',
  viennaGambit: 'e2e4 e7e5 b1c3 g8f6 f2f4 d7d5',
  scotch: 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4',
  london: 'd2d4 d7d5 c1f4 g8f6 e2e3 c7c5 c2c3 b8c6 b1d2',
  londonIndian: 'd2d4 g8f6 c1f4 e7e6 e2e3 c7c5 c2c3',
  openSicilian: 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6',
  dragon: 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6',
  caroKann: 'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5',
  french: 'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6',
  queensGambit: 'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3',
  slav: 'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4',
  catalan: 'd2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3',
  nimzo: 'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4',
  kingsIndian: 'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8',
  dutch: 'd2d4 f7f5 g2g3 g8f6 f1g2 g7g6',
  english: 'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3',
  spanish: 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7',
  petrov: 'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6'
};

// The next book move for this bot, or null. played: every move so far, e.g. ['e2e4', 'c7c5']
function bookMove(lines, played, random = Math.random) {
  const next = (lines || [])
    .map(name => BOT_LINES[name].split(' '))
    .filter(line => line.length > played.length && played.every((m, i) => m === line[i]))
    .map(line => line[played.length]);
  return next.length ? next[Math.floor(random() * next.length)] : null;
}

const BOTS = [
  { id: 'bunty', name: 'Bunty', elo: 250, about: 'Just learned how the pieces move.', lines: [],
    face: { bg: '#ffd27a', skin: '#e3b088', hair: '#33211a', cut: 'tuft', top: '#3f7fd6', extra: 'freckles' } },
  { id: 'zoya', name: 'Zoya', elo: 500, style: 'pawns', about: 'Pushes pawns and hopes for the best.', lines: [],
    face: { bg: '#a9dcc3', skin: '#e7b48c', hair: '#2b2320', cut: 'buns', top: '#d9577a' } },
  { id: 'bilal', name: 'Bilal', elo: 700, style: 'trader', about: 'If he can take it, he takes it.', lines: ['italian'],
    face: { bg: '#f2b49a', skin: '#d99a6c', hair: '#4a2c1a', cut: 'short', top: '#2f6b52', extra: 'beard' } },
  { id: 'ayesha', name: 'Ayesha', elo: 900, style: 'knights', about: 'Loves her knights. Watch for forks.', lines: ['italian', 'scotch'],
    face: { bg: '#b9c6f5', skin: '#c98d62', hair: '#34508f', cut: 'scarf', top: '#34508f' } },
  { id: 'talha', name: 'Talha', elo: 1100, style: 'attacker', about: 'Checks first, thinks later.', lines: ['viennaGambit', 'kingsGambit'],
    face: { bg: '#a99cf0', skin: '#dba47c', hair: '#1c1716', cut: 'swept', top: '#25262d', wear: 'coat', extra: ['trimmedBeard', 'squareGlasses'] } },
  { id: 'faizan', name: 'Faizan', elo: 1300, style: 'defender', about: 'Castles early and waits for your mistake.', lines: ['london', 'caroKann'],
    face: { bg: '#cfe6ea', skin: '#e4b08a', hair: '#2a1d19', cut: 'fringe', top: '#7c2436', wear: 'blazer', extra: 'thinMoustache' } },
  { id: 'zain', name: 'Zain', elo: 1500, about: 'Gives up a pawn for an attack.', lines: ['kingsGambit', 'viennaGambit', 'dragon', 'dutch'],
    face: { bg: '#ffc48c', skin: '#c68a5e', hair: '#231a16', cut: 'tuft', top: '#b13b3b', extra: 'stubble' } },
  { id: 'affan', name: 'Affan', elo: 1800, about: 'London System, every single game.', lines: ['london', 'londonIndian', 'caroKann', 'slav'],
    face: { bg: '#f3d3a2', skin: '#bd8157', hair: '#1b1514', cut: 'quiff', top: '#3f9fb0', wear: 'turtleneck', extra: ['thinMoustache', 'chin'] } },
  { id: 'qasim', name: 'Qasim', elo: 2100, about: 'Sharp Sicilians and no fear.', lines: ['openSicilian', 'dragon', 'kingsIndian', 'spanish'],
    face: { bg: '#d6bdf0', skin: '#b57a50', hair: '#1f1a19', cut: 'short', top: '#24324f', extra: 'beard' } },
  { id: 'sana', name: 'Sana', elo: 2400, about: 'Squeezes tiny advantages for hours.', lines: ['catalan', 'nimzo', 'english', 'petrov'],
    face: { bg: '#f5bcd3', skin: '#d9a47a', hair: '#191519', cut: 'ponytail', top: '#1f7a6c', extra: 'glasses' } },
  { id: 'rafiq', name: 'Rafiq', elo: 2700, about: 'The old ustad. Forgets nothing.', lines: ['spanish', 'queensGambit', 'french', 'nimzo'],
    face: { bg: '#c3c9d3', skin: '#cf9a70', hair: '#e9ebee', cut: 'bald', top: '#3a3f4a', extra: 'moustache' } },
  { id: 'rustam', name: 'Rustam', elo: 3190, max: true, about: 'The full engine with no limits. Good luck.', lines: [],
    face: { bg: '#8fa3bf', robot: '#dfe6ef' } }
];

const customBot = elo => ({
  id: 'custom', name: 'Custom bot', elo, about: 'Plays at exactly the rating you set.', lines: [],
  face: { bg: '#9fb7d9', robot: '#f4f1e6' }
});

const botRating = bot => (bot.max ? `${bot.elo}+` : String(bot.elo));

// --- Portraits ----------------------------------------------------------------
function botPortrait({ bg, skin, hair, cut, top, wear, extra, robot }) {
  const svg = body => `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="${bg}"/>${body}</svg>`;
  const ink = '#2a2024';
  if (robot) {
    return svg(`<path d="M32 9v7" stroke="${ink}" stroke-width="2.5"/><circle cx="32" cy="8" r="3.2" fill="#ff7d6b"/>
      <path d="M12 64c0-9 8-13 20-13s20 4 20 13z" fill="#5a6880"/><rect x="26" y="44" width="12" height="9" fill="#8a97ab"/>
      <rect x="9" y="27" width="5" height="11" rx="2.5" fill="#5a6880"/><rect x="50" y="27" width="5" height="11" rx="2.5" fill="#5a6880"/>
      <rect x="13" y="16" width="38" height="31" rx="9" fill="${robot}"/><rect x="18" y="23" width="28" height="13" rx="6.5" fill="#22304a"/>
      <circle cx="26" cy="29.5" r="3" fill="#7fe3ff"/><circle cx="38" cy="29.5" r="3" fill="#7fe3ff"/>
      <path d="M26 41h12" stroke="#5a6880" stroke-width="2.2" stroke-linecap="round"/>`);
  }
  const back = {
    buns: `<circle cx="17" cy="17" r="8" fill="${hair}"/><circle cx="47" cy="17" r="8" fill="${hair}"/>`,
    bob: `<path d="M15 30c0-13 7-20 17-20s17 7 17 20v14c0 3-5 3-7 1H22c-2 2-7 2-7-1z" fill="${hair}"/>`,
    long: `<path d="M15 29c0-13 7-19 17-19s17 6 17 19c0 10 2 15 3 20H12c1-5 3-10 3-20z" fill="${hair}"/>`,
    braids: `<path d="M17 28c-6 8-6 18-4 26M47 28c6 8 6 18 4 26" stroke="${hair}" stroke-width="7" stroke-linecap="round" fill="none"/>`,
    ponytail: `<path d="M42 14c14 0 14 18 8 28-3-6-3-14-9-18z" fill="${hair}"/>`,
    curls: `<g fill="${hair}"><circle cx="18" cy="24" r="8"/><circle cx="46" cy="24" r="8"/><circle cx="23" cy="15" r="8"/><circle cx="41" cy="15" r="8"/><circle cx="32" cy="12" r="8"/></g>`,
    scarf: `<path d="M14 31c0-14 7-22 18-22s18 8 18 22c0 9 3 16 6 24H8c3-8 6-15 6-24z" fill="${hair}"/>`
  }[cut] || '';
  const front = {
    tuft: `<path d="M18 28c-1-11 6-16 14-16 9 0 15 5 14 16-3-3-4-7-6-9-6 2-13 2-17 0-2 3-3 6-5 9z" fill="${hair}"/><path d="M29 13c0-5 4-7 7-6-2 2-2 4-1 6z" fill="${hair}"/>`,
    short: `<path d="M18 28c-2-11 5-17 14-17s16 6 14 17c-2-2-3-5-4-8-7 1-14 1-20-1-1 3-2 7-4 9z" fill="${hair}"/>`,
    buns: `<path d="M17 28c-1-11 6-17 15-17s16 6 15 17c-4-1-10-4-15-10-4 6-10 9-15 10z" fill="${hair}"/>`,
    bob: `<path d="M18 28c-1-10 5-16 14-16s15 6 14 16c-9 0-19 0-28 0z" fill="${hair}"/>`,
    long: `<path d="M18 28c-1-11 6-16 14-16s15 5 14 16c-6-2-10-6-13-11-3 6-9 10-15 11z" fill="${hair}"/>`,
    braids: `<path d="M17 28c-1-11 6-17 15-17s16 6 15 17c-5-1-11-5-15-11-4 6-10 10-15 11z" fill="${hair}"/>`,
    ponytail: `<path d="M17 29c-1-12 6-18 15-18s16 6 15 18c-3-4-5-8-6-11-8 3-15 2-19 1-1 4-3 7-5 10z" fill="${hair}"/>`,
    curls: `<path d="M18 27c0-9 6-13 14-13s14 4 14 13c-4-4-9-6-14-6s-10 2-14 6z" fill="${hair}"/>`,
    scarf: `<path d="M17 32c0-12 6-18 15-18s15 6 15 18c-1-7-7-11-15-11s-14 4-15 11z" fill="${hair}"/><path d="M18 40c3 8 8 11 14 11s11-3 14-11c2 6 3 9 3 13H15c0-4 1-7 3-13z" fill="${hair}"/>`,
    swept: `<path d="M17 30c-3-13 4-21 14-21 5-1 9 0 12 3 5 3 6 10 4 18-2-3-3-6-3-9-5 1-9-1-12-4-3 4-7 5-11 6-2 2-3 4-4 7z" fill="${hair}"/><path d="M24 15c3-2 7-3 10-2M33 12c4 0 7 2 9 5" stroke="#4a403d" stroke-width="1.200" stroke-linecap="round" fill="none"/>`,
    fringe: `<path d="M17.500 29c-2-12 4-18 14-18 11 0 17 6 15 18-1.500-2-2.500-5-3-8-6 1-10-1-13-3-3 3-6 4-9 5-2 1-3 3-4 6z" fill="${hair}"/><path d="M30 18c2-3 5-4 9-4" stroke="#574239" stroke-width="1.200" stroke-linecap="round" fill="none"/>`,
    quiff: `<path d="M17.500 28c-2-9 0-14 5-16 2-3 7-5 13-4 7 0 12 6 11 20-2-2-3-5-3.500-8-7-2-15-2-22 0-1 3-2 6-3.500 8z" fill="${hair}"/><path d="M25 15c3-3 6-3.500 9-3M35 11.500c3 .5 5 2 6.500 4" stroke="#453a36" stroke-width="1.200" stroke-linecap="round" fill="none"/>`,
    bald: `<path d="M17 31c-1-4-1-7 1-10 1 4 1 7 1 10zM47 31c1-4 1-7-1-10-1 4-1 7-1 10z" fill="${hair}"/>`
  }[cut] || '';
  // Over the neck, under the chin
  const outfit = {
    coat: `<path d="M22 48l10 10 10-10 6 3-8 13H24l-8-13z" fill="#17181d"/><path d="M26 50l6 7 6-7v14H26z" fill="#3a3c46"/><path d="M32 58v6" stroke="#17181d" stroke-width="1.4"/>`,
    blazer: `<path d="M25 48l7 6 7-6 3 3-10 15-10-15z" fill="#fff"/><path d="M30 54h4l2 12h-8z" fill="#5b6b86"/><path d="M29.300 60l5-2.500M29 64l6-3" stroke="#d9dfe8" stroke-width="1.300"/><path d="M24 49l-7 3 10 14h3zM40 49l7 3-10 14h-3z" fill="#5f1828"/>`,
    turtleneck: `<path d="M23 45c5 3 13 3 18 0l1 8c-5 4-15 4-20 0z" fill="#4fb3c4"/><path d="M26.500 47v6M30.200 48v6.500M33.800 48v6.500M37.500 47v6M20 57l3 7M44 57l-3 7M32 58v6" stroke="#2f8191" stroke-width="1.300" stroke-linecap="round"/>`
  }[wear] || '';
  const extras = {
    freckles: '<g fill="#c98a5f"><circle cx="23" cy="36" r="1"/><circle cx="26" cy="37.5" r="1"/><circle cx="38" cy="37.5" r="1"/><circle cx="41" cy="36" r="1"/></g>',
    beard: `<path d="M18 32c0 13 6 19 14 19s14-6 14-19c-2 4-4 5-6 5-3-2-13-2-16 0-2 0-4-1-6-5z" fill="${hair}"/><path d="M28 41.500c2 2 6 2 8 0" stroke="#f3e6dc" stroke-width="2" stroke-linecap="round" fill="none"/>`,
    stubble: `<path d="M19 36c1 9 6 14 13 14s12-5 13-14c-3 3-8 3-13 3s-10 0-13-3z" fill="${hair}" opacity=".28"/>`,
    moustache: `<path d="M23 40c3-4 7-3 9-1 2-2 6-3 9 1-3 1-7 1-9-1-2 2-6 2-9 1z" fill="${hair}"/>`,
    trimmedBeard: `<path d="M18 31c0 12 6 18.500 14 18.500S46 43 46 31c-1 4-2 7-4.500 8.500-2-2-5.500-2.700-9.500-2.700s-7.500.7-9.500 2.700C20 38 19 35 18 31z" fill="${hair}" opacity=".82"/><path d="M28 41.500c2 1.600 6 1.600 8 0" stroke="#e9b79a" stroke-width="2" stroke-linecap="round" fill="none"/>`,
    thinMoustache: `<path d="M25 39.300c2.500-2 5-2.300 7-1.300 2-1 4.500-.7 7 1.300-2.500.2-5 .5-7 .2-2 .3-4.500 0-7-.2z" fill="${hair}"/>`,
    chin: `<path d="M29.500 46.300c1.500.8 3.500.8 5 0l-.8 1.600h-3.400z" fill="${hair}" opacity=".55"/><path d="M17.500 28.500c-3-1-3.500 5 .8 6.500M46.500 28.500c3-1 3.500 5-.8 6.500" fill="${skin}"/>`,
    squareGlasses: `<g fill="none" stroke="${ink}" stroke-width="1.7"><rect x="19.800" y="26.800" width="10.700" height="8.200" rx="2.400"/><rect x="33.500" y="26.800" width="10.700" height="8.200" rx="2.400"/><path d="M30.500 29.800h3"/></g>`,
    glasses: `<g fill="none" stroke="${ink}" stroke-width="1.6"><circle cx="25.5" cy="31" r="5"/><circle cx="38.5" cy="31" r="5"/><path d="M30.5 31h3"/></g>`
  };
  const worn = [extra || []].flat(), more = worn.map(x => extras[x]).join('');
  const mouth = worn.some(x => /beard$/i.test(x)) ? '' : `<path d="M27 42c3 3 7 3 10 0" stroke="${ink}" stroke-width="2" stroke-linecap="round" fill="none"/>`;
  return svg(`${back}<path d="M10 66c0-11 9-16 22-16s22 5 22 16z" fill="${top}"/><path d="M27 44h10v7c0 3-10 3-10 0z" fill="${skin}"/><path d="M27 47c3 2 7 2 10 0v2c-3 2-7 2-10 0z" fill="#000" opacity=".12"/>${outfit}
    <path d="M18 27c0-9 6-13 14-13s14 4 14 13c0 13-6 21-14 21s-14-8-14-21z" fill="${skin}"/>
    <g fill="${ink}"><circle cx="25.5" cy="31" r="2"/><circle cx="38.5" cy="31" r="2"/></g>
    <path d="M22.5 26.500c2-1.5 4-1.5 6-.5M35.5 26c2-1 4-1 6 .5" stroke="${ink}" stroke-width="1.5" stroke-linecap="round" fill="none"/>
    ${more}${mouth}${front}`);
}

// --- The engine behind the bots ------------------------------------------------
// Its own worker, so a bot's strength settings never leak into analysis.
class BotEngine {
  constructor() { this.worker = null; this.job = null; this.queue = null; this.evalCp = null; }

  start() {
    this.worker = new Worker('js/stockfish-19-lite-single.js');
    this.worker.onmessage = e => { if (typeof e.data === 'string') this.onLine(e.data); };
    this.worker.onerror = e => {
      e.preventDefault();
      console.warn('Bot engine stopped, restarting:', e.message);
      const job = this.queue || this.job;
      this.worker.terminate();
      this.worker = this.job = this.queue = null;
      // One retry: a position that crashes the engine twice is given up
      if (job && !job.cancelled) job.retried ? job.done(null) : this.run({ ...job, retried: true });
    };
    this.worker.postMessage('uci');
  }

  // Resolves to a move like "e2e4" or "a7a8q", or null.
  // legal: the app's legal moves, with the facts a style looks at.
  think({ fen, bot, legal, chess960, movetime }) {
    return new Promise(done => this.run({ fen, bot, legal, chess960, movetime, done }));
  }

  run(job) {
    if (!this.worker) this.start();
    if (this.job) {                       // still searching: stop, then take the new job
      this.queue = job;
      this.worker.postMessage('stop');
      return;
    }
    this.job = job;
    this.scores = new Map();
    const { bot } = job, weak = bot.elo < ENGINE_MIN_ELO;
    const set = (name, value) => this.worker.postMessage(`setoption name ${name} value ${value}`);
    set('UCI_Chess960', !!job.chess960);
    set('MultiPV', weak ? Math.max(1, job.legal.length) : 1);
    set('UCI_LimitStrength', !weak && !bot.max);
    if (!weak && !bot.max) set('UCI_Elo', bot.elo);
    this.worker.postMessage(`position fen ${job.fen}`);
    this.worker.postMessage(weak ? `go depth ${weakLevel(bot.elo).depth}` : `go movetime ${job.movetime}`);
  }

  onLine(line) {
    if (!this.job) return;
    const info = line.match(/ score (cp|mate) (-?\d+).* pv (\S+)/);
    if (info) {
      const n = +info[2];
      const cp = info[1] === 'cp' ? n : (n > 0 ? 3000 : -3000) - n * 10;
      this.scores.set(info[3], cp);
      const rank = line.match(/ multipv (\d+)/);
      if (!rank || rank[1] === '1') this.job.best = cp;
      return;
    }
    if (!line.startsWith('bestmove')) return;
    const job = this.job, next = this.queue;
    this.job = this.queue = null;
    if (!job.cancelled) {
      if (job.best !== undefined) this.evalCp = job.best;
      let uci = line.split(' ')[1];
      if (job.bot.elo < ENGINE_MIN_ELO) {
        const moves = job.legal.filter(m => this.scores.has(m.uci)).map(m => ({ ...m, cp: this.scores.get(m.uci) }));
        uci = pickWeakMove(moves, job.bot.elo, job.bot.style) || uci;
      }
      job.done(uci && uci !== '(none)' ? uci : null);
    }
    if (next) this.run(next);
  }

  cancel() {
    if (this.queue) this.queue = null;
    if (this.job && !this.job.cancelled) {
      this.job.cancelled = true;
      this.worker.postMessage('stop');
    }
  }
}

if (typeof window !== 'undefined' && typeof Worker !== 'undefined') window.botEngine = new BotEngine();
if (typeof module !== 'undefined') module.exports = { BOTS, BOT_LINES, weakLevel, pickWeakMove, bookMove, WEAK_LEVELS };
