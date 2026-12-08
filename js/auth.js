// Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAjm6mKyQs-b8xUtf6EKkRnZrAFtfxAlss",
  authDomain: "chex-6369e.firebaseapp.com",
  databaseURL: "https://chex-6369e-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "chex-6369e",
  storageBucket: "chex-6369e.firebasestorage.app",
  messagingSenderId: "237580909329",
  appId: "1:237580909329:web:6a46754688f73b7c05eab0",
  measurementId: "G-MQT14SPW5Z"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
// Some networks, proxies and privacy extensions break Firestore's streaming
// connection; let the SDK fall back to long-polling when that happens.
try { db.settings({ experimentalAutoDetectLongPolling: true, merge: true }); } catch (e) {}
const rtdb = firebase.database();

// Guest names are "Chex" + 6 random capital letters, e.g. ChexQWERTY
// (26^6, about 309 million names, so two guests practically never collide).
function randomGuestName() {
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const buf = new Uint8Array(1);
  let name = 'Chex';
  while (name.length < 10) {
    crypto.getRandomValues(buf);
    if (buf[0] < 234) name += LETTERS[buf[0] % 26]; // 234 = 9 * 26: skip values that would bias the pick
  }
  return name;
}

// A guest name in the current format (ChexABCDEF) or an older one (Guest123456789,
// GuestQVLSPA). Registered usernames can never look like either (see claimUsername).
function isGuestName(name) {
  return typeof name === 'string' && /^(chex[a-z]{6}|guest[a-z0-9]{1,15})$/i.test(name);
}
function isNewGuestName(name) {
  return typeof name === 'string' && /^chex[a-z]{6}$/i.test(name);
}
window.isGuestName = isGuestName;

