# /longsim: a village round a common, in wild country — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The settlers of `/longsim` start in an ordinary house in a row at a village common, build in the joined gardens behind it, and have wild country out to 250 m around them.

**Architecture:** First the settlement learns to live on a *plot* (a polygon per run) instead of a square round (0, 0), still in the old town. Then the town generator is replaced: `shared/town.js` draws the village, `shared/gardens.js` the plot and what stands in it, `shared/country.js` the land outside; a draw that breaks a rule is thrown away and drawn again. Last come long trips, the job `clear`, prompts, the page, and the comparison with the old version.

**Tech Stack:** Node ESM, `node:test`, three.js client (vite), no new packages.

**Spec:** `docs/superpowers/specs/2026-12-22-longsim-village-design.md`; example maps in `docs/superpowers/specs/2026-12-22-longsim-village-map.png`.

## Global Constraints

- Only `/longsim` changes. `generateWorld`, the horde hill, story, battle and test worlds stay byte for byte the same layout.
- Deterministic: everything in `shared/` draws from `makeRng`, never `Math.random`; the same seed gives the same layout on server and client.
- The home stays at (0, 0), 16 × 12 m, doors north and south; its rooms do not change.
- x grows east, z grows SOUTH. Buildings stand square to the grid, on whole metres.
- The lane in front of the home: middle line at 15 m from the home's centre, 6 m wide, so its near edge is 6 m from the door.
- Plot: whole metres, 6-12 corners, 38-52 m wide behind the house, 25-34 m deep behind it, at least 1000 m² there, 2 m off every other building.
- Attacks still start at `TOWN.SPAWN` = 112 m. Attack numbers are not touched.
- No Meshy credits, no new model files: new looks are drawn in code in `client/render/settlement.js`.
- No model call is awaited in a tick. Generated text never becomes code. Every plan goes through `checkPlan`.
- `TOWN_V` = 4. The run on prod ends at the deploy; Alex agreed to that. Ideas and past runs stay.
- Work on `main`, one commit per task, first line ends with `(#4)`, never "fixes/closes #4". Never `git stash`.
- Real models only in a throwaway container with the data volume read-only, never on the live run, never copy the key.

## Review Focus

1. A model draws a plain rectangle that runs through a neighbour's house (they all do that today): it is trimmed to the plot with a note, not refused. → Task 2
2. A swarm's gathering place or a spawn point falls into a house, the pond or the lake: it moves to free ground. → Task 6
3. The only gate is towards the lane and somebody works behind the back wall: they get there and home round the neighbours. → Task 6
4. A run is saved after hedges were cleared: they are still gone after the restart, and plans still work. → Task 7
5. Everything near the home is felled and looted: people go further out, and nobody sets off at 17:00 for a place an hour away. → Task 6

## File map

| File | Holds |
|---|---|
| `shared/poly.js` (new) | `insidePoly`, `polyDist`, `segDist`, `edgesOf`, `clipToPlot`, `areaOf` |
| `shared/gardens.js` (new) | the plot, hedges, sheds, fruit trees, `DEFAULT_YARD` |
| `shared/townBuildings.js` (new, moved out of `town.js`) | drawing one building: all `*Plan`, `furnish`, `framer`, `townBuilding`, plus `churchPlan`, `lodgePlan` |
| `shared/town.js` | the village: common, lanes, lots, cars, lamps; `villageProblems` |
| `shared/country.js` (new) | forests, lake, meadows, farm, lonely house, lodge, tracks, `areas` |
| `server/longsim/trips.js` (new) | how long a trip takes, back before dark, free ground near a point |

---

### Task 1: The measure of today

**Files:**
- Create: `docs/superpowers/plans/2026-12-22-longsim-village-baseline.md`

