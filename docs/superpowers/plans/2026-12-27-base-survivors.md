# Survivors of a Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Survival a survivor can be told to work at a base; they live and work there by themselves, and the marker's menu lists them.

**Architecture:** `h.homeBase` holds the id of the marker, beside `h.order`. "At home" is a base and no order, which is what idle crew are already, so benches, beds and strolling only get other limits. Everybody reads it through `homeOf(world, h)`, which clears it once the marker is gone. The state message carries it as `base`, so the menu needs no message of its own.

**Tech Stack:** Node, `node --test`, plain DOM

**Spec:** `docs/superpowers/specs/2026-12-25-bases-design.md`, "Card 3, #69". Cards #68, #70 and #76 are NOT part of this.

## Global Constraints

- Survival only (`opts.bases`). Horde, story and `/longsim` behave as before and show no new slice.
- Slice "Work at the base". Which base: the one both stand in, else their own, else the nearest to the survivor.
- "Follow me" keeps the base, every other order ends it (`stay`, `patrol`, `loot`, `guard`, and `station` in `Player.js`).
- Whoever has a base is never taken over by a player.
- At home: benches and beds inside the area only, at any distance. Without a base: within 25 m as before, those of bases too.
- They chase no further than `SURVIVOR.LEASH` (14 m) past the edge of the area.
- Player and survivor names reach the page as text nodes only.
- "Crew" in this code means AI survivors, not the groups of players of #76.
- Work on `main`, commits carry `(#69)`, never "fixes #69".

## Review Focus

- Somebody of base B is idle and nearer to a bench of base A than A's own worker: A's worker goes all the same (Task 3).
- The marker is destroyed while somebody is on the way home, in bed, at a bench of the area, or following: nobody is stuck, no error (Task 3).
- Sent home over 150 m with trees, houses and a road between, or to a marker shut in by walls: they arrive, or stroll and try again (Task 4).
- A save from before, with a `garrison` that is the id of nobody, or of somebody else by now: the post is free, no wrong person is on it (Task 2).
- The menu is open while its people die, leave or change their names to `<img onerror>`: the list follows and stays text (Task 5).

---

### Task 1: The order and the belonging

**Files:**
- Create: `server/stationed.js`
- Modify: `server/survivorAI.js` (`ORDERS`, `setOrder`, `ACTIONS.follow`), `server/Survivor.js` (`makeHuman`), `server/Player.js` (`takeOver`, `claimBody`, `rebindOnDeath`, `station`), `server/World.js` (`netState`), `shared/voicelines.js` (`BARKS`), `client/public/voice/`
- Test: `test/baseCrew.test.js` (helpers as in `test/bases.test.js` and `test/bedtime.test.js`)

**Interfaces:**
- Produces: `h.homeBase: string | null` (option `homeBase` of `makeHuman`). `homeOf(world, h) -> marker record | null`: null and `h.homeBase = null` when the structure is gone or no `base`. `chooseBase(world, player, h) -> record | null`. `atHome(world, h) -> record | null`: `homeOf` if there is no `h.order`, no `stationedStructure`, no `stationedBuilding`. State of an AI human: `base: <id>`, left out without one.

- [ ] **Step 1: Write failing tests**
  - `'the slice gives them a base'`: `setOrder(w, p, h, 'base')` is true, `h.homeBase === b.id`, `h.order === null`, event `say` with `"I'll work at the base."`, `netState()` has `base: b.id` for them and no `base` for others.
  - `'which base'`: both in B while h belongs to A gives B; standing in neither gives A; without one of their own the nearest.
  - `'without any base they say so'`: returns false, says `'There is no base to work at.'`, the order they had is still there.
  - `'only where there are bases'`: with `bases: false` returns false and says nothing.
  - `'follow keeps it, the others end it'`: `follow` keeps `homeBase`; each of `stay`, `patrol`, `loot`, `guard` and `station()` sets it to null.
  - `'the leader has left'`: following, then the leader's body loses its controller: with a base `h.order` becomes null, without one `order.type === 'stay'`.
  - `'the marker is gone'`: `w.structures.delete(b.id)`: `homeOf` is null, `h.homeBase` null, `netState` without `base`, a following one still follows.
  - `'nobody of a base is taken over'`: with one of a base first and one without second, `claimBody` and `rebindOnDeath` both return the second; with only the first, a new body, and `homeBase` of the first is unchanged.
- [ ] **Step 2:** `node --test test/baseCrew.test.js`, expected: FAIL (`stationed.js` missing).
- [ ] **Step 3: Implement.** In `setOrder` choose the base before `leavePost`, as `guard` does with its building. `claimBody` and `rebindOnDeath` share one search, `freeCrew(world)`, which skips whoever has `homeOf`. `takeOver` sets `homeBase: null`.
- [ ] **Step 4:** Add both sentences to `BARKS`, run `node scripts/voice-lines.mjs` (it is installed in `tools/voice`), check that only new files came.
- [ ] **Step 5:** `node --test test/baseCrew.test.js test/survivor.test.js test/voice.test.js test/bedtime.test.js`, expected: PASS. Commit `Bases: survivors can be told to work at one (#69)`.

