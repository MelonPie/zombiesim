# Story People In Place Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People of the story are at their place before a goal needs them, and nobody sprints there.

**Architecture:** `StoryRunner.awaited()` works out from the flags who is needed now and next; `begin()` sends them home at a walk and `_live` keeps them there. At a chapter change `unseen()` decides between putting somebody in place and letting them walk.

**Tech Stack:** Node, `node --test`, three.js

**Spec:** `docs/superpowers/specs/2026-12-27-story-people-in-place-design.md`

## Global Constraints

- Only story mode changes; the one client change (Task 2) is for bodies that jump, in every mode.
- No new saved state, no change to the numbers of saved goals.
- Work on `main`, commits carry `(#71)`, never "fixes #71".

The code of Task 1 was tried out on c6712d1 in a throwaway copy: 253 story tests green, all three endings of `story-play.mjs` reached without a death.

## Review Focus

- A flag changes the next goal while a goal is running: `awaited()` is asked anew, never kept.
- Somebody knocked down, leading the zombie or in a conversation is never put anywhere.
- The flight and the siege keep their own orders, at a run.

---

### Task 1: Who is needed is there

**Files:** Modify `server/story/StoryRunner.js`, `shared/stories/quietHours.js`, `shared/stories/index.js`. Create `test/storyPlaces.test.js`.

**Interfaces:** Produces `awaited() -> Set<castId>`, `unseen(p) -> boolean`, `_place(p)`, `_late(p, dt)`, `STORY.NEAR`, `STORY.LOST`, `observer` on goals of kind `trial`.

- [ ] **Step 1: Write the test** `test/storyPlaces.test.js`

```js
// Whoever a goal needs is there already and does not come running (#71, report dvkib).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner, STORY, freshState } from '../server/story/StoryRunner.js';

const DT = 1 / 15, story = STORIES[0], FLAGS = { power: true, subject: true, delivered: true };

function start(chapter, goal, flags = FLAGS) {
  const ch = story.chapters.findIndex((c) => c.id === chapter), nth = story.chapters[ch].goals.findIndex((g) => g.id === goal);
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: { ...freshState(story), ch, goal: nth, flags: { ...flags } }, onSave() {} });
  r.spawnPlayer('c1', 'juna'); r.player.god = true;
  const step = (secs, each = () => {}) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); r.tick(DT); w.events.length = 0; each(); } };
  const put = (p, place) => Object.assign(p, r.spot(place));
  return { w, r, step, put };
}
const home = (p, r = STORY.NEAR + 0.5) => Math.hypot(p.x - p.home.x, p.z - p.home.z) < r && Math.abs(p.y - p.home.y) < 1;
// the fastest `p` moves while `f` runs, over half a second
function pace(p, step, secs) {
  let was = { x: p.x, z: p.z }, n = 0, top = 0;
  step(secs, () => { if (++n % 8) return; top = Math.max(top, Math.hypot(p.x - was.x, p.z - was.z) / (8 * DT)); was = { x: p.x, z: p.z }; });
  return top;
}

test('who is awaited: whoever the goal needs and whoever is needed next, by the flags', () => {
  const who = (c, g, flags) => [...start(c, g, flags).r.awaited()];
  assert.deepEqual(who('bench', 'catch'), ['edda']);
  assert.deepEqual(who('top', 'loot'), ['pavel']);
  assert.deepEqual(who('hum', 'listen'), ['henning']);
  assert.deepEqual(who('hum', 'henning'), ['henning', 'miriam']);
  assert.deepEqual(who('hear', 'booth'), ['pavel']);
  assert.deepEqual(who('hear', 'pavel', { ...FLAGS, stopped: true }), ['pavel', 'edda']);
  assert.deepEqual(who('quiet', 'switch', { ...FLAGS, stay: true }), ['edda']);
  assert.deepEqual(who('quiet', 'switch', { ...FLAGS, off: true }), []);
});

test('Edda walks back during the goal before and then watches the trial', () => {
  const { r, step, put } = start('bench', 'edda', { power: true }), edda = r.people.edda;
  put(r.player, 'table'); put(edda, 'levers'); edda.order = { type: 'post', ...r.at('hatch'), calm: true, trip: true };
  r.complete();
  assert.equal(r.goal.id, 'catch');
  assert.ok(!edda.order.trip);
  assert.ok(pace(edda, step, 90) < 1.8, 'she walks');
  assert.ok(home(edda), `Edda at ${edda.x}, ${edda.z}`);
});

test('she stays through the trials and has not moved far when it is time to talk', () => {
  for (const [c, g] of [['bench', 'threshold'], ['hear', 'silence'], ['hear', 'counter']]) {
    const { r, step } = start(c, g), edda = r.people.edda;
    step(180, () => assert.ok(home(edda), `${g}: Edda at ${edda.x}, ${edda.z}`));
    r.complete();
    assert.ok(home(edda) && !r.onTrip(edda));
    assert.ok(pace(edda, step, 10) < 1.8);
  }
});

test('a new chapter: whoever is out of sight is there, whoever is in sight walks', () => {
  const { r, put } = start('bench', 'talk'), { miriam, edda, tilo } = r.people;
  put(r.player, 'desk'); put(miriam, 'table'); put(tilo, 'hatch');
  Object.assign(edda, { x: r.player.x + 1, z: r.player.z });
  r.complete();
  assert.equal(r.chapter.id, 'hatch');
  assert.ok(home(miriam, 0.1) && home(tilo, 0.1));
  assert.ok(Math.abs(edda.x - r.player.x - 1) < 0.01 && edda.order.calm, 'Edda is seen and walks');
});

test('needed and on the way: there once the player has lost sight of them, not before', () => {
  const { r, step, put } = start('bench', 'talk'), { miriam } = r.people;
  put(r.player, 'table'); Object.assign(miriam, { x: r.player.x + 1.5, y: r.player.y, z: r.player.z });
  r.complete();
  assert.ok(!home(miriam));
  let last = { x: miriam.x, z: miriam.z };
  step(1, () => { assert.ok(Math.hypot(miriam.x - last.x, miriam.z - last.z) < 0.5, 'no jump in sight'); last = { x: miriam.x, z: miriam.z }; });
  put(r.player, 'desk'); step(STORY.LOST + 0.5);
  assert.ok(home(miriam), `Miriam at ${miriam.x}, ${miriam.z}`);
});

test('a siege is still worth running for', () => {
  const { r, step, put } = start('hatch', 'miriam'), { ada } = r.people;
  put(ada, 'yardwest');
  r.complete();
  assert.equal(r.goal.kind, 'hold');
  assert.ok(pace(ada, step, 4) > 2.5);
});
```

