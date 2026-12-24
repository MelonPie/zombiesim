// Pavements are slabs of 10 cm on blocks of earth (#45): where they lie, how high they make the ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld, generateHordeWorld } from '../shared/worldgen.js';
import { V, vkey, makeVoxContext, columnInfo, groundSupportY, surfaceY, supportY, solidVoxel, surfaceVyTerrain, topMaterialAt, voxelMaterialAt } from '../shared/voxel.js';
import { SLAB, slabKey, slabIn, slabTop } from '../shared/slabs.js';

const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false };
const ROAD = { kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0.1], [20, 0.1]] };
const g = (surfaceVyTerrain(0, 0, 1, FLAT) + 1) * V; // the ground without a slab
const flat = (o = {}) => makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain: FLAT, lanes: [ROAD], ...o });
const cell = (v, x, z) => { const gx = Math.floor(x / V), gz = Math.floor(z / V); return { gx, gz, ci: columnInfo(v, gx, gz) }; };
const near = (a, b, what = '') => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} is not ${b}`);
const ctxOf = (L) => makeVoxContext({ buildings: L.buildings, seed: L.seed, destroyed: new Set(), terrain: L.terrain, paint: L.paint, lanes: L.lanes });

test('a step at the true line, not at that of the blocks', () => {
  const v = flat();
  for (const [z, up] of [[3.05, 0], [3.15, SLAB], [5.05, SLAB], [5.15, 0], [-2.85, 0], [-2.95, SLAB]]) {
    near(groundSupportY(v, 0, z), g + up, `support at ${z}`); near(surfaceY(v, 0, z), g + up, `surface at ${z}`);
  }
  near(supportY(v, 0, 4, g + 0.05), g + SLAB, 'also for feet that are lower than the slab');
});

test('a door path joins without a gap', () => {
  const v = flat({ paint: [[-1, 4, 1, 9, 'paving']] });
  for (let i = 0; i <= 116; i++) near(groundSupportY(v, 0, 3.15 + i * 0.05), g + SLAB, `z ${3.15 + i * 0.05}`);
});

test('two paved squares side by side are one', () => {
  const v = flat({ lanes: undefined, paint: [[0, 0, 4, 2, 'paving'], [0, 2, 4, 4, 'paving']] });
  for (const x of [0.5, 1, 2.2]) for (const z of [1.95, 2, 2.05]) near(groundSupportY(v, x, z), g + SLAB, `${x},${z}`);
  near(groundSupportY(v, 4, 1), g, 'the block beyond the edge');
});

test('the entrance of a car park cuts it', () => {
  const v = flat({ paint: [[-3, 2, 3, 12, 'asphalt']] });
  for (let i = 0; i <= 240; i++) near(groundSupportY(v, 0, i * 0.05), g, `z ${i * 0.05}`);
  near(groundSupportY(v, 3.6, 4), g + SLAB, 'beside it');
});

test('dug up', () => {
  const v = flat(), { gx, gz, ci } = cell(v, 0.25, 4.25), k = slabKey(ci, gx, gz);
  assert.equal(k, vkey(gx, ci.tVy + 1, gz));
  assert.equal(slabIn(v, ci, gx, gz), true); assert.equal(topMaterialAt(v, 0.25, 4.25), 'paving');
  assert.equal(voxelMaterialAt(v, gx, ci.tVy, gz), 'earth');
  assert.equal(solidVoxel(v, gx, ci.tVy + 1, gz), false);
  v.destroyed.add(k);
  assert.equal(slabIn(v, ci, gx, gz), false); assert.equal(topMaterialAt(v, 0.25, 4.25), 'earth');
  assert.equal(solidVoxel(v, gx, ci.tVy + 1, gz), false);
  near(groundSupportY(v, 0.25, 4.25), g); near(groundSupportY(v, 0.75, 4.25), g + SLAB, 'the next one');
});

test('no block, no slab', () => {
  const v = flat(), { gx, gz, ci } = cell(v, 0.25, 4.25);
  v.destroyed.add(vkey(gx, ci.tVy, gz));
  near(groundSupportY(v, 0.25, 4.25), g - V); assert.equal(slabIn(v, ci, gx, gz), false);
});

test('a sliver over a block of the road goes with that block', () => {
  // the line lies at z 3.1 and the block from 3 to 3.5 is paved; at x 0 of a slanted road there are others
  const v = flat({ lanes: [{ ...ROAD, p: [[-20, -6], [20, 7]] }] });
  let seen = 0;
  for (let gx = -20; gx < 20; gx++) for (let gz = -30; gz < 30; gz++) {
    const ci = columnInfo(v, gx, gz);
    if (ci.cover !== 'asphalt') continue;
    for (const [i, j] of [[0.02, 0.02], [0.02, 0.48], [0.48, 0.02], [0.48, 0.48]]) {
      const x = gx * V + i, z = gz * V + j;
      if (!slabTop(v, ci, x, z)) continue;
      seen++; assert.equal(slabIn(v, ci, gx, gz), false);
      v.destroyed.add(vkey(gx, ci.tVy, gz)); near(groundSupportY(v, x, z), g - V); v.destroyed.clear();
    }
  }
  assert.ok(seen > 10, `${seen} slivers`);
});

test('nothing painted: no slabs, and nothing asks for them', () => {
  for (const o of [{ lanes: undefined }, { lanes: [{ ...ROAD, walk: 0 }] }, { lanes: undefined, paint: [[0, 0, 4, 4, 'gravel']] }]) {
    const v = flat(o);
    assert.equal(v.slabs, null); near(groundSupportY(v, 0.3, 4), g); near(surfaceY(v, 0.3, 4), g);
  }
});

test('not in houses, and the same height as the blocks say everywhere else', () => {
  for (const [name, L] of [['survival 31802', generateWorld(31802)], ['survival 7', generateWorld(7)], ['village 5', generateVillageWorld(5)], ['horde', generateHordeWorld(7331)]]) {
    const v = ctxOf(L);
    for (const b of v.buildings) for (let i = 0; i < b.vox.nx; i++) for (let j = 0; j < b.vox.nz; j++) {
      const gx = b.vox.gx0 + i, gz = b.vox.gz0 + j, ci = columnInfo(v, gx, gz);
      if (ci.b) { assert.equal(slabIn(v, ci, gx, gz), false, `${name}: ${gx},${gz}`); assert.equal(slabTop(v, ci, (gx + 0.5) * V, (gz + 0.5) * V), 0); }
    }
    let paved = 0, road = 0;
    for (const [k, cover] of v.paint) {
      const gx = Math.round(k / 131071), gz = k - gx * 131071, x = (gx + 0.5) * V, z = (gz + 0.5) * V, ci = columnInfo(v, gx, gz);
      assert.equal(ci.cover, cover);
      if (ci.b || !v.slabs) continue;
      const f = v.slabs(x, z), at = supportY(v, x, z, (ci.tVy + 1) * V + 0.6) - (ci.tVy + 1) * V;
      if (cover === 'paving' && f.s > 0.36) { paved++; near(at, SLAB, `${name}: ${x},${z}`); }
      if (cover === 'paving') assert.ok(f.s > -1e-6, `${name}: paved, but the line is elsewhere at ${x},${z}: ${f.s}`);
      if (cover === 'asphalt') { road++; near(at, 0, `${name}: road ${x},${z}`); }
    }
    if (name !== 'horde') assert.ok(paved > 1000 && road > 1000, `${name}: ${paved} ${road}`);
  }
});
