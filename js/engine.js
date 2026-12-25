// --- CHESSOLOGY CORE ENGINE --------------------------------------------------
const FILES = 'abcdefgh';
const PIECE_VALUES = { K: 0, Q: 9, R: 5, B: 3, N: 3, G: 2, P: 1 };
const INIT_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Grasshopper chess: a row of grasshoppers behind the pawns, which lose their double step
const GRASSHOPPER_FEN = 'rnbqkbnr/gggggggg/pppppppp/8/8/PPPPPPPP/GGGGGGGG/RNBQKBNR w KQkq - 0 1';

// The position a game with these variants starts from
function startFenFor(v) {
  const fen = v.grasshopperEnabled ? GRASSHOPPER_FEN : INIT_FEN;
  if (!v.chess960Enabled) return fen;
  const back = generateChess960BackRank();
  return fen.replace('rnbqkbnr', back.toLowerCase()).replace('RNBQKBNR', back);
}

// --- CHESS960 (FISCHER RANDOM) SETUP -----------------------------------------
// Generates a random back rank that satisfies FIDE's Chess960 rules:
//  - bishops on opposite-coloured squares
//  - king strictly between the two rooks
// Both colours use the mirrored rank, exactly like standard chess.
function generateChess960BackRank() {
  const squares = Array(8).fill(null);
  const emptyCols = () => squares.reduce((acc, v, i) => { if (v === null) acc.push(i); return acc; }, []);

  // Bishops: one on an even file, one on an odd file (opposite square colours).
  const evenCols = [0, 2, 4, 6], oddCols = [1, 3, 5, 7];
  squares[evenCols[Math.floor(Math.random() * 4)]] = 'B';
  squares[oddCols[Math.floor(Math.random() * 4)]] = 'B';

  // Queen: any remaining square.
  let empty = emptyCols();
  squares[empty[Math.floor(Math.random() * empty.length)]] = 'Q';

  // Knights: any two remaining squares.
  empty = emptyCols();
  let idx = Math.floor(Math.random() * empty.length);
  squares[empty[idx]] = 'N';
  empty.splice(idx, 1);
  idx = Math.floor(Math.random() * empty.length);
  squares[empty[idx]] = 'N';

  // Rooks + King: exactly 3 squares remain. Sorted ascending, the king goes in
  // the middle slot, guaranteeing it ends up strictly between the two rooks.
  empty = emptyCols().sort((a, b) => a - b);
  squares[empty[0]] = 'R';
  squares[empty[1]] = 'K';
  squares[empty[2]] = 'R';

  return squares.join('');
}

// Builds a full starting FEN for a fresh Chess960 game (mirrored back ranks,
// full castling rights, White to move).
function generateChess960StartFen() {
  const backRank = generateChess960BackRank();
  return `${backRank.toLowerCase()}/pppppppp/8/8/8/8/PPPPPPPP/${backRank} w KQkq - 0 1`;
}

// Derives king/rook home files for castling generation (Chess960-aware) from
// the CURRENT realBoard + castling rights. A castling right being true means
// that king/rook pair hasn't moved yet, so it's still sitting on its actual
// starting square right now - we can just read it straight off the board.
// If no rights remain at all, the result doesn't matter since it'll never be
// consulted again. Call this any time realBoard/castling are freshly set
// from a starting position (new game, FEN import, Chess960 setup, etc).
function deriveChess960Setup() {
  chess960Setup = { kingFile: 4, rookKFile: 7, rookQFile: 0 };
  if (castling.wK || castling.wQ) {
    for (let c = 0; c < 8; c++) {
      if (realBoard[7][c]?.type === 'K' && realBoard[7][c]?.color === 'w') { chess960Setup.kingFile = c; break; }
    }
  } else if (castling.bK || castling.bQ) {
    for (let c = 0; c < 8; c++) {
      if (realBoard[0][c]?.type === 'K' && realBoard[0][c]?.color === 'b') { chess960Setup.kingFile = c; break; }
    }
  }
  if (castling.wK) { for (let c = chess960Setup.kingFile + 1; c < 8; c++) { if (realBoard[7][c]?.type === 'R' && realBoard[7][c]?.color === 'w') { chess960Setup.rookKFile = c; break; } } }
  if (castling.wQ) { for (let c = chess960Setup.kingFile - 1; c >= 0; c--) { if (realBoard[7][c]?.type === 'R' && realBoard[7][c]?.color === 'w') { chess960Setup.rookQFile = c; break; } } }
  if (castling.bK) { for (let c = chess960Setup.kingFile + 1; c < 8; c++) { if (realBoard[0][c]?.type === 'R' && realBoard[0][c]?.color === 'b') { chess960Setup.rookKFile = c; break; } } }
  if (castling.bQ) { for (let c = chess960Setup.kingFile - 1; c >= 0; c--) { if (realBoard[0][c]?.type === 'R' && realBoard[0][c]?.color === 'b') { chess960Setup.rookQFile = c; break; } } }
}

let realBoard = [];
let turn = 'w';
let castling = { wK: true, wQ: true, bK: true, bQ: true };
let enPassantSquare = null;
let halfMoveClock = 0;
let fullMoveNumber = 1;
let selectedSquare = null;
let legal = [];
let realMoveHistory = [];
let boardHistory = [];
let lastMove = null;
let flipped = false;
let opponentFlipped = false;
let over = false;
let viewIndex = 0;
let liveState = null;
// Fog of War online: what the server says I can see and play, { seen, legal }.
// The hidden pieces are not on this board at all, so it can't be worked out here.
let fogView = null;

// Chess960 (Fischer Random): king/rook home files, mirrored for both colors.
// Standard chess keeps the defaults below (king on e-file, rooks on a/h-files),
// so every hardcoded 4/7/0 in castling logic can be replaced by these without
// changing normal chess behaviour at all.
let chess960Setup = { kingFile: 4, rookKFile: 7, rookQFile: 0 };

// `board` and `moveHistory` are plain aliases for the real game state.
// (They used to be masking Proxies for Fog of War, but game logic in app.js
// read through them, which deleted hidden enemy pieces from the real board.
// Fog of War is now applied only when rendering: see renderBoard/renderHist.)
Object.defineProperty(window, 'board', {
  get: () => realBoard,
  set: (val) => { realBoard = val; },
  configurable: true
});

Object.defineProperty(window, 'moveHistory', {
  get: () => realMoveHistory,
  set: (val) => { realMoveHistory = val; },
  configurable: true
});

