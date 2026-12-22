# Long time simulation: leaders, trust, relations, groups, rules and a defence plan of their own — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The survivors of /longsim draw their own defence plan, elect and recall their leader, follow orders as far as they trust, form groups and relations, punish within limits, and give themselves up to five rules everybody agrees on — all visible on the page.

**Architecture:** Two pure-ish modules carry the concepts: `server/longsim/defence.js` (a plan: check, turn into pieces, describe) and `server/longsim/politics.js` (characters, relations, trust, elections, refusals/sulking, punishment, groups), plus a new `server/longsim/rules.js` (proposals, consensus rounds, the catalogue the code enforces). `Sim.js`, `plans.js`, `jobs.js`, `autopilot.js` and `streets.js` ask the plan instead of assuming a square. Models are asked through `minds.js` (prompts in `prompts.js`); every decision has an instinct fallback by character, so everything runs without a model.

**Tech Stack:** Node 20 ES modules, `node --test`, three.js client (vite). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-longsim-leadership-design.md`

## Global Constraints

- No LLM call is ever awaited inside a tick; answers land in state whenever they arrive (CLAUDE.md, minds.js).
- Everything works with no model at all ("instinct"), and every model answer that does not parse falls back to instinct.
- Survival is outside politics: bleeding, eating, drinking, treating, sleeping, gear and anything during a noticed attack are never refused, sulked away or forbidden by a rule.
- Work, commit and push directly on `main`; commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; commit only these files, never other sessions' work; no `git stash`.
- Redeploy after the work (rsync + `docker compose up -d --build` on 192.168.2.22); the saved prod run ends at first start (agreed).
- `npm test` passes; existing modes (main, horde, story) unaffected.
- Many existing parts of this plan were written before it (uncommitted in the working tree). A task whose code exists is done by writing its tests first, then fixing the code until they pass; nothing is kept just because it exists.

## Review Focus

1. **A camp of two or three.** Elections with self-votes and ties, plan votes, groups and rule consensus in a tiny camp must still give sensible results (no group of one, no rule passed by a single voice when others are silent, the last person crowned without a vote). Test in Task 5 and Task 8.
2. **A plan changing under their feet.** A new plan moves a gate while the wall is half built or an attack is due: nobody is locked in or out, the old gate is walked through until the new one stands. Test in Task 2.
3. **Silent or garbled model answers in politics.** Partial ballots, a rule round where some do not answer, a defence plan that never parses: instinct fills in and nothing stalls (no discussion left open for ever). Test in Task 10.
4. **Save and restore in the middle of politics.** A run saved during a rule discussion, while somebody sulks, is punished or banished, or a group stands, continues correctly after a restart. Test in Task 12.
5. **High speed and the call cap.** At 16x and near the hourly cap, politics fall back to instinct, and late answers for people who died or were banished meanwhile are ignored. Test in Task 10.

---

### Task 1: The defence plan module

**Files:**
- Modify (exists): `server/longsim/defence.js`
- Create: `test/longsimDefence.test.js`

**Interfaces:**
- Produces: `checkPlan(raw) -> { plan?, errors?: string[], notes: string[], cost?: { wood, nails } }`; `perimeterOf(plan) -> { poly, edges, slots, front, outer, outerPoly, gates, inside(x,z), lane(x,z,pad), Y: { garden, beside, small, torch, tower, barrels }, half }`; `squarePlan(r = 15, gates)`; `describePlan(plan) -> string`; `insidePoly(poly,x,z)`; `polyDist(poly,x,z)`; constants `AREA = 22`, `FREE = 27`, `CORE`, `STEPS`, `MAX_WALL = 140`.
- Slot shape: `{ id: 'ring:<side>:<x>_<z>', side, edge, k, L, i, kind: 'palisade'|'loophole'|'gate', corner, x, z, rot }`; front `{ id: 'front:<side>:<row>:<x>_<z>', side, row, i, x, z, rot }`; outer `{ id: 'outer:<side>:<x>_<z>', side, i, kind: 'barricade', corner, x, z, rot }`; gate `{ x, z, side, n, al, slot }`.

- [ ] **Step 1: Write the failing tests**

```js
test('defence: the old square is what it was', () => {
  const p = perimeterOf(squarePlan());
  assert.equal(p.slots.length, 120);
  assert.deepEqual(p.gates.map((g) => g.slot.id).sort(), ['ring:north:0_m15', 'ring:south:0_15']);
  assert.ok(p.front.length > 200 && p.outer.length > 140);
});
test('defence: an L-shaped wall, gates snapped onto it, spots in front of a gate dropped', () => {
  const r = checkPlan({ wall: { corners: [[-16, -18], [6, -18], [6, -15], [18, -15], [18, 16], [-16, 16]], gates: [[0, -18.6], [18, 3]] }, traps: { sides: ['north'], rows: 1 }, outer: { distance: 4, sides: 'all' }, gardens: [[13, 0], [13, 5]] });
  assert.ok(r.plan && !r.errors);
  const p = perimeterOf(r.plan);
  assert.equal(p.gates.length, 2);
  assert.ok(p.Y.garden.length === 1, 'the bed in the gate lane is dropped');
  assert.ok(p.outer.every((s) => !p.gates.some((g) => Math.abs((s.x - g.x) * g.al.x + (s.z - g.z) * g.al.z) <= 1.5 && (s.x - g.x) * g.n.x + (s.z - g.z) * g.n.z > 0)), 'a way out of every gate');
});
test('defence: what cannot be built is refused with a reason', () => {
  for (const [raw, says] of [
    [{ wall: { corners: [[0, 0], [5, 5], [0, 5]] } }, /corners/],
    [{ wall: { corners: [[-8, -8], [8, -8], [8, 8], [-8, 8]], gates: [[0, -8]] } }, /house/],
    [{ wall: { corners: [[-16, -16], [16, -16], [16, 16], [-16, 16]] } }, /gate/],
    [{ wall: { corners: [[-22, -22], [22, -22], [22, 22], [-22, 22]], gates: [[0, -22]] } }, /longer than 140/],
  ]) assert.match(checkPlan(raw).errors.join(' '), says);
  assert.ok(checkPlan({ wall: { corners: [[-15, -15], [15, -15], [15, 15], [-15, 15]], gates: [[0, -15]] } }).cost.wood >= 360);
});
```

- [ ] **Step 2: Run them — the last test fails (no length cap, no `cost` yet)**
Run: `node --test test/longsimDefence.test.js` — Expected: FAIL on "longer than 140" / `cost`.
- [ ] **Step 3: Add the cap and the cost to `checkPlan`**: total wall length > `MAX_WALL` is an error ("the wall is N m long, longer than 140"); `cost` = pieces x the palisade/loophole/gate recipes of `BUILD` (shared/longsimDefs.js) plus traps and barricades.
- [ ] **Step 4: Run** `node --test test/longsimDefence.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add server/longsim/defence.js test/longsimDefence.test.js && git commit -m "Long time simulation: defence plans, checked and turned into pieces"`

### Task 2: Everything asks the plan (walls, gates, zones, streets)

**Files:**
- Modify (exists): `server/longsim/plans.js`, `server/longsim/Sim.js`, `server/longsim/jobs.js`, `server/longsim/autopilot.js`, `server/longsim/streets.js`, `shared/town.js` (`yardOf -> { edge: 28 }`), `client/render/settlement.js` (corner flag)
- Create: `test/longsimHelpers.js`
- Modify: `test/longsim.test.js` (the tests that assumed the square)

**Interfaces:**
- Consumes: Task 1.
- Produces: `Plans#setPlan(plan)`, `Plans#at(slot)` (only the kind the plan wants), `Plans#openGates()`, `Plans#inside/beyond/depth/zone/sideAnchor/slotById`, `Plans#gates`, `Plans#R`; `Sim#setPlan(plan, by, how)` (keeps shared pieces, marks the rest `obsolete`, `streets.setGates`); `gateAt(g, d)`; `Streets#setGates(gates)`; building over a ring piece of the wrong kind replaces it (half its material back).

