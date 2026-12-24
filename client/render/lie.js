// A rig that lies in bed (#27): flat on the back over the idle clip, the head at the headboard (-z of the
// bed), the face up. Like sitting it is bent in code; a clip (#35) would take the place of `_pose`.

import * as THREE from 'three';
import { RestPose } from './sit.js';

const EASE = 0.7; // s to lie down and to get up
const BACK = 0.12; // m from the mattress up to the hip joints
const HEAD = -0.64; // where along the bed the head joint lies: on the pillow
const TURN = 0.55, SHARE = 0.45; // rad the head turns at most, and how much of the way it follows the eyes
const FACE = new THREE.Vector3(0, 1, 0);
const LAID = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2 + 0.35); // the feet, toes a little down

export class LiePose extends RestPose {
  constructor(bones, group) { super(bones, group); this.ease = EASE; }

  _pose() {
    const { group } = this, high = this.high + BACK;
    this._back(this._dir(new THREE.Vector3(), 0, 0, -1));
    this._put(0, high, HEAD + this._at('hips', new THREE.Vector3()).distanceTo(this._at('head', new THREE.Vector3())));
    this._breathe(0.01);
    for (const [s, side] of [['Left', 1], ['Right', -1]]) {
      const flat = (z) => this._dir(new THREE.Vector3(), side * 0.05, z, 1);
      this._swing(`thigh${s}`, `shin${s}`, flat(-0.03));
      this._swing(`shin${s}`, `foot${s}`, flat(-0.03));
      this._foot(s, LAID);
      const hip = group.worldToLocal(this._at(`thigh${s}`, new THREE.Vector3()));
      this._reach(s, group.localToWorld(new THREE.Vector3(side * 0.3, this.high + 0.1, hip.z + 0.05)), this._dir(new THREE.Vector3(), side, 0, 0));
    }
  }

  // A part of the way from straight up to where the eyes go, never back through the pillow.
  _look() {
    const p = Math.cos(this.pitch), to = new THREE.Vector3(Math.sin(this.yaw) * p, Math.max(0.05, Math.sin(this.pitch)), Math.max(0, Math.cos(this.yaw) * p)).normalize();
    const by = new THREE.Quaternion().setFromUnitVectors(FACE, to), all = 2 * Math.acos(Math.min(1, by.w));
    if (all < 1e-3) return;
    const part = new THREE.Quaternion().slerp(by, (Math.min(TURN, all * SHARE) / all) / 2); // half in the neck, half in the head
    for (const name of ['neck', 'head']) this._turn(this.bones[name], this.q.clone().multiply(part).multiply(this.q.clone().invert()));
  }
}
