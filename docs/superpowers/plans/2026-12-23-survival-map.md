# Survival and Horde: living maps — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Survival gets a landscape with a ridge, lakes and three different places joined by roads; Horde gets roads, abandoned houses and rooms in the fortress; the main mode is called Survival everywhere.

**Architecture:** `shared/terrain.js` learns a described landscape (`terrain.land`), cached as a height grid. A new `shared/survival.js` draws the plan (land, roads, places) and settles it with the building kit `townBuilding`; helpers it shares with `/longsim` move to `shared/lanes.js`. The new generator is built beside the old one and switched on in one commit together with the reset of the save, so that every commit on `main` can be deployed.

**Tech Stack:** Node ESM, `node:test`, three.js client (vite), no new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-survival-map-design.md`; sketch in `docs/superpowers/specs/2026-12-23-survival-map-map.png`.

## Global Constraints

- The layouts of `/longsim`, story, `/battle`, `/pathdebug` and `/survivors` stay byte for byte the same.
- Deterministic: everything in `shared/` draws from `makeRng`, never `Math.random`; same seed, same world.
- Survival: about 640 x 640 m, `bounds: { x0, z0, x1, z1 }` in the layout. Hamlet 8-12, village 18-24, town 40-50 buildings.
- Ridge 10-14 m high with one gap; two or three more hills of 6-9 m; one lake near each place, 45-100 m long, below `WATER.LEVEL`.
- Slopes along a road at most 1 in 6. No step between neighbouring columns is higher than one voxel.
- Horde keeps hill, plateau, 22 m footprint, outer walls, doors, windows, upper floor, hatches, ladders, spawn ring 72 m, waves, starter kit.
- No Meshy credits, no new model files, no new loot, items, zombies or waves.
- `world.json` is never deleted or overwritten by the reset: it is renamed, and if that fails the server stops.
- Not slower: mean tick at most that of Task 1's baseline; boot at most 3 s longer.
- x grows east, z grows SOUTH. Buildings stand square to the grid, on whole metres.
- Work on `main`, one commit per task, first line ends with `(#15)`, never "fixes/closes #15". Deploy only in Task 11.
- #7 (animals, hunger) changes the same worlds. If it is on `main` by then, its rules hold in the new maps too: nine cans per place, homes of the animals from `areas`, none on the slope in Horde's way.

## Review Focus

1. A player stands in the old world when the server restarts on the new one: they join again, in a safe house of the new world, with their belt. → Task 8
2. Somebody drains a lake, breaks a lamp and builds on a road, then the server restarts: all of it is as they left it. → Task 8
3. A player walks past the edge of the map: ground goes on without a cliff or a hole. → Task 2
4. A dead one follows somebody out of a furnished house, or migrates, and is in the way of nothing: it never pushes against a wall for minutes. → Task 7
5. The dead chase a player from the fortress into an abandoned house: the wave still ends. → Task 10

## File map

| File | Holds |
|---|---|
| `shared/terrain.js` | `terrainHeight`, now also `mod.land` |
| `shared/lanes.js` (new) | lines, gaps, kerbs, lots beside a lane, planting: moved out of `town.js` / `country.js` |
| `shared/survivalLand.js` (new) | the plan of the landscape: ridge, hills, lakes, level places, main roads, tracks |
| `shared/survivalPlaces.js` (new) | lanes and lots of hamlet, village and town |
| `shared/survival.js` (new) | `generateWorld`, `survivalProblems`, `DEAD`: buildings, streets, trees put together |
| `server/furnish.js` (new) | lamps and props of a layout as structures, for `Sim.js` and `World.js` |
| `test/oldTown.js` (new) | the old generator, as a plain test world |

---

### Task 1: The name, and the measure of today

**Files:**
- Modify: `shared/worldgen.js`, `server/index.js`, `server/World.js`, `client/net.js`, `client/index.html`, `client/main.js:690`, `client/ui/map.js:142`, `client/ui/devbar.js`, `client/bugs/main.js:57`
- Create: `docs/superpowers/plans/2026-12-23-survival-map-baseline.md`
- Test: `test/survival.test.js` (new), `test/town.test.js:115-119`

**Interfaces:**
- Produces: `layout.mode === 'survival'`; room id `'survival'`; `modeOf(raw: string|null): string` exported from `server/modes.js` (new), used by `server/index.js`.

- [ ] **Step 1:** In the scratchpad: `new World(1337 + 500)`, then 2000 ticks of `1/15` without players and 2000 with one player's body walking through the largest town. Write script, boot time, mean and 99th percentile into the baseline file.
- [ ] **Step 2:** Failing tests:

```js
test('the main mode is called survival, and pages from before the deploy still get in', () => {
  assert.equal(generateWorld(7).mode, 'survival');
  for (const m of ['survival', 'main', null, 'nonsense']) assert.equal(modeOf(m), 'survival', `${m}`);
  for (const m of ['horde', 'pathdebug', 'survivors', 'battle', 'longsim', 'story']) assert.equal(modeOf(m), m);
});
test('its doors stand open', () => assert.ok([...new World(7).doors.values()].every((d) => d.open)));
```

- [ ] **Step 3:** Run `node --test test/survival.test.js`. Expected: FAIL, `modeOf` not found.
- [ ] **Step 4:** Implement. `_spawnDoors(!layout.mode)` becomes `_spawnDoors(layout.mode === 'survival')`; `grep -rnE "layout\??\.mode|'main'|mainRoom" server client shared` and go through every hit. `mainRoom` becomes `survivalRoom`. Dev bar label `▶ Survival`; bug reports send `page: 'survival'`, the bug page shows an old `game` as `survival`. "normal game" becomes "Survival" only where that mode alone is meant.
- [ ] **Step 5:** Add `["generateVillageWorld",[7],"<hash from the unchanged code>"]` to the hash test, and the new hash of `generateWorld`. The others must not change.
- [ ] **Step 6:** `npm test`, all pass. Commit: `The main mode is called Survival (#15)`.

### Task 2: Ground with a described landscape

**Files:**
- Modify: `shared/terrain.js`, `server/water.js:23-50`
- Test: `test/survival.test.js`

**Interfaces:**
- Produces: `terrain = { sea: false, land }`, with
  `land = { base, amp, bounds, ridge: { p: [[x, z], ...], w, h, gap: [x, z, r] }, hills: [{ x, z, rx, rz, h }], lakes: [{ x, z, rx, rz }], pads: [{ x, z, r, y }], roads: [{ p, w, y: [height per corner] }] }`; metres, all numbers rounded to 2 digits.
- Produces: `initWater(vctx, seed, bounds?)`; without `bounds` the area of today. `World` passes `layout.bounds`.

- [ ] **Step 1:** Failing tests, on a hand-written `land` with one of each:

```js
test('without land the ground is what it was', () => { /* 500 points: terrainHeight(x, z, 7) equals values recorded from the old code */ });
test('a level place is level, a lake is under water, the ridge is a ridge', () => {
  for (const [dx, dz] of ring(20)) assert.equal(terrainHeight(pad.x + dx, pad.z + dz, 7, t), pad.y);
  assert.ok(terrainHeight(lake.x, lake.z, 7, t) < WATER.LEVEL - 2);
  assert.ok(terrainHeight(...ridgeTop, 7, t) > terrainHeight(...foot, 7, t) + 9);
  assert.ok(terrainHeight(...gap, 7, t) < 3);
});
test('one can walk everywhere: no step higher than a voxel, on the map and 100 m past its edge', () => { /* every column of a 700 m square, against its right and lower neighbour: |surfaceVyTerrain difference| <= 1 */ });
test('water lies in the lakes and nowhere on a pad', () => { /* initWater over bounds */ });
```

- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement `landHeight`. Order: `base` + noise * `amp`, ridge and hills added, pads blended in over 30 m, roads blended in over 14 m beside them, lakes last. Lakes: with q the normalised distance from the middle, height `-5 + 3 * q²` up to q = 1, from there to the surroundings until q = 1.4. Pads: `y` is a multiple of 0.5 plus 0.25, so rounding to voxels never flickers. Only `+ - * /`, `Math.sqrt` and smoothstep: `Math.sin` and `Math.exp` may differ between browser and server.
  Cache: a `WeakMap` from `land` to a `Float32Array` grid of 2 m over `bounds` plus 120 m, bilinear; outside the grid the same function directly.
- [ ] **Step 4:** `node --test test/survival.test.js`, PASS. Filling the grid takes under 1 s (assert it in the test).
- [ ] **Step 5:** Commit: `Ground that follows a described landscape (#15)`.

### Task 3: Helpers for lanes, lots and trees in one place

**Files:**
- Create: `shared/lanes.js`
- Modify: `shared/town.js`, `shared/country.js`
- Test: `test/town.test.js` (hashes only)

**Interfaces:**
- Produces, exported from `shared/lanes.js`:
  - as they are: `STEP`, `streetNodes`, `stretches`, `lineDist`, `laneGap`, `gapToLanes`, `inWater`, `apart`, `wander`; `town.js` re-exports what others import from it
  - `lotAt(lanes, lane, [a, b], t, side, W, D) -> lot | null`, lot `{ x, z, w, d, door }`
  - `kerbsOf(lanes) -> [{ l, x, z, d, r }]`
  - `middleLines(lanes) -> lanes of kind 'line'`
  - `doorPath(b, lanes) -> { rect, steps: [[x, z], ...] }`, the paved way from a front door to its lane
  - `planter(rng, free) -> { trees, plant(n, at, gap, more?, tries?) }` and `woodShape(rng, area) -> () => [x, z]`

- [ ] **Step 1:** Move the code without changing the order in which numbers are drawn from `rng`.
- [ ] **Step 2:** `node --test test/town.test.js`. Expected: PASS with the hash of `generateVillageWorld` from Task 1 unchanged.
- [ ] **Step 3:** Commit: `Lanes, lots and planting shared between the maps (#15)`.

### Task 4: The plan of the landscape

**Files:**
- Create: `shared/survivalLand.js`
- Test: `test/survival.test.js`

**Interfaces:**
- Consumes: `wander`, `lineDist`, `inWater` (Task 3), `land` (Task 2).
- Produces: `drawLand(rng) -> { land, bounds, places: { hamlet, village, town }, lakes, roads, tracks, woods, meadows, spots } | null` with a place `{ x, z, r, y, gates: [[x, z], ...] }` (gates: where the main road enters), roads and tracks as corner lists, spots `{ lookout, lodge, lonely }` as `{ x, z, track }`.
- Produces: `landProblems(plan) -> string[]`.

- [ ] **Step 1:** Failing tests over seeds 1 to 12: `landProblems` is empty; hamlet and village on one side of the ridge, the town on the other; the ridge is 10 to 14 m, hills 6 to 9 m; one lake within 130 m of each place's middle, none within 8 m of a pad or road; road slope at most 1/6 and track slope at most 1/2, measured every 4 m with `terrainHeight`; the town is north for some seeds and south for others, and likewise for hamlet left and right; no two seeds have the same ridge line even after mirroring.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement. Draw with the town in the south as in the sketch, then mirror in x and z by the seed. Radii of the level places: hamlet 60, village 75, town 125. Roads: road out of the map - hamlet - fork - village - road out of the map; fork - gap - town - road out of the map. Tracks: hamlet over the ridge to the town, and one to each spot. Heights along the roads: one graph of all corners set every 12 m, heights from the ground without roads, corners at places fixed to `y`, then every edge steeper than allowed pulls its free ends together until none is. A draw with a problem is thrown away; up to 400 tries, then throw an error with the reasons, as `generateTown` does.
- [ ] **Step 4:** Run, PASS. Also 300 more seeds in a scratch script: none may throw; note the worst number of tries in the commit message.
- [ ] **Step 5:** Commit: `The landscape of Survival: a ridge, lakes, roads (#15)`.

### Task 5: Hamlet, village and town

**Files:**
- Create: `shared/survivalPlaces.js`
- Test: `test/survival.test.js`

**Interfaces:**
- Consumes: `drawLand` (Task 4), `lotAt`, `gapToLanes`, `apart` (Task 3).
- Produces: `drawHamlet(rng, place)`, `drawVillage(rng, place)`, `drawTown(rng, place)`, each `-> { lanes, lots, greens: [polygon], ponds: [{ x, z, rx, rz }], parks, fields, safe: index of a lot } | null`. A lot is `{ kind, area, x, z, w, d, W, D, door }`; `kind` one of `house, farm, barn, church, supermarket, school, police, bakery, pharmacy, hardware`; `area` is `hamlet`, `village` or `town`.

- [ ] **Step 1:** Failing tests over seeds 1 to 12, for each place: the number of lots is in its range; lots at least 2 m apart, none on a lane (`gapToLanes >= 2.4`), all inside the level circle; kinds as in the table of the spec, each big one exactly once in the town, 5 to 8 shops in the town, bakery, pharmacy and hardware once each in the village; every gate is on a lane; all lanes of a place are connected. For the town: 6 to 8 streets, at least one of them not parallel to x or z, and the sizes of its blocks differ by at least a third.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement. Hamlet: the main road and one lane, farm, barn and field at its end. Village: a ring of 5 to 8 corners round a green with church and pond, two lanes. Town: two long streets, slightly bent, 55 to 75 m apart, joined by 3 or 4 cross streets, one slanted street out to a gate; one block is the market place with the church, supermarket with car park, school and police at corners of blocks; houses along all streets, shops round the market place first. The safe lot is a `house` within 40 m of the middle of its place.
- [ ] **Step 4:** Run, PASS. Commit: `Hamlet, village and town (#15)`.

### Task 6: The new world, beside the old one

**Files:**
- Create: `shared/survival.js`
- Test: `test/survival.test.js`

**Interfaces:**
- Consumes: Tasks 2 to 5; `townBuilding` and the plans in `townBuildings.js`; `carContainer`, `carFits`.
- Produces: `generateSurvivalWorld(seed) -> { seed, mode: 'survival', bounds, terrain, cities, buildings, trees, paint, lanes, streets, lamps, props, waters, areas, sleepers: true }`.
  Three `cities` (`hamlet`, `village`, `town`) with German names from a list, the safe house first in each; lookout, lodge and lonely house belong to the city nearest to them. Building ids `<city>-b<n>`, `b.area` as in Task 5 or `country`, `b.dead = [lo, hi]` from `DEAD`.
- Produces: `DEAD = { hamlet: [0, 1], village: [0, 3], town: [1, 3], big: [3, 5], country: [0, 2] }`; safe houses `[0, 0]`. `survivalProblems(layout) -> string[]`.
- The village green's pond is the only entry in `layout.waters` (a surface, solid, as in `/longsim`): the green lies higher than the water table. The three lakes are voxel water.

- [ ] **Step 1:** Failing tests over seeds 1 to 12, three seeds per test as in `town.test.js`: `survivalProblems` empty; `JSON.stringify` of two draws equal; every container, every spot and every door can be walked to from the nearest street (`findHumanPath`, `endsAt` as in `town.test.js`); no tree, lamp or prop on a lane, in a house or in water; every city holds at least nine cans on average over ten seeds; lamps all `on: false`; all three places connected along `streets`; `areas` has woods (`kind: 'forest'`), meadows and lakes; the layout as JSON is under 900 kB.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement. Buildings through `townBuilding`, then `cityId`, `street` and `name` set. Order: buildings, paths to the doors, car park, lamps, benches, bins, bus stops, hydrants, cars (parked, in the car park, 6 in the middle of the road), two wrecks across each road at the edge of the map, trees last (1000 to 1400). Lookout: `lonelyPlan`; each of the three outside has one container more than its plan gives and at least one `locker` or `toolbox`.
- [ ] **Step 4:** Run, PASS; drawing one world takes under 1.5 s.
- [ ] **Step 5:** Draw seeds 1 to 4 from above into PNGs with a script in the scratchpad and look at them beside the sketch. Fix what looks wrong before going on.
- [ ] **Step 6:** Commit: `The new world of Survival, not switched on yet (#15)`.

### Task 7: The dead, the lamps and wanderers in it

**Files:**
- Create: `server/furnish.js`
- Modify: `server/World.js:177-192, 385`, `server/Zombie.js:40-59, 393-395, 440-470`, `server/safety.js:42-75`, `server/Survivor.js:163-175`, `server/longsim/Sim.js:110-112, 989-992`
- Test: `test/survival.test.js`

**Interfaces:**
- Produces: `fixture(world, type, x, z, more)` and `furnishTown(world, layout)` in `server/furnish.js`; ids `town:lamp:<i>`, `town:prop:<i>` as today in `Sim.js`, which now uses both.
- Produces: getter `World.sleepers` = `!!this.sim || !!this.layout.sleepers`; it replaces `world.sim` in the sleeping rule of `World.tick`, in `NOTICE`, `LEASH` and in the last lines of `tickZombie`. Armour stays with `world.sim`.

- [ ] **Step 1:** Failing tests on `new World(3, { layout: generateSurvivalWorld(3) })`: dead per house within `b.dead` and on `b.spots`; none in the three safe houses; a dead one with nobody within 40 m does not move in 100 ticks and one with a player in sight at 8 m comes; a migrating one arrives in the furnished house next door or is `idle` again after 90 s, and in none of 20 tries stands pressed against a wall for more than 10 s; twenty wanderers all appear on a street and on dry, free ground; `/longsim`'s fixtures are the same as before (compare the structure list of `new LongSim({ seed: 7 })` with the old code's).
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement. Constructor: `if (layout.mode === 'survival' && layout.lamps) furnishTown(...)`; `applySnapshot` replaces the structures anyway. Migration in a world with sleepers: only dead with a player within 120 m set out, they go by `chaseMove` towards a free spot (`b.spots`) of the other house, give up after 90 s, and `LEASH` does not hold while they migrate. Never into a safe house of a place. Wanderers: a random node of `streetNodes(layout.streets)` within 80 m of the city's middle.
- [ ] **Step 4:** Test of a long walk: a recruited survivor follows a body moved along the main road from hamlet to town at walking speed, then back along the track over the ridge; at both ends it is within 10 m. Dead removed. PASS.
- [ ] **Step 5:** Run the script of Task 1 with the new layout. Mean tick at most the baseline, both cases. If not, find out why before going on. Add the numbers to the baseline file.
- [ ] **Step 6:** Commit: `The dead sleep in their houses in Survival too (#15)`.

