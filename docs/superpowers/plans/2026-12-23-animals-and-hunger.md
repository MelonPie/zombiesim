# Animals, meat, hide and hunger: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deer and rabbits to hunt in every mode where they fit, meat to cook, a leather vest, hunger for players in the normal world, and hunting and cooking as jobs in `/longsim`.

**Architecture:** Animals are a kind of their own (`world.animals`, `server/animals.js`), beside zombies and humans, so nothing that loops over zombies learns of them. Hunger is a small module (`server/hunger.js`) that only acts when the world has `opts.hunger`. `/longsim` gets one new step kind (`hunt`) and two jobs on top of its existing job machinery.

**Tech Stack:** Node (ES modules, `node --test`), ws, three.js, vite. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-animals-and-hunger-design.md`. Its last section, "After #4", goes before the rest.

## Global Constraints

- No Meshy credits, no new models from anywhere: animals and campfire are made in code.
- Work on `main`, every commit ends its title with `(#7)`, never "fixes" or "closes".
- The `/longsim` run on prod goes on: do not change `TOWN_V`, do not end or restart it. Real models only in a throwaway container.
- Nothing random may move what already stands in a world: animals use a generator of their own, `makeRng((seed ^ 0xa41) >>> 0)`.
- Hunger only in the normal world. Animals in the normal world, `/longsim` and the story; none on the horde hill, in `/battle`, `/survivors`, `/pathdebug`.
- Animals, zombies, towers and crew ignore each other. No path search for animals.
- `MATERIALS` in `shared/constants.js` stays as it is: the starting gear hands out 99 of everything in it.
- No fixed spoken line is added (`sim.say`, `BARKS`): use `sim.log`. Otherwise `test/voice.test.js` wants recordings.
- Numbers of the spec may move by a third if play shows they are wrong; say so in the report.
- #10 (lights) and #12 (solid cars) and #8 (story underground) touch neighbouring code and may be in before this. Read the code as it is then; the names below are from commit 04c2462.

## Review Focus

1. A world saved before this, loaded twice: animals appear once, the cut of the cans happens once, and an animal shot in between stays dead (Tasks 1, 4).
2. A starving player who leaves and comes back, or whose body dies: the bar does not refill by itself, and a new body gets 60 (Task 4).
3. Two players at one carcass or one fire, or one who walks off, dies or disconnects while holding `E`: nothing is given twice, nothing is lost, no timer hangs (Task 3).
4. An animal cornered between houses, a car and water, or standing at a hole in the ground: it neither enters, falls nor jitters for ever (Task 1).
5. In `/longsim`: a hunter whose animal runs across the map, dies out of reach or is cut up by somebody else comes home instead of hanging (Task 7).

## Files

| File | What it is for |
|---|---|
| `shared/constants.js` | `ANIMAL`, `HUNGER`, `STRUCTURES.campfire`, `COOK` |
| `shared/items.js`, `shared/recipes.js` | `rawmeat`, `meat`, `hide`, `vest`, `feeds` on food; campfire and vest recipes |
| `shared/protocol.js` | `HOLD`, `HOLD_STOP`, `EAT`; the new fields of `STATE` |
| `server/animals.js` (new) | where they live, what they do, noise, saving |
| `server/hunting.js` (new) | holding `E`: cutting up and cooking |
| `server/hunger.js` (new) | the bar, being weak, starving, eating |
| `server/longsim/hunt.js` (new) | where to hunt, the `hunt` step |
| `client/render/animal.js` (new) | the look of deer and rabbit and how it moves |
| `test/animals.test.js`, `test/hunger.test.js`, `test/hunting.test.js`, `test/longsimHunt.test.js` (new) | |

---

### Task 0: How it was before

**Files:** Create `docs/superpowers/plans/2026-12-23-animals-baseline.md`

- [ ] **Step 1:** With the untouched code, run `/longsim` without models for seeds 1 to 10, 20 days each, one process a seed (`node scripts/longsim.mjs 20 --seed N`), and note per seed: days survived, people on day 10, deaths, and how many died outside the wall. `docs/superpowers/plans/2026-12-22-longsim-village-baseline.md` shows the method and has the script `tick.mjs`. The survival numbers of the village in that file are not enough: deaths outside are missing there.
- [ ] **Step 2:** Time the tick: `tick.mjs` for `/longsim`, and the same loop over `new World(7)` with one player body in the first town, 10 simulated minutes, three runs each.
- [ ] **Step 3:** Write both into the new file and commit: `How /longsim and the tick did before the animals (#7)`.

---

### Task 1: Animals on the server

**Files:**
- Create: `server/animals.js`, `test/animals.test.js`
- Modify: `shared/constants.js`, `server/World.js` (constructor, `weaponTargets`, `spawnProjectile`, `tick`, `_projectileImpact`, `tickStructures`, `explode`, `netState`, `snapshot`, `applySnapshot`), `server/index.js` (the main `World`, the story `World`), `server/longsim/Sim.js` (`newWorld`, `snapshot`, `_restore`)

**Interfaces, produces:**

```js
// shared/constants.js
export const ANIMAL = {
  deer:   { health: 60, walk: 1.2, run: 7, notice: 22, high: 1.4, wide: 0.6, aim: 0.8, cut: 3, gives: { rawmeat: 6, hide: 2 } },
  rabbit: { health: 10, walk: 1.0, run: 6, notice: 9, high: 0.45, wide: 0.35, aim: 0.2, cut: 1, gives: { rawmeat: 1, hide: 1 } },
  HERD: { deer: [2, 4], rabbit: [1, 2] },
  ROAM: 25, FROM_HOUSE: 15, HEAR_SHOT: 60, FLEE: [30, 50], CALM: 20, LEASH: 90, // m, m, m, m, s, m from home
  AWAKE: 80, REST_EVERY: 10, // nobody within 80 m: only every tenth tick
  COUNT: { main: { deer: 24, rabbit: 36 }, longsim: { deer: 10, rabbit: 14 }, story: { deer: 4, rabbit: 6 } },
};
// an animal in world.animals (Map id -> a); ids `a0`, `a1`...
// { id, kind: 'animal', type: 'deer'|'rabbit', x, y, z, yaw, hp, maxHp, herd, home: { x, z },
//   state: 'graze'|'stand'|'walk'|'run', dead?: true, rot?: seconds the carcass still lies there }

// server/animals.js
export function populateAnimals(world, count)          // { deer, rabbit }
export function tickAnimals(world, dt, people)         // people: world.prey()
export function noise(world, x, z, r = ANIMAL.HEAR_SHOT) // every living animal within r runs, with its herd
export function saveAnimals(world)                     // -> array of plain objects
export function loadAnimals(world, list)               // replaces them; undefined leaves what populate made
export const livingAnimals = (world) => []             // not dead
```

`World` options: `animals: { deer, rabbit }` (none without it) and `day` (s, default `DAYCYCLE.LENGTH`), the time a carcass lies. `newWorld` in `Sim.js` passes `animals: ANIMAL.COUNT.longsim, day: SIM.DAY`.

- [ ] **Step 1: Write the failing tests** in `test/animals.test.js`. Helpers: `make(animals)` = the normal `new World(7, { animals })`; `person(w, x, z)` = a body with a `controller`.

  - `they live in the open`: for seeds 1, 2, 3 of the normal world, `generateStoryWorld()` and `generateVillageWorld(7)`: every animal is at least 15 m from any building without `buried`, not on a solid cell, not in water; at least 90 % of the count found a place; the same seed gives the same places.
  - `an hour outside`: normal world with 24 + 36, a person walking in a circle of 30 m round the first town, 3600 s: checked every second, no animal inside `buildingAt`, none in water, none `buriedAt`, none more than `LEASH + 5` m from home, none whose `y` fell more than 1 m within a second. The same for 600 s in the village, where also `!sim.plans.inside(a.x, a.z)`.
  - `a shot scatters those who hear it`: animals at 20, 59 and 61 m, `spawnProjectile` with the pistol: the first two run, the third does not; the crossbow, the bat and a thrown grenade make nobody run, the explosion does.
  - `a crouching person gets nearer`: walking towards a deer it runs at 22 m (± 1.5), crouching at 11 m (± 1.5); behind a building without line of sight it stays.
  - `the herd runs together` and is calm again 15 to 30 s later, on its way home.
  - `they can be shot and hit`: a pistol bullet at body height hits a deer and a rabbit, one 0.3 m over the back misses; no `head`; the `arrowHit` event has `hit`, and `kill` when it died; a bat hits; a blast hurts; `hp <= 0` makes it `dead` with an event `{ kind: 'animalDie', id, type, x, y, z, push }`.
  - `a carcass lies for one day`: gone after `opts.day`, not before.
  - `nothing else knows them`: a deer put into a house leaves it safe; a tower beside one does not fire; a crew member with a gun has no `foe`; `HordeBrain`'s and `waves.js`' counts are the same with and without them.
  - `save and load`: living, dead and removed ones come back as they were; a snapshot without `animals` gets them, and saving and loading that again does not add any. The same for `Sim.snapshot()` / `saved`.
  - `cornered`: a rabbit between two walls and a car with a person in front of it: after 10 s it is on a free cell and moved less than 0.05 m a tick when it has no way out (no jitter).

- [ ] **Step 2:** `node --test test/animals.test.js`. Expected: all fail, `server/animals.js` is missing.
- [ ] **Step 3: Implement.** What the tests leave open:
  - Homes: with `layout.areas`, forests and copses on the rim of their ellipse (0.9 to 1.1 of its radii), meadows anywhere inside; else 3 to 8 m from a random entry of `world.trees`. Up to 60 tries each, then fewer animals.
  - A step is refused where a body does not fit (`bodyOpenAt`), in water (`world.waterAt`, or, when `world.water.size`, ground below `WATER.LEVEL`), where the ground differs by more than 0.6 m from `a.y`, within 1 m of a building that is not `buried` (keep the list of buildings within 100 m of its home on the animal, unsaved), inside `world.sim?.plans.inside`, more than `LEASH` from home, and with `layout.areas` more than 245 m from the middle. Refused: try 30, 60, 90 degrees to either side; nothing works: stand, and choose anew after 0.5 to 1 s.
  - They look for people every 0.4 s, staggered: nearest in `people` within `notice` (half for `crouch` or `sneak`), then `losBlocked` from 1.2 m to 0.6 m.
  - `weaponTargets()` includes the living, so bullets, bolts and melee work. `_projectileImpact` uses `wide` and `high` for `kind === 'animal'`.
  - `noise` is called in `spawnProjectile` for kinds `bullet` and `rocket`, in `explode`, and where a tower fires.
  - Dead ones leave `weaponTargets`, tick nothing but `rot`, and are not dropped into `_dropZombieLoot`.
  - `netState().animals`: `{ id, t: 'd'|'r', x, y, z, yaw, s: state, dead?: 1 }` for those that changed since the last call; every 15th call all of them, with `animalsAll: 1`, so that late joiners and removals sort themselves out within a second.
- [ ] **Step 4:** `node --test test/animals.test.js`, then `npm test`. Expected: all pass.
- [ ] **Step 5:** Time the tick as in Task 0. Expected: at most 5 % more in both. If not, make them rest earlier or look less often before going on.
- [ ] **Step 6:** Commit: `Deer and rabbits that graze and run away (#7)`.

---

### Task 2: How animals look

**Files:**
- Create: `client/render/animal.js`
- Modify: `client/render/entities.js` (`applyState`, `interpolate`), `client/main.js` (`animalDie`), `client/debug/catalog.js` and `client/debug/viewer.js`, `shared/looks.js` (comment only: where a GLB is named later), `client/longsim/main.js` (small brown rings)
- Test: `test/animals.test.js`

**Interfaces, consumes:** `netState().animals` and `animalsAll` from Task 1. **Produces:**

```js
export class Animal { // client/render/animal.js
  constructor(type, id) // .group; antlers for about half the deer, by a hash of the id
  update(dt, speed, state) // legs swing with the speed, the neck lowers for 'graze', the rabbit hops
  die()                    // tips onto its side within 0.6 s and stays
}
```

`modelFor('deer', id)` / `modelFor('rabbit', id)` give null today, then the shapes made in code are used. As soon as they give a name, `Animal` loads that GLB and plays its clips `idle`, `walk`, `run`, `graze`, `death` (missing `death`: it tips over as well). Nothing outside this file asks which of the two it is.

- [ ] **Step 1: Failing test** `deer and rabbit are built without a browser`: both build under node, a deer is 1.2 to 1.8 m high at the head, a rabbit 0.25 to 0.5 m; `update(0.1, 7, 'run')` moves a leg; after `die()` and 1 s the group lies on its side.
- [ ] **Step 2:** Run it, expected FAIL.
- [ ] **Step 3: Implement.** Rounded shapes, fur colours, one shared material per colour. `EntityView.animals` keeps its own map: apply the changes, on `animalsAll` drop what is not in the list; same smoothing, distance cull and shadow distance as zombies; no health bar. An animal that arrives `dead` lies there at once.
- [ ] **Step 4:** Run the tests, expected PASS. `npm run build` passes.
- [ ] **Step 5:** Look at them in the running client (memory "Client verification"): grazing, walking, running, a carcass, by day and night, and both entries in `/debug`. Keep the pictures for the report.
- [ ] **Step 6:** Commit: `What deer and rabbits look like, made in code (#7)`.

---

### Task 3: Meat, hide, fire, vest

**Files:**
- Create: `server/hunting.js`, `test/hunting.test.js`
- Modify: `shared/items.js`, `shared/recipes.js`, `shared/constants.js`, `shared/protocol.js`, `server/World.js`, `server/index.js`, `client/net.js`, `client/main.js`, `client/ui/loot.js`, `client/render/settlement.js`, `client/render/world.js`, `client/debug/catalog.js`, `test/yard.test.js`

**Interfaces, consumes:** `world.animals`, `ANIMAL[type].cut/gives`. **Produces:**

```js
// items
rawmeat: { name: 'Raw Meat', category: 'material', stack: 20 }
meat:    { name: 'Cooked Meat', category: 'consumable', stack: 20, heal: 15, feeds: 50 }
hide:    { name: 'Hide', category: 'material', stack: 20 }
vest:    { name: 'Leather Vest', category: 'tool', stack: 1, fx: { armor: 20 } }
// recipes: BUILD campfire { wood: 6, metal: 2 }; CRAFT vest { hide: 3, cloth: 2 }, bench
STRUCTURES.campfire = { health: 80, half: 0.4, height: 0.5 }
export const COOK = { TIME: 4, PIECES: 3, WOOD: 1 };
// protocol: C2S.HOLD { what: 'cut'|'cook', id }, C2S.HOLD_STOP {}
// server/hunting.js
export function startHold(world, h, msg); export function stopHold(world, h); export function tickHolds(world, dt);
// world.holds: Map human id -> { what, id, t }
// events, all with target: 'cutUp' { got: [[id, n]] }, 'cooked' { n }, 'mustCook', 'noMeat', 'noWood'
// loot.startRing(seconds = SEARCH.TIME)
```

- [ ] **Step 1: Failing tests** in `test/hunting.test.js`:
  - `a deer takes 3 s and gives 6 raw meat and 2 hides`; a rabbit 1 s, 1 and 1; the animal is gone from `world.animals` afterwards; a full belt puts it into the player's inventory.
  - `only whoever is done first gets it`: two players start 1 s apart; one gets everything, the other nothing, both holds are gone.
  - `whoever leaves gets nothing`: walking 4 m off, dying, `stopHold`, and `leaveContainers` (the disconnect) each end the hold.
  - `a living animal cannot be cut up`.
  - `three pieces and one wood become three`: 4 s; with 2 pieces 2; with 5 pieces 3, and holding again does the rest; the wood comes from their own things first, then the stash; raw meat only from their own belt and inventory; without wood `noWood`, without meat `noMeat`, and nothing is taken when the hold is broken off.
  - `raw meat is refused`: equipped and `handleConsume`: nothing changes, event `mustCook`.
  - `the vest`: a bite costs 10 without and 8 with it; with an invented armour of 30 it costs 7, not 5.
  - `the campfire can be built outdoors`, blocks its square, and is chewed.
  - In `test/yard.test.js` the count of recipes with `about` becomes 17 (the campfire has one: "cook raw meat on it").
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3: Implement the server part.** Reach: `PLAYER.INTERACT_RANGE` and `atHand`, checked every tick. Costs are taken when the hold ends. `handleConsume` answers `mustCook` for `rawmeat` before its test for `consumable`.
- [ ] **Step 4: Implement the client part.** `bestInteraction`: "Hold **E** to cut up the deer", at the fire "Hold **E** to cook (n raw meat)" or "Campfire: bring raw meat". The ring runs for the time of that hold and ends on `keyup`, blur, the event or leaving the reach, the way `game.searching` does. Toast for `mustCook`: "It has to be cooked first." The fire: stones, logs and `makeFlame()` (never clone its material). It lights through the same pool as the torches, wherever `client/render/world.js` picks out `torch`, also for shadows and fading if #10 is in; the pool's size stays.
- [ ] **Step 5:** `npm test` and `npm run build` pass. In the client: shoot, cut up, cook at night, look at the fire's light.
- [ ] **Step 6:** Commit: `Meat to cook, hide for a vest, a campfire (#7)`.

---

### Task 4: Hunger on the server

**Files:**
- Create: `server/hunger.js`, `test/hunger.test.js`
- Modify: `shared/constants.js`, `shared/items.js`, `shared/inventions.js` (`itemOf`), `shared/protocol.js`, `server/World.js`, `server/yard.js`, `server/Player.js`, `server/accounts.js`, `server/cheats.js`, `server/index.js`

**Interfaces, produces:**

```js
export const HUNGER = {
  EMPTY_IN: 600, WEAK: 25, FULL: 95, STARVE_IN: 300, NEW_BODY: 60, // s, points, points, s, points
  SPRINT: 4, PUFFED: 8, // s, when weak
  GARDEN: 200, GARDEN_TENDED: 100, STASH_AT_FIRST: 20, // s, s, cans
};
// items: food.feeds = 35, meat.feeds = 50, strawberry.feeds = 10; an invented `meal`: feeds = its number
// server/hunger.js; every function does nothing (or says "not weak") without world.opts.hunger
export function tickHunger(world, dt)      // bodies with a controller, not spectators, not h.god
export const isWeak = (world, h) => false  // h.hunger < HUNGER.WEAK
export function maySprint(world, h, dt)    // called while they sprint and move
export function eat(world, h, id)          // -> true if eaten; one piece, belt, then inventory, then stash
// protocol: C2S.EAT { id }; netState players: hunger (rounded up) for controlled bodies of such a world
// events with target: 'eat' gets `fed`; 'full'; 'weak' (once each time they fall below 25); 'needFood'
// saveBelt(token, belt, inventory, hunger); profile.hunger, 100 when missing
```

- [ ] **Step 1: Failing tests** in `test/hunger.test.js`, world `new World(7, { hunger: true, populate: false })`:
  - `the bar is empty after 600 s` (± 2) and does not move with `h.god`, for a body without a controller, or in a world without `hunger` (story, horde, battle: `h.hunger` stays undefined).
  - `what fills it`: can 35, meat 50 and 15 health, strawberry 10 and 12 health; never over 100; beside a smokehouse a can gives 43.75.
  - `eating with full health` works below 95 and says `full` from 95 on; hurt and full, meat and strawberries can still be eaten for the health; a can equipped on the belt is eaten by `handleConsume`, in a world without hunger it is not.
  - `eat takes your own first`: belt, inventory, stash in that order; `eat` refuses `rawmeat`, `wood`, unknown ids, ids like `__proto__`, and a dead player; it respects `attackCd`.
  - `weak`: at 24, no healing in 60 s in a safe building, beside a medicine cabinet, from a rain barrel, a jar or a stool (`needFood`, and the water is not used up); a medkit and food heal; at 26 all of it heals.
  - `out of breath`: at 24 a sprint is 5 m/s for 4 s, 2.5 m/s for 8 s, then 5 again; at 26 no limit.
  - `starving`: from 100 health dead between 290 and 310 s after the bar reached 0, `diedOf === 'hunger'`; killed by a bite while starving it is not.
  - `a new body starts at 60`, after death as well as when a crew member is taken over; a new account at 100; `claim` on an old profile gives 100; leaving and joining with 12 gives 12.
  - `gardens`: with a player one can per 200 s, 100 s when tended; none without a player or with only a spectator; strawberries ripen all the same; without `hunger` every 8 s as before.
  - `old cans`: a snapshot without the mark `hunger` and 1857198 cans loads with 20, 7 stay 7, wood is untouched; saved and loaded again with 500 it stays 500.
  - `the starting gear has no food`: the stash's `food` is the same before and after `grantDebugLoadout`.
  - `every town holds nine cans`: over 10 seeds the expected food of every town's containers (from `LOOT_TABLES`, 1.5 rolls) is at least 9.
  - The cheat `heal` also fills the bar.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3: Implement.** The main world gets `hunger: true` in `server/index.js`; `snapshot()` writes `hunger: 1` for such worlds, `applySnapshot` cuts the cans when it is missing and logs the old number. Healing by itself is refused in the regeneration loop of `World.tick` and in `heal()` of `yard.js`; the barrel in `use()`; jars and stools in `handleConsume` (what has neither `feeds` nor `assist`). `DEATH` carries `{ cause: 'hunger' }` then. Pass `h.hunger` in all calls of `saveBelt` (join, leave, autosave, shutdown, gear), and clear it on the body that is left behind.
- [ ] **Step 4:** Run, then `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit: `Players get hungry in the normal world (#7)`.

---

### Task 5: Hunger on the screen

**Files:** Modify `client/index.html`, `client/ui/styles.css`, `client/ui/hud.js`, `client/ui/inventory.js`, `client/net.js`, `client/main.js`, `client/render/viewmodel.js`

**Interfaces, consumes:** `hunger` in the player's state, `C2S.EAT`, the events of Tasks 3 and 4.

- [ ] **Step 1:** `HUD.setHunger(v)`: a bar under the health bar in the same style, hidden while `v` is undefined (guard for the pages without it); blinks below 25.
- [ ] **Step 2:** `Eat` button on every cell of the own and the shared grid whose item has `feeds`, only while the player has a hunger value; it must not start a drag (`mousedown` stops there).
- [ ] **Step 3:** A click with food on the belt eats it when `category === 'consumable'`, or when it has `feeds` and the player has a hunger value. Cans and meat get a simple look in the hand, like the strawberry.
- [ ] **Step 4:** Words: `weak` "You are getting weak. Eat something."; `needFood` "You need food first."; `full` "You are full."; eating a can "+35 food", meat "+50 food, +15 HP"; death by hunger "You starved."
- [ ] **Step 5:** `npm run build`, `npm test`. In the client, at normal size and at 390 x 844: the bar at 100, 20 and 0, eating from the inventory and from the belt; the story and the horde page show no bar and no error in the console.
- [ ] **Step 6:** Commit: `A bar for hunger, and eating (#7)`.

---

### Task 6: Cooking, the vest and food in `/longsim`

**Files:**
- Modify: `shared/longsimDefs.js`, `server/longsim/autopilot.js`, `jobs.js`, `Sim.js`, `plans.js`, `politics.js`, `ideas.js` (`VALUE`)
- Test: `test/longsimHunt.test.js`

**Interfaces, produces:**

```js
// shared/longsimDefs.js
FOOD.meat = 45; SIZE.rawmeat = SIZE.meat = SIZE.hide = 0.5;
// GROUPS.food also has meat, rawmeat; GROUPS.parts also has hide, vest
export const foodPoints = (stock) => 0; // sum over FOOD; raw meat is not in it
BUILD.campfire = built('campfire', 9, { max: 2 }); CRAFT.vest = game('vest', 12);
// jobs: MAKE.cook, DO.cook { n }; h.worn.vest = 20
```

- [ ] **Step 1: Failing tests** (helpers from `test/longsimHelpers.js`):
  - `meat counts as food once it is cooked`: `foodDays` of `politics.js` and the two sums in `autopilot.js` all use `foodPoints`; 10 raw meat change nothing, 10 cooked add 450 points.
  - `cooking`: with a campfire, 4 raw meat and 2 wood, `makeJob({ do: 'cook' })` ends with 4 meat in the stores and 2 wood less; without fire, meat or wood it says why not.
  - `a fire is wanted when there is raw meat`, not before; placed by the kitchen side; a second one only from eight people on.
  - `eating`: meat before cans, after meals and strawberries; never raw meat, not even when starving.
  - `the vest goes to guards and scouts first`; whoever wears it takes 20 % less from a bite; with an invented armour the better one counts; it survives save and load.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3: Implement.** `cook` takes up to 6 pieces a job, one wood for three, 4 s for each three. Scores: `cook` 68 with less than two days of food, else 50; `build:campfire` 66 with raw meat and none standing; `craft:vest` 40 while somebody has none. `armorOf` = the larger of the vest and `worn(h, 'armor')`; `gearFor` and `DO.equip` learn the vest. Names a model might use: fire, bonfire, fireplace; leather vest, armour. Newcomers' and the history's count of meals include meat.
- [ ] **Step 4:** Run, then `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit: `Long time simulation: cooking on a fire, leather vests (#7)`.

---

### Task 7: Hunting in `/longsim`

**Files:**
- Create: `server/longsim/hunt.js`
- Modify: `server/survivorAI.js` (`shootAt`), `server/longsim/Sim.js` (`_look`, `give`, `_mayLeave`, `snapshot`, `_restore`, `_dayTurns`), `jobs.js`, `autopilot.js`, `trips.js`, `prompts.js`, `minds.js` (`report`), `manager.js`, `client/longsim/main.js`
- Test: `test/longsimHunt.test.js`

**Interfaces, consumes:** Tasks 1, 3 and 6. **Produces:**

```js
// sim.map.animals: { [id]: { type, x, z, t } } where somebody last saw a living one
// sim.map.grounds: { [area name]: day somebody last hunted there }; sim.map.lastAnimal: t (0 at the start)
// server/longsim/hunt.js
export function huntingPlace(sim, h, where = null) // -> { x, z, name } | null
export function woodsEmpty(sim)                    // nobody saw one for three days
export function runHunt(sim, h, s, dt, walk)       // step { hunt: name }: 'going' | 'done'
// survivorAI.js: export function shootAt; aims at z.kind === 'animal' ? ANIMAL[z.type].aim
```

- [ ] **Step 1: Failing tests:**
  - `they only know animals they have seen`: one behind a wood 100 m off is not in the map, one in front of somebody is; it goes when somebody stands there and it is not there, and when it is dead.
  - `where to hunt`: the last seen first; else the nearest forest or meadow nobody hunted in today; else null with "nobody knows where animals are".
  - `a hunt`: a deer 40 m from the hunter, on `bareSim` with one area: within 180 s the stores have 6 raw meat and 2 hides, the log has a line of kind `hunt` like "Paul shot a deer at the southern forest", the tally `shot:deer` is 1. The same with a crossbow, from 15 m at most.
  - `a hunt that finds nothing` looks at two places and comes home; `an animal that runs off`, one that dies out of reach and one cut up by somebody else each end the step within 90 s, without `jobFailed` and without the hunter standing still for more than 10 s.
  - `who may go`: not without a gun or with less than 6 shots; not when the settlement would be left with less than 20; not at night, not when it is too late to be back (`backInTime` counts 60 s for a hunt), not into an attack; at most two at once; from five people on two go together.
  - `an empty wood`: with nothing seen for three days `hunt` scores under 10 and the leader's report has "the woods seem empty".
  - `the zombies come first`: a hunter who meets a zombie fights or flees as before, then goes on.
  - `parseLeader` accepts `hunt` and `cook`; a run saved before this loads, gets animals once and goes on.
- [ ] **Step 2:** Run, expected FAIL.
- [ ] **Step 3: Implement `runHunt`.** Plain data on the job, so that it survives being saved. Look for the nearest living animal in sight; closer than 35 m go slowly (1.3 m/s) with `h.sneak = true` (cleared when the job ends or is dropped); from 22 m, or 15 m with a crossbow, `shootAt`; one that is hurt is followed up to 60 m from where it was hit; a carcass is walked to and cut up for `ANIMAL[type].cut` s into the cargo. Stop with fewer than 3 shots, a full back, or after 90 s without an animal.
- [ ] **Step 4: Implement the rest.** Score of `hunt`: 44, plus 14 with less than 1.5 days of food, plus 6 when animals are known, minus 12 while the wall is under 85 %; it goes with `loot` in the food focus, the scouts' role, `OUTDOORS`, the limit of people away and the curfew. The prompts name `hunt` and `cook` among the jobs, the report names raw meat and the animals seen. Page: an icon for `hunt`, deer and rabbits shot beside the kills.
- [ ] **Step 5:** Run, then `npm test`. Expected: PASS.
- [ ] **Step 6:** Commit: `Long time simulation: they go hunting (#7)`.

---

### Task 8: Does it hold up?

**Files:** Modify `docs/superpowers/plans/2026-12-23-animals-baseline.md`, `CLAUDE.md`

- [ ] **Step 1:** The same ten seeds and 20 days as Task 0. Expected: the median of days survived at least 90 % of before; in at least 8 of 10 runs an animal is shot, cooked and eaten within six days; deaths outside at most a third more. If it misses, first look at who died outside and at what hour, then turn at the score of `hunt`, not at the attacks.
- [ ] **Step 2:** The tick as in Task 0: at most 5 % more in the normal world and in `/longsim`, with animals, hunger and hunting.
- [ ] **Step 3:** With the real models in a throwaway container (memory "Long time simulation"): two days, one leader's order to hunt and one to cook are understood; no more model calls an hour than before.
- [ ] **Step 4:** `CLAUDE.md`: a short section on animals and hunger: a kind of their own and why, `opts.animals` and `opts.hunger`, the one place for real models (#13), gardens only while somebody plays, `MATERIALS` and the starting gear.
- [ ] **Step 5:** `npm test`, `npm run build`, commit `Animals and hunger: compared with before (#7)`, push, `scripts/deploy.sh`.
- [ ] **Step 6:** On prod: the server log says how many cans were removed, the stash has 20, `/longsim` goes on with the same run id, animals are in both worlds. Report on the issue with pictures (deer grazing, running, a carcass, the fire at night, the bar at 100, 20 and 0) and the numbers of Steps 1 and 2.
