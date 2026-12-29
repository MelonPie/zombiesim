// Core feature tests for the authoritative server logic. Run with `npm test`
// (uses Node's built-in test runner — no socket/browser needed).

import { oldTown } from './oldTown.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../server/World.js';
import { assignStructure, unassignStructure, grantDebugLoadout } from '../server/Player.js';
import { makeHuman, addToBelt, equippedWeaponId, ammoCount } from '../server/Survivor.js';
import { tickHuman } from '../server/survivorAI.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { applyDamage, meleeHit } from '../server/combat.js';
import { generateWorld, localToWorld, doorWorldPos, makeRng } from '../shared/worldgen.js';
import { terrainHeight } from '../shared/terrain.js';
import {
  V, BEDROCK_VY, vkey, parseVkey, buildingMaterialAt, makeVoxContext,
  buildingBlockedAt, surfaceVyTerrain, groundSupportY, ceilingY,
} from '../shared/voxel.js';
import { isPowered } from '../shared/power.js';
import { POWER } from '../shared/constants.js';
import { logAction, recentFor } from '../server/log.js';
import { PLAYER, SURVIVOR, CROP, MEDKIT } from '../shared/constants.js';
import { spawnZombie as _spawnZombie } from '../server/Zombie.js';
import { EXPLOSION } from '../shared/constants.js';
import { canAfford, payCost, CRAFT_RECIPES } from '../shared/recipes.js';
import { getItem } from '../shared/items.js';
import { WEAPONS, SAFETY, HEADSHOT, GRENADE, DAYCYCLE } from '../shared/constants.js';
import { materialOf, durabilityOf, crackStage, variantOf } from '../shared/blocks.js';

test('worldgen is deterministic for a given seed', () => {
  const a = generateWorld(12345);
  const b = generateWorld(12345);
  assert.deepEqual(Object.keys(a.buildings), Object.keys(b.buildings));
  const id = Object.keys(a.buildings)[0];
  assert.equal(a.buildings[id].pos.x, b.buildings[id].pos.x);
  assert.equal(a.cities.length, 3);
  // three distinct city sizes
  const sizes = a.cities.map((c) => c.buildings.length);
  assert.equal(new Set(sizes).size, 3);
});

test('seeded RNG is reproducible', () => {
  const r1 = makeRng(7), r2 = makeRng(7);
  assert.equal(r1(), r2());
});

test('crafting deducts materials and yields the item; requires a bench', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  // stock materials for a bat
  w.globalInventory = { wood: 10, metal: 5, nails: 10 };

  // without a bench -> blocked
  w.handleCraft(h, { recipeId: 'bat', count: 1, benchId: 's0' });
  assert.equal(equippedWeaponId(h), null);
  assert.ok(w.globalInventory.wood === 10, 'no materials spent without bench');

  // place a bench next to the player
  w.structures.set('s0', { id: 's0', type: 'bench', x: b.pos.x, z: b.pos.z, buildingId: b.id });
  w.handleCraft(h, { recipeId: 'bat', count: 1, benchId: 's0' });
  assert.ok(w.globalInventory.wood < 10, 'materials were spent');
  assert.deepEqual(w.structures.get('s0').work.jobs[0].gives, ['bat', 1]);
});

test('canAfford / payCost behave correctly', () => {
  const inv = { wood: 5, metal: 2 };
  assert.equal(canAfford(inv, { wood: 5, metal: 2 }), true);
  assert.equal(canAfford(inv, { wood: 6 }), false);
  payCost(inv, { wood: 5 });
  assert.equal(inv.wood, undefined);
  assert.equal(inv.metal, 2);
});

test('combat: damage kills at zero hp and bat balance is ~3 hits on a zombie', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const z = spawnZombie(w, Object.keys(w.buildings)[0], 0, 0);
  const hits = Math.ceil(z.hp / WEAPONS.bat.damage);
  assert.equal(hits, 3, 'bat takes 3 hits to kill a 60hp zombie');
  let dead = false;
  for (let i = 0; i < hits; i++) dead = applyDamage(z, WEAPONS.bat.damage);
  assert.equal(dead, true);
  assert.ok(z.hp <= 0);
});

test('a chasing zombie faces its target (yaw is set, not stuck at 0)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const z = spawnZombie(w, 'x', 0, 0);
  const human = makeHuman(w, { x: 6, z: 0, faction: true }); // due +x
  tickZombie(w, z, 0.1, [human]);
  // forward convention is atan2(dx, dz); target at +x => yaw ≈ +π/2
  assert.ok(Math.abs(z.yaw - Math.PI / 2) < 0.01, `expected ~${Math.PI / 2}, got ${z.yaw}`);
});

test('meleeHit only connects within range and frontal cone', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const inFront = spawnZombie(w, 'x', 0, 1); // 1m ahead (yaw 0 faces +z)
  const behind = spawnZombie(w, 'x', 0, -1);
  const far = spawnZombie(w, 'x', 0, 10);
  const hit = meleeHit(0, 0, 0, WEAPONS.bat, w.zombies.values());
  assert.equal(hit.id, inFront.id);
  assert.notEqual(hit.id, behind.id);
  assert.notEqual(hit.id, far.id);
});

test('a zombie attack flips a safe building to unsafe after the dwell time', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  spawnZombie(w, b.id, b.pos.x, b.pos.z);
  // simulate enough ticks for the dwell timer to elapse
  const steps = Math.ceil(SAFETY.UNSAFE_DWELL / 0.1) + 2;
  for (let i = 0; i < steps; i++) w.tick(0.1);
  assert.equal(w.buildings[b.id].safety, 'unsafe');
});

test('structures can be placed anywhere on open ground, but not on a solid cell', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  w.globalInventory = { wood: 50, metal: 50 };

  const fx = b.pos.x + 9999;
  // open ground far outside any building -> allowed (build anywhere)
  w.handlePlace(h, { recipeId: 'wall', x: fx, z: b.pos.z });
  assert.equal(w.structures.size, 1);

  // on top of that now-solid structure cell -> blocked
  w.handlePlace(h, { recipeId: 'wall', x: fx, z: b.pos.z });
  assert.equal(w.structures.size, 1);
});

test('a ceiling lamp hangs from the roof indoors and is refused under open sky', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  w.globalInventory = { metal: 50, electronics: 50, plastic: 50 };

  // under the roof of a building: placed, and carrying the ceiling height
  w.handlePlace(h, { recipeId: 'lamp', x: b.pos.x, z: b.pos.z });
  const lamp = [...w.structures.values()].find((s) => s.type === 'lamp');
  assert.ok(lamp, 'lamp placed indoors');
  const floor = groundSupportY(w.vctx, lamp.x, lamp.z);
  assert.ok(lamp.y > floor + 1, 'lamp sits above head height');
  assert.equal(lamp.y, ceilingY(w.vctx, lamp.x, lamp.z), 'lamp is on the ceiling plane');
  assert.ok(w.netWorld().structures.find((s) => s.id === lamp.id).y > 0, 'height is networked');

  // far outside any building: nothing to fix it to, and nothing is paid for it
  const metal = w.globalInventory.metal;
  w.handlePlace(h, { recipeId: 'lamp', x: b.pos.x + 9999, z: b.pos.z });
  assert.equal([...w.structures.values()].filter((s) => s.type === 'lamp').length, 1);
  assert.equal(w.globalInventory.metal, metal, 'refused placement costs nothing');
  assert.ok(w.events.some((e) => e.kind === 'placeBlocked' && e.reason));
});

test('lights are powered by a generator within reach and go dark without one', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  w.globalInventory = { metal: 99, electronics: 99, plastic: 99 };

  const fx = b.pos.x + 9999; // open ground, well clear of the city
  w.handlePlace(h, { recipeId: 'floodlight', x: fx, z: b.pos.z });
  const flood = [...w.structures.values()].find((s) => s.type === 'floodlight');
  assert.ok(flood, 'floodlight placed');
  assert.equal(isPowered(w.structures.values(), flood.x, flood.z), false, 'no generator yet');

  w.handlePlace(h, { recipeId: 'generator', x: fx + POWER.RADIUS - 2, z: b.pos.z });
  const gen = [...w.structures.values()].find((s) => s.type === 'generator');
  assert.ok(gen, 'generator placed');
  assert.equal(isPowered(w.structures.values(), flood.x, flood.z), true, 'in reach: lit');
  // just past the cable run, the same generator does nothing
  assert.equal(isPowered(w.structures.values(), flood.x - POWER.RADIUS * 2, flood.z), false);

  // wreck the generator and every light it fed is dark again
  w.structures.delete(gen.id);
  assert.equal(isPowered(w.structures.values(), flood.x, flood.z), false);
});

