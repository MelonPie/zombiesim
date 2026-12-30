// Ponds and lakes: basins in the ground, filled with the water that flows (shared/lakes.js, server/water.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { surfaceVyTerrain, makeVoxContext, V, vkey } from '../shared/voxel.js';
import { initWater } from '../shared/lakes.js';
import { World } from '../server/World.js';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob } from '../server/longsim/jobs.js';
import { freeGround } from '../server/longsim/trips.js';
import { maybeSpawnWanderer, makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { moveToward, bodyOpenAt } from '../server/combat.js';
import { findPath, findHumanPath } from '../server/path.js';
import { tickWater, levelWater, activateAround } from '../server/water.js';
import { WATER } from '../shared/constants.js';
import { BUILD_RECIPES } from '../shared/recipes.js';

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
const MODES = { survival: generateWorld, longsim: generateVillageWorld }, made = new Map();
const layoutOf = (mode, seed) => { const k = `${mode}${seed}`; if (!made.has(k)) made.set(k, MODES[mode](seed)); return made.get(k); };
const all = (f) => { for (const mode of Object.keys(MODES)) for (const seed of SEEDS) f(layoutOf(mode, seed), `${mode} ${seed}`, mode, seed); };
const qOf = (b, gx, gz) => (((gx + 0.5) * V - b.x) / b.rx) ** 2 + (((gz + 0.5) * V - b.z) / b.rz) ** 2;
// every column from `out` metres outside the ellipse inwards
function* columns(b, out = 0) {
  for (let gx = Math.floor((b.x - b.rx - out) / V); gx * V < b.x + b.rx + out; gx++) for (let gz = Math.floor((b.z - b.rz - out) / V); gz * V < b.z + b.rz + out; gz++) yield [gx, gz];
}

test('a basin changes the ground inside its shore and nowhere else', () => {
  all((L, name, mode, seed) => {
    const flat = { ...L.terrain, basins: undefined }, { basins } = L.terrain;
    assert.equal(basins?.length, L.waters.length, name);
    basins.forEach((b, i) => {
      let deepest = 0;
      for (const [gx, gz] of columns(b, 3)) {
        const before = surfaceVyTerrain(gx, gz, seed, flat), now = surfaceVyTerrain(gx, gz, seed, L.terrain), at = `${name} basin ${i} at ${gx},${gz}: ${before} -> ${now}`;
        if (qOf(b, gx, gz) >= 1) assert.equal(now, before, at); else assert.ok(now < before && before === b.top, at);
        // up to the shore; the ground outside is as it was
        if (qOf(b, gx, gz) < 1) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) assert.ok(Math.abs(now - surfaceVyTerrain(gx + dx, gz + dz, seed, L.terrain)) <= 1, `${at}: too steep`);
        deepest = Math.max(deepest, b.top - now);
      }
      assert.equal(deepest, mode === 'survival' ? 6 : i === basins.length - 1 ? 5 : 3, `${name} basin ${i}`);
    });
  });
});

test('the pond of Survival has a flat bed', () => {
  for (const seed of SEEDS) {
    const L = layoutOf('survival', seed), b = L.terrain.basins[0], along = b.rx < b.rz ? 0 : 1, flat = [...columns(b)].filter(([gx, gz]) => surfaceVyTerrain(gx, gz, seed, L.terrain) === b.top - 6);
    const across = flat.map((c) => c[along]);
    assert.ok(flat.length >= 9, `${seed}: ${flat.length} columns`); assert.ok((Math.max(...across) - Math.min(...across) + 1) * V >= 2.5, `${seed}: too narrow`);
  }
});

test('the basins are full to just below the grass, and /longsim has no other water', () => {
  all((L, name, mode, seed) => {
    const ctx = makeVoxContext({ buildings: Object.values(L.buildings), seed, destroyed: new Set(), terrain: L.terrain }), water = initWater(ctx, seed, L.bounds);
    let sum = 0;
    for (const b of L.terrain.basins) for (const [gx, gz] of columns(b)) {
      if (qOf(b, gx, gz) >= 1) continue;
      assert.equal(water.get(vkey(gx, b.top, gz)), WATER.MAX - 2, name); sum++;
      assert.ok(!water.has(vkey(gx, b.top + 1, gz)));
      for (let gy = surfaceVyTerrain(gx, gz, seed, L.terrain) + 1; gy < b.top; gy++, sum++) assert.equal(water.get(vkey(gx, gy, gz)), WATER.MAX, name);
    }
    if (mode === 'longsim') assert.equal(water.size, sum, name); else assert.ok(water.size > sum, `${name}: the lakes`);
  });
});