- [ ] **Step 1:** Note the hash of `HEAD`. Run `node scripts/longsim.mjs 20 --runs 10 --seed 1 --why` in the background (up to half an hour) and keep its output in the baseline file, with the hash.
- [ ] **Step 2:** Measure the tick with a script in the scratchpad: `new LongSim({ seed: 7 })`, 2 simulated days at `step(1 / 15)`, `performance.now()` per step; note mean and 99th percentile, calm and in attacks. Put script text and numbers into the baseline file.
- [ ] **Step 3:** Commit: `Long time simulation: how it did before the village (#4)`.

### Task 2: The settlement lives on a plot

**Files:**
- Create: `shared/poly.js`, `shared/gardens.js` (only `DEFAULT_YARD` in this task)
- Modify: `shared/homeplan.js`, `server/longsim/{defence,plans,politics,Sim,jobs,streets,minds,prompts}.js`, `shared/town.js` (`yardOf`), `client/render/settlement.js` (remove the unused `YARD`/`setYard`), `client/longsim/main.js`
- Test: `test/longsimDefence.test.js`, `test/longsim.test.js`, `test/longsimHelpers.js`

**Interfaces — produces:**
- `shared/poly.js`: `insidePoly(poly, x, z)`, `segDist`, `polyDist(poly, x, z)`, `edgesOf(poly)`, `areaOf(poly) → m²`, `clipToPlot(plot, corners) → corners | null`: the part of a rectilinear outline inside the plot that is connected to (0, 0), rectilinear, clockwise, without runs shorter than 3 m (a short run is cut back to the next line). `defence.js` re-exports the first three.
- `DEFAULT_YARD = { garden: 'south', plot: [[-22,-22],[22,-22],[22,22],[-22,22]], centre: [0, 0] }`; `layout.yard` always has this shape. `yardOfWorld(world)` returns it or the default.
- `homeplan.js`: `annexesOf(garden) → { key: { walls, door, room, after? } }`. For `'south'`: `southwest`, `southeast` (as today) and `farsouthwest`, `farsoutheast`: `room` z 11.5 to 15.5, walls the three outer lines (x = ±8, ±2 and z = 16) with the yard doorway at x -6/-5 or 5/6 in the z = 16 line, `door: null`, `after: 'southwest' | 'southeast'`. For `'north'` the same mirrored in z. `HOME.annexes` goes.
- `defence.js`: `footprintsOf(garden = 'south')` (house and the first-row rooms), `coreOf(footprints)`; `checkPlan(raw, { yard = DEFAULT_YARD, footprints } = {})`; the finished plan carries `garden`; `perimeterOf(plan)` reads its footprints from it and returns `box: { x0, x1, z0, z1 }` in place of `half`. `AREA`, `FREE`, `CORE` go.
- `Plans`: `yard`, `sideAt(x, z)` (from `yard.centre`); `new Plans(world, plan)` takes the yard from the world. The module's `sideAt` goes; its callers in `Sim.js` and `jobs.js` use `sim.plans.sideAt`.
- `LongSim({ layout })`: an optional layout for tests.
- `test/longsimHelpers.js`: `bareLayout(seed)`: the home alone on open ground, `DEFAULT_YARD`, streets as a square at 31 m with four arms to 92 m, no trees, lamps, props; `bareSim(seed)`.

- [ ] **Step 1: Write the failing tests**

