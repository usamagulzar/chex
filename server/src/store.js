// Everything kept in the D1 database: accounts, finished games, each player's history.
// Tables are made on first use, so a new Cloudflare account needs no setup step.
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS users (uid TEXT PRIMARY KEY, name TEXT, created INTEGER) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS names (lower TEXT PRIMARY KEY, uid TEXT) WITHOUT ROWID',
  // A game between two accounts is stored once here, and pointed to by both histories
  'CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, data TEXT) WITHOUT ROWID',
  // data is NULL for those shared games. One write per row: the key is also the order it is read in.
  'CREATE TABLE IF NOT EXISTS history (uid TEXT, date INTEGER, id TEXT, starred INTEGER, color TEXT, data TEXT, PRIMARY KEY (uid, date, id)) WITHOUT ROWID'
];
let ready = null;

export function db(env) {
  ready ||= env.DB.batch(SCHEMA.map(q => env.DB.prepare(q))).catch(err => { ready = null; throw err; });
  return ready.then(() => env.DB);
}
// For what a new visitor waits on: the tables are there except on the very first day
const quick = (env, ask) => ask(env.DB).catch(err => { if (/no such table/.test(err)) return db(env).then(ask); throw err; });

let secret = null;
// The key that signs logins: made once, never leaves the database
export function signingSecret(env) {
  secret ||= (async () => {
    const read = d => d.prepare("SELECT v FROM settings WHERE k = 'signing-key'").first();
    const have = await quick(env, read);
    if (have) return have.v;
    const d = await db(env);
    const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
    await d.prepare("INSERT OR IGNORE INTO settings VALUES ('signing-key', ?)").bind(fresh).run();
    return (await read(d)).v;
  })().catch(err => { secret = null; throw err; });
  return secret;
}

// Counts guests: 0, 1, 2... One at a time, so that no name is skipped
export async function nextGuest(env) {
  const [, { results }] = await quick(env, d => d.batch([
    d.prepare("INSERT OR IGNORE INTO settings VALUES ('guest-count', '0')"),
    d.prepare("UPDATE settings SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = 'guest-count' RETURNING CAST(v AS INTEGER) AS n")
  ]));
  return results[0].n - 1;
}

export async function getUser(env, uid) {
  return (await db(env)).prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first();
}
export async function nameOwner(env, name) {
  return (await (await db(env)).prepare('SELECT uid FROM names WHERE lower = ?').bind(name.toLowerCase()).first())?.uid || null;
}
// False if someone else has the name, or this account already has one
export async function addUser(env, uid, name) {
  const d = await db(env), lower = name.toLowerCase();
  await d.prepare('INSERT OR IGNORE INTO names VALUES (?, ?)').bind(lower, uid).run();
  if (await nameOwner(env, name) !== uid) return false;
  await d.prepare('INSERT OR IGNORE INTO users VALUES (?, ?, ?)').bind(uid, name, Date.now()).run();
  if ((await getUser(env, uid)).name === name) return true;
  await d.prepare('DELETE FROM names WHERE lower = ? AND uid = ?').bind(lower, uid).run();
  return false;
}

// A finished online game. Guests have no online history; two guests: nothing to store.
export async function saveOnlineGame(env, game, players) {
  const accounts = ['w', 'b'].filter(c => !players[c].uid.startsWith('g:'));
  if (!accounts.length) return;
  const d = await db(env);
  await d.batch([
    d.prepare('INSERT OR REPLACE INTO games VALUES (?, ?)').bind(game.id, JSON.stringify(game)),
    ...accounts.map(c => d.prepare('INSERT OR REPLACE INTO history VALUES (?, ?, ?, 0, ?, NULL)').bind(players[c].uid, game.date, game.id, c))
  ]);
}

const PAGE = 50;
export async function readHistory(env, uid, before) {
  const { results } = await (await db(env)).prepare(
    `SELECT h.id, h.date, h.starred, h.color, COALESCE(h.data, g.data) AS data
     FROM history h LEFT JOIN games g ON h.data IS NULL AND g.id = h.id
     WHERE h.uid = ? AND h.date < ? ORDER BY h.date DESC LIMIT ${PAGE}`).bind(uid, before).all();
  return {
    games: results.filter(r => r.data).map(r => ({ ...JSON.parse(r.data), id: r.id, date: r.date, starred: !!r.starred, myColor: r.color })),
    next: results.length === PAGE ? results[PAGE - 1].date : null
  };
}

const MAX_UPLOADED = 5000, MAX_BYTES = 30000;
// Offline and computer games, sent by the player's own browser
export async function uploadGames(env, uid, games) {
  if (!Array.isArray(games)) return [];
  const rows = [];
  for (const g of games.slice(0, 40)) {
    if (!g || typeof g.id !== 'string' || !/^[\w-]{6,64}$/.test(g.id) || typeof g.pgn !== 'string') continue;
    const text = (x, max = 60) => String(x ?? '').slice(0, max);
    const data = JSON.stringify({
      pgn: g.pgn, white: text(g.white), black: text(g.black), result: text(g.result), variant: text(g.variant, 120),
      variants: Object.fromEntries(Object.entries(g.variants || {}).slice(0, 12).map(([k, v]) => [text(k), typeof v === 'string' ? text(v) : !!v])),
      isMultiplayer: !!g.isMultiplayer,
      bot: g.bot ? { name: text(g.bot.name), rating: Number(g.bot.rating) || 0 } : null
    });
    const date = Math.min(Date.now(), Math.max(1, Math.floor(Number(g.date)) || Date.now()));
    if (data.length <= MAX_BYTES) rows.push([g.id, date, g.starred ? 1 : 0, g.myColor === 'b' ? 'b' : 'w', data]);
  }
  if (!rows.length) return [];
  const d = await db(env);
  const { n } = await d.prepare('SELECT COUNT(*) AS n FROM history WHERE uid = ?').bind(uid).first();
  const fit = rows.slice(0, Math.max(0, MAX_UPLOADED - n));
  if (fit.length) {
    await d.batch(fit.flatMap(([id, date, star, color, data]) => [
      d.prepare('DELETE FROM history WHERE uid = ? AND id = ? AND data IS NOT NULL').bind(uid, id),
      // A shared online game with this id is already there and is the true one
      d.prepare('INSERT INTO history SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM history WHERE uid = ?1 AND id = ?3)').bind(uid, date, id, star, color, data)
    ]));
  }
  return fit.map(r => r[0]);
}
export async function starGame(env, uid, id, starred) {
  await (await db(env)).prepare('UPDATE history SET starred = ? WHERE uid = ? AND id = ?').bind(starred ? 1 : 0, uid, id).run();
}
export async function deleteGame(env, uid, id) {
  await (await db(env)).prepare('DELETE FROM history WHERE uid = ? AND id = ?').bind(uid, id).run();
}
