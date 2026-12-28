// The storage of a base (#68): chests and searched containers in its area.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { BUILD_RECIPES } from '../shared/recipes.js';
import { getItem } from '../shared/items.js';
import { placesOf, placesUsed, roomFor } from '../shared/stores.js';
import { stashAt, stashOf, storesOf, openStore, viewOf } from '../server/stash.js';
import { makeHuman, addToBelt, ammoCount } from '../server/Survivor.js';
import { startSearch, takeFromContainer } from '../server/search.js';
import { put as putJob, cancel } from '../server/bench.js';
import * as yard from '../server/yard.js';
import { setOrder } from '../server/survivorAI.js';

const make = (more = {}) => new World(7, { layout: generateBattleWorld(7), wanderers: false, migration: false, water: false, populate: false, bases: true, ...more });
const player = (w, x = 20, z = 20, conn = 'c1') => { const h = makeHuman(w, { x, z, faction: true }); h.controller = conn; h.inventory = {}; w.groundEntity(h); return h; };
const stand = (w, h, x, z) => { h.x = x; h.z = z; h.y = undefined; w.groundEntity(h); };
let ids = 0;
const place = (w, type, x, z, more = {}) => { const s = { id: `t${ids++}`, type, x, z, rot: 0, hp: 100, buildingId: null, ...more }; w.structures.set(s.id, s); return s; };
const base = (w, x = 20, z = 20, name = 'Base 1') => place(w, 'base', x, z, { name });
const chest = (w, x, z, items) => place(w, 'chest', x, z, items ? { items } : {});
// a container at a place of the world, like the boot of a car
const container = (w, type, x, z, items, more = {}) => {
  const b = Object.values(w.buildings)[0], c = { id: `c${ids++}`, type, lx: 0, lz: 0, wx: x, wy: w.supportHeight(x, z, 60), wz: z, searched: !!items, ...more };
  b.containers.push(c); if (items) w.containerItems.set(c.id, items);
  c.b = b.id; return c;
};
const at = (w, c) => ({ buildingId: c.b, containerId: c.id });
const said = (w, kind) => w.events.filter((e) => e.kind === kind);
// everything there is of each item, wherever it lies
function sums(w) {
  const t = {}, add = (id, n) => { if (n) t[id] = (t[id] || 0) + n; };
  for (const h of w.humans.values()) { for (const s of h.belt) if (s) add(s.id, s.qty); for (const [id, n] of Object.entries(h.inventory || {})) add(id, n); }
  for (const s of w.structures.values()) { for (const [id, n] of s.items || []) add(id, n); if (s.cans) add('food', s.cans); }
  for (const l of w.containerItems.values()) for (const [id, n] of l) add(id, n);
  for (const d of w.droppedItems.values()) add(d.itemId, d.qty);
  for (const [id, n] of Object.entries(w.globalInventory)) add(id, n);
  return t;
}
const reload = (w, more) => { const v = make(more); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot()))); return v; };

test('places', () => {
  assert.equal(placesUsed([['wood', 100], ['rifle', 2]]), 4);
  assert.equal(roomFor([['wood', 90]], 1, 'wood'), 9);
  assert.equal(roomFor([['rifle', 3]], 2, 'wood'), 0);
  assert.equal(roomFor([['wood', 90]], 2, 'wood'), 108);
  assert.deepEqual(['chest', 'crate', 'car', 'locker', 'fridge', 'cupboard', 'desk', 'constructor'].map(placesOf), [24, 24, 12, 12, 12, 12, 6, 6]);
});

test('what counts', () => {
  const w = make(), b = base(w);
  const y = container(w, 'cupboard', 24, 20, [['food', 2]]), n = container(w, 'cupboard', 22, 24, null);
  container(w, 'fridge', 33, 20, [['food', 100]]);
  const c = chest(w, 26, 26), car = container(w, 'car', 12, 12, [], {}), up = container(w, 'drawer', 21, 25, [['nails', 3]]); up.wy = 3.5;
  assert.deepEqual(storesOf(w, b).map((s) => s.id).sort(), [y, c, car, up].map((s) => s.id).sort());
  const s = stashAt(w, 20, 20);
  assert.deepEqual(s.all(), { food: 2, nails: 3 }); assert.equal(s.count('food'), 2); assert.equal(s.count('__proto__'), 0);
  assert.deepEqual(s.places(), { used: 2, total: 12 + 24 + 12 + 6 });
  n.searched = true; assert.equal(stashAt(w, 20, 20).places().total, 66);
  assert.equal(stashAt(w, 40, 20), null);
});

