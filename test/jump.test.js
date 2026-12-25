// A jump is quick and low (#47): half a metre under real gravity, and it pulls nobody up onto things. What is
// higher is climbed with the hands (test/mantle.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { generateStoryWorld, generateSurvivorWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { SIZES, solidHit } from '../shared/solids.js';
import { CAR } from '../shared/cars.js';
import { groundSupportY, V } from '../shared/voxel.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false }, DT = 1 / 15;
const field = () => new World(7, { ...DRY, layout: generateSurvivorWorld(7) });
const player = (w, x, z, more = {}) => Object.assign(makeHuman(w, { x, z, faction: true }), { controller: 'c', hp: 100, y: groundSupportY(w.vctx, x, z), vy: 0, grounded: true, stamina: 100 }, more);

test('a jump is half a metre high and two thirds of a second long', () => {
  const w = field(), h = player(w, 0, 0), from = h.y, seen = [];
  h.jump = true;
  do { w.applyControlledInput(h, DT); seen.push(h.y - from); } while (!h.grounded && seen.length < 40);
  const peak = Math.max(...seen);
  assert.ok(peak >= 0.45 && peak <= 0.55, `${peak} m high`);
  assert.ok(seen.length >= 9 && seen.length <= 11, `${seen.length} ticks long`);
  assert.ok(seen[1] > 0.3, `${seen[1]} m after two ticks`);
  assert.equal(h.y, from);
});

test('a jump does not pull anybody up onto things', () => {
  const w = field(), y = groundSupportY(w.vctx, 0, 0), [a, b, high] = SIZES.cupboard;
  const things = [
    { id: 'cupboard', kind: 'container', type: 'cupboard', hw: a / 2, hd: b / 2, h: high },
    { id: 'car', kind: 'car', type: 'car', hw: CAR.W / 2, hd: CAR.L / 2, h: 1.4 },
  ];
  for (const thing of things) {
    const box = w.solids.add({ ...thing, x: 0.1, y, z: 0.1, rot: 0, ground: true });
    for (let k = 0; k < 8; k++) for (const wait of [0, 4, 8, 14]) {
      const s = (k * Math.PI) / 4, r = thing.id === 'car' ? 4.2 : 2, h = player(w, Math.sin(s) * r, Math.cos(s) * r, { sprint: true });
      h.yaw = s + Math.PI / 2; // looks along it, there is nothing to climb
      for (let i = 0; i < 45; i++) {
        h.input = { x: 0.1 - h.x, z: 0.1 - h.z };
        if (i === wait || i === 30) h.jump = true;
        w.applyControlledInput(h, DT);
        assert.ok(h.y - y <= 0.55, `${thing.id} from ${k}: ${h.y - y} m up`);
        assert.ok(!solidHit(box, h.x, h.z), `inside the ${thing.id}`);
      }
    }
    w.solids.remove(box.id);
  }
});

test('one gets up stairs jumping', () => {
  const w = new World(STORIES[0].seed, { ...DRY, layout: generateStoryWorld(STORIES[0].seed) }), v = w.buildings.silo.vox, s = v.stairs[0];
  const foot = (v.baseVy + 1 + s.k0) * V, top = (v.baseVy + 1 + s.k1) * V;
  const h = player(w, ((s.gx0 + s.gx1 + 1) / 2) * V, (s.gz1 + 2) * V, { y: foot, sprint: true });
  for (let i = 0; i < 90 && h.y < top - 0.01; i++) { h.input = { x: 0, z: -1 }; h.jump = true; h.stamina = 100; w.applyControlledInput(h, DT); }
  for (let i = 0; i < 12; i++) { h.input = null; w.applyControlledInput(h, DT); }
  assert.ok(Math.abs(h.y - top) < 0.05, `from ${foot} up to ${h.y} of ${top}`);
});

test('one gets up slopes jumping, as fast as without', () => {
  const w = new World(7, DRY), L = 14, ups = [];
  for (let x = -200; x < 200 && ups.length < 12; x += 6) for (let z = -200; z < 200 && ups.length < 12; z += 6) {
    const at = (d) => groundSupportY(w.vctx, x + d, z);
    if (at(L) - at(0) < 5) continue;
    let free = true;
    for (let d = 0; d <= L + 1; d += 0.25) if (w.solidSpan(x + d, z, at(d) + 0.6, at(d) + 1.8) || w.waterAt?.(x + d, z) || w.buildingAt(x + d, z) || at(d + 0.25) < at(d) - 0.01) free = false;
    if (free) ups.push([x, z]);
  }
  assert.ok(ups.length >= 3, `${ups.length} slopes`);
  const time = (x, z, jump) => { const h = player(w, x, z, { sprint: true }); let n = 0; for (; n < 150 && h.x < x + L; n++) { h.input = { x: 1, z: 0 }; h.jump = jump; h.stamina = 100; w.applyControlledInput(h, DT); } for (let i = 0; i < 12; i++) { h.input = null; w.applyControlledInput(h, DT); } assert.ok(Math.abs(h.y - groundSupportY(w.vctx, h.x, h.z)) < 0.06, `at ${h.y}, the ground at ${groundSupportY(w.vctx, h.x, h.z)}`); return n; };
  for (const [x, z] of ups) { const walked = time(x, z, false), jumped = time(x, z, true); assert.ok(jumped <= walked + 3, `${jumped} ticks, without ${walked}`); }
});
