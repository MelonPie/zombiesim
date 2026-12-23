# Held torch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A torch in the hand lights its surroundings, and everybody else sees it (#29).

**Architecture:** The server flags whoever holds a torch. `EntityView` turns that into emitters that move, and
`WorldView` feeds them to the existing pool of 6 point lights: the player's own has a slot reserved, those of
others are ranked like any lamp.

**Tech Stack:** node, three.js, vite, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-23-held-torch-design.md`. Read it first.

## Global Constraints

- The number of lights in the scene never changes while playing: `POINT_LIGHT_POOL` stays 6, no new light.
- Light of a held torch: color 0xffa64d, range `TORCH_LIGHT_RANGE` (11), power 14, `flicker: true`.
- Never clone the flame's material (`userData.sharedMaterial`).
- `lightpick.js` and `carried.js` import no three.js, so that the tests can load them.
- Survival, story and horde share `client/main.js`: one change serves all three. `/longsim` is not touched.
- Work on `main`. Commits carry `(#29)`, never "fixes" or "closes".

## Review Focus

- Standing with the nose to a wall: the light must not end up inside it and go dark (Task 3).
- Somebody running past with a torch: their light must not drop out each time it is followed anew (Task 2).
- Respawn or teleport with the torch in hand: lit at once at the new place (Task 2).
- More torch carriers in one place than there are lights: one's own still burns (Task 2).
- A dropped, planted-out or switched torch: `torch` is gone from the state and no light stays behind (Tasks 1, 2).

## Files

| File | What for |
|---|---|
| `server/World.js` | `torch: 1` in `netState` |
| `client/render/lightpick.js` | emitters that move, a reserved slot |
| `client/render/carried.js` (new) | where the light of a carried torch is |
| `client/render/entities.js`, `character.js` | torch in the hand of a character, list of carried lights |
| `client/render/world.js`, `client/main.js` | carried lights into the pool, shadows, pool made early |
| `CLAUDE.md` | a paragraph |

---

### Task 1: The server says who holds a torch

**Files:** Modify `server/World.js` (`netState`, about line 2158). Test: `test/heldTorch.test.js` (new).

**Interfaces:** Produces: `torch: 1` on a player's entry in the state, absent otherwise. `weapon` stays `'fists'`.

- [ ] **Step 1: Write the failing test** (`make`, `player` and `equip` as in `test/hunger.test.js`, without hunger)

```js
test('the state says who holds a torch, and only while they do', () => {
  const w = make(), h = player(w), entry = () => w.netState().players.find((p) => p.id === h.id);
  equip(h, 'torch', 1);
  assert.equal(entry().torch, 1);
  assert.equal(entry().weapon, 'fists');
  h.equipped = 1;
  assert.equal('torch' in entry(), false);
  h.equipped = -1;
  assert.equal('torch' in entry(), false);
  h.equipped = 0;
  w.handlePlaceTorch(h); // the last one
  assert.equal('torch' in entry(), false);
});
```

- [ ] **Step 2:** `node --test test/heldTorch.test.js`. Expected: FAIL, `undefined !== 1`.
- [ ] **Step 3:** Add the field to `netState`, spread in like `crouch`, from `h.belt[h.equipped]?.id === 'torch'`.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit: `The server says who holds a torch (#29)`

### Task 2: Lights that move, and a reserved slot

**Files:** Modify `client/render/lightpick.js`. Test: `test/lights.test.js`.

**Interfaces:** Produces:
- An emitter may carry `moves: true`. Its object stays the same and its `x, y, z` are changed in place every frame.
- `LightSlots.step(ranked, dt, own = null)`: `own` is an emitter that is not in `ranked`.

- [ ] **Step 1: Write the failing tests** (helpers `em`, `list`, `ids`, `run`, `house` are in the file)

```js
test('a carried light is followed anew only after a metre, and keeps its rating until then', () => {
  const { ctx, y } = house(); let rays = 0;
  const r = new LightRanker(ctx, { raycast: (...a) => { rays++; return raycastVoxel(...a); } });
  const eye = { x: 12, y: y + 1.6, z: 12 }, e = { id: 't', x: 10, y: y + 1.5, z: 10, range: 11, power: 14, moves: true };
  r.setEmitters([e]); r.scan(eye, true);
  const k = r.known.get('t'), samples = k.samples;
  e.x += 0.6; r.setEmitters([e]);
  assert.equal(r.known.get('t').samples, samples);
  e.x += 0.6; r.setEmitters([e]);
  assert.equal(r.known.get('t').samples, null);
  assert.ok(r.ranked()[0].score > 0, 'still counts as seen');
  rays = 0; r.scan(eye); assert.ok(rays > 0);
  assert.ok(r.known.get('t').samples);
});

test('the own torch is lit at once and keeps its slot against anything', () => {
  const s = new LightSlots(2), own = em('own');
  s.step(list(['a', 2], ['b', 1]), 0.05);
  const moved = s.step(list(['a', 2], ['b', 1]), 0.05, own);
  assert.deepEqual(s.slots.map((x) => [x.e.id, x.level]), [['a', 1], ['own', 1]]);
  assert.deepEqual(moved, new Set([1]));
  run({ step: (l, dt) => s.step(l, dt, own) }, list(['c', 99], ['d', 98], ['e', 97]), 2);
  assert.ok(ids(s).includes('own') && ids(s).includes('c'));
  assert.equal(s.slots.find((x) => x.e.id === 'own').level, 1);
});

test('an empty slot is taken before a lamp goes out', () => {
  const s = new LightSlots(2);
  s.step(list(['a', 1]), 0.05);
  s.step(list(['a', 1]), 0.05, em('own'));
  assert.deepEqual(ids(s), ['a', 'own']);
});

test('the own torch put away: dark at once, the lamp fades back in', () => {
  const s = new LightSlots(2), l = list(['a', 2], ['b', 1]);
  s.step(l, 0.05, em('own'));
  s.step(l, 0.05);
  assert.ok(!ids(s).includes('own'));
  assert.ok(s.slots.find((x) => x.e?.id === 'b').level < 0.2);
  run(s, l, FADE);
  assert.ok(s.slots.every((x) => x.level > 0.99));
});

test('after a jump the own torch burns in the first step', () => {
  const s = new LightSlots(2), own = em('own');
  s.step(list(['a', 2], ['b', 1]), 0.05, own);
  s.clear();
  s.step(list(['c', 2], ['d', 1]), 0.05, own);
  assert.deepEqual(new Set(ids(s)), new Set(['c', 'own']));
  assert.ok(s.slots.every((x) => x.level === 1));
});
```

- [ ] **Step 2:** `node --test test/lights.test.js`. Expected: the new ones FAIL.
- [ ] **Step 3: `LightRanker.setEmitters`**: remember in the record where the samples were taken (`at`, a copy: a
  moving emitter is changed in place, so comparing with `k.e` always finds it unmoved). For `moves`, less than
  `FOLLOW = 1` m from `at` changes nothing; further away `samples = null` and a new `at`, but `score` and `turn`
  stay. For all others as today: any change of place or range begins anew.
- [ ] **Step 4: `LightSlots.step`**: with `own`, the lamps choose among `slots.length - 1`. If no slot holds
  `own.id`, it takes an empty one, else the one worth least by `worth`, at level 1, and the index goes into
  `moved`. A slot that already holds it stays at level 1 and gets the object of this step. `start` is worked
  out before `own` is placed. Without `own` nothing changes: its id is not in `ranked`, so the slot falls dark as
  for any emitter that is gone.
- [ ] **Step 5:** `node --test test/lights.test.js test/lightsWalk.test.js test/lightsUpstairs.test.js`. Expected: PASS.
- [ ] **Step 6:** Commit: `Pooled lights can move, and one can be reserved (#29)`

### Task 3: The torch in the hand of a character

**Files:** Create `client/render/carried.js`. Modify `client/render/character.js` (`GRIP`, `hold`),
`client/render/entities.js` (`interpolate`, new method). Test: `test/heldTorch.test.js`.

**Interfaces:**
- Consumes: `data.torch` (Task 1).
- Produces: `carriedLight({ x, y, z, yaw, crouch }) -> { x, y, z }` in `carried.js`;
  `EntityView.carriedLights(ownHolds: boolean) -> { own: emitter | null, others: emitter[] }`.

- [ ] **Step 1: Write the failing test**

```js
test('the light of a carried torch stays within the body, so that no wall swallows it', () => {
  for (let yaw = -4; yaw < 4; yaw += 0.3) for (const crouch of [0, 1]) {
    const p = carriedLight({ x: 5, y: 2, z: -3, yaw, crouch });
    assert.ok(Math.hypot(p.x - 5, p.z + 3) <= PLAYER.RADIUS - 0.05);
    assert.ok(p.y - 2 < (crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT) - 0.15);
  }
  const p = carriedLight({ x: 0, y: 0, z: 0, yaw: 0 }); // looking along +z the right hand is at -x
  assert.ok(p.z > 0.2 && p.x < -0.1);
});
```

- [ ] **Step 2:** `node --test test/heldTorch.test.js`. Expected: FAIL, no such module.
- [ ] **Step 3: `carried.js`**: 0.28 m ahead (`sin yaw, cos yaw`), 0.2 m to the right (`-cos yaw, sin yaw`), 1.5 m up,
  0.8 m when crouching.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5: `Character.hold('torch')`**: `modelFor('torch')` scaled to about 0.6 m, with
  `makeFlame` at its head (`HELD_FLAME` in `viewmodel.js` has the proportions for the first person). A `GRIP` entry may bring
  `scale`, `flame` and `shadow: false`; with the last its meshes neither cast nor join `shadowMeshes`. The usual rotation
  of a grip (not `upright`) is right: together with the raised arm of `_aim` it makes the model's +y point up.
- [ ] **Step 6: `EntityView.interpolate`**: `hold(data.torch ? 'torch' : data.weapon)`, and `aiming` is also true while
  `data.torch` is set, which raises the arm.
- [ ] **Step 7: `EntityView.carriedLights(ownHolds)`**: call after `interpolate`. One emitter object per
  entry, kept on it and changed in place: `{ id: 'carried-' + id, color, range, power, flicker, moves: true }` with the
  place from `carriedLight`, using the group's position and `rotation.y`. `own`: the local entry when `ownHolds`,
  whatever `data.torch` says. `others`: the rest with `data.torch`, within `cullDist` of the camera (the group is
  `visible`). Never the local one twice.
- [ ] **Step 8:** `npm test`. Expected: PASS. Commit: `Characters hold their torch, and it burns (#29)`

### Task 4: The light itself

**Files:** Modify `client/render/world.js` (`_updateLights`, `_paceShadows`, `_ensurePointPool`), `client/main.js` (`frame`).

**Interfaces:**
- Consumes: `step(ranked, dt, own)` (Task 2), `carriedLights(ownHolds)` (Task 3).
- Produces: `WorldView.setCarried({ own, others })`, `WorldView.preparePointLights()`.

- [ ] **Step 1: `world.js`**
  - `setCarried` keeps the two. When the set of ids in `others` changes, `_lightTimer = 0`, so that a torch drawn or
    put away shows at once and not up to 0.25 s later. `others` join the points of `_emitters()`; `own` goes to
    `step` as its third argument and never into the ranking. No spot takes it.
  - `own` present also makes the pool.
  - `_paceShadows`: the shadow of a light whose emitter `moves` is also drawn again once the light is 0.25 m from where it was
    last drawn. The pool's number and `castShadow` stay untouched.
  - `preparePointLights()` calls `_ensurePointPool()`.
- [ ] **Step 2: `main.js`**, in `frame` between `interpolate` and `worldView.update`:
  `ownHolds = !game.dead && inventory.equippedItemId() === 'torch'`, then `worldView.setCarried(entityView.carriedLights(ownHolds))`.
  With a torch anywhere in `inventory.belt`: `preparePointLights()`. Build view changes nothing.
- [ ] **Step 3:** `npm test && npx vite build`. Expected: both succeed.
- [ ] **Step 4: Try it in the real client** (headless Chrome with puppeteer-core, `window.__dbg`; `window.__tod` sets the
  time of day), at night, away from lamps, on `/`, `/llmzombie.html` and `/story.html`:
  1. Screenshots with and without the torch: the ground around is lit, and the torch itself is neither black nor burnt out to white.
     If it is burnt out, change the place in `carriedLight` within the limits of its test, not the power.
  2. `renderer.info.programs.length` before drawing it, while holding it, after putting it away: the same three times.
     The number of lights in the scene as well.
  3. Nose to a wall inside a house: the room is lit, the room behind the wall is not.
  4. Dig, switch the belt slot, die: the light is gone when the torch is.
  5. A second client beside the first: torch upright in the raised hand, flame at its head, light moving along without
     jumps while they run. The same in third person for one's own body.
  6. Shadow quality Low and Off, and build view: still lit.
- [ ] **Step 5:** Commit: `The torch in the hand gives light (#29)`

### Task 5: Write it down, ship it

- [ ] **Step 1:** `CLAUDE.md`, beside "Torches on walls": held torches are emitters that move (`moves`), the own one has a
  reserved slot (`own` in `LightSlots.step`), the light stays within the body's radius (`carried.js`) or walls swallow it,
  `torch` in the state is separate from `weapon`.
- [ ] **Step 2:** `npm test`, commit, push, `scripts/deploy.sh`. Look at prod once.
- [ ] **Step 3:** Mark the report solved:

```
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs solve ahxyu 'A torch in your hand now lights the ground around you like a planted one, and walls keep its light out of the next room. Other players see the torch in your hand and its light moving along with you.'"
```

- [ ] **Step 4:** Report on the issue with the screenshots' findings, as `/implement-next-issue` says.