### Task 2: Posts and saves

**Files:**
- Modify: `shared/bases.js`, `server/stationed.js`, `server/Player.js` (`assignStructure`), `server/World.js` (`snapshot`, `handlePlace`), `server/index.js` (the loop over `_restoreSurvivors`)
- Test: `test/baseCrew.test.js`

**Interfaces:**
- Produces: `mayStaff(base, homeId) -> boolean` in `shared/bases.js`: `base` is the base the post stands in or null; true without a `homeId` or when it is that of `base`. `restoreSurvivors(world)` in `server/stationed.js`, called by `index.js` in place of its loop. Saved survivors get `homeBase` and `post` (the `stationedStructure`).

- [ ] **Step 1: Write failing tests**
  - `'who is put on a post'`: tower inside base A with, in this order of the map, one of B, one without, one of A following somebody, one of A at home: takes A at home, then (post freed, that one gone) the one without, whose `homeBase` becomes A, then A's follower, never B's (returns false). Tower outside: only the one without, who gets no base.
  - `'taken off the post they stay'`: after `unassignStructure` the `homeBase` is unchanged.
  - `'a marker built round a manned tower'`: its gunner without a base gets the new one.
  - `'saved and loaded'`: snapshot through JSON into a new `World`, make one other human first so that ids shift, `restoreSurvivors`: bases, `order` of a follower and names are the same, `tower.garrison` is the NEW id of the gunner and their `stationedStructure` the tower.
  - `'a post from an old save'`: `garrison: 'h3'` and no `post` in any survivor, with an `h3` present: `garrison` is null.
- [ ] **Step 2:** Run, expected: FAIL.
- [ ] **Step 3: Implement.** `restoreSurvivors` first sets `garrison` of every structure to null, then makes the humans (as the loop in `index.js` does, `mags` included), then joins up `post` where the structure exists and is free. `homeBase` is saved through `homeOf`.
- [ ] **Step 4:** `node --test test/baseCrew.test.js test/bases.test.js test/startOver.server.test.js`, expected: PASS. Commit `Bases: posts go to the people of the base and survive a restart (#69)`.

### Task 3: Life in the area

**Files:**
- Modify: `server/benchwork.js` (`findBench`), `server/bedtime.js` (`freeBed`), `server/survivorAI.js` (`anchorOf`, `pickFoe`, the end of `tickHuman`)
- Test: `test/baseCrew.test.js`

**Interfaces:**
- Consumes: `homeOf`, `atHome`, `inBase`.
- Produces: `inReach(world, h, s, range) -> boolean` in `server/stationed.js`: with a base `inBase(base, s.x, s.z)`, else `dist < range`.

- [ ] **Step 1: Write failing tests**
  - `'they work at every bench of the area'`: benches at (-11, -11) and (11, 11) from the marker, both with a job: one worker finishes both; one 14 m from the marker, outside, keeps its job though it is near.
  - `'somebody of another base nearby does not keep them from it'`: the first case of Review Focus.
  - `'a bed of the area'`: at night they lie down in one 30 m from where they stand but inside, and not in a nearer one outside.
  - `'they stroll inside'`: 120 s with nothing to do, never outside the area.
  - `'they come back from a fight'`: a bat and a zombie 8 m past the edge: it is fought, afterwards they are inside again within 30 s. A zombie more than 14 m past the edge that is after nobody is not charged at.
  - `'the marker goes'`: deleted while one is in bed, one at a bench, one follows: 30 s of ticks without an error, nobody with a `homeBase`, whoever was idle has mind `idle`, `bench` or `bed`.
- [ ] **Step 2:** Run, expected: FAIL.
- [ ] **Step 3: Implement.** In `findBench` the test for `closer` uses `inReach` for the OTHER person as well, or an idle neighbour who never goes blocks the bench. `anchorOf`: after posts and orders, the base. The leash of a base is measured from its edge: `max(|dx|, |dz|) - BASE.SIZE / 2 > LEASH`. Strolling at home is `stroll(world, h, base, BASE.SIZE / 2 - 1, …)` round the marker, with the pauses of today.
- [ ] **Step 4:** `node --test test/baseCrew.test.js test/benchCrew.test.js test/bedtime.test.js test/survivor.test.js`, expected: PASS. Commit `Bases: they work, sleep and stroll in the area (#69)`.

### Task 4: The way home

**Files:**
- Create: `server/homeward.js`
- Modify: `server/survivorAI.js` (`tickHuman`: before `goToBench`)
- Test: `test/homeward.test.js`

**Interfaces:**
- Consumes: `atHome(world, h)`, `Streets` of `server/longsim/streets.js` (`new Streets(layout)`, `.via(h, tx, tz) -> {x, z} | null`), `walkTo`.
- Produces: `goHome(world, h, base, dt) -> boolean`: true while walking, `h.mind = 'home'`, at `RUN_SPEED`; false when inside the area or resting.

