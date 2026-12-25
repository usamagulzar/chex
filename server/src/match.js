// One online game, decided entirely here. No Cloudflare in this file, so it can be tested
// with plain Node (server/test/match.test.mjs).
//
// `state` is everything needed to rebuild the game. It stays small on purpose: it has to
// fit in a WebSocket attachment (16 KB), see game.js.
import { createRules } from './rules.generated.js';

const COLORS = ['w', 'b'];
const other = c => (c === 'w' ? 'b' : 'w');
const idx = (r, c) => r * 8 + c;
const sq = s => ({ r: 8 - Number(s[1]), c: s.charCodeAt(0) - 97 });
const SQUARE = /^[a-h][1-8]$/;
const DRAFT_BUDGET = 39;
const DRAFT_COST = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

export const LAG_GRACE_MS = 500;     // a move already on its way when the clock hits zero still counts
export const LAG_CREDIT_MS = 200;    // at most this much of a move's way here is not taken off the clock
export const LEFT_AFTER_MS = 90000;  // a player gone this long can be declared to have left

// Keeps only what a game may be set up with. Returns null if it makes no sense.
export function cleanVariants(v = {}) {
  v = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const k of ['diceChessEnabled', 'fogOfWarEnabled', 'draftEnabled', 'identityTheftEnabled', 'handAndBrainEnabled', 'chess960Enabled',
    'hiddenQueenEnabled', 'grasshopperEnabled']) out[k] = v[k] === true;
  out.identityTheftMode = v.identityTheftMode === 'append' ? 'append' : 'steal';
  if (out.chess960Enabled) out.draftEnabled = false;
  // These two change what a pawn or the army is, so the others make no sense on top
  if (out.grasshopperEnabled) out.chess960Enabled = false;
  if (out.hiddenQueenEnabled || out.grasshopperEnabled) {
    for (const k of ['diceChessEnabled', 'fogOfWarEnabled', 'draftEnabled', 'identityTheftEnabled', 'handAndBrainEnabled']) out[k] = false;
  }
  return out;
}
export function cleanClock(c = {}) {
  c = c && typeof c === 'object' ? c : {};
  const num = (x, max) => Math.min(max, Math.max(0, Math.floor(Number(x) || 0)));
  const out = { wTime: num(c.wTime, 86400), bTime: num(c.bTime, 86400), wInc: num(c.wInc, 3600), bInc: num(c.bInc, 3600) };
  // A clock for one side only would leave the other at zero from the start
  if (!out.wTime !== !out.bTime) out.wTime = out.bTime = Math.max(out.wTime, out.bTime);
  return out;
}

export class Match {
  // players: { w: { uid, name }, b: { uid, name } }
  static create({ id, players, variants, clock }, now) {
    variants = cleanVariants(variants);
    clock = cleanClock(clock);
    const m = new Match({
      v: 0, id, players, variants, clock, createdAt: now,
      startFen: null, moves: [], draft: { w: null, b: null },
      dice: [], brain: null, offer: null, result: null,
      time: { w: clock.wTime * 1000, b: clock.bTime * 1000 }, since: null,
      gone: { w: now, b: now }
    });
    if (variants.hiddenQueenEnabled) {
      m.s.setup = m.rules.startFenFor(variants);   // shown while both choose their pawn
      m.s.queens = { w: null, b: null };
    } else if (!variants.draftEnabled) {
      m.begin(m.rules.startFenFor(variants), now);
    }
    return m;
  }

  constructor(state) {
    this.s = state;
    this.rules = createRules();
    this.setUpRules();
    if (state.startFen) this.replay();
  }

  get timed() { return this.s.clock.wTime > 0; }
  get started() { return !!this.s.startFen; }
  get turn() { return this.rules.turn; }

  setUpRules() {
    const v = this.rules.variants, sv = this.s.variants;
    Object.assign(v, sv, { draftEnabled: false, allowedDiceTypes: [], brainSuggestedPiece: null });
  }

  begin(fen, now) {
    this.s.startFen = fen;
    this.s.since = now;
    this.replay();
    if (!this.finishIfOver(null)) this.newTurn();
  }

