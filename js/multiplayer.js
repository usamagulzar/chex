// Number of moves in a PGN (headers, comments, move numbers and the result don't count)
function countPgnMoves(pgn) {
  if (!pgn) return 0;
  const body = String(pgn).replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ');
  return body.split(/\s+/)
    .map(t => t.replace(/^\d+\.+/, ''))
    .filter(t => t && !/^(\*|1-0|0-1|1\/2-1\/2)$/.test(t)).length;
}
if (typeof module !== 'undefined') module.exports = { countPgnMoves };

// --- CHESSOLOGY FIREBASE MULTIPLAYER -------------------------------------------

window.multi = {
  active: false,
  myColor: 'w',
  peerId: '', // my username
  hostId: null,
  opponentId: '',
  isHost: false,
  gameId: null,

  unsubChallenges: null,
  unsubActiveChallenge: null,
  unsubGame: null,
  unsubHeartbeat: null,
  heartbeatInterval: null,
  disconnectTimeRemaining: null,
  disconnectInterval: null,
  connectTime: 0,
  lastProcessedPgn: '',
  lastProcessedMoveTime: null,
  lastSignalTimestamp: 0,
  lastMatchVariants: null,
  lastClockConfig: null,

  initPeer() {
    this.peerId = (window.auth && window.auth.username) 
      ? window.auth.username.toLowerCase() 
      : ('guest' + Math.floor(Math.random() * 10000)); // placeholder until auth.init() sets the real name
      
    if (window.ui && typeof window.ui.syncAuthUI === 'function') {
      window.ui.syncAuthUI();
    }
    
    this.cleanupOldGames();
    this.listenForChallenges();
  },

  async cleanupOldGames() {
    try {
      const threeDaysAgo = new Date(Date.now() - (3 * 24 * 60 * 60 * 1000));
      // Clean up challenges sent by me older than 3 days
      const oldChallenges = await db.collection('challenges')
        .where('sender', '==', this.peerId)
        .where('createdAt', '<', threeDaysAgo)
        .get();
        
      oldChallenges.forEach(doc => {
        doc.ref.delete();
      });

      // Clean up RTDB games older than 24 hours
      const oneDayAgo = Date.now() - (24 * 60 * 60 * 1000);
      const userGamesRef = rtdb.ref(`user_games/${this.peerId}`);
      userGamesRef.once('value').then(snapshot => {
        if (!snapshot.exists()) return;
        const games = snapshot.val();
        for (const gameId in games) {
          const timestamp = games[gameId];
          if (timestamp < oneDayAgo) {
            console.log(`Cleaning up old game room: ${gameId}`);
            // Remove the list entry first: the rules check game membership, which needs the game to still exist
            rtdb.ref(`user_games/${this.peerId}/${gameId}`).remove()
              .catch(()=>{})
              .then(() => rtdb.ref(`games/${gameId}`).remove().catch(()=>{}));
          }
        }
      });
    } catch(e) {
      console.warn("Cleanup error:", e);
    }
  },

  listenForChallenges() {
    if (this.unsubChallenges) this.unsubChallenges();
    // Every time this listener (re)attaches — which happens more than once
    // per session: once from initPeer() at boot with a placeholder peerId,
    // again once real auth/username settles, again on retry after an error —
    // Firestore fires 'added' for every doc CURRENTLY matching the query,
    // not just genuinely new ones. Without this guard, a still-pending
    // challenge gets handed to onReceiveChallenge() again on every
    // re-attach, popping the same challenge popup back up repeatedly.
    if (!this._seenChallengeIds) this._seenChallengeIds = new Set();

    this.unsubChallenges = db.collection('challenges')
      .where('target', '==', this.peerId)
      .where('status', '==', 'pending')
      .onSnapshot((snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') {
            const id = change.doc.id;
            if (this._seenChallengeIds.has(id)) return; // already surfaced this session
            this._seenChallengeIds.add(id);

            const data = change.doc.data();
            if (this.isMyInvite(data)) { this.acceptInvited(id); return; }
            // Don't interrupt a game in progress with a challenge popup
            if (this.active && window.app && window.app.gameState === 'playing' && !over) return;
            const createdAtTime = data.createdAt ? data.createdAt.toDate().getTime() : Date.now();
            const age = Date.now() - createdAtTime;
            
            // If already older than 30 seconds, ignore and clean up
            if (age > 30000) {
              change.doc.ref.delete().catch(()=>{});
              return;
            }
            
            if (window.app && window.app.onReceiveChallenge) {
              window.app.onReceiveChallenge({
                challengeId: id,
                sender: data.sender,
                variants: data.variants,
                colorReq: data.colorReq,
                clockConfig: data.clockConfig,
                createdAtTime: createdAtTime
              });
            }
          } else if (change.type === 'removed') {
            // Freed up (accepted/declined/expired elsewhere) — allow a brand
            // new challenge that reuses... it never reuses IDs, but keep the
            // set from growing unbounded over a long session.
            this._seenChallengeIds.delete(change.doc.id);
            // The sender took it back
            const shown = window.app && window.app.pendingChallenge;
            if (shown && shown.challengeId === change.doc.id && !window.app.accepting) window.app.closeChallengePopup();
          }
        });
      }, (err) => {
        // Most common cause: this listener attached before Firebase anonymous
        // auth finished resolving, so the initial read was permission-denied.
        // Retry instead of leaving the user permanently unable to receive
        // challenges for the rest of the session.
        console.warn("Error listening to challenges, retrying in 2s:", err);
        if (this._challengeRetryTimeout) clearTimeout(this._challengeRetryTimeout);
        this._challengeRetryTimeout = setTimeout(() => this.listenForChallenges(), 2000);
      });
  },

  async sendChallenge(targetUser, variants, colorReq, clockConfig, { waitMs = 30000, noAnswer = 'No answer to your challenge. They may be offline.' } = {}) {
    // Returns nothing when the challenge is out, or a message saying why it isn't
    if (!targetUser) return 'Please enter a username to challenge.';
    if (window.auth && typeof window.auth.ensureAnonymousAuth === 'function') {
      await window.auth.ensureAnonymousAuth();
    }
    this.cancelPendingChallenge();
    const seq = this._challengeSeq = (this._challengeSeq || 0) + 1;
    const senderUid = (window.auth && window.auth.googleUID) || (auth.currentUser && auth.currentUser.uid) || null;
    if (!senderUid) {
      console.warn('Cannot send challenge before Firebase auth is ready.');
      return "Couldn't connect to the game server. Check your connection and try again.";
    }
    const targetLower = targetUser.trim().toLowerCase();
    const noSuchPlayer = `No player called "${targetUser.trim()}". Check the spelling.`;
    if (!/^[a-z0-9_.]{6,20}$/.test(targetLower)) return noSuchPlayer;
    const targetSnap = await db.collection('usernames').doc(targetLower).get();
    const targetUid = targetSnap.exists && targetSnap.data() ? targetSnap.data().uid : null;
    if (!targetSnap.exists && !isGuestName(targetLower)) return noSuchPlayer;

    this.lastMatchVariants = variants;
    this.lastClockConfig = clockConfig;
    
    const challengeRef = db.collection('challenges').doc();
    const challengeId = challengeRef.id;
    
    await challengeRef.set({
      sender: this.peerId,
      senderUid: senderUid,
      target: targetLower,
      targetUid: targetUid,
      status: 'pending',
      variants: variants,
      colorReq: colorReq,
      clockConfig: clockConfig,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    
    if (seq !== this._challengeSeq) {
      // Accepted someone else's challenge, or left, while this one was being sent
      challengeRef.delete().catch(()=>{});
      return;
    }

    this.gameId = challengeId;
    this.isHost = true;
    this.opponentId = targetLower;
    this.lastProcessedPgn = '';
    this.lastProcessedMoveTime = null;
    this.lastSignalTimestamp = 0;
    
    let answered = false;
    // Auto-expire an unanswered challenge
    if (this.challengeTimeout) clearTimeout(this.challengeTimeout);
    this.challengeTimeout = setTimeout(() => {
      challengeRef.get().then(doc => {
        if (this.gameId !== challengeId || answered) return;
        if (doc.exists && doc.data().status === 'pending') {
          console.log("Challenge expired. Deleting...");
          this.unsubActiveChallenge();
          challengeRef.delete().catch(()=>{});
          this.gameId = null;
          if (window.app && window.app.onChallengeDeclined) {
            window.app.onChallengeDeclined(noAnswer);
          }
        }
      });
    }, waitMs);
    
    const onAnswer = (doc) => {
      if (answered || !doc.exists || this.gameId !== challengeId) return;
      const data = doc.data();
      if (data.status !== 'pending') answered = true;
      if (data.status === 'accepted') {
        if (this.challengeTimeout) clearTimeout(this.challengeTimeout);
        this.unsubActiveChallenge();
        challengeRef.delete().catch(()=>{}); // Clean up the challenge immediately!
        
        this.active = true;
        
        let myColor = 'w';
        if (data.colorReq === 'random') {
          myColor = Math.random() < 0.5 ? 'w' : 'b';
        } else if (data.colorReq === 'b') {
          myColor = 'b';
        }
        this.myColor = myColor;
        this.lastMatchVariants = data.variants;
        this.lastClockConfig = data.clockConfig;
        if (!data.joinerUid) {
          console.warn('Challenge accepted without joinerUid; cannot create an authorized game record.');
          return;
        }
        
        const timestamp = Date.now();
        const initialPayload = {
          host: this.peerId,
          hostUid: senderUid,
          joiner: this.opponentId,
          joinerUid: data.joinerUid,
          hostColor: myColor,
          variants: data.variants,
          clockConfig: data.clockConfig,
          pgn: '',
          draft_w: '',
          draft_b: '',
          draftLocked_w: false,
          draftLocked_b: false,
          signal: null,
          createdAt: timestamp,
          lastMoveTime: firebase.database.ServerValue.TIMESTAMP
        };
        if (data.clockConfig && data.clockConfig.wTime) {
          initialPayload.time_w = data.clockConfig.wTime * 1000;
          initialPayload.time_b = data.clockConfig.bTime * 1000;
          // White's clock runs from the moment the game exists (a draft comes first)
          if (!data.variants.draftEnabled) initialPayload.activeSide = 'w';
        }
        // Listen only once the game exists on the server: a listener that reaches
        // Firebase first is refused by the read rules and silently goes dead.
        const gameCreated = rtdb.ref('games/' + this.gameId).set(initialPayload)
          .catch(err => console.warn('[chex sync] creating the game failed', err));

        // Save game references in player lists
        rtdb.ref(`user_games/${this.peerId}/${this.gameId}`).set(timestamp);
        rtdb.ref(`user_games/${this.opponentId}/${this.gameId}`).set(timestamp);
        
        if (window.app && window.app.onChallengeAccepted) {
          window.app.onChallengeAccepted({
            yourColor: myColor,
            variants: data.variants,
            clockConfig: data.clockConfig
          });
        }
        const gameId = this.gameId;
        gameCreated.then(() => { if (this.gameId === gameId && this.active) this.setupGameListeners(); });
      } else if (data.status === 'declined') {
        if (this.challengeTimeout) clearTimeout(this.challengeTimeout);
        this.unsubActiveChallenge();
        challengeRef.delete().catch(()=>{}); // Clean up
        this.gameId = null;
        if (window.app && window.app.onChallengeDeclined) {
          window.app.onChallengeDeclined();
        }
      }
    };
    const stopListening = challengeRef.onSnapshot(onAnswer, err => console.warn('[chex sync] challenge listener failed', err));
    // The live listener can stay silent on a bad connection, which left the sender
    // waiting for ever on an accepted challenge. So also ask every few seconds.
    // It has to be a query: reading the document itself would just return what the
    // silent listener last saw.
    const askServer = () => db.collection('challenges').where('sender', '==', this.peerId)
      .get({ source: 'server' })
      .then(snap => snap.docs.filter(d => d.id === challengeId).forEach(onAnswer));
    const poll = setInterval(() => askServer().catch(() => {}), 2500);
    this.unsubActiveChallenge = () => { clearInterval(poll); stopListening(); };
    this.cancelPendingChallenge = () => {
      this.cancelPendingChallenge = () => {};
      if (answered) return;
      answered = true;
      clearTimeout(this.challengeTimeout);
      this.unsubActiveChallenge();
      challengeRef.delete().catch(()=>{});
    };
  },

  // The Cancel button: also stops a challenge that is still being sent
  cancelChallenge() {
    this._challengeSeq = (this._challengeSeq || 0) + 1;
    this.cancelPendingChallenge();
    this.gameId = null;
  },

  // --- Invite links ---
  // An invite is a challenge addressed to nobody ("inv_..."). Whoever opens the link reads
  // it and sends the host an ordinary challenge that carries the invite's id, which the
  // host's page accepts by itself. So it needs no extra security rules.
  invite: null,   // { id, url, summary } while the host waits

  async createInvite(variants, colorReq, clockConfig, summary) {
    this.cancelInvite();
    await window.auth.ensureAnonymousAuth();
    const uid = window.auth.googleUID || (auth.currentUser && auth.currentUser.uid);
    if (!uid) throw new Error('not signed in');
    const code = [...crypto.getRandomValues(new Uint8Array(12))].map(b => 'abcdefghijklmnopqrstuvwxyz012345'[b % 32]).join('');
    const ref = db.collection('challenges').doc();
    await ref.set({
      sender: this.peerId, senderUid: uid, target: 'inv_' + code, targetUid: null,
      status: 'pending', variants, colorReq, clockConfig,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    const url = `${location.origin}${location.pathname}?invite=${ref.id}`;
    this.watchInvite({ id: ref.id, url, summary });
    return this.invite;
  },

  watchInvite(invite) {
    this.invite = invite;
    sessionStorage.setItem('chex_invite', JSON.stringify(invite));   // survives a refresh
    clearInterval(this._invitePoll);
    // Same safety net as for challenges: a live listener can go quiet, a query can't
    this._invitePoll = setInterval(() => {
      if (!this.invite || document.hidden) return;
      db.collection('challenges').where('variants.inviteId', '==', this.invite.id).get({ source: 'server' })
        .then(snap => {
          const d = snap.docs.find(x => x.data().status === 'pending' && this.isMyInvite(x.data()));
          if (d) this.acceptInvited(d.id);
        }).catch(() => {});
    }, 4000);
  },

  isMyInvite(data) {
    return !!this.invite && !!data.variants && data.variants.inviteId === this.invite.id && data.target === this.peerId;
  },

  async acceptInvited(challengeId) {
    if (this._acceptingInvite) return;
    this._acceptingInvite = true;
    const ok = await this.acceptChallenge(challengeId);
    this._acceptingInvite = false;
    if (ok === true) this.cancelInvite();
  },

  cancelInvite() {
    const invite = this.invite;
    this.invite = null;
    clearInterval(this._invitePoll);
    sessionStorage.removeItem('chex_invite');
    if (invite) db.collection('challenges').doc(invite.id).delete().catch(() => {});
  },

  // For the friend: the invite behind a link, or null if it is used up or taken back
  async readInvite(id) {
    const doc = await db.collection('challenges').doc(id).get();
    const d = doc.exists && doc.data();
    return d && d.status === 'pending' && d.target.startsWith('inv_') ? d : null;
  },

  // Withdraws my challenge if it is still unanswered (set by sendChallenge)
  cancelPendingChallenge() {},

  async acceptChallenge(challengeId, _isRetry = false) {
    if (window.auth && typeof window.auth.ensureAnonymousAuth === 'function') {
      await window.auth.ensureAnonymousAuth();
    }
    let joinerUid = (window.auth && window.auth.googleUID) || (auth.currentUser && auth.currentUser.uid) || null;

    if (!joinerUid) {
      // auth.onAuthStateChanged (which sets window.auth.googleUID) can lag
      // slightly behind signInAnonymously() resolving. One short retry
      // covers that gap instead of failing outright on a fresh page load.
      if (!_isRetry) {
        await new Promise(res => setTimeout(res, 400));
        return this.acceptChallenge(challengeId, true);
      }
      console.warn('Cannot accept challenge: Firebase auth is not ready.');
      return false;
    }

    this._challengeSeq = (this._challengeSeq || 0) + 1;
    this.cancelPendingChallenge();
    this.gameId = challengeId;
    this.isHost = false;
    this.lastProcessedPgn = '';
    this.lastProcessedMoveTime = null;
    this.lastSignalTimestamp = 0;
    
    const challengeRef = db.collection('challenges').doc(challengeId);
    try {
      await challengeRef.update({
        status: 'accepted',
        joinerUid: joinerUid
      });

      // Wait for the host to create the game in the Realtime Database (it holds our colour).
      // The joiner can only read games/<id> once it exists with our uid in it: a listener
      // attached before that is refused by the security rules and silently cancelled,
      // which used to leave the joiner waiting until the timeout. So ask again until the
      // game is there (a refused read just means "not created yet").
      const gameRef = rtdb.ref('games/' + challengeId);
      const deadline = Date.now() + 20000;
      let started = false;
      const startGame = (data) => {
        if (started || this.gameId !== challengeId) return;
        started = true;
        challengeRef.delete().catch(()=>{}); // Clean up the challenge doc
        this.active = true;
        this.opponentId = data.host;
        this.hostId = data.host;
        this.hostUid = data.hostUid || null;
        this.lastMatchVariants = data.variants;
        this.lastClockConfig = data.clockConfig;
        this.myColor = data.hostColor === 'w' ? 'b' : 'w';

        if (window.app && window.app.onChallengeAccepted) {
           window.app.onChallengeAccepted({
              yourColor: this.myColor,
              variants: data.variants,
              clockConfig: data.clockConfig
           });
        }
        this.setupGameListeners();
      };
      const tryJoin = () => {
        if (started || this.gameId !== challengeId) return;
        gameRef.once('value')
          .then(snapshot => snapshot.exists() ? startGame(snapshot.val()) : null)
          .catch(() => {}) // permission denied until the host has created the game
          .then(() => {
            if (started || this.gameId !== challengeId) return;
            if (Date.now() < deadline) {
              setTimeout(tryJoin, 500);
            } else if (!this.active) {
              this.gameId = null;
              alert('The other player did not start the game. Please try again.');
            }
          });
      };
      tryJoin();
      return true;
    } catch (err) {
      console.error('Failed to accept challenge:', err);
      this.gameId = null;
      // Withdrawn or expired: the rules refuse an update to a document that isn't there
      return ['not-found', 'permission-denied'].includes(err.code) ? 'gone' : false;
    }
  },

  declineChallenge(challengeId) {
    return db.collection('challenges').doc(challengeId).update({
      status: 'declined'
    }).then(() => true).catch(err => {
      console.error('Failed to decline challenge:', err);
      return false;
    });
  },

  setupGameListeners() {
    this.connectTime = Date.now();
    this.lastProcessedMoveTime = null;
    // Never stack two listeners (e.g. after a resume): drop the old one first
    if (this.unsubGame && this._listenedGameId) {
      rtdb.ref('games/' + this._listenedGameId).off('value', this.unsubGame);
    }
    this.removeResyncTriggers();
    this._listenedGameId = this.gameId;
    this._retryPgn = null;
    const gameRef = rtdb.ref('games/' + this.gameId);
    
    // Set up presence
    const myPresenceRef = rtdb.ref('games/' + this.gameId + '/presence/' + this.peerId);
    myPresenceRef.set(true);
    myPresenceRef.onDisconnect().remove();
    
    // Listen for opponent presence
    const oppPresenceRef = rtdb.ref('games/' + this.gameId + '/presence/' + this.opponentId);
    oppPresenceRef.on('value', (snapshot) => {
		  if (over) {                  
    if (this.disconnectInterval) {
      clearInterval(this.disconnectInterval);
      this.disconnectInterval = null;
      this.disconnectTimeRemaining = null;
    }
    return;
  }
      const isOnline = snapshot.val() === true;
      if (!isOnline && this.active) {
        console.warn("Opponent presence lost. Starting 90s resignation timer...");
        if (this.disconnectInterval) clearInterval(this.disconnectInterval);
        
        this.disconnectTimeRemaining = 90;
        if (window.app && window.app.renderAll) window.app.renderAll();
        
        this.disconnectInterval = setInterval(() => {
          this.disconnectTimeRemaining--;
          if (this.disconnectTimeRemaining <= 0) {
            clearInterval(this.disconnectInterval);
            this.disconnectInterval = null;
            this.disconnectTimeRemaining = null;
            if (this.active) {
              console.warn("Opponent presence timeout. Resigning/aborting game.");
              if (window.app && window.app.handleMultiplayerMessage) {
                const isAbort = (window.moveHistory && window.moveHistory.length < 2);
                window.app.handleMultiplayerMessage({ type: isAbort ? 'abort' : 'resign' });
              }
			  this.active = false;
            }
          }
          if (window.app && window.app.renderAll) window.app.renderAll();
        }, 1000);
      } else {
        if (this.disconnectInterval) {
          clearInterval(this.disconnectInterval);
          this.disconnectInterval = null;
        }
        this.disconnectTimeRemaining = null;
        if (window.app && window.app.renderAll) window.app.renderAll();
      }
    });
    
    // Listen for game state updates (PGN, signals, draft FENs, clocks)
    const oppColor = this.myColor === 'w' ? 'b' : 'w';
    this.unsubGame = (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.val();

      // 0. Process PGN first, so the board/turn reflect the final position
      // before anything else runs. importPgn() independently re-derives
      // checkmate/stalemate/draw state for that position (see engine.js),
      // which must land before step 1 below or a position-based ending
      // (checkmate) could be clobbered by, or race against, the separate
      // `result` field write.
      if (data.pgn !== undefined && data.pgn !== this.lastProcessedPgn) {
        const prevPgn = this.lastProcessedPgn;
        const localMoves = countPgnMoves(prevPgn), remoteMoves = countPgnMoves(data.pgn);
        this.lastProcessedPgn = data.pgn;
        console.debug(`[chex sync] game ${this.gameId}: update received (local ${localMoves} moves, remote ${remoteMoves})`);
        if (window.app && window.app.onRemoteMove) {
          let ok = true, err = null;
          try { ok = window.app.onRemoteMove(data.pgn) !== false; } catch (e) { ok = false; err = e; }
          if (ok) {
            console.debug(`[chex sync] game ${this.gameId}: applied (now ${remoteMoves} moves)`);
          } else {
            console.warn(`[chex sync] game ${this.gameId}: remote move REJECTED (local ${localMoves} moves, remote ${remoteMoves})`, err || 'importPgn failed');
            // Try once more with a fresh read of the game
            if (this._retryPgn !== data.pgn) {
              this._retryPgn = data.pgn;
              this.lastProcessedPgn = prevPgn;
              setTimeout(() => this.resyncGame('retry'), 1000);
            }
          }
        }
      } else if (data.pgn !== undefined) {
        console.debug(`[chex sync] game ${this.gameId}: update ignored, moves unchanged (${countPgnMoves(data.pgn)})`);
      }

		// 1. Pick up a game-ending result written by the other client for
		// reasons that AREN'T derivable from the board position alone (e.g.
		// resign, abort, timeout, draw-by-agreement, or their auto-resign
		// after our presence timed out). onRemoteGameEnded() no-ops if the
		// game was already concluded above from the position itself.
		if (data.result && window.app && window.app.onRemoteGameEnded) {
		  window.app.onRemoteGameEnded(data.result);
		}
	  
if (data.currentDice !== undefined && window.variants && window.variants.diceChessEnabled) {
        // Only accept network dice if it is the opponent's turn.
        // If it's our turn, our device already rolled them instantly.
        if (turn !== this.myColor) {
          window.variants.allowedDiceTypes = data.currentDice ? data.currentDice.split(',') : [];
          if (window.app) window.app.renderAll();
        }
      }

		if (data.brainSuggestedPiece !== undefined && window.variants && window.variants.handAndBrainEnabled) {
  if (turn !== this.myColor) {   // only accept the network value on the non-mover's client
    window.variants.brainSuggestedPiece = data.brainSuggestedPiece;
    if (window.app) window.app.renderAll();
  }
}

      // 2. Process Draft placements
      const oppDraftFen = data[`draft_${oppColor}`];
      const oppLocked = data[`draftLocked_${oppColor}`];
      
      if (oppLocked && window.variants && window.variants.draftLocked) {
        if (!window.variants.draftLocked[oppColor]) {
          window.variants.draftLocked[oppColor] = true;
          // Apply opponent's draft board layout from FEN
          if (oppDraftFen && window.app && window.app.applyDraftFen) {
            window.app.applyDraftFen(oppColor, oppDraftFen);
          }
          if (window.app && window.app.checkDraftCompletion) {
            window.app.checkDraftCompletion();
          }
			 gameRef.child('signal').set(null);
        }
      }

      // 3. Process Signals
      if (data.signal && data.signal.sender !== this.peerId) {
        const sigTime = data.signal.timestamp || 0;
        if (sigTime > this.lastSignalTimestamp) {
          this.lastSignalTimestamp = sigTime;
          if (window.app && window.app.handleMultiplayerMessage) {
            window.app.handleMultiplayerMessage(data.signal);
          }
        }
      }

      // 4. Authoritative Server Timestamp Delta Clock Sync
      if (data.lastMoveTime) {
        if (this.lastProcessedMoveTime === null) {
          this.lastProcessedMoveTime = data.lastMoveTime;
          if (window.timer && window.timer.enabled) {
            if (data.time_w !== undefined) window.timer.whiteTime = data.time_w;
            if (data.time_b !== undefined) window.timer.blackTime = data.time_b;
            window.timer.render();
          }
          // Joining a running game (after a refresh): take off the time used since the last move
          if (data.activeSide && window.timer && window.timer.enabled && window.timer.active) {
            rtdb.ref(".info/serverTimeOffset").once("value", (offsetSnap) => {
              const offset = offsetSnap.val() || 0;
              const estimatedServerNow = Date.now() + offset;
              const elapsedSinceLastMove = estimatedServerNow - data.lastMoveTime;
              if (elapsedSinceLastMove > 0) {
                if (data.activeSide === 'w') {
                  window.timer.whiteTime = Math.max(0, window.timer.whiteTime - elapsedSinceLastMove);
                } else {
                  window.timer.blackTime = Math.max(0, window.timer.blackTime - elapsedSinceLastMove);
                }
                window.timer.lastTick = Date.now();
                window.timer.render();
              }
            });
          }
        } else if (data.lastMoveTime > this.lastProcessedMoveTime) {
          this.lastProcessedMoveTime = data.lastMoveTime;

          // The opponent moved: their clock value already includes their increment
          if (data.activeSide === this.myColor && turn === this.myColor && !over && window.timer && window.timer.enabled) {
            const oppTime = data[`time_${oppColor}`];
            if (typeof oppTime === 'number') window.timer[oppColor === 'w' ? 'whiteTime' : 'blackTime'] = oppTime;
            window.timer.start(this.myColor);
            window.timer.render();
          }
        }
      }
    };
    
    // If Firebase cancels the listener (e.g. permission refused during a reconnect),
    // say so and attach it again instead of going quiet.
    const id = this.gameId, handler = this.unsubGame;
    const onCancel = err => {
      console.warn(`[chex sync] game ${id}: live listener cancelled, re-attaching`, err);
      setTimeout(() => {
        if (this.active && this.gameId === id && this.unsubGame === handler) {
          gameRef.on('value', handler, onCancel);
          this.resyncGame('listener re-attached');
        }
      }, 1000);
    };
    gameRef.on('value', handler, onCancel);
    console.debug(`[chex sync] game ${id}: live listener attached (${this.isHost ? 'host' : 'joiner'}, ${this.myColor})`);
    this.addResyncTriggers();
  },

  // Safety net for a missed update: re-read the game and apply it if it has more moves
  // than we have. Runs when the tab is shown again, the network or the Firebase
  // connection comes back, and every 5 s while we wait for the opponent's move.
  resyncGame(reason) {
    if (!this.active || !this.gameId || over || !this.unsubGame) return;
    const id = this.gameId;
    rtdb.ref('games/' + id).once('value').then(snap => {
      if (!snap.exists() || id !== this.gameId || !this.active) return;
      const remote = snap.val().pgn || '';
      const rc = countPgnMoves(remote), lc = countPgnMoves(this.lastProcessedPgn);
      if (remote === this.lastProcessedPgn || rc <= lc) return;
      console.debug(`[chex sync] game ${id}: resync (${reason}) found a newer game (local ${lc} moves, remote ${rc})`);
      this.unsubGame(snap);
    }).catch(e => console.warn(`[chex sync] game ${id}: resync (${reason}) failed`, e));
  },

  addResyncTriggers() {
    this._onVisible = () => { if (document.visibilityState === 'visible') this.resyncGame('tab visible'); };
    this._onOnline = () => this.resyncGame('back online');
    this._onConnected = snap => { if (snap.val() === true) this.resyncGame('reconnected'); };
    document.addEventListener('visibilitychange', this._onVisible);
    window.addEventListener('online', this._onOnline);
    rtdb.ref('.info/connected').on('value', this._onConnected);
    this._resyncTimer = setInterval(() => {
      if (!this.active || over) { this.removeResyncTriggers(); return; }
      if (turn !== this.myColor) this.resyncGame('poll');
    }, 5000);
  },

  removeResyncTriggers() {
    if (this._resyncTimer) clearInterval(this._resyncTimer);
    this._resyncTimer = null;
    if (this._onVisible) document.removeEventListener('visibilitychange', this._onVisible);
    if (this._onOnline) window.removeEventListener('online', this._onOnline);
    if (this._onConnected) rtdb.ref('.info/connected').off('value', this._onConnected);
    this._onVisible = this._onOnline = this._onConnected = null;
  },

  sendMove(newPgn) {
    if (this.gameId && this.active) {
		this.lastProcessedPgn = newPgn; // to prevent echoing your own moves!
      const myTime = this.myColor === 'w' ? window.timer.whiteTime : window.timer.blackTime;
      rtdb.ref('games/' + this.gameId).update({
        pgn: newPgn,
        activeSide: turn,
        lastMoveTime: firebase.database.ServerValue.TIMESTAMP,
        [`time_${this.myColor}`]: myTime,
		currentDice: null
      });
    }
  },

  sendDraftState(color, fen, locked) {
    if (this.gameId && this.active) {
      rtdb.ref('games/' + this.gameId).update({
        [`draft_${color}`]: fen,
        [`draftLocked_${color}`]: locked
      });
    }
  },

  sendSignal(type, payload = {}) {
    if (this.gameId && this.active) {
      rtdb.ref('games/' + this.gameId).update({
        signal: {
          type: type,
          sender: this.peerId,
          timestamp: Date.now(),
          ...payload
        }
      });
    }
  },

  saveGameResult(resultText) {
    if (this.gameId) {
      rtdb.ref('games/' + this.gameId).update({
        result: resultText,
        pgn: exportPgn()
      });
    }
  },

  // Detaches Firebase listeners + presence for the CURRENT game, without
// touching `active`/`gameId`/`opponentId` — so Rematch still knows who
// to challenge again. Call this the moment a game legitimately ends
// (draw/resign/abort/timeout), so a stale presence listener from a
// finished game can never fire against a later rematch.
detachListeners() {
  this.removeResyncTriggers();
  if (this.disconnectInterval) clearInterval(this.disconnectInterval);
  this.disconnectInterval = null;
  this.disconnectTimeRemaining = null;
  if (this.gameId) {
    rtdb.ref('games/' + this.gameId).off('value', this.unsubGame);
    rtdb.ref('games/' + this.gameId + '/presence/' + this.opponentId).off('value');

    const myPresence = rtdb.ref('games/' + this.gameId + '/presence/' + this.peerId);
    myPresence.remove();
  }
},

// Full teardown... used when actually leaving the game (goToMenu).
cleanupGame() {
  this._challengeSeq = (this._challengeSeq || 0) + 1;
  this.cancelPendingChallenge();
  this.detachListeners();
  this.active = false;
  this.gameId = null;
}
};
