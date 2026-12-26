// Floors: buildings with several levels, walls and doors that only count on their own
// floor, and a pathfinder that knows ladders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateHordeWorld, buildingLadderStructures, generatePathDebugWorld, FLOOR_SCENARIOS, generateStoryWorld, placeXYZ } from '../shared/worldgen.js';
import { V, computeBuildingVox, columnInfo, columnMaterialAt, buildingMaterialAt, makeVoxContext, groundSupportY, supportY, vkey, floorRows } from '../shared/voxel.js';
import { bodyOpenAt, applyDamage } from '../server/combat.js';
import { PathDebugController } from '../server/pathdebug.js';
import { findPath, findHumanPath, pathStats } from '../server/path.js';
import { spawnZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';
import { canTalk } from '../server/survivorAI.js';
import { startSearch } from '../server/search.js';
import { BUILD_RECIPES } from '../shared/recipes.js';

const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };
const DRY = { wanderers: false, migration: false, water: false, populate: false };
const hatch = (x0, z0) => ({ x0, x1: x0 + 1, z0, z1: z0 + 1.5 });

function house(extra = {}) {
  const b = {
    id: 'b0', name: 'Haus', pos: { x: 0, z: 0 }, size: { w: 16, d: 16 }, rot: 0, height: 14.5,
    doors: [{ axis: 'z', side: 1 }], containers: [],
    levels: [7, 14, 21].map((k, i) => ({ k, hatches: [i % 2 ? hatch(6.5, 4) : hatch(-7.5, -5.5)] })), ...extra,
  };
  b.vox = computeBuildingVox(b, 1, FLAT);
  b.baseY = b.vox.baseVy * V;
  return b;
}
const hordeWorld = () => new World(7, { ...DRY, layout: generateHordeWorld(7) });
const fortress = (w) => Object.values(w.buildings)[0];

test('a building can have several levels, each with its own hatches', () => {
  const b = house(), v = b.vox;
  assert.deepEqual(floorRows(b), [0, 7, 14, 21]);
  const at = (x, k, z) => buildingMaterialAt(b, Math.floor(x / V), v.baseVy + k, Math.floor(z / V));
  for (const k of [7, 14, 21]) assert.equal(at(0, k, 0), 'wood', `slab at row ${k}`);
  assert.equal(at(-7, 7, -5), null, 'hatch of the first slab');
  assert.equal(at(-7, 14, -5), 'wood', 'the second one has its hatch elsewhere');
  assert.equal(at(7, 14, 4.5), null);
  assert.equal(v.upper.k, 7, 'the old name for the lowest one');
});

test('a buried building lies under the ground, with a shaft up to the surface', () => {
  const b = house({ buried: true, baseVy: -16, height: 7.5, levels: [{ k: 7, hatches: [hatch(-7.5, -5.5)] }], roofHatches: [hatch(6.5, 4)], doors: [] });
  const vctx = makeVoxContext({ buildings: [b], seed: 1, destroyed: new Set(), terrain: FLAT });
  const at = (x, y, z) => { const gx = Math.floor(x / V), gz = Math.floor(z / V); return columnMaterialAt(columnInfo(vctx, gx, gz), gx, Math.floor(y / V), gz); };
  const roof = (b.vox.baseVy + b.vox.ny) * V;
  assert.ok(roof < 2, 'the roof is below the surface');
  assert.equal(at(0, roof + 0.2, 0), 'earth', 'earth on top of it');
  assert.equal(groundSupportY(vctx, 0, 0), groundSupportY(vctx, 40, 40), 'the surface goes on above it');
  assert.equal(at(7, roof + 0.2, 4.5), null, 'the shaft');
  assert.equal(at(7, roof - 0.2, 4.5), null, 'through the roof as well');
  assert.equal(supportY(vctx, 0, 0, -7.5 + 0.6), -7.5, 'standing on its floor');
});

test('ladders lead from any level to the next, or up to the surface', () => {
  const b = house({ buried: true, baseVy: -16, height: 7.5, levels: [{ k: 7, hatches: [hatch(-7.5, -5.5)] }], roofHatches: [hatch(6.5, 4)], doors: [],
    ladders: [{ lx: -7.25, lz: -4.75, level: 0 }, { lx: 7.25, lz: 4.75, level: 1 }] });
  const [low, high] = buildingLadderStructures([b]);
  assert.deepEqual([low.y, low.h], [-7.5, 4], 'one storey plus the grip');
  assert.deepEqual([high.y, high.h], [-4, 8], 'up to the surface at 3.5 m');
});

