// Nobody hangs at the corners of the bunker (#17): between the wells of the two stairs, or in the
// doorway of the fan room, which is hardly wider than a body.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner } from '../server/story/StoryRunner.js';
import { spawnZombie } from '../server/Zombie.js';
import { chaseMove } from '../server/path.js';

const DT = 1 / 15, STILL = 3, story = STORIES[0];
function start() {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: null, onSave() {} });
  r.spawnPlayer('c1', 'juna');
  w.zombies.clear();
  return { w, r };
}

// Ticks until `e` is at `to`. Says where it stood still for too long, or that it never came.
function walk(e, to, tick, max = 80) {
  let x = e.x, z = e.z, still = 0;
  for (let t = 0; t < max; t += DT) {
    tick();
    if (Math.hypot(e.x - to.x, e.z - to.z) < 1.5 && Math.abs(e.y - to.y) < 1.5) return null;
    if (Math.hypot(e.x - x, e.z - z) > 0.4) { x = e.x; z = e.z; still = 0; } else if ((still += DT) > STILL) return `stands at ${[e.x, e.y, e.z].map((v) => v.toFixed(2))}`;
  }
  return `not there after ${max} s`;
}

test('Tilo gets from anywhere below to the yard without hanging on the way', () => {
  const bad = [];
  for (const from of ['camp', 'table', 'kitchen', 'corner', 'hallwest', 'halleast', 'ringeast', 'medbay', 'fans']) {
    const { w, r } = start(), tilo = r.people.tilo, to = r.at('yard');
    Object.assign(tilo, r.spot(from), { nav: null });
    const hung = walk(tilo, to, () => { tilo.order = { type: 'post', ...to }; w.tick(DT); });
    if (hung) bad.push(`${from}: ${hung}`);
  }
  assert.deepEqual(bad, []);
});

test('the dead get up and down the same stairs', () => {
  const { w, r } = start(), bad = [];
  for (const [from, to] of [['table', 'yard'], ['ringeast', 'yard'], ['hatch', 'ringeast'], ['hatch', 'table']]) {
    const a = r.at(from), b = r.at(to), z = Object.assign(spawnZombie(w, null, a.x, a.z), { y: a.y });
    const hung = walk(z, b, () => { w.time += DT; w.pathBudget = 3; chaseMove(w, z, b, DT); w.groundEntity(z); });
    if (hung) bad.push(`${from} to ${to}: ${hung}`);
    w.zombies.delete(z.id);
  }
  assert.deepEqual(bad, []);
});
