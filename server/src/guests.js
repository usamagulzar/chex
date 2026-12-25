// Guest names: one short word from the chess world and a number, like Knight7 or Gambit12. Easy
// to say, easy to type. Guests are counted, and every count has its own name, so no two guests
// ever share one and they can't run out: when every word has been used, the number goes up by one.
const WORDS = 'Knight Bishop Rook Pawn Queen King Castle Gambit Blitz Rapid Bullet Tempo Tactic Check Rank Fork Attack Defender Master Champ Scholar Player Winner Rival Captain Guard Archer Lancer Duke Baron Joker Ace'.split(' ');
const STEP = 7;   // shares no factor with the number of words, so it visits each one, in a mixed order

export const guestName = count => WORDS[(count * STEP) % WORDS.length] + (Math.floor(count / WORDS.length) + 1);

const pattern = new RegExp(`^(${WORDS.join('|')})\\d+$`, 'i');
// Also the older kinds: ChexQWERTY and Guest12345. Nobody can register a name like these.
export const isGuestName = n => pattern.test(n) || /^(chex[a-z]{6}|guest[a-z0-9]{1,15})$/i.test(n);
