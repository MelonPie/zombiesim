// Tests for the A* zombie pathfinding (chew costs), the horde arena worldgen
// and the wave controller. Run with `npm test`.

import { oldTown } from './oldTown.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../server/World.js';
import { findPath, chaseMove, pathStats, MAX_DIST as PATH_MAX_DIST } from '../server/path.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';
import { WaveController } from '../server/waves.js';
import { generateHordeWorld, generateWorld, generatePathDebugWorld, PATHDEBUG_SCENARIOS } from '../shared/worldgen.js';
import { makeHuman as makeHumanPd } from '../server/Survivor.js';
import { terrainHeight } from '../shared/terrain.js';
import {
  V, vkey, buildingMaterialAt, surfaceVyTerrain, makeVoxContext, buildingBlockedAt,
  windowWallColumn, CRAWL_BODY_K, groundSupportY,
} from '../shared/voxel.js';
import { PLAYER, ZOMBIE, HORDE, STRUCTURES, LADDER } from '../shared/constants.js';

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

// walk a path and sum segment lengths
function pathLength(from, path) {
  let len = 0;
  let px = from.x, pz = from.z;
  for (const wp of path) {
    len += Math.hypot(wp.x - px, wp.z - pz);
    px = wp.x; pz = wp.z;
  }
  return len;
}

// ---- terrain mod ----

test('terrainHeight without a mod is unchanged (regression)', () => {
  for (const [x, z] of [[0, 0], [12.3, -45.6], [-75, -39], [200, 130]]) {
    assert.equal(terrainHeight(x, z, 999), terrainHeight(x, z, 999, undefined));
  }
});

test('hill mod raises the center, sea:false removes the basin', () => {
  const mod = { hill: { x: 0, z: 0, r: 28, h: 6 }, sea: false };
  assert.ok(terrainHeight(0, 0, 999, mod) >= 6 - 0.01, 'hilltop at full height');
  assert.ok(terrainHeight(100, 100, 999, mod) < 3, 'far away unaffected');
  // the sea basin (at -75,-39) is gone with sea:false
  assert.ok(terrainHeight(-75, -39, 999, mod) > -3, 'no sea basin');
  assert.ok(terrainHeight(-75, -39, 999) < -3, 'basin exists without the mod');
});

// ---- horde arena worldgen ----

test('generateHordeWorld is deterministic and shaped as expected', () => {
  const a = generateHordeWorld(777);
  const b = generateHordeWorld(777);
  assert.deepEqual(a, b);
  assert.equal(a.mode, 'horde');
  assert.ok(Array.isArray(a.trees) && a.trees.every((t) => Math.hypot(t.x, t.z) > 44), 'trees behind the slope only');
  assert.equal(a.fortress, a.cities[0].buildings[0].id);
  assert.equal(a.cities.length, 1);
  const f = a.cities[0].buildings[0];
  assert.equal(f.size.w, 22);
  assert.equal(f.doors.length, 4);
  assert.equal(f.containers.filter((c) => !c.car).length, 8);
  assert.ok(f.containers.some((c) => c.car), 'wrecked cars on the slope');
  assert.ok(a.spawnRing.r > f.size.w, 'spawn ring outside the fortress');
});

// Report zmf1r asked for waves to start further out. Two limits bound how far:
// the hill they have to walk up, and the pathfinder, which refuses a goal
// beyond MAX_DIST.
//
// The case pinned here is a zombie spawning on the SAME side as its faction's
// goal — the near case, which must keep working, and today has ~5 m of headroom.
// A zombie that spawns across the ring from its goal is ~90 m from it and gets
// no path at all; that is by design and predates this ring (it was already true
// at r=55), and it simply walks straight until it comes into range.
test('the spawn ring clears the hill but stays inside pathfinding range', () => {
  const layout = generateHordeWorld(777);
  const ring = layout.spawnRing;
  const half = layout.cities[0].buildings[0].size.w / 2;

  assert.ok(ring.r > layout.terrain.hill.r + 8,
    `waves should start off the hill (ring ${ring.r} vs hill ${layout.terrain.hill.r})`);

  // worst case with the jitter WaveController._spawnOne applies (+-4 per axis)
  const worst = ring.r + Math.hypot(4, 4);
  const goal = half + 1.5; // the stand-off spot at the wall an order sends them to
  assert.ok(worst - goal < PATH_MAX_DIST,
    `furthest spawn is ${(worst - goal).toFixed(1)}m from its goal, over the ${PATH_MAX_DIST}m A* limit`);
});

test('fortress has an open door gap on each of the four walls', () => {
  const layout = generateHordeWorld(777);
  const f = layout.cities[0].buildings[0];
  const v = f.vox;
  const gy = v.baseVy + 1; // first wall row above the floor slab
  const cx = Math.floor(f.pos.x / V), cz = Math.floor(f.pos.z / V);
  // door centers on all four walls are open
  assert.equal(buildingMaterialAt(f, cx, gy, v.gz0 + v.nz - 1), null, '+z door');
  assert.equal(buildingMaterialAt(f, cx, gy, v.gz0), null, '-z door');
  assert.equal(buildingMaterialAt(f, v.gx0 + v.nx - 1, gy, cz), null, '+x door');
  assert.equal(buildingMaterialAt(f, v.gx0, gy, cz), null, '-x door');
  // away from the doors the walls are solid
  assert.equal(buildingMaterialAt(f, cx + 8, gy, v.gz0 + v.nz - 1), 'wood');
  assert.equal(buildingMaterialAt(f, v.gx0, gy, cz + 8), 'wood');
});

test('fortress windows: open at eye height, never a way in (report znlke)', () => {
  const layout = generateHordeWorld(777);
  const f = layout.cities[0].buildings[0];
  const v = f.vox;
  const cz = Math.floor(f.pos.z / V);
  const wallGx = v.gx0; // -x wall, away from its door (which is at cz)
  // find a window column on that wall
  let winGz = null;
  for (let gz = v.gz0; gz < v.gz0 + v.nz; gz++) {
    if (Math.abs(gz - cz) <= 1) continue; // skip the doorway
    if (!buildingMaterialAt(f, wallGx, v.baseVy + v.windows[0][0], gz)) { winGz = gz; break; }
  }
  assert.ok(winGz !== null, 'the fortress has window openings');
  // the whole band is open...
  for (const [lo, hi] of v.windows) {
    for (let k = lo; k <= hi; k++) {
      assert.equal(buildingMaterialAt(f, wallGx, v.baseVy + k, winGz), null, `window row ${k}`);
    }
  }
  // ...its sill is BELOW eye height, so a defender can look and shoot down at
  // the ground beside the wall rather than at sky (report 1rtal)...
  assert.ok((v.windows[0][0] - 1) * V < PLAYER.EYE_HEIGHT - 0.5,
    'the sill clears eye height by enough to see down through a 0.5 m wall');
  // ...but the rows a body needs are still walled: a window is a firing port,
  // not a second door (standing AND crawling bodies are blocked)
  const vctx = makeVoxContext({ buildings: [f], seed: 777, destroyed: new Set(), terrain: layout.terrain });
  const wx = (wallGx + 0.5) * V, wz = (winGz + 0.5) * V;
  assert.equal(buildingBlockedAt(vctx, wx, wz), true, 'standing body blocked');
  assert.equal(buildingBlockedAt(vctx, wx, wz, CRAWL_BODY_K), true, 'crawler blocked');
  // and the pathfinder knows it: the column prices as a full wall
  assert.equal(windowWallColumn(f, wallGx, winGz), true);
  assert.equal(windowWallColumn(f, wallGx, cz), false, 'a doorway is not a window');
});

