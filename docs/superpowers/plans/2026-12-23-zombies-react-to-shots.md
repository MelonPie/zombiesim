# Zombies React to Shots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A zombie that is hit, or hears a gun, heads for the place the shot came from, and draws those beside it along.

**Architecture:** A new state `z.alarm` (place, pace, time limit) lives in a file of its own, `server/alarm.js`. Whatever deals damage or makes a bang calls into it; `tickZombie` runs it after looking for humans, so seeing one always wins.

**Tech Stack:** node, `node:test`, no new packages.

**Spec:** `docs/superpowers/specs/2026-12-23-zombies-react-to-shots-design.md`

## Global Constraints

- `ALARM = { HEAR: 25, FOLLOW: 8, LOOK: 4, MAX: 45 }` (m, m, s, s) in `shared/constants.js`. The same in every mode.
- Rush at `ZOMBIE.CHASE_SPEED`, follow at `ZOMBIE.MOVE_SPEED`.
- To the place of the shot, never to the shooter. Nothing is gnawed on the way. Nobody walks home afterwards.
- Followers draw no followers. A rush is never turned into a walk.
- Not for `relentless`, `order`, `climb`, `held`, `cave`, dead or `hp <= 0`.
- Work on `main`, commits carry `(#31)`, never "fixes #31". Comments in the plain style of the files around them.

## Review Focus

- The shooter stands on a roof or in a closed house: the zombies gather as near as they get, bite nothing, and stop. (Task 2)
- A shot from further away than a path search reaches (rifle, 80 m): it still comes. (Task 2)
- Ten or more alarmed at once: all of them get a path within a few seconds, and the tick stays quick. (Task 2)
- Shot again while on the way, from somewhere else: it turns to the new place. (Task 1)
- A zombie that is set to move house (`migrateTo`) when it hears a shot: the alarm wins, and it does not go on moving afterwards. (Task 2)

---

### Task 1: The alarm itself and what sets it off

**Files:**
- Create: `server/alarm.js`, `test/alarm.test.js`
- Modify: `shared/constants.js` (after `ZOMBIE`), `server/World.js` (`spawnProjectile`, `tickProjectiles`, `tickStructures`, `explode`, the melee hit), `server/survivorAI.js` (`swing`)

**Interfaces:**
- Produces, from `server/alarm.js`:
  - `hitFrom(world, z, place)`: `place` is `{ x, z, y? }`; the one hit rushes there. Does nothing for anything that is not a living zombie, or is one of the exceptions, so callers need not ask.
  - `hear(world, x, z, y)`: everybody within `ALARM.HEAR` (flat distance) rushes there.
  - `z.alarm = { x, z, y, pace, until }`, `z.state = 'alarm'`. Setting it clears `z.migrateTo`, `z.path` and `z.target`.
- Both use one inner `alarm(world, z, place, pace)`. When it starts a rush for somebody who was not rushing already, those within `ALARM.FOLLOW` and less than 2 m apart in height, without an alarm, get the same place at `MOVE_SPEED`.
- A projectile gets `from: { x, y, z }`, the origin it was fired at.

- [ ] **Step 1: Write the failing tests** in `test/alarm.test.js`. Copy `layoutOf`, `worldOf`, `body` and `outOf` from `test/survival.test.js:194,266-268`; clear `w.zombies` and spawn your own on open ground with `spawnZombie(w, null, x, z)` and `w.groundEntity(z)`. Fire with `w.spawnProjectile(h, WEAPONS.pistol, origin, dir)` and tick until it lands.

