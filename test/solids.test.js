// Everything in the world is solid (#24): boxes of any size at any place and angle (shared/solids.js),
// kept by server/solids.js, asked by everybody who walks, shoots or looks for a way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { solidHit, boxTop, containerBox, containerYaw, SIZES, STORY_SIZES, NOT_SOLID, bedHalves, meetsSquare } from '../shared/solids.js';
import { STORIES } from '../shared/stories/index.js';
import { StoryRunner, STORY, freshState } from '../server/story/StoryRunner.js';
import { Solids, besideOf, goalCell, shotStopped } from '../server/solids.js';
import { World } from '../server/World.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { bodyOpenAt } from '../server/combat.js';
import { walkTo } from '../server/humanNav.js';
import { findPath, findHumanPath, pathStats } from '../server/path.js';
import { shootAt } from '../server/survivorAI.js';
import { getItem, LOOT_TABLES } from '../shared/items.js';
import { loadAnimals } from '../server/animals.js';
import { startSearch } from '../server/search.js';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob } from '../server/longsim/jobs.js';
import { HOME } from '../shared/homeplan.js';
import { SIM } from '../shared/longsimDefs.js';
import { bareSim, bareLayout, clearTown } from './longsimHelpers.js';
import { WEAPONS, PLAYER, STRUCTURES, structHalf } from '../shared/constants.js';
import { settle } from '../shared/settle.js';
import { generateWorld, generateVillageWorld, generateHordeWorld, generateSurvivorWorld, generateStoryWorld, pointInBuilding } from '../shared/worldgen.js';
import { V, groundSupportY } from '../shared/voxel.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
THREE.FileLoader.prototype.load = () => {}; // no files here
const { makeProp, LOOKS } = await import('../client/story/props.js');

test('a box at 30 degrees', () => {
  const b = { x: 10, z: 5, y: 0, rot: Math.PI / 6, hw: 0.5, hd: 0.3, h: 0.5, ground: true };
  const at = (along, across) => [10 + Math.sin(b.rot) * along + Math.cos(b.rot) * across, 5 + Math.cos(b.rot) * along - Math.sin(b.rot) * across];
  assert.ok(solidHit(b, ...at(0.29, 0.49)) && !solidHit(b, ...at(0.31, 0)) && !solidHit(b, ...at(0, 0.51)) && solidHit(b, ...at(0.5, 0), 0.25));
  assert.equal(boxTop(b, 10, 5), 0.5);
});
test('move blocks the new place and frees the old one', () => {
  const s = new Solids(), v = s.version;
  s.add({ id: 'a', kind: 'container', x: 3.9, y: 0, z: 0, rot: 0, hw: 0.5, hd: 0.3, h: 1, ground: true });
  assert.equal(s.at(4.2, 0)?.id, 'a'); // over the edge of a bucket
  s.move('a', { x: 40, z: 40, rot: 1 });
  assert.ok(!s.at(4.2, 0) && s.at(40, 40) && s.version > v);
  s.remove('a');
  assert.ok(!s.at(40, 40) && !s.get('a'));
});
test('a fridge upstairs is not in the way downstairs', () => {
  const s = new Solids();
  s.add({ id: 'f', kind: 'container', x: 0, y: 3, z: 0, rot: 0, hw: 0.5, hd: 0.3, h: 1.6, ground: false });
  assert.ok(!s.at(0, 0) && !s.at(0, 0, 0, 0) && s.at(0, 0, 0, 3));
});
test('ways keep their distance from a box, more from a car', () => {
  const s = new Solids(), box = { x: 0, y: 0, z: 0, rot: 0, hw: 1, hd: 1, h: 1, ground: true };
  s.add({ ...box, id: 'a', kind: 'container' }); s.add({ ...box, id: 'c', kind: 'car', x: 20 });
  assert.ok(s.tooNear(1.3, 0, 0, 0.45) && !s.tooNear(1.4, 0, 0, 0.45));
  assert.ok(s.tooNear(21.4, 0, 0, 0.45) && !s.tooNear(21.4, 0, 0, 0.3));
});
test('the box of a container is turned as it is drawn', () => {
  const b = { size: { w: 10, d: 8 }, rot: 0 }, at = { x: 4, y: 1, z: 0 }, box = containerBox(b, { id: 'q', type: 'fridge', lx: 4, lz: 0 }, at);
  assert.equal(containerYaw(b, { lx: 4, lz: 0 }), -Math.PI / 2);
  assert.deepEqual([box.hw * 2, box.hd * 2, box.h], SIZES.fridge);
  assert.deepEqual([box.id, box.kind, box.rot, box.y, box.ground], ['q', 'container', -Math.PI / 2, 1, true]);
  assert.equal(containerBox(b, { type: 'fridge', lx: 4, lz: 0, rot: 1, level: 1 }, at).rot, 1);
  assert.equal(containerBox(b, { type: 'fridge', lx: 4, lz: 0, level: 1 }, at).ground, false);
});