const quiet = { wanderers: false, migration: false, populate: false };
const worldOf = (mode, seed) => new World(seed, { layout: structuredClone(layoutOf(mode, seed)), ...quiet });
const sum = (m) => { let n = 0; for (const f of m.values()) n += f; return n; };
const settle = (w) => { let n = 0; do tickWater(w); while ((w.waterActive.size || w._waterUnsettled) && ++n < 60000); assert.ok(n < 60000, 'comes to rest'); };
const levelOf = (w, b) => { let n = 0; for (const [gx, gz] of columns(b)) if (qOf(b, gx, gz) < 1) for (let gy = b.top - 6; gy <= b.top; gy++) n += w.water.get(vkey(gx, gy, gz)) || 0; return n; };
// a pit of 7 x 7 columns, 4 rows deep, right at the eastern shore
function pit(w, b) {
  const gz = Math.floor(b.z / V); let gx = Math.floor(b.x / V);
  while (qOf(b, gx, gz) < 1) gx++;
  const cells = []; for (let x = gx; x < gx + 7; x++) for (let z = gz - 3; z <= gz + 3; z++) for (let gy = b.top; gy > b.top - 4; gy--) cells.push([x, gy, z]);
  return cells;
}
const dig = (w, b) => { for (const c of pit(w, b)) { w.destroyed.add(vkey(...c)); activateAround(w, ...c); } };