test('belt move from global pulls a material stack into the private belt', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  w.globalInventory = { wood: 20 };
  w.handleBeltMove(h, { from: { zone: 'global', id: 'wood' }, to: { zone: 'belt', index: 0 }, qty: 5 });
  assert.equal(w.globalInventory.wood, 15);
  assert.ok(h.belt.some((s) => s && s.id === 'wood' && s.qty === 5));
});

test('belt moves between player inventory, global and belt', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  h.inventory = { metal: 10 };
  // player -> belt
  w.handleBeltMove(h, { from: { zone: 'player', id: 'metal' }, to: { zone: 'belt', index: 0 }, qty: 4 });
  assert.equal(h.inventory.metal, 6);
  assert.ok(h.belt.some((s) => s && s.id === 'metal' && s.qty === 4));
  // player -> global (donate)
  w.handleBeltMove(h, { from: { zone: 'player', id: 'metal' }, to: { zone: 'global' }, qty: 6 });
  assert.equal(h.inventory.metal, undefined);
  assert.equal(w.globalInventory.metal, 6);
  // global -> player (take back)
  w.handleBeltMove(h, { from: { zone: 'global', id: 'metal' }, to: { zone: 'player' }, qty: 2 });
  assert.equal(w.globalInventory.metal, 4);
  assert.equal(h.inventory.metal, 2);
  // belt -> player
  w.handleBeltMove(h, { from: { zone: 'belt', index: 0 }, to: { zone: 'player' } });
  assert.equal(h.belt[0], null);
  assert.equal(h.inventory.metal, 6);
});

// ---- dropping something onto a belt slot (#59) ----
const FULL = ['bat', 'pistol', 'knife', 'pickaxe', 'crossbow', 'rpg', 'knuckles', 'flashlight'];
function beltScene(inventory = {}, stash = {}) {
  const w = new World(999, { layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  h.belt = FULL.map((id) => ({ id, qty: 1 }));
  h.inventory = inventory; w.globalInventory = stash;
  const drop = (zone, id, index, qty) => w.handleBeltMove(h, { from: { zone, id }, to: { zone: 'belt', index }, qty });
  return { w, h, drop };
}

test('an item dropped onto a full belt replaces what is in that slot', () => {
  const { h, drop } = beltScene({ rifle: 1 });
  drop('player', 'rifle', 2, 1);
  assert.deepEqual(h.belt.map((s) => s.id), FULL.with(2, 'rifle'));
  assert.deepEqual(h.inventory, { knife: 1 });
});

test('what a thing from the stash replaces goes into the own inventory, the whole stack', () => {
  const { w, h, drop } = beltScene({ torch: 1 }, { rifle: 2 });
  h.belt[4] = { id: 'torch', qty: 5 };
  drop('global', 'rifle', 4);
  assert.deepEqual(h.belt[4], { id: 'rifle', qty: 1 });
  assert.deepEqual(h.inventory, { torch: 6 });
  assert.deepEqual(w.globalInventory, { rifle: 1 });
});

test('an item dropped onto an empty slot lands there, not in the first free one', () => {
  const { h, drop } = beltScene({ rifle: 1 });
  h.belt[1] = null; h.belt[6] = null;
  drop('player', 'rifle', 6);
  assert.equal(h.belt[1], null);
  assert.deepEqual(h.belt[6], { id: 'rifle', qty: 1 });
  assert.deepEqual(h.inventory, {});
});

test('the same item fills the stack in the slot up and replaces nothing', () => {
  const { h, drop } = beltScene({ bullet: 50 });
  h.belt[3] = { id: 'bullet', qty: 40 }; h.belt[5] = { id: 'bullet', qty: 10 };
  drop('player', 'bullet', 3);
  assert.deepEqual([h.belt[3].qty, h.belt[5].qty, h.inventory.bullet], [60, 10, 30]);
  drop('player', 'bullet', 3);
  assert.deepEqual([h.belt[3].qty, h.belt[5].qty, h.inventory.bullet], [60, 10, 30], 'already full');
});

test('a slot takes one stack, the rest stays where it came from', () => {
  const { w, h, drop } = beltScene({}, { bullet: 150 });
  h.belt[0] = null; h.belt[7] = null;
  drop('global', 'bullet', 7);
  assert.equal(h.belt[0], null);
  assert.deepEqual(h.belt[7], { id: 'bullet', qty: 60 });
  assert.deepEqual(w.globalInventory, { bullet: 90 });
});

test('a belt slot that does not exist, or no real amount, changes nothing', () => {
  const { h, drop } = beltScene({ rifle: 1 });
  h.belt[1] = null;
  const before = structuredClone(h.belt);
  for (const index of [-1, 8, 1.5, NaN, '1', null, undefined, 'length', '__proto__']) drop('player', 'rifle', index);
  for (const qty of [-3, 'x', {}]) drop('player', 'rifle', 1, qty);
  assert.deepEqual(h.belt, before);
  assert.equal(h.belt.length, PLAYER.BELT_SLOTS);
  assert.deepEqual(Object.keys(h.belt), Object.keys(before));
  assert.deepEqual(h.inventory, { rifle: 1 });
});

test('a reload ends when the weapon in the hand is replaced, and only then', () => {
  const { h, drop } = beltScene({ rifle: 1, wood: 5 });
  h.equipped = 1; h.reload = { weapon: 'pistol', t: 1 };
  drop('player', 'wood', 0);
  assert.ok(h.reload, 'another slot');
  drop('player', 'rifle', 1);
  assert.equal(h.reload, null);
});

test('bullets in the private inventory feed the gun (belt spent first)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  addToBelt(h, 'pistol', 1, getItem('pistol'));
  addToBelt(h, 'bullet', 2, getItem('bullet'));
  h.inventory = { bullet: 3 };
  h.equipped = h.belt.findIndex((s) => s && s.id === 'pistol');
  assert.equal(ammoCount(h, 'bullet'), 5);

  const origin = { x: 0, y: 1.5, z: 0 };
  const dir = { x: 0, y: 0, z: 1 };
  for (let i = 0; i < 5; i++) { h.attackCd = 0; w.handleAttack(h, { origin, dir }); }
  assert.equal(w.projectiles.size, 5);
  assert.equal(ammoCount(h, 'bullet'), 0);
  assert.equal(h.inventory.bullet, undefined);

  // out of ammo everywhere -> dry fire, no extra projectile
  h.attackCd = 0;
  w.handleAttack(h, { origin, dir });
  assert.equal(w.projectiles.size, 5);
  assert.ok(w.events.some((e) => e.kind === 'dryFire' && e.target === h.id));
});

test('guns fire from a magazine that R refills from carried ammo', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  h.controller = 'conn-test'; // player-controlled: the tick advances its reload
  addToBelt(h, 'pistol', 1, getItem('pistol'));
  addToBelt(h, 'bullet', 20, getItem('bullet'));
  h.equipped = h.belt.findIndex((s) => s && s.id === 'pistol');
  const pistol = WEAPONS.pistol;
  const origin = { x: 0, y: 1.5, z: 0 };
  const dir = { x: 0, y: 0, z: 1 };

  // first shot loads the magazine off the belt, leaving the rest as reserve
  h.attackCd = 0;
  w.handleAttack(h, { origin, dir });
  assert.equal(h.mags.pistol, pistol.mag - 1);
  assert.equal(ammoCount(h, 'bullet'), 20 - pistol.mag);

  // R tops the magazine back up out of the reserve
  w.handleReload(h);
  assert.ok(h.reload, 'reload started');
  assert.ok(w.events.some((e) => e.kind === 'reload' && e.target === h.id && e.time === pistol.reloadTime));
  w.handleAttack(h, { origin, dir }); // mid-reload clicks do nothing
  assert.equal(w.projectiles.size, 1);
  w.tick(pistol.reloadTime + 0.01);
  assert.equal(h.reload, null);
  assert.equal(h.mags.pistol, pistol.mag);
  assert.equal(ammoCount(h, 'bullet'), 20 - pistol.mag - 1);

  // emptying the magazine auto-starts a reload; with no reserve left it clicks
  h.mags.pistol = 1;
  h.inventory = {};
  for (const s of h.belt) if (s && s.id === 'bullet') h.belt[h.belt.indexOf(s)] = null;
  h.attackCd = 0;
  w.handleAttack(h, { origin, dir });
  assert.equal(h.mags.pistol, 0);
  assert.equal(h.reload, null, 'nothing to reload from');
  h.attackCd = 0;
  w.events.length = 0;
  w.handleAttack(h, { origin, dir });
  assert.ok(w.events.some((e) => e.kind === 'dryFire' && e.target === h.id));
});

