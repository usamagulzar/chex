// --- CHEX OPENING NAMES --------------------------------------------------------
// data/openings.json maps a position to its ECO code and name. Looking up positions
// instead of move orders means transpositions are recognised too.

// 53-bit hash (cyrb53) of the pieces and the side to move
function positionKey(fen) {
  const s = fen.split(' ').slice(0, 2).join(' ');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const openings = {
  names: null,
  loading: null,

  load() {
    if (!this.loading) {
      this.loading = fetch('data/openings.json')
        .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(d => { this.names = d; })
        .catch(e => { console.warn('Opening names not available:', e); this.loading = null; });
    }
    return this.loading;
  },

  // The last named position among these FENs, or null
  find(fens) {
    if (!this.names) return null;
    for (let i = fens.length - 1; i >= 0; i--) {
      const hit = this.names[positionKey(fens[i])];
      if (hit) return { eco: hit.slice(0, 3), name: hit.slice(4) };
    }
    return null;
  }
};

if (typeof window !== 'undefined') window.openings = openings;
if (typeof module !== 'undefined') module.exports = { positionKey, openings };