window.auth = {
  username: null,
  googleUID: null,
  isAuthenticated: false,
  isAnonymous: false,
  authReady: null,

  async ensureAnonymousAuth() {
    if (auth.currentUser) return auth.currentUser;
    if (this.authReady) return this.authReady;

    this.authReady = auth.signInAnonymously()
      .then(result => result.user)
      .catch(err => {
        console.error('Anonymous sign-in error:', err);
        return null;
      })
      .finally(() => {
        this.authReady = null;
      });

    return this.authReady;
  },

  init() {
    // 1. Check local storage for existing username
    let storedUsername = localStorage.getItem('chessology_username');
    // 2. Generate a random guest username if none exists. An older-style guest
    //    name (Guest...) is swapped for a Chex name too, unless an online game
    //    is being restored in this tab (that game knows the player by the old name).
    const restoringGame = !!sessionStorage.getItem('chessology_session');
    if (!storedUsername || (isGuestName(storedUsername) && !isNewGuestName(storedUsername) && !restoringGame)) {
      storedUsername = randomGuestName();
      localStorage.setItem('chessology_username', storedUsername);
    }
    this.username = storedUsername;
    
    // Initialize WebRTC listener immediately so the user can receive challenges.
    // (Session/game restore on refresh is handled entirely by app.js's
    // checkAndRestoreSession - don't also resume here, it races against it.)
    if (window.multi && typeof window.multi.initPeer === 'function') {
      window.multi.initPeer();
    }

    // Don't call ensureAnonymousAuth() here. auth.currentUser can still read
    // null for a moment on load even when a persisted Google session exists
    // and is about to be restored — signing in anonymously right now would
    // clobber that restoration before it lands. The onAuthStateChanged
    // 'else' branch below already handles the anonymous fallback, and only
    // runs once Firebase has definitively confirmed there's no session.

    // Listen for Firebase Auth state changes
    auth.onAuthStateChanged(async (user) => {
      if (user) {
        this.googleUID = user.uid;
        this.isAnonymous = !!user.isAnonymous;
        this.isAuthenticated = !user.isAnonymous;

        // Sync the sign-in/out button state immediately — don't wait on the
        // Firestore username lookup below. That read can take a noticeable
        // moment on a slow connection, and during that gap the UI was still
        // showing whatever init()'s early, pre-auth syncAuthUI() call had
        // painted (i.e. "Sign in", since isAuthenticated defaults to false).
        if (window.ui && typeof window.ui.syncAuthUI === 'function') {
          window.ui.syncAuthUI();
        }

        if (user.isAnonymous) {
          let currentName = localStorage.getItem('chessology_username') || '';
          if (!isGuestName(currentName)) {
            const guestName = randomGuestName();
            this.setUsername(guestName);
          }

          // initPeer() (called synchronously in init(), above) may have attached
          // the challenge listener *before* this anonymous sign-in resolved,
          // in which case that first attach could have failed permission checks.
          // Re-attach now that request.auth is guaranteed to be populated.
          if (window.multi && typeof window.multi.listenForChallenges === 'function') {
            window.multi.listenForChallenges();
          }

          if (window.ui && typeof window.ui.syncAuthUI === 'function') {
            window.ui.syncAuthUI();
          }
          return;
        }

        // Check if user already claimed a username
        const docRef = db.collection('users').doc(user.uid);
        const docSnap = await docRef.get();
        if (docSnap.exists) {
          const data = docSnap.data();
          this.setUsername(data.username);
          if (window.ui && typeof window.ui.syncAuthUI === 'function') {
            window.ui.syncAuthUI();
          }
        } else {
          // User authenticated but hasn't claimed a username yet
          if (window.ui && typeof window.ui.showClaimUsernameModal === 'function') {
            window.ui.showClaimUsernameModal();
          }
        }
      } else {
        this.googleUID = null;
        this.isAuthenticated = false;
        this.isAnonymous = false;
        
        // Security check: if they are logged out, they MUST use a Guest username.
        // If they used Inspect Element to forge a custom name in localStorage, boot them.
        let currentName = localStorage.getItem('chessology_username') || '';
        if (!isGuestName(currentName)) {
          console.warn("Unauthenticated user detected with custom username. Reverting to a guest name.");
          const guestName = randomGuestName();
          this.setUsername(guestName);
        }

        this.ensureAnonymousAuth();
        
        if (window.ui && typeof window.ui.syncAuthUI === 'function') {
          window.ui.syncAuthUI();
        }
      }
    });

    if (window.ui && typeof window.ui.syncAuthUI === 'function') {
      window.ui.syncAuthUI();
    }
  },

  setUsername(newUsername) {
    if (!this.isAuthenticated && !isGuestName(newUsername)) {
      console.warn("Security Error: Cannot set a custom username without authenticating first.");
      return;
    }
    this.username = newUsername;
    localStorage.setItem('chessology_username', newUsername);
    // Re-init peer with new username if we are not actively in a game, and the ID actually changed
    if (window.multi && !window.multi.active) {
      if (window.multi.peerId !== newUsername.toLowerCase()) {
        window.multi.initPeer();
      }
    }
  },

  async signInWithGoogle() {
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      await auth.signInWithPopup(provider);
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        console.log("Sign-in popup closed by user.");
        return;
      }
      console.error("Google Sign-in Error:", err);
      alert("Sign-in failed: " + err.message);
    }
  },

  async signOut() {
    await auth.signOut();
    await this.ensureAnonymousAuth();
    // Revert to a guest username
    const guestName = randomGuestName();
    this.setUsername(guestName);
    if (window.ui && typeof window.ui.syncAuthUI === 'function') {
      window.ui.syncAuthUI();
    }
  },

  async claimUsername(requestedUsername) {
    if (!this.googleUID || (auth.currentUser && auth.currentUser.isAnonymous)) {
      return { success: false, message: "Sign in with Google to claim a username" };
    }
    if (!requestedUsername || requestedUsername.length < 6) return { success: false, message: "Username must be at least 6 characters" };
    if (requestedUsername.toLowerCase().startsWith('guest') || isNewGuestName(requestedUsername)) return { success: false, message: "That looks like a guest name. Please choose another." };
    if (!/^[a-zA-Z0-9_\.]+$/.test(requestedUsername)) return { success: false, message: "Only letters, numbers, underscores, and dots allowed" };

    const cleanUsername = requestedUsername.trim();
    const cleanLower = cleanUsername.toLowerCase();
    
    const usernameRef = db.collection('usernames').doc(cleanLower);
    const userRef = db.collection('users').doc(this.googleUID);

    try {
      const claimed = await db.runTransaction(async (transaction) => {
        const usernameSnap = await transaction.get(usernameRef);
        if (usernameSnap.exists) {
          return false;
        }

        transaction.set(usernameRef, { uid: this.googleUID, display: cleanUsername });
        transaction.set(userRef, { username: cleanUsername });
        return true;
      });

      if (!claimed) {
        return { success: false, message: "Username is already taken!" };
      }
      
      this.setUsername(cleanUsername);
      if (window.ui && typeof window.ui.syncAuthUI === 'function') {
        window.ui.syncAuthUI();
      }
      return { success: true };
    } catch (err) {
      console.error("Error claiming username:", err);
      return { success: false, message: "Database error: " + err.message };
    }
  }
};
