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

test('they gnaw at the north fence, where it will give way, wherever the player is', () => {
  for (const place of ['yard', 'bunk']) {
    const { r, step } = fleeing('loud', place), f = r.flight;
    step(25);
    const there = [...f.crowd].filter((z) => Math.abs(z.x) < 9 && z.z < FENCE.z0 && z.z > FENCE.z0 - 4).length;
    assert.ok(there > f.crowd.size * 0.8, `${place}: ${there} of ${f.crowd.size}`);
  }
});

test('whoever is outside with them is hunted', () => {
  const { w, r, step } = fleeing('loud', 'yard'), h = r.player;
  Object.assign(h, { x: 0, z: -30 }); step(14);
  assert.ok([...w.zombies.values()].some((z) => Math.hypot(z.x - h.x, z.z - h.z) < 2));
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

// ---- the gates ----
import { findHumanPath } from '../server/path.js';
import { check } from '../shared/stories/index.js';
const pull = (r, what) => r.handle(r.player, { action: 'lock', what });

test('both gates are the player\'s to raise', () => {
  for (const order of [['inner', 'outer'], ['outer', 'inner']]) {
    const { r, step, put } = fleeing('loud', 'yard'), l = r.lock;
    assert.ok(!l.outer && !l.inner && !l.cage);
    put('levers'); step(0.1);
    assert.equal(r.view().lock.flight, true);
    assert.equal(r.view().objects.find((o) => o.id === 'levers').on, true);
    pull(r, 'horn'); assert.ok(!l.horn);
    pull(r, order[0]); assert.ok(l[order[0]] && l.cage && !l.led && !r.flight.gates);
    pull(r, order[0]); assert.ok(l[order[0]], 'it stays up');
    pull(r, order[1]); assert.ok(r.flight.gates);
    assert.equal(r.view().lock, null); assert.equal(r.view().objects.find((o) => o.id === 'levers').on, false);
  }
});

test('the caves wake with the outer gate', () => {
  const { w, r, step } = fleeing('loud', 'levers'), caves = [...w.zombies.values()].filter((z) => z.cave);
  assert.equal(caves.length, 5);
  step(5); pull(r, 'inner'); step(0.2); assert.ok(caves.every((z) => z.cave && !z.relentless));
  pull(r, 'outer'); step(0.1); assert.ok(caves.every((z) => !z.cave && !z.lane && z.relentless));
});

test('text and marker follow what has to be done', () => {
  const { r, step, put } = fleeing('loud', 'yard');
  const now = (text, place) => { step(0.1); const g = r.view().goal, p = r.at(place); assert.equal(g.text, text); assert.ok(Math.hypot(g.at.x - p.x, g.at.y - p.y, g.at.z - p.z) < 0.2, `${text}: not at ${place}`); };
  now('They are through the fence. Down the stairs, to the cave gates', 'hatch');
  put('table'); now('Raise both cave gates', 'levers');
  put('levers'); pull(r, 'outer'); now('Raise both cave gates', 'levers');
  pull(r, 'inner'); now('Run! Through the caves and up the old shaft', 'ramp');
  put('ramp'); now('Run! Through the caves and up the old shaft', 'shafttop');
});

test('dying between the levers: everything is shut again, and one crowd', () => {
  const { w, r, step } = fleeing('loud', 'levers');
  step(3); pull(r, 'outer'); step(1);
  r.player.god = false; applyDamage(r.player, 1e6); step(5);
  assert.equal(r.goal.id, 'flee'); assert.ok(!r.player.dead && !r.lock.outer && !r.lock.inner && !r.lock.cage && !r.lift.open);
  assert.equal(r.flight.came, 25); assert.equal([...w.zombies.values()].filter((z) => z.cave).length, 5); assert.ok(w.zombies.size > 20 && w.zombies.size <= 30, 'some are shot already');
});

test('there is a way out once both are up', () => {
  const { w, r, step } = fleeing('loud', 'levers'), to = r.at('caves3'), way = () => findHumanPath(w, { kind: 'human', ...r.at('levers') }, to.x, to.z, to.y).done;
  assert.ok(!way()); pull(r, 'outer'); assert.ok(!way()); pull(r, 'inner'); step(0.1); assert.ok(way());
});

test('a goal with steps needs a text for each', () => {
  const bad = structuredClone(story); delete bad.chapters[quiet].goals[numberOf('flee')].steps.run;
  assert.deepEqual(check(story), []); assert.equal(check(bad).length, 1);
});

// ---- the others ----
const LINES = (when) => story.calls.filter((c) => c.when === when).map((c) => c.text);

test('the crew runs to the cage and stays there, and follows once the gates are up', () => {
  const { r, step, put } = fleeing('loud', 'yard'), c = r.at('stand'), l = r.at('levers');
  step(40);
  for (const p of Object.values(r.people)) {
    assert.equal(p.order.type, 'post');
    assert.ok(Math.hypot(p.order.x - l.x, p.order.z - l.z) > 1, `${p.cast} stands at the levers`);
    if (!p.knocked) assert.ok(Math.hypot(p.x - c.x, p.z - c.z) < 6 && p.y < r.lift.down + 1.5, `${p.cast} at ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`);
  }
  put('levers'); pull(r, 'inner'); step(0.1); assert.ok(Object.values(r.people).every((p) => p.order.type === 'post'));
  pull(r, 'outer'); step(0.1); assert.ok(Object.values(r.people).every((p) => p.order.type === 'follow'));
});

test('they call, by where the player is', () => {
  const { r, step, put } = fleeing('loud', 'yard'), call = () => r.view().call;
  assert.equal(call(), undefined, 'what was just done is read first');
  step(2.5); const first = call();
  assert.ok(LINES('up').includes(first.text)); assert.equal(r.view().people[first.id].name, first.name);
  assert.equal(r.message.text, `${first.name}: ${first.text}`);
  step(12.5); assert.equal(call().n, first.n + 1); assert.ok(LINES('up').includes(call().text) && call().text !== first.text);
  put('table'); step(0.1); assert.ok(LINES('below').includes(call().text));
  put('levers'); step(0.1); assert.ok(LINES('gates').includes(call().text));
  pull(r, 'outer'); pull(r, 'inner'); step(0.1); assert.equal(call().text, "It's open! Run!");
  const last = call().n; step(15); assert.equal(call().n, last);
  put('yard'); step(1); assert.equal(call().n, last, 'said once, and nothing after it');
});

test('a call after dying counts on, or nobody would hear it', () => {
  const { r, step } = fleeing('loud', 'yard');
  step(2.5); const n = r.view().call.n;
  r.player.god = false; applyDamage(r.player, 1e6); step(8);
  assert.ok(!r.player.dead && r.view().call.n > n);
});

test('a call by nobody or for no moment is found out', () => {
  const bad = structuredClone(story); bad.calls.push({ who: 'nobody', when: 'up', text: 'x' }, { who: 'tilo', when: 'noon', text: 'x' });
  assert.equal(check(bad).length, 2);
});
