// How a rig lies in bed (client/render/lie.js), on the real skeletons of both player models (#27).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { rig } from './rigHelpers.js';
import { LiePose } from '../client/render/lie.js';
import { LOOKS } from '../shared/looks.js';
import { BED } from '../shared/seats.js';
import { BED_SIZE } from '../shared/solids.js';
import { PLAYER } from '../shared/constants.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { FpsControls } = await import('../client/controls/fpsControls.js');

const bone = (model, re) => { let b = null; model.traverse((o) => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b; };
function lying(name, look = [0, 1.4], yaw = 0.7) {
  const { group, model } = rig(name);
  group.position.set(3, 1, -2); group.rotation.y = yaw; group.updateMatrixWorld(true);
  const pose = LiePose.create(model, group), head = bone(model, /Head$/), was = head.getWorldQuaternion(new THREE.Quaternion()).premultiply(group.quaternion.clone().invert());
  assert.ok(pose, name);
  for (let i = 0; i < 60; i++) { pose.restore(); pose.apply(1 / 30, { high: BED.high, look, lie: true }); }
  group.updateMatrixWorld(true);
  // in the frame of the bed: the headboard at -z
  const p = (re) => group.worldToLocal(bone(model, re).getWorldPosition(new THREE.Vector3()));
  // where the face points, that looked ahead while it stood
  const face = new THREE.Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()).premultiply(group.quaternion.clone().invert()).multiply(was.invert()));
  return { p, face };
}

test('flat on the back on the mattress, head at the headboard, arms at the sides', () => {
  for (const name of LOOKS.player) {
    const { p, face } = lying(name), top = BED.high;
    for (const re of [/Hips$/, /Neck$/, /LeftFoot$/, /RightFoot$/]) { const at = p(re); assert.ok(at.y > top + 0.03 && at.y < top + 0.3, `${name} ${re}: ${at.toArray()}`); }
    const head = p(/Head$/);
    assert.ok(head.z < -0.5 && head.z > -BED_SIZE[1] / 2 + 0.2 && Math.abs(head.x) < 0.1, `${name} head ${head.toArray()}`);
    assert.ok(face.y > 0.8, `${name} face ${face.toArray()}`);
    for (const [side, s] of [['Left', 1], ['Right', -1]]) {
      const foot = p(new RegExp(`${side}Foot$`)), hand = p(new RegExp(`${side}Hand$`));
      assert.ok(foot.z > 0.4 && foot.z < BED_SIZE[1] / 2 - 0.05 && foot.x * s > 0.02, `${name} foot ${foot.toArray()}`);
      assert.ok(hand.y >= top && hand.y < top + 0.25 && hand.x * s > 0.1 && hand.x * s < 0.45, `${name} hand ${hand.toArray()}`);
    }
  }
});
test('the head turns a little to where the player looks', () => {
  for (const name of LOOKS.player) {
    const up = lying(name).face, left = lying(name, [1.5, 0]).face, right = lying(name, [-1.5, 0]).face, feet = lying(name, [0, 0]).face, back = lying(name, [3.1, 0]).face;
    assert.ok(left.x > up.x + 0.25 && right.x < up.x - 0.25, `${left.toArray()} ${right.toArray()}`);
    assert.ok(feet.z > up.z + 0.25);
    assert.ok(back.z > up.z - 0.2, 'not through the pillow');
  }
});
test('up again, every bone is where the animation has it', () => {
  const { group, model } = rig('survivor_male');
  const bones = []; model.traverse((o) => { if (o.isBone) bones.push([o, o.quaternion.clone(), o.position.clone()]); });
  const pose = LiePose.create(model, group);
  for (let i = 0; i < 60; i++) { pose.restore(); pose.apply(1 / 30, { high: 0.42, look: [1, 0], lie: true }); }
  for (let i = 0; i < 60; i++) { pose.restore(); pose.apply(1 / 30, null); }
  assert.equal(pose.active, false);
  for (const [o, q, p] of bones) assert.ok(o.quaternion.angleTo(q) < 1e-3 && o.position.distanceTo(p) < 1e-4, o.name);
});
test('a rig with other bones is left alone', () => {
  assert.equal(LiePose.create(new THREE.Group(), new THREE.Group()), null);
});
test('the eyes of whoever lies are at the pillow, and back over the feet once they are up', () => {
  globalThis.window ??= { addEventListener() {} }; globalThis.document ??= { addEventListener() {} };
  const camera = new THREE.PerspectiveCamera(), fps = new FpsControls({ addEventListener() {} }, camera), body = { x: 5, y: 1, z: 2 };
  const settle = () => { for (let i = 0; i < 80; i++) fps.updateCamera(body); };
  fps.yaw = 2; fps.pitch = -0.9; // looking down at the bed
  fps.sit({ eye: BED.high + PLAYER.LIE_EYE, yaw: Math.PI / 2, back: PLAYER.LIE_BACK });
  settle();
  const c = camera.position;
  assert.ok(Math.abs(c.x - (5 - PLAYER.LIE_BACK)) < 0.01 && Math.abs(c.z - 2) < 0.01 && Math.abs(c.y - 1 - BED.high - PLAYER.LIE_EYE) < 0.01, `${c.toArray()}`);
  assert.ok(Math.abs(fps.yaw - Math.PI / 2) < 0.02, 'looking to the feet');
  assert.ok(Math.abs(fps.pitch - 0.1) < 0.02, `not into the pillow: ${fps.pitch}`);
  fps.pitch = 1; settle();
  assert.equal(fps.pitch, 1, 'and from then on where they like');
  fps.sit(null); settle();
  assert.ok(Math.hypot(c.x - 5, c.z - 2) < 0.01 && Math.abs(c.y - 1 - PLAYER.EYE_HEIGHT) < 0.01);
});