function initBoard(fen) {
  fogView = null;
  realBoard = Array.from({ length: 8 }, () => Array(8).fill(null));
  // Only the placement field: callers sometimes pass a full FEN ("... w KQkq - 0 1"),
  // which used to add junk pieces past column 7 of the last row.
  fen.trim().split(/\s+/)[0].split('/').slice(0, 8).forEach((row, r) => {
    let c = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        c += +ch;
      } else {
        const type = ch.toUpperCase();
        realBoard[r][c++] = {
          color: ch === type ? 'w' : 'b',
          type: type,
          types: [type]
        };
      }
    }
  });
}

const cloneBoard = b => b.map(r => r.map(s => s ? { ...s, types: s.types ? [...s.types] : [s.type] } : null));

const cloneState = () => ({
  board: cloneBoard(realBoard),
  turn,
  castling: { ...castling },
  enPassantSquare: enPassantSquare ? { ...enPassantSquare } : null,
  halfMoveClock,
  fullMoveNumber,
  lastMove: lastMove ? { ...lastMove } : null,
  dice: window.variants && window.variants.allowedDiceTypes ? [...window.variants.allowedDiceTypes] : null,
  chess960Setup: { ...chess960Setup },
  fogView
});

function restoreState(s) {
  realBoard = cloneBoard(s.board);
  turn = s.turn;
  castling = { ...s.castling };
  enPassantSquare = s.enPassantSquare ? { ...s.enPassantSquare } : null;
  halfMoveClock = s.halfMoveClock;
  fullMoveNumber = s.fullMoveNumber;
  lastMove = s.lastMove ? { ...s.lastMove } : null;
  fogView = s.fogView || null;
  if (s.chess960Setup) chess960Setup = { ...s.chess960Setup };
  if (window.variants && s.dice) {
    window.variants.allowedDiceTypes = [...s.dice];
  } else if (window.variants) {
    window.variants.allowedDiceTypes = [];
  }
}

const inBounds = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const isEnemy = (p, col) => p && p.color !== col;
const isFriend = (p, col) => p && p.color === col;

function boardToFen(boardState, activeColor, castlingRights, enPassantSquare) {
  let fenResult = '';
  for (let r = 0; r < 8; r++) {
    let emptySquaresCount = 0;
    for (let c = 0; c < 8; c++) {
      const p = boardState[r][c];
      if (p) {
        if (emptySquaresCount) {
          fenResult += emptySquaresCount;
          emptySquaresCount = 0;
        }
        fenResult += p.color === 'w' ? p.type : p.type.toLowerCase();
      } else {
        emptySquaresCount++;
      }
    }
    if (emptySquaresCount) fenResult += emptySquaresCount;
    if (r < 7) fenResult += '/';
  }
  
  // Why re-verify the King and Rook exist before outputting castling rights in the FEN?
  // Because custom variants like Identity Theft or Draft Mode might have moved or morphed them,
  // leaving the global castling object happily lying to us.
  const { kingFile: kf, rookKFile: rkf, rookQFile: rqf } = chess960Setup;
  const canCastleWK = castlingRights.wK && boardState[7][kf]?.type === 'K' && boardState[7][kf]?.color === 'w' && boardState[7][rkf]?.type === 'R' && boardState[7][rkf]?.color === 'w';
  const canCastleWQ = castlingRights.wQ && boardState[7][kf]?.type === 'K' && boardState[7][kf]?.color === 'w' && boardState[7][rqf]?.type === 'R' && boardState[7][rqf]?.color === 'w';
  const canCastleBK = castlingRights.bK && boardState[0][kf]?.type === 'K' && boardState[0][kf]?.color === 'b' && boardState[0][rkf]?.type === 'R' && boardState[0][rkf]?.color === 'b';
  const canCastleBQ = castlingRights.bQ && boardState[0][kf]?.type === 'K' && boardState[0][kf]?.color === 'b' && boardState[0][rqf]?.type === 'R' && boardState[0][rqf]?.color === 'b';
  const castlingString = (canCastleWK ? 'K' : '') + (canCastleWQ ? 'Q' : '') + (canCastleBK ? 'k' : '') + (canCastleBQ ? 'q' : '');
  fenResult += ` ${activeColor} ${castlingString || '-'} ${enPassantSquare ? squareToAlg(enPassantSquare.r, enPassantSquare.c) : '-'}`;
  return fenResult;
}

function positionHistory() {
  const counts = {};
  for (let i = boardHistory.length - 1; i >= 0; i--) {
    const s = boardHistory[i];
    const hash = boardToFen(s.board, s.turn, s.castling, s.enPassantSquare);
    counts[hash] = (counts[hash] || 0) + 1;
    // The halfMoveClock resets on pawn moves or captures. 
    // Since those moves are irreversible, it's physically impossible to repeat any position that occurred before them.
    // So we can safely stop looking backward once we hit a reset.
    if (s.halfMoveClock === 0) break;
  }
  const curr = boardToFen(realBoard, turn, castling, enPassantSquare);
  counts[curr] = (counts[curr] || 0) + 1;
  return counts;
}

function isInsufficientMaterial(b) {
  let wk = 0, bk = 0, wn = 0, bn = 0, wb = [], bb = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p) continue;
      const activeTypes = p.types || [p.type];
      if (activeTypes.some(t => 'PRQG'.includes(t))) return false;
      if (activeTypes.includes('K')) {
        if (p.color === 'w') wk++; else bk++;
      }
      if (activeTypes.includes('N')) {
        if (p.color === 'w') wn++; else bn++;
      }
      if (activeTypes.includes('B')) {
        if (p.color === 'w') wb.push((r + c) % 2); else bb.push((r + c) % 2);
      }
    }
  }
  const wm = wn + wb.length, bm = bn + bb.length;
  if (wm === 0 && bm === 0) return true;
  // King + Minor Piece vs King is a draw because it's impossible to force a mate.
  // Unless your opponent actively helps you mate them, which we don't code for.
  if ((wm === 1 && bm === 0) || (wm === 0 && bm === 1)) return true;
  if (wn === 0 && bn === 0 && wb.length === 1 && bb.length === 1 && wb[0] === bb[0]) return true;
  return false;
}

