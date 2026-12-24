# Story people do not jam: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The people of the bunker no longer get stuck on each other in openings, and fewer of them wander at once.

**Architecture:** `StoryRunner._live` counts who is on a trip before it sends another one. `humanNav.js` notices that somebody of
the story makes no headway and sets `h.squeeze` (world time until which it holds); `World.separateEntities` skips such pairs.

**Tech Stack:** node, `node:test`

**Spec:** `docs/superpowers/specs/2026-12-24-story-wander-jam-design.md`

All of this was tried in a copy on 2026-12-24 (commit 210ea40): the test below failed there before (32 s and 53 s) and passed
after (1 s and 2 s), as did `story.play`, `story`, `story.stairs` and `story.bunker`.

## Global Constraints

- Story mode only: `squeeze` is only ever set on somebody with `h.cast`.
- At most 2 trips at once; 1.5 s without headway, then 1.5 s of passing.
- The dead, walls and furniture stay solid.

## Review Focus

- The player stands still in an opening: people pass, the player is not moved (test below).
- The flight, everybody follows the player through the same openings: `story.play.test.js`, ending `off`.
- Somebody on a trip is wanted by the next goal, or talked to: it no longer counts as a trip (`_live` clears it, the order is where they stand).
- A goal beside a bed: they have arrived, and the slot is free after 60 s at the latest (`p.away`).

### Task 1: The limit and squeezing past

**Files:**
- Create: `test/story.wander.test.js`
- Modify: `server/story/StoryRunner.js` (`STORY`, `_live`), `server/humanNav.js` (`step`), `server/World.js` (`separateEntities`), `CLAUDE.md`

**Interfaces:** Produces `STORY.TRIPS`, `StoryRunner.onTrip(p): boolean`, `h.squeeze: number`.

- [ ] **Step 1: Write the test** `test/story.wander.test.js`

```js
// The people of the bunker go about their day without getting stuck on each other (#43, report 7xcqo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { goalCell } from '../server/solids.js';
import { StoryRunner, STORY, freshState } from '../server/story/StoryRunner.js';

const DT = 1 / 15, story = STORIES[0], dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function dice(s) { // the same day every time
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function bunker() {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: { ...freshState(story), ch: 2, goal: 0, flags: { power: true } }, onSave() {} });
  r.spawnPlayer('c1', 'juna');
  return { w, r, step() { w.tick(DT); r.tick(DT); r.player.hp = 100; w.events.length = 0; } };
}

for (const seed of [1, 2]) test(`half an hour in the bunker and nobody is stuck on anybody, seed ${seed}`, () => {
  const real = Math.random; Math.random = dice(seed);
  try {
    const { r, step } = bunker(), people = Object.values(r.people), was = new Map(people.map((p) => [p, []])), stuck = new Map();
    let worst = [0], trips = 0, most = 0;
    for (let n = 0; n < 30 * 60 * 15; n++) {
      step();
      if (n % 15) continue; // once a second
      const on = people.filter((p) => r.onTrip(p)).length;
      most = Math.max(most, on); trips += on;
      for (const p of people) {
        const h = was.get(p), o = p.order, goal = goalCell(r.world, o.x, o.z, o.y);
        h.push({ x: p.x, z: p.z }); if (h.length > 6) h.shift();
        const held = dist(p, o) > 1.2 && dist(p, goal) > 0.6 && !p.climb && h.length === 6 && dist(p, h[0]) < 0.5
          && [...people, r.player].some((q) => q !== p && Math.abs(q.y - p.y) < 1 && dist(p, q) < 1.1);
        stuck.set(p, held ? (stuck.get(p) || 0) + 1 : 0);
        if (stuck.get(p) > worst[0]) worst = [stuck.get(p), p.cast, p.x.toFixed(1), p.z.toFixed(1)];
      }
    }
    console.log(`longest: ${worst.join(' ')}, on a trip: ${(trips / 1800).toFixed(1)} on average, ${most} at most`);
    assert.ok(worst[0] <= 5, `stuck: ${worst.join(' ')}`);
    assert.ok(most <= STORY.TRIPS, `${most} on a trip at once`);
    assert.ok(trips > 600, 'they still get about');
  } finally { Math.random = real; }
});

test('whoever makes no headway passes the player, who is not moved by it', () => {
  const { w, r } = bunker(), p = r.people.miriam, h = r.player;
  Object.assign(h, { x: p.x + 0.3, y: p.y, z: p.z });
  const at = [p.x, p.z, h.x, h.z];
  p.squeeze = w.time + 1; w.separateEntities();
  assert.deepEqual([p.x, p.z, h.x, h.z], at);
  p.squeeze = 0; w.separateEntities();
  assert.notDeepEqual([p.x, p.z, h.x, h.z], at, 'and is pushed as ever without');
});
```

