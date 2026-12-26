// The border of a base in build mode: where it runs, when it is drawn anew, and what it leaves behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { vkey } from '../shared/voxel.js';
import { WATER } from '../shared/constants.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { borderPoints, BaseBorders } = await import('../client/render/baseBorder.js');

test('the border follows the ground round the whole square', () => {
  const base = { x: 10.25, z: -4.75 }, ground = (x, z) => x * 0.3 + 1, pts = borderPoints(base, ground);
  assert.equal(pts.length, 200);
  pts.forEach(([x, y, z], i) => {
    assert.ok(Math.abs(Math.max(Math.abs(x - base.x), Math.abs(z - base.z)) - 12.5) < 1e-9, `${x} ${z}`);
    assert.ok(Math.abs(y - ground(x, z) - 0.06) < 1e-9);
    const [nx, , nz] = pts[(i + 1) % pts.length];
    assert.ok(Math.abs(Math.hypot(nx - x, nz - z) - 0.5) < 1e-9, `after ${i}`);
  });
  assert.equal(new Set(pts.map((p) => `${p[0]},${p[2]}`)).size, 200);
});

const setUp = () => {
  let asked = 0;
  const world = { structureData: { b: { id: 'b', type: 'base', x: 0.25, z: 0.25, name: 'Base 1' }, w: { id: 'w', type: 'wall', x: 3, z: 3 } }, water: new Map(), groundY: () => { asked++; return 1; } };
  const scene = new THREE.Scene(), borders = new BaseBorders(scene, world);
  const rings = () => { const l = []; scene.traverseVisible((o) => { if (o.name === 'ribbon') l.push(o); }); return l; };
  return { world, scene, borders, rings, asked: () => { const n = asked; asked = 0; return n; } };
};
const height = (ring) => { ring.geometry.computeBoundingBox(); return ring.geometry.boundingBox; };

test('only in build mode, one ring a base, and drawn anew only when the bases change', () => {
  const { world, borders, rings, asked } = setUp();
  borders.update(null); assert.equal(rings().length, 0); assert.equal(asked(), 0);
  borders.show(true); borders.update(null);
  assert.equal(rings().length, 1); assert.ok(asked() > 0);
  borders.update(null); world.structureData.b = { ...world.structureData.b, name: 'Mill' }; borders.update(null);
  assert.equal(asked(), 0);
  let freed = 0; rings()[0].geometry.addEventListener('dispose', () => { freed++; });
  world.structureData.c = { id: 'c', type: 'base', x: 40.25, z: 0.25 }; borders.update(null);
  assert.equal(rings().length, 2); assert.equal(freed, 1);
  delete world.structureData.b; borders.update(null); assert.equal(rings().length, 1);
  borders.show(false); assert.equal(rings().length, 0);
  world.groundY = () => 5; borders.show(true); borders.update(null); // somebody dug meanwhile
  assert.ok(height(rings()[0]).min.y > 5);
});

test('the ghost brings its own ring: green, red where it may not stand, gone with it', () => {
  const { borders, rings, asked } = setUp();
  borders.show(true); borders.update({ x: 60.25, z: 0.25, ok: true });
  const ring = rings()[1], color = () => ring.material.color.getHex();
  assert.equal(color(), 0x2ecc71); asked();
  borders.update({ x: 60.25, z: 0.25, ok: false }); assert.equal(color(), 0xe74c3c); assert.equal(asked(), 0);
  let freed = 0; ring.geometry.addEventListener('dispose', () => { freed++; });
  borders.update({ x: 60.75, z: 0.25, ok: true }); assert.ok(asked() > 0); assert.equal(freed, 1);
  borders.update(null); assert.equal(rings().length, 1);
});

test('the camera of build mode looks straight down: there is a band to see from there, through roofs and trees as well', () => {
  const { borders, scene } = setUp(), wide = [];
  borders.show(true); borders.update(null);
  scene.traverseVisible((o) => { if (o.isMesh) wide.push([height(o), o.material.depthTest]); });
  assert.deepEqual(wide.map((w) => w[1]), [true, false]);
  for (const [box] of wide) {
    assert.ok(Math.abs(box.max.x - box.min.x - 25.3) < 1e-5 && Math.abs(box.max.z - box.min.z - 25.3) < 1e-5, 'half of it outside, all of it in the cells of the points');
  }
});

test('over water it lies on the surface', () => {
  const { world, borders, rings } = setUp();
  for (let gx = -40; gx < 40; gx++) for (let gz = -40; gz < 40; gz++) for (const gy of [2, 3]) world.water.set(vkey(gx, gy, gz), WATER.MAX);
  borders.show(true); borders.update(null);
  assert.ok(Math.abs(height(rings()[0]).min.y - 2.06) < 1e-6);
});
