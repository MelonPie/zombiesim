# Pavement slabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pavements are 10 cm slabs on blocks of earth, with kerb stones towards the road, and are dug up before the earth (#45).

**Architecture:** `shared/slabs.js` says where a slab lies and how high it makes the ground; `voxel.js` asks it for heights and
materials, `World.js` for damage. A gone or damaged slab is the key of the empty cell above the ground in the existing
`destroyed` / `voxHealth`. `client/render/slabMesh.js` cuts slabs and stones along the true lines of `covers.js`.

**Tech Stack:** node, three.js 0.169, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-24-pavement-slabs-design.md`. Read it first and look at its picture. Beside it
`...-trial.js` is the code that made the picture: geometry and numbers come from there, not its structure.

## Global Constraints

- `SLAB` 0.1 m high, `KERB` 0.15 m wide, stones 0.5 m long, `EDGING` 0.07 m wide, slab 150 hp, earth under it 60 hp.
- Format of saves and messages, `MAP_VERSION`, layouts and world generation stay. No new random numbers.
- Heights only with `+ - * /` and `Math.sqrt`: server and browser agree.
- Road blocks stay as they are. Rays, bullets and sight do not know the 10 cm.
- Server tick within 5 % of before, building a chunk within 25 %. Take both numbers BEFORE Task 1 (Survival seed 31802: 60 s of ticks with a player in the town, three runs; `_chunkMs` over the chunks round (24, -139), three runs) and put them in the first commit's message.
- Work on `main`. Commits carry `(#45)`, never "fixes" or "closes".
- #36 (water) and #46 (camera, standing up) also touch heights and may be in already: keep what they added.

## Review Focus

- A low doorway or roof next to paving: a body 10 cm higher still fits where it fitted before, for A* (`cellEval`) and for walking (Task 2).
- A paved cell under or beside a building's footprint: no slab inside, floors keep their height (Task 1).
- A world without paint or lanes (`/battle`, `/pathdebug`, story): nothing changes, no error, no cost (Task 1).
- Damaged but whole slab, then save, load and WORLD update: cracks and hp stay, `_voxHealthFracs` divides by 150 and not by a default (Task 3).
- Two chunks, or a dug cell and its neighbour: no gap and no double side (Task 4).

## Files

| File | What for |
|---|---|
| `shared/slabs.js` (new) | where a slab lies, its key, its outline and height |
| `shared/covers.js` | takes `VOXEL` from `constants.js`, or the imports go in a circle |
| `shared/voxel.js` | material, `topMaterialAt`, `supportY`, `surfaceY`, `makeVoxContext` |
| `server/World.js` | blows, blasts, undermining, loading old saves |
| `client/render/slabMesh.js` (new) | slabs, kerb and edging stones of a chunk |
| `client/render/voxelworld.js` | ground without paving, calls `slabMesh`, cracks |
| `client/render/ragdoll.js` | bodies lie on slabs |
| `test/slabs.test.js`, `test/slabs.walk.test.js`, `test/slabs.view.test.js` (new), `test/ground.test.js` | tests |

---

### Task 1: Where a slab lies, and how high

**Files:** Create `shared/slabs.js`, `test/slabs.test.js`. Modify `shared/covers.js`, `shared/voxel.js`, `test/ground.test.js`.

**Interfaces:**
- `slabKey(ci, gx, gz) -> string`: `vkey(gx, ci.tVy + 1, gz)`.
- `slabIn(vctx, ci, gx, gz) -> boolean`: cover `paving`, `ci.b` null, ground voxel at `tVy` not in `destroyed`, `slabKey` neither. The thing one digs.
- `slabField(index) -> (x, z) => null | { s, a, e, u, v }`: depth in metres inside the slab, inside the asphalt, inside from the grass edge; place along the kerb and along the edging. As in the trial, including the order of strokes. `index` is `coverIndex(paint, lanes)` of everything.
- `slabTop(vctx, ci, x, z) -> 0 | 0.1`: 0.1 where the outline (`s > 0`) covers the point and nothing removed it. In a cell that is not paved itself (a sliver over a road block) it holds while that block stands.
- `vctx.slabs`: the field, made in `makeVoxContext`; null without `paving` in paint and without `walk` in lanes.
- `columnMaterialAt`: `earth` for a cover of `paving`. `topMaterialAt`: `paving` while `slabIn`.

- [ ] **Step 1: Failing tests** in `test/slabs.test.js`. Flat ground as `strip` in `ground.test.js`, lane `{ kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0.1], [20, 0.1]] }`, `g` = ground without a slab:
  - `a step at the true line`: `groundSupportY` at x 0 is `g` at z 3.05 and `g + 0.1` at z 3.15, `g + 0.1` at z 5.05, `g` at z 5.15.
  - `a door path joins without a gap`: paint `[-1, 4, 1, 9, 'paving']`: `g + 0.1` every 5 cm from z 3.15 to 8.95.
  - `a car park cuts it`: paint `[-3, 2, 3, 12, 'asphalt']`: `g` for all z 0..12 at x 0.
  - `dug up`: with `slabKey` in `destroyed` the height is `g` in that cell and `g + 0.1` in the next; `topMaterialAt` goes from `paving` to `earth`; `solidVoxel` of the key's cell is false before and after.
  - `no block, no slab`: ground voxel in `destroyed`: height `g - 0.5`, `slabIn` false.
  - `not in houses`: every cell of every footprint in `generateWorld(31802)` and `generateVillageWorld(5)`: `slabIn` false.
  - `nothing painted`: `vctx.slabs` is null and heights equal the ones before.
  - `the same everywhere`: Survival 31802 and 7, village 5, horde 7331: for all paved cells whose middle is more than 0.36 m inside, the height at the middle is ground + 0.1; for asphalt cells more than 0.36 m inside the road, + 0.
  - In `ground.test.js`: the material under paving is now `earth`; the test of hits moves to Task 3.
- [ ] **Step 2:** `node --test test/slabs.test.js`, expected: FAIL, module not found.
- [ ] **Step 3: Implement.** `supportY` and `surfaceY` add `slabTop` only when the voxel found is the ground voxel (`gy === ci.tVy`). `slabTop` returns at once without `vctx.slabs`. Per cell keep one of three answers in a Map on `vctx.slabs`, worked out on first use: outside, wholly inside (all four corners and the middle deeper than 0.36 m), border; only a border cell asks the field. What is dug is never kept there.
- [ ] **Step 4:** `node --test test/slabs.test.js test/ground.test.js test/covers.test.js test/core.test.js` passes.
- [ ] **Step 5: Commit** `Pavements are 10 cm higher (#45)`.

### Task 2: Everybody gets over it

**Files:** Create `test/slabs.walk.test.js`. Modify what fails: likely `server/path.js` (`cellEval`), `client/render/ragdoll.js`, `test/cars.test.js`.

**Interfaces:** Consumes Task 1. The ragdoll gets the height as a function `slab(x, z) -> 0 | 0.1` beside its `solid`.

- [ ] **Step 1: Tests** in a real `World` with the layout of Survival 31802, `populate: false`:
  - `over the kerb and back`: a player with move input from (24, -141) to (24, -137) and back, walking, sprinting and crouched; a zombie and a survivor sent the same way with a target. Each arrives, with no tick in which they want to move and get on by less than half a step; `y` follows the ground within 0.02 once they stand.
  - `crawling`: the same for a zombie with `crawl`.
  - `into every house`: for all doors of houses with a door path, `findPath` and `findHumanPath` from the road to a metre behind the door cost no more than 1 s above what they cost with `vctx.slabs = null`, and a zombie gets in.
  - `things stand on it`: every lamp, bench and bus stop on paving has `baseOf` = ground + 0.1; cars on the road are where they were.
  - `the dead lie on it`: in `ragdoll.test.js`, a body dropped on a slab comes to rest with its pelvis 0.1 higher than on the ground, within 0.03.
- [ ] **Step 2:** `node --test test/slabs.walk.test.js test/ragdoll.test.js`; note what fails.
- [ ] **Step 3: Fix** at the place that is wrong. Rows of a body are counted from the ground voxel, not from the slab: subtract `slabTop` before dividing by `V`. In `_collide` the slab is one more box per cell, from the top of the ground voxel, 0.1 high.
- [ ] **Step 4:** in parallel, a process each: `node --test` for `path floors cars seats solids`, `survival town horde`, `animals alarm door glass.walk`, `longsim longsimTrips longsimDefence`, and the two of Step 2. All pass. Where a test holds an old height, ask whether the height or the test is wrong before changing it.
- [ ] **Step 5: Commit** `Walking, driving in and falling on pavements (#45)`.

### Task 3: Digging, blasts and saves

**Files:** Modify `server/World.js`, `test/slabs.test.js`, `test/ground.test.js`.

**Interfaces:**
- `World.damageSlab(gx, gz, dmg) -> null | 'damaged' | 'broken'`, null where `slabIn` is false; sets `dirty`.
- `_damageAimedBlock` returns `${slabKey}:${result}` for a slab.

- [ ] **Step 1: Failing tests:**
  - `five blows, then two`: aiming down at a paved cell with 34 damage a blow: `damaged` four times, `broken` at the fifth with the ground voxel untouched, broken after two more. In `ground.test.js` paving is 5 that way.
  - `a weapon that may not dig` (`ground: false`) does nothing to a slab.
  - `from the side one hits the earth`: standing in a hole beside it, aiming level: the earth's hp goes down, the slab's not.
  - `undermined`: `damageVoxel` breaks the ground voxel: its slab's key is out of `voxHealth`, `slabIn` false, height one block lower.
  - `a blast`: `explode` on a pavement: in the core slab and earth are gone; in the fringe `BLOCK_DAMAGE * (1 - d / CARVE_RADIUS)` goes to the slab, only the rest above its hp to the earth.
  - `saved`: one slab gone, one at 82 hp: after `snapshot()` / load both are the same, and the health message says 82 / 150 for its key.
  - `an old save`: a paved ground voxel in `voxDestroyed` has no slab; a paved ground voxel with 100 hp in `voxHealth` counts at most 60; an item, a body and a structure with a `y` between ground and ground + 0.1 over a slab are lifted onto it, those elsewhere, upstairs or in a tunnel are not; loading twice moves nothing more.
- [ ] **Step 2:** run, expected: FAIL.
- [ ] **Step 3: Implement.** A ray hits the slab when it hit the ground voxel within 1 mm of its top face. `_voxHealthFracs` knows the slab's key. `/longsim` saves by itself (`Sim.js`, near line 1290): the same lifting there. Search for every other reader of `destroyed` and `voxHealth` (`grep -rn "voxHealth\|\.destroyed" server shared client`) and make sure that none takes the key for a block.
- [ ] **Step 4:** `node --test test/slabs.test.js test/ground.test.js test/core.test.js test/water.test.js test/glass.save.test.js` passes.
- [ ] **Step 5: Commit** `The slab is dug up before the earth (#45)`.

### Task 4: The picture

**Files:** Create `client/render/slabMesh.js`, `test/slabs.view.test.js`. Modify `client/render/voxelworld.js`.

**Interfaces:**
- `buildSlabs(vctx, colAt, gx0, gz0, n) -> { tops: [[ [x, y, z], ... ]], stones: { p, n, u }, cracks: [[gx, gz, y]] }`, pure, no three.js: `colAt(gx, gz)` gives the `columnInfo`, also one cell outside.
- `stoneMaterial() -> THREE.Material`, one for all chunks.
- Consumes `slabIn`, `slabTop`, `vctx.slabs`.

- [ ] **Step 1: Failing tests** for `buildSlabs` on the straight road of Task 1:
  - `it covers what is high`: the summed area of tops and upward stones of a chunk equals the share of points (5 cm grid) with `slabTop` > 0 within 1 %, in the same four worlds as Task 1, ten chunks with a border each.
  - `closed`: in one field of 32 cells and in four of 16 the summed areas are equal within 1e-6, and every upward edge that has no partner has a side face under it.
  - `the kerb`: upward stones reach 0.15 m from the asphalt, the front faces lie on the line within 1 cm and look at the road; none along a track or country road.
  - `dug up`: a gone slab leaves four sides, nothing inside, and the neighbours' tops unchanged.
  - `a step in the ground` between two paved cells: the higher one has its side, no kerb stone on it.
- [ ] **Step 2:** run, expected: FAIL.
- [ ] **Step 3: Implement** after the trial: border cells 4 x 4, two triangles each, cut by `s`, then `a`, then `e`; other cells one square. The corner values of a cell are computed once and shared. Tops go into the `earth` bucket with layer `paving`. Stones get a mesh of their own with cast and receive shadow, disposed in `_disposeChunk`. Take the stone drawing from the trial, with a fixed seed in place of `Math.random`.
- [ ] **Step 4: The ground under it**: the mesher's `coverIndex` is made without `paving` paint and with `walk: 0`. A paved cell whose slab is gone shows bare `earth` in its whole square but for the road's part. Asphalt has a crisp edge towards what lies under a slab (in the trial it frayed, hence the tufts everywhere).
- [ ] **Step 5: Tufts**: along the foot of the kerb, up to 12 cm into the road, only where a hash of the place in 1 m steps is below 0.2, so about one metre in five. Drawn in the shader's `COLOUR` or as flat polygons 5 mm above the road, whichever adds no attribute.
- [ ] **Step 6: Cracks** of a damaged slab lie on its top (`setHealth` already marks the chunk by the key).
- [ ] **Step 7:** `node --test test/slabs.view.test.js test/blocks.view.test.js test/covers.test.js test/worldView.test.js` passes, `npx vite build` succeeds. `test/lights*.test.js` too.
- [ ] **Step 8: Commit** `Kerb stones between road and pavement (#45)`.

### Task 5: Look, measure, deploy

- [ ] **Step 1: Pictures** in the real client on a free port (`strictPort`; other ports may belong to somebody else), draw distance 44 m, `BUILD_BUDGET_MS` raised for the pictures only. Survival 31802, `window.__tod = 0.4`, camera and target as in the trial, `y` in the world is the number below plus 0.75:
  street `20, 1.7, -141.3` to `32, 0, -139`; junction `54, 2.6, -133.5` to `63, 0, -142`; driveway `-22, 1.9, -203` to `-14, -0.3, -210`; dug up `25, 1.7, -140.2` to `27, -0.2, -138.2`; close `23.4, 0.7, -140.3` to `25.5, 0, -138.8`.
  Then: night beside a lamp, a corpse half on the kerb, a bench with somebody on it, the ghost of a structure on paving, `/longsim` from above, the horde hill.
- [ ] **Step 2: Look at each** beside the spec's picture: gaps, flicker while walking, feet, wheels and lamp posts, stones at sharp corners.
- [ ] **Step 3: Measure** as in Global Constraints. Over the limit: first the cache of Task 1, then 2 x 2 in place of 4 x 4 for border cells the line crosses straight. Numbers go on the issue.
- [ ] **Step 4:** `CLAUDE.md`, a short entry "Pavements": the slab and its key, who has to ask `slabTop`, that rays do not know it.
- [ ] **Step 5:** `npm test`, everything passes. Commit, push, `scripts/deploy.sh`. On prod: walk over a kerb and dig up a slab away from anybody's base.