// The window column NEAREST the doorway on a wall. Nearest matters: out at the
// corners A* runs out of expansions on any column, window or not, and degrades
// to the blind chew fallback by design — which proves nothing about pricing.
function windowColumn(f, gz, cx, want = 2) {
  const v = f.vox;
  for (let d = 0; d < v.nx / 2 - 2; d++) {
    for (const gx of [cx + want + d, cx + want - d]) {
      if (Math.abs(gx - cx) <= 2) continue; // the doorway is open at every row
      if (!buildingMaterialAt(f, gx, v.baseVy + v.windows[0][0], gz)) return gx;
    }
  }
  throw new Error('no window column on that wall');
}

// Lowering the sill to eye level (report 1rtal) dropped a window column to two
// chewable voxels, i.e. under the door's 13 s — A* promptly started routing the
// horde in through the windows of any wall whose door was a few metres off.
// cellEval charges the sill rows a port is MISSING at full wall price, so a
// firing port costs what the wall costs; only a real hole is a discount.
test('a zombie standing at a window goes round to the door, not through it', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const v = f.vox;
  const gz = v.gz0 + v.nz - 1; // +z wall
  const cx = Math.floor(f.pos.x / V);
  // 5 m along the wall from the doorway: close enough that A* solves the
  // fortress inside its budget, far enough that a two-voxel window column
  // would undercut walking round to the door
  const winGx = windowColumn(f, gz, cx, 10);
  const x = (winGx + 0.5) * V, wallZ = (gz + 0.5) * V;

  const target = makeHuman(w, { x, z: wallZ - 0.7, faction: true });
  target.controller = 'c1';
  const z = spawnZombie(w, null, x, wallZ + 0.6); // nose against the port
  w.groundEntity(z);
  for (let i = 0; i < 15 * 4; i++) {
    w.pathBudget = 3;
    tickZombie(w, z, DT, [target]);
    w.groundEntity(z);
  }
  assert.equal(w.destroyed.size, 0, 'no wall voxels destroyed under the window');
  assert.equal(w.voxHealth.size, 0, 'no wall voxels even damaged');
  assert.ok(Math.abs(z.x - x) > 1, 'it left the window to route around');
});

// The bite ray leaves the mouth at chest height, which the lowered sill put
// level with the opening: the wall UNDER a window became unbiteable, so a
// breacher sent at that column "missed" three times and dropped its order.
test('a zombie can chew the wall below a window, not just beside it', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const v = f.vox;
  const gz = v.gz0 + v.nz - 1;
  const winGx = windowColumn(f, gz, Math.floor(f.pos.x / V));
  const x = (winGx + 0.5) * V, wallZ = (gz + 0.5) * V;
  const z = spawnZombie(w, null, x, wallZ + 0.6);
  w.groundEntity(z);
  // bite straight at the port column until the sill rows below it are gone
  const sill = v.windows[0][0];
  for (let i = 0; i < 80; i++) {
    z.attackCd = 0;
    assert.ok(w.zombieChew(z, { x, y: z.y ?? 0, z: wallZ }), `bite ${i} hit nothing`);
    if (w.destroyed.has(vkey(winGx, v.baseVy + sill - 1, gz))) break;
  }
  for (let k = 1; k < sill; k++) {
    assert.ok(w.destroyed.has(vkey(winGx, v.baseVy + k, gz)), `sill row ${k} eaten`);
  }
});

test('a zombie beside a window still breaks in at the DOOR (report znlke)', () => {
  // Windows sit above the A* body span, so the naive cost model reads them as
  // a half-price breach — the horde must keep routing to the doorway.
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const v = f.vox;
  const wallZ = (v.gz0 + v.nz - 1 + 0.5) * V;
  // stand at a window column of the +z wall, target just inside. Pick the one
  // nearest the door: at the far corners A* runs out of expansions on ANY
  // column (window or not) and degrades to the blind fallback by design.
  const cx = Math.floor(f.pos.x / V);
  let winGx = null;
  for (let d = 2; d < v.nx / 2 && winGx === null; d++) {
    for (const gx of [cx + d, cx - d]) {
      if (!buildingMaterialAt(f, gx, v.baseVy + v.windows[0][0], v.gz0 + v.nz - 1)) { winGx = gx; break; }
    }
  }
  assert.ok(winGx !== null);
  const target = makeHuman(w, { x: (winGx + 0.5) * V, z: wallZ - 0.7, faction: true });
  target.controller = 'c1';
  const z = spawnZombie(w, null, (winGx + 0.5) * V, wallZ + 0.6);
  w.groundEntity(z);
  for (let i = 0; i < 15 * 3; i++) {
    w.pathBudget = 3;
    tickZombie(w, z, DT, [target]);
    w.groundEntity(z);
  }
  assert.equal(w.destroyed.size + w.voxHealth.size, 0, 'no voxels chewed under the window');
});

