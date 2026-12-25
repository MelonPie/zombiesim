# Crafting menu and work at the bench: implementation plan (#48)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A crafting menu that shows need, own and shared material, and an amount of work per item that players, idle crew and the settlers of `/longsim` do at the bench; at once in the horde.

**Architecture:** The job lives on the structure (`s.work`). `server/bench.js` is the only file that changes it; a player's hold, the crew (`server/benchwork.js`) and the settlers' job steps all go through its `work()`. The browser gets the benches with something on them in the state message.

**Tech stack:** node 20, `node --test`, three.js, vite, puppeteer-core (dev only).

**Spec:** `docs/superpowers/specs/2026-12-24-bench-work-design.md`, picture `2026-12-24-bench-work-menu.png` beside it (emoji stand for the item pictures).

## Global constraints
- Work: torch 8, bullets 10, arrows 10, knuckles 15, knife 15, bat 20, pickaxe 20, flashlight 20, medkit 20, grenades 25, vest 30, crossbow 40, pistol 40, rockets 40, handcart 45, rifle 60, rpg 120. Inventions: 5 per unit of material, between 20 and 60.
- 1 point a second per person, at most two people count. Count 1 to 10. Crew come from within 25 m.
- Material: own things first, then the stash. Tool rack and shed lower the price, never the work.
- Horde: no work, the item at once. Prices, the building list and building itself do not change. No new spoken line, no new order on the wheel, no zombie hears the hammering.
- No number of Survival is changed for the balance of `/longsim`.
- No Meshy credits. Work on `main`; commits carry `(#48)`, never "fixes" or "closes".

## Review focus
1. The bench falls while two people work on 5 rifles, one done: the material of four and the rifle lie on the ground, once, and nobody goes on working (task 1).
2. Whoever paid has left the game when somebody cancels: their share goes to the stash, nothing is lost (task 1).
3. Two players start a job at the same bench in the same moment: the second is told that it is taken and pays nothing (task 1).
4. A player dies, disconnects or is thrown over while holding `E`: they no longer count, the progress stays (task 2).
5. A bench nobody can walk to (upstairs, walled in): the crew give up on it and go on with their day, without a path search every tick (task 3).

## Files
| File | What for |
|---|---|
| `server/bench.js` (new) | the job on a bench: start, work, cancel, take, spill, what the browsers see |
| `server/benchwork.js` (new) | crew go to a bench and work, in the way of `bedtime.js` |
| `shared/recipes.js`, `shared/inventions.js` | `work` per recipe |
| `shared/bench.js` (new) | pure sums for server and menu: `BENCH`, `splitCost`, `mostOf`, `categoryOf` |
| `server/World.js`, `server/structMap.js`, `server/index.js`, `server/hunting.js`, `shared/protocol.js` | hooks, messages, room option |
| `client/ui/craftMenu.js` (new), `client/ui/buildMenu.js`, `client/main.js`, `client/index.html`, `client/ui/styles.css` | menu, label, keys |
| `scripts/item-icons.mjs` (new), `client/public/icons/` | pictures of the items |
| `server/longsim/{jobs,Sim,autopilot,prompts,minds}.js`, `shared/longsimDefs.js` | the settlers |
| `test/bench.test.js`, `test/benchCrew.test.js`, `test/longsimBench.test.js` (new) | |

---

### Task 1: The job on the bench

**Files:** create `shared/bench.js`, `server/bench.js`, `test/bench.test.js`; modify `shared/recipes.js`, `shared/inventions.js:86`, `server/World.js` (`handleCraft`, `_nearBench`, `netState`), `server/structMap.js`, `shared/protocol.js`, `server/index.js`.