test('crafting pays from the player inventory first, then global', () => {
  const w = new World(999, { layout: oldTown(999), instantCraft: true });
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  w.structures.set('s0', { id: 's0', type: 'bench', x: b.pos.x, z: b.pos.z, buildingId: b.id });
  // bat costs wood 5, metal 2, nails 4 — split across player and global
  h.inventory = { wood: 3, nails: 4 };
  w.globalInventory = { wood: 2, metal: 2 };
  w.handleCraft(h, { recipeId: 'bat', count: 1, benchId: 's0' });
  assert.ok(h.belt.some((s) => s && s.id === 'bat'), 'bat crafted from combined funds');
  assert.equal(h.inventory.wood, undefined, 'player wood fully consumed first');
  assert.equal(h.inventory.nails, undefined, 'player nails consumed');
  assert.equal(w.globalInventory.wood, undefined, 'global covered the remainder');
  assert.equal(w.globalInventory.metal, undefined);
  // insufficient combined funds -> rejected
  w.handleCraft(h, { recipeId: 'bat', count: 1, benchId: 's0' });
  assert.equal(h.belt.filter((s) => s && s.id === 'bat').length, 1, 'second craft rejected');
});

test('hitting a planted torch drops it back as a pickable item', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  addToBelt(h, 'torch', 2, getItem('torch'));
  h.equipped = h.belt.findIndex((s) => s && s.id === 'torch');
  h.yaw = 0; // faces +z
  w.handlePlaceTorch(h);
  const torch = [...w.structures.values()].find((s) => s.type === 'torch');
  assert.ok(torch, 'torch planted');
  assert.equal(h.belt[h.equipped].qty, 1, 'one torch spent');

  // swing at it (fists) from the player's eye height, looking down at the flame
  h.attackCd = 0;
  h.equipped = -1;
  const ground = groundSupportY(w.vctx, torch.x, torch.z);
  const origin = { x: h.x, y: ground + 1.5, z: h.z };
  const dir = { x: torch.x - origin.x, y: (ground + 0.6) - origin.y, z: torch.z - origin.z };
  w.handleAttack(h, { origin, dir });
  assert.equal(w.structures.has(torch.id), false, 'torch knocked loose');
  const drop = [...w.droppedItems.values()].find((d) => d.itemId === 'torch');
  assert.ok(drop, 'torch dropped as a world item');

  // and it can be picked back up
  w.handlePickupItem(h, { id: drop.id });
  assert.equal(w.droppedItems.size, 0);
  assert.equal(h.belt.find((s) => s && s.id === 'torch').qty, 2, 'torch back on the belt');
});

test('snapshot round-trips inventory, structures and searched state', () => {
  const w = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  w.addMaterial('wood', 17);
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  b.containers[0].searched = true;
  w.structures.set('s0', { id: 's0', type: 'bench', x: b.pos.x, z: b.pos.z, rot: 0, hp: 150, buildingId: b.id });

  const snap = w.snapshot();
  const w2 = new World(snap.seed, { layout: oldTown(snap.seed), layout: oldTown(snap.seed) });
  w2.applySnapshot(snap);

  assert.equal(w2.seed, 4242);
  assert.equal(w2.globalInventory.wood, 17);
  assert.equal(w2.structures.size, 1);
  assert.equal(w2.buildings[b.id].containers[0].searched, true);
});

test('a fresh world opens in the morning; a persisted one keeps its clock (report a2gay)', () => {
  const w = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  // 0.25 is sunrise, 0.5 noon — a fresh run must start between them
  assert.ok(w.dayPhase() > 0.25 && w.dayPhase() < 0.5, `fresh phase ${w.dayPhase()}`);

  // a night-time world stays at night across a save/load round trip
  const night = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  night.dayOrigin = Date.now() - 0.9 * DAYCYCLE.LENGTH * 1000;
  const w2 = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  w2.applySnapshot(night.snapshot());
  assert.ok(Math.abs(w2.dayPhase() - 0.9) < 0.01, `restored phase ${w2.dayPhase()}`);
});

test('garden strawberries ripen, are harvested by hand and eaten to heal (report 02lqt)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  w.zombies.clear();
  const b = Object.values(w.buildings)[0];
  b.safety = 'safe'; // an unsafe plot does not grow
  const garden = { id: 'g1', type: 'garden', x: b.pos.x, z: b.pos.z, hp: 100, buildingId: b.id };
  w.structures.set('g1', garden);
  const h = makeHuman(w, { x: garden.x, z: garden.z, faction: true, hp: PLAYER.MAX_HEALTH - 50 });

  // not ripe yet -> harvesting is a no-op
  w.tickStructures(CROP.GROW_TIME / 2);
  assert.ok((garden.crop || 0) < CROP.STAGES - 1, 'half-grown plot is not ripe');
  w.handleHarvest(h, { structureId: 'g1' });
  assert.equal(ammoCount(h, 'strawberry'), 0);

  // fully grown -> ripe, harvest yields berries and resets the plot
  w.tickStructures(CROP.GROW_TIME);
  assert.equal(garden.crop, CROP.STAGES - 1);
  w.handleHarvest(h, { structureId: 'g1' });
  const picked = ammoCount(h, 'strawberry');
  assert.ok(picked >= CROP.YIELD_MIN && picked <= CROP.YIELD_MAX, `picked ${picked}`);
  assert.equal(garden.crop, 0, 'harvested plot is back to bare soil');

  // eating the equipped berry heals and spends one
  h.equipped = h.belt.findIndex((s) => s && s.id === 'strawberry');
  const hp0 = h.hp;
  w.handleConsume(h);
  assert.equal(h.hp, hp0 + CROP.HEAL);
  assert.equal(ammoCount(h, 'strawberry'), picked - 1);

  // out of range is rejected, so is eating on cooldown
  h.attackCd = 0;
  h.hp = h.maxHp;
  w.handleConsume(h);
  assert.equal(ammoCount(h, 'strawberry'), picked - 1, 'no bite wasted at full health');
});

test('medkit heals the ally you look at, yourself otherwise (report a51yc)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  w.zombies.clear();
  const medic = makeHuman(w, { x: 0, z: 0, faction: true, hp: PLAYER.MAX_HEALTH - 40 });
  // hurt ally 2 m to the north (+z), a stranger the same distance to the south
  const ally = makeHuman(w, { x: 0, z: 2, faction: true, hp: 20 });
  const stranger = makeHuman(w, { x: 0, z: -2, wandering: true, hp: 20 });
  addToBelt(medic, 'medkit', 2, getItem('medkit'));
  medic.equipped = medic.belt.findIndex((s) => s && s.id === 'medkit');

  // facing the ally (+z) -> the kit goes to them, not to the medic
  medic.yaw = 0;
  const medicHp = medic.hp;
  w.handleConsume(medic);
  assert.equal(ally.hp, 20 + MEDKIT.HEAL);
  assert.equal(medic.hp, medicHp, 'medic keeps their own wounds');
  assert.equal(ammoCount(medic, 'medkit'), 1, 'one kit spent');
  assert.equal(medic.attackCd, MEDKIT.USE_TIME);

  // facing the wandering stranger -> not an ally, so the medic patches themselves
  medic.attackCd = 0;
  medic.yaw = Math.PI;
  w.handleConsume(medic);
  assert.equal(stranger.hp, 20, 'a stranger is not a medkit target');
  assert.equal(medic.hp, Math.min(medic.maxHp, medicHp + MEDKIT.HEAL));
  assert.equal(ammoCount(medic, 'medkit'), 0);

  // out of reach: a hurt ally further than RANGE is nobody's patient
  addToBelt(medic, 'medkit', 1, getItem('medkit'));
  medic.attackCd = 0;
  medic.hp = medic.maxHp;
  ally.z = MEDKIT.RANGE + 5;
  ally.hp = 10;
  medic.yaw = 0;
  w.handleConsume(medic);
  assert.equal(ally.hp, 10, 'ally out of range is not healed');
  assert.equal(ammoCount(medic, 'medkit'), 1, 'no kit wasted at full health');
});