// A hole one voxel column wide is 0.5 m of gap for a 0.7 m body. Once someone
// had eaten the two rows under a window, that column read as an ordinary open
// cell — free, and so cheaper than the 13 s door — and the whole faction left
// the doorway for a slot nothing could fit through, wedged in its mouth and
// gnawed at the air behind it (reports crari, s2dgp). In the wall LINE, A* has
// to price by what a BODY can thread.
test('a one-column hole in a wall is no route; a body-wide one is (report s2dgp)', () => {
  const wallCrossing = (cols) => {
    const w = hordeWorld();
    const f = w.layout.cities[0].buildings[0];
    const v = f.vox;
    const gz = v.gz0 + v.nz - 1; // +z wall
    for (const gx of cols) {
      for (let k = 1; k < v.windows[0][0]; k++) w.destroyed.add(vkey(gx, v.baseVy + k, gz));
    }
    const wallZ = (gz + 0.5) * V;
    const ent = { x: (cols[0] + 0.5) * V, z: wallZ + 6 };
    ent.y = groundSupportY(w.vctx, ent.x, ent.z);
    const path = findPath(w, ent, f.pos.x, f.pos.z);
    const line = path.filter((p) => Math.abs(p.z - wallZ) < 0.3);
    assert.equal(line.length, 1, 'the path crosses the wall exactly once');
    return line[0];
  };

  // one window column, sill rows eaten out: still not a way in
  const f = hordeWorld().layout.cities[0].buildings[0];
  const gz = f.vox.gz0 + f.vox.nz - 1;
  const winGx = windowColumn(f, gz, Math.floor(f.pos.x / V));
  const slot = wallCrossing([winGx]);
  assert.ok(Math.abs(slot.x - (winGx + 0.5) * V) > 1, 'not through the too-narrow slot');
  assert.ok(slot.chew, 'it chews its way in at the door instead');

  // widened to the full 1 m window band it takes a body — down the seam
  // between the two columns — and reads as a free way in again
  const hole = wallCrossing([winGx, winGx + 1]);
  assert.ok(Math.abs(hole.x - (winGx + 1) * V) <= 1, 'through the breach');
  assert.ok(!hole.chew, 'and free — nothing left to gnaw');
});

test('zombies do not jam in a hole too narrow to pass (report crari)', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const v = f.vox;
  const gz = v.gz0 + v.nz - 1;
  const winGx = windowColumn(f, gz, Math.floor(f.pos.x / V));
  for (let k = 1; k < v.windows[0][0]; k++) w.destroyed.add(vkey(winGx, v.baseVy + k, gz));

  const target = makeHuman(w, { x: f.pos.x, z: f.pos.z, faction: true });
  target.controller = 'c1'; // player-controlled: stands still
  const slotX = (winGx + 0.5) * V, wallZ = (gz + 0.5) * V;
  const zs = [];
  for (let i = 0; i < 3; i++) {
    const z = spawnZombie(w, null, slotX + (i - 1) * 0.6, wallZ + 5);
    z.relentless = true; // horde-wave zombies hunt across the map
    w.groundEntity(z);
    zs.push(z);
  }
  for (let i = 0; i < 15 * 60 && target.hp > 0; i++) {
    w.pathBudget = 3;
    for (const z of zs) {
      tickZombie(w, z, DT, [target]);
      w.groundEntity(z);
    }
  }
  assert.ok(target.hp <= 0, 'they walked round to the door and got in');
  for (const z of zs) {
    assert.ok(Math.abs(z.z - wallZ) > 1.5, `nobody left pressed against the slot (${z.x}, ${z.z})`);
  }
});

test('fortress upper storey: floor slab with a hatch, ladder standing in it', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const u = f.vox.upper;
  assert.ok(u, 'the fortress has an upper storey');
  const gy = f.vox.baseVy + u.k;
  // interior floor away from the hatch, open inside it
  const midX = f.vox.gx0 + Math.floor(f.vox.nx / 2), midZ = f.vox.gz0 + Math.floor(f.vox.nz / 2);
  assert.equal(buildingMaterialAt(f, midX, gy, midZ), 'wood', 'storey floor');
  assert.equal(buildingMaterialAt(f, u.hx0, gy, u.hz0), null, 'ladder hatch');
  // ground floor and roof are untouched
  assert.equal(buildingMaterialAt(f, midX, f.vox.baseVy, midZ), 'earth');
  assert.equal(buildingMaterialAt(f, midX, f.vox.baseVy + f.vox.ny - 1, midZ), 'wood');
  // a ladder structure stands in the hatch and is walk-through
  const lad = [...w.structures.values()].find((s) => s.type === 'ladder');
  assert.ok(lad, 'ladder spawned');
  assert.ok(lad.x / V >= u.hx0 && lad.x / V <= u.hx1 + 1, 'ladder inside the hatch');
  assert.equal(w.isSolid(lad.x, lad.z), false, 'ladder does not block movement');
});

test('both fortress storeys have 3 m of headroom (report zgbd9)', () => {
  const f = generateHordeWorld(777).cities[0].buildings[0];
  const v = f.vox, u = v.upper;
  const midX = v.gx0 + Math.floor(v.nx / 2), midZ = v.gz0 + Math.floor(v.nz / 2);
  // count the open rows between each floor slab and the slab above it
  const clear = (from, to) => {
    let n = 0;
    for (let k = from; k < to; k++) {
      assert.equal(buildingMaterialAt(f, midX, v.baseVy + k, midZ), null, `row ${k} is clear`);
      n++;
    }
    return n * V;
  };
  assert.equal(clear(1, u.k), 3, 'ground floor headroom');
  assert.equal(clear(u.k + 1, v.ny - 1), 3, 'upper storey headroom');
});

test('a player climbs the fortress ladder onto the upper storey (report znlke)', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const lad = [...w.structures.values()].find((s) => s.type === 'ladder');
  const floorTop = (f.vox.baseVy + 1) * V;
  const storeyTop = (f.vox.baseVy + f.vox.upper.k + 1) * V;
  const h = makeHuman(w, { x: lad.x + 0.5, z: lad.z, faction: true });
  h.controller = 'c1';
  h.y = floorTop;
  // push INTO the ladder: the body climbs instead of walking into it
  w.handleInput(h, { move: { x: -1, z: 0 } });
  for (let i = 0; i < 60; i++) w.applyControlledInput(h, DT);
  assert.ok(Math.abs(h.y - storeyTop) < 0.1, `climbed to the storey floor (y=${h.y})`);
  // step off: away from the ladder, onto the slab, and stay there
  w.handleInput(h, { move: { x: 1, z: 0 } });
  for (let i = 0; i < 30; i++) w.applyControlledInput(h, DT);
  assert.ok(h.x > lad.x + LADDER.REACH, 'walked clear of the ladder');
  assert.ok(Math.abs(h.y - storeyTop) < 0.1, `standing on the upper floor (y=${h.y})`);
  // and back down the same way: walk into the hatch, then let go — no input
  // slides down the rungs (the walk back has to cover the whole step-off, so
  // give it more ticks than the step-off took)
  w.handleInput(h, { move: { x: -1, z: 0 } });
  for (let i = 0; i < 45; i++) w.applyControlledInput(h, DT);
  assert.ok(w.ladderAt(h.x, h.z, h.y), 'grabbed the ladder again');
  w.handleInput(h, { move: null });
  for (let i = 0; i < 90; i++) w.applyControlledInput(h, DT);
  assert.ok(Math.abs(h.y - floorTop) < 0.1, `back on the ground floor (y=${h.y})`);
});

