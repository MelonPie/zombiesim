// Tests for real doors: spawn, collision/LoS, interact, zombie chew-down,
// pathfinding preference and persistence. Run with `npm test`.

import { oldTown } from './oldTown.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../server/World.js';
import { findPath, chaseMove } from '../server/path.js';
import { spawnZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';
import { generateHordeWorld } from '../shared/worldgen.js';
import { V } from '../shared/voxel.js';
import { DOOR, ZOMBIE, STRUCTURES } from '../shared/constants.js';

const DT = 1 / 15;

function hordeWorld(seed = 4242) {
  return new World(seed, {
    layout: generateHordeWorld(seed),
    wanderers: false,
    migration: false,
    water: false,
    populate: false,
  });
}

function doorAt(w, axis, side) {
  return [...w.doors.values()].find((d) => d.buildingId === w.layout.fortress && d.axis === axis && d.side === side);
}

test('horde fortress spawns four CLOSED doors that block movement', () => {
  const w = hordeWorld();
  const four = [...w.doors.values()].filter((d) => d.buildingId === w.layout.fortress);
  assert.equal(four.length, 4);
  for (const d of four) {
    assert.equal(d.open, false, 'horde doors start closed');
    assert.equal(d.hp, DOOR.HP);
    assert.ok(w.isSolid(d.x, d.z), 'closed door blocks the doorway');
    assert.ok(
      w.solidSpan(d.x, d.z, d.y + 0.1, d.y + 1.8),
      'closed door blocks the body span (players too)'
    );
    d.open = true;
    assert.ok(!w.isSolid(d.x, d.z), 'open door frees the doorway');
    assert.ok(!w.solidSpan(d.x, d.z, d.y + 0.1, d.y + 1.8));
    d.open = false;
  }
});

test('closed door blocks line of sight; open door does not', () => {
  const w = hordeWorld();
  const d = doorAt(w, 'z', 1);
  const y = d.y + 1.2; // body height
  assert.ok(w.losBlocked(d.x, y, d.z + 1.5, d.x, y, d.z - 1.5), 'blocked while closed');
  d.open = true;
  assert.ok(!w.losBlocked(d.x, y, d.z + 1.5, d.x, y, d.z - 1.5), 'clear while open');
});

test('A* prefers chewing a door over chewing wall structures', () => {
  const w = hordeWorld();
  // ring of wall structures around a target, with one CLOSED door replacing a
  // gap in the ring — the cheapest way in must be the door, not a wall
  const tx = 40.25, tz = 40.25;
  const tcx = Math.floor(tx / V), tcz = Math.floor(tz / V);
  let sid = 0;
  for (let gx = tcx - 5; gx <= tcx + 5; gx++) {
    for (let gz = tcz - 5; gz <= tcz + 5; gz++) {
      const onRing = gx === tcx - 5 || gx === tcx + 5 || gz === tcz - 5 || gz === tcz + 5;
      if (!onRing) continue;
      // leave the 3-cell doorway on the -z side open for the door
      if (gz === tcz - 5 && Math.abs(gx - tcx) <= 1) continue;
      w.structures.set(`t${sid++}`, {
        id: `t${sid}`, type: 'wall',
        x: (gx + 0.5) * V, z: (gz + 0.5) * V, rot: 0,
        hp: STRUCTURES.wall.health, buildingId: null,
      });
    }
  }
  const dx = (tcx + 0.5) * V, dz = (tcz - 5 + 0.5) * V;
  w.doors.set('door:test', {
    id: 'door:test', buildingId: null, axis: 'z', side: -1,
    x: dx, z: dz, y: w.surfaceY(dx, dz), open: false, hp: DOOR.HP, broken: false,
  });
  const path = findPath(w, { x: tx, z: tz - 12 }, tx, tz);
  assert.ok(path && path.length > 0, 'path found');
  const chews = path.filter((wp) => wp.chew);
  assert.ok(chews.length > 0, 'must chew through something');
  for (const wp of chews) {
    assert.ok(
      Math.abs(wp.x - dx) <= DOOR.HALF_ALONG + V / 2 && Math.abs(wp.z - dz) <= DOOR.HALF_ACROSS + V / 2,
      `chew waypoint (${wp.x},${wp.z}) is at the door (${dx},${dz})`
    );
  }
});

test('zombies chew a closed door down and get through', () => {
  const w = hordeWorld();
  const d = doorAt(w, 'z', 1); // +z wall door
  const z = spawnZombie(w, null, d.x, d.z + 2.5);
  z.relentless = true;
  w.groundEntity(z);
  const target = { x: d.x, z: d.z - 3, y: d.y };
  const hpBefore = d.hp;
  for (let i = 0; i < 15 * 25; i++) {
    w.pathBudget = 3;
    z.attackCd = 0; // every bite lands (time-compressed)
    chaseMove(w, z, target, DT);
    w.groundEntity(z);
    if (z.z < d.z - 2) break;
  }
  assert.ok(d.hp < hpBefore, 'door took bite damage');
  assert.equal(d.broken, true, 'door broken down');
  assert.equal(w.destroyed.size, 0, 'no wall voxels destroyed');
  assert.ok(z.z < d.z - 1, 'zombie made it through the doorway');
});

test('handleUseDoor: toggle in range, no-op out of range / broken / blocked', () => {
  const w = hordeWorld();
  const d = doorAt(w, 'z', 1);
  const h = makeHuman(w, { x: d.x, z: d.z + 1.5, faction: true });
  w.handleUseDoor(h, { doorId: d.id });
  assert.equal(d.open, true, 'toggled open');
  w.handleUseDoor(h, { doorId: d.id });
  assert.equal(d.open, false, 'toggled closed');

  const far = makeHuman(w, { x: d.x + 30, z: d.z, faction: true });
  w.handleUseDoor(far, { doorId: d.id });
  assert.equal(d.open, false, 'out of range: no toggle');

  // an entity standing in the frame blocks closing
  d.open = true;
  const blocker = spawnZombie(w, null, d.x, d.z);
  w.handleUseDoor(h, { doorId: d.id });
  assert.equal(d.open, true, 'refuses to close onto a body');
  assert.ok(w.events.some((e) => e.kind === 'doorBlockedBy'));
  w.zombies.delete(blocker.id);
  w.handleUseDoor(h, { doorId: d.id });
  assert.equal(d.open, false, 'closes once the frame is clear');

  d.broken = true;
  w.handleUseDoor(h, { doorId: d.id });
  assert.equal(d.open, false, 'broken doors cannot be used');
});

test('broken doors stop blocking and stop costing chew time', () => {
  const w = hordeWorld();
  const d = doorAt(w, 'z', 1);
  d.broken = true;
  assert.ok(!w.isSolid(d.x, d.z), 'broken door is open space');
  const path = findPath(w, { x: d.x, z: d.z + 5 }, d.x, d.z - 3);
  assert.ok(path && !path.some((wp) => wp.chew), 'path walks the broken doorway chew-free');
});

test('main world doors spawn OPEN (idle AI must not be trapped)', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  assert.ok(w.doors.size > 0, 'main-world buildings have doors');
  for (const d of w.doors.values()) assert.equal(d.open, true);
});

test('netWorld carries doors; snapshot round-trips their state', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const nd = w.netWorld().doors;
  assert.equal(nd.length, w.doors.size);
  assert.ok(nd[0].id && typeof nd[0].open === 'boolean');

  const d = [...w.doors.values()][0];
  d.open = false;
  d.hp = 42;
  const snap = w.snapshot();
  const w2 = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  w2.applySnapshot(snap);
  const d2 = w2.doors.get(d.id);
  assert.equal(d2.open, false);
  assert.equal(d2.hp, 42);
});

test('door chew cost undercuts a body-height wall breach', () => {
  // the design invariant behind door preference: chewSeconds(DOOR.HP) must be
  // clearly below the ~3 wood voxels a zombie eats to open a wall hole
  const bite = ZOMBIE.ATTACK_COOLDOWN;
  const doorSecs = Math.ceil(DOOR.HP / ZOMBIE.BLOCK_DAMAGE) * bite;
  const wallSecs = 3 * Math.ceil(100 / ZOMBIE.BLOCK_DAMAGE) * bite;
  assert.ok(doorSecs < wallSecs * 0.6, `door ${doorSecs}s vs wall ${wallSecs}s`);
});
