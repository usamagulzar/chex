// --- THE RULES OF THE CHOSEN GAME -------------------------------------------------
// Shown on the setup panel. The sentences follow what js/engine.js, js/variants.js and
// server/src/match.js really do: change them together.
// v: the variant switches, as in window.variants. timed: is there a clock?
// Returns [{ title, icon, lines }].
function gameRules(v, { timed = false } = {}) {
  const out = [], mixed = [];
  const add = (on, title, icon, lines) => { if (on) out.push({ title, icon, lines: lines.filter(Boolean) }); };   // one short line each
  const append = v.identityTheftMode === 'append';

  add(v.draftEnabled, 'Draft', 'coins', [
    'Spend 39 points on your army.',
    'Pawn 1, knight 3, bishop 3.',
    'Rook 5, queen 9, king free.',
    'Place it on your own half.',
    'It stays secret until both lock in.',
    'Castling: king on e1 or e8, rook in a corner.',
    timed && 'The clock starts after both lock in.'
  ]);
  add(v.chess960Enabled, 'Chess960', 'shuffle', [
    'The back row is shuffled.',
    'Both sides get the same order.',
    'Castled pieces land on their usual squares.',
    'To castle, tap your king, then the rook.'
  ]);
  add(v.grasshopperEnabled, 'Grasshopper', 'grasshopper', [
    'Eight grasshoppers behind your pawns.',
    'They move in queen directions.',
    'They must jump the first piece they meet.',
    'They land right behind it, and can capture.',
    'Pawns start a step ahead: no double step.',
    'Pawns can promote to a grasshopper.'
  ]);
  add(v.hiddenQueenEnabled, 'Hidden Queen', 'crown', [
    'Secretly pick one pawn before move one.',
    'It can also move like a queen.',
    'A queen move reveals it.',
    !v.fogOfWarEnabled && 'Hidden, its queen moves give no check.',
    'Taken while hidden? They aren\'t told.',
    timed && 'The clock starts after both pick.'
  ]);
  add(v.fogOfWarEnabled, 'Fog of War', 'cloud-fog', [
    'You see only where your pieces can move.',
    'There are no check warnings.',
    'You may move into check.'
  ]);
  add(v.diceChessEnabled, 'Dice', 'dices', [
    'Dice pick two kinds of piece each turn.',
    'You must move one of them.',
    'Only kinds that can move are picked.',
    'Two pieces or fewer left: move any.'
  ]);
  add(v.handAndBrainEnabled, 'Hand and Brain', 'brain', [
    'The engine names a kind of piece.',
    'You choose which one, and where.'
  ]);
  add(v.identityTheftEnabled, 'Identity Theft', 'venetian-mask', append ? [
    'Capture a piece to gain its powers.',
    'Two powers at most. You pick which stay.',
    'A queen covers rook, bishop and pawn.',
    'Kings gain nothing.'
  ] : [
    'Capture a piece and turn into it.',
    'Take a pawn, become a pawn.',
    'Kings never change.'
  ]);

  if (v.diceChessEnabled && !v.fogOfWarEnabled) mixed.push('In check, dice pick only pieces that help.');
  if (v.diceChessEnabled && v.fogOfWarEnabled) mixed.push('Both players see the dice.');
  if (v.diceChessEnabled && v.identityTheftEnabled) mixed.push(append ? 'Dice need to match just one power.' : 'Dice count a piece as what it is now.');
  if (v.draftEnabled && v.diceChessEnabled) mixed.push('Dice start after the draft.');
  if (v.draftEnabled && v.handAndBrainEnabled) mixed.push('The engine starts after the draft.');
  if (v.draftEnabled && v.fogOfWarEnabled) mixed.push('Fog keeps the drafted armies hidden.');
  if (v.chess960Enabled && v.fogOfWarEnabled) mixed.push('You know their back row: it matches yours.');
  if (v.hiddenQueenEnabled && v.grasshopperEnabled) mixed.push('Two squares forward reveals the queen.');
  if (v.hiddenQueenEnabled && v.diceChessEnabled) mixed.push('Hidden, your queen counts as a pawn on the dice.', 'Rolled a pawn? It can still move like a queen.');
  if (v.hiddenQueenEnabled && v.fogOfWarEnabled) mixed.push('Your hidden queen sees as far as a queen.', 'Even hidden, it can take the king.');
  if (v.grasshopperEnabled && v.fogOfWarEnabled) mixed.push('A grasshopper sees only where it can land.');
  if (v.grasshopperEnabled && v.diceChessEnabled) mixed.push('Grasshoppers are a kind of piece on the dice.');
  if (v.grasshopperEnabled && v.identityTheftEnabled) mixed.push(append ? 'Take a grasshopper to add its jump.' : 'Take a grasshopper, become a grasshopper.');
  if (v.grasshopperEnabled && v.chess960Enabled) mixed.push('Only the back row is shuffled.');
  if (mixed.length) out.push({ title: 'Together', icon: 'plus', lines: mixed });

  out.push({ title: out.length ? 'Winning' : 'Standard chess', icon: 'trophy', lines: [
    v.fogOfWarEnabled ? 'Capture the king to win.' : 'Checkmate wins.',
    timed && 'Out of time loses.',
    timed && 'It\'s a draw if the other side can\'t mate.',
    'Stalemate is a draw.',
    'Same position three times is a draw.',
    '50 quiet moves each is a draw.',
    !v.fogOfWarEnabled && 'Too few pieces to mate is a draw.'
  ].filter(Boolean) });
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
