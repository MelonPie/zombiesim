# Upkeep of a Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Survival the survivors of a base mend what is damaged in its area and tend its gardens by themselves.

**Architecture:** `server/upkeep.js` is one more step of `tickHuman`, between `goHome` and `goToBench`, built like `server/benchwork.js`: look once a second, walk, work, give up for a minute. What is damaged is listed per base and kept for 2 s, because the health of blocks is one map for the whole world. Tended gardens carry a countdown, `s.care`.

**Tech Stack:** Node, `node --test`, plain DOM

**Spec:** `docs/superpowers/specs/2026-12-25-bases-design.md`, "Card 4, #70"

## Global Constraints

- Only for `atHome(world, h)` with `isThere(base, h)`. Horde, story, `/longsim` and crew without a base behave as before.
- 5 hp a second, no material, one person per piece; nothing destroyed is rebuilt.
- No panes, no `town` structures, no earth or pavement, nothing higher than 2.5 m over the feet.
- No piece with a zombie within 8 m of it; one that is idle without a target does not count.
- Garden: 10 s of work, due again after 120 s, yield as with a gardener, never on top of one. Nobody harvests strawberries.
- Order: repairs, gardens, benches, bed, strolling. What was begun is finished first.
- Not reachable: left alone for 60 s.
- Texts: `repairing`, `tending the garden`.
- Work on `main`, commits carry `(#70)`, never "fixes #70".

## Review Focus

- Dozens of damaged roof blocks after a rocket: the tick stays cheap and they still get to the garden (Task 1).
- The wall is gnawed through, or the placed wall taken away, while somebody mends it: no error, the hole stays, on to the next (Task 1).
- A restart in the middle of a round: a garden is not tended for hours because of an old number in the save (Task 2).
- Two people and one damaged door, or two damaged blocks side by side: they do not stand in each other or swap forever (Task 1).
- Everybody gets the whole structural message when `world.dirty` is set: mending must not send it every tick (Task 1).

---

### Task 1: Repairs

**Files:**
- Create: `server/upkeep.js`
- Modify: `server/survivorAI.js` (`tickHuman`, and the list of minds at the top), `shared/bases.js` (numbers)
- Test: `test/upkeep.test.js` (helpers `make`, `crew`, `base`, `run` as in `test/baseCrew.test.js`)

**Interfaces:**
- Produces, in `shared/bases.js`: `UPKEEP = { HP: 5, REACH: 2.5, AWAY: 8, TEND: 10, ROUND: 120, CARE: 150 }`.
- Produces, in `server/upkeep.js`: `keepUp(world, h, base, dt) -> boolean`, true while walking or working; `damagedIn(world, base) -> piece[]`; `fullHp(s) -> number`.
- `piece = { key, x, y, z, half, hp(), heal(n) }`. `key` is `v:<vkey>`, `d:<door id>` or `s:<structure id>`. `y` is the height hands go to. `hp()` is null once the piece is gone.
- `h.mend = { key, x, z, y, since, at, there, points }`, never saved. Mind: `mend`.

- [ ] **Step 1: Write failing tests**
  - `'what counts as damaged'`: a house in the area (`house: true`). In `damagedIn`: a wall block with half its health, a floor block of the house, a door with 50 hp, a placed `wall` with 100 of 300, the marker with 100 of 200. Not in it: the same outside the area, a destroyed block, a broken door, open earth, a slab of pavement, a `town` lamp, bed and prop with half their health, anything at full health.
  - `'full health'`: `fullHp` is `s.maxHp ?? STRUCTURES[type].health ?? 100`; placed things have no `maxHp`. A `garden` with 100 hp is whole.
  - `'a wall, a door and a placed wall are whole again'`: one survivor at home, all three damaged: within 180 s nothing is left in `damagedIn`, `voxHealth` has no entry for the block, door 150, wall 300, no material gone from bag or stash, a destroyed block beside is still in `world.destroyed`.
  - `'5 hp a second'`: standing at a placed wall 100 hp short, it takes 20 s, give or take 2.
  - `'one person per piece'`: two at home and one damaged door: one has mind `mend`. With two damaged pieces 6 m apart both do, with different `h.mend.key`; keys do not change before the piece is done.
  - `'not under the teeth'`: a zombie with a `target` on the other side of the wall, 3 m from the piece, not in `h.seen`: no mind `mend` and no health gained in 10 s; the zombie removed: work within 5 s. Same place, zombie idle without target: they mend.
  - `'seen'`: with a zombie in `h.seen` too far off to be fought, over 8 m from the piece: they rest.
  - `'gone meanwhile'`: block destroyed, structure deleted, each during the work: next tick without error, mind no longer `mend` within 1 s, the hole stays.
  - `'the roof'`: 60 damaged roof blocks and nothing else: nobody walks anywhere, no `humanPathBudget` used, a job at a bench in the area gets done.
  - `'shut in'`: a damaged piece inside a closed ring of `wall` structures at full health: given up after at most 3 searches, not tried again for 60 s.
  - `'few messages'`: while one wall is mended for 20 s, `world.dirty` (cleared after every tick) was set at most 12 times.
  - `'only at home'`: no work for crew without a base, with order `stay`, on a post, or in a world with `bases: false`.
  - `'called away'`: `setOrder(..., 'follow')` during the work: mind changes on the next tick; health given so far stays.
