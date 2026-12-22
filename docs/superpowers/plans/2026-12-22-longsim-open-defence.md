# /longsim: walls are a choice — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Leaders (and, before there is one, each person's model) draw a yard outline with a wall on any sides or none, traps and barricades per side or none, may drop what stands, and protections follow the wall that really stands.

**Architecture:** The plan schema gets `wall.sides`; `defence.js` lays slots only on walled runs and reads footprints instead of a fixed core. `Plans` gains a view of the standing wall (`standing`, `enclosed`, `wallCut`) that `Sim.js` uses for `wallBetween`, gate guidance, the night stance and the zombies' aim points. The founding asks the models (`Minds.found`), every new leader draws, prompts and page say per side what is walled.

**Tech Stack:** Node ESM, `node:test`, three.js client (vite), Ollama models through `server/longsim/minds.js`.

**Spec:** `docs/superpowers/specs/2026-12-22-longsim-open-defence-design.md`

## Global Constraints

- Every plan stays `checkPlan`-checked; generated text never becomes code.
- `wall.sides` missing = `['all']` (old saves, old prompt answers).
- A closed wall (every run walled) needs ≥ 1 gate; a partial wall needs none; gates on unwalled runs are dropped with a note.
- `MAX_WALL` = 140 m counts walled runs only; `AREA` = 22 m; the outer ring is never sealed (a way open in front of every gate and in the middle of every gateless side).
- `share()` / `side(s).share` / `outerShare()` with nothing planned = 1, never NaN; texts say "no wall", never "100% of the wall".
- No model call awaited in a tick; politics calls only while `Minds.spare()`; the founding falls back to instinct after 120 s of game time.
- The instinct plan (`planOf`) stays a full wall (`sides: ['all']`): headless default behaviour unchanged in kind.
- Work on main, commit per task, message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; commit only own files; never `git stash`.
- Real models only in a throwaway container on prod with the data volume read-only (`-v zombiesim_zombiesim-data:/lsapp/data:ro`, `LONGSIM_DIR=/tmp/...`); never copy the key.
- Deploy after the last task; Alex decided: end the running prod run and start a fresh one.

## Review Focus

