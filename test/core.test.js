// Core feature tests for the authoritative server logic. Run with `npm test`
// (uses Node's built-in test runner — no socket/browser needed).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../server/World.js';
import { assignStructure, unassignStructure, grantDebugLoadout } from '../server/Player.js';
import { makeHuman, addToBelt, equippedWeaponId } from '../server/Survivor.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { applyDamage, meleeHit } from '../server/combat.js';
import { generateWorld, localToWorld, makeRng } from '../shared/worldgen.js';
import { terrainHeight } from '../shared/terrain.js';
import { isBuildingSolidAt, carveBuilding, localDims, key, solidLocal, isSolidVoxelAt } from '../shared/voxel.js';
import { logAction, recentFor } from '../server/log.js';
import { PLAYER } from '../shared/constants.js';
import { spawnZombie as _spawnZombie } from '../server/Zombie.js';
import { EXPLOSION } from '../shared/constants.js';
import { canAfford, payCost, CRAFT_RECIPES } from '../shared/recipes.js';
import { getItem } from '../shared/items.js';
import { WEAPONS, SAFETY } from '../shared/constants.js';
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

test('scavenging loots a container into the shared inventory and marks it looted', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const c = b.containers[0];
  const cw = localToWorld(b, c.lx, c.lz);
  const h = makeHuman(w, { x: cw.x, z: cw.z, faction: true });

  const before = Object.values(w.globalInventory).reduce((s, n) => s + n, 0);
  const res = w.handleScavenge(h, { buildingId: b.id, containerId: c.id });
  const after = Object.values(w.globalInventory).reduce((s, n) => s + n, 0);

  assert.ok(res && res.loot.length > 0, 'returned loot');
  assert.ok(after > before, 'global inventory grew');
  assert.equal(c.looted, true, 'container marked looted');

  // second attempt yields nothing (already looted)
  const res2 = w.handleScavenge(h, { buildingId: b.id, containerId: c.id });
  assert.equal(res2, undefined);
});

test('scavenging is rejected when out of interaction range', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const c = b.containers[0];
  const h = makeHuman(w, { x: b.pos.x + 100, z: b.pos.z + 100, faction: true });
  const res = w.handleScavenge(h, { buildingId: b.id, containerId: c.id });
  assert.equal(res, undefined);
  assert.equal(c.looted, false);
});

test('crafting deducts materials and yields the item; requires a bench', () => {
  const w = new World(999);
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  // stock materials for a bat
  w.globalInventory = { wood: 10, metal: 5, nails: 10 };

  // without a bench -> blocked
  w.handleCraft(h, { recipeId: 'bat' });
  assert.equal(equippedWeaponId(h), null);
  assert.ok(w.globalInventory.wood === 10, 'no materials spent without bench');

  // place a bench next to the player
  w.structures.set('s0', { id: 's0', type: 'bench', x: b.pos.x, z: b.pos.z, buildingId: b.id });
  w.handleCraft(h, { recipeId: 'bat' });
  assert.ok(w.globalInventory.wood < 10, 'materials were spent');
  assert.ok(h.belt.some((s) => s && s.id === 'bat'), 'bat added to belt');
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
  const w = new World(999);
  const z = spawnZombie(w, Object.keys(w.buildings)[0], 0, 0);
  const hits = Math.ceil(z.hp / WEAPONS.bat.damage);
  assert.equal(hits, 3, 'bat takes 3 hits to kill a 60hp zombie');
  let dead = false;
  for (let i = 0; i < hits; i++) dead = applyDamage(z, WEAPONS.bat.damage);
  assert.equal(dead, true);
  assert.ok(z.hp <= 0);
});

test('a chasing zombie faces its target (yaw is set, not stuck at 0)', () => {
  const w = new World(999);
  const z = spawnZombie(w, 'x', 0, 0);
  const human = makeHuman(w, { x: 6, z: 0, faction: true }); // due +x
  tickZombie(w, z, 0.1, [human]);
  // forward convention is atan2(dx, dz); target at +x => yaw ≈ +π/2
  assert.ok(Math.abs(z.yaw - Math.PI / 2) < 0.01, `expected ~${Math.PI / 2}, got ${z.yaw}`);
});

