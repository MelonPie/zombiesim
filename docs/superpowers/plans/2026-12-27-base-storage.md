# Base Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Survival the global stash is replaced by what lies in the chests and searched containers of the base one stands in.

**Architecture:** Everything that used `world.globalInventory` asks `server/stash.js` for the stash of a place. Without `opts.bases` that answers with `world.globalInventory`, so horde, story and `/longsim` do not change. With it, a stash is a view over the stores in the area: `[[itemId, qty]]` lists in `world.containerItems` (furniture) or `s.items` (chests). Contents go to one player at a time, in S2C.INVENTORY.

**Tech Stack:** Node, `node --test`, three.js

**Spec:** `docs/superpowers/specs/2026-12-25-bases-design.md`, "Card 2, #68". #69 and #70 are NOT part of this, nor is a limit on carrying (#75).

## Global Constraints

- Only where `opts.bases`. The tests of the other modes stay as they are and green.
- Places: chest 24; crate 24; locker, fridge, cupboard, car 12; every other type 6. One stack (`stack` in `shared/items.js`) a place.
- Chest: 8 wood, 4 nails, `bases: true`. Structure and look `chest` exist.
- What does not fit stays with the giver. Nothing is ever lost or doubled: count before and after in every test that moves things.
- For what a player does, the place is where the player stands. For crew helping themselves, gardens and cancelled jobs, it is the crate, rack, garden or bench.
- `world.globalInventory` keeps its key in the save. In Survival it is what waits for room, and nobody can use it from there.
- Contents never go into WORLD, STATE or the layout.
- Base names are untrusted: text nodes only.
- Work on `main`, commits carry `(#68)`, never "fixes #68". Build nothing on prod, that is Alex's world.

## Review Focus

- Two players take the same stack from the shared half in one tick: one gets it, the other what is left (Task 1).
- A message with `qty` negative, a fraction, a string or huge, or `id: '__proto__'`: nothing moves, nothing breaks (Task 1).
- One walks over the border with the inventory, craft menu or a drag open: the right half goes, the drop is refused, the thing stays where it was (Task 2, Task 4).
- The loot window of a container is open while somebody else puts into it or takes out of it by way of the base (Task 2).
- The server restarts after a chest was chewed down: the piles still lie there, and new drops do not take their ids (Task 3).

---

### Task 1: The stash of a place, and everybody asks it

**Files:** Create `shared/stores.js`, `server/stash.js`, `test/stash.test.js`. Modify `shared/recipes.js`, `server/World.js` (`addMaterial` to `payCostCombined`, `handleBeltMove`, `handleDropItem`, `snapshot`, `applySnapshot`), `server/bench.js`, `server/yard.js`, `server/hunger.js`, `server/crew.js`, `server/search.js`

**Interfaces:** Produces
- `shared/stores.js`: `placesOf(type) -> number`; `placesUsed(items: [id, qty][]) -> number`; `roomFor(items, places, id) -> number` (pieces that still fit: the rest of begun stacks plus free places times stack; 0 if over-full)
- `server/stash.js`:
  - `stashAt(world, x, z) -> Stash | null` (null: `opts.bases` and no base there); `stashOf(world, h) -> Stash | null`
  - `Stash = { base: record | null, all() -> { id: qty }, count(id) -> number, put(id, n) -> left over, take(id, n) -> number taken, places() -> { used, total } | null }`
  - `storesOf(world, base) -> Store[]`, `Store = { id, type, x, z, places, items, container?, structure? }`, nearest to the asking place first
  - `EMPTY`, a Stash that holds nothing and takes nothing, for callers without a base
- `c.stored: true` on a container somebody put something into, saved beside `searched`

- [ ] **Step 1: Tests** in `test/stash.test.js`, helpers as in `test/bases.test.js`; one furnished building of `generateWorld` (`shared/survival.js`) or containers pushed into a test building:
  - `places`: `placesUsed([['wood', 100], ['rifle', 2]]) === 4`; `roomFor([['wood', 90]], 1, 'wood') === 9`; `roomFor([['rifle', 3]], 2, 'wood') === 0`; `placesOf('car') === 12`, `placesOf('desk') === 6`.
  - `what counts`: a searched cupboard inside counts, one not searched does not, one 13 m away does not, a chest does, the boot of a car (`wx/wz`) does; upstairs counts as well.
  - `putting in`: wood goes to the chest where wood lies though another is nearer; without any, to the nearest; 24 places full: `put` returns the rest; two chests with one place each take 198 wood of 250 and return 52.
  - `building, crafting, eating, cooking, dropping, bags`: each draws on own things first, then the base; the same call from 13 m outside is refused with `cantAfford` and changes nothing.
  - `crate and rack`: crew beside a crate in the area get bullets from the base; outside any base nothing happens and `use` answers `refill` with `got: []`.
  - `belt move`: 60 bullets from belt to a full base stay in the slot, with room for 20 the slot keeps 40. Over all grids the sum per item is unchanged after 500 random moves of two players.
  - `bad messages`: `qty` of -5, 1.5, NaN, '3', 1e9 and ids `__proto__`, 'nothing', 7: no throw, no sum changes except 1e9, which moves all there is.
  - `cart`: with a hand cart, 50 rounds of putting 99 wood into a searched fridge and taking it out by window (`takeFromContainer`) and by the base leave 99 wood.
  - `other modes`: without `opts.bases`, `stashAt(...).put('wood', 5)` is in `world.globalInventory` and never refuses.
  - `saved`: chest contents, container contents and `stored` survive `applySnapshot(JSON.parse(JSON.stringify(w.snapshot())))`; `JSON.stringify(w.netWorld())` contains no `items`.