// ---- settle ----
const GENERATORS = { survival: generateWorld, village: generateVillageWorld, horde: generateHordeWorld };
const boxed = (L) => Object.values(L.buildings).flatMap((b) => b.containers.filter((c) => !c.car));
for (const [name, make] of Object.entries(GENERATORS)) {
  for (const half of [0, 1]) test(`settle leaves nothing out of reach and little moved (${name}, seeds ${half * 6 + 1} to ${half * 6 + 6})`, () => {
    for (let seed = half * 6 + 1; seed <= half * 6 + 6; seed++) {
      const L = make(seed), n = boxed(L).length, ids = JSON.stringify(boxed(L).map((c) => c.id));
      assert.deepEqual(L.settled.failed, [], `seed ${seed}`);
      assert.ok(L.settled.moved.length <= n * 0.05, `seed ${seed}: ${L.settled.moved.length} of ${n} moved`);
      const again = settle(L);
      assert.deepEqual([again.moved, again.failed], [[], []], `seed ${seed}, the second time`);
      assert.equal(JSON.stringify(boxed(L).map((c) => c.id)), ids);
    }
  });
}
test('what stands in a doorway is moved within its room', () => {
  const L = generateSurvivorWorld(1, '', true), b = Object.values(L.buildings)[0], v = b.vox;
  // a wall across the house, 7 m from the back, with a doorway of three cells in its middle
  const z = v.gz0 + 14, mid = v.gx0 + (v.nx >> 1);
  v.inner = [[v.gx0 + 1, z, mid - 2, z], [mid + 2, z, v.gx0 + v.nx - 2, z]];
  b.containers = [{ id: 'f', type: 'fridge', lx: 0.25, lz: (z - v.gz0 - 1) * V - b.size.d / 2 + 0.25, rot: Math.PI, searched: false }];
  const before = { ...b.containers[0] }, r = settle(L), c = b.containers[0];
  assert.deepEqual([r.moved, r.failed], [['f'], []]);
  assert.ok(Math.hypot(c.lx - before.lx, c.lz - before.lz) > 0.9, 'out of the doorway');
  assert.ok((c.lz + b.size.d / 2) / V < 14, 'in the same room');
});

// ---- ways round something solid ----
const DT = 1 / 15;
const house = (containers = []) => { const L = generateSurvivorWorld(7, 't', true); Object.values(L.buildings)[0].containers = containers; return new World(7, { layout: L, wanderers: false, migration: false, water: false, populate: false }); };
const floorY = (w) => groundSupportY(w.vctx, 0, 0);
const put = (w, type, x, z, rot = 0, more = {}) => { const [a, b, h] = SIZES[type]; return w.solids.add({ id: `box${w.solids.version}`, kind: 'container', type, x, y: floorY(w), z, rot, hw: a / 2, hd: b / 2, h, ground: true, ...more }); };
const person = (w, x, z, more = {}) => { const h = Object.assign(makeHuman(w, { name: `P${w.humans.size}`, x, z, faction: true, hp: 100 }), { wanderTimer: 99 }, more); w.humans.set(h.id, h); if (h.y === undefined) w.groundEntity(h); return h; };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); if (each?.()) return t; w.events.length = 0; } return null; };
const inBox = (w, e) => w.solidAt(e.x, e.z, 0, e.y);