test('tower garrison: assign mans the tower (cap 1), remove frees it', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const player = makeHuman(w, { x: 0, z: 0, faction: true });
  player.controller = 'conn0'; // the player issuing the command
  const tower = { id: 't1', type: 'tower', x: 5, z: 5, garrison: null };
  w.structures.set('t1', tower);
  const s1 = makeHuman(w, { x: 1, z: 0, faction: true });
  const s2 = makeHuman(w, { x: 2, z: 0, faction: true });

  assert.equal(assignStructure(w, player, 't1'), true);
  assert.ok(tower.garrison, 'tower has a garrison');
  const manned = w.humans.get(tower.garrison);
  assert.equal(manned.stationedStructure, 't1');

  // cap 1: a second assign is rejected
  assert.equal(assignStructure(w, player, 't1'), false);

  // remove clears both sides
  assert.equal(unassignStructure(w, 't1'), true);
  assert.equal(tower.garrison, null);
  assert.equal(manned.stationedStructure, null);
});

test('stationed survivors RUN to a distant post, then patrol around it on foot', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  w.zombies.clear(); // no distractions
  const b = Object.values(w.buildings)[0];
  const DT = 1 / 15;

  // far from the post: full-tilt run toward it
  const s = makeHuman(w, { x: b.pos.x + 40, z: b.pos.z, faction: true, stationedBuilding: b.id });
  const px = s.x;
  tickHuman(w, s, DT, () => {});
  const step = Math.abs(px - s.x);
  assert.ok(step > SURVIVOR.RUN_SPEED * DT * 0.8, `runs to the post (${(step / DT).toFixed(2)} m/s)`);

  // on post: patrols — moves around, but never strays past the patrol leash
  s.x = b.pos.x; s.z = b.pos.z;
  let moved = 0;
  let maxD = 0;
  let sx = s.x, sz = s.z;
  for (let i = 0; i < 15 * 30; i++) {
    tickHuman(w, s, DT, () => {});
    moved += Math.hypot(s.x - sx, s.z - sz);
    sx = s.x; sz = s.z;
    maxD = Math.max(maxD, Math.hypot(s.x - b.pos.x, s.z - b.pos.z));
  }
  assert.ok(moved > 5, `patrolling survivor keeps moving (${moved.toFixed(1)} m in 30 s)`);
  assert.ok(maxD <= SURVIVOR.PATROL_RADIUS * 1.6, `stays near the post (max ${maxD.toFixed(1)} m)`);

  // unposted survivors wander at walking speed
  const wanderer = makeHuman(w, { x: b.pos.x + 60, z: b.pos.z + 60, faction: true });
  wanderer.wx = wanderer.x + 10; wanderer.wz = wanderer.z; wanderer.wanderTimer = 99;
  const wx0 = wanderer.x;
  tickHuman(w, wanderer, DT, () => {});
  const wStep = Math.abs(wanderer.x - wx0) / DT;
  assert.ok(Math.abs(wStep - SURVIVOR.MOVE_SPEED) < 0.4, `wanders at walk speed (${wStep.toFixed(2)} m/s)`);
});

test('terrain height is deterministic for a seed', () => {
  assert.equal(terrainHeight(12.3, -45.6, 999), terrainHeight(12.3, -45.6, 999));
  assert.notEqual(terrainHeight(0, 0, 1), terrainHeight(0, 0, 2));
});

test('building voxels: walls are solid, the door is a gap (with a floor under it)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  // a point just inside the -x wall
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  assert.equal(w.isSolid(wall.x, wall.z), true);
  // the door is centered on the +z wall (in local space)
  const door = localToWorld(b, 0, b.size.d / 2 - 0.25);
  assert.equal(w.isSolid(door.x, door.z), false);
  // the floor voxel under the door is present (no pit at the entrance)
  const dgx = Math.floor(door.x / V), dgz = Math.floor(door.z / V);
  assert.equal(buildingMaterialAt(b, dgx, b.vox.baseVy, dgz), 'earth');
});

test('buildingMaterialAt: earth floor, wood roof/walls, hollow interior, door gap', () => {
  const w = oldTown(999);
  const b = Object.values(w.buildings)[0];
  const v = b.vox;
  const midX = v.gx0 + Math.floor(v.nx / 2), midZ = v.gz0 + Math.floor(v.nz / 2);
  assert.equal(buildingMaterialAt(b, midX, v.baseVy, midZ), 'earth', 'floor slab');
  assert.equal(buildingMaterialAt(b, midX, v.baseVy + v.ny - 1, midZ), 'wood', 'roof slab');
  // test the perimeter wall OPPOSITE the door (the door wall has a gap)
  const wallGx = v.door.axis === 'x' && v.door.side < 0 ? v.gx0 + v.nx - 1 : v.gx0;
  assert.equal(buildingMaterialAt(b, wallGx, v.baseVy + 2, midZ), 'wood', 'perimeter wall');
  assert.equal(buildingMaterialAt(b, midX, v.baseVy + 2, midZ), null, 'hollow interior');
  assert.equal(buildingMaterialAt(b, midX, v.baseVy - 1, midZ), null, 'below the floor');
  // door gap: 3 cells wide, open above the floor slab
  const dp = doorWorldPos(b);
  const dgx = Math.floor(dp.x / V), dgz = Math.floor(dp.z / V);
  assert.equal(buildingMaterialAt(b, dgx, v.baseVy + 1, dgz), null, 'door is open');
});

test('explosion carves global voxels and damages a nearby zombie', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  const z = _spawnZombie(w, b.id, wall.x, wall.z);
  const beforeHp = z.hp;
  w.explode(wall.x, b.baseY + 0.75, wall.z);
  assert.ok(w.destroyed.size > 0, 'voxels destroyed');
  assert.ok(z.hp < beforeHp, 'zombie took blast damage');
});

test('a shot to the head does HEADSHOT.MULT times the damage of a body shot', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const z = _spawnZombie(w, 'x', 600, 605);
  w.groundEntity(z);
  const feet = z.y;
  // fire a slow-ticked bullet along +z so gravity drop over the 2 m flight is nil
  const shootAt = (y) => {
    z.hp = 60;
    w.events.length = 0;
    w.projectiles.set('pr', {
      id: 'pr', kind: 'bullet', x: 600, y, z: 603,
      vx: 0, vy: 0, vz: 35, damage: 10, ownerId: 'shooter', life: 3, grounded: false,
    });
    for (let i = 0; i < 200 && w.projectiles.size; i++) w.tickProjectiles(1 / 240);
    return { dealt: 60 - z.hp, hit: w.events.find((e) => e.kind === 'arrowHit') };
  };
  const body = shootAt(feet + 1.0);
  const head = shootAt(feet + HEADSHOT.MIN_Y + 0.2);
  assert.equal(body.dealt, 10, 'body shot deals base weapon damage');
  assert.equal(body.hit.head, false);
  assert.equal(head.dealt, 10 * HEADSHOT.MULT, 'head shot is multiplied');
  assert.equal(head.hit.head, true);
  assert.equal(head.hit.by, 'shooter', 'event names the shooter so only they get the marker');
});

test('solidPointAt is 3D: true inside a wall voxel, false above the roof / after carving', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  assert.equal(w.solidPointAt(wall.x, b.baseY + 1.0, wall.z), true);
  assert.equal(w.solidPointAt(wall.x, b.baseY + b.height + 5, wall.z), false);
  w.explode(wall.x, b.baseY + 1.0, wall.z);
  assert.equal(w.solidPointAt(wall.x, b.baseY + 1.0, wall.z), false);
});

test('a fast rocket detonates on the NEAR wall, not the back wall (no tunneling)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.rot === 0);
  const v = b.vox;
  // fire from outside the +x wall, straight along -x through the building
  w.projectiles.set('pr', {
    id: 'pr', x: b.pos.x + b.size.w / 2 + 4, y: b.baseY + 1.0, z: b.pos.z,
    vx: -28, vy: 0, vz: 0, damage: 120, explosive: true, ownerId: 'x', life: 3, grounded: false,
  });
  for (let i = 0; i < 20 && w.projectiles.size; i++) w.tick(1 / 15);
  assert.ok(w.destroyed.size > 0, 'wall was carved');
  const gxVals = [...w.destroyed].map((k) => parseVkey(k)[0]);
  // near (+x) wall is gx0+nx-1; back (-x) wall is gx0
  assert.ok(gxVals.some((gx) => gx >= v.gx0 + v.nx - 2), 'near wall carved');
  assert.ok(!gxVals.some((gx) => gx <= v.gx0), 'back wall NOT carved (rocket did not tunnel)');
});

