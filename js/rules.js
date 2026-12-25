// --- THE RULES OF THE CHOSEN GAME -------------------------------------------------
// Shown on the setup panel. The sentences follow what js/engine.js, js/variants.js and
// server/src/match.js really do: change them together.
// v: the variant switches, as in window.variants. timed: is there a clock?
// Returns [{ title, icon, lines }].
function gameRules(v, { timed = false } = {}) {
  const out = [], mixed = [];
  const add = (on, title, icon, lines) => { if (on) out.push({ title, icon, lines: lines.filter(Boolean) }); };
  const append = v.identityTheftMode === 'append';

  add(v.draftEnabled, 'Draft', 'coins', [
    'Buy your army with 39 points: pawn 1, knight 3, bishop 3, rook 5, queen 9. The king is free and required.',
    'Place it on your own half. The other player can\'t see it until both armies are locked in.',
    'You can castle if your king is on e1 (e8 for Black) and a rook is in the corner.',
    timed && 'The clock starts when both armies are locked in.'
  ]);
  add(v.chess960Enabled, 'Chess960', 'shuffle', [
    'The back row is shuffled, the same way for both sides. The king starts between the rooks.',
    'After castling, king and rook stand where they do in normal chess.',
    'To castle, move the king there or tap your king and then the rook.'
  ]);
  add(v.grasshopperEnabled, 'Grasshopper', 'grasshopper', [
    'Eight grasshoppers stand behind your pawns.',
    'A grasshopper moves in any queen direction. It jumps over the first piece it meets, yours or theirs, and lands on the very next square. It can capture there.',
    'Pawns move only one square, and can also promote to a grasshopper.'
  ]);
  add(v.hiddenQueenEnabled, 'Hidden Queen', 'crown', [
    'Before the first move, each player secretly picks one pawn. It can also move like a queen.',
    'It looks like a pawn until it makes a move only a queen can make. Then it is a queen for all to see.',
    'While hidden, its queen moves give no check and can\'t take the king.',
    'If it is captured or promoted while hidden, the other player isn\'t told until the game ends.',
    timed && 'The clock starts when both have picked.'
  ]);
  add(v.fogOfWarEnabled, 'Fog of War', 'cloud-fog', [
    'You see only your own pieces and the squares they can move to.',
    'You aren\'t warned about checks, and you may move into one.'
  ]);
  add(v.diceChessEnabled, 'Dice', 'dices', [
    'Each turn the dice pick two kinds of piece, and you must move one of those. They only pick kinds that can move.',
    'If only two kinds can move, or you have two pieces or fewer, there is no limit.'
  ]);
  add(v.handAndBrainEnabled, 'Hand and Brain', 'brain', [
    'Each turn the engine names a kind of piece. You choose which one to move, and where.'
  ]);
  add(v.identityTheftEnabled, 'Identity Theft', 'venetian-mask', append ? [
    'A piece that captures also gains the powers of what it took.',
    'A piece keeps two powers at most. With a third, you choose which two stay.',
    'A queen already covers rook, bishop and pawn. Kings gain nothing.'
  ] : [
    'A piece that captures turns into what it took. Take a pawn and it becomes a pawn.',
    'A pawn that captures a bigger piece on the last row becomes that piece instead of promoting.',
    'Kings never change.'
  ]);

  if (v.diceChessEnabled && !v.fogOfWarEnabled) mixed.push('In check, the dice only pick pieces that can get you out of it.');
  if (v.diceChessEnabled && v.fogOfWarEnabled) mixed.push('Both players see the dice, so a roll tells you a little about the hidden army.');
  if (v.diceChessEnabled && v.identityTheftEnabled) mixed.push(append
    ? 'A piece with two powers may move if the dice show either one, and can then use both.'
    : 'For the dice, a piece counts as what it is now.');
  if (v.draftEnabled && (v.diceChessEnabled || v.handAndBrainEnabled)) mixed.push(`${v.diceChessEnabled ? 'The dice' : 'The engine'} join${v.diceChessEnabled ? '' : 's'} in once both armies are locked in.`);
  if (v.draftEnabled && v.fogOfWarEnabled) mixed.push('The drafted army stays hidden in the fog after the game starts.');
  if (v.chess960Enabled && v.fogOfWarEnabled) mixed.push('Both back rows are the same, so you know how the other side started.');
  if (v.hiddenQueenEnabled && v.grasshopperEnabled) mixed.push('Pawns have no two-square move here, so moving two squares gives the hidden queen away.');
  if (mixed.length) out.push({ title: 'Together', icon: 'plus', lines: mixed });

  out.push({
    title: out.length ? 'Winning' : 'Standard chess', icon: 'trophy', lines: [
      v.fogOfWarEnabled ? 'Capture the king to win.' : 'Checkmate the king to win.',
      `It is a draw by stalemate, when a position comes up three times, or after 50 moves each without a capture or pawn move${v.fogOfWarEnabled ? '.' : ', or with too few pieces left to checkmate.'}`,
      timed && 'If your time runs out you lose, unless the other side has too few pieces to checkmate.'
    ].filter(Boolean)
  });
  return out;
}
if (typeof module !== 'undefined') module.exports = { gameRules };

if (typeof window !== 'undefined' && window.app) {
  window.app.renderRules = function () {
    const show = (id, v, timed) => {
      const el = document.getElementById(id);
      const html = gameRules(v, { timed }).map(s =>
        `<h4>${window.icon(s.icon)}${s.title}</h4><ul>${s.lines.map(l => `<li>${l}</li>`).join('')}</ul>`).join('');
      if (el.dataset.html === html) return;
      el.dataset.html = html;
      el.innerHTML = html;
      el.scrollTop = 0;
    };
    const on = id => document.getElementById(id).checked;
    const hasClock = mode => { const c = this.readClockConfig(mode); return c.wTime > 0 || c.bTime > 0; };
    show('rulesOnline', this.readLobbyVariants(), true);
    show('rulesOffline', {
      diceChessEnabled: on('diceChessToggleOffline'), draftEnabled: on('draftModeToggleOffline'),
      chess960Enabled: on('chess960ToggleOffline'), identityTheftEnabled: on('identityTheftToggleOffline'),
      identityTheftMode: document.getElementById('identityTheftModeOffline').value,
      handAndBrainEnabled: on('handAndBrainToggleOffline'), hiddenQueenEnabled: on('hiddenQueenToggleOffline'),
      grasshopperEnabled: on('grasshopperToggleOffline')
    }, hasClock('Offline'));
    show('rulesBot', { chess960Enabled: on('chess960ToggleBot') }, hasClock('Bot'));
  };
  // Switching one variant on can switch others off right after, so look once all that is done
  const later = () => setTimeout(() => window.app.renderRules());
  document.getElementById('setupCard').addEventListener('change', later);
  document.getElementById('setupCard').addEventListener('input', later);
  document.getElementById('setupCard').addEventListener('click', later);
  window.app.renderRules();
}