```js
const TEE = { garden: 'south', centre: [0, 12], plot: [[-11, -12], [11, -12], [11, 8], [24, 8], [24, 38], [-20, 38], [-20, 8], [-11, 8]] };
test('defence: a rectangle through the neighbours is trimmed to the plot, with a note', () => {
  const r = checkPlan({ wall: { corners: [[-18, -10], [18, -10], [18, 20], [-18, 20]], gates: [[18, 0], [0, 20]] }, traps: { sides: [] }, outer: null }, { yard: TEE });
  assert.ok(r.plan, r.errors?.join());
  assert.ok(r.notes.some((n) => /neighbours/.test(n)));
  for (const [x, z] of r.plan.wall.corners) assert.ok(insidePoly(TEE.plot, x * 0.999, z * 0.999), `${x},${z}`);
  assert.equal(r.plan.wall.gates.length, 2, 'the gate east moved onto the trimmed wall');
});
test('defence: every character draws a plan that fits a plot, garden south or north', () => {
  const N = { garden: 'north', centre: [0, -12], plot: TEE.plot.map(([x, z]) => [x, -z]).reverse() };
  for (const yard of [TEE, N]) for (const [name, role] of PEOPLE) for (const people of [2, 4, 9]) {
    const plan = planOf({ name, role }, { seed: 3, crew: () => Array(people).fill({}), plans: { yard } });
    assert.ok(plan, `${name} ${yard.garden} ${people}`);
  }
});
test('sides count from the middle of the yard', () => {
  const sim = new LongSim({ seed: 7, layout: { ...bareLayout(7), yard: TEE } });
  assert.equal(sim.plans.sideAt(20, 14), 'east');   // from the house this was the south
});
test('traps and barricades never stand in a house: on the real village, for every founding plan', () => {
  for (const seed of [1, 2, 3]) { const { plans: P, world: w } = new LongSim({ seed }); for (const s of [...P.front, ...P.outer]) assert.ok(!Object.values(w.buildings).some((b) => pointInBuilding(b, s.x, s.z)) && !w.carAt(s.x, s.z), s.id); }
});
test('all four rooms get built, the back ones after the front ones', () => { /* bareSim with TEE, 400 wood 200 nails in the first chest, clearTown, no wall; give annex jobs until none is left, at most 6 days */
  assert.deepEqual(Object.keys(sim.plans.rooms()).sort(), ['bathroom', 'bedroom', 'farsoutheast', 'farsouthwest', 'hall', 'kitchen', 'living', 'southeast', 'southwest']);
});
```

- [ ] **Step 2:** `node --test test/longsimDefence.test.js` → the new tests fail on the missing exports.
- [ ] **Step 3: `shared/poly.js` and the yard.** `clipToPlot` works on whole-metre cells: mark cells inside both shapes, keep those connected to the home, trace their edge. `yardOf()` in the old town returns `DEFAULT_YARD`. `Streets` uses "inside `yard.plot`" where it used `edge` (`via`), and `setGates` walks out of a gate until it is 2 m outside the plot, at most 40 m.
- [ ] **Step 4: Checking and laying out.** `checkPlan` clips first (note: `the outline ran into the neighbours' ground: it was trimmed`), snaps gates within 10 m when it was trimmed (4 m otherwise), then checks as before. An outline that no longer holds the house is refused with the corners of the plot in the text. The outer ring may leave the plot; the `FREE` rule goes. `Plans.setPlan` drops the traps and barricades that would stand in a building, a car, a lamp or water (`plan` itself knows no world). Beds that find no place use the ground behind the house: x in ±6.6, ±3.4, 0 and z from 14 to the back of the outline in steps of 3.4, on the garden side.
- [ ] **Step 5: Bounds.** `Plans._standing` floods a grid over the plot's bounds plus 6 m, `cutsOff` one over `perimeterOf().box` plus 0.5 m. `Sim.R` goes, whoever used it takes `box`. `_order` takes pieces within 9 m of `plans.sideAnchor(side)` along the wall in place of `off(q) < 9`; `_defence` counts zombies within 34 m of the plot in place of 48 m from the house. `planttree` (17.5 m rule, r 19-31) takes spots inside the plot and `plans.beyond(x, z, 3)`, and never on `paintCells` ground other than `soil`; with none free, meadow ground within 60 m.
- [ ] **Step 6: Rooms.** `annexWalls`, `annexDone`, `doorCells`, `annexBlockers`, `rooms`, `_inAnnexToBe`, `byDoorway` and the job `annex` use `annexesOf(plans.yard.garden)`. A room with `after` is only offered when that one is done, needs no knocking (`doorwayOpen` is true for `door: null`), and answers `no('there is no room for it inside the wall')` when its room is not inside the outline.
- [ ] **Step 7: `planOf`.** Same characters, same length of wall (`WALL_A_HEAD`, `MAX_WALL`): width 24 to 38 m, front line 10 or 11 m from the house's centre towards the lane, the rest of the length goes into depth on the garden side; then `clipToPlot`. If `checkPlan` refuses, try again a metre narrower, at most ten times. The corner left out is only cut at the two back corners. Gates: sides drawn as today, the lane side twice as likely.
- [ ] **Step 8:** Move the geometry tests of `test/longsim.test.js` that lay a square ring (`square(sim)`, `closeRing`) onto `bareSim`. Do not weaken an assertion; a test that needs the town keeps the real layout. The old `HOME`-symmetric expectations (`x ±11, z ±14`) become front -9.5, back 14.
- [ ] **Step 9:** `node --test test/longsim*.test.js` → all pass. `node scripts/longsim.mjs 6 --runs 3` runs through without an exception.
- [ ] **Step 10:** Commit: `Long time simulation: the settlement lives on a plot of any shape (#4)`.

