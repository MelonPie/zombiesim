# Base Marker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Survival one can build a marker that makes the 25 m square around it a base, with a border in build mode and a menu to name it.

**Architecture:** A base IS the marker's structure record (`type: 'base'`, `name`), so saving and the world message work as they are. The geometry is pure and shared (`shared/bases.js`), so the server's refusal and the red ghost cannot disagree. `opts.bases` switches it on for the Survival world only; the client learns it from WELCOME.

**Tech Stack:** Node, `node --test`, three.js

**Spec:** `docs/superpowers/specs/2026-12-25-bases-design.md`, "Card 1, #63". Cards #68, #69, #70 are NOT part of this.

## Global Constraints

- Area: 25 m a side along the axes, marker in the middle, at every height. Two areas may touch, not overlap.
- Recipe: label `Base`, 5 wood, 2 cloth. 200 hp. Survival only: not offered and not placeable in horde, story, `/longsim`.
- Name: 24 characters at most, "Base 1", "Base 2"... until changed. Anybody may change it. Untrusted: only ever added as text nodes or input values, never `innerHTML`.
- The global stash stays exactly as it is until #68.
- Work on `main`, commits carry `(#63)`, never "fixes #63".

## Review Focus

- Typing a name with `e`, `m`, `b` or a space in it: no game key may react, and no movement key may stay down (Task 3).
- The marker is chewed down, or the player dies or walks off, while its menu is open: the menu closes, the mouse is given back (Task 3).
- A name of blanks, of 500 characters, with `<img onerror>`, or no string at all: server and page stay whole (Task 1, Task 3).
- "Base 2" of three is gone: the next one is called "Base 2", never a name twice (Task 1).
- The border over a hill, a lake or through a house: always visible, never under the ground (Task 2).

---

### Task 1: The base on the server

**Files:** Create `shared/bases.js`, `server/bases.js`, `test/bases.test.js`. Modify `shared/constants.js` (`STRUCTURES`), `shared/recipes.js`, `shared/protocol.js`, `server/World.js` (`handlePlace`), `server/index.js` (Survival world at line ~95, `sendWelcome`, message switch, `actionDetail`), `test/yard.test.js`

**Interfaces:** Produces
- `shared/bases.js`: `BASE = { SIZE: 25, NAME: 24 }`; `inBase(base, x, z) -> boolean` (edge included); `basesOverlap(a, b) -> boolean` (strict, on `{x, z}`); `baseAt(structures: Iterable, x, z) -> record | null`; `baseInTheWay(structures: Iterable, x, z) -> record | null`
- `server/bases.js`: `newBaseName(world) -> string`; `renameBase(world, h, { id, name }) -> boolean`
- `STRUCTURES.base = { health: 200, half: 0.5, height: 1.1 }`; `BUILD_RECIPES.base` with `bases: true` and `about: 'makes the 25 m around it a base'`
- `C2S.BASE_NAME = 'baseName'`, `{ id, name }`; WELCOME carries `bases: true` where `opts.bases`

- [ ] **Step 1: Tests** in `test/bases.test.js`, with `make`, `player`, `build` as in `test/yard.test.js` plus `{ bases: true }`:
  - `a marker makes a base`: built at (24, 20): `type === 'base'`, `name === 'Base 1'`, `hp === 200`, cost paid; `baseAt` finds it at 12.4 m along x and at the corner (12.4, 12.4), not at 12.6 m.
  - `areas may touch, not overlap`: a second one 24.5 m away: no structure, nothing paid, event `placeBlocked` with `reason: 'Too close to another base'`; at 25 m it stands. (Stand the player there first; `floorFor` goes by the player.)
  - `names are never given twice`: three bases, delete the second, build another: `'Base 2'`.
  - `renaming`: within reach `'  Mill   Lane '` becomes `'Mill Lane'` and sets `world.dirty`; 500 characters are cut to 24; `''`, `'   '`, `5`, `null`, `{}` return false and change nothing; from 10 m away, dead, or with the id of a bench: false.
  - `only where there are bases`: without `opts.bases` nothing is placed or paid.
  - `it survives a save`: `applySnapshot(JSON.parse(JSON.stringify(w.snapshot())))` in a second world: name and place are the same, and `netWorld()` carries `name`.
- [ ] **Step 2:** `node --test test/bases.test.js`: fails, module missing.
- [ ] **Step 3: Build it.** In `handlePlace`, right after the recipe is found: `if (recipe.bases && !this.opts.bases) return;`; the overlap test goes beside the other `placeBlocked` ones, before paying. The record gets `name: newBaseName(this)`. `renameBase` turns every run of white space and control characters into one space, trims, cuts to `BASE.NAME`, trims again; reach is `PLAYER.INTERACT_RANGE * 1.5` and `world.atHand`. Pass `bases: true` to the Survival `World` only.
- [ ] **Step 4:** In `test/yard.test.js` the count of 17 is about inventions: filter `r.about && !r.bases`.
- [ ] **Step 5:** `npm test`: green, `solids.test.js` too.
- [ ] **Step 6:** Commit `Bases: a marker one can build, with an area and a name (#63)`.

### Task 2: What it looks like, and its border in build mode

