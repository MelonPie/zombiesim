// Cars are solid for players (#12): nobody walks into one, a jump lands on it, and on top of it
// one is not safe.
import { oldTown } from './oldTown.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { bodyOpenAt } from '../server/combat.js';
import { walkTo } from '../server/humanNav.js';
import { generateHordeWorld, generateStoryWorld, generateVillageWorld } from '../shared/worldgen.js';
import { groundSupportY, vkey, V } from '../shared/voxel.js';
import { STORIES } from '../shared/stories/index.js';
import { CAR, carTop } from '../shared/cars.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { makeCar } = await import('../client/render/car.js');

const DRY = { wanderers: false, migration: false, water: false, populate: false }, DT = 1 / 15;
const WORLDS = {
  normal: () => new World(999, DRY), old: () => new World(999, { ...DRY, layout: oldTown(999) }),
  horde: () => new World(7, { ...DRY, layout: generateHordeWorld(7) }),
  story: () => new World(STORIES[0].seed, { ...DRY, layout: generateStoryWorld(STORIES[0].seed) }),
  village: () => new World(7, { ...DRY, layout: generateVillageWorld(7) }),
};
const eachWorld = (name, run) => { for (const [k, make] of Object.entries(WORLDS)) test(`${name} (${k})`, () => { const w = make(); assert.ok(w.cars.length, 'there are cars'); run(w); }); };

// a point of the car: `along` towards its bonnet, `across` to its side
const spot = (c, along, across) => ({ x: c.x + Math.sin(c.rot) * along + Math.cos(c.rot) * across, z: c.z + Math.cos(c.rot) * along - Math.sin(c.rot) * across });
const player = (w, at, more = {}) => Object.assign(makeHuman(w, { ...at, faction: true }), { controller: 'c', hp: 100, y: groundSupportY(w.vctx, at.x, at.z), ...more });
const head = (h, to) => { h.input = { x: to.x - h.x, z: to.z - h.z }; };
const inside = (w, h) => w.carAt(h.x, h.z) && h.y < w.carTopAt(w.carAt(h.x, h.z), h.x, h.z) - 0.02;

// every way at a car that starts on free ground at about its height
function approaches(w, cars = w.cars) {
  const list = [], L = CAR.L / 2, W = CAR.W / 2;
  for (const c of cars) {
    for (const [from, to] of [
      ...[-1.6, 0, 1.6].flatMap((a) => [-1, 1].map((s) => [[a, s * (W + 1.4)], [a, 0]])),
      ...[-1, 1].map((s) => [[s * (L + 1.4), 0], [0, 0]]),
      ...[-1, 1].flatMap((s) => [-1, 1].map((q) => [[s * (L + 1), q * (W + 1)], [0, 0]])), // over the corners
    ]) {
      const at = spot(c, ...from), y = groundSupportY(w.vctx, at.x, at.z);
      if (bodyOpenAt(w, at.x, at.z) && !w.carAt(at.x, at.z, 0.4) && Math.abs(y - c.y) < 1.1) list.push({ c, at, to: spot(c, ...to) });
    }
  }
  assert.ok(list.length >= cars.length * 4, `${list.length} ways at ${cars.length} cars`);
  return list;
}

eachWorld('walking, sprinting and crouching at a car stops in front of it', (w) => {
  let bad = 0, touched = 0, n = 0;
  for (const { c, at, to } of approaches(w)) for (const more of [{}, { sprint: true }, { crouch: true }]) {
    const h = player(w, at, more);
    n++;
    for (let i = 0; i < 40; i++) { head(h, to); const y = h.y; w.applyControlledInput(h, DT); if (w.carAt(h.x, h.z) === c) { if (y < w.carTopAt(c, h.x, h.z) - 0.06) bad++; break; } } // (from a bank as high as the bonnet it is a step across)
    if (w.carAt(h.x, h.z, 0.6) === c) touched++;
  }
  assert.equal(bad, 0, `${bad} of ${n} got into or onto a car`);
  assert.ok(touched > n * 0.8, `only ${touched} of ${n} came up to it`);
});