**Interfaces, produced:**
```js
// shared/bench.js
export const BENCH = { MAX: 10, HANDS: 2, CREW_RANGE: 25 };
export const isBench = (s) => s?.type === 'bench' || s?.type === 'toolshed';
export function splitCost(cost, own, stash)        // -> { [id]: { need, own, stash, takeOwn, takeStash, short } }
export function mostOf(cost, own, stash)           // -> 0..BENCH.MAX
export function categoryOf(itemId)                 // -> 'weapons'|'ammo'|'tools'|'medicine'
// server/bench.js
export function benchAt(world, h, id)              // the structure if it is a bench within craftRange and atHand, else null
export function put(world, s, job)                 // job: { what, name, gives:[item,qty], cost, count, work, by, paid:{ own, stash } }; fills id, done:0, points:0; -> job
export function work(world, s, h, points)          // call every tick; -> 'work' | 'full' | 'none'
export function cancel(world, h, s)                // jobs[0]
export function take(world, h, s)                  // what lies there, to belt, then own inventory
export function spillBench(world, s)               // called by StructMap.delete
export function netBenches(world)                  // -> [{ id, item, name, n, count, points, work, by:[names], out:[[item,qty]] }]
```
`s.work = { jobs: [job], out: { item: qty } }`, plain JSON, absent when empty. `job` carries everything itself, so it outlives its recipe. Who works right now is NOT on `s` (it would be saved): `world.benchHands`, a Map from bench id to a Map of human id to `{ since, at }`, an entry older than 0.5 s of `world.time` does not count.
Messages: `C2S.CRAFT { recipeId, count, benchId }`, `C2S.BENCH_CANCEL { id }`, `C2S.BENCH_TAKE { id }`.
Events with `target`: `craft { item, n }`, `needBench`, `cantAfford`, `benchBusy`.

- [x] **Step 1: failing tests** in `test/bench.test.js` (world and players as in `test/hunting.test.js`):
  - `every recipe has the agreed work`: compare the whole table above with `CRAFT_RECIPES`; `install()` of an idea costing 3 units gives 20, of 8 units 40, of 30 units 60.
  - `own things first, then the stash`: 5 metal own, 14 stash, 4 wood stash, 4 nails own; start a rifle; own metal gone, stash metal 10, wood 0, nails gone; `job.paid` is `{ own: { metal: 5, nails: 4 }, stash: { metal: 4, wood: 4 } }`.
  - `nothing is handed over before the work is done`: 59 points no rifle, 60 a rifle in the belt of whoever works.
  - `two count, a third does not`: three players calling `work` for 10 s give 20 points; the third gets `'full'`.
  - `a player takes the place of a crew member`: two crew at work, a player joins: `'work'` for the player, `'full'` for the crew member who came last.
  - `progress stays`: 30 points, nobody for 60 s, still 30, saved with `snapshot()` through `JSON` into a new world: still 30.
  - `pieces come one by one`: bullets ×3: after 10 points 12 bullets, `done` 1.
  - `who gets it`: player and crew at the end: the player; two players: who began first; crew alone: `s.work.out`, and `take` empties it into the player's belt.
  - `cancel gives back what is not finished`: 3 bats, one finished, 2 paid with own, the rest from the stash. What is finished used up own things first: refund to the stash is `min(stash paid, unfinished cost)`, the rest goes to the payer. Payer gone: all to the stash.
  - `the bench falls`: once for each of explosion, zombie bite, `structures.delete`: material and finished things in `droppedItems` with the exact sums, no second time. `structures.clear()` and `applySnapshot` drop nothing.
  - `the second one is refused`: `benchBusy`, nothing paid.
  - `nonsense`: count 0, -1, 11, 1.5, 'x', missing; unknown recipe; a bench 5 m away or on another floor; a `wall` as bench: nothing changes. More than the material allows: `cantAfford`.
  - `the horde`: `new World(..., { instantCraft: true })`: `CRAFT` gives `count` items at once and leaves no `s.work`.
