# Loading Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nobody sees a half-built world: a screen with pictures and hints stays until everything is built and one clicks to enter.

**Architecture:** The page says `arriving=1` when it connects; the server marks connection and body as arriving until the message
`enter`. In the browser `arrival.js` (no DOM) knows how far things are, `loading.js` shows it, and the frame loop of `main.js`
takes a short way of its own while the screen is up: build in big slices, draw a few frames all round, wait.

**Tech Stack:** plain node (`node --test`), `ws`, three.js client, vite.

**Spec:** `docs/superpowers/specs/2026-12-28-loading-screen-design.md`

## Global Constraints

- Survival, Waves (`horde`) and Story only. Without `arriving=1` everything is as before: old tabs, `scripts/story-play.mjs`, tests.
- Hints word for word from the spec, without the ★.
- Another picture and hint every 8 s; 60 s without progress and it goes on; after 10 s without a server the line says so.
- Pictures: `client/public/loading/{survival,horde,story}-{1..4}.webp`, 1920x1080, at most 200 KB each, no HUD, no ending.
- The main menu must not import any of this.
- Commits carry `(#79)`, never "fixes" or "closes".

## Review Focus

- The connection drops while the screen is up: the new one is arriving as well, and the click still enters (Task 3).
- The click comes while the connection is down: the next one must not be arriving, or one stands there frozen (Task 3).
- The last fighter in Waves falls while somebody is arriving: game over, no endless wave without anybody (Task 1).
- A model that never arrives, or a story without trees: "Click to enter" comes all the same (Task 2, Task 3).
- Somebody turns the clock while one waits: the light is right after entering (Task 3).

---

### Task 1: Arriving on the server

**Files:**
- Create: `server/arriving.js`
- Modify: `shared/protocol.js`, `server/index.js` (connection, messages, `tickRoom`, `resetHordeRoom`), `server/startOver.js:70-76`,
  `server/World.js` (`prey`, `separateEntities`, `applyControlledInput`, `netState`), `server/combat.js` (`applyDamage`),
  `server/hunger.js` (`plays`), `server/breath.js`, `server/night.js`, `server/safety.js` (`moveSleepers`), `server/waves.js`,
  `server/HordeBrain.js:363`, `server/hordePlans.js:164`, `server/survivorAI.js:492` (greeting), `server/Player.js` (`leaveBody`)
- Test: `test/arriving.test.js`, `test/arriving.server.test.js`

**Interfaces:**
- Produces: `C2S.ENTER = 'enter'` (`{}`); query parameter `arriving=1`; `arriving: 1` on a player in `netState`, missing otherwise.
- `server/arriving.js`:
  - `arrive(world, c, body)`: copies `c.arriving` to `body.arriving`; if set, also `body.input = { x: 0, z: 0 }` and, where `body.y`
    is undefined, `groundSupportY(world.vctx, body.x, body.z)`. A room that stands still never runs the tick that sets it, and
    on the hill the body would be sent at height 0.
  - `enter(room, c, body)`: clears both, then `room.waves?.onJoin()`.
  - `waits(room)`: true if `room.waves` or `room.story`, there are clients, and all of them are `arriving`.

- [ ] **Step 1: Write `test/arriving.test.js`.** Worlds as in `test/night.test.js` and `makeTestRoom` of `test/path.test.js`. Each test
  also runs its case with `arriving` false, or it proves nothing.
  - `the dead do not know of them`: `!w.prey().includes(h)`; a zombie 2 m away, 10 s of ticks: `h.hp === 100` and `h` has not moved by more than 0.01.
  - `nothing hurts them`: `applyDamage(h, 500) === false`, `h.hp === 100`.
  - `hunger and air stand still`: 60 s with the eyes under water (pit from `test/breath.test.js`): `h.hunger` the same, `h.air` undefined or the same.
  - `nobody pushes them`: a second body on the same spot; after 1 s only the other one has moved.
  - `the night does not wait for them`: one player in bed, one arriving: the morning comes after `NIGHT.SLEEP` s.
  - `a wave does not count them`: with one fighter and one arriving `toSpawn` of wave 1 is `countForWave(1, 1)`.
  - `the last fighter falls while somebody arrives`: `wc.state === 'gameover'` after one tick.
  - `waits`: Survival false; horde with one arriving true, with one more who plays false, with no clients false.
  - `enter gives the time to prepare`: `wc.timer = 1` in the intermission, after `enter` it is `HORDE.JOIN_PREP`.
  - `whoever leaves while arriving leaves an ordinary body`: after `leaveBody` `h.arriving` is falsy and the body is in `prey()`.