test('a zombie gets round a fridge to the player behind it', () => {
  for (const rot of [0, Math.PI / 6]) {
    const w = house(); put(w, 'fridge', 0, 0, rot);
    const h = person(w, 0, -0.75, { controller: 'c' }), z = spawnZombie(w, null, 0, 3); w.groundEntity(z);
    assert.ok(run(w, 15, () => { assert.ok(!inBox(w, z), 'in the fridge'); return h.hp < 100; }) !== null, `not bitten, zombie at ${z.x.toFixed(2)},${z.z.toFixed(2)}`);
    assert.ok(z.z < 0.6, 'not through it');
  }
});
test('beside a fridge or on a crate somebody is a goal like any other', () => {
  const w = house(); put(w, 'fridge', 3, 0); const crate = put(w, 'crate', -3, 0);
  const z = { x: 0, z: 4, y: floorY(w) };
  for (const [x, dz, y] of [[3, -0.65, floorY(w)], [-3, 0, floorY(w) + crate.h]]) {
    const before = pathStats.expansions, goal = goalCell(w, x, dz, y), path = findPath(w, z, x, dz, y);
    assert.ok(path && pathStats.expansions - before < 400, `${pathStats.expansions - before} cells looked at`);
    assert.ok(Math.hypot(path.at(-1).x - goal.x, path.at(-1).z - goal.z) < 0.4 && Math.hypot(goal.x - x, goal.z - dz) < 1.3, 'ends beside them');
    assert.equal(findHumanPath(w, z, x, dz, y).done, true);
  }
});
test('people walk round a box at 30 degrees', () => {
  const w = house(); put(w, 'shelf', 0, 0, Math.PI / 6);
  const h = person(w, 0, 3);
  let there = false;
  for (let t = 0; t < 12 && !there; t += DT) { w.time += DT; w.humanPathBudget = 4; there = walkTo(w, h, 0, -3, 2.5, DT); w.groundEntity(h); assert.ok(!inBox(w, h)); }
  assert.ok(there, `stuck at ${h.x.toFixed(2)},${h.z.toFixed(2)}`);
});
test('they shoot over what is low and not into what is high', () => {
  for (const [type, hit] of [['toolbox', true], ['fridge', false]]) {
    const w = house(); put(w, type, 0, 0);
    const h = person(w, 0, 3), z = { x: 0, y: h.y, z: -3 };
    assert.equal(shotStopped(w, { x: 0, y: h.y + 1.4, z: 3 }, { x: 0, y: z.y + 1.05, z: -3 }), !hit, type);
    addToBelt(h, 'pistol', 1, getItem('pistol')); addToBelt(h, 'bullet', 40, getItem('bullet')); h.mags = { pistol: 8 };
    const dead = spawnZombie(w, null, 0, -3); w.groundEntity(dead); h.equipped = h.belt.findIndex((s) => s?.id === 'pistol');
    w.projectiles.clear(); h.attackCd = 0;
    shootAt(w, h, dead, 6, 'pistol', WEAPONS.pistol, DT);
    assert.equal(w.projectiles.size > 0, hit, type);
  }
});
test('nobody bites or strikes through a fridge', () => {
  for (const type of ['fridge', 'crate']) {
    const w = house(), b = put(w, type, 0, 0), y = floorY(w);
    assert.equal(w.reachBlocked({ x: 0, y, z: 0.7 }, { x: 0, y, z: -0.7 }), type === 'fridge', type);
    if (type === 'crate') assert.equal(w.reachBlocked({ x: 0, y, z: 0.7 }, { x: 0, y: y + b.h, z: 0 }), false);
  }
});
test('beside a box is a place for a body, on the side of whoever comes, not behind the wall', () => {
  const w = house(), v = Object.values(w.buildings)[0].vox, z = v.gz0 * V + 1, b = put(w, 'fridge', 0, z);
  const at = besideOf(w, b, { x: 0, z: -14 }, b.y);
  assert.ok(at.z > z && solidHit(b, at.x, at.z, 0.9) && bodyOpenAt(w, at.x, at.z));
  put(w, 'crate', 2, 0);
  assert.deepEqual(goalCell(w, 5, 1), { x: 5, z: 1 }); // where nothing stands the goal stays the goal
});

// ---- walking into it, jumping onto it, getting out ----
const DRY = { wanderers: false, migration: false, water: false, populate: false };
const field = () => new World(7, { ...DRY, layout: generateSurvivorWorld(7) });
const head = (h, x, z) => { h.input = { x: x - h.x, z: z - h.z }; };
const player = (w, x, z, more = {}) => person(w, x, z, { controller: 'c', y: groundSupportY(w.vctx, x, z), grounded: true, ...more });
const spotOf = (b, along, across) => [b.x + Math.sin(b.rot) * along + Math.cos(b.rot) * across, b.z + Math.cos(b.rot) * along - Math.sin(b.rot) * across];

