# ZombieSim — German Post-Apocalyptic Scavenging Game

A browser-based, multiplayer survival/scavenging game built with three.js and an
authoritative Node WebSocket server. Set in a German town after a zombie apocalypse:
scavenge buildings, craft weapons and base structures, clear and defend buildings,
recruit survivors, and build out your defenses — in a shared persistent world.

## Run

```bash
npm install
npm run dev      # starts the game server (ws://localhost:8080) + Vite client
```

Open http://localhost:5173: the main menu, which asks for a name first and leads to Survival
(`/survival`), Waves (`/llmzombie`), Story (`/story`) and the debug pages (`/debug`). The same
browser is always the same player; open Survival in another browser to join as another survivor.

- `npm run server` — game server only
- `npm run client` — client only (expects server on :8080)
- `npm run build` — production client bundle into `dist/`
- `npm test` — core server logic test suite (Node's built-in test runner)

## Production / Docker

In production the Node server serves the built client (`dist/`) **and** handles the
WebSocket on a single port (`PORT`, default 8080), so one container sits behind a
reverse proxy. The client is built with `VITE_BASE_PATH` so assets and the `/ws`
endpoint resolve under the deployment path prefix.

```bash
docker compose up -d --build
```

Deployed instance: **https://kreppen.skripnik.de/zombiesim** (Traefik on the external
`proxy` network, Let's Encrypt TLS, stripprefix `/zombiesim`). World state persists in
the `zombiesim-data` volume at `/app/data/world.json`.

Redeploy after changes:

```bash
rsync -az --delete --exclude node_modules --exclude dist --exclude data --exclude .git \
  ./ root@192.168.2.22:/opt/zombiesim/
ssh root@192.168.2.22 'cd /opt/zombiesim && docker compose up -d --build'
```

## Controls

| Key | Action |
|-----|--------|
| WASD | Move (Shift = sprint) |
| Mouse | Look |
| LMB | Attack with equipped weapon |
| E | Interact (search container / recruit survivor / pick up arrow) |
| G | Station a nearby survivor in the building you're standing in |
| I | Inventory (global materials + your private tool belt, drag & drop) |
| B | Build mode (aerial view) + build menu; crafting is done at a workbench (hold E to work, X to cancel) |
| V | Toggle first / third person |
| 1–8 | Equip tool-belt slot |
| R | Rotate ghost while placing (build mode) |

## How it works

- **Authoritative server** (`server/`) owns the world: cities, buildings, zombies,
  the shared global inventory, placed structures, NPC survivors and each player's
  private tool belt. Clients send intents; the server simulates at 15 Hz and broadcasts.
- **Shared modules** (`shared/`) hold all balance/recipe/worldgen data, imported by
  both client and server so they always agree. Tune the game by editing
  `shared/constants.js` and `shared/recipes.js`.
- **Persistence**: the world is kept in memory and snapshotted to `data/world.json`
  every 10s and on shutdown; it reloads on boot.
- **Multiplayer identity**: a new browser takes over an unclaimed survivor, or spawns
  a fresh one in a safe building. On death you re-bind to another survivor.

## Swapping assets

Procedural geometry lives in `client/render/assets.js` and procedural audio in
`client/audio/sfx.js` — both are single modules designed so real GLTF models and
audio files can replace the placeholders behind the same function signatures.

## Status

All systems are implemented at a playable-but-rough level (per the agreed "full
breadth" scope): worldgen, scavenging, shared inventory + private tool belt,
melee/ranged combat with retrievable arrows, zombie AI + building safe/unsafe states
+ migration, build mode with safe-area validation, crafting bench, walls/gates/towers/
gardens, recruitable & stationable survivors, and persistence. Balance values in
`shared/constants.js` are first-pass and meant for iteration.