// Can `color` still deliver checkmate by any sequence of legal moves?
// Used when the opponent's flag falls: if not, the game is a draw (FIDE 6.9).
function canStillMate(color, b) {
  let minors = 0, knights = 0;
  const bishopSquares = new Set();
  let oppHasOnlyKing = true;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p) continue;
      const t = p.types || [p.type];
      if (p.color !== color) {
        if (t.some(x => x !== 'K')) oppHasOnlyKing = false;
        continue;
      }
      if (t.some(x => 'PRQG'.includes(x))) return true;
      if (t.includes('N')) { knights++; minors++; }
      else if (t.includes('B')) { bishopSquares.add((r + c) % 2); minors++; }
    }
  }
  if (minors === 0) return false;              // lone king
  if (!oppHasOnlyKing) return true;            // a helpmate is possible
  if (minors === 1) return false;              // K+N or K+B vs K
  if (knights === 0 && bishopSquares.size === 1) return false; // same-coloured bishops only
  return true;
}

function movesForPieceType(type, r, c, b, enPassantSquare, castlingRights, color) {
  const ms = [];
  const add = (toRow, toCol, f = {}) => {
    if (inBounds(toRow, toCol)) ms.push({ r: toRow, c: toCol, ...f });
  };
  if (type === 'P') {
    const pawnDir = color === 'w' ? -1 : 1, startRow = color === 'w' ? 6 : 1;
    if (inBounds(r + pawnDir, c) && !b[r + pawnDir][c]) {
      add(r + pawnDir, c);
      if (r === startRow && !b[r + 2 * pawnDir][c]) add(r + 2 * pawnDir, c, { dp: true });
    }
    for (const colDelta of [-1, 1]) {
      if (inBounds(r + pawnDir, c + colDelta)) {
        if (isEnemy(b[r + pawnDir][c + colDelta], color)) add(r + pawnDir, c + colDelta);
        if (enPassantSquare && r + pawnDir === enPassantSquare.r && c + colDelta === enPassantSquare.c) add(r + pawnDir, c + colDelta, { enp: true });
      }
    }
  } else if (type === 'N') {
    for (const [rowDelta, colDelta] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      if (inBounds(r + rowDelta, c + colDelta) && !isFriend(b[r + rowDelta][c + colDelta], color)) add(r + rowDelta, c + colDelta);
    }
  } else if ('BRQ'.includes(type)) {
    const D = [[-1, -1], [-1, 1], [1, -1], [1, 1]], S = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    const dirs = type === 'B' ? D : type === 'R' ? S : [...D, ...S];
    for (const [rowDelta, colDelta] of dirs) {
      for (let i = 1; i < 8; i++) {
        const toRow = r + rowDelta * i, toCol = c + colDelta * i;
        if (!inBounds(toRow, toCol)) break;
        if (isFriend(b[toRow][toCol], color)) break;
        add(toRow, toCol);
        if (isEnemy(b[toRow][toCol], color)) break;
      }
    }
  } else if (type === 'G') {
    // Along queen lines to the first piece, and down on the square right behind it
    for (const [rowDelta, colDelta] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]) {
      let toRow = r + rowDelta, toCol = c + colDelta;
      while (inBounds(toRow, toCol) && !b[toRow][toCol]) { toRow += rowDelta; toCol += colDelta; }
      toRow += rowDelta; toCol += colDelta;
      if (inBounds(toRow, toCol) && !isFriend(b[toRow][toCol], color)) add(toRow, toCol);
    }
  } else if (type === 'K') {
    for (const [rowDelta, colDelta] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]) {
      if (inBounds(r + rowDelta, c + colDelta) && !isFriend(b[r + rowDelta][c + colDelta], color)) add(r + rowDelta, c + colDelta);
    }
    const bk = color === 'w' ? 7 : 0;
    // Castling rights being true implies neither the king nor that rook has moved,
    // which means the king must currently be sitting on its home file (chess960Setup.kingFile).
    // Standard chess keeps kingFile=4/rookKFile=7/rookQFile=0, so this is a no-op there.
    if (r === bk && c === chess960Setup.kingFile) {
      const rookK = b[bk][chess960Setup.rookKFile];
      const hasRookK = rookK && rookK.color === color && (rookK.type === 'R' || (rookK.types && rookK.types.includes('R')));
      if ((color === 'w' ? castlingRights.wK : castlingRights.bK) && hasRookK && canCastle960Path(b, bk, c, 6, chess960Setup.rookKFile, 5, color)) {
        add(bk, 6, { castle: 'K', rookFrom: chess960Setup.rookKFile });
      }
      const rookQ = b[bk][chess960Setup.rookQFile];
      const hasRookQ = rookQ && rookQ.color === color && (rookQ.type === 'R' || (rookQ.types && rookQ.types.includes('R')));
      if ((color === 'w' ? castlingRights.wQ : castlingRights.bQ) && hasRookQ && canCastle960Path(b, bk, c, 2, chess960Setup.rookQFile, 3, color)) {
        add(bk, 2, { castle: 'Q', rookFrom: chess960Setup.rookQFile });
      }
    }
  }
  return ms;
}

// FIDE Chess960 castling legality check, generalized so it also covers standard chess
// (where it reduces to exactly the old hardcoded a/h-file behaviour):
// - every square the king travels through (start to end, inclusive) must be empty or
//   occupied only by the castling king/rook themselves, and must not be attacked
// - every square the rook travels through (start to end, inclusive) must likewise be
//   empty or occupied only by the castling king/rook themselves
function canCastle960Path(b, row, kingFrom, kingTo, rookFrom, rookTo, color) {
  const minK = Math.min(kingFrom, kingTo), maxK = Math.max(kingFrom, kingTo);
  const minR = Math.min(rookFrom, rookTo), maxR = Math.max(rookFrom, rookTo);
  const mustBeClear = new Set();
  for (let f = minK; f <= maxK; f++) mustBeClear.add(f);
  for (let f = minR; f <= maxR; f++) mustBeClear.add(f);
  mustBeClear.delete(kingFrom);
  mustBeClear.delete(rookFrom);
  for (const f of mustBeClear) {
    if (b[row][f]) return false;
  }
  for (let f = minK; f <= maxK; f++) {
    if (isAttacked(row, f, color, b)) return false;
  }
  return true;
}

