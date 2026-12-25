// Whoever runs into the led zombie or into the dead of the caves gets bitten (#50, report s3eld).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { GATES } from '../server/story/dressing.js';
import { spawnZombie } from '../server/Zombie.js';
import { ZOMBIE } from '../shared/constants.js';

const DT = 1 / 15, story = STORIES[0], BITE = ZOMBIE.ATTACK_DAMAGE;

function start(goal = 1, flags = {}) {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: { ...freshState(story), ch: 2, goal, flags: { power: true, ...flags } }, onSave() {} });
  r.spawnPlayer('c1', 'juna');
  const hits = []; // the times the player was bitten at
  const step = (secs, each = () => {}) => {
    for (let t = 0; t < secs - 1e-9; t += DT) {
      each(); w.tick(DT); r.tick(DT);
      for (const h of w.deadHumans) w.humans.delete(h.id);
      for (const e of w.events) if (e.kind === 'hit' && e.target === r.player?.id) hits.push(w.time);
      w.events.length = 0;
    }
  };
  return { w, r, step, hits };
}
// On the way to the laboratory, in the middle of the walk, the player out of the way.
function walking() {
  const s = start(), p = s.r.at('pen');
  Object.assign(spawnZombie(s.w, null, p.x, p.z), { y: p.y, lane: true });
  s.step(0.2);
  for (let i = 0; i < 60 && s.r.lead.phase !== 'walk'; i++) s.step(1);
  s.step(6);
  assert.equal(s.r.lead.phase, 'walk');
  return s;
}
const beside = (h, z, d) => { const a = (z.yaw || 0) + Math.PI / 2; return Object.assign(h, { x: z.x + Math.sin(a) * d, y: z.y, z: z.z + Math.cos(a) * d, vy: 0 }); };
const stay = (h) => { const { x, y, z } = h; return () => Object.assign(h, { x, y, z }); };

test('running into it on the walk hurts, once per cooldown', () => {
  const { r, step, hits } = walking(), h = r.player, z = r.subject, hp = h.hp;
  step(3.5, () => beside(h, z, 0.8));
  assert.ok(hits.length >= 3 && hits.length <= 4, `${hits.length} bites`);
  assert.equal(h.hp, hp - hits.length * BITE);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= ZOMBIE.ATTACK_COOLDOWN - 1e-6);
});

test('whoever stands still in its way is hurt as well, and the walk goes on', () => {
  const { r, step, hits } = walking(), h = r.player, f = r.people.emre, people = ['emre', 'henning'].map((id) => r.people[id]), was = people.map((p) => p.hp);
  Object.assign(h, { x: f.x, y: f.y, z: f.z }); // it comes along the trail Emre leaves
  step(4, stay(h));
  assert.ok(hits.length > 0);
  assert.ok(r.subject.held && r.lead);
  h.god = true;
  step(100, stay(h));
  assert.ok(r.state.flags.delivered && r.subject.x > 35);
  assert.deepEqual(people.map((p) => p.hp), was);
});

test('walking along at 1.5 m does not hurt', () => {
  const { r, step, hits } = walking();
  step(8, () => beside(r.player, r.subject, 1.5));
  assert.equal(hits.length, 0);
});

test('it can kill, and then the walk begins again at the cage', () => {
  const { r, step } = walking(), first = r.player;
  first.hp = BITE;
  step(1, () => { if (!first.dead) beside(first, r.subject, 0.8); });
  assert.ok(first.dead);
  step(6);
  assert.ok(!r.player.dead && r.lead);
  assert.ok(r.subject.x > 5 && r.subject.z > 10, 'back in the cage');
  step(100); assert.ok(r.state.flags.delivered);
});

test('nothing bites through the bars of the cell, not even at the slits', () => {
  const { r, step, hits } = start(2, { subject: true, delivered: true }), h = r.player, z = r.subject, { y } = r.at('cell');
  assert.ok(z.held && z.x > 35);
  for (let x = 35; x <= 39; x += 0.1) step(DT, () => { Object.assign(z, { x, y, z: -16.5, attackCd: 0 }); Object.assign(h, { x, y, z: -15.55 }); });
  assert.equal(hits.length, 0);
  // without bars between them it would: the same two, both inside
  step(DT, () => { Object.assign(z, { x: 37, y, z: -17.5, attackCd: 0 }); Object.assign(h, { x: 37, y, z: -18.4 }); });
  assert.equal(hits.length, 1);
});

test('nothing bites through the bars of the cage or a shut gate, and through an open one it does', () => {
  const { w, r, step, hits } = start(0), h = r.player, { y } = r.at('pen');
  for (const at of [6.5, GATES.inner, GATES.outer]) for (let s = 11.4; s <= 14.6; s += 0.1) {
    const z = Object.assign(spawnZombie(w, null, at + 0.37, s), { y, lane: true });
    step(DT, () => Object.assign(h, { x: at - 0.37, y, z: s }));
    w.zombies.delete(z.id);
  }
  assert.equal(hits.length, 0);
  r.lock.outer = true; r.lock.apply();
  Object.assign(spawnZombie(w, null, GATES.outer + 0.37, 13), { y, lane: true });
  step(DT, () => Object.assign(h, { x: GATES.outer - 0.37, y, z: 13 }));
  assert.equal(hits.length, 1);
});

test('one of the caves hurts whoever touches it, and still hunts nobody', () => {
  const { w, r, step, hits } = start(0), h = r.player, z = [...w.zombies.values()].find((q) => q.cave);
  const alone = (d) => () => { for (const q of w.zombies.values()) if (q !== z) w.zombies.delete(q.id); beside(h, z, d); };
  step(5, alone(2.5));
  assert.equal(hits.length, 0);
  assert.ok(z.cave && !z.target);
  step(2.5, alone(0.8));
  assert.ok(hits.length >= 2 && hits.length <= 3, `${hits.length} bites`);
  assert.ok(z.cave && !z.target, 'and does not come after them');
});

test('a floor above it one is safe', () => {
  const { w, r, step, hits } = start(0), z = [...w.zombies.values()].find((q) => q.cave);
  step(DT * 3, () => Object.assign(r.player, { x: z.x + 0.5, y: z.y + 3, z: z.z, vy: 0 }));
  assert.equal(hits.length, 0);
});

test('those on the lift in the flight do not bite before they get off', () => {
  const { w, r, step, hits } = start(0), h = r.player, { x, y, z } = r.at('yard');
  const rider = Object.assign(spawnZombie(w, null, x, z), { y, held: true });
  step(2, () => { Object.assign(rider, { x, y, z }); Object.assign(h, { x: x + 0.8, y, z }); });
  assert.equal(hits.length, 0);
});
