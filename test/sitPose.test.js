// How a rig sits (client/render/sit.js), on the real skeletons of both player models (#32).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { rig } from './rigHelpers.js';
import { SitPose } from '../client/render/sit.js';
import { LOOKS } from '../shared/looks.js';
import { SEATS } from '../shared/seats.js';

const at = (model, re) => { let b = null; model.traverse((o) => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b.getWorldPosition(new THREE.Vector3()); };
function seated(name, high, look = [0, 0], yaw = 0.7) {
  const { group, model } = rig(name);
  group.position.set(3, 1, -2); group.rotation.y = yaw; group.updateMatrixWorld(true);
  const pose = SitPose.create(model, group);
  assert.ok(pose, name);
  for (let i = 0; i < 60; i++) { pose.restore(); pose.apply(1 / 30, { high, look }); }
  group.updateMatrixWorld(true);
  // in the frame of the body: x to its left, z ahead
  const p = (re) => group.worldToLocal(at(model, re));
  return { group, model, pose, p };
}

test('hips on the seat, knees bent ahead, feet on the floor, hands on the thighs', () => {
  for (const name of LOOKS.player) for (const [look, { high }] of Object.entries(SEATS)) {
    const { p } = seated(name, high), tag = `${name} ${look}`;
    const hips = p(/Hips$/), head = p(/Head$/);
    assert.ok(hips.y > high + 0.04 && hips.y < high + 0.2 && Math.hypot(hips.x, hips.z) < 0.05, `${tag}: hips ${hips.toArray()}`);
    assert.ok(head.y - hips.y > 0.45 && Math.abs(head.z - hips.z) < 0.15, `${tag}: upright`);
    for (const side of ['Left', 'Right']) {
      const s = side === 'Left' ? 1 : -1, hip = p(new RegExp(`${side}UpLeg$`)), knee = p(new RegExp(`${side}Leg$`)), foot = p(new RegExp(`${side}Foot$`)), hand = p(new RegExp(`${side}Hand$`));
      assert.ok(knee.z > hip.z + 0.25 && Math.abs(knee.y - hip.y) < 0.2, `${tag}: thigh ${hip.toArray()} ${knee.toArray()}`);
      assert.ok(foot.y > 0.02 && foot.y < 0.16 && Math.abs(foot.z - knee.z) < 0.2, `${tag}: foot ${foot.toArray()}`);
      assert.ok(foot.x * s > 0.03 && knee.x * s > 0.03, `${tag}: legs crossed`);
      const thigh = new THREE.Line3(hip, knee).closestPointToPoint(hand, true, new THREE.Vector3());
      assert.ok(hand.distanceTo(thigh) < 0.2 && hand.y > thigh.y, `${tag}: hand ${hand.distanceTo(thigh)}`);
    }
  }
});
test('the head turns to where the player looks, as far as a neck goes', () => {
  for (const name of LOOKS.player) {
    const nose = (look) => { const { model, group } = seated(name, 0.5, look, 0); let b; model.traverse((o) => { if (/Head$/.test(o.name)) b = o; }); return b.getWorldQuaternion(new THREE.Quaternion()).premultiply(group.quaternion.clone().invert()); };
    const ahead = nose([0, 0]).invert(), turn = (look) => new THREE.Vector3(0, 0, 1).applyQuaternion(nose(look).multiply(ahead));
    const left = turn([0.8, 0]), up = turn([0, 0.4]), behind = turn([3, 0]);
    assert.ok(Math.abs(Math.atan2(left.x, left.z) - 0.8) < 0.05, `${left.toArray()}`);
    assert.ok(Math.abs(Math.asin(up.y) - 0.4) < 0.05, `${up.toArray()}`);
    assert.ok(Math.atan2(behind.x, behind.z) < 1.4);
  }
});
test('up again, every bone is where the animation has it', () => {
  const { group, model } = rig('survivor_male');
  const bones = []; model.traverse((o) => { if (o.isBone) bones.push([o, o.quaternion.clone(), o.position.clone()]); });
  const pose = SitPose.create(model, group);
  for (let i = 0; i < 30; i++) { pose.restore(); pose.apply(1 / 30, { high: 0.5, look: [1, 0] }); }
  for (let i = 0; i < 30; i++) { pose.restore(); pose.apply(1 / 30, null); }
  assert.equal(pose.active, false);
  for (const [o, q, p] of bones) assert.ok(o.quaternion.angleTo(q) < 1e-3 && o.position.distanceTo(p) < 1e-4, o.name);
});
test('a rig with other bones is left alone', () => {
  assert.equal(SitPose.create(new THREE.Group(), new THREE.Group()), null);
});
