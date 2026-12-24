# A real jump, and climbing with the hands: Implementation Plan (#47)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Space gives a quick, low jump, and in front of something up to 1.7 m high it makes the player climb onto it with their hands.

**Architecture:** The server owns the climb: `server/mantle.js` finds the edge, checks the room and moves the body tick by tick; the state message carries edge and progress. The browser draws heights in the air and climbs in straight lines between updates, and poses hands and character from edge and progress.

**Tech Stack:** plain node server, three.js, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-24-jump-and-climb-design.md`

## Global Constraints

- Players only (`h.controller`), in every mode that has them. `h.climb` is the ladder of the AI; the new state is `h.mantle`.
- `PLAYER.JUMP_SPEED` 3.5, gravity stays `PROJECTILE.GRAVITY`. No gravity of their own for players.
- `MANTLE = { REACH: 0.6, MIN: 0.4, MAX: 1.7, BOX: 1.2, TIME: [0.4, 0.9], LOW: 0.6, UP: 0.6 }` in `shared/constants.js`: m ahead; lowest and highest top; highest container; seconds at `LOW` m and at `MAX` m; share of the time that goes up before it goes over.
- Never inside anything, at any tick. What was closed stays closed.
- No Meshy credits, no sounds, no new packages. `MAP_VERSION` and saves stay as they are; `h.mantle` is not saved.
- Work on `main`, commits carry `(#47)`, never "fixes" or "closes".

## Review Focus

1. Going through a window crouched: the browser does not know it should crouch, and the eyes end up in the lintel. (Task 4)
2. The player disconnects, dies or is put elsewhere in the middle of a climb: no body keeps `h.mantle`, nobody is pulled back. (Task 2)
3. Space held down or hammered: one climb, then at most an ordinary jump, no restart half way. (Task 2)
4. Updates come late or in pairs: the height in the air waits at the last one and never overshoots. (Task 3)
5. Sprint-jumping up stairs or a slope: one still gets up them. (Task 1)

---

### Task 1: The low jump

**Files:**
- Modify: `shared/constants.js:23`, `server/World.js` (`applyControlledInput`, `_moveHoriz`, `_solidStops`)
- Test: `test/jump.test.js` (new), `test/core.test.js:643`, `test/solids.test.js:192`, `test/cars.test.js:67`

**Interfaces:**
- Produces: `h.leapFrom` (y where the jump began, valid while `h.leapt`).

- [ ] **Step 1: Write the failing tests** in `test/jump.test.js`, with a `field()` world and `player()` as in `test/solids.test.js:161-165`, ticks of 1/15 s:
  - `'a jump is half a metre high and two thirds of a second long'`: peak between 0.45 and 0.55, back on the ground after 9 to 11 ticks, and after two ticks above 0.3.
  - `'a jump does not pull anybody up onto things'`: sprint-jumping at a cupboard (0.95) and at a car from 2 m with waits of 0, 4, 8, 14 ticks: at no tick is `h.y` more than 0.55 above the floor, and nobody is inside the box.
  - `'one gets up stairs and slopes jumping'`: hold jump and sprint up the stairs of the story bunker (`generateStoryWorld`; take a flight from `siloPlan()`) and up a slope of Survival; the top is reached.
- [ ] **Step 2: Run** `node --test test/jump.test.js`. Expected: FAIL (peak 1.21, pulled up).
- [ ] **Step 3: Implement.** `JUMP_SPEED: 3.5`, its comment `// m/s: half a metre high, as people jump; higher things are climbed (server/mantle.js)`. On takeoff set `h.leapFrom = h.y`. While `h.leapt`, the feet find a hold only up to `Math.max(h.y + 0.05, Math.min(h.y + PLAYER.STEP, h.leapFrom + PLAYER.STEP))`: use it for the `maxY` of `supportHeight` and for `feet` in `_moveHoriz` (standing). For boxes a leaping body has a hold of 0.05 (both uses of `_hold`); who is not leaping keeps today's rule. Falling off an edge without a jump stays as it is.
- [ ] **Step 4: Adapt the old tests:** in `core.test.js` the peak is above 0.4. In `solids` and `cars` the two "a jump ends on top or beside it" tests keep "never inside" and "stands on it if above it"; how many get up moves to Task 2 (delete these counts here).
- [ ] **Step 5: Run** `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `A jump is half a metre high and pulls nobody up (#47)`

### Task 2: The climb on the server

**Files:**
- Create: `server/mantle.js`
- Modify: `shared/constants.js` (`MANTLE`), `server/World.js` (`handleInput`, `applyControlledInput`, `tick`, `separateEntities`, `netState`, the handlers below)
- Test: `test/mantle.test.js`

**Interfaces:**
- Produces:
  - `findEdge(world, h) -> { edge: {x,y,z}, to: {x,y,z}, yaw, low, box } | null`: `edge` on the rim, `to` where one stands afterwards, `low` true if it only fits crouched, `box` the id of the solid or null.
  - `startMantle(world, h) -> boolean`: sets `h.mantle = { ...findEdge, from: {x,y,z}, t: 0, time }`, `h.reload = null`, stops searching and holding (`handleSearchStop`, `handleHoldStop`), crouches if `low`.
  - `tickMantle(world, h, dt) -> boolean`: true while it moves the body.
  - `mantleTime(rise) -> seconds`: 0.4 up to 0.6 m, linear to 0.9 at 1.7 m.
  - In the state of a climbing player: `mantle: [edge.x, edge.y, edge.z, yaw, k]`, `k` 0 to 1, two decimals; `yaw` of the state is the one of the climb; `weapon` is `'fists'`. Whoever is off the ground without climbing: `air: 1` (controlled bodies only).

- [ ] **Step 1: Write the failing tests** in `test/mantle.test.js` (helpers as in Task 1, plus `climb(w, h)`: set `h.jump`, tick until `!h.mantle`, asserting at every tick that the body is in no box, voxel or structure):
  - `'Space climbs onto every low container from all sides, never onto a tall one'`: every type of `SIZES`, 8 directions, rot 0 and π/6, standing 0.35 m from its face and looking at it. Tops from 0.4 to 1.2 m: at least 60 of 64 end grounded on `boxTop` ±0.02. Tall ones: `h.mantle` is never set and it jumps. `toolbox` (0.31): a jump.
  - `'cars, beds, raised beds and the low furniture of the story are climbed'`: cars by `approaches` of `test/cars.test.js`, more than 80%.
  - `'a window without glass is climbed crouched, a whole pane, a shut door, bars, a fence and a wall are not'`: the fortress window (sill 1 m, 1.5 m open): ends at sill height with `h.crouch`, and walking on leads inside.
  - `'under a low ceiling nobody climbs into it'`: cupboard in the house, as `test/solids.test.js` has it: refused, or `low`, and never a head above the ceiling.
  - `'it takes 0.4 to 0.9 s'`: `mantleTime(0.4) === 0.4`, `mantleTime(0.6) === 0.4`, `mantleTime(1.7) === 0.9`, `mantleTime(1.15)` is 0.65.
  - `'only facing it, only from the ground, not on a ladder or a seat, not by walking'`.
  - `'hands are busy'`: during a climb `handleAttack` fires nothing and takes no round, `handlePlace`, `handleSearch`, `handleEat`, `handleSit` change nothing; a running reload is gone.
  - `'a bite hurts and does not stop it'`.
  - `'the thing goes in the middle'`: remove the box at every tick of the climb in turn: the body falls, ends grounded and inside nothing.
  - `'death, a player who leaves and a new place end it'`: `h.hp = 0`; `h.controller = null`; `h.x += 20`: after one tick `h.mantle` is null and the place is the new one.
  - `'hammering Space does not start it again'`: `h.jump = true` every tick; `h.mantle.t` only grows, one climb.
- [ ] **Step 2: Run** `node --test test/mantle.test.js`. Expected: FAIL (no module).
- [ ] **Step 3: Implement `findEdge`.** Go along `h.yaw` from the body in steps of 0.05 m up to `REACH`. At each point the top is that of the box there (`solids.within(x, z, h.y + 0.05, h.y + MAX)`, `boxTop`; `kind === 'car'` or `h <= BOX`, otherwise null at once), else the raised bed (`bedAt`), else, only where `columnBlocked` says a building is in the way above `STEP`, `supportHeight(x, z, h.y + MAX)`. The first point with a top between `MIN` and `MAX` above the feet is the edge. A box or wall in the way that does not qualify ends the search. `to` is 0.35, else 0.25, else 0.2 m further on, still on the same thing. Room, first with `PLAYER.HEIGHT`, then with `CROUCH_HEIGHT` (`low`): above `from` from the feet to the top plus the body, and every 0.1 m from `from` to `to` plus 0.2 m ahead, from 0.05 above the higher of the two tops: no `solidSpan`, no `glassSolid`, no other box.
- [ ] **Step 4: Implement `startMantle` and `tickMantle`.** The first `UP` share of the time raises `y` from `from.y` to the top at `from`'s x and z, the rest moves x and z to `to` at that height; at the end `y = to.y`, `vy = 0`, `grounded = true`, `leapt = false`. Before each step: if the body is more than 0.3 m from where the last tick left it, or the thing is gone (box id no longer in `world.solids`, or moved; no support at `to`), or the next place has no room, clear `h.mantle`, leave the body, `vy = 0`, and return false so that ordinary falling goes on in the same tick.
- [ ] **Step 5: Hook it in.** `applyControlledInput`: a running climb first; then with `h.jump && h.grounded` and no ladder at the body `startMantle`, before walking. `h.jump` is cleared while climbing. `handleInput`: while `h.mantle`, keep `h.crouch` as it is. `tick`: a human without a controller, and one who dies, has `h.mantle = null`. `separateEntities` skips climbers. These return at once while `h.mantle`: `handleAttack`, `handleReload`, `handlePlace`, `handlePlaceTorch`, `handleSearch`, `handleTake`, `handleHold`, `handleSit`, `handleEat`, `handleConsume`, `handleUse`, `handleUseDoor`, `handleHarvest`, `handlePickupArrow`, `handlePickupItem`, `handleDropItem`. Changing the belt slot stays possible.
- [ ] **Step 6: Run** `npm test`. Expected: PASS, above all `story.solid`, `glass.walk`, `seats`, `beds`, `horde`.
- [ ] **Step 7: Commit** `Space in front of something climbs it (#47)`

### Task 3: The browser shows the push

**Files:**
- Create: `client/render/straight.js`
- Modify: `client/render/entities.js` (`_sync`, `interpolate`), `client/main.js` (`Space`)
- Test: `test/straight.test.js`

**Interfaces:**
- Consumes: `air`, `mantle` of the state (Task 2).
- Produces: `class Straight { to(from, target); step(dt) -> value; get running() }`: from the shown value to the target evenly in `1 / NET.TICK_HZ` s, then it waits there. Values are numbers.

- [ ] **Step 1: Write the failing tests:**
  - `'the push off the ground is seen'`: feed heights `0.19 0.34 0.44 0.50 0.51 0.49 0.41 0.30 0.14 0` every 1/15 s at 60 frames: at least 0.25 after 0.1 s, highest shown value at most 0.51, 0 at the end.
  - `'late and doubled updates'`: a gap of 0.2 s, then two at once: the value waits, then moves on, always between the lowest and highest sent.
- [ ] **Step 2: Run** `node --test test/straight.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `Straight`. In `_sync` an update with `air` or `mantle`, or the first one after such (the landing), starts it for `y`, with `mantle` for `x` and `z` too; `interpolate` uses it instead of the gliding while that holds, and hands back to the gliding once it arrived without a new one in the air. A jump of more than 3 m between two updates is a new place: glide as today.
- [ ] **Step 4: Space at once.** In `client/main.js` a first press (`!e.repeat`) also sets `inputAccum = 0.05`, so that the next frame sends it.
- [ ] **Step 5: Run** `npm test`, expected PASS, and look at a jump in the real client (headless recipe in the project's notes, or `npm run dev`): record the camera height per frame and compare with the numbers of Step 1.
- [ ] **Step 6: Commit** `The height in the air is shown as the server has it (#47)`

### Task 4: Hands and pose

**Files:**
- Create: `client/render/climbHands.js`, `client/render/climb.js`
- Modify: `client/render/character.js` (`_init`, `update`), `client/render/entities.js`, `client/render/viewmodel.js`, `client/main.js`
- Test: `test/climbPose.test.js` (built like `test/sitPose.test.js`)

**Interfaces:**
- Consumes: `mantle: [x, y, z, yaw, k]`; `RestPose` of `client/render/sit.js` (`_reach`, `_swing`, `_back`, `apply(dt, seat)`).
- Produces:
  - `class ClimbHands { constructor(scene); update(mantle | null, dt) }`
  - `class ClimbPose extends RestPose`, applied with `{ edge: Vector3, k, high: 0, look: [0, 0] }`
  - `Character.update(..., seat = null, climb = null)`; `ViewModel.stow(on)`: the weapon sinks out of view in 0.12 s and comes back in 0.2 s.
  - `EntityView.climbOf(entry) -> { edge, yaw, k } | null`, `k` running evenly between updates.

- [ ] **Step 1: Write the failing tests** in `test/climbPose.test.js`, for every rig `test/sitPose.test.js` uses, edges 0.5, 1.0 and 1.7 m above the feet:
  - `'the hands are at the edge while one pulls up'`: for `k` 0.15 to 0.6 with the body where the server has it, both hands within 0.12 m of the edge line wherever an arm can reach that far, one on each side of the middle.
  - `'afterwards the rig is as it was'`: after `climb = null` and 0.5 s all bones have the values of the idle clip.
  - `'a rig without the bones does not throw'`.
- [ ] **Step 2: Run** `node --test test/climbPose.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `ClimbPose`.** `ease` 0.12. Until `k` 0.6: hands to the edge 0.2 m left and right of the middle, elbows out, the legs hang with the knees a little bent; from 0.6: hands press down beside the hips, back bent forward, one knee up onto the edge, then the feet under the body. It is made in `_init` beside `_sit` and restored and applied in the same order as those two.
- [ ] **Step 4: Implement `ClimbHands`.** Two dark work gloves (a palm and four fingers bent over the rim, a thumb) with a piece of sleeve towards the player, made of a few boxes and capsules with one shared material per part, in the scene at the edge, turned by the climb's yaw, 0.2 m left and right of the middle. They come up from below in the first 0.08 s, stay on that spot, and sink away from `k` 0.75. Only in first person, only for one's own body. Made once at the start, hidden, so nothing is compiled when they first appear (`renderer.info.programs.length` stays the same).
- [ ] **Step 5: Hook them in** (`client/main.js`): `viewModel.stow(!!climb)`. While one's own state has `mantle` and `crouch`, set `fps.crouch = true`, so that the eyes stay under the lintel and the next input agrees with the server.
- [ ] **Step 6: Run** `npm test`. Expected: PASS.
- [ ] **Step 7: Look at it in the real client** in Survival and the horde: crate, car, window sill, a second player climbing, third person. The camera never shows the inside of a wall or a thing. Save pictures as `docs/superpowers/specs/2026-12-24-climb-<what>.jpg`.
- [ ] **Step 8: Commit** `Hands on the edge, and a pose for who climbs (#47)`

### Task 5: Notes, deploy, report

- [ ] **Step 1:** A section "Jumping and climbing" in `CLAUDE.md`, beside "Crouch": the jump stays low on purpose, `h.mantle` is not `h.climb`, a new thing that may be climbed needs a box in `solids` of at most 1.2 m, a new action that needs hands returns while `h.mantle`, heights in the air are drawn straight. Correct the sentence under "Everything is solid" that only a jump gets onto a box, and the one about jumping onto cars.
- [ ] **Step 2:** `npm test` and `npm run build`, expected: no failures. Commit, push, `scripts/deploy.sh`.
- [ ] **Step 3:** On prod: jump, climb a car, go through a window.
- [ ] **Step 4:** Put the pictures on the issue, asking Alex above all about the look of the hands.
- [ ] **Step 5:** Mark the report: `reports.mjs solve qaqx5 '…'` in the container as `CLAUDE.md` says, telling players that a jump is quick and low now and that Space in front of something climbs it.
