# Romero menu, free building and spawning a survivor: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** two new entries in the Romero menu of Survival and Waves: a switch that makes building cost nothing, and a button that puts a following survivor in front of the player.

**Architecture:** The switch is `c.freeBuild` on the connection, beside `c.wholeMap` in `server/chat.js`; `server/index.js` hands it to
`handlePlace` as a parameter. The survivor is an action of `runCheat`, with the search for a place in a new file `server/spawnCrew.js`.
The client only shows what `cheatState` says.

**Tech Stack:** node, plain DOM, `node:test`

**Spec:** `docs/superpowers/specs/2026-12-29-romero-build-spawn-design.md`

## Global Constraints

- Neither exists in the story (`room.world.story`): no button, and the server refuses.
- `canAffordCombined` and `payCostCombined` stay as they are: bench and campfire use them.
- Where a thing may stand is checked as before.
- The server asks `c.cheats` on every use.
- Commits carry `(#88)`, never "fixes" or "closes".

## Review Focus

- The switch after a death, and in Waves while one has no body: it still works and still shows the truth (Task 1).
- Another player in the same room without the switch still pays (Task 1).
- A new connection: the build menu greys out again, also when it is open (Task 1).
- The nose to a wall, a closed door or a window: nobody appears on the other side (Task 2).
- Pressing the button several times quickly: nobody stands inside anybody else (Task 2).

---

### Task 1: Free building

**Files:**
- Modify: `server/chat.js` (`cheatState`, `handleCheat`), `server/index.js` (the line for `action === 'map'`, `case C2S.PLACE`), `server/World.js` (`handlePlace`), `server/glass.js` (`placeGlass`)
- Modify: `client/ui/chat.js`, `client/ui/buildMenu.js`, `client/main.js` (options of `new Chat`), comments in `shared/protocol.js` (`CHEAT`, `CHAT`)
- Test: `test/chat.test.js`, `test/cheatMenu.test.js`

**Interfaces, produced:**
- `cheatState(room, c)` has `free: boolean`, and no key `free` in the story. Task 2 shows its button by the same key.
- `buildsFree(room, c) -> boolean` in `server/chat.js`: `c.cheats`, `c.freeBuild` and no story.
- `handlePlace(h, msg, { free = false } = {})`, `placeGlass(world, h, msg, cost, free = false)`
- `new Chat(net, { ..., onFreeBuild })`, called with a boolean wherever `onWholeMap` is; `BuildMenu.setFree(on)` renders anew if open.

- [ ] **Step 1: Failing server tests** in `test/chat.test.js`, with its `room()`:

```js
test('free building takes nothing, for the one who switched it on', () => {
  const r = room(), w = r.world, a = r.clients.get('a'), b = r.clients.get('b');
  assert.equal(r.cheat('a', 'free').length, 0, 'locked'); assert.ok(!buildsFree(r, a));
  r.say('a', 'romero');
  assert.equal(r.cheat('a', 'free')[0].cheats.free, true);
  assert.ok(buildsFree(r, a)); assert.ok(!buildsFree(r, b));
  const h = r.body('a'); h.inventory = { wood: 3 }; w.globalInventory = {};
  const n = w.structures.size, place = (c, dx, recipeId = 'wall') => w.handlePlace(r.body(c), { recipeId, x: 600 + dx, z: 604, rot: 0 }, { free: buildsFree(r, r.clients.get(c)) });
  place('b', 6); assert.equal(w.structures.size, n, 'the other one pays'); assert.ok(w.events.some((e) => e.kind === 'cantAfford'));
  place('a', 0); assert.equal(w.structures.size, n + 1); assert.deepEqual(h.inventory, { wood: 3 });
  place('a', 0); assert.equal(w.structures.size, n + 1, 'not twice in one place');
  a.humanId = null; assert.equal(cheatState(r, a).free, true, 'also without a body');
  assert.equal(r.cheat('a', 'free')[0].cheats.free, false);
});

test('the story has no free building', () => {
  const r = room(); r.say('a', 'romero'); r.world.story = {};
  assert.equal(r.cheat('a', 'free').length, 0);
  assert.ok(!('free' in cheatState(r, r.clients.get('a')))); assert.ok(!buildsFree(r, r.clients.get('a')));
});
```

  `r.cheat` looks the body up, so in the last lines of the first test let it cope with a missing one. Add a test that a pane placed with
  `free` stands and takes no `glass`, in the way `test/glass.break.test.js` places its panes.

- [ ] **Step 2: Failing client test** in `test/cheatMenu.test.js`, modelled on "the switch for the whole map": the button `free` reads
  `Free building: off` / `Free building: ON`, has the class `on` when on, is `hidden` without the key `free`, sends `['free']`, and
  `onFreeBuild` gets `false`, `true`, then `false` after `{ full: true, cheats: null }`.
- [ ] **Step 3: Run** `node --test test/chat.test.js test/cheatMenu.test.js`. Expected: the new tests fail.
- [ ] **Step 4: Server.** `handleCheat` treats `free` beside `map`, before `runCheat`. Notices: `Building costs nothing.` /
  `Building costs material again.` In `index.js` the early line for `map` takes `free` as well (it needs no body), and `C2S.PLACE` passes
  `{ free: buildsFree(room, c) }`. In `handlePlace` and `placeGlass` only the two calls for asking and paying are skipped.
