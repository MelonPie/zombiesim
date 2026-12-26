// The ghost of build mode colours itself and nothing else (#57). Models arrive after the ghost
// was made and share their materials with every copy that stands in the world.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);
export const load = async (u, c, next) => { const r = await next(u, c); return u.includes('/client/') ? { ...r, source: 'import.meta.env ??= { BASE_URL: "/" };' + r.source } : r; };`)}`);
globalThis.self ??= globalThis;
globalThis.window ??= { addEventListener() {} };
const px = new Proxy({}, { get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? (a, b, w, h) => ({ data: new Uint8ClampedArray(4 * (w || a) * (h || b)) }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => px, style: {} }), createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }) };

// every model: one mesh with a single material, one with a list of two
const texture = new THREE.Texture();
const std = (emissive) => new THREE.MeshStandardMaterial({ emissive, map: texture });
GLTFLoader.prototype.load = (url, done) => {
  const scene = new THREE.Group(), geo = new THREE.BoxGeometry();
  scene.add(new THREE.Mesh(geo, std(0x000001)), new THREE.Mesh(geo, [std(0x000002), std(0x000003)]));
  done({ scene, animations: [] });
};
const { BuildPlacer } = await import('../client/game/building.js');
const { makeStructure } = await import('../client/render/assets.js');

const GREEN = 0x2ecc71, RED = 0xe74c3c;
const arrived = () => new Promise((r) => setTimeout(r, 5));
const meshes = (o) => { const l = []; o.traverse((m) => { if (m.material) l.push(m); }); return l; };
const mats = (o) => meshes(o).flatMap((m) => m.material);
const looks = (o) => mats(o).map((m) => [m.uuid, m.emissive?.getHex(), m.opacity, m.transparent]);
const placer = (selected) => {
  const world = { solid: false, structureData: {}, cellSolid() { return this.solid; }, groundY: () => 0, baseOf: () => 0, baseOf: () => 0, ceilingY: () => 3 };
  const p = new BuildPlacer(new THREE.Scene(), { groundPoint: () => p.at }, world, { selected, open: true }, {}, {});
  return Object.assign(p, { world, at: { x: 1, z: 1 } });
};
const tinted = (ghost, color) => {
  for (const m of mats(ghost)) {
    if (!m.emissive) continue; // a flame
    assert.equal(m.emissive.getHex(), color); assert.equal(m.opacity, 0.6); assert.equal(m.transparent, true);
  }
};

for (const type of ['bench', 'generator', 'tower', 'garden', 'lamp', 'floodlight']) {
  test(`${type}: the ghost is green, red and see-through, the one that stands there keeps its look`, async () => {
    const standing = makeStructure(type);
    await arrived();
    const before = looks(standing), p = placer(type);
    assert.ok(meshes(standing).some((m) => Array.isArray(m.material)), 'the model is there');
    p.update(); tinted(p.ghost, GREEN); // the stand-in
    await arrived();
    p.update();
    assert.ok(meshes(p.ghost).some((m) => Array.isArray(m.material)), 'the model is there');
    tinted(p.ghost, GREEN); assert.deepEqual(looks(standing), before);
    p.world.solid = true; p.update();
    tinted(p.ghost, RED); assert.deepEqual(looks(standing), before);
    p.clear();
    assert.deepEqual(looks(standing), before);
    const later = makeStructure(type); await arrived();
    assert.deepEqual(mats(later).map((m) => m.emissive?.getHex()), mats(standing).map((m) => m.emissive?.getHex()));
  });
}

test('the ghost copies its materials once, and frees the copies but nothing that is shared', async () => {
  const standing = makeStructure('bench'); await arrived();
  const p = placer('bench'), freed = new Set();
  p.update(); const standIn = mats(p.ghost);
  await arrived(); p.update();
  const own = mats(p.ghost);
  p.update(); p.update();
  assert.deepEqual(mats(p.ghost).map((m) => m.uuid), own.map((m) => m.uuid));
  const watch = (o) => o.addEventListener('dispose', () => freed.add(o));
  [...standIn, ...own, ...mats(standing), texture, ...meshes(standing).map((m) => m.geometry)].forEach(watch);
  p.clear();
  assert.deepEqual(freed, new Set([...standIn, ...own]));
});

test('the flame of the ghost of a campfire burns on: its material is never copied', () => {
  const p = placer('campfire'), flame = (o) => o.getObjectByName('flame').material;
  p.update();
  assert.equal(flame(p.ghost), flame(makeStructure('campfire')));
  let freed = false; flame(p.ghost).addEventListener('dispose', () => { freed = true; });
  p.clear(); assert.equal(freed, false);
});

test('a base: red where the area meets another one and a click says why, one marker a click', () => {
  const placed = [], told = [], p = placer('base');
  Object.assign(p, { net: { place: (id, x) => placed.push([id, x]) }, sfx: { place() {} }, onRefused: (why) => told.push(why) });
  p.world.structureData = { b: { id: 'b', type: 'base', x: 1.25, z: 24.75 } };
  p.update(); assert.equal(p.valid, false); tinted(p.ghost, RED);
  assert.deepEqual(p.base, { x: 1.25, z: 1.25, ok: false });
  p.beginDrag(); p.endDrag();
  assert.deepEqual([placed, told], [[], ['Too close to another base']]);
  p.at = { x: 1, z: -0.5 }; p.update(); assert.equal(p.valid, true); tinted(p.ghost, GREEN);
  p.beginDrag(); p.at = { x: 60, z: 0 }; p.update(); p.endDrag();
  assert.equal(placed.length, 1, 'no line of them');
  p.world.solid = true; p.beginDrag(); p.update(); p.tryPlace();
  assert.equal(told.length, 1, 'what everybody sees needs no words');
  p.clear(); assert.equal(p.base, null);
  assert.equal(placer('bench').base, null);
});

test('the marker burns and stays within its square', () => {
  const g = makeStructure('base'), box = new THREE.Box3();
  assert.ok(g.userData.glows && g.userData.flameAt.y > 1 && g.getObjectByName('flame'));
  g.updateMatrixWorld(true);
  for (const m of meshes(g)) if (m.name !== 'flame') box.expandByObject(m);
  for (const v of [-box.min.x, box.max.x, -box.min.z, box.max.z]) assert.ok(v <= 0.52, `${v}`);
  const other = makeStructure('base'), own = (o) => mats(o).map((m) => m.uuid);
  assert.deepEqual(own(other), own(g), 'copies share their materials');
});
