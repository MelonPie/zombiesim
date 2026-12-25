// How a rig climbs (client/render/climb.js), on the real skeletons of both player models (#47): the body goes
// where the server has it, the hands stay on the edge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { rig } from './rigHelpers.js';
import { LOOKS } from '../shared/looks.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { ClimbPose } = await import('../client/render/climb.js');

const bone = (model, re) => { let b = null; model.traverse((o) => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b; };
const at = (model, re) => bone(model, re).getWorldPosition(new THREE.Vector3());
const UP = 0.6, YAW = 0.7, AHEAD = 0.45, IN = 0.35; // as in server/mantle.js

// Climbs an edge `rise` above the feet; each(k, tools) at every step.
function climbs(name, rise, each) {
  const { group, model } = rig(name), from = new THREE.Vector3(3, 1, -2), on = new THREE.Vector3(Math.sin(YAW), 0, Math.cos(YAW)), side = new THREE.Vector3(Math.cos(YAW), 0, -Math.sin(YAW));
  const edge = from.clone().addScaledVector(on, AHEAD); edge.y += rise;
  group.position.copy(from); group.rotation.y = YAW; group.updateMatrixWorld(true);
  const pose = ClimbPose.create(model, group), time = 0.4 + (0.5 * Math.max(0, rise - 0.6)) / 1.1;
  for (let t = 0; t <= time; t += 1 / 60) {
    const k = t / time;
    group.position.copy(from); group.position.y += rise * Math.min(1, k / UP);
    if (k > UP) group.position.addScaledVector(on, ((AHEAD + IN) * (k - UP)) / (1 - UP));
    pose.restore(); pose.apply(1 / 60, { edge, k, floor: from.y, high: 0, look: [0, 0] });
    group.updateMatrixWorld(true);
    each?.(k, { model, group, edge, on, side });
  }
  return { pose, group, model };
}

for (const name of LOOKS.player) for (const rise of [0.5, 1, 1.7]) {
  test(`the hands are at the edge while one pulls up (${name}, ${rise} m)`, () => {
    let n = 0;
    climbs(name, rise, (k, { model, edge, on, side }) => {
      if (k < 0.32 || k > 0.6) return; // (it eases in over 0.12 s)
      for (const [s, sign] of [['Left', 1], ['Right', -1]]) {
        const hand = at(model, new RegExp(`${s}Hand$`)).sub(edge), shoulder = at(model, new RegExp(`${s}Arm$`)), elbow = at(model, new RegExp(`${s}ForeArm$`));
        const arm = shoulder.distanceTo(elbow) + elbow.distanceTo(hand.clone().add(edge));
        const off = Math.hypot(hand.dot(on), hand.y), far = shoulder.distanceTo(edge.clone().addScaledVector(side, sign * 0.2));
        n++;
        assert.ok(off < 0.12 || far > arm, `${s} at ${k.toFixed(2)}: ${off.toFixed(2)} m off the edge, which is ${far.toFixed(2)} away, the arm ${arm.toFixed(2)}`);
        assert.ok(off < 0.3, `${s} at ${k.toFixed(2)}: ${off.toFixed(2)} m off`);
        assert.ok(hand.dot(side) * sign > 0.08 && hand.dot(side) * sign < 0.35, `${s}: ${hand.dot(side)}`);
      }
    });
    assert.ok(n > 6);
  });
  test(`nothing of it goes into the ground, and at the end one stands on top (${name}, ${rise} m)`, () => {
    climbs(name, rise, (k, { model, edge }) => {
      for (const re of [/LeftFoot$/, /RightFoot$/, /Head$/]) assert.ok(at(model, re).y > edge.y - rise - 0.02, `${re} at ${k}`);
      if (k > 0.98) {
        for (const re of [/LeftFoot$/, /RightFoot$/]) { const y = at(model, re).y - edge.y; assert.ok(y > 0 && y < 0.25, `${re} ${y}`); }
        assert.ok(at(model, /Head$/).y - edge.y > 1.25, 'nearly upright');
      }
    });
  });
}

test('afterwards the rig is as it was', () => {
  for (const name of LOOKS.player) {
    const was = []; const { model: fresh } = rig(name);
    fresh.traverse((o) => { if (o.isBone) was.push([o.name, o.quaternion.clone(), o.position.clone()]); });
    const { pose, model } = climbs(name, 1);
    for (let i = 0; i < 30; i++) { pose.restore(); pose.apply(1 / 60, null); }
    assert.equal(pose.active, false);
    const now = []; model.traverse((o) => { if (o.isBone) now.push(o); });
    now.forEach((o, i) => assert.ok(o.quaternion.angleTo(was[i][1]) < 1e-3 && o.position.distanceTo(was[i][2]) < 1e-4, o.name));
  }
});

test('a rig without the bones does not throw', () => {
  const pose = ClimbPose.create(new THREE.Group(), new THREE.Group());
  assert.equal(pose, null);
});
