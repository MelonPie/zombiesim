# Glass windows and glass as a building block — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The windows of the houses have panes that break, and players can build panes to any shape.

**Architecture:** Glass is a layer of its own on the voxel grid, kept in the voxel context (`vctx.glass`) on both sides. The panes of the houses follow from the building, only differences are stored, saved and sent. `shared/glass.js` answers every question about it, `server/glass.js` breaks and places, the chunk mesher draws.

**Tech Stack:** plain JS, three.js, `node:test`, no new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-glass-windows-design.md`

## Global Constraints

- `MAP_VERSION` and `TOWN_V` stay as they are. No save is reset or deleted.
- No generator draws a random number it did not draw before. What is broken at the start is a hash of seed and place.
- No glass at the start: fortress, `/battle`, story, `test/oldTown.js`, a `/longsim` run saved without glass.
- `losBlocked`, `solidPointAt`, `raycastVoxel` and `shotBlocked` do not know glass. Sight and aim stay as they are.
- `isSolid` runs thousands of times a tick: no allocation and no string key in a column without glass.
- `glass` is not in `MATERIALS`. A pane costs `{ glass: 1 }`.
- Existing tests keep their assertions.
- #24, #30 and #34 change `isSolid`, `path.js` and the mesher as well. Line numbers here may be off: go by names.
- Work on `main`; commits end with `(#33)`, never "fixes/closes #33". Deploy only after Task 7 has passed.

## Review Focus

1. Somebody stands right behind a window and shoots: the pane is between eye and muzzle, and must break too. → Task 2
2. A zombie has eaten the sill and the panes above are left: it finishes and gets in. → Task 4
3. A player jumps over a low pane and lands in its cell: walks out again. → Task 3
4. The wall round a window is blown away: no pane hangs in the air. → Task 2
5. A player joins, or reloads, after windows were broken and built: sees the same glass as everybody. → Task 5

---

### Task 1: What glass is and where

**Files:** Create `shared/glass.js`, `test/glass.test.js`. Modify `shared/voxel.js`, `shared/townBuildings.js`, `shared/worldgen.js`.

**Interfaces — produces:**
- `voxel.js`: `windowCell(b, gx, gy, gz) -> 'x' | 'z' | null`, the axis the wall runs along; `buildingMaterialAt` uses it for its window gap. `makeVoxContext` returns `glass: makeGlass()` as well.
- `b.glass: true` on every building of `townBuilding` and on `ls-home`
- `glass.js`: `CLEARED = 0`, `INTACT = 1`, `BROKEN = 2`
  - `makeGlass() -> { slots: Map<vkey, { axis, state }>, cols }`; `cols` is a set of numeric column keys
  - `setSlot(vctx, gx, gy, gz, axis, state)`: the only way anything is written; `clearGlass(vctx)`
  - `slotAt(vctx, gx, gy, gz) -> { axis, state } | null`: null where there is none or it is cleared
  - `mayHaveGlass(vctx, gx, gz) -> boolean`: the cheap no
  - `glassSolid(vctx, x, z, yFeet, yHead) -> boolean`: an intact pane in that cell overlaps the span
  - `panesOn(vctx, ax, ay, az, bx, by, bz) -> [{ gx, gy, gz, axis, state, t }]`: slots the segment crosses at the plane in the middle of their cell, nearest first, broken ones included; `intactOn(...)`: only the intact ones
  - `held(vctx, gx, gy, gz) -> boolean`
  - `slotsIn(vctx, gx0, gz0, size) -> [{ gx, gy, gz, axis, state }]`
  - `frameSides(vctx, slot) -> { lo, hi, down, up }`: true where a frame belongs
  - `placeSpot(vctx, gx, gz, floorY, axis) -> { gx, gy, gz, axis } | null`

- [ ] **Step 1: Failing tests** in `test/glass.test.js`. `W` is a small world: one `townBuilding`-like house 10 x 8 m with `windows: true, glass: true` on flat ground; `ruin` its seed-made damage switched off by setting every slot intact.

```js
test('the houses have panes in every window gap, and nothing else changed', () => {
  // seeds 1..12 of generateWorld, generateHordeWorld, generateVillageWorld
  // every cell with windowCell && b.glass outside a door gap: a slot with that axis; no slot in the fortress
  // 20..30 % of all windows have a pane that is not intact; half of those (40..60 %) have none intact, the others 1 to 3 broken
  // buildings without `glass`, containers, trees, doors, lamps, props: deepEqual to the layout made with `glass` stripped
});
test('frames: outside only', () => {
  // one pane alone: all four sides. A 2 x 3 window: 10 sides in all, none between two panes
  // a broken pane still counts as neighbour, a cleared one does not
  // an L of three panes in one line: 8 sides. Two panes at a corner (axis x and z): four sides each
});
test('a segment crosses exactly the panes on its line', () => {
  // straight through a window: 1. Along the wall beside it: 0. Diagonally through a corner of two fronts: 2, nearest first
  // ending 1 cm before the plane: 0
});
test('held by wall, floor or glass in the same line', () => {
  // window: held. Free pane on the ground: held; the one on top of it: held; that one after the lower is cleared: not
  // on a pane that runs across: not held. Over a broken frame: held
});
test('where the next pane goes', () => {
  // open ground: rows floor+0, +1 ... +5, then null
  // window cell: broken pane first, then the lowest cleared row; axis along the wall whatever was asked
  // both intact, a doorway, a solid column, a cell whose slot runs across: null
});
```

- [ ] **Step 2:** `node --test test/glass.test.js` fails: `shared/glass.js` does not exist.
- [ ] **Step 3: Implement.** Decisions the tests leave open:
  - `slotAt`: `glass.slots` first, else the building at the cell if `b.glass`, `windowCell` and no door gap column of `v.doors` on that wall up to `DOOR_HEIGHT_K`.
  - Broken from the start: hash of `vctx.seed`, wall, window number and storey; under 0.25 it is a damaged window, a second hash says all six or one to three, a third which. Keep the result per building in a `WeakMap` keyed by the building, not by seed alone.
  - `held`: flood over slots of the same axis in the same plane, neighbours along the line, above and below; true at the first solid voxel beside, above or below one of them.
  - `placeSpot`: rows from `Math.round(floorY / V)` to 5 above. In a wall line (`perimeterColumn`) the gap may be a window or a hole broken into the wall. Everywhere the cell must not be solid and the pane would have to be `held`.
- [ ] **Step 4:** `node --test test/glass.test.js test/survival.test.js test/town.test.js test/horde.test.js` passes.
- [ ] **Step 5: Commit** `Glass: which windows have panes, where a frame goes, what holds a pane (#33)`

---

### Task 2: Glass breaks

**Files:** Create `server/glass.js`. Modify `server/World.js` (`spawnProjectile`, `tickProjectiles`, `tickStructures`, `explode`, `damageVoxel`, `handleAttack`, `_torchSpot`), `server/Zombie.js` (the bite), `server/survivorAI.js` (`swing`). Test `test/glass.break.test.js`.

**Interfaces — consumes:** Task 1. **Produces**, in `server/glass.js`:
- `breakPanes(world, slots) -> number`: intact ones become `BROKEN`; sets `world.dirty`; one event for the call, `{ kind: 'glassBreak', x, y, z, n, at: [[x, y, z, axis], ...] }` with at most 12 in `at`
- `clearFrame(world, slot)`: `CLEARED`, then `settle` on its neighbours
- `settle(world, gx, gy, gz)`: slots beside, above and below that cell that are no longer `held` are cleared, all that hung on them too; intact ones count into one `glassBreak`
- `smash(world, a, b) -> boolean`: breaks the nearest intact pane between two points `{ x, y, z }`

- [ ] **Step 1: Failing tests**, in a world with one glazed house, all intact:

```js
test('a bullet breaks the pane on its line, only that, and hits the zombie behind as hard as without glass');
test('arrow, rocket and grenade fly on; the rocket goes off at the wall behind, not at the pane');
test('the pane between eye and muzzle breaks too');      // shooter 0.3 m behind the pane
test('a tower breaks what is on its line when it fires');
test('a survivor shoots out of a glazed window as it does without glass');
test('a bite, a blow and a survivor\'s swing stop at glass, the second one lands');
  // after the first: target.hp unchanged, that pane BROKEN; after the next cooldown: hp lower
test('a blow at glass with nobody there breaks it, the next clears the frame, the third chips the wall behind');
  // for fists, bat and pickaxe alike; whoever stands behind an empty frame is hit, the frame stays
test('a blast breaks panes within EXPLOSION.RADIUS and none beyond');
test('no pane hangs in the air');                         // every voxel round a window broken, one after the other: at the end no slot is left
test('no torch hangs on glass or through it');
test('a pane that breaks calls nobody');                  // no noise(), no zombie changes its state
```

- [ ] **Step 2:** `node --test test/glass.break.test.js` fails.
- [ ] **Step 3: Implement.**
  - Shots: `breakPanes(intactOn(from, to))` for the way flown this tick, `to` being the impact if there is one. In `spawnProjectile` the same from the owner's eye to the starting point.
  - Hands: only where `losBlocked` says free, then `smash`; it uses up the attack cooldown. The player's blow goes over `msg.origin` / `msg.dir` with the reach of `_damageAimedBlock`; it comes before the torch and pickaxe branches, and only if the slot is nearer than the target or voxel. An empty frame gives way to a target, not to a voxel.
  - `damageVoxel` calls `settle` when it returns `'broken'`.
- [ ] **Step 4:** `node --test test/glass.break.test.js test/core.test.js test/survivor.test.js test/yard.test.js` passes.
- [ ] **Step 5: Commit** `Glass breaks: shots, blows, bites and blasts (#33)`

---

### Task 3: Glass stops bodies

**Files:** Modify `server/World.js` (`isSolid`, `_moveHoriz`). Test `test/glass.walk.test.js`.

**Interfaces — consumes:** `mayHaveGlass`, `glassSolid`. **Produces:** `isSolid` is true in a cell with an intact pane in the rows of the body: from the feet (without `y`: the ground floor), `BODY_K` rows, crawling `CRAWL_BODY_K`.

- [ ] **Step 1: Failing tests**

```js
test('nobody walks through an intact front');  // player, zombie with no target, survivor, deer: pushed at a front 3 m wide, 3 rows high, every 5 cm, from both sides
test('nor through a single row on the floor'); // lower than PLAYER.STEP
test('through a hole where a body fits, not where it does not'); // 2 x 4 broken: through; 1 x 4: not
test('who jumped into the cell of a pane walks out again');
test('people go round a front of glass, and never break one to pass'); // findHumanPath, walkTo
test('a window of the house stays as closed for bodies as before'); // sill intact, panes broken: nobody gets in
```

- [ ] **Step 2:** `node --test test/glass.walk.test.js` fails.
- [ ] **Step 3: Implement.** `_moveHoriz` asks `glassSolid` itself, over feet to head without the step, and lets go whoever is in such a cell already, as `bedAt` does. `solidSpan` stays without glass, or standing up and climbing would trap people.
- [ ] **Step 4:** `node --test test/glass.walk.test.js test/core.test.js test/cars.test.js test/animals.test.js` passes.
- [ ] **Step 5: Commit** `Glass stops bodies (#33)`

---

### Task 4: The dead and glass

**Files:** Modify `server/path.js` (`cellEval`), `server/World.js` (`zombieChew`). Test `test/glass.path.test.js`.

- [ ] **Step 1: Failing tests**

```js
test('the way into a glazed house is the way into the same house without glass');
  // 12 seeds of generateWorld, 5 houses each, doors shut, zombie on each of the four sides: same cells, same chew cells
test('with the doors of the house made of 1e5 hp it gnaws in under a window and gets in'); // sill first, panes left; under 1.25 x the time without glass
test('a box of glass, 3 x 3 m and 3 rows high, holds a zombie up for one blow'); // reaches the player inside within 6 s of touching it
test('a breach order at a wall whose windows players have glazed'); // horde fortress, all four sides, breach, tunnel and door: z.y inside, as in test/horde.test.js
```

- [ ] **Step 2:** `node --test test/glass.path.test.js` fails.
- [ ] **Step 3: Implement.**
  - `cellEval`: intact panes in the rows of the body, in the cell or in one beside it along the wall line, cost one `ZOMBIE.ATTACK_COOLDOWN` and make the cell a `chew` cell. Only when the voxels of that column have nothing left to chew; else 0.
  - `zombieChew`: if the first cell on the ray that stops the body has panes in its rows, one bite breaks these and those in the two cells beside it, and returns true. Its own cell counts as the first.
- [ ] **Step 4:** `node --test test/glass.path.test.js test/path.test.js test/horde.test.js test/battle.test.js test/floors.test.js test/survival.test.js` passes.
- [ ] **Step 5:** `node scripts/battle.mjs 24 --squad 4 --zombies 18` before and after: `lost` not higher.
- [ ] **Step 6: Commit** `The dead smash glass with one blow and choose their ways as before (#33)`

---

### Task 5: Saved, sent and placed

**Files:** Modify `server/World.js` (`netWorld`, `snapshot`, `applySnapshot`, `handlePlace`), `server/longsim/Sim.js` (constructor, `snapshot`), `client/render/world.js` (`applyWorld` part for `vox`), `shared/recipes.js`, `shared/items.js`. Test `test/glass.save.test.js`.

**Interfaces — produces:**
- `netWorld().vox.glass` and `snapshot().glass`: `[[vkey, axis, state], ...]`, all of `glass.slots`, in updates as well (like `destroyed`)
- `BUILD_RECIPES.glass = { label: 'Glass pane', cost: { glass: 1 }, structure: 'glass', footprint: { w: 0.5, d: 0.1 } }`; `msg.rot` near 0 or PI is axis `'x'`, else `'z'`
- `ITEMS.glass = { id: 'glass', name: 'Glass', category: 'material', stack: 99, color: 0xbfe3ea }`
- `clearRuins(world)` in `server/glass.js`: clears every window with a destroyed voxel touching its edge

- [ ] **Step 1: Failing tests**

```js
test('broken, built and cleared panes survive save and load, and a client that joins gets the same slots');
test('a Survival save from before glass'); // no `glass` key: nothing thrown, inventory and structures untouched, whole windows glazed, windows beside a hole empty
test('a /longsim run from before glass has none, and still none after the next save and load'); // a new run has it, both times
test('placing'); // costs 1 glass from inventory, then stash; stacks from the floor; mends a window; upstairs on the floor one stands on
test('placing refuses and costs nothing'); // no glass: cantAfford. Nothing holds it, a doorway, a body or a structure in the cell: placeBlocked
test('nobody starts with glass'); // starting gear and god mode as before
test('glass turns up'); // 2000 rolls each of cupboard, fridge, shelf, cooler, car: 2 to 4 at a time, in 10..25 % of the entries
```

- [ ] **Step 2:** `node --test test/glass.save.test.js` fails.
- [ ] **Step 3: Implement.** `handlePlace` branches to `placeGlass(world, h, x, z, rot)` in `server/glass.js` before anything else of it, with the same events. The floor comes from `glassFloor(vctx, body, x, z) -> y`, new in `shared/glass.js`: that of the building at the cell on the storey nearest to the player's feet, else `floorFor`, else the ground. In `Sim.js` a saved run without a `glass` key drops `b.glass` from all buildings right after the world is made, so that `netLayout` tells the page the same; it writes no `glass` key again. The client writes only through `setSlot` and marks the changed keys dirty.
- [ ] **Step 4:** `node --test test/glass.save.test.js test/longsim.test.js test/search.test.js test/hunting.test.js test/yard.test.js` passes.
- [ ] **Step 5: Commit** `Glass is saved, sent, found and built (#33)`

---

### Task 6: What one sees and hears

**Files:** Modify `client/render/voxelworld.js`, `client/game/building.js`, `client/render/assets.js`, `client/main.js`, `client/audio/sfx.js`. Create `client/render/glass.js`. Test `test/glass.view.test.js`.

**Interfaces — produces**, in `client/render/glass.js`:
- `buildGlass(vctx, gx0, gz0, size, skip) -> { panes, frames }`: position and normal arrays (or null); `skip(gx, gy, gz)` is the cutaway of the mesher
- `glassMaterials() -> { pane, frame }`: pane `0xb9d6de`, opacity 0.28, `transparent`, `depthWrite: false`, both sides; frame painted wood `0xd8d2c4`, opaque. No textures.
- `splinters(scene) -> { burst(at), update(dt) }`: one `InstancedMesh` of 48 small triangles, 0.8 s, falling, reused

- [ ] **Step 1: Failing tests**, headless like `test/worldView.test.js`:

```js
test('a chunk with a window has one mesh of panes and one of frames, a chunk without glass has neither');
test('frame: 5 cm wide, 8 cm deep, pane 2 cm thick in the middle of the cell'); // from the bounding boxes
test('a broken pane has no pane, its frame and shards only on sides with a frame');
test('a window across the border of two chunks has no frame between them, and breaking one side rebuilds both');
test('the cutaway leaves out the glass of the rows it leaves out');
test('nothing is left in the scene or in memory after a chunk is dropped');
```

- [ ] **Step 2:** `node --test test/glass.view.test.js` fails.
- [ ] **Step 3: Implement.** Pane meshes neither cast nor receive shadows, `renderOrder` 1 (water has 2). `_disposeChunk` knows both. The ghost of `BuildPlacer`: for `glass` it asks `placeSpot` with `glassFloor` (Task 5) and stands at that cell and axis; `R` turns by 90 degrees; red with no spot. `glassBreak`: `sfx.glass(n)`, two or three short high tones over filtered noise, longer for more panes, and `splinters.burst(e.at)`.
- [ ] **Step 4:** `node --test test/glass.view.test.js test/worldView.test.js test/lights.test.js test/lightsShader.test.js` and `npx vite build` pass.
- [ ] **Step 5: Look at it** in the real client with headless Chrome (puppeteer-core): a street of Survival by day, a room from inside by day and at night with the flashlight, a window half broken, a front of 4 x 5 panes round a corner built in build mode, a horde house, the home of a new `/longsim` run. No lines between panes, frames sit in the wall without flicker, no errors in the console. Save the pictures and put them on the issue.
- [ ] **Step 6: Commit** `Panes, frames, shards and the sound of glass (#33)`

---

### Task 7: The whole of it

- [ ] **Step 1:** `npm test`: everything green.
- [ ] **Step 2: Tick time** in the town of Survival with the method of `docs/superpowers/plans/2026-12-23-survival-map-baseline.md`, before (`git stash` or the commit before Task 1) and after: at most 5 % slower.
- [ ] **Step 3: Nobody hangs:** twelve seeds of Survival, a player in a house, doors shut, ten of the dead from four sides, 180 s: none stays within 2 m of a pane for 20 s without breaking something.
- [ ] **Step 4: `/longsim`:** `node scripts/longsim.mjs 8 --seed N` for seeds 3, 7, 11, before and after. Days and attacks survived within the spread of the three. If it is clearly worse, write the numbers on the issue and find out why before deploying.
- [ ] **Step 5: The real saves:** copy the Survival world and `run.json` from prod and load both locally: Survival has its things, players and glass; the settlement goes on, without glass.
- [ ] **Step 6: `CLAUDE.md`:** a paragraph "Glass" after "Survival's map": where it lives, that sight and aim do not know it and hands do, that everything is written through `setSlot`, `b.glass`, the old `/longsim` run, and that a cell with glass is never priced as shut.
- [ ] **Step 7: Commit** `Docs: glass (#33)`, push, `scripts/deploy.sh`, look at prod.
- [ ] **Step 8:** Mark report `wg9le` solved with `scripts/reports.mjs solve` in the container, with one paragraph for players: houses have windows of glass, they break, and glass panes are in the build menu.
