# The escape through the caves: Implementation Plan (#52)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the compound is overrun, the crew calls the player to the cave gates, a large crowd breaks in behind them, the player raises the gates and the story ends at the top of the old shaft.

**Architecture:** The flight moves out of `StoryRunner.js` into a class `Flight` (`server/story/flight.js`), created by the effect `flight`, ticked by the runner, `null` at any other time. It owns the crowd, the fence, the break-in, the crew's stand and the calls. `Lock` gets a mode for the flight; the client only gets a smaller lever panel and a spoken call.

**Tech Stack:** plain node server, three.js client, `node --test`, Kokoro for the voices (local).

**Spec:** `docs/superpowers/specs/2026-12-24-story-escape-design.md`

## Global Constraints

- Numbers, `FLIGHT` in `flight.js`: `UP: 60` s, `BELOW: 25` s, `NEAR: 14` m, `EVERY: 1.5` s, `CALL: 12` s. In the story: `{ flight: { n: 25, total: 60, lift: 8 } }`. Tuning only within `n` 20 to 30, `total` 50 to 80, `EVERY` 1 to 3.
- A goal must never become impossible. Saved goal numbers stay valid: `listenagain` stays number 6 of the chapter `quiet`.
- The ending `stay`, the `lock` goal, the siege and the texts of the endings do not change.
- No paid assets, no credits. Work on `main`, commits carry `(#52)`, never "fixes" or "closes".
- Average tick below 6 ms during the flight.

## Review Focus

1. The player stays in the yard for minutes: they break in after 60 s, the way down stays possible, the lift does not bring anybody until the player is below. (Task 2)
2. The dead climb down the old shaft and meet the player on the ladder: the shaft is shut until the player is in the caves. (Task 2)
3. The siege has left holes in the fence: nobody walks in before the break-in. (Task 2)
4. A save at `walk` or `leave`: straight to its ending, no crash and no goal without a text. (Task 1)
5. The player dies between the first and the second lever: everything is shut again, one crowd and not two. (Task 3)

---

### Task 1: The story ends at the top of the ladder

**Files:**
- Modify: `shared/stories/quietHours.js`, `shared/stories/index.js` (`check`), `server/story/StoryRunner.js` (`begin`, comment at the top)
- Test: `test/story.bunker.test.js`

**Interfaces:**
- Produces: a goal `{ id, gone: true }`: no longer played, its number stays taken. `begin` skips it, `check` looks at nothing else in it.

- [ ] **Step 1: Change the tests.**
  - "saves of the old map…": the rows are now `['off', 3, 'flee', 'walkers'], ['loud', 3, 'flee', 'lighthouse'], ['stay', 6, 'listenagain', 'silence']`.
  - New: `test('saves on the ridge or the road are at their end')`: for `['off', 4, 'walkers']` and `['loud', 5, 'lighthouse']`: `assert.equal(r.ending?.id, ending); assert.equal(r.view().ending.id, ending);`
  - "a story whose flight starts or gathers nowhere": take the goal `flee`, set `g.from = 'nowhere'` and push `{ gather: 'nirvana' }` to `g.do`.
  - "up the ladder…": after the climb `assert.equal(r.ending?.id, 'lighthouse')` in place of the goal `leave`; people and shaft are checked as before.
  - "over the snow to the shaft…": its last line expects `r.ending?.id === 'lighthouse'`.
- [ ] **Step 2:** `node --test test/story.bunker.test.js`. Expected: FAIL in these.
- [ ] **Step 3: Implement.** `walk` and `leave` become `{ id: 'walk', gone: true }` and `{ id: 'leave', gone: true }` in the same places, with a comment saying why. `flee.do` begins with `{ gather: 'shafttop' }`.
- [ ] **Step 4:** Run again: PASS. Then `for e in off loud stay; do node scripts/story-play.mjs --ending $e; done`: `ENDING walkers`, `lighthouse`, `silence`.
- [ ] **Step 5:** Commit `Story: it ends at the top of the old shaft (#52)`.

### Task 2: The crowd, the fence and the break-in