test('water in a basin is at rest', () => {
  for (const mode of Object.keys(MODES)) {
    const w = worldOf(mode, 3);
    assert.equal(w.waterActive.size, 0, mode); assert.deepEqual(w.netWater(), { changed: [] }); assert.equal(levelWater(w), false, mode);
  }
});
test('a pit dug beside the pond drains it, none is lost, and who joins now sees it', () => {
  for (const mode of Object.keys(MODES)) {
    const w = worldOf(mode, 3), b = w.layout.terrain.basins[0], before = sum(w.water), full = levelOf(w, b);
    dig(w, b); settle(w);
    assert.ok(levelOf(w, b) < full - 100, `${mode}: ${full} -> ${levelOf(w, b)}`); assert.equal(sum(w.water), before, mode);
    const seen = new Map(initWater(w.vctx, 3, w.layout.bounds)); // the browser
    for (const [k, f] of w.netWater().changed) if (f > 0) seen.set(k, f); else seen.delete(k);
    assert.deepEqual([...seen].sort(), [...w.water].sort(), mode);
  }
});
test('saves from before have full ponds, and run out where somebody had dug', () => {
  const copy = (o) => JSON.parse(JSON.stringify(o)), fresh = worldOf('survival', 3), b = fresh.layout.terrain.basins[0];
  const snap = { ...copy(fresh.snapshot()), water: { changed: [], active: [] } }, back = worldOf('survival', 3);
  back.applySnapshot(copy(snap));
  assert.deepEqual([...back.water], [...fresh.water]); assert.equal(back.waterActive.size, 0);
  const dug = worldOf('survival', 3); dug.applySnapshot({ ...copy(snap), voxDestroyed: pit(fresh, b).map((c) => vkey(...c)) }); settle(dug);
  assert.ok(levelOf(dug, b) < levelOf(fresh, b) - 100);
  const sim = new LongSim({ seed: 3 }), old = copy(sim.snapshot()); delete old.water;
  const again = new LongSim({ saved: old });
  assert.ok(again.world.water.size > 1000); assert.deepEqual([...again.world.water], [...sim.world.water]);
});
test('a save with the flat pond and a pit beside it', () => {
  const copy = (o) => JSON.parse(JSON.stringify(o)), fresh = worldOf('survival', 3), b = fresh.layout.terrain.basins[0], snap = copy({ ...fresh.snapshot(), water: { changed: [], active: [], basins: 1 } });
  const dug = worldOf('survival', 3); dug.applySnapshot({ ...copy(snap), voxDestroyed: pit(fresh, b).map((c) => vkey(...c)) });
  assert.ok(dug.waterActive.size > 0); settle(dug); assert.ok(levelOf(dug, b) < levelOf(fresh, b) - 100);
  const calm = worldOf('survival', 3); calm.applySnapshot(copy(snap)); assert.equal(calm.waterActive.size, 0);
  // saved again it is a save of today, and nothing is woken any more
  const again = worldOf('survival', 3); again.applySnapshot(copy(dug.snapshot())); assert.equal(again.waterActive.size, 0);
});
test('what lay on the old bed comes down', () => {
  const w = worldOf('survival', 3), b = w.layout.terrain.basins[0], snap = JSON.parse(JSON.stringify(w.snapshot())), y = +((b.top - 2) * V + 0.3).toFixed(2);
  const back = worldOf('survival', 3); back.applySnapshot({ ...snap, dropped: [{ id: 'd900', itemId: 'wood', qty: 3, x: b.x, y, z: b.z, keep: true }] });
  back.tick(1 / 15);
  const d = back.droppedItems.get('d900'), bed = back.supportHeight(b.x, b.z, b.top * V);
  assert.ok(bed < (b.top - 4) * V, 'deep'); assert.ok(Math.abs(d.y - bed - 0.3) < 0.05, `${d.y} over ${bed}`);
});
test('a save with the shallow lakes and a hole in the bed', () => {
  const copy = (o) => JSON.parse(JSON.stringify(o)), fresh = worldOf('survival', 3), snap = copy({ ...fresh.snapshot(), water: { changed: [], active: [], basins: 2 } });
  const l = fresh.layout.terrain.land.lakes[0], gx = Math.floor(l.x / V), gz = Math.floor(l.z / V), hole = [];
  for (let x = gx - 1; x <= gx + 1; x++) for (let z = gz - 1; z <= gz + 1; z++) for (let gy = -9; gy >= -19; gy--) hole.push(vkey(x, gy, z));
  const dug = worldOf('survival', 3); dug.applySnapshot({ ...copy(snap), voxDestroyed: hole });
  const before = sum(dug.water); assert.ok(dug.waterActive.size > 0, 'it flows'); settle(dug);
  assert.equal(sum(dug.water), before); assert.ok(dug.water.get(vkey(gx, -19, gz)) > 0, 'down to the bottom of the hole');
  const calm = worldOf('survival', 3); calm.applySnapshot(copy(snap)); assert.equal(calm.waterActive.size, 0);
});
test('what lay on the old bed of a lake comes down', () => {
  const w = worldOf('survival', 3), l = w.layout.terrain.land.lakes[0], snap = JSON.parse(JSON.stringify(w.snapshot()));
  const back = worldOf('survival', 3); back.applySnapshot({ ...snap, dropped: [{ id: 'd901', itemId: 'wood', qty: 3, x: l.x, y: -4.3 + 0.3, z: l.z, keep: true }] });
  back.tick(1 / 15);
  const d = back.droppedItems.get('d901'), bed = back.supportHeight(l.x, l.z, 0);
  assert.ok(bed < -6.5, `the bed is at ${bed}`); assert.ok(Math.abs(d.y - bed - 0.3) < 0.05, `${d.y} over ${bed}`);
});
test('a run of /longsim remembers its water', () => {
  const sim = new LongSim({ seed: 3 }), w = sim.world;
  dig(w, w.layout.terrain.basins[0]); for (let i = 0; i < 40; i++) tickWater(w); // saved while it still runs
  const again = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) }).world;
  assert.deepEqual([...again.water].sort(), [...w.water].sort()); assert.ok(again.waterActive.size > 0);
  settle(again); settle(w); assert.equal(sum(again.water), sum(w.water));
});

// ---- everybody wades, nothing is put in it ----

