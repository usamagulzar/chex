// Guest names: one short word from the chess world and a number, like Knight7 or Gambit12. Easy
// to say, easy to type. Every number (0, 1, 2...) has its own name, and a new guest gets the lowest
// number nobody holds, so no two guests share a name and a 2 is only used once all the 1s are taken.
const WORDS = 'Knight Bishop Rook Pawn Queen King Castle Gambit Blitz Rapid Bullet Tempo Tactic Check Rank Fork Attack Defender Master Champ Scholar Player Winner Rival Captain Guard Archer Lancer Duke Baron Joker Ace'.split(' ');
const STEP = 7;   // shares no factor with the number of words, so it visits each one, in a mixed order

export const guestName = count => WORDS[(count * STEP) % WORDS.length] + (Math.floor(count / WORDS.length) + 1);
// The other way round: Knight1 is 0. Null if it isn't a name of this kind.
export function guestNumber(name) {
  const [, word, n] = /^([A-Za-z]+)([1-9]\d{0,8})$/.exec(name) || [];
  const at = WORDS.indexOf(word);
  if (at < 0) return null;
  for (let i = 0; i < WORDS.length; i++) if ((i * STEP) % WORDS.length === at) return (n - 1) * WORDS.length + i;
}

const pattern = new RegExp(`^(${WORDS.join('|')})\\d+$`, 'i');
// Also the older kinds: ChexQWERTY and Guest12345. Nobody can register a name like these.
export const isGuestName = n => pattern.test(n) || /^(chex[a-z]{6}|guest[a-z0-9]{1,15})$/i.test(n);