- [ ] **Step 2: See it fail:** `node --test test/storyPlaces.test.js`, first with `r.awaited is not a function`
- [ ] **Step 3: Make the change**

```diff
--- a/server/story/StoryRunner.js
+++ b/server/story/StoryRunner.js
@@ -41,7 +41,7 @@
 import { STORY_SIZES, storyBox } from '../../shared/solids.js';
 import { goalCell } from '../solids.js';
 
-export const STORY = { REACH: 2.8, TALK: 4, BACK_AFTER: 4, STRAGGLERS: 100, GET_UP: 12, STROLL: 1.35, TRIPS: 2 };
+export const STORY = { REACH: 2.8, TALK: 4, BACK_AFTER: 4, STRAGGLERS: 100, GET_UP: 12, STROLL: 1.35, TRIPS: 2, NEAR: 3, LOST: 2 };
 
 export const freshState = (story) => ({
   v: 1, story: story.id, ch: 0, goal: 0, flags: {}, trust: {}, bag: {}, got: {}, notes: [], tools: {}, worn: 0,
@@ -218,7 +218,10 @@
       this.state.ch++; this.state.goal = 0;
       for (const [id, p] of Object.entries(this.people)) {
         const place = this.chapter.people[id];
-        if (place || p.follows) { p.home = this.spot(place || this.story.cast[id].home); p.order = { type: 'post', ...p.home }; p.rest = 4 + Math.random() * 10; }
+        if (place || p.follows) {
+          p.home = this.spot(place || this.story.cast[id].home); p.rest = 4 + Math.random() * 10;
+          if (this.unseen(p)) this._place(p); else { p.order = { type: 'post', ...p.home, calm: true }; p.away = 0; p.late = 0; }
+        }
         p.follows = false;
       }
       this.begin();
@@ -231,7 +234,10 @@
     this.talk = null; this.using = null;
     this.lift.locked = g.kind === 'hold' || !!this.flight;
     if (g.kind === 'hold') this.lift.jump('up'); // or they would have a second way down
-    if (g.who) this.people[g.who].order = { type: 'post', ...this.people[g.who].home }; // whoever is wanted can be found
+    for (const id of this.awaited()) { // home already before anybody needs them there
+      const p = this.people[id], far = (e) => dist2(e.x, e.z, p.home.x, p.home.z) > STORY.NEAR ** 2 || Math.abs(e.y - p.home.y) > 1;
+      if (!p.convoy && p.order?.type === 'post' && (far(p) || far(p.order))) { p.order = { type: 'post', ...p.home, calm: true }; p.away = 0; }
+    }
     if (g.kind === 'hold') for (const p of Object.values(this.people)) p.order = { type: 'post', ...p.home };
     // those who will lead it wait beside the cage, out of the way of the levers
     for (const [id, place] of [['emre', 'cagefront'], ['henning', 'cageside']]) {
@@ -252,11 +258,47 @@
   _shutter(shut) {
     if (shut && this.lock.lab) for (const [id, p] of Object.entries(this.people)) {
       if (id !== shut.by && id !== shut.in && !this._inLab(p)) continue;
-      stopWalking(p);
-      Object.assign(p, { x: p.home.x, y: p.home.y, z: p.home.z, climb: null, away: 0, order: { type: 'post', ...p.home } });
+      this._place(p);
     }
     this.lock.shutter(!shut);
   }
+  _place(p) {
+    stopWalking(p);
+    Object.assign(p, { x: p.home.x, y: p.home.y, z: p.home.z, climb: null, away: 0, late: undefined, order: { type: 'post', ...p.home, calm: true } });
+  }
+
+  // Whoever this goal needs, and whoever is needed next in this chapter: a `who`, or the `observer` of a trial.
+  awaited() {
+    const out = new Set(), goals = this.chapter.goals;
+    for (let i = this.state.goal; i < goals.length; i++) {
+      const g = goals[i], id = g.gone || !this.cond(g.if) ? null : g.who || g.observer;
+      if (id) out.add(id);
+      if (id && i > this.state.goal) break;
+    }
+    return out;
+  }
+
+  // The player sees neither `p` nor the place it belongs to, wherever they look.
+  unseen(p) {
+    const h = this.player;
+    if (p.knocked || p.convoy || p.downUntil > this.world.time) return false;
+    if (!h || h.dead) return true;
+    const eye = h.y + 1.6, hidden = (b) => {
+      const d = Math.hypot(b.x - h.x, b.z - h.z) || 1, sx = ((b.z - h.z) / d) * 0.4, sz = (-(b.x - h.x) / d) * 0.4;
+      return [[0, 1.7], [1, 1], [-1, 1]].every(([k, up]) => this.world.losBlocked(h.x, eye, h.z, b.x + k * sx, b.y + up, b.z + k * sz));
+    };
+    return hidden(p) && hidden(p.home);
+  }
+
+  // Needed, but still on the way since the chapter began: there as soon as the player has lost sight of them.
+  _late(p, dt) {
+    if (p.late === undefined) return;
+    if (dist2(p.x, p.z, p.home.x, p.home.z) < STORY.NEAR ** 2 && Math.abs(p.y - p.home.y) < 1) { p.late = undefined; return; }
+    if (!this.awaited().has(p.cast) || this.talk?.who === p.cast) return;
+    p.late = this.unseen(p) ? p.late + dt : 0;
+    if (p.late >= STORY.LOST) this._place(p);
+  }
+
   _inLab(p) { return Math.abs(p.y - this.lock.places.lab.y) < 2 && p.x > 17 && p.z < SHUTTER.z + 0.8; }
 
   complete() {
@@ -477,7 +519,7 @@
     for (const p of Object.values(this.people)) {
       if (p.knocked && !p.outUntil) p.outUntil = p.downUntil = w.time + STORY.GET_UP;
       if (p.outUntil && w.time > p.outUntil) { p.knocked = false; p.outUntil = 0; p.hp = p.maxHp * 0.6; }
-      if (p.order?.type === 'post' && !p.convoy) this._live(p, dt);
+      if (p.order?.type === 'post' && !p.convoy) { this._late(p, dt); this._live(p, dt); }
     }
     if (this.lead?.tick(dt)) this._delivered();
     if (!h || h.dead || !w.humans.has(h.id)) {
@@ -530,6 +572,7 @@
   _live(p, dt) {
     const o = p.order, g = this.goal, w = this.world;
     if (this.flight) return;
+    if (g.kind !== 'hold') o.calm = true; // only a siege is worth running for
     if (this.talk?.who === p.cast) { // stay and look at whoever is talking
       if (!o.still) p.order = { type: 'post', x: p.x, y: p.y, z: p.z, calm: true, still: true, face: this.player };
       return;
@@ -541,7 +584,7 @@
     if (dist2(p.x, p.z, o.x, o.z) > 1.2 ** 2 && !p.nav?.blocked && (p.away = (p.away || 0) + dt) < 60) return; // on the way
     if ((p.rest -= dt) > 0) return;
     p.rest = 5 + Math.random() * 11; p.away = 0; o.trip = false;
-    const wanted = g.who === p.cast, haunts = (this.story.haunts?.[p.cast] || []).filter((k) => g.shut?.in !== p.cast || this._inLab(this.at(k)));
+    const wanted = this.awaited().has(p.cast), haunts = (this.story.haunts?.[p.cast] || []).filter((k) => g.shut?.in !== p.cast || this._inLab(this.at(k)));
     let trip = false, mid = wanted || g.kind === 'hold' ? p.home : { x: p.x, y: p.y, z: p.z };
     if (!wanted && g.kind !== 'hold' && haunts.length && Math.random() < 0.45 && Object.values(this.people).filter((q) => this.onTrip(q)).length < STORY.TRIPS) {
       mid = this.at(haunts[Math.floor(Math.random() * haunts.length)]); trip = true;
--- a/shared/stories/quietHours.js
+++ b/shared/stories/quietHours.js
@@ -122,7 +122,7 @@
       goals: [
         { id: 'edda', kind: 'talk', who: 'edda', node: 'bench1', text: 'See Edda in the laboratory' },
         { id: 'catch', kind: 'lock', text: 'At the levers, let one of the dead out of the caves and into the cage', do: [{ note: 'Horn, outer gate up, wait, down again, inner gate up, down again. One at a time.' }, { say: 'Emre and Henning put the collar on it.' }] },
-        { id: 'threshold', kind: 'trial', trial: 'threshold', text: 'Run the first trial at the desk: find the pitch it turns to', start: [{ set: 'subject' }, { note: 'One of them is chained in the cell of the laboratory now.' }], do: [{ tool: 'lure', n: 3 }, { set: 'lure' }] },
+        { id: 'threshold', kind: 'trial', trial: 'threshold', observer: 'edda', text: 'Run the first trial at the desk: find the pitch it turns to', start: [{ set: 'subject' }, { note: 'One of them is chained in the cell of the laboratory now.' }], do: [{ tool: 'lure', n: 3 }, { set: 'lure' }] },
         { id: 'talk', kind: 'talk', who: 'edda', node: 'bench4', text: 'Tell Edda what you saw' },
       ],
     },
@@ -145,8 +145,8 @@
         { id: 'booth', kind: 'use', object: 'booth', text: 'Take the amplifier from the hearing clinic in the west', start: [{ zombies: 4, at: 'clinicroad' }, { zombies: 3, at: 'clinic' }] },
         { id: 'back', kind: 'go', to: 'labdoor', r: 3, shut: { by: 'pavel', in: 'edda' }, text: 'Bring it to the laboratory' },
         { id: 'pavel', kind: 'talk', who: 'pavel', node: 'hear3', shut: { by: 'pavel', in: 'edda' }, text: 'Pavel has shut the laboratory and keeps the key. Talk to him' },
-        { id: 'silence', kind: 'trial', trial: 'silence', if: '!stopped', text: 'Second trial: find out what is left when it cannot hear or see', do: [{ set: 'silence' }] },
-        { id: 'counter', kind: 'trial', trial: 'counter', if: '!stopped', text: 'Third trial: find the pitch that drives it back', do: [{ tool: 'repeller', n: 1 }, { set: 'counter' }, { set: 'alltrials' }] },
+        { id: 'silence', kind: 'trial', trial: 'silence', observer: 'edda', if: '!stopped', text: 'Second trial: find out what is left when it cannot hear or see', do: [{ set: 'silence' }] },
+        { id: 'counter', kind: 'trial', trial: 'counter', observer: 'edda', if: '!stopped', text: 'Third trial: find the pitch that drives it back', do: [{ tool: 'repeller', n: 1 }, { set: 'counter' }, { set: 'alltrials' }] },
         { id: 'close', kind: 'talk', who: 'edda', node: 'hear6', text: 'Talk to Edda', do: [{ give: 'recorder' }] },
       ],
     },
--- a/shared/stories/index.js
+++ b/shared/stories/index.js
@@ -39,6 +39,7 @@
       if (g.from) place(g.from, at);
       if (g.steps) for (const k of ['up', 'gates', 'run']) if (!g.steps[k]) bad.push(`${at}: no text for the step "${k}"`);
       if (g.shut) for (const who of [g.shut.by, g.shut.in]) if (!s.cast[who]) bad.push(`${at}: unknown "${who}"`);
+      if (g.kind === 'trial' && !s.cast[g.observer]) bad.push(`${at}: nobody observes`);
       if (g.kind === 'talk') { node(g.node, at); reached.add(g.node); if (!s.cast[g.who]) bad.push(`${at}: unknown "${g.who}"`); }
       if ((g.kind === 'use' || g.kind === 'find') && !s.objects[g.object]) bad.push(`${at}: no object "${g.object}"`);
       if (g.kind === 'hold') for (const w of g.waves) for (const p of w.from) place(p, at);
```