**Files:**
- Create: `server/story/flight.js`, `test/storyFlight.test.js`
- Modify: `server/story/StoryRunner.js` (`flee` and `_flight` go, `restore`, `tick`, `gather`, `effects`, `_live`), `server/story/tools.js` (`steer`), `shared/stories/quietHours.js`, `test/story.bunker.test.js`

**Interfaces:**
- Produces: `class Flight { constructor(runner, { n, total, lift }); tick(dt); through: boolean; broken: boolean; riders: Zombie[]|null; crowd: Set<Zombie>; came: number; get below(): boolean }`. `runner.flight` is a `Flight` or `null`.
- Produces for Task 3: `flight.gates` (getter: both gates up). In this task it is `lock.outer && lock.inner`, and the flight still opens gates and cage at the start as today, so that the story stays playable.

- [ ] **Step 1: Write the failing tests** (`start`, `state`, `LAST`, `put`, `step` as in `test/story.bunker.test.js`; `god` on the player; `up = (z) => z.y > r.lift.up - 1`):
  - `'nobody appears: they come out of the wood and the fence holds'`: player at `yard`; at once `flight.crowd.size === 25`, each further than 20 m from the player and north of `FENCE.z0`; none on the lift. `step(50)`: `!flight.broken`, every fence piece and the gate stand, nobody of the crowd inside `FENCE`.
  - `'holes of the siege are mended'`: delete five `st-fence…` before the goal begins (start at `siege`, delete, `r.complete()`): all stand again.
  - `'they break in when the player is at the bottom of the lift'`: `put(r.at('hallbelow')); step(0.2)`: `flight.broken`, the pieces with `z === -20 && |x| < 4` are gone, 8 `riders` on the platform and `lift.to === 'down'`. `arrived(…)`, `step(1)`: riders not `held`, below.
  - `'and near the levers, for whoever comes from the fans'`: the same at `levers`.
  - `'whoever stays upstairs gets them after a minute, the lift waits'`: at `yard` `step(61)`: `broken`, `riders === null`, `lift.to === 'up'`. Then `hallbelow`, `step(0.2)`: `lift.to === 'down'`.
  - `'whoever waits below gets them after 25 s'`: at `table` `step(20)`: not broken; `step(6)`: broken.
  - `'the fallen are replaced, up to a total'`: at `levers`, every second kill all of the crowd that are below, for 200 s: never more than 25 alive, `flight.came === 60` at the end and no more come.
  - `'in the caves nobody follows from above and the shaft opens'`: before it `r.lift.open === false`; `put(r.at('ramp')); step(0.5)`: `flight.through`, `r.lift.open`, nobody of the crowd with `up(z)`, and `step(20)` adds nobody.