```js
test('a hit it survives sends it to where the shot was fired', ...)
//  pistol from 30 m, then the shooter moves 15 m aside before the bullet lands:
//  z.hp > 0; z.alarm.pace === ZOMBIE.CHASE_SPEED; hypot(z.alarm - place of firing) < 0.5
test('it hears a gun at 24 m and not at 26 m, also when nothing is hit', ...)
test('a crossbow makes no sound, and a kill with it alarms nobody', ...)
//  victim hp 1, a second zombie 3 m beside it: alarm undefined; the same with a surviving victim: the second one walks
test('those beside one that rushes off follow at a walk, and draw nobody themselves', ...)
//  crossbow hit; others in a row at 5 m and 11 m from the victim: MOVE_SPEED, undefined
//  one at 5 m but 3 m higher (set y by hand, call hitFrom directly): undefined
test('a follower that is hit rushes, one that rushes never slows down', ...)
test('a second shot from somewhere else moves the place and starts the time again', ...)
test('a tower that hits alarms its victim, its noise alarms nobody', ...)
//  victim: place is the tower. A zombie 20 m from the tower, behind it and more than 8 m from the victim: undefined
test('an explosion calls to where it went off, not to who threw it', ...)
test('a survivor\'s shot and blow count like a player\'s', ...)
test('who has better things to do ignores it', ...)
//  for relentless: true, order: {x,z}, climb: 'l1', held: true, cave: true, dead: true, hp: 0: hitFrom and hear leave alarm undefined
```

- [ ] **Step 2: Run them, see them fail.** `node --test test/alarm.test.js`. Expected: cannot find `server/alarm.js`.

- [ ] **Step 3: Write `server/alarm.js` and the constants**, then the calls:
  - `spawnProjectile`: store `from`; for `bullet` and `rocket` call `hear` beside `noise`.
  - `tickProjectiles`, after `applyDamage` on the victim: `hitFrom(this, v, p.from)`.
  - tower: `hitFrom(this, target, { x: s.x, z: s.z, y: this.baseOf(s) })`; `noise` stays as it is, no `hear`.
  - `explode`: `hitFrom` for each zombie in the blast, and `hear` beside `noise(this, ex, ez)`, both with the place of the explosion.
  - the player's melee hit and `swing`: `hitFrom` with the attacker's position.

- [ ] **Step 4: Run them, see them pass.** `node --test test/alarm.test.js`

- [ ] **Step 5: Commit.** `git commit -m "Zombies: a hit and the sound of a shot alarm them (#31)"`

### Task 2: Going there

**Files:**
- Modify: `server/alarm.js`, `server/Zombie.js` (`tickZombie`), `server/World.js:418` (sleepers), `server/safety.js:50,82`
- Test: `test/alarm.test.js`

**Interfaces:**
- Consumes: `z.alarm` as set in Task 1.
- Produces, from `server/alarm.js`:
  - `tickAlarm(world, z, dt)`: one tick on the way, looking around, or the end of it.
  - `endAlarm(world, z)`: drops `z.alarm` and `z.path`; if `z` is not inside `world.buildings[z.buildingId]`, `z.buildingId = null`; `z.wx/wz` become where it stands, `z.state = 'idle'`.

How it hangs together:
- `World.tick`: a zombie with an `alarm` is not skipped as a sleeper. `safety.js`: neither kind of migration picks one.
- `tickZombie`: `leashed` is false while `z.alarm`. If a target is found and `z.alarm` is set, call `endAlarm` first, then hunt as today. With no target and `z.alarm`, call `setCrawl(world, z, false)`, `tickAlarm` and return, before both migration branches.
- `tickAlarm` clears `z.target`, so that `blind` applies and it only notices whom it can see.
- The path comes from `findHumanPath(world, z, x, z, y)`, followed with `followPath(world, z, dt, alarm.pace)`. As in `moveHouse`, `z.pathTarget` is the alarm object, so a path of the hunt is never taken for its own. One such search a tick over all zombies: only with `world.pathBudget > 0`, then set it to 0. Until it is its turn a zombie stands.
- A path with `done: false` is walked to its end all the same: that is as near as it gets. No path at all counts as arrived.
- Further than 60 m from the place: search to the point 55 m along the straight line, then again from there.
- Arrived: within 1.5 m of the place, or at the end of the last path, or less than 0.4 m of progress in 2 s twice in a row. Then it stands for `ALARM.LOOK` s, turning its `yaw` slowly from side to side, and `endAlarm`. `ALARM.MAX` ends it wherever it is.

- [ ] **Step 1: Write the failing tests.** `run(w, seconds)` ticks at 1/15.