- [ ] **Step 2:** `node --test test/upkeep.test.js`, expected: FAIL (`upkeep.js` missing).
- [ ] **Step 3: Implement `damagedIn`.** Kept per base id for 2 s. Blocks from `world.voxHealth`: compare the column with the area before anything else; take those where `columnInfo(...).b` is set, `isGround` is false and `voxelMaterialAt` names a material; full is `durabilityOf` of it, and healing to full deletes the entry. Doors neither `broken` nor whole, from `world.doors`. Structures without `town`. `heal` sets `world.dirty`.
- [ ] **Step 4: Implement the place to stand**, one function for all kinds: cell centres within `half + 1.3` m of the piece, the nearest to `h` where
  - `y` is the support below `piece.y + 0.3`, and `piece.y - y` lies between -0.3 and `REACH`;
  - inside the square of a building `y` is no higher than its top floor (`floorRows`) plus 0.6, which leaves out roofs;
  - `bodyOpenAt` with `rowsY(vctx, x, y, z)`, `solids.tooNear(x, z, y, 0.35)` is false, `pastEdge(base, x, z) <= 1.9`, and nobody else's `h.mend` or `h.bench` place within 0.8 m;
  - `raycastVoxel` from 1.2 m over `y` to the piece meets that very block, or for doors and structures nothing.

  `piece.y` is the middle of a block, 1.2 m over the foot of a door, and for structures `baseOf(s)` plus half their height, 0.6 m at most (lamps and torches on walls: their own `y`). A piece without a place is barred for everybody for 60 s, at most 5 pieces are tried per look: that keeps the roof cheap.
- [ ] **Step 5: Implement `keepUp`** after `goToBench`: `LOOK_EVERY` 1 s, `PATIENCE` 40 s, let go when `h.mend.at` is older than 1 s, barred per person for 60 s when the way is `blocked` or patience ends. Nearest piece first. It returns false at once while `nearestSeen(world, h)` finds a zombie (pass it in or export it) or one is near the piece; that bars nothing. Points gather in `h.mend.points` and are given with `heal` every 10 hp and when the piece is full. Sound and swing: `swing` of `bench.js` with `{ x, y: piece.y - 1, z }`.
- [ ] **Step 6:** In `tickHuman`, after `goHome`: `if (base && isThere(base, h) && keepUp(world, h, base, dt)) return;`
- [ ] **Step 7:** `node --test test/upkeep.test.js test/baseCrew.test.js test/benchCrew.test.js test/survivor.test.js test/bedtime.test.js`, expected: PASS. Commit `Bases: their people mend what is damaged (#70)`.

### Task 2: Gardens

**Files:**
- Modify: `server/upkeep.js`, `server/World.js` (the `garden` branch of the tick, not that of `sim`)
- Test: `test/upkeep.test.js`

**Interfaces:**
- Consumes: `keepUp`, the place to stand and `UPKEEP` of Task 1.
- Produces: `s.care: number | undefined` on a garden, seconds of tending left. It counts down in the tick, is deleted at 0 and saved with the structure. A countdown and no time of day: `world.time` begins anew after a restart. `h.mend.key` is `g:<structure id>`, mind `garden`.