test('a thrown grenade bounces off a wall and detonates on its fuse (report eklil)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.rot === 0);
  const faceX = b.pos.x + b.size.w / 2; // outer face of the +x wall
  // throw it flat into that wall from just outside, point blank
  w.spawnProjectile({ id: 'thrower' }, WEAPONS.grenade,
    { x: faceX + 1.5, y: b.baseY + 1.5, z: b.pos.z }, { x: -1, y: 0, z: 0 });
  const p = [...w.projectiles.values()][0];
  assert.equal(p.kind, 'grenade');
  assert.equal(p.fuse, GRENADE.FUSE);

  // half the fuse in: it has hit the wall, bounced back out and is still live
  const dt = 1 / 30;
  for (let i = 0; i < GRENADE.FUSE / 2 / dt; i++) w.tickProjectiles(dt);
  assert.equal(w.projectiles.size, 1, 'contact does not detonate it');
  assert.ok(!w.events.some((e) => e.kind === 'explosion'), 'no explosion yet');
  assert.ok(p.x > faceX - 0.5, 'bounced off the wall instead of passing through it');
  assert.ok(p.vx > -1, 'it is no longer flying into the wall');

  // the rest of the fuse burns out and it goes off where it came to rest
  for (let i = 0; i < GRENADE.FUSE / 2 / dt + 2 && w.projectiles.size; i++) w.tickProjectiles(dt);
  assert.equal(w.projectiles.size, 0, 'detonated when the fuse ran out');
  const boom = w.events.find((e) => e.kind === 'explosion');
  assert.ok(boom, 'explosion event raised');
  assert.ok(Math.hypot(boom.x - p.x, boom.z - p.z) < 0.01, 'blast is where the grenade lay');
  assert.ok(p.grounded, 'it settled on the ground rather than jittering forever');

  // a grenade lying around is not arrow loot
  const h = makeHuman(w, { x: p.x, z: p.z, faction: true });
  w.projectiles.set('g2', { ...p, id: 'g2', grounded: true });
  w.handlePickupArrow(h, { projectileId: 'g2' });
  assert.ok(w.projectiles.has('g2'), 'the grenade stays where it is');
  assert.ok(!h.belt.some((s) => s && s.id === 'arrow'), 'and does not turn into an arrow');
});

test('pickaxe destroys the AIMED cell on a rotated building (no mirroring)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.rot > 1); // rot = π/2
  const v = b.vox;
  // aim at the +x wall from inside; the hit must land on gx0+nx-1, never gx0
  const origin = { x: b.pos.x, y: b.baseY + 1.2, z: b.pos.z };
  const res = w._damageAimedBlock(origin, { x: 1, y: 0, z: 0 }, 20, WEAPONS.pickaxe.blockDamage);
  assert.ok(res, 'hit a block');
  const [gx] = parseVkey(res.split(':').slice(0, 3).join(','));
  assert.equal(gx, v.gx0 + v.nx - 1, 'damaged the aimed (+x) wall, not the opposite one');
});

test('action log records and recalls a player action', () => {
  logAction({ playerId: 'pTest', ip: '1.2.3.4', action: 'craft', detail: { recipeId: 'bat' } });
  // another body after a death, the same connection: what led to it is still there (#74)
  logAction({ conn: 'cTest', playerId: 'h1', action: 'attack' }); logAction({ conn: 'cTest', playerId: 'h2', action: 'join' });
  assert.deepEqual(recentFor('cTest').map((x) => x.playerId), ['h1', 'h2']);
  const r = recentFor('pTest');
  assert.ok(r.length >= 1);
  assert.equal(r[r.length - 1].action, 'craft');
  assert.equal(r[r.length - 1].detail.recipeId, 'bat');
});

test('jump raises the player then gravity returns them to the ground', () => {
  const w = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  const b = Object.values(w.buildings)[0];
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z + b.size.d / 2 + 6, faction: true });
  h.controller = 'c0';
  w.applyControlledInput(h, 1 / 15); // init y on ground
  const ground = h.y;
  h.input = { x: 0, z: 0 }; h.jump = true;
  let peak = h.y;
  for (let i = 0; i < 30; i++) { w.applyControlledInput(h, 1 / 15); peak = Math.max(peak, h.y); }
  assert.ok(peak - ground > 0.4, 'jumped up');
  assert.ok(Math.abs(h.y - ground) < 0.05 && h.grounded, 'landed back on the ground');
});

test('AI entities spawned inside a building ground to the FLOOR, not the roof', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  // find a zombie whose building spawn point is on a footprint column
  let roofed = 0, total = 0;
  for (const z of w.zombies.values()) {
    const b = w.buildingAt(z.x, z.z);
    if (!b) continue;
    w.groundEntity(z);
    total++;
    if (z.y > b.baseY + 1.0) roofed++;
  }
  assert.ok(total > 0, 'some zombies spawn inside buildings');
  assert.equal(roofed, 0, `${roofed}/${total} zombies snapped to a roof`);
});

test('player spawns at floor level, not on the roof', () => {
  const w = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  const b = Object.values(w.buildings)[0];
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  h.controller = 'c0';
  w.applyControlledInput(h, 1 / 15);
  // floor slab top ≈ baseY+0.5; roof would be ≈ baseY+height (much higher)
  assert.ok(h.y < b.baseY + 1.0, `expected near floor, got ${h.y} (baseY ${b.baseY})`);
});

test('the door column is walkable across body height', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const dp = doorWorldPos(b);
  assert.equal(buildingBlockedAt(w.vctx, dp.x, dp.z), false);
});

test('a weapon-killed survivor is reaped: deadHumans + humanDie event fire', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const killer = makeHuman(w, { x: 600, z: 600, faction: true });
  killer.controller = 'c0';
  const victim = makeHuman(w, { x: 600, z: 601.2, faction: true });
  while (victim.hp > 0) applyDamage(victim, WEAPONS.bat.damage);
  w.tick(1 / 15);
  assert.equal(victim.dead, true, 'dead flag set by the death scan');
  assert.ok(w.deadHumans.some((h) => h.id === victim.id), 'enrolled in deadHumans');
  assert.ok(w.events.some((e) => e.kind === 'humanDie'), 'corpse event emitted');
  // a weapon-killed zombie is reaped the same tick too
  const z = _spawnZombie(w, 'x', 600, 605);
  while (z.hp > 0) applyDamage(z, WEAPONS.bat.damage);
  w.tick(1 / 15);
  assert.equal(w.zombies.has(z.id), false, 'zombie reaped');
});

test('a death says which way the body was knocked, for the ragdoll', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const me = makeHuman(w, { x: 600, z: 600, faction: true });
  me.controller = 'c0';
  const die = (kill, x = 600, z = 601.2) => {
    const zed = _spawnZombie(w, 'x', x, z);
    w.groundEntity(zed);
    zed.hp = 1;
    w.events.length = 0;
    kill(zed);
    w.tick(1 / 15);
    return w.events.find((e) => e.kind === 'zombieDie' && e.id === zed.id)?.push;
  };
  const blown = die((z) => w.explode(z.x - 1.5, z.y, z.z), 650, 650);
  assert.ok(blown.x > 3 && blown.y > 1 && blown.h === undefined, `a blast throws all of it away from itself: ${JSON.stringify(blown)}`);
  const shot = die((z) => w.projectiles.set('p', { id: 'p', kind: 'bullet', x: z.x, y: z.y + 1.1, z: z.z - 0.6, vx: 0, vy: 0, vz: 60, damage: 30, ownerId: me.id, life: 1, gravity: 0 }), 650, 650);
  assert.ok(shot.z > 2 && Math.abs(shot.x) < 0.5 && shot.h > 0.8 && shot.h < 1.4, `a bullet pushes along its flight, where it hit: ${JSON.stringify(shot)}`);
  const bitten = die((z) => applyDamage(z, 5));
  assert.ok(!bitten, 'no push when nothing pushed');
});

test('death events name the body that died (report hf0uu: death animation)', () => {
  // The client plays the death clip on the dying entity's OWN rig, which it can
  // only find by id — without it the body is swapped for the procedural corpse.
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const victim = makeHuman(w, { x: 600, z: 600, faction: true });
  const z = _spawnZombie(w, 'x', 600, 605);
  while (victim.hp > 0) applyDamage(victim, WEAPONS.bat.damage);
  while (z.hp > 0) applyDamage(z, WEAPONS.bat.damage);
  w.tick(1 / 15);
  assert.equal(w.events.find((e) => e.kind === 'humanDie')?.id, victim.id);
  assert.equal(w.events.find((e) => e.kind === 'zombieDie')?.id, z.id);
});

