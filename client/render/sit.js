// A rig that sits (#32): no model ships a clip for it, so hips, legs, arms and head are bent in code, over
// the idle clip, which keeps the body moving a little. Everything about the pose is in here: a clip (#35)
// would take the place of `_pose`, the head stays as it is. Only Mixamo-named rigs, others just stand.
// `RestPose` is what sitting and lying in bed (lie.js) share.

import * as THREE from 'three';

const EASE = 0.4; // s to sit down and to get up
const BUTT = 0.1; // m from what one sits on up to the hip joints
const LEAN = 0.06; // rad the back leans back
const NECK = 1.25, NOD = 0.6; // rad a head turns and nods at most, sitting
const PARTS = {
  hips: /Hips$/, spine: /Spine$/, neck: /Neck$/, head: /Head$/,
  ...Object.fromEntries(['Left', 'Right'].flatMap((s) => [['thigh', 'UpLeg'], ['shin', 'Leg'], ['foot', 'Foot'], ['upper', 'Arm'], ['fore', 'ForeArm'], ['hand', 'Hand']].map(([k, b]) => [k + s, new RegExp(`${s}${b}$`)]))),
};
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _r = new THREE.Quaternion(), _m = new THREE.Matrix4(), _e = new THREE.Euler();
export const clamp = (v, m) => Math.max(-m, Math.min(m, v));

export class RestPose {
  // null when the rig has not got the bones for it.
  static create(model, group) {
    const bones = {};
    model.traverse((o) => { if (o.isBone) for (const k in PARTS) if (!bones[k] && PARTS[k].test(o.name)) bones[k] = o; });
    return Object.keys(PARTS).every((k) => bones[k]) ? new this(bones, group) : null;
  }

  // Make it while the rig stands on its feet: how the feet are then is how they are put on the floor.
  constructor(bones, group) {
    this.bones = bones;
    this.group = group;
    this.ease = EASE; this.most = [Infinity, Infinity]; // how far the look counts: [yaw, pitch]
    this.k = 0; this.t = 0; this.yaw = 0; this.pitch = 0; this.high = 0.5;
    this.own = null; // what the animation had, while the pose is on top of it
    group.updateWorldMatrix(true, true);
    group.getWorldQuaternion(_q).invert();
    this.feet = {};
    for (const s of ['Left', 'Right']) {
      const foot = bones[`foot${s}`];
      this.feet[s] = { turned: foot.getWorldQuaternion(new THREE.Quaternion()).premultiply(_q), high: group.worldToLocal(foot.getWorldPosition(_a)).y };
    }
  }

  get active() { return this.k > 0; }

  // Before the mixer runs: it only writes what changed, so it gets its own values back.
  restore() {
    if (!this.own) return;
    for (const [b, q] of this.own.turned) b.quaternion.copy(q);
    this.bones.hips.position.copy(this.own.hips);
    this.own = null;
  }

  // After it: `seat` is { high, look: [yaw, pitch] }, or null to get up.
  apply(dt, seat) {
    this.k = Math.max(0, Math.min(1, this.k + (seat ? dt : -dt) / this.ease));
    if (!this.k) { this.yaw = this.pitch = 0; return; }
    if (seat) this.high = seat.high;
    this.t += dt;
    const near = Math.min(1, dt * 8);
    this.yaw += (clamp(seat?.look[0] || 0, this.most[0]) - this.yaw) * near;
    this.pitch += (clamp(seat?.look[1] || 0, this.most[1]) - this.pitch) * near;
    const { bones } = this, hips = bones.hips, s = this.k * this.k * (3 - 2 * this.k);
    this.own = { turned: Object.values(bones).map((b) => [b, b.quaternion.clone()]), hips: hips.position.clone() };
    this.group.updateWorldMatrix(true, true);
    this.group.getWorldQuaternion(this.q ||= new THREE.Quaternion());
    this._pose();
    this._look();
    for (const [b, q] of this.own.turned) b.quaternion.slerpQuaternions(q, _q.copy(b.quaternion), s);
    hips.position.lerpVectors(this.own.hips, _a.copy(hips.position), s);
  }

