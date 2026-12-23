// The bunker of "Quiet Hours" (#8): rock and shafts in drawn buildings, its map, what stands in
// it, the lift, and the flight through the caves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateStoryWorld, SILO } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { findHumanPath } from '../server/path.js';
import { ladderLinks } from '../server/floors.js';
import { computeBuildingVox, voxelMaterialAt, surfaceVyTerrain, V } from '../shared/voxel.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false };

// ---- rock, hatches and ladders in a drawn building ----
// 12 x 12 m: a cave with a rim of rock, one concrete room in its corner, open through both floors.
function mine() {
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false }, seed = 1;
  const low = Array.from({ length: 12 }, (_, j) => Array.from({ length: 12 }, (_, i) => {
    if (i < 1 || j < 1 || i > 10 || j > 10) return 'r';
    if (i < 5 && j < 5) return i === 4 || j === 4 ? (i === 2 ? '.' : '#') : '.';
    return 'c';
  }).join(''));
  const high = low.map((r) => r.replace(/[.c]/g, 'O'));
  const surface = surfaceVyTerrain(0, 0, seed, terrain);
  const b = {
    id: 'mine', cityId: 'm', name: 'Mine', street: '', pos: { x: 0, z: 0 }, size: { w: 12, d: 12 }, rot: 0, floors: 2, height: 7.5,
    buried: true, baseVy: surface - 18, doors: [], door: { lx: 0, lz: 6 }, safety: 'safe', levels: [{ k: 7, hatches: [] }], plan: [low, high], stairs: [],
    roofHatches: [{ x0: 2, x1: 4, z0: 2, z1: 4 }], ladders: [{ lx: 3.25, lz: 2.25, rot: 0, level: 0, out: true }], containers: [],
  };
  b.vox = computeBuildingVox(b, seed, terrain); b.baseY = b.vox.baseVy * V;
  const layout = { seed, mode: 'story', terrain, trees: false, cities: [{ id: 'm', name: 'm', center: { x: 0, z: 0 }, buildings: [b] }], buildings: { mine: b } };
  const w = new World(seed, { ...DRY, layout });
  const at = (x, z, k) => voxelMaterialAt(w.vctx, Math.floor(x / V), b.vox.baseVy + k, Math.floor(z / V));
  return { w, b, at, floor: (b.vox.baseVy + 1) * V, top: (b.vox.surfaceVy + 1) * V, sky: b.vox.surfaceVy - b.vox.baseVy };
}

test('rock where the plan has a cave, concrete where it has a room', () => {
  const { at } = mine();
  assert.equal(at(-0.5, 2.5, 0), 'rock', 'floor of the cave'); assert.equal(at(-0.5, 2.5, 14), 'rock', 'its ceiling');
  assert.equal(at(-5.75, 2.5, 2), 'rock', 'its wall');
  assert.equal(at(-3.5, -3.5, 0), 'concrete'); assert.equal(at(-3.5, -3.5, 14), 'concrete'); assert.equal(at(-1.25, -4.5, 2), 'concrete', 'wall of the room');
});

test('rock is uneven above the heads and nowhere below', () => {
  const { at } = mine();
  let hang = 0, side = 0;
  for (let x = -4.75; x < 5; x += V) for (let z = 0.25; z < 5; z += V) {
    for (let k = 1; k <= 5; k++) assert.equal(at(x, z, k), null, `${x},${z} row ${k}`);
    if (at(x, z, 13)) hang++; if (at(x, z, 8)) side++;
  }
  assert.ok(hang > 20 && side > 5, `${hang} hang from the ceiling, ${side} stand out of the walls`);
});

test('a hatch in the roof of a drawn building is open from its floor to the sky', () => {
  const { at, sky } = mine();
  for (const [x, z] of [[2.25, 2.25], [3.75, 3.75]]) for (let k = 1; k <= sky; k++) assert.equal(at(x, z, k), null, `row ${k}`);
  assert.ok(at(4.75, 4.25, sky), 'and closed beside it');
});

test('a ladder leads from the lower floor straight out, and both ways are found', () => {
  const { w, floor, top } = mine();
  const links = ladderLinks(w);
  assert.equal(links.length, 1); assert.ok(Math.abs(links[0].y1 - top) < 0.01, `${links[0].y1} for ${top}`);
  const cave = { x: -3.25, y: floor, z: 3.25 }, out = { x: 14.25, y: top, z: 3.25 };
  const up = findHumanPath(w, cave, out.x, out.z, out.y), down = findHumanPath(w, out, cave.x, cave.z, cave.y);
  assert.ok(up.done && up.path.some((p) => p.climb), 'up'); assert.ok(down.done && down.path.some((p) => p.climb), 'down');
});

// ---- the map ----
const story = STORIES[0];
const letter = (b, x, z, floor) => b.vox.plan[floor][Math.floor(z) + SILO.D / 2][Math.floor(x) + SILO.W / 2];

test('the bunker is what the map shows', () => {
  const b = generateStoryWorld(story.seed).buildings.silo;
  for (const [name, x, z, c] of [['lift hall', 0, -8, '.'], ['dining hall', -20, -15, '.'], ['cavern', -18, 18, 'c'], ['caves', 24, 13, 'c']]) {
    assert.equal(letter(b, x, z, 0), c, name); assert.equal(letter(b, x, z, 1), 'O', `${name} is open above`);
  }
  for (let x = 8; x < 16; x++) for (let z = 9; z < 17; z++) assert.equal(letter(b, x, z, 0) === 'c', z >= 11 && z < 15, `the way of the gates at ${x},${z}`);
  assert.equal(letter(b, 0, -23, 1), 'w', 'a window from the control room onto the lift hall');
});

test('nothing but trees stands on the surface over the bunker', () => {
  const layout = generateStoryWorld(story.seed), { SHAFT, W, D } = SILO;
  for (const b of Object.values(layout.buildings)) if (b.id !== 'silo') assert.ok(Math.abs(b.pos.x) - b.size.w / 2 >= W / 2 || Math.abs(b.pos.z) - b.size.d / 2 >= D / 2, `${b.id} over the edge`);
  const over = layout.trees.filter((t) => Math.abs(t.x) < W / 2 && Math.abs(t.z) < D / 2);
  assert.ok(over.length >= 10, `${over.length} trees`);
  for (const t of over) {
    assert.ok(!(t.x > -17 && t.x < 21 && t.z > -22 && t.z < -2), 'in the compound');
    assert.ok(Math.hypot(t.x - (SHAFT.x0 + SHAFT.x1) / 2, t.z - (SHAFT.z0 + SHAFT.z1) / 2) > 4, 'at the shaft');
  }
});
