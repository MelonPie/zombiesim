// Pavements are slabs of 10 cm on blocks of earth (#45): where they lie, how high they make the ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld, generateHordeWorld } from '../shared/worldgen.js';
import { V, vkey, makeVoxContext, columnInfo, groundSupportY, surfaceY, supportY, solidVoxel, surfaceVyTerrain, topMaterialAt, voxelMaterialAt } from '../shared/voxel.js';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { EXPLOSION } from '../shared/constants.js';
import { LongSim } from '../server/longsim/Sim.js';
import { SLAB, slabKey, slabIn, slabTop } from '../shared/slabs.js';
import { openHeight } from '../shared/smooth.js';

const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };
const ROAD = { kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0.1], [20, 0.1]] };
const g = (surfaceVyTerrain(0, 0, 1, FLAT) + 1) * V; // the ground without a slab
const flat = (o = {}) => makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain: FLAT, lanes: [ROAD], ...o });
const HOLE = g - V + 1 / 12; // the middle of a hole one block deep: its bottom is round (smooth.js)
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
  near(groundSupportY(v, 0.25, 4.25), HOLE); assert.equal(slabIn(v, ci, gx, gz), false);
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
      v.destroyed.add(vkey(gx, ci.tVy, gz)); assert.ok(groundSupportY(v, x, z) <= g - V / 2); v.destroyed.clear();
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

test('not in houses, and the height of the ground everywhere else', () => {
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
      const f = v.slabs(x, z), at = supportY(v, x, z, (ci.tVy + 1) * V + 0.6) - openHeight(v, x, z);
      if (cover === 'paving' && f.s > 0.36) { paved++; near(at, SLAB, `${name}: ${x},${z}`); }
      if (cover === 'paving') assert.ok(f.s > -1e-6, `${name}: paved, but the line is elsewhere at ${x},${z}: ${f.s}`);
      if (cover === 'asphalt') { road++; near(at, 0, `${name}: road ${x},${z}`); }
    }
    if (name !== 'horde') assert.ok(paved > 1000 && road > 1000, `${name}: ${paved} ${road}`);
  }
});

// ---- digging, blasts and saves ----

const LAID = { ...generateHordeWorld(7331), buildings: {}, cities: [], trees: false, terrain: FLAT, lanes: [ROAD], paint: undefined, lamps: [], props: [], mode: 'test' };
const field = () => new World(1, { layout: structuredClone(LAID), wanderers: false, migration: false, water: false, populate: false });
const P = { x: 0.25, z: 4.25 }; // a paved block
const spot = (w, { x, z } = P) => { const c = cell(w.vctx, x, z); return { ...c, slab: slabKey(c.ci, c.gx, c.gz), earth: vkey(c.gx, c.ci.tVy, c.gz) }; };
const dig = (w, { x, z } = P, opts = undefined) => w._damageAimedBlock({ x, y: g + 1.5, z }, { x: 0, y: -1, z: 0 }, 4, 34, opts);

test('five blows for the slab, then two for the earth', () => {
  const w = field(), { slab, earth, gx, gz } = spot(w);
  for (let i = 0; i < 4; i++) { w.dirty = false; assert.equal(dig(w), `${slab}:damaged`); assert.ok(w.dirty); }
  assert.equal(w.voxHealth.get(slab), 150 - 4 * 34);
  assert.equal(dig(w), `${slab}:broken`);
  assert.ok(w.destroyed.has(slab) && !w.destroyed.has(earth) && !w.voxHealth.size);
  assert.equal(w.damageSlab(gx, gz, 34), null, 'there is none any more');
  assert.equal(dig(w), `${earth}:damaged`); assert.equal(dig(w), `${earth}:broken`);
  near(w.surfaceY(P.x, P.z), HOLE);
});

test('a weapon that may not dig does nothing to a slab', () => {
  const w = field();
  assert.equal(dig(w, P, { tree: false, ground: false }), null); assert.equal(w.voxHealth.size, 0);
});

test('a road is dug as before', () => {
  const w = field(), { earth } = spot(w, { x: 0.25, z: 0.25 });
  assert.equal(dig(w, { x: 0.25, z: 0.25 }), `${earth}:damaged`);
});

test('out of a hole beside it one hits the earth, and what is undermined is gone', () => {
  const w = field(), hole = spot(w, { x: 0.75, z: 4.25 }), { slab, earth, ci, gx, gz } = spot(w);
  w.destroyed.add(hole.earth);
  w.damageSlab(gx, gz, 34);
  const hit = () => w._damageAimedBlock({ x: 0.75, y: g - 0.2, z: 4.25 }, { x: -1, y: 0, z: 0 }, 2, 34);
  assert.equal(hit(), `${earth}:damaged`); assert.equal(w.voxHealth.get(slab), 116);
  assert.equal(hit(), `${earth}:broken`);
  assert.ok(!w.voxHealth.has(slab)); assert.equal(slabIn(w.vctx, ci, gx, gz), false); near(w.surfaceY(P.x, P.z), HOLE);
});