test('zombies cannot bite through walls; players cannot melee through walls', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.rot === 0);
  const v = b.vox;
  // player just INSIDE the +x wall; zombie just OUTSIDE it (~1m apart, wall between)
  const wallX = (v.gx0 + v.nx - 1 + 0.5) * V;
  const zMid = (v.gz0 + Math.floor(v.nz / 2) + 0.5) * V;
  const player = makeHuman(w, { x: wallX - 0.6, z: zMid, faction: true });
  player.controller = 'c0';
  w.applyControlledInput(player, 1 / 15);
  const zmb = _spawnZombie(w, 'x', wallX + 0.6, zMid);
  w.groundEntity(zmb);
  const hp0 = player.hp;
  zmb.attackCd = 0;
  tickZombie(w, zmb, 1 / 15, [player]);
  assert.equal(player.hp, hp0, 'zombie bite blocked by the wall');
  // player swings back through the wall: also blocked
  addToBelt(player, 'bat', 1, getItem('bat'));
  player.equipped = player.belt.findIndex((s) => s && s.id === 'bat');
  player.yaw = Math.atan2(zmb.x - player.x, zmb.z - player.z);
  const zhp0 = zmb.hp;
  player.attackCd = 0;
  w.handleAttack(player, {});
  assert.equal(zmb.hp, zhp0, 'player melee blocked by the wall');
  // sanity: with the wall blown open, the bite lands (revive the zombie — the
  // blast itself nearly kills it)
  w.explode(wallX, b.baseY + 1.2, zMid);
  zmb.hp = 60;
  zmb.dead = false;
  zmb.attackCd = 0;
  tickZombie(w, zmb, 1 / 15, [player]);
  assert.ok(player.hp < hp0, 'bite lands through the hole');
});

test('weapons can kill an NPC survivor but not a player body', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const npc = makeHuman(w, { x: 1, z: 0, faction: true });
  const player = makeHuman(w, { x: -1, z: 0, faction: true });
  player.controller = 'c0';
  const targets = w.weaponTargets();
  assert.ok(targets.includes(npc), 'NPC is a target');
  assert.ok(!targets.includes(player), 'player body is not a target');
});

test('trees are solid and clear after destruction', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const t = w.trees[0];
  assert.equal(w.isSolid(t.x, t.z), true);
  w.destroyedTrees.add(t.id);
  assert.equal(w.isSolid(t.x, t.z), false);
});

test('an RPG ground blast digs voxels and lowers support height', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  // pick open ground away from buildings
  const x = 80, z = -80;
  const before = w.supportHeight(x, z, Infinity);
  w.explode(x, before, z); // blast at ground level
  assert.ok(w.destroyed.size > 0, 'ground voxels destroyed');
  const after = w.supportHeight(x, z, Infinity);
  assert.ok(after < before, `ground lowered (${after} < ${before})`);
});

test('digging is capped at the ABSOLUTE bedrock level (tunnel floor is constant)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const x = 90, z = -90;
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const tVy = surfaceVyTerrain(gx, gz, w.seed);
  // hammer the column from the surface all the way down
  for (let gy = tVy; gy > BEDROCK_VY - 2; gy--) w.damageVoxel(gx, gy, gz, Infinity);
  // cells at/below bedrock refuse to break
  assert.equal(w.damageVoxel(gx, BEDROCK_VY, gz, Infinity), null);
  const floor = w.supportHeight(x, z, Infinity);
  assert.equal(floor, (BEDROCK_VY + 1) * V, 'support bottoms out at the bedrock top');
  // depth is uniform: a second column far away bottoms out at the SAME level
  const gx2 = Math.floor(-80 / V), gz2 = Math.floor(60 / V);
  const tVy2 = surfaceVyTerrain(gx2, gz2, w.seed);
  for (let gy = tVy2; gy > BEDROCK_VY - 2; gy--) w.damageVoxel(gx2, gy, gz2, Infinity);
  assert.equal(w.supportHeight(-80, 60, Infinity), (BEDROCK_VY + 1) * V);
});

test('materials: floor is earth, walls/roof are wood; durabilities differ', () => {
  assert.equal(materialOf('floor'), 'earth');
  assert.equal(materialOf('wall'), 'wood');
  assert.equal(materialOf('roof'), 'wood');
  assert.ok(durabilityOf('wood') > durabilityOf('earth'));
});

test('crackStage worsens as health drops', () => {
  assert.equal(crackStage(1), 0);
  assert.ok(crackStage(0.5) >= 1);
  assert.ok(crackStage(0.05) > crackStage(0.5));
});

test('damageVoxel: wood needs more pickaxe hits to break than earth', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const v = b.vox;
  const dmg = WEAPONS.pickaxe.blockDamage;
  // a perimeter wall voxel (wood), away from the door
  const midZ = v.gz0 + Math.floor(v.nz / 2);
  const wall = [v.gx0 + v.nx - 1, v.baseVy + 2, midZ];
  let wallHits = 0;
  while (w.damageVoxel(...wall, dmg) === 'damaged' && wallHits < 20) wallHits++;
  wallHits++; // the breaking hit
  assert.ok(w.destroyed.has(vkey(...wall)), 'wall voxel broke');
  // an interior floor voxel (earth)
  const floor = [v.gx0 + Math.floor(v.nx / 2), v.baseVy, midZ];
  let floorHits = 0;
  while (w.damageVoxel(...floor, dmg) === 'damaged' && floorHits < 20) floorHits++;
  floorHits++;
  assert.ok(w.destroyed.has(vkey(...floor)), 'floor voxel broke');
  assert.ok(wallHits > floorHits, `wood(${wallHits}) > earth(${floorHits})`);
  assert.equal(Math.ceil(durabilityOf('wood') / dmg), wallHits);
});

test('per-weapon blockDamage: pickaxe > bat > fists', () => {
  assert.ok(WEAPONS.pickaxe.blockDamage > WEAPONS.bat.blockDamage);
  assert.ok(WEAPONS.bat.blockDamage > WEAPONS.fists.blockDamage);
});

test('a non-pickaxe weapon chips the aimed wall (no entity, building only)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings).find((x) => x.rot === 0);
  const origin = { x: b.pos.x + b.size.w / 2 + 0.6, y: b.baseY + 1.0, z: b.pos.z };
  const dir = { x: -1, y: 0, z: 0 };
  const res = w._damageAimedBlock(origin, dir, 2.2, WEAPONS.bat.blockDamage, { tree: false, ground: false });
  assert.ok(res && res.includes(':'), `bat chipped a block: ${res}`);
  assert.ok(w.netWorld().vox.health.length > 0, 'block is now damaged');
});

test('netWorld keeps building safety + container searched state alongside vox', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  b.containers[0].searched = true;
  const nw = w.netWorld();
  assert.ok(nw.buildings[b.id], 'buildings are in netWorld');
  assert.ok(['safe', 'unsafe'].includes(nw.buildings[b.id].safety), 'safety present');
  assert.equal(nw.buildings[b.id].containers[0].searched, true, 'searched state present');
  assert.ok(Array.isArray(nw.vox.destroyed) && Array.isArray(nw.vox.health), 'vox payload present');
});

test('snapshot round-trips destroyed voxels and voxel health', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  w.explode(wall.x, b.baseY + 1.0, wall.z);
  assert.ok(w.destroyed.size > 0 && w.voxHealth.size > 0);
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const w2 = new World(snap.seed, { layout: oldTown(snap.seed), layout: oldTown(snap.seed) });
  w2.applySnapshot(snap);
  assert.deepEqual([...w2.destroyed].sort(), [...w.destroyed].sort());
  assert.equal(w2.voxHealth.size, w.voxHealth.size);
  assert.equal(w2.vctx.destroyed, w2.destroyed, 'vctx still references the live set');
});

test('drop then pick up an item round-trips through the world', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 5, z: 5, faction: true });
  addToBelt(h, 'wood', 10, getItem('wood'));
  w.handleDropItem(h, { from: { zone: 'belt', index: 0 } });
  assert.equal(w.droppedItems.size, 1, 'one dropped item exists');
  assert.ok(!h.belt.some((s) => s && s.id === 'wood'), 'removed from belt');
  const it = [...w.droppedItems.values()][0];
  // move the player onto it and pick up
  h.x = it.x; h.z = it.z;
  w.handlePickupItem(h, { id: it.id });
  assert.equal(w.droppedItems.size, 0, 'picked up');
  assert.ok(h.belt.some((s) => s && s.id === 'wood' && s.qty === 10), 'back in belt');
});