test('walking, sprinting and crouching at a container stops in front of it', () => {
  const w = field();
  for (const type of Object.keys(SIZES)) for (const rot of [0, Math.PI / 6]) {
    const b = put(w, type, 0.1, 0.1, rot);
    for (let k = 0; k < 8; k++) for (const more of [{}, { sprint: true }, { crouch: true }]) {
      const a = (k * Math.PI) / 4, h = player(w, Math.sin(a) * 2.3, Math.cos(a) * 2.3, more);
      for (let i = 0; i < 45; i++) { head(h, 0.1, 0.1); w.applyControlledInput(h, DT); assert.ok(!solidHit(b, h.x, h.z), `${type} from ${k}`); }
      assert.ok(solidHit(b, h.x, h.z, 0.8) && h.y < b.y + 0.05, `${type} from ${k}: came up to it and not onto it`);
      w.humans.clear();
    }
    w.solids.remove(b.id);
  }
});
test('nobody slips over the corner of a toolbox', () => {
  const w = field(), b = put(w, 'toolbox', 0, 0);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) for (let o = -1; o <= 1; o += 0.05) {
    const h = player(w, sx * 1.5 + o, sz * 1.5, { sprint: true }), to = [h.x - sx * 3, h.z - sz * 3];
    for (let i = 0; i < 14; i++) {
      head(h, ...to); const x = h.x, z = h.z; w.applyControlledInput(h, DT);
      for (let t = 0; t <= 1; t += 0.1) assert.ok(!solidHit(b, x + (h.x - x) * t, h.z, -0.02) && !solidHit(b, x, z + (h.z - z) * t, -0.02) || t < 1 && !solidHit(b, h.x, h.z), `offset ${o.toFixed(2)}`);
    }
    w.humans.clear();
  }
});
test('a jump ends on top of it or beside it, never inside, and not on what is tall', () => {
  const w = field();
  for (const [type, [, , high]] of Object.entries(SIZES)) for (const rot of [0, Math.PI / 6]) {
    const b = put(w, type, 0.1, 0.1, rot); let on = 0;
    for (let k = 0; k < 8; k++) for (const sprint of [false, true]) for (const wait of [0, 4, 8, 14]) {
      const a = (k * Math.PI) / 4, h = player(w, Math.sin(a) * 2, Math.cos(a) * 2, { sprint });
      for (let i = 0; i < 60; i++) {
        if (Math.hypot(h.x - 0.1, h.z - 0.1) < 0.15) h.input = null; else head(h, 0.1, 0.1);
        if (i === wait || i === 30) h.jump = true;
        w.applyControlledInput(h, DT);
        assert.ok(!solidHit(b, h.x, h.z) || h.y > b.y + b.h - 0.02, `inside a ${type} at tick ${i}`);
      }
      if (solidHit(b, h.x, h.z)) { on++; assert.ok(h.grounded && Math.abs(h.y - b.y - b.h) < 0.02, type); }
      w.humans.clear();
    }
    assert.ok(high < 1.3 ? on > 32 : on === 0, `${type}: ${on} of 64 got up`);
    w.solids.remove(b.id);
  }
});
test('under a low ceiling nobody gets onto a cupboard and into the ceiling', () => {
  const w = house(), room = Object.values(w.buildings)[0].vox, top = (room.baseVy + room.ny - 1) * V;
  const b = put(w, 'cupboard', 0, 0);
  assert.ok(top - floorY(w) < 1.8 + b.h, 'the ceiling is low');
  for (const wait of [0, 4, 8, 14]) for (const crouch of [false, true]) {
    const h = player(w, 0, 2, { crouch });
    for (let i = 0; i < 60; i++) { if (h.z > 0.1) head(h, 0, 0); else h.input = null; if (i === wait || i === 30) h.jump = true; w.applyControlledInput(h, DT); if (h.grounded) assert.ok(h.y + (crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT) <= top + 0.01); }
    for (let i = 0; i < 40; i++) { head(h, 0, 3); w.applyControlledInput(h, DT); }
    assert.ok(h.z > 2, `stuck at ${h.z.toFixed(2)}`);
    w.humans.clear();
  }
});
test('standing on a crate one is not safe', () => {
  const w = house(), b = put(w, 'crate', 0, 0), h = player(w, 0, 0, { y: floorY(w) + b.h }), z = spawnZombie(w, null, 0, 4); w.groundEntity(z);
  assert.ok(run(w, 12, () => h.hp < 100) !== null);
});
test('whoever is in a fridge gets out, on the same side of the wall', () => {
  const w = house(), v = Object.values(w.buildings)[0].vox, z = v.gz0 * V + 0.9;
  put(w, 'fridge', 0, z);
  const h = person(w, 0, z, { y: floorY(w) }), d = spawnZombie(w, null, 0.1, z); d.y = floorY(w);
  w.opts.animals = {}; loadAnimals(w, [{ id: 'deer', type: 'deer', x: -0.1, y: floorY(w), z, yaw: 0, hp: 50, herd: 1, home: { x: 0, z } }]); const deer = w.animals.get('deer');
  for (const e of [h, d, deer]) assert.ok(inBox(w, e));
  run(w, 2);
  for (const e of [h, d, deer]) assert.ok(!inBox(w, e) && e.z > v.gz0 * V + 0.3, `${e.kind} at ${e.x.toFixed(2)},${e.z.toFixed(2)}`);
});
test('it is cover up to its height, and no blast moves it', () => {
  const w = house(), b = put(w, 'crate', 0, 0), y = b.y;
  assert.ok(w.solidPointAt(0, y + 0.4, 0) && !w.solidPointAt(0, y + 0.9, 0));
  assert.equal(w.losBlocked(0, y + 1.5, 2, 0, y + 1.2, -2), false);
  w.explode(0, y + 0.3, 1);
  assert.equal(w.solids.get(b.id), b);
});
test('what is dropped at a box lies beside it', () => {
  const w = house(), b = put(w, 'fridge', 0, 0), h = player(w, 0, 0.9, { yaw: Math.PI });
  addToBelt(h, 'pistol', 1, getItem('pistol'));
  w.handleDropItem(h, { from: { zone: 'belt', index: h.belt.findIndex((s) => s?.id === 'pistol') } });
  const it = [...w.droppedItems.values()][0];
  assert.ok(it && !solidHit(b, it.x, it.z), JSON.stringify(it));
});