### Task 3: One building at a time

**Files:**
- Create: `shared/townBuildings.js`
- Modify: `shared/town.js`, `shared/longsimDefs.js` (`SIM.LURK`, `LOOT`)
- Test: `test/town.test.js` (new)

**Interfaces — produces:** `townBuilding(rng, o, seed, terrain)`, `housePlan`, `shopPlan`, `marketPlan`, `marketShelves`, `schoolPlan`, `barnPlan` as they are, plus `churchPlan(NW, ND)` (one hall, two rows of pews with an aisle, a vestry of 4 × 3 m with a cupboard and a drawer) and `lodgePlan(NW, ND)` (one room and a store: `gunlocker`, `cupboard`, `crate`, a bench prop). Building kinds `church` (12 × 22 m, brick, `height` 6), `lodge` (10 × 8 m, wood), `lonely` (a `housePlan`, 12 × 10 m). `SIM.LURK`: `church: [1, 3]`, `lodge: [0, 2]`, `lonely: [0, 2]`, `next: [0, 0]`.

- [ ] **Step 1:** Before moving anything, write a test that hashes `JSON.stringify(generateVillageWorld(s))` for seeds 1-3 against hashes taken from the code as it is.
- [ ] **Step 2:** Move the functions; the hash test passes.
- [ ] **Step 3:** Failing test: church, lodge and lonely house drawn alone at (60, 60) with doors to each of the four sides; every container and every `spots` place is reached by `findHumanPath` from 1.6 m in front of the door.
- [ ] **Step 4:** Draw them. A building higher than 3.5 m must keep a body's way through its door; check `computeBuildingVox` for what `height` does before choosing 6. Prop looks `pew`, `altar` are named here and drawn in Task 9.
- [ ] **Step 5:** `node --test test/town.test.js` passes; delete the hash test (Task 4 changes the layout on purpose). Commit: `Long time simulation: church, hunting lodge and lonely house (#4)`.

### Task 4: The village

**Files:**
- Modify: `shared/town.js` (`generateTown` anew), `shared/gardens.js`, `shared/worldgen.js` (`generateVillageWorld`), `shared/voxel.js` (`paintCells`, `makeVoxContext`), `server/World.js` (`netLayout`, water bodies), `server/path.js` (`cellEval`, `humanCell`), `client/render/world.js` (pass `lanes`), `server/longsim/Sim.js` (`TOWN_V = 4`, LURK by `b.area === 'next'`)
- Test: `test/town.test.js`, `test/longsim.test.js`

**Interfaces — produces:**
- `generateTown(rng, seed, terrain) → { buildings, paint, lanes, waters, lamps, props, trees, streets, yard, fixtures, ends }`
- `lanes: [{ kind: 'asphalt' | 'gravel', w, walk, p: [[x, z], ...] }]` (`walk`: width of the pavement each side, 0 for tracks); painted by `paintLanes(map, lanes)` in `voxel.js`, all pavements first, then the lanes over them, then `paint`.
- `waters: [{ x, z, rx, rz }]`; `World.waterAt(x, z, pad = 0) → boolean`; solid in `isSolid`, `Infinity` in both cell functions, no obstacle in `solidPointAt` or `losBlocked`.
- `streets`: `[x0, z0, x1, z1]` as today, one per stretch of a lane. `ends: [[x, z], ...]`: where the small lanes stop, for the tracks.
- `drawYard(rng, { garden, buildings, lanes }) → { garden, plot, centre }`; `drawGardens(rng, yard, { buildings, streets }) → { fixtures, trees, paint }`.
- `villageProblems(layout) → string[]`: empty when every rule below holds.