test('putting in: where the same lies, else the nearest, and no more than fits', () => {
  const w = make(); base(w);
  const near = chest(w, 21, 20), far = chest(w, 28, 20, [['wood', 5]]);
  assert.equal(stashAt(w, 20, 20).put('wood', 10), 0); assert.deepEqual(far.items, [['wood', 15]]); assert.ok(!near.items);
  assert.equal(stashAt(w, 20, 20).put('metal', 3), 0); assert.deepEqual(near.items, [['metal', 3]]);
  near.items = [['knife', 24]]; far.items = [['knife', 24]];
  assert.equal(stashAt(w, 20, 20).put('wood', 7), 7);
  near.items = [['knife', 23]]; far.items = [['knife', 23]];
  assert.equal(stashAt(w, 20, 20).put('wood', 250), 52);
  assert.equal(stashAt(w, 20, 20).count('wood'), 198);
  assert.equal(stashAt(w, 20, 20).take('wood', 500), 198);
  assert.deepEqual([near.items, far.items], [[['knife', 23]], [['knife', 23]]]);
});

test('building, crafting, cooking, eating: own things first, then the base', () => {
  const w = make({ hunger: true, instantCraft: true }), h = player(w); base(w);
  const c = chest(w, 24, 24, [['wood', 50], ['metal', 50], ['food', 2]]), b = place(w, 'bench', 21, 20), fire = place(w, 'campfire', 20, 22);
  h.inventory = { wood: 1 };
  w.handlePlace(h, { recipeId: 'bench', x: 18, z: 20 });
  assert.deepEqual([h.inventory, c.items], [{}, [['wood', 47], ['metal', 48], ['food', 2]]]);
  w.handleCraft(h, { recipeId: 'bullets', count: 1, benchId: b.id });
  assert.equal(ammoCount(h, 'bullet'), 12); assert.equal(stashOf(w, h).count('metal'), 46);
  h.hunger = 10; w.handleEat(h, { id: 'food' }); assert.equal(stashOf(w, h).count('food'), 1);
  h.attackCd = 0; h.hunger = 10; w.handleEat(h, { id: 'food', zone: 'global' }); assert.equal(stashOf(w, h).count('food'), 0);
  h.inventory.rawmeat = 1; w.handleHold(h, { what: 'cook', id: fire.id });
  for (let t = 0; t < 30; t++) w.tick(0.2);
  assert.equal(stashOf(w, h).count('wood'), 46);
  // outside: only what one carries
  stand(w, h, 33.5, 20); const before = sums(w); w.events.length = 0;
  w.handlePlace(h, { recipeId: 'bench', x: 34, z: 21 }); assert.equal(said(w, 'cantAfford').length, 1);
  h.attackCd = 0; h.hunger = 10; w.handleEat(h, { id: 'food', zone: 'global' });
  assert.deepEqual(sums(w), before);
});

test('crate and rack hand out what the base has', () => {
  const w = make(), h = player(w), crew = makeHuman(w, { x: 22, z: 20, faction: true }); base(w);
  crew.inventory = {}; addToBelt(crew, 'pistol', 1, getItem('pistol'));
  const crate = place(w, 'ammocrate', 21, 20), c = chest(w, 24, 24, [['bullet', 40]]);
  yard.tick(w, 1.1);
  assert.equal(ammoCount(crew, 'bullet'), 30); assert.deepEqual(c.items, [['bullet', 10]]);
  addToBelt(h, 'pistol', 1, getItem('pistol')); w.handleUse(h, { structureId: crate.id });
  assert.deepEqual(said(w, 'refill')[0].got, [['bullet', 10]]);
  // no base
  const v = make(), g = player(v), k = place(v, 'ammocrate', 21, 20); chest(v, 24, 24, [['bullet', 40]]); v.globalInventory = { bullet: 9 };
  addToBelt(g, 'pistol', 1, getItem('pistol')); const m = makeHuman(v, { x: 22, z: 20, faction: true }); m.inventory = {}; addToBelt(m, 'pistol', 1, getItem('pistol'));
  yard.tick(v, 1.1); v.handleUse(g, { structureId: k.id });
  assert.deepEqual(said(v, 'refill')[0].got, []); assert.equal(ammoCount(m, 'bullet'), 0); assert.equal(v.globalInventory.bullet, 9);
});

