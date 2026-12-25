// A rig that climbs onto something (#47): no model ships a clip for it, so it is bent in code over whatever clip
// runs. The server moves the body (server/mantle.js), up beside the edge until UP of the way and then over it;
// here the hands stay on the edge, the legs hang, a knee comes up and one stands. A clip (#35) would take the
// place of `_pose`.

import * as THREE from 'three';
import { RestPose, clamp } from './sit.js';
import { MANTLE } from '@shared/constants.js';

const EASE = 0.12;  // s into the pose and out of it
const APART = 0.2;  // m from the middle of the edge to each hand
const NEAR = 0.3;   // m the hips keep from the edge, so that the arms reach it
const LEG = ['thigh', 'shin', 'foot'];
const smooth = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
const mix = (a, b, t) => a + (b - a) * t;

export class ClimbPose extends RestPose {
  constructor(bones, group) {
    super(bones, group);
    this.ease = EASE;
    this.stand = group.worldToLocal(bones.hips.getWorldPosition(new THREE.Vector3())).y;
    this.edge = new THREE.Vector3(); this.way = 0; this.floor = 0;
  }

  // `climb`: { edge (in the world), k: how far along, floor: the height the feet were at, high: 0, look }
  apply(dt, climb) {
    if (climb) {
      this.floor = climb.floor;
      this.edge.copy(climb.edge); this.way = climb.k;
    }
    super.apply(dt, climb);
  }

  _pose() {
    const { group } = this, e = group.worldToLocal(this.edge.clone()), over = (this.way - MANTLE.UP) / (1 - MANTLE.UP), f = smooth(over);
    const ground = this.floor - group.position.y;
    // the hips: a little over the edge while one hangs on it, then up until one stands
    const hang = Math.min(this.stand - 0.03, e.y + 0.12), hips = mix(hang, this.stand - 0.02, smooth((over - 0.1) / 0.85));
    this.lean = mix(clamp(0.25 + Math.max(0, this.stand + 0.2 - e.y) * 0.45, 0.75), 0, smooth((over - 0.35) / 0.65)); // rad
    this._back(this._dir(new THREE.Vector3(), 0, Math.cos(this.lean), Math.sin(this.lean)));
    this._put(0, hips, mix(Math.max(0, e.z - NEAR), 0, f));

    for (const [s, side] of [['Left', 1], ['Right', -1]]) {
      const foot = this.feet[s], on = foot.high, hip = group.worldToLocal(this._at(`thigh${s}`, new THREE.Vector3()));
      // hanging down beside the thing, or on the floor as long as that is near; then the right one first onto it
      const late = side > 0 ? 0.35 : 0, down = Math.max(ground + on, hip.y - 0.78);
      const goal = new THREE.Vector3(side * 0.1, mix(down, on, smooth((over - late) / 0.4)), mix(Math.min(hip.z - 0.05, e.z - 0.2), side > 0 ? -0.02 : 0.08 * (1 - f), smooth((over - late - 0.12) / 0.45)));
      this._reach(s, group.localToWorld(goal.clone()), this._dir(new THREE.Vector3(), side * 0.25, 0.1, 1), LEG);
      this._foot(s);

      // the hands on the edge, elbows out; when the body has passed it they let go
      const hand = new THREE.Vector3(side * APART, e.y + 0.05, e.z - 0.03), gone = smooth((over - 0.45) / 0.4);
      hand.lerp(new THREE.Vector3(side * 0.3, hips - 0.1, 0.12), gone);
      this._reach(s, group.localToWorld(hand), this._dir(new THREE.Vector3(), side, -0.2, -0.6));
      if (gone < 0.5) this._palm(s);
    }
  }

  // The hand flat on the edge, the fingers ahead (they run along +Y of its bone, the back of the hand is +Z).
  _palm(s) {
    const bone = this.bones[`hand${s}`], ahead = this._dir(new THREE.Vector3(), 0, -0.15, 1), up = this._dir(new THREE.Vector3(), 0, 1, 0.15);
    const to = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(ahead, up), ahead, up));
    this._turn(bone, to.multiply(bone.getWorldQuaternion(new THREE.Quaternion()).invert()));
  }

  // The eyes stay ahead while the back bends.
  _look() {
    const by = new THREE.Quaternion().setFromAxisAngle(this._dir(new THREE.Vector3(), 1, 0, 0), -this.lean * 0.35);
    for (const name of ['neck', 'head']) this._turn(this.bones[name], by.clone());
  }
}
