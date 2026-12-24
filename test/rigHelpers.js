import fs from 'node:fs';
import * as THREE from 'three';

// The real skeleton out of a GLB, scaled to 1.8 m, without its mesh.
export function rig(name) {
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
