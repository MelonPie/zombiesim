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
  s.r.player.god = true; // it bites whoever stands in there with it (#50)
  run(s, l, 100, () => Object.assign(s.r.player, { x: pen.x, y: pen.y, z: pen.z }));
  assert.ok(s.r.lock.cage, 'still open');
  s.put(s.r.at('levers')); s.step(1);
  assert.ok(!s.r.lock.cage);
  assert.ok(!s.r.lift.shaft, 'the lid of the old shaft has nothing to do with it');
});

// ---- in the story ----
const chained = (w) => [...w.zombies.values()].filter((z) => z.held);
function caught(s) {
  const p = s.r.at('pen'), z = Object.assign(spawnZombie(s.w, null, p.x, p.z), { y: p.y, lane: true });
  s.step(0.2);
  return z;
}

test('the one that was caught is the one in the cell', () => {
  const s = start(at(2, 1)), { r, step, put, saves } = s, z = caught(s), desk = () => r.view().objects.find((o) => o.id === 'trialdesk');
  assert.equal(r.goal.id, 'threshold');
  assert.equal(r.subject.id, z.id); assert.ok(r.lead);
  assert.equal(r.view().goal.text, 'Emre and Henning are bringing it to the laboratory');
  assert.ok(Math.hypot(r.view().goal.at.x - z.x, r.view().goal.at.z - z.z) < 0.2, 'the marker is on it');
  assert.equal(r.view().subject, undefined); assert.equal(r.view().lead.zombie, z.id);
  put(r.at('desk')); step(0.1);
  assert.ok(!desk().on && desk().look === 'deskoff');
  r.handle(r.player, { action: 'play', pitch: 100, loud: 5, speaker: 'left' });
  assert.equal(r.trial.log.length, 0, 'the desk waits'); assert.equal(r.view().trial, null);
  step(100);
  assert.equal(r.lead, null); assert.ok(r.state.flags.delivered && saves.at(-1).flags.delivered);
  assert.equal(r.view().subject, z.id); assert.equal(r.view().lead, undefined);
  assert.ok(r.view().trial && desk().on);
  assert.equal(r.view().goal.text, story.chapters[2].goals[2].text);
});

test('they wait at the cage while one works the levers, also after a word with the player', () => {
  const { r, step, put } = start(at(2, 1));
  const there = () => { for (const id of ['emre', 'henning']) { const p = r.people[id]; assert.ok(p.x < 6 && Math.hypot(p.x - 4.75, p.z - 13.5) < 1.6, `${id} at ${p.x},${p.z}`); } };
  step(60); there();
  put(r.people.emre); r.handle(r.player, { action: 'talk', id: 'emre' }); step(1); r.handle(r.player, { action: 'leave' });
  step(40); there();
});

test('a save from the middle of the walk begins it again, with one zombie', () => {
  const a = start(at(2, 1)); caught(a); a.step(10);
  assert.ok(a.r.lead);
  const { r, w, step } = start(JSON.parse(JSON.stringify(a.saves.at(-1))));
  assert.ok(r.lead); assert.equal(chained(w).length, 1);
  step(100); assert.ok(r.state.flags.delivered); assert.equal(chained(w).length, 1);
});

test('dead during the walk: it begins again at the cage, with one zombie', () => {
  const s = start(at(2, 1)), { r, w, step } = s; caught(s); step(15);
  applyDamage(r.player, 1e6); step(6);
  assert.ok(!r.player.dead && r.lead); assert.equal(chained(w).length, 1);
  assert.ok(r.subject.x > 5 && r.subject.z > 10, 'back in the cage');
  step(100); assert.ok(r.state.flags.delivered && r.subject.x > 35);
});

test('whoever is past the first trial has it in the cell at once', () => {
  for (const [ch, goal] of [[2, 3], [3, 0], [4, 4]]) {
    const { r } = start(at(ch, goal, { flags: { power: true, subject: true } }));
    assert.equal(r.lead, null); assert.ok(r.subject.x > 35, `${ch}/${goal}`);
  }
});