**Files:** Create `client/render/base.js`, `client/render/baseBorder.js`, `test/baseBorder.test.js`. Modify `client/render/assets.js` (`makeStructure`), `client/debug/catalog.js`, `client/game/building.js`, `client/ui/buildMenu.js`, `client/main.js`

**Interfaces:** Consumes `BASE`, `baseInTheWay`. Produces
- `makeBase() -> THREE.Group` in `base.js`, `userData.glows = true`, `userData.flameAt`
- `borderPoints(base, groundY: (x, z) => number) -> [x, y, z][]` in `baseBorder.js`: a closed ring, a point every 0.5 m
- `class BaseBorders { constructor(scene, worldView); show(on); update(ghost: { x, z, ok } | null) }`

- [ ] **Step 1: Test** `borderPoints` with `groundY = (x, z) => x * 0.3 + 1`: 200 points, each on the edge of the square, neighbours 0.5 m apart round the corner too, every `y` is `groundY + 0.06`.
- [ ] **Step 2:** `node --test test/baseBorder.test.js` fails.
- [ ] **Step 3: The marker.** The torch of `makeStructure('torch')` in the middle, round it within 0.5 m a wooden box, a sack, a rolled blanket and a can, from boxes and cylinders as in `settlement.js`. The flame comes from `makeFlame`; its material is shared, never clone it. `glows` is what makes `_emitters` light it.
- [ ] **Step 4: The border.** Per base a ribbon standing on the points, 0.35 m high, transparent, `depthWrite: false`, both sides, `0xffb347`; the ghost's own green `0x2ecc71` or red `0xe74c3c`. Heights from `worldView.groundY`, over water the water's surface (`waterTop`). A line of the same points with `depthTest: false` and opacity 0.35 keeps it visible behind houses. Build a ring when the list of bases (id, x, z) changes or build mode opens, not every frame; the ghost's when its cell changes. Dispose of geometry that is replaced.
- [ ] **Step 5: Placer and menu.** `BuildPlacer.valid` for `base` also asks `baseInTheWay(Object.values(world.structureData), gx, gz)`; one marker a click, no dragged line (as with beds). `BuildMenu.bases` (false until WELCOME says otherwise) hides recipes with `bases: true`. `toggleBuildMode` calls `show`.
- [ ] **Step 6:** `npm test`, then in the browser (the headless recipe from memory `zombiesim-client-verification`): build one on level ground and one on a slope, screenshots by day, at night and in build mode; a second one too close is red and refused with its reason; `/llmzombie` does not offer it. `renderer.info.programs.length` does not grow when a second marker comes into view.
- [ ] **Step 7:** Commit `Bases: the marker's look and the border in build mode (#63)`.

### Task 3: The marker's menu

**Files:** Create `client/ui/basePanel.js`, `test/basePanel.test.js`. Modify `client/main.js`, `client/net.js` (`renameBase(id, name)`, beside `use`), `client/ui/styles.css`

**Interfaces:** Consumes `C2S.BASE_NAME`, `BASE`. Produces `class BasePanel { constructor({ onRename(id, name), onClose() }); show(record); refresh(record | null, distance); close(); get open; get id; sections: HTMLElement }`. #68 and #69 put their parts into `sections`.

- [ ] **Step 1: Tests** (a small stand-in for `document`, as `test/storyVoices.test.js` has one; no new package):
  - a name `<img src=x onerror=1>` ends up as `input.value` and creates no element
  - `keydown` and `keyup` in the input call `stopPropagation`; Enter sends the name once, Escape closes without sending
  - `refresh(null, 0)` and `refresh(record, 4.1)` close it and call `onClose` once; `refresh` while somebody types does not overwrite the input
- [ ] **Step 2:** `node --test test/basePanel.test.js` fails.
- [ ] **Step 3: The panel** `#basepanel`, in the style of `#towerpopup`: title "Base", the name as an input (`maxLength` 24) with a Save button, the line `25 × 25 m around this marker`, `sections`, Close.
- [ ] **Step 4: Into `main.js`.** In `bestInteraction` a structure of type `base`: `<b>E</b> ${name}`, through a text-safe helper, because prompts are set with `innerHTML` (check `hud.setPrompt`; escape `& < > "`). Opening releases the mouse and calls `fps.releaseKeys()`. `basePanel.open` joins every guard that has `wheel.open`, `closePanels`, death, and `#basepanel` the list of panels in `mousedown`. S2C.WORLD and S2C.STATE call `refresh`.
- [ ] **Step 5:** `npm test`, then in the browser: open, rename to `Mühle <b>am</b> See`, seen in a second browser, still there after a server restart; typing `embw ` moves nothing; walk off, and it closes.
- [ ] **Step 6:** Commit `Bases: the marker's menu (#63)`.

### Task 4: Notes and deploy

- [ ] **Step 1:** In `CLAUDE.md` a paragraph "Bases": the record is the base, `shared/bases.js`, `opts.bases`, names are untrusted, the global stash is still global until #68.
- [ ] **Step 2:** `npm test`, commit, push, `scripts/deploy.sh`. On prod: the world loads, "Base" is in the build menu. Build none there: that is Alex's world.
- [ ] **Step 3:** Report on the issue with a screenshot of marker and border. Leave bug report `evrhn` open: it is solved with #68 and #69.
