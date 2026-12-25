# Smooth ground Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The ground is smooth in every mode, everybody walks on what they see, and digging takes it away bite by bite (#49).

**Architecture:** `shared/smooth.js` works out a density field from what exists (`terrainHeight`, `destroyed`, `voxHealth`) and answers for
server and browser. Blocks go on deciding what is solid, what fits and where paths lead; the field only shifts the height on top of a block and
gives the picture, the hits and the ragdolls their surface. `client/render/groundMesh.js` draws it.

**Tech Stack:** node, three.js 0.169 (`edgeTable`, `triTable` from `three/examples/jsm/objects/MarchingCubes.js`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-24-smooth-ground-design.md`, with "Checked against the code" at its end. The trial that made its
numbers: `docs/superpowers/specs/2026-12-24-smooth-ground-trial.mjs` (formulas are right, structure and speed are not).

## Global Constraints

- Format of saves and messages, `MAP_VERSION`, digging speed, block hp, path prices, buildings and layouts (places, ids, random numbers) stay. Only heights change: up to 25 cm, more on the horde hill.
- In `shared/`: only `+ - * /`, `Math.sqrt`, `Math.floor`, `Math.min/max/abs`. Server and browser agree exactly.
- Smooth: open ground, the earth under houses, the earth over a buried building. Straight: every voxel of a building, bunker and caves included.
- `V` 0.5, `GONE` -0.25, field clamped to ±0.5. Server tick within 5 %, building a chunk within 25 %.
- Work on `main`, commit after each task with `(#49)`, never "fixes" or "closes". **Push and deploy only in Task 8**: between tasks picture and bodies disagree, and `scripts/deploy.sh` of another session would send that. Pull with rebase before each task. No squashing with other work: the series must be revertable as a whole.
- Before Task 1 measure, on the old code, into `docs/superpowers/plans/2026-12-25-smooth-ground-baseline.md`: ticks as in `2026-12-23-survival-map-baseline.md` (script at its end) for Survival 31802 and 7, the horde hill in a wave, `/longsim` at night; ms per chunk over the 60 chunks round (24, -139) in Survival 31802; `node scripts/battle.mjs 24 --squad 4 --zombies 18`; `node scripts/longsim.mjs 8 --seed 7` and `--seed 5`. Keep the old code as a second checkout in the scratchpad, for later comparisons side by side.
- Tests: independent files in parallel processes, no more than half of the cores. Never compare times while something else runs.

## Review Focus

- A crouching player in a tunnel two blocks high (84 cm clear, not 100): the eye stays under the ceiling, no jitter (Task 6).
- Standing off the middle of a narrow hole, where the field is ground at every height: the body must not be lifted out through the earth (Task 2).
- A save with hundreds of dug and damaged blocks, slabs among them: loads at once, dents only where blocks were damaged (Task 3).
- A client that joins late and one that saw every blow stand at the same height: fractions are rounded, hp is not (Task 1).
- Digging away the ground under a lamp, a car, a tree, a placed wall, a sleeping zombie: they come down with it, nothing is stuck (Task 3).

## Files

| File | What for |
|---|---|
| `shared/smooth.js` (new) | the field, heights, hits, the record of touched columns |
| `shared/voxel.js` | support heights with and without the field, `columnInfo` from the cache |
| `shared/slabs.js` | `offSlab` goes, `slabTop` stays |
| `shared/terrain.js`, `shared/worldgen.js`, `shared/hordeHill.js` | ground level with the floors |
| `shared/cars.js`, `shared/glass.js`, `shared/lakes.js` | heights of cars; rows and water by blocks |
| `server/World.js`, `path.js`, `floors.js`, `headroom.js`, `swim.js`, `mantle.js`, `animals.js`, `HordeBrain.js`, `longsim/Sim.js` | who stands where, blows, loading |
| `client/render/groundMesh.js` (new) | geometry of the ground of a chunk |
| `client/render/voxelworld.js`, `blockMaterial.js`, `slabMesh.js` | buildings only, slopes without stretching, slabs on slopes |
| `client/render/ragdoll.js`, `world.js`, `entities.js`, `trees.js`, `client/main.js` | the same ground for bodies, things and the camera |
| `test/smooth.test.js`, `smooth.walk.test.js`, `smooth.dig.test.js`, `smooth.view.test.js` (new) | tests |

---

### Task 1: The field, and ground level with the floors

**Files:** Create `shared/smooth.js`, `test/smooth.test.js`. Modify `shared/voxel.js` (`makeVoxContext`, `columnInfo`, `surfaceVyTerrain` callers there), `shared/terrain.js`, `shared/worldgen.js` (146, 454, 531, 556, 579, 687), `shared/hordeHill.js`, `server/World.js` (184, 2570), `server/longsim/Sim.js` (1366), `client/render/world.js`, `voxelworld.js` (`setHealth`).

**Interfaces (all produced here):**
- `rawHeight(vctx, gx, gz) -> number`: `terrainHeight` at the middle of the column, kept in blocks of 16 x 16 `Float64Array`s on `vctx`. `columnInfo.tVy = Math.floor(rawHeight / V)`. Keep the raw number and add 0.25 on use, or rounding moves a block.
- `valueAt(vctx, gx, gy, gz) -> number`, at the middle of a block:
  ```
  d = clamp(rawHeight + 0.25 - (gy + 0.5) * V, -0.5, 0.5)
  if d < 0: d                                  // air. Never ask the records: tVy + 1 is the key of a slab
  if gone: GONE;  if damaged to fraction f: GONE + (d - GONE) * f;  else d
  ```
  Columns of a building answer the same way, from the ground as if there were no house: that is what lets it run on to the wall.
- `fieldAt(vctx, x, y, z) -> number`: trilinear between the 8 middles around. `> 0` is ground.
- `openHeight(vctx, x, z) -> number`: bilinear between the 4 middles of `rawHeight + 0.25`, the untouched surface.
- `touchedAt(vctx, gx, gz) -> boolean`: is a gone or damaged block in one of the 3 x 3 columns.
- `isGround(ci, gx, gy, gz) -> boolean`: may be smooth. No building: true. Building: `gy < baseVy`; if `buried` also `gy >= baseVy + ny`, but not in the columns of its roof hatches and stairs.
- `vctx.health: Map`, `vctx.worn(key) -> fraction | undefined`. Server: `+(hp / durability).toFixed(3)`, the number that is sent; browser: the number that came. `vctx.smooth.version` goes up with every change.
- `terrain.pads: [{ x0, z0, x1, z1, y }]` for `hill` worlds: `y` inside, within 8 m outside `h + (sum / all - h) * most`, `k = ramp(1 - d / 8)`, weight `k / (d² + 0.0025)²` (as the roads in `landHeight`).

- [ ] **Step 1: Failing tests** in `test/smooth.test.js`, worlds: Survival 31802, 7; village 5; battle 1; story; horde 7331, 1, 4; 20 000 random places each:
  - `the sign is the block`: untouched, `valueAt >= 0` exactly where `solidVoxel` in open ground.
  - `within 25 cm`: `openHeight` at the middle of a column is at most 0.25 from its block top, anywhere at most 0.45.
  - `level with the floors`: every ground cell beside a building that is not buried, 4 corners and middle: at most 0.02 from `(baseVy + 1) * V`.
  - `nothing moved`: a hash of each layout without `y`, `wy` and `terrain`, taken from the old code and written into the test, is the same; `baseVy` too.
  - `level ground, one block`: health 1, 0.75, 0.5, 0.25: surface at 3.5, 3.417, 3.25, 3.15 (± 0.005) over the middle; gone: 3.083.
  - `the record keeps itself`: `add`, `delete`, `clear` on `destroyed` and `set`, `delete`, `clear` on `health`, a Set that was filled before `makeVoxContext`, and one refilled as in `applySnapshot`: `touchedAt` equals a search by hand.
  - `both sides agree`: 200 random blows on the server; a context fed only with `netWorld().vox` gives the same `fieldAt` to the last digit at 2000 places.
- [ ] **Step 2:** `node --test test/smooth.test.js`, expected: FAIL, module not found.
- [ ] **Step 3: Implement.** The record: `makeVoxContext` puts methods of its own on the very Set and Map it is given, so that none of the places that change them directly (`Sim.js`, `jobs.js`, `StoryRunner.js`, `pathdebug.js`, `battle.js`, tests) has to know. `voxHealth` is replaced at `World.js:2570` and `Sim.js:1366` and the browser's `setHealth`: refill in place.
- [ ] **Step 4: Level.** `h: 3` becomes 3.25 in the five flat worlds, `h: 6` becomes 6.25 on the horde hill; `drawHill` makes a pad for each house: footprint plus 1 m, `y` = its ground row * 0.5 + 0.25, known before `townBuilding` is called and given to it, to `carContainer` and to the layout. No `rng` call more or less.
- [ ] **Step 5:** `node --test test/smooth.test.js test/core.test.js test/ground.test.js test/covers.test.js test/horde.test.js test/town.test.js test/survival.test.js test/bedsWorld.test.js` passes.
- [ ] **Step 6: Commit** `A density field for the ground, and floors level with it (#49)`.

### Task 2: Everybody stands on it

**Files:** Create `test/smooth.walk.test.js`. Modify `shared/voxel.js`, `slabs.js`, `cars.js`, `glass.js`, `lakes.js`, `server/World.js`, `path.js`, `floors.js`, `headroom.js`, `swim.js`, `mantle.js`, `animals.js`, `HordeBrain.js`.

**Interfaces:**
- `blockSupportY(vctx, x, z, maxY) -> number`: `supportY` as it was, without slab: multiples of 0.5.
- `footing(vctx, x, z, maxY) -> { block, y }`: the highest support whose SMOOTH height `y` is `<= maxY + 1e-3`, and its block top. Search from `maxY + 0.5` down. `supportY` returns its `y`.
  - top block not ground, or the block over it solid: `y = block`.
  - untouched: `openHeight + slabTop`.
  - touched: where the field crosses zero on the vertical line, nearest to `block`, between `block - 0.5` and `block + 0.25` (for `gy === tVy` up to `max(0.25, openHeight - block)`); if it is ground all the way, that upper end; if air, the lower. This bound keeps bodies in the hole the blocks say they are in. Never above the underside of a floor slab.
- `surfaceY`, `groundSupportY`: the same with the smooth height; `groundSupportY` looks from `max(openHeight, block top) + 0.6`.
- `rowsY(vctx, x, y, z) -> number`: the height of feet `y` for whoever counts rows: `y - (f.y - f.block)`, `f = footing(vctx, x, z, y + 0.02)`. Replaces `offSlab(y)` everywhere; `offSlab` is deleted. On the ground it is exactly the block top, as all of that code expects.
- `standsAt(vctx, x, z, half) -> number`: the lowest `groundSupportY` of the middle and the 4 corners of a thing.

- [ ] **Step 1: Failing tests** in `test/smooth.walk.test.js`:
  - `rows as before`: 20 000 places per world of Task 1, plus 300 random blows: `rowsY(x, supportY(x, z, m), z) === blockSupportY(...)` for the same support, with slabs and without.
  - `no way changes`: 60 pairs of places per world, `findPath` and `findHumanPath`: the same cells and cost as with `vctx.smooth.off = true` (a switch only for tests: heights of blocks), slabs included.
  - `over hill and road`: player walking, sprinting, crouched; zombie, crawler, survivor, deer; Survival 31802 straight over the ridge track and along the road of report `vprqi`: each arrives, `|y - supportY| < 0.02` whenever on the ground, and no tick changes `y` by more than 0.15 at walking speed (today 0.5).
  - `off the middle of a narrow hole`: one block wide, three deep, in level ground: a body at every 5 cm across it stays below ground level - 1.2, for 60 ticks.
  - `craters`: after `explode` on level ground and on a slope of 0.5: each kind walks in and out again.
  - `floors, bunker, stairs`: `supportY` on 5000 places on building voxels equals `blockSupportY`.
  - `in the water`: at 200 places of lake and pond `depthAt` is the water top minus the feet, never 0 because the feet lie lower than the block top.
  - `cars`: the layout's `car.y` and `wy` are the smooth height; place, look and number unchanged.
- [ ] **Step 2:** run, expected: FAIL.
- [ ] **Step 3: Implement.** Who takes which:
  - Blocks (`blockSupportY`, `rowsY`): `path.js` and `planField.js` as a whole (start and goal heights go through `rowsY` once, on entry), the search part of `floors.js`, `HordeBrain.js:469`, `glass.js:107` and `:191`, `headroom.js`, `_moveHoriz`, `planBlocked` / `buildingBlockedAt` / `columnBlocked` callers with feet, `mantle.js:38`, `waterTop` lookups in `swim.js`, `_solidStops`' tunnel test, `zombieChew`'s feet.
  - Smooth: everything that puts a body, a thing or an effect somewhere.
  - `buriedAt(x, y, z)`: a building voxel at the feet as today; in ground: `rowsY` block test, that is, the block at `rowsY + 0.05` is solid.
  - `solidPointAt`: a building voxel, or in ground `fieldAt > 0`; cheap way out first: above `openHeight` + 0.01 there is none.
  - `baseOf(s)`: `s.y`, else `standsAt` with `structHalf`, kept per structure until `vctx.smooth.version` changes. The browser uses the same function.
- [ ] **Step 4:** in parallel processes: `smooth.walk path floors`, `survival town horde`, `animals alarm door cars seats solids`, `swim water jump mantle headroom`, `glass.walk glass.path slabs slabs.walk`, `beds bedsUse bedtime bench benchCrew`, `longsim longsimTrips longsimDefence longsimGarden longsimExpand`, `story.*`. All pass. Where a test holds an old height, decide whether height or test is wrong before changing it, and say so in the commit.
- [ ] **Step 5: Commit** `Everybody walks on the smooth ground (#49)`.

### Task 3: Bites, blasts and saves

**Files:** Create `test/smooth.dig.test.js`. Modify `shared/smooth.js`, `server/World.js`, `server/longsim/Sim.js`.

**Interfaces:**
- `raycastGround(vctx, ox, oy, oz, dx, dy, dz, maxDist) -> hit | null`: the record of `raycastVoxel` plus `ground: boolean`. The nearer of the first building voxel and the first point with `fieldAt >= 0` (steps of 0.1 m, then halved to 2 mm). For ground `gx, gy, gz` is the standing ground block among the 8 around the point whose middle is nearest; if there is none, that of `raycastVoxel`.
- `World.settleOnGround()`: replaces `liftOntoSlabs` in `applySnapshot` and `Sim.js:1380`, keeps what that did for old slabs.

- [ ] **Step 1: Failing tests:**
  - `two blows, eight blows`: 34 a blow straight down on level ground: earth lies 0.6 to 0.75 lower after 3, 1.0 to 1.2 lower after 5; asphalt's block breaks at the 8th. Every blow lowers the ground under it.
  - `none without effect`: 4000 random blows on level ground and slopes of 0.3, 0.7, 1: each that meets ground returns `damaged` or `broken`, never null, except at bedrock.
  - `sideways, up, at a wall, under a house`: a tunnel from a pit, a shaft up from it, a hole along a house wall, one under its floor: the slab of the floor stays and is hit as a building voxel.
  - `the slab first`: tests of `slabs.test.js` on a slope of 0.3: from above the slab, from a hole beside it the earth.
  - `a blast`: `explode` on level ground: depth in the middle between 1.2 and 1.9, and seen from the middle in 16 directions the rim lies within 0.4 m of the same distance.
  - `diggers`: `digOrder` of `horde.test.js` in and out; same number of bites as with `smooth.off`.
  - `things come down`: a hole of two blocks under a lamp, a placed wall, a torch, a tree, a car, a dropped item, a sleeping zombie: within a second each stands on the ground there.
  - `saves`: a snapshot of the old code (made in the old checkout: 300 blows, 5 blasts, 10 dropped items, slabs) loads: `voxDestroyed` and `voxHealth` unchanged, items at `supportY + 0.3`; loading twice changes nothing; keys and types of a new snapshot equal those of the old one.
- [ ] **Step 2:** run, expected: FAIL.
- [ ] **Step 3: Implement.** `raycastGround` in `_damageAimedBlock`, the swing of tools, wall torches (`World.js:1983`). `raycastVoxel` stays for sight, chewing and lights. An item keeps its height upstairs and in tunnels: only what lies within 0.8 m of the ground's surface settles.
- [ ] **Step 4:** `node --test` on the new file, `slabs core ground hearing bench night`, `horde battle`, `longsim`: pass. Then once by hand: the new snapshot loads in the old checkout and its server starts.
- [ ] **Step 5: Commit** `Digging takes the ground away bite by bite (#49)`.

### Task 4: The picture of the ground

**Files:** Create `client/render/groundMesh.js`, `test/smooth.view.test.js`. Modify `voxelworld.js`, `blockMaterial.js`.

**Interfaces:**
- `buildGround(vctx, colAt, gx0, gz0, n, { covers, cut, dugTo }) -> { p, n, lay, i, borders }`: pure, the bucket form of `blockBucket()`; `cut(ci, gy)` as `cutaway`, `dugTo` lowest dug row.
- `normal` becomes normalised `Int8` (±127), for building faces too.

How:
- *Untouched cells* (`touchedAt` false): one cell of blocks has its 4 corners at `openHeight`, two triangles, cut along the deeper border as now. An edge whose middle differs by more than 1 cm from the straight line gets a point there, a cell whose middle does gets one there: judged per edge, so both neighbours agree. Edges to a touched cell always get it.
- *Touched cells*: marching cubes on a grid of 0.25 m over `fieldAt`. That grid contains the middles and the borders of the blocks, so its outline on a border is the untouched one, and every triangle belongs to one block. Sample each grid point once per chunk.
- *Its picture*: the nearest standing block to the triangle's middle, 0.1 m inward. Is that the top block (`tVy`) and `normal.y > 0.35`: the layers and borders of its cell, `underSlab` included; else its block material, grass one block deep as `faceLayers` has it.
- *Beside buildings*: ground cells end at the border of the footprint. Where the building's cell there is open (hatch, stairs, a wall or floor gone, `cut`) the opening is closed by the piece of that plane where the field is ground. Faces of building voxels are drawn towards every ground cell that is touched, or whose surface is lower than their top edge.
- *Under a floor slab*: the earth ends flat at its underside.
- *Normals* from the differences of `fieldAt`, 0.25 m each way; untouched ones from `openHeight`.

- [ ] **Step 1: Failing tests** for `buildGround`:
  - `it is what one stands on`: 2000 places in 10 chunks each of Survival 31802, horde 7331, village 5, and the same after 100 blows and 3 blasts: the highest triangle there is within 0.02 of `openHeight` in untouched cells, within 0.06 of `supportY` in touched ones.
  - `closed`: every edge of a triangle has exactly one partner, but for the outer border of the chunk and of footprints; the border edges of two neighbouring chunks are the same points. Before and after digging across the border and across the corner of four chunks.
  - `house walls`: along every wall of 5 houses, dug and not: no place from which a ray from outside at the foot of the wall meets neither ground nor building.
  - `what it looks like`: untouched road: the borders equal those of today's `faceLayers`; the side of a hole in a road shows `asphalt` in its top block and `earth` below.
  - `no more than needed`: in level untouched chunks 2 triangles a cell.
- [ ] **Step 2:** run, expected: FAIL.
- [ ] **Step 3: Implement.** `voxelworld.js` skips ground voxels (`isGround`) and pushes `buildGround` into the earth bucket. No cracks on ground. `markDirtyByKeys` also marks the diagonal chunk when the block lies in a corner.
- [ ] **Step 4: Slopes in the shader.** `vPlace` is chosen per vertex today; a smooth triangle would mix axes. Give the fragment the place in the world and the normal: one axis above 0.8 is sampled alone, in between two are blended by the normal. Borders and marks only count where `normal.y > 0.35`. Building faces have to look exactly as before.
- [ ] **Step 5:** `node --test test/smooth.view.test.js test/blocks.view.test.js test/slabs.view.test.js test/covers.test.js test/worldView.test.js test/lights*.test.js` and `npx vite build` pass. ms per chunk against the baseline: within 25 %.
- [ ] **Step 6: Commit** `The ground is drawn smooth (#49)`.

### Task 5: Slabs and water on slopes

**Files:** Modify `client/render/slabMesh.js`, `voxelworld.js` (`_pushWaterCell`), `test/slabs.view.test.js`, `test/smooth.view.test.js`.

- [ ] **Step 1: Failing tests:**
  - `slabs lie on it`: every corner of a slab or stone is `openHeight + 0.1` (± 0.01) on the pavements of Survival 31802, 7 and horde 7331; sides reach 5 cm into the ground; cells with a bent edge (Task 4) are divided as the ground is.
  - `no slab over a bite`: with the ground block gone, no slab; with it damaged from the side the slab stays.
  - `no rim of air`: for every water cell at a shore the water's top reaches one cell further, under ground that is higher than it; none where the ground there is lower, none inside a house.
- [ ] **Step 2:** run, expected: FAIL. **Step 3: Implement**; `y` of a cell becomes a function of the point.
- [ ] **Step 4:** both files and `test/water.test.js` pass. **Step 5: Commit** `Pavements and shores follow the slope (#49)`.

### Task 6: Bodies, things and the camera in the browser

**Files:** Modify `client/render/ragdoll.js`, `world.js` (`groundY`, 720), `entities.js` (65, 93), `trees.js`, `client/main.js:60`, `shared/voxel.js` (`roofOver`, `ceilingY`), `client/game/building.js`, `test/ragdoll.test.js`, `test/headroomEyes.test.js`.

**Interfaces:** the ragdoll takes `ground(x, y, z) -> number` (`fieldAt` where `isGround`, else -1) beside `solid`, which then only answers for building voxels. `roofOver` and `ceilingY` give the smooth underside where the ceiling is ground.

- [ ] **Step 1: Failing tests:**
  - ragdoll on a slope of 0.4, in a crater, on the rim of a hole, half on a slab: asleep within 8 s, no joint deeper than 3 cm in the ground, pelvis at most 0.35 over it.
  - `the eye in a tunnel`: two blocks high and wide, crouched, every 5 cm across: `fieldAt` at the eye and 10 cm round it is below 0, and the eye moves by less than 2 cm from one frame to the next while walking.
  - trees, structures and the ghost stand at `standsAt`; the browser's `baseOf` equals the server's for all structures of three worlds.
- [ ] **Step 2:** run, expected: FAIL. **Step 3: Implement.** Ragdoll points are pushed out along the gradient of the field. `entities.js:93` leaves out the terrain of the map today: use `world.groundY`.
- [ ] **Step 4:** `ragdoll headroomEyes liePose sitPose climbPose gait straight worldView heldTorch` pass. **Step 5: Commit** `Bodies, things and the camera on the smooth ground (#49)`.

### Task 7: Compare and measure

- [ ] **Step 1:** The whole suite, in parallel parts. Everything passes.
- [ ] **Step 2:** Everything of the baseline again, old and new checkout in turns, three runs each. Tick within 5 %, chunk within 25 %, `battle.mjs` obedience not lower by more than run-to-run spread, `longsim` days survived likewise (take more seeds, not longer runs). Also: Survival with 40 blasts within 60 m of the player. Over the limit: first the cache of `rawHeight`, then keep the 8 values of a touched cell until `version` changes.
- [ ] **Step 3: Pictures** in the real client (own port, `strictPort`): the road of the report `vprqi`; hills from the ridge; a crater; a tunnel from inside, crouched; a house wall on a slope and with a hole beside it; a lake shore; a pavement on a slope; the story's yard with its lift; a corpse on a slope; `/longsim` from above; the horde hill; `/pathdebug?scenario=funnel` without roofs. Look for gaps, light through seams, stretched textures, floating feet, flicker while walking. Fix, repeat.
- [ ] **Step 4: Play** ten minutes of Survival and one wave: dig down, sideways and out again, climb, jump, swim out over a bank, drive nothing into the ground.
- [ ] **Step 5: Commit** numbers and fixes, `Smooth ground: what it costs (#49)`.

### Task 8: Out

- [ ] **Step 1:** `CLAUDE.md`, a section "Smooth ground": field and records, blocks decide and the surface is where one stands, `rowsY` for whoever counts rows, `isGround`, level places are multiples of 0.5 plus 0.25 everywhere, tunnels are 84 cm high. Correct what it says of `offSlab`, `liftOntoSlabs`, "Holes and steps show their block" and digging.
- [ ] **Step 2:** Copy prod's `world.json` and longsim `run.json` (reading only) and load them locally: no error, nobody in the ground.
- [ ] **Step 3:** Pull with rebase, whole suite, push, `scripts/deploy.sh`. On prod: walk the road of the report, dig one hole away from anybody's base.
- [ ] **Step 4:** Report `vprqi` solved with `reports.mjs solve`. Pictures, numbers and the first and last commit of the series (for a revert) on the issue; move the card to implemented.
