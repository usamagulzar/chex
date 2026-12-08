# Chex (Chessology)

Browser chess with online play (Firebase), Stockfish 18 analysis and five variants:
Dice Chess, Fog of War, Draft Mode, Identity Theft and Hand and Brain.

## Run locally

```
python server.py
```

Then open http://localhost:8000. Online play needs internet access to Firebase.

## Tests

Engine tests (move generation, PGN import, Fog of War, timeout rules, FEN checks). Needs only Node.js:

```
node tests/run-tests.js
```

Security rules tests (Firestore and Realtime Database, run in the local Firebase emulator; needs Java):

```
cd tests/rules
npm install
npm test
```

## Deploy

```
npx firebase-tools login
npx firebase-tools deploy --only firestore:rules,database,hosting --project chex-6369e
```

Always deploy the rules together with the app: the app's challenge flow depends on them.

## Known limits

- The game is still checked only in the players' browsers. Clocks, dice rolls and moves are written
  by the clients, so a determined player can cheat, and Fog of War hides pieces only on screen.
  Fixing that needs a Cloud Function that owns the board and validates each move (Blaze plan).
- Challenges are readable by any signed-in user, because the client finds incoming challenges
  with a query on the target name.
- Stockfish.js is GPLv3. If you publish this app, include its licence and an offer of source.
