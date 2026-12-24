import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { Ragdoll } from '../client/render/ragdoll.js';
import { LOOKS } from '../shared/looks.js';

// The real skeleton out of a GLB, scaled to 1.8 m, without its mesh.
function rig(name) {
  const b = fs.readFileSync(new URL(`../client/public/models/${name}.glb`, import.meta.url));
  const n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(28 + n);
  const skin = j.skins[0], joints = new Set(skin.joints);
  const nodes = j.nodes.map((d, i) => {
    const o = joints.has(i) ? new THREE.Bone() : new THREE.Object3D();
    o.name = THREE.PropertyBinding.sanitizeNodeName(d.name || '');
    if (d.matrix) new THREE.Matrix4().fromArray(d.matrix).decompose(o.position, o.quaternion, o.scale);
    if (d.translation) o.position.fromArray(d.translation);
    if (d.rotation) o.quaternion.fromArray(d.rotation);
    if (d.scale) o.scale.fromArray(d.scale);
    return o;
  });
  j.nodes.forEach((d, i) => (d.children || []).forEach((c) => nodes[i].add(nodes[c])));
  const model = new THREE.Group();
  for (const i of j.scenes[j.scene || 0].nodes) model.add(nodes[i]);
  const acc = j.accessors[skin.inverseBindMatrices], view = j.bufferViews[acc.bufferView];
  const off = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const inverses = skin.joints.map((_, k) => new THREE.Matrix4().fromArray(
    Array.from({ length: 16 }, (_, e) => bin.readFloatLE(off + (k * 16 + e) * 4))));
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry());
  mesh.bind(new THREE.Skeleton(skin.joints.map((i) => nodes[i]), inverses), new THREE.Matrix4());
  model.add(mesh);
  const group = new THREE.Group().add(model);
  group.updateMatrixWorld(true);
  const y = (re) => { let v; model.traverse((o) => { if (o.isBone && re.test(o.name)) v = o.getWorldPosition(new THREE.Vector3()).y; }); return v; };
  const s = 1.72 / (y(/HeadTop_End$/) - y(/LeftToe_End$/));
  model.scale.setScalar(s);
  group.updateMatrixWorld(true);
  model.position.y = 0.02 - y(/LeftToe_End$/);
  return { group, model };
}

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

export { rig, drop, seeded };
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
