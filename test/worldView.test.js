import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { WorldView } = await import('../client/render/world.js');

// Every page draws from its first frame on, the layout only comes with WELCOME. An error in here
// ends the page's loop for good: nothing but loose objects is shown (#26).
test('the world can be updated before the server has sent its layout', () => {
  const view = new WorldView(new THREE.Scene());
  for (let i = 0; i < 40; i++) view.update(new THREE.Vector3(0, 2, 0), 0.05);
  assert.equal(view.layout, undefined);
});

// The ghost of the build menu and falling bodies go by the same boxes as the server (#24).
const { generateSurvivorWorld } = await import('../shared/worldgen.js');
const { storyBox, SIZES } = await import('../shared/solids.js');
const furnished = () => {
  globalThis.self ??= globalThis;
  THREE.FileLoader.prototype.load = () => {};
  const L = generateSurvivorWorld(7, 't', true), b = Object.values(L.buildings)[0], view = new WorldView(new THREE.Scene());
  b.containers[0].rot = 0.5; // the fridge, askew
  b.containers.push({ id: 'sv-b0:car0', type: 'car', car: { x: 0, z: 14, rot: 0.4, y: b.baseY + 0.5, look: 0 }, wx: 0, wz: 11, wy: b.baseY + 0.5, lx: 0, lz: 11, searched: false });
  view.buildLayout(L);
  return { view, b, y: b.baseY + 0.5 };
};
test('nothing is built where a container, a car, a bed or a thing of the story stands', () => {
  const { view, y } = furnished();
  assert.ok(view.cellSolid(-5, -4) && !view.cellSolid(-5, -3), 'fridge');
  assert.ok(view.cellSolid(-5, -3.5, undefined, 0.35), 'a wall would reach into it');
  assert.ok(view.cellSolid(0, 14) && !view.cellSolid(2, 14), 'car');
  view.syncStructures?.([]);
  view.structures.b1 = Object.assign(new THREE.Group(), { userData: { type: 'bed', id: 'b1' } }); view.structures.b1.position.set(0, y, 0);
  view.structureData.b1 = { id: 'b1', type: 'bed', x: 0, z: 0, rot: 0 };
  assert.ok(view.cellSolid(0, 0.8) && !view.cellSolid(0.8, 0), 'bed');
  assert.ok(view.bedFree(2, 0, 0) && !view.bedFree(1.25, 0, Math.PI / 2), 'another bed reaching into it');
  assert.ok(!view.bedFree(-5.25, -2.75, 0), 'a bed with its head in the fridge');
  view.solids.add(storyBox({ id: 'desk', look: 'desk', x: 3, y, z: 0 }, true));
  assert.ok(view.cellSolid(3.7, 0) && !view.cellSolid(3, 0.8), 'desk');
});
test('bodies fall onto crates, cars and beds', () => {
  const { view, y } = furnished(), at = (x, z) => view.obstacles(x, z).boxes;
  const fridge = at(-5, -4).find((q) => q.rot === 0.5);
  assert.deepEqual([fridge.hw * 2, fridge.hd * 2, +(fridge.y1 - fridge.y0).toFixed(3)], SIZES.fridge);
  assert.equal(at(0, 14).filter((q) => q.rot === 0.4).length, 2, 'bonnet and cabin');
  assert.equal(at(-5, 40).length, 0);
});
