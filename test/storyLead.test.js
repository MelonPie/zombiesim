// The caught zombie is led on poles from the cage beside the gates into the cell of the laboratory (#38).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { Lead } from '../server/story/lead.js';
import { applyDamage } from '../server/combat.js';
import { spawnZombie } from '../server/Zombie.js';

const DT = 1 / 15, story = STORIES[0], DRY = { wanderers: false, migration: false, water: false, populate: false };

function start(state = null) {
  const w = new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) }), saves = [];
  const r = new StoryRunner(w, story, { state, onSave: (s) => saves.push(s) });
  r.spawnPlayer('c1', 'juna');
  const step = (secs, each = () => {}) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); r.tick(DT); for (const h of w.deadHumans) w.humans.delete(h.id); w.events.length = 0; each(); } };
  const put = (p) => Object.assign(r.player, { x: p.x + 0.6, y: p.y, z: p.z });
  return { w, r, saves, step, put };
}
const at = (ch, goal, more = {}) => ({ ...freshState(story), ch, goal, ...more });
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// One of the dead in the cage and the two on their way to it, whatever the story is doing.
function lead({ w, r }) {
  const p = r.at('pen'), z = Object.assign(spawnZombie(w, null, p.x, p.z), { y: p.y, held: true });
  return new Lead(r, z);
}
// Until it is delivered. Returns the seconds that took.
function run(s, l, secs, each = () => {}) {
  for (let t = 0; t < secs; t += DT) {
    s.w.tick(DT); s.r.tick(DT); const done = l.tick(DT); s.w.events.length = 0; each();
    if (done) return t;
  }
  return Infinity;
}

test('they bring it from the cage into the cell, step by step', () => {
  const s = start(at(2, 0)), l = lead(s), z = l.zombie, cell = s.r.at('cell'), phases = [];
  let far = 0, last = { x: z.x, z: z.z }, held = 0;
  const secs = run(s, l, 120, () => {
    far = Math.max(far, flat(z, last)); last = { x: z.x, z: z.z };
    if (phases.at(-1) !== l.phase) phases.push(l.phase);
    if (l.view().front && l.view().back) held += DT;
    assert.ok(!s.w.isSolid(z.x, z.z, false, true, z.y), `in a wall at ${z.x},${z.z}`);
  });
  console.log(`from the cage to the cell: ${secs.toFixed(0)} s`);
  assert.ok(secs < 90, `${secs} s`);
  assert.deepEqual(phases, ['go', 'collar', 'walk', 'cell', 'shut']);
  assert.ok(held > 20, `both on their poles for ${held} s`);
  assert.ok(far < 0.5, `a jump of ${far} m`);
  assert.ok(flat(z, cell) < 0.5 && z.held && s.w.zombies.has(z.id));
  assert.ok(!s.r.lock.cage && !s.r.lock.cell, 'both are shut again');
  for (const id of ['emre', 'henning']) { const p = s.r.people[id]; assert.ok(!p.convoy && !p.ghost && p.x < 34.5); }
});

test('a player who will not move does not hold them up', () => {
  const s = start(at(2, 0)), l = lead(s), y = s.r.at('labdoor').y;
  s.r.player.god = true;
  const secs = run(s, l, 150, () => Object.assign(s.r.player, { x: 31, y, z: -8 }));
  assert.ok(secs < 120, `${secs} s`);
});

test('a crowd in the doorway does not hold them up', () => {
  const s = start(at(2, 0)), l = lead(s), y = s.r.at('labdoor').y;
  const crowd = Object.entries(s.r.people).filter(([id]) => !['emre', 'henning'].includes(id)).map(([, p]) => p);
  const secs = run(s, l, 150, () => crowd.forEach((p, i) => { p.order = { type: 'post', x: 30.75 + (i % 3 - 1) * 0.8, y, z: -7.75 + (Math.floor(i / 3) - 1) * 0.8 }; }));
  assert.ok(secs < 120, `${secs} s`);
});

test('somebody who cannot get on at all is put further along the way', () => {
  const s = start(at(2, 0)), l = lead(s), emre = s.r.people.emre;
  let pin = null, held = 0; // from the middle of the walk on he does not come off his spot for 20 s
  const secs = run(s, l, 150, () => {
    if (l.phase !== 'walk' || held > 20) return;
    if (!pin && emre.z < 2) pin = { x: emre.x, z: emre.z };
    if (pin && flat(emre, pin) < 0.6) { held += DT; Object.assign(emre, pin); }
  });
  assert.ok(held > 10 && held < 20, `held for ${held} s`);
  assert.ok(secs < 120, `${secs} s`);
});

test('one of them is knocked down: the other waits, and on they go', () => {
  const s = start(at(2, 0)), l = lead(s), z = l.zombie;
  run(s, l, 25);
  assert.equal(l.phase, 'walk');
  s.r.people.henning.knocked = true; run(s, l, 1);
  const was = { x: z.x, z: z.z };
  run(s, l, 5); assert.ok(flat(z, was) < 0.1, 'it stands still');
  assert.ok(run(s, l, 100) < 90);
});

test('nobody can hurt it on the poles, and it hurts nobody', () => {
  const s = start(at(2, 0)), l = lead(s), z = l.zombie;
  const hp = s.r.people.emre.hp;
  run(s, l, 30);
  applyDamage(z, 1e6); assert.ok(z.hp > 0);
  assert.equal(s.r.people.emre.hp, hp);
});

test('the bars of the cage do not come down on a player inside, and shut once they are out', () => {
  const s = start(at(2, 0)), l = lead(s), pen = s.r.at('pen');
  run(s, l, 100, () => Object.assign(s.r.player, { x: pen.x, y: pen.y, z: pen.z }));
  assert.ok(s.r.lock.cage, 'still open');
  s.put(s.r.at('levers')); s.step(1);
  assert.ok(!s.r.lock.cage);
  assert.ok(!s.r.lift.shaft, 'the lid of the old shaft has nothing to do with it');
});