  // Rebuilds the board from the stored moves
  replay() {
    const { rules, s } = this;
    this.san = [];
    this.fog = { w: [], b: [] };
    rules.importFen(s.startFen, true);
    // importFen only reads the first rank flags; 960 needs the real king and rook files
    rules.deriveChess960Setup();
    this.queenOut = { w: false, b: false };
    if (s.queens) rules.markHiddenQueens(s.queens);
    this.noteFog();
    for (const code of s.moves) {
      const { from, to, castle, promo, powers, dice, san } = decode(code);
      const flags = this.findMove(from, to, castle, true);
      this.apply(from, to, flags, promo, powers, dice, san);
    }
    rules.variants.allowedDiceTypes = [...s.dice];
    rules.variants.brainSuggestedPiece = s.brain;
  }

  // The legal move of this piece, or undefined
  findMove(from, to, castle, ignoreDice = false) {
    const { rules } = this;
    return rules.legalMovesForPiece(from.r, from.c, rules.realBoard, rules.enPassantSquare, rules.castling, ignoreDice)
      .find(m => m.r === to.r && m.c === to.c && !!m.castle === !!castle);
  }

  // --- Moves ---
  // sentAt: when the player made it, in server time as far as their browser knows
  // move: { from: 'e2', to: 'e4', castle?: true, promo?: 'Q', powers?: ['Q','N'] }
  // Returns null, or why it was refused.
  play(color, move, ply, now, sentAt = now) {
    const { rules, s } = this;
    if (s.result) return 'over';
    if (!this.started) return 'draft';
    if (ply !== s.moves.length) return 'stale';
    if (rules.turn !== color) return 'not your turn';
    if (!move || !SQUARE.test(move.from) || !SQUARE.test(move.to)) return 'bad move';
    if (this.flagFallen(now, LAG_GRACE_MS)) { this.endOnTime(color); return 'time'; }

    const from = sq(move.from), to = sq(move.to), board = rules.realBoard;
    const flags = board[from.r][from.c]?.color === color && this.findMove(from, to, move.castle);
    if (!flags) return 'illegal';

    const needsPromo = !flags.hq && this.needsPromotion(from, to);
    if (needsPromo && !['Q', 'R', 'B', 'N', ...(s.variants.grasshopperEnabled ? ['G'] : [])].includes(move.promo)) return 'promotion missing';
    const promo = needsPromo ? move.promo : null;

    // Identity Theft (append): a piece keeps at most two powers, chosen by the player
    const types = rules.applyMv(board, from, to, flags, promo)[to.r][to.c].types;
    let powers = null;
    if (types.length > 2 && board[to.r][to.c]?.type !== 'K') {   // taking the king ends the game anyway
      powers = Array.isArray(move.powers) ? [...new Set(move.powers)] : [];
      if (powers.length !== 2 || !powers.every(t => types.includes(t))) return 'powers missing';
      powers.sort((a, b) => rules.PIECE_VALUES[b] - rules.PIECE_VALUES[a]);
    }

    if (this.timed) {
      const way = Math.min(LAG_CREDIT_MS, Math.max(0, now - (Number(sentAt) || now)));
      const used = Math.max(0, now - s.since - way);
      s.time[color] = Math.max(0, s.time[color] - used) + s.clock[color + 'Inc'] * 1000;
    }
    s.since = now;
    const dice = s.variants.diceChessEnabled ? [...s.dice] : null;
    const cap = this.apply(from, to, flags, promo, powers, dice);
    s.moves.push(encode({ from: move.from, to: move.to, castle: !!flags.castle, promo, powers, dice, san: this.san.at(-1).san }));
    s.offer = null;
    if (!this.finishIfOver(cap)) this.newTurn();
    this.touch();
    return null;
  }

  needsPromotion(from, to) {
    const { rules } = this, v = rules.variants;
    const p = rules.realBoard[from.r][from.c], target = rules.realBoard[to.r][to.c];
    if (to.r !== (p.color === 'w' ? 0 : 7)) return false;
    const steal = v.identityTheftEnabled && v.identityTheftMode === 'steal';
    if (p.type === 'P' && !(steal && target && target.type !== 'P')) return true;
    return !!(steal && p.type !== 'K' && target && target.type === 'P');
  }