### Task 8: Switched on, and the old world put away

**Files:**
- Create: `test/oldTown.js`, `server/reset.js`
- Modify: `shared/worldgen.js`, `shared/survival.js`, `shared/constants.js:336-341`, `server/persistence.js`, `server/index.js:88-103`, `server/World.js` (`snapshot`)
- Test: `test/survival.test.js`, `test/core.test.js` and every test that used `new World(n)` or `generateWorld`

**Interfaces:**
- Produces: `generateWorld(seed)` in `shared/survival.js` (the function of Task 6, renamed), re-exported by `worldgen.js`; `MAP_VERSION = 2` in `shared/survival.js`; `snapshot().map === MAP_VERSION`.
- Produces: `takeSnapshot(path, version, today) -> Promise<object|null>` in `server/reset.js`: the parsed save if `map` fits; otherwise renames the file to `world.<YYYY-MM-DD>.json` (`-2`, `-3` if taken) and gives `null`. Throws when renaming fails or when the file is there but cannot be read as JSON.
- Produces: `oldTown(seed)` in `test/oldTown.js`: the old generator with `mode: 'survival'`.

- [ ] **Step 1:** Failing tests in a temporary folder:

```js
test('a save of the old map is renamed, never lost', async () => {
  await writeFile(p, JSON.stringify({ seed: 5, globalInventory: { wood: 9 } }));
  assert.equal(await takeSnapshot(p, 2, '2026-12-24'), null);
  assert.equal(JSON.parse(await readFile(join(dir, 'world.2026-12-24.json'))).globalInventory.wood, 9);
  assert.ok(!existsSync(p));
});
test('a second one of the same day gets a name of its own', ...);      // world.2026-12-24-2.json, the first unchanged
test('a save of this map is loaded, and nothing is renamed', ...);
test('a broken save stops the server and stays where it is', ...);     // assert.rejects, file unchanged
test('what players did is still there after a restart', ...);          // broken lamp gone, drained water, a wall on a road, a tree felled, a container emptied
test('whoever was in the old world wakes up in a safe house with their belt', ...); // claimBody + inheritGear with an account from before
```

- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement and switch over. `loadSnapshot` uses `takeSnapshot`; an error ends the process with a clear line before anything is saved. New players start in the hamlet: `claimBody` for an account without a belt uses `safeSpawnBuildings[0]`, everybody else any of the three. `WORLD.CITY_SIZES` and `CITY_GAP` go; `initWater` keeps today's numbers as its default area.
- [ ] **Step 4:** Tests that only need some plain world get `{ layout: oldTown(n) }`; those about Survival itself (determinism, map sheet, cars) use the new one. No assertion is weakened to make it pass. New hash for `generateWorld` in `town.test.js`.
- [ ] **Step 5:** `npm test`, all pass. Start the server on a copy of `data/`, once with the old save, once more after a clean stop: first line says renamed, second loads the same seed.
- [ ] **Step 6:** Commit: `Survival starts anew on the new map (#15)`.

### Task 9: What the player sees

**Files:**
- Modify: `client/ui/map.js:142-150`, `client/ui/explored.js` (`mapBounds`), `client/render/world.js`, `server/World.js:2197-2206` (`netLayout`)
- Test: `test/map.test.js`

**Interfaces:**
- Consumes: `layout.bounds`, `lanes`, `areas`.
- Produces: `netLayout()` sends `bounds`; `mapBounds(houses, trees, ring, bounds?)` uses it when given.

