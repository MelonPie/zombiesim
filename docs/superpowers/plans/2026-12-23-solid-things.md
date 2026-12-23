# Everything in the world is solid: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Containers, the usable things of story mode and beds are solid for everybody in every mode, in one system with the cars.

**Architecture:** `shared/solids.js` describes a box (any size, place, angle) and holds all sizes. `server/solids.js` keeps the boxes of a world in buckets; `World` and the path searches ask it where they ask for cars today. `shared/settle.js` moves the few containers that would shut something off, inside the generators.

**Tech Stack:** plain JS, `node:test`, no new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-solid-things-design.md`. Read it first, "Checked against the code" included.

## Global Constraints

- Everybody is stopped: players, zombies, survivors, animals. Nobody gnaws at a box, explosions do nothing to it.
- Bullets stop at a box up to its height, sight does not (`losBlocked` stays as it is).
- Walking never climbs a box, also not one lower than `PLAYER.STEP`. A jump lands on it. The hold `STEP` higher in the air is for cars and boxes up to 1.2 m.
- `test/cars.test.js` stays green and its assertions are not touched.
- `settle` draws no random numbers, changes no id, and moves only what breaks a rule. `MAP_VERSION` and `TOWN_V` stay.
- No allocation in `isSolid`. At most 5% more time per tick.
- Paths keep 0.35 m from a box, from cars 0.3 / 0.45 m as today.
- Work on `main`; first line of each commit ends with `(#24)`, never "fixes/closes". Every task leaves a game that can be deployed: containers become solid in Task 4, not before.
- #16 to #23 change story objects. Read `objects()` and `client/story/props.js` as they are then.
- Line numbers move; names below are functions.

## Review Focus

1. Sprinting diagonally at a thin box (toolbox, 0.32 m deep) or its corner: never through it, never in it. → Task 4
2. Loading a save in which somebody stands where a fridge is: they get out within 2 s. → Task 4
3. A player hugging a fridge, or standing on a crate, chased by many: the dead arrive and bite, the searches do not flood. → Tasks 3 and 4
4. Jumping onto a cupboard under a low ceiling: the head does not go through it, nobody gets stuck. → Task 4
5. Building a wall or bench into a container: refused, and the ghost is red. → Task 7

---

### Task 1: One system of boxes, with the cars in it

**Files:** Create `shared/solids.js`, `server/solids.js`, `test/solids.test.js`. Modify `server/World.js`, `client/render/world.js` (`containerYaw` moves to shared).

**Produces:**
- Box: `{ id, kind: 'car'|'container'|'story'|'bed', type, x, y, z, rot, hw, hd, h, ground, top? }`. `rot` as for cars: local +z looks to `(sin rot, cos rot)`; `hw` across, `hd` along. `ground`: stands on the ground floor. `top(x, z)`: world height of the skin, only cars.
- `shared/solids.js`: `solidHit(box, x, z, pad = 0)`, `boxTop(box, x, z)`, `SIZES` (type → `[w, d, h]`, the table of the spec), `STORY_SIZES`, `BED_SIZE = [0.95, 1.95, 0.45]`, `NOT_SOLID` (key → reason), `containerYaw(b, c)`, `containerBox(b, c, at)` with `at = { x, y, z }`.
- `server/solids.js`: `class Solids { add(box); remove(id); move(id, { x, y, z, rot }); get(id); at(x, z, pad = 0, y = undefined); tooNear(x, z, y, carPad); version }`. `at` returns the box or null; `tooNear` is `at` with `carPad` for cars and 0.35 for the rest.
- On `World`: `solids`, `solidAt(x, z, pad, y)`. `carAt` and `carTopAt` remain as thin wrappers for cars only.

Same floor: with `y`, a box counts while `y - box.y` is above -2 and below `max(h, 2) - 0.1`; without `y`, only if `box.ground`.

- [ ] **Step 1: Numbers from before.** In a worktree of the commit you start from, write down for the comparison of Task 8: `node scripts/longsim.mjs 12 --seed N` for seeds 1 to 6 (days survived, `trouble` lines), `node scripts/battle.mjs 24 --squad 4 --zombies 18`, ms per tick of a full Survival world with somebody walking through the town and of a settlement, and how many beds `Plans.place('bed')` puts into the house before it goes to the yard. Independent runs side by side, the tick times alone. Save them as `docs/superpowers/plans/2026-12-23-solid-things-baseline.md`.
- [ ] **Step 2: Failing tests** in `test/solids.test.js`:

```js
test('a box at 30 degrees', () => {
  const b = { x: 10, z: 5, y: 0, rot: Math.PI / 6, hw: 0.5, hd: 0.3, h: 0.5, ground: true };
  const at = (along, across) => [10 + Math.sin(b.rot) * along + Math.cos(b.rot) * across, 5 + Math.cos(b.rot) * along - Math.sin(b.rot) * across];
  assert.ok(solidHit(b, ...at(0.29, 0.49)) && !solidHit(b, ...at(0.31, 0)) && !solidHit(b, ...at(0, 0.51)) && solidHit(b, ...at(0.5, 0), 0.25));
});
test('move blocks the new place and frees the old one', () => {
  const s = new Solids(), v = s.version;
  s.add({ id: 'a', kind: 'container', x: 3.9, y: 0, z: 0, rot: 0, hw: 0.5, hd: 0.3, h: 1, ground: true });
  assert.equal(s.at(4.2, 0)?.id, 'a'); // over the edge of a bucket
  s.move('a', { x: 40, z: 40, rot: 1 });
  assert.ok(!s.at(4.2, 0) && s.at(40, 40) && s.version > v);
});
test('a fridge upstairs is not in the way downstairs', () => {
  const s = new Solids();
  s.add({ id: 'f', kind: 'container', x: 0, y: 3, z: 0, rot: 0, hw: 0.5, hd: 0.3, h: 1.6, ground: false });
  assert.ok(!s.at(0, 0) && !s.at(0, 0, 0, 0) && s.at(0, 0, 0, 3));
});
```

- [ ] **Step 3:** `node --test test/solids.test.js` fails: module missing.
- [ ] **Step 4: Implement** both files. Buckets of 4 m with whole-number keys; a box goes into every bucket its bounding square plus 0.6 m touches.
- [ ] **Step 5: Cars move in.** `World` adds one box per car (`hw = CAR.W / 2`, `hd = CAR.L / 2`, `h = CAR.H`, `top` from `carLean` and `carTop`, worked out on first use) and drops `carBuckets` and `carLeans`. `isSolid`, `solidPointAt`, `_offCar` → `_offSolid`, `_carStops` → `_solidStops`, the landing: all ask `solids`.
- [ ] **Step 6:** `node --test test/solids.test.js test/cars.test.js test/path.test.js test/horde.test.js` passes. Commit.

### Task 2: `settle`

**Files:** Create `shared/settle.js`. Modify the ends of `generateWorld` (`shared/survival.js`), `generateVillageWorld`, `generateHordeWorld` (`shared/worldgen.js`), and `test/oldTown.js`. Test: `test/solids.test.js`.

**Consumes:** `containerBox`, `solidHit`. **Produces:** `settle(layout, vctx) -> { moved: [id], failed: [id] }`, writing `lx`, `lz`, `rot` of moved containers.

It looks at every building with one level and without `plan`, but the home of /longsim (hand-made). Per building: flood 0.5 m cells from both sides of its doors, a cell being open when centre and the four points 0.35 m from it are free of voxels, props (their squares) and boxes; once without containers, once with. Broken is: a container without a reached cell within 1.7 m that no wall separates from it (looked at 0.5 m above the floor); more than 2 cells cut off that were reached before and are not under or beside a box; a `b.spots` place inside or within 0.35 m of a box; a box within 0.35 m of a doorway.
Repair, container by container in order of id: along its own wall in steps of 0.5 m, nearest first, up to 3 m; then any place against a wall within 5 m in a straight line that no wall crosses, facing away from that wall. The first place that breaks nothing and touches no wall, prop or box is taken. None: it stays, and is in `failed`.

- [ ] **Step 1: Failing tests:** for seeds 1 to 12 of all three generators, `failed` is empty and a second `settle` on the result returns `moved: []`; the ids before and after are equal; at least 95% of the containers have not moved; a house built by the test with a fridge in its inner doorway gets it moved within the same room.
- [ ] **Step 2:** Run, they fail. **Step 3:** Implement, call it as the last thing of each generator.
- [ ] **Step 4:** Run these with `test/town.test.js test/survival.test.js test/horde.test.js`: all pass. Then seeds 13 to 60 once, in parallel processes: `failed` empty there too. Commit.

### Task 3: Everybody finds a way to a place beside something solid

**Files:** Modify `server/path.js`, `server/humanNav.js`, `server/solids.js`, `server/survivorAI.js`, `server/Zombie.js`, `server/longsim/jobs.js`, `plans.js`, `trips.js`. Test: `test/solids.test.js`.

**Produces** (in `server/solids.js`):
- `besideOf(world, box, from, y) -> { x, z } | null`: the centre of the cell nearest to `from` that takes a body, at most 0.9 m from the edge of the box, with no wall between (`losBlocked` 0.5 m above the floor).
- `goalCell(world, tx, tz, y) -> { x, z }`: the goal itself, or, if a box keeps bodies out of its cell, the nearest cell within 1.5 m that takes one, no wall between.
- `shotStopped(world, from, to) -> boolean`: a box in the line at the height of the shot.

- [ ] **Step 1: Failing tests** with boxes added by the test (`world.solids.add`) in a house of `generateSurvivorWorld`: a zombie gets round a fridge to a player behind it and hurts them within 15 s; with a player pressed against a fridge and one standing on a crate, `findPath` returns `done` and `pathStats.expansions` grows by less than 400; `walkTo` leads round a box at 30 degrees; a survivor with a box between them and a zombie, lower than their gun and higher than it, shoots and does not shoot.
- [ ] **Step 2:** Run, they fail. **Step 3:** Implement:
  - `cellEval` and the cell of `findHumanPath`: `solids.tooNear` in place of `carAt`; `laneClear` too, in both of its branches, with the height.
  - `findPath`, `findHumanPath`: the goal goes through `goalCell`.
  - `Zombie.js`: what counts for somebody on a car (`preyInReach`, the reach of a bite) counts for every box.
  - The step aside in `chaseMove` (`z.wedge`), `Plans._taken` and `trips.js`: `solidAt` in place of `carAt`. `Plans.free` tests the real box of a container.
  - `survivorAI.js`: steps aside when `friendInLine`, `shotBlocked` or `shotStopped`; loot orders go to `besideOf`. `jobs.js`: the steps of `loot` go there as well, `stop: 0.4`; cars keep their `wx/wz`.
- [ ] **Step 4:** Run with `test/survivor.test.js test/longsim*.test.js test/floors.test.js test/path.test.js test/battle.test.js`. Commit.

### Task 4: Containers become solid

**Files:** Modify `server/World.js`; data of `generateHordeWorld` (fortress), `generateStoryWorld`, `HOME.containers`, where the tests ask for it. Test: `test/solids.test.js`.

- [ ] **Step 1: Failing tests**
  - Each type of `SIZES`, at 0 and 30 degrees, from eight directions, walking, sprinting and crouching: the centre never comes inside. Diagonal sprints past all four corners of a toolbox in steps of 0.05 m: the same.
  - Jumping at each: on top (`grounded`, height of its top within 0.02) or outside. crate, toolbox, desk, sack, cupboard, drawer can be stood on; from the floor nothing of 1.6 m or more.
  - Under a ceiling 2.4 m up, jumping onto a cupboard: the head stays below it, and the player can walk off again.
  - Standing on a crate: a zombie beside it hurts them.
  - Human, zombie and deer placed in the middle of a fridge: outside within 2 s, on the same side of the wall.
  - A bullet at 0.4 m stops at a crate, one at 0.9 m passes; `losBlocked` over it is false. An explosion beside it leaves box and container.
  - Something dropped at a box lies outside it.
  - Every container of Survival, village, horde with its upper floors, story with the bunker, and the home of a `LongSim`: its `besideOf` is reached by `findHumanPath` from the street or stairs, and `startSearch` from there works. Seeds 1 to 12.
  - A survivor told to loot searches every container of a house; a settler with the job `loot` too.
- [ ] **Step 2:** Run, they fail. **Step 3:** Implement: `World` adds `containerBox` for each container. `_solidStops` and the landing obey the constraints above and check headroom with `solidSpan`. `_offSolid` pushes to the nearest of four sides that is free; players walk out by themselves. Drops (`_dropZombieLoot`, `Sim.spill`, `_reclaimStructure`, dropping by hand) go through `goalCell`. Containers of the hand-made houses that fail are moved in the data, as little as possible.
- [ ] **Step 4:** The whole suite, split over parallel processes. Failures in old tests: first ask whether the game is wrong, not the test. Commit.

### Task 5: Things of the story

**Files:** Modify `shared/solids.js` (`STORY_SIZES`), `server/story/StoryRunner.js`, `pilot.js`. Test: `test/solids.test.js`, `test/story.solid.test.js`.

- [ ] **Step 1: Failing tests:** each look `makeProp` knows has a size or is in `NOT_SOLID`, and the size is within 0.1 m of the bounding box of the drawn thing at body height (handles and lights aside); an object that disappears from `objects()` takes its box along; for each object some free cell within `STORY.REACH` is reached from the lift; nobody of the cast stands in a box after `gather` or at the start of any chapter.
- [ ] **Step 2:** Run, they fail. **Step 3:** Implement: `StoryRunner` compares `objects()` with its boxes whenever the list changes (ids `story:<id>`). People and goals at a place inside a box use `goalCell`.
- [ ] **Step 4:** `node --test test/story*.test.js`, and `node scripts/story-play.mjs --ending off|loud|stay`, side by side. All three end. Commit.

### Task 6: Beds

**Files:** Modify `server/structMap.js`, `server/longsim/Sim.js`, `jobs.js`, `plans.js`. Test: `test/longsim.test.js`.

- [ ] **Step 1: Failing tests:** a settler goes to bed from beside it, lies on its middle, is not pushed out for 60 s, and stands on free floor after `wake`; all six beds of `HOME.beds` are placed and slept in; the house takes at least as many beds as the baseline says; no bed overlaps a wall, a chest or another bed; a save with a bed in a doorway restores with it elsewhere, and with no place left, without it and with its full price in the stores.
- [ ] **Step 2:** Run, they fail. **Step 3:** Implement:
  - `StructMap` holds a reference `solids` and adds or removes the box of a `bed` in `set`, `delete`, `clear`. The type keeps `walk: true`, health and price.
  - `place`, `free` and `cutsOff` take `{ hx, hz }` in place of `half`; a bed gives its real size turned by `rot`. Free spots in the rooms try both directions.
  - `sleep` in `jobs.js` goes to `besideOf`; `Sim.sleep` puts them on it, `Sim.wake` back beside it. `_offSolid` leaves alone who is `asleep`.
  - At the end of `_restore`: each bed that overlaps something or `cutsOff` is placed again, or taken down for its full price.
- [ ] **Step 4:** `node --test test/longsim*.test.js`. Commit.

### Task 7: The client

**Files:** Modify `client/render/world.js` (`cellSolid`, `obstacles`), `client/render/ragdoll.js`, `handlePlace` in `server/World.js`. Test: `test/worldView.test.js`, `test/ragdoll.test.js`.

- [ ] **Step 1: Failing tests:** `cellSolid` is true at a fridge, a car, a bed and a story object, and false beside them; the server refuses a wall whose square overlaps a box; a skeleton dropped over a crate at 30 degrees comes to rest on or beside it, no joint more than 0.05 m inside.
- [ ] **Step 2:** Run, they fail. **Step 3:** Implement with the boxes of `shared/solids.js`. Obstacles get an optional `rot`, `hw`, `hd`; those with only `half` work as before.
- [ ] **Step 4:** Run, they pass; `npx vite build` works. Commit.

### Task 8: The rule for later, the comparison, the deploy

**Files:** Modify `test/solids.test.js`, `CLAUDE.md`; remove the outdated comments in `furnish()`.

- [ ] **Step 1: The completeness test:** every key of `LOOT_TABLES` that containers use, every story look, every key of `STRUCTURES` and every `look` in the layouts of seeds 1 to 3 has a size, blocks as a structure, or is in `NOT_SOLID` with a reason. The list holds exactly: torch, ladder, lamp, sapling, stakedtrench, tanglewire, spikes, mark, lure, button. Anything else that turns up is made solid, not added to the list; if that is impossible, ask on the issue.
- [ ] **Step 2: Compare** with the numbers of Task 1, same seeds, same machine: settlements do not last shorter on average and have no more trouble about places out of reach, obedience does not drop by more than 3 points, ticks at most 5% slower. Continue a settlement saved on day 5 by the old code for 3 days: nobody stuck, everybody with a bed sleeps in it. If prod has a run older than a day by then, do it with a copy of that too.
- [ ] **Step 3: Look** in the real client: a house, the supermarket, the fortress, the bunker, a bedroom of /longsim. Walk against the furniture, jump on a crate. Screenshots go into the report.
- [ ] **Step 4:** `CLAUDE.md`, beside Cars, at most eight lines: where sizes live, that new things need one or the test fails, `solidAt` / `besideOf` / `goalCell`, that `settle` must not draw random numbers. Correct what the notes on cars say about `carAt`.
- [ ] **Step 5:** Whole suite, commit, `scripts/deploy.sh`, check on prod that Survival kept its world and that its tick time is as before.