// ---- everything can be reached and searched ----
const reaches = (w, b, c, from) => {
  const box = w.solids.get(c.id), at = besideOf(w, box, from, box.ground ? undefined : box.y);
  assert.ok(at, `${c.id} ${c.type}: no place beside it`);
  const h = { ...from }, r = findHumanPath(w, h, at.x, at.z, box.y);
  assert.ok(r.done, `${c.id} ${c.type} at ${box.x},${box.z}: no way to ${at.x},${at.z}`);
  const p = person(w, at.x, at.z, { y: box.y });
  startSearch(w, p, { buildingId: b.id, containerId: c.id });
  assert.ok(w.searches.has(p.id), `${c.id}: out of reach`);
  w.searches.clear(); w.humans.clear();
};
const outsideDoor = (w, b) => { const d = [...w.doors.values()].find((q) => q.buildingId === b.id), n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }; return { x: d.x + n.x * 1.6, z: d.z + n.z * 1.6 }; };
const furnished = (w, L) => { for (const [i, p] of (L.props || []).entries()) if (!w.structures.has(`town:prop:${i}`)) w.structures.set(`town:prop:${i}`, { id: `town:prop:${i}`, type: 'prop', x: p.x, z: p.z, rot: p.rot, hp: 100, town: true }); };
for (const [name, make] of Object.entries(GENERATORS)) for (const part of [0, 1, 2, 3]) test(`every container is reached and can be searched (${name}, ${part + 1} of 4)`, () => {
  for (let seed = part * 3 + 1; seed <= part * 3 + 3; seed++) {
    const L = make(seed), w = new World(seed, { ...DRY, layout: L });
    furnished(w, L);
    for (const b of Object.values(w.buildings)) { if (b.kind === 'home') continue; const from = outsideDoor(w, b); for (const c of b.containers) if (!c.car) reaches(w, b, c, from); }
  }
});
test('every container of the story is reached', () => {
  const L = generateStoryWorld(), w = new World(L.seed, { ...DRY, layout: L }), silo = w.buildings.silo;
  for (const b of Object.values(w.buildings)) for (const c of b.containers) if (!c.car) reaches(w, b, c, b === silo ? { x: 0, z: -8, y: (silo.vox.baseVy + 1) * V } : outsideDoor(w, b));
});
test('and those of the home of the settlers', () => {
  const sim = bareSim(7), w = sim.world, b = w.buildings['ls-home'];
  for (const c of b.containers) { const box = w.solids.get(c.id), at = besideOf(w, box, { x: 0, z: 0 }); assert.ok(at && findHumanPath(w, { x: 0, z: -9 }, at.x, at.z).done, c.id); }
});
test('a survivor told to loot searches every container of a furnished house', () => {
  const things = [['fridge', -5, -4.5], ['cupboard', 5, -4.5], ['drawer', -5.9, 3], ['crate', 5.9, 3], ['shelf', 0, -5], ['toolbox', 3, 5]].map(([type, lx, lz], i) => ({ id: `sv-b0:c${i}`, type, lx, lz, searched: false }));
  const w = house(things), h = person(w, 0, 0, { controller: null });
  h.order = { type: 'loot', x: 0, z: 0, skip: [] };
  assert.ok(run(w, 120, () => things.every((c) => c.searched)) !== null, things.filter((c) => !c.searched).map((c) => c.type).join());
  assert.deepEqual(h.order.skip || [], []);
});
test('so does a settler', () => {
  const sim = new LongSim({ seed: 3 }), w = sim.world, b = Object.values(w.buildings).filter((x) => x.kind === 'house').sort((p, q) => Math.hypot(p.pos.x, p.pos.z) - Math.hypot(q.pos.x, q.pos.z))[0];
  clearTown(sim);
  const h = sim.crew()[0], door = outsideDoor(w, b), left = () => b.containers.filter((c) => !c.car && !c.searched);
  for (const o of sim.crew().slice(1)) w.humans.delete(o.id);
  Object.assign(h, { x: door.x, z: door.z });
  const made = makeJob(sim, h, { do: 'loot', where: `house ${b.number}` });
  assert.ok(made.job, JSON.stringify(made));
  sim.give(h, made.job);
  assert.ok(run({ tick: () => sim.step(DT), events: w.events }, 180, () => { Object.assign(h, { hunger: 90, thirst: 90, rest: 90, hp: h.maxHp, cargo: {} }); return !left().length; }) !== null, left().map((c) => c.type).join());
});