**The draw**, in this order, repeated with the next numbers of the same `rng` until `villageProblems` is empty (at most 40 times, then it throws):
1. `garden` south or north, even chance. Everything below is drawn for south and mirrored in z.
2. The common north of the home: a closed ring lane, 6-10 corners on an ellipse 90-130 × 45-80 m with every corner moved by up to 12 percent (its corners may be sharper than the 50 degrees of the open lanes, up to 65), its southern stretch level at z = -15 for at least x -28 to 28.
3. Two roads (w 6) from its west and east ends to x = ±250, a bend every 35-50 m, at most 50 degrees. Two to four small lanes (w 4): one leaves on each side of the gardens at x -44…-36 and 36…44 and runs 80-110 m south, the others go north. They end at `ends`.
4. Church and pond on the common, 4 m apart and off the lane; market and school at the outer corners of the common, the car park beside the market as today.
5. The home's row: neighbours with 5-7 m between the walls, front walls within 1 m of the home's. Both get `area: 'next'`.
6. Lots on both sides of all lanes: walk along the lane, square the house to the axis the stretch mostly follows, set its front 3 m from the lane's edge and move it back by half metres, at most to 9 m, until all of it clears every lane by 2.4 m; no lot where that fails. Density 1 to 45 m from the home, falling to 0.35 at 105 m. Within 60 m `area: 'centre'`, else `'suburb'`; four of the centre become the shops.
7. The plot, then what stands in it: hedges along two or three old property lines every 1 m, a gap of 2 m in each line; one or two sheds; 4-8 fruit trees; two to four `soil` patches. Nothing within 3 m of the home or in front of its doors.
8. Lamps, benches, bins, bus stop, hydrants, cars as today along the new lanes, 5 m off every street node.

- [ ] **Step 1: Write the failing tests** (`SEEDS` = 1…12)

```js
test('village: every seed keeps the rules, and no two gardens are alike', () => {
  const plots = new Set();
  for (const seed of SEEDS) {
    const L = generateVillageWorld(seed), bs = Object.values(L.buildings), { plot, garden } = L.yard, s = garden === 'south' ? 1 : -1;
    assert.deepEqual(villageProblems(L), []);
    assert.ok(bs.length >= 40 && bs.length <= 65, `${bs.length} buildings`);
    for (const k of ['church', 'supermarket', 'school', 'bakery', 'pharmacy', 'hardware', 'police']) assert.equal(bs.filter((b) => b.kind === k).length, 1, k);
    assert.equal(bs.filter((b) => b.area === 'next').length, 2);
    for (const b of bs) if (b.id !== 'ls-home') for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
      const x = b.pos.x + dx * (b.size.w / 2 + 1.9), z = b.pos.z + dz * (b.size.d / 2 + 1.9);
      assert.ok(!insidePoly(plot, x, z), `${seed} ${b.name} stands ${x},${z} in the gardens`);
    }
    assert.ok(areaOf(clipToPlot(plot, [[-60, 6], [60, 6], [60, 60], [-60, 60]].map(([x, z]) => [x, s * z]))) >= 1000);
    plots.add(JSON.stringify(plot.map(([x, z]) => [Math.abs(x), Math.abs(z)]).sort()));
  }
  assert.equal(plots.size, SEEDS.length);
});
test('village: the same seed is the same place', () => assert.equal(JSON.stringify(generateVillageWorld(5)), JSON.stringify(generateVillageWorld(5))));
test('village: water is walked round and seen across', () => { /* the pond's middle */
  assert.ok(w.waterAt(p.x, p.z) && w.isSolid(p.x, p.z) && !w.losBlocked(p.x - p.rx - 1, 5, p.z, p.x + p.rx + 1, 5, p.z));
});
```
  The existing test "town: … every container can be walked to" keeps its walking part for seeds 1-12 and loses the part about the ring road.