test('the fortress has a second ladder on the opposite side (report d7t9f)', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const u = f.vox.upper;
  const lads = [...w.structures.values()].filter((s) => s.type === 'ladder');
  assert.equal(lads.length, 2, 'two access points to the top floor');
  assert.equal(new Set(lads.map((l) => l.id)).size, 2, 'distinct structure ids');
  // one hatch per ladder, and each ladder stands in one of them
  assert.equal(u.hatches.length, 2, 'two hatches in the storey slab');
  const gy = f.vox.baseVy + u.k;
  for (const l of lads) {
    assert.equal(buildingMaterialAt(f, Math.floor(l.x / V), gy, Math.floor(l.z / V)), null,
      `ladder at ${l.x},${l.z} stands in an open hatch`);
  }
  // they sit against opposite walls, so losing one corner does not cut the
  // upper storey off
  const [a, b] = lads;
  assert.ok(Math.sign(a.x) === -Math.sign(b.x), 'on opposite sides of the fortress');
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > f.size.w, 'far apart');
  // and the second one is climbable too: its rungs face inwards (-x off the
  // east wall), so walking at them lifts the body onto the storey floor
  const east = a.x > b.x ? a : b;
  const floorTop = (f.vox.baseVy + 1) * V;
  const storeyTop = (f.vox.baseVy + u.k + 1) * V;
  const h = makeHuman(w, { x: east.x - 0.5, z: east.z, faction: true });
  h.controller = 'c1';
  h.y = floorTop;
  w.handleInput(h, { move: { x: 1, z: 0 } });
  for (let i = 0; i < 60; i++) w.applyControlledInput(h, DT);
  assert.ok(Math.abs(h.y - storeyTop) < 0.1, `climbed the east ladder (y=${h.y})`);
  w.handleInput(h, { move: { x: -1, z: 0 } });
  for (let i = 0; i < 30; i++) w.applyControlledInput(h, DT);
  assert.ok(h.x < east.x - LADDER.REACH, 'walked clear of the ladder');
  assert.ok(Math.abs(h.y - storeyTop) < 0.1, `standing on the upper floor (y=${h.y})`);
});

test('climbing works from beside the ladder, not just square in front (report ysgbe)', () => {
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const lad = [...w.structures.values()].find((s) => s.type === 'ladder');
  const floorTop = (f.vox.baseVy + 1) * V;
  const storeyTop = (f.vox.baseVy + f.vox.upper.k + 1) * V;
  // standing at the wall but off to one side of the ladder: walking at the
  // rungs (-x) points almost sideways past the column, and used to leave the
  // body hanging at floor level. It has to climb, hugging its way into the
  // hatch on the way up.
  const h = makeHuman(w, { x: lad.x + 0.1, z: lad.z - 0.85, faction: true });
  h.controller = 'c1';
  h.y = floorTop;
  assert.ok(w.ladderAt(h.x, h.z, h.y), 'within grabbing reach');
  w.handleInput(h, { move: { x: -1, z: 0 } });
  for (let i = 0; i < 90; i++) w.applyControlledInput(h, DT);
  assert.ok(Math.abs(h.y - storeyTop) < 0.1, `climbed to the storey floor (y=${h.y})`);
  // letting go at the top holds the rungs for GRIP_TIME and only then slides;
  // walking off after that still puts the body on the floor instead of riding
  // the rungs all the way back down
  w.handleInput(h, { move: null });
  for (let i = 0; i < Math.floor(LADDER.GRIP_TIME / DT); i++) w.applyControlledInput(h, DT);
  assert.ok(Math.abs(h.y - storeyTop) < 0.05, `still gripping the top (y=${h.y})`);
  for (let i = 0; i < 4; i++) w.applyControlledInput(h, DT);
  assert.ok(h.y < storeyTop - 0.05, 'then slid a little off the top grip');
  w.handleInput(h, { move: { x: 1, z: 0 } });
  for (let i = 0; i < 30; i++) w.applyControlledInput(h, DT);
  assert.ok(h.x > lad.x + LADDER.REACH, 'walked clear of the ladder');
  assert.ok(Math.abs(h.y - storeyTop) < 0.1, `stepped off onto the upper floor (y=${h.y})`);
  // walking PAST the ladder along the wall must not drag the body up or in
  const p = makeHuman(w, { x: lad.x + 0.5, z: lad.z - 1.2, faction: true });
  p.controller = 'c2';
  p.y = floorTop;
  w.handleInput(p, { move: { x: 0, z: 1 } });
  for (let i = 0; i < 40; i++) w.applyControlledInput(p, DT);
  assert.ok(Math.abs(p.y - floorTop) < 0.05, `stayed on the ground floor (y=${p.y})`);
  assert.ok(p.z > lad.z, 'walked past the ladder instead of sticking to it');
});

test('no bite reaches through a storey floor, and no ladder means no way up', () => {
  // With a ladder they do come up: test/floors.test.js.
  const w = hordeWorld();
  const f = w.layout.cities[0].buildings[0];
  const lad = [...w.structures.values()].find((s) => s.type === 'ladder');
  const storeyTop = (f.vox.baseVy + f.vox.upper.k + 1) * V;
  const target = makeHuman(w, { x: lad.x + 1.5, z: lad.z, faction: true });
  target.controller = 'c1';
  target.y = storeyTop;
  for (const l of [...w.structures.values()]) if (l.type === 'ladder') w.structures.delete(l.id);
  const z = spawnZombie(w, null, lad.x + 1.5, lad.z + 1);
  w.groundEntity(z);
  const hp0 = target.hp;
  for (let i = 0; i < 15 * 4; i++) {
    w.pathBudget = 6;
    tickZombie(w, z, DT, [target]);
    w.groundEntity(z);
  }
  assert.ok(z.y < storeyTop - 1, 'zombie stayed on the ground floor');
  assert.equal(target.hp, hp0, 'bites do not reach through the storey floor');
});

test('the hill is walkable: adjacent columns never step more than one voxel', () => {
  const layout = generateHordeWorld(4242);
  const mod = layout.terrain;
  // sample radial lines across the hill (excluding the fortress footprint,
  // which flattens terrain anyway)
  for (let a = 0; a < 8; a++) {
    const dx = Math.sin((a / 8) * Math.PI * 2), dz = Math.cos((a / 8) * Math.PI * 2);
    let prev = null;
    for (let r = 12; r <= 40; r += V) {
      const gx = Math.floor((dx * r) / V), gz = Math.floor((dz * r) / V);
      const vy = surfaceVyTerrain(gx, gz, 4242, mod);
      if (prev !== null) assert.ok(Math.abs(vy - prev) <= 1, `slope at r=${r} a=${a}`);
      prev = vy;
    }
  }
});

