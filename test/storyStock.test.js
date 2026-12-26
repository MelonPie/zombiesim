// Story mode has no building, no crafting and no materials (#64). What the containers hold is settled when
// the story is loaded; one with nothing but materials in it is a piece of furniture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld, placeXYZ } from '../shared/worldgen.js';
import { SEARCH } from '../shared/constants.js';
import { World } from '../server/World.js';
import { makeHuman, ammoCount } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { isJunk } from '../server/story/stock.js';

const DT = 1 / 15, story = STORIES[0];
const DRY = { wanderers: false, migration: false, water: false, populate: false };

function start(state = freshState(story)) {
  const w = new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state });
  r.spawnPlayer('c1', 'juna');
  const step = (secs) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); r.tick(DT); w.events.length = 0; } };
  return { w, r, step };
}
const all = (w) => Object.values(w.buildings).flatMap((b) => b.containers.map((c) => ({ b, c })));
const items = (w, c) => w.containerItems.get(c.id);
const stocked = (state) => { const { w } = start(state); return [...w.containerItems]; };
const loot = (n) => ({ ...freshState(story), loot: n });
// The player beside a container, and what a search of it is asked with.
function beside({ w, r }, { b, c }) {
  const p = w._containerWorld(b, c);
  Object.assign(r.player, { x: p.x, y: p.y, z: p.z });
  return { buildingId: b.id, containerId: c.id, quick: true };
}

// ---- containers and saves ----
test('no container holds a material, and some hold something', () => {
  let full = 0, empty = 0;
  for (let n = 1; n <= 20; n++) {
    const { w } = start(loot(n));
    for (const { c } of all(w)) {
      const there = items(w, c);
      assert.ok(there, `${c.id} was never stocked`);
      assert.deepEqual(there.filter(([id]) => isJunk(id)), [], c.id);
      if (c.type === 'crate' || c.type === 'fridge') assert.deepEqual(there, [], `${c.type} has nothing but materials`);
      if (there.length) full++; else empty++;
    }
  }
  assert.ok(full > 0 && empty > 0, `${full} full, ${empty} empty`);
});

test('the same save opens the same containers', () => {
  const state = loot(1), old = freshState(story);
  delete old.loot;
  const copy = (s) => JSON.parse(JSON.stringify(s));
  assert.deepEqual(stocked(copy(state)), stocked(copy(state)));
  assert.deepEqual(stocked(copy(old)), stocked(copy(old)), 'a save from before');
  assert.notDeepEqual(stocked(loot(1)), stocked(loot(2)));
  const n = freshState(story).loot;
  assert.ok(Number.isInteger(n) && n >= 0 && n < 2 ** 32);
});

test('an empty one is furniture', () => {
  const s = start(loot(1)), { w, r } = s, it = all(w).find(({ c }) => !items(w, c).length);
  assert.deepEqual(w.containerState(it.c), { id: it.c.id, searched: false, open: false, empty: true });
  w.handleSearch(r.player, beside(s, it));
  assert.equal(w.searches.size, 0);
});

test('a full one opens and gives what it was stocked with, once', () => {
  const s = start(loot(1)), { w, r, step } = s, it = all(w).find(({ c }) => items(w, c).length), there = items(w, it.c).map((i) => [...i]);
  assert.deepEqual(w.containerState(it.c), { id: it.c.id, searched: false, open: false, empty: false }, 'and not a word about what is in it');
  w.handleSearch(r.player, beside(s, it));
  assert.equal(w.searches.size, 1);
  step(SEARCH.TIME + 0.5);
  assert.deepEqual(r.player.inventory, Object.fromEntries(there));
  r.restore(); r.spawnPlayer('c1', 'juna');
  assert.equal(w.containerState(it.c).empty, true, 'dying does not fill it again');
});