test('at ground level walls answer exactly as they did without a height', () => {
  const w = hordeWorld(), b = fortress(w), v = b.vox, y = (v.baseVy + 1) * V;
  let n = 0;
  for (let gx = v.gx0 - 2; gx < v.gx0 + v.nx + 2; gx++) for (let gz = v.gz0 - 2; gz < v.gz0 + v.nz + 2; gz++) {
    for (const crawl of [false, true]) {
      const x = (gx + 0.5) * V, z = (gz + 0.5) * V;
      assert.equal(w.isSolid(x, z, crawl, false, y), w.isSolid(x, z, crawl), `${x},${z}`);
      n++;
    }
  }
  assert.ok(n > 4000);
});

test('a hole upstairs is a way through upstairs only', () => {
  const w = hordeWorld(), b = fortress(w), v = b.vox, gz = v.gz0, gx = v.gx0 + 15;
  const low = (v.baseVy + 1) * V, up = (v.baseVy + v.upper.k + 1) * V;
  for (let dx = -1; dx <= 1; dx++) for (let k = 1; k <= 5; k++) w.destroyed.add(vkey(gx + dx, v.baseVy + v.upper.k + k, gz));
  const x = (gx + 0.5) * V, z = (gz + 0.5) * V;
  assert.equal(bodyOpenAt(w, x, z, false, up), true, 'open upstairs');
  assert.equal(bodyOpenAt(w, x, z, false, low), false, 'a wall below');
});

test('doors and placed things block on their own floor only', () => {
  const w = hordeWorld(), b = fortress(w), low = b.baseY + V, up = (b.vox.baseVy + b.vox.upper.k + 1) * V;
  w.structures.set('w1', { id: 'w1', type: 'wall', x: 0.25, z: 3.25, rot: 0, hp: 100 });
  w.structures.set('w2', { id: 'w2', type: 'wall', x: 0.25, z: -3.25, rot: 0, hp: 100, y: up });
  assert.deepEqual([w.isSolid(0.25, 3.25, false, false, low), w.isSolid(0.25, 3.25, false, false, up)], [true, false]);
  assert.deepEqual([w.isSolid(0.25, -3.25, false, false, low), w.isSolid(0.25, -3.25, false, false, up)], [false, true]);
  const d = [...w.doors.values()][0];
  assert.ok(w.doorBlockingAt(d.x, d.z, low) && !w.doorBlockingAt(d.x, d.z, up), 'the front door is downstairs');
});

// ---- finding the way ----

const DT = 1 / 15;
const floorsOf = (w) => { const b = fortress(w); return [(b.vox.baseVy + 1) * V, (b.vox.baseVy + b.vox.upper.k + 1) * V]; };
const prey = (w, x, z, y) => Object.assign(makeHuman(w, { x, z, faction: true, hp: 1e9, name: 'Ziel' }), { maxHp: 1e9, frozen: true, y });
const hunter = (w, x, z, y) => Object.assign(spawnZombie(w, null, x, z), { relentless: true, y });
function run(w, secs, until) {
  for (let t = 0; t < secs; t += DT) { w.tick(DT); w.events.length = 0; if (until()) return t; }
  return Infinity;
}

for (const who of ['zombie', 'survivor']) {
  for (const scenario of FLOOR_SCENARIOS) {
    test(`course ${scenario}, ${who}: gets there without a bite`, () => {
      const w = new World(1337, { ...DRY, layout: generatePathDebugWorld(1337, scenario) });
      const c = new PathDebugController(w, { who });
      for (let t = 0; t < 130 && !c.last; t += DT) { w.tick(DT); c.tick(DT); w.events.length = 0; }
      assert.equal(c.last?.outcome, 'solved', JSON.stringify(c.last));
      assert.equal(c.last.bites, 0);
      if (scenario !== 'down') assert.ok(c.last.climbs >= 1 || who === 'zombie');
    });
  }
}

