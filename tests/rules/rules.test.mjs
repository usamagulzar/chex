import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import fs from 'fs';
import { doc, setDoc, updateDoc, deleteDoc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { ref, set, update, remove, get } from 'firebase/database';
let pass=0, fail=0;
async function t(name, p, ok){ try{ await (ok?assertSucceeds(p):assertFails(p)); pass++; console.log('  ok  ',name);}catch(e){fail++;console.log('  FAIL',name,e.message.slice(0,150));} }
const env = await initializeTestEnvironment({ projectId: 'demo-chex',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url),'utf8'), host:'127.0.0.1', port:8080 },
  database: { rules: fs.readFileSync(new URL('../../database.rules.json', import.meta.url),'utf8'), host:'127.0.0.1', port:9000 } });
const google = (uid)=>env.authenticatedContext(uid,{firebase:{sign_in_provider:'google.com'}});
const anon = (uid)=>env.authenticatedContext(uid,{firebase:{sign_in_provider:'anonymous'}});
console.log('Firestore');
// claim username
const alice = google('aliceUid0001').firestore();
await t('claim username in one transaction', runTransaction(alice, async tx=>{ tx.set(doc(alice,'usernames/alice_one'),{uid:'aliceUid0001',display:'Alice_One'}); tx.set(doc(alice,'users/aliceUid0001'),{username:'Alice_One'}); }), true);
await t('second username for same account refused', runTransaction(alice, async tx=>{ tx.set(doc(alice,'usernames/alice_two'),{uid:'aliceUid0001',display:'Alice_Two'}); tx.set(doc(alice,'users/aliceUid0001'),{username:'Alice_Two'}); }), false);
await t('rename users doc to someone else refused', updateDoc(doc(alice,'users/aliceUid0001'),{username:'bob_bobby'}), false);
const mal = google('malUid000001').firestore();
await t('users doc pointing at a name you do not own refused', setDoc(doc(mal,'users/malUid000001'),{username:'Alice_One'}), false);
await t('guest-style username claim refused', runTransaction(mal, async tx=>{ tx.set(doc(mal,'usernames/guest12345'),{uid:'malUid000001',display:'guest12345'}); tx.set(doc(mal,'users/malUid000001'),{username:'guest12345'}); }), false);
// challenges
const ch = (sender,senderUid,target,targetUid)=>({sender,senderUid,target,targetUid,status:'pending',variants:{diceChessEnabled:false},colorReq:'w',clockConfig:{wTime:0},createdAt:serverTimestamp()});
await t('send challenge as your own username', setDoc(doc(alice,'challenges/c1'), ch('alice_one','aliceUid0001','guest000000123',null)), true);
const guestA = anon('guestUidA001').firestore();
await t('send challenge as a guest name', setDoc(doc(guestA,'challenges/c2'), ch('guest000000777','guestUidA001','alice_one','aliceUid0001')), true);
await t('send challenge with a Chex guest name', setDoc(doc(guestA,'challenges/c2n'), ch('chexqwerty','guestUidA001','alice_one','aliceUid0001')), true);
await t('chex-style username claim refused', runTransaction(mal, async tx=>{ tx.set(doc(mal,'usernames/chexabcdef'),{uid:'malUid000001',display:'ChexABCDEF'}); tx.set(doc(mal,'users/malUid000001'),{username:'ChexABCDEF'}); }), false);
await t('send challenge with an old-style guest name (letters)', setDoc(doc(guestA,'challenges/c2b'), ch('guestqvlspa','guestUidA001','alice_one','aliceUid0001')), true);
await t('send challenge pretending to be alice refused', setDoc(doc(guestA,'challenges/c3'), ch('alice_one','guestUidA001','guest000000123',null)), false);
await t('target accepts challenge', updateDoc(doc(alice,'challenges/c2'),{status:'accepted',joinerUid:'aliceUid0001'}), true);
await setDoc(doc(guestA,'challenges/c4'), ch('guest000000777','guestUidA001','alice_one','aliceUid0001'));
await t('target declines challenge', updateDoc(doc(alice,'challenges/c4'),{status:'declined'}), true);
await setDoc(doc(guestA,'challenges/c5'), ch('guest000000777','guestUidA001','alice_one','aliceUid0001'));
await t('a third person cannot accept', updateDoc(doc(mal,'challenges/c5'),{status:'accepted',joinerUid:'malUid000001'}), false);
await t('a third person cannot delete', deleteDoc(doc(mal,'challenges/c5')), false);
await t('accept that changes variants refused', updateDoc(doc(alice,'challenges/c5'),{status:'accepted',joinerUid:'aliceUid0001',variants:{x:true}}), false);
await t('sender can delete', deleteDoc(doc(guestA,'challenges/c5')), true);