// ---- the things of the story ----
const storyRun = (state = null) => { const L = generateStoryWorld(STORIES[0].seed), w = new World(L.seed, { ...DRY, layout: L }); w.layoutLadders ||= () => []; const r = new StoryRunner(w, STORIES[0], { state }); return { w, r }; };
const atGoal = (ch, goal, flags = {}, more = {}) => ({ ...freshState(STORIES[0]), ch, goal, flags, ...more });
test('every look of the story has a size like its picture, or a reason not to', () => {
  for (const look of LOOKS) {
    if (NOT_SOLID[look]) continue;
    assert.ok(STORY_SIZES[look], `${look} has no size`);
    if (look === 'generator') { assert.deepEqual(STORY_SIZES[look].slice(0, 2), [2 * structHalf('generator'), 2 * structHalf('generator')]); continue; } // as the mended one
    const [w, d, h, ox = 0] = STORY_SIZES[look], g = makeProp(look), all = new THREE.Box3();
    g.updateMatrixWorld(true);
    g.traverse((o) => { if (!o.isMesh) return; const b = new THREE.Box3().setFromObject(o, true); o.geometry.computeBoundingBox(); const s = o.geometry.boundingBox.getSize(new THREE.Vector3()); if (b.min.y < 1.8 && [s.x, s.y, s.z].sort((p, q) => p - q)[1] > 0.25) all.union(b); }); // handles, lights, pipes aside
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 0.1, `${look} ${what}: box ${a.toFixed(2)}, picture ${b.toFixed(2)}`);
    near(ox - w / 2, all.min.x, 'left'); near(ox + w / 2, all.max.x, 'right'); near(-d / 2, all.min.z, 'back'); near(d / 2, all.max.z, 'front'); near(h, all.max.y, 'top');
  }
});
test('a thing of the story is solid as long as it is there', () => {
  const { w, r } = storyRun(), at = r.at('engine'), y = at.y;
  assert.ok(w.solidAt(at.x, at.z, 0, y)?.id === 'story:deadengine');
  r.state.flags.power = true; r.dress(); r.tick(DT);
  assert.ok(!w.solids.get('story:deadengine') && w.isSolid(at.x, at.z, false, false, y), 'the mended one stands there now');
  assert.ok(w.solids.get('story:panel') && !w.solids.get('story:lift'));
});
test('everything one uses in the story is reached from the lift, and nobody stands in it', () => {
  const story = STORIES[0], seen = new Set();
  for (const [ch, c] of story.chapters.entries()) for (let goal = 0; goal < c.goals.length; goal++) {
    const { w, r } = storyRun(atGoal(ch, goal, { power: true, subject: true, clinicrun: true, decided: true, off: true }, { bag: { recorder: 1 } }));
    r.spawnPlayer('c'); r.tick(DT);
    for (const h of w.humans.values()) assert.ok(!w.solidAt(h.x, h.z, 0, h.y), `${c.id} ${goal}: ${h.name} stands in ${w.solidAt(h.x, h.z, 0, h.y)?.id}`);
    for (const o of r.objects()) {
      const box = w.solids.get(`story:${o.id}`);
      if (!box || seen.has(o.id)) continue;
      seen.add(o.id);
      const up = o.y > r.lift.up - 1, b = up && Object.values(w.buildings).find((q) => q.id !== 'silo' && pointInBuilding(q, o.x, o.z)), near = b ? outsideDoor(w, b) : { x: o.x > 0 ? 28 : -30, z: o.x > 0 ? -8 : 2 };
      const from = up ? { ...near, y: groundSupportY(w.vctx, near.x, near.z) } : { x: 0, z: -8, y: r.lift.down }, p = goalCell(w, o.x, o.z, o.y);
      assert.ok(Math.hypot(p.x - o.x, p.z - o.z) < STORY.REACH - 0.5, `${o.id}: too far to use`);
      assert.ok(findHumanPath(w, from, o.x, o.z, up ? undefined : o.y).done, `${o.id} not reached`);
    }
  }
  assert.ok(seen.size >= 10, [...seen].join());
});