- [ ] **Step 2:** `node --test test/stash.test.js`: fails, module missing.
- [ ] **Step 3: Build `shared/stores.js` and `server/stash.js`.** Containers do not move and neither do markers: keep the list of containers per base id in a `WeakMap` by world, ask `searched` each time. Use `_containerWorld` for places. A put writes a merged list (`addUp` in `search.js`), sets `stored`, and calls the refresh of whoever has the loot window of that container open (export it from `search.js`).
- [ ] **Step 4: Move the callers over.** `canAffordCombined`, `payCostCombined`, `startCraft` (`splitCost` gets `stash.all()`), `yard.js` (`fromStash(stash, id, n)`), `eat`, `handleBeltMove`, `handleDropItem`, `moveGear`. Zone name stays `'global'`. A quantity from a message counts only if it is a positive integer or missing. The bonus in `search.js` `take` is skipped when `c.stored`. Afterwards `grep -rn globalInventory server` shows only `stash.js`, saving and loading, `grantDebugLoadout` (Task 3), `index.js` (Task 2) and the story.
- [ ] **Step 5:** Recipe `chest` in `BUILD_RECIPES`: label `Chest`, `about: 'holds 24 stacks; in the area of a base everybody draws on it'`.
- [ ] **Step 6:** `npm test` green. Commit `Bases: chests and searched containers are the stash of a place (#68)`.

### Task 2: One store by itself, and who hears of what

**Files:** Modify `server/stash.js`, `server/search.js`, `server/yard.js` (`use`), `server/index.js` (`sendWelcome`, the INVENTORY broadcast in `tickRoom`, `CLOSE_CONTAINER`), `server/survivorAI.js` (`lootTarget`), `shared/protocol.js` (comment). Test `test/stash.test.js`, `test/stash.server.test.js`

**Interfaces:** Consumes Task 1. Produces
- `openStore(world, h, storeId) -> boolean`, `closeStore(world, h)`, `tickStores(world)`; `world.openStores: Map(human id -> store id)`
- `viewOf(world, h) -> { global, base: { id, name } | null, store: { id, type } | null, places: { used, total } | null, waiting?: { id: qty } }`. With a store open `global` is that store alone. `waiting` only while something waits. S2C.INVENTORY carries exactly this in Survival; other modes keep `{ global }`.
- Zone `'global'` in `beltMove`, `dropItem`, `eat` and the crew's bag means the open store, if there is one. Building and crafting always mean the whole base.

- [ ] **Step 1: Tests**
  - `E on a chest`: `use` with its id opens it, also outside any base; from 4 m away not; walking off closes it (`tickStores`), dying and leaving as well, and a chest that is destroyed.
  - `searched furniture`: `startSearch` on a searched container inside an area opens the store, also when it is empty; outside, the loot window as today; the first search inside an area still ends in the loot window.
  - `a full store refuses though the base has room`; what is put into an open store lands in that one.
  - `the loot window follows`: A has it open, B takes the stack by way of the base: `containerUpdates` has the new list for A, and A taking it as well gets nothing.
  - `crew told to loot` pass over searched containers inside a base and still search the unsearched ones.
  - In `test/stash.server.test.js`, with the real server as `test/startOver.server.test.js` starts it: two clients, one inside, one outside: only the first is ever sent the contents; after stepping out the next INVENTORY has `global: {}` and `base: null`; WELCOME carries no contents in `global`.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Build it.** Per connection, compare the JSON of `viewOf` with the last one sent, each tick; `sendWelcome` forgets the last one.
- [ ] **Step 4:** `npm test` green. Commit `Bases: open one chest, and only those inside hear what is there (#68)`.

### Task 3: Nothing gets lost

**Files:** Modify `server/stash.js`, `server/structMap.js` (`delete`), `server/World.js` (`dropFrom`, garden tick, `handleHarvest`, `netWorld`, `snapshot`, `applySnapshot`), `server/bench.js` (`cancel`), `server/Player.js` (`grantDebugLoadout`), `server/accounts.js`, `server/index.js` (`STARTER_GEAR`, death), `server/survivorAI.js`. Test `test/stash.test.js`

**Interfaces:** Produces `settleWaiting(world)`, called once a second; `dropFrom(s, id, n, { keep })`; `d.keep: true` on a dropped item: saved, and left alone by looting crew; `s.cans` on a garden (in `netWorld` when above 0); event `starterGear` `{ target, ok }`; `profile.geared`