test('what does not fit stays in the slot', () => {
  const w = make(), h = player(w); base(w);
  const c = chest(w, 24, 24, [['knife', 24]]);
  h.belt[0] = { id: 'bullet', qty: 60 };
  const move = () => w.handleBeltMove(h, { from: { zone: 'belt', index: 0 }, to: { zone: 'global' } });
  move(); assert.deepEqual(h.belt[0], { id: 'bullet', qty: 60 }); assert.ok(said(w, 'noRoom').length);
  c.items = [['knife', 23], ['bullet', 40]]; move();
  assert.deepEqual(h.belt[0], { id: 'bullet', qty: 40 }); assert.deepEqual(c.items, [['knife', 23], ['bullet', 60]]);
});

test('500 moves of two players lose and double nothing', () => {
  let seed = 9; const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const w = make(), a = player(w), b = player(w, 21, 21, 'c2'), crew = makeHuman(w, { x: 20.5, z: 21, faction: true }); base(w); crew.inventory = {};
  chest(w, 22, 22, [['knife', 20], ['wood', 300]]); container(w, 'drawer', 18, 20, [['bullet', 70]]);
  a.inventory = { wood: 250, bullet: 200, medkit: 7 }; b.inventory = { metal: 80, rifle: 3 }; a.belt[1] = { id: 'bat', qty: 1 };
  const before = sums(w), zones = ['belt', 'player', 'global', 'crew'], items = Object.keys(before);
  for (const p of [a, b]) w.crewViewers.set(p.id, crew.id);
  for (let i = 0; i < 500; i++) {
    const p = rnd(2) ? a : b, spot = () => ({ zone: zones[rnd(4)], index: rnd(8), id: items[rnd(items.length)] });
    if (rnd(12) === 0) { const { zone, index, id } = spot(); w.handleDropItem(p, { from: { zone, index, id, qty: rnd(2) ? 1 + rnd(40) : undefined } }); } else w.handleBeltMove(p, { from: spot(), to: spot(), ...(rnd(2) ? { qty: 1 + rnd(60) } : {}) });
    assert.deepEqual(sums(w), before, `move ${i}`);
  }
});

test('the same stack taken by two in one tick', () => {
  const w = make(), a = player(w), b = player(w, 21, 21, 'c2'); base(w); chest(w, 22, 22, [['wood', 70]]);
  for (const p of [a, b]) w.handleBeltMove(p, { from: { zone: 'global', id: 'wood' }, to: { zone: 'player' }, qty: 50 });
  assert.deepEqual([a.inventory.wood, b.inventory.wood, stashOf(w, a).count('wood')], [50, 20, 0]);
});

test('bad messages move nothing', () => {
  const w = make(), h = player(w); base(w); chest(w, 22, 22, [['wood', 70]]); h.inventory = { wood: 10 }; h.belt[0] = { id: 'bat', qty: 1 };
  const before = JSON.stringify([h.inventory, h.belt, sums(w)]);
  const zones = [['global', 'player'], ['player', 'global'], ['global', 'belt'], ['player', 'belt']];
  for (const [from, to] of zones) {
    for (const qty of [-5, 1.5, NaN, '3', 0]) { w.handleBeltMove(h, { from: { zone: from, id: 'wood' }, to: { zone: to, index: 3 }, qty }); w.handleDropItem(h, { from: { zone: from, id: 'wood', qty } }); }
    for (const id of ['__proto__', 'nothing', 7, undefined, {}, 'constructor']) { w.handleBeltMove(h, { from: { zone: from, id }, to: { zone: to, index: 3 } }); w.handleDropItem(h, { from: { zone: from, id } }); }
  }
  for (const index of [99, -1, '0', 'x', undefined]) { w.handleBeltMove(h, { from: { zone: 'belt', index: 0 }, to: { zone: 'belt', index } }); w.handleBeltMove(h, { from: { zone: 'belt', index }, to: { zone: 'global' } }); }
  for (const m of [{}, { from: {} }, { from: { zone: 'global' }, to: null }]) w.handleBeltMove(h, m);
  assert.equal(JSON.stringify([h.inventory, h.belt, sums(w)]), before); assert.equal(h.belt.length, 8);
  w.handleBeltMove(h, { from: { zone: 'global', id: 'wood' }, to: { zone: 'player' }, qty: 1e9 });
  assert.equal(h.inventory.wood, 80);
});