- [ ] **Step 2: Write `test/arriving.server.test.js`**, `start` and `player` as in `test/startOver.server.test.js` (its environment keeps it off `data/`):
  - Survival with `arriving=1`: own player in the state has `arriving: 1`; `input` with `move: { x: 1, z: 0 }` for 1 s moves them by
    less than 0.01; after `enter` the mark is gone and the same input moves them by more than 0.5 (try four directions, there are walls).
  - Horde with `arriving=1`: over 3 s `m.wave.t` does not go down (or `wave` is not there yet), and `y` of the player is
    within 0.5 of that after `enter`; after `enter` `m.wave.t` goes down within 3 s.
  - Horde, one playing and one arriving: `m.wave.t` goes down.
  - Without the parameter: no `arriving` in the state, input moves at once.
- [ ] **Step 3: Run** `node --test test/arriving.test.js test/arriving.server.test.js`. Expected: FAIL, `server/arriving.js` is missing.
- [ ] **Step 4: Implement.**
  - In `index.js` `arriving` is only taken for the modes survival, horde and story, kept on the client record, and `arrive` called before
    `sendWelcome`. `room.waves?.onJoin()` on joining stays for those who are not arriving. In the message handler, after the chat: `ENTER` calls
    `enter`, and while `c.arriving` everything else is dropped.
  - `tickRoom`: if `waits(room)`, leave out `w.tick`, `brain`, `waves` and `story` and send as always.
  - `resetHordeRoom` and `startOver` call `arrive` for the new body.
  - `applyControlledInput` still runs for them, with no input and no jump, so that they stand on the ground.
  - `waves.js`: `_anyPlayerAlive` and the number for `countForWave` leave them out. Everywhere else the condition goes beside `h.spectator` or `h.fly`.
