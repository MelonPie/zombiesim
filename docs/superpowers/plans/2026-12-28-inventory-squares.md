# Inventory squares Implementation Plan (#80, #82)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every inventory grid is 8 x 5 squares, and one's own things stay on the square one puts them on.

**Architecture:** `h.inventory` stays `{ id: qty }`. Beside it the server keeps `h.squares`, a list of item ids and `null`, for the picture only.
Pure functions in `shared/squares.js` keep it right; it is arranged just before the own inventory is sent and saved wherever the inventory is saved.

**Tech Stack:** node, `node --test`, plain DOM client.

**Spec:** `docs/superpowers/specs/2026-12-28-inventory-squares-design.md`

## Global Constraints

- 8 columns, 5 rows, 40 squares; more than 40 kinds: whole rows more. Squares stay 56 px with 6 px gap.
- Survival, horde, story. `/longsim` untouched. No limit (#75), no locked rows, no splitting, no sort button.
- Only one's own grid can be sorted; chest, base and survivor's bag stay packed to the front.
- No rule of the game reads `h.squares`; sorting never changes an amount.
- Work on `main`, commits carry `(#80)` and `(#82)`, never "fixes" or "closes".

## Review Focus

- An account, a story save or a body without `squares`, or with rubbish in it: today's order, no crash (Task 1, Task 3).
- A message with a bad `to.index` (-1, 1.5, "3", 1e9, missing): nothing moves, and things handed over still arrive (Task 2).
- A chest that has no room for what one gives, or an item one no longer has: no ghost on a square (Task 2).
- Dying or taking over a crew member with things of their own: own order stays, theirs fill gaps (Task 3).
- An update from the server while one is dragging: drawn after the drop, amounts and squares together (Task 4).

---

### Task 1: The order

**Files:** Create `shared/squares.js`, `test/squares.test.js`

**Interfaces, produces:**
- `COLS = 8`, `SQUARES = 40`
- `arrange(squares, inventory) -> (string|null)[]`: a new list. Every id with `qty > 0` exactly once: known ids keep their (first) index, new ones go in
  the order of the map to the first gap. Everything else is `null`. Length is a multiple of 8, at least 40, just enough for the last filled square.
  `squares` that is no array counts as empty.
- `moveTo(squares, id, index) -> boolean`: changes the list in place, swaps the two. `false` and no change if `id` is not in it or `index` is no integer in `0..squares.length - 1`.

- [ ] **Step 1: Failing tests** in `test/squares.test.js`

```js
const at = (list) => Object.fromEntries(list.flatMap((id, i) => (id ? [[id, i]] : [])));
test('without an order things lie as they did before', () => {
  for (const old of [undefined, null, 'x', {}, [7, {}, 'gone']]) {
    const l = arrange(old, { wood: 5, nails: 2, glass: 0 });
    assert.equal(l.length, 40); assert.deepEqual(at(l), { wood: 0, nails: 1 });
  }
});
test('a find takes the first gap, nothing else moves, what is gone frees its square', () => {
  const l = arrange([null, 'wood', null, 'nails'], { nails: 1, wood: 1, cloth: 1 });
  assert.deepEqual(at(l), { cloth: 0, wood: 1, nails: 3 });
  assert.deepEqual(at(arrange(l, { nails: 1, cloth: 1 })), { cloth: 0, nails: 3 });
});
test('move and swap', () => {
  const l = arrange([], { wood: 1, nails: 1 });
  assert.ok(moveTo(l, 'wood', 39)); assert.deepEqual(at(l), { nails: 1, wood: 39 });
  assert.ok(moveTo(l, 'wood', 1)); assert.deepEqual(at(l), { wood: 1, nails: 39 });
  for (const i of [-1, 1.5, '3', 1e9, NaN, undefined, 40]) assert.equal(moveTo(l, 'wood', i), false);
  assert.equal(moveTo(l, 'gone', 3), false); assert.deepEqual(at(l), { wood: 1, nails: 39 });
});
test('41 kinds make a sixth row, which goes again', () => {
  const inv = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, 1])), l = arrange([], inv);
  assert.equal(l.length, 48); delete inv.k40; assert.equal(arrange(l, inv).length, 40);
});
```
Add a fifth: 500 seeded random steps (add a kind, remove a kind, `moveTo` a random square, then `arrange`); after each one the sorted ids of the list equal
the sorted kinds of the inventory, and every kind that was there before the `arrange` has kept its index.

- [ ] **Step 2:** `node --test test/squares.test.js`, expected: FAIL, module not found.
- [ ] **Step 3:** Write `shared/squares.js`.
- [ ] **Step 4:** Same command, expected: all pass.
- [ ] **Step 5:** Commit `Inventory: an order for the squares (#80)`.

### Task 2: Moving things

**Files:** Modify `server/World.js` (`handleBeltMove`, about line 2194), `server/crew.js` (`moveGear`, about line 36); create `server/squares.js`; test `test/squares.move.test.js`

**Interfaces:**
- Consumes: `arrange`, `moveTo`.
- Produces in `server/squares.js`: `squaresOf(h) -> list` (arranges, stores in `h.squares`, returns it); `sortSquare(h, id, index)`;
  `aimSquare(h, id, index)`: called BEFORE something is put into the own inventory; when `id` is not in it yet and `index` is an empty square, it writes `id` there. If
  nothing arrives after all, the next `squaresOf` takes it out again.

- [ ] **Step 1: Failing tests** through `world.handleBeltMove(h, { from, to, qty })`, with the helpers `make`, `player`, `base`, `chest` copied from `test/stash.test.js`:
  - `player -> player` with `{ zone: 'player', id: 'wood' }` to index 39: `squaresOf(h)[39] === 'wood'`, `h.inventory` deep-equal to before; onto a filled square: both swapped.
  - `belt -> player` index 20: the item is at 20. Onto a filled square: first gap, and what lay there has not moved.
  - `global -> player` index 20 in a base with a chest: at 20. When one already has the kind: stays at its old square, amount added.
  - `crew -> player` index 20 (bag open as in `test/survivor.test.js`; set `world.crewViewers`): at 20. Without `index`: first gap, and it arrives.
  - each of `-1, 1.5, '3', 1e9, undefined` as index from belt: the item arrives, in the first gap.
  - `aimSquare` for something that then does not arrive: `squaresOf(h)` does not contain it.
- [ ] **Step 2:** `node --test test/squares.move.test.js`, expected: FAIL.
- [ ] **Step 3:** Write `server/squares.js`. In `handleBeltMove` add the branch `from.zone === 'player' && to.zone === 'player'` (`sortSquare`), and call `aimSquare` before each `toGrid.put`
  when `to.zone === 'player'`; the same before the `put` in `moveGear`. The final `pushBeltUpdate` stays.
- [ ] **Step 4:** In one call, at the same time: `node --test test/squares.move.test.js`, `node --test test/stash.test.js`, `node --test test/survivor.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit `Inventory: things go to the square one drops them on (#80)`.

### Task 3: Sending and saving

**Files:** Modify `server/index.js` (WELCOME about 804, targeted INVENTORY about 1142, every `saveBelt` call), `server/accounts.js` (load, `saveBelt`), `server/Player.js` (`joinWorld`),
`server/survivorGear.js` (`inheritGear`, `strip`), `server/startOver.js` (`keep`), `server/story/StoryRunner.js` (`spawnPlayer`, `checkpoint`); test `test/squares.keep.test.js`

**Interfaces:**
- Consumes: `squaresOf(h)`.
- Produces: field `squares` in S2C.WELCOME and beside `player` in S2C.INVENTORY; `saveBelt(token, belt, inventory, hunger, squares)`, fifth argument optional like the others; `profile.squares`; `state.body.squares`.

- [ ] **Step 1: Failing tests** (`PLAYERS_FILE` set to a temporary file before the import, as in `test/hunger.test.js`):
  - account: `claim`, `joinWorld`, wood to 39, `saveBelt(..., h.squares)`, `leaveBody`, `joinWorld` again: wood at 39; the body left behind has no order of the player's.
  - the file on disk, loaded by a second import of `accounts.js` (`?again`) with `loadAccounts`, has it too; a profile without `squares` joins with today's order.
  - `inheritGear(dead, body)` with cloth on the crew member: wood still at 39, cloth in the first gap.
  - story: sort, `checkpoint()`, `spawnPlayer` again: the same square; a state whose `body` has no `squares` works (pattern: `test/story.saves.test.js`).
- [ ] **Step 2:** `node --test test/squares.keep.test.js`, expected: FAIL.
- [ ] **Step 3:** Implement. Both messages send `squaresOf(human)`. `inheritGear` sets `body.squares = dead.squares`, `strip` sets `[]`. `loadAccounts` lists its fields one by one: without `squares` there the order
  is lost at every restart. `grep -rn "saveBelt(" server` must show no call without the fifth argument.
- [ ] **Step 4:** At the same time in one call: `test/squares.keep.test.js`, `test/hunger.test.js`, `test/startOver.test.js`, `test/startOver.server.test.js`, `test/stash.server.test.js`, `test/story.saves.test.js`, each with `node --test`. Expected: all pass.
- [ ] **Step 5:** Commit `Inventory: the order is kept with the things (#80)`.

### Task 4: The page

**Files:** Modify `client/ui/inventory.js`, `client/ui/styles.css:164`, `client/main.js:316,352`; test `test/inventoryView.test.js`

**Interfaces:**
- Consumes: `COLS`, `SQUARES`, `arrange` from `@shared/squares.js`; `m.squares`.
- Produces: `setPlayer(p, squares)`.

- [ ] **Step 1: Failing tests** in `test/inventoryView.test.js` (its nodes; `setUp` also has to renew `player-grid`):
  - `setPlayer({ wood: 2 }, squares with wood at 39)`, open: 40 cells, only cell 39 not `empty`, `dataset.dropIndex` 39.
  - `setPlayer({ wood: 2 })` without squares: wood in cell 0. `setGlobal` with 3 kinds: 40 cells, the first three filled. 41 kinds: 48.
  - an update during a drag: cells unchanged until `_onUp`, then amounts and squares are the new ones.
  - a click with a survivor's bag open calls `beltMove` with a `to` that has no `index`.
- [ ] **Step 2:** `node --test test/inventoryView.test.js`, expected: the new ones FAIL.
- [ ] **Step 3:** `_renderMapGrid` draws a list of squares: `arrange(this.squares, map)` for the zone `player`, `arrange([], map)` for the others. `.grid` gets `repeat(8, 56px)`. The click sends `{ zone }` alone.
  Everything else of a cell (drag, Eat) stays.
- [ ] **Step 4:** Same command, expected: all pass.
- [ ] **Step 5:** Commit `Inventory: 8 x 5 squares, drawn where things lie (#80) (#82)`.

### Task 5: Look at it, notes, deploy

- [ ] **Step 1:** Real client, headless (puppeteer as in earlier issues), own server with its data in a temporary folder. The three pages can run at the same time. In each of `/survival`, `/llmzombie`, `/story`: drag an item to the last
  square, swap two, close and open. Survival and story: load the page again, it lies there still (story: after a checkpoint). Horde: a new body is expected.
- [ ] **Step 2:** Pictures at 1366 x 768 and 1920 x 1080 with a chest and with a survivor's bag open: nothing outside the screen that cannot be scrolled to, hint and "Get starting gear" not over the squares, the belt reachable for a drop. UI scale 150% once.
- [ ] **Step 3:** `npm run build` and `npm test`, at the same time in one call. Expected: no failures.
- [ ] **Step 4:** `CLAUDE.md`, one short paragraph: `h.squares` is only the picture, arranged on sending; whoever saves or hands on `h.inventory` takes it along; `aimSquare` comes before the `put`; #75 will need an id more than once in it.
- [ ] **Step 5:** Commit, push, `scripts/deploy.sh`, mark the reports `glcna` and `wq4h0` solved with `scripts/reports.mjs solve` in the container, report on #82 with the pictures, and say on #80 that it was built with #82.