- [ ] **Step 1: Write failing tests**
  - `'150 m through the real map'`: `generateWorld(seed)` of Survival, `populate: false`, for seeds 7, 21 and 58: marker beside a house of the village, survivor 150 to 200 m away on free ground (once in the woods, once in the town): inside the area within 240 s.
  - `'nobody gets in'`: a marker in a closed ring of `wall` structures wider than the area: over 120 s mind is `home` and `idle` in turn; a gap opened then, inside within 90 s.
  - `'no road'`: a layout without `streets`, 100 m of open ground: arrives.
  - `'the way is given up at once'`: `follow` or the marker gone half way: mind is no longer `home` on the next tick.
- [ ] **Step 2:** Run, expected: FAIL.
- [ ] **Step 3: Implement.** Three stages, chosen every tick:
  1. Next aim: `streets.via(h, base.x, base.z)` while the marker is over 30 m away, else the marker itself. The net is made once per world and kept on it (`world.roads`), only when the layout has `streets`; there are no gates here.
  2. An aim more than 50 m off is beyond the path search: walk to the point 40 m along the line to it, turned by 0, ±30°, ±60° until `bodyOpenAt` finds a free spot. Keep the spot until it is reached (2 m) or `nav.blocked`, then the next turn.
  3. No metre nearer to the current aim in 20 s: return false for 20 s (they stroll where they are), then begin anew.
- [ ] **Step 4:** Run, expected: PASS. Then the tick: ten people walking home at once in the Survival world, compare the time of a tick with ten strolling; no more than 1 ms on top on average. Commit `Bases: whoever is sent home finds the way from afar (#69)`.

### Task 5: Wheel, tower panel and the list

**Files:**
- Modify: `client/ui/wheel.js`, `client/ui/basePanel.js`, `client/ui/towerPopup.js`, `client/main.js` (`openWheel`, `refreshBase`, `surveySurvivors`), `client/ui/styles.css`
- Test: `test/basePanel.test.js`, `test/wheel.test.js` (new, for `doingOf` and `optionsFor`)

**Interfaces:**
- Consumes: `base` in the state, `mayStaff`, `baseAt`.
- Produces: `doingOf(data) -> string` and `optionsFor(data, bases) -> option[]`, exported from `wheel.js`; `BasePanel.people(list)` with `list: [{ name, hp, maxHp, doing, away }]`; `TowerPanel` calls `getAvailableCount(record)`.

- [ ] **Step 1: Write failing tests**
  - `optionsFor`: with bases the crew's options end in `{ id: 'base', label: 'Work at the base', icon: '🔨' }` after `bag`, so the number keys of the others stay; without bases as today; a stranger has only `join`.
  - `doingOf`: `follow` is `following`; a base and mind `idle` is `at the base`, `home` is `on the way home`, `bed` is `in bed`, `bench` is `working at the bench`; everything else as today.
  - `people`: a row reads `Greta · 80 / 100 · working at the bench`; `away: true` reads `away` in place of the doing and comes last, otherwise by name; empty shows `Nobody works here yet`; the heading is `Survivors (2)`; an unchanged list makes no new nodes; a name `<img src=x onerror=1>` is `textContent` (the test page throws on `innerHTML`); the name being typed is untouched.
- [ ] **Step 2:** Run, expected: FAIL.
- [ ] **Step 3: Implement.** `away` is `order === 'follow'`. The slice is `active` when `data.base` is set and there is no order. `refreshBase` gathers everybody in `entityView.humans` whose `data.base` is the id of the open marker and who is not `controlled`. In the panel somebody at a post reads `manning a tower` or `tending the garden`, by the type of the structure. The list scrolls above 8 rows.
- [ ] **Step 4:** Count for the tower panel: faction, not controlled, no `tower`, and `mayStaff(baseAt(all structures, record.x, record.z), data.base)`.
- [ ] **Step 5:** `node --test test/basePanel.test.js test/wheel.test.js`, expected: PASS. Look at it in the real client (built server, copy of the data): seven slices are readable, the labels do not touch, menu with none, two and ten people. Commit `Bases: the marker's menu lists its people (#69)`.

### Task 6: Notes and deploy

- [ ] **Step 1:** `CLAUDE.md`, under "Bases": `h.homeBase` is no order; read it through `homeOf` only; a new order has to say whether it ends it; people of a base are never taken over; posts are joined up on loading; "nobody belongs to a base until #69" goes. Under "Player chat"/"Survivors" nothing.
- [ ] **Step 2:** `npm test`, commit, push, `scripts/deploy.sh`. On prod only look: slice and menu are there. Give no orders and build nothing, that is Alex's world.
- [ ] **Step 3:** Report on the issue with pictures of wheel and menu. Say that posts whose keeper was not found are free now and have to be assigned once more. Leave bug report `evrhn` open until #68 is on prod too; if it already is, mark it solved.
