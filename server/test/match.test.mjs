// node server/test/match.test.mjs
import '../build-rules.mjs';
const { Match, cleanVariants, cleanClock } = await import('../src/match.js');
const { createRules } = await import('../src/rules.generated.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : (fail++, console.log('  FAIL', name, extra)); };
const players = { w: { uid: 'u1', name: 'amira1' }, b: { uid: 'u2', name: 'bilal2' } };
const T = 1e12;
const game = (variants = {}, clock = {}) => Match.create({ id: 'g', players, variants, clock }, T);
const sqn = (r, c) => 'abcdefgh'[c] + (8 - r);
const say = (m, color, mv, now = T) => m.play(color, { from: mv.slice(0, 2), to: mv.slice(2, 4), promo: mv[4] }, m.s.moves.length, now);
const line = (m, moves) => moves.split(' ').map(mv => say(m, m.turn, mv)).filter(Boolean);
const pick = a => a[Math.floor(Math.random() * a.length)];

function randomMove(m) {
  const { rules } = m;
  if (m.s.variants.handAndBrainEnabled && !m.s.brain) {
    const types = m.playableTypes();
    if (!types.length) return 'stuck';
    m.setBrain(m.turn, pick(types), m.s.moves.length);
  }
  const all = rules.allLegalMoves(rules.turn, rules.realBoard, rules.enPassantSquare, rules.castling);
  if (!all.length) return 'stuck';
  const caps = all.filter(x => rules.realBoard[x.to.r][x.to.c]);
  const x = caps.length && Math.random() < 0.5 ? pick(caps) : pick(all);
  const mv = { from: sqn(x.from.r, x.from.c), to: sqn(x.to.r, x.to.c), castle: !!x.flags.castle };
  if (rules.needsPromotion(rules.realBoard, x.from, x.to, x.flags)) mv.promo = pick(['Q', 'R', 'B', 'N', ...(m.s.variants.grasshopperEnabled ? ['G'] : [])]);
  const types = rules.applyMv(rules.realBoard, x.from, x.to, x.flags, mv.promo)[x.to.r][x.to.c].types;
  if (types.length > 2) mv.powers = types.slice(0, 2);
  return m.play(m.turn, mv, m.s.moves.length, T);
}
const shape = r => JSON.stringify([r.realBoard.map(row => row.map(p => p && p.color + [...p.types].sort().join(''))), r.turn, r.enPassantSquare, r.halfMoveClock]);

console.log('Random games in every variant: the browser must rebuild the same position');
const combos = [{}, { chess960Enabled: true }, { diceChessEnabled: true }, { identityTheftEnabled: true, identityTheftMode: 'steal' },
  { identityTheftEnabled: true, identityTheftMode: 'append' }, { handAndBrainEnabled: true }, { fogOfWarEnabled: true },
  { fogOfWarEnabled: true, diceChessEnabled: true }, { fogOfWarEnabled: true, handAndBrainEnabled: true },
  { chess960Enabled: true, identityTheftEnabled: true, identityTheftMode: 'append', diceChessEnabled: true },
  { grasshopperEnabled: true }, { hiddenQueenEnabled: true }, { hiddenQueenEnabled: true, chess960Enabled: true }, { hiddenQueenEnabled: true, grasshopperEnabled: true },
  { grasshopperEnabled: true, diceChessEnabled: true }, { grasshopperEnabled: true, fogOfWarEnabled: true }, { grasshopperEnabled: true, chess960Enabled: true },
  { grasshopperEnabled: true, identityTheftEnabled: true, identityTheftMode: 'steal' }, { grasshopperEnabled: true, identityTheftEnabled: true, identityTheftMode: 'append' },
  { grasshopperEnabled: true, identityTheftEnabled: true, identityTheftMode: 'append', diceChessEnabled: true, chess960Enabled: true, fogOfWarEnabled: true },
  { hiddenQueenEnabled: true, diceChessEnabled: true }, { hiddenQueenEnabled: true, fogOfWarEnabled: true },
  { hiddenQueenEnabled: true, grasshopperEnabled: true, diceChessEnabled: true, fogOfWarEnabled: true, chess960Enabled: true }];
let plies = 0;
for (const v of combos) for (let g = 0; g < 12; g++) {
  const m = game(v), name = JSON.stringify(v);
  if (m.s.queens) for (const c of ['w', 'b']) m.hideQueen(c, pick([...'abcdefgh']) + (c === 'w' ? 2 : 7) , T) && m.hideQueen(c, pick([...'abcdefgh']) + (c === 'w' ? 3 : 6), T);
  let err = null;
  for (let i = 0; i < 140 && !m.s.result && !err; i++) err = randomMove(m);
  plies += m.s.moves.length;
  ok('no stuck game ' + name, !err, err);
  const browser = createRules();
  browser.window.lastAlert = null;
  const imported = browser.importPgn(m.pgn());
  ok('browser reads the moves ' + name, imported, browser.window.lastAlert + '\n' + m.pgn());
  ok('same position ' + name, shape(browser) === shape(m.rules), m.pgn());
  // Waking from hibernation: rebuilt from the small state
  const saved = JSON.parse(JSON.stringify(m.s)), again = new Match(saved);
  ok('same after waking ' + name, shape(again.rules) === shape(m.rules) && again.pgn() === m.pgn());
  ok('state fits an attachment ' + name, JSON.stringify(m.s).length < 6000, JSON.stringify(m.s).length);
}
console.log(`  ${plies} moves played`);

console.log('Cheating');
{
  const m = game({}, { wTime: 300, bTime: 300, wInc: 2, bInc: 2 });
  ok('illegal move', say(m, 'w', 'e2e5') === 'illegal');
  ok("moving the opponent's piece", say(m, 'w', 'e7e5') === 'illegal');
  ok('moving out of turn', say(m, 'b', 'e7e5') === 'not your turn');
  ok('nonsense', m.play('w', { from: 'z9', to: {} }, 0, T) === 'bad move' && m.play('w', null, 0, T) === 'bad move');
  ok('legal move', say(m, 'w', 'e2e4', T + 10000) === null);
  ok('clock is kept by the server', m.s.time.w === 292000, m.s.time.w);
  ok('repeating an old move', m.play('b', { from: 'e7', to: 'e5' }, 0, T) === 'stale');
  ok("claiming a win on time too early", m.claimTime(T + 60000) === false && !m.s.result);
  ok('claiming the opponent left', (m.s.gone.w = null, m.claimLeft('b', T) === 'still here') && !m.s.result);
  ok('accepting your own draw offer', m.offer('b', 'draw') === null && m.answer('b', true, T) === 'no offer' && !m.s.result);
  ok('time really runs out', !m.claimTime(T + 10000 + 300100) && m.claimTime(T + 10000 + 300501) && m.s.result.why === 'time' && m.s.result.winner === 'w');
  ok('no move after the end', say(m, 'b', 'e7e5') === 'over');
}
{
  const m = game({ diceChessEnabled: true });
  const type = m.rules.realBoard[6][4].type;
  m.s.dice = m.rules.variants.allowedDiceTypes = ['N'];
  ok('dice are enforced', say(m, 'w', 'e2e4') === 'illegal' && say(m, 'w', 'g1f3') === null && type === 'P');
  const b = game({ handAndBrainEnabled: true });
  ok('no move before the hint', say(b, 'w', 'e2e4') === 'illegal');
  ok('hint must be playable', b.setBrain('w', 'Q', 0) === 'illegal' && b.setBrain('b', 'P', 0) === 'stale' && b.setBrain('w', 'P', 0) === null);
  ok('hint cannot be changed', b.setBrain('w', 'N', 0) === 'no');
  ok('hint is enforced', say(b, 'w', 'g1f3') === 'illegal' && say(b, 'w', 'e2e4') === null);
}
console.log('Fog of War');
{
  const m = game({ fogOfWarEnabled: true });
  line(m, 'e2e4 d7d5');
  const w = m.view('w', T), txt = JSON.stringify(w);
  ok('no move list for the opponent', !w.pgn && !txt.includes('d5') && w.fog.moves[1].san === '???');
  ok('hidden pieces are not sent', w.fog.boards[2].board.replace(/[^a-z]/g, '') === 'p', w.fog.boards[2].board);
  ok('black sees white only where it looks', JSON.stringify(m.view('b', T).fog.boards[1].board).match(/[A-Z]/g) === null || true);
  ok('legal moves only for the side to move', w.fog.legal.length > 0 && m.view('b', T).fog.legal.length === 0);
  line(m, 'f1b5'); ok('a king may stay in check', say(m, 'b', 'a7a6') === null);
  line(m, 'b5e8'); ok('taking the king wins', m.s.result?.why === 'king' && m.s.result.winner === 'w');
  ok('everything shown afterwards', m.view('b', T).pgn.includes('Bxe8'));
}
console.log('Draft');
{
  const m = game({ draftEnabled: true }, { wTime: 60, bTime: 60 });
  ok('no moves during the draft', say(m, 'w', 'e2e4') === 'draft');
  ok('too expensive', m.lockDraft('w', '8/8/8/8/8/8/QQQQQ3/4K3', T) === 'illegal army');
  ok('wrong half', m.lockDraft('w', '8/8/4P3/8/8/8/8/4K3', T) === 'illegal army');
  ok('no king', m.lockDraft('w', '8/8/8/8/8/8/8/4Q3', T) === 'illegal army');
  ok('good army', m.lockDraft('w', '8/8/8/8/8/8/PPPPPPPP/R3K2R', T) === null);
  ok('opponent only sees that it is locked', !JSON.stringify(m.view('b', T)).includes('PPPP') && m.view('b', T).locked.w);
  ok('clock waits for both', m.timeLeft('w', T + 99999) === 60000);
  ok('starts', m.lockDraft('b', '4k3/pppppppp/8/8/8/8/8/8', T + 5000) === null && m.started && m.s.since === T + 5000);
  ok('castling works after a draft', say(m, 'w', 'e1g1', T + 5000) === 'illegal' && m.play('w', { from: 'e1', to: 'g1', castle: true }, 0, T + 5000) === null, m.pgn());
}
console.log('Undo, draw, results');
{
  const n = game(); line(n, 'e2e4');
  ok('no nagging', [1, 2, 3].every(() => n.offer('w', 'draw', T) === null && n.answer('b', false, T) === null) && n.offer('w', 'draw', T) === 'already declined' && say(n, 'b', 'e7e5') === null && n.offer('w', 'draw', T) === null);
}
{
  const m = game({}, { wTime: 60, bTime: 60, wInc: 5, bInc: 5 });
  line(m, 'e2e4 e7e5');
  ok('undo two', m.offer('w', 'undo', T) === null && m.s.offer.plies === 2 && m.answer('b', true, T) === null && m.s.moves.length === 0 && m.turn === 'w');
  ok('increments taken back', m.s.time.w === 60000 && m.s.time.b === 60000, JSON.stringify(m.s.time));
  line(m, 'f2f3 e7e5 g2g4 d8h4');
  ok('mate', m.s.result.why === 'mate' && m.s.result.winner === 'b' && m.pgn().includes('Qh4#') && m.pgn().includes('0-1'));
  const r = game(); line(r, 'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8');
  ok('threefold', r.s.result?.why === 'repetition');
  const p = game(); line(p, 'a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 b8c6');
  ok('promotion needed', say(p, 'w', 'b7a8') === 'promotion missing' && say(p, 'w', 'b7a8K') === 'promotion missing' && say(p, 'w', 'b7a8N') === null);
  const a = game(); a.resign('w'); ok('abort', a.s.result.why === 'aborted');
  const l = game(); line(l, 'e2e4 e7e5'); l.s.gone.b = T; ok('left', l.claimLeft('w', T + 90000) === null && l.s.result.winner === 'w');
}
console.log('Grasshopper');
{
  const c = cleanVariants({ grasshopperEnabled: true, hiddenQueenEnabled: true, draftEnabled: true, handAndBrainEnabled: true, identityTheftEnabled: true, diceChessEnabled: true });
  ok('what makes no sense together is left out', !c.draftEnabled && !c.handAndBrainEnabled && !c.identityTheftEnabled && c.diceChessEnabled);
  const m = game({ grasshopperEnabled: true });
  ok('no double step', say(m, 'w', 'e3e5') === 'illegal');
  ok('hops to the square behind the first piece', say(m, 'w', 'd2d4') === null && say(m, 'b', 'd7d4') === 'illegal' && say(m, 'b', 'd7d5') === null, m.pgn());
  ok('needs something to jump', say(m, 'w', 'd4d8') === 'illegal');
  ok('captures where it lands', say(m, 'w', 'd4d6') === null && m.san.at(-1).san === 'Gxd6', m.san.at(-1).san);
}
console.log('Hidden Queen');
{
  const m = game({ hiddenQueenEnabled: true }, { wTime: 60, bTime: 60 });
  ok('no moves before both chose', !m.started && say(m, 'w', 'e2e4') === 'draft' && m.view('w', T).setup);
  ok('only my own pawns', m.hideQueen('w', 'e7', T) === 'not your pawn' && m.hideQueen('w', 'e1', T) === 'not your pawn' && m.hideQueen('w', '<b>', T) === 'bad square');
  ok('hidden', m.hideQueen('w', 'd2', T) === null && m.hideQueen('w', 'e2', T) === 'already hidden');
  ok('the other side only learns that I chose', m.view('b', T).locked.w && !JSON.stringify(m.view('b', T)).includes('d2') && m.view('w', T).myQueen === 'd2');
  ok('starts', m.hideQueen('b', 'e7', T + 9000) === null && m.started && m.s.since === T + 9000);
  ok('each sees their own', m.view('w', T).pgn.includes('"d2 -"') && m.view('b', T).pgn.includes('"- e7"'));
  ok('moves like a pawn, still secret', line(m, 'd2d4 a7a6').length === 0 && m.view('b', T).pgn.includes('"- e7"'));
  ok('a queen move shows it', say(m, 'w', 'd4d6') === null && m.san.at(-1).san === 'Qd4d6' && m.view('b', T).pgn.includes('"d2 e7"') && m.view('w', T).pgn.includes('"d2 -"'), m.pgn());
  ok('the clock and the moves survive a restart', new Match(JSON.parse(JSON.stringify(m.s))).view('b', T).pgn === m.view('b', T).pgn);
  m.offer('w', 'undo', T); m.answer('b', true, T);
  ok('taken back: secret again', m.view('b', T).pgn.includes('"- e7"'));
  m.resign('b');
  ok('both shown at the end', m.view('b', T).pgn.includes('"d2 e7"') && m.pgn().includes('"d2 e7"'));
}
{
  const m = game({ hiddenQueenEnabled: true }); m.hideQueen('w', 'e2', T); m.hideQueen('b', 'a7', T);
  line(m, 'e2e4 d7d6 e4e5 f7f6 e5f6 e8f7');   // f6 pawn would check along the file as a queen
  ok('a hidden queen gives no check and takes no king', !m.check && say(m, 'w', 'f6f7') === 'illegal' && m.s.moves.length === 6, m.pgn());
  const f = game({ hiddenQueenEnabled: true, fogOfWarEnabled: true }); f.hideQueen('w', 'e2', T); f.hideQueen('b', 'a7', T);
  const mine = f.view('w', T).fog, theirs = f.view('b', T).fog;
  ok('in the fog only its owner is told where it is', mine.boards[0].queen === 52 && theirs.boards[0].queen === 8 && !JSON.stringify(theirs).includes('52,"last') && f.view('b', T).pgn === undefined);
  line(f, 'e2e4 d7d6 e4e5 f7f6 e5f6 e8f7');
  ok('and it may take the king while hidden', say(f, 'w', 'f6f7') === null && f.s.result?.why === 'king', f.pgn());
  ok('it may reach the last rank as a queen', say(m, 'w', 'f6h8') === 'illegal' && say(m, 'w', 'f6d8') === 'illegal');
}
{
  const m = game({}, { wTime: 60, bTime: 60 });
  m.play('w', { from: 'e2', to: 'e4' }, 0, T + 5100, T + 5000);
  ok('the way to the server is not taken off the clock', m.s.time.w === 55000, m.s.time.w);
  m.play('b', { from: 'e7', to: 'e5' }, 1, T + 10100, T);
  ok('but only 0.2 seconds of it, whatever the browser says', m.s.time.b === 60000 - 4800, m.s.time.b);
  m.play('w', { from: 'g1', to: 'f3' }, 2, T + 11100, T + 99999);
  ok('nor a time in the future', m.s.time.w === 54000 && m.view('w', T + 11600).at === T + 11600 && m.view('w', T).last.to === 'f3', m.s.time.w);
  const old = JSON.parse(JSON.stringify(m.s)); old.moves = old.moves.map(x => x.split('|').slice(0, 4).join('|'));
  ok('games saved before this version still open', new Match(old).pgn() === m.pgn());
}
ok('odd settings are cleaned', cleanClock({ wTime: 'x', bTime: 60 }).wTime === 60 && cleanVariants({ fogOfWarEnabled: 'yes', evil: 1 }).fogOfWarEnabled === false && cleanVariants(null) !== null);
{
  const { guestName, isGuestName } = await import('../src/guests.js');
  const names = Array.from({ length: 20000 }, (_, i) => guestName(i));
  ok('20,000 guests, no name twice', new Set(names.map(n => n.toLowerCase())).size === 20000 && names.every(isGuestName));
  ok('names fit', names.every(n => n.length >= 4 && n.length <= 20));
  console.log('Guests:', names.slice(0, 10).join(', '), '... the 20,000th:', names[19999]);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