- [ ] **Step 2: See it fail:** `node --test test/story.wander.test.js`, all three fail (`r.onTrip` does not exist yet)
- [ ] **Step 3: Build it**

```diff
diff --git a/server/story/StoryRunner.js b/server/story/StoryRunner.js
--- a/server/story/StoryRunner.js
+++ b/server/story/StoryRunner.js
@@ -34,3 +34,3 @@ import { goalCell } from '../solids.js';
 
-export const STORY = { REACH: 2.8, TALK: 4, BACK_AFTER: 4, STRAGGLERS: 100, GET_UP: 12, STROLL: 1.35 };
+export const STORY = { REACH: 2.8, TALK: 4, BACK_AFTER: 4, STRAGGLERS: 100, GET_UP: 12, STROLL: 1.35, TRIPS: 2 };
 
@@ -450,2 +450,5 @@ export class StoryRunner {
 
+  // On the way to one of their places elsewhere. Only so many at once, or they all meet in the doorways.
+  onTrip(p) { const o = p.order; return !!p.trip && o?.type === 'post' && !p.nav?.blocked && (p.away || 0) < 60 && dist2(p.x, p.z, o.x, o.z) > 1.2 ** 2; }
+
   // What people do all day: a few steps here, a walk over there, and they stop for a talk.
@@ -461,6 +464,6 @@ export class StoryRunner {
     if ((p.rest -= dt) > 0) return;
-    p.rest = 5 + Math.random() * 11; p.away = 0;
+    p.rest = 5 + Math.random() * 11; p.away = 0; p.trip = false;
     const wanted = g.who === p.cast, haunts = this.story.haunts?.[p.cast] || [];
     let mid = wanted || g.kind === 'hold' ? p.home : { x: p.x, y: p.y, z: p.z };
-    if (!wanted && g.kind !== 'hold' && haunts.length && Math.random() < 0.45) mid = this.at(haunts[Math.floor(Math.random() * haunts.length)]);
+    if (!wanted && g.kind !== 'hold' && haunts.length && Math.random() < 0.45 && Object.values(this.people).filter((q) => this.onTrip(q)).length < STORY.TRIPS) { mid = this.at(haunts[Math.floor(Math.random() * haunts.length)]); p.trip = true; }
     for (let t = 0; t < 8; t++) {
diff --git a/server/humanNav.js b/server/humanNav.js
--- a/server/humanNav.js
+++ b/server/humanNav.js
@@ -9,2 +9,3 @@ import { STOREY, manyFloors, floorsApart, standAt } from './floors.js';
 const CHECK_EVERY = 0.5; // s between looks at whether the straight way is clear
+const SQUEEZE = 1.5; // s without headway, and s of passing through people after that
 const LANE_MAX = 40; // m; further than this a path is planned regardless
@@ -89,2 +90,3 @@ function step(world, h, tx, tz, speed, dt, stop, ty = undefined) {
 
+  if (h.cast) squeeze(world, h, nav);
   const px = h.x, pz = h.z;
@@ -114,2 +116,9 @@ function keepRight(world, h, aim) {
 
+function squeeze(world, h, nav) {
+  const m = nav.mark, now = world.time;
+  if (!m || now - m.seen > 0.5 || Math.hypot(h.x - m.x, h.z - m.z) > 0.6) { nav.mark = { x: h.x, z: h.z, since: now, seen: now }; return; }
+  m.seen = now;
+  if (now - m.since > SQUEEZE) { h.squeeze = now + SQUEEZE; nav.mark = null; }
+}
+
 export function stopWalking(h) { h.waitsFor = null; if (h.nav) { h.nav.path = null; h.nav.goal = null; } }
diff --git a/server/World.js b/server/World.js
--- a/server/World.js
+++ b/server/World.js
@@ -1154,2 +1154,3 @@ export class World {
         if (d2 === 0) { dx = Math.random() - 0.5; dz = Math.random() - 0.5; d = Math.hypot(dx, dz) || 1; }
+        if (a.kind === 'human' && b.kind === 'human' && (a.squeeze > this.time || b.squeeze > this.time)) continue;
         const push = (minDist - d) / 2;
```

- [ ] **Step 4: See it pass:** the same command, 3 pass, "longest" at most 5
- [ ] **Step 5: `npm test`**, all pass
- [ ] **Step 6: CLAUDE.md**, in "Story mode" after "The bunker" (`haunts`, `_live`): at most `STORY.TRIPS` walk to a haunt at once; without headway
  they pass through people (`h.squeeze`), because the openings of the bunker have no door and `_doorwayAt` does not know them; `keepRight` made it worse.
- [ ] **Step 7: Commit** `Story: people do not jam in the openings of the bunker (#43)`, push, `scripts/deploy.sh`

### Task 2: The report

- [ ] After the deploy, mark it solved:

```
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs solve 7xcqo 'At most two people at a time now walk to another part of the bunker, and whoever gets held up squeezes past the others instead of pushing against them.'"
```