  // Puts a move known to be legal on the board; the same bookkeeping as execMoveDirect in app.js
  // `known`: its notation, when a saved game is set up again
  apply(from, to, flags, promo, powers, dice, known) {
    const { rules } = this, v = rules.variants;
    const color = rules.turn, before = rules.cloneBoard(rules.realBoard);
    const piece = before[from.r][from.c];
    const cap = flags.enp ? { color: other(color), type: 'P' } : (flags.castle ? null : before[to.r][to.c]);
    rules.boardHistory.push(rules.cloneState());
    const ep = rules.enPassantSquare, cast = { ...rules.castling };
    if (dice) v.allowedDiceTypes = [...dice];
    v.brainSuggestedPiece = null;

    rules.realBoard = rules.applyMv(rules.realBoard, from, to, flags, promo);
    if (flags.hq) this.queenOut[color] = true;
    rules.updateCastlingAfterMove(piece, from, to);
    rules.enPassantSquare = flags.dp ? { r: (from.r + to.r) / 2, c: from.c } : null;
    if (piece.type === 'P' || cap) rules.halfMoveClock = 0; else rules.halfMoveClock++;
    rules.turn = other(color);
    if (color === 'b') rules.fullMoveNumber++;
    rules.lastMove = { from, to };

    const moved = rules.realBoard[to.r][to.c];
    const fog = v.fogOfWarEnabled;
    if (known) {
      if (powers) { moved.types = [...powers]; moved.type = powers[0]; }
      this.san.push({ san: known, turn: color, cap: cap ? { color: cap.color, type: cap.type } : null, dice, powers });
      this.noteFog();
      return cap;
    }
    const replies = rules.allLegalMoves(rules.turn, rules.realBoard, rules.enPassantSquare, rules.castling, true).length;
    const check = !fog && rules.inCheck(rules.turn, rules.realBoard);
    let san = rules.moveToSAN(from, to, piece, cap, flags, before, replies === 0 && check, check, promo, ep, cast);

    if (powers) { moved.types = [...powers]; moved.type = powers[0]; }
    if (v.identityTheftEnabled && v.identityTheftMode === 'append' && moved?.types.length === 2) {
      const tail = san.match(/[+#]*$/)[0];
      san = san.slice(0, san.length - tail.length) + '=' + moved.types.join('') + tail;
    }
    this.san.push({ san, turn: color, cap: cap ? { color: cap.color, type: cap.type } : null, dice, powers });
    this.replies = replies;
    this.check = check;
    this.noteFog();
    return cap;
  }

  // Ends the game if the position does. `cap` = what the last move captured.
  finishIfOver(cap) {
    const { rules, s } = this;
    if (this.san.length === 0) {
      this.replies = rules.allLegalMoves(rules.turn, rules.realBoard, rules.enPassantSquare, rules.castling, true).length;
      this.check = !s.variants.fogOfWarEnabled && rules.inCheck(rules.turn, rules.realBoard);
    }
    const mover = other(rules.turn), b = rules.realBoard;
    if (cap && cap.type === 'K') return this.end('king', mover);
    if (this.replies === 0) return this.check ? this.end('mate', mover) : this.end('stalemate', null);
    if (rules.halfMoveClock >= 100) return this.end('50', null);
    const fen = rules.boardToFen(b, rules.turn, rules.castling, rules.enPassantSquare);
    if (rules.positionHistory()[fen] >= 3) return this.end('repetition', null);
    if (!s.variants.fogOfWarEnabled && rules.isInsufficientMaterial(b)) return this.end('material', null);
    return false;
  }

  end(why, winner) {
    this.s.result = { why, winner };
    this.s.offer = null;
    if (this.timed && this.s.since) this.stopClock();
    this.s.dice = []; this.s.brain = null;
    this.touch();
    return true;
  }
  stopClock() { this.s.since = null; }
  touch() { this.s.v++; }

  // Dice and brain hint for the side now to move
  newTurn() {
    const { rules, s } = this, v = rules.variants;
    s.dice = []; s.brain = null;
    v.brainSuggestedPiece = null;
    if (s.variants.diceChessEnabled) { v.rollDice(rules.turn); s.dice = [...v.allowedDiceTypes]; }
    // Through the fog a player's own engine can't see the position, so the server picks a piece
    if (s.variants.handAndBrainEnabled && s.variants.fogOfWarEnabled) {
      const types = this.playableTypes();
      s.brain = v.brainSuggestedPiece = types[Math.floor(Math.random() * types.length)];
    }
  }

  // Piece types that can make a move now (within the dice, if any)
  playableTypes() {
    const { rules, s } = this, v = rules.variants;
    const types = new Set();
    v.handAndBrainEnabled = false;
    for (const m of rules.allLegalMoves(rules.turn, rules.realBoard, rules.enPassantSquare, rules.castling)) {
      types.add(rules.realBoard[m.from.r][m.from.c].type);
    }
    v.handAndBrainEnabled = s.variants.handAndBrainEnabled;
    return [...types];
  }

  // Hand and Brain: the hint comes from the Stockfish in the mover's own browser (it is far
  // too big for the server). It is taken once per move and must be playable.
  setBrain(color, piece, ply) {
    const { rules, s } = this;
    if (s.result || !this.started || !s.variants.handAndBrainEnabled || s.brain) return 'no';
    if (color !== rules.turn || ply !== s.moves.length) return 'stale';
    if (!this.playableTypes().includes(piece)) return 'illegal';
    s.brain = rules.variants.brainSuggestedPiece = piece;
    this.touch();
    return null;
  }

  // --- Draft Mode ---
  // fen: the placement of my own army only
  lockDraft(color, fen, now) {
    const s = this.s;
    if (s.result || this.started || !s.variants.draftEnabled) return 'no draft';
    if (s.draft[color]) return 'already locked';
    if (!validDraft(color, fen)) return 'illegal army';
    s.draft[color] = fen;
    if (s.draft.w && s.draft.b) {
      const { rules } = this;
      rules.initBoard(s.draft.w);
      const white = rules.realBoard;
      rules.initBoard(s.draft.b);
      const board = rules.realBoard.map((row, r) => row.map((p, c) => p || white[r][c]));
      const all = { wK: true, wQ: true, bK: true, bQ: true };
      this.begin(rules.boardToFen(board, 'w', all, null) + ' 0 1', now);
    }
    this.touch();
    return null;
  }

  // --- Hidden Queen ---
  // square: the pawn of mine that is secretly a queen
  hideQueen(color, square, now) {
    const s = this.s;
    if (s.result || this.started || !s.queens) return 'no';
    if (s.queens[color]) return 'already hidden';
    if (typeof square !== 'string' || !SQUARE.test(square)) return 'bad square';
    this.rules.initBoard(s.setup);
    const { r, c } = sq(square), p = this.rules.realBoard[r][c];
    if (p?.color !== color || p.type !== 'P') return 'not your pawn';
    s.queens[color] = square;
    if (s.queens.w && s.queens.b) this.begin(s.setup, now);
    this.touch();
    return null;
  }

  // --- Clock ---
  timeLeft(color, now) {
    const s = this.s;
    const running = this.timed && s.since && !s.result && this.started && this.turn === color;
    return running ? s.time[color] - (now - s.since) : s.time[color];
  }
  flagFallen(now, grace = 0) {
    return this.timed && this.started && !this.s.result && this.timeLeft(this.turn, now) <= -grace;
  }
  endOnTime(loser) {
    this.s.time[loser] = 0;
    const winner = other(loser);
    // FIDE 6.9: no win on time for a side that could never give mate
    return this.rules.canStillMate(winner, this.rules.realBoard) ? this.end('time', winner) : this.end('time-material', null);
  }
  // Someone says a clock ran out. True if the game ended.
  claimTime(now) {
    return this.flagFallen(now, LAG_GRACE_MS) ? this.endOnTime(this.turn) : false;
  }

  // --- Ending and changing the game by hand ---
  resign(color) {
    if (this.s.result) return 'over';
    this.s.moves.length < 2 ? this.end('aborted', null) : this.end('resign', other(color));
    return null;
  }
  claimLeft(color, now) {
    const gone = this.s.gone[other(color)];
    if (this.s.result) return 'over';
    if (!gone || now - gone < LEFT_AFTER_MS) return 'still here';
    this.s.moves.length < 2 ? this.end('aborted', null) : this.end('left', color);
    return null;
  }

  offer(color, type, now) {
    const s = this.s;
    if (s.result || !this.started) return 'no';
    if (type !== 'draw' && type !== 'undo') return 'no';
    let plies = 0;
    if (type === 'undo') {
      plies = this.turn === color ? 2 : 1;       // my last move, and the reply if there is one
      if (s.moves.length < plies) return 'nothing to undo';
    }
    const no = s.said?.[color];
    if (no && no.n === s.moves.length && no.times >= 3) return 'already declined';   // no nagging
    if (s.offer && s.offer.by !== color && s.offer.type === type) return this.answer(color, true, now);
    s.offer = { type, by: color, plies };
    this.touch();
    return null;
  }

  answer(color, yes, now) {
    const s = this.s, o = s.offer;
    if (!o || o.by === color || s.result) return 'no offer';
    s.offer = null;
    this.touch();
    if (!yes) {
      const n = s.moves.length, no = s.said?.[o.by];
      s.said = { ...s.said, [o.by]: { n, times: no?.n === n ? no.times + 1 : 1 } };
      return null;
    }
    if (o.type === 'draw') { this.end('agreed', null); return null; }
    if (this.timed) {
      // The thinking time stays used; the increments of the undone moves are taken back
      s.time[this.turn] = Math.max(1000, s.time[this.turn] - (now - s.since));
      for (let i = 0; i < o.plies; i++) {
        const c = this.san[this.san.length - 1 - i].turn;
        s.time[c] = Math.max(1000, s.time[c] - s.clock[c + 'Inc'] * 1000);
      }
    }
    s.since = now;
    const last = decode(s.moves[s.moves.length - o.plies]);
    s.moves.length -= o.plies;
    s.dice = last.dice || []; s.brain = null;    // the same dice again, or undo would be a free re-roll
    this.replay();
    if (s.variants.handAndBrainEnabled && s.variants.fogOfWarEnabled) this.newTurn();
    return null;
  }

  // --- What a player is told ---
  // `viewer`: only what this player may know. Nobody = everything, for the finished game
  headers(viewer) {
    const s = this.s, v = s.variants, cap = n => n.charAt(0).toUpperCase() + n.slice(1);
    const day = new Date(s.createdAt).toISOString().slice(0, 10).replace(/-/g, '.');
    const score = !s.result ? '*' : s.result.winner ? (s.result.winner === 'w' ? '1-0' : '0-1') : s.result.why === 'aborted' ? '*' : '1/2-1/2';
    let h = `[Event "Online Game"]\n[Site "Chex"]\n[Date "${day}"]\n[White "${cap(s.players.w.name)}"]\n[Black "${cap(s.players.b.name)}"]\n[Result "${score}"]\n`;
    if (s.startFen !== this.rules.INIT_FEN) h += `[FEN "${s.startFen}"]\n[SetUp "1"]\n`;
    if (v.identityTheftEnabled) h += `[Variant "Identity Theft (${v.identityTheftMode})"]\n`;
    if (v.diceChessEnabled) h += '[Variant "Dice Chess"]\n';
    if (v.handAndBrainEnabled) h += '[Variant "Hand and Brain"]\n';
    if (v.fogOfWarEnabled) h += '[Variant "Fog of War"]\n';
    if (v.chess960Enabled) h += '[Variant "Chess960"]\n';
    if (v.grasshopperEnabled) h += '[Variant "Grasshopper"]\n';
    if (v.hiddenQueenEnabled) {
      const known = c => (!viewer || s.result || viewer === c || this.queenOut[c] ? s.queens[c] : null) || '-';
      h += `[Variant "Hidden Queen"]\n[HiddenQueens "${known('w')} ${known('b')}"]\n`;
    }
    return h + '\n';
  }
  pgn(viewer) {
    if (!this.started) return '';
    return this.headers(viewer) + this.san.map((m, i) => {
      let t = (i % 2 ? '' : `${i / 2 + 1}. `) + m.san;
      if (m.dice?.length) t += ` {Dice: ${m.dice.join(',')}}`;
      if (m.powers) t += ` {Powers: ${m.powers.join(',')}}`;
      return t;
    }).join(' ');
  }

  view(color, now) {
    const s = this.s;
    const out = {
      v: s.v, n: s.moves.length, at: now, started: this.started,
      dice: s.dice, brain: s.brain, offer: s.offer, result: s.result,
      locked: { w: !!s.draft.w, b: !!s.draft.b },
      myArmy: this.started ? null : s.draft[color]
    };
    if (this.timed) {
      out.time = { w: Math.max(0, this.timeLeft('w', now)), b: Math.max(0, this.timeLeft('b', now)) };
      out.side = this.started && !s.result ? this.turn : null;
    }
    // In Fog of War a player gets only what they can see, until the game is over
    if (s.variants.fogOfWarEnabled && this.started && !s.result) out.fog = this.fogView(color);
    else {
      out.pgn = this.pgn(color);
      if (s.moves.length) out.last = lastMove(s.moves.at(-1));
    }
    if (s.queens && !this.started) {
      out.setup = s.setup;
      out.locked = { w: !!s.queens.w, b: !!s.queens.b };
      out.myQueen = s.queens[color];
    }
    return out;
  }

  noteFog() {
    if (!this.s.variants.fogOfWarEnabled) return;
    const { rules } = this;
    for (const color of COLORS) {
      const seen = rules.getVisibleSquares(color);
      const extra = {};
      let board = '';
      rules.realBoard.forEach((row, r) => row.forEach((p, c) => {
        if (!p || !seen.has(`${r},${c}`)) { board += '.'; return; }
        board += p.color === 'w' ? p.type : p.type.toLowerCase();
        if (p.types.length > 1) extra[idx(r, c)] = p.types.join('');
      }));
      const lm = rules.lastMove;
      const last = lm && (rules.turn !== color || (seen.has(`${lm.from.r},${lm.from.c}`) && seen.has(`${lm.to.r},${lm.to.c}`))) ? lm : null;
      this.fog[color].push({ board, extra, seen: [...seen].map(k => idx(+k[0], +k[2])), last });
    }
  }

  fogView(color) {
    const { rules, s } = this;
    const mine = rules.turn === color;
    return {
      turn: rules.turn,
      castling: { K: rules.castling[color + 'K'], Q: rules.castling[color + 'Q'] },
      startFen: s.variants.chess960Enabled ? s.startFen : null,   // drafted armies stay secret
      boards: this.fog[color],
      moves: this.san.map(m => (m.turn === color ? { san: m.san, turn: m.turn, cap: m.cap, dice: m.dice } : { san: '???', turn: m.turn, cap: null, dice: m.dice })),
      legal: mine ? rules.allLegalMoves(color, rules.realBoard, rules.enPassantSquare, rules.castling)
        .map(m => { const { r, c, ...flags } = m.flags; return { from: idx(m.from.r, m.from.c), to: idx(r, c), flags }; }) : []
    };
  }
}

// --- Helpers ---
// "e7e8" + "o" for castling | promotion | powers | dice | notation
function encode({ from, to, castle, promo, powers, dice, san }) {
  return [from + to + (castle ? 'o' : ''), promo || '', (powers || []).join(''), dice ? dice.join('') : '-', san].join('|');
}
function decode(code) {
  const [mv, promo, powers, dice, san] = code.split('|');
  return {
    from: sq(mv.slice(0, 2)), to: sq(mv.slice(2, 4)), castle: mv[4] === 'o', promo: promo || null,
    powers: powers ? powers.split('') : null, dice: dice === '-' ? null : dice.split(''), san
  };
}
// The same for the players
function lastMove(code) {
  const { castle, promo, powers, dice } = decode(code);
  return { from: code.slice(0, 2), to: code.slice(2, 4), castle, promo, powers, dice };
}

function validDraft(color, fen) {
  if (typeof fen !== 'string' || fen.length > 80) return false;
  const rows = fen.split('/');
  if (rows.length !== 8) return false;
  let kings = 0, cost = 0;
  for (let r = 0; r < 8; r++) {
    let files = 0;
    for (const ch of rows[r]) {
      if (/[1-8]/.test(ch)) { files += +ch; continue; }
      if (!(color === 'w' ? /[PNBRQK]/ : /[pnbrqk]/).test(ch)) return false;
      if (color === 'w' ? r < 4 : r > 3) return false;
      files++;
      cost += DRAFT_COST[ch.toUpperCase()];
      if (ch.toUpperCase() === 'K') kings++;
    }
    if (files !== 8) return false;
  }
  return kings === 1 && cost <= DRAFT_BUDGET;
}

// The result as the app words it ("Black Wins!", "Bilal2 won on time", ...)
export function resultText({ why, winner }, players) {
  const cap = n => n.charAt(0).toUpperCase() + n.slice(1);
  if (why === 'aborted') return 'Aborted';
  if (!winner) return 'Draw';
  if (why === 'time') return `${cap(players[winner].name)} won on time`;
  if (why === 'resign' || why === 'left') return `${cap(players[other(winner)].name)} Resigned`;
  return winner === 'w' ? 'White Wins!' : 'Black Wins!';
}
