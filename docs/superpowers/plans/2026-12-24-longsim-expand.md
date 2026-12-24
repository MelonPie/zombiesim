# The settlement takes over the house next door: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settlements of `/longsim` grow, decide together to take over a neighbour's house, wall it in, furnish it and live in both.

**Architecture:** A new `server/longsim/homes.js` knows every building of the settlement (rooms, doorways, doors, footprint, ground). `defence.js` and `plans.js` ask it instead of `homeplan.js`; the first house answers exactly as today. `politics.js` holds the vote, a new `takeover.js` the steps from the vote to moving in.

**Tech Stack:** Node (ES modules, `node --test`), three.js, vite. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-24-longsim-expand-design.md`

## Global Constraints

- Only `/longsim`. The village of a seed stays the same: no `rng()` call added or moved in `shared/`, `TOWN_V` stays 4, nothing new in the layout that is sent or saved.
- With one house every answer of `Plans` and `defence.js` is what it was: existing tests stay green unchanged, except those on the numbers for strangers.
- The running settlement on prod goes on: every new saved field has a default in `_restore`.
- No model call is awaited in a tick; votes ask models only while `minds.spare()`. `MIND.PER_HOUR` stays 260.
- Strangers: `NEWCOMER: 4`, `NEWCOMER_SHORT: 3`; `CREW_MAX` stays 14. Attacks are not touched.
- `MAX_WALL` 140 m plus 40 m per taken house. Margin beside a taken house 2 m on the outer side.
- A house can be taken with 2 m of ground beside it, 3 m behind it and room for 3 beds.
- Proposed from 7 people on, or with stores over 90 % full and no room left to add; wall share >= 0.9; no death for a day; no attack on; not within 2 days of a lost vote on that house. More than half decide.
- No night without a wall: nothing of the old ring is torn down before the new one is closed. Nobody sleeps or stores in the new house before that.
- Text of models reaches the page only as text nodes, through `line()` of `prompts.js`.
- Commits on `main`, titles end with `(#5)`, never "fixes" or "closes".
- Long runs in parallel, one process a seed, at most 8 at once: `seq 1 20 | xargs -P 8 -I{} sh -c 'node scripts/longsim.mjs 20 --seed {} --json > OUT/{}.json'`.

## Review Focus

1. The proposer, a voter or the leader dies or is banished while the models vote: the vote counts the living, nothing throws, somebody else can propose later (Task 4).
2. An attack comes while half of the new wall stands: the old ring still protects, people are at their posts, building goes on afterwards (Task 5).
3. A save from today's prod, and one from the middle of each stage, loads and goes on (Task 6).
4. The garden in the north, and a taken house on either side or on both: the same results mirrored (Tasks 1 to 3).
5. A model draws a plan that forgets the second house: refused with a sentence that says what is missing, and after its retry the plan by character is used (Task 2).

## Files

| File | What it is for |
|---|---|
| `server/longsim/homes.js` (new) | the buildings of the settlement: footprints, rooms, doorways, doors, ground, which neighbour can be taken |
| `server/longsim/takeover.js` (new) | from the won vote to moving in: stage, what is to be done now, who lives where |
| `shared/townBuildings.js` | unlisted property `areas`: every room as a rectangle in world metres |
| `shared/poly.js` | `unionOutline` |
| `server/longsim/defence.js`, `plans.js` | ask the list of buildings |
| `server/longsim/politics.js`, `minds.js`, `prompts.js` | proposing and voting, what the models are told |
| `server/longsim/autopilot.js`, `jobs.js`, `personal.js`, `panic.js`, `Sim.js` | jobs, strangers, sleeping, saving |
| `server/longsim/manager.js`, `client/longsim/main.js` | names on the map, "lives in" |
| `test/longsimExpand.test.js` (new) | all of it |

---

### Task 0: How it was before

**Files:** Create `docs/superpowers/plans/2026-12-24-longsim-expand-baseline.md`

- [ ] **Step 1:** Run seeds 1 to 20 for 20 days on the commit before Task 1 (`git archive <commit> | tar -x` into the scratchpad, link `node_modules`), as in Global Constraints. Start it in the background and go on with Task 1.
- [ ] **Step 2:** Write the table (seed, days, people on day 10, deaths) with the medians and the commit into the file. Commit.

### Task 1: The buildings of the settlement

**Files:** Create `server/longsim/homes.js`, `test/longsimExpand.test.js`; modify `shared/townBuildings.js` (end of `townBuilding`), `shared/poly.js`

**Interfaces (produces):**
- `b.areas: [{ kind, x0, z0, x1, z1 }]` on every town building, non-enumerable, made like `bedrooms`.
- `unionOutline(rects, plot) -> [[x, z], ...] | null` in `poly.js`: the outline round overlapping rectangles `{x0,z0,x1,z1}`, whole metres (rounded outwards), clockwise. Runs under 3 m are filled OUTWARDS while they stay on the plot; null if that is impossible or the rectangles do not hang together. Reuse `trace`.
- `class Homes { constructor(world, yard) }` with
  - `taken: string[]` (building ids, in the order they were taken), `take(id)`, `ids(): string[]` (`'ls-home'` first), `building(id)`
  - `footprints(extra = null) -> [{ kind, id, x0, x1, z0, z1, doors }]`: those of `footprintsOf(garden)` with `id: 'ls-home'`, plus `{ kind: 'taken', id, outer: -1 | 1, doors: [front, back] }` for each taken house and for `extra`
  - `yard(extra = null) -> { garden, plot, centre }`: without houses the very object of the layout; else its plot joined with the strip of each house: x from the inner wall to 2 m past the outer one, z from the lane line of the plot (12 m in front of the home's middle) to 3 m behind the house; `centre` = middle of the bounds, rounded
  - `rooms(id) -> { [name]: {x0,x1,z0,z1} }` for a taken house: from `areas`, a second room of a kind called `bedroom2`
  - `doorways(id) -> [[x, z]]`: `b.doorways`, the front door and the back door
  - `backDoor(id) -> { x0, x1, z, side, cells: string[] }`: 1.5 m wide in the middle of the garden wall, moved along it in half metres until no inner wall (`vox.inner`), container or structure stands within 1 m of it inside; cells as `Plans.doorCells` makes them; null if there is no such place
  - `bedRoom(id) -> number`: how many beds fit (rooms other than hall, kitchen, bathroom; along the walls, 0.95 m clear of doorways, nothing cut off from the front door)
  - `candidates() -> [{ id, number, name, beds, side }]`: `area: 'next'`, not taken, back door not null, 2 m beside, 3 m behind (no lane or pavement by `laneGap`, no building, no water), `beds >= 3`; most beds first

`bedRoom` is slow: worked out once per building and kept until something stands or falls in it.

- [ ] **Step 1: Failing tests** (seeds 1 to 12, split over `test()` blocks per seed so that they can run side by side)

```js
test('every room is a rectangle inside its house', ...)   // for all buildings with areas: x0 < x1, inside pos/size, areas.length === b.rooms.length
test('the village of a seed is the same as before', ...)  // JSON.stringify(layout) has no "areas"; sha1 of seeds 1..4 equals the values taken before the change
test('one house: the yard is the very one of the layout', ...) // homes.yard() === layout.yard
test('unionOutline', () => {
  const plot = [[-30, -12], [30, -12], [30, 40], [-30, 40]];
  assert.deepEqual(new Set(unionOutline([{ x0: -11, x1: 11, z0: -10, z1: 14 }, { x0: 8, x1: 26, z0: -10, z1: 9 }], plot).map(String)),
    new Set(['-11,-10', '26,-10', '26,9', '11,9', '11,14', '-11,14']));
  assert.equal(unionOutline([{ x0: 0, x1: 4, z0: 0, z1: 4 }, { x0: 9, x1: 14, z0: 0, z1: 4 }], plot), null);
});
test('who can be taken has ground, a back door and three beds', ...) // each candidate: 2 m strip free of laneGap < 0 and buildings; beds >= 3; back door cells are voxels of the wall
test('most villages have one', ...) // seeds 1..12: at least 9 have a candidate
```

- [ ] **Step 2:** `node --test test/longsimExpand.test.js`: fails, module missing.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Green, and `node --test test/town.test.js test/longsimGarden.test.js test/bedsWorld.test.js` too. If fewer than 9 of 12 have a candidate, find out which rule is the reason before touching the number.
- [ ] **Step 5:** Commit.

### Task 2: A plan round two houses

**Files:** Modify `server/longsim/defence.js`, `politics.js` (`planOf`), `prompts.js` (`buildingsText`, `defenceSystem`), `minds.js` (`designDefence`)

**Interfaces:**
- Consumes: `Homes.footprints`, `Homes.yard`, `unionOutline`.
- Produces: `coresOf(footprints) -> [{x0,x1,z0,z1}]`: first the home with its rooms, as `coreOf` gives today; then one per taken house: 2 m on the outer side, 3.5 in front, 3 behind, and on the inner side as far as the home's core. `maxWall(footprints) -> 140 + 40 * taken`. A plan with taken houses carries `plan.taken = footprints of kind 'taken'`, so that `perimeterOf(plan)` and saves know them; without, the field is missing. `planOf(h, sim, own, { footprints, yard } = {})`, `defenceSystem(yard, footprints)`.

- `checkPlan`: every core has to lie inside the outline (the test there is, once per core). The error names the house: `the second house and the room round it (x .. to .., z .. to ..) must be inside the outline`. Without corners: `unionOutline(cores)`, grown by a metre where the plot allows. After trimming with `clipToPlot` the cores are checked again.
- `perimeterOf`: `house()` and `doorLane` also for `plan.taken`; no bed, barrel, tower or torch in its walls or in front of its doors.
- `planOf`: draws its rectangle for the home as today, then `unionOutline([rectangle, ...cores of the taken])`; gates, traps, order by character as before. `null` only when no outline fits at all.
- Prompt: one more sentence per taken house with its x, z and doors; the example is made with the same `unionOutline`; the limit is `maxWall`.
- `designDefence`: refused answers are told the errors once (as today), then `planOf`.

- [ ] **Step 1: Failing tests**, for each candidate of seeds 1 to 12, both garden sides occurring:

```js
const o = { yard: homes.yard(id), footprints: homes.footprints(id) };
assert.ok(checkPlan({ wall: { gates: [...] } }, o).plan)               // no corners: the outline is made, all cores inside
assert.match(checkPlan(squareRaw(), o).errors[0], /second house/)      // forgot it
for (const h of sim.crew()) assert.ok(planOf(h, sim, true, o))         // everybody can draw one, checkPlan(plan) has no errors
assert.ok(perimeterOf(plan).slots.length <= 180)
// no garden, barrel, tower or small spot within 0.5 m of the taken house or in front of its doors
// both neighbours at once, where both are candidates: length <= 220
// one house: checkPlan, planOf, perimeterOf, defenceSystem deepEqual to values taken before the change (4 seeds)
```

- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** Green with `test/longsimDefence.test.js`, `test/longsimPolitics.test.js`, `test/longsimGarden.test.js`. **Step 5:** Commit.

### Task 3: `Plans` knows both houses

**Files:** Modify `server/longsim/plans.js`, `Sim.js` (`_damage`, doors shut at night, `holes`), `jobs.js` (`repair` doors, `loot` with `home`), `autopilot.js:87`, `panic.js:135`, `personal.js`

**Interfaces:**
- Consumes: `Homes`; `plan.taken`.
- Produces: `sim.homes = plans.homes: Homes`; `plans.lived: Set<id>` (houses furnished and lived in, filled by Task 5, empty here); `plans.roomsOf(id)`; `plans.houseAt(x, z) -> id | null`; `plans.shelter(n, id = 'ls-home')`; `plans.windows(side)` over all of `homes.ids()`.

- `setPlan(plan)` sets `this.yard = homes.yard()`. `rooms()` = those of the home, annexes, and of every LIVED house with the name `second house: bedroom`.
- `byDoorway`, `_roomSpots`, `_bedSpots`, `place('bed' | 'chest')` use lived houses too; the home first, kitchens, bathrooms and halls of a taken house never. `place('chest')` prefers a chest near others as today.
- `shelter(n, id)` of a taken house: free floor of its hall and rooms, away from windows, at least 4 places or the rest again.
- Every other `'ls-home'` or `HOME` in `server/longsim/` is looked at (`grep -n "ls-home\|HOME\b"`): what means "a house of ours" asks `homes.ids()`, what means the drawing of the first one stays. The list with the decision goes into the commit message.
- `annex` stays with the first house.

- [ ] **Step 1: Failing tests** on real villages with a taken house, its plan set, the ring closed (`closeRing`), the back door open and `lived` set by hand:

```js
test('every bed and chest of the second house can be walked to', ...) // place beds until none fits: >= 3; after each, plans.reachable at every room's middle, every chest and bed (besideOf)
test('nothing is put into a doorway of either house', ...)
test('its windows are posts in the house stance, and a body fits there', ...)
test('a broken front door and a hole next door are seen and repaired', ...)
test('nothing is placed there while nobody lives in it', ...)
test('one house: rooms, windows, spots and shelter as before', ...) // deepEqual against values taken before the change
```

- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** All `test/longsim*.test.js` green (one process a file, side by side). **Step 5:** Commit.

### Task 4: Proposing and voting

**Files:** Modify `server/longsim/politics.js`, `minds.js`, `prompts.js`, `personal.js` (`wishes`), `jobs.js` (`makeJob`)

**Interfaces:**
- Consumes: `homes.candidates()`.
- Produces: `politics.mayExpand() -> { house: candidate, why } | null` (all conditions of Global Constraints; `why` is `'crowded'` or `'full'`; null while a takeover or a vote is on); `politics.proposeHouse(by, why = '')`; `politics.instinctHouseVote(v, by, house) -> { who, yes, why }`; `minds.houseVote(house, by, why, voters)` (as `planVote`); `HOUSEVOTE_SYSTEM`; `sim.takeover = { id, stage: 'search', by, t }` when won; `politics.houseNo: { [id]: t }` when lost.

- With a model: `wishes()` offers `{ do: 'proposehouse' }` ("say we should take over the Webers' house next door") when `mayExpand()`; chosen, it calls `proposeHouse` and is done. Nobody asked for a whole day (`politics.mayExpandSince`): at dusk the most ambitious proposes, with or without models.
- By character: yes when `boldness * 0.4 + ambition * 0.3 + (no bed of their own ? 0.4 : 0) + 0.25 - (wall share < 1 ? 0.2 : 0) > 0.45`; the proposer always.
- Counting, relations and trust as in `propose`: only the living count, `planVote` rule applies, else MORE than half (`yes / n > 0.5`).
- Log, kind `politics`, with `{ votes }`: `Greta proposes to take over the house next door (Weber): it is too crowded here. 5 of 7 are for it. They take it.` / `... Greta is outvoted.` Memories: kind `voted` for the proposer who lost.

- [ ] **Step 1: Failing tests**

```js
test('nobody proposes with six people, an open wall, a fresh grave or during an attack', ...) // one condition at a time, mayExpand() null; all met: a candidate
test('full stores are a reason only when no room can be added', ...)
test('a won vote starts the takeover, a lost one rests for two days', ...)
test('exactly half is not enough', ...)
test('the proposer or a voter dies while the models vote', ...) // stub minds.houseVote with a promise resolved later: no throw, the dead are not counted, takeover null if the proposer is gone
test('without a model the most ambitious proposes at dusk after a day', ...)
```

- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** Green, with `longsimPolitics`, `longsimPeople`. **Step 5:** Commit.

### Task 5: From the vote to moving in

**Files:** Create `server/longsim/takeover.js`; modify `Sim.js` (one tick a second, `setPlan`), `autopilot.js`, `jobs.js` (`backdoor`, `movechest`), `politics.js`

**Interfaces:**
- Produces: `class Takeover { constructor(sim); tick(); get on(): boolean }`; `sim.takeover.stage` goes `search -> plan -> wall -> door -> furnish -> null`; `plans.lived.add(id)` on entering `furnish`.

| Stage | What is done | Over when |
|---|---|---|
| `search` | loot job for that house, score 72; reason "it is going to be ours" | no container unopened, or a day has passed |
| `plan` | the leader draws a plan with `extra = id` (`designDefence`, else `planOf`), voted on by `propose`; outvoted: again next dusk; no leader: whoever proposed the house | the plan won: `homes.take(id)` and `setPlan` in the same step |
| `wall` | the normal wall jobs | `plans.enclosed()?.inside` is true for the middle of that house AND of the home |
| `door` | job `backdoor`: `go` inside, `work` 12, cells into `destroyed` and `sim.openings`, `cutOut`, `plans.forget()`, milestone in the log | the cells are open |
| `furnish` | `lived.add(id)`, beds as needed; one chest is built there, and `movechest` carries things over while the others are over 80 % full | a bed and a chest stand there |

- While `stage` is `plan` or `wall`: nothing with a `ring:` id in `sim.obsolete` is torn down, whatever the reason in `autopilot.js` (`short`, `gone`); `short` of wood raises chopping and looting instead. A piece that is on both lines stays.
- An old piece that stands where the new plan has something is replaced only after `wall` is over.
- Jobs that have their goal in the new house before `furnish` are refused by `makeJob`, except loot, `backdoor` and building the wall.

- [ ] **Step 1: Failing tests**

```js
test('the old ring stands until the new one is closed', ...) // no wood in the stores, half of the new wall built: run propose() for everybody, no demolish of a ring: piece; plans.enclosed() stays true at the home
test('an attack in the middle of it', ...)  // half built, _startWave, 60 s: nobody throws, posts are inside the old ring, afterwards the stage is still 'wall'
test('nobody sleeps there before the wall is closed', ...)
test('the whole way in a real village', ...) // 8 people, stores filled, no attacks, seeds with a candidate (3 of them, one garden north): within 6 days stage null, lived has the id, a bed and a chest stand there, everybody can reach both
test('an outvoted plan comes again next dusk', ...)
```

- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** All `longsim*` tests green. **Step 5:** Commit.

### Task 6: Who lives where, and saving

**Files:** Modify `takeover.js`, `Sim.js` (`snapshot`, `_restore`, `_newcomer`), `jobs.js` (`sleep`, `rest`), `panic.js`

**Interfaces:**
- Produces: `h.house: id` (`'ls-home'` by default); `takeover.settle()`; saved fields `homes: { taken, lived }`, `takeover`, `person.house`, and `houseNo`, `mayExpandSince` in `politics.save()`.

- `settle()` on entering `furnish`: as many move as there are places for beds next door, but at least 2 and at most half. Of all pairs start with the strongest mutual bond, then add whoever has the highest sum of bonds to those already chosen minus that to those who stay; the leader stays in the first house. Log, kind `life`: `Otto, Ilse and Klaus move into the house next door.`
- `sleep`: a free bed in their own house, else any, else the floor of their own. `rest`, `shelter` (posts of the badly hurt, panic): their own house.
- Newcomers get the house with the free bed. A house without anybody left in it stays theirs.
- `_restore`: `homes.taken` and `lived` BEFORE `setPlan` and `_bedsRight`.

- [ ] **Step 1: Failing tests**

```js
test('friends move together, enemies apart', ...) // 8 people, two bonded pairs at 0.8, one pair at -0.8
test('each sleeps in their own house while there is a bed', ...)
test('save and load in every stage', ...) // JSON round trip per stage: same stage, taken, lived, plan, house of each; 30 s more without a throw; beds stay where they were
test('a run saved before this goes on', ...) // delete the new fields from a snapshot
```

- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** Green. **Step 5:** Commit.

### Task 7: Growing

**Files:** Modify `shared/longsimDefs.js` (`NEWCOMER`, `NEWCOMER_SHORT`), `Sim.js` (`_newcomer`), `autopilot.js` (beds)

- `_newcomer`: from `CREW` people on a free bed is asked after the food: `countOf('bed') > crew.length`. Without: `A stranger came by, but there is no bed left for anybody.`, and the next one may come an attack later (`lastNewcomer = wave - NEWCOMER + 1`; the same for food).
- `autopilot.js`: `beds === people && people < SIM.CREW_MAX`, food for 2 days, wall share >= 0.9: `add(46, { do: 'build', what: 'bed' }, 'somebody may come and need a bed')`.
- The step `beds` of a plan stays done at `beds >= people`.

- [ ] **Step 1: Failing tests:** four attacks survived with food and a bed: one more person; without a bed or food: none and the line in the log; three people: one more after 3 attacks, whatever the beds; 14 people: nobody, no spare bed.
- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** Green. **Step 5:** Commit.

### Task 8: What one sees, and what the models know

**Files:** Modify `manager.js` (`live`, `slow`), `client/longsim/main.js` (labels, person row), `minds.js` (`report`, `person`), `Sim.js` (`houseName`)

- `slow().houses[]` gets `ours: 'second house' | 'third house' | null`; the label reads `Second house (Weber)`, the first one `First house`. Buildings of the village are called by `b.name`; where that is no family name, the number.
- `live().people[]` gets `house: 'the first house' | 'the second house' | ...`, shown as `lives in the second house` once there are two. `live().run.takeover`: one line for the page, e.g. `taking over the house next door: building the wall round both`.
- `Minds.person`: `You live in the second house with Otto and Ilse.` once there are two. `report()`: the HOUSE line lists both, `annex` only for the first; during a takeover its stage in words. `houseName` says `our second house`.

- [ ] **Step 1: Failing tests** in `longsimExpand.test.js` on `pageManager()` and on `minds.person`: the texts above, and nothing of it with one house.
- [ ] **Step 2:** Fails. **Step 3:** Implement. **Step 4:** Green with `longsimView`. **Step 5:** Commit.

### Task 9: Does it hold, and out with it

- [ ] **Step 1:** The runs of Task 0 with the new code, same seeds. `--json` gets `took: day | null` and `people: most at once`. Into the baseline file beside the old numbers.
- [ ] **Step 2:** Wanted: at least 7 of 20 took a house over; the median of days survived not below the old one. Look first at `--log --kinds politics,milestone,death,trouble` of three runs that never got there: which condition of `mayExpand` or which stage held them up? Only strangers, the score of beds and the conditions of the proposal may be tuned, and both batches are run again after it, on seeds 21 to 40 as well. Not reached after three rounds: a question on the issue with the numbers, nothing deployed that lets settlements die sooner.
- [ ] **Step 3:** Time of a step with one house, old and new side by side on the same seeds: at most 10 % more.
- [ ] **Step 4:** `npm test` (its files run side by side) green, `npm run build`.
- [ ] **Step 5:** Look at it in the real client (headless puppeteer, local server with another `LONGSIM_DIR`): a settlement with both houses from above and from the lane, the labels, the panel of a person. Pictures beside the spec as `2026-12-24-longsim-expand-*.jpg`.
- [ ] **Step 6:** Load a copy of prod's `run.json` in a throwaway container and run it for a day headless: it goes on, one house, no throw.
- [ ] **Step 7:** `CLAUDE.md`, section Long time simulation: `homes.js`, `takeover.js`, the rule of the old ring, what the runs taught. Commit, push, `scripts/deploy.sh`. Then the log of the live run: it went on.

## Self-review of this plan

Spec against tasks: growing 7, deciding 4, taking over 5, who lives where 6, list of buildings 1 and 3, yard and wall 2, saves 6, page 8, proof 9. Moving away, the farm and giving a house up are not in here on purpose.
