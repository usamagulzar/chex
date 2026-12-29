// --- PROGRESS ----------------------------------------------------------------------
// What the player has solved and learned. Kept in this browser; an account's progress is
// also kept on the server, so it is the same on every device.
const PROGRESS_KEY = 'chex_progress';

const freshProgress = () => ({
  rating: 1000, n: 0, at: 0,
  themes: {},      // theme: [solved, tried]
  days: {},        // '2026-12-29': puzzles solved
  seen: [],        // ids, oldest first
  missed: [],      // puzzles to try again: { id, fen, moves, rating, themes }
  curve: [],       // [day number, rating at the end of it]
  best: {},        // rush3, rush5, streak, vision, knight
  daily: {},       // '2026-12-29': 1 solved, 0 missed
  famous: [],      // titles solved
  lines: {},       // openings: line id: times right in a row (3 = known)
  ends: {}         // endgames won or held
});

// Two devices have both moved on: keep the most of each
function mergeProgress(a, b) {
  const [old, now] = (a.at || 0) <= (b.at || 0) ? [a, b] : [b, a], out = { ...freshProgress(), ...now };
  const most = (x = {}, y = {}) => { const o = { ...x }; for (const k in y) o[k] = Math.max(o[k] ?? -1, y[k]); return o; };
  out.n = Math.max(a.n || 0, b.n || 0);
  for (const k of ['days', 'best', 'daily', 'lines', 'ends']) out[k] = most(old[k], now[k]);
  out.themes = { ...old.themes };
  for (const [k, v] of Object.entries(now.themes || {})) { const o = out.themes[k]; out.themes[k] = o && o[1] > v[1] ? o : v; }
  for (const k of ['seen', 'famous']) out[k] = [...new Set([...(old[k] || []), ...(now[k] || [])])];
  // Something still missed on one device but solved since on the other is done
  const known = new Set((now.missed || []).map(p => p.id)), seenNow = new Set(now.seen || []);
  out.missed = [...(now.missed || []), ...(old.missed || []).filter(p => !known.has(p.id) && !seenNow.has(p.id))];
  const curve = new Map([...(old.curve || []), ...(now.curve || [])]);
  out.curve = [...curve].sort((x, y) => x[0] - y[0]);
  return trimProgress(out);
}
function trimProgress(p) {
  p.seen = p.seen.slice(-4000);
  p.missed = p.missed.slice(0, 60);
  p.curve = p.curve.slice(-400);
  return p;
}

const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayNumber = (d = new Date()) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);

// Days in a row with something solved, up to today (or yesterday, if today is still open)
function dayStreak(days, today = new Date()) {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  if (!days[dayKey(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// Elo, moving fast at first
function newRating(rating, puzzle, ok, n) {
  const expected = 1 / (1 + 10 ** ((puzzle - rating) / 400)), k = n < 10 ? 90 : n < 30 ? 45 : 20;
  return Math.max(400, Math.min(3200, Math.round(rating + k * ((ok ? 1 : 0) - expected))));
}

if (typeof window !== 'undefined') window.progress = {
  data: null,
  owner: null,     // the account it belongs to, or null for a guest
  get p() { return this.data ||= this.read(this.owner); },
  key: owner => PROGRESS_KEY + (owner ? ':' + owner : ''),
  read(owner) {
    try { return { ...freshProgress(), ...JSON.parse(localStorage.getItem(this.key(owner))) }; } catch (e) { return freshProgress(); }
  },
  // Signed in or out. What a guest has done goes along into the account, like the games do.
  use(uid) {
    if (uid === this.owner) return;
    this.owner = uid;
    this.data = this.read(uid);
    if (uid) {
      const guest = this.read(null), at = this.data.at || 1;
      if (guest.at) { this.data = { ...mergeProgress({ ...guest, at: 0 }, { ...this.data, at }), at }; this.store(); localStorage.removeItem(PROGRESS_KEY); }
      this.sync();
    }
    window.ui.drawHome();
  },
  save() {
    this.p.at = Date.now();
    trimProgress(this.p);
    this.store();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 5000);
    window.ui.drawHome();
  },
  store() { try { localStorage.setItem(this.key(this.owner), JSON.stringify(this.p)); } catch (e) { /* full: it lives until the page closes */ } },

  // The first answer to a puzzle. Returns how the rating changed.
  answered(puzzle, ok, { rated = true } = {}) {
    const p = this.p;
    for (const t of puzzle.themes || []) { const v = p.themes[t] ||= [0, 0]; v[1]++; if (ok) v[0]++; }
    if (puzzle.id && !p.seen.includes(puzzle.id)) p.seen.push(puzzle.id);
    p.missed = p.missed.filter(m => m.id !== puzzle.id);
    if (!ok && puzzle.id) p.missed.unshift({ id: puzzle.id, fen: puzzle.fen, moves: puzzle.moves, rating: puzzle.rating, themes: puzzle.themes });
    if (ok) this.didSomething(false);
    const before = p.rating;
    if (rated && puzzle.rating) {
      p.rating = newRating(p.rating, puzzle.rating, ok, p.n++);
      const day = dayNumber(), last = p.curve[p.curve.length - 1];
      if (last && last[0] === day) last[1] = p.rating; else p.curve.push([day, p.rating]);
    }
    this.save();
    return p.rating - before;
  },
  didSomething(save = true) { const k = dayKey(); this.p.days[k] = (this.p.days[k] || 0) + 1; if (save) this.save(); },
  best(name, score) {
    const better = score > (this.p.best[name] || 0);
    if (better) { this.p.best[name] = score; this.save(); }
    return better;
  },
  get streak() { return dayStreak(this.p.days); },
  get solved() { return Object.values(this.p.days).reduce((a, b) => a + b, 0); },

  // --- Accounts ---
  async sync() {
    if (!window.auth.isAuthenticated || this.syncing) return;
    this.syncing = true;
    const { googleUID: uid, pass } = window.auth, headers = { Authorization: 'Bearer ' + pass };
    try {
      const res = await fetch('/api/progress', { headers });
      if (!res.ok) throw new Error(res.status);
      const { data } = await res.json(), stamp = JSON.stringify(data);
      if (window.auth.googleUID !== uid) return;
      if (data) { this.data = mergeProgress(data, this.p); this.store(); window.ui.drawHome(); }
      const mine = JSON.stringify(this.p);
      if (mine !== stamp && this.p.at) await fetch('/api/progress', { method: 'POST', headers, body: mine });
    } catch (err) { console.warn('Progress not synced yet:', err); }
    finally { this.syncing = false; }
  }
};
if (typeof module !== 'undefined') module.exports = { mergeProgress, freshProgress, dayStreak, newRating, dayKey };