test('meleeHit only connects within range and frontal cone', () => {
  const w = new World(999);
  const inFront = spawnZombie(w, 'x', 0, 1); // 1m ahead (yaw 0 faces +z)
  const behind = spawnZombie(w, 'x', 0, -1);
  const far = spawnZombie(w, 'x', 0, 10);
  const hit = meleeHit(0, 0, 0, WEAPONS.bat, w.zombies.values());
  assert.equal(hit.id, inFront.id);
  assert.notEqual(hit.id, behind.id);
  assert.notEqual(hit.id, far.id);
});

test('a zombie attack flips a safe building to unsafe after the dwell time', () => {
  const w = new World(999);
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  spawnZombie(w, b.id, b.pos.x, b.pos.z);
  // simulate enough ticks for the dwell timer to elapse
  const steps = Math.ceil(SAFETY.UNSAFE_DWELL / 0.1) + 2;
  for (let i = 0; i < steps; i++) w.tick(0.1);
  assert.equal(w.buildings[b.id].safety, 'unsafe');
});

test('structures can be placed anywhere on open ground, but not on a solid cell', () => {
  const w = new World(999);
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

test('belt move from global pulls a material stack into the private belt', () => {
  const w = new World(999);
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  w.globalInventory = { wood: 20 };
  w.handleBeltMove(h, { from: { zone: 'global', id: 'wood' }, to: { zone: 'belt', index: 0 }, qty: 5 });
  assert.equal(w.globalInventory.wood, 15);
  assert.ok(h.belt.some((s) => s && s.id === 'wood' && s.qty === 5));
});

test('snapshot round-trips inventory, structures and looted state', () => {
  const w = new World(4242);
  w.addMaterial('wood', 17);
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  b.containers[0].looted = true;
  w.structures.set('s0', { id: 's0', type: 'bench', x: b.pos.x, z: b.pos.z, rot: 0, hp: 150, buildingId: b.id });

  const snap = w.snapshot();
  const w2 = new World(snap.seed);
  w2.applySnapshot(snap);

  assert.equal(w2.seed, 4242);
  assert.equal(w2.globalInventory.wood, 17);
  assert.equal(w2.structures.size, 1);
  assert.equal(w2.buildings[b.id].containers[0].looted, true);
});

test('tower garrison: assign mans the tower (cap 1), remove frees it', () => {
  const w = new World(999);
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

test('terrain height is deterministic for a seed', () => {
  assert.equal(terrainHeight(12.3, -45.6, 999), terrainHeight(12.3, -45.6, 999));
  assert.notEqual(terrainHeight(0, 0, 1), terrainHeight(0, 0, 2));
});

test('building voxels: walls are solid, the door is a gap', () => {
  const w = generateWorld(999);
  const b = Object.values(w.buildings)[0];
  const destroyed = new Set();
  // a point just inside the -x wall
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  assert.equal(isBuildingSolidAt(b, wall.x, wall.z, destroyed), true);
  // the door is centered on the +z wall
  const door = localToWorld(b, 0, b.size.d / 2 - 0.25);
  assert.equal(isBuildingSolidAt(b, door.x, door.z, destroyed), false);
});

test('carving a wall opens a hole (collision turns off there)', () => {
  const w = generateWorld(999);
  const b = Object.values(w.buildings)[0];
  const destroyed = new Set();
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  assert.equal(isBuildingSolidAt(b, wall.x, wall.z, destroyed), true);
  const carved = carveBuilding(b, b.baseY, wall.x, b.baseY + 1.0, wall.z, EXPLOSION.CARVE_RADIUS, destroyed);
  assert.ok(carved > 0, 'voxels carved');
  assert.equal(isBuildingSolidAt(b, wall.x, wall.z, destroyed), false);
});

test('explosion carves building voxels and damages a nearby zombie', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  const z = _spawnZombie(w, b.id, wall.x, wall.z);
  const beforeHp = z.hp;
  w.explode(wall.x, b.baseY + 0.75, wall.z);
  assert.ok(b.destroyed.size > 0, 'building voxels destroyed');
  assert.ok(z.hp < beforeHp, 'zombie took blast damage');
});

test('isSolidVoxelAt is 3D: true inside a wall voxel, false above the roof / after carving', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  assert.equal(isSolidVoxelAt(b, wall.x, b.baseY + 1.0, wall.z, b.destroyed), true);
  assert.equal(isSolidVoxelAt(b, wall.x, b.baseY + b.height + 5, wall.z, b.destroyed), false);
  carveBuilding(b, b.baseY, wall.x, b.baseY + 1.0, wall.z, 1.0, b.destroyed);
  assert.equal(isSolidVoxelAt(b, wall.x, b.baseY + 1.0, wall.z, b.destroyed), false);
});

test('a fast rocket detonates on the NEAR wall, not the back wall (no tunneling)', () => {
  const w = new World(999);
  const b = Object.values(w.buildings).find((x) => x.rot === 0) || Object.values(w.buildings)[0];
  const dims = localDims(b);
  // fire from outside the +x wall, straight along -x through the building
  w.projectiles.set('pr', {
    id: 'pr', x: b.pos.x + b.size.w / 2 + 4, y: b.baseY + 1.0, z: b.pos.z,
    vx: -28, vy: 0, vz: 0, damage: 120, explosive: true, ownerId: 'x', life: 3, grounded: false,
  });
  for (let i = 0; i < 20 && w.projectiles.size; i++) w.tick(1 / 15);
  assert.ok(b.destroyed.size > 0, 'wall was carved');
  const iVals = [...b.destroyed].map((k) => parseInt(k.split(',')[0], 10));
  // near (+x) wall is i = nx-1; back (-x) wall is i = 0
  assert.ok(iVals.some((i) => i >= dims.nx - 2), 'near wall carved');
  assert.ok(!iVals.some((i) => i <= 0), 'back wall NOT carved (rocket did not tunnel)');
});

test('action log records and recalls a player action', () => {
  logAction({ playerId: 'pTest', ip: '1.2.3.4', action: 'craft', detail: { recipeId: 'bat' } });
  const r = recentFor('pTest');
  assert.ok(r.length >= 1);
  assert.equal(r[r.length - 1].action, 'craft');
  assert.equal(r[r.length - 1].detail.recipeId, 'bat');
});

test('jump raises the player then gravity returns them to the ground', () => {
  const w = new World(4242);
  const b = Object.values(w.buildings)[0];
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z + b.size.d / 2 + 6, faction: true });
  h.controller = 'c0';
  w.applyControlledInput(h, 1 / 15); // init y on ground
  const ground = h.y;
  h.input = { x: 0, z: 0 }; h.jump = true;
  let peak = h.y;
  for (let i = 0; i < 30; i++) { w.applyControlledInput(h, 1 / 15); peak = Math.max(peak, h.y); }
  assert.ok(peak - ground > 0.6, 'jumped up');
  assert.ok(Math.abs(h.y - ground) < 0.05 && h.grounded, 'landed back on the ground');
});