- [ ] **Step 1: Tests**
  - `a chest spills`: with 3 kinds, by `zombieChew`, by a blast and by `structures.delete`: 3 piles with the full amounts, `keep` set, none within a wall, more than 150 things lying about or not. After a save and load they lie there, and ten new drops have ids of their own.
  - `clear() spills nothing`.
  - `the marker falls`: chests keep everything, `stashAt` is null; a new marker over them has it all.
  - `waiting`: a save with `{ metal: 99, medkit: 3, bat: 1 }` and a base without stores: nothing is usable, `viewOf(...).waiting` has them; after a fridge there is searched, all is in it and `globalInventory` is empty. With one free place the first kind goes in, the rest waits and is still there after a save.
  - `gardens`: in a base with room the can is in the store; without base or room `s.cans` grows to 10 and stops; `handleHarvest` gives cans and ripe berries together; at the next can they go into a base that has room by then. Without `opts.bases` as before.
  - `cancelling`: the stash's part goes to the bench's base, though the player stands across the border; with no base or no room it lies beside the bench with `keep`.
  - `starting gear`: gives 99 of each material but food to `h.inventory`, twice in a row still 99, 120 wood stay 120; no store changes. The button works once, `geared` is in the saved account, dying clears it; the cheat works any number of times. In horde as before.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Build it.** Piles of one chest lie in a ring of 0.6 m, each through `dropSpot`. `dropSeq` starts above every loaded id, as `structSeq` does. `loadAccounts` lists its fields one by one: add `geared`.
- [ ] **Step 4:** `npm test` green. Commit `Bases: spilled chests stay, the old stash waits for room (#68)`.

### Task 4: The page

**Files:** Modify `client/ui/inventory.js`, `client/ui/basePanel.js`, `client/ui/craftMenu.js`, `client/ui/buildMenu.js`, `client/ui/styles.css`, `client/main.js`, `client/survival.html`. Test `test/basePanel.test.js`, create `test/inventoryView.test.js`

**Interfaces:** Consumes `viewOf`'s message. Produces `Inventory.setView(view)`; `BasePanel.setStorage({ places, waiting })`

- [ ] **Step 1: Tests** (stand-in for `document` as in `test/basePanel.test.js`):
  - without base and store the right column has the class `hidden` and `combined()` equals the own things; with a base the title reads `Mill Lane` and `13 of 48 places`; a name `<img src=x>` creates no element; with a store the title is `Chest` or the container's type.
  - a view that arrives while dragging is drawn after the drop.
  - `setStorage` shows `13 of 48 places`; with `waiting` the line `Waiting for room: 99 Metal, 3 Medkit` and `Search furniture in the area or build a chest`; without, neither.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Inventory.** Other modes keep their heading "Global Inventory". A `store` that is new in the view opens the inventory and frees the mouse, as S2C.CREW_BAG does; closing the inventory sends `closeContainer`; the server closing it closes the inventory.
- [ ] **Step 4: Prompts.** A `chest`: `<b>E</b> Open chest`. Containers: `state.empty` is skipped only outside every base (`baseAt` over `worldView.structureData`). A garden with cans and no ripe berries: `<b>E</b> Take 4 cans`.
- [ ] **Step 5: Words.** Where Survival says "stash" say "base": columns of the craft menu, flashlight hint, ammo crate toast. "Get starting gear" shows its toast on the event `starterGear`: `Starting gear added`, or `Only once per life`.
- [ ] **Step 6:** `npm test`, then in the browser with a world of your own (recipe in memory `zombiesim-client-verification`), two players: build base and chest, put in, craft from it, step over the border with inventory and craft menu open, open one chest, chew it down, restart the server, pick up the piles. Load a save with a stash and no store: the menu says what waits. `/llmzombie` and `/story`: stash as before, no chest in the build menu.
- [ ] **Step 7:** Commit `Bases: the inventory shows what the base holds (#68)`.

### Task 5: Notes and deploy

- [ ] **Step 1:** `CLAUDE.md`: in "Bases" replace the line about the global stash: `stash.js` is the only way to it, `globalInventory` is what waits, `stored`, `keep`, whose place counts. Correct the lines on hunger's gardens, the bench ("to the stash"), start over, and the header comment of `accounts.js`.
- [ ] **Step 2:** Copy prod's `world.json` and `players.json` to a folder outside the repo, start the server on the copies (`WORLD_FILE`, `PLAYERS_FILE`): all 12 kinds of the stash (as of 2026-12-27) are waiting, and move in when fridge and cupboard of `hamlet-b0` are searched. Delete the copies afterwards.
- [ ] **Step 3:** `npm test`, commit, push, keep a copy of prod's `world.json` beside it on prod, `scripts/deploy.sh`. On prod only look: the stash is waiting, complete.
- [ ] **Step 4:** Report on the issue with pictures. Tell Alex to search fridge and cupboard next to "Base 1". Bug report `evrhn` stays open until #69 is on prod.