test('the door does not shut the player in', () => {
  const s = start(at(2, 1)), { r, step, put } = s; caught(s); r.player.god = true;
  for (let i = 0; i < 100 && r.lead.phase !== 'cell'; i++) step(1);
  const y = r.at('cell').y;
  step(20, () => Object.assign(r.player, { x: 38, y, z: -18.5 }));
  assert.ok(r.lock.cell && r.lead); assert.match(r.message.text, /out of the cell/);
  put(r.at('lab')); step(5); assert.ok(!r.lock.cell && !r.lead);
});

test('somebody at the bars outside the cell does not keep its door open (#40)', () => {
  const { r } = start(at(2, 0)), e = r.people.edda, y = r.at('cell').y, inside = (x, z) => { Object.assign(e, { x, y, z }); return r.lock.inside('cell'); };
  for (const [x, z] of [[36.5, -15.6], [34.6, -15.7], [33.8, -18]]) assert.ok(!inside(x, z), `outside at ${x}, ${z}`);
  for (const [x, z] of [[37.25, -17.75], [36.5, -16.5], [38.5, -19.5], [35, -18], [34.5, -17.5]]) assert.ok(inside(x, z), `in it or under the door at ${x}, ${z}`);
});

test('called off in the middle of it: the zombie is gone and both are free', () => {
  const s = start(at(2, 1)), { r, w, step } = s, z = caught(s); step(20);
  assert.ok(r.lead);
  r.effects([{ set: 'stopped' }]);
  assert.ok(!r.lead && !w.zombies.has(z.id) && !r.people.emre.convoy && !r.people.henning.convoy);
  step(3); assert.ok(!r.lock.cage && !r.lock.cell);
});

for (const [ch, goal] of [[2, 2], [4, 4], [4, 5]]) test(`it breaks out through the door, and the next one is brought (${story.chapters[ch].goals[goal].id})`, () => {
  const { r, w, step, put } = start(at(ch, goal, { flags: { power: true, subject: true, delivered: true } }));
  put(r.at('desk')); r.player.god = true;
  const kind = r.trial.kind, z = r.subject;
  for (let i = 0; i < 20 && !r.trial.broke; i++) r.handle(r.player, { action: 'play', pitch: r.state.secret.draw, loud: 5, speaker: 'left' });
  assert.ok(r.trial.broke);
  const was = { x: z.x, z: z.z }; step(0.05);
  assert.ok(!z.held && r.lock.cell, 'the door is open'); assert.ok(flat(z, was) < 0.5, 'and it walks through it');
  step(6); assert.ok(z.x < 34.5, `it came out by itself: ${z.x},${z.z}`);
  r.people.emre.knocked = true;
  applyDamage(z, 1e6); step(3);
  assert.ok(r.lead); assert.match(r.view().goal.text, /fetching another one/);
  assert.ok(r.objects().find((o) => o.id === 'trialdesk').on, 'the desk stays lit (#37)');
  let secs = 0; while (r.lead && secs < 150) { step(1); secs++; }
  console.log(`the next one after ${secs + 3} s`);
  assert.ok(!r.lead && r.subject !== z && r.subject.held && r.subject.x > 35);
  step(0.2); assert.ok(!r.lock.cell && !r.lock.cage);
  assert.ok(!r.trial.broke && !r.trial.solved && r.trial.log.length === 0 && r.trial.kind === kind);
  assert.equal(chained(w).length, 1);
});

test('the next one is brought even when the two are far away on another floor', () => {
  const { r, step, put } = start(at(2, 2, { flags: { power: true, subject: true, delivered: true } }));
  put(r.at('desk')); r.player.god = true;
  const yard = r.at('yard'), up = r.at('families');
  Object.assign(r.people.emre, { ...yard }); Object.assign(r.people.henning, { ...up });
  r.trial.broke = true; step(0.1); applyDamage(r.subject, 1e6); step(3);
  assert.ok(r.lead);
  let secs = 0; while (r.lead && secs < 180) { step(1); secs++; }
  assert.ok(!r.lead, `${secs} s, ${JSON.stringify([r.lead?.phase, r.people.emre.x, r.people.emre.y, r.people.emre.z])}`);
});
