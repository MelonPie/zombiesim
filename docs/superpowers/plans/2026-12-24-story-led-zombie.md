# The caught zombie is led to the laboratory: Implementation Plan (#38)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Emre and Henning lead the caught zombie on collar poles from the cage through the bunker into the cell, instead of it teleporting there.

**Architecture:** A new class `Lead` (`server/story/lead.js`) is a small state machine that `StoryRunner` creates and ticks. Emre walks with `walkTo`; the zombie and Henning are placed on the trail he leaves, so neither can get stuck. The client draws two poles and a collar from three ids in the view.

**Tech Stack:** plain node server, three.js client, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-24-story-led-zombie-design.md`

## Global Constraints

- No new goal in the chapter: the walk is the start of the goal `threshold`, saved goal numbers stay valid.
- A goal must never become impossible, and nobody may be locked in.
- No new voice lines, no paid assets, no credits spent. Work on `main`, commits carry `(#38)`, never "fixes" or "closes".
- Numbers (`LEAD` in `lead.js`): `PACE` 2 m/s, `RUN` 3.6, `GAP` 1.5 m between two of them, `COLLAR` 1.5 s, `PUSH` 1.2 m/s, `GHOST` 4 s, `SKIP` 15 s.
- Goal text during the walk: `Emre and Henning are bringing it to the laboratory`. While they fetch the next one after a breakout: `Emre and Henning are fetching another one from the cage`.
- #37 (trial desk) and #40 (shutter in the laboratory doorway) touch the same code and may be built first: pull and read `git log --grep '(#37)'` and `'(#40)'`. The shutter of #40 is only down during the goals `back` and `pavel`, when nobody is led; it must be up whenever a `lead` exists.
- Coordinates below come from the plan of the bunker. If the test "every place can be stood on" rejects one, move it by at most 0.5 m.

## Review Focus

1. The player stands in the cell when the door should shut: it stays up, a message says so, the player can leave. (Task 2)
2. The player blocks a one metre wide passage for good: the convoy still arrives. (Task 1)
3. An old save at `threshold` without `delivered`, and old saves of later chapters: the first gets the walk, the others the zombie in the cell. (Task 2)
4. Somebody of the two is knocked down by the zombie that broke out, or is far away in another chapter: the next one is still brought. (Task 3)
5. The player dies during the walk: it begins again at the cage with one zombie, not two. (Task 2)

---

### Task 1: The convoy walks

**Files:**
- Create: `server/story/lead.js`, `test/storyLead.test.js`
- Modify: `server/story/dressing.js` (`BARS`), `server/story/lock.js` (constructor), `shared/stories/quietHours.js` (`places`), `server/survivorAI.js` (`tickHuman`), `server/World.js` (`separateEntities`)

**Interfaces:**
- Consumes: `walkTo(world, h, x, z, speed, dt, stop, y)`, `stopWalking(h)`, `findHumanPath`, `lock.apply()`.
- Produces:
  - `export const LEAD = { PACE, RUN, GAP, COLLAR, PUSH, GHOST, SKIP }`
  - `class Lead { constructor(runner, zombie); tick(dt): boolean /* true once delivered */; end(): void; get phase(); view(): { zombie, front, back, fetching } }`. `front`/`back` are the human ids holding a pole right now or `null`, `fetching` is true in phase `go`.
  - phases in order: `go`, `collar`, `walk`, `cell`, `shut`.
  - `lock.cell` (boolean, like `lock.cage`), shutter name `'cell'`.
  - places `cagefront` p(4.75, 12.75, 0), `cageside` p(4.75, 14.25, 0), `celldoor` p(34, -18, 0), `cellside` p(33.25, -19.25, 0), `cellback` p(33.25, -17, 0).
  - entity fields `convoy` (true for all three) and `ghost` (true while they pass through people).

- [ ] **Step 1: Write the failing test.** `test/storyLead.test.js` takes `start`, `at` and `DT` over from `test/story.test.js` (copy them, the tests share no helper file). Helper `lead(s)`: spawns a zombie at `r.at('pen')` with that `y`, `held: true`, returns `new Lead(r, z)`; helper `run(s, l, secs)`: steps world, runner and `l.tick(DT)` until it returns true, returns the seconds.

```js
test('they bring it from the cage into the cell, step by step', () => {
  const s = start(at(2, 1)), l = lead(s), z = l.zombie, cell = s.r.at('cell');
  let far = 0, last = { x: z.x, z: z.z };
  const secs = run(s, l, 120, () => { far = Math.max(far, Math.hypot(z.x - last.x, z.z - last.z)); last = { x: z.x, z: z.z }; });
  assert.ok(secs < 90, `${secs} s`);
  assert.ok(far < 0.5, `a jump of ${far} m`);
  assert.ok(Math.hypot(z.x - cell.x, z.z - cell.z) < 0.5 && z.held && s.w.zombies.has(z.id));
  assert.ok(!s.r.lock.cage && !s.r.lock.cell, 'both are shut again');
  for (const id of ['emre', 'henning']) { const p = s.r.people[id]; assert.ok(!p.convoy && !p.ghost && p.x < 34.5); }
});
test('a player who will not move does not hold them up', () => {
  // the player is put back every tick onto (31, -8), the passage south of the laboratory, one tile wide or not
  assert.ok(run(s, l, 150, () => Object.assign(s.r.player, { x: 31, z: -8 })) < 120);
});
test('a crowd in the doorway does not hold them up', () => {
  // everybody but Emre and Henning is posted on the ring at (30.75, -7.75), 0.8 m apart
  assert.ok(run(s, l, 150) < 120);
});
test('nobody can hurt it on the poles', () => { applyDamage(z, 1e6); assert.ok(z.hp > 0); });
```

- [ ] **Step 2:** `node --test test/storyLead.test.js`. Expected: FAIL, cannot find `lead.js`.

- [ ] **Step 3: The places and the door.** Add the five places. In `BARS` the pieces at x = 35 with z -18.5 and -17.5 get the fourth value `'cell'`; the others stay. `Lock` gets `cell: false` beside `cage: false`. Run `node --test test/story.test.js test/story.solid.test.js`: PASS.

- [ ] **Step 4: The hooks.** `tickHuman` returns at once when `h.convoy` (after the `downUntil` line, so that somebody knocked down still lies). In `separateEntities` a pair is skipped when both have `convoy` or one has `ghost`; one with `convoy` is never pushed, the other one is.

- [ ] **Step 5: Implement `Lead`.** The constructor sets `held`, `lane: false`, `cave: false`, `freed: false`, `path: null`, `convoy` on the zombie and `convoy`, `equipped = -1` on both people, after `stopWalking`. The runner's `people.emre` is `front`, `people.henning` is `back`. What each phase does:
  - `go`: `lock.cage` shut. Emre to `cagefront`, Henning to `cageside`, at `RUN` when further than 8 m, else `PACE`. Both within 0.8 m: next.
  - `collar`: `lock.cage = true`, Emre walks to `GAP` in front of the zombie (`pen.x - GAP`), then `COLLAR` seconds pass. The trail begins as `[zombie, Emre]`.
  - `walk`: Emre to `celldoor` at `PACE`. A point is added to the trail whenever he is 0.2 m from the last one; the zombie stands at the point `GAP` behind him along the trail, plus a sway of up to 0.15 m to the side (only where `bodyOpenAt` allows it), facing Emre. Henning walks (`walkTo`, `RUN`) to the point `2 * GAP` behind and, once within 0.5 m of it, is placed on the trail like the zombie; from then on `view().back` names him. The zombie moves at most `RUN * dt` a tick. The cage shuts (`lock.cage = false`, `apply()`) when nobody at all is within x 5.7 to 11.5 and 2.4 m of the pen's z on that floor.
  - `cell`: starts when Emre is within 0.5 m of `celldoor`. `lock.cell = true`; Emre goes to `cellside` (`view().front` is null from here), the zombie moves in a straight line to `cell` at `PUSH`, Henning stays `GAP` behind it but never beyond x = 34.
  - `shut`: Henning to `cellback`. The door comes down when no human is at x > 34.3 with z < -15.5 on that floor; while the player is, `runner.say('Get out of the cell first.')`, once. Then `end()` and `tick` returns true.
  - Always: while one of the two is `knocked` or `downUntil` lies ahead, nothing moves and the clocks stand. `end()` clears `convoy` and `ghost`, sets both to `{ type: 'post', ...p.home }` and calls `stopWalking`; the zombie stays `held`.
  - Getting stuck, in `go` and `walk`, measured on whoever has to walk: less than 0.5 m in `GHOST` seconds sets `ghost` on all three for 5 s. Less than 0.5 m in `SKIP` seconds puts that person on the fourth point of `findHumanPath` to the goal (the last one if it is shorter, the goal itself if there is none). The zombie then catches up along the trail at its own speed.
  - Every 4 to 9 s in `walk` and `cell` the event `{ kind: 'snarl', x, y, z }`.

  `world.humanPathBudget` is one search a tick and set at the start of `World.tick`; `Lead.tick` runs after it and lives off what is left.

- [ ] **Step 6:** `node --test test/storyLead.test.js test/story.test.js test/story.solid.test.js`. Expected: PASS.

- [ ] **Step 7:** Commit `Story: two people can lead one of the dead on poles (#38)`.

### Task 2: From the catch to the first trial

**Files:**
- Modify: `server/story/StoryRunner.js`, `shared/stories/quietHours.js`, `server/story/pilot.js`
- Test: `test/storyLead.test.js`, `test/story.test.js`

**Interfaces:**
- Consumes: `Lead` and its `view()` from Task 1.
- Produces: `runner.lead` (`Lead | null`), flag `delivered`, `view().lead` (`Lead.view()` or absent). `view().subject` is only sent while there is no `lead`.

- [ ] **Step 1: Write the failing tests.**

```js
test('the one that was caught is the one in the cell', () => {
  // start(at(2, 1)), a zombie with lane: true put into the pen, step(0.2)
  assert.equal(r.goal.id, 'threshold');
  assert.equal(r.subject.id, caught.id); assert.ok(r.lead);
  assert.equal(r.view().goal.text, 'Emre and Henning are bringing it to the laboratory');
  assert.equal(r.view().subject, undefined); assert.equal(r.view().lead.zombie, caught.id);
  put(r.at('desk')); r.handle(r.player, { action: 'play', pitch: 100, loud: 5, speaker: 'left' });
  assert.equal(r.trial.log.length, 0, 'the desk waits'); assert.equal(r.view().trial, null);
  step(100);
  assert.equal(r.lead, null); assert.ok(r.state.flags.delivered && saves.at(-1).flags.delivered);
  assert.equal(r.view().subject, caught.id); assert.ok(r.view().trial);
});
test('they wait at the cage while one works the levers', () => {
  // start(at(2, 1)), step(60)
  for (const id of ['emre', 'henning']) assert.ok(r.people[id].x < 6 && Math.hypot(r.people[id].x - 4.75, r.people[id].z - 13.5) < 1.6);
});
test('a save from the middle of the walk begins it again, with one zombie', () => {
  // saves.at(-1) taken 10 s into the walk, start() with it
  assert.ok(r.lead); assert.equal([...w.zombies.values()].filter((z) => z.held).length, 1);
  step(100); assert.ok(r.state.flags.delivered);
});
test('whoever is past the first trial has it in the cell at once', () => {
  for (const [ch, goal] of [[2, 3], [3, 0], [4, 4]]) { const { r } = start(at(ch, goal, { flags: { power: true, subject: true } })); assert.equal(r.lead, null); assert.ok(r.subject.x > 35); }
});
test('the door does not shut the player in', () => {
  // the walk, with the player put to cell { x: 38, z: -18.5 } every tick from phase 'cell' on, for 20 s
  assert.ok(r.lock.cell && r.lead); assert.match(r.message.text, /out of the cell/);
  put(r.at('lab')); step(5); assert.ok(!r.lock.cell && !r.lead);
});
```

- [ ] **Step 2:** `node --test test/storyLead.test.js`. Expected: the five new ones FAIL.

- [ ] **Step 3: Implement in `StoryRunner`.**
  - `restore()`: `this.lead = null`. If the state stands behind the first `trial` goal of the story (a later chapter, or a later goal of that chapter), set `flags.delivered = true` before `dress()`.
  - `_lock()`: instead of deleting the zombie, `this.subject = inPen[0]` with `held` and `subject` set, then `complete()`.
  - `dress()`: with `f.subject && !f.stopped`: `delivered` and no subject: `cage()` as today. Not `delivered` and no `lead`: `this.lead = new Lead(this, this.subject || <one spawned at pen, held and subject>)`.
  - `begin()`: when the goal's kind is `lock`, Emre and Henning get posts with `wait: true` at `cagefront` and `cageside`; `_live` leaves an order with `wait` alone, and anybody with `convoy`.
  - `tick()`: after the loop over the people, `if (this.lead?.tick(dt)) { this.lead = null; flags.delivered = true; this.checkpoint(); }`. This also runs while the player is dead, until `restore()`.
  - On the first walk (`lead` set, trial not `broke`) `_trial`, `play` in `handle` and `view().trial` do nothing, and in `objects()` the trial desk is switched off (`on: false`, the dark look if #37 is built already). After a breakout it stays lit until the next one is in the cell, as agreed in #37; `play` does nothing then because the trial is `broke`.
  - `view().goal.text` as in Global Constraints, `target()` is the zombie while `lead` is set.
  - effect `stopped`: `lead.end()`, `lead = null`, then the zombie is deleted as today.
  - `quietHours.js`: the `say` of `catch` becomes `Emre and Henning put the collar on it.`; the note of `threshold` becomes `One of them is chained in the cell of the laboratory now.`
  - `pilot.js` `trial()`: walk to the desk and wait while `r.lead`.

- [ ] **Step 4: Adapt the old tests.** In `test/story.test.js` the test "the caught one stands in the cell..." steps until `delivered` first; the tests that start at `at(2, 2, ...)` to try the trial get the flag `delivered: true`.

- [ ] **Step 5:** `node --test test/story*.test.js`. Expected: PASS, the three endings of `story.play.test.js` included.

- [ ] **Step 6:** Commit `Story: the caught zombie is led to the laboratory instead of appearing there (#38)`.

### Task 3: After a breakout

**Files:**
- Modify: `server/story/StoryRunner.js` (`_trial`)
- Test: `test/storyLead.test.js`, `test/story.test.js`

**Interfaces:**
- Consumes: `runner.lead`, `lock.cell`, `Lead` phase `go`.

- [ ] **Step 1: Write the failing test**, for the goals (2, 2) and (4, 4), both with `subject`, `delivered` and `power`:

```js
test('it breaks out through the door, and the next one is brought', () => {
  // the desk is played as in "pushed too hard it breaks out" until trial.broke, then step(0.2)
  const z = r.subject; assert.ok(!z.held && r.lock.cell, 'the door is open');
  step(6); assert.ok(z.x < 34.5, 'it came out by itself');
  Object.assign(r.people.emre, { knocked: true });
  applyDamage(z, 1e6); step(3);
  assert.ok(r.lead); assert.match(r.view().goal.text, /fetching another one/);
  step(150);
  assert.ok(!r.lead && r.subject !== z && r.subject.held && r.subject.x > 35 && !r.lock.cell);
  assert.ok(!r.trial.broke && !r.trial.solved && r.trial.log.length === 0);
});
```

- [ ] **Step 2:** Run it. Expected: FAIL, `r.lock.cell` is false.

- [ ] **Step 3: Implement.** On `broke`: `lock.cell = true`, `apply()`, `held = false`, `relentless = true`, no change of position. 2 s after it is dead: `this.subject` = a new one at `pen` (`held`, `subject`), `this.lead = new Lead(this, this.subject)`, and `say('Emre and Henning get another one out of the caves. Go easier on this one.')`. The `broke` trial stays until this lead has delivered; only then `this.trial = new Trial(t.kind, t.secret)`. The flag `delivered` stays, so a reload in between has one in the cell. Update "pushed too hard it breaks out" in `test/story.test.js` to the new time, and drop its check of `z.x < 34.5` right after the breakout.

- [ ] **Step 4:** `node --test test/story*.test.js`. Expected: PASS. Commit `Story: after a breakout the next one is brought as well (#38)`.

### Task 4: Collar, poles, sliding bars and the sound

**Files:**
- Modify: `client/story/ui.js`, `client/main.js` (hooks), `client/render/assets.js` (`bars`), `client/render/character.js`, `client/render/entities.js`, `client/audio/sfx.js`, `client/audio/hearing.js`
- Test: `test/hearing.test.js` (existing), pictures

**Interfaces:**
- Consumes: `view().lead` `{ zombie, front, back }`, `view().subject`, event `snarl`.
- Produces: hook `bone(id, name)` in `client/main.js`: world position (`THREE.Vector3`) of the bone whose name ends in `name` (`RightHand`, `Neck`) of a person or zombie, `null` without a rig. `Character.reach(on)`: the right arm points ahead by way of `_aim`, without a weapon.

- [ ] **Step 1: Bars slide.** In the `bars` look everything goes into a `leaf` group that is `g.userData.lift`, as `shutter` does it. `WorldView` moves it already. The cage in the flight slides too.
- [ ] **Step 2: Poles.** `StoryUI._poles()`, called beside `_chain()`: per holder a thin cylinder (radius 0.018, dark steel) from the hand to the neck, and one collar (torus, radius 0.1, tube 0.018) at the neck, tilted with the pole. Shown for `front` and `back` as far as they are not null. No bone: `y + 1.2` for the hand and `y + 1.5` for the neck. Made once and hidden, never created anew each frame.
- [ ] **Step 3: The chain** of the one in the cell ends at the neck, where the collar stays on.
- [ ] **Step 4: Arms.** Whoever is `front` or `back` has `reach(true)`. Emre walks ahead, so his arm points backwards at the zombie: `_aim` takes the direction to the neck instead of straight ahead.
- [ ] **Step 5: Sound.** `snarl` in `sounds` of `sfx.js`, short and low, only with the `tone` and `noise` handed to it; `snarl: { sound: 'snarl', reach: 25 }` in `WORLD_SOUNDS`. Run `node --test test/hearing.test.js test/storyHorn.test.js test/storyHum.test.js test/storyVoices.test.js`: PASS.
- [ ] **Step 6: Look at it** in the real client (headless recipe as for earlier story issues): the collar being put on at the cage, the walk in the tunnel, at a corner and in the laboratory doorway, the cell with the door up and shut. Check that no pole goes visibly through a wall for more than a moment, that nobody carries a weapon as well, and that the console is clean. Put the pictures on the issue.
- [ ] **Step 7:** Commit `Story: poles and collar for the one they lead (#38)`.

### Task 5: Finish

- [ ] **Step 1:** Add to "The cave gates" in `CLAUDE.md`: who leads it, that the walk is the start of the trial goal and not a goal, `delivered`, `convoy`/`ghost`, and that the cell door waits for the player.
- [ ] **Step 2:** `npm test`: PASS. `npm run build`: no error. `for e in off loud stay; do node scripts/story-play.mjs --ending $e; done`: each ends with its ending.
- [ ] **Step 3:** Commit, push, `scripts/deploy.sh`.
- [ ] **Step 4:** Mark report `wuxi9` solved with `scripts/reports.mjs solve` (see CLAUDE.md) and one paragraph on how it was done.
