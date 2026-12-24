# Long time simulation: people, not a work crew. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The survivors of `/longsim` get pasts, moods, panic, weighted memories, convictions, conversations, things to do besides work, theft with consequences, and a Relations tab.

**Architecture:** The code keeps every feeling as a number on the person and settles every outcome; the models are told it in words, choose and talk. Each concept is a file of its own in `server/longsim/`, hooked into `Sim.js`, `politics.js`, `autopilot.js`, `jobs.js` and `minds.js` in a few places. Everything has a way without a model.

**Tech Stack:** Node (ES modules, `node --test`), ws, three.js, vite. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-22-longsim-people-design.md`. Read its last section first ("Checked against the code").

## Global Constraints

- Everything only in `/longsim`. `server/survivorAI.js` changes nothing where `world.sim` is null.
- They never attack each other: no weapon, no blow, no poisoned food.
- Low mood slows work by at most 20 percent and stops nobody. Nothing here touches a job at or above `URGENT` (78).
- Nobody is saved from the effects of panic by the game.
- `MIND.PER_HOUR` stays 260. Talks at most 40 calls an hour, convictions at most 20, half of both with nobody watching; both wait for `spare()`. No call is awaited in a tick.
- Models are told words, never numbers, about feelings.
- `TOWN_V` stays 4, the live run is neither ended nor restarted; everything new has a default in `_restore`. Real models only in a throwaway container on prod with a copy of the data.
- Text from a model reaches the page only as text nodes and goes through `line()` in `prompts.js`.
- No line for `BARKS` and no recorded voices: what the code says by itself goes through `sim.log`, not `sim.say`.
- Commits on `main`, each title ends with `(#2)`, never "fixes" or "closes".
- Numbers marked (tune) may move by half if Task 10 shows they must; the ranges of the spec hold.

## Review Focus

1. Somebody dies, is banished or falls asleep in the middle of a talk, while owing a promise, or as the target of a personal job: the other one is free again within a second, nothing throws (Tasks 6, 7).
2. An attack begins during a talk, a vigil or the digging of a grave: everybody is at their post as fast as before, the vigil is held later (Tasks 6, 7).
3. A run saved before this, and one saved in the middle of a talk or a panic, is loaded: old memories get weight 4, nobody stays frozen (Tasks 2, 4, 6).
4. A settlement of one or two people, and a "Stranger 12" who is not in `PEOPLE`: no partner, no friend, no past in the table, and still nothing throws (Tasks 1, 6).
5. A person in panic whose house door is behind the zombies, or who stands between wall and traps: they neither run into them nor stand still for good (Task 4).

## Files

| File | What it is for |
|---|---|
| `shared/longsimDefs.js` | `PASTS`, `STRENGTHS`, `BURDENS`, `pastOf(name)`; the item `cigarettes`, its loot and size |
| `shared/constants.js`, `client/render/settlement.js` | the structure `grave` |
| `server/longsim/memories.js` (new) | pure: weights, forgetting, picking, convictions |
| `server/longsim/feelings.js` (new) | mood, grief, craving, guilt; what they do to work and obedience |
| `server/longsim/panic.js` (new) | when somebody loses their nerve, and where they run |
| `server/longsim/personal.js` (new) | jobs that are not work, graves, the vigil |
| `server/longsim/talks.js` (new) | who talks with whom, what comes of it, promises, rumours, lies |
| `server/longsim/offences.js` (new) | theft and running away: who saw it, who was told, what may follow |
| `client/longsim/relations.js` (new) | the Relations tab |
| `test/longsimPeople.test.js`, `longsimPanic`, `longsimTalks`, `longsimOffences` (new) | |

`personal.js` must not import from `jobs.js` at load time in a way that needs its values: `jobs.js` reads
`PERSONAL` and `PERSONAL_DO` only inside `makeJob` and `runJob`. `const` tables that spread each other across an
import circle throw, depending on which file is loaded first.

---

### Task 0: How it was before

**Files:** Create `docs/superpowers/plans/2026-12-24-longsim-people-baseline.md`; modify `scripts/longsim.mjs`

- [ ] **Step 1:** `scripts/longsim.mjs` gets `--json`: one line per run `{ seed, days, alive, crew10, waves, dead: [{ name, day, how }], tallies }`, `crew10` being the people alive when day 10 begins (0 if it ended before).
- [ ] **Step 2:** Put the commit before this plan's first code change beside it (`git archive <commit> | tar -x -C <scratch>/before`, link `node_modules`, copy the new script in) and run seeds 1 to 20, 20 days, one process a seed: `seq 1 20 | xargs -P 8 -I{} sh -c 'node scripts/longsim.mjs 20 --seed {} --json > <out>/{}.json'`. In the background; other tasks go on meanwhile.
- [ ] **Step 3:** Write days survived and people on day 10 per seed, their medians and means into the new file. Commit: `How /longsim did before its people had feelings (#2)`.

The tests before this plan (`4fd4f68`): of the 192 in `test/longsim*.test.js` one failed in one run and none in the next. So one of them fails now and then already;
its name was not caught. Keep the whole output of every run, and compare with the old code before blaming a change.

Twenty seeds and not the ten of the spec: with runs cut at 20 days and many still alive, ten were too noisy for #7.

---

### Task 1: Pasts and cigarettes

**Files:** Modify `shared/longsimDefs.js`, `server/longsim/Sim.js` (`workTime`, `craftTime`); create `test/longsimPeople.test.js`

**Interfaces, produces:**
- `STRENGTHS = { builder, crafter, medic, farmer: { skill, x }, steady, eyes, light, thrifty }`, `BURDENS = { smoker, mourner, nightmares, nervous, lonely, grudging }`, each `{ text, ... }`; `text` is what the models read.
- `PASTS = { [name]: { past: string, strength: keyof STRENGTHS, burden: keyof BURDENS } }` for all 16 of `PEOPLE`.
- `pastOf(name): { past, strength, burden }`, for unknown names picked by a hash of the name, with a neutral line. Not saved: it follows from the name.
- Item `cigarettes` (one is one smoke), in `GROUPS.parts`, `SIZE` 0.1.

What they do (each used in exactly the place named):

| | effect | read in |
|---|---|---|
| skill strengths | 15 % faster at that work, on top of `skill` | `Sim.workTime` |
| `steady` | chance of panic × 0.4 | Task 4 |
| `eyes` | `SIGHT` and `DARK_SIGHT` + 15 % | `Sim.tooDark` |
| `light` | sleeps with 15 % more rest a second | `Sim._needs` |
| `thrifty` | hunger 10 % slower | `Sim._needs` |
| `smoker` | craving | Task 3 |
| `mourner` | grief × 2 | Task 3 |
| `nightmares` | half the rest of the night after an attack | `Sim._needs` |
| `nervous` | chance of panic × 1.6 | Task 4 |
| `lonely` | mood sinks when nobody is within 15 m for two hours | Task 3 |
| `grudging` | dislike fades not at all, liking lost × 1.3 | `Politics.bond` |

Otto: carpenter and smoker, `builder` / `smoker`. Ilse: nurse who lost a patient, `medic` / `mourner`. Jonas: former
soldier, `steady` / `nightmares`. The other 13 fit their `trait` and `CHARACTER`; three smokers in all, at least two with a lost
family or home. One or two sentences each, plain, no numbers. `trait` does not mention the loss or the burden.

Loot: `LOOT.car`, `drawer`, `desk` get `['cigarettes', 3, 6, w]`. Weight 0.25 (tune): one find in about two days of looting by four.

- [ ] **Step 1: Failing tests**

```js
test('everybody has a past whose strength and burden exist', () => {
  for (const [name, , trait] of PEOPLE) { const p = PASTS[name]; assert.ok(p.past.length > 20 && STRENGTHS[p.strength] && BURDENS[p.burden], name); assert.ok(!trait.includes(p.past)); }
  const smokers = PEOPLE.filter(([n]) => PASTS[n].burden === 'smoker').length;
  assert.ok(smokers >= 2 && smokers <= 4);
  assert.deepEqual(pastOf('Stranger 12'), pastOf('Stranger 12')); assert.ok(STRENGTHS[pastOf('Stranger 12').strength]);
});
test('a strength makes the work it names faster, and no other', () => {
  const sim = bareSim(), otto = sim.byName('Otto'); otto.skill = 'none';
  assert.ok(sim.workTime(otto, 10, 'builder') < 9 && sim.workTime(otto, 10, 'medic') === 10);
});
test('cigarettes are rare, small, and only here', () => {
  assert.ok(!Object.values(LOOT_TABLES).flat().some((e) => e.includes?.('cigarettes')));
  assert.equal(groupOf('cigarettes'), 'parts');
});
```

- [ ] **Step 2:** Run `node --test test/longsimPeople.test.js`, expect failures about missing exports.
- [ ] **Step 3:** Implement. Mind that `workTime` is the hot place of Task 3 as well: collect the factors in one expression.
- [ ] **Step 4:** Run it again, expect PASS; then commit `Long time simulation: everybody has a past, and there are cigarettes (#2)`.

---

### Task 2: Memories that weigh something, and one place for what a mind is told

**Files:** Create `server/longsim/memories.js`; modify `politics.js` (`remember` and all its callers), `Sim.js` (`_buryDead`, `_restore`), `minds.js`, `prompts.js` (`memberPrompt`), `manager.js`; test `test/longsimPeople.test.js`, `test/longsimPolitics.test.js`

**Interfaces, produces:**
- `KIND_WEIGHT`: `leaderDied 8, friendDied 10, died 7, banished 8, promiseBroken 8, ran 8, leftAlone 9, stolen 6, saved 8, promiseKept 6, forgiven 6, ownPanic 7, denied 5, elected 5, punished 6, reported 6, refused 3, hungry 5, group 4, helped 4, rule 4, heard 4, voted 2, other 3`.
- `makeMemory(text, { day, kind = 'other', w = KIND_WEIGHT[kind], about = [], from = null, lie = false })`
- `remember(list, memory)`: adds and forgets down to `KEEP = 24`. What goes is the lowest `w - age * (w >= 8 ? 0.15 : 0.6)`, age in days.
- `pickMemories(h, { day, about = [], n = 6 }): memory[]`, by `w - 0.4 * age + (about hits ? 3 : 0)`, then in the order they happened.
- `Politics.remember(h, text, { kind, about, w, from, lie } = {})`. Without `about` it takes the names of living and dead that occur in the text.
- `Conviction = { about: name | 'place' | 'self', text, sign: -1 | 0 | 1, day }`, `holdConviction(h, c)`: at most 5, replaces the one about the same subject, else drops the oldest. A name moves the bond by `0.05 * sign`.
- `convictionFrom(h, day)`: one by template from the heaviest memory of that day with `w >= 6`, or null.
- `Minds.person(h, { about = [], short = false }): string`: who, past, strength and burden in words, state, mood, convictions, memories, likes. `short`: name, trait, mood, one conviction.
- A memory with `from` is told as `Klaus told you: ...`; the prompt never says that it is a lie.

`person` replaces `whoIs` + `memories` in elect, planVote, grumble, groupAct, ruleRound, ruleRewrite, found, defencePrompt, `_choose`,
`_fire`, `_vote`, `_diary`, the leader's prompt, and `short` in `_battle`. `whoIs` and `memories` are removed.

Convictions: at the first `_dayTurns` of a new morning. Whoever had something of weight 6 or more yesterday asks their model
(`CONVICTION_SYSTEM`, answer `ABOUT|GOOD or BAD or NEUTRAL|SENTENCE`, at most 14 words, `parseConviction(raw, names)`), if
`minds.mayThink()`; otherwise, or when nothing usable comes back, `convictionFrom`.

- [ ] **Step 1: Failing tests**

```js
test('the heaviest memories survive forty light ones', () => {
  const sim = bareSim(), h = sim.crew()[0], P = sim.politics;
  P.remember(h, 'Ilse died', { kind: 'friendDied' });
  for (let i = 0; i < 40; i++) P.remember(h, `small thing ${i}`);
  assert.equal(h.memory.length, 24); assert.ok(h.memory.some((m) => m.text === 'Ilse died'));
});
test('a death is remembered by everybody, by a friend more', () => {
  const sim = bareSim(); clearTown(sim); const [a, b, c] = sim.crew(); b.bonds[a.name] = 0.6;
  a.hp = 0; run(sim, 0.002);
  const w = (h) => h.memory.find((m) => m.about.includes(a.name) && /died/.test(m.text)).w;
  assert.ok(w(b) === 10 && w(c) === 7);
});
test('what concerns those present comes first', () => { /* 10 memories of weight 5, one of weight 4 about Klaus: pickMemories(h, { about: ['Klaus'] }) contains it, without `about` it does not */ });
test('at most five convictions, one a subject, and one about a person moves the bond', () => { /* six subjects -> 5; two about Klaus -> the later one; sign 1 -> bond +0.05 */ });
test('every prompt a person gets carries past, conviction and memories', async () => {
  // Minds with an `ask` that records { system, user } and answers ''; call elect, planVote, ruleRound, _choose, _fire, _vote, _diary, _lead
  // each recorded user text contains the conviction and 'Ilse died'; none matches /\bmood \d|\bweight\b/
});
test('a run saved before this: old memories get weight 4', () => { /* snapshot, memory entries stripped to { day, text }, new LongSim({ saved }) -> w === 4, about is an array */ });
```

The test `remembers at most 8 things` in `longsimPolitics.test.js` becomes 24.

- [ ] **Step 2:** Run both files, expect failures.
- [ ] **Step 3:** Implement; give every existing caller of `remember` its `kind`. `_buryDead` tells everybody.
- [ ] **Step 4:** `live()` sends `memory` as before from `pickMemories(h, { n: 4 })`. Run all `test/longsim*.test.js`, expect PASS. Commit `Long time simulation: memories weigh something, convictions grow from them, every prompt knows them (#2)`.

---

### Task 3: Mood, grief, craving

**Files:** Create `server/longsim/feelings.js`; modify `Sim.js`, `politics.js` (`obeys`, `crown`, `punish`), `jobs.js` (`makeJob`), `manager.js`, `client/longsim/main.js`; test `test/longsimPeople.test.js`

**Interfaces, produces:** `class Feelings { constructor(sim) }` as `sim.feelings`:
- `resting(h)`: `52 + loyalty * 8 + boldness * 8`.
- `tick(dt)` once a second: the target is `resting` minus the pressures below, never under 15; `h.mood` moves towards it with `dt / 600`.
- `feel(h, event, k = 1)`: a jump from `MOOD`; clamps to 0..100.
- `words(h)`: under 20 `close to breaking`, under 38 `low`, under 62 empty, under 80 `in good spirits`, else `full of hope`; plus `you miss X`, `you long for a cigarette`, `you are ashamed of having run`. `weighs(h)`: the same in at most three words for the page.
- `pace(h)`: factor on work time: `1 + 0.2 * (35 - mood) / 35` under 35, `0.95` over 75, else 1.
- `mourn(h, name)`: `h.grief = { name, until }`, one day, two for a bond over 0.3, three over 0.6; `mourner` × 2, at most 3 days.
- `smoked(h)`; `h.smoke = { last, since }`.

| pressure | on the target |
|---|---|
| hunger or thirst under 25 | -12 each |
| rest under 20 | -10 |
| health under half | -8 |
| awake outside in the dark | -4 |
| grief | -18 |
| craving (`smoker`, last smoke over half a day ago) | grows to -14 in a day, alone never pulls the target under 30; gone for good after 5 days without |
| `lonely` and alone | -8 |
| being punished | -8 |

`MOOD = { meal: 4, goodTalk: 5, badTalk: -4, noLoss: 6, finished: 1, thanked: 6, quietEvening: 4, bitten: -5, died: -8, friendDied: -20, leftAlone: -10, punished: -8, ownPanic: -12, comfort: 8, smoked: 10, promiseKept: 6, promiseBroken: -8 }`.
`meal` when two eat within 60 s and 5 m of each other. `finished` at most three times a day.

Uses: `workTime` multiplies with `pace(h)`, except for `skill === 'medic'` and jobs made with `spec.force` (`makeJob` sets `h.rush = !!spec.force`
around `MAKE`, in a `finally` back to false). `obeys`: under mood 30 and trust 60 the chance of refusing grows by up to 0.15.
Mood over 75: friends within 6 m drift 1.5 times as fast upwards.

- [ ] **Step 1: Failing tests**

```js
test('mood never slows what cannot wait, and slows the rest by a fifth at most', () => {
  const sim = bareSim(), h = sim.crew()[3]; h.skill = 'none';
  h.mood = 0; const slow = sim.workTime(h, 10, 'builder'); h.mood = 50;
  assert.ok(slow <= sim.workTime(h, 10, 'builder') * 1.2 + 0.01 && slow > 10);
  h.mood = 0; h.rush = true; assert.equal(sim.workTime(h, 10, 'builder'), 10);
});
test('with everything wrong at once the mood stops falling at 15 and everybody still eats', () => { /* hunger 10, grief, craving, 2 days: mood >= 14; propose(...)[0] is eat or drink with score >= URGENT */ });
test('grief lasts longer for a friend, twice as long for whoever lost somebody before, never over three days', () => { /* ... */ });
test('a craving sinks the mood to a floor and is over after five days', () => { /* smoker without cigarettes, needs held at 80: mood >= 29 all the time; after 5.1 days the target equals resting() */ });
test('mood and grief survive a save; without them a person starts at their resting mood', () => { /* ... */ });
```

- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. `person()` in `snapshot` gets `mood, grief, smoke, convictions, nerve, owes, unsaid, personal`; the last four belong to later tasks and default to null. `banish` keeps the same fields.
- [ ] **Step 4:** Page: a bar `mood` beside food and water, `weighs` under it. `live()` sends `mood` rounded and `weighs`; both join `peopleKey`.
- [ ] **Step 5:** Run all `test/longsim*.test.js`, expect PASS. Commit `Long time simulation: moods, grief and a craving for cigarettes (#2)`.

---

### Task 4: Panic

**Files:** Create `server/longsim/panic.js`, `test/longsimPanic.test.js`; modify `server/survivorAI.js` (one hook in `tickHuman`, export `backOff` and `swing`), `Sim.js` (`bite`, `tooDark`, `_endWave`, `_buryDead`)

**Interfaces:**
- Consumes: `feelings.feel`, `politics.remember`, `politics.bond`.
- Produces: `class Panic { constructor(sim) }` as `sim.panic`, `tick(h, threat, dt): boolean` (true: they run, the caller returns), `chance(h, { threat, caller }): number`, `start(h, caller)`. `RELATE.leftAlone = [-0.35, false]`. `h.nerve = { until, rollAt, calmAt, steady }`.

Hook, in `tickHuman` after `threat` is known and before `enemy`: `if (world.sim?.panic?.tick(h, threat, dt)) return;`

A moment of danger: a zombie seen within 7 m, or one behind the wall within 3 m, or a friend whose `callUntil` runs and who has a zombie within 8 m.
One roll per moment, the next after 15 s (tune). Asleep, sheltering or on a ladder: none.

```
p = 0.02 + 0.03 * min(4, zombies within 6 m - 1) + 0.10 (health under half) + 0.04 (night and unlit) + 0.10 (mood under 35)
  + 0.15 (a friend died within the last 60 s) + 0.06 (saw somebody run within 10 s)
  - 0.12 * boldness - 0.06 (a friend within 4 m) - 0.05 (a gun with rounds) - 0.02 * steady
p = clamp(p * strength * burden * (wall between ? 0.25 : 1), 0, 0.35)
```

Running, 4 to 12 s: `h.mind = 'panic'`, `h.callUntil = 0`, `h.helping = null`, no shooting. A zombie within 1.3 m is struck once the hand is free
(`swing`). Way: `walkTo` to `plans.shelter(i)` with `RUN_SPEED` while no zombie that can reach them stands within 2.2 m of the next 8 m of that way or nearer to
the door than they are; else `backOff`. After two seconds without having moved a metre: the other of the two. At the shelter they
crouch in a corner until it is over. Afterwards `calmAt = t + 240` s, order and job go on where they were.

Afterwards, once per panic: the log (`feeling`) says `Klaus panicked and ran. Ilse was calling for help.` or without the second sentence.
Whoever saw it (`sees`) remembers `ran`; the one who called remembers `leftAlone`, `relate(…, 'leftAlone')` and loses mood. The one who ran: `ownPanic`,
`h.guilt = { name, until: +2 days, heavy }`. If the caller dies within 30 s: `heavy`, a second blow of the same size, `tally('panicDeaths')`, and every witness
remembers `X died because Y ran`. `Sim.bite` keeps counting `flee` as `harmed` and ignores `panic`. `tooDark` treats `panic` like `flee`.
`_endWave`: everybody awake who did not run gets `steady + 1`, at most 5.

- [ ] **Step 1: Failing tests**

```js
const scared = (sim, h) => { h.nerve = { until: sim.t + 8, rollAt: Infinity, calmAt: 0, steady: 0 }; };
test('panic ends, and cannot come back at once', () => { /* start(); step until over: between 4 and 12 s; chance is not rolled before calmAt */ });
test('nobody in panic runs into the zombies', () => {
  // open ground, h at (0, 26), three zombies between h and the house, 12 s, over 10 placements:
  // the distance to the nearest zombie never falls below the smaller of 1.2 m and where it began, unless a zombie came
});
test('panic from a call alone, with no zombie in sight, throws nothing', () => { /* threat null, caller set, 12 s */ });
test('whoever saw it remembers it, whoever was left alone resents it', () => { /* ... bonds, memory kinds, one log line of kind feeling */ });
test('the bold with a friend and a loaded gun hardly ever run, the wounded and low often', () => { /* chance() < 0.01 and > 0.2 */ });
test('a tactical retreat is not panic and counts once', () => { /* mind flee: harmed as today; mind panic: bite() changes no bond */ });
test('other modes: a world without sim never asks', () => { /* World without sim, tickHuman runs with a zombie near */ });
test('a run saved while somebody runs goes on, and they come to themselves', () => { /* ... */ });
```

- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement.
- [ ] **Step 4:** Run `test/longsim*.test.js` and `test/survivor.test.js`, expect PASS. Then seeds 1 to 8, 8 days: `tallies.panic` in at least half. Commit `Long time simulation: some lose their nerve and run (#2)`.

---

### Task 5: Graves

**Files:** Create `server/longsim/personal.js`; modify `shared/constants.js` (`STRUCTURES.grave = { health: 200, half: 0.3, height: 0.9 }`), `client/render/settlement.js`, `Sim.js` (`_buryDead`, save), `jobs.js`; test `test/longsimPeople.test.js`

**Interfaces, produces:** `PERSONAL` (name -> maker like those in `MAKE`), `PERSONAL_DO` (like `DO`), `graveSpot(sim): { x, z, rot, wall } | null`; `sim.graves = [{ name, day, x, z, id | null, by | null }]`.
`makeJob`: `kind = kindOf(spec.do) || (Object.hasOwn(PERSONAL, spec.do) ? spec.do : null)`, so a leader's model cannot order personal things (`parseLeader` goes by `kindOf`).

The cross is solid like everything else, the mound before it is only picture and lower than a step: `NOT_SOLID` stays as it is (`test/solids.test.js`).
Not `town: true`, or the page never hears of it; taken out of `sim.standing`, or its loss counts as damage to the defences.

`graveSpot`: on the plot behind the house, on earth, `plans.free`, no planned slot, bed, tower or annex on it, not `cutsOff`, 1.6 m from the next grave, side by side
where possible; else at the house wall (`wall: true`, no mound). The job `dig` belongs to the one with the strongest bond to the dead (a tie: who came first), score 68, by
day with `safeOut()`; claimed; 20 s of work, `log('life', 'Ilse dug a grave for Klaus behind the house.')`. After a day it is for anybody.
Look: a mound of `soil`, a cross of two boards; it stands in daylight, so `bleached()` and not `wood()`.

- [ ] **Step 1: Failing tests:** a death leaves a grave within one calm day, dug by the closest; it shuts nobody off (`cutsOff` false, every chest and bed still reachable); with the yard full it is a cross at the wall; it survives a save; the leader cannot order `dig` or `steal` (`parseLeader` drops them); an alarm during the digging sends the digger to the post and the grave is dug later.
- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. **Step 4:** Run with `test/solids.test.js` and `test/yard.test.js`, expect PASS. Commit `Long time simulation: the dead get a grave (#2)`.

---

### Task 6: Conversations

**Files:** Create `server/longsim/talks.js`, `test/longsimTalks.test.js`; modify `Sim.js` (`work`, `step`, `_alarm`, `_dayTurns`, save), `minds.js`, `prompts.js`, `politics.js` (`council`), `client/longsim/main.js`, `client/longsim.html`

**Interfaces, produces:** `class Talks { constructor(sim) }` as `sim.talks`:
- `unsaid(h, { kind, about })`: at most 4 on `h.unsaid`, gone after two days.
- `reason(a, b): { kind, about, w } | null`, kinds `ran, saved, theft, death, lowFriend, promise, meal, watch, fire, report`.
- `begin(a, b, reason): boolean`, `end(talk)`, `tick()` once a second. `sim.talks.now`: list of `{ a, b, reason, lines, t0, model }` by person id, not saved.
- `settle(a, b, reason, { [name]: stance })`, stance `{ act, kind? }`, `act` of `STANCES = ['warmer', 'colder', 'forgive', 'promise', 'tell', 'comfort', 'nothing']`.
- `stanceByCharacter(h, other, reason)`; `denies(h, reason): boolean`.
- `h.owes = [{ to, kind: 'stand' | 'cigarettes' | 'watch', until }]`.
- `Minds.mayTalk(): boolean`, `Minds.mayThink(): boolean`, `Minds.talkLine(h, other, talk): Promise<{ text, stance } | null>`; `TALK_SYSTEM`, `parseTalk(raw, name)` for one line `WORDS|STANCE`, `WORDS` at most 18 words, `STANCE` may be `promise stand`.

When: calm, no attack expected within 40 s, both awake with a job that is not in `SELF_CARE` and scores under `URGENT`, within 4 m on the same floor with a free line of sight, neither `out`,
neither talked in the last 90 s, the same pair not twice in half a day unless something is unsaid. While it lasts `Sim.work` stands them still, turned to each other. It ends when a foe is
near, on an alarm, when one is gone, or after 40 s of game time; what was not settled by then goes by character.

With models: two lines, four when a stance of the first two is not `nothing` or the reason weighs 7 or more; each line from the speaker's own model, told `person(h, { about })`, the reason and what was
said. One such talk at a time. `mayTalk`: `spare()`, no other talk with models, and calls for talks in the last hour + 4 under 40 (20 unwatched).

Outcome: each stance counts only for whoever said it (their last one that is not `nothing`).

| stance | what the code does |
|---|---|
| warmer / colder | own bond +0.12 / -0.12, `goodTalk` / `badTalk` |
| forgive | own resentment for the matter gone (bond at least 0), memory `forgiven` for both, the other's guilt over |
| promise | an entry in `owes`, only of the three kinds; a kind that makes no sense (`cigarettes` to somebody who does not smoke) counts as warmer |
| tell | a secret (the burden or the loss) or the heaviest memory about somebody absent goes over as `heard`, `from` the teller |
| comfort | mood of the other `comfort` |

Promises are checked by code: `stand`: at the end of the next attack, kept if they did not run and were within 12 m of the other for a quarter of it or on the same side; `cigarettes`: two days;
`watch`: the next night, `guard` in place of the other. Kept or broken becomes a memory for both and a jump of mood. The death of either ends it without blame.

Lies: before somebody is asked about `ran` or `theft`, `denies` decides (loyalty and liking against it, fear of a strict leader for it). The model is told to deny; the listener, if no witness, keeps a
memory `denied` with `lie: true`. Whoever saw it does not believe it: `colder` for them.

The log gets one row: `log('talk', 'Otto and Klaus talked about the night at the south gate. They are closer.', null, { lines: [{ who, text }], outcome })`. `logLine` shows `lines` one below the other.
Lines of a model are also shown over the heads (event `say`), without a row of their own. New filter `people: ['talk', 'feeling', 'politics', 'death']`; `feeling` joins `story`. `ICON.feeling`.

The evening after a death: `sim.vigil = { names }` is set by `_buryDead`. At dusk, or as soon after as it is calm and nobody is urgent, all who are awake go to the campfire, else into the living room (personal job `vigil`,
25 s, score just under `URGENT`), and whoever was closest speaks: `_fire(h, false, { about: names })`, which asks regardless of `spare()`, else a row by code. It is cleared only once it was held. Everybody there gets `comfort`.

- [ ] **Step 1: Failing tests**

```js
test('each outcome does what it says', () => { /* settle() for all seven stances, one by one, against bonds, mood, owes, memory */ });
test('nobody forgives or promises for the other', () => { /* { Otto: forgive }: Klaus' bond to Otto is unchanged */ });
test('a broken promise to stand by somebody is noticed, a kept one as well', () => { /* a wave of 1; h.nerve ran -> promiseBroken for both */ });
test('talks stop when they come, and nobody stands still afterwards', () => { /* _alarm in the middle: sim.talks.now empty, both have a post within 2 s */ });
test('the other one is free when somebody dies, sleeps or is banished in the middle', () => { /* three cases, talk gone after a second */ });
test('a talk lets nobody go hungry', () => { /* hunger 20 for one: reason() may exist, begin() returns false */ });
test('answers of a model are read, nonsense falls back to character', () => { /* parseTalk('I saw you run.|colder'), 'promise stand', '', '<think>', a stance that does not exist */ });
test('talks never use more than 40 calls an hour, 20 with nobody watching', async () => { /* ask() counts, 200 talks tried */ });
test('a lie is kept as told by somebody, a witness knows better', () => { /* ... */ });
test('a death is spoken about the same evening, or after the attack if one came', () => { /* with and without a model */ });
test('one or two people left: no talk, no error, for a day', () => { /* ... */ });
```

- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. **Step 4:** Run all `test/longsim*.test.js`, expect PASS. Commit `Long time simulation: they talk to each other, and it changes something (#2)`.

---

### Task 7: Things to do that are not work

**Files:** Modify `server/longsim/personal.js`, `autopilot.js` (`propose`, `choices`), `Sim.js` (`_nextJob`), `minds.js` (`_choose`), `jobs.js` (step `{ talk: id }`); test `test/longsimPeople.test.js`

**Interfaces, produces:**
- `PERSONAL` also has `sit, mourn, smoke, seek, apologise, thank, helpfriend, alone, vigil`. Those with somebody walk to them (`to`) and end in `{ talk: id }`, which begins the talk or goes on at once if it cannot.
- `wishes(sim, h): [{ score, strong, spec }]`, best first; each `spec` has `personal: true` and a `why`.
- `choices(sim, h, 4)` stays as it is; `_choose` appends `wishes(sim, h).slice(0, 2)` that `makeJob` accepts.
- `h.personal = { day, spent, first }`.

| wish | when | strength 0..1 |
|---|---|---|
| mourn at a grave | grief | 0.9, strong on the first day |
| apologise | guilt | 0.7, heavy: 1 and strong |
| thank | `saved` or `promiseKept` unsaid | 0.6, strong for a promise |
| speak out | `leftAlone` or `promiseBroken` unsaid | 0.6, strong for a promise |
| sit with somebody | a friend with mood under 38 | 0.5 |
| smoke | craving and one in the stores | 0.7 |
| seek cigarettes (a `loot` with that `why`) | craving, none left, `backInTime` | 0.3 |
| help a friend with their job | bond over 0.4 | 0.3 |
| be alone | mood under 30 and boldness under 0.5, or colder twice today | 0.4 |

At most a quarter of the daylight a day: `spent` counts the seconds of personal jobs, 112 s and it is over. None while danger is known, at night only `vigil` and `smoke`, never with anything at `URGENT`.

`_nextJob`: urgent first as today. Then, before `h.todo`: a `strong` wish, if `personal.first !== today`; the order stays on the list, `refused`, `roll` and `sulk` stay as they are, a leader with strictness over 0.7 likes them
0.03 less. Then `todo`, `h.next`. Then with chance `strength * 0.35` (tune) the best wish, else `pickJob`. By score alone nobody would ever go: everyday work runs at 70 to 77 all day, which kept them from hunting in #7.
`propose`: doing the same as somebody they resent (under -0.3) costs 6, the mirror of the pull of a friend.

- [ ] **Step 1: Failing tests**

```js
test('a strong feeling comes before an order once a day and is no refusal', () => {
  // leaderCamp, h.grief and a grave, todo = [build]: the next job is mourn, todo still has 1, refused 0, no sulk; when it is done the order; a second time the same day: the order at once
});
test('blood, hunger and holes come before any feeling', () => { /* bleeding, grief: bandage */ });
test('never more than a quarter of the daylight', () => { /* a day with grief, guilt and craving at once: personal.spent <= 112 + the length of one job */ });
test('the models are offered four pieces of work and at most two personal things', async () => { /* the recorded prompt; pick 5 -> h.next.do is the wish */ });
test('without a model they do personal things too', () => { /* 3 days bareSim, one death: tallies personal > 0 */ });
test('whoever they go to is asleep, away or dead by then: the job ends, nothing hangs', () => { /* ... */ });
```

- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. **Step 4:** Run all `test/longsim*.test.js`, expect PASS. Commit `Long time simulation: things to do that are not work (#2)`.

---

### Task 8: Theft, reporting, and rules about both

**Files:** Create `server/longsim/offences.js`, `test/longsimOffences.test.js`; modify `personal.js` (`steal`), `politics.js` (`punish`), `rules.js`, `prompts.js` (`parseRuleJudge`, `LEADER_SYSTEM`), `minds.js` (`politicsText`, `witness`), `Sim.js` (`_leadByInstinct`, save)

**Interfaces, produces:** `class Offences` as `sim.offences`, saved: `list: [{ id, kind: 'theft' | 'ran', who, t, day, what, saw: [names], told: [names], proven, settled }]`
- `add(kind, h, { what, saw })`, `witnessed(o, w)` (what the witness does), `report(w, o)`, `open(h): offence | null` (proven, not settled), `count(h, kind)` (proven ones).
- `Politics.punish(by, h, how, why, { rule = false } = {})`.
- `RULE_KINDS.theft: 'whoever takes from the stores in secret gets X'`, `desertion: 'whoever leaves somebody behind gets X'`.

Stealing: wish `steal`, one portion of food or up to three cigarettes, never anything else, never with food under one day. Only with loyalty under 0.45 or a craving over a day, and mood under 38 or hunger under 40 or craving; strength 0.25.
Smokers with a clear conscience just smoke from the stores (Task 7): stealing is taking more than their share. Whoever is awake within `SIGHT` and sees it (`sim.seen`) is in `saw`; the thief waits up to 20 s for nobody to look, then often
does it anyway (boldness). Unseen: `sim.lack` says that something is missing once somebody does `organize`; everybody remembers that, nobody knows who.

A witness, once, at their next free moment: keep quiet, confront, tell a friend, or report, by strictness, liking, trust in the leader and what it cost; with `mayTalk()` their model chooses among the four (`WITNESS_SYSTEM`, one word and a reason).
Reporting is a talk with the leader. The one reported learns by whom (memory `reported`, bond -0.3); strictness over 0.6 thinks +0.08 better of the reporter, friends of the reported -0.1. While nobody leads it is told at the fire: all remember it, nothing follows.
What the leader saw is proven at once. Hearsay (a memory with `from`) never proves anything.

`punish`: with `refused < 2` it looks at `offences.open(h)`. Theft: the first at most `warning`, the second up to severity 3, the third `disarm`, from the fourth `banish`. Harder than that: the reason names what is allowed.
`ran`: only with the rule `desertion`, else `there is no rule about running away: propose one`. With a rule `theft` or `desertion` the punishment of the rule follows by itself as soon as it is proven, instead of the leader's; `punishCap` still caps it
(the harder of the two that the cap allows). Five people, food and the rest stay. A punishment for an offence does not touch `refused`, and settles it.

`readRule`: both before the line `banned`, and only without `no / nobody / never`. `council()` offers `Whoever steals from the stores gets half rations.` and `Whoever runs and leaves somebody behind keeps the night watch.` when `trouble` was of that kind.
`_leadByInstinct` punishes open thefts by strictness within the same limits. `politicsText` lists what is proven and what is allowed.

- [ ] **Step 1: Failing tests**

```js
test('a theft nobody saw stays unknown to the leader', () => { /* politicsText names nobody, punish() gives a reason */ });
test('a reported theft can be punished, step by step', () => { /* 1st: watch refused, warning fine; 2nd: rations; 3rd: disarm; 4th: banish with 5 people, not with 4 */ });
test('running away is punished only with a rule, and then by the rule', () => { /* ... */ });
test('hearsay proves nothing', () => { /* ... */ });
test('the reported resents who reported', () => { /* ... */ });
test('nobody steals medicine, ammunition, or the last food', () => { /* 200 tries of wishes() with foodDays 0.9: none; what is food or cigarettes only */ });
test('rules about both are read, and a rule that forbids a punishment still is a cap', () => {
  assert.deepEqual(readRule('Whoever steals from the stores gets half rations.'), { kind: 'theft', x: 'rations' });
  assert.deepEqual(readRule('Whoever runs away and leaves somebody behind keeps the night watch.'), { kind: 'desertion', x: 'watch' });
  assert.equal(readRule('Nobody is ever banished.').kind, 'punishCap');
  assert.equal(readRule('Who refuses twice keeps the night watch.').kind, 'punishLadder');
});
test('a thief, a witness or a leader who died meanwhile: nothing throws, nothing is punished', () => { /* ... */ });
```

- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. **Step 4:** Run all `test/longsim*.test.js`, expect PASS. Commit `Long time simulation: theft, who tells the leader, and rules about it (#2)`.

---

### Task 9: The Relations tab

**Files:** Create `client/longsim/relations.js`; modify `client/longsim.html`, `client/longsim/main.js`, `manager.js` (`slow`), `Sim.js` (`dead` keeps `bonds` for three days); test `test/longsimPeople.test.js`

**Interfaces:** `slow().relations = { people: [{ name, dead: day | null, boss, past, strength, burden, mood, weighs, convictions: [text], memories: [text], bonds: { name: number }, trust, close: [{ name, why }] }] }`, `why` being the heaviest memory about that person.
`relationsView(data, { picked, onPick }): Node[]`.

Everybody a circle on a ring, the picked one in the middle. Lines from 0.15 on: liking, resentment, trust in the leader, one colour each with a legend, thicker when stronger, with a small arrow where only one side feels it. The dead for three days, pale. Below it, for whoever is picked: past,
mood, convictions, memories, who they are close to and why; nobody picked: a line saying what to do. SVG by `createElementNS`, text by `textContent`. In the panel's width of today, up to 14 people; labels must not overlap. Rebuilt only when the data changed (`refreshTab`).

- [ ] **Step 1: Failing test:** `pageManager()`, one conviction, one bond, one dead: `slow().relations` has all of it and is JSON; without a run there is no `relations` and nothing throws.
- [ ] **Step 2:** Implement, run, expect PASS.
- [ ] **Step 3:** Look at it in a real browser (recipe in the notes on client verification): 4 people and 14, one dead, one picked; pictures onto the issue. `npx vite build` passes. Commit `Long time simulation: who likes whom, on a tab of its own (#2)`.

---

### Task 10: Whole runs without a model

**Files:** Modify whatever has to be tuned; `docs/superpowers/plans/2026-12-24-longsim-people-baseline.md`

- [ ] **Step 1:** The runs of Task 0 with the new code, same seeds, same way. `--json` also has `tallies.panic`, `panicDeaths`, `personal`, `talks`, `thefts` and `lowest` (the longest time in days somebody spent under mood 20).
- [ ] **Step 2:** All of these hold, else tune (numbers marked so) and run again. Before believing a change, look at seeds 41 to 60 as well, in both versions.

| | must be |
|---|---|
| median of days survived | at least 85 % of before |
| median of people alive on day 10 | at least 85 % of before |
| runs with panic | at least half |
| deaths with panic as the cause | at most a third |
| `lowest` | at most 2 days, in every run |
| rounds at the tenth attack | at least 85 % of before |

- [ ] **Step 3:** The tick (`tick.mjs` in `2026-12-22-longsim-village-baseline.md`), before and after one behind the other on an idle machine: mean at most 10 % more.
- [ ] **Step 4:** Write it all down, also the attempts that were rejected. Commit `Long time simulation: how settlements of people do (#2)`.

---

### Task 11: With the real models, notes, deploy

**Files:** Modify `CLAUDE.md` (section "Long time simulation")

- [ ] **Step 1:** Throwaway container on prod (recipe in the notes), copy of the data, never the live run: the first day without models, then `Minds` attached; two days of log. Force what does not come by itself (a death, somebody who runs, a theft).
- [ ] **Step 2:** Read it all. A death is spoken about the same evening; at least a quarter of the spoken lines name another person; talks answer each other; no two people sound alike; nobody says a number about a feeling; calls stay under 260 an hour, talks under 40. Otherwise change the prompts and repeat. Quote three talks on the issue.
- [ ] **Step 3:** Restore a copy of the live `run.json` with the new code and run it headless for a day: nothing throws, everybody has a past and a mood.
- [ ] **Step 4:** `CLAUDE.md`: what a mind is told goes through `Minds.person`; a new event with feelings goes into `MOOD` and `KIND_WEIGHT`; panic has a `mind` of its own; stances count only for whoever said them; personal things are drawn by chance and not by score, and why; what cost runs while tuning.
- [ ] **Step 5:** `npm test`, `npx vite build`, push, `scripts/deploy.sh`. The live run resumes and the page shows moods. Report on the issue.