test('a blast takes slab and earth in its core, and hits the slab first around it', () => {
  const w = field(), y = g + 0.2, { CARVE_RADIUS, BLOCK_DAMAGE } = EXPLOSION; let core = 0, fringe = 0, through = 0;
  const cells = [];
  for (let gx = -8; gx <= 8; gx++) for (let gz = 6; gz < 10; gz++) { const s = spot(w, { x: (gx + 0.5) * V, z: (gz + 0.5) * V }); if (slabIn(w.vctx, s.ci, gx, gz)) cells.push(s); }
  w.explode(0.25, y, 4.25);
  for (const s of cells) {
    const d = Math.hypot((s.gx + 0.5) * V - 0.25, (s.ci.tVy + 0.5) * V - y, (s.gz + 0.5) * V - 4.25);
    if (d <= CARVE_RADIUS * 0.62) { core++; assert.ok(w.destroyed.has(s.earth) && !slabIn(w.vctx, s.ci, s.gx, s.gz)); assert.ok(!w.voxHealth.has(s.slab)); continue; }
    if (d > CARVE_RADIUS) { assert.ok(!w.voxHealth.has(s.slab) && slabIn(w.vctx, s.ci, s.gx, s.gz)); continue; }
    fringe++;
    const dmg = BLOCK_DAMAGE * (1 - d / CARVE_RADIUS);
    if (dmg < 150) { near(w.voxHealth.get(s.slab), 150 - dmg, 'slab'); assert.ok(!w.voxHealth.has(s.earth), 'the earth is spared'); continue; }
    through++; assert.ok(w.destroyed.has(s.slab) || w.destroyed.has(s.earth));
    if (dmg - 150 < 60) near(w.voxHealth.get(s.earth) ?? 60, 60 - (dmg - 150), 'earth');
  }
  assert.ok(core && fringe, `${core} ${fringe} ${through}`);
});

test('what a slab leaves over of a blow goes into the earth', () => {
  const w = field(), { slab, earth, gx, gz, ci } = spot(w);
  w.voxHealth.set(slab, 10); w.damageGround(gx, ci.tVy, gz, 40);
  assert.ok(w.destroyed.has(slab)); assert.equal(w.voxHealth.get(earth), 30);
});

test('saved and loaded: one slab gone, one cracked', () => {
  const w = field(), a = spot(w), b = spot(w, { x: 1.25, z: 4.25 });
  w.damageSlab(a.gx, a.gz, 999); w.damageSlab(b.gx, b.gz, 68);
  const fracs = (q) => new Map(q._voxHealthFracs());
  assert.equal(fracs(w).get(b.slab), +(82 / 150).toFixed(3));
  const back = field(); back.applySnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.ok(back.destroyed.has(a.slab)); assert.equal(back.voxHealth.get(b.slab), 82); assert.equal(fracs(back).get(b.slab), 0.547);
  near(back.surfaceY(P.x, P.z), g); near(back.surfaceY(1.25, 4.25), g + SLAB);
  assert.deepEqual(back.netWorld().vox.health, [[b.slab, 0.547]]);
});

test('an old save: what lies on a pavement is lifted onto the slab, once', () => {
  const w = field(), dug = spot(w), hurt = spot(w, { x: 1.25, z: 4.25 }), snap = JSON.parse(JSON.stringify(w.snapshot()));
  snap.voxDestroyed = [dug.earth]; snap.voxHealth = [[hurt.earth, 100]];
  const at = (id, z, y) => ({ id, type: 'torch', x: 3.25, z, rot: 0, y, hp: 10, maxHp: 10 });
  snap.structures = [at('s1', 4.25, g), at('s2', 8.25, g), at('s3', 4.25, g + 3), at('s4', 4.25, g - 2), { ...at('s5', 4.25, g), x: P.x }, { ...at('s6', 4.25, 0), y: undefined }];
  const back = field();
  const item = (id, x, z, y) => back.droppedItems.set(id, { id, itemId: 'wood', qty: 1, x, y, z });
  item('d1', 3.25, 4.25, g + 0.3); item('d2', 3.25, 8.25, g + 0.3); item('d3', 3.25, 4.25, g + 3.3); item('d4', 3.25, 4.25, g - 1.7); item('d5', 3.25, 4.25, g + 0.05);
  const h = makeHuman(back, { x: 3.25, z: 4.25 }); h.y = g;
  back.applySnapshot(snap);
  const look = () => [[...back.structures.values()].map((s) => (s.y === undefined ? null : +(s.y - g).toFixed(3))), [...back.droppedItems.values()].map((d) => +(d.y - g).toFixed(3)), +(h.y - g).toFixed(3)];
  const want = [[0.1, 0, 3, -2, 0, null], [0.4, 0.3, 3.3, -1.7, 0.4], 0.1];
  assert.deepEqual(look(), want);
  near(back.surfaceY(P.x, P.z), HOLE, 'no slab where it was dug out');
  back.settleOnGround(); assert.deepEqual(look(), want, 'not again');
  const blows = []; back.damageSlab(hurt.gx, hurt.gz, 999);
  while (blows.at(-1) !== 'broken' && blows.length < 9) blows.push(back.damageVoxel(hurt.gx, hurt.ci.tVy, hurt.gz, 34));
  assert.deepEqual(blows, ['damaged', 'broken'], 'earth is not harder for having been paving');
});

test('an old run of /longsim is lifted the same way', () => {
  const sim = new LongSim({ seed: 7 }), w = sim.world, v = w.vctx;
  const k = [...v.paint].find(([key, c]) => { const gx = Math.round(key / 131071), gz = key - gx * 131071, ci = columnInfo(v, gx, gz); return c === 'paving' && !ci.b && v.slabs((gx + 0.5) * V, (gz + 0.5) * V).s > 0.5; })[0];
  const gx = Math.round(k / 131071), x = (gx + 0.5) * V, z = (k - gx * 131071 + 0.5) * V, base = (columnInfo(v, gx, k - gx * 131071).tVy + 1) * V;
  w.droppedItems.set('dx', { id: 'dx', itemId: 'wood', qty: 1, x, y: base + 0.3, z });
  const back = new LongSim({ seed: 7, saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  near(back.world.droppedItems.get('dx').y, base + 0.3 + SLAB);
});