Also explain `observer` in the list of words at the top of `StoryRunner.js`: "`observer` on a trial: who watches it, and is therefore there".

- [ ] **Step 4: See it pass:** `node --test test/storyPlaces.test.js`, then `node --test test/story*.test.js`
- [ ] **Step 5: Play it:** `node scripts/story-play.mjs --ending off`, then `loud` and `stay`: each reaches its ending
- [ ] **Step 6: Commit** `Story: people are in place before a goal needs them (#71)`

### Task 2: A body that jumps is drawn there at once

**Files:** Modify `client/render/entities.js` (`_sync`, at the call of `_fly`). Test: `test/entityJump.test.js`; copy how existing tests set up `EntityView` headless (`grep -l EntityView test/*.js`).

- [ ] **Step 1: Write the test:** a human goes from (0, 0) to (20, 0) between two updates; after `interpolate(1 / 60)` its group is at x = 20. One that goes 0.2 m is still between the two.
- [ ] **Step 2: See it fail**, the first body is at x = 4
- [ ] **Step 3: Make the change,** in place of the call of `_fly`:

```js
      const far = Math.hypot(sdx, sdz, rose) > (e.fly ? 8 : 3);
      this._fly(entry, e, far);
      if (far) entry.group.position.set(e.x, entry.target.y, e.z); // put somewhere else: not a glide through the walls (#71)
```

- [ ] **Step 4: See it pass,** then `npm test`. If a test wants the glide after a jump of more than 3 m, find out why before changing it.
- [ ] **Step 5: Commit** `A body put somewhere else is drawn there at once (#71)`

### Task 3: Notes, deploy, report

- [ ] Add to "Story mode" in `CLAUDE.md`: *Whoever a goal needs is there before* (#71): `awaited()` (this goal and the next that needs somebody, `observer` on a trial); a new kind of goal that needs a person gives it a `who`. At a new chapter `unseen` decides between being put in place and walking. Only `hold` makes people run.
- [ ] Look at it in the real client: finish the first trial, Edda stands in the laboratory; begin "The Hatch", Miriam is in the yard.
- [ ] Commit, push, `scripts/deploy.sh`
- [ ] Mark report `dvkib` solved with `scripts/reports.mjs solve` in the container on prod, with one paragraph on how it was fixed