// ---- beds ----
const bedsIn = (sim) => { const out = []; for (;;) { const p = sim.plans.place('bed'); if (!p || /yard/.test(p.why)) return out; out.push(sim.add('bed', p.x, p.z, { rot: p.rot })); } };
const toBed = (sim, h) => { const m = makeJob(sim, h, { do: 'sleep' }); assert.ok(m.job, m.why); sim.give(h, m.job); };
const tick = (sim, h, s, until) => { for (let t = 0; t < s; t += DT) { sim.step(DT); Object.assign(h, { hunger: 90, thirst: 90, rest: 20, hp: h.maxHp, bleeding: false }); sim.world.events.length = 0; if (until?.()) return true; } return false; };
test('one goes to bed from beside it, lies in the middle, and gets up beside it', () => {
  const sim = bareSim(7), w = sim.world, h = sim.crew()[0]; clearTown(sim);
  const bed = sim.add('bed', -6.6, -2.8, { rot: Math.PI / 2 }), box = w.solids.get(`bed:${bed.id}`);
  assert.ok(w.isSolid(-6.6, -2.8) && w.isSolid(-5.8, -2.8) && !w.isSolid(-6.6, -2.2));
  toBed(sim, h);
  assert.ok(tick(sim, h, 40, () => { assert.ok(h.asleep || !solidHit(box, h.x, h.z)); return h.asleep; }), 'gets there');
  for (let t = 0; t < 60 && h.asleep; t += 1) { h.rest = 20; for (let i = 0; i < 15; i++) w.groundEntity(h); assert.deepEqual([h.x, h.z], [bed.x, bed.z]); }
  sim.wake(h);
  assert.ok(!h.asleep && !solidHit(box, h.x, h.z) && solidHit(box, h.x, h.z, 1) && bodyOpenAt(w, h.x, h.z), `${h.x},${h.z}`);
  sim.remove(bed.id);
  assert.ok(!w.isSolid(-6.6, -2.8), 'the bed is gone and its box with it');
});
test('all six beds of the bedroom are used', () => {
  const sim = bareSim(7), h = sim.crew()[0]; clearTown(sim);
  const beds = bedsIn(sim).slice(0, 6);
  assert.deepEqual(beds.map((b) => [b.x, b.z]), HOME.beds);
  for (const b of beds) { const at = besideOf(sim.world, sim.world.solids.get(`bed:${b.id}`), { x: 0, z: 0 }); assert.ok(at && findHumanPath(sim.world, { x: 0, z: 0 }, at.x, at.z).done, `${b.x},${b.z}`); }
  assert.ok(h);
});
test('the house has beds for everybody there can be, none of them in a wall or another', () => {
  const sim = bareSim(7), beds = bedsIn(sim), w = sim.world, boxes = beds.map((b) => w.solids.get(`bed:${b.id}`));
  assert.ok(beds.length >= SIM.CREW_MAX, `${beds.length} beds`);
  for (const [i, b] of boxes.entries()) {
    const { hx, hz } = bedHalves(b.rot);
    for (const [k, o] of boxes.entries()) assert.ok(i === k || !meetsSquare(o, b.x, b.z, hx - 0.04, hz - 0.04), `bed ${i} in bed ${k}`);
    for (const s of w.structures.values()) if (s.type !== 'bed') assert.ok(!meetsSquare(b, s.x, s.z, structHalf(s.type) - 0.1), `bed ${i} in ${s.id}`);
    for (const c of w.buildings['ls-home'].containers) assert.ok(!meetsSquare(w.solids.get(c.id), b.x, b.z, hx - 0.04, hz - 0.04), `bed ${i} in ${c.id}`);
  }
});
test('a save with a bed in a doorway: it goes elsewhere, or its price into the stores', () => {
  const sim = bareSim(7); clearTown(sim);
  const good = sim.add('bed', -6.6, -4.6, { rot: Math.PI / 2 }), bad = sim.add('bed', -2, -2.5, { rot: 0 }), save = JSON.parse(JSON.stringify(sim.snapshot()));
  const again = new LongSim({ seed: 7, layout: bareLayout(7), saved: save }), g = again.world.structures.get(good.id), b = again.world.structures.get(bad.id);
  assert.deepEqual([g.x, g.z], [good.x, good.z]);
  assert.ok(b && Math.hypot(b.x + 2, b.z + 2.5) > 1, 'out of the doorway');
  assert.ok(again.world.solidAt(b.x, b.z)?.id === `bed:${bad.id}` && !again.world.solidAt(-2, -2.5));
  const wood = again.stock.count('wood'), cloth = again.stock.count('cloth');
  again.world.structures.delete(bad.id); again.world.structures.set(bad.id, Object.assign(b, { x: -2, z: -2.5, rot: 0 }));
  again.plans.place = () => null; again._bedsRight();
  assert.ok(!again.world.structures.has(bad.id) && again.world.structures.has(good.id));
  assert.deepEqual([again.stock.count('wood') - wood, again.stock.count('cloth') - cloth], [4, 2]);
});

test('nothing is built into a container, a lamp over it is', () => {
  const w = house(), b = put(w, 'fridge', 0.25, 0.25), h = person(w, 0.25, 3, { controller: 'c' });
  w.globalInventory = { wood: 99, nails: 99, metal: 99, glass: 99, electronics: 99, plastic: 99, cloth: 99 };
  const place = (recipeId, x, z) => { const n = w.structures.size; w.handlePlace(h, { recipeId, x, z, rot: 0 }); return w.structures.size - n; };
  assert.equal(place('wall', 0.25, 0.25), 0);
  assert.equal(place('wall', 0.25, 0.75), 0, 'half in it');
  assert.equal(place('wall', 0.25, 1.25), 1);
  assert.equal(place('lamp', 0.25, 0.25), 1);
  assert.ok(w.solids.get(b.id));
});