- [ ] **Step 1: Write the failing tests**

```js
test('a moved gate is built, and walked through meanwhile by the one that stands', () => {
  const sim = new LongSim({ seed: 7 }); sim.next.t = Infinity; clearTown(sim);
  sim.setPlan(squarePlan(15, [[0, -15]])); closeRing(sim);            // the old gate stands north
  sim.setPlan(squarePlan(15, [[15, 0]]), 'test', 'voted');           // the plan wants it east
  assert.ok(!sim.plans.at(sim.plans.gates[0].slot), 'the palisade east does not count as the gate');
  const h = sim.crew()[0]; Object.assign(h, { x: 0, z: 0 });
  assert.equal(Math.round(sim.gateOnTheWay(h, 0, -40).z), -17, 'out by the north gate that stands');
  sim.give(h, makeJob(sim, h, { do: 'build', what: 'gate' }).job); run(sim, 60 / 900);
  assert.equal(sim.world.structures.get(sim.plans.gates[0].slot.id).type, 'gate');
});
test('no two runs plan the same: founding plans differ by seed', () => {
  const walls = [1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(new LongSim({ seed }).plans.plan.wall));
  assert.ok(new Set(walls).size >= 4);
});
```
Also a salvage test: with the stores empty of wood and a new plan whose wall needs it, an old piece the new plan does not use is torn down for it before the new wall is closed (autopilot `demolish` with why "wood for the new wall"), starting furthest from the last attack's side.
Also rewrite the seven failing tests to set `squarePlan()` (or read the plan's own gates) instead of assuming the square and a leader from day one; `clearTown`/`closeRing` are small helpers in the test file (delete the town's dead; `sim.add` every planned slot).