test('the hand cart does not multiply what somebody put in', () => {
  const w = make(), h = player(w); const b = base(w), f = container(w, 'fridge', 21, 20, []);
  h.inventory = { wood: 99, handcart: 1 };
  for (let i = 0; i < 50; i++) {
    w.handleBeltMove(h, { from: { zone: 'player', id: 'wood' }, to: { zone: 'global' } });
    assert.equal(w.containerItems.get(f.id)[0][1], 99); assert.ok(f.stored);
    if (i % 2) w.handleBeltMove(h, { from: { zone: 'global', id: 'wood' }, to: { zone: 'player' } });
    else { // the marker is gone for a moment: the loot window
      w.structures.delete(b.id); startSearch(w, h, at(w, f)); assert.ok(w.openContainers.size, 'open'); takeFromContainer(w, h, { containerId: f.id, all: true }); w.structures.set(b.id, b);
      w.handleCloseContainer(h);
    }
    assert.equal(h.inventory.wood, 99);
  }
});

test('other modes keep the one stash', () => {
  const w = make({ bases: false }), h = player(w); base(w); chest(w, 21, 20);
  assert.equal(stashAt(w, 500, 500).put('wood', 5000), 0); assert.deepEqual(w.globalInventory, { wood: 5000 });
  assert.equal(stashOf(w, h).base, null); assert.equal(stashOf(w, h).places(), null);
  assert.equal(stashOf(w, h).take('wood', 6000), 5000); assert.deepEqual(w.globalInventory, {});
  h.inventory = { wood: 50, nails: 50 }; const n = w.structures.size; w.handlePlace(h, { recipeId: 'chest', x: 24, z: 20 }); assert.equal(w.structures.size, n);
});

test('a chest is built, and saved with what is in it', () => {
  const w = make(), h = player(w); h.inventory = { wood: 8, nails: 4 }; base(w);
  w.handlePlace(h, { recipeId: 'chest', x: 22, z: 20 });
  const c = [...w.structures.values()].find((s) => s.type === 'chest'); assert.ok(c); assert.deepEqual(h.inventory, {});
  stashOf(w, h).put('wood', 5); const f = container(w, 'fridge', 24, 20, [['food', 3]], { stored: true });
  const v = make(), g = container(v, 'fridge', 24, 20, null, { id: f.id }); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.deepEqual(v.structures.get(c.id).items, [['wood', 5]]); assert.deepEqual(v.containerItems.get(g.id), [['food', 3]]); assert.equal(g.stored, true);
  assert.ok(!JSON.stringify(w.netWorld()).includes('"items"')); assert.ok(BUILD_RECIPES.chest.bases);
});

// ---- one store by itself ----

test('E on a chest opens that one, anywhere', () => {
  const w = make(), h = player(w), c = chest(w, 21, 20, [['wood', 5]]), other = chest(w, 22, 22, [['metal', 5]]);
  w.handleUse(h, { structureId: c.id });
  assert.deepEqual(viewOf(w, h), { global: { wood: 5 }, base: null, store: { id: c.id, type: 'chest' }, places: { used: 1, total: 24 } });
  w.handleBeltMove(h, { from: { zone: 'global', id: 'wood' }, to: { zone: 'player' } }); assert.equal(h.inventory.wood, 5);
  // walking off closes it
  stand(w, h, 24.5, 20); w.tickSearches(0.1); assert.equal(viewOf(w, h).store, null); assert.deepEqual(viewOf(w, h).global, {});
  assert.equal(openStore(w, h, c.id), false, 'from 3.5 m away');
  for (const end of [() => { h.dead = true; }, () => w.structures.delete(c.id), () => w.leaveContainers(h), () => w.handleCloseContainer(h)]) {
    h.dead = false; stand(w, h, 20, 20); if (!w.structures.has(c.id)) w.structures.set(c.id, c);
    assert.ok(openStore(w, h, c.id)); assert.ok(w.openStores.has(h.id)); end(); w.tickSearches(0.1); assert.ok(!w.openStores.has(h.id), String(end));
  }
  h.dead = false; assert.ok(openStore(w, h, c.id)); assert.ok(openStore(w, h, other.id)); assert.equal(viewOf(w, h).store.id, other.id);
  assert.equal(openStore(w, h, 'nope'), false);
});

