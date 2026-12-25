// --- CHESSOLOGY INDEXEDDB HISTORY STORAGE --------------------------------------

window.historyStorage = {
  db: null,

  init() {
    return new Promise((resolve, reject) => {
      if (this.db) return resolve(this.db);
      
      const request = indexedDB.open('ChessologyDB', 1);
      
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('games')) {
          db.createObjectStore('games', { keyPath: 'id' });
        }
      };
      
      request.onsuccess = (e) => {
        this.db = e.target.result;
        this.purgeOldGames().catch(err => console.error('Game history purge failed:', err));
        resolve(this.db);
      };
      
      request.onerror = (e) => {
        console.error('IndexedDB open error:', e.target.error);
        reject(e.target.error);
      };
    });
  },

  // Removes any saved game older than 7 days, except ones the user has
  // starred — starring a game is how you keep it around indefinitely — and
  // ones still waiting to be copied to the player's account.
  // Runs once per session, right after the DB opens (see init() above), so
  // old local game history is cleaned up automatically without the user
  // having to do anything.
  async purgeOldGames() {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const cutoff = Date.now() - SEVEN_DAYS_MS;

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['games'], 'readwrite');
      const store = transaction.objectStore('games');
      const request = store.openCursor();

      request.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) return; // no resolve here; transaction.oncomplete below handles it
        const game = cursor.value;
        if (typeof game.date === 'number' && game.date < cutoff && !game.starred && !(game.owner && this.waiting(game))) {
          cursor.delete();
        }
        cursor.continue();
      };
      request.onerror = (e) => reject(e.target.error);

      transaction.oncomplete = () => resolve();
      transaction.onerror = (e) => reject(e.target.error);
    });
  },

  async saveGame(game) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['games'], 'readwrite');
      const store = transaction.objectStore(['games']);
      const getRequest = store.get(game.id);

      getRequest.onsuccess = () => {
        const existing = getRequest.result;
        if (existing && existing.starred && game.starred === undefined) {
          game.starred = true;
        }
        const putRequest = store.put(game);
        putRequest.onsuccess = () => resolve();
        putRequest.onerror = (e) => reject(e.target.error);
      };
      getRequest.onerror = (e) => reject(e.target.error);
    });
  },

  async getGames() {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['games'], 'readonly');
      const store = transaction.objectStore(['games']);
      const request = store.getAll();
      
      request.onsuccess = (e) => {
        const list = e.target.result || [];
        // Sort by date descending
        list.sort((a, b) => b.date - a.date);
        resolve(list);
      };
      request.onerror = (e) => reject(e.target.error);
    });
  },

  async deleteGame(gameId) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['games'], 'readwrite');
      const store = transaction.objectStore(['games']);
      const request = store.delete(gameId);
      
      request.onsuccess = () => resolve();
      request.onerror = (e) => reject(e.target.error);
    });
  },

  // Toggles/sets the starred flag on a saved game. Starred games are
  // exempt from the 7-day auto-purge (see purgeOldGames above).
  async setStarred(gameId, starred) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['games'], 'readwrite');
      const store = transaction.objectStore(['games']);
      const getRequest = store.get(gameId);

      getRequest.onsuccess = () => {
        const game = getRequest.result;
        if (!game) return resolve(false);
        game.starred = !!starred;
        const putRequest = store.put(game);
        putRequest.onsuccess = () => resolve(true);
        putRequest.onerror = (e) => reject(e.target.error);
      };
      getRequest.onerror = (e) => reject(e.target.error);
    });
  },

  // The games in this browser that belong to whoever is playing now. A guest's games stay
  // here; signing in moves them to the account, and signing out leaves the account's behind.
  async mine() {
    const uid = window.auth.googleUID, games = await this.getGames();
    return games.filter(g => { const who = g.synced || g.owner; return !who || who === uid; });
  },

  // --- Online copy for signed-in players ---
  // An account's online games are saved by the server itself. All others are sent up from
  // here, once each.
  async api(path, data) {
    const res = await fetch('/api/history' + path, {
      method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
      headers: { Authorization: 'Bearer ' + window.auth.pass }
    });
    if (!res.ok) throw new Error('history ' + res.status);
    return res.json();
  },

  waiting(g) { return !g.synced && !(g.isMultiplayer && g.owner); },
  sync() {
    this.syncing = (this.syncing || Promise.resolve()).then(() => this.upload()).catch(err => console.warn('History not synced yet:', err));
    return this.syncing;
  },
  async upload() {
    const uid = window.auth.googleUID;
    if (!uid) return;
    const playing = !over && window.app.activeGameId;
    const mine = (await this.mine()).filter(g => this.waiting(g) && g.id !== playing);
    for (let i = 0; i < mine.length; i += 20) {
      const part = mine.slice(i, i + 20);
      const { saved } = await this.api('', { games: part });
      for (const g of part) if (saved.includes(g.id)) await this.saveGame({ ...g, synced: uid });
      if (window.auth.googleUID !== uid) return;
    }
  },

  // One page of history, newest first: { games, next }. Signed in, it is the online one,
  // plus anything that so far is only on this device.
  async getPage(before) {
    if (!window.auth.isAuthenticated) return { games: await this.mine(), next: null };
    await this.sync();
    const page = await this.api(before ? '?before=' + before : '');
    const ids = new Set(page.games.map(g => g.id));
    const extra = before ? [] : (await this.mine()).filter(g => this.waiting(g) && !ids.has(g.id));
    return { games: [...page.games.map(g => ({ ...g, online: true })), ...extra].sort((a, b) => b.date - a.date), next: page.next };
  },
  async star(g, starred) {
    if (g.online) await this.api('/star', { id: g.id, starred });
    await this.setStarred(g.id, starred);
  },
  async remove(g) {
    if (g.online) await this.api('/delete', { id: g.id });
    await this.deleteGame(g.id);
  }
};