test('horde world options: no water, no boot zombies, no wanderers', () => {
  const w = hordeWorld();
  assert.equal(w.water.size, 0);
  assert.equal(w.zombies.size, 0);
  for (let i = 0; i < 500; i++) w.tick(DT);
  assert.equal(w.humans.size, 0, 'no wandering survivors appeared');
});

// ---- A* pathfinding ----

test('open terrain: path is near-straight', () => {
  const w = hordeWorld();
  const ent = { x: 30, z: 30 };
  const path = findPath(w, ent, 40, 38);
  assert.ok(path && path.length > 0, 'path found');
  const straight = Math.hypot(10, 8);
  assert.ok(pathLength(ent, path) <= straight * 1.35, 'no wild detour');
  assert.ok(!path.some((wp) => wp.chew), 'nothing to chew in the open');
});

test('fortress: path from outside to the center chews a DOOR, not the walls', () => {
  const w = hordeWorld(); // horde doors spawn closed
  const ent = { x: 0.25, z: 20.25 }; // outside, facing the +z wall (wall at z≈11)
  const path = findPath(w, ent, 0.25, 0.25); // fortress center
  assert.ok(path && path.length > 0, 'path found');
  const chews = path.filter((wp) => wp.chew);
  assert.ok(chews.length > 0, 'closed door must be chewed through');
  for (const wp of chews) {
    const inDoor = [...w.doors.values()].some((d) => {
      const hx = d.axis === 'z' ? 0.75 : 0.2, hz = d.axis === 'z' ? 0.2 : 0.75;
      return Math.abs(wp.x - d.x) <= hx + V / 2 && Math.abs(wp.z - d.z) <= hz + V / 2;
    });
    assert.ok(inDoor, `chew waypoint (${wp.x},${wp.z}) is at a door, not a wall`);
  }
  // with the doors open the same route is chew-free
  for (const d of w.doors.values()) d.open = true;
  const open = findPath(w, ent, 0.25, 0.25);
  assert.ok(open && !open.some((wp) => wp.chew), 'open doors: walks straight through');
});

test('fully walled-in target: zombies close in and chew the ring (no freeze)', () => {
  // A sealed target floods A* (every walking alternative is explored before a
  // 25 s chew is accepted), so the search returns its best PARTIAL path; the
  // zombie walks to the ring and the chew fallback eats the wall structures.
  const w = hordeWorld();
  const tx = 40.25, tz = 40.25;
  // ring of wall structures around the target (no gap)
  const tcx = Math.floor(tx / V), tcz = Math.floor(tz / V);
  let sid = 0;
  for (let gx = tcx - 4; gx <= tcx + 4; gx++) {
    for (let gz = tcz - 4; gz <= tcz + 4; gz++) {
      const onRing = gx === tcx - 4 || gx === tcx + 4 || gz === tcz - 4 || gz === tcz + 4;
      if (!onRing) continue;
      w.structures.set(`t${sid++}`, {
        id: `t${sid}`, type: 'wall',
        x: (gx + 0.5) * V, z: (gz + 0.5) * V, rot: 0,
        hp: STRUCTURES.wall.health, buildingId: null,
      });
    }
  }
  const path = findPath(w, { x: 34, z: 34 }, tx, tz);
  assert.ok(path && path.length > 0, 'partial path toward the ring');

  // drive a zombie: it must end up biting the ring, not standing frozen
  const z = spawnZombie(w, null, 34, 34);
  w.groundEntity(z);
  const target = { x: tx, z: tz, y: w.surfaceY(tx, tz) };
  const hpBefore = [...w.structures.values()].reduce((s, st) => s + st.hp, 0);
  for (let i = 0; i < 15 * 20; i++) {
    w.pathBudget = 3;
    z.attackCd = 0;
    chaseMove(w, z, target, DT);
  }
  const hpAfter = [...w.structures.values()].reduce((s, st) => s + st.hp, 0);
  assert.ok(hpAfter < hpBefore, 'ring walls took chew damage');
});

test('unreachably distant target: findPath declines (fallback keeps working)', () => {
  const w = hordeWorld();
  assert.equal(findPath(w, { x: 0, z: 0 }, 500, 500), null);
});

test('chaseMove: a wall-blocked zombie starts chewing (no freeze)', () => {
  const w = hordeWorld();
  w.pathBudget = 0; // force the no-search fallback branch
  const layout = w.layout;
  const f = layout.cities[0].buildings[0];
  // zombie flush against the +z wall, target inside the fortress behind it
  const wallZ = (f.vox.gz0 + f.vox.nz - 1) * V;
  const z = spawnZombie(w, null, 5.25, wallZ + 0.6);
  w.groundEntity(z);
  const target = { x: 5.25, z: wallZ - 2, y: z.y };
  const destroyedBefore = w.destroyed.size + w.voxHealth.size;
  for (let i = 0; i < 30; i++) {
    z.attackCd = 0;
    chaseMove(w, z, target, DT);
  }
  assert.ok(w.destroyed.size + w.voxHealth.size > destroyedBefore, 'wall took bite damage');
});

test('attack-range target behind a wall: zombie paths around instead of chewing', () => {
  // Report d8xrl: player just inside the fortress, zombie just outside — 2D
  // distance within ATTACK_RANGE but LoS wall-blocked. The old code gnawed the
  // wall unconditionally; now it must route around (door 5 m away).
  const w = hordeWorld();
  const layout = w.layout;
  const f = layout.cities[0].buildings[0];
  const wallZ = (f.vox.gz0 + f.vox.nz - 1 + 0.5) * V; // +z wall center plane
  const target = makeHuman(w, { x: 5, z: wallZ - 0.7, faction: true });
  target.controller = 'c1';
  const z = spawnZombie(w, null, 5, wallZ + 0.6); // 1.3 m apart through the wall
  w.groundEntity(z);
  const sx = z.x, sz = z.z;
  for (let i = 0; i < 15 * 3; i++) {
    w.pathBudget = 3;
    tickZombie(w, z, DT, [target]);
    w.groundEntity(z);
  }
  assert.equal(w.destroyed.size, 0, 'no wall voxels destroyed');
  assert.equal(w.voxHealth.size, 0, 'no wall voxels damaged');
  assert.ok(Math.hypot(z.x - sx, z.z - sz) > 1, 'zombie left the wall to route around');
});

