// Story mode: the story files lead somewhere, and its world can be walked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES, check } from '../shared/stories/index.js';
import { generateStoryWorld, placeXYZ } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { findHumanPath } from '../server/path.js';
import { bodyOpenAt } from '../server/combat.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false };

test('every story is sound: nothing in it leads nowhere', () => {
  for (const s of STORIES) assert.deepEqual(check(s), [], s.id);
});

test('every place can be stood on and reached on foot from the table', () => {
  for (const s of STORIES) {
    const layout = generateStoryWorld(s.seed), w = new World(s.seed, { ...DRY, layout });
    for (const d of w.doors.values()) d.open = true;
    // far corners in two legs: one search reaches 70 m
    const hub = placeXYZ(layout, s.places.yard);
    for (const [id, p] of Object.entries(s.places)) {
      const at = placeXYZ(layout, p);
      assert.ok(bodyOpenAt(w, at.x, at.z, false, at.y), `${id} is blocked`);
      assert.ok(findHumanPath(w, { ...hub }, at.x, at.z, at.y).done, `no way from the yard to ${id}`);
    }
    assert.ok(findHumanPath(w, placeXYZ(layout, s.places.table), hub.x, hub.z, hub.y).done, 'out of the silo');
  }
});

// ---- the runner ----
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { Trial, PITCH } from '../server/story/trials.js';
import { applyDamage } from '../server/combat.js';
import { spawnZombie } from '../server/Zombie.js';
const DT = 1 / 15, story = STORIES[0];

function start(state = null) {
  const w = new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) }), saves = [];
  const r = new StoryRunner(w, story, { state, onSave: (s) => saves.push(s) });
  r.spawnPlayer('c1', 'juna');
  const step = (secs) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); r.tick(DT); for (const h of w.deadHumans) w.humans.delete(h.id); w.events.length = 0; } };
  const put = (p) => Object.assign(r.player, { x: p.x + 0.6, y: p.y, z: p.z });
  return { w, r, saves, step, put };
}
const at = (ch, goal, more = {}) => ({ ...freshState(story), ch, goal, ...more });

test('goals come one after the other, and walking away from a conversation leaves it open', () => {
  const { r, step, put } = start();
  assert.equal(r.goal.id, 'miriam');
  r.handle(r.player, { action: 'talk', id: 'miriam' });
  assert.equal(r.talk, null, 'too far away');
  put(r.people.miriam);
  r.handle(r.player, { action: 'talk', id: 'miriam' });
  r.handle(r.player, { action: 'answer', n: 0 });
  assert.equal(r.talk.node, 'night2');
  put(r.at('bunk')); step(0.2);
  assert.equal(r.talk, null); assert.equal(r.goal.id, 'miriam', 'still to do');
  put(r.people.miriam);
  r.handle(r.player, { action: 'talk', id: 'miriam' }); r.handle(r.player, { action: 'answer', n: 1 });
  assert.equal(r.goal.id, 'henning');
});

test('a choice taken back halfway has no effect', () => {
  const { r, put } = start(at(4, 3));
  put(r.people.pavel);
  r.handle(r.player, { action: 'talk', id: 'pavel' }); r.handle(r.player, { action: 'answer', n: 0 });
  r.handle(r.player, { action: 'leave' });
  assert.ok(!r.state.flags.stopped);
});

test('the needed item is asked for and used up', () => {
  const { r, w, step, put } = start(at(0, 2));
  put(r.at('tooldesk'));
  r.handle(r.player, { action: 'use', id: 'beltbox' }); step(1);
  r.handle(r.player, { action: 'release' }); step(1);
  assert.equal(r.goal.id, 'belt', 'let go too early');
  r.handle(r.player, { action: 'use', id: 'beltbox' }); step(1.8);
  assert.equal(r.goal.id, 'fit'); assert.equal(r.state.bag.belt, 1);
  put(r.at('engine'));
  r.handle(r.player, { action: 'use', id: 'deadengine' }); step(2.3);
  assert.ok(r.state.flags.power && !r.state.bag.belt);
  assert.ok([...w.structures.values()].some((s) => s.type === 'generator'), 'and the lights have something to burn on');
});

