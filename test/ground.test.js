// What the ground is made of: roads are blocks of their own, and trees only grow in earth.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { BLOCK_MATERIALS, durabilityOf } from '../shared/blocks.js';
import { V, vkey, parseVkey, makeVoxContext, voxelMaterialAt, columnInfo, surfaceVyTerrain, topMaterialAt } from '../shared/voxel.js';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob, DO } from '../server/longsim/jobs.js';
import { clearTown } from './longsimHelpers.js';

const village = (seed = 7) => new World(seed, { layout: generateVillageWorld(seed), wanderers: false, migration: false, water: false, populate: false });
// a column in the open that `kind` covers (null: grass), and the row of its top voxel
const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };
function strip(paint) {
  const vctx = makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain: FLAT, paint });
  return { vctx, at: (gx, down = 0) => voxelMaterialAt(vctx, gx, surfaceVyTerrain(gx, 0, 1, FLAT) - down, 0) };
}
// the middle of a painted rectangle of the town that no later one and no house covers
function spotOn(w, material) {
  for (const [x0, z0, x1, z1] of w.layout.paint) {
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    if (topMaterialAt(w.vctx, x, z) === material) return { x, z, gx: Math.floor(x / V), gz: Math.floor(z / V) };
  }
  throw new Error(`no ${material} in this town`);
}

// a place on grass where nothing is painted for a metre around
function grassIn(sim) {
  for (let x = 20; x < 32; x++) for (let z = 20; z < 32; z++) {
    if ([-1, 0, 1].every((dx) => [-1, 0, 1].every((dz) => topMaterialAt(sim.world.vctx, x + dx, z + dz) === 'earth'))) return { x, z };
  }
  throw new Error('no grass');
}

test('the top block of a road is what it is covered with, earth below it', () => {
  const { at } = strip([[0, 0, 1, 1, 'asphalt'], [1, 0, 2, 1, 'paving'], [2, 0, 3, 1, 'gravel']]);
  assert.deepEqual([at(0), at(2), at(4), at(6)], ['asphalt', 'earth', 'gravel', 'earth'], 'paving is a slab on earth (slabs.js)');
  assert.deepEqual([at(0, 1), at(2, 1), at(4, 1)], ['earth', 'earth', 'earth']);
});

test('a road marking is asphalt, a field is earth', () => {
  const { at } = strip([[0, 0, 1, 1, 'line'], [1, 0, 2, 1, 'soil']]);
  assert.deepEqual([at(0), at(2)], ['asphalt', 'earth']);
});

test('every kind of ground in the town is a material the game knows', () => {
  const w = village();
  for (const [x0, z0, x1, z1, kind] of w.layout.paint) {
    const m = topMaterialAt(w.vctx, (x0 + x1) / 2, (z0 + z1) / 2);
    assert.ok(m === null || BLOCK_MATERIALS[m], `${kind} gives ${m}`);
  }
});

test('roads take more hits of the pickaxe than earth: gravel 3, asphalt 8', () => {
  const w = village(), hits = (material) => {
    const { gx, gz } = spotOn(w, material), gy = surfaceVyTerrain(gx, gz, w.seed, w.layout.terrain);
    for (let n = 1; n < 50; n++) if (w.damageVoxel(gx, gy, gz, 34) === 'broken') return n;
  };
  assert.deepEqual([hits('gravel'), hits('asphalt')], [3, 8]);
  assert.equal(durabilityOf('earth'), 60);
});

test('paving takes five from above, and two more for the earth under it', () => {
  const w = village(), { x, z, gx, gz } = spotOn(w, 'paving'), top = w.surfaceY(x, z), hits = [];
  while (hits.at(-1) !== 'earth gone' && hits.length < 20) {
    w._damageAimedBlock({ x, y: top + 1.5, z }, { x: 0, y: -1, z: 0 }, 4, 34);
    hits.push(topMaterialAt(w.vctx, x, z) === 'paving' ? 'slab' : !w.destroyed.has(vkey(gx, columnInfo(w.vctx, gx, gz).tVy, gz)) ? 'earth' : 'earth gone');
  }
  assert.deepEqual(hits, ['slab', 'slab', 'slab', 'slab', 'earth', 'earth', 'earth gone']);
});

test('where the road is broken open, the top is earth', () => {
  const w = village(), { x, z, gx, gz } = spotOn(w, 'asphalt');
  w.destroyed.add(vkey(gx, surfaceVyTerrain(gx, gz, w.seed, w.layout.terrain), gz));
  assert.equal(topMaterialAt(w.vctx, x, z), 'earth');
});

test('trees are only planted in earth, a metre away from any road', () => {
  for (const seed of [1, 2, 3, 7]) {
    const sim = new LongSim({ seed }); clearTown(sim);
    const h = sim.crew()[0];
    sim.stock.put(sim.stock.chests()[0], 'sapling', 4);
    let found = 0;
    for (let i = 0; i < 60; i++) {
      const r = makeJob(sim, h, { do: 'planttree', count: 4 });
      for (const s of r.job?.steps.filter((q) => q.do === 'sapling') || []) {
        found++;
        for (let dx = -1; dx <= 1; dx += 0.5) for (let dz = -1; dz <= 1; dz += 0.5) assert.equal(topMaterialAt(sim.world.vctx, s.x + dx, s.z + dz), 'earth', `seed ${seed}: ${s.x + dx},${s.z + dz}`);
      }
    }
    assert.ok(found > 60, `seed ${seed}: only ${found} places found`);
  }
});

test('a sapling is not planted where the ground turned out wrong, and kept', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const h = sim.crew()[0], road = spotOn(sim.world, 'asphalt'), young = () => [...sim.world.structures.values()].filter((s) => s.type === 'sapling').length;
  h.cargo = { sapling: 1 };
  assert.equal(DO.sapling(sim, h, road), true, 'the job goes on');
  assert.deepEqual([young(), h.cargo.sapling], [0, 1]);
  const good = grassIn(sim);
  DO.sapling(sim, h, good);
  assert.deepEqual([young(), h.cargo.sapling], [1, undefined]);
});

test('a settlement saved with trees on the road goes on with them', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const road = spotOn(sim.world, 'asphalt'), k = vkey(road.gx, surfaceVyTerrain(road.gx, road.gz, 7, sim.world.layout.terrain), road.gz);
  sim.add('sapling', road.x, road.z, { born: sim.t, stage: 1 });
  sim.world.voxHealth.set(k, 26); // dug at when it was still earth
  const back = new LongSim({ seed: 7, saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  assert.ok([...back.world.structures.values()].some((s) => s.type === 'sapling' && s.x === road.x && s.z === road.z), 'the sapling still stands');
  assert.equal(back.world.damageVoxel(...parseVkey(k), 34), 'broken', 'and the damage from before counts');
});