  // A direction of the body in the world: x to its left, y up, z ahead.
  _dir(out, x, y, z) { return out.set(x, y, z).normalize().applyQuaternion(this.q); }
  _at(name, out) { return this.bones[name].getWorldPosition(out); }
  // Turn a bone in the world by `by`, on top of how it is.
  _turn(bone, by) {
    bone.getWorldQuaternion(_r).premultiply(by);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(_p).invert().multiply(_r));
    bone.updateWorldMatrix(false, true);
  }
  // Swing a bone until the next one lies in the direction `to` from it.
  _swing(name, next, to) {
    this._at(next, _x).sub(this._at(name, _y)).normalize();
    this._turn(this.bones[name], _q.setFromUnitVectors(_x, to));
  }

  _len(a, b) { return this._at(a, _a).distanceTo(this._at(b, _b)); }
  // Turn the hips, and all that hangs on them, until the back runs along `up`, square to the seat.
  _back(up) {
    const left = this._at('thighLeft', _a).sub(this._at('thighRight', _b)).normalize();
    const spine = this._at('neck', _c).sub(this._at('hips', _d)).normalize();
    const basis = (l, u, out) => { const z = _z.crossVectors(l, u).normalize(), x = _x.crossVectors(u, z).normalize(); return out.setFromRotationMatrix(_m.makeBasis(x, u, z)); };
    const was = basis(left, spine, new THREE.Quaternion()).invert();
    this._turn(this.bones.hips, basis(this._dir(_a, 1, 0, 0), _c.copy(up), new THREE.Quaternion()).multiply(was));
  }
  // Put the hips at a place of the body's own frame.
  _put(x, y, z) {
    const { hips } = this.bones;
    hips.position.copy(hips.parent.worldToLocal(this.group.localToWorld(_a.set(x, y, z))));
    hips.updateWorldMatrix(false, true);
  }
  _breathe(by) { this._turn(this.bones.spine, _q.setFromAxisAngle(this._dir(_a, 1, 0, 0), Math.sin(this.t * 1.5) * by)); }
  // The foot as it is on the floor, turned by `by` in the frame of the body.
  _foot(s, by = null) {
    const foot = this.bones[`foot${s}`]; _q.copy(this.q); if (by) _q.multiply(by);
    this._turn(foot, _q.multiply(this.feet[s].turned).multiply(foot.getWorldQuaternion(_p).invert()));
  }
  // The hand to `goal` in the world, the elbow out towards `pole`; or another limb of three joints.
  _reach(s, goal, pole, [one, two, end] = ['upper', 'fore', 'hand']) {
    const from = this._at(one + s, new THREE.Vector3()), A = this._len(one + s, two + s), B = this._len(two + s, end + s);
    const line = goal.clone().sub(from), d = Math.min(line.length(), (A + B) * 0.995), way = line.normalize();
    const along = (A * A - B * B + d * d) / (2 * d), off = Math.sqrt(Math.max(0, A * A - along * along));
    pole.addScaledVector(way, -pole.dot(way)).normalize();
    const elbow = from.clone().addScaledVector(way, along).addScaledVector(pole, off);
    this._swing(one + s, two + s, _c.copy(elbow).sub(from).normalize());
    this._swing(two + s, end + s, _c.copy(goal).sub(this._at(two + s, _d)).normalize());
  }
}

export class SitPose extends RestPose {
  constructor(bones, group) { super(bones, group); this.most = [NECK, NOD]; }

  _pose() {
    const { group } = this;
    // the hips: level, square to the seat, the back nearly upright
    this._back(this._dir(new THREE.Vector3(), 0, 1, -LEAN));
    this._put(0, this.high + BUTT, 0);
    this._breathe(0.012);

    for (const [s, side] of [['Left', 1], ['Right', -1]]) {
      const thigh = this._len(`thigh${s}`, `shin${s}`), shin = this._len(`shin${s}`, `foot${s}`), foot = this.feet[s];
      // the knee as high as the lower leg is long, the foot flat below it
      const hip = group.worldToLocal(this._at(`thigh${s}`, new THREE.Vector3()));
      const rise = clamp((foot.high + shin * 0.99 - hip.y) / thigh, 0.45);
      this._swing(`thigh${s}`, `shin${s}`, this._dir(_c, side * 0.1, rise, Math.sqrt(1 - rise * rise)));
      const knee = group.worldToLocal(this._at(`shin${s}`, new THREE.Vector3())), down = Math.min(1, (knee.y - foot.high) / shin);
      this._swing(`shin${s}`, `foot${s}`, this._dir(_c, 0, -down, Math.sqrt(1 - down * down)));
      this._foot(s);

      // the hand on the thigh, a little before the knee; the elbow goes out and back
      this._reach(s, group.localToWorld(hip.clone().lerp(knee, 0.68).add(_a.set(side * 0.01, 0.1, 0))), this._dir(new THREE.Vector3(), side * 0.7, -0.2, -1));
    }
  }

  // The neck does a third of the turn, the head the rest.
  _look() {
    for (const [name, share] of [['neck', 0.35], ['head', 0.65]]) {
      const by = new THREE.Quaternion().setFromEuler(_e.set(-this.pitch * share, this.yaw * share, 0, 'YXZ'));
      this._turn(this.bones[name], by.premultiply(this.q).multiply(_p.copy(this.q).invert()));
    }
  }
}