- [ ] **Step 2: Run** `node --test test/longsim.test.js` — Expected: the new tests FAIL where the existing code differs, the rewritten ones pass or point at real bugs.
- [ ] **Step 3: Make the code pass** (most of it exists: `Plans#at` kind check, `openGates`, replacement in `DO.place`, `Sim#setPlan`).
- [ ] **Step 4: Run** `node --test test/longsim.test.js test/longsimDefence.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** (`plans.js`, `Sim.js`, `jobs.js`, `autopilot.js`, `streets.js`, `town.js`, `settlement.js`, `World.js` corner flag, tests).

### Task 3: The build order, without holding back what keeps them alive

**Files:**
- Modify (exists): `server/longsim/autopilot.js` (`planStep`, `STEP_OF`, order bonus/penalty, the current step always proposed)
- Test: `test/longsim.test.js`

**Interfaces:**
- Produces: `planStep(sim) -> { step: { step, side } | null, done: Set<string>, order: string[] }`.

- [ ] **Step 1: Write the failing tests**

```js
test('the plan\'s order decides what is built first, but never at the cost of water', () => {
  const sim = new LongSim({ seed: 7 }); sim.next.t = Infinity;
  sim.setPlan(checkPlan({ ...squareRaw(), order: ['gardens', 'wall'] }).plan, 'test', 'voted');
  const h = sim.crew()[0], top = (l) => l.find((o) => o.spec.do === 'build');
  assert.equal(top(propose(sim, h)).spec.what, 'garden');
  sim.setPlan(checkPlan({ ...squareRaw(), order: ['wall', 'traps', 'outer', 'barrels'] }).plan, 'test', 'voted');
  for (const b of sim.barrels()) sim.world.structures.delete(b.id);  // dry
  const barrel = propose(sim, h).find((o) => o.spec.what === 'rainbarrel'), wall = propose(sim, h).find((o) => o.spec.what === 'palisade');
  assert.ok(barrel && barrel.score >= wall.score - 20, 'a dry camp still builds barrels');
});
```
- [ ] **Step 2: Run** — Expected: PASS or FAIL depending on the existing code; fix until PASS.
- [ ] **Step 3: Commit**.

### Test helpers (used from Task 2 on)

`test/longsimHelpers.js`, imported by the longsim test files:
- `squareRaw(r = 15, gates)`: the raw object `squarePlan` checks (so a test can add `order`, `traps`...).
- `clearTown(sim)`: deletes every zombie of the town (`world.zombies.clear()`) and sets `sim.next.t = Infinity`.
- `closeRing(sim)`: `sim.add(slot.kind, ...)` for every slot of the plan (gates `slim`).
- `leaderCamp(seed, people = 4)`: a sim with `clearTown`, `people` survivors (extra ones through `newPerson` from `PEOPLE`), `crew()[0]` crowned through `politics.crown`, and the honeymoon over (`politics.leaderSince = sim.t - POLITICS.HONEYMOON - 1`).
- `answerAll(sim, answers)`: answers the open rule round for everybody (`answers[name]` or agree) and ticks the rules once.
- `stockFood(sim, days)`: sets the food in the stores to last `days` for the crew.
- `SELF_CARE` is exported from autopilot.js: `['bandage', 'eat', 'drink', 'treat', 'sleep', 'refresh', 'gear', 'store', 'sulk']`.

### Task 4: Characters, memory and relations

**Files:**
- Modify (exists): `server/longsim/politics.js` (`personaOf`, `personaWords`, `join`, `remember`, `bond`)
- Modify: `server/longsim/Sim.js`, `server/longsim/jobs.js` (the events below), `server/longsim/autopilot.js` (job choice leans towards friends' jobs, medics bandage friends first)
- Create: `test/longsimPolitics.test.js`

**Interfaces:**
- Produces: `Politics#relate(a, b, event)` with `RELATE = { work: 0.02, helped: 0.25, fire: 0.03, sameVote: 0.03, otherVote: -0.03, solidarity: 0.08, punished: -0.3, harmed: -0.12 }` applied to `a.bonds[b.name]` (and for symmetric events both ways); `likes(a, b) -> -1..1`.
- Consumed by: Tasks 5-9 (votes, trust reactions, group membership, rule answers).