- [x] **Step 2:** `node --test test/bench.test.js` fails, module missing.
- [x] **Step 3: implement.** Price of a piece is `cheaper(recipe.cost, help(...))` as today, times count. `StructMap.delete` calls `this.world?.benchGone?.(s)` before removing; `World.benchGone` calls `spillBench` when `s.work` is there. Drops merge per item and use `dropSpot`, like `_reclaimStructure`; with `world.sim` they go through `sim.spill`. `netState` gets `benches` only when there are any. `makeHordeRoom` passes `instantCraft: true`. Add the three messages to `actionDetail`.
- [x] **Step 4:** the file passes, `npm test` passes (`test/yard.test.js:120` crafts at once: give it work or the option).
- [x] **Step 5:** commit `The job lies on the bench, with work per item (#48)`. Do not deploy before task 5: a client without the label cannot work.

### Task 2: A player works

**Files:** modify `server/hunting.js`, `test/bench.test.js`.
**Consumes:** `benchAt`, `work`. **Produces:** `C2S.HOLD { what: 'bench', id }`, ended with `HOLD_STOP` or by the event `holdEnd`.

- [x] **Step 1: failing tests:** hold for 5 s gives 5 points; `HOLD_STOP`, walking 5 m off, dying, `leaveContainers` (disconnect) and `downUntil` in the future each end it and keep the points; a hold where nothing is to do answers `holdEnd`; the last piece ends it with `holdEnd`; as the third one a player waits (`'full'`) without `holdEnd` and gets on when a place is free; a carcass and the campfire work as before.
- [x] **Step 2:** they fail.
- [x] **Step 3:** `thing()` knows `bench` with no `time`; its reach is `STRUCTURES.bench.craftRange`; `tickHolds` calls `work(world, s, h, dt)` instead of counting.
- [x] **Step 4:** `node --test test/bench.test.js test/hunting.test.js` passes.
- [x] **Step 5:** commit `Hold E to work at the bench (#48)`.

### Task 3: The crew work

**Files:** create `server/benchwork.js`, `test/benchCrew.test.js`; modify `server/survivorAI.js` (before `goToBed`), `server/survivorScenes.js`, `client/survivors/main.js` (label), `client/ui/wheel.js` (`DOING.bench: 'working at the bench'`).
**Produces:** `goToBench(world, h, dt): boolean`; sets `h.mind = 'bench'`.

- [x] **Step 1: failing tests:**
  - idle one 20 m off comes and finishes bullets, they lie on the bench; one at 30 m stays.
  - each of `follow`, `stay`, `patrol`, `loot`, a guarded building, a tower: does not come. A wanderer that is not recruited: does not come.
  - three idle: two work, the third strolls. A player works: one comes.
  - a zombie comes: they fight, and are back within 20 s after it is dead; so after a call for help and a talk.
  - at night with a free bed and `nights: true`: work first, then bed.
  - no way there (bench in a closed ring of walls): after one failed try `h.noBench` keeps them away for 60 s; count the calls of the path search over 10 s, at most 3.
  - `world.sim` and `world.story`: returns false.
- [x] **Step 2:** they fail.
- [x] **Step 3:** built like `goToBed`: look once a second, `walking` with an `at` that goes stale, patience 40 s. A bench is no box of `solids`, so the place to stand is found from its square: points round it at `structHalf + 0.45`, on its floor, where `bodyOpenAt` holds and `atHand` reaches, nearest first, not the one another worker has. At work: `stopWalking`, face the bench, `h.struckAt = world.time` every 1.1 s with `h.shooting = false`, and the event `{ kind: 'hammer', x, y, z }` with it, also for a player who works.
- [x] **Step 4:** scene `craft` in `SCENES` (limit 60): Anna idle, Otto with `stay`, bullets ×2 on the bench, one zombie after 5 s. Pass: it is dead, both pieces lie on the bench, Otto never had `mind === 'bench'`. `client/survivors/main.js` shows bench and label.
- [x] **Step 5:** `hammer: { sound: 'place', reach: 15 }` in `WORLD_SOUNDS`; `node --test test/benchCrew.test.js test/survivor.test.js test/bedtime.test.js test/hearing.test.js test/voice.test.js` passes. Commit `Idle crew work at the bench (#48)`.

### Task 4: Pictures of the items

