# The Chex server

Online play runs on Cloudflare's free plan. The site's files and the server are one
Worker (`wrangler.jsonc` in the root).

| File | What it does |
|---|---|
| `src/worker.js` | Entry point for `/api/*`: login, usernames, history, and passing live connections on |
| `src/lobby.js` | One object for the whole site: challenges, invite links, the daily limit |
| `src/game.js` | One object per game: connections, saving, sending each player what they may see |
| `src/match.js` | The game itself: moves, clocks, dice, fog, draft, undo, results. Plain JavaScript, no Cloudflare |
| `src/near.js` | Measures which region is quickest from where, so a game starts near both players |
| `src/login.js` | Guest passes, Google sign-in check, usernames |
| `src/store.js` | The D1 database: accounts, finished games, histories. Tables are made on first use |
| `build-rules.mjs` | Wraps `js/engine.js` and `js/variants.js`, so browser and server play by the same rules |

## Run and test it here

```sh
npx wrangler dev --port 8787        # the whole site on http://localhost:8787
node server/test/match.test.mjs     # rules, clocks, fog, cheating (no server needed)
node server/test/server.test.mjs    # login, challenges, games, history (see the top of the file)
```

## Put it online

The live address is chex.usamagulzar.com. Cloudflare watches the `cloudflare` branch on GitHub and uploads every push to it and to the test
address, https://chex-test.ugulzar-pk.workers.dev (Worker `chex-test` > Settings > Builds).
By hand it is `npx wrangler deploy`.

Google sign-in only works on addresses listed in the Firebase console under
Authentication > Settings > Authorized domains.

## Staying free

`MAX_GAMES_PER_DAY` (2500) keeps Chex at about half of the free plan. After that, new online
games wait until 00:00 UTC; everything else keeps working. The free plan never charges: when a
limit is reached, Cloudflare only refuses further requests until the next day.

A finished game takes about 10 disk writes, because the running game travels with the
players' connections and is only saved every 8 moves, when someone leaves, and at the end.

## What the server can't check

In Hand and Brain the hint comes from Stockfish in the mover's browser, because it is too big
for the server. The server only checks that the hint is a piece that can move.
