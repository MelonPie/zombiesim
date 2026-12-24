// The shutter in the doorway of the laboratory (#40): Pavel has shut it by the time the amplifier
// comes home, and nobody gets past him before he has been talked to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { findHumanPath } from '../server/path.js';
import { SHUTTER } from '../server/story/dressing.js';

const DT = 1 / 15, story = STORIES[0], ch = story.chapters.findIndex((c) => c.id === 'hear');
const nth = (id) => story.chapters[ch].goals.findIndex((g) => g.id === id);
const FLAGS = { power: true, fused: true, lure: true, subject: true, delivered: true, clinicrun: true, fed: true, off: true, decided: true };

function start(goal, more = {}) {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) }), saves = [];
  const r = new StoryRunner(w, story, { state: { ...freshState(story), ch, goal: nth(goal), flags: { ...FLAGS }, ...more }, onSave: (s) => saves.push(s) });
  r.spawnPlayer('c1', 'juna'); r.player.god = true;
  const heard = [];
  const step = (secs, each = () => {}) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); r.tick(DT); heard.push(...w.events); w.events.length = 0; each(); } };
  const put = (p) => Object.assign(r.player, { x: p.x, y: p.y, z: p.z });
  return { w, r, saves, step, put, heard };
}
const pieces = (w) => [...w.structures.values()].filter((s) => s.shutter === 'lab');
const isShut = (w) => { const p = pieces(w); assert.equal(p.length, 2); return p.every((s) => !s.walk && !s.open); };
const inLab = (r, p) => Math.abs(p.y - r.at('lab').y) < 1 && p.x > 17 && p.z < SHUTTER.z;
const outside = (r) => { const d = r.at('labdoor'); return { x: d.x, y: d.y, z: -5.75 }; };
const wayIn = (w, r) => findHumanPath(w, outside(r), r.at('lab').x, r.at('lab').z, r.at('lab').y).done;
const atDoor = (r) => { const p = r.people.pavel; return Math.abs(p.x - 31) < 1 && p.z > SHUTTER.z && p.z < SHUTTER.z + 2; };

test('the shutter is up through the whole story, except while Pavel blocks the way', () => {
  for (const [c, chapter] of story.chapters.entries()) for (const [goal, g] of chapter.goals.entries()) {
    const { w, r } = start('edda', { ch: c, goal });
    if (r.goal !== g) continue; // left out with these flags
    assert.equal(isShut(w), c === ch && ['back', 'pavel'].includes(g.id), `${chapter.id}/${g.id}`);
  }
});

test('with the amplifier in the bag it comes down, Pavel before it and Edda behind it', () => {
  const { w, r, step, put, heard } = start('booth');
  assert.ok(!isShut(w) && wayIn(w, r));
  step(20);
  const at = (p, place) => Object.assign(p, r.spot(place));
  at(r.people.pavel, 'store'); at(r.people.edda, 'hatch'); at(r.people.lena, 'lab'); // whoever else is in there is not locked in
  put(r.at('clinicroom')); w.zombies.clear();
  r.handle(r.player, { action: 'use', id: 'booth' }); step(2.2);
  assert.equal(r.goal.id, 'back');
  assert.ok(isShut(w) && !wayIn(w, r));
  assert.ok(atDoor(r), 'Pavel');
  assert.ok(inLab(r, r.people.edda), 'Edda');
  assert.ok(!inLab(r, r.people.lena), 'Lena');
  assert.ok(heard.some((e) => e.kind === 'doorToggle' && e.open === false && Math.abs(e.z - SHUTTER.z) < 1));
});

test('Pavel does not stroll and Edda stays in, however long it takes, also after a word with him', () => {
  for (const goal of ['back', 'pavel']) {
    const { r, step, put } = start(goal);
    const p = r.people.pavel, look = () => { assert.ok(atDoor(r), `Pavel at ${p.x}, ${p.z}`); assert.ok(inLab(r, r.people.edda), 'Edda'); };
    assert.equal(r.goal.id, goal);
    step(150, look);
    if (goal === 'back') continue; // walking up to him ends that one
    put(outside(r)); r.handle(r.player, { action: 'talk', id: 'pavel' }); step(1); r.handle(r.player, { action: 'leave' });
    Object.assign(p, { x: p.x - 2 }); step(8); step(100, look); // pushed away, he walks back
  }
});

test('bringing the amplifier ends in front of the shutter, and says what to do', () => {
  const { w, r, step, put } = start('back');
  put(outside(r)); step(0.2);
  assert.equal(r.goal.id, 'pavel'); assert.ok(isShut(w));
  assert.match(r.view().goal.text, /shut the laboratory/);
});

for (const [name, answers, next] of [['it ends today', [0, 0], 'close'], ['two more', [1, 0], 'silence'], ['trust me', [2], 'silence']]) {
  test(`every answer opens it: ${name}`, () => {
    const { w, r, step, put, heard } = start('pavel');
    put(outside(r)); r.handle(r.player, { action: 'talk', id: 'pavel' });
    for (const n of answers) { assert.ok(isShut(w)); r.handle(r.player, { action: 'answer', n }); }
    step(0.2);
    assert.equal(r.goal.id, next);
    assert.ok(!isShut(w) && wayIn(w, r));
    assert.ok(heard.some((e) => e.kind === 'doorToggle' && e.open === true));
  });
}

test('after dying in front of it, it is shut again with everybody in place', () => {
  const { w, r } = start('pavel');
  Object.assign(r.people.edda, r.spot('hatch')); r.restore(); r.respawn('c1');
  assert.ok(isShut(w) && atDoor(r) && inLab(r, r.people.edda) && !inLab(r, r.player));
});