- [ ] **Step 1: Write the failing tests**

```js
test('relations grow with what they live through together', () => {
  const sim = new LongSim({ seed: 7 }), [a, b] = sim.crew(), P = sim.politics;
  P.relate(a, b, 'helped'); P.relate(a, b, 'work');
  assert.ok(P.likes(a, b) > 0.25 && P.likes(b, a) >= 0);
  P.relate(b, a, 'punished');
  assert.ok(P.likes(b, a) < 0);
});
test('a medic bandages the one they like first', () => { /* two bleeding, one liked: the bandage job's `who` is the liked one */ });
test('every person has a character in words and remembers at most 8 things', () => { /* personaWords non-empty; 10 remember() calls keep 8 */ });
```
Events wired in: two people finishing jobs on the same thing within a minute (`work`), `DO.bandage`/`treat` of another (`helped`), both awake at the dusk council (`fire`), votes (Tasks 5, 6, 9), joint refusals (Task 6), punishments (Task 7), a bite on somebody whose job partner walked off (`harmed`).
- [ ] **Step 2-4: Run, implement, run** `node --test test/longsimPolitics.test.js` — PASS.
- [ ] **Step 5: Commit**.

### Task 5: No leader at first, then an election (and its brakes)

**Files:**
- Modify (exists): `server/longsim/politics.js` (`found`, `council`, `elect`, `instinctVote`, `crown`)
- Test: `test/longsimPolitics.test.js`

**Interfaces:**
- Produces: ballots `{ voter, vote, why }`; `Politics#nextElection` (sim time or null), `leaderSince`, `history: [{ day, who }]`; constants `POLITICS = { ELECT_DAY: 2, CALM: SIM.DAY, OBEY: 40, RECALL: 30, REPLAN: 1.5 * SIM.DAY, HONEYMOON: 0.5 * SIM.DAY, TRUST_FLOOR: 45 }`.

- [ ] **Step 1: Write the failing tests**

