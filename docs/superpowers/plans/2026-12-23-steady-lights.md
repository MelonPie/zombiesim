# Lamps and torches that stay lit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No lamp or torch whose light the player can see goes out or comes on abruptly, and none shines through walls.

**Architecture:** A pure module, `client/render/lightpick.js`, ranks emitters by what the player can see of their light and gives them fixed slots that fade. `WorldView` collects the emitters, feeds the module and copies its slots onto the pooled three.js lights, all of which cast shadows that are redrawn at different rates.

**Tech Stack:** three.js 0.169, `node:test`, no new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-steady-lights-design.md`

## Global Constraints

- Point pool 8, spot pool 2, both constant. Lights are never added, removed or hidden, and `castShadow` only changes with the graphics setting: the counts are part of every shader's key.
- No more than 8 shadowed point lights: 16 textures per fragment shader is all that is guaranteed.
- The direction of view never changes a light. Nothing about light is networked.
- Fade 0.4 s out, then 0.4 s in. An emitter that is gone or without power goes out at once.
- Shadows Low and Off: no lamp shadows, as today.
- `lightpick.js` imports by relative path (`../../shared/voxel.js`) and never three.js, so that tests can load it (like `client/ui/explored.js`).
- Work on `main`; the first line of each commit ends with `(#10)`, never "fixes/closes #10".

## Review Focus

1. The player digs through or builds up a wall beside a lamp: the light follows within a second, no reload. → Tasks 1 and 3
2. Teleport, respawn, first frame: the lights there are on at once, no fade from black. → Task 2
3. A generator dies while its lamps are in slots: dark at once, and torches take the slots. → Task 2
4. Dozens of emitters outdoors (street lamps of /longsim, a torch-lit base): the work per frame stays the same. → Task 1
5. Seen from above (build mode, /pathdebug, /battle, /longsim), where the roof hides everything from the eye: the nearest lights are lit, as today. → Task 1

---

### Task 1: Rank emitters by what can be seen of their light

**Files:** Create `client/render/lightpick.js`, `test/lights.test.js`. Modify `server/story/StoryRunner.js` (export `LAMPS`, `TORCHES`).

**Interfaces — produces:**
- Emitter: `{ id, x, y, z, range, power }`, the position being that of the light itself (flame, bulb), plus anything the caller adds.
- `class LightRanker { constructor(vctx, { perFrame = 3, max = 24 } = {}) }`
- `.setEmitters(list)`; samples are kept per `id` while the position is the same.
- `.scan(eye, all = false)`: rates the next `perFrame` of the `max` nearest emitters (all of them with `all`), `eye = { x, y, z }`.
- `.ranked() -> [{ e, score }]`, best first. Seen: `score > 0`. Not seen: `score = -distance²`, with 1e4 added when another floor lies between.
- `.voxelsChanged(keys)`: forgets the samples of emitters within `range` of a changed voxel (`parseVkey`).

How it rates, tried out on the silo (12 rays all round per lamp were too few; 1 m spacing works):
- *Samples:* find the floor under the light with a ray straight down. For every point of a 1 m grid on that floor, offset by 0.13 m, within `0.7 * range` horizontally, cast from the light to the point 0.3 m below the floor and keep the hit, pulled back 0.15 m. About 50 per light, on floors and walls.
- *Score:* sum over the samples (and the light itself, `t = 0`) with a free line to the eye of `power / (1 + t²) / (4 + q²)`; `t` = light to sample, `q` = sample to eye. A line is free when `raycastVoxel` up to 0.15 m before its end hits nothing.
- A ray costs about 2.5 µs, so a full round over the silo is about 5 ms. That is why it is spread over frames.

- [ ] **Step 1: Write the failing tests** in `test/lights.test.js`. World: `generateStoryWorld()` with `makeVoxContext`; floors at y -5.5 and -2; walkable squares are `'.'` in `silo.plan[floor][z + 14][x + 22]`, eye at their centre, 1.6 m up. Emitters from `LAMPS` / `TORCHES`: lamp light at floor + 2.39, range 13, power 26; torch at floor + 1.25, range 11, power 14. Independent truth: emitter `e` is needed at a square if some square of that floor, with its centre within `0.65 * range` of `e`, has a free line both to `e` and to the eye (0.1 m above the floor).

```js
test('downstairs in the silo every light one can see the effect of is among the first 8', () => {
  assert.ok(squaresMissing(0) <= 3);           // of 484; 163 with the old rule and 6 lights
});
test('upstairs only where more than 8 are in view', () => {
  const { missing, missingWithRoom } = upstairs(); // missingWithRoom: 8 or fewer have score > 0
  assert.ok(missing <= 95);                    // of 630; 456 before
  assert.ok(missingWithRoom <= 6);
});
test('a wall that is dug away lets the light be seen', () => { /* a lamp behind a wall: score < 0; add the wall's voxels to destroyed, voxelsChanged(keys), scan(eye, true): score > 0 */ });
test('from above the roof the nearest come first', () => { /* eye 30 m up over a covered building: every score < 0, order is by distance */ });
test('200 emitters cost no more per frame than 24', () => { /* wrap vctx or count through an injected raycast: rays of one scan() <= perFrame * 200 */ });
```

- [ ] **Step 2:** `node --test test/lights.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `LightRanker`. Computing the samples of a new emitter counts as its turn in that frame. An emitter not rated yet ranks by distance.
- [ ] **Step 4:** Same command. Expected: PASS, in under 20 s.
- [ ] **Step 5:** Commit: `Lights are ranked by what can be seen of them (#10)`

### Task 2: Slots that stay put and fade

**Files:** Modify `client/render/lightpick.js`, `test/lights.test.js`.

**Interfaces — consumes** `ranked()`. **Produces:** `class LightSlots { constructor(size) }`, `.slots: [{ e: Emitter | null, level: 0..1 }]`, `.step(ranked, dt) -> Set<number>` (the slots that got another emitter in this step, for their shadows). `const FADE = 0.4`.

Rules: the chosen are the first `size` of `ranked` after a bonus for whoever has a slot (`score * 1.5` if positive, `score / 1.5` if negative). A slot whose emitter is not chosen fades out, and only then takes the best chosen one without a slot, at level 0. If an emitter comes back while fading out, it fades in again from where it is. `slot.e` is refreshed from `ranked` by `id` in each step; an id no longer in it empties the slot at once. If no slot holds an emitter, all are filled at level 1.

- [ ] **Step 1: Write the failing tests**

```js
test('nothing jumps: a level moves by at most dt / FADE', ...);          // along a walk over neighbouring squares of the silo at 3 m/s, dt 1/60
test('a chosen emitter never changes its slot', ...);                    // same walk
test('standing on a border does not alternate', ...);                    // two emitters, scores swapping by 10% each step, size 1: the slot never changes
test('the first step lights everything at once', ...);                   // levels all 1
test('a jump to another place lights that place within 2 * FADE', ...);
test('an emitter that is gone is dark in the same step', ...);           // and its slot goes to the next best
test('more slots than emitters leaves the rest empty', ...);             // e null, level 0
```

- [ ] **Step 2:** `node --test test/lights.test.js`. Expected: the new ones FAIL.
- [ ] **Step 3:** Implement `LightSlots`.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit: `Lights keep their slot and fade (#10)`

### Task 3: The game uses it, with shadows for every light

**Files:** Modify `client/render/world.js` (`_updateLights`, both `_ensure…Pool`, `setTorchShadows`, `update`, the voxel diff in `applyWorld`), `client/main.js:729` and `:1114`, `CLAUDE.md` ("Powered lighting").

**Interfaces — consumes** `LightRanker`, `LightSlots`. **Produces:** `WorldView.update(pos, dt, eye = { x: pos.x, y: pos.y + 1.6, z: pos.z })`; `setTorchShadows(on: boolean)`.

- [ ] **Step 1: See the fault first.** Run server and vite, open story mode with Shadows on Full (`window.__dbg` gives `worldView`, `camera`, `renderer`). Walk or fly the lower floor from the room of the report (x 17.6, z -8.5) through the hallway to the west, and one round upstairs. Keep a picture of that room, one place where a light goes out, `renderer.info.programs.length` and the mean frame time in the silo and beside a dozen planted torches. If nothing goes out, stop and write that on the issue: the cause would be another one.
- [ ] **Step 2: Emitters.** Every `LIGHT_REFRESH` build the list from `this.structures`: torches, lit lamps, `glows`, `streetlight`, with the light positions, colours, ranges and intensities that `_updateLights` uses today (`power` = intensity); `lampGlow` keeps following `isPowered`. A structure added or removed rebuilds it at once (where `_nearPoints = null` is now). Floodlights go to a second ranker and `LightSlots(2)`; `power` = `POWER.FLOOD_INTENSITY`, `range` = `POWER.FLOOD_RANGE`, position = the mast head, and as samples the hits of 5 rays: the middle of the beam and 0.3 rad to each side, up and down. For that an emitter may bring `rays: [[dx, dy, dz], …]`, which `LightRanker` uses instead of the grid; add a test that a floodlight whose beam ends in view is seen although its mast is not.
- [ ] **Step 3: Lights.** `POINT_LIGHT_POOL = 8`. Each frame `scan(eye)`, `step(ranked(), dt)`, then copy slot i onto light i, `intensity = power * level` (times the flicker for torches). Empty slots are parked as today. Rankers are made anew where the layout is taken over and `this.vctx` is made anew (`world.js:135`); the voxel diff calls `voxelsChanged(changed)`. `main.js` passes `camera.position` as `eye`.
- [ ] **Step 4: Shadows.** `setTorchShadows(on)` sets `castShadow` of the whole pool; the default for pages without the setting is on. Each pooled point light has `shadow.autoUpdate = false`; `shadow.needsUpdate = true` for the two lit ones nearest to the eye in every frame, for slots returned by `step`, for lights within range of changed voxels, for all once on creation or when the setting changes, and for one of the others in turn every 0.05 s. `main.js` still decides when `renderer.shadowMap` renders at all.
- [ ] **Step 5: Run** `npm test` and `npx vite build`. Expected: all pass, build without errors.
- [ ] **Step 6: Look again.** The same walk as in step 1. Expected: no abrupt change, no light through a wall or floor, turning round changes nothing, `programs.length` stays constant after the first seconds, no console errors about texture units. Also: dig a hole in a wall beside a lamp, remove a generator, build mode, `/pathdebug`, `/battle`, `/longsim`, and Shadows on Low.
- [ ] **Step 7: Cost.** Compare frame times with step 1 on the same machine and say which renderer it was (SwiftShader says little about a real card). More than 15% slower: redraw the others every 0.1 s, then 0.2 s; still slower: pool of 6, adjust the numbers in the tests, and say so on the issue.
- [ ] **Step 8: Too dark?** If a room or hallway of the silo has no light at all where one has to walk, add a torch there to `TORCHES` in `StoryRunner.js`, and run `node --test test/story.test.js test/story.play.test.js`.
- [ ] **Step 9:** Update "Powered lighting" in `CLAUDE.md`: pool of 8, chosen by what can be seen, slots and fades, all cast shadows and why no more than 8. Commit: `Lamps and torches no longer go out while they can be seen (#10)`

### Task 4: Deploy and report

- [ ] **Step 1:** `scripts/deploy.sh`, then open story mode on prod once and check the console.
- [ ] **Step 2:** In the prod container: `node scripts/reports.mjs solve 2026-12-22T23-52-39-379Z-z5hqs "…"`, one paragraph for players: lights are now chosen by what you can see, fade, and no longer shine through walls.
- [ ] **Step 3:** Report on the issue: what was seen before and after, pictures or where to find them, frame times, torches added, and anything reduced in step 7 of task 3. Ask Alex to check the frame rate on a real graphics card.
