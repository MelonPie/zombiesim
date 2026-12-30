// The ripples on the water (#86): only light, drawn in the shader by the place in the world (client/render/water.js).
import './viewHelpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { makeVoxContext, vkey } from '../shared/voxel.js';
import { WATER } from '../shared/constants.js';
const { SIZE, drift, livelyIn, rippleTile, shaderOf, tickRipples, waterMaterial } = await import('../client/render/water.js');
const { ChunkedVoxelWorld, materials } = await import('../client/render/voxelworld.js');

test('the tile runs on into itself, leans to no side and uses its range', () => {
  const t = rippleTile(), at = (x, y, c) => t[(((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 4 + c];
  for (const c of [0, 1, 2]) {
    let sum = 0, lo = 255, hi = 0, inside = 0, seam = 0;
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const v = at(x, y, c), d = Math.max(Math.abs(at(x + 1, y, c) - v), Math.abs(at(x, y + 1, c) - v));
      sum += v; lo = Math.min(lo, v); hi = Math.max(hi, v);
      if (x === SIZE - 1 || y === SIZE - 1) seam = Math.max(seam, d); else inside = Math.max(inside, d);
    }
    assert.ok(Math.abs(sum / SIZE ** 2 - 128) < 2, `channel ${c}: ${sum / SIZE ** 2} on average`);
    assert.ok(lo < 45 && hi > 210, `channel ${c}: ${lo} to ${hi}`);
    assert.ok(seam <= inside, `channel ${c}: a step of ${seam} at the edge, ${inside} within`);
  }
});

test('a lake is livelier than a pond, and a pit as calm as a pond', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { terrain: s } = generateWorld(seed), { terrain: v } = generateVillageWorld(seed);
    const live = livelyIn(s), village = livelyIn(v), [pond, lake] = v.basins;
    for (const l of s.land.lakes) assert.ok(live(l.x, l.z) > 0.8, `seed ${seed}, a lake: ${live(l.x, l.z)}`);
    for (const b of s.basins) assert.ok(live(b.x, b.z) < 0.2, `seed ${seed}, the pond: ${live(b.x, b.z)}`);
    assert.ok(village(lake.x, lake.z) > 0.8 && village(pond.x, pond.z) < 0.2, `seed ${seed}, /longsim`);
    assert.equal(live(s.land.lakes[0].x + 120, s.land.lakes[0].z), 0);
  }
  assert.equal(livelyIn(undefined)(3, 4), 0);
});

test('it changes nowhere at once', () => {
  const { terrain } = generateWorld(3), live = livelyIn(terrain), l = terrain.land.lakes[0];
  for (let d = 0; d < 80; d += 0.5) assert.ok(Math.abs(live(l.x + d, l.z + d / 3) - live(l.x + d + 0.5, l.z + d / 3)) < 0.2, `at ${d}`);
});

test('the mesher hands it on, the same on both sides of a border between chunks', () => {
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false, table: false, basins: [{ x: 0, z: 0, rx: 30, rz: 30, top: 6, depth: 2 }] };
  const water = new Map();
  for (let x = -20; x < 20; x++) for (let z = -20; z < 20; z++) water.set(vkey(x, 6, z), WATER.MAX - 2);
  const w = new ChunkedVoxelWorld(new THREE.Scene(), makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain }), water);
  w.setRenderDistanceMeters(16); for (let i = 0; i < 200; i++) w.update({ x: 0, z: 0 }, 50);
  const seen = new Map(), live = livelyIn(terrain); let n = 0, shared = 0;
  for (const [key, ch] of w.chunks) {
    if (!ch.water) continue;
    const p = ch.water.geometry.getAttribute('position'), u = ch.water.geometry.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      const at = `${p.getX(i)},${p.getZ(i)}`, v = u.getX(i), old = seen.get(at);
      assert.ok(Math.abs(v - live(p.getX(i), p.getZ(i))) < 1e-6, at);
      if (old) { assert.equal(v, old[1], at); if (old[0] !== key) shared++; }
      seen.set(at, [key, v]); n++;
    }
  }
  assert.ok(n > 1000 && shared > 20, `${n} corners, ${shared} on a border`);
  assert.ok([...seen.values()].some(([, v]) => v > 0.8));
});

test('everything the shader replaces is still in three, and is replaced', () => {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard, sh = { vertexShader, fragmentShader, uniforms: {} };
  for (const k of ['common', 'normal_fragment_maps', 'fog_fragment']) assert.equal(fragmentShader.split(`#include <${k}>`).length, 2, k);
  for (const k of ['common', 'begin_vertex']) assert.equal(vertexShader.split(`#include <${k}>`).length, 2, k);
  assert.ok(fragmentShader.indexOf('<roughnessmap_fragment>') < fragmentShader.indexOf('<normal_fragment_maps>'));
  assert.ok(fragmentShader.indexOf('<normal_fragment_maps>') < fragmentShader.indexOf('<lights_physical_fragment>'));
  shaderOf(sh);
  assert.match(sh.fragmentShader, /normal = /); assert.match(sh.fragmentShader, /roughnessFactor = /);
  assert.ok(sh.uniforms.ripples.value.isTexture && sh.uniforms.drift.value === drift);
});

test('they wander, and for hours without losing the place', () => {
  const before = drift.map((v) => v.clone());
  tickRipples(1);
  drift.forEach((v, i) => assert.ok(v.distanceTo(before[i]) > 0.001, `layer ${i} stands still`));
  for (let i = 0; i < 5000; i++) tickRipples(7.3);
  for (const v of drift) assert.ok(v.x >= 0 && v.x < 1 && v.y >= 0 && v.y < 1, `${v.x}, ${v.y}`);
});

test('one material for all water, in one pass', () => {
  assert.equal(waterMaterial(), materials().waterMat);
  assert.equal(materials().waterMat.side, THREE.FrontSide); assert.equal(materials().waterMat.depthWrite, false);
});