- [ ] **Step 5: Client.** Entry `['free', '']` after `map`. In `buildMenu.render`: `afford = this.free || canAfford(...)`; prices stay.
  `buildMenu` is `null` in the story.
- [ ] **Step 6: Run** the same command. Expected: PASS.
- [ ] **Step 7: Commit** `Romero menu: building without material (#88)`

### Task 2: Spawn a survivor

**Files:**
- Create: `server/spawnCrew.js`
- Modify: `server/cheats.js` (`case 'survivor'`), `server/survivorAI.js` (export `identity`), `client/ui/chat.js`, comment in `shared/protocol.js`
- Test: `test/spawnCrew.test.js`, `test/cheatMenu.test.js`

**Interfaces:**
- Consumes: the key `free` of `cheatState` (Task 1); `makeHuman` (`Survivor.js`), `roomAt(world, x, y, z)` (`fly.js`),
  `world.supportHeight`, `world.waterAt`, `world.losBlocked`, `intactOn` (`shared/glass.js`).
- Produces: `placeAhead(world, h) -> { x, y, z } | null`, `spawnCrew(world, h) -> human | null`.

- [ ] **Step 1: Failing tests** in `test/spawnCrew.test.js` (world as in `room()` of `test/chat.test.js`, the player `h` with a `username`):
  - *in front, crew at once*: `s.faction`, `!s.wandering`, `!s.controller`, `s.hp === s.maxHp`, `s.maxHp === PLAYER.MAX_HEALTH`, belt all
    `null`, `s.by === h.username`, `s.order.type === 'follow'`, `s.order.leader === h.username`; 1 to 4 m away, and in front:
    `(s.x - h.x) * Math.sin(h.yaw) + (s.z - h.z) * Math.cos(h.yaw) > 0`.
  - *follows*: move the player 12 m away over open ground, tick 10 s, the survivor is within 5 m.
  - *five presses*: five people, each pair at least 0.7 m apart, none closer than that to the player.
  - *not through a wall, a closed door or a whole pane*: the player inside a house, 0.6 m from each and facing it. Whoever appears has
    `!world.losBlocked(...)` between both at 1.2 m over the feet and is on the player's side.
  - *upstairs*: in a building with two floors `|s.y - h.y| < 1`.
  - *no place*: standing in the middle of a lake, or flying 20 m up: `null`, `world.humans.size` unchanged, and
    `runCheat(room, h, 'survivor')` returns `No room for a survivor here.`
  - *dead, a spectator, or in the story*: `runCheat` returns `null` and nobody appears.
- [ ] **Step 2: Run** `node --test test/spawnCrew.test.js`. Expected: FAIL, the module is missing.
- [ ] **Step 3: `placeAhead`.** Distances 1.5, 2, 2.5, 3, 3.5 m, at each the angles 0, ±20, ±40, ±60, ±80 degrees off `h.yaw`; the first
  place that passes all of: floor `y = world.supportHeight(x, z, h.y + PLAYER.STEP)` within 1 m of `h.y`; `roomAt`; no `waterAt` and no
  voxel water (`waterTop`, `shared/lakes.js`) over the floor; no living human, zombie or animal within 0.7 m; no `losBlocked` and no
  `intactOn` pane on the line between both at 1.2 m over the feet.
- [ ] **Step 4: `spawnCrew`.** `makeHuman` with `faction: true`, then `y`, `by` (only with a `username`), the order
  `{ type: 'follow', x, y, z, leader: identity(h) }`, and `world.dirty = true`. `runCheat` answers `<name> follows you.`
- [ ] **Step 5: Button** `['survivor', 'Spawn a survivor']` after `free`, hidden while `cheats.free === undefined`. Test for both in
  `test/cheatMenu.test.js`; a click sends `['survivor']`.
- [ ] **Step 6: Run** `npm test`. Expected: PASS.
- [ ] **Step 7: Commit** `Romero menu: spawn a survivor (#88)`

### Task 3: Look at it, write it down, deploy

- [ ] **Step 1: In the real client** (Survival, then `/llmzombie`): write `romero`, switch free building on with an empty inventory, place a
  wall, a tower, a lamp under a ceiling and a pane; the menu greys out nothing and the inventory does not change; the bench still asks for
  material. Die: the switch is still on. Reload: off. Spawn three survivors, put one on the tower. In `/story` neither button is there.
- [ ] **Step 2: `CLAUDE.md`**, after "Flying": free building is `c.freeBuild` on the connection and a parameter of `handlePlace`, never part
  of `canAffordCombined`; something new that is built goes through that parameter, and whatever gives material back for a built thing has
  to think of it. `server/spawnCrew.js` makes the survivor.
- [ ] **Step 3: Commit, `scripts/deploy.sh`**, then mark report `8wl4d` solved with `scripts/reports.mjs solve` in the container, saying how.