test('three things fit, and one is enough to go on', () => {
  const full = start(at(1, 1));
  for (const id of ['garagefuse', 'garagediesel', 'bakerysack']) { const { r, put, step } = full; put(r.at(story.objects[id].at)); for (const z of [...full.w.zombies.keys()]) full.w.zombies.delete(z); r.handle(r.player, { action: 'use', id }); step(1.7); }
  assert.equal(full.r.goal.id, 'home');
  const one = start(at(1, 1));
  for (const z of [...one.w.zombies.keys()]) one.w.zombies.delete(z);
  one.put(one.r.at('bakery')); one.r.handle(one.r.player, { action: 'use', id: 'bakerysack' }); one.step(1.3);
  assert.equal(one.r.goal.id, 'loot');
  one.put(one.r.at('yard')); one.step(0.2);
  assert.notEqual(one.r.goal.id, 'loot');
});

test('death in a siege: back at the last goal with the same things and the whole yard', () => {
  const first = start(at(3, 0));
  first.put(first.r.people.miriam);
  first.r.handle(first.r.player, { action: 'talk', id: 'miriam' }); first.r.handle(first.r.player, { action: 'answer', n: 1 });
  const { r, w, step } = first;
  assert.equal(r.goal.id, 'hold');
  const bullets = () => r.player.belt.filter((s) => s?.id === 'bullet').reduce((n, s) => n + s.qty, 0);
  const had = bullets(), walls = [...w.structures.values()].filter((s) => s.type === 'wall').length;
  step(12);
  for (const s of [...w.structures.values()].filter((x) => x.type === 'wall').slice(0, 9)) w.structures.delete(s.id);
  r.player.belt[0] = null;
  applyDamage(r.player, 1e6);
  step(6);
  assert.equal(r.goal.id, 'hold'); assert.ok(!r.player.dead && w.humans.has(r.player.id));
  assert.equal(bullets(), had);
  assert.equal([...w.structures.values()].filter((s) => s.type === 'wall').length, walls);
  assert.equal(r.waves.i, 0);
});

test('a checkpoint is plain JSON and brings everything back', () => {
  const a = start(at(5, 0, { flags: { power: true, subject: true, alltrials: true }, bag: { recorder: 1, coil: 1 }, notes: ['x'] }));
  a.r.begin();
  const b = start(JSON.parse(JSON.stringify(a.saves.at(-1))));
  assert.equal(b.r.goal.id, 'listen'); assert.deepEqual(b.r.state.bag, a.r.state.bag); assert.deepEqual(b.r.state.secret, a.r.state.secret);
  assert.ok(b.r.subject?.held);
});

test('named people go down and get up again', () => {
  const { r, w, step } = start(at(3, 1));
  const t = r.people.tilo;
  applyDamage(t, 1e6);
  assert.ok(!t.dead && t.hp === 1 && t.knocked);
  assert.ok(!w.prey().includes(t), 'left alone while down');
  for (const z of [...w.zombies.keys()]) w.zombies.delete(z);
  r.waves.wait = 99; step(13);
  assert.ok(!t.knocked && t.hp > 30 && !t.dead);
});

test('the trials can be solved from their readings alone', () => {
  for (let i = 0; i < 40; i++) {
    const { secret } = freshState(story);
    const calm = (t) => { for (let k = 0; k < 8 * 15; k++) t.tick(DT); };
    const one = new Trial('threshold', secret);
    let hit = null;
    for (let p = PITCH.MIN; p <= PITCH.MAX && !hit; p += 20) { if (/walks to the bars/.test(one.play({ pitch: p, loud: 2, speaker: 'left' }))) hit = p; calm(one); }
    for (const p of hit ? [hit] : []) one.play({ pitch: p, loud: 2, speaker: 'right' });
    assert.ok(one.solved && Math.abs(hit - secret.draw) <= 20, `draw ${secret.draw}, found ${hit}`);
    const two = new Trial('silence', secret);
    two.play({ dark: true, hush: true, loud: 2 }); calm(two); two.play({ dark: true, hush: true, thumper: true, loud: 2 });
    assert.ok(two.solved);
    const three = new Trial('counter', secret);
    for (let p = PITCH.MIN; p <= PITCH.MAX && !three.solved; p += 10) { while (!three.solved && /corner/.test(three.play({ pitch: p, loud: 2 }))) calm(three); calm(three); }
    assert.ok(three.solved && !three.broke, `counter ${secret.counter}`);
  }
});

