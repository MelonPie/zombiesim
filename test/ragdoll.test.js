import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ragdoll } from '../client/render/ragdoll.js';
import { LOOKS } from '../shared/looks.js';
import { rig } from './rigHelpers.js';
import { V, groundValue, solidVoxel, columnInfo, isGround, groundSupportY } from '../shared/voxel.js';
import { fieldAt } from '../shared/smooth.js';
import { bareWorld, slope, FLAT } from './smoothHelpers.js';

const seeded = (n) => () => { n = (n * 1664525 + 1013904223) >>> 0; return n / 2 ** 32; };
const flat = (gx, gy) => gy < 0;

function drop(name, seed, opts = {}) {
  const { group, model } = rig(name);
  group.position.set(0.1, opts.y || 0, 0.1);
  group.rotation.y = opts.yaw ?? seed;
  group.updateMatrixWorld(true);
  const r = Ragdoll.create(model, { solid: flat, random: seeded(seed), ...opts });
  assert.ok(r, `${name} can ragdoll`);
  let t = 0;
  while (!r.asleep && t < 10) { r.update(1 / 60); t += 1 / 60; }
  group.updateMatrixWorld(true);
  return { r, group, t };
}

const ALL = [...new Set([...LOOKS.zombie, ...LOOKS.survivor])];

test('taking over a pose does not move the body', () => {
  for (const name of ALL) {
    const { group, model } = rig(name);
    group.rotation.y = 1; group.updateMatrixWorld(true);
    const before = []; model.traverse((o) => { if (o.isBone) before.push([o, o.getWorldPosition(new THREE.Vector3())]); });
    Ragdoll.create(model, { solid: flat })._pose();
    group.updateMatrixWorld(true);
    for (const [o, at] of before) assert.ok(o.getWorldPosition(new THREE.Vector3()).distanceTo(at) < 0.005, `${name} ${o.name}`);
  }
});

test('every body ends up lying on the ground, whole, and comes to rest', () => {
  for (const name of ALL) for (let seed = 1; seed <= 8; seed++) {
    const a = seed * 0.9;
    const { r } = drop(name, seed, { push: { x: Math.sin(a) * 3, y: 0.4, z: Math.cos(a) * 3, h: seed % 2 ? 1.2 : 1.65 } });
    const id = `${name} #${seed}`;
    assert.ok(r.asleep, id);
    for (const [n, q] of Object.entries(r.p)) {
      assert.ok(q.pos.y > 0.01 && Number.isFinite(q.pos.x), `${id}: ${n} above the ground (${q.pos.y})`);
    }
    assert.ok(r.p.head.pos.y < 0.5, `${id}: head down (${r.p.head.pos.y.toFixed(2)})`);
    assert.ok(r.p.chest.pos.y < 0.45, `${id}: chest down (${r.p.chest.pos.y.toFixed(2)})`);
    for (const [p, q, len, max] of r.links.slice(0, 21)) {
      assert.equal(len, max);
      assert.ok(Math.abs(p.pos.distanceTo(q.pos) - len) < 0.04, `${id}: a bone stretched by ${(p.pos.distanceTo(q.pos) - len).toFixed(3)}`);
    }
    // the skeleton is where the points are
    for (const [bone, n] of [['LeftHand', 'handL'], ['RightFoot', 'footR'], ['HeadTop_End', 'head']]) {
      const d = r.bones[bone].getWorldPosition(new THREE.Vector3()).distanceTo(r.p[n].pos);
      assert.ok(d < 0.12, `${id}: ${bone} is ${d.toFixed(2)} off`);
    }
  }
});

test('bodies lie differently and fall away from the blow', () => {
  const shape = (r) => Object.values(r.p).flatMap((q) => _rel(q, r));
  const _rel = (q, r) => { const d = q.pos.clone().sub(r.p.pelvis.pos); return [d.x, d.y, d.z]; };
  const poses = [];
  for (let seed = 1; seed <= 6; seed++) poses.push(shape(drop('zombie_worker', seed, { yaw: 0, push: { x: 0, y: 0.3, z: 3, h: 1.2 } }).r));
  for (let i = 0; i < poses.length; i++) for (let j = 0; j < i; j++) {
    const far = Math.max(...poses[i].map((v, k) => Math.abs(v - poses[j][k])));
    assert.ok(far > 0.1, `bodies ${i} and ${j} lie alike (${far.toFixed(2)})`);
  }
  for (const [x, z] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
    const { r } = drop('zombie_nurse', 3, { yaw: 0, push: { x, y: 0.5, z, h: 1.4 } });
    const c = r.p.chest.pos;
    assert.ok((c.x - 0.1) * x + (c.z - 0.1) * z > 0.8, `pushed to ${x},${z}, lies at ${c.x.toFixed(2)},${c.z.toFixed(2)}`);
  }
});

