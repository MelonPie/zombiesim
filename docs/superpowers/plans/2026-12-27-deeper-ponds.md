# Deeper Ponds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Survival's pond is 3 m deep with a flat bed, and ponds and lakes of Survival and `/longsim` have a bed of dirt.

**Architecture:** A basin may carry a `bank` (metres down per metre from the shore), which `basinHeight` turns into shelf, slope
and flat bed. The dirt is only a picture: a cover worked out from the ellipses of basins and lakes, laid under roads and paint.

**Tech Stack:** plain node (`node --test`), three.js client.

**Spec:** `docs/superpowers/specs/2026-12-27-deeper-ponds-design.md`

## Global Constraints

- Only `+ - * /` and `Math.sqrt` in `shared/terrain.js`.
- `MAP_VERSION` and `TOWN_V` are not raised.
- Lakes and the pond of `/longsim` keep their depth. No new texture layer.
- Commits carry `(#73)`, never "fixes" or "closes".

## Review Focus

- A save whose pond was drained, or with a pit beside it: the new deeper water must not stand like a wall beside the hole (Task 1).
- Something dropped in the pond before must not float over the new bed (Task 1).
- Digging in the bed or in the strip must not bring grass to light (Task 2).
- A road or painted field near a shore keeps its look (Task 2).
- Chunk borders across a pond: no seam in the dirt (Task 2).

---

### Task 1: The pond is deeper

**Files:**
- Modify: `shared/terrain.js` (`basinHeight` and the comment over it), `shared/lakes.js` (`basinsOf`), `shared/survival.js:165`,
  `server/World.js` (`waterSnapshot`, `restoreWater`)
- Test: `test/water.test.js`, `test/swim.test.js`

**Interfaces:**
- Produces: `basinsOf(waters, depthOf, seed, terrain, bank)`; with `bank` given every basin carries `bank`, without it the key
  is missing and the bowl is as before.

- [ ] **Step 1: Change the tests.**
  - `a basin changes the ground inside its shore and nowhere else`: the deepest row is 6 for survival, 3 for the pond and 5 for
    the lake of `/longsim`. Its rule of one row between neighbours stays as it is.
  - New, `the pond of Survival has a flat bed`: for the twelve seeds at least 9 columns of the pond lie at `b.top - 6`, and along the
    shorter axis these span at least 2.5 m.
  - `a zombie on the bottom gets hold of a swimmer`: run it for `pool(5, 5)` and `pool(6, 6)`.
  - New, `a save with the flat pond and a pit beside it`: a snapshot of survival 3 with `voxDestroyed` = the `pit(...)` cells and
    `water: { changed: [], active: [], basins: 1 }`; after `applySnapshot` `waterActive.size > 0`, and after `settle`
    `levelOf` is more than 100 below that of a fresh world. The same snapshot without the pit: `waterActive.size === 0`.
  - New, `what lay on the old bed comes down`: a dropped item in the middle of the pond with `y = (b.top - 2) * V + 0.3` in
    the snapshot; after `applySnapshot` and one `w.tick(1 / 15)` its `y` is within 0.05 of `supportHeight(x, z, b.top * V) + 0.3`.
- [ ] **Step 2: Run** `node --test test/water.test.js test/swim.test.js`. Expected: the changed depth, the flat bed and the save fail.
- [ ] **Step 3: Implement.** In `basinHeight`, for a basin with `bank`, the part below the shore row is

  ```js
  Math.min(b.depth - ROW, b.bank * Math.max(0, (1 - Math.sqrt(q)) * Math.min(b.rx, b.rz) - ROW))
  ```

  in place of `(b.depth - ROW) * (1 - q)`. The `- ROW` is the shelf: without it the first column is two rows deep in places and
  nobody steps out. Survival passes depth 3 and bank 0.9 (at 1.0 rounding can make steps of two rows). `waterSnapshot` writes
  `basins: 2`, and `restoreWater` wakes the water around everything destroyed unless `snap.basins === 2`.
- [ ] **Step 4: Run in parallel**, all pass:
  `for f in water swim breath smooth smooth.view survival bedsWorld; do node --test test/$f.test.js > /tmp/$f.log 2>&1 & done; wait; grep -hE "^not ok|^# fail" /tmp/{water,swim,breath,smooth,smooth.view,survival,bedsWorld}.log`
  (`bedsWorld` holds hashes of the worlds: it has to pass unchanged.)