- [ ] **Step 2:** Run them, they fail.
- [ ] **Step 3:** Implement the draw and `villageProblems`. It checks: no building closer than 2.4 m to a lane, 1.2 m to another building or in water; the plot's rules from the Global Constraints; the free ways out of the gardens (at least two places at least 3 m wide where the plot's edge leads to a lane or open land, besides those beside the home); every small lane 80 m or longer; counts of kinds.
- [ ] **Step 4:** Draw three seeds as SVG into the scratchpad with a small script, look at them next to the picture in the spec, and mend what looks wrong (houses in a comb, kinks in the lanes, a common that looks like an octagon).
- [ ] **Step 5:** `node --test test/town.test.js test/longsim.test.js` passes; the boot test for old runs uses `town: 3`. Commit: `Long time simulation: a village round a common (#4)`.

### Task 5: The country

**Files:**
- Create: `shared/country.js`
- Modify: `shared/worldgen.js` (`terrain.hill`: `r` 460, `flat` 380), `shared/town.js` (its trees and farm go)
- Test: `test/town.test.js`

**Interfaces — produces:** `drawCountry(rng, village, seed, terrain) → { buildings, lanes, streets, waters, trees, paint, props, areas }`, merged into the layout by `generateVillageWorld`. `areas: [{ kind: 'forest' | 'meadow' | 'field' | 'lake', x, z, rx, rz, name }]`. Every building gets `place: 'the farm' | 'the barn' | 'the lonely house' | 'the hunting lodge'` as its `name`.

**The draw:** the land from 125 to 240 m is cut into eight sectors of 45 degrees. Lake (rx 34-44, rz 24-50), farm, lonely house and lodge each get a sector of their own that no road runs through; two or three forests (rx and rz 45-95) take others, at least one with its near edge within 130 m of the home, the lodge at the edge of one; the rest is meadow, at least two. Tracks (`gravel`, w 2.5) run from the nearest of `ends` or the nearest road corner to each place, a bend every 30-45 m, round the lake. Forest trees 2.7 m apart at least, 1000-1600 trees in all, none on lanes, fields or within 2.5 m of a building.

- [ ] **Step 1: Failing test**, seeds 1-12: each of the four buildings once; exactly one lake; 2-3 forests, one within 130 m; at least 2 meadows; `trees.length` 1000-1600; every tree, building and track node within 250 m; no tree within 1.5 m of a lane's edge; a track or road node within 12 m of every one of the four doors.
- [ ] **Step 2:** Implement, run, pass.
- [ ] **Step 3:** SVG of three whole maps to the scratchpad, look at them, mend.
- [ ] **Step 4:** Commit: `Long time simulation: forests, a lake, a farm, wild country (#4)`.

### Task 6: Long ways, home before dark

**Files:**
- Create: `server/longsim/trips.js`
- Modify: `server/longsim/{Sim,jobs,autopilot,minds,streets}.js`
- Test: `test/longsimTrips.test.js` (new)

**Interfaces — produces:**
- `tripTime(sim, h, x, z) → s` (length of the way along `streets` from h to the place and home, at 3.5 m/s times 1.15), `untilDusk(sim) → s`, `backInTime(sim, h, job) → boolean`: way out + the `work` of its steps + way home + 30 s fits into both `untilDusk` and `sim.expected()`. Always true for a place within 60 m of the home and at night (the night rules exist already).
- `freeGround(world, x, z, r = 14) → { x, z } | null`: the nearest point where a body fits, outside buildings, trees, cars and water.
- `hoursTo(sim, x, z) → number`, for the leader's report ("the hunting lodge, 1.5 hours away").