test('an old save loses its materials and nothing else', () => {
  const belt = [{ id: 'wood', qty: 3 }, { id: 'pistol', qty: 1 }, { id: 'hide', qty: 1 }, null, null, null];
  const { w, r, step } = start({
    ...freshState(story), wood: { wood: 20, nails: 20, bullet: 5 },
    body: { belt, inventory: { metal: 4, glass: 2, medkit: 1 }, mags: { pistol: 6 }, equipped: 0 },
  });
  const h = r.player;
  assert.deepEqual(w.globalInventory, { bullet: 5 });
  assert.deepEqual([h.belt[0], h.belt[1].id, h.belt[2]], [null, 'pistol', null]);
  assert.deepEqual(h.inventory, { medkit: 1 });
  assert.deepEqual(h.mags, { pistol: 6 });
  step(10 * DT);
});

test('a new story starts with an empty stash', () => {
  assert.deepEqual(start().w.globalInventory, {});
});

// ---- what the server refuses ----
const PLENTY = { wood: 99, metal: 99, nails: 99 };
// A wall on open ground of the yard, and a bat at a bench beside them.
function buildAndCraft(w, h) {
  const yard = placeXYZ(w.layout, story.places.yard);
  Object.assign(h, yard); w.globalInventory = { ...PLENTY };
  const before = w.structures.size;
  w.handlePlace(h, { recipeId: 'wall', x: yard.x + 2, z: yard.z, rot: 0 });
  const walls = w.structures.size - before;
  const bench = { id: 'b1', type: 'bench', x: yard.x - 1, z: yard.z, rot: 0, hp: 100 };
  w.structures.set('b1', bench);
  const stash = { ...w.globalInventory };
  w.handleCraft(h, { recipeId: 'bat', count: 1, benchId: 'b1' });
  return { walls, stash, jobs: bench.work?.jobs.length || 0 };
}

test('nothing can be built or crafted', () => {
  const { w, r } = start();
  assert.deepEqual(buildAndCraft(w, r.player), { walls: 0, stash: PLENTY, jobs: 0 });
  assert.deepEqual(w.globalInventory, PLENTY);
});

test('both work in a world without a story', () => {
  const w = new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) });
  const { walls, jobs } = buildAndCraft(w, makeHuman(w, { x: 0, z: 0, faction: true }));
  assert.deepEqual([walls, jobs], [1, 1]);
});

test('a torch can still be planted', () => {
  const { w, r } = start(), h = r.player, torches = () => [...w.structures.values()].filter((s) => s.type === 'torch').length;
  Object.assign(h, placeXYZ(w.layout, story.places.yard));
  h.belt[2] = { id: 'torch', qty: 1 }; h.equipped = 2;
  const before = torches();
  w.handlePlaceTorch(h);
  assert.equal(torches(), before + 1);
});

test('the dead drop nothing', () => {
  const { w } = start(), z = spawnZombie(w, null, 0, 0);
  for (let i = 0; i < 200; i++) w._dropZombieLoot(z);
  assert.equal(w.droppedItems.size, 0);
});

test('a carcass is left alone', () => {
  const { w, r } = start(), { x, y, z } = r.player;
  w.animals.set('a1', { id: 'a1', kind: 'animal', type: 'deer', x, y, z, yaw: 0, hp: 0, maxHp: 1, herd: 'a1', home: { x, z }, state: 'dead', dead: true, rot: 600 });
  w.handleHold(r.player, { what: 'cut', id: 'a1' });
  assert.equal(w.holds.size, 0);
});

test('Miriam gives rounds and medkits, but no wood', () => {
  const { w, r } = start(), goal = story.chapters.find((c) => c.id === 'hatch').goals.find((g) => g.id === 'miriam');
  r.effects(goal.do);
  assert.deepEqual(w.globalInventory, {});
  const has = (id) => ammoCount(r.player, id);
  assert.deepEqual([has('bullet'), has('medkit')], [80, 2]);
});

// ---- the browser ----
test('the page has no building screens, those of the other modes have', () => {
  const parts = ['id="modebanner"', 'id="buildmenu"', 'id="towerpopup"', '<b>B</b> build'];
  const of = (page) => { const html = readFileSync(new URL(`../client/${page}.html`, import.meta.url), 'utf8'); return parts.filter((p) => html.includes(p)); };
  assert.deepEqual(of('story'), []);
  assert.deepEqual(of('survival'), parts);
  assert.deepEqual(of('llmzombie'), parts);
});