console.log('Realtime Database');
const hostDb = anon('hostUid00001').database(), joinDb = anon('joinUid00001').database(), malDb = anon('malUid000001').database();
const game = {host:'guest000000777',hostUid:'hostUid00001',joiner:'alice_one',joinerUid:'joinUid00001',hostColor:'w',
  variants:{diceChessEnabled:false,fogOfWarEnabled:false,draftEnabled:false,identityTheftEnabled:false},
  clockConfig:{wTime:300,bTime:300,wInc:0,bInc:0},pgn:'',draft_w:'',draft_b:'',draftLocked_w:false,draftLocked_b:false,createdAt:Date.now(),lastMoveTime:Date.now()};
await t('joiner cannot read the game before the host creates it', get(ref(joinDb,'games/game123')), false);
await t('host creates game', set(ref(hostDb,'games/game123'),game), true);
await t('joiner can read the game once it exists', get(ref(joinDb,'games/game123')), true);
await t('outsider cannot read the game', get(ref(malDb,'games/game123')), false);
await t('host records the game in the joiner list', set(ref(hostDb,'user_games/alice_one/game123'),Date.now()), true);
await t('game between Chex guests', set(ref(hostDb,'games/game456'),{...game,host:'chexqwerty',joiner:'chexasdfgh'}), true);
// The exact update sendMove() makes, for both seatings of black
const { serverTimestamp: rtdbNow } = await import('firebase/database');
const mv = (pgn, side, t) => ({pgn, activeSide:side, lastMoveTime:rtdbNow(), [t]:299000, currentDice:null});
await t('white (host) move as sent by the app', update(ref(hostDb,'games/game456'), mv('1. e4','b','time_w')), true);
await t('black (joiner) reply as sent by the app', update(ref(joinDb,'games/game456'), mv('1. e4 e5','w','time_b')), true);
await t('host as black: game created', set(ref(hostDb,'games/game457'),{...game,host:'chexqwerty',joiner:'chexasdfgh',hostColor:'b'}), true);
await t('host as black: white (joiner) move', update(ref(joinDb,'games/game457'), mv('1. e4','b','time_w')), true);
await t('host as black: black (host) reply', update(ref(hostDb,'games/game457'), mv('1. e4 e5','w','time_b')), true);
await t('host as black: joiner presence', set(ref(joinDb,'games/game457/presence/chexasdfgh'), true), true);
await t('host name with HTML refused', set(ref(hostDb,'games/game999'),{...game,host:'<img src=x onerror=alert(1)>'}), false);
await t('joiner sends a move', update(ref(joinDb,'games/game123'),{pgn:'1. e4 *',activeSide:'b'}), true);
await t('outsider cannot write', update(ref(malDb,'games/game123'),{pgn:'hack'}), false);
await t('joiner cannot change the host name', update(ref(joinDb,'games/game123'),{host:'someone_else'}), false);
await t('presence under your own name', set(ref(joinDb,'games/game123/presence/alice_one'),true), true);
await t('presence under the other name refused', set(ref(joinDb,'games/game123/presence/guest000000777'),true), false);
await t('unfinished game cannot be deleted', remove(ref(joinDb,'games/game123')), false);
await t('result written', update(ref(hostDb,'games/game123'),{result:'Draw'}), true);
await t('result cannot be changed afterwards', update(ref(joinDb,'games/game123'),{result:'Alice_one won'}), false);
await t('user_games entry for a game you play', set(ref(hostDb,'user_games/guest000000777/game123'),Date.now()), true);
await t('wiping someone else\'s whole list refused', remove(ref(malDb,'user_games/guest000000777')), false);
await t('finished game can be deleted', remove(ref(hostDb,'games/game123')), true);
await env.cleanup();
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
