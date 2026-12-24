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

test('only a walk to a haunt counts: not what the story orders instead, nor leading the zombie', () => {
  const { r } = bunker(), p = r.people.miriam, far = { type: 'post', x: p.x + 9, y: p.y, z: p.z, calm: true };
  p.order = { ...far, trip: true };
  assert.ok(r.onTrip(p));
  p.convoy = true;
  assert.ok(!r.onTrip(p), 'leads the zombie');
  p.convoy = false; p.order = far;
  assert.ok(!r.onTrip(p), 'sent somewhere by the story');
});