// ---- the rule for later: something new is solid, or says why not ----
test('whatever stands in a world has a size, blocks as a structure, or a reason not to', () => {
  const blocksAsStructure = (type) => { const w = field(); w.structures.set('q', { id: 'q', type, x: 0.25, z: 0.25, rot: 0, hp: 100 }); return w.isSolid(0.25, 0.25); };
  assert.deepEqual(Object.keys(NOT_SOLID).sort(), ['button', 'ladder', 'lamp', 'lure', 'mark', 'sapling', 'spikes', 'stakedtrench', 'tanglewire', 'torch'], 'a new exception is for Alex to decide');
  for (const type of Object.keys(LOOT_TABLES)) if (type !== 'car') assert.ok(SIZES[type], `container "${type}" has no size in shared/solids.js`);
  for (const type of Object.keys(STRUCTURES)) assert.equal(blocksAsStructure(type), !NOT_SOLID[type], `structure "${type}"`);
  for (const look of LOOKS) assert.ok(!!STORY_SIZES[look] !== !!NOT_SOLID[look], `story look "${look}"`);
  for (const [name, make] of [...Object.entries(GENERATORS), ['story', generateStoryWorld]]) for (const seed of name === 'story' ? [STORIES[0].seed] : [1, 2, 3]) {
    const L = make(seed), w = new World(seed, { ...DRY, layout: L });
    furnished(w, L);
    for (const b of Object.values(L.buildings)) for (const c of b.containers) assert.ok(w.solids.get(c.id), `${name} ${seed}: ${c.type}`);
    for (const p of L.props || []) assert.ok(w.isSolid(p.x, p.z), `${name} ${seed}: ${p.look}`);
    for (const s of w.structures.values()) if (s.type === 'streetlamp') assert.ok(w.isSolid(s.x, s.z), `${name} ${seed}: a street lamp`);
    for (const f of L.fixtures || []) assert.ok(!NOT_SOLID[f.type] && STRUCTURES[f.type], `${name} ${seed}: ${f.type}`);
  }
});

// ---- between two shelves ----
test('a lane as wide as a body is a way, also between the cells of the search', () => {
  const w = house();
  // two rows of shelves face each other, 1.02 m apart, their middle line on the border of two cells; walls of boxes at the ends of the house
  for (let k = -2; k <= 2; k++) { put(w, 'shelf', k * 1.4 + 0.2, 0.75, Math.PI); put(w, 'shelf', k * 1.4 + 0.2, -0.75); }
  const y = floorY(w);
  for (const find of [findPath, (...a) => findHumanPath(...a).path]) {
    const path = find(w, { x: -5, z: 0.1, y }, 5, 0.1, y);
    assert.ok(path && Math.hypot(path.at(-1).x - 5, path.at(-1).z) < 0.7 && path.every((p) => Math.abs(p.z) < 1.2), 'through the middle');
  }
  for (const [x, z] of [[0.2, 0.2], [1.6, -0.2], [-1.2, 0]]) {
    const h = person(w, x, z, { controller: 'c', y }), m = spawnZombie(w, null, -5, 3); w.groundEntity(m);
    assert.ok(run(w, 15, () => h.hp < 100) !== null, `safe between the shelves at ${x},${z}`);
    w.zombies.clear(); w.humans.clear();
  }
  const h = person(w, -5, 0); let there = false;
  for (let t = 0; t < 12 && !there; t += DT) { w.time += DT; w.humanPathBudget = 4; there = walkTo(w, h, 5, 0, 2.5, DT); w.groundEntity(h); }
  assert.ok(there, `${h.x},${h.z}`);
  const at = besideOf(w, [...w.solids.boxes.values()][4], { x: 0.2, z: 0 });
  assert.ok(Math.hypot(at.x - 0.2, at.z) < 0.6 && bodyOpenAt(w, at.x, at.z), JSON.stringify(at));
});

test('every window of the home keeps its post, whatever stands in front of it', () => {
  const sim = bareSim(7), w = sim.world, P = sim.plans;
  const check = (what) => {
    for (const side of ['north', 'east', 'south', 'west']) {
      const posts = P.posts(side, { house: true }), out = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[side];
      assert.equal(posts.length, P.windows(side).length, `${what}: ${side}`);
      for (const [i, p] of posts.entries()) {
        const y = groundSupportY(w.vctx, p.x, p.z) + 1.4, win = P.windows(side)[i], to = { x: win.x + out[0] * 3, y: y - 0.3, z: win.z + out[1] * 3 };
        assert.ok(!w.isSolid(p.x, p.z) && !w.losBlocked(p.x, y, p.z, to.x, to.y, to.z) && !shotStopped(w, { x: p.x, y, z: p.z }, to), `${what}: ${side} at ${p.x},${p.z}`);
      }
    }
  };
  check('at the start');
  for (let i = 0; i < 6; i++) { const p = P.place('bed'); sim.add('bed', p.x, p.z, { rot: p.rot }); }
  check('with six beds');
});