// ---- water ----

function totalFill(w) {
  let s = 0;
  for (const f of w.water.values()) s += f;
  return s;
}

function settleWater(w, max = 3000) {
  const { tickWater } = waterModule;
  let n = 0;
  while (w.waterActive.size && n++ < max) tickWater(w);
  return n;
}

let waterModule;
test('water init: deterministic, below the table, not inside buildings', async () => {
  waterModule = await import('../server/water.js');
  const a = new World(1337, { layout: oldTown(1337), layout: oldTown(1337) });
  const b = new World(1337, { layout: oldTown(1337), layout: oldTown(1337) });
  assert.ok(a.water.size > 500, `lakes exist (${a.water.size} cells)`);
  assert.equal(a.water.size, b.water.size, 'deterministic');
  const { WATER } = await import('../shared/constants.js');
  const { buildingAtCell } = await import('../shared/voxel.js');
  for (const k of a.water.keys()) {
    const [gx, gy, gz] = parseVkey(k);
    assert.ok((gy + 1) * V <= WATER.LEVEL + V, `cell ${k} at/below the table`);
    assert.equal(buildingAtCell(a.vctx, gx, gz), null, 'no water inside footprints');
    break; // spot-check structure; full scan below
  }
  let inBuildings = 0;
  for (const k of a.water.keys()) {
    const [gx, , gz] = parseVkey(k);
    if (buildingAtCell(a.vctx, gx, gz)) inBuildings++;
  }
  assert.equal(inBuildings, 0);
});

test('a sea always exists near the spawn house', () => {
  const w = new World(4242, { layout: oldTown(4242), layout: oldTown(4242) });
  const spawn = w.buildings[w.safeSpawnBuildings[0]];
  let near = 0;
  for (const k of w.water.keys()) {
    const [gx, , gz] = parseVkey(k);
    if (Math.hypot(gx * V - spawn.pos.x, gz * V - spawn.pos.z) < 60) near++;
  }
  assert.ok(near > 1000, `sea near spawn (${near} water cells within 60m)`);
  // the basin must never intersect a building footprint
  for (const b of Object.values(w.buildings)) {
    const half = Math.max(b.size.w, b.size.d) / 2;
    assert.ok(Math.hypot(b.pos.x + 75, b.pos.z + 39) >= 16 + half, `building ${b.id} clear of the basin`);
  }
});

test('water equalizes into a dug hole and conserves total volume', () => {
  const w = new World(1337, { layout: oldTown(1337), layout: oldTown(1337) });
  settleWater(w);
  w.waterChanges.clear();
  const before = totalFill(w);
  // find a surface water cell and blast the bed beneath it
  let cell = null;
  for (const k of w.water.keys()) {
    const [gx, gy, gz] = parseVkey(k);
    if (!w.water.has(vkey(gx, gy + 1, gz)) && w.water.get(k) >= 6) { cell = [gx, gy, gz]; break; }
  }
  assert.ok(cell, 'found a lake surface cell');
  const [gx, , gz] = cell;
  const tVy = surfaceVyTerrain(gx, gz, w.seed);
  w.damageVoxel(gx, tVy, gz, Infinity);
  w.damageVoxel(gx, tVy - 1, gz, Infinity);
  const ticks = settleWater(w);
  assert.ok(ticks < 3000, 'sim settles');
  assert.equal(w.water.get(vkey(gx, tVy, gz)), 8, 'hole filled with water');
  assert.equal(w.water.get(vkey(gx, tVy - 1, gz)), 8, 'deeper hole cell filled too');
  assert.equal(totalFill(w), before, 'volume conserved');
  assert.ok(w.waterChanges.size > 0, 'net deltas were buffered');
});

test('water spreads sideways to lower neighbors; thin puddles stop; empty cells vanish', () => {
  const w = new World(1337, { layout: oldTown(1337), layout: oldTown(1337) });
  settleWater(w);
  // hand-place an isolated full cell on high, flat, open ground (far from lakes)
  const gx = Math.floor(500 / V), gz = Math.floor(500 / V);
  const gy = surfaceVyTerrain(gx, gz, w.seed) + 1; // resting on the surface
  const k = vkey(gx, gy, gz);
  w.water.set(k, 8);
  w.waterActive.add(k);
  const before = totalFill(w);
  settleWater(w);
  assert.equal(totalFill(w), before, 'volume conserved while spreading');
  const f = w.water.get(k) || 0;
  assert.ok(f < 8, 'source cell drained below full');
  // neighbors received water
  const spread = [vkey(gx + 1, gy, gz), vkey(gx - 1, gy, gz), vkey(gx, gy, gz + 1), vkey(gx, gy, gz - 1)]
    .filter((nk) => w.water.has(nk)).length;
  assert.ok(spread >= 1, 'water spread to at least one neighbor');
  // all remaining cells respect MIN_SPREAD equilibrium (no cell can still give)
  assert.equal(w.waterActive.size, 0, 'settled');
});

test('lakes level globally: open-surface spread ≤ 1 unit after disturbances', async () => {
  const { tickWater } = waterModule;
  const { solidVoxel } = await import('../shared/voxel.js');
  const w = new World(1337, { layout: oldTown(1337), layout: oldTown(1337) });
  const settle = () => {
    let n = 0;
    do { tickWater(w); n++; } while ((w.waterActive.size || w._waterUnsettled) && n < 30000);
    return n;
  };
  settle();
  w.explode(-75, -4.2, -39); // deep in the sea
  w.explode(-68, -2.5, -33); // shore
  assert.ok(settle() < 30000, 'settles after explosions');
  // per connected component, all OPEN surface cells (no solid ceiling) within 1 unit
  const seen = new Set();
  for (const k0 of w.water.keys()) {
    if (seen.has(k0)) continue;
    const stack = [k0];
    seen.add(k0);
    let min = Infinity, max = -Infinity, cells = 0;
    while (stack.length) {
      const k = stack.pop();
      cells++;
      const [gx, gy, gz] = parseVkey(k);
      if (!w.water.has(vkey(gx, gy + 1, gz)) && !solidVoxel(w.vctx, gx, gy + 1, gz)) {
        const L = gy * 8 + w.water.get(k);
        if (L < min) min = L;
        if (L > max) max = L;
      }
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        const nk = vkey(gx + dx, gy + dy, gz + dz);
        if (!seen.has(nk) && w.water.has(nk)) { seen.add(nk); stack.push(nk); }
      }
    }
    if (cells >= 10 && max > -Infinity) {
      assert.ok(max - min <= 1, `lake (${cells} cells) is flat (spread ${max - min})`);
    }
  }
});

test('water snapshot round-trips; old snapshots without water keep fresh init', () => {
  const w = new World(1337, { layout: oldTown(1337), layout: oldTown(1337) });
  settleWater(w);
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const w2 = new World(snap.seed, { layout: oldTown(snap.seed), layout: oldTown(snap.seed) });
  w2.applySnapshot(snap);
  assert.equal(w2.water.size, w.water.size);
  assert.equal(totalFill(w2), totalFill(w));
  // old snapshot (no water field): fresh init survives
  delete snap.water;
  const w3 = new World(snap.seed, { layout: oldTown(snap.seed), layout: oldTown(snap.seed) });
  const initSize = w3.water.size;
  w3.applySnapshot(snap);
  assert.equal(w3.water.size, initSize, 'fresh init kept when snapshot has no water');
});

test('debug loadout includes the RPG and rockets', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  grantDebugLoadout(w, h);
  assert.ok(h.belt.some((s) => s && s.id === 'rpg'), 'has rpg');
  assert.ok(h.belt.some((s) => s && s.id === 'rocket'), 'has rockets');
  assert.ok(h.belt.some((s) => s && s.id === 'pickaxe'), 'has pickaxe');
});

test('addToBelt stacks materials and reports overflow', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  const def = getItem('wood');
  const leftover = addToBelt(h, 'wood', 10, def);
  assert.equal(leftover, 0);
  assert.equal(h.belt.find((s) => s && s.id === 'wood').qty, 10);
});

