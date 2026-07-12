// Core feature tests for the authoritative server logic. Run with `npm test`
// (uses Node's built-in test runner — no socket/browser needed).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../server/World.js';
import { assignStructure, unassignStructure, grantDebugLoadout } from '../server/Player.js';
import { makeHuman, addToBelt, equippedWeaponId } from '../server/Survivor.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { applyDamage, meleeHit } from '../server/combat.js';
import { generateWorld, localToWorld, doorWorldPos, makeRng } from '../shared/worldgen.js';
import { terrainHeight } from '../shared/terrain.js';
import {
  V, BEDROCK_VY, vkey, parseVkey, buildingMaterialAt, makeVoxContext,
  buildingBlockedAt, surfaceVyTerrain,
} from '../shared/voxel.js';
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

test('scavenging loots a container into the PLAYER inventory and marks it looted', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const c = b.containers[0];
  const cw = localToWorld(b, c.lx, c.lz);
  const h = makeHuman(w, { x: cw.x, z: cw.z, faction: true });

  const globalBefore = Object.values(w.globalInventory).reduce((s, n) => s + n, 0);
  const res = w.handleScavenge(h, { buildingId: b.id, containerId: c.id });
  const globalAfter = Object.values(w.globalInventory).reduce((s, n) => s + n, 0);
  const mine = Object.values(h.inventory).reduce((s, n) => s + n, 0);

  assert.ok(res && res.loot.length > 0, 'returned loot');
  assert.ok(mine > 0, 'loot landed in the private player inventory');
  assert.equal(globalAfter, globalBefore, 'shared inventory untouched');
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

test('belt moves between player inventory, global and belt', () => {
  const w = new World(999);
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

test('crafting pays from the player inventory first, then global', () => {
  const w = new World(999);
  const b = Object.values(w.buildings).find((x) => x.safety === 'safe');
  const h = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true });
  w.structures.set('s0', { id: 's0', type: 'bench', x: b.pos.x, z: b.pos.z, buildingId: b.id });
  // bat costs wood 5, metal 2, nails 4 — split across player and global
  h.inventory = { wood: 3, nails: 4 };
  w.globalInventory = { wood: 2, metal: 2 };
  w.handleCraft(h, { recipeId: 'bat' });
  assert.ok(h.belt.some((s) => s && s.id === 'bat'), 'bat crafted from combined funds');
  assert.equal(h.inventory.wood, undefined, 'player wood fully consumed first');
  assert.equal(h.inventory.nails, undefined, 'player nails consumed');
  assert.equal(w.globalInventory.wood, undefined, 'global covered the remainder');
  assert.equal(w.globalInventory.metal, undefined);
  // insufficient combined funds -> rejected
  w.handleCraft(h, { recipeId: 'bat' });
  assert.equal(h.belt.filter((s) => s && s.id === 'bat').length, 1, 'second craft rejected');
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

test('building voxels: walls are solid, the door is a gap (with a floor under it)', () => {
  const w = new World(999);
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
  const w = generateWorld(999);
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
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  const z = _spawnZombie(w, b.id, wall.x, wall.z);
  const beforeHp = z.hp;
  w.explode(wall.x, b.baseY + 0.75, wall.z);
  assert.ok(w.destroyed.size > 0, 'voxels destroyed');
  assert.ok(z.hp < beforeHp, 'zombie took blast damage');
});

test('solidPointAt is 3D: true inside a wall voxel, false above the roof / after carving', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  assert.equal(w.solidPointAt(wall.x, b.baseY + 1.0, wall.z), true);
  assert.equal(w.solidPointAt(wall.x, b.baseY + b.height + 5, wall.z), false);
  w.explode(wall.x, b.baseY + 1.0, wall.z);
  assert.equal(w.solidPointAt(wall.x, b.baseY + 1.0, wall.z), false);
});

test('a fast rocket detonates on the NEAR wall, not the back wall (no tunneling)', () => {
  const w = new World(999);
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

test('pickaxe destroys the AIMED cell on a rotated building (no mirroring)', () => {
  const w = new World(999);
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

test('AI entities spawned inside a building ground to the FLOOR, not the roof', () => {
  const w = new World(999);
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
  const dp = doorWorldPos(b);
  assert.equal(buildingBlockedAt(w.vctx, dp.x, dp.z), false);
});

test('a weapon-killed survivor is reaped: deadHumans + humanDie event fire', () => {
  const w = new World(999);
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

test('zombies cannot bite through walls; players cannot melee through walls', () => {
  const w = new World(999);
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

test('an RPG ground blast digs voxels and lowers support height', () => {
  const w = new World(999);
  // pick open ground away from buildings
  const x = 80, z = -80;
  const before = w.supportHeight(x, z, Infinity);
  w.explode(x, before, z); // blast at ground level
  assert.ok(w.destroyed.size > 0, 'ground voxels destroyed');
  const after = w.supportHeight(x, z, Infinity);
  assert.ok(after < before, `ground lowered (${after} < ${before})`);
});

test('digging is capped at the ABSOLUTE bedrock level (tunnel floor is constant)', () => {
  const w = new World(999);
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
  const w = new World(999);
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
  const w = new World(999);
  const b = Object.values(w.buildings).find((x) => x.rot === 0);
  const origin = { x: b.pos.x + b.size.w / 2 + 0.6, y: b.baseY + 1.0, z: b.pos.z };
  const dir = { x: -1, y: 0, z: 0 };
  const res = w._damageAimedBlock(origin, dir, 2.2, WEAPONS.bat.blockDamage, { tree: false, ground: false });
  assert.ok(res && res.includes(':'), `bat chipped a block: ${res}`);
  assert.ok(w.netWorld().vox.health.length > 0, 'block is now damaged');
});

test('netWorld keeps building safety + container looted state alongside vox', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  b.containers[0].looted = true;
  const nw = w.netWorld();
  assert.ok(nw.buildings[b.id], 'buildings are in netWorld');
  assert.ok(['safe', 'unsafe'].includes(nw.buildings[b.id].safety), 'safety present');
  assert.equal(nw.buildings[b.id].containers[0].looted, true, 'looted state present');
  assert.ok(Array.isArray(nw.vox.destroyed) && Array.isArray(nw.vox.health), 'vox payload present');
});

test('snapshot round-trips destroyed voxels and voxel health', () => {
  const w = new World(999);
  const b = Object.values(w.buildings)[0];
  const wall = localToWorld(b, -b.size.w / 2 + 0.25, 0);
  w.explode(wall.x, b.baseY + 1.0, wall.z);
  assert.ok(w.destroyed.size > 0 && w.voxHealth.size > 0);
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const w2 = new World(snap.seed);
  w2.applySnapshot(snap);
  assert.deepEqual([...w2.destroyed].sort(), [...w.destroyed].sort());
  assert.equal(w2.voxHealth.size, w.voxHealth.size);
  assert.equal(w2.vctx.destroyed, w2.destroyed, 'vctx still references the live set');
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
  const a = new World(1337);
  const b = new World(1337);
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
  const w = new World(4242);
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
  const w = new World(1337);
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
  const w = new World(1337);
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
  const w = new World(1337);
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
  const w = new World(1337);
  settleWater(w);
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const w2 = new World(snap.seed);
  w2.applySnapshot(snap);
  assert.equal(w2.water.size, w.water.size);
  assert.equal(totalFill(w2), totalFill(w));
  // old snapshot (no water field): fresh init survives
  delete snap.water;
  const w3 = new World(snap.seed);
  const initSize = w3.water.size;
  w3.applySnapshot(snap);
  assert.equal(w3.water.size, initSize, 'fresh init kept when snapshot has no water');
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

test('blocked zombies keep body clearance and chew through the wall', () => {
  const w = new World(999);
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
  let minClear = Infinity;
  for (let i = 0; i < 15 * 30; i++) {
    w.tick(dt);
    w.events.length = 0;
    for (const z of zs) {
      assert.ok(!w.isSolid(z.x, z.z), 'zombie center never inside a solid cell');
      if (w.destroyed.size === 0 && z.x > wallFaceX - 0.6) {
        minClear = Math.min(minClear, z.x - wallFaceX);
      }
    }
  }
  assert.ok(minClear >= 0.3, `bodies stay clear of the wall face (got ${minClear.toFixed(3)})`);
  assert.ok(w.destroyed.size > 0, 'blocked zombies chew wall voxels');
});
