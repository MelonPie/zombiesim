# Story without build mode: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/story` has no build mode, no crafting and no materials; containers that would be empty cannot be opened.

**Architecture:** On the server `world.story` (set by `StoryRunner`) is the only switch: no new option of `World`. What containers
hold is rolled when the runner is made, in a new file `server/story/stock.js`, which also cleans old saves. In the browser
`story` in `client/main.js` is the switch.

**Tech Stack:** node, `node --test`, three.js client built by vite.

**Spec:** `docs/superpowers/specs/2026-12-25-story-no-build-design.md`

## Global Constraints

- Only `/story` changes.
- A material is an item with `category: 'material'` in `shared/items.js`, not `isMaterial` (that lacks glass, raw meat and hide).
- Tables and odds of the loot stay as they are; ammunition, medkits, siege and flight too.
- What is in a container never reaches the browser before it is open; that it is empty may.
- Commits carry `(#64)`, never "fixes" or "closes".

## Review Focus

- A save with materials in the belt and one of them in the hand (`equipped`): loads, the slot is empty, weapons stay. (Task 1)
- A save from before, without `loot`: loading it twice opens the same containers both times. (Task 1)
- Dying in the story: what was taken from a container is not back in it, empty ones stay shut. (Task 1)
- Clicking, `Esc`, `I`, `M` and dying with the building screens gone from the page: no error in the console. (Task 3)
- Survival and horde: `B`, crafting, cutting up and the drops of the dead work as before. (Tasks 2 and 3)

---

### Task 1: Containers and saves

**Files:** Create `server/story/stock.js`. Modify `server/World.js` (`_rollLoot`, `_rollLootTable`), `server/search.js`, `server/story/StoryRunner.js`. Test: create `test/storyStock.test.js`.

**Interfaces, produced:**
- `stock.js`: `isJunk(id): boolean` (category `material`), `dropMaterials(state): void` (changes `state.wood`, `state.body.belt`, `state.body.inventory`), `stock(world, seed): void`.
- `World._rollLoot(type, rng = Math.random)`, `World._rollLootTable(table, fixedRolls, rng = Math.random)`.
- `freshState().loot`: a whole number below 2^32.

- [ ] **Step 1: Failing tests** in `test/storyStock.test.js`, with a `start(state)` like the one in `test/story.test.js`. `all(w)` is every container of every building, `items(w, c)` is `w.containerItems.get(c.id)`.
  - `no container holds a material, and some hold something`: over `loot` 1 to 20: every item of every container has `!isJunk(id)`; in total there are both containers with and without items; `crate` and `fridge` never have any.
  - `the same save opens the same containers`: two worlds from one state: equal `containerItems`. The same for a state with `delete state.loot`. Two states with `loot` 1 and 2 differ.
  - `an empty one is furniture`: `containerState(w, c)` is `{ id, searched: false, open: false, empty: true }`; the player put beside it, `w.handleSearch(player, { buildingId, containerId, quick: true })` leaves `w.searches.size === 0`.
  - `a full one opens and gives what it was stocked with`: `containerState` before is `{ searched: false, open: false, empty: false }` and has no other keys than those and `id`; after the search (`SEARCH.TIME` + 0.5 s of ticks, `quick: true`) the player's `inventory` holds exactly these items. Then `r.restore(); r.spawnPlayer('c1', 'juna')`: it is still empty.
  - `an old save loses its materials and nothing else`: state with `wood: { wood: 20, nails: 20, bullet: 5 }`, `body: { belt: [{ id: 'wood', qty: 3 }, { id: 'pistol', qty: 1 }, { id: 'hide', qty: 1 }, null, ...], inventory: { metal: 4, glass: 2, medkit: 1 }, mags: { pistol: 6 }, equipped: 0 }`: afterwards `globalInventory` is `{ bullet: 5 }`, belt slots 0 and 2 are `null`, slot 1 is the pistol, inventory is `{ medkit: 1 }`, mags are kept, and ten ticks run without an error.
  - `a new story starts with an empty stash`: `globalInventory` is `{}`.
- [ ] **Step 2:** `node --test test/storyStock.test.js`: fails, `stock.js` is missing.
- [ ] **Step 3: `server/World.js`:** give `rng` to both functions and use it for every die in `_rollLootTable`.
- [ ] **Step 4: `server/story/stock.js`:** `stock` makes one `makeRng(seed)` (`shared/worldgen.js`) and goes through the containers in the order of the layout: `world.containerItems.set(c.id, ...)` with `_rollLoot(c.type, rng)`, the same items added up as `finish` in `search.js` does, junk left out. Always set, `[]` too. `searched` stays false.
- [ ] **Step 5: `server/search.js`:** a container that is stocked already (`containerItems.has(c.id)`) is not rolled again in `finish`. `empty` is true when it is searched or stocked, and nothing is in it. `startSearch` returns for an empty one. Say in the comment at the top that the story stocks them in advance.
- [ ] **Step 6: `StoryRunner.js`:** `freshState`: `loot: Math.floor(Math.random() * 2 ** 32)`, `wood: {}`. In the constructor, before `restore()`: `dropMaterials(this.state)`, `this.state.loot ??= this.state.secret.draw * 1000 + this.state.secret.counter`, `stock(world, this.state.loot)`. Not in `restore()`, or every death fills them again.
- [ ] **Step 7:** `node --test test/storyStock.test.js test/search.test.js test/story.test.js test/story.saves.test.js`: all pass.
- [ ] **Step 8:** Commit `Story: containers without materials, empty ones stay shut (#64)`.