test('player spawns at floor level, not on the roof', () => {
  const w = new World(4242);
  const b = Object.values(w.buildings)[0];
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  h.controller = 'c0';
  w.applyControlledInput(h, 1 / 15);
  // floor slab top ≈ baseY+0.5; roof would be ≈ baseY+height (much higher)
  assert.ok(h.y < b.baseY + 1.0, `expected near floor, got ${h.y} (baseY ${b.baseY})`);
});

test('the door column is walkable across body height', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  // door is centered on the +z wall
  const door = localToWorld(b, 0, b.size.d / 2 - 0.25);
  assert.equal(isBuildingSolidAt(b, door.x, door.z, b.destroyed), false);
});

test('weapons can kill an NPC survivor but not a player body', () => {
  const w = new World(999);
  const npc = makeHuman(w, { x: 1, z: 0, faction: true });
  const player = makeHuman(w, { x: -1, z: 0, faction: true });
  player.controller = 'c0';
  const targets = w.weaponTargets();
  assert.ok(targets.includes(npc), 'NPC is a target');
  assert.ok(!targets.includes(player), 'player body is not a target');
});

test('trees are solid and clear after destruction', () => {
  const w = new World(999);
  const t = w.trees[0];
  assert.equal(w.isSolid(t.x, t.z), true);
  w.destroyedTrees.add(t.id);
  assert.equal(w.isSolid(t.x, t.z), false);
});