```js
test('nobody leads until dusk of day 2; the founding plan is one of theirs', () => {
  const sim = new LongSim({ seed: 7 });
  assert.equal(sim.boss(), null);
  assert.match(sim.defence.how, /agreed/);
  run(sim, 1.7, () => {}); assert.equal(sim.boss(), null);
  run(sim, 0.6); assert.ok(sim.boss(), 'elected at dusk of day 2');
});
test('a fresh leader starts above the line: trust >= 45, no refusals for half a day', () => { /* crown(); every other trust >= 45; obeys() null for any order within HONEYMOON */ });
test('a camp of two: the vote of one decides, a camp of one crowns its last', () => { /* two survivors: crown happens, no tie deadlock; one: crowned without vote */ });
test('the leader dies: nobody takes over, they elect again 0.3 days later', () => { /* kill boss; boss() null; nextElection ~ t + 0.3 day */ });
test('an election does not bring a new plan by itself: only a plan 1.5 days old or one with little wall', () => { /* crown a new leader on day 2 with a plan from day 0 and 50% wall: wantPlan false; with 20% wall: true */ });
```
- [ ] **Step 2-4: Run, implement (add HONEYMOON and TRUST_FLOOR), run** — PASS.
- [ ] **Step 5: Commit**.

### Task 6: Trust, refusing, sulking, recall

**Files:**
- Modify (exists): `server/longsim/politics.js` (`obeys`, `tick`, `afterAttack`, `morning`, recall in `council`)
- Modify: `server/longsim/Sim.js` (`assign`, `_nextJob`: a sulking person gets only self-care jobs; sulk ends at the alarm), `server/longsim/autopilot.js`, `server/longsim/manager.js` (card shows sulking)
- Test: `test/longsimPolitics.test.js`

**Interfaces:**
- Produces: `h.sulk = { until, cause }`; `h.roll = { t, refused }` (one roll per person per 2 game hours); `Politics#obeys(h, spec) -> null | reason`; `afterAttack(deaths, broke, wave)`; trust loss per death divided by `1 + wave / 10`; no recall while `sim.fight` or on the night after deaths.

- [ ] **Step 1: Write the failing tests**

```js
test('below 40 trust orders may be refused, and who refuses sulks for an hour', () => {
  const sim = leaderCamp(7), h = sim.politics.others()[0]; h.trust = 5; h.persona.loyalty = 0;
  let no = null; for (let i = 0; i < 40 && !no; i++) { h.roll = null; no = sim.politics.obeys(h, { do: 'build', what: 'palisade' }); }
  assert.ok(no && h.sulk && h.sulk.until > sim.t + SIM.DAY / 24 * 0.9);
  assert.ok(propose(sim, h).every((o) => SELF_CARE.includes(o.spec.do)), 'sulking: only themselves');
  assert.equal(sim.politics.obeys(h, { do: 'eat' }), null, 'never refused: eating');
});
test('one roll per person per two game hours', () => { /* two orders 10 game minutes apart give the same answer */ });
test('sulking ends when an attack is noticed', () => { /* sim._alarm(...) clears h.sulk */ });
test('a late, hard attack costs less trust per death than an early one', () => { /* afterAttack(1, 0, 1) vs afterAttack(1, 0, 30) */ });
test('no recall during an attack or the night after deaths', () => { /* all trust 10, sim.fight set: council() does not elect */ });
```
- [ ] **Step 2-4: Run, implement, run** — PASS.
- [ ] **Step 5: Commit**.

### Task 7: Punishment and its brakes, banishment and return

**Files:**
- Modify (exists): `server/longsim/politics.js` (`punish`, `_banish`), `server/longsim/Sim.js` (`banish`, `disarm`, a new `rearm` at the alarm, `_leadByInstinct`, `_newcomer` lets the banished return after 3 days with memory and trust 20 in who banished them), `server/longsim/jobs.js` (rations), `server/longsim/autopilot.js` (watch)
- Test: `test/longsimPolitics.test.js`

**Interfaces:**
- Produces: `PUNISH = { warning, watch, rations, disarm, banish }` with `severity`; `Politics#punish(by, h, how, why) -> null | reason`; `h.punished = { how, until, by }`; `sim.banished: [{ name, day, by, memory, bonds }]`.

