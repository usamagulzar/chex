// Who is who. A guest gets a signed pass at once; a Google account gets one after its
// Firebase login has been checked against Google's public keys.
import { signingSecret, getUser, addUser, nameOwner, nextGuest } from './store.js';
import { guestName, isGuestName } from './guests.js';

const DAY = 86400000;
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const unjson = s => JSON.parse(new TextDecoder().decode(unb64(s)));

let key = null;
async function hmacKey(env) {
  key ||= crypto.subtle.importKey('raw', enc.encode(await signingSecret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return key;
}
// me: { uid, name }  (name is null until a Google account has chosen one)
export async function makePass(env, me) {
  const body = b64(enc.encode(JSON.stringify({ u: me.uid, n: me.name, x: Date.now() + 365 * DAY })));
  return body + '.' + b64(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body)));
}
export async function readPass(env, pass) {
  try {
    const [body, sig] = String(pass).split('.');
    if (!await crypto.subtle.verify('HMAC', await hmacKey(env), unb64(sig), enc.encode(body))) return null;
    const { u, n, x } = unjson(body);
    return x > Date.now() ? { uid: u, name: n, guest: u.startsWith('g:') } : null;
  } catch { return null; }
}

// Does an account have this name, here or among the older ones that haven't signed in here yet?
async function registered(env, name) {
  if (await nameOwner(env, name)) return true;
  try { return !!await firestore(env, `usernames/${name.toLowerCase()}`); }
  catch (err) { console.warn('old names not checked:', err.message); return false; }
}

export async function newGuest(env) {
  let name;
  do name = guestName(await nextGuest(env)); while (await registered(env, name));
  return { uid: 'g:' + crypto.randomUUID(), name, guest: true };
}

// Checks a Firebase ID token and returns the account's id, or null
let keys = null, keysAt = 0;
export async function firebaseUid(env, token) {
  try {
    const [h, p, s] = String(token).split('.');
    const head = unjson(h), body = unjson(p), now = Date.now() / 1000;
    if (head.alg !== 'RS256' || body.aud !== env.FIREBASE_PROJECT || body.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT}`) return null;
    if (!(body.exp > now) || !(body.iat <= now + 300) || !body.sub || typeof body.sub !== 'string') return null;
    if (body.firebase?.sign_in_provider !== 'google.com') return null;
    const age = Date.now() - keysAt;
    if (!keys || age > 6 * 3600000 || (!keys[head.kid] && age > 60000)) {
      const res = await fetch(env.GOOGLE_KEYS_URL);
      if (!res.ok) throw new Error('keys ' + res.status);
      keys = Object.fromEntries((await res.json()).keys.map(k => [k.kid, k]));
      keysAt = Date.now();
    }
    if (!keys[head.kid]) return null;
    const pub = await crypto.subtle.importKey('jwk', keys[head.kid], { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pub, unb64(s), enc.encode(h + '.' + p)) ? body.sub : null;
  } catch (err) {
    console.warn('login check failed:', err.message);
    return null;
  }
}

// Usernames chosen before Chex had its own server are still in Firestore
async function firestore(env, path, token) {
  const res = await fetch(`${env.FIRESTORE_URL}/v1/projects/${env.FIREBASE_PROJECT}/databases/(default)/documents/${path}`,
    { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('firestore ' + res.status);
  return (await res.json()).fields || {};
}

export async function loginWithGoogle(env, token) {
  const uid = await firebaseUid(env, token);
  if (!uid) return null;
  let user = await getUser(env, uid);
  if (!user) {
    const old = (await firestore(env, `users/${encodeURIComponent(uid)}`, token))?.username?.stringValue;
    if (old && await addUser(env, uid, old)) user = { name: old };
  }
  return { uid, name: user?.name || null, guest: false };
}

// Returns { name } or { error }
export async function claimName(env, me, wanted, token) {
  const name = String(wanted || '').trim();
  if (me.guest || await firebaseUid(env, token) !== me.uid) return { error: 'Sign in with Google to claim a username' };
  if (name.length < 6) return { error: 'Username must be at least 6 characters' };
  if (name.length > 20) return { error: 'Username must be at most 20 characters' };
  if (!/^[a-zA-Z0-9_.]+$/.test(name)) return { error: 'Only letters, numbers, underscores, and dots allowed' };
  if (/^guest/i.test(name) || isGuestName(name)) return { error: 'That looks like a guest name. Please choose another.' };
  const have = await getUser(env, me.uid);
  if (have) return { name: have.name };
  const taken = { error: 'Username is already taken!' };
  if (await nameOwner(env, name)) return taken;
  const old = await firestore(env, `usernames/${encodeURIComponent(name.toLowerCase())}`, token);
  if (old && old.uid?.stringValue !== me.uid) return taken;
  return await addUser(env, me.uid, name) ? { name } : taken;
}