1. A village with no wall at all for two days: nobody walks to gates that do not exist, no job waits for "a closed ring", `openGates()` empty never throws (`reduce` on `[]`).
2. A partial wall (two sides) with barricades on all four sides: people get in and out, attacks come round the open sides, the night stance defends open sides from the house.
3. A plan that changes the wall line while the old wall stands (review #3): `wallBetween`, stance and gate guidance keep working off the old pieces until they are torn down.
4. Dropping a side: its pieces become `obsolete` and come down promptly, not "once the new wall is closed" forever when the new plan has no wall.
5. The founding with models where some answers are garbage, some voters silent, the run saved mid-talk: a plan always comes, within 120 s of game time.

---

### Task 1: Per-side walls and footprints in the plan

**Files:**
- Modify: `server/longsim/defence.js` (checkPlan, perimeterOf, costOf, describePlan, CORE)
- Test: `test/longsimDefence.test.js`

**Interfaces:**
- Produces: `footprintsOf(world = null) → [{ x0, x1, z0, z1, doors: [[x, z], ...], kind }]` (house + the four `HOME.annexes` rooms; `world` unused today); `coreOf(footprints) → { x0, x1, z0, z1 }` (bounding box + walking room = today's CORE for the default list); `checkPlan(raw, { footprints } = {})` with `plan.wall.sides: string[]` (subset of SIDES, possibly empty); `perimeterOf(plan)` — `slots` only on walled runs, each edge has `walled: boolean`, `outer` openings on gateless sides; `describePlan(plan)` per side.

- [ ] **Step 1: Write the failing tests**

```js
test('defence: a wall on two sides only — slots on those runs, no gate needed, traps and barricades all round', () => {
  const r = checkPlan({ ...squareRaw(15, []), wall: { corners: squareRaw().wall.corners, sides: ['north', 'east'], gates: [] } });
  assert.ok(r.plan, r.errors?.join());
  const p = perimeterOf(r.plan);
  assert.deepEqual([...new Set(p.slots.map((s) => s.side))].sort(), ['east', 'north']);
  assert.equal(p.gates.length, 0);
  assert.ok(new Set(p.front.map((s) => s.side)).size === 4 && new Set(p.outer.map((s) => s.side)).size === 4);
});
test('defence: no wall at all is a plan; without corners the outline goes round the footprints', () => {
  const r = checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null });
  assert.ok(r.plan, r.errors?.join());
  assert.equal(perimeterOf(r.plan).slots.length, 0);
  for (const f of footprintsOf()) for (const [x, z] of [[f.x0, f.z0], [f.x1, f.z1]]) assert.ok(perimeterOf(r.plan).inside(x, z));
  assert.match(describePlan(r.plan), /no wall/);
});
test('defence: a closed wall still needs a gate; a gate on an unwalled run is dropped with a note', () => {
  assert.match(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw().wall, gates: [] } }).errors.join(), /gate/);
  const r = checkPlan({ ...squareRaw(), wall: { ...squareRaw().wall, sides: ['north'] } }); // gates north and south
  assert.deepEqual(r.plan.wall.gates, [[0, -15]]);
  assert.ok(r.notes.some((n) => /no wall/.test(n)));
});
test('defence: an old plan without sides is a closed wall; MAX_WALL counts walled runs only', () => {
  assert.equal(perimeterOf(squarePlan()).slots.length, 120);
  const big = { ...squareRaw(21), wall: { ...squareRaw(21).wall } }; // 168 m round
  assert.match(checkPlan(big).errors.join(), /longer than 140/);
  assert.ok(checkPlan({ ...big, wall: { ...big.wall, sides: ['north', 'south'] } }).plan, 'two sides of 42 m');
});
test('defence: a ring of barricades never seals them in: a way open in the middle of a gateless side', () => {
  const p = perimeterOf(checkPlan({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north'] } }).plan);
  for (const side of ['east', 'south', 'west']) assert.ok(!p.outer.some((s) => s.side === side && Math.abs(s.i) < 1.5), side);
});
test('defence: every footprint must lie inside the outline', () => {
  assert.match(checkPlan({ ...squareRaw(10) }).errors.join(), /inside/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/longsimDefence.test.js`
Expected: the six new tests FAIL (`footprintsOf` not exported, sides ignored), the old five pass.

- [ ] **Step 3: Implement in `server/longsim/defence.js`**

`checkPlan(raw, { footprints = footprintsOf() } = {})`: read `w.sides` with the same `sides()` helper as traps (missing → all); outline default = box of `coreOf(footprints)` + 3 m when corners are missing; the "inside" test checks every footprint rectangle (not CORE); gates snap only onto walled runs; the closed-wall gate rule only when every edge is walled; `MAX_WALL` over walled edges. `perimeterOf`: compute `edges` as today plus `walled = plan.wall.sides.includes(E.side)`; emit ring slots only for walled edges; outer openings as today plus `|i| < 1.5` on each outer run whose side has no gate. `house`/`annex` keep-free tests iterate `footprintsOf()` (doors from the list). `describePlan`: "a wall on the north and east side (60 m)" / "a wall all round" / "no wall", traps and barricades per side as today. Keep `CORE` exported as `coreOf(footprintsOf())` for `planOf`.

- [ ] **Step 4: Run to pass**

Run: `node --test test/longsimDefence.test.js && node --test test/longsim*.test.js`
Expected: all pass (the square default is unchanged).

- [ ] **Step 5: Commit**

```bash
git add server/longsim/defence.js test/longsimDefence.test.js
git commit -m "Long time simulation: a wall on any sides or none, the yard round the footprints, barricades never seal them in"
```

### Task 2: What stands — the standing wall in Plans

**Files:**
- Modify: `server/longsim/plans.js`
- Test: `test/longsim.test.js`

**Interfaces:**
- Consumes: Task 1 `perimeterOf` (`edges[].walled`, slots only on walled runs).
- Produces on `Plans`: `share()`, `side(s).share`, `outerShare(s)` = 1 when nothing is planned there; `side(s).walled: boolean`; `standing() → [{ id, x, z, rot, type }]` (ring/obsolete palisade, loophole, gate structures; cached per `world.structures` change, at most once a second via `Plans.refresh()`); `wallCut(ax, az, bx, bz, reach = 4) → boolean` (a standing stretch crosses the segment and reaches ≥ `reach` m both ways along itself from the crossing); `enclosed() → { inside(x, z): boolean, gates: [gate-like {x, z, n, al, slot}] } | null` (flood over a 1 m grid within `AREA + 6`, from the house; standing pieces and closed gates block); `posts(side)` from standing loopholes on that side, windows when none.

- [ ] **Step 1: Write the failing tests**

```js
test('nothing planned on a side: share 1, never NaN, and the texts say no wall', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null }).plan, 'test', 'voted');
  assert.equal(sim.plans.share(), 1); assert.equal(sim.plans.side('north').share, 1); assert.equal(sim.plans.outerShare(), 1);
  assert.equal(sim.plans.side('north').walled, false);
});
test('the standing wall: a closed ring is enclosed, a gap is not, the old ring still counts after a new plan', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim); square(sim); closeRing(sim);
  assert.ok(sim.plans.enclosed()?.inside(0, 10));
  assert.equal(sim.plans.enclosed().inside(0, -20), false);
  sim.setPlan(squarePlan(17, [[0, -17]]), 'test', 'voted'); sim.plans.refresh();
  assert.ok(sim.plans.enclosed()?.inside(0, 10), 'the old wall stands and encloses');
  sim.remove('ring:west:m15_0'); sim.plans.refresh();
  assert.equal(sim.plans.enclosed(), null);
});
test('wallCut: across a long stretch yes, past its end no', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north'] } }).plan, 'test', 'voted'); closeRing(sim); sim.plans.refresh();
  assert.equal(sim.plans.wallCut(0, -13, 0, -18), true);
  assert.equal(sim.plans.wallCut(14, -13, 14, -18), false, '1 m from the end: one steps round it');
});
test('night posts: loopholes where the wall stands, windows on a side without one', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north'] } }).plan, 'test', 'voted'); closeRing(sim); sim.plans.refresh();
  assert.ok(sim.plans.posts('north').every((p) => p.at === 'wall'));
  assert.ok(sim.plans.posts('south').length && sim.plans.posts('south').every((p) => p.at === 'house'));
});
```

(`checkPlan` from `../server/longsim/defence.js`, `squareRaw`, `square`, `closeRing`, `clearTown` from `./longsimHelpers.js`.)

- [ ] **Step 2: Run to fail**

Run: `node --test --test-name-pattern="nothing planned on a side|the standing wall|wallCut|night posts" test/longsim.test.js`
Expected: FAIL (NaN shares, `enclosed`/`wallCut`/`refresh` not functions).

- [ ] **Step 3: Implement in `server/longsim/plans.js`**

Empty lists give 1 in `share`, `side`, `outerShare`; `closed()` = every walled edge's slots stand. `refresh()` rebuilds the standing list and drops the flood cache (call it from `Sim` once a second in `_slow` where `_ringShut` is reset today, and from `setPlan`). The flood: a `Uint8Array` grid of 1 m cells over ±(AREA+6), blocked cells from standing pieces (1 m along their rot, 0.5 m thick) and closed gates; flood from (0, 0); enclosed when the flood does not touch the grid's edge. `wallCut`: sample the segment every 0.5 m against blocked cells, then walk both ways along the crossed piece's run through contiguous standing pieces and require ≥ `reach` m each way. Gates of `enclosed()` = standing gate structures adjacent to the flood, shaped like `openGates()` entries.

- [ ] **Step 4: Run to pass**

Run: `node --test test/longsim*.test.js`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/longsim/plans.js test/longsim.test.js
git commit -m "Long time simulation: what stands of the wall — enclosed, cut, posts — and nothing planned is not NaN"
```

### Task 3: Protections from what stands

**Files:**
- Modify: `server/longsim/Sim.js` (`gateOnTheWay`, `_aroundTheWall`, `wallBetween`, `_defence` `walled`, `_order`, `_slow` refresh), `server/longsim/minds.js` (battle stance check), `server/longsim/autopilot.js` (wall ranking and gate score only for walled sides; obsolete teardown when the new plan has no wall on that side)
- Test: `test/longsim.test.js`

**Interfaces:**
- Consumes: Task 2 `Plans.enclosed()`, `wallCut()`, `refresh()`, `side(s).walled`, `posts()`.
- Produces: `Sim.wallBetween(h, z)` = `P.wallCut(h…z) || (E && E.inside(h) !== E.inside(z))`; `gateOnTheWay` uses `E.gates` and returns null when not enclosed and no outer ring stands; `walled` in `_defence` = `!!P.enclosed()`.

- [ ] **Step 1: Write the failing tests**

```js
test('a new wall line: the old wall keeps protecting until it is torn down (review #3)', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim); square(sim); closeRing(sim);
  const h = sim.crew()[0]; Object.assign(h, { x: 0, z: 10 });
  const z = { x: 0, z: -30 };
  sim.setPlan(squarePlan(17, [[0, -17]]), 'test', 'voted'); sim.plans.refresh();
  assert.equal(sim.wallBetween(h, z), true);
  Object.assign(h, { x: 0, z: -40 }); assert.ok(sim.gateOnTheWay(h, 0, 0), 'led to a gate of the standing wall');
});
test('two days without a wall: nobody waits for a ring, no gate walks, no NaN', () => {
  const sim = new LongSim({ seed: 801 });
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: ['all'], rows: 1 }, outer: { distance: 4, sides: ['all'] } }).plan, 'test', 'voted');
  run(sim, 2, () => { for (const h of sim.crew()) assert.ok(!h.gate, `${h.name} walks to a gate`); });
  assert.ok(Number.isFinite(sim.history.at(-1).wall));
  assert.ok(sim.tallies.built > 20, 'they built traps and barricades');
});
test('a wall on two sides: they get in and out, open sides are defended from the house', () => {
  const sim = new LongSim({ seed: 804 });
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north', 'east'] } }).plan, 'test', 'voted');
  run(sim, 1.5);
  assert.ok(sim.rows.filter((r) => r.kind === 'loot').length > 0, 'loot runs came home');
  assert.ok(!sim.rows.some((r) => /gave up .*gate/.test(r.text)));
});
test('dropping the wall: its pieces come down soon, not "once the new wall is closed"', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim); square(sim); closeRing(sim); stockFood(sim, 6);
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null }).plan, 'test', 'voted');
  const before = sim.obsolete.size; assert.ok(before >= 120);
  run(sim, 1);
  assert.ok(sim.obsolete.size < before * 0.6, `${sim.obsolete.size} of ${before} left`);
});
```

(Use the tally names the code really has for "built"; if none, count `ring|front|outer` structures.)

- [ ] **Step 2: Run to fail**

Run: `node --test --test-name-pattern="new wall line|without a wall|wall on two sides|dropping the wall" test/longsim.test.js`
Expected: FAIL (review #3 probe: `wallBetween` false; gate walks / throws with no gates).

- [ ] **Step 3: Implement**

`Sim.js`: replace `_ringShut` reads by `this.plans.enclosed()`; `gateOnTheWay` zone 0 = `E.inside`, gates = `E.gates` (inner) — outer guidance unchanged but only when `outer.length && outerShare() > 0.97`; return null instead of reducing an empty list; `_aroundTheWall` only when enclosed, `cuts` against `E.inside`, bounding box of the flood. `_defence`: `walled = !!this.plans.enclosed()`, per side the stance uses `posts(side)` as returned. `_order`: spots = standing pieces on `z.zside` within 9 m of the side's middle; none → `z.order = null`. `minds.js` battle: `sim.stance = o.stance === 'house' && this.sim.plans.enclosed() && !sim.inside ? null : o.stance`; the WALL line per side says "no wall" when `!side.walled`. `autopilot.js`: wall-building and gate scores only for walled sides; the obsolete teardown condition `closed >= 0.97 || short` stays (with no wall `closed` is 1).

- [ ] **Step 4: Run to pass**

Run: `node --test test/longsim*.test.js && npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/longsim/Sim.js server/longsim/minds.js server/longsim/autopilot.js test/longsim.test.js
git commit -m "Long time simulation: protections follow the wall that stands; villages without a wall or with half of one"
```

### Task 4: Leaders draw, and the prompts and the page say what is walled

**Files:**
- Modify: `server/longsim/politics.js` (`crown`, `found` sets `lastPlan`, `planOf` new schema + footprints), `server/longsim/minds.js` (`designDefence` fallback, `defencePrompt`, leader prompt wall line), `server/longsim/prompts.js` (`DEFENCE_SYSTEM`), `server/longsim/manager.js` (`sides` rows, `defence.walled` edges), `client/longsim/main.js` (Plan tab rows, outline per edge)
- Test: `test/longsimPolitics.test.js`, `test/longsim.test.js`

**Interfaces:**
- Consumes: Task 1 schema and `describePlan`, Task 2 `side(s).walled`.
- Produces: `slow.defence.edges = [{ a: [x, z], b: [x, z], walled }]` and `slow.sides[i].walled` for the page; `DEFENCE_SYSTEM` JSON line with `"wall":{"corners":[...],"sides":["north","east"] or [],"gates":[...],"loopholes":3}`.

- [ ] **Step 1: Write the failing tests**

```js
test('every new leader draws their own plan, the first one too, even right after the founding', () => {
  const sim = freshCamp(); sim.politics.lastPlan = sim.t; sim.defence.t = sim.t; // the founding plan is brand new
  sim.politics.crown(sim.crew()[1], new Map([[sim.crew()[1], sim.crew().map((h) => ({ voter: h.name, vote: sim.crew()[1].name, why: 't' }))]]));
  assert.equal(sim.politics.wantPlan, true);
});
test('no answer from the plan model: the instinct plan is only proposed if the leader would change it', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  fakeMinds(sim, () => null);
  sim.politics.wouldChange = () => false;
  await sim.minds.designDefence('test'); await settle();
  assert.ok(!sim.rows.some((r) => /proposes a new defence plan/.test(r.text)));
});
test('the founding counts as the last plan: no replan offered the next morning', () => {
  const sim = new LongSim({ seed: 7 });
  assert.ok(Number.isFinite(sim.politics.lastPlan) && sim.politics.lastPlan <= sim.t);
});
test('the defence prompt offers a wall per side or none and says what dropping costs', () => {
  assert.match(DEFENCE_SYSTEM, /"sides"/); assert.match(DEFENCE_SYSTEM, /no wall|none/i); assert.match(DEFENCE_SYSTEM, /140/); assert.match(DEFENCE_SYSTEM, /torn down|tear/i);
  assert.doesNotMatch(DEFENCE_SYSTEM, /a closed wall with loopholes/);
});
test('a leader\'s plan with a wall on two sides is built as drawn', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  fakeMinds(sim, (q) => (q.tag === 'longsim-defence' ? JSON.stringify({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north', 'east'] }, why: 'they come from the north' }) : q.tag === 'longsim-planvote' ? 'YES|fine' : null));
  await sim.minds.designDefence('test'); await settle();
  assert.deepEqual(sim.plans.plan.wall.sides, ['north', 'east']);
});
// in test/longsim.test.js, with the SimManager set up as in "the page sees the politics"
test('the page shows per side what is walled', async () => {
  const m = /* new SimManager(...) exactly as in "the page sees the politics" */ await pageManager();
  m.sim.setPlan(checkPlan({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north', 'east'] } }).plan, 'test', 'voted');
  const slow = m.slow();
  assert.equal(slow.sides.find((x) => x.side === 'south').walled, false);
  assert.equal(slow.sides.find((x) => x.side === 'north').walled, true);
  assert.ok(slow.defence.edges.some((e) => !e.walled) && slow.defence.edges.some((e) => e.walled));
});
```

Replace the old test "an election does not bring a new plan by itself: only an old plan or one with little wall" — its rule is what Alex asked to change. `pageManager(cfg = { enabled: false })` is the manager setup of "the page sees the politics" (boot + `start(7)`) moved into `test/longsimHelpers.js` and used by the page tests and Task 5.

- [ ] **Step 2: Run to fail**

Run: `node --test test/longsimPolitics.test.js test/longsim.test.js`
Expected: the five new tests FAIL.

- [ ] **Step 3: Implement**

`crown`: `this.wantPlan = old !== h`. `found`: `this.lastPlan = sim.t`. `designDefence`: on no plan, `const p = instinctPlan(b); if (p && wouldChange(b, plans.plan, plans.share())) propose(...)`. `DEFENCE_SYSTEM`: the outline is the yard (footprints described from `footprintsOf()` via a function `defenceSystem(footprints)` if the text needs numbers), "a wall on any of its sides, all of them, or none", traps and barricades per side or none, costs, "a plan that leaves out what stands tears it down for half its wood back", "at most 140 m of wall". Leader prompt: "YOUR DEFENCE PLAN: … ${walled ? `${share}% of that wall stands` : 'no wall planned'}". `planOf` emits `sides: ['all']`, reads `coreOf(footprintsOf())`. Manager and page as in Interfaces; the outline loop draws per edge, solid where walled, dashed and faint where not.

- [ ] **Step 4: Run to pass**

Run: `npm test` and `npx vite build`
Expected: all pass; build succeeds.

- [ ] **Step 5: Commit**

```bash
git add server/longsim/politics.js server/longsim/minds.js server/longsim/prompts.js server/longsim/manager.js client/longsim/main.js test/longsimPolitics.test.js test/longsim.test.js
git commit -m "Long time simulation: every new leader draws, walls per side in the prompt and on the page"
```

### Task 5: The founding from the models

**Files:**
- Modify: `test/longsimHelpers.js` (`pageManager`), `server/longsim/Sim.js` (constructor option `founding`, empty plan, save/restore `founding`, 120 s fallback in the slow tick), `server/longsim/politics.js` (`found(offers = null)` takes model offers and votes), `server/longsim/minds.js` (`found()`), `server/longsim/prompts.js` (`FOUNDVOTE_SYSTEM`, `parseFoundVote`), `server/longsim/manager.js` (`start` passes `founding: 'models'`, `_take` calls `sim.minds.found()` when `sim.founding`)
- Test: `test/longsimPolitics.test.js`

**Interfaces:**
- Consumes: Task 1 `checkPlan`, Task 4 `DEFENCE_SYSTEM`/`defencePrompt`.
- Produces: `new LongSim({ founding: 'models' })` → `sim.founding = { t, asked: false }`, `sim.plans.plan` = the empty plan (`checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null }).plan`); `Minds.found() → Promise` (each crew member's model: a plan, then a vote); `Politics.found(offers = null, votes = null)` — offers `[{ by, plan }]` from the models (missing ones filled by `planOf`), votes `[{ voter, pick, why }]` (missing by `fit`); clears `sim.founding`; `parseFoundVote(raw, n) → { pick: 0..n-1, why } | null`.

- [ ] **Step 1: Write the failing tests**

```js
test('the founding with models: each draws a plan with their own model, they vote, the winner is built', async () => {
  const sim = new LongSim({ seed: 7, founding: 'models' }); clearTown(sim);
  assert.equal(sim.plans.slots.length, 0, 'nothing planned while they talk');
  const [a] = sim.crew();
  fakeMinds(sim, (q) => (q.tag === 'longsim-defence' ? (q.as?.name === a.name || q.user?.includes(a.name) ? JSON.stringify({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north'] }, why: 'mine' }) : 'no idea') : q.tag === 'longsim-foundvote' ? `1|${a.name} has it right` : null));
  await sim.minds.found(); await settle();
  assert.deepEqual(sim.plans.plan.wall.sides, ['north']);
  assert.equal(sim.founding, null);
  assert.ok(sim.rows.some((r) => r.kind === 'politics' && /Nobody leads yet/.test(r.text) && new RegExp(a.name).test(r.text)));
});
test('the founding without an answer in 120 s of game time goes by instinct', () => {
  const sim = new LongSim({ seed: 7, founding: 'models' }); clearTown(sim);
  run(sim, 130 / 900);
  assert.equal(sim.founding, null); assert.ok(sim.plans.slots.length > 0);
});
test('without minds the founding is instinct at once, as before', () => {
  const sim = new LongSim({ seed: 7 });
  assert.equal(sim.founding ?? null, null); assert.ok(sim.plans.slots.length > 0);
});
test('saved in the middle of the founding talk: after a restart they are asked again', async () => {
  const sim = new LongSim({ seed: 7, founding: 'models' });
  const back = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  assert.ok(back.founding, 'still founding');
});
test('a run started with models switched off on /llm is founded by instinct at once', async () => {
  const m = await pageManager(); // readCfg: enabled false
  assert.equal(m.sim.founding, null); assert.ok(m.sim.plans.slots.length > 0);
});
test('parseFoundVote: a number in range and why, else null', () => {
  assert.deepEqual(parseFoundVote('2|walls first', 3), { pick: 1, why: 'walls first' });
  assert.equal(parseFoundVote('7|x', 3), null); assert.equal(parseFoundVote('I like them all', 3), null);
});
```

(Match the fake answer to how `_call` passes `as`/the prompt for the person; adjust the selector, not the assertion.)

- [ ] **Step 2: Run to fail**

Run: `node --test test/longsimPolitics.test.js`
Expected: the five new tests FAIL.

- [ ] **Step 3: Implement**

`Sim` constructor: `founding = null` option; `_found()` with `founding === 'models'` sets the empty plan and `this.founding = { t: this.t }` instead of calling `politics.found()`; the slow tick calls `politics.found()` when `this.founding && this.t - this.founding.t > 120`. `Minds.found()`: if `!this.sim.founding` return; if the config is disabled, `offline`, or not `spare()`, `politics.found()` at once and return; otherwise per crew member, `_call('defence', DEFENCE_SYSTEM, defencePrompt(h, 'nobody leads yet: say how you would defend the place', errors, { founding: true }), { big: true, tokens: 1300, timeoutMs: 60000, as: h })` with one retry on errors (as `designDefence`), then `_call('foundvote', FOUNDVOTE_SYSTEM, <the proposals in words, numbered, theirs marked, their character>, { tokens: 40, who: h })`; then `politics.found(offers, votes)` unless `sim.founding` was already cleared. `Politics.found(offers, votes)`: fill missing offers with `planOf`, missing votes by `fit`, tie by summed `fit`; log "Nobody leads yet. A, B and C drew a plan each (…); they went with A's (3 of 4): … — B: \"…\"", keep `nextElection`, set `lastPlan`, clear `sim.founding`. Save/restore `founding`; on restore with `founding`, the manager's `_take` calls `minds.found()` again. Manager: `boot()` and every config read keep `this.llmOn = !!cfg.enabled`; `start` passes `founding: 'models'` only when `this.llmOn` (so with models off the founding is instinct, synchronously, as today).

- [ ] **Step 4: Run to pass**

Run: `npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/longsim/Sim.js server/longsim/politics.js server/longsim/minds.js server/longsim/prompts.js server/longsim/manager.js test/longsimPolitics.test.js
git commit -m "Long time simulation: at the founding each draws a plan with their own model and they vote on them"
```

### Task 6: Docs, comparisons, real models, deploy, a fresh run

**Files:**
- Modify: `CLAUDE.md` (the yard paragraph: per-side walls, footprints, standing-wall protections, founding from the models), the spec's "Tuned" notes if numbers change

- [ ] **Step 1: Headless comparison**

Run: `for s in 801 802 803 804; do node scripts/longsim.mjs 6 --seed $s --why; done` against the baseline at `/tmp/claude-1001/s/527689632735/scratchpad/b13` (re-extract HEAD before this plan with `git archive` if it is gone).
Expected: failed jobs, deaths and traps in the same range as before (the default plan is still a full wall); no exceptions.

- [ ] **Step 2: Real models on prod, throwaway container**

Run the founding and one leader plan with the real models (`polrun.mjs` recipe from the leadership run, data volume `:ro`, `LONGSIM_DIR=/tmp/...`), print the founding log, each person's plan in words and the leader's plan.
Expected: plans pass `checkPlan`; at least the prompts allow and the log shows per-side choices; no errors from the models.

- [ ] **Step 3: CLAUDE.md and commit**

```bash
git add CLAUDE.md
git commit -m "CLAUDE.md: walls per side or none, footprints, protections from what stands, the founding from the models"
git push
```

- [ ] **Step 4: Deploy and restart the run (Alex's decision)**

Run the deploy script, then stop the running settlement and start a fresh one through the server's longsim controls (the page's start/stop action, `server/index.js` near line 897), and print the founding rows of the new run with `node scripts/longsim.mjs log 40 --kinds politics` inside the container.
Expected: pages answer 200; the old run is in `past.json`; the new run's log shows the founding talk with the models.