- [ ] **Step 2:** `node --test test/storyFlight.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Start: mend the fence (put back missing `st-fence…` and `st-gate` as `dress` makes them; move that line into a method both use), spawn `n` at `north` with `runner.spawn(n, 'north', { hunting: true })`, `lift.jump('up')`, `lift.locked = true`.
  - While not `broken`: every tick set `hp` of all fence pieces and the gate to 300.
  - `below`: `player.y < lift.down + 1.5`. Break-in: `below` and within `NEAR` of (0, -14) or of `levers`; or `UP` s since the start; or `BELOW` s spent below.
  - Riders: at the first tick with `broken && below`, up to `lift` of the crowd that are above ground are put on the platform (the grid of today's `flee`), `held`, and the lift is sent. None left up there: the lift stays. Released at `lift.at === 'down'` as today.
  - Replacements: one every `EVERY` s at `north` while `broken`, alive `< n`, `came < total`, not `through`.
  - `through` as in today's `_flight`; at that moment the crowd above ground is deleted from `world.zombies`.
  - `runner.tick`: `lift.shaft = this.flight ? this.flight.through : lock.cage && !lock.led`. `gather` sets `this.flight = null` first.
  - `steer`: `lock.steer` is asked if there is no flight or `z.cave`.
  - `_live` returns at once during a flight.
  - Tests in `test/story.bunker.test.js` that describe the old flight ("eight on the lift…", "nobody stops the lift…", "dying in the flight…", "over the snow…") are changed to the new rules or removed where the new file covers them. Dying: `crowd.size === 25`, five with `cave`, fence whole.
- [ ] **Step 4:** `node --test test/story*.test.js`. Expected: PASS.
- [ ] **Step 5:** Commit `Story: a crowd at the fence breaks in behind the player (#52)`.

### Task 3: The player raises the gates

**Files:**
- Modify: `server/story/lock.js`, `server/story/flight.js`, `server/story/StoryRunner.js` (`atLevers`, `objects`, `view`, `target`, `_text`), `server/story/pilot.js` (`go`), `client/story/ui.js` (`_lock`, `key`), `shared/stories/quietHours.js`, `shared/stories/index.js`
- Test: `test/storyFlight.test.js`

**Interfaces:**
- Consumes: `runner.flight`, `flight.gates`, `flight.below`, `flight.through`.
- Produces: `lock.flight: boolean`; `view().lock.flight: true` during the flight; goal field `steps: { up, gates, run }`, texts shown in place of `text` during a flight (`check` demands all three once a goal has `steps`).

- [ ] **Step 1: Write the failing tests.**
  - `'both gates are the player\'s to raise'`: at the start `!lock.outer && !lock.inner && !lock.cage`. At `levers` `r.view().lock.flight === true` and the object `levers` is `on`. `{ action: 'lock', what: 'horn' }`: no horn. `'inner'`: `lock.inner && lock.cage`, `!lock.led`; `'inner'` again: still up. `'outer'`: `flight.gates`, and `r.view().lock === null`. The other order as well.
  - `'the caves wake with the outer gate'`: at `levers` for 5 s the five still have `cave`; after `outer` none has, all are `relentless`.
  - `'text and marker follow'`: at `yard` marker `hatch`, text `They are through the fence. Down the stairs, to the cave gates`; at `table` marker `levers`, text `Raise both cave gates`; gates up: marker `ramp`, text `Run! Through the caves and up the old shaft`; at `ramp`: marker `shafttop`.
  - `'dying between the levers'`: raise one, `applyDamage(r.player, 1e6); step(5)`: goal `flee`, all shut, 25 in the crowd, five in the caves.
  - `'there is a way out once both are up'`: `findHumanPath` from `levers` to `caves3` is `done`, before it is not.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** In `pull`, with `flight`: the horn does nothing, a raised gate stays, raising one sets `cage = true` too (directly, not by `open('cage')`, which sets `led`). `Flight` no longer opens anything itself. `atLevers` and the object are on during the `lock` goal, or during a flight until both are up.
- [ ] **Step 4: Client.** With `l.flight` the panel has two levers, `1` "Outer up" and `2` "Inner up" (keys `Digit1` outer, `Digit2` inner), no horn, and the line `Raise both, then run.` It closes by itself because `view().lock` becomes `null`: check that the pointer lock comes back (`hooks.release`).
- [ ] **Step 5: Pilot.** In `go`, while a flight's gates are shut and it is within 1.5 m of `levers`: raise `outer`, then `inner`, through `do({ action: 'lock', … })`; otherwise it walks to `r.target()` as now.
- [ ] **Step 6:** `node --test test/story*.test.js` PASS, all three endings by `story-play.mjs`.
- [ ] **Step 7:** Commit `Story: the player raises the cave gates to get out (#52)`.

### Task 4: The crew makes a stand and calls

**Files:**
- Modify: `server/story/flight.js`, `server/story/StoryRunner.js` (`gather`, `effects`, `view`), `shared/stories/quietHours.js` (`places`, `calls`), `shared/stories/index.js` (`check`), `shared/voicelines.js` (`storyLines`), `client/story/ui.js`, `client/main.js` (hook)
- Create: recordings in `client/public/voice/`
- Test: `test/storyFlight.test.js`, `test/storyVoices.test.js`, `test/voice.test.js`

**Interfaces:**
- Produces: place `stand: p(-1.75, 12.25, 0)`. Story field `calls: [{ who, text, when }]`, `when` one of `up`, `below`, `gates`, `open`. `view().call: { n, id, name, female, text }` or absent, `id` is the entity id, `n` counts up. Hook `bubble(id, text)` = `entityView.say`.
- Produces: `runner._spots(c, n)`: open places around `c`, taken out of `gather`; `runner._followAll()`, taken out of `effects`.

- [ ] **Step 1: Write the failing tests.**
  - `'the crew runs to the cage and stays there'`: start `loud`, player at `yard`, `step(40)`: everybody not `knocked` within 6 m of `stand` and below, nobody within 1 m of `levers`. After both gates are up: all have the order `follow`.
  - `'they call'`: at `yard` `view().call.text` is one of those with `when: 'up'`; `step(13)`: `n` one higher, another text; at `table` one of `below`; at `levers` one of `gates`; gates up: `It's open! Run!` once, and no more calls after it.
  - `check`: a call by an unknown person or with an unknown `when` is found.
  - `test/storyVoices.test.js`: a new `call` is spoken in `cast[who].voice`, once per `n`, does not cut off Juna's answer, and calls `bubble`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** Order at the start: `{ type: 'post', ...spot }` without `calm`, so they run and shoot. The calls exactly:

```js
calls: [
  { who: 'tilo', when: 'up', text: "They're through! Down the stairs, to the tunnel!" },
  { who: 'miriam', when: 'up', text: 'Leave the yard! Everybody down!' },
  { who: 'tilo', when: 'below', text: "They're through the fence! To the tunnel!" },
  { who: 'henning', when: 'gates', text: 'The levers! Get the gates up!' },
  { who: 'miriam', when: 'gates', text: "We'll hold them here. Open the gates!" },
  { who: 'emre', when: 'open', text: "It's open! Run!" },
],
```

  `gates` applies within `NEAR` of the levers. A change of `when` calls at once, otherwise every `CALL` s, the lines of one `when` in turn. Each call also goes through `runner.say` as `Tilo Wirth: …`. Do not push a `say` event: `callOut` in `client/main.js` would speak it a second time in another voice.
- [ ] **Step 4: Record:** `node scripts/voice-lines.mjs` (needs `tools/voice`, see "Voices" in `CLAUDE.md`). Expected: six new files and a changed manifest.
- [ ] **Step 5:** `node --test test/story*.test.js test/voice.test.js`. Expected: PASS.
- [ ] **Step 6:** Commit `Story: the crew calls the player to the gates and holds the cage (#52)`.

### Task 5: Tune, look, finish

**Files:**
- Modify: `scripts/story-play.mjs`, `server/story/flight.js` and `quietHours.js` (numbers), `CLAUDE.md`

- [ ] **Step 1: Measure.** `story-play.mjs` prints one more line for a run with a flight: `flight: 41 s, nearest 3.2 m, 1 deaths, 34 came, 3.1 ms a tick`. `nearest` is the smallest distance between the player and one of `flight.crowd` on the same floor (`|dy| < 2`) from the break-in to the end; deaths, seconds and ms only during the flight.
- [ ] **Step 2: Tune.** Five runs each of `off` and `loud`: every one ends, `nearest` below 6 m, at most 2 deaths, below 6 ms. Change only the numbers named in Global Constraints. If that is not enough (the crew shoots everything, or the pilot always dies), write down the numbers on the issue and ask, instead of adding a mechanism.
- [ ] **Step 3: Look at it** in the real client (headless recipe as for earlier story issues), both routes: the crowd at the fence seen from the yard, the call on the screen, the lift coming down, the stand at the cage, the panel with two levers, the ending page at the top. The console is clean. Put the pictures on the issue.
- [ ] **Step 4:** Rewrite "The flight" and the sentence on ladders and lids in `CLAUDE.md`: `Flight`, the fence that holds, why the shaft opens late, `gone` goals, `lock.flight`, calls through the view and not as an event, how to measure it. Adapt the comment at the top of `StoryRunner.js`.
- [ ] **Step 5:** `npm test`: PASS. `npm run build`: no error. Commit, push, `scripts/deploy.sh`.
- [ ] **Step 6:** Mark report `l3ztw` solved with `scripts/reports.mjs solve` (see `CLAUDE.md`) and one paragraph on how it was done.