```js
test('it comes from 30 m and stands where the shot was fired', ...)
//  shooter taken away after the shot; after 20 s: < 2 m from the place, alarm undefined, state 'idle'
test('one that sleeps 60 m away wakes when it is hit', ...)      // moved > 10 m after 5 s
test('from 78 m, further than a path search reaches, it comes too', ...) // < 3 m within ALARM.MAX, on open ground
test('it goes for a human it sees on the way', ...)
//  a second body 6 m beside the way, in plain view: state 'chase', target is that one, alarm undefined
test('a house of the town: it comes out past its leash and does not walk home', ...)
//  zombie with a buildingId, place of the shot 35 m from its house; 60 s after arriving still < 3 m from where it stopped, buildingId null
test('one that did not get out of its house still belongs to it', ...) // place inside its own house: buildingId unchanged
test('the shooter in a closed house or on a roof: nothing is bitten', ...)
//  building sealed (doors shut, windows as they are), shooter upstairs or on the roof; collect every damageVoxel call
//  and door/structure hp for 45 s with the shooter removed after the shot: no damage, alarm over
test('a follower arrives later than the one it follows', ...)
test('twenty at once: all on their way after 3 s, none stuck in the end', ...)
//  after 3 s each has moved > 1 m; after ALARM.MAX + ALARM.LOOK nobody has an alarm; mean tick < 10 ms
test('an alarm ends a move to another house', ...) // setOut(...) first, then hear(): migrateTo stays null afterwards
test('the caves of the story stay calm', ...)      // a zombie with cave: true, shot beside it: no alarm after hear()
```

- [ ] **Step 2: Run them, see them fail.** `node --test test/alarm.test.js`. Expected: the Task 1 tests pass, the new ones that need movement fail.

- [ ] **Step 3: Write `tickAlarm` and `endAlarm`, and the changes in `Zombie.js`, `World.js`, `safety.js`** as described above. `endAlarm` needs `indoorsOf` from `Zombie.js`; move that one-liner to `alarm.js` and import it from there, so that the two files do not import each other.

- [ ] **Step 4: Run them, then everything.** `node --test test/alarm.test.js`, then `npm test`. Expected: all pass. If a test of another mode fails because its zombies now hear shots, that is the feature: look whether the behaviour is right before touching the test, and name every such test in the report. The three endings in `test/story.play.test.js` have to stay winnable.

- [ ] **Step 5: Commit.** `git commit -m "Zombies: alarmed ones go to where the shot came from, and stay there (#31)"`

### Task 3: Measure, write down, deploy

**Files:**
- Modify: `CLAUDE.md`
- Create: `docs/superpowers/plans/2026-12-23-zombies-react-to-shots-baseline.md`

- [ ] **Step 1: The code from before, beside this one.** `BASE` is the last commit before Task 1. Unpack it into a new directory outside the repo with `git archive $BASE | tar -x -C <dir>` and link `node_modules` into it. No git worktree.

- [ ] **Step 2: Compare the settlements.** In both: `node scripts/longsim.mjs 12 --runs 6 --seed 7`. Runs vary by themselves, so note days lived, attacks, deaths by cause and rounds left of all of them, not only the average. Write both tables into the baseline file. Do not tune anything for `/longsim`: if settlements fall clearly earlier, say so at the top of the report on the issue, for Alex to decide.

- [ ] **Step 3: The waves.** `node scripts/battle.mjs 24 --squad 4 --zombies 18` in both. Expected: about the same share obeyed, since waves ignore the alarm.

- [ ] **Step 4: See it in the real client.** Survival, on a local server: hit a zombie with the pistol from about 30 m and stay, then the same and step behind a house, then a shot into the air in the town. Look at the walk of the followers and that one looking around does not play its attack.

- [ ] **Step 5: `CLAUDE.md`.** A paragraph "**Shots alarm the dead**" after "Animals": the two triggers and the followers, the numbers in `ALARM`, to the place and not to the shooter, nobody gnaws on the way or walks home, who ignores it, and that every new source of damage calls `hitFrom`, every new gun `hear`. Correct "The dead sleep" under Survival, which says that they walk home: not after an alarm.

- [ ] **Step 6: Commit, push, `scripts/deploy.sh`.** `git commit -m "Zombies react to shots: measured and written down (#31)"`

- [ ] **Step 7: The bug report.** Mark `5gc11` solved with `scripts/reports.mjs solve`, in the container on prod as `CLAUDE.md` says, with one paragraph for players: zombies that are hit come to where the shot was fired, guns are heard 25 m away, the crossbow is silent, and those nearby follow.