for (const mode of Object.keys(MODES)) test(`in and out again on every side, ${mode}`, () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = worldOf(mode, seed);
    w.layout.terrain.basins.forEach((b, i) => {
      for (const kind of ['zombie', 'survivor']) for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 8, tx = b.x + Math.cos(a) * (b.rx + 2), tz = b.z + Math.sin(a) * (b.rz + 2), at = `${mode} ${seed} basin ${i} ${kind} ${k}`;
        if (!bodyOpenAt(w, tx, tz)) continue; // a tree or a bench stands there
        const e = kind === 'zombie' ? spawnZombie(w, null, b.x, b.z) : makeHuman(w, { x: b.x, z: b.z });
        w.groundEntity(e); assert.ok(e.y < b.top * V, `${at}: starts on the bed`);
        for (let t = 0; t < 60 * 15 && Math.hypot(e.x - tx, e.z - tz) > 0.4; t++) { moveToward(w, e, tx, tz, 2, 1 / 15); w.groundEntity(e); }
        assert.ok(!w.waterAt(e.x, e.z), `${at}: still in it at ${e.x},${e.z}`); assert.ok(!w.buriedAt(e.x, e.y, e.z), at);
        // and in again
        for (let t = 0; t < 60 * 15 && Math.hypot(e.x - b.x, e.z - b.z) > 0.4; t++) { moveToward(w, e, b.x, b.z, 2, 1 / 15); w.groundEntity(e); }
        assert.ok(Math.hypot(e.x - b.x, e.z - b.z) < 0.5 && e.y < b.top * V, `${at}: not in again`);
        w.zombies.delete(e.id); w.humans.delete(e.id);
      }
    });
  }
});
test('the ways of the dead and of people lead through', () => {
  for (const mode of Object.keys(MODES)) {
    const w = worldOf(mode, 3), b = w.layout.terrain.basins[0], y = (b.top + 1) * V, e = { x: b.x - b.rx - 2, y, z: b.z }, wet = (r) => (r?.path ?? r)?.some?.((q) => w.waterAt(q.x, q.z));
    assert.ok(wet(findHumanPath(w, e, b.x + b.rx + 2, b.z)), `${mode}: people`);
    assert.ok(wet(findPath(w, { ...e, kind: 'zombie' }, b.x + b.rx + 2, b.z)), `${mode}: the dead`);
  }
});
test('nothing is planted, placed or born in the water', () => {
  const sim = new LongSim({ seed: 3 }), w = sim.world, lake = w.layout.waters.at(-1), h = sim.crew()[0];
  assert.equal(freeGround(w, lake.x, lake.z, 5), null);
  // the only ground the tree job may look at lies in the lake
  sim.stock.put(sim.stock.chests()[0], 'sapling', 4); w.isSolid = () => false;
  sim.plans.onPlot = () => true; sim.plans.beyond = () => true;
  sim.plans.yard = { ...sim.plans.yard, plot: [[lake.x - 4, lake.z - 4], [lake.x + 4, lake.z - 4], [lake.x + 4, lake.z + 4], [lake.x - 4, lake.z + 4]] };
  const poly = sim.plans.yard.plot, r = makeJob(sim, h, { do: 'planttree', count: 4 });
  for (const s of r.job?.steps || []) if (s.do === 'sapling') assert.ok(!w.waterAt(s.x, s.z), `a tree in the lake at ${s.x},${s.z}, plot ${poly}`);
  // survivors who come along
  const v = worldOf('survival', 3), b = v.layout.terrain.basins[0], home = v.cities[0], real = Math.random;
  v._corners = [[b.x, b.z]]; v.cities = [{ ...home, center: { x: b.x, z: b.z } }];
  Math.random = () => 0; try { maybeSpawnWanderer(v); } finally { Math.random = real; }
  assert.equal(v.humans.size, 0);
});
test('players build and put torches beside the water, not in it', () => {
  const w = worldOf('survival', 3), b = w.layout.terrain.basins[0], h = makeHuman(w, { x: b.x, z: b.z });
  Object.assign(h, { controller: 'c1', y: (b.top - 2) * V, yaw: 0, pitch: 0, attackCd: 0, equipped: 0, inventory: { wood: 500, nails: 500, metal: 500, cloth: 500 } });
  h.belt[0] = { id: 'torch', qty: 3 };
  w.handlePlace(h, { recipeId: Object.keys(BUILD_RECIPES).find((id) => BUILD_RECIPES[id].structure === 'wall'), x: b.x, z: b.z });
  w.handlePlaceTorch(h);
  assert.equal(w.structures.size, new World(3, { layout: w.layout, ...quiet }).structures.size); assert.equal(h.belt[0].qty, 3);
  assert.equal(w.events.filter((e) => e.kind === 'placeBlocked').length, 2);
});

test('no painted water', async () => {
  for (const f of ['village', 'world']) assert.ok(!(await readFile(new URL(`../client/render/${f}.js`, import.meta.url), 'utf8')).includes('makeWater'), f);
});