function pseudoMoves(r, c, b, enPassantSquare, castlingRights) {
  const p = b[r][c];
  if (!p) return [];
  const { color, type, types } = p;
  const activeTypes = types || [type];
  let ms = [];
  for (const t of activeTypes) {
    ms = ms.concat(movesForPieceType(t, r, c, b, enPassantSquare, castlingRights, color));
  }
  // Hidden Queen: this pawn can also move like a queen, which gives it away (hq).
  // It can't take the king that way: nobody was told they were in check. In the fog nobody ever is.
  if (p.hq) {
    for (const m of movesForPieceType('Q', r, c, b, null, castlingRights, color)) {
      if ((b[m.r][m.c]?.type !== 'K' || window.variants.isFogOfWarActive) && !ms.some(x => x.r === m.r && x.c === m.c)) ms.push({ ...m, hq: true });
    }
  }
  const unique = [];
  const seen = new Set();
  for (const m of ms) {
    const key = `${m.r},${m.c},${m.castle || ''},${m.enp || ''},${m.dp || ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(m);
    }
  }
  return unique;
}

function isAttacked(targetRow, targetCol, color, b) {
  const opp = color === 'w' ? 'b' : 'w';
  const noCast = { wK: false, wQ: false, bK: false, bQ: false };
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const p = b[row][col];
      if (!p || p.color !== opp) continue;

      const activeTypes = p.types || [p.type];
      for (const type of activeTypes) {
        if (type === 'P') {
          // Pawns are weird. movesForPieceType checks if the square is occupied to allow diagonal captures.
          // But a square is still "attacked" by a pawn even if it's empty (e.g., for castling checks). 
          // So we hardcode pawn attack geometry here instead of relying on standard move generation.
          const direction = opp === 'w' ? -1 : 1;
          const isDiagonal = Math.abs(targetCol - col) === 1;
          if (targetRow === row + direction && isDiagonal) {
            return true;
          }
        } else {
          const attacks = movesForPieceType(type, row, col, b, null, noCast, opp);
          if (attacks.some(m => m.r === targetRow && m.c === targetCol)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function findKing(color, b) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (b[r][c]?.type === 'K' && b[r][c]?.color === color) return { r, c };
    }
  }
  return null;
}

function inCheck(color, b) {
  const k = findKing(color, b);
  return k ? isAttacked(k.r, k.c, color, b) : false;
}

function legalMovesForPiece(r, c, b, enPassantSquare, castlingRights, ignoreDice = false) {
  const p = b[r][c];
  if (!p) return [];
  if (fogView && b === realBoard) return fogView.legal.filter(m => m.from === r * 8 + c);
  // Dice Chess / Hand and Brain variants - skip non-allowed piece types
  if (!ignoreDice && window.variants && (window.variants.isDiceChessActive || window.variants.isHandAndBrainActive) && !window.variants.isDicePieceAllowed(p)) {
    return [];
  }
  const col = p.color, raw = pseudoMoves(r, c, b, enPassantSquare, castlingRights), res = [];
  for (const m of raw) {
    const simB = applyMv(b, { r, c }, { r: m.r, c: m.c }, m, m.promo);
    // In Fog of War, you are absolutely allowed to walk your King straight into an ambush.
    // It's a feature, not a bug. If you can't see the check, you suffer the consequences.
    if ((window.variants && window.variants.isFogOfWarActive) || !inCheck(col, simB)) {
      res.push(m);
    }
  }
  return res;
}

function allLegalMoves(col, b, enPassantSquare, castlingRights, ignoreDice = false) {
  const ms = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (b[r][c]?.color === col) {
        // Dice Chess / Hand and Brain variants - skip non-allowed piece types
        if (!ignoreDice && window.variants && (window.variants.isDiceChessActive || window.variants.isHandAndBrainActive) && !window.variants.isDicePieceAllowed(b[r][c])) {
          continue;
        }
        const l = legalMovesForPiece(r, c, b, enPassantSquare, castlingRights, ignoreDice);
        l.forEach(m => ms.push({ from: { r, c }, to: m, flags: m, promo: m.promo }));
      }
    }
  }
  return ms;
}

function applyMv(boardState, from, to, flags, promo) {
  const newBoard = cloneBoard(boardState);
  const p = newBoard[from.r][from.c];

  // Identity Theft variant morph handling (castling never captures, so skip it here)
  if (window.variants && window.variants.isIdentityTheftActive && flags.castle !== 'K' && flags.castle !== 'Q') {
    let captured = newBoard[to.r][to.c];
    if (flags.enp) {
      const dir = p.color === 'w' ? 1 : -1;
      captured = newBoard[to.r + dir][to.c];
    }
    if (captured) {
      window.variants.handleIdentityTheft(p, captured);
    }
  }

  if (flags.castle === 'K' || flags.castle === 'Q') {
    // Chess960-safe: clear both origin squares before placing either piece, since
    // the king's destination file and the rook's origin file (or vice versa) can
    // legitimately coincide once the back rank isn't fixed at e/a/h.
    const bk = from.r;
    const rookFromCol = flags.rookFrom;
    const rookPiece = newBoard[bk][rookFromCol];
    const kingToCol = to.c;
    const rookToCol = flags.castle === 'K' ? 5 : 3;
    newBoard[bk][from.c] = null;
    newBoard[bk][rookFromCol] = null;
    newBoard[bk][kingToCol] = p;
    newBoard[bk][rookToCol] = rookPiece;
    return newBoard;
  }

  newBoard[to.r][to.c] = p;
  newBoard[from.r][from.c] = null;

  if (flags.enp) {
    const dir = p.color === 'w' ? 1 : -1;
    newBoard[to.r + dir][to.c] = null;
  }
  if (flags.hq) {
    p.type = 'Q';
    p.types = ['Q'];
  }
  if (flags.hq || promo) delete p.hq;
  if (promo) {
    p.type = promo;
    if (!p.types) {
      p.types = [promo];
    } else {
      const pIdx = p.types.indexOf('P');
      if (pIdx !== -1) p.types.splice(pIdx, 1);
      if (!p.types.includes(promo)) p.types.push(promo);
      p.types.sort((a, b) => (PIECE_VALUES[b] || 0) - (PIECE_VALUES[a] || 0));
      p.type = p.types[0];   // Identity Theft: the strongest power names the piece
    }
  }
  return newBoard;
}

// Hidden Queen: `picks` = { w: 'e2', b: 'd7' }, null where it isn't known
function markHiddenQueens(picks) {
  for (const color of ['w', 'b']) {
    if (!picks[color]) continue;
    const p = realBoard[8 - Number(picks[color][1])]?.[FILES.indexOf(picks[color][0])];
    if (p && p.color === color && p.type === 'P') p.hq = true;
  }
}

// Does this move end with choosing a new piece?
function needsPromotion(b, from, to, flags) {
  if (flags?.hq) return false;   // it already is a queen
  const p = b[from.r][from.c], target = b[to.r][to.c], v = window.variants;
  if (to.r !== (p.color === 'w' ? 0 : 7)) return false;
  const steal = v.isIdentityTheftActive && v.identityTheftMode === 'steal';
  // Stealing something better than a pawn replaces the promotion. Whoever steals a pawn here
  // would be a pawn on the last rank, so that promotes too.
  if (steal && target && p.type !== 'K') return target.type === 'P';
  return p.type === 'P';
}

function squareToAlg(r, c) { return FILES[c] + (8 - r); }

function moveToSAN(from, to, piece, cap, flags, bb, isMate, isChk, promo, enPassantSnapshot, castlingRightsSnapshot) {
  // enPassantSnapshot and castlingRightsSnapshot are pre-move snapshots so SAN disambiguation is accurate
  const _ep = (enPassantSnapshot !== undefined) ? enPassantSnapshot : enPassantSquare;
  const _cast = (castlingRightsSnapshot !== undefined) ? castlingRightsSnapshot : castling;
  if (flags.castle === 'K') return isMate ? 'O-O#' : isChk ? 'O-O+' : 'O-O';
  if (flags.castle === 'Q') return isMate ? 'O-O-O#' : isChk ? 'O-O-O+' : 'O-O-O';
  let s = '';
  const pType = piece.type;
  // A hidden queen shows itself: always written with the square it came from
  if (flags.hq) return 'Q' + squareToAlg(from.r, from.c) + (cap ? 'x' : '') + squareToAlg(to.r, to.c) + (isMate ? '#' : isChk ? '+' : '');
  if (pType === 'P') {
    if (cap || flags.enp) s = FILES[from.c] + 'x';
    s += squareToAlg(to.r, to.c);
    if (promo) s += '=' + promo;
  } else {
    s += pType;
    const amb = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (r === from.r && c === from.c) continue;
        const p = bb[r][c];
        if (p?.color === piece.color && p?.type === pType && legalMovesForPiece(r, c, bb, _ep, _cast, true).some(m => m.r === to.r && m.c === to.c)) {
          amb.push({ r, c });
        }
      }
    }
    if (amb.length) {
      if (!amb.some(a => a.c === from.c)) s += FILES[from.c];
      else if (!amb.some(a => a.r === from.r)) s += (8 - from.r);
      else s += FILES[from.c] + (8 - from.r);
    }
    if (cap) s += 'x';
    s += squareToAlg(to.r, to.c);
    if (promo) s += '=' + promo;   // Identity Theft: it stole a pawn on the last rank
  }
  return s + (isMate ? '#' : isChk ? '+' : '');
}

// Revokes castling rights for whichever side moved the king or a rook,
// and for any rook square that was captured into.
function updateCastlingAfterMove(piece, from, to) {
  if (piece.type === 'K' || (piece.types && piece.types.includes('K'))) {
    if (turn === 'w') { castling.wK = false; castling.wQ = false; }
    else              { castling.bK = false; castling.bQ = false; }
  }

  // Any move from a rook's home square revokes that side's castling rights,
  // regardless of what piece it currently is (due to Identity Theft). Home
  // squares come from chess960Setup, which defaults to a/h-files in standard chess.
  const { rookKFile, rookQFile } = chess960Setup;
  if (from.r === 7 && from.c === rookKFile) castling.wK = false;
  if (from.r === 7 && from.c === rookQFile) castling.wQ = false;
  if (from.r === 0 && from.c === rookKFile) castling.bK = false;
  if (from.r === 0 && from.c === rookQFile) castling.bQ = false;

  // Capturing into a rook's home square revokes castling rights for that side.
  if (to.r === 7 && to.c === rookKFile) castling.wK = false;
  if (to.r === 7 && to.c === rookQFile) castling.wQ = false;
  if (to.r === 0 && to.c === rookKFile) castling.bK = false;
  if (to.r === 0 && to.c === rookQFile) castling.bQ = false;
}

// --- FEN/PGN IMPORT & EXPORT --------------------------------------------------
// strict = also reject positions that cannot occur in a normal game (used for user imports;
// variants like Draft Mode can legitimately create such positions internally)
function isValidFen(fenStr, strict = false) {
  if (!fenStr) return false;
  const parts = fenStr.trim().split(/\s+/);
  const rows = parts[0].split('/');
  if (rows.length !== 8) return false;

  let wKingCount = 0;
  let bKingCount = 0;

  for (let r = 0; r < 8; r++) {
    const row = rows[r];
    let sum = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        sum += parseInt(ch);
      } else {
        const up = ch.toUpperCase();
        if (/[RNBPQKG]/.test(up)) {
          sum += 1;
          if (ch === 'K') wKingCount++;
          else if (ch === 'k') bKingCount++;
        } else {
          return false;
        }
      }
    }
    if (sum !== 8) return false;
  }

  if (wKingCount !== 1 || bKingCount !== 1) return false;

  // Build the position and check it can actually occur
  const tempBoard = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let r = 0; r < 8; r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) {
        c += parseInt(ch);
      } else {
        const up = ch.toUpperCase();
        // Pawns can never stand on the first or last rank
        if (strict && up === 'P' && (r === 0 || r === 7)) return false;
        tempBoard[r][c] = { type: up, color: ch === up ? 'w' : 'b', types: [up] };
        c++;
      }
    }
  }
  if (parts[1] && parts[1] !== 'w' && parts[1] !== 'b') return false;
  if (parts[2] && !/^(-|[KQkq]{1,4})$/.test(parts[2])) return false;
  if (parts[3] && !/^(-|[a-h][36])$/.test(parts[3])) return false;
  const turnChar = parts[1] === 'b' ? 'b' : 'w';
  const opponentColor = turnChar === 'w' ? 'b' : 'w';
  // The side that just moved cannot be left in check (this also rules out touching kings)
  if (strict && inCheck(opponentColor, tempBoard)) return false;

  return true;
}

function importFen(fenStr, silent = false) {
  if (!isValidFen(fenStr)) {
    if (!silent) alert("Invalid FEN string!");
    return false;
  }
  const backup = cloneState();
  try {
    const parts = fenStr.trim().split(/\s+/);
    initBoard(parts[0]);
    turn = (parts[1] && parts[1] === 'b') ? 'b' : 'w';
    castling = { wK: false, wQ: false, bK: false, bQ: false };
    if (parts[2]) {
      if (parts[2].includes('K')) castling.wK = true;
      if (parts[2].includes('Q')) castling.wQ = true;
      if (parts[2].includes('k')) castling.bK = true;
      if (parts[2].includes('q')) castling.bQ = true;
    }
    enPassantSquare = null;
    if (parts[3] && parts[3] !== '-') {
      const file = parts[3].charCodeAt(0) - 97;
      const rank = 8 - parseInt(parts[3].charAt(1));
      if (file >= 0 && file < 8 && rank >= 0 && rank < 8) {
        enPassantSquare = { r: rank, c: file };
      }
    }
    halfMoveClock = (parts[4]) ? parseInt(parts[4]) : 0;
    if (isNaN(halfMoveClock)) halfMoveClock = 0;
    fullMoveNumber = (parts[5]) ? parseInt(parts[5]) : 1;
    if (isNaN(fullMoveNumber)) fullMoveNumber = 1;

    // Derive king/rook home files for castling generation (Chess960-aware).
    deriveChess960Setup();

    // Check if the FEN has a dice chess suffix (7th field or later)
    const dicePart = parts.find(p => p && p.startsWith('d:'));
    if (dicePart) {
      window.variants.diceChessEnabled = true;
      const diceTypes = dicePart.substring(2).split(',').map(s => s.trim()).filter(Boolean);
      window.variants.allowedDiceTypes = diceTypes;
    }

    selectedSquare = null; legal = []; realMoveHistory = []; boardHistory = []; lastMove = null; over = false;
    viewIndex = 0; liveState = null;
    if (window.app && window.app.hideResultBanner) window.app.hideResultBanner();
    if (window.app && window.app.renderAll) window.app.renderAll();
    return true;
  } catch (err) {
    restoreState(backup);
    if (!silent) alert("Error parsing FEN: " + err.message);
    if (window.app && window.app.renderAll) window.app.renderAll();
    return false;
  }
}

function exportCurrentFen() {
  let fen = boardToFen(realBoard, turn, castling, enPassantSquare) + ` ${halfMoveClock} ${fullMoveNumber}`;
  if (window.variants && window.variants.isDiceChessActive && window.variants.allowedDiceTypes.length > 0) {
    fen += ` d:${window.variants.allowedDiceTypes.join(',')}`;
  }
  return fen;
}

function exportPgn() {
  let headers = "";
  if (window.app && window.app.generatePgnHeaders) {
    headers = window.app.generatePgnHeaders();
  }

  if (window.app && window.app.exportPgnRecursive) {
    return headers + window.app.exportPgnRecursive(realMoveHistory);
  }
  let pgn = "";
  for (let i = 0; i < realMoveHistory.length; i += 2) {
    const num = (i / 2 + 1) + ".";
    const wMove = realMoveHistory[i]?.san || "";
    const bMove = realMoveHistory[i + 1]?.san || "";
    pgn += `${num} ${wMove} ${bMove} `.trim() + " ";
  }
  return headers + pgn.trim();
}

function importPgn(pgnStr) {
  const backup = cloneState();
  const backupHistory = realMoveHistory.slice();
  const backupBoardHistory = boardHistory.slice();
  const backupOver = over;
  const backupVariants = window.variants ? {
    diceChessEnabled: window.variants.diceChessEnabled,
    fogOfWarEnabled: window.variants.fogOfWarEnabled,
    draftEnabled: window.variants.draftEnabled,
    identityTheftEnabled: window.variants.identityTheftEnabled,
    identityTheftMode: window.variants.identityTheftMode,
    handAndBrainEnabled: window.variants.handAndBrainEnabled,
    hiddenQueenEnabled: window.variants.hiddenQueenEnabled,
    hiddenPicks: window.variants.hiddenPicks,
    grasshopperEnabled: window.variants.grasshopperEnabled
  } : null;
  const preservedDice = (window.variants && window.variants.allowedDiceTypes) ? [...window.variants.allowedDiceTypes] : [];
  try {
    const varMatch = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Identity\s+Theft\s+\((.*?)\)"]/i);
    if (varMatch) {
      window.variants.identityTheftEnabled = true;
      window.variants.identityTheftMode = varMatch[1].toLowerCase();
    } else {
      const genericVarMatch = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Identity\s+Theft"]/i);
      if (genericVarMatch) {
        window.variants.identityTheftEnabled = true;
        window.variants.identityTheftMode = 'steal';
      } else {
        window.variants.identityTheftEnabled = false;
      }
    }

    const diceMatch = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Dice\s+Chess"]/i);
    window.variants.diceChessEnabled = !!diceMatch;

    const handBrainMatch = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Hand\s+and\s+Brain"]/i);
    window.variants.handAndBrainEnabled = !!handBrainMatch;

    const draftMatch = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Draft\s+Mode"]/i);
    window.variants.draftEnabled = !!draftMatch;

    const fogMatch = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Fog\s+of\s+War"]/i);
    window.variants.fogOfWarEnabled = !!fogMatch;

    const chess960Match = pgnStr.match(/\[(?:ChessologyVariant|Variant)\s+"Chess960"]/i);
    window.variants.chess960Enabled = !!chess960Match;

    window.variants.grasshopperEnabled = /\[Variant\s+"Grasshopper"]/i.test(pgnStr);
    window.variants.hiddenQueenEnabled = /\[Variant\s+"Hidden\s+Queen"]/i.test(pgnStr);
    const picksMatch = pgnStr.match(/\[HiddenQueens\s+"(-|[a-h][1-8]) (-|[a-h][1-8])"]/);
    const pickOf = s => (s && s !== '-' ? s : null);
    window.variants.hiddenPicks = { w: pickOf(picksMatch?.[1]), b: pickOf(picksMatch?.[2]) };
    window.variants.hidingQueens = false;

    const fenMatch = pgnStr.match(/\[FEN\s+"(.*?)"]/i);
    const startingFen = fenMatch ? fenMatch[1].trim() : INIT_FEN;

    if (!importFen(startingFen, true)) {
      throw new Error("Invalid FEN layout in PGN headers");
    }
    if (window.variants.hiddenQueenEnabled) markHiddenQueens(window.variants.hiddenPicks);

    // Strip header tags only (lines starting with "["), so a "]" inside a comment is safe
    const body = pgnStr.replace(/^\s*\[[^\]]*\]\s*$/gm, "").trim();
    const tokenRegex = /(\{[^}]*\})|(;[^\n]*)|(\()|(\))|(\$\d+)|(\d+\.+)|([^\s(){};]+)/g;
    let tokenMatch;
    const parsedMoves = [];
    let variationDepth = 0;

    while ((tokenMatch = tokenRegex.exec(body)) !== null) {
      const [, braceComment, lineComment, openParen, closeParen, nag, moveNum, word] = tokenMatch;
      if (openParen) { variationDepth++; continue; }
      if (closeParen) { variationDepth = Math.max(0, variationDepth - 1); continue; }
      if (variationDepth > 0) continue;           // side lines are not part of the main line
      if (lineComment || nag || moveNum) continue;
      if (braceComment) {
        const comment = braceComment.slice(1, -1).trim();
        const lastMv = parsedMoves[parsedMoves.length - 1];
        if (lastMv && comment.startsWith("Dice:")) {
          lastMv.dice = comment.substring(5).split(",").map(x => x.trim()).filter(Boolean);
        } else if (lastMv && comment.startsWith("Powers:")) {
          lastMv.powers = comment.substring(7).split(",").map(x => x.trim()).filter(t => /^[PNBRQKG]$/.test(t));
        }
        continue;
      }
      if (word) {
        if (word === "*" || word === "1-0" || word === "0-1" || word === "1/2-1/2") continue;
        // "12.e4" written without a space
        const tok = word.replace(/^\d+\.+/, "");
        if (!tok) continue;
        parsedMoves.push({ san: tok, dice: null, powers: null });
      }
    }

    if (parsedMoves.length === 0) {
      if (window.app && window.app.renderAll) window.app.renderAll();
      return true;
    }

    // SAN normalizer - removes annotation noise for robust matching
    const normSan = s => s
      .replace(/[!?]+$/g, "")
      .replace(/[+#]/g, "")
      .replace(/0/g, "O")
      .replace(/[-–—‑]/g, "-")
      .replace(/x/g, "")
      .replace(/[=\/()]/g, "")
      .replace(/e\.p\.?/g, "")
      .trim();

    for (let moveIdx = 0; moveIdx < parsedMoves.length; moveIdx++) {
      const parsedMv = parsedMoves[moveIdx];
      if (window.variants.diceChessEnabled) {
        window.variants.allowedDiceTypes = parsedMv.dice || [];
      }
      const move = parsedMv.san.replace(/[!?]+$/, "");

      // Identity Theft (append mode) writes the stolen identity as "=XY" at the end of the move
      const idMatch = move.match(/=([KQRBNPG]{2})(?=[+#]?$)/);
      const idCode = idMatch ? idMatch[1] : null;
      const move_ = idMatch ? move.replace(idMatch[0], '') : move;

      const nm = normSan(move_);
      const isCastleTok = /^O-O(-O)?$/.test(nm);
      const destMatch = nm.match(/([a-h][1-8])([QRBNG])?$/);
      const destSq = destMatch ? destMatch[1] : null;
      const promoLetter = destMatch && destMatch[2] ? destMatch[2] : null;

      // Replays accept any legal chess move: dice / brain limits applied when the move was made, not now
      const nxt = allLegalMoves(turn, realBoard, enPassantSquare, castling, true);
      let matched = null;
      const candidates = [];

      
      for (const mv of nxt) {
        const rawFlags = mv.flags;
        const piece = realBoard[mv.from.r][mv.from.c];
        // Only build SAN for moves that can possibly match this token (much faster on long games)
        if (isCastleTok ? !rawFlags.castle : (destSq !== squareToAlg(mv.to.r, mv.to.c))) continue;

        // The move generator has no promotion moves; take the piece from the token
        const isPromoSquare = needsPromotion(realBoard, mv.from, mv.to, rawFlags);
        const promo = isPromoSquare ? (promoLetter || null) : null;

        const bb = cloneBoard(realBoard);
        const cap = rawFlags.enp ? { color: turn === 'w' ? 'b' : 'w', type: 'P' } : realBoard[mv.to.r][mv.to.c];
        const simBoard = applyMv(realBoard, mv.from, mv.to, rawFlags, promo);

        const nextTurn = turn === 'w' ? 'b' : 'w';
        const simCast = { ...castling };
        if (piece.type === 'K') { if (turn === 'w') { simCast.wK = false; simCast.wQ = false; } else { simCast.bK = false; simCast.bQ = false; } }
        for (const sq of [mv.from, mv.to]) {
          if (sq.r === 7 && sq.c === 7) simCast.wK = false;
          if (sq.r === 7 && sq.c === 0) simCast.wQ = false;
          if (sq.r === 0 && sq.c === 7) simCast.bK = false;
          if (sq.r === 0 && sq.c === 0) simCast.bQ = false;
        }
        const simEp = rawFlags.dp ? { r: (mv.from.r + mv.to.r) / 2, c: mv.from.c } : null;

        const chk = inCheck(nextTurn, simBoard);
        const isMate = chk && allLegalMoves(nextTurn, simBoard, simEp, simCast, true).length === 0;

        const san = moveToSAN(mv.from, mv.to, piece, cap, rawFlags, bb, isMate, chk, promo);

        // Tier 1: normalised match (x, =, 0->O, dashes, +, #, e.p., !?, parens all stripped)
        if (normSan(san) === nm || san === move_) {
          matched = { from: mv.from, to: mv.to, flags: rawFlags, promo, piece, cap, san };
          break;
        }
        candidates.push({ san, mv, rawFlags, piece, cap, promo });
      }

      // Tier 2: fallback - match by piece letter + destination square only
      // Handles wrong disambiguation, absent/wrong capture markers, etc.
      if (!matched && destSq) {
        const pieceLetter = /^[NBRQKG]/.test(nm) ? nm[0] : 'P';
        // "Rhb1" / "N1f3": the letters between piece and square say which one moved
        const hint = pieceLetter === 'P' ? '' : nm.slice(1, nm.lastIndexOf(destSq));
        let fuzzy = candidates.filter(c => c.piece.type === pieceLetter);
        if (fuzzy.length > 1) fuzzy = fuzzy.filter(c => [...hint].every(ch => squareToAlg(c.mv.from.r, c.mv.from.c).includes(ch)));
        if (fuzzy.length === 1) {
          const fz = fuzzy[0];
          matched = { from: fz.mv.from, to: fz.mv.to, flags: fz.rawFlags, promo: fz.promo, piece: fz.piece, cap: fz.cap, san: fz.san };
        }
      }

      if (!matched) {
        // Stop instead of silently skipping: skipping corrupts every later move
        const moveNo = Math.floor(realMoveHistory.length / 2) + 1;
        throw new Error(`Move ${moveNo}${turn === 'w' ? '.' : '...'} "${parsedMv.san}" is not legal in this position.`);
      }

      if (matched) {
        boardHistory.push(cloneState());
        realBoard = applyMv(realBoard, matched.from, matched.to, matched.flags, matched.promo);

        if (idCode && window.variants.identityTheftEnabled && window.variants.identityTheftMode === 'append') {
          const p = realBoard[matched.to.r][matched.to.c];
          if (p) {
            p.types = idCode.split('');
            p.types.sort((a, b) => (PIECE_VALUES[b] || 0) - (PIECE_VALUES[a] || 0));
            p.type = p.types[0];
          }
        }
        
        const { piece, cap, flags: f, from, to } = matched;
        updateCastlingAfterMove(piece, from, to);

        enPassantSquare = f.dp ? { r: (from.r + to.r) / 2, c: from.c } : null;
        if (piece.type === 'P' || cap) halfMoveClock = 0; else halfMoveClock++;

        const prev = turn;
        turn = turn === 'w' ? 'b' : 'w';
        if (prev === 'b') fullMoveNumber++;

        const histEntry = {
          // With a hidden queen only the server can tell check from mate
          san: window.variants.hiddenQueenEnabled ? parsedMv.san
            : idCode ? matched.san.replace(/[+#]*$/, tail => idMatch[0] + tail) : matched.san,   // keep the powers in the move list
          turn: prev,
          cap,
          dice: window.variants.diceChessEnabled ? [...window.variants.allowedDiceTypes] : null
        };
        // Identity Theft (append): re-apply the powers the player kept after trimming
        if (parsedMv.powers && parsedMv.powers.length) {
          const moved = realBoard[to.r][to.c];
          if (moved) {
            moved.types = [...parsedMv.powers];
            moved.types.sort((a, b) => (PIECE_VALUES[b] || 0) - (PIECE_VALUES[a] || 0));
            moved.type = moved.types[0];
          }
          histEntry.powers = [...parsedMv.powers];
        }
        realMoveHistory.push(histEntry);
        lastMove = { from, to };
        viewIndex = realMoveHistory.length;
      }
    }

    // A client that only ever sees a game-ending move via PGN replay (e.g.
    // the mated player's own client, importing the winning move sent by
    // their opponent) never runs the local move-execution / doEnd logic
    // that normally detects checkmate/stalemate/draws. Without this, `over`
    // stays false and the status bar keeps reporting "in check" (or worse,
    // "to move") forever instead of "Checkmate" - re-derive it here.
    if (parsedMoves.length > 0 && window.app && window.app.gameState !== 'setup' && !over) {
      const nxtMoves = allLegalMoves(turn, realBoard, enPassantSquare, castling, true);
      const chkNow = inCheck(turn, realBoard);
      const isMateNow = nxtMoves.length === 0 && chkNow;
      const isStaleNow = nxtMoves.length === 0 && !chkNow;
      const currFenNow = boardToFen(realBoard, turn, castling, enPassantSquare);
      const countsNow = positionHistory();
      const isRepNow = countsNow[currFenNow] >= 3;
      const isInsuffNow = !window.variants.fogOfWarEnabled && isInsufficientMaterial(realBoard);
      if (isMateNow || isStaleNow || halfMoveClock >= 100 || isRepNow || isInsuffNow) {
        if (window.app.markRemoteGameOver) {
          window.app.markRemoteGameOver({
            isMate: isMateNow,
            isStale: isStaleNow,
            isRep: isRepNow,
            isInsuff: isInsuffNow,
            is50: halfMoveClock >= 100,
            endTurn: turn
          });
        }
      }
    }

    if (window.app) {
      const diceToggle = document.getElementById('diceChessToggleOffline');
      if (diceToggle) diceToggle.checked = window.variants.diceChessEnabled;

      const handBrainToggle = document.getElementById('handAndBrainToggleOffline');
      if (handBrainToggle) handBrainToggle.checked = window.variants.handAndBrainEnabled;
      
      const theftToggle = document.getElementById('identityTheftToggleOffline');
      if (theftToggle) theftToggle.checked = window.variants.identityTheftEnabled;
      
      if (theftToggle && theftToggle.checked) {
        const theftMode = document.getElementById('identityTheftModeOffline');
        if (theftMode) theftMode.value = window.variants.identityTheftMode || 'steal';
      }

      const draftToggle = document.getElementById('draftModeToggleOffline');
      if (draftToggle) draftToggle.checked = window.variants.draftEnabled;

      const chess960Toggle = document.getElementById('chess960ToggleOffline');
      if (chess960Toggle) chess960Toggle.checked = window.variants.chess960Enabled;

      const queenToggle = document.getElementById('hiddenQueenToggleOffline');
      if (queenToggle) queenToggle.checked = window.variants.hiddenQueenEnabled;

      const grasshopperToggle = document.getElementById('grasshopperToggleOffline');
      if (grasshopperToggle) grasshopperToggle.checked = window.variants.grasshopperEnabled;
    }

    if (window.multi && window.multi.active && window.app && window.app.gameState === 'playing' && window.variants) {
      window.variants.allowedDiceTypes = [];
    }

    selectedSquare = null; legal = [];
    if (window.app && window.app.renderAll) window.app.renderAll();
  } catch (err) {
    restoreState(backup);
    realMoveHistory = backupHistory;
    boardHistory = backupBoardHistory;
    over = backupOver;
    viewIndex = realMoveHistory.length;
    if (backupVariants) Object.assign(window.variants, backupVariants);
    alert("Error importing PGN: " + err.message);
    if (window.app && window.app.renderAll) window.app.renderAll();
    return false;
  }
  return true;
}

window.getVisibleSquares = function(playerColor) {
  if (fogView) return fogView.seen;
  const visible = new Set();
  const noCastlingRights = { wK: false, wQ: false, bK: false, bQ: false };

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = realBoard[r][c];
      if (!p || p.color !== playerColor) continue;

      visible.add(`${r},${c}`);

      const moves = pseudoMoves(r, c, realBoard, enPassantSquare, noCastlingRights);
      moves.forEach(m => visible.add(`${m.r},${m.c}`));
    }
  }
  return visible;
};