test('an RPG ground blast leaves a crater that lowers support height', () => {
  const w = new World(999);
  // pick open ground away from buildings
  const x = 80, z = -80;
  const before = w.supportHeight(x, z, Infinity);
  w.explode(x, before, z); // blast at ground level
  assert.ok(w.digs.length > 0, 'dig/crater recorded');
  const after = w.supportHeight(x, z, Infinity);
  assert.ok(after < before, `ground lowered (${after} < ${before})`);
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

test('damageBlock: wood needs more pickaxe hits to break than earth', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const dmg = WEAPONS.pickaxe.blockDamage;
  const wallKey = '0,1,1'; // perimeter wall voxel (wood)
  let wallHits = 0;
  while (!b.destroyed.has(wallKey) && wallHits < 20) { w.damageBlock(b, wallKey, 'wall', dmg); wallHits++; }
  // an earth (floor) voxel
  const floorKey = '1,0,1';
  let floorHits = 0;
  while (!b.destroyed.has(floorKey) && floorHits < 20) { w.damageBlock(b, floorKey, 'floor', dmg); floorHits++; }
  assert.ok(wallHits > floorHits, `wood(${wallHits}) > earth(${floorHits})`);
  assert.equal(Math.ceil(durabilityOf('wood') / dmg), wallHits);
});

test('digGround merges repeated hits and deepens (bounded list) + lowers ground', () => {
  const w = new World(999);
  const x = 70, z = -70;
  const h0 = terrainHeight(x, z, w.seed, w.digs);
  w.digGround(x, z, WEAPONS.pickaxe.blockDamage, 0.7);
  w.digGround(x + 0.1, z, WEAPONS.pickaxe.blockDamage, 0.7); // within merge distance
  assert.equal(w.digs.length, 1, 'merged into one dig');
  assert.ok(w.digs[0].depth > 0.3, 'deepened');
  assert.ok(terrainHeight(x, z, w.seed, w.digs) < h0, 'ground lowered');
});

test('per-weapon blockDamage: pickaxe > bat > fists', () => {
  assert.ok(WEAPONS.pickaxe.blockDamage > WEAPONS.bat.blockDamage);
  assert.ok(WEAPONS.bat.blockDamage > WEAPONS.fists.blockDamage);
});

test('a non-pickaxe weapon chips the aimed wall (no entity, building only)', () => {
  const w = new World(999);
  const b = Object.values(w.buildings).find((x) => x.rot === 0) || Object.values(w.buildings)[0];
  const origin = { x: b.pos.x + b.size.w / 2 + 0.6, y: b.baseY + 1.0, z: b.pos.z };
  const dir = { x: -1, y: 0, z: 0 };
  const res = w._damageAimedBlock(origin, dir, 2.2, WEAPONS.bat.blockDamage, { tree: false, ground: false });
  assert.ok(res && res.includes(':'), `bat chipped a block: ${res}`);
  assert.ok(w.netWorld().buildings[b.id].health.length > 0, 'block is now damaged');
});

test('drop then pick up an item round-trips through the world', () => {
  const w = new World(999);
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

test('debug loadout includes the RPG and rockets', () => {
  const w = new World(999);
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  grantDebugLoadout(w, h);
  assert.ok(h.belt.some((s) => s && s.id === 'rpg'), 'has rpg');
  assert.ok(h.belt.some((s) => s && s.id === 'rocket'), 'has rockets');
  assert.ok(h.belt.some((s) => s && s.id === 'pickaxe'), 'has pickaxe');
});

test('addToBelt stacks materials and reports overflow', () => {
  const w = new World(999);
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  const def = getItem('wood');
  const leftover = addToBelt(h, 'wood', 10, def);
  assert.equal(leftover, 0);
  assert.equal(h.belt.find((s) => s && s.id === 'wood').qty, 10);
});