- [ ] **Step 5: Commit** `Survival's pond is 3 m deep with a flat bed (#73)`.

### Task 2: A bed of dirt

**Files:**
- Modify: `shared/covers.js`, `client/render/groundMesh.js` (`faceLayers`, `shown`, options of `buildGround`), `client/render/voxelworld.js`
- Test: `test/covers.test.js`, `test/smooth.view.test.js`

**Interfaces:**
- Produces, in `shared/covers.js`:
  - `bedOf(terrain): ((x, z) => number) | null`: metres inside the dirt, negative outside; the highest over all of `terrain.basins` and
    `terrain.land.lakes` of `(1 - Math.sqrt(q)) * Math.min(rx, rz) + 0.5`. `null` without any.
  - `withBed(cells, bed, gx0, gz0): (dx, dz) => { base, over, mark }`: wraps what `coverField` returns; `cells` itself when `bed` is null.
- `buildGround` takes one more option, `bed = null` (the function of `bedOf`).

- [ ] **Step 1: Write the failing tests.**
  - covers, `the bed of a pond is earth`: with one basin `{ x: 0, z: 0, rx: 8, rz: 5 }` the cell at the middle is
    `{ base: 'earth', over: [], mark: null }`; one 3 m outside is the plain grass; one that the border crosses has base `grass` and
    `over` of one `earth` whose `d` are the values of `bedOf` at its four corners.
  - covers, `a road over the shore stays on top`: with a lane of asphalt across it, a cell wholly on the road is as without
    the pond, and one with the edge of the road has `asphalt` as the last of `over`. Never more than two in `over`.
  - covers, `no seam in the bed`: corners shared by neighbouring cells have the same `d`, also across x or z = 0 and chunk borders.
  - smooth.view, `ponds and lakes show no grass`, for `survival 31802` and `village 5`: build the chunks over the first basin (and the first
    lake); no triangle whose three corners have `bedOf > 0.3` has the layer `grass` in `lay[0]` without `earth` above it.
    The same after destroying the top block, and the top two, of four columns in the middle and of four in the strip.
- [ ] **Step 2: Run** `node --test test/covers.test.js` and `node --test test/smooth.view.test.js`. Expected: the new ones fail.
- [ ] **Step 3: Implement.** `withBed` only touches cells whose `base` is `grass`: all four corners deeper than `REACH`: base `earth`;
  all shallower than `-REACH`: unchanged; else `earth` goes in as the first of `over`, cut to the last two. Paint and lanes keep their
  place above it. In `groundMesh.js` the two places that answer `grass` for bare earth (`faceLayers` for a dug column, `shown` for the
  column next door) answer `earth` where `bed` at the middle of that column is above 0. `voxelworld.js` keeps `this.bed =
  bedOf(vctx.terrain)` and passes it to both. `slabs.js` keeps using `coverIndex` alone.
- [ ] **Step 4: Run in parallel** `covers`, `blocks.view`, `slabs.view`, `smooth.view`, `smooth.dig` as in Task 1. All pass.
- [ ] **Step 5: Look at it** in the real client on seed 31802, by day: from the shore, under water, along the edge of a lake, and `/longsim`
  from above. The strip frays into the grass, no seams, no grass under water; swim, dive and get out on all sides.
- [ ] **Step 6: Commit** `Ponds and lakes have a bed of dirt (#73)`.

### Task 3: Notes, deploy, report

- [ ] **Step 1:** `CLAUDE.md`, under Survival's map (lakes) and Block looks: `bank` of a basin with its shelf; the bed is a cover from `bedOf`; a
  change to basins alone leaves `MAP_VERSION` as it is, but needs the next number of `basins` in the save.
- [ ] **Step 2:** All tests once (`npm test`), commit, push, `scripts/deploy.sh`.
- [ ] **Step 3:** Check on prod that no `world.<date>.json` appeared in `data/` and that the pond is deeper.
- [ ] **Step 4:** Mark report `2kv75` solved with `scripts/reports.mjs solve` in the container and one paragraph on how.
