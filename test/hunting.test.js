// Cutting up what was shot, cooking it, and what hide is good for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { ANIMAL, COOK, STRUCTURES, PLAYER } from '../shared/constants.js';
import { BUILD_RECIPES, CRAFT_RECIPES } from '../shared/recipes.js';
import { ITEMS, getItem } from '../shared/items.js';
import { itemOf } from '../shared/inventions.js';
import { makeHuman, addToBelt, ammoCount } from '../server/Survivor.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';

const DT = 1 / 15;
const make = () => new World(7, { layout: generateBattleWorld(7), wanderers: false, migration: false, water: false, populate: false, animals: { deer: 0, rabbit: 0 } });
const player = (w, x = 20, z = 20) => { const h = makeHuman(w, { x, z, faction: true }); h.controller = `c${w.humans.size}`; w.groundEntity(h); return h; };
const go = (w, s) => { for (let i = 0; i < Math.round(s * 15); i++) w.tick(DT); };
let seq = 0;
const carcass = (w, type, x, z) => { const id = `t${seq++}`; w.animals.set(id, { id, kind: 'animal', type, x, y: w.supportHeight(x, z, 5), z, yaw: 0, hp: 0, maxHp: 1, herd: id, home: { x, z }, state: 'dead', dead: true, rot: 600 }); return id; };
const has = (h, id) => ammoCount(h, id);
const said = (w, kind) => w.events.find((e) => e.kind === kind);
const fire = (w, x = 21, z = 20) => { w.structures.set('fire', { id: 'fire', type: 'campfire', x, z, rot: 0, hp: 80 }); return 'fire'; };

test('a deer takes 3 s and gives 6 raw meat and 2 hides, a rabbit 1 s and one of each', () => {
  for (const [type, secs, meat, hide] of [['deer', 3, 6, 2], ['rabbit', 1, 1, 1]]) {
    const w = make(), h = player(w), id = carcass(w, type, 21, 20);
    assert.equal(ANIMAL[type].cut, secs);
    w.handleHold(h, { what: 'cut', id }); go(w, secs - 0.3);
    assert.equal(has(h, 'rawmeat'), 0); assert.ok(w.animals.has(id));
    go(w, 0.5);
    assert.deepEqual([has(h, 'rawmeat'), has(h, 'hide')], [meat, hide]);
    assert.ok(!w.animals.has(id)); assert.equal(w.holds.size, 0);
    const e = said(w, 'cutUp'); assert.equal(e.target, h.id); assert.deepEqual(e.got, [['rawmeat', meat], ['hide', hide]]);
  }
  const w = make(), h = player(w), id = carcass(w, 'deer', 21, 20);
  h.belt = h.belt.map(() => ({ id: 'bat', qty: 1 }));
  w.handleHold(h, { what: 'cut', id }); go(w, 3.2);
  assert.deepEqual([h.inventory.rawmeat, h.inventory.hide], [6, 2], 'a full belt: into the inventory');
});

test('only whoever is done first gets it', () => {
  const w = make(), a = player(w), b = player(w, 22, 20), id = carcass(w, 'deer', 21, 20);
  w.handleHold(a, { what: 'cut', id }); go(w, 1); w.handleHold(b, { what: 'cut', id }); go(w, 4);
  assert.equal(has(a, 'rawmeat'), 6); assert.equal(has(b, 'rawmeat'), 0); assert.equal(w.holds.size, 0);
});

test('whoever leaves gets nothing', () => {
  const leave = {
    'walks off': (w, h) => { h.x -= 4; }, dies: (w, h) => { h.hp = 0; }, 'lets go': (w, h) => w.handleHoldStop(h), disconnects: (w, h) => w.leaveContainers(h), 'is gone': (w, h) => w.humans.delete(h.id),
  };
  for (const [how, f] of Object.entries(leave)) {
    const w = make(), h = player(w), id = carcass(w, 'deer', 21, 20);
    w.handleHold(h, { what: 'cut', id }); go(w, 1.5); f(w, h); go(w, 3);
    assert.equal(has(h, 'rawmeat'), 0, how); assert.equal(w.holds.size, 0, how); assert.ok(w.animals.has(id), how);
  }
});

test('a living animal cannot be cut up, nor what is not there, and nobody holds nonsense', () => {
  const w = make(), h = player(w), id = carcass(w, 'deer', 21, 20);
  Object.assign(w.animals.get(id), { dead: undefined, hp: 60, maxHp: 60, state: 'graze' });
  for (const m of [{ what: 'cut', id }, { what: 'cut', id: 'x' }, { what: 'cook', id }, { what: 'constructor', id }, {}]) w.handleHold(h, m);
  assert.equal(w.holds.size, 0);
  w.handleHold(h, { what: 'cut', id: carcass(w, 'deer', 26, 20) }); assert.equal(w.holds.size, 0, 'too far');
});