- [ ] **Step 1: Failing tests**, on the real village:
  - *There and back:* for seeds 1-12, no zombies: one person walks with the job engine from the home's door to farm, lonely house, lodge, market and school and home again, each within 3 times `tripTime`.
  - *From every side:* for seeds 1-12 and each side, one relentless zombie from `_spawn` comes within 3 m of the home's wall or of a person within `SIM.LIMIT`.
  - *Spawn and swarm:* 200 spawns a side and every gathering place: `bodyOpenAt`, not `waterAt`, not in a building.
  - *One gate to the lane:* the wall of `planOf` with only that gate, closed; a person inside gets a repair job on a trap behind the back wall, does it and is home again within 240 s.
  - *Too late:* at phase 0.70 `makeJob(loot the lodge)` answers `/dark/`, with `spec.force` it gives a job; a house 40 m away is still fine.
  - *All felled near by:* with every tree within 95 m destroyed `chop` still gives a job in the morning.
- [ ] **Step 2:** Run, they fail.
- [ ] **Step 3:** Implement. `_spawn` and the swarm's gathering place (10 m outside the plot on that side, from `plans.sideAnchor`) go through `freeGround`. `makeJob` answers `no('too far to be back before dark')` when `r.out && !spec.force && !backInTime`. The autopilot sets `force` on what scores `URGENT` or more. `chop` looks out to 240 m. `_aroundTheWall` drops a corner no body fits at and moves it with `freeGround` first; where the straight way round is blocked by houses it hands over to `streets.via`.
- [ ] **Step 4:** `loot`'s cost uses the way along the streets instead of the straight line. The leader's report names the four places outside once somebody has seen them, with `hoursTo`.
- [ ] **Step 5:** All `test/longsim*.test.js` pass. Commit: `Long time simulation: long trips, back before dark (#4)`.

### Task 7: Clearing the gardens

**Files:**
- Modify: `shared/constants.js` (`STRUCTURES.hedge: { health: 60, half: 0.5, height: 1.1 }`, `STRUCTURES.oldshed: { health: 120, half: 1.1, height: 2.2 }`), `server/longsim/{Sim,plans,jobs,autopilot,minds,prompts}.js`
- Test: `test/longsim.test.js`

**Interfaces — produces:** fixtures `garden:hedge:N`, `garden:shed:N` with `town: true, clear: true`; `Plans.blockersOf(p, half) → [structure | tree]` (hedges, sheds and garden trees standing where a piece or thing goes); job `clear` (`{ what?, where?, count = 4 }`, alias `clear the garden`, `cut the hedge`): up to four pieces side by side, 4 s each and 14 s for a shed, 1 wood a hedge piece, 6 wood and 2 nails a shed.

- [ ] **Step 1: Failing tests:** a palisade planned through a hedge line gets built, the hedge pieces on it are gone and their wood is in the stores; a bed planned on a shed the same; a fruit tree on a slot is felled first; after `new LongSim({ saved: sim.snapshot() })` cleared pieces are still gone; with 0 wood in the stores the autopilot offers `clear` before a trip to the forest; a relentless zombie with a hedge across its way reaches the house; `losBlocked` over a hedge at eye height is false.
- [ ] **Step 2:** Implement. `Plans.free` ignores `clear` things and garden trees; `MAKE.build` and `annex` put the work of `clear` (or `chop`) for `blockersOf` in front of their own steps. A shed or hedge is never `lost`, never repaired, never a reason to call a job impossible.
- [ ] **Step 3:** Pass, commit: `Long time simulation: hedges and sheds are cleared (#4)`.

### Task 8: What the models are told

**Files:**
- Modify: `server/longsim/{prompts,minds}.js`, `server/longsim/politics.js` (texts)
- Test: `test/longsimDefence.test.js`

**Interfaces — produces:** `defenceSystem(yard) → string` in place of the constant `DEFENCE_SYSTEM`; `aroundText(sim) → string`.