test('wall-blocked zombies path around through the door and reach the target', () => {
  // With A* pathing (path.js), zombies behind a wall no longer press against
  // it gnawing — walking around through the door is far cheaper than the
  // ~27 s chew, so they route in and bite the target instead.
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  w.zombies.clear();
  for (const id of [...w.humans.keys()]) w.humans.delete(id);
  const b = Object.values(w.buildings)[0];
  const v = b.vox;
  const target = makeHuman(w, { x: b.pos.x, z: b.pos.z });
  target.controller = 'c1'; // player-controlled: stands still
  target.input = { x: 0, z: 0 };
  w.humans.set(target.id, target);
  // door is on the west side of this building — attack the east wall
  const wallFaceX = (v.gx0 + v.nx) * 0.5; // outer face plane of the east wall
  const zs = [];
  for (let i = 0; i < 4; i++) {
    zs.push(spawnZombie(w, b.id, wallFaceX + 1.2 + i * 0.3, b.pos.z + (i - 1.5) * 0.8));
  }
  const dt = 1 / 15;
  const hpBefore = target.hp;
  for (let i = 0; i < 15 * 30; i++) {
    w.tick(dt);
    w.events.length = 0;
    for (const z of zs) {
      assert.ok(!w.isSolid(z.x, z.z), 'zombie center never inside a solid cell');
    }
    if (target.hp <= 0) break; // reached and killed — done
  }
  assert.ok(target.hp < hpBefore, 'zombies reached the target through the door');
});


test('your own rocket hurts you, not your friends; height counts (report fx81z)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) }), y = 2;
  const mk = (x, c) => { const h = makeHuman(w, { x, z: 500, faction: true }); h.controller = c; h.y = y; return h; };
  const me = mk(500, 'c1'), mate = mk(501, 'c2');
  w.explode(500.5, y, 500, me.id);
  assert.ok(me.hp < me.maxHp && me.hp > 0, `took ${me.maxHp - me.hp}`);
  assert.equal(mate.hp, mate.maxHp);
  const hp = me.hp;
  w.explode(500, y - 8, 500, me.id);
  assert.equal(me.hp, hp, 'far below');
});

test('a gate opens, lets people and zombies through, and will not shut on anyone (report ig0ju)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) }), h = makeHuman(w, { x: 500, z: 502, faction: true });
  const g = { id: 'g1', type: 'gate', x: 500, z: 500, rot: 0, hp: 250 };
  w.structures.set('g1', g);
  assert.equal(w.isSolid(500, 500), true);
  w.handleUseDoor(h, { doorId: 'g1' });
  assert.equal(w.isSolid(500, 500), false);
  assert.equal(w.netWorld().structures.find((s) => s.id === 'g1').open, true);
  h.z = 500;
  w.handleUseDoor(h, { doorId: 'g1' });
  assert.equal(g.open, true, 'somebody stands in it');
  h.z = 502;
  w.handleUseDoor(h, { doorId: 'g1' });
  assert.equal(w.isSolid(500, 500), true);
  h.z = 520;
  w.handleUseDoor(h, { doorId: 'g1' });
  assert.equal(g.open, false, 'out of reach');
});

test('a zombie on the floor below does not shove you (report wqkvc)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const h = makeHuman(w, { x: 600, z: 600, faction: true });
  const z = _spawnZombie(w, 'x', 600.2, 600);
  h.y = 6.5; z.y = 3;
  w.separateEntities();
  assert.deepEqual([h.x, z.x], [600, 600.2], 'a storey apart: nobody moves');
  z.y = 6;
  w.separateEntities();
  assert.ok(h.x < 600 && z.x > 600.2, 'on the same floor they still make room');
});

test('whoever hit a body is told, and whether it was the last hit (report i12bp)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const me = makeHuman(w, { x: 640, z: 650, faction: true });
  me.controller = 'c0';
  const shoot = (hp) => {
    const z = _spawnZombie(w, 'x', 650, 650);
    w.groundEntity(z);
    z.hp = hp;
    w.events.length = 0;
    w.projectiles.set('p', { id: 'p', kind: 'bullet', x: 650, y: z.y + 1, z: 649.4, vx: 0, vy: 0, vz: 60, damage: 30, ownerId: me.id, life: 1 });
    w.tickProjectiles(1 / 15);
    w.zombies.delete(z.id);
    return w.events.find((e) => e.kind === 'arrowHit');
  };
  const { hit, kill, by } = shoot(100);
  assert.deepEqual([hit, kill, by], [1, undefined, me.id]);
  assert.equal(shoot(10).kill, 1);
  w.events.length = 0;
  w.explode(700, 5, 700, me.id);
  assert.equal(w.events.find((e) => e.kind === 'explosion').hit, undefined, 'hit nobody: no marker');
});

test('a blast takes the door before the wall around it (report 8uu1d)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const d = [...w.doors.values()][0];
  for (const open of [false, true]) {
    Object.assign(d, { hp: 150, broken: false, open });
    w.explode(d.x + (d.axis === 'x' ? 2 : 0), d.y + 1, d.z + (d.axis === 'z' ? 2 : 0), null);
    assert.equal(d.broken, true, `open: ${open}`);
  }
  assert.ok(w.events.some((e) => e.kind === 'doorBreak'));
  Object.assign(d, { hp: 150, broken: false });
  w.explode(d.x + 12, d.y, d.z, null);
  assert.equal(d.hp, 150, 'far away: untouched');
});

test('raised beds are solid, can be jumped onto and nobody gets stuck in one (report 7siih)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  w.trees.length = 0; w.treeBuckets.clear();
  const at = { x: 650, z: 650 };
  for (const t of w.vctx.buildings) assert.ok(Math.hypot(t.pos.x - at.x, t.pos.z - at.z) > 30);
  w.structures.set('g', { id: 'g', type: 'garden', ...at, rot: 0, hp: 100 });
  assert.equal(w.isSolid(651, 650), true);
  const h = makeHuman(w, { x: 646.5, z: 650, faction: true });
  h.controller = 'c';
  h.input = { x: 1, z: 0 };
  for (let i = 0; i < 45; i++) w.applyControlledInput(h, 1 / 15);
  assert.ok(h.x < 648.5, `walked to ${h.x.toFixed(2)}`);
  h.jump = true;
  for (let i = 0; i < 12; i++) w.applyControlledInput(h, 1 / 15);
  assert.ok(h.x > 648.6, `jumped to ${h.x.toFixed(2)}`);
  for (let i = 0; i < 60; i++) w.applyControlledInput(h, 1 / 15);
  assert.ok(h.x > 651.6, `and off the other side: ${h.x.toFixed(2)}`);
  const npc = makeHuman(w, { x: 650.2, z: 650, faction: true });
  for (let i = 0; i < 30; i++) w.groundEntity(npc);
  assert.equal(w.bedAt(npc.x, npc.z), null, 'pushed out of a bed placed on top of them');
});

test('a torch goes on the wall you look at, and falls when that wall goes (report k7lt6)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  h.controller = 'c';
  h.y = b.baseY + 0.5;
  // stand in front of whichever wall is free of doors and windows
  const half = (b.vox.nx * 0.5) / 2;
  h.x = b.pos.x + half - 2; h.z = b.pos.z + 1.6; h.yaw = Math.PI / 2; h.pitch = 0;
  for (const [slot, qty] of [[0, 3]]) h.belt[slot] = { id: 'torch', qty };
  h.equipped = 0;
  w.handlePlaceTorch(h);
  const t = [...w.structures.values()].find((s) => s.type === 'torch');
  assert.ok(t?.wall, JSON.stringify(t));
  assert.ok(t.y > h.y + 0.8, 'up on the wall');
  assert.ok(Math.abs(t.x - (b.pos.x + half - 0.5)) < 0.2, `at the wall's face: ${t.x}`);
  assert.equal(h.belt[0].qty, 2);
  h.attackCd = 0;
  w.handlePlaceTorch(h);
  assert.equal([...w.structures.values()].filter((s) => s.wall).length, 1, 'not two in one spot');
  const on = t.on.split(',').map(Number);
  w.damageVoxel(...on, Infinity);
  assert.ok(!w.structures.has(t.id) && [...w.droppedItems.values()].some((i) => i.itemId === 'torch'), 'drops with its wall');
  // looking down: planted in the ground as before
  h.attackCd = 0; h.pitch = -1; h.x = b.pos.x; h.z = b.pos.z;
  w.handlePlaceTorch(h);
  assert.ok([...w.structures.values()].some((s) => s.type === 'torch' && !s.wall));
});