test('chew fallback waits out transient jams (stuck gate)', () => {
  // Report eqqfh: a zombie jammed for a moment (search budget wait, doorway
  // shove) must not bite; only persistent stuck (>0.9 s) falls back to chewing.
  const w = hordeWorld();
  w.pathBudget = 0; // starve the search so no path can rescue it
  const f = w.layout.cities[0].buildings[0];
  const wallZ = (f.vox.gz0 + f.vox.nz - 1 + 0.5) * V;
  const z = spawnZombie(w, null, 5, wallZ + 0.6);
  w.groundEntity(z);
  const target = { x: 5, z: wallZ - 2, y: z.y };
  // count anything that lost HP against its state at spawn (the fortress ships
  // structures of its own — the upper storey's ladder — at their own max HP)
  const hp0 = new Map([...w.structures.values()].map((s) => [s.id, s.hp]));
  const damaged = () => w.destroyed.size + w.voxHealth.size +
    [...w.structures.values()].filter((s) => s.hp < hp0.get(s.id)).length;
  // ~0.66 s of stuck: still no bites
  for (let i = 0; i < 10; i++) { w.pathBudget = 0; z.attackCd = 0; chaseMove(w, z, target, DT); }
  assert.equal(damaged(), 0, 'no chewing during a short jam');
  // past the gate: the blind fallback may bite again (no freeze)
  for (let i = 0; i < 15; i++) { w.pathBudget = 0; z.attackCd = 0; chaseMove(w, z, target, DT); }
  assert.ok(damaged() > 0, 'persistently stuck zombie still chews');
});

test('dying zombies drop materials (with DROP_CHANCE forced)', () => {
  const w = hordeWorld();
  const old = ZOMBIE.DROP_CHANCE;
  ZOMBIE.DROP_CHANCE = 1;
  try {
    for (let i = 0; i < 5; i++) {
      const z = spawnZombie(w, null, 30 + i, 30);
      z.hp = 0;
    }
    w.tick(DT);
    assert.ok(w.droppedItems.size >= 5, `drops appeared (${w.droppedItems.size})`);
    for (const d of w.droppedItems.values()) {
      assert.ok(d.itemId && d.qty >= 1 && Number.isFinite(d.y));
    }
  } finally {
    ZOMBIE.DROP_CHANCE = old;
  }
});

// ---- relentless targeting (horde zombies) ----

test('relentless zombies hunt beyond AGGRO_RANGE; normal ones do not', () => {
  const w = hordeWorld();
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  const far = ZOMBIE.AGGRO_RANGE + 20;
  const normal = spawnZombie(w, null, far, 0);
  tickZombie(w, normal, DT, [h]);
  assert.equal(normal.state, 'idle');
  const hunter = spawnZombie(w, null, far, 0);
  hunter.relentless = true;
  tickZombie(w, hunter, DT, [h]);
  assert.equal(hunter.state, 'chase');
});

// ---- wave controller ----

function makeTestRoom(w) {
  const room = { id: 'horde', world: w, clients: new Map(), persist: false };
  const calls = { respawn: [], reset: 0 };
  room.waves = new WaveController(w, room, {
    respawn: (connId) => calls.respawn.push(connId),
    reset: () => { calls.reset++; },
  });
  return { room, calls };
}

test('waves: intermission -> spawn -> clear -> next intermission', () => {
  const w = hordeWorld();
  const { room } = makeTestRoom(w);
  const wc = room.waves;
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  h.controller = 'connA';
  room.clients.set('connA', { humanId: h.id });

  for (let t = 0; t < HORDE.FIRST_INTERMISSION; t++) wc.tick(1);
  assert.equal(wc.state, 'active');
  assert.equal(wc.wave, 1);
  assert.ok(w.events.some((e) => e.kind === 'waveStart' && e.wave === 1));
  const expected = wc.countForWave(1, 1);
  assert.equal(expected, HORDE.BASE);

  // trickle-spawn until the wave is fully out
  for (let t = 0; t < expected + 2; t++) wc.tick(1);
  assert.equal(w.zombies.size, expected);
  assert.ok([...w.zombies.values()].every((z) => z.relentless), 'wave zombies are relentless');
  assert.ok(w.waveInfo.remaining === expected);

  // kill them all -> wave clear + reward + next intermission
  w.events.length = 0;
  const woodBefore = w.globalInventory.wood || 0;
  w.zombies.clear();
  wc.tick(1);
  assert.equal(wc.state, 'intermission');
  assert.ok(w.events.some((e) => e.kind === 'waveClear' && e.wave === 1));
  assert.equal((w.globalInventory.wood || 0) - woodBefore, HORDE.REWARD.wood);

  // wave 2 is bigger
  assert.ok(wc.countForWave(2, 1) > wc.countForWave(1, 1));
  // and more players scale it up
  assert.ok(wc.countForWave(1, 3) > wc.countForWave(1, 1));
});

test('waves: players downed during an intermission respawn at the next wave start', () => {
  const w = hordeWorld();
  const { room, calls } = makeTestRoom(w);
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  h.controller = 'connA';
  room.clients.set('connA', { humanId: h.id });
  room.clients.set('connB', { humanId: null, pendingRespawn: true }); // downed
  for (let t = 0; t < HORDE.FIRST_INTERMISSION; t++) room.waves.tick(1);
  assert.deepEqual(calls.respawn, ['connB']);
});

// report nruzr: the prep phase was 10s, so the downed also lost the whole
// intermission — they come back the moment the wave is cleared instead.
test('waves: downed players respawn when the wave is cleared', () => {
  const w = hordeWorld();
  const { room, calls } = makeTestRoom(w);
  const wc = room.waves;
  const h = makeHuman(w, { x: 0, z: 0, faction: true });
  h.controller = 'connA';
  room.clients.set('connA', { humanId: h.id });
  for (let t = 0; t < HORDE.FIRST_INTERMISSION; t++) wc.tick(1);
  assert.equal(wc.state, 'active');
  room.clients.set('connB', { humanId: null, pendingRespawn: true }); // downed mid-wave

  for (let t = 0; t < wc.countForWave(1, 1) + 2; t++) wc.tick(1);
  assert.deepEqual(calls.respawn, [], 'stays down while the wave is running');

  w.zombies.clear();
  wc.tick(1);
  assert.equal(wc.state, 'intermission');
  assert.deepEqual(calls.respawn, ['connB'], 'back for the whole prep phase');
  assert.ok(wc.timer > 20, 'the intermission is long enough to fortify');
});

