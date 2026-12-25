// The settlement takes over the house next door (#5): the buildings it consists of, the plan round
// all of them, the vote, the way from the vote to moving in, and who lives where.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { generateVillageWorld } from '../shared/worldgen.js';
import { unionOutline, insidePoly } from '../shared/poly.js';
import { laneGap } from '../shared/lanes.js';
import { parseVkey, V } from '../shared/voxel.js';
import { LongSim } from '../server/longsim/Sim.js';
import { Homes } from '../server/longsim/homes.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const sims = new Map();
// a village as it is founded; the same one for all tests that only look
const village = (seed) => { if (!sims.has(seed)) sims.set(seed, new LongSim({ seed })); return sims.get(seed); };
const homesOf = (seed) => { const sim = village(seed); return new Homes(sim.world, sim.world.layout.yard); };

test('every room is a rectangle inside its house', () => {
  for (const seed of [1, 4, 7]) for (const b of Object.values(generateVillageWorld(seed).buildings)) {
    if (!b.rooms) continue;
    assert.equal(b.areas.length, b.rooms.length, b.id);
    for (const [i, r] of b.areas.entries()) {
      assert.equal(r.kind, b.rooms[i]);
      assert.ok(r.x0 < r.x1 && r.z0 < r.z1);
      assert.ok(r.x0 >= b.pos.x - b.size.w / 2 && r.x1 <= b.pos.x + b.size.w / 2 && r.z0 >= b.pos.z - b.size.d / 2 && r.z1 <= b.pos.z + b.size.d / 2, `${b.id} ${r.kind}`);
    }
  }
});

test('the village of a seed is the same as before', () => {
  const before = ["463f6f67044839aa25f9d19d33c66f4c0370e6ce","1b94f52a5797fd5b821fd4222ddd0a3934af5746","b8ab864cca169bdd2043171375f301d60f82718a","58c81c4cd8e09a43b860d8a7b483828d2218beb2"];
  before.forEach((h, i) => { const L = generateVillageWorld(i + 1), s = JSON.stringify(L); assert.ok(Object.values(L.buildings).every((b) => !Object.keys(b).includes('areas'))); assert.equal(createHash('sha1').update(s).digest('hex'), h, `seed ${i + 1}`); });
});

test('one house: the yard is the very one of the layout', () => {
  const sim = village(7), homes = homesOf(7);
  assert.equal(homes.yard(), sim.world.layout.yard);
  assert.deepEqual(homes.ids(), ['ls-home']);
  assert.equal(homes.footprints().length, 3);
});

test('unionOutline: round overlapping rectangles, short steps filled outwards, null when they are apart', () => {
  const plot = [[-30, -12], [30, -12], [30, 40], [-30, 40]], set = (l) => new Set(l.map(String));
  assert.deepEqual(set(unionOutline([{ x0: -11, x1: 11, z0: -10, z1: 14 }, { x0: 8, x1: 26, z0: -10, z1: 9 }], plot)),
    set([[-11, -10], [26, -10], [26, 9], [11, 9], [11, 14], [-11, 14]]));
  assert.equal(unionOutline([{ x0: 0, x1: 4, z0: 0, z1: 4 }, { x0: 9, x1: 14, z0: 0, z1: 4 }], plot), null);
  // a step of one metre is none: the wall runs on along the outer line
  const p = unionOutline([{ x0: -11, x1: 11, z0: -10, z1: 14 }, { x0: 8, x1: 26, z0: -9, z1: 13.5 }], plot);
  assert.deepEqual(set(p), set([[-11, -10], [26, -10], [26, 14], [-11, 14]]));
  // where the plot leaves no room to fill it, there is no outline
  assert.equal(unionOutline([{ x0: 0, x1: 10, z0: 0, z1: 10 }, { x0: 9, x1: 20, z0: 1, z1: 10 }], [[0, 0], [10, 0], [10, 1], [20, 1], [20, 10], [0, 10]]), null);
});

let have = 0;
for (const seed of SEEDS) test(`who can be taken has ground, a back door and three beds: seed ${seed}`, () => {
  const sim = village(seed), homes = homesOf(seed), g = sim.world.layout.yard.garden === 'north' ? -1 : 1, list = homes.candidates();
  if (list.length) have++;
  for (const [i, c] of list.entries()) {
    const b = homes.building(c.id), e = Math.sign(b.pos.x), wall = b.pos.x + (e * b.size.w) / 2;
    assert.equal(c.side, e < 0 ? 'west' : 'east');
    assert.ok(c.beds >= 3 && (!i || list[i - 1].beds >= c.beds));
    for (let z = -b.size.d / 2; z <= b.size.d / 2; z += 0.5) for (let d = 0.25; d <= 2; d += 0.5) {
      assert.ok(laneGap(sim.world.layout.lanes, wall + e * d, b.pos.z + z) >= 0);
      for (const o of Object.values(sim.world.buildings)) assert.ok(o === b || Math.abs(wall + e * d - o.pos.x) > o.size.w / 2 || Math.abs(b.pos.z + z - o.pos.z) > o.size.d / 2);
    }
    const D = homes.backDoor(c.id);
    assert.equal(D.side, g); assert.equal(D.x1 - D.x0, 1.5);
    assert.ok(Math.abs(D.z - (b.pos.z + (g * b.size.d) / 2)) < 0.01);
    assert.equal(D.cells.length, 15);
    for (const k of D.cells) { const [x, , z] = parseVkey(k); assert.ok(x >= b.vox.gx0 + 1 && x < b.vox.gx0 + b.vox.nx - 1 && z === (g > 0 ? b.vox.gz0 + b.vox.nz - 1 : b.vox.gz0)); }
    for (const [x0, z0, x1, z1] of b.vox.inner) for (const x of [D.x0, (D.x0 + D.x1) / 2, D.x1 - 0.01]) assert.ok(!(x > x0 * V && x < (x1 + 1) * V && D.z - g * 0.75 > z0 * V && D.z - g * 0.75 < (z1 + 1) * V), 'an inner wall behind the door');
    // its ground belongs to the yard once it is theirs
    const Y = homes.yard(c.id);
    assert.equal(Y.garden, sim.world.layout.yard.garden);
    for (const [x, z] of [[wall + e * 1.5, b.pos.z], [b.pos.x, b.pos.z], [b.pos.x, -g * 11.5], [b.pos.x, b.pos.z + g * (b.size.d / 2 + 2.5)], [0, 0], [e * 9, 0]]) assert.ok(insidePoly(Y.plot, x, z), `${x},${z}`);
    const f = homes.footprints(c.id).at(-1);
    assert.deepEqual([f.kind, f.id, f.outer, f.doors.length], ['taken', c.id, e, 2]);
    assert.equal(homes.taken.length, 0, 'asking takes nothing');
  }
});
test('most villages have one', () => assert.ok(have >= 9, `${have} of 12`));

test('a house taken is one of theirs, and no candidate any more', () => {
  const homes = homesOf(7), [c] = homes.candidates();
  homes.take(c.id); homes.take(c.id);
  assert.deepEqual(homes.ids(), ['ls-home', c.id]);
  assert.ok(!homes.candidates().some((o) => o.id === c.id));
  assert.ok(insidePoly(homes.yard().plot, homes.building(c.id).pos.x, homes.building(c.id).pos.z));
  const names = Object.keys(homes.rooms(c.id));
  assert.equal(names.length, homes.building(c.id).rooms.length, 'two of a kind have different names');
  assert.ok(homes.doorways(c.id).length > homes.building(c.id).doorways.length, 'the back door is one of them');
});
