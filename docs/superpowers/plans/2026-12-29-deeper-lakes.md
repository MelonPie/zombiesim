# Deeper Lakes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Survival's three lakes are 5 m deep with a flat bed, and the running world is kept.

**Architecture:** One line of `landHeight` gives the bed a slope and a floor instead of a bowl. Water, picture and swimming follow
from the ground. A raised `BASINS` wakes the water beside old holes.

**Tech Stack:** plain node (`node --test`), three.js client.

**Spec:** `docs/superpowers/specs/2026-12-29-deeper-lakes-design.md`

## Global Constraints

- Only `+ - * /` and `Math.sqrt` in `shared/terrain.js`.
- `MAP_VERSION` is not raised. `/longsim`, the pond and the behaviour of the dead do not change.
- Commits carry `(#85)`, never "fixes" or "closes".

## Review Focus

- A save with a hole dug in the bed of a lake: no water standing like a wall beside it (Task 1).
- Something dropped in a lake before must not float over the new bed (Task 1).
- Getting out on every side of every lake (Task 1, the shore test that exists).
- The bed looks like dirt all the way down, no grass and no seams (Task 1, `smooth.view` and `covers`, then a look in Task 2).
- A weak graphics chip looking over a lake (Task 2).

---

### Task 1: The lakes are deeper

**Files:**
- Modify: `shared/terrain.js` (`landHeight`, the `land.lakes` loop), `server/World.js:117` (`BASINS`), `CLAUDE.md`
- Test: `test/survival.test.js`, `test/water.test.js`, `test/swim.test.js`

- [ ] **Step 1: Write the tests.**
  - `test/survival.test.js`, new, `the lakes are 5 m deep with a flat bed`: for the twelve seeds and every lake of
    `terrain.land.lakes`, the deepest column has 10 rows of water (`LEVEL_VY - surfaceVyTerrain(...) === 10`), at least 60% of
    the columns with water have 4 rows or more, and no two neighbouring columns inside the ellipse differ by more than one row.
  - `test/survival.test.js`, new, `deeper lakes move nothing else`: the md5 of `JSON.stringify(generateWorld(31802))` begins with
    `e799b9e5` (taken before the change). If main has moved since, take it anew BEFORE touching `terrain.js`.
  - `test/water.test.js`, new, `a save with the shallow lakes and a hole in the bed`: survival 3, `voxDestroyed` = the 3 x 3 columns at the middle
    of a lake, rows -9 to -19, `water: { changed: [], active: [], basins: 2 }`; after `applySnapshot` `waterActive.size > 0`,
    after `settle` the sum of the water is unchanged. The same without the hole: `waterActive.size === 0`.
  - `test/water.test.js`, new, `what lay on the old bed of a lake comes down`: as `what lay on the old bed comes down`, with the item at the
    middle of a lake and `y = -4.3 + 0.3`.
  - `test/swim.test.js`, new, `deep water is a refuge from the dead, the bottom is not`: the set-up of `a zombie on the bottom gets hold of
    a swimmer` with `pool(10, 10)`. Floating for 12 s the player loses no health; with `{ crouch: true }` (dives) they are bitten.
- [ ] **Step 2: Run them.** Expected: depth, item and the save with the hole fail; layout hash and refuge pass already.
- [ ] **Step 3: Implement.** In `landHeight`, for `q < 1`:

  ```js
  h = -2 - Math.min(LAKE.DEPTH, LAKE.BANK * (1 - q) * Math.min(o.rx, o.rz));
  ```

  with `const LAKE = { DEPTH: 5, BANK: 0.5 }` beside `PAD_OUT`. The branch `q < 1.4` stays. The water reaches up to -1.5, one row over `WATER.LEVEL`,
  which makes the 10 rows of water (tried on a scratch copy). `BASINS` = 3, and its comment says that it counts for the lakes too.
- [ ] **Step 4: Run** `test/{survival,water,swim,covers,smooth.view,smooth,bedsWorld,startOver}.test.js`, then `npm test`. `survival` and `water` take
  minutes when the machine is busy: run them in parts of 3 to 5 tests, six at a time (a minute and a half in all), with `--test-name-pattern`, not with a short time limit.
- [ ] **Step 5: `CLAUDE.md`,** under "Lakes are voxel water": the lakes are 5 m deep (#85), slope and flat bed from `LAKE` in `terrain.js`; a change
  there raises `BASINS`, not `MAP_VERSION`; floating over more than 3.6 m of water one is out of reach of the dead, on purpose.
- [ ] **Step 6: Commit** `Survival's lakes are 5 m deep (#85)`.

### Task 2: It is fast enough, and looks right

- [ ] **Step 1: Measure before and after** (the commit before Task 1, and now), same machine, seed 31802, headless Chrome, at the shore of the lake at
  x -253, z 257 looking over it, and in the middle under water: time until `__dbg.arrival.phase` is `ready`, median frame time of 300 frames,
  `renderer.info.render.triangles`. Three runs each, one at a time.
- [ ] **Step 2: Judge.** Frame time or loading more than 10% worse: find out why in `_pushWaterCell` and `_shores` (`client/render/voxelworld.js`; the inside
  of the water emits no faces, so little is expected) and make it cheaper. If that does not do it, do not deploy: write the numbers on the issue as a question.
- [ ] **Step 3: Look:** screenshots of the shore, from above and from under water. Dirt down to the bed, no grass, no gaps.
- [ ] **Step 4: Try the live world:** load a copy of prod's `world.json` with the new code: no new world begins, the water comes to rest.
- [ ] **Step 5: Deploy** with `scripts/deploy.sh`, then mark report `niezh` solved with `scripts/reports.mjs solve`, saying how.
