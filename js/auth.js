// --- LOGIN ------------------------------------------------------------------------
// The server hands every browser a signed "pass": guests get one at once, and a Google
// account gets one after signing in. The pass is what proves who is playing.
// Firebase is only used for the Google window itself, and only loaded when needed.
const firebaseConfig = {
  apiKey: "AIzaSyAjm6mKyQs-b8xUtf6EKkRnZrAFtfxAlss",
  authDomain: "chex-6369e.firebaseapp.com",
  projectId: "chex-6369e",
  appId: "1:237580909329:web:6a46754688f73b7c05eab0"
};
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.9.0/';
const PASS_KEY = 'chex_player';     // who this browser is, shared by all its tabs
const GUEST_KEY = 'chex_player_guest';   // its guest identity, kept while signed in to an account

// Guest names of older versions (the server now gives out names like Knight7)
function isGuestName(name) {
  return typeof name === 'string' && /^(chex[a-z]{6}|guest[a-z0-9]{0,15})$/i.test(name);
}
window.isGuestName = isGuestName;

window.auth = {
  username: null,
  googleUID: null,
  isAuthenticated: false,
  pass: null,

  init() {
    this.use(this.saved(PASS_KEY), false);
    // A guest with an old-style name gets a new one, unless a game is waiting to be resumed
    if (this.pass && !this.isAuthenticated && isGuestName(this.username) && !sessionStorage.getItem('chessology_session')) this.forget();
    window.addEventListener('storage', e => { if (e.key === PASS_KEY && e.newValue) this.follow(); });
    ['chessology_username', 'chex_pass', 'chex_guest'].forEach(k => localStorage.removeItem(k));   // older versions
    if (!this.pass) this.forget();
    this.ready().then(() => multi.connect(), () => multi.connect());   // offline: keeps trying by itself
  },

  saved(key) {
    try {
      const me = JSON.parse(localStorage.getItem(key));
      return me && me.pass && me.name ? me : null;
    } catch (e) { return null; }
  },
  oldGuest(me) { return me.guest && isGuestName(me.name); },

  // Another tab got a name, signed in or signed out: this tab becomes the same player
  follow() {
    const me = this.saved(PASS_KEY);
    if (!me || me.pass === this.pass || (multi.active && !over)) return;
    const same = me.name === this.username;
    this.use(me, false);
    if (!same) multi.reconnect();
  },

  // Takes on an identity from the server: { pass, uid, name, guest }
  use(me, save = true) {
    if (!me || !me.pass || !me.name) return;
    if (save) me.at = Date.now();
    this.pass = me.pass;
    this.since = me.at || 0;
    this.username = me.name;
    this.isAuthenticated = !me.guest;
    this.googleUID = me.guest ? null : me.uid;
    if (save) {
      localStorage.setItem(PASS_KEY, JSON.stringify(me));
      if (me.guest) localStorage.setItem(GUEST_KEY, JSON.stringify(me));
    }
    multi.peerId = me.name;
    window.ui.syncAuthUI();
    window.progress.use(this.googleUID);
    if (this.isAuthenticated) window.historyStorage.sync();
  },

  async post(path, data) {
    const res = await fetch('/api/' + path, {
      method: 'POST', body: JSON.stringify(data),
      headers: this.pass ? { Authorization: 'Bearer ' + this.pass } : {}
    });
    const out = await res.json().catch(() => ({ error: 'server' }));
    if (!res.ok) throw Object.assign(new Error(out.error || res.status), { status: res.status });
    return out;
  },

  // Resolves once there is a pass. A guest's is renewed now and then.
  async ready({ renew = false } = {}) {
    if (this.pass && (this.isAuthenticated || (!renew && Date.now() - this.since < 30 * 86400000))) return this.pass;
    this.getting ||= this.getPass(this.pass).catch(err => { this.nameFailed(); throw err; }).finally(() => { this.getting = null; });
    await this.getting;
    return this.pass;
  },

  // One tab at a time, so that tabs opened together don't each get a guest name of their own
  // (the script at the top of index.html, which asks for a new visitor's name, waits its turn too).
  getPass(old) {
    const get = async () => {
      const me = this.saved(PASS_KEY);
      if (me && me.pass !== old && !this.oldGuest(me)) return this.use(me, false);
      const fresh = await this.post('session', { pass: old });
      const now = this.saved(PASS_KEY);
      if (now && now.pass !== old && !this.oldGuest(now)) return this.use(now, false);   // signed in meanwhile
      this.use(fresh);
    };
    return navigator.locks ? navigator.locks.request(PASS_KEY, get) : get();
  },

  // Connecting keeps failing. Only the server's own word ends a login (for example, an
  // account's year is over): having no internet must not sign anybody out.
  async passRefused() {
    if (this.isAuthenticated) {
      const { pass } = this;
      const res = await fetch('/api/history?before=1', { headers: { Authorization: 'Bearer ' + pass } });
      if (res.status !== 401) return this.pass;
      if (this.pass === pass) this.becomeGuest();
    }
    return this.ready({ renew: true });
  },

  // Back to the guest this browser was before signing in, or a new one
  becomeGuest() {
    localStorage.removeItem(PASS_KEY);
    this.forget();
    const me = this.saved(GUEST_KEY);
    if (me && !this.oldGuest(me)) {
      localStorage.setItem(PASS_KEY, JSON.stringify(me));
      this.use(me, false);
    }
  },
  // No server in reach, so no name yet; the next connection brings one
  nameFailed() {
    if (this.username) return;
    this.username = 'Guest';
    window.ui.syncAuthUI();
  },
  forget() {
    this.pass = this.googleUID = null;
    this.isAuthenticated = false;
    this.username = '';
    window.ui.syncAuthUI();
  },

  // --- Google ---
  loadFirebase() {
    this.firebase ||= ['firebase-app-compat.js', 'firebase-auth-compat.js'].reduce((before, file) => before.then(() => new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = FIREBASE_SDK + file;
      s.onload = ok;
      s.onerror = () => no(new Error("Couldn't load Google sign-in. Check your connection."));
      document.head.appendChild(s);
    })), Promise.resolve()).then(() => {
      firebase.initializeApp(firebaseConfig);
      return firebase.auth();
    }).catch(err => { this.firebase = null; throw err; });
    return this.firebase;
  },

  async signInWithGoogle() {
    if (this.playing()) return;
    try {
      const fb = await this.loadFirebase();
      const { user } = await fb.signInWithPopup(new firebase.auth.GoogleAuthProvider());
      await this.enter(user);
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
      console.error('Google Sign-in Error:', err);
      alert(err.code === 'auth/unauthorized-domain'
        ? "Google sign-in isn't switched on for this web address yet."
        : 'Sign-in failed. ' + (err.message || 'Please try again.'));
    }
  },

  async enter(user) {
    this.user = user;
    const me = await this.post('session', { idToken: await user.getIdToken() });
    if (me.name) { this.use(me); multi.reconnect(); }
    else {
      this.newcomer = me;
      window.ui.showClaimUsernameModal();
    }
  },

  async claimUsername(name) {
    if (!this.newcomer || !this.user) return { success: false, message: 'Sign in with Google to claim a username' };
    try {
      const guestPass = this.pass;
      this.pass = this.newcomer.pass;
      let res;
      try { res = await this.post('username', { name, idToken: await this.user.getIdToken() }); }
      finally { this.pass = guestPass; }
      if (res.error) return { success: false, message: res.error };
      this.use({ ...this.newcomer, name: res.name, pass: res.pass });
      this.newcomer = null;
      multi.reconnect();
      return { success: true };
    } catch (err) {
      console.error('Error claiming username:', err);
      return { success: false, message: "Couldn't reach the server. Please try again." };
    }
  },

  async signOut() {
    if (this.playing()) return;
    if (this.firebase) this.firebase.then(fb => fb.signOut()).catch(() => {});
    this.becomeGuest();
    await this.ready().catch(() => {});
    multi.reconnect();
  },

  // Changing who you are in the middle of an online game would leave that game
  playing() {
    if (!multi.active || over) return false;
    alert('Finish your online game first.');
    return true;
  }
};