- [ ] **Step 1: Write the failing tests**

```js
test('punishment only after two refusals, and never below the brakes', () => {
  const sim = leaderCamp(7), b = sim.boss(), h = sim.politics.others()[0];
  assert.match(sim.politics.punish(b, h, 'warning'), /not refused often enough/);
  h.refused = 2; assert.match(sim.politics.punish(b, h, 'banish'), /fewer than 5/);
  h.refused = 2; stockFood(sim, 0.5); assert.match(sim.politics.punish(b, h, 'rations'), /food/);
  h.refused = 2; assert.equal(sim.politics.punish(b, h, 'disarm'), null);
  assert.ok(!sim.gunOf(h)); sim._alarm(sim.crew()[1], 'saw'); assert.ok(sim.gunOf(h), 'the gun comes back when they come');
});
test('too hard a punishment costs the others\' trust, a fair one gains a little', () => { /* severity 4 for 2 refusals: lenient others lose; warning: they gain */ });
test('a banished one keeps neither the last gun nor the last medkit, and may come back with a grudge', () => { /* 6 people, banish holder of the only gun: gun stays; 3 days later a newcomer with that name has trust 20 in the leader */ });
```
- [ ] **Step 2-4: Run, implement, run** — PASS.
- [ ] **Step 5: Commit**.

### Task 8: Standing together (groups)