- [ ] **Step 1: Write failing tests**
  - `'a round'`: one garden, one at home: mind `garden` for 10 s, give or take 1, then `s.care` is 150; not at it again before 120 s have passed, but again before 150. Over 600 s `care` never runs out after the first round.
  - `'as with a gardener'`: `hunger: true`, somebody playing, a chest in the base: 3 cans after 300 s and a bit with `care`, as with a `garrison`; as many with both; one can in 200 s with neither. `growth` doubles likewise and not fourfold.
  - `'not where a gardener is posted'`: with `garrison` nobody at home goes there.
  - `'gardens before the bench'`: one survivor, a job of 500 s at a bench, one garden: it has `care` within 30 s, and the job goes on afterwards.
  - `'repairs before gardens, but what was begun is finished'`: both due: `mend` first. A wall damaged in the middle of the 10 s: the garden first.
  - `'two people, two gardens'`: they take one each.
  - `'the strawberries stay'`: a ripe crop is still ripe after a round.
  - `'after a restart'`: `snapshot()` with `care: 150`, loaded into a new world: over after 150 s.
  - `'outside a base'`, and in a world with `sim`: `care` is never set.
  - `'at night'`: somebody in bed stays there when the garden is due.
- [ ] **Step 2:** Run, expected: FAIL.
- [ ] **Step 3: Implement.** Due is a garden in the area without `garrison` and with `(s.care || 0) <= UPKEEP.CARE - UPKEEP.ROUND`. It is a piece of `half` 1.5 for the place to stand; the 8 m to a zombie hold for it as well. After `TEND` seconds beside it `s.care = UPKEEP.CARE`; interrupted, the seconds are lost. In `World.js` one `const tended = s.garrison || s.care > 0` replaces the three questions for `s.garrison` in that branch. `care` stays out of `netWorld` and sets no `dirty`. No hammering.
- [ ] **Step 4:** `node --test test/upkeep.test.js test/bases.test.js test/yard.test.js test/baseCrew.test.js`, expected: PASS. Commit `Bases: their people tend the gardens (#70)`.

### Task 3: Words, a real house, notes and deploy

**Files:**
- Modify: `client/ui/wheel.js` (`AT_BASE`), `client/survivors/main.js` (`thought`), `CLAUDE.md`
- Test: `test/wheel.test.js`, `test/upkeep.test.js`

- [ ] **Step 1: Write failing tests**
  - `doingOf({ faction: true, base: 'b', mind: 'mend' })` is `repairing`, with `garden` it is `tending the garden`.
  - `'a real house'`: Survival's `generateWorld(seed)` for seeds 7, 21 and 58, `populate: false`: marker beside a village house, every outer wall block of the first 2 m that can be damaged at half its health in one wall of the house, and its doors; two people. After 15 minutes at most a tenth of them is left (furniture may stand in the way), and nobody stood still longer than 40 s without mind `mend`, `bed` or `idle`.
- [ ] **Step 2:** Run, expected: FAIL for the words. If the real house fails, look at what is left before touching the limits: it is the place to stand that needs work.
- [ ] **Step 3: Implement** the words.
- [ ] **Step 4: Measure** a tick in that world with 2000 damaged blocks in `voxHealth`, ten people at home, against the same with `keepUp` returning false: no more than 0.5 ms on top on average.
- [ ] **Step 5:** Look at it in the real client (built server, a copy of the data): hammering at a wall from inside and outside, the cracks go away, the menu says "repairing". Take pictures.
- [ ] **Step 6:** `CLAUDE.md`, under "Bases", a few lines: who does upkeep and in which order; `fullHp`, because placed things have no `maxHp`; `s.care` is a countdown; health is given in steps of 10 because every change sends the whole structural message; a new thing in the area that must not be mended needs `town` or a line in `damagedIn`.
- [ ] **Step 7:** `npm test`, commit `Bases: words and notes for the upkeep (#70)`, push, `scripts/deploy.sh`. On prod only look, build and order nothing.
- [ ] **Step 8:** Report on the issue with the pictures and the measured time. If bug report `evrhn` is still open, #68 and #69 are on prod: mark it solved.