- [ ] **Step 5: Run** both files, then `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `Whoever is still loading is safe and holds nobody up (#79)`.

### Task 2: How far things are, and the hints

**Files:**
- Create: `client/ui/arrival.js`, `client/ui/hints.js` (neither touches the DOM)
- Modify: `client/render/voxelworld.js` (`update`, new `progress`), `client/render/world.js` (`update`, new `progress`)
- Test: `test/arrival.test.js`

**Interfaces:**
- `client/ui/hints.js`: `HINTS = { all: [...], survival: [...], horde: [...], story: [...] }`, `hintsFor(mode, rng = Math.random)`: `all` and those of the mode, shuffled.
- `client/ui/arrival.js`: `STALL = 60`, `SILENT = 10`, `class Arrival` with
  - `phase`: `'download' | 'connect' | 'build' | 'ready' | 'in'`, `up` (`phase !== 'in'`), `fill` (0..1, never goes down), `text`
  - `downloaded(done, total)`, `connecting()`, `welcomed()`, `built(done, total)`, `ready()`, `enter()` (false unless ready)
  - `tick(dt)`: adds up the time without progress; `stalled` is true from `STALL` on in the phases download and build. A changed
    `done` or a new phase starts it again. In seconds of frames, so a hidden tab does not count.
- `ChunkedVoxelWorld.update(pos, budget = BUILD_BUDGET_MS)`, `progress()` → `{ done, total }` over `chunks`, done = not dirty.
- `WorldView.update(pos, dt, eye, budget)` hands it on; `WorldView.progress()` adds one piece for the trees: done once
  `treeView.mesh` is there or there is no `treeView`.

- [ ] **Step 1: Write `test/arrival.test.js`** (`import './viewHelpers.js'` first):
  - `texts`: `Loading… 12 / 49`, `Connecting…`, after 10 s of `connect` `The server does not answer. Still trying…`, `Building the world… 63%`
    for `built(63, 100)`, `Click to enter`.
  - `the bar never goes back`: downloads fill 0 to 0.5, building 0.5 to 1; `built(10, 20)` and then `built(12, 40)`: `fill` does not fall.
  - `stalled`: after 60 s without news true, after 59 s false; `downloaded(3, 49)` every 50 s for 10 minutes: never. In `connect` never.
  - `only who is ready enters`: `enter()` is false while building; after `ready()` true, and `up` is false.
  - `hints`: 15 + 7, 15 + 6, 15 + 5; no hint twice; none contains `★`; `hintsFor('horde')` has none of Survival's.
  - `progress`: a `ChunkedVoxelWorld` on `flatCtx()` with a draw distance of 32 m: `update({ x: 0, z: 0 }, Infinity)` once builds everything,
    `done === total` and `total > 0`; with the usual budget `done < total` after one call.
- [ ] **Step 2: Run** `node --test test/arrival.test.js`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** Without a new `budget` the game builds as before.
- [ ] **Step 4: Run** the file, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Loading: how far the world is, and what to read meanwhile (#79)`.

### Task 3: The screen

**Files:**
- Rewrite: `client/ui/loading.js`
- Modify: `client/survival.html`, `client/llmzombie.html`, `client/story.html` (the `#loading` block), `client/ui/styles.css:429-443`
  (`#loading`, and `#login` above it), `client/net.js`, `client/main.js`, `client/render/entities.js`

**Interfaces:**
- Consumes: `Arrival`, `hintsFor`, `WorldView.progress`, `C2S.ENTER`, `arriving` of the state.
- `client/ui/loading.js`: `class LoadingScreen { constructor(arrival, mode, { onEnter }) }`, `frame(dt)` (text, bar, change every 8 s), `hide()`.
- `Net.arriving` (boolean): adds `&arriving=1` to the address at every `connect`. `Net.enter()`: sets it to false, then sends `ENTER`.

- [ ] **Step 1: The screen.** Two layers for the pictures that fade over, dark towards the bottom, hint, bar, line; the line is a
  `<button>`, disabled until ready and then focused, so Enter works too. A click anywhere on the screen counts once ready. The next picture
  is loaded before it is faded in; one that fails is left out. Text only as `textContent`.
- [ ] **Step 2: Keys and clicks.** While it is up, listeners on `window` in the capture phase stop `keydown`, `keyup`, `mousedown` and
  `mouseup` from going further, except from inside `#login` and `#stories`. No `preventDefault`: F5 and the button go on working.
  `#login` goes to `z-index: 105`, between the screen (101) and `#stories` (110).
- [ ] **Step 3: The start** in `main.js`. `net.arriving = true` from the beginning. Downloads begin at once and in the story the choice
  is shown at the same time; when both are done (downloads: or `arrival.stalled`) `arrival.connecting()` and `startLogin(net)`.
  `WELCOME` calls `welcomed()` if the phase is `connect`.
- [ ] **Step 4: The frame loop.** While `arrival.up` `frame` does only this and asks for the next frame:
  - `arrival.tick(dt)`, `screen.frame(dt)`, `entityView.interpolate`.
  - Before the own body is there (`entityView.getLocal()`) nothing is built: the camera stands at the origin and the wrong chunks would come first.
  - Then `fps.updateCamera`, `worldView.update(pos, dt, undefined, 40)`, `arrival.built(...)` from `worldView.progress()`.
  - Everything done, or stalled: four frames with `renderFrame()`, the view turned by a quarter each time, with `updateDayNight` and
    `renderer.shadowMap.needsUpdate = true`; then the view as it was and `arrival.ready()`. If a torch is in the belt
    `preparePointLights()` first, as in the ordinary loop.
  - Once ready it goes on updating the world, without drawing: others may dig meanwhile.
- [ ] **Step 5: Silence.** While it is up: of the events only `dayPhase` is handled; `S2C.STORY` keeps the last message instead of applying it
  (each is a whole view); the toast "You are alive. Survive." waits.
- [ ] **Step 6: The click** (`onEnter`), in this order: `net.enter()`, `freshAir()`, the kept story message, the toast (not in the
  story), hide, and `fps._lock()` unless the story has a panel open. All in the click itself, or the browser refuses the mouse.
- [ ] **Step 7: "joining…"** in `entities.js`: a player with `arriving` in the state, not the own one, carries the bubble `joining…`
  (`_bubble(entry, 'joining…', Infinity)`) until the mark is gone.
- [ ] **Step 8: Try it in headless Chrome** (`puppeteer-core`, `scripts/item-icons.mjs` shows how it is started; server with the
  environment of `test/startOver.server.test.js`), on all three pages, and look at screenshots:
  - at "Click to enter" `worldView.progress()` is complete, and the first picture after the click shows ground everywhere;
  - `KeyI` and `KeyB` before the click open nothing, after it they do;
  - a name prompt without a stored name, and the choice of a story, can be used in front of the screen;
  - the socket closed by hand (`net.ws.close()`) while building, and once more while ready: after the click one can walk;
  - clicked while the socket is closed: after the reconnect one can walk;
  - one `.glb` whose request never ends (request interception): the click comes after about 60 s;
  - `cheat` `day` by a second player while waiting: `__tod` untouched, the light after entering is that of the server;
  - the story: no intro and no voice before the click, both after it;
  - a second browser sees "joining…" and it goes away.
  Write down the time from `WELCOME` to "Click to enter" in all three modes, also with `page.emulateCPUThrottling(6)`.
- [ ] **Step 9: Run** `npm test` and `npx vite build`. Expected: PASS, no warnings that were not there before.
- [ ] **Step 10: Commit** `A loading screen until the world is built, and a click to enter (#79)`.

### Task 4: Pictures, text, prod

**Files:**
- Create: `client/public/loading/{survival,horde,story}-{1..4}.webp`
- Modify: `CLAUDE.md`

- [ ] **Step 1: The pictures** from the running game with headless Chrome, the HUD (`#uiroot`, crosshair, first-person weapon) hidden,
  `window.__tod` for the light. Look at every one: nothing hanging in the air, no empty foreground, the lower third calm enough for text.
  - Survival: a street of the town by day; the village from the ridge; the lake at dusk; a dark room lit by a torch.
  - Waves: the fortress from the slope; the dead on a road at dusk; the view out of a firing window; the wall at night under a floodlight.
  - Story: the yard with its fence; the lift hall; the cavern with the camper; the laboratory with nobody in the cell.
- [ ] **Step 2: Check** `ls -l client/public/loading`: twelve files, none over 200 KB. All of them seen once on the screen, hint readable on each.
- [ ] **Step 3: `CLAUDE.md`**, an entry **Loading screen** (#79): the three phases and `arrival.js`; `h.arriving` and that whoever
  adds something that finds, hurts or counts players asks it; that a room of Waves or Story stands still while all are arriving; that
  nothing may be heard or shown before the click; that a headless test has to click `#loading` before it can do anything.
- [ ] **Step 4: Commit and push**, `scripts/deploy.sh`, then look at all three modes on prod.
- [ ] **Step 5: The report.** Find the container with `docker ps`, `reports.mjs show s1sb9` for comments that came later, then
  `reports.mjs solve s1sb9 '…'`: the ground was still being built when one was let in; now a screen with pictures and hints stays until
  everything in sight is there, one is safe meanwhile and enters with a click.