eachWorld('a jump at a car ends on top of it or beside it, never inside', (w) => {
  let n = 0, on = 0;
  for (const { c, at, to } of approaches(w)) for (const sprint of [false, true]) for (const wait of [0, 4, 8, 14]) {
    const h = player(w, at, { sprint });
    n++;
    for (let i = 0; i < 60; i++) {
      if (Math.hypot(to.x - h.x, to.z - h.z) < 0.3) h.input = null; else head(h, to);
      if (i === wait || i === 30) h.jump = true;
      w.applyControlledInput(h, DT);
      assert.ok(!inside(w, h), `inside at tick ${i}, y ${h.y - c.y}`);
    }
    if (w.carAt(h.x, h.z) === c) { on++; assert.ok(h.grounded && Math.abs(h.y - w.carTopAt(c, h.x, h.z)) < 0.02, 'stands on it'); }
  }
  assert.ok(on > n * 0.8, `${on} of ${n} got onto the car`);
});

eachWorld('one can walk about on a car and off it, and out of one', (w) => {
  for (const { c, at } of approaches(w)) for (const lifted of [true, false]) {
    const h = player(w, c, { sprint: true });
    if (lifted) h.y = w.carTopAt(c, h.x, h.z);
    w.applyControlledInput(h, DT);
    if (lifted) assert.ok(Math.abs(h.y - w.carTopAt(c, h.x, h.z)) < 0.02, 'the roof carries');
    for (let i = 0; i < 45; i++) { head(h, at); w.applyControlledInput(h, DT); if (lifted) assert.ok(!inside(w, h)); if (Math.hypot(at.x - h.x, at.z - h.z) < 0.4) break; }
    assert.ok(!w.carAt(h.x, h.z), `${lifted ? 'on' : 'in'} the car for good`);
  }
});

eachWorld('the dead reach whoever stands on a car', (w) => {
  for (const c of w.cars) for (const along of [-1.6, -0.3, 1.6]) {
    w.zombies.clear(); w.humans.clear();
    const from = approaches(w, [c])[0];
    const h = player(w, spot(c, along, 0));
    h.y = w.carTopAt(c, h.x, h.z);
    w.humans.set(h.id, h);
    const z = spawnZombie(w, null, from.at.x, from.at.z);
    w.groundEntity(z);
    for (let i = 0; i < 300 && h.hp === 100; i++) w.tick(DT);
    assert.ok(h.hp < 100, `nobody bit at ${along}: zombie ${Math.hypot(z.x - h.x, z.z - h.z).toFixed(2)} m away, ${(h.y - z.y).toFixed(2)} below`);
  }
});

eachWorld('whoever is left behind on a car by their player walks on', (w) => {
  for (const { c, at } of approaches(w)) {
    const h = makeHuman(w, { ...spot(c, 0, 0), faction: true });
    h.y = w.carTopAt(c, h.x, h.z);
    for (let i = 0; i < 150 && w.carAt(h.x, h.z); i++) { w.time += DT; w.humanPathBudget = 4; walkTo(w, h, at.x, at.z, 2.5, DT); w.groundEntity(h); }
    assert.ok(!w.carAt(h.x, h.z), 'stuck in the car');
  }
});

test('a tunnel under a car stays open', () => {
  const w = WORLDS.story(), c = w.cars[0], gx = Math.floor(c.x / V), gz = Math.floor(c.z / V);
  for (let i = -8; i <= 8; i++) for (let j = -2; j <= 2; j++) { // three voxels high, two of earth above it
    const top = Math.round(groundSupportY(w.vctx, c.x, c.z) / V) - 1;
    for (let k = 2; k < 5; k++) w.destroyed.add(vkey(gx + i, top - k, gz + j));
  }
  const y = groundSupportY(w.vctx, c.x, c.z) - 2.5, h = player(w, { x: c.x - 3, z: c.z }, { y, crouch: true });
  for (let i = 0; i < 80 && h.x < c.x + 3; i++) { h.input = { x: 1, z: 0 }; w.applyControlledInput(h, DT); }
  assert.ok(h.x > c.x + 2.5 && Math.abs(h.y - y) < 0.1, `got ${(h.x - c.x).toFixed(1)} m along, ${(h.y - y).toFixed(1)} up`);
});

test('the top one stands on is the car one sees', () => {
  const g = makeCar(0), ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  g.updateMatrixWorld(true);
  for (let along = -2.1; along <= 2.1; along += 0.1) for (const across of [-0.8, -0.4, 0, 0.4, 0.8]) {
    ray.set(new THREE.Vector3(across, 5, along), down);
    const seen = ray.intersectObject(g, true)[0].point.y;
    assert.ok(Math.abs(seen - carTop(along, across)) < 0.08, `${along.toFixed(1)}/${across}: seen ${seen.toFixed(2)}, stood on ${carTop(along, across).toFixed(2)}`);
  }
});