test('the same square is crossed on two floors', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  const path = findPath(w, { x: -7.25, z: -6.25, y: low }, -7.25, -6.25, up); // in the room of the ladder: from another one the way there goes through a doorway
  assert.equal(path.filter((p) => p.climb).length, 1);
  const seen = new Map();
  for (const p of path) { const k = `${p.x},${p.z}`; seen.set(k, [...(seen.get(k) || []), p.y]); }
  assert.ok([...seen.values()].some((ys) => ys.length === 2 && ys[0] !== ys[1]));
});

test('people do not jump down further than two metres, zombies do', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  for (const s of [...w.structures.values()]) if (s.id === 'arena-b0:ladder1') w.structures.delete(s.id);
  const r = findHumanPath(w, { x: 8.25, z: 5.25, y: up }, 8.25, 8.25, low);
  assert.ok(r.done && r.path.some((p) => p.climb), 'round by the ladder that is left');
  const z = findPath(w, { x: 8.25, z: 5.25, y: up }, 8.25, 8.25, low);
  assert.ok(z.length < r.path.length / 2 && !z.some((p) => p.climb || p.chew), 'straight through the hatch');
});

test('a ladder destroyed under somebody lets them fall', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  prey(w, -6, -5.75, up);
  const z = hunter(w, -8.75, -5.75, low);
  assert.ok(run(w, 20, () => z.climb && z.y > low + 1) < 20, 'on its way up');
  for (const s of [...w.structures.values()]) if (s.type === 'ladder') w.structures.delete(s.id);
  run(w, 0.3, () => false);
  assert.equal(z.climb, null);
  assert.ok(Math.abs(z.y - low) < 0.1, `back down (${z.y})`);
});

test('a hard hit shakes a zombie off, a light one does not', () => {
  for (const [hit, falls] of [[24, false], [25, true]]) {
    const w = hordeWorld(), [low, up] = floorsOf(w);
    prey(w, -6, -5.75, up);
    const z = hunter(w, -8.75, -5.75, low);
    z.hp = 500;
    run(w, 20, () => z.climb && z.y > low + 1);
    applyDamage(z, hit);
    assert.equal(!z.climb, falls, `${hit} damage`);
  }
});

test('no ladder left: they gather below and do not search the whole map for it', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  for (const s of [...w.structures.values()]) if (s.type === 'ladder') w.structures.delete(s.id);
  prey(w, 4, 4, up);
  const z = hunter(w, -4, -3, low), before = pathStats.expansions;
  run(w, 20, () => false);
  assert.ok(Math.hypot(z.x - 4, z.z - 4) < 2 && Math.abs(z.y - low) < 0.1);
  assert.ok(pathStats.expansions - before < 3000, `${pathStats.expansions - before} cells looked at`);
  assert.equal(w.destroyed.size, 0, 'and it does not eat the house');
});

test('prey that changes floors is followed there', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  const h = prey(w, 4, 4, low), z = hunter(w, -4, -3, low);
  run(w, 1, () => false);
  h.y = up;
  assert.ok(run(w, 3, () => z.path?.some((p) => p.climb)) < 3, 'a new path within 3 s');
  assert.ok(run(w, 40, () => Math.abs(z.y - up) < 0.1 && Math.hypot(z.x - h.x, z.z - h.z) < 2) < 40);
});

test('a player hanging on the ladder does not keep the zombies down', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  prey(w, -6, -5.75, up);
  const p = makeHuman(w, { x: -10.25, z: -5.75, faction: true, hp: 1e9 });
  Object.assign(p, { controller: 'c1', maxHp: 1e9, y: low + 2, spectator: true });
  const z = hunter(w, -8.75, -5.75, low);
  assert.ok(run(w, 20, () => { p.y = low + 2; return Math.abs(z.y - up) < 0.1 && !z.climb; }) < 20);
});

test('upstairs without a ladder, a zombie still finds the hatch', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  for (const s of [...w.structures.values()]) if (s.type === 'ladder') w.structures.delete(s.id);
  const h = prey(w, 0.25, 0.25, low), z = hunter(w, 4, 4, up);
  assert.ok(run(w, 40, () => Math.abs(z.y - low) < 0.1 && Math.hypot(z.x - h.x, z.z - h.z) < 2) < 40);
  assert.equal(w.destroyed.size, 0);
});

// ---- nothing works through a ceiling ----

