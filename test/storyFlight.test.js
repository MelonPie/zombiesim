// The escape of "Quiet Hours" (#52, server/story/flight.js): the crowd at the fence, when it breaks in, the
// gates the player raises, the stand of the others and what they call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { FENCE, fence } from '../server/story/dressing.js';
import { applyDamage } from '../server/combat.js';

const story = STORIES[0], DT = 1 / 15;
const quiet = story.chapters.findIndex((c) => c.id === 'quiet'), numberOf = (id) => story.chapters[quiet].goals.findIndex((g) => g.id === id);
const LAST = { off: { power: true, decided: true, off: true, stopped: true }, loud: { power: true, decided: true, loud: true, stopped: true } };

function fleeing(how = 'loud', at = null, goal = 'flee') {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: { ...freshState(story), ch: quiet, goal: numberOf(goal), flags: { ...LAST[how] } } });
  r.spawnPlayer('c1', 'juna'); r.player.god = true;
  const step = (secs, each = () => {}) => { for (let t = 0; t < secs; t += DT) { each(t); w.tick(DT); r.tick(DT); for (const h of w.deadHumans) w.humans.delete(h.id); w.events.length = 0; } };
  const put = (id) => { const p = r.at(id); Object.assign(r.player, { x: p.x, y: p.y, z: p.z, vy: 0 }); };
  const landed = () => { for (let t = 0; t < 90 && r.lift.at !== 'down'; t++) step(1); }; // it waits for whoever walks under it
  if (at) put(at);
  return { w, r, step, put, landed, up: (z) => z.y > r.lift.up - 1 };
}
const pieces = (w) => fence().filter((p, k) => w.structures.has(p.gate ? 'st-gate' : `st-fence${k}`)).length;
const hole = (w) => ![...w.structures.values()].some((s) => s.look === 'chainlink' && s.z === FENCE.z0 && Math.abs(s.x) < 4);
const inside = (z) => z.x > FENCE.x0 && z.x < FENCE.x1 && z.z > FENCE.z0 && z.z < FENCE.z1;

// ---- the crowd, the fence and the break-in ----
test('nobody appears: they come out of the wood and the fence holds', () => {
  const { w, r, step } = fleeing('loud', 'yard'), f = r.flight, h = r.player;
  assert.equal(f.crowd.size, 25);
  for (const z of f.crowd) assert.ok(Math.hypot(z.x - h.x, z.z - h.z) > 20 && z.z < FENCE.z0 && !r.lift.over(z.x, z.z), `${z.x},${z.z}`);
  step(50, () => { for (const z of f.crowd) assert.ok(!inside(z), `inside at ${z.x},${z.z}`); });
  assert.ok(!f.broken); assert.equal(pieces(w), fence().length);
});

test('holes of the siege are mended', () => {
  const { w, r } = fleeing('loud', 'yard', 'siege');
  for (const k of [3, 20, 40, 60, 80]) w.structures.delete(`st-fence${k}`);
  r.complete();
  assert.equal(r.goal.id, 'flee'); assert.equal(pieces(w), fence().length);
});

test('a grenade does not open the fence for them', () => {
  const { w, r, step } = fleeing('loud', 'yard');
  w.structures.delete('st-fence8'); step(0.2);
  assert.ok(!r.flight.broken); assert.equal(pieces(w), fence().length);
});

test('they break in when the player is at the bottom of the lift, or near the levers', () => {
  for (const [how, place] of [['loud', 'hallbelow'], ['off', 'levers']]) {
    const { w, r, step, put, landed, up } = fleeing(how, how === 'off' ? 'fanside' : 'yard');
    step(1); assert.ok(!r.flight.broken && !hole(w));
    put(place); step(0.2);
    assert.ok(r.flight.broken && hole(w), place);
    const riders = r.flight.riders;
    assert.equal(riders.length, 8); assert.ok(riders.every((z) => z.held && r.lift.over(z.x, z.z)));
    assert.equal(r.lift.to, 'down');
    landed(); step(1);
    assert.ok(riders.every((z) => !z.held && !up(z)), 'and off they go');
  }
});

test('whoever stays upstairs gets them after a minute, the lift waits', () => {
  const { r, step, put } = fleeing('loud', 'yard');
  step(61); assert.ok(r.flight.broken); assert.equal(r.flight.riders, null); assert.equal(r.lift.to, 'up');
  put('hallbelow'); step(0.2); assert.equal(r.lift.to, 'down');
});

test('whoever waits below gets them after 25 s', () => {
  const { r, step } = fleeing('off', 'table');
  step(20); assert.ok(!r.flight.broken);
  step(6); assert.ok(r.flight.broken);
});

test('the lift is not the player\'s to use', () => {
  const { r, step, put, landed } = fleeing('loud', 'yard'), press = () => r.handle(r.player, { action: 'use', id: 'lift' });
  Object.assign(r.player, { x: 4.6, z: -14 }); step(0.1); press();
  assert.equal(r.lift.to, 'up'); assert.ok(r.lift.locked && r.message);
  put('hallbelow'); step(0.2); landed(); press(); assert.equal(r.lift.to, 'down');
});

test('the fallen are replaced, up to a total', () => {
  const { r, step, up } = fleeing('loud', 'levers'), f = r.flight, alive = () => [...f.crowd].filter((z) => z.hp > 0).length;
  let next = 0;
  step(200, (t) => {
    assert.ok(alive() <= 25);
    if (t >= next) { next = t + 1; for (const z of f.crowd) if (!up(z) && !z.held) applyDamage(z, 1e6); }
  });
  assert.equal(f.came, 60); assert.ok(alive() < 25);
});

test('in the caves nobody follows from above and the shaft opens', () => {
  const { r, step, put, up } = fleeing('loud', 'levers'), f = r.flight, above = () => [...f.crowd].filter(up).length;
  step(3); assert.ok(!r.lift.open && above() > 0);
  put('ramp'); step(0.5);
  assert.ok(f.through && r.lift.open); assert.equal(above(), 0);
  const came = f.came; step(20); assert.equal(f.came, came);
});