// report nruzr: joining with two seconds left on the countdown gave the
// newcomer no prep at all.
test('waves: joining mid-intermission extends the countdown to a usable window', () => {
  const w = hordeWorld();
  const { room } = makeTestRoom(w);
  const wc = room.waves;
  wc.timer = 2;
  wc.onJoin();
  assert.equal(wc.timer, HORDE.JOIN_PREP);
  assert.equal(w.waveInfo.t, HORDE.JOIN_PREP, 'the HUD countdown updates immediately');

  // a longer countdown is never cut short, and a running wave is untouched
  wc.timer = HORDE.FIRST_INTERMISSION;
  wc.onJoin();
  assert.equal(wc.timer, HORDE.FIRST_INTERMISSION);
  wc.state = 'active';
  wc.timer = 0;
  wc.onJoin();
  assert.equal(wc.timer, 0);
});

test('waves: team wipe -> game over -> reset hook after the delay', () => {
  const w = hordeWorld();
  const { room, calls } = makeTestRoom(w);
  room.clients.set('connA', { humanId: null, pendingRespawn: true }); // everyone down
  const wc = room.waves;
  wc.wave = 3;
  wc.state = 'active';
  wc.tick(1);
  assert.equal(wc.state, 'gameover');
  assert.ok(w.events.some((e) => e.kind === 'gameOver' && e.wave === 3));
  for (let t = 0; t < HORDE.GAMEOVER_RESET + 1; t++) wc.tick(1);
  assert.equal(calls.reset, 1);
});

// ---- pathfinding debug level ----

function pathdebugWorld(scenario) {
  return new World(1337, {
    layout: generatePathDebugWorld(1337, scenario),
    wanderers: false,
    migration: false,
    water: false,
    populate: false,
  });
}

test('generatePathDebugWorld is deterministic for every scenario', () => {
  for (const s of PATHDEBUG_SCENARIOS) {
    assert.deepEqual(generatePathDebugWorld(1337, s), generatePathDebugWorld(1337, s));
  }
});

test('pathdebug scenarios: maze is chew-free, breakwall chews a wall, door chews the door', () => {
  {
    const w = pathdebugWorld('maze');
    const c = w.layout.course;
    const base = pathStats.expansions;
    const path = findPath(w, { x: c.spawn.x, z: c.spawn.z }, c.goal.x, c.goal.z);
    assert.ok(path && path.length > 0, 'maze path found');
    assert.ok(!path.some((wp) => wp.chew), 'maze: fastest route needs no chewing');
    // report 79sq0: the old serpentine course was solved by walking around the
    // wall ends. The maze is sealed, so the corridor route must be far longer
    // than the straight line — and still cheap enough not to trip the A* budget
    // (a budget trip falls back to the greedy retry, which chews).
    let len = 0;
    let px = c.spawn.x;
    let pz = c.spawn.z;
    for (const wp of path) { len += Math.hypot(wp.x - px, wp.z - pz); px = wp.x; pz = wp.z; }
    const straight = Math.hypot(c.goal.x - c.spawn.x, c.goal.z - c.spawn.z);
    assert.ok(len > straight * 3, `maze: route ${len.toFixed(1)} m detours around ${straight.toFixed(1)} m`);
    // the worst search of a run is this first one, from the spawn corner with
    // the goal at the far end of the compound; MAX_NODES is 3000
    assert.ok(pathStats.expansions - base < 2500, 'maze: search stays inside the node budget');
    // report nnstc: the course is three chained sections (maze -> hall ->
    // rotunda), so the route has to cross both dividers and end at the centre
    // of the rings rather than solving one kind of obstacle
    assert.ok(path.some((wp) => wp.x < -9) && path.some((wp) => wp.x > -9 && wp.x < 3),
      'maze: route runs through the maze and the hall');
    assert.ok(path.some((wp) => Math.hypot(wp.x - 12, wp.z) > 6),
      'maze: route walks the outer ring corridor before reaching the centre');
  }
  {
    const w = pathdebugWorld('breakwall');
    const c = w.layout.course;
    const path = findPath(w, { x: c.spawn.x, z: c.spawn.z }, c.goal.x, c.goal.z);
    assert.ok(path && path.some((wp) => wp.chew), 'breakwall: must chew through the wall');
  }
  {
    const w = pathdebugWorld('door');
    const c = w.layout.course;
    const d = [...w.doors.values()][0];
    const path = findPath(w, { x: c.spawn.x, z: c.spawn.z }, c.goal.x, c.goal.z);
    assert.ok(path && path.length > 0, 'door path found');
    const chews = path.filter((wp) => wp.chew);
    assert.ok(chews.length > 0, 'door: the closed door must be chewed');
    for (const wp of chews) {
      assert.ok(
        Math.abs(wp.x - d.x) <= 0.75 + V / 2 && Math.abs(wp.z - d.z) <= 0.2 + V / 2,
        `chew waypoint (${wp.x},${wp.z}) is at the door, not a wall`
      );
    }
  }
});

test('crawl scenario: the path CRAWLS through the wall hole instead of chewing', () => {
  const w = pathdebugWorld('crawl');
  const c = w.layout.course;
  assert.ok(c.holes?.length === 6, 'course carves a 3x2 crawl hole');
  const path = findPath(w, { x: c.spawn.x, z: c.spawn.z }, c.goal.x, c.goal.z);
  assert.ok(path && path.length > 0, 'path found');
  assert.ok(!path.some((wp) => wp.chew), 'crawling beats chewing the sealed wall');
  const crawls = path.filter((wp) => wp.crawl);
  assert.ok(crawls.length > 0, 'path contains crawl waypoints');
  // every crawl waypoint sits at the hole (the +z wall line near x=0.25)
  const wallZ = 7.75; // (gz0 + nz - 1 + 0.5) * V for the 16 m building at origin
  for (const wp of crawls) {
    assert.ok(Math.abs(wp.z - wallZ) <= V && Math.abs(wp.x - 0.25) <= 1.0,
      `crawl waypoint (${wp.x},${wp.z}) is at the wall hole`);
  }
});

test('crawl scenario end-to-end: zombie drops, crawls in, stands back up (no bites)', () => {
  const w = pathdebugWorld('crawl');
  const c = w.layout.course;
  const dummy = makeHumanPd(w, { x: c.goal.x, z: c.goal.z, faction: true, hp: 1e9 });
  dummy.maxHp = 1e9;
  dummy.frozen = true;
  const z = spawnZombie(w, null, c.spawn.x, c.spawn.z);
  z.relentless = true;
  w.groundEntity(z);
  const destroyedBase = w.destroyed.size; // the authored hole voxels
  const wallZ = 7.75;
  let crawled = false;
  let arrived = false;
  for (let i = 0; i < 15 * 60; i++) {
    dummy.hp = 1e9;
    w.tick(DT);
    w.events.length = 0;
    if (z.crawl) crawled = true;
    if (z.z < wallZ - 1.5) { arrived = true; break; }
  }
  assert.ok(crawled, 'zombie went down to crawl at some point');
  assert.ok(arrived, `zombie made it inside (z=${z.z.toFixed(1)})`);
  assert.equal(w.destroyed.size, destroyedBase, 'nothing was chewed — it used the hole');
  // once inside with clear line to the dummy it stands back up
  for (let i = 0; i < 15 * 5; i++) { dummy.hp = 1e9; w.tick(DT); w.events.length = 0; }
  assert.equal(z.crawl, false, 'stood back up inside');
});

