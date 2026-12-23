# Story bunker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The story "Quiet Hours" plays in a bunker inside a mine that feels like Romero's "Day of the Dead" (1985), with a working lift, the dead in caves of their own, and a flight through those caves (#8).

**Architecture:** The silo stays one buried building drawn from a plan, only larger, with two new letters for rock. What stands in it (bars, gates, furniture) are `wall` structures with a `look`, as the pen's bars are today, so collision, path search and network need nothing new. The lift is a small server class plus "platforms", rectangles of floor that `supportHeight` knows about.

**Tech Stack:** node, ws, three.js, vite, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-23-story-bunker-design.md`, map beside it (`…-map.png`). Read both first.

## Global Constraints

- Our story, cast, names and title stay. No name or line of the film.
- No Meshy credits: everything new is built in code, like `client/render/car.js`.
- Old saves keep working: goal numbers of existing goals before `walk` do not move.
- The player can never get stuck; no goal may become impossible.
- Fixed light pools: never change the number of lights in the scene.
- Only story mode changes. Hooks in shared code sit behind `world.story`, `b.plan` or data only this world has.
- Coordinates: metres, x east, z south (north is -z), floor 0 the lower one, 1 the upper one, `surface` outside.
- Commits carry `(#8)`, never "fixes" or "closes". Work on `main`. Findings go on the issue.

## Review Focus

- Dying or reconnecting in the middle of the flight, or on the moving lift: back at a goal that can be finished, nobody in rock or in mid-air (Tasks 5, 6).
- Shooting everything in the caves through the gates before or during "Edda's Bench": others follow, the goal stays possible (Task 4).
- Standing under the lift when somebody sends it down, or jumping off half way: no crushing, no falling out of the world (Task 5).
- A save made on the old map, at `walk`, `leave` or `listenagain`: loads and ends in the same ending (Task 6).
- Walking the surface above the caves: no trees missing in a large rectangle, no hole to fall into, nobody below noticed or pushed (Tasks 2, 5).

## Files

| File | What for |
|---|---|
| `shared/blocks.js`, `shared/voxel.js` | rock, two plan letters, roof hatches in a drawn building |
| `shared/worldgen.js` | `SILO`, `siloPlan()`, `generateStoryWorld()`, ladders that lead out |
| `server/planField.js` | ladders as exits |
| `shared/stories/quietHours.js`, `index.js` | places, goals, lines, `check()` for the new words |
| `server/story/dressing.js` (new) | lists of what stands in the bunker: lamps, torches, generators, furniture, fence |
| `server/story/lift.js` (new) | the lift and the lids |
| `server/story/StoryRunner.js`, `lock.js`, `pilot.js`, `llmPilot.js` | using all of it |
| `client/render/mine.js` (new) | looks of the furniture, fence, wreck, lift |
| `client/render/assets.js`, `textures.js`, `client/story/ui.js` | rock texture, `look` to mine.js, lift, words |
| `test/story.test.js`, `test/story.bunker.test.js` (new) | tests |

Between Task 2 and Task 4 some tests in `story.test.js` and all of `story.play.test.js` fail because the lock still looks for its old places. Deploy only after Task 9.

---

### Task 1: Rock, hatches and ladders in drawn buildings

**Files:** Modify `shared/blocks.js`, `shared/voxel.js` (`planOf`, `planned`), `shared/worldgen.js` (`buildingLadderStructures`), `server/planField.js` (`gridOf`), `server/path.js:183`, `client/render/textures.js`. Test: `test/story.bunker.test.js`.

**Interfaces, produces:**
- Material `rock: { durability: 2500, variants: 3, tint: 0x6e6256 }`; `path.js` treats it like `concrete` (Infinity).
- Plan letters `r` solid rock and `c` open cave with rock floor, beside `#`, `.`, `w`, `O`. The ceiling (`k === ny - 1`) is rock over a column whose lower letter is `c` or `r`.
- `roofHatches` of a building with a plan are open in the roof row as well (above it `columnMaterialAt` does it already).
- A ladder record may say `out: true`: it reaches from its `level` to the surface, whatever is between.
- `gridOf` counts `c` as open, and every ladder with `out` as an exit `{ cell, x, z }`.

- [ ] **Step 1: Failing tests.** Build a small world in the test: 12 x 12 m, `buried`, two levels, lower floor `c` with an `r` rim and one `.` room, upper floor `O`, a 2 x 2 m roof hatch and an `out` ladder. Assert: `voxelMaterialAt` gives `rock` for floor, wall and ceiling of the cave and `concrete` for the room's; the column of the hatch is open from floor to sky; `ladderLinks(world)` has one link with `y1` at the surface; `findHumanPath` from the cave to a point 8 m outside is `done`, and back.
- [ ] **Step 2:** `node --test test/story.bunker.test.js` fails.
- [ ] **Step 3: Implement.** Unevenness, in `planned()` only: a hash of (gx, gz) gives `h` 0-2; for a `c` column the top `h` rows under the ceiling are rock, and where one of the 8 neighbours is `r`, rows from 6 above the floor (3 m) upwards are rock if the hash of (gx, gz, k) is odd. Nothing below 3 m, so no way gets narrower. Texture: `drawRock` in `textures.js`, layered brown-grey limestone, same style as `drawConcrete`.
- [ ] **Step 4:** The new tests and `node --test test/floors.test.js` pass.
- [ ] **Step 5:** Commit.

### Task 2: The map

**Files:** Modify `shared/worldgen.js` (`SILO`, `siloPlan`, `generateStoryWorld`), `shared/stories/quietHours.js` (`places`, `haunts`, `people`, `start`). Test: `test/story.test.js`, `test/story.bunker.test.js`.

**Interfaces, consumes:** Task 1. **Produces:** `SILO = { W: 80, D: 60, ROWS: 7, LIFT: { x0: -3, x1: 3, z0: -17, z1: -11 }, SHAFT: { x0: 34, x1: 36, z0: 20, z1: 22 } }`; the places below.

- [ ] **Step 1: Failing tests.**
  - `test('every place can be stood on and reached')`: keep it, with doors open as now, `hub` = `yard`, both ways. The bars and gates are not there without a runner, so the caves are reachable.
  - Replace `two floors, joined by stairs and nothing else`: 2 plans, `vox.stairs.length === 2`, exactly one structure of type `ladder`, and it is the shaft's.
  - `the bunker is what the map shows`: letters at the centre of lift hall (0,-8), dining hall (-20,-15), cavern (-18,18), caves (24,13) are `.`, `.`, `c`, `c` below and `O` above; the corridor columns x 7..16 are open at z 11..14 and nowhere else between z 9 and 17.
  - `nothing on the surface stands over the edge`: no building overlaps the silo's footprint; at least 10 trees do stand above it; none within the compound or 4 m of the shaft.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: The plan.** Port the appendix of the spec to `siloPlan()` with the same numbers. Letters: concrete rooms `.`; caves `c`; solid cells `r` where within 2 m of a cave cell and not within 1 m of a concrete room, else `#`. Upper floor: `O` above lift hall, dining hall and every `c`. Window: the row between control room and lift hall (z -23, x -5..5) is `w`. Stairs: `{ level: 0, x0: 11, x1: 13, z0: -19, z1: -12, up: 'n' }`, `{ level: 1, x0: 14, x1: 16, z0: -19, z1: -8, up: 's' }`. `roofHatches`: `LIFT` and `SHAFT`. Ladder `{ lx: 35.25, lz: 20.25, rot: 0, level: 0, out: true }`.
- [ ] **Step 4: Around it.** Garage, bakery, pharmacy + 10 m in x; farm to (50, 26); clinic to (-49, 11). `ways`: from the yard to each of these, to north, west, south, and from the shaft to ridge and bend. Trees: the silo's footprint no longer keeps them off; compound (x -17..21, z -22..-2) and 4 m around the shaft do. `paint`: an 8 x 8 m `asphalt` square with its middle at (-9, -14). Containers: the same nine types, each against a wall of kitchen, store, workshop, laboratory, cold room, medbay, bunks, museum, control room; ids `silo:c0`…`c8` stay.
- [ ] **Step 5: Places** (checked against the plan; `s` = surface). New ones: `camp`, `cell`, `shafttop`, `caves1`-`caves3`.

  | floor 0 | floor 0 | floor 1 / surface |
  |---|---|---|
  | camp -21.75, 20.25 | engine -21.25, -2.75 | bunk 20.25, -14.25 (1) |
  | table -19.75, -12.75 | engineside -18.25, -1.75 | museum 36.25, -14.25 (1) |
  | kitchen -33.75, -16.25 | pumps -20.75, 5.25 | families 28.75, -14.25 (1) |
  | corner -26.25, -9.25 | tooldesk -9.75, 4.25 | ringnorth 24.25, -21.75 (1) |
  | medbay 36.25, -3.75 | fans -35.75, 13.25 | control -1.25, -25.25 (1) |
  | store -33.75, -6.25 | fanside -34.25, 15.25 | hatch 12.75, -20.25 (1) |
  | ringeast 6.75, -7.25 | hallbelow 0.25, -1.75 | yard 5, -7 (s) |
  | hallwest -7.25, -9.75 | halleast 20.25, -5.75 | yardnorth 0.25, -18.5 (s) |
  | lab 27.75, -14.25 | labdoor 30.75, -7.75 | yardeast 17.25, -12 (s) |
  | desk 32.75, -14.75 | cell 37.25, -17.75 | yardwest -13, -8 (s) |
  | levers 3.75, 10.25 | pen 9.25, 13.25 | yardsouth 1, -5.5; gate 0.25, -3.5 (s) |
  | ramp 20.75, 10.25 | fieldedge 24.25, 23.75 | shafttop 35.25, 23.25 (s) |
  | caves1 30.25, 7.25 | caves2 = fieldedge | bend -20, 38 (s) |
  | caves3 32.25, 18.25 | | |

  Surface: road 28,-8; village 46,-6; garage 54,-15; bakery 54,5; pharmacy 64,-5; farmyard 42,22; clinicroad -30,2; clinic -41,12; clinicroom -50,10; north, east, west, south, ridge as they are. If one is blocked, move it by up to a metre.
  - Chapter `night` starts at `camp`. Emre's `home` and the first haunt of Emre and Henning become `camp`.
- [ ] **Step 6: Searches.** In the reach test print the expansions of the worst search. If one is not `done`, raise the budget in `farOf`/`nodesOf` for `world.story` only, like the lines for `world.sim`; keep it at 2x or less and note the time per search on the issue.
- [ ] **Step 7:** `node --test test/story.bunker.test.js` and the reach test pass. Commit.

### Task 3: What stands in it

**Files:** Create `server/story/dressing.js`. Modify `server/story/StoryRunner.js` (`LAMPS`, `TORCHES`, `dress`). Test: `test/story.bunker.test.js`.

**Interfaces, produces:**
- `LAMPS`, `TORCHES` (moved here, `[floor][k] = [x, z]`), `POWERED = [[x, z, floor]]`, `FURNITURE = [{ look, x, z, rot, floor, cells: [[x, z], …] }]`, `fence()` returning `[{ x, z, rot, gate? }]`.
- Furniture goes into `world.structures` as `wall` with `hp: 1e9`, its `y` and `look`; the first cell carries the look, the other cells `look: 'none'`. Ids `st-f<k>-<n>`.

- [ ] **Step 1: Failing tests** on a started runner:
  - `with power every lamp is lit`: `isPowered` holds for every `lamp` and `floodlight` once the flag `power` is set, for none before.
  - `the caves of the dead are dark`: no lamp or torch with x > 16.5 and z > 2 on floor 0.
  - `furniture blocks and nothing is cut off`: `isSolid` in the middle of the camper; every place still reachable from `yard` for places outside the caves; no furniture cell within 1 m of a place.
  - `the compound is closed`: a flood over the surface at half-metre steps from (0, -8) with the gate shut does not leave x -15..19, z -20..-4.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Lamps.** One in the middle of every concrete room, two in lift hall, dining hall and laboratory, one every 8 m of hallway. Cavern: torches and at most three lamps, around the camper and by the pen. A torch in every room on the way from `camp` to `table`, `engine` and `tooldesk`: the first night has no power. In the 7 m halls a lamp hangs at `ceilingY`, not at 3 m.
- [ ] **Step 4: Power.** `POWER.RADIUS` is 20 m and stays. Generators at `engine` and, as switch boxes (`type: 'generator'`, `look: 'switchbox'`, `hp: 1e9`), at (8.25,-20.75), (24.75,-9.75), (38.25,-9.75), (-6.75,1.25), (-24.75,6.25), all floor 0, all placed with the flag `power`. Move one if the test says so.
- [ ] **Step 5: Furniture.** `camper` 7 x 3 m with its middle at (-23.5, 17.5), `patio` (two deck chairs, table with radio, string lights on poles, south of it), `cart` (-2, 8.5), `crates` and `files` (shelves of old files) in six groups along the cavern walls, `longtable` three times in the dining hall, `operating` in the laboratory, `gurney` twice in the cold room, `wreck` of a helicopter at (-9, -14) with a cell pattern of about 2 x 6 m.
- [ ] **Step 6: Bars and fence.** Bars of the cell: x 35 for z -19.5..-16.5, z -16 for x 35.5..38.5. Bars of the cage: x 6.5, z 10.5..14.5, `shutter: 'cage'`. Fence: today's ring with `look: 'chainlink'`, same `type` and hp, around x -15..19, z -20..-4, gate at (0.25, -4); barrel, yard torches and floodlights move into its corners.
- [ ] **Step 7:** Tests pass. Commit.

### Task 4: The caves, the lock and the cell

**Files:** Modify `server/story/lock.js`, `StoryRunner.js` (`dress`, `cage`, `objects`, `atLevers`, `_lock`, `_trial`, `_hold`), `tools.js` (`steer`), `pilot.js`, `llmPilot.js`, `client/story/ui.js` (`_lock`, label). Test: `test/story.test.js`.

**Interfaces, consumes:** places `ramp`, `pen`, `cell`, `caves1`-`caves3`. **Produces:** `Lock` places `{ ramp, wait: x 17.75, chamber: x 14.25, pen, gateIn: 11.5, gateOut: 16.5 }`, shutters at those x for z 11.5..14.5; `lock.cage` (false; true opens the bars); `z.cave = true` on those that live there; `CAVE = { N: 5, MIN: 4 }` in `lock.js`.

- [ ] **Step 1: Failing tests.**
  - Existing lock tests (`one through`, `too many in the pen`, `a full chamber empties`, `levers out of reach`) stay as they are; only the way of finding zombies changes: they come from the caves.
  - `the dead of the caves stay there`: 60 s with the player at `levers`, gates shut, horn silent: five with `cave`, all with x > 16.5, none in state `chase` without the horn, at least three have moved more than 2 m.
  - `there are always enough to catch`: at the goal `catch` kill all of them; within 5 s there are four again, and none appears within 8 m of the outer gate.
  - `the caught one stands in the laboratory`: after `catch`, `r.subject` is within 1 m of `cell`; when it breaks out it is in the laboratory outside the bars and not in a solid.
  - `nobody gets out of the caves`: `findHumanPath` from `ramp` to `levers` is not `done` with either gate or the bars shut.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Implement.** `dress()` fills the caves up to `CAVE.N` (it runs more than once: count first), alternating `ramp`, `caves1`, `caves2`, `caves3`. `Lock.steer`: one with `cave` that is not on the lane strolls between random open points within 6 m of its home and returns true, so it never hunts; the horn takes the nearest first, distance measured to `ramp` as today. `_lock` refills to `CAVE.MIN` at `fieldedge` instead of spawning in the field, and `catch` loses its own `start` spawn. `lone` spawns elsewhere stay. `cage()` and `_trial` use `cell`; loose, it goes to (32.5, -17.75). The levers work for `lock` only: drop `hold` from `objects` and `atLevers`, and the line about `z.lane` from `_hold`. `Pilot.threat` ignores `z.cave`.
- [ ] **Step 4: Words.** "Freight lock" becomes "cave gates" everywhere (`ui.js`, `llmPilot.js`, `pilot.js`, object `levers`: "Levers of the cave gates"), "field"/"tunnel" becomes "caves". Keep the forms the scripted pilot parses (`Outer shutter: UP`, `(\d+) in the tunnel`), or change both sides together. Goal text: "At the levers, let one of the dead out of the caves and into the cage". Note: "Horn, outer gate up, wait, down again, inner gate up. One at a time."
- [ ] **Step 5:** `node --test test/story.test.js` passes. Commit.

### Task 5: The lift

**Files:** Create `server/story/lift.js`. Modify `server/World.js` (`supportHeight`), `StoryRunner.js`. Test: `test/story.bunker.test.js`.

**Interfaces, produces:**
- `world.platforms`: `[{ x0, x1, z0, z1, y }]` or undefined. `supportHeight(x, z, maxY)` returns the higher of the voxel support and any platform there with `y <= maxY`.
- `class Lift { constructor(world, { down, up }); y; at: 'up'|'down'|null; locked; call(to): string|null; tick(dt); view(): { y, to } }`, `LIFT = { TIME: 12 }`. `call` returns why not, or null.
- `runner.lift`, `runner.view().lift`, action `{ action: 'use', id: 'lift' }`.
- Lids: a platform at ground level over the lift opening whenever the lift is not `up`, and one over the shaft until `lock.cage` is true.

- [ ] **Step 1: Failing tests.**
  - `it carries whoever stands on it`: player at (0, up, -14), `call('down')`; 13 s later on the hall floor within 0.1 m; never more than 0.4 m off the platform on the way; back up as well.
  - `nobody falls in`: with the lift down, a player and a survivor walked across the opening stay at ground level; with the lift half way too.
  - `it stops above somebody`: a player under it at (0, floor, -14): the lift waits at least 2.2 m above the floor and goes on once they have left.
  - `no power, no lift; locked in a siege`: `call` returns a text without the flag `power`, and during a goal of kind `hold`; at the beginning of a `hold` the lift is up.
  - `jumping off half way`: ends on the hall floor, alive and not in a solid.
  - `coming back`: after `restore()` at any goal the lift is at rest, and the player stands on something.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Implement.** Linear, speed = height / `TIME`, 0.75 m/s or so. Riders need no code of their own: a step up of 0.05 m a tick is within `PLAYER.STEP`; going down, gravity follows. Crushing: when a living body stands inside the rectangle with less than 2.2 m to the platform, it does not move down. `restore()` puts it up if the goal is a `hold` or the chapter starts on the surface, else down.
- [ ] **Step 4: Buttons.** `objects()` adds one entry `{ id: 'lift', name: 'Lift', look: 'button', hold: 0, on: true }` at the nearest of three posts: hall (4, -14), yard (4, -14), platform (-2.5, -16.5) at the lift's own `y`. `startUse('lift')` sends it to the other end, or calls it to this one; a refusal goes to `say`. Texts: "No power. The stairs are on the east side." and "Not while they are at the fence."
- [ ] **Step 5:** Tests pass; `node --test test/floors.test.js test/survivor.test.js` still pass. Commit.

### Task 6: The flight

**Files:** Modify `shared/stories/quietHours.js` (chapter `quiet`), `shared/stories/index.js` (`check`), `StoryRunner.js` (comment on top, `spawnPlayer`, `effects`, `tick`), `pilot.js`. Test: `test/story.bunker.test.js`, `test/story.test.js`.

**Interfaces, consumes:** `Lift`, `lock.cage`, `z.cave`, `shafttop`. **Produces:** goal field `from` (a place; where the player starts when restored at this goal, default the chapter's `start`), goal field `sprint: true` (the pilot runs), effects `{ flight: n }` and `{ gather: place }`; `runner.flight`.

- [ ] **Step 1: The goals**, after `siege`, before `walk`; `walk` and `leave` get `from: 'shafttop'` and `{ gather: 'shafttop' }` as their first start effect:

  ```js
  { id: 'flee', kind: 'go', to: 'shafttop', r: 2.5, if: '!stay', sprint: true, text: 'The fence is down and the lift is coming. Get everybody through the caves and up the old shaft', start: [{ follow: 'all' }, { flight: 8 }], do: [{ note: 'We went out through the caves. Nobody has to know how close it was.' }] },
  ```
- [ ] **Step 2: Failing tests.**
  - `check()` finds an unknown place in `from` and `gather`; the story itself is still sound.
  - `the flight`: at `flee` with `off`, and with `loud`: 8 of the dead stand on the lift, both gates and the cage are open, the lid of the shaft is gone, those with `cave` hunt; there is a way from the player to `shafttop`.
  - `dying in the flight`: back at `flee`, eight on the lift again and not sixteen, gates open.
  - `up the ladder`: player put at the foot, climbs with input alone, the goal completes; all people are then within 6 m of `shafttop` on the surface, none in a solid.
  - `saves of the old map`: states with `ch: 6` and goal 3 (`off`), 4 (`loud`), 5 (`stay`) and the flags of those endings load, begin at `flee`, `leave`, `listenagain`, and can be completed.
  - `stay never opens the caves`.
- [ ] **Step 3: Implement.** `{ flight: n }`: remove the fence pieces between x -4 and 4 on the north side, lift up and unlocked, n zombies spread over the platform with `relentless`, held until it is down; `lock.outer = lock.inner = lock.cage = true`; `z.cave` off and `lane` off for those in the caves, at most 5, `relentless`. The lift starts by itself once the player is on floor 0 within 14 m of it, or after 15 s. `Lock.steer` does nothing while `runner.flight`. `{ gather }` puts every person on an open point around the place and sets their `y`.
- [ ] **Step 4: Can it be done?** `Pilot.go` sprints with `g.sprint`, does not fight what is further than 3 m, and uses the repeller once when something is within 4 m. Run the flight 20 times from `flee` for `off` and `loud` with the scripted pilot: it survives at least 16 of each without `god`. If not, fewer or slower dead, in this order: caves 5 to 3, lift 8 to 6. Write the numbers on the issue.
- [ ] **Step 5:** Tests pass. Commit.

### Task 7: How it looks

**Files:** Create `client/render/mine.js`. Modify `client/render/assets.js` (cases `wall` and `generator`), `client/story/props.js` (`button`), `client/story/ui.js` (lift), `server/story/dressing.js` where a thing stands badly.

**Interfaces, consumes:** the `look` names of Task 3. **Produces:** `makeMine(look): THREE.Group | null` for `camper`, `patio`, `cart`, `crates`, `files`, `longtable`, `operating`, `gurney`, `wreck`, `chainlink`, `switchbox`, `none` (empty group); `makeLift(): THREE.Group`; origin at the middle of the footprint on the floor.

- [ ] **Step 1:** Build them from boxes and cylinders with shared materials and geometries, as in `car.js`. Camper: worn cream with a brown stripe, lit windows (emissive), awning, a hand-painted sign with a name of our own, "The Last Resort". Chain-link: posts, rail, a net texture drawn on a canvas with `alphaTest`. Lift: steel deck with yellow edges, railing on two sides, four guide rails in the shaft; two leaves as the lid. String lights and windows glow but are no lights of the scene.
- [ ] **Step 2:** `ui.js` draws the lift from `view.lift`: the message comes five times a second, so move the mesh towards `to` at the lift's own speed and correct softly. The lids close when it leaves the top.
- [ ] **Step 3:** The subject gets a chain from its wall to its waist (in `ui.js`, while the flag `subject` puts it there).
- [ ] **Step 4: Look at it** in the real client (memory "Client verification", headless puppeteer): lift hall from the platform, dining hall, laboratory with the cell, camper, pen seen from the levers, caves with the flashlight, compound from outside, shaft from below. Compare with the spec: open and high, warm at the camper, black in the caves. Fix what looks wrong: holes in the mesh at rock and concrete edges, lamps in mid-air, things in walls.
- [ ] **Step 5:** `renderer.info.programs.length` does not climb on a walk through all of it; frame time in the cavern and in the old silo's mess (commit before Task 1) on the issue. `npm run build` succeeds. Commit.

### Task 8: The lines

**Files:** Modify `shared/stories/quietHours.js`; `client/public/voice/` through the script.

- [ ] **Step 1:** New texts, exactly:
  - `bench3`: "Not in here. In the old mine, where they already are. Two steel gates, one room between them. Sound the horn, let one into the chamber, drop the gate behind it. Then raise the inner one. Never both together. Henning and Emre will bring it to me on a chain."
  - `hatch1`, last sentence: "And the lift stays up until this is over: nobody rides down." instead of "And if it gets too much: …".
  - Emre, second line: "If they come, they come through the tunnel. I put my chair where I can see it."
  - `flee` needs no spoken line.
- [ ] **Step 2:** Read every other text of the file for places that no longer fit (stairs, below, hallway, silo). "Silo" may stay. Change only what is wrong on the new map and list it on the issue.
- [ ] **Step 3:** `node scripts/voice-lines.mjs --prune` (once before: `cd tools/voice && npm install`). `node --test test/voice.test.js` passes. Commit with the recordings.

### Task 9: Played through, written down, on prod

- [ ] **Step 1:** `node scripts/story-play.mjs --ending off`, `loud`, `stay`, five times each. All reach their ending. Compare deaths with the same runs on the commit before Task 1; if the sieges (`hatch`, `quiet`) kill clearly more often, change the numbers of the waves or the posts, not the fence. Runs may take longer: raise `--limit` in `test/story.play.test.js` if the story time needs it.
- [ ] **Step 2:** `test('a save of every chapter goes on')`: for each chapter's first goal, a state with the flags of a real run up to there; the scripted pilot completes that goal.
- [ ] **Step 3:** `npm test` passes completely.
- [ ] **Step 4:** In the real client, by hand: first night from the camper; ride the lift; catch one; the flight for `loud`. Pictures of lift hall, dining hall, camper, pen, caves and compound go on the issue.
- [ ] **Step 5:** CLAUDE.md, story section: the bunker instead of the silo, letters `r` and `c`, platforms and lids, `dressing.js`, cave gates, the flight, how to print the plan. The line "In a siege it takes up to `CALLS` of them out of the fight" goes.
- [ ] **Step 6:** Commit, `scripts/deploy.sh`, look at `/story` on prod, report on the issue.
