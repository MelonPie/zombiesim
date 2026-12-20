# TODO

<!-- ===================== TASK BLOCK: spectate-bots =====================
     Self-contained work item. Implement it, verify it, then DELETE this
     entire block (from the TASK BLOCK marker to the END TASK BLOCK marker)
     in the same commit as the implementation.
     ==================================================================== -->

## Spectate tab: watchable player bots fighting waves

### Context

Today the only way to see player-vs-zombie behaviour is to play it yourself, or to look at
screenshots — which is why automated checking of the game has stalled at "take a picture and
squint". The goal here is **not** deterministic regression testing (that's a separate job for the
existing `node --test` suites). It is to put a *plausible* player into the arena and watch it fight,
so the fight itself — aggro, retreat, doorway jams, reload timing, barricade value — can be tuned by
observation.

Realism will not come from making the bot clever. It comes from making it **limited**: restricted
perception, reaction delay, aim error, committed decisions. A bot with perfect world knowledge and
instant reactions reads as a robot no matter how good its tactics are. That constraint set is the
actual deliverable; the page is how you judge it.

Reinforcement learning is deliberately out of scope — the mechanics are still moving under it (wood
durability, `BLOCK_DAMAGE`, crouch, breach-vs-door cost), and a policy trained on one build is
silently invalid on the next. The per-tick recorder below is the cheap hedge that keeps
behaviour-cloning open for later without committing to any of it now.

Decisions already taken (do not re-litigate): new devbar tab as its own page; dedicated `spectate`
room; bot and page land together; recorder covers both bots and real players.

### What already exists and gets reused

- `World.js:334` — `if (h.controller) this.applyControlledInput(h, dt)`. Setting `h.controller` is
  the entire hook: a bot body then gets real collision, gravity, step-up, ladders. No new movement
  code.
- `server/index.js:687-712` — the message switch is 1:1 with `World` methods (`handleAttack`,
  `handleReload`, `handleUseDoor`, `handleEquip`, `handlePlace`…). The bot calls those directly, so
  it exercises the identical path a real player does, minus JSON.
- `raycastVoxel` (`shared/voxel.js:328`) — line of sight, no new geometry code.
- `closestTarget` (`server/combat.js:76`) — candidate selection before the LOS test.
- `World.playerState(h)` (`World.js:194`) — already the compact per-player snapshot; extend it
  rather than writing a second one.
- `PathDebugController` (`server/pathdebug.js`) — the exact shape to copy: restore-to-pristine,
  run, per-tick `telemetry()`, `handle()` for client commands.
- `pathdebugRoom(scenario)` (`server/index.js:537`) — the lazy never-persisted room pattern.
- `h.spectator` (`World.js:222`, `index.js:655`) — unkillable body, invisible to zombies. The
  spectator connection reuses it verbatim.
- Client: `WorldView`, `EntityView`, `createScene`, `BuildCamera`, `Net`, `devbar.js`.
- `WaveController` (`server/waves.js`) with its `respawn` / `reset` hooks.

### Server

**`server/Bot.js` (new)** — the policy. Three layers, each on its own clock:

- **Perception** (`perceive`) — the constraint that does the work. Candidates via `closestTarget`,
  then filtered by a facing cone and `raycastVoxel` LOS from eye height. The bot may *never* read
  `world.zombies` directly. Memory decays: a threat stays "known" for ~2 s after it leaves sight, so
  the bot can be flanked and can lose track of something.
- **Goals** (~0.2 Hz) — `hold side` / `loot building` / `fall back inside` / `regroup`. Emits
  `{goal, target}`. This is the seam an LLM plugs into later, unchanged.
- **Tactics** (~2 Hz) — `fight` / `retreat` / `reload` / `heal` / `reposition`, chosen from perceived
  threats plus hp/ammo thresholds. Cannot re-decide mid-swing.
- **Reflex** (15 Hz) — writes `h.input/{x,z}`, `h.yaw`, `h.pitch`, `h.sprint`, `h.crouch`, `h.jump`
  and calls the `World` handlers. Aim error is a cone that widens while moving, while hurt, and at
  close range; reaction delay is a 150–300 ms queue between a perception change and the reflex layer
  acting on it.

Exposes `bot.debug()` → `{goal, tactic, threats[], aimError, reactionQueue}` for the overlay.

