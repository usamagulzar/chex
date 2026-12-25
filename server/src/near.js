// Which server is nearest to a player. A game never moves once it has started, and
// Cloudflare doesn't say which of its regions is quickest from where, so it is measured:
// from each Cloudflare city that players come in through ("colo"), once a week.
import { db } from './store.js';

const REGIONS = ['me', 'apac', 'eeur', 'weur', 'enam', 'wnam'];
const WEEK = 7 * 86400000;
const known = new Map();       // colo -> { at, ms: { region: milliseconds }, cities }

export async function nearTable(env, colo) {
  if (!/^[A-Z]{3}$/.test(colo || '')) return null;
  let t = known.get(colo);
  if (!t) {
    const row = await (await db(env)).prepare('SELECT v FROM settings WHERE k = ?').bind('near:' + colo).first();
    if (row) known.set(colo, t = JSON.parse(row.v));
  }
  return t || null;
}

// Run it after the answer has been sent: it takes a second or two
export async function measureNear(env, colo) {
  const t = await nearTable(env, colo);
  if (!/^[A-Z]{3}$/.test(colo || '') || (t && Date.now() - t.at < WEEK)) return;
  const ms = {}, cities = {};
  await Promise.all(REGIONS.map(async region => {
    try {
      const stub = env.GAME.get(env.GAME.idFromName('near:' + region), { locationHint: region });
      cities[region] = await stub.where();   // also wakes it
      let best = Infinity;
      for (let i = 0; i < 4; i++) { const from = Date.now(); await stub.echo(); best = Math.min(best, Date.now() - from); }
      ms[region] = best;
    } catch (err) { console.warn('no answer from', region, err.message); }
  }));
  if (!Object.keys(ms).length) return;
  const fresh = { at: Date.now(), ms, cities };
  known.set(colo, fresh);
  await (await db(env)).prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').bind('near:' + colo, JSON.stringify(fresh)).run();
}

// The region where the slower of the two players waits least
export function bestRegion(a, b, fallback) {
  const tables = [a, b].filter(Boolean);
  if (!tables.length) return fallback;
  const cost = r => { const t = tables.map(x => x[r] ?? 9999); return Math.max(...t) * 1000 + Math.min(...t); };
  return REGIONS.reduce((best, r) => (cost(r) < cost(best) ? r : best));
}
