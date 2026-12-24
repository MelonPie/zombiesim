// Ponds and lakes: basins in the ground, filled with the water that flows (shared/lakes.js, server/water.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { surfaceVyTerrain, makeVoxContext, V, vkey } from '../shared/voxel.js';
import { initWater } from '../shared/lakes.js';
import { World } from '../server/World.js';
import { LongSim } from '../server/longsim/Sim.js';
import { tickWater, levelWater, activateAround } from '../server/water.js';
import { WATER } from '../shared/constants.js';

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
      assert.equal(deepest, mode === 'longsim' && i === basins.length - 1 ? 5 : 3, `${name} basin ${i}`);
    });
  });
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
test('a run of /longsim remembers its water', () => {
  const sim = new LongSim({ seed: 3 }), w = sim.world;
  dig(w, w.layout.terrain.basins[0]); for (let i = 0; i < 40; i++) tickWater(w); // saved while it still runs
  const again = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) }).world;
  assert.deepEqual([...again.water].sort(), [...w.water].sort()); assert.ok(again.waterActive.size > 0);
  settle(again); settle(w); assert.equal(sum(again.water), sum(w.water));
});