- [ ] **Step 1:** Failing test: the sheet covers `bounds` with at most 10 % spare, and is under 800 m.
- [ ] **Step 2:** Implement. The paper map draws roads and tracks from `layout.lanes` (as it does for `/longsim`'s layout if it does already, otherwise a brown double line under the houses), town furniture (`town: true`) is not drawn as something people built. Safe markers and steeples stand right on the new houses.
- [ ] **Step 3:** Real client, headless, by the recipe in the memory note "Client verification": screenshots of all three places from the street, inside a house, a shop and the supermarket, the ridge from both sides and from the top, a lake shore, the gap, the edge of the map, the paper map, night in the town. Look at every one: floating or sunken things, holes in the ground, lamps that burn, doors into the ground.
- [ ] **Step 4:** Frames per second in the middle of the town against the village of `/longsim`, same machine and draw distance: no worse than 10 % below.
- [ ] **Step 5:** `npm test`, commit: `Survival's new map on screen and on paper (#15)`.

### Task 10: The hill above the hamlet

**Files:**
- Create: `shared/hordeHill.js` (roads, houses, wrecks, trees round the fortress)
- Modify: `shared/worldgen.js` (`genFortress`, `generateHordeWorld`), `server/HordeBrain.js:331, 378, 416-425`, `wallOpenings`, `server/waves.js:62-74`
- Test: `test/horde.test.js` (new), `test/town.test.js` (hash), `test/path.test.js`, `test/llm.test.js`

**Interfaces:**
- Consumes: `lotAt`, `middleLines`, `planter` (Task 3), `townBuilding`.
- Produces: `layout.fortress = 'arena-b0'`; `HordeBrain._fortress()` uses it and falls back to the first building (`/battle`). `_doorOn`, both loops over `world.doors` and `wallOpenings` look at that building only.
- Produces: `layout.spawnRing.points: [[x, z] x 12]`, used by `_spawnOne` (scatter 2 m) when there.

- [ ] **Step 1:** Failing tests on seeds 7, 777 and 4242:
  - layout: 10 to 14 houses 46 to 66 m out, two of them shops, no dead; nothing but wrecks, roads and the fortress within 44 m; every point of the ring at least 5 m from a house, at most 6 m off the ring, with a path to every fortress door; same seed, same layout.
  - fortress: two halls at least 4 m wide from door to door; four corner rooms with two doorways each; eight containers, none in a hall or a doorway; from every door both ladders and every container can be walked to; the upper floor has no inner walls.
  - orders, with the helpers of `test/llm.test.js`: `door`, `breach`, `tunnel`, `dig` and `swarm` from each of the four sides, both lateral offsets: the zombie ends inside the fortress; for `breach`, `tunnel` and `dig` with no door damaged.
  - waves: 24 dead, two from each point, one idle player on the upper floor who cannot die: all inside within 240 s, none within 1 m of the same place for more than 45 s unless it bites or waits in line at a ladder.
  - a player in an abandoned house: a wave of 9 reaches them, and once the dead are killed the wave ends.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3:** Implement. Inner walls as `vox.inner` with `top` = the row below the upper slab, their inner faces 2 m from the middle axes, doorways 1.5 m wide. Neither inner wall nor container touches the outer walls between 1.5 m either side of `BREACH_OFFSET`, on both sides of each door: breaches and tunnels come out there. Rooms by corner: store (crate, locker), workshop (toolbox, crate), kitchen (fridge, cupboard), sick room (drawer, cupboard). Roads 5 m wide, bends of at most 20 degrees, from 1 m before the door to 90 m out. About 50 trees from 48 m on.
- [ ] **Step 4:** Run, PASS. Then `node scripts/battle.mjs 24 --squad 4 --zombies 18` before and after: same obedience within 2 points, `lost` not higher.
- [ ] **Step 5:** Real client on `/llmzombie`: screenshots from the roof to all four sides, from the foot of the hill, inside a corner room and a house; one full wave with fallback plans.
- [ ] **Step 6:** `npm test`, commit: `Horde: roads, abandoned houses and rooms in the fortress (#15)`.

### Task 11: Notes, deploy, report

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1:** `CLAUDE.md`: a section on the map of Survival (`terrain.land`, the four files, places, sleepers, the reset by `MAP_VERSION`), Horde's hill with the rule of the free stretches at `BREACH_OFFSET`, "Survival" as the name. Short, with what is easy to break again.
- [ ] **Step 2:** `npm test` and `npm run build` pass. Commit: `The new maps in the notes (#15)`.
- [ ] **Step 3:** `scripts/deploy.sh --dry-run`, then `scripts/deploy.sh`. On prod check: the log says that the old world was renamed, and the file `world.<date>.json` is in the `data` volume; `/`, `/llmzombie`, `/longsim`, `/story` open; the run of `/longsim` goes on; memory and tick time as before.
- [ ] **Step 4:** Report on the issue with three screenshots of Survival and one of Horde, the tick numbers from the baseline file, and what differs from the spec.
