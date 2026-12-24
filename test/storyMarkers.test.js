// Looking for the hum (#42): each machine has a marker of its own until it has been listened to,
// and the markers never lie on top of each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { story as page } from './storySpeaker.js';
import * as THREE from 'three';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';

const story = STORIES[0], ch = story.chapters.findIndex((c) => c.id === 'hum');
const ALL = ['Generator', 'Water pumps', 'Air fans'];

function start(state = { ...freshState(story), ch, goal: 0, bag: { recorder: 1 }, flags: { power: true, subject: true, delivered: true } }) {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) }), saves = [];
  const r = new StoryRunner(w, story, { state, onSave: (s) => saves.push(s) });
  r.spawnPlayer('c1', 'juna');
  return { r, saves };
}
const names = (r) => r.view().goal.marks?.map((m) => m.name);

test('a marker on each of the three machines, and none on what has been listened to', () => {
  const { r } = start();
  assert.deepEqual(names(r), ALL);
  for (const m of r.view().goal.marks) assert.deepEqual(Object.keys(m).sort(), ['name', 'x', 'y', 'z'], 'nothing tells them apart but name and place');
  assert.equal(r.view().goal.n, 0); assert.equal(r.view().goal.of, 3);
  r.used('listenpumps');
  assert.deepEqual(names(r), ['Generator', 'Air fans']);
  r.used('listenpumps');
  assert.equal(r.view().goal.n, 1);
});

test('what has been listened to survives death and a reload', () => {
  const { r, saves } = start();
  r.used('listenpumps');
  r.restore(); r.spawnPlayer('c1', 'juna');
  assert.deepEqual(names(r), ['Generator', 'Air fans'], 'after a death');
  assert.ok(saves.length, 'it was saved');
  assert.deepEqual(names(start(saves.at(-1)).r), ['Generator', 'Air fans'], 'after a reload');
});

test('the fans end the search, and only Henning is marked', () => {
  const { r } = start();
  r.used('listenfans');
  const { goal } = r.view(), h = r.people.henning;
  assert.equal(goal.id, 'henning'); assert.equal(goal.marks, undefined);
  assert.ok(Math.hypot(goal.at.x - h.x, goal.at.z - h.z) < 0.2);
});

// The page with the camera at `me`, looking to `to`; what is on the screen, in pixels.
function screen(goal, me, to, [w, h] = [1280, 720]) {
  Object.assign(window, { innerWidth: w, innerHeight: h });
  const s = page(me), cam = s.ui.camera = new THREE.PerspectiveCamera(75, w / h, 0.1, 500);
  cam.position.set(me.x, me.y + 1.6, me.z); cam.lookAt(to.x, me.y + 1.6, to.z); cam.updateMatrixWorld();
  s.ui.view = { goal };
  s.frame();
  return s.ui.markers.filter((m) => !m.classList.contains('hidden')).map((m) => ({ text: m.textContent, x: parseFloat(m.style.left) / 100 * w, y: parseFloat(m.style.top) / 100 * h }));
}
const LINE = 16, wide = (m) => m.text.length * 7.5; // about what 13 px bold takes
function apart(list, w, h) {
  for (const [i, a] of list.entries()) {
    assert.ok(a.x - wide(a) / 2 >= 0 && a.x + wide(a) / 2 <= w && a.y > 0 && a.y < h, `${a.text} leaves the screen at ${a.x}`);
    for (const b of list.slice(i + 1)) assert.ok(Math.abs(a.y - b.y) >= LINE || Math.abs(a.x - b.x) >= (wide(a) + wide(b)) / 2, `${a.text} on ${b.text}`);
  }
}

test('name, distance and floor are on each marker', () => {
  const { r } = start(), me = r.at('lab');
  const list = screen(r.view().goal, me, { x: -20, z: 0 });
  assert.deepEqual(list.map((m) => m.text.replace(/\d+/, 'N')), ALL.map((n) => `◆ ${n} N m`));
  assert.match(screen(r.view().goal, { ...me, y: me.y + 3.5 }, { x: -20, z: 0 })[0].text, /▼$/);
});

test('the markers stay apart and on the screen, wherever one looks', () => {
  const { r } = start(), { goal } = r.view();
  for (const place of ['lab', 'table', 'levers', 'engineside']) for (const size of [[1280, 720], [800, 600], [1920, 1080]]) for (let a = 0; a < 360; a += 5) {
    const me = r.at(place), yaw = a * Math.PI / 180;
    const list = screen(goal, me, { x: me.x + Math.sin(yaw), z: me.z + Math.cos(yaw) }, size);
    assert.ok(list.length >= 2); apart(list, ...size);
  }
});

test('all behind the player: one above the other, always in the same order', () => {
  const { r } = start(), me = r.at('lab'), list = screen(r.view().goal, me, { x: me.x + 10, z: me.z - 4 });
  assert.equal(list.length, 3); apart(list, 1280, 720);
  assert.ok(list[0].y < list[1].y && list[1].y < list[2].y, JSON.stringify(list));
});

test('every other goal keeps its one marker without a name', () => {
  const list = screen({ at: { x: 0, y: 0, z: 20 } }, { x: 0, y: 0, z: 0 }, { x: 0, z: 1 });
  assert.deepEqual(list.map((m) => m.text), ['◆ 20 m']);
  assert.ok(Math.abs(list[0].x - 640) < 1);
});

test('how many have been listened to is below the goal', () => {
  const s = page({ x: 0, y: 0, z: 0 });
  s.ui.view = { chapter: { title: 'The Hum' } };
  s.ui._goal({ kind: 'find', text: 'x', n: 1, of: 3 });
  assert.equal(s.ui.goal.children.at(-1).textContent, '1 of 3');
});