- [ ] **Step 1: Failing test:** for a garden north and a garden south the prompt holds the plot's corners as JSON, `the lane is on the <side> side`, `the gardens are on the <side> side`, both neighbours with their rectangles, the hedges and sheds still standing as a count, and none of `28`, `ring road`, `AREA`, `undefined`, `NaN`; its own example plan passes `checkPlan` with that yard.
- [ ] **Step 2:** Implement. `aroundText` replaces the line "AROUND: the ring road …". Say plainly that the ground beside the house is narrow (x -11 to 11) and widens behind the neighbours. The system prompt of leader and people names the common, the church and the country in one sentence each.
- [ ] **Step 3:** With the models set on `/llm`, in a throwaway container (recipe in the longsim notes): eight founding plans on four seeds. At least six pass `checkPlan`; note how many were trimmed. If fewer, mend the prompt, not the check.
- [ ] **Step 4:** Commit: `Long time simulation: the models know the village (#4)`.

### Task 9: On the page

**Files:**
- Modify: `client/render/settlement.js`, `client/render/world.js`, `client/longsim/{main,view}.js`, `client/render/textures.js` if a ground look is missing

- [ ] **Step 1:** Looks in `settlement.js`: `hedge` (leafy, irregular, 1.1 m), `oldshed`, `pew`, `altar`, `fruittree` as a fixture look only if the pine cannot be told from it (round crown; the tree entry carries `look: 'fruit'`, drawn as a second `InstancedMesh` in `trees.js`). The church gets a pitched roof and a small bell tower as a mesh on top, visual only.
- [ ] **Step 2:** Still water for `layout.waters`: one flat ellipse each, 4 cm above the ground, with a muddy rim, one shared material.
- [ ] **Step 3:** The camera's limit goes from 62 to 245 m. The ground and the trees are drawn round where the camera looks (`cam.at`), 140 m as now. Click on a place name in the log: the camera goes there, as clicking a person does now.
- [ ] **Step 4:** Check in the real page (headless Chrome recipe in the notes; `npm run dev` + server, seeds 1, 2, 3): the home from above and from the lane at eye height, the gardens, the church, the lake, the farm, night with lamps. No gaps in lanes, no z-fighting on water, nothing floating. The home may only be told from its neighbours by its people. Keep the pictures for the issue.
- [ ] **Step 5:** `npm run build` passes. Frame time zoomed in on the home within 15 percent of the old version on the same machine.
- [ ] **Step 6:** Commit: `Long time simulation: hedges, water, a church, the camera goes everywhere (#4)`.

### Task 10: As good as before, then out

**Files:**
- Modify: `CLAUDE.md`, whatever the comparison asks for; the baseline file gets the new numbers

- [ ] **Step 1:** The two measurements of Task 1 again, same seeds. Required: median of days survived and median of people alive on day 10 at most 15 percent below; mean and 99th percentile of the tick at most 20 percent above.
- [ ] **Step 2:** If survival is worse: read `--log --why` of the three worst seeds first. Allowed dials, in this order: a bug found that way, density and finds near the home, size of the plot within its range, number of dead in the centre. Not: numbers or strength of the attacks. If the spread hides the answer, run 20 seeds of both.
- [ ] **Step 3:** If the tick is slower: profile (`node --cpu-prof`), look first at `trees` being filtered as a whole list and at searches that flood.
- [ ] **Step 4:** `--why` shows no reason among the top five that is new since the baseline (nobody can get there, no place for…). One run of 20 days with `--log` is read through for people who shuttle, starve beside food or never leave the village; at least one trip to the country per run.
- [ ] **Step 5:** Rewrite in `CLAUDE.md` what is no longer true: the paragraphs *The house*, *The yard is theirs to draw*, *The town*, *Long ways*, and the numbers 22 m and 28 m. Add what cost time.
- [ ] **Step 6:** `npm test` as a whole passes. Commit, push, `scripts/deploy.sh`.
- [ ] **Step 7:** On prod: the old run is in Past with its note, Ideas are still there, a new run starts, its village is drawn, the models draw their founding plans. Report on the issue with the pictures of Task 9 and the table of Step 1.