**Files:** create `scripts/item-icons.mjs`, `client/public/icons/*.webp`; test in `test/bench.test.js`.
**Produces:** `client/public/icons/<itemId>.webp`, 96×96, transparent, at most 12 kB each; `node scripts/item-icons.mjs [item...]`.

- [x] **Step 1: failing test** `every item one can craft has a picture or a colour`: for each `output.item` of `CRAFT_RECIPES` the file exists or `getItem(id).color` is set; and at least 12 of the 17 have a file.
- [x] **Step 2:** the script starts vite, opens a page of the client with puppeteer-core and `/usr/bin/google-chrome` (`--no-sandbox --use-gl=swiftshader --enable-unsafe-swiftshader`), loads each item through the game's own loader (`client/render/assets.js`) with the look the game uses, turns the longest side across the picture, lights it from the upper left, fits it to 88 px and saves it. No new page in `vite.config.js`.
- [x] **Step 3:** look at every picture (Read tool): recognisable, right way up. Test passes. Commit `Pictures of what one can craft (#48)`.

### Task 5: The menu and the label

**Files:** create `client/ui/craftMenu.js`; modify `client/ui/buildMenu.js`, `client/main.js`, `client/index.html`, `client/ui/styles.css`, `client/net.js`; tests of the sums in `test/bench.test.js`.
**Consumes:** `splitCost`, `mostOf`, `categoryOf`, `state.benches`, the messages.
**Produces:** `class CraftMenu { constructor(net, inventory, { instant }), openAt(benchId, saving), close(), render(), get open() }`. `instant` comes from WELCOME (`instantCraft`).

- [x] **Step 1: failing tests:** `splitCost({ metal: 9 }, { metal: 5 }, { metal: 14 })` → `takeOwn 5, takeStash 4, short 0`; with stash 1 → `short 3`; `mostOf` is 0, 1 and never above 10; every craftable item has one of the four categories.
- [x] **Step 2:** implement the sums, tests pass.
- [x] **Step 3: the menu** after the picture: categories All, Weapons, Ammo, Tools, Medicine; search; grid, not affordable at 40% opacity but selectable; details with name, `about`, "you own n" (belt, own inventory and stash), "work n"; table Material, Need, Yours, Stash, Takes, in red "3 short"; count with − and +; "enough for n"; "about 60 s alone, 30 s with a helper"; button "Start work". It renders again when inventory or stash change, keeps selection and scroll place. Item names go in as text nodes. Instant: no work, no times, button "Craft", stays open. Narrow windows (under 800 px): details below the grid.
- [x] **Step 4:** the crafting tab goes from the building panel, `openFor` with it; heading "Build".
- [x] **Step 5: `E` at bench and tool shed**, first that fits: out → `BENCH_TAKE` ("**E** Take 12 bullets"); job → hold ("Hold **E** to work · **X** cancel"); else the menu. The label over the crosshair: name, "2 of 5", bar, "37 / 60", names of who works; also while one only looks at the bench. `X` cancels only while a bench with a job is the best interaction, and is asked before `story.key`, which uses `X` for the repeller. `holdEnd` and letting go end the hold. Toasts for `benchBusy` ("Somebody is already making something here") and `craft`. The `hammer` event needs no `sfx` call here (hearing.js).
- [x] **Step 6: in the browser** with puppeteer-core, unique user name, screenshots looked at: Survival with material from both sources and one short; start, hold, let go, go on, cancel; a crew member finishes and one takes it; `/llmzombie` at once; `/story` opens and `X` still works the repeller; no error in the console.
- [x] **Step 7:** `npm test`, `npx vite build`. Commit `Crafting menu with have and need, and the label at the bench (#48)`. Now it can be deployed.

### Task 6: The settlers

**Files:** modify `server/longsim/jobs.js`, `Sim.js`, `autopilot.js`, `prompts.js`, `minds.js`, `shared/longsimDefs.js`; create `test/longsimBench.test.js`, `docs/superpowers/plans/2026-12-24-bench-work-baseline.md`.
**Consumes:** `put`, `work`, `s.work`.

