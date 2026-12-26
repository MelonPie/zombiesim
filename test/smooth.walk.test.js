// Everybody stands on the smooth ground, and blocks still decide where one gets (#49).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { V, columnInfo, buildingAtCell, isGround, solidVoxel, supportY, blockSupportY, footing, rowsY, groundSupportY, standsAt, solidPoint } from '../shared/voxel.js';
import { openHeight, fieldAt, surfaceOf } from '../shared/smooth.js';
import { PLAYER, ZOMBIE, ANIMAL } from '../shared/constants.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { moveToward } from '../server/combat.js';
import { findPath, findHumanPath } from '../server/path.js';
import { depthAt } from '../server/swim.js';
import { WORLDS, layoutOf, ctxOf, worldOf, bareWorld, slope, places, rng } from './smoothHelpers.js';

const DT = 1 / 15, cell = (v) => Math.floor(v / V);
const player = (w, x, z) => Object.assign(makeHuman(w, { x, z, name: 'P', faction: true, hp: 1e9 }), { controller: 'c', y: groundSupportY(w.vctx, x, z), grounded: true, yaw: 0 });
// blows all over the place, some blocks gone and some worn
const dig = (w, at, r, n) => { for (let i = 0; i < n; i++) { const [x, z] = at[Math.floor(r() * at.length)], ci = columnInfo(w.vctx, cell(x), cell(z)); if (!ci.b) for (let k = 0; k < 1 + r() * 3; k++) w.damageGround(cell(x), ci.tVy - k, cell(z), 20 + r() * 300); } };

test('rows are counted as before, wherever one stands', () => {
  for (const name of WORLDS) {
    const w = worldOf(name, { water: false }), v = w.vctx, r = rng(5), at = places(w.layout, 20000, 2);
    dig(w, at, r, 300);
    const look = (x, z) => {
      const m = groundSupportY(v, x, z) + (r() - 0.4) * 6, f = footing(v, x, z, m);
      assert.equal(rowsY(v, x, f.y, z), f.block, `${name} ${x},${z}`);
      assert.equal(blockSupportY(v, x, z, f.block), f.block);
      assert.ok(f.y >= f.block - 0.5 - 1e-9 && f.y <= f.block + 0.6, `${name} ${x},${z}: ${f.y} on ${f.block}`);
    };
    for (const [x, z] of at) look(x, z);
    for (const k of [...v.destroyed, ...v.health.keys()]) { const [gx, , gz] = k.split(',').map(Number); for (let i = 0; i < 8; i++) look((gx - 0.5 + 2 * r()) * V, (gz - 0.5 + 2 * r()) * V); }
  }
});

test('ways are the same ways', () => {
  for (const name of ['survival 31802', 'village 5', 'story', 'horde 7331', 'battle 1']) {
    const w = worldOf(name, { water: false }), at = places(w.layout, 4000, 3), r = rng(8);
    dig(w, at, r, 200);
    let n = 0;
    for (let i = 0; i + 1 < at.length && n < 60; i += 2) {
      const [x, z] = at[i], tx = x + (r() - 0.5) * 40, tz = z + (r() - 0.5) * 40;
      if (buildingAtCell(w.vctx, cell(x), cell(z)) || w.isSolid(x, z)) continue;
      n++;
      for (const find of [findPath, (...a) => findHumanPath(...a).path]) {
        const way = () => { w._links = w._cells = null; const p = find(w, { kind: 'human', x, z, y: groundSupportY(w.vctx, x, z) }, tx, tz, groundSupportY(w.vctx, tx, tz)); return p && p.map((q) => [q.x, q.z, q.y, !!q.chew, !!q.crawl, q.climb]); };
        const now = way(); w.vctx.smooth.off = true; const before = way(); w.vctx.smooth.off = false;
        assert.deepEqual(now, before, `${name}: ${x},${z} to ${tx},${tz}`);
      }
    }
    assert.ok(n >= 60, name);
  }
});