**`server/SpectateController.js` (new)** — modelled on `PathDebugController`: owns the bot roster,
spawns/despawns them, respawns the dead, resets the arena between waves, and publishes `telemetry()`
each tick (bot positions, goal/tactic per bot, perceived-threat links, wave state).

**Room wiring (`server/index.js`)** — `spectateRoom()` alongside `pathdebugRoom()`: lazy, never
persisted, `generateHordeWorld` layout, its own `WaveController` whose `respawn` hook respawns bots
rather than clients. Add `mode=spectate` to the `rawMode` ternaries (lines 636, 646-649) and a
spectator body branch copying the pathdebug one at line 655. Add it to the idle-room sweep at line
748 and the telemetry broadcast at line 808.

**Time scale** — `room.timeScale`, applied by scaling the **wall clock, never `dt`**. In the
`setInterval` at `index.js:843`, accumulate `room.tickAcc += timeScale` and run `tickRoom(room, dt)`
while `tickAcc >= 1`, with `dt` pinned at `1/15`; broadcast once after the last sub-tick. Scaling
`dt` instead would tunnel bodies through 0.5 m voxels, halve the AI's effective `pathBudget` (it is
per *tick*, not per second) and shift `WATER.TICK_EVERY` — you would be watching a different game
and would not be told. Range 0.25x–4x plus pause.

**`server/recorder.js` (new)** — append-only per-tick `(observation, action)` JSONL to
`data/traces/<session>.jsonl`, for bot bodies and real player bodies alike. Same rotation discipline
as `server/log.js` (which stays as-is — it records discrete actions, this records the stream).
Header line carries world seed + tick 0 so a trace can be replayed. Off by default, enabled per room
via a flag so the main world only records when asked.

**Protocol (`shared/protocol.js`)** — `S2C.SPECTATE` telemetry, `C2S.SPECTATE` control
(`pause` / `speed` / `reset` / `addBot` / `removeBot`).

### Client

New page, mirroring `client/pathdebug/`:

- `client/spectate.html`, `client/spectate/main.js`, `client/spectate/spectate.css`
- `client/ui/devbar.js` — one entry in `TABS`:
  `{ href: 'spectate.html', match: /\/spectate(\.html)?$/, label: '👁 Spectate' }`
- `vite.config.js` — one line in `rollupOptions.input` (an unlisted page is dropped from the build)
- `server/index.js:154` — extensionless `/spectate` → `/spectate.html`, as `/pathdebug` already does

Three cameras, because "does this look like a player" is answered differently by each:
**free top-down** (reuse `BuildCamera`), **chase** on the selected bot, and **through its eyes**
(the most useful for judging whether the perception limits feel right). A bot list on the left
selects; the right panel shows the selected bot's goal, tactic, perceived threats, hp and ammo —
this "what it's thinking" readout is the point of the page, the same way path overlays are the point
of `/pathdebug`. Scene overlays: perception cone, threat links, current goal marker. Transport
controls for pause / 0.25x–4x / reset wave. `worldView.setRoofless(true)` for the top-down camera so
the fortress interior is visible.

### Tests (`test/bot.test.js`, new)

- perception respects LOS and the facing cone (a zombie behind a wall is not seen)
- memory decays after the configured window
- aim error stays inside its bound; reaction delay defers action by the expected ticks
- a bot survives wave 1 headlessly against `WaveController`, and no body ends with NaN position or
  inside solid ground
- `timeScale` sub-ticking produces the same world state as running the ticks plainly (fixed `dt`
  invariant)
- recorder emits well-formed JSONL with a seed header

### Verification

1. `npm test` — new suite plus the existing ones.
2. `npm run dev`, open `/spectate`: bots spawn, a wave starts, they fight. Watch through the eye
   camera to judge reaction delay and aim error; use 0.25x to inspect a single engagement and 4x to
   see a whole wave.
3. Confirm the room is isolated: `/llmzombie` in a second tab has its own wave counter and no bots.
4. Confirm `data/traces/` fills and the JSONL parses.
5. Deploy per CLAUDE.md (rsync + `docker compose up -d --build`) and re-check `/zombiesim/spectate`.

### Explicitly not in this slice

LLM goal layer (the `{goal, target}` seam is left ready), behaviour cloning / RL, and bots in the
main persistent world.

<!-- =================== END TASK BLOCK: spectate-bots =================== -->