- [x] **Step 1: measure before.** `git archive` the last commit without this issue into a temporary folder. `node scripts/longsim.mjs 20 --seed N --json` for seeds 1 to 13, one process each: days survived, people on day 10, deaths, rounds at each attack. Table as in `2026-12-23-animals-baseline.md`.
- [x] **Step 2: failing tests** with `bareSim`:
  - bench recipes take `work` from `CRAFT_RECIPES` (bullet 10, rifle 60); bandage stays 5 without a bench; an idea's item has 20 to 60.
  - somebody makes bullets: the material goes from chest to bench to bullets in a chest, all sums exact.
  - dropped halfway (`sim.drop(h)`): the points stay, another one ends it (`makeJob(sim, o, { do: 'finish' })`), it is made once.
  - a crafter with the skill is as much faster as `craftTime` says; half as many points left with a helper.
  - a rifle on the bench, a medkit with `force: true`: the medkit is made first, then the rifle goes on from its points.
  - three jobs at most on a bench; the same thing again joins the job that is there.
  - the bench is demolished: nothing is lost (`droppedItems` plus chests).
  - an idea is taken back (`Sim.js` around line 555) while it is being made: that job is gone, its material spilled, others stay.
  - a run saved in the old form with somebody at `{ work }`/`{ do: 'make' }` loads; what they carried is still there.
- [x] **Step 3: implement.** `craft` with a bench: `[{ fetch }, { go }, { bench: 'put' }, { bench: 'work' }, { store }]`; without one as today. `put` pushes, with `urgent` it goes in front. `{ bench: 'work' }` calls `work(world, s, h, dt / sim.craftTime(h, 1))` until the job it belongs to is gone, then takes `s.work.out` into `h.cargo`; `h.rush` is set as in `makeJob` while it runs for an urgent job. In a sim, finished pieces always go to `out`. `sim.made(what, count, h)` once, when the job is done. New kind `finish`: the nearest bench with a job or something lying on it and fewer than two at it.
- [x] **Step 4: autopilot.** `finish` scores 72, or 45 as a helper when more than 30 points are left and one is at it. `doing('craft', what)` also counts jobs that wait on a bench, or everybody starts the same one. The leader reads in BUILT what lies unfinished on the benches, in words; `finish` is in the list of jobs in `prompts.js`.
- [x] **Step 5:** `node --test test/longsim*.test.js` passes.
- [x] **Step 6: measure after**, same seeds, same table. Good enough: the median of days at least 90% of before, and rounds at the tenth attack at least 85%. If not, in this order, measuring again after each: bullets in batches of up to 6 and earlier, helper score up; then a pace of the settlers `SIM.BENCH_PACE` above 1. Never `work` in `recipes.js`.
- [x] **Step 7:** copy `run.json` from prod (reading only) and continue it three times headless for 5 days with old and with new code. Write both into the baseline file. If new code loses the settlement where the old one does not in two of three, do not deploy: leave the question on the issue.
- [x] **Step 8:** commit `Settlers work at the same bench (#48)`.

### Task 7: Notes, deploy, report

- [x] **Step 1:** a section "Work at the bench" (#48) in `CLAUDE.md`: everything goes through `server/bench.js`; hands are not saved; `StructMap.delete` spills; `instantCraft`; a new recipe needs `work` and `node scripts/item-icons.mjs`; several jobs only in `/longsim`. Correct what it says about crafting being instant (the inventions).
- [x] **Step 2:** `npm test`, `npx vite build`, commit, push, `scripts/deploy.sh`.
- [x] **Step 3:** on prod: page opens, `/longsim` goes on with its run, no error in the log.
- [x] **Step 4:** `reports.mjs solve b1yva '...'` in the container, in words for players: what the menu shows, how one works at the bench, that idle survivors help, that the horde is instant.
- [x] **Step 5:** report on the issue with a picture of the menu and the two tables, move the card to implemented.