test('a wall stops a body, a blast throws it, and it falls when the ground goes', () => {
  const wall = (gx, gy) => gy < 0 || (gx === 1 && gy < 5);
  for (let seed = 1; seed <= 6; seed++) {
    const { r } = drop('zombie_military', seed, { solid: wall, push: { x: 6, y: 0, z: 0, h: 1.2 } });
    for (const [n, q] of Object.entries(r.p)) assert.ok(q.pos.x < 0.5, `#${seed}: ${n} went into the wall (${q.pos.x.toFixed(2)})`);
  }
  const { r: far } = drop('zombie_office_m', 2, { push: { x: 6, y: 5, z: 0 } });
  assert.ok(far.p.pelvis.pos.x > 1.5, `thrown ${far.p.pelvis.pos.x.toFixed(1)} m`);

  let floor = 0;
  const { r } = drop('zombie_worker', 5, { solid: (gx, gy) => gy < floor });
  floor = -4;
  for (let i = 0; i < 400; i++) r.update(1 / 60);
  assert.ok(r.p.pelvis.pos.y < -1.6, `still hanging at ${r.p.pelvis.pos.y.toFixed(2)}`);
});

test('a rig with other bones is left to its death clip', () => {
  const g = new THREE.Group(); g.add(new THREE.Bone());
  assert.equal(Ragdoll.create(g, { solid: flat }), null);
});

test('a body dropped over a crate askew comes to rest on it or beside it', () => {
  const rot = Math.PI / 6, box = { x: 0.1, z: 0.6, hw: 0.5, hd: 0.3, rot, y0: 0, y1: 0.5 };
  let on = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const { r } = drop('zombie_worker', seed, { boxes: [box], yaw: 0, push: { x: 0, y: 0.3, z: 3, h: 1.2 } });
    for (const [n, q] of Object.entries(r.p)) {
      const dx = q.pos.x - box.x, dz = q.pos.z - box.z, along = Math.abs(dx * Math.sin(rot) + dz * Math.cos(rot)), across = Math.abs(dx * Math.cos(rot) - dz * Math.sin(rot));
      const deep = Math.min(box.hd - along, box.hw - across, box.y1 - q.pos.y);
      assert.ok(deep < 0.05, `#${seed}: ${n} is ${deep.toFixed(2)} m inside the crate`);
      if (deep > -0.25 && q.pos.y > 0.4) on++;
    }
  }
  assert.ok(on > 0, 'nobody ever lay on it');
});

test('the dead lie on a pavement, not in it, and half on a kerb is no hole', () => {
  const low = (r) => Math.min(...Object.values(r.p).map((q) => q.pos.y)), higher = [];
  for (let seed = 1; seed <= 6; seed++) {
    const push = { x: 0, y: 0.4, z: 2, h: 1.2 }, none = () => false, ground = (x, y) => 0.1 - y;
    const on = drop('zombie_worker', seed, { push, solid: none, ground, y: 0.1 }).r, off = drop('zombie_worker', seed, { push }).r;
    assert.ok(on.asleep);
    higher.push(on.p.pelvis.pos.y - off.p.pelvis.pos.y);
    assert.ok(low(on) > 0.1 && low(on) < 0.17, `#${seed}: ${low(on)}`);
    const { r } = drop('zombie_worker', seed, { push, solid: none, ground: (x, y) => (x > 0.1 ? 0.1 : 0) - y });
    assert.ok(r.asleep, `#${seed} on the kerb`);
    for (const [n, q] of Object.entries(r.p)) assert.ok(q.pos.y > (q.pos.x > 0.15 ? 0.1 : 0), `#${seed}: ${n} in the ground at ${q.pos.x.toFixed(2)},${q.pos.y.toFixed(2)}`);
  }
  // a hair's breadth makes a body fall into another pose now and then, so not each by itself
  higher.sort((a, b) => a - b);
  assert.ok(Math.abs(higher[3] - 0.1) < 0.03, `${higher}`);
});

test('on the smooth ground: a slope, a crater, the rim of a hole, half on a slab', () => {
  const road = { lanes: [{ kind: 'asphalt', w: 6, walk: 2, p: [[-20, -2.9], [20, -2.9]] }] }; // the slab begins at z 0.1
  const places = {
    slope: () => bareWorld(slope(0.4)), crater: () => { const w = bareWorld(); w.explode(0.3, 3.5, 0.3); return w; },
    rim: () => { const w = bareWorld(); for (let gx = 0; gx < 3; gx++) for (let gz = 0; gz < 3; gz++) for (const k of [6, 5]) w.destroyed.add(`${gx},${k},${gz}`); return w; }, kerb: () => bareWorld(FLAT, road),
  };
  for (const [what, make] of Object.entries(places)) for (let seed = 1; seed <= 5; seed++) {
    const w = make(), v = w.vctx, y = groundSupportY(v, 0.1, 0.1), a = seed * 1.3;
    const solid = (gx, gy, gz) => !isGround(columnInfo(v, gx, gz), gx, gy, gz) && solidVoxel(v, gx, gy, gz);
    const { r, t } = drop('zombie_worker', seed, { solid, ground: (px, py, pz) => groundValue(v, px, py, pz), y, push: { x: Math.sin(a) * 2, y: 0.4, z: Math.cos(a) * 2, h: 1.2 } });
    assert.ok(r.asleep && t < 8, `${what} #${seed}: ${t} s`);
    for (const [n, q] of Object.entries(r.p)) assert.ok(fieldAt(v, q.pos.x, q.pos.y, q.pos.z) < 0.03, `${what} #${seed}: ${n} ${fieldAt(v, q.pos.x, q.pos.y, q.pos.z)} deep`);
    const c = r.p.pelvis.pos; let under = 0; while (under < 2 && groundValue(v, c.x, c.y - under, c.z) <= 0) under += 0.01;
    assert.ok(under < 0.35, `${what} #${seed}: ${under} over the ground`);
    assert.ok(V);
  }
});