test('talking, doors, pickups and searching stay on their own floor', () => {
  const w = hordeWorld(), b = fortress(w), [low, up] = floorsOf(w);
  const me = Object.assign(prey(w, 0.25, 9.5, up), { controller: 'c1' });
  const crew = prey(w, 1.25, 9.5, low);
  const door = [...w.doors.values()].find((d) => d.axis === 'z' && d.side > 0);
  w.droppedItems.set('i1', { id: 'i1', itemId: 'wood', qty: 1, x: 0.5, y: low + 0.3, z: 9.5 });
  const c = b.containers[0], at = w._containerWorld(b, c);
  assert.ok(Math.abs(at.y - low) < 0.01);
  const everything = () => {
    Object.assign(me, { x: 0.25, z: 9.5 });
    const talk = canTalk(w, me, crew);
    w.handleUseDoor(me, { doorId: door.id });
    w.handlePickupItem(me, { id: 'i1' });
    Object.assign(me, { x: at.x, z: at.z });
    startSearch(w, me, { buildingId: b.id, containerId: c.id });
    return [talk, door.open, !w.droppedItems.has('i1'), w.searches.has(me.id)];
  };
  assert.deepEqual(everything(), [false, false, false, false], 'from upstairs');
  me.y = low;
  assert.deepEqual(everything(), [true, true, true, true], 'from the same floor');
});

test('what is built upstairs stands upstairs', () => {
  const w = hordeWorld(), [low, up] = floorsOf(w);
  const me = prey(w, 0.25, 4.25, up);
  w.globalInventory = { wood: 99, nails: 99, metal: 99, electronics: 99, plastic: 99, cloth: 99 };
  w.handlePlace(me, { recipeId: Object.keys(BUILD_RECIPES).find((k) => BUILD_RECIPES[k].structure === 'wall'), x: 1.25, z: 4.25 }); // over the hall: the walls of the rooms stand at 2.25
  const wall = [...w.structures.values()].find((s) => s.type === 'wall');
  assert.equal(wall.y, up);
  assert.deepEqual([w.isSolid(1.25, 4.25, false, false, low), w.isSolid(1.25, 4.25, false, false, up)], [false, true]);
  me.y = low;
  w.handlePlace(me, { recipeId: Object.keys(BUILD_RECIPES).find((k) => BUILD_RECIPES[k].structure === 'wall'), x: 1.25, z: 4.25 });
  const below = [...w.structures.values()].filter((s) => s.type === 'wall');
  assert.equal(below.length, 2, 'room for another one right below it');
  assert.equal(below[1].y, undefined, 'on the ground, as ever');
  w.handlePlace(Object.assign(me, { y: up }), { recipeId: 'lamp', x: 4.25, z: 4.25 });
  const lamp = [...w.structures.values()].find((s) => s.type === 'lamp');
  assert.ok(lamp.y > up + 2, `a lamp hangs from the ceiling of the room it is built in (${lamp.y})`);
});

test('nobody plans a way through solid earth', () => {
  const w = new World(1337, { ...DRY, layout: generatePathDebugWorld(1337, 'bunker') });
  const [low, mid, top] = w.layout.course.floors;
  for (const s of [...w.structures.values()]) if (s.type === 'ladder') w.structures.delete(s.id);
  for (const [x, z] of [[7.25, 5.25], [0.25, 0.25], [-7.25, -0.25]]) {
    const r = findHumanPath(w, { x, y: mid, z }, 20, 0, top);
    assert.ok(!(r.path || []).some((p) => p.y > mid + 1), `from ${x},${z}`);
  }
  assert.ok(low < mid);
});

test('the way up to the surface does not flood the floor below the goal', () => {
  const w = new World(4107, { ...DRY, layout: generateStoryWorld(4107) });
  for (const [floor, x, z] of [[0, 0.25, -7.75], [1, 20.25, -21.75]]) {
    const from = placeXYZ(w.layout, { x, z, floor }), before = pathStats.expansions;
    const r = findHumanPath(w, from, 0.25, -7.75, placeXYZ(w.layout, { x: 0, z: 0, floor: 'surface' }).y);
    assert.ok(r.done, `from floor ${floor}`);
    assert.ok(pathStats.expansions - before < 2000, `${pathStats.expansions - before} cells from floor ${floor}`);
  }
});