// Over the ridge by the track, and the steepest part of every kind of road.
const W0 = worldOf('survival 31802', { water: false }), LANES = W0.layout.lanes;
const steepest = (kind) => {
  let best = null, most = 0;
  for (const l of LANES) if (l.kind === kind) for (let i = 1; i < l.p.length; i++) {
    const [a, b] = [l.p[i - 1], l.p[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.floor(len / 24);
    for (let k = 0; k < n; k++) { const p = [k / n, (k + 1) / n].map((t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]), up = Math.abs(openHeight(W0.vctx, ...p[1]) - openHeight(W0.vctx, ...p[0])); if (up > most) { most = up; best = p; } }
  }
  assert.ok(most > 0.9, `${kind}: ${most}`);
  return best;
};
const WAYS = { road: steepest('asphalt'), track: steepest('gravel') };
const free = (w) => { w.zombies.clear(); for (const s of [...w.structures.keys()]) w.structures.delete(s); for (const t of w.layout.trees) w.destroyedTrees.add(t.id); w.solids.boxes?.clear?.(); };

for (const [name, msg, speed] of [['walking', {}, PLAYER.WALK_SPEED], ['sprinting', { sprint: 1 }, PLAYER.MOVE_SPEED], ['crouched', { crouch: 1 }, PLAYER.CROUCH_SPEED]]) test(`a player ${name} up the hills and down`, () => {
  const w = worldOf('survival 31802', { water: false }); free(w);
  for (const [way, [a, b]] of Object.entries(WAYS)) for (const [from, to] of [[a, b], [b, a]]) {
    const h = player(w, ...from), L = Math.hypot(to[0] - from[0], to[1] - from[1]), d = { x: (to[0] - from[0]) / L, z: (to[1] - from[1]) / L };
    let n = 0;
    while ((to[0] - h.x) * d.x + (to[1] - h.z) * d.z > 0.3 && n++ < 600) {
      const y = h.y;
      w.handleInput(h, { move: d, ...msg }); w.applyControlledInput(h, DT);
      if (h.grounded) assert.ok(Math.abs(h.y - supportY(w.vctx, h.x, h.z, h.y + 0.02)) < 0.02, `${way}: ${h.y} at ${h.x},${h.z}`);
      assert.ok(Math.abs(h.y - y) < 0.15 * Math.max(1, speed / PLAYER.WALK_SPEED), `${way}: ${h.y - y} in one tick`);
    }
    assert.ok(n < 600, `${way}: arrives`);
    w.humans.delete(h.id);
  }
});

for (const kind of ['zombie', 'crawling zombie', 'survivor']) test(`a ${kind} up the hills and down`, () => {
  const w = worldOf('survival 31802', { water: false }); free(w);
  for (const [way, [a, b]] of Object.entries(WAYS)) for (const [from, to] of [[a, b], [b, a]]) {
    const e = kind === 'survivor' ? makeHuman(w, { x: from[0], z: from[1], faction: true }) : spawnZombie(w, null, ...from), speed = kind === 'crawling zombie' ? ZOMBIE.CRAWL_SPEED : ZOMBIE.CHASE_SPEED;
    e.crawl = kind === 'crawling zombie';
    w.groundEntity(e);
    let n = 0;
    while (Math.hypot(to[0] - e.x, to[1] - e.z) > 0.3 && n++ < 900) {
      const y = e.y;
      moveToward(w, e, ...to, speed, DT); w.groundEntity(e);
      assert.ok(Math.abs(e.y - groundSupportY(w.vctx, e.x, e.z)) < 1e-6, `${way}: ${e.y} at ${e.x},${e.z}`);
      assert.ok(Math.abs(e.y - y) < 0.15 * Math.max(1, speed / PLAYER.WALK_SPEED), `${way}: ${e.y - y}`);
    }
    assert.ok(n < 900, `${way}: arrives`);
  }
});

test('deer and rabbits stand on it too', () => {
  const w = worldOf('survival 7', { water: false, animals: ANIMAL.COUNT.survival });
  assert.ok(w.animals.size > 10);
  for (let i = 0; i < 300; i++) w.tick(DT);
  for (const a of w.animals.values()) assert.ok(Math.abs(a.y - groundSupportY(w.vctx, a.x, a.z)) < 0.02, `${a.type} ${a.y} at ${a.x},${a.z}`);
});

test('off the middle of a narrow hole one stays down in it', () => {
  for (const kind of ['player', 'zombie']) for (let off = 0.02; off < 0.5; off += 0.05) for (const across of [0.1, 0.25, 0.4]) {
    const w = bareWorld();
    for (const k of [6, 5, 4]) w.destroyed.add(`0,${k},0`);
    const e = kind === 'player' ? player(w, off, across) : spawnZombie(w, null, off, across);
    e.y = 2.1; e.hp = 1e9;
    for (let i = 0; i < 60; i++) {
      if (kind === 'player') { w.handleInput(e, { move: { x: 0, z: 0 } }); w.applyControlledInput(e, DT); } else w.groundEntity(e);
      assert.ok(e.y < 3.5 - 1.2, `${kind} at ${off},${across}: ${e.y}`);
    }
  }
});

test('into a crater and out of it', () => {
  for (const [what, terrain] of [['level'], ['slope', slope(0.5)]]) for (const kind of ['player', 'zombie', 'survivor']) {
    const w = bareWorld(terrain), y = groundSupportY(w.vctx, 0, 0);
    w.explode(0, y, 0); w.explode(0, y - 1, 0);
    const e = kind === 'player' ? player(w, -5, 0) : kind === 'zombie' ? spawnZombie(w, null, -5, 0) : makeHuman(w, { x: -5, z: 0, faction: true });
    e.hp = 1e9; if (e.y === undefined) w.groundEntity(e);
    const from = e.y;
    let n = 0, low = 0, inside = 0;
    while (e.x < 5 && n++ < 600) {
      if (kind === 'player') { w.handleInput(e, { move: { x: 1, z: 0 }, jump: n % 20 === 0 }); w.applyControlledInput(e, DT); } else { moveToward(w, e, 6, 0, 2, DT); w.groundEntity(e); }
      low = Math.min(low, e.y - openHeight(w.vctx, e.x, e.z));
      inside = e.grounded !== false && w.buriedAt(e.x, e.y, e.z) ? inside + 1 : 0; // a steep bank lifts whoever walks into it, half a metre a tick, as ever
      assert.ok(inside <= 5, `${what} ${kind} in the ground at ${e.x}`);
    }
    assert.ok(e.x >= 5 && low < -0.8, `${what} ${kind}: got to ${e.x}, ${low} deep, from ${from}`);
  }
});

test('what belongs to a building is as straight as ever', () => {
  let n = 0;
  for (const name of ['story', 'horde 7331', 'survival 7']) {
    const v = ctxOf(layoutOf(name)), r = rng(6);
    for (const b of v.buildings) for (let i = 0; i < 400; i++) {
      const q = b.vox, x = (q.gx0 + r() * q.nx) * V, z = (q.gz0 + r() * q.nz) * V, y = (q.baseVy + 0.5 + r() * q.ny) * V, f = footing(v, x, z, y), gx = cell(x), gz = cell(z);
      if (isGround(columnInfo(v, gx, gz), gx, Math.round(f.block / V) - 1, gz)) continue;
      n++; assert.equal(f.y, blockSupportY(v, x, z, y));
      const gy = cell(y); if (!isGround(columnInfo(v, gx, gz), gx, gy, gz)) assert.equal(solidPoint(v, x, y, z), solidVoxel(v, gx, gy, gz));
    }
  }
  assert.ok(n > 5000, `${n}`);
});

test('in the water one is as deep as the water is over the feet', () => {
  const w = worldOf('survival 31802'), r = rng(12), keys = [...w.water.keys()];
  let n = 0;
  while (n < 200) {
    const [gx, , gz] = keys[Math.floor(r() * keys.length)].split(',').map(Number), x = (gx + r()) * V, z = (gz + r()) * V, y = groundSupportY(w.vctx, x, z);
    let gy = Math.floor(groundSupportY(w.vctx, (gx + 0.5) * V, (gz + 0.5) * V) / V) - 1;
    while (!w.water.has(`${gx},${gy},${gz}`)) gy++;
    while (w.water.has(`${gx},${gy + 1},${gz}`)) gy++;
    const top = (gy + w.water.get(`${gx},${gy},${gz}`) / 8) * V;
    if (top <= y) continue;
    n++; assert.ok(Math.abs(depthAt(w, x, y, z) - (top - y)) < 1e-9, `${x},${z}: ${depthAt(w, x, y, z)}, not ${top - y}`);
  }
});

test('cars stand on it, where they stood', () => {
  for (const name of ['survival 31802', 'horde 7331', 'village 5', 'story']) {
    const L = layoutOf(name), v = ctxOf(L), cars = Object.values(L.buildings).flatMap((b) => b.containers.filter((c) => c.car));
    assert.ok(cars.length > 3, name);
    for (const { car, wx, wz, wy } of cars) for (const [x, z, y] of [[car.x, car.z, car.y], [wx, wz, wy]]) {
      assert.ok(Math.abs(y - openHeight(v, x, z)) < 0.06, `${name} ${x},${z}: ${y}, not ${openHeight(v, x, z)}`);
      assert.ok(Math.abs(surfaceOf(x, z, L.seed, L.terrain) - openHeight(v, x, z)) < 1e-9);
    }
  }
});

test('things on a slope stand at its lowest corner, a hole beside them does not pull them down', () => {
  const w = bareWorld(slope(0.4)), v = w.vctx, y = standsAt(v, 1, 1, 0.7);
  assert.ok(Math.abs(y - Math.min(openHeight(v, 0.3, 1), openHeight(v, 1.7, 1))) < 1e-6);
  const top = columnInfo(v, 3, 2).tVy;
  for (let k = 0; k < 3; k++) w.damageVoxel(3, top - k, 2, Infinity);
  assert.ok(standsAt(v, 1.0, 1, 0.7) > y - 0.6);
  assert.ok(fieldAt(v, 1.75, top * V - 0.5, 1.25) < 0);
});
