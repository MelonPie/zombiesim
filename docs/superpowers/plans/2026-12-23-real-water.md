# All water is flowing voxel water — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No painted water anywhere: every pond and lake is voxel water that flows and that everybody can wade into.

**Architecture:** `terrain.basins` cuts a basin into the ground in `terrainHeight`, which server and browser share. `initWater` fills basins to a level of their own. `World` and the client treat that water like the lakes of Survival (base state derived on both sides, only changes sent).

**Tech Stack:** plain JS, three.js, `node:test`, no new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-real-water-design.md`

## Global Constraints

- `MAP_VERSION` stays 2 and `TOWN_V` stays 4. No save is reset or deleted.
- No random number is drawn that was not drawn before: basins come from the finished `waters`.
- In `terrain.js` only `+ - * /` and `Math.sqrt`: server and browser must agree to the voxel.
- Depth 1.5 m for ponds, 2.5 m for the lake of `/longsim`; the top row of water is filled `WATER.MAX - 2`.
- Work on `main`; commits end with `(#30)`, never "fixes/closes #30". Deploy only after Task 4 has passed.

## Review Focus

1. A save from before this change, both modes: loads, with full ponds. → Task 2
2. A player or a dead one in the middle of a pond or the lake: gets out again on every side. → Task 3
3. A settler plants a tree, or a player's survivor is placed, at the shore: never in the water. → Task 3
4. A player joins after a pond was drained: sees it empty. → Task 2
5. The page of `/longsim` stays open while a new run starts, or reconnects: water is right, not doubled. → Task 4

---

### Task 1: Basins in the ground, filled

**Files:** Modify `shared/terrain.js`, `shared/lakes.js`, `shared/survival.js`, `shared/worldgen.js` (`generateVillageWorld`). Create `test/water.test.js`.

**Interfaces — produces:**
- `terrain.basins: [{ x, z, rx, rz, top, depth }]`, `terrain.table: false` (`/longsim` only)
- `basinsOf(waters, depthOf, seed, terrain) -> basins` in `shared/lakes.js`; `depthOf(w) -> metres`; `top = surfaceVyTerrain` at the middle, asked before `terrain.basins` is set
- `initWater(vctx, seed, bounds)`: same signature, now fills the basins too

- [ ] **Step 1: Failing tests** in `test/water.test.js`, seeds 1 to 12, `generateWorld` (`shared/survival.js`) and `generateVillageWorld`; `flat` is `{ ...L.terrain, basins: undefined }`:

```js
test('a basin changes the ground inside its shore and nowhere else', () => {
  // every column from 3 m outside the ellipse inwards; q = ((x-w.x)/w.rx)**2 + ((z-w.z)/w.rz)**2 at its centre
  if (q >= 1) assert.equal(now, before); else assert.ok(now < before && before === basin.top);
  // neighbouring columns differ by one voxel at most
  assert.ok(Math.abs(now - next) <= 1);
  // the deepest: 3 voxels below the ground around for a pond, 5 for the lake of /longsim
});
test('the basins are full to just below the grass, and /longsim has no other water', () => {
  // each column inside: row `top` holds WATER.MAX - 2, every row from its ground up to there WATER.MAX
  // /longsim: water.size equals the sum over the basins
});
```

- [ ] **Step 2:** `node --test test/water.test.js` fails: `basins` is undefined.
- [ ] **Step 3: Implement.** At the end of `terrainHeight`, for every return path, land included: inside an ellipse (`q < 1`) `h -= V + (depth - V) * (1 - q)`, with V = 0.5 written as a constant there (`voxel.js` imports `terrain.js`). In `initWater`: skip the pass over the table when `terrain.table === false`; then per basin fill the columns whose centre is inside, leaving out buildings. Set `terrain.basins` last in both generators, `depthOf` 2.5 for the area of kind `lake` in `/longsim`, else 1.5.
- [ ] **Step 4:** `node --test test/water.test.js test/survival.test.js test/town.test.js test/map.test.js` passes. Correct the comment on `layout.waters` where it says "only a surface".
- [ ] **Step 5: Commit** `Ponds and the lake of /longsim lie in basins (#30)`

### Task 2: The server keeps, sends and saves it

**Files:** Modify `server/World.js` (`waterBase`), `server/longsim/Sim.js` (`newWorld`, `snapshot`, `_restore`), `server/longsim/manager.js` (`empty`). Test `test/water.test.js`, `test/longsim.test.js`.

**Interfaces — consumes:** Task 1. **Produces:** `World.waterBase` is set when the terrain has `land` or `basins`; `World.waterSnapshot() -> { changed, active }` and `World.restoreWater(snap)`, taken out of `snapshot`/`applySnapshot` and used by both modes; the run's save has a field `water`.

- [ ] **Step 1: Failing tests:**

```js
test('water in a basin is at rest', () => { /* both modes, seed 3 */
  assert.equal(w.waterActive.size, 0); assert.deepEqual(w.netWater(), { changed: [] });
  assert.equal(levelWater(w), false);
});
test('a pit dug beside the pond of Survival drains it, and none is lost', () => {
  // dig by adding voxels to w.destroyed and calling activateAround, as test/survival.test.js does for the lake;
  // the pit touches the shore, 4 rows deep; tickWater until waterActive is empty
  assert.ok(levelAfter < levelBefore); assert.equal(sum(w.water), before);
  // somebody who joins now: initWater plus netWater().changed equals w.water, and the pond is lower there too
});
test('saves from before have full ponds', () => {
  // Survival: snapshot() of a world, `water: { changed: [], active: [] }`; /longsim: snapshot() with `water` deleted
  assert.equal(restored.water.size, fresh.water.size);
});
test('a run of /longsim remembers its water', () => { /* drain, snapshot, restore: the same map */ });
```

- [ ] **Step 2:** They fail.
- [ ] **Step 3: Implement** the interfaces above; drop `water: false` in `Sim.js` and `manager.js`.
- [ ] **Step 4:** `node --test test/water.test.js test/longsim*.test.js test/survival.test.js` passes.
- [ ] **Step 5: Commit** `The water of /longsim is simulated, sent and saved (#30)`

### Task 3: Everybody wades, nothing is put in it

**Files:** Modify `server/World.js` (`isSolid`, comment of `waterAt`), `server/path.js:154` and `:392`, `server/longsim/jobs.js:52` and `:252`, `server/Survivor.js:182`. Test `test/water.test.js`, `test/town.test.js` ("water is walked round and seen across"), `test/longsimTrips.test.js`.

Before anything is changed, take the baseline for Step 5: `node scripts/longsim.mjs 12 --runs 6 --seed 1` on the commit before Task 1 (a second checkout in the scratchpad directory, not a branch).

- [ ] **Step 1: Failing tests:** rewrite the one in `test/town.test.js` as `water is waded through and seen across`: `waterAt` true, `isSolid` false in the middle, `losBlocked` false, and `findHumanPath` from shore to shore goes through (`r.path.some((q) => w.waterAt(q.x, q.z))`). In `test/water.test.js`:

```js
test('in and out again on every side', () => {
  // both modes, seeds 1 to 4, every basin, 16 directions: a zombie and a survivor walk with moveToward + groundEntity
  // from the middle to 2 m outside the shore (as test/survival.test.js walks), in 60 s of ticks
  assert.ok(!w.waterAt(e.x, e.z)); assert.ok(!w.buriedAt(e.x, e.y, e.z));
});
test('nothing is planted or placed in the water', () => {
  // the tree job of jobs.js with the only free ground of its search in a pond gives no place;
  // freeGround in the middle of the lake of /longsim with r = 5 is null (stays)
});
```

- [ ] **Step 2:** They fail.
- [ ] **Step 3: Implement.** Remove the three `waterAt` lines that block. Whoever looks for a place to put something asks `waterAt` itself: the three places named under Files. Go through the other callers of `bodyOpenAt`/`isSolid` in `server/longsim/` and `server/Survivor.js` once more: walking may ignore water, placing may not.
- [ ] **Step 4:** `npm test` passes.
- [ ] **Step 5: Compare** the same six runs with the baseline: days lasted, attacks, deaths. Then `noticed - t0` on a finished wall with an attack from each side, before and after. If settlements end clearly earlier (two or more of six that lived now die, or the warning is a third shorter), do not weaken the attacks and do not make water solid again: write the numbers on the issue and ask Alex.
- [ ] **Step 6: Commit** `Everybody wades through ponds and lakes (#30)`

### Task 4: On screen

**Files:** Modify `client/render/village.js` (remove `makeWater`, `shore`, their materials, header comment), `client/render/world.js:7,162-165`, `client/render/voxelworld.js:333`, `client/longsim/main.js`, `CLAUDE.md`. Test `test/water.test.js`.

- [ ] **Step 1: Failing test** `no painted water`: the sources of `client/render/village.js` and `client/render/world.js` do not contain `makeWater`.
- [ ] **Step 2: Implement.**
  - The mesher only looks for water up to `max(ci.topVy, WATER_TOP_VY)`; inside a basin `topVy` is its bed, so nothing would be drawn. The upper end is now also the highest `top` of `vctx.terrain.basins`, worked out once in the constructor.
  - `client/longsim/main.js`: `worldView.setWater(m.water)` in WELCOME after `buildLayout`, and a handler `S2C.WATER` as in `client/main.js:230`. `setWater` clears first, so a reconnect does not double it.
  - The bed at the shore is grass today; leave it unless it looks wrong on the screenshots.
- [ ] **Step 3:** `npm test` and `npm run build` pass.
- [ ] **Step 4: Look at it** in the real client (headless puppeteer): the pond in Survival from the shore and from inside, by day; pond and lake in `/longsim`; the console without errors. In Survival dig beside the pond and see it run out. Reload `/longsim` and compare.
- [ ] **Step 5: `CLAUDE.md`:** under Survival's map "the village pond is in `layout.waters`, a surface like those of `/longsim`", under *The country* "Water is `layout.waters`, ellipses solid for everybody ... nothing to do with the voxel water", and "in a house or the lake": replace with basins, `terrain.table`, that `waterAt` is only for placing, and that a new pond needs level ground.
- [ ] **Step 6: Before deploying,** copy `run.json` of the running settlement from prod (reading only), restore it headless and let it run for a day: no exception, everybody still where they were, ponds full.
- [ ] **Step 7: Commit** `No painted water any more (#30)`, `scripts/deploy.sh`, look at both pages on prod, check that the settlement went on, then mark report `5wmf8` solved with a description (`scripts/reports.mjs solve`, see CLAUDE.md).