### Task 2: The server refuses, Miriam's line

**Files:** Modify `server/World.js` (`handlePlace`, `handleCraft`, `_dropZombieLoot`), `server/hunting.js` (`thing`), `server/story/StoryRunner.js` (`effects`), `shared/stories/quietHours.js`, `client/public/voice/`. Test: `test/storyStock.test.js`.

- [ ] **Step 1: Failing tests:**
  - `nothing can be built or crafted`: `globalInventory` filled with 99 of wood, metal and nails; `handlePlace` with `{ recipeId: 'wall', x, z, rot: 0 }` on open ground of the yard adds no structure and costs nothing. A structure `{ type: 'bench' }` put beside the player: `handleCraft` with `{ recipeId: 'bat', count: 1, benchId }` leaves it without `work`.
  - `both work in a world without a story`: the same two calls in `new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) })` with a human from `makeHuman`: a wall more, `work.jobs.length === 1`.
  - `a torch can still be planted`: one in the belt, equipped, `handlePlaceTorch` adds a structure `torch`.
  - `the dead drop nothing`: `w._dropZombieLoot(z)` 200 times: `droppedItems.size === 0`.
  - `a carcass is left alone`: a dead deer (`spawnAnimal` or what `test/` for hunting uses) beside the player: `handleHold` with `{ what: 'cut', id }` leaves `w.holds.size === 0`.
  - `Miriam gives no wood`: the effects of goal `miriam` of chapter `hatch` leave `globalInventory` `{}`, and give 80 `bullet` and 2 `medkit` (belt and inventory together).
- [ ] **Step 2:** `node --test test/storyStock.test.js`: the new ones fail, except the two about other worlds and the torch.
- [ ] **Step 3:** `if (this.story) return;` first in the three functions of `World.js`; in `thing` a carcass is `null` while `world.story`.
- [ ] **Step 4: The story:** take `{ wood: 40 }` out of the goal and the effect `e.wood` out of `effects`. `hatch1` reads exactly:
  `Twenty, maybe more. Tilo has the north, Ada the east, I am at the gate. Here is ammunition, and something for the wounds. You have your noise boxes, if you trust them. And the lift stays up until this is over: nobody rides down.`
  Its answers stay.
- [ ] **Step 5:** `node scripts/voice-lines.mjs --prune`: records 1 line, removes 1. (In a clone without `tools/voice/node_modules`: `cd tools/voice && npm install` first.)
- [ ] **Step 6:** `node --test test/storyStock.test.js test/story.test.js test/story.play.test.js test/voice.test.js`: all pass, all three endings.
- [ ] **Step 7:** Commit `Story: no building, crafting or cutting up, Miriam gives no wood (#64)`.

### Task 3: The browser, and out

**Files:** Modify `client/story.html`, `client/main.js`, `client/ui/hud.js`, `CLAUDE.md`. Test: `test/storyStock.test.js`.

- [ ] **Step 1: Failing test** `the page has no building screens`: `client/story.html` contains none of `modebanner`, `buildmenu`, `towerpopup`, `<b>B</b> build`; `client/survival.html` and `client/llmzombie.html` contain all four.
- [ ] **Step 2:** Take the three blocks, their comments and the hint out of `story.html`.
- [ ] **Step 3: `client/main.js`:** in the story `buildMenu`, `towerPanel` and `placer` are `null` (their constructors look for the removed elements), every use outside of `toggleBuildMode` and the build branches asks with `?.` (lines with `buildMenu.open`, `towerPanel.open`, `placer.body`, `placer.endDrag`). `KeyB` does nothing with `story`, like `KeyG`. No prompt for a carcass with `story`. The containers need nothing: `empty` hides the prompt already.
- [ ] **Step 4: `client/ui/hud.js`:** `setBuildMode` with `this.bannerEl?.`.
- [ ] **Step 5:** `npm test` and `npm run build`: both without errors.
- [ ] **Step 6: Look at it** in the real client (headless puppeteer): in `/story` press `B`, click, `I`, `M`, `Esc`, die once: no build view, no console error. An empty container shows no prompt, a full one opens. In Survival and on the horde hill `B` opens build mode and a wall can be placed.
- [ ] **Step 7: `CLAUDE.md`,** under Story mode, a point: no building, crafting or materials there (#64), `world.story` refuses them; `stock.js` fills the containers once from `state.loot` when the runner is made, not in `restore`; what comes up empty is furniture; a new item of the category `material` is thrown away in the story by itself.
- [ ] **Step 8:** Commit `Story: the building screens are gone (#64)`, push, `scripts/deploy.sh`.