**Files:**
- Modify: `server/longsim/politics.js` (groups), `server/longsim/minds.js` (the speaker's call), `server/longsim/prompts.js` (`GROUP_SYSTEM`, `parseGroup` -> `{ act: 'demand'|'counter'|'noconfidence', text }`), `server/longsim/Sim.js` (save), `server/longsim/manager.js` (groups to the page)
- Test: `test/longsimPolitics.test.js`

**Interfaces:**
- Produces: `sim.groups: [{ id, cause, members: [names], speaker, since, demand? }]`; `Politics#grieve(h, cause)` (called on refusal and on a "no" to a passed plan); `Politics#groupOf(h)`; `Politics#groupsAct()` at dusk; `Politics#concede(group)` (leader gives in: members +10 trust, group dissolves); dissolve when all members' trust > 50, after 3 days, or after concede; at most 2 groups, nobody in two; a no-confidence election only with members >= half the camp and not within `CALM` of the last election; a counter-plan follows `REPLAN`.

- [ ] **Step 1: Write the failing tests**

```js
test('two who refuse the same decision stand together; one alone is no group', () => {
  const sim = leaderCamp(9, 6), [a, b, c] = sim.politics.others();
  sim.politics.grieve(a, 'build palisade north'); assert.equal(sim.groups.length, 0);
  sim.politics.grieve(b, 'build palisade north'); assert.deepEqual(sim.groups[0].members.sort(), [a.name, b.name].sort());
  assert.equal(sim.groups[0].speaker, [a, b].sort((x, y) => y.persona.ambition - x.persona.ambition)[0].name);
  sim.politics.grieve(c, 'something else'); sim.politics.grieve(c, 'a third thing'); assert.ok(sim.groups.length <= 2);
});
test('a group of half the camp can force an election, but not the day after one', () => { /* groupsAct with act noconfidence */ });
test('punishing a member costs every member twice the trust', () => { /* compare trust loss of member vs non-member */ });
test('the leader gives in: the group dissolves and its members trust more', () => { /* concede */ });
```
- [ ] **Step 2-4: Run, implement, run** — PASS.
- [ ] **Step 5: Commit**.

### Task 9: Their own rules

**Files:**
- Create: `server/longsim/rules.js`
- Modify: `server/longsim/minds.js` (round answers, rewrite, judge), `server/longsim/prompts.js` (`RULE_SYSTEM` + `parseRuleAnswer` -> `{ agree, text }`, `RULE_REWRITE_SYSTEM` + `parseRuleText`, `RULE_JUDGE_SYSTEM` + `parseRuleKind` -> `{ kind, n?, x? } | null`; `FIRE_SYSTEM` and the leader JSON get a `rule` field), `server/longsim/Sim.js` / `autopilot.js` / `jobs.js` / `politics.js` (enforcement), `server/longsim/manager.js` (rules to the page)
- Test: `test/longsimRules.test.js`

**Interfaces:**
- Produces: `class Rules { list: [{ id, text, kind, n, x, by, day }]; talk: { by, text, replace?, drop?, round, answers: [{ who, agree, text }], history } | null; done: [...]; propose(by, { text, replace, drop }) -> null | reason; tick() (starts the next round when answers are in); instinctAnswer(h, text); has(kind) -> rule | null }`; `RULE_KINDS = { curfew, buddies, watch, punishCap, punishLadder, term, planVote, sharedRations }`; `MAX_RULES = 5`; `ROUNDS = 4`; `AGAIN = 2 * SIM.DAY`.
- Enforcement hooks: `curfew` -> `Sim#_mayLeave` false at night; `buddies` -> loot jobs send a second person; `watch` -> autopilot keeps N guards at night; `punishCap` -> `punish` refuses above x; `punishLadder` -> refusing n times punishes with x automatically; `term` -> an election every n days; `planVote` -> `propose` needs n%; `sharedRations` -> half food for all when the food lasts less than n days. Rules that would stop eating, drinking, bandaging or defending map to `null` (words only).

- [ ] **Step 1: Write the failing tests**

```js
test('a rule is a rule only when everybody agrees; an objection rewrites it', () => {
  const sim = leaderCamp(7), R = sim.rules, [a, b] = sim.crew();
  R.propose(a, { text: 'Who refuses twice keeps the night watch.' });
  answerAll(sim, { [b.name]: { agree: false, text: 'three times, not twice' } });
  assert.equal(R.list.length, 0); assert.equal(R.talk.round, 2); assert.match(R.talk.text, /three/i);
  answerAll(sim, {}); // all agree
  assert.equal(R.list.length, 1); assert.deepEqual([R.list[0].kind, R.list[0].n, R.list[0].x], ['punishLadder', 3, 'watch']);
});
test('four rounds without agreement: dropped, and not again for two days', () => { /* */ });
test('at most five; a sixth must replace one; rules can be changed and dropped', () => { /* */ });
test('the code holds them to the rules it can read', () => { /* curfew: loot at night refused; punishCap: banish refused; planVote 100: one no sinks a plan */ });
test('no rule switches off eating or defending', () => { /* "nobody eats before the wall stands" -> kind null, eating still proposed */ });
test('a silent voter counts by instinct, the discussion never stays open', () => { /* minds answer null for one person: round still completes */ });
```
- [ ] **Step 2-4: Run, implement, run** `node --test test/longsimRules.test.js` — PASS.
- [ ] **Step 5: Commit**.

### Task 10: The model calls and their priority

**Files:**
- Modify (exists): `server/longsim/minds.js` (`elect`, `planVote`, `grumble`, `designDefence`, `defencePrompt`, `politicsText`, `whoIs`, `memories`; new `spare()`), `server/longsim/prompts.js` (`ELECT_SYSTEM`, `DEFENCE_SYSTEM`, `PLANVOTE_SYSTEM`, `REFUSE_SYSTEM`, leader `punish`/`replan`/`rule`)
- Test: `test/longsimPolitics.test.js` (fake `ask` like the existing minds test)

**Interfaces:**
- Produces: `Minds#spare() -> boolean` (false when more than 70% of `MIND.PER_HOUR` was used this hour); politics, groups and rules ask the model only when `spare()`; every answer handler checks that its people are still in `sim.crew()`.

- [ ] **Step 1: Write the failing tests**

```js
test('an election with garbled and missing answers still crowns somebody', async () => { /* fake ask: one valid NAME|why, one garbage, one error */ });
test('a defence plan that never parses: the leader's instinct plan is voted on instead', async () => { /* fake ask returns prose twice */ });
test('near the hourly cap politics go by instinct, everyday choices keep asking', async () => { /* calls at 75% of PER_HOUR: elect asks nobody, _choose still asks */ });
test('an answer for somebody banished meanwhile is ignored', async () => { /* delayed fake ask; banish before it resolves; no throw, no ballot */ });
test('the leader is told how each stands to them, and may punish and replan', async () => { /* leader JSON with punish + replan reaches punish() and designDefence() */ });
```
- [ ] **Step 2-4: Run, implement, run** — PASS.
- [ ] **Step 5: Commit**.

### Task 11: The page

**Files:**
- Modify: `client/longsim/main.js` (cards: trust bar, sulking, punishment, character/memory tooltip, group tag; status: leader / election; Plan tab: defence plan, order, leaders, groups; new **Rules** tab; plan outline on the ground; log filter "politics"), `client/longsim.html` (Rules tab button, styles), `server/longsim/manager.js` (`live()`/`slow()` fields: `rules`, `groups`, `defence`, `politics`)
- Verify: `npx vite build`, headless screenshots (memory: zombiesim-client-verification)

- [ ] **Step 1:** Add the fields to `manager.live()/slow()` and a test in `test/longsim.test.js` that `slow()` carries `rules`, `groups`, `defence` and `live().people[i].trust`.
- [ ] **Step 2:** Build the tab and cards. Run `npx vite build` — Expected: built.
- [ ] **Step 3:** Headless check on a scratch copy (`PORT=8093`, own `LONGSIM_DIR`): screenshots of the cards, Plan tab, Rules tab (after forcing a rule with `sim.rules` in a headless run is not possible in the browser; use a run long enough for the instinct to make one, or a saved `run.json` fixture with rules) and the outline.
- [ ] **Step 4: Commit**.

### Task 12: Saving, restoring, and the end of old runs

**Files:**
- Modify (exists): `server/longsim/Sim.js` (snapshot/restore of `defence`, `obsolete`, `politics`, `rules`, `groups`, `banished`, person fields `persona, memory, bonds, trust, refused, punished, sulk, roll, done`; `TOWN_V`), `server/longsim/manager.js` (an old run is recorded as ended)
- Test: `test/longsim.test.js`

- [ ] **Step 1: Write the failing tests**

```js
test('saved in the middle of politics, it goes on where it was', () => {
  const sim = leaderCamp(7); /* a rule discussion in round 2, someone sulking, one punished, one banished, a group */
  const again = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  /* same leader, same trust, same talk.round, same sulk.until, same group members, same plan corners */
});
test('a run from before the new town ends at boot with a note', async () => { /* manager with store.readRun() -> { v: 1, town: 2, ... } : past gets an entry, readRun null afterwards */ });
```
- [ ] **Step 2-4: Run, implement, run** — PASS.
- [ ] **Step 5: Commit**.

### Task 13: Tuning, documentation, deploy

**Files:**
- Modify: `CLAUDE.md` (the long time simulation section: plan, politics, groups, rules), the spec if numbers changed
- Verify: headless runs, `npm test`, prod

- [ ] **Step 1:** `npm test` — Expected: all pass.
- [ ] **Step 2:** Four 6-day villages: `node scripts/longsim.mjs 6 --seed 80N --why` for N = 1..4, plus a 12-day run of one seed. Expected: all alive after 6 days with at most one death in total, failed jobs within 50% of the 20-42 before this change, at least one election, at least one rule in the 12-day run, plans that differ between seeds. Tune numbers in `POLITICS`, `RELATE` and the rule instinct until met; write the final numbers into the spec.
- [ ] **Step 3:** With the real models on prod, in a throwaway container with the data volume read-only and `LONGSIM_DIR=/tmp/x` (memory: zombiesim-longsim): run 2 days headless and read the politics log — elections, a defence plan from the leader model that passes the checker, at least one rule discussion. Fix prompts where answers do not parse.
- [ ] **Step 4:** CLAUDE.md; commit; `git push origin main`; deploy; check the pages answer 200 and the old run was ended with its note.
