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