test('searched furniture in a base opens as a store, elsewhere as today', () => {
  const w = make(), h = player(w), f = container(w, 'fridge', 21, 20, [['food', 3]]), empty = container(w, 'drawer', 20, 21, []), b = base(w);
  startSearch(w, h, at(w, f)); assert.equal(w.openStores.get(h.id), f.id); assert.ok(!w.openContainers.size);
  startSearch(w, h, at(w, empty)); assert.equal(w.openStores.get(h.id), empty.id);
  assert.deepEqual(viewOf(w, h).store, { id: empty.id, type: 'drawer' }); assert.deepEqual(viewOf(w, h).base, { id: b.id, name: 'Base 1' });
  const fresh = container(w, 'crate', 19, 20, null); startSearch(w, h, at(w, fresh)); w.tickSearches(9);
  assert.equal(w.openContainers.get(h.id)?.c, fresh); assert.ok(!w.openStores.has(h.id), 'the first search ends in the loot window');
  // the marker falls while it is open
  startSearch(w, h, at(w, f)); w.structures.delete(b.id); w.tickSearches(0.1); assert.ok(!w.openStores.has(h.id));
  startSearch(w, h, at(w, f)); assert.equal(w.openContainers.get(h.id)?.c, f);
  w.handleCloseContainer(h); startSearch(w, h, at(w, empty)); assert.ok(!w.openContainers.size && !w.openStores.size);
});

test('an open store is what "global" means, though the base has more', () => {
  const w = make({ hunger: true }), h = player(w), c = chest(w, 21, 20, [['knife', 24]]), d = chest(w, 21, 21.5, [['food', 4]]); base(w);
  h.inventory = { wood: 9 }; openStore(w, h, c.id);
  const put = () => w.handleBeltMove(h, { from: { zone: 'player', id: 'wood' }, to: { zone: 'global' } });
  put(); assert.equal(h.inventory.wood, 9); assert.ok(!d.items.some(([i]) => i === 'wood'));
  h.hunger = 10; w.handleEat(h, { id: 'food', zone: 'global' }); assert.deepEqual(d.items, [['food', 4]]);
  assert.ok(w.canAffordCombined(h, { food: 4 }), 'building means the whole base');
  openStore(w, h, d.id); put(); assert.deepEqual(d.items, [['food', 4], ['wood', 9]]);
});

test('the loot window follows what others do', () => {
  const w = make(), a = player(w), b = player(w, 21, 21, 'c2'), f = container(w, 'fridge', 21, 20, null); base(w);
  startSearch(w, a, at(w, f)); w.tickSearches(9); w.containerItems.set(f.id, [['food', 3]]); w.containerUpdates.clear();
  w.handleBeltMove(b, { from: { zone: 'global', id: 'food' }, to: { zone: 'player' } });
  assert.deepEqual(w.containerUpdates.get(a.id), { containerId: f.id, items: [] });
  takeFromContainer(w, a, { containerId: f.id, itemId: 'food' }); assert.ok(!a.inventory.food); assert.equal(b.inventory.food, 3);
});

test('crew told to loot leave the stores of a base alone', () => {
  const w = make(), h = player(w), c = makeHuman(w, { x: 21, z: 21, faction: true }); base(w); c.inventory = {}; w.groundEntity(c);
  const full = container(w, 'fridge', 22, 22, [['food', 3]]), fresh = container(w, 'crate', 18, 20, null);
  setOrder(w, h, c, 'loot'); assert.equal(c.order?.type, 'loot');
  for (let t = 0; t < 40 && c.order.type === 'loot'; t += 0.1) w.tick(0.1);
  assert.ok(fresh.searched); assert.deepEqual(w.containerItems.get(full.id), [['food', 3]]); assert.equal(c.order.type, 'stay');
});

test('what waits is shown in the base only', () => {
  const w = make(), h = player(w); w.globalInventory = { metal: 99 }; base(w);
  assert.deepEqual(viewOf(w, h).waiting, { metal: 99 }); assert.deepEqual(viewOf(w, h).global, {}); assert.equal(stashOf(w, h).count('metal'), 0);
  stand(w, h, 40, 20); assert.deepEqual(viewOf(w, h), { global: {}, base: null, store: null, places: null });
});