test('funnel regression: six zombies all make it through one doorway (report xmlu2)', () => {
  // the doorframe-jam reproduction: 6 relentless zombies vs one fortress-style
  // doorway. Before the body-fit waypoint aiming + doorway-aware separation,
  // one zombie reliably wedged against the frame forever.
  const w = pathdebugWorld('funnel');
  const c = w.layout.course;
  const dummy = makeHumanPd(w, { x: c.goal.x, z: c.goal.z, faction: true, hp: 1e9 });
  dummy.maxHp = 1e9;
  dummy.frozen = true;
  for (let i = 0; i < 6; i++) {
    const z = spawnZombie(w, null, c.spawn.x + (i - 2.5) * 2, c.spawn.z);
    z.relentless = true;
    w.groundEntity(z);
  }
  const wallZ = 7.75; // +z wall of the funnel building
  for (let i = 0; i < 15 * 60; i++) {
    dummy.hp = 1e9;
    w.tick(DT);
    w.events.length = 0;
    if ([...w.zombies.values()].every((z) => z.z < wallZ - 1)) break;
  }
  for (const z of w.zombies.values()) {
    assert.ok(z.z < wallZ - 1, `${z.id} made it inside (z=${z.z.toFixed(1)})`);
  }
  assert.equal(w.destroyed.size, 0, 'the frame walls were never chewed — only the door');
});

test('maze regression: the zombie navigates the corridors to the goal (report 79sq0)', () => {
  const w = pathdebugWorld('maze');
  const c = w.layout.course;
  const dummy = makeHumanPd(w, { x: c.goal.x, z: c.goal.z, faction: true, hp: 1e9 });
  dummy.maxHp = 1e9;
  dummy.frozen = true;
  const z = spawnZombie(w, null, c.spawn.x, c.spawn.z);
  z.relentless = true;
  w.groundEntity(z);
  const structures = w.structures.size;
  let solved = false;
  for (let i = 0; i < 60 * 60 && !solved; i++) {
    dummy.hp = 1e9;
    w.tick(DT);
    w.events.length = 0;
    solved = Math.hypot(z.x - c.goal.x, z.z - c.goal.z) < 2;
  }
  assert.ok(solved, `zombie reached the goal (ended at ${z.x.toFixed(1)},${z.z.toFixed(1)})`);
  assert.equal(w.structures.size, structures, 'it walked the maze instead of chewing through it');
});

// ---- report 7t495: "zombie is in the ground / fails to go out of an open door" ----

test('off-centre zombies still find their way out of an OPEN door (report 7t495)', () => {
  // The doorway gap is 3 cells wide but only its middle cell takes a 0.7 m
  // body. A zombie that reached the frame off-centre used to steer at an edge
  // cell, wedge against the frame and gnaw there for good.
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const door = [...w.doors.values()].find((d) => d.buildingId === b.id);
  door.open = true;
  const nx = door.axis === 'x' ? Math.sign(door.x - b.pos.x) : 0;
  const nz = door.axis === 'z' ? Math.sign(door.z - b.pos.z) : 0;
  const lx = nx ? 0 : 1, lz = nz ? 0 : 1;

  for (const lat of [0, 0.7, -0.7]) {
    // zombie 1 m inside the door but offset sideways, player 5 m outside
    const z = spawnZombie(w, b.id, door.x - nx + lx * lat, door.z - nz + lz * lat);
    w.groundEntity(z);
    const h = makeHuman(w, { x: door.x + nx * 5, z: door.z + nz * 5, faction: true });
    h.controller = 'p1';
    h.hp = 1e9;
    w.groundEntity(h);
    let out = false;
    for (let i = 0; i < 20 * 30 && !out; i++) {
      h.hp = 1e9;
      w.pathBudget = 8;
      tickZombie(w, z, 1 / 30, [h]);
      w.groundEntity(z);
      out = (z.x - door.x) * nx + (z.z - door.z) * nz > 0.6;
    }
    assert.ok(out, `lat=${lat}: left through the doorway (ended at ${z.x.toFixed(2)},${z.z.toFixed(2)})`);
    w.zombies.delete(z.id);
    w.humans.delete(h.id);
  }
  assert.equal(w.destroyed.size, 0, 'the frame was never chewed — the door was open');
});

test('an entity that fell into a hole in the floor climbs back out (report 7t495)', () => {
  // A shot-out/blasted floor is deeper than the auto-step, and horizontal
  // collision only tests the wall rows above the slab — a zombie down there
  // used to walk on through the earth under the floor, forever.
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const floorTop = (b.vox.baseVy + 1) * V;
  const gx = Math.floor(b.pos.x / V), gz = Math.floor(b.pos.z / V);
  for (const gy of [b.vox.baseVy, b.vox.baseVy - 1]) w.destroyed.add(vkey(gx, gy, gz));

  const z = spawnZombie(w, b.id, (gx + 0.5) * V, (gz + 0.5) * V);
  w.groundEntity(z);
  assert.ok(z.y < floorTop - 0.4, 'starts at the bottom of the hole');

  const h = makeHuman(w, { x: b.pos.x + 2, z: b.pos.z + 2, faction: true });
  h.controller = 'p1';
  h.hp = 1e9;
  w.groundEntity(h);
  for (let i = 0; i < 10 * 30; i++) {
    h.hp = 1e9;
    w.pathBudget = 8;
    tickZombie(w, z, 1 / 30, [h]);
    w.groundEntity(z);
    assert.ok(
      !w.buriedAt(z.x, z.y, z.z),
      `tick ${i}: never stands inside solid ground (${z.x.toFixed(2)},${z.y.toFixed(2)},${z.z.toFixed(2)})`
    );
  }
  assert.equal(z.y, floorTop, 'back up on the floor slab');
});

// ---- main world regression ----

test('classic world still boots with zombies, trees and water', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  assert.ok(w.zombies.size > 0, 'buildings populated with zombies');
  assert.ok(w.trees.length > 0, 'trees generated');
  assert.equal(w.layout.terrain, undefined, 'no terrain mod on the main world');
  const layout = w.netLayout();
  assert.equal(layout.trees, undefined);
  // legacy single-door buildings still expose door + doors
  const b = Object.values(w.buildings)[0];
  assert.ok(b.vox.door && b.vox.doors.length === 1);
});