test('three pieces and one wood become three', () => {
  const w = make(), h = player(w), id = fire(w);
  h.inventory.rawmeat = 5; h.inventory.wood = 1; w.globalInventory.wood = 1;
  const cook = () => { w.events.length = 0; w.handleHold(h, { what: 'cook', id }); go(w, COOK.TIME + 0.2); };
  w.handleHold(h, { what: 'cook', id }); go(w, 3.5); assert.equal(has(h, 'meat'), 0); w.handleHoldStop(h);
  assert.deepEqual([h.inventory.rawmeat, h.inventory.wood], [5, 1], 'broken off, nothing is taken');
  cook(); assert.deepEqual([has(h, 'meat'), has(h, 'rawmeat'), h.inventory.wood ?? 0, w.globalInventory.wood], [3, 2, 0, 1], 'their own wood first');
  assert.equal(said(w, 'cooked').n, 3);
  cook(); assert.deepEqual([has(h, 'meat'), has(h, 'rawmeat'), w.globalInventory.wood ?? 0], [5, 0, 0], 'then the stash');
  w.globalInventory.rawmeat = 9; w.globalInventory.wood = 5;
  cook(); assert.ok(said(w, 'noMeat'), 'raw meat only from their own things'); assert.equal(w.globalInventory.rawmeat, 9);
  delete w.globalInventory.wood; addToBelt(h, 'rawmeat', 2, getItem('rawmeat'));
  cook(); assert.ok(said(w, 'noWood')); assert.equal(has(h, 'rawmeat'), 2); assert.equal(w.holds.size, 0);
  w.globalInventory.wood = 5; w.handleHold(h, { what: 'cook', id }); go(w, 1); w.structures.delete(id); go(w, 4);
  assert.equal(has(h, 'rawmeat'), 2, 'the fire went'); assert.equal(w.holds.size, 0);
});

test('raw meat is refused', () => {
  const w = make(), h = player(w); h.hp = 50; h.lastDamage = 1e9;
  addToBelt(h, 'rawmeat', 2, getItem('rawmeat')); h.equipped = 0;
  w.handleConsume(h);
  assert.equal(said(w, 'mustCook')?.target, h.id); assert.deepEqual([h.hp, has(h, 'rawmeat')], [50, 2]);
  h.belt[0] = { id: 'meat', qty: 2 }; w.handleConsume(h);
  assert.deepEqual([h.hp, has(h, 'meat')], [65, 1]);
});

test('the vest: a bite does 20 percent less, and the better armour counts', () => {
  const bite = (...ids) => {
    const w = make(), h = player(w), z = spawnZombie(w, null, h.x + 0.8, h.z); w.groundEntity(z);
    for (const id of ids) h.inventory[id] = 1;
    z.attackCd = 0; z.target = h.id; z.state = 'chase';
    for (let i = 0; i < 60 && h.hp === 100; i++) { h.x = 20; h.z = 20; tickZombie(w, z, DT, [h]); }
    return 100 - h.hp;
  };
  itemOf({ id: 'idea_plate', name: 'Plate', effect: 'armor', num: 30 });
  const plain = bite();
  assert.ok(plain > 0);
  assert.ok(Math.abs(bite('vest') - plain * 0.8) < 0.01); assert.ok(Math.abs(bite('vest', 'idea_plate') - plain * 0.7) < 0.01);
  assert.deepEqual(CRAFT_RECIPES.vest.cost, { hide: 3, cloth: 2 }); assert.equal(CRAFT_RECIPES.vest.requiresBench, true); assert.ok(ITEMS.vest);
});

test('the campfire can be built outdoors, blocks its square and is chewed', () => {
  const w = make(), h = player(w); Object.assign(w.globalInventory, BUILD_RECIPES.campfire.cost);
  assert.deepEqual(BUILD_RECIPES.campfire.cost, { wood: 6, metal: 2 });
  w.handlePlace(h, { recipeId: 'campfire', x: 22, z: 20 });
  const s = [...w.structures.values()].find((q) => q.type === 'campfire');
  assert.ok(s && s.hp === STRUCTURES.campfire.health);
  assert.ok(w.isSolid(s.x, s.z));
  const y = h.y; assert.ok(w.solidSpan(s.x, s.z, y + PLAYER.STEP, y + PLAYER.HEIGHT), 'nobody walks through the flames');
  const z = spawnZombie(w, null, s.x + 1, s.z); w.groundEntity(z);
  for (let i = 0; i < 20 && w.structures.has(s.id); i++) w.zombieChew(z, { x: s.x - 2, y: h.y, z: s.z });
  assert.ok(!w.structures.has(s.id));
});