test('pushed too hard it breaks out, and the trial can be run again', () => {
  const { r, w, step, put } = start(at(2, 2));
  put(r.at('desk'));
  for (let i = 0; i < 12 && !r.trial.broke; i++) r.handle(r.player, { action: 'play', pitch: r.state.secret.draw, loud: 5, speaker: 'left' });
  assert.ok(r.trial.broke); step(0.2);
  const z = r.subject;
  assert.ok(!z.held);
  applyDamage(z, 1e6); step(9);
  assert.ok(r.subject !== z && r.subject.held && !r.trial.broke && !r.trial.solved);
  assert.equal(r.goal.id, 'threshold');
});

test('a lure calls zombies, the repeller keeps them off and wears out', () => {
  const { r, w, step, put } = start(at(3, 1, { tools: { lure: 1, repeller: 1 } }));
  r.waves.wait = 999;
  const yard = r.at('road');
  Object.assign(r.player, { x: yard.x, y: yard.y, z: yard.z, yaw: 0, god: true });
  const z = Object.assign(spawnZombie(w, null, yard.x + 9, yard.z), { y: yard.y, relentless: true });
  r.handle(r.player, { action: 'tool', tool: 'lure' });
  Object.assign(r.player, { x: yard.x - 8 });
  step(8);
  const l = r.tools.lures[0];
  assert.ok(Math.hypot(z.x - l.x, z.z - l.z) < 1.6, 'at the lure, not at the player');
  assert.equal(r.state.tools.lure, 0);
  r.tools.lures = [];
  Object.assign(z, { x: r.player.x + 2, z: r.player.z });
  r.handle(r.player, { action: 'tool', tool: 'repeller' });
  step(3);
  assert.ok(Math.hypot(z.x - r.player.x, z.z - r.player.z) > 5);
  const long = r.tools.repel.until; step(9);
  r.handle(r.player, { action: 'tool', tool: 'repeller' });
  assert.ok(r.tools.repel.until - w.time < 8 * 0.86 && long);
});

// ---- played through, with a player's own means ----
import { Pilot, scripted, play } from '../server/story/pilot.js';
for (const [want, ending] of [['off', 'walkers'], ['loud', 'lighthouse'], ['stay', 'silence']]) {
  test(`played to the end: ${ending}`, async () => {
    const { r } = start();
    const p = await play(r, new Pilot(r, scripted(want)), { limit: 3600 });
    assert.equal(p.ending, ending, `stuck at "${r.goal?.text}"`);
    assert.ok(r.view().ending.lines.length >= 2);
  });
}

import { modelDecider, parsePick, parseTrial, MAX_CALLS } from '../server/story/llmPilot.js';

test('a model answer is read strictly, and nonsense is not an answer', () => {
  assert.deepEqual(parsePick('2|Because he knows.', 3), { pick: 1, why: 'Because he knows.' });
  assert.equal(parsePick('7|too far', 3), null); assert.equal(parsePick('I think we should leave', 3), null);
  assert.deepEqual(parseTrial('pitch=150 loud=2 speaker=right|Closer.', 'trial-threshold'), { trial: { pitch: 150, loud: 2, speaker: 'right' }, why: 'Closer.' });
  assert.equal(parseTrial('lamp=off pen=muffled source=thumper loud=9|x', 'trial-silence').trial.loud, 5);
  assert.equal(parseTrial('louder please', 'trial-counter'), null);
});

test('with a model that never makes sense the story still goes on, within the call limit', async () => {
  const { r } = start();
  const m = await modelDecider(story, { cfg: { leaderModel: 'x' }, ask: async () => ({ ok: true, raw: 'Brains.' }), log: () => {} });
  const p = await play(r, new Pilot(r, m.decide), { limit: 3600 });
  assert.ok(m.calls() <= MAX_CALLS && m.failed() > 0);
  assert.ok(p.ending, `stuck at "${r.goal?.text}"`);
});

test('the second trial says which half is missing', () => {
  const t = new Trial('silence', freshState(story).secret);
  assert.match(t.play({ dark: true, hush: true, thumper: true, loud: 2 }), /Now the speaker/);
  assert.match(t.play({ dark: true, hush: true, loud: 2 }), /through the ground/);
  assert.ok(t.solved);
});
