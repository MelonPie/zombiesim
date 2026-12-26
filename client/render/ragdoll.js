import * as THREE from 'three';
import { V } from '../../shared/voxel.js';
import { solidHit } from '../../shared/solids.js';

// Physics for a dead body. Takes over a Mixamo-style skeleton in whatever pose it
// died in: 18 points (joints) held together by sticks, joint limits that keep knees
// and elbows bending the right way, and collision against the voxel world. Verlet
// integration at a fixed step; asleep once it lies still, after which it costs
// nothing. Purely visual: every client lets the body fall for itself.

const STEP = 1 / 60;
const MAX_STEPS = 4; // per frame; a slow machine sees the fall in slow motion
const ITERATIONS = 10;
const GRAVITY = 9.8;
const MAX_MOVE = 0.2; // metres per step, well under a voxel so nothing tunnels
const SETTLE_AGE = 7; // seconds after which a body is put to sleep regardless

// point: [bone, collision radius (m), inverse mass]
const POINTS = {
  pelvis: ['Hips', 0.12, 0.5], chest: ['Spine2', 0.13, 0.5], neck: ['Neck', 0.08, 0.8], head: ['HeadTop_End', 0.07, 1],
  shoulderL: ['LeftArm', 0.08, 0.8], elbowL: ['LeftForeArm', 0.05, 1.4], handL: ['LeftHand', 0.045, 1.8],
  shoulderR: ['RightArm', 0.08, 0.8], elbowR: ['RightForeArm', 0.05, 1.4], handR: ['RightHand', 0.045, 1.8],
  hipL: ['LeftUpLeg', 0.1, 0.6], kneeL: ['LeftLeg', 0.065, 1], footL: ['LeftFoot', 0.06, 1.4], toeL: ['LeftToeBase', 0.035, 2],
  hipR: ['RightUpLeg', 0.1, 0.6], kneeR: ['RightLeg', 0.065, 1], footR: ['RightFoot', 0.06, 1.4], toeR: ['RightToeBase', 0.035, 2],
};
const DRIVEN = ['Spine', 'Spine1']; // bones that bend without a point of their own

// Rigid pairs, at the length they have in the pose the body died in.
const STICKS = [
  ['pelvis', 'hipL'], ['pelvis', 'hipR'], ['hipL', 'hipR'], ['pelvis', 'chest'],
  ['chest', 'neck'], ['chest', 'shoulderL'], ['chest', 'shoulderR'], ['shoulderL', 'shoulderR'],
  ['neck', 'shoulderL'], ['neck', 'shoulderR'], ['neck', 'head'],
  ...['L', 'R'].flatMap((s) => [
    ['shoulder' + s, 'elbow' + s], ['elbow' + s, 'hand' + s],
    ['hip' + s, 'knee' + s], ['knee' + s, 'foot' + s], ['foot' + s, 'toe' + s],
  ]),
];
// Pairs that may move between two fractions of their bind-pose distance.
const RANGES = [
  ['pelvis', 'neck', 0.82, 1.02],
  ['hipL', 'shoulderL', 0.75, 1.06], ['hipR', 'shoulderR', 0.75, 1.06],
  ['hipL', 'shoulderR', 0.8, 1.06], ['hipR', 'shoulderL', 0.8, 1.06],
  ['hipL', 'chest', 0.86, 1.07], ['hipR', 'chest', 0.86, 1.07],
  ['kneeL', 'toeL', 0.88, 1.18], ['kneeR', 'toeR', 0.88, 1.18],
];
// Pairs that may not come closer than this (m): limbs do not pass through the body.
const APART = [
  ['kneeL', 'kneeR', 0.13], ['footL', 'footR', 0.11], ['handL', 'handR', 0.08],
  ...['L', 'R'].flatMap((s) => {
    const o = s === 'L' ? 'R' : 'L';
    return [
      ['hand' + s, 'pelvis', 0.19], ['hand' + s, 'chest', 0.21], ['hand' + s, 'head', 0.14],
      ['elbow' + s, 'pelvis', 0.2], ['elbow' + s, 'chest', 0.21], ['knee' + s, 'chest', 0.3],
      ['foot' + s, 'pelvis', 0.24], ['knee' + s, 'foot' + o, 0.12],
    ];
  }),
];

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _q = new THREE.Quaternion(), _r = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _I = new THREE.Quaternion();

// The bones the simulation needs, by short name, or null for any other kind of rig.
function findBones(model) {
  const bones = {};
  const want = [...Object.values(POINTS).map((p) => p[0]), ...DRIVEN];
  model.traverse((o) => {
    if (!o.isBone) return;
    for (const n of want) if (!bones[n] && new RegExp(`(^|[^a-zA-Z]|mixamorig\\d*)${n}$`).test(o.name)) bones[n] = o;
  });
  return want.every((n) => bones[n]) ? bones : null;
}

// Right, up and forward of a pelvis or rib cage.
class Frame {
  constructor() { this.r = new THREE.Vector3(); this.u = new THREE.Vector3(); this.f = new THREE.Vector3(); }

  set(left, right, low, high) {
    this.r.subVectors(right.pos, left.pos).normalize();
    this.u.subVectors(high.pos, low.pos);
    this.f.crossVectors(this.u, this.r).normalize();
    this.u.crossVectors(this.r, this.f);
    return this;
  }

  quaternion(out) { return out.setFromRotationMatrix(_m.makeBasis(_d.copy(this.r).negate(), this.u, this.f)); }
}

export class Ragdoll {
  // Null when this rig cannot ragdoll.
  // solid(gx, gy, gz): is that voxel solid. boxes: [{ x, z, half, y0, y1 }] other obstacles;
  // with { hw, hd, rot } in place of half they stand at an angle (shared/solids.js).
  // ground(x, y, z): how deep a point is in the smooth ground, < 0 outside (groundValue in shared/voxel.js); `solid` then
  // only answers for what belongs to buildings.
  // velocity: how it was moving. push: what killed it, { x, y, z, h } = m/s and the
  // height above the feet it struck (no h: all of it, a blast).
  static create(model, opts) {
    const bones = findBones(model);
    let mesh = null;
    model.traverse((o) => { if (!mesh && o.isSkinnedMesh) mesh = o; });
    return bones && mesh ? new Ragdoll(model, bones, mesh, opts) : null;
  }

  constructor(model, bones, mesh, { solid, ground = null, boxes = [], velocity = null, push = null, random = Math.random }) {
    this.model = model;
    this.bones = bones;
    this.solid = solid;
    this.ground = ground;
    this.boxes = boxes;
    this.cells = new Map(); // voxel lookups, forgotten now and then: the world can change
    this.age = 0; this.still = 0; this.left = 0; this.asleep = false; this.watch = 0;
    this.meshes = [];
    model.traverse((o) => { if (o.isSkinnedMesh) { this.meshes.push(o); o.frustumCulled = false; } });
    model.updateWorldMatrix(true, true);

    const p = this.p = {};
    for (const [name, [bone, radius, w]] of Object.entries(POINTS)) {
      const pos = bones[bone].getWorldPosition(new THREE.Vector3());
      p[name] = { pos, prev: pos.clone(), radius, w, touching: false };
    }
    this.points = Object.values(p);
    this._bind(mesh);
    this.pelvis = new Frame(); this.ribs = new Frame();
    this._frames();
    this._capture();

    // anything that died with an arm in a wall starts on its own side of it
    for (const q of this.points) if (q !== p.chest) this._pullOut(q);

    const feet = Math.min(p.footL.pos.y, p.footR.pos.y, p.pelvis.pos.y) - 0.08;
    const wild = (k) => (random() - 0.5) * 2 * k;
    const lean = new THREE.Vector3(wild(0.7), 0, wild(0.7)); // no two bodies fall alike
    const spin = wild(1.6);
    for (const q of this.points) {
      const v = new THREE.Vector3(wild(0.25), wild(0.1), wild(0.25));
      if (velocity) v.add(velocity);
      const high = Math.max(0, Math.min(1, (q.pos.y - feet) / 1.7));
      v.addScaledVector(lean, high);
      v.x += spin * (q.pos.z - p.pelvis.pos.z); v.z -= spin * (q.pos.x - p.pelvis.pos.x);
      if (push) {
        const k = push.h == null ? 1 : 0.3 + 0.9 * Math.exp(-(((q.pos.y - feet - push.h) / 0.35) ** 2));
        v.x += push.x * k; v.y += push.y * k; v.z += push.z * k;
      }
      q.prev.copy(q.pos).addScaledVector(v, -STEP);
    }
  }

  // Lengths from the bind pose, where the body stands straight, for the limits.
  _bind(mesh) {
    const { skeleton } = mesh, at = {};
    for (const [name, [bone]] of Object.entries(POINTS)) {
      const i = skeleton.bones.indexOf(this.bones[bone]);
      at[name] = i < 0 ? null : new THREE.Vector3().setFromMatrixPosition(_m.copy(skeleton.boneInverses[i]).invert());
    }
    const now = (a, b) => this.p[a].pos.distanceTo(this.p[b].pos);
    const scale = now('hipL', 'kneeL') / at.hipL.distanceTo(at.kneeL);
    const bind = (a, b) => (at[a] && at[b] ? at[a].distanceTo(at[b]) * scale : now(a, b));
    this.links = [
      ...STICKS.map(([a, b]) => [this.p[a], this.p[b], now(a, b), now(a, b), 1]),
      ...RANGES.map(([a, b, lo, hi]) => [this.p[a], this.p[b], bind(a, b) * lo, bind(a, b) * hi, 0.6]),
      ...APART.map(([a, b, min]) => [this.p[a], this.p[b], min, Infinity, 0.5]),
    ];
    this.len = {
      thigh: now('hipL', 'kneeL'), arm: now('shoulderL', 'elbowL'), foot: now('footL', 'toeL'),
      head: now('neck', 'head'), ribs: now('chest', 'neck'),
    };
  }

  _frames() {
    const { p } = this;
    this.pelvis.set(p.hipL, p.hipR, p.pelvis, p.chest);
    this.ribs.set(p.shoulderL, p.shoulderR, p.chest, p.neck);
  }

  // ---- simulation ----

  update(dt) {
    if (this.asleep) {
      // the ground can be dug or blown away under it
      if ((this.watch += dt) < 1) return;
      this.watch = 0;
      this.cells.clear();
      const c = this.p.pelvis, k = this.p.chest;
      if (this._near(c, 0.12) || this._near(k, 0.12)) return;
      this.wake();
    }
    this.left = Math.min(this.left + dt, STEP * MAX_STEPS);
    while (this.left >= STEP && !this.asleep) { this.left -= STEP; this._step(); }
    this._pose();
  }

  wake() {
    this.asleep = false; this.age = 0; this.still = 0;
    this.cells.clear();
    for (const m of this.meshes) m.frustumCulled = false;
  }

  // Thrown by an explosion nearby.
  blast(x, y, z, radius, speed = 7) {
    const c = this.p.pelvis.pos;
    const d = Math.hypot(c.x - x, c.y - y, c.z - z);
    if (d > radius) return;
    this.wake();
    for (const q of this.points) {
      _a.set(q.pos.x - x, q.pos.y - y + 0.6, q.pos.z - z).normalize().multiplyScalar(speed * (1 - d / radius) * STEP);
      q.prev.sub(_a);
    }
  }

  _step() {
    this.age += STEP;
    if (Math.floor(this.age * 2) !== Math.floor((this.age - STEP) * 2)) this.cells.clear();
    const damp = this.age < 2 ? 0.99 : this.age < 4 ? 0.97 : 0.9; // settle instead of twitching
    for (const q of this.points) {
      _a.subVectors(q.pos, q.prev).multiplyScalar(damp).clampLength(0, MAX_MOVE);
      q.prev.copy(q.pos);
      q.pos.add(_a);
      q.pos.y -= GRAVITY * STEP * STEP;
    }
    for (let i = 0; i < ITERATIONS; i++) {
      for (const l of this.links) this._link(l);
      if (i % 2 === 0) this._limits();
      if (i % 3 === 2) for (const q of this.points) this._collide(q, false);
    }
    let fastest = 0;
    for (const q of this.points) {
      this._collide(q, true);
      fastest = Math.max(fastest, q.pos.distanceToSquared(q.prev));
    }
    this.still = fastest < (0.06 * STEP) ** 2 ? this.still + 1 : 0;
    if (this.still > 20 || this.age > SETTLE_AGE) this._sleep();
  }

  _link([a, b, min, max, stiff]) {
    _a.subVectors(b.pos, a.pos);
    const d = _a.length() || 1e-6;
    if (d >= min && d <= max) return;
    const k = ((d - (d < min ? min : max)) / d) * stiff / (a.w + b.w);
    a.pos.addScaledVector(_a, k * a.w);
    b.pos.addScaledVector(_a, -k * b.w);
  }

  // Keep `a` at least `min` ahead of `b` along `dir`.
  _ahead(a, b, dir, min, stiff = 0.5) {
    const d = (a.pos.x - b.pos.x) * dir.x + (a.pos.y - b.pos.y) * dir.y + (a.pos.z - b.pos.z) * dir.z;
    if (d >= min) return;
    const k = ((min - d) * stiff) / (a.w + b.w);
    a.pos.addScaledVector(dir, k * a.w);
    b.pos.addScaledVector(dir, -k * b.w);
  }

  _limits() {
    const { p, len } = this;
    this._frames();
    const P = this.pelvis, R = this.ribs;
    this._ahead(p.neck, p.chest, P.f, -0.35 * len.ribs); // a spine only bends back so far
    this._ahead(p.head, p.neck, R.u, 0.5 * len.head);
    this._ahead(p.head, p.neck, R.f, -0.5 * len.head);
    for (const s of ['L', 'R']) {
      const hip = p['hip' + s], knee = p['knee' + s], foot = p['foot' + s], toe = p['toe' + s];
      const out = _c.copy(P.r).multiplyScalar(s === 'R' ? 1 : -1);
      this._ahead(knee, hip, P.f, -0.35 * len.thigh);
      this._ahead(hip, knee, P.u, -0.35 * len.thigh);
      this._ahead(knee, hip, out, -0.3 * len.thigh);
      this._ahead(hip, knee, out, -0.65 * len.thigh);
      this._hinge(hip, knee, foot, P, 1, toe);
      const shoulder = p['shoulder' + s], elbow = p['elbow' + s];
      _c.copy(R.r).multiplyScalar(s === 'R' ? 1 : -1);
      this._ahead(elbow, shoulder, R.f, -0.6 * len.arm);
      this._ahead(elbow, shoulder, _c, -0.5 * len.arm);
      this._hinge(shoulder, elbow, p['hand' + s], R, -1, null);
    }
  }

  // A knee points forward (way 1), an elbow back (way -1), seen from the trunk the
  // limb hangs from and carried along as the limb swings.
  _hinge(top, mid, end, trunk, way, toe) {
    _a.subVectors(end.pos, top.pos).normalize();
    _b.copy(trunk.u).negate();
    if (_a.dot(_b) < -0.85) return; // straight up: no telling which way is which
    _q.setFromUnitVectors(_b, _a);
    _b.copy(trunk.f).multiplyScalar(way).applyQuaternion(_q);
    const w = mid.w + (top.w + end.w) / 4;
    const bend = (_d.copy(mid.pos).addScaledVector(top.pos, -0.5).addScaledVector(end.pos, -0.5)).dot(_b);
    if (bend < 0.005) this._shift(top, mid, end, _b, ((0.005 - bend) * 0.5) / w);
    if (!toe) return;
    const side = _a.cross(_b);
    const off = _d.dot(side), room = 0.02 + 0.35 * Math.max(0, bend);
    if (Math.abs(off) > room) this._shift(top, mid, end, side, ((Math.sign(off) * room - off) * 0.5) / w);
    this._ahead(toe, end, _b, 0.35 * this.len.foot);
    this._ahead(toe, end, side, -0.4 * this.len.foot);
    this._ahead(end, toe, side, -0.4 * this.len.foot);
  }

  _shift(top, mid, end, dir, k) {
    mid.pos.addScaledVector(dir, k * mid.w);
    top.pos.addScaledVector(dir, (-k * top.w) / 2);
    end.pos.addScaledVector(dir, (-k * end.w) / 2);
  }

  _sleep() {
    this.asleep = true;
    this.watch = 0;
    // a skinned mesh is culled by a sphere measured once, where it stood: put that
    // around the body where it lies now
    this._pose();
    for (const m of this.meshes) {
      m.updateWorldMatrix(true, false);
      m.boundingSphere ??= new THREE.Sphere();
      m.boundingSphere.center.copy(this.p.pelvis.pos).applyMatrix4(_m.copy(m.matrixWorld).invert());
      m.boundingSphere.radius = 1.6 / m.matrixWorld.getMaxScaleOnAxis();
      m.frustumCulled = true;
    }
  }

  // ---- collision ----

  _cell(gx, gy, gz) {
    const k = ((gx + 65536) * 131072 + gz + 65536) * 1024 + gy + 512;
    let s = this.cells.get(k);
    if (s === undefined) this.cells.set(k, (s = !!this.solid(gx, gy, gz)));
    return s;
  }

  _inside(x, y, z) {
    const gx = Math.floor(x / V), gy = Math.floor(y / V), gz = Math.floor(z / V);
    return this._cell(gx, gy, gz) || (!!this.ground && this.ground(x, y, z) > 0) ||
      this.boxes.some((b) => y > b.y0 && y < b.y1 && (b.rot === undefined ? Math.abs(x - b.x) < b.half && Math.abs(z - b.z) < b.half : solidHit(b, x, z)));
  }

  // Back towards the rib cage until it is out in the open.
  _pullOut(q) {
    const c = this.p.chest.pos;
    if (this._inside(c.x, c.y, c.z)) return;
    const n = Math.ceil(q.pos.distanceTo(c) / 0.04);
    _a.copy(q.pos);
    for (let i = 1; i <= n; i++) {
      _b.lerpVectors(c, _a, i / n);
      // the soles stand on the ground: only a point below it by more than that counts
      if (this._inside(_b.x, _b.y + 0.06, _b.z)) { q.pos.lerpVectors(c, _a, (i - 1) / n); q.prev.copy(q.pos); return; }
    }
  }

  // Is anything solid within `slack` of this point's surface?
  _near(q, slack) {
    const r = q.radius + slack;
    for (const [x, y, z] of [[0, -r, 0], [r, 0, 0], [-r, 0, 0], [0, 0, r], [0, 0, -r]]) {
      if (this._inside(q.pos.x + x, q.pos.y + y, q.pos.z + z)) return true;
    }
    return false;
  }

  _collide(q, last) {
    const { pos } = q, r = q.radius + (last ? 0.004 : 0);
    for (let gx = Math.floor((pos.x - r) / V); gx <= Math.floor((pos.x + r) / V); gx++) {
      for (let gy = Math.floor((pos.y - r) / V); gy <= Math.floor((pos.y + r) / V); gy++) {
        for (let gz = Math.floor((pos.z - r) / V); gz <= Math.floor((pos.z + r) / V); gz++) {
          if (this._cell(gx, gy, gz)) {
            this._box(q, r, last, gx * V, gy * V, gz * V, (gx + 1) * V, (gy + 1) * V, (gz + 1) * V, gx, gy, gz);
          }
        }
      }
    }
    if (this.ground) this._onGround(q, r, last);
    for (const b of this.boxes) if (b.rot !== undefined) this._askew(q, r, last, b); else this._box(q, r, last, b.x - b.half, b.y0, b.z - b.half, b.x + b.half, b.y1, b.z + b.half);
  }

  // Out of the smooth ground, the way it falls off there. The value is how deep one is, by its slope a distance.
  _onGround(q, r, last) {
    const { x, y, z } = q.pos, f = this.ground(x, y, z);
    if (f < -r * 1.6) return;
    const E = 0.06, side = (a, b, c) => { const v = this.ground(x + a, y + b, z + c); return v === -1 ? f : v; }; // -1: a building, which pushes by itself
    const n = _a.set(side(-E, 0, 0) - side(E, 0, 0), side(0, -E, 0) - side(0, E, 0), side(0, 0, -E) - side(0, 0, E)), l = n.length();
    if (l < 1e-6) { if (f > 0) this._push(q, n.set(0, 1, 0), 0.1, last); return; } // deep in it: up
    const depth = r + f / Math.max(l / (2 * E), 0.6);
    if (depth > 0) this._push(q, n.divideScalar(l), Math.min(depth, 0.3), last);
  }

  // A box at an angle: the point is turned into its frame, pushed out there, and turned back.
  _askew(q, r, last, b) {
    const s = Math.sin(b.rot), c = Math.cos(b.rot), far = b.hw + b.hd + r;
    if (Math.abs(q.pos.x - b.x) > far || Math.abs(q.pos.z - b.z) > far) return;
    const turn = (v) => { const dx = v.x - b.x, dz = v.z - b.z; v.x = dx * c - dz * s; v.z = dx * s + dz * c; }, back = (v) => { const { x, z } = v; v.x = b.x + x * c + z * s; v.z = b.z - x * s + z * c; };
    turn(q.pos); turn(q.prev);
    this._box(q, r, last, -b.hw, b.y0, -b.hd, b.hw, b.y1, b.hd);
    back(q.pos); back(q.prev);
  }

  _box(q, r, last, x0, y0, z0, x1, y1, z1, gx, gy, gz) {
    const { pos, prev } = q;
    const cx = Math.min(x1, Math.max(x0, pos.x)), cy = Math.min(y1, Math.max(y0, pos.y)), cz = Math.min(z1, Math.max(z0, pos.z));
    const n = _a.set(pos.x - cx, pos.y - cy, pos.z - cz);
    let d = n.length();
    if (d >= r) return;
    let depth;
    if (d > 1e-6) {
      n.divideScalar(d);
      depth = r - d;
    } else {
      // the centre itself is inside: out through the nearest face that leads into the open
      let best = Infinity;
      const face = (dist, x, y, z) => {
        if (dist >= best || (gx !== undefined && this._cell(gx + x, gy + y, gz + z))) return;
        best = dist; n.set(x, y, z);
      };
      face(y1 - pos.y, 0, 1, 0); face(pos.x - x0, -1, 0, 0); face(x1 - pos.x, 1, 0, 0);
      face(pos.z - z0, 0, 0, -1); face(z1 - pos.z, 0, 0, 1); face(pos.y - y0, 0, -1, 0);
      if (best === Infinity) { n.set(0, 1, 0); best = y1 - pos.y; }
      depth = best + r;
    }
    this._push(q, n, depth, last);
  }

  _push({ pos, prev }, n, depth, last) {
    if (last) depth = Math.max(0, depth - 0.004);
    pos.addScaledVector(n, depth);
    if (!last) return;
    // no bounce, and flesh does not slide far
    _b.subVectors(pos, prev);
    const vn = _b.dot(n);
    _b.addScaledVector(n, -vn).multiplyScalar(0.7);
    prev.copy(pos).sub(_b);
    if (vn > 0) prev.addScaledVector(n, -Math.min(vn, 0.004));
  }

  // ---- skeleton ----

  // Remember how every bone sits relative to the points, in the pose it died in, so
  // the first simulated frame looks exactly like the last animated one.
  _capture() {
    const { bones, p } = this;
    const root = bones.Hips.parent;
    this.rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    this.rootQ = root.getWorldQuaternion(new THREE.Quaternion());
    const worldQ = (b) => b.getWorldQuaternion(new THREE.Quaternion());
    const rel = (frame, bone) => frame.quaternion(new THREE.Quaternion()).invert().multiply(worldQ(bone));
    this.relHips = rel(this.pelvis, bones.Hips);
    this.relChest = rel(this.ribs, bones.Spine2);
    const swing = (bone, a, b) => ({
      bone: bones[bone], a: p[a], b: p[b], rest: bones[bone].quaternion.clone(), q: new THREE.Quaternion(),
      len: p[a].pos.distanceTo(p[b].pos),
      dir: new THREE.Vector3().subVectors(p[b].pos, p[a].pos).applyQuaternion(worldQ(bones[bone]).invert()).normalize(),
    });
    this.spine = swing('Spine', 'pelvis', 'chest');
    this.rest1 = bones.Spine1.quaternion.clone();
    this.rest2 = bones.Spine2.quaternion.clone();
    this.limbs = [
      [swing('Neck', 'neck', 'head')],
      ...[['Left', 'L'], ['Right', 'R']].flatMap(([n, s]) => [
        [swing(n + 'Arm', 'shoulder' + s, 'elbow' + s), swing(n + 'ForeArm', 'elbow' + s, 'hand' + s)],
        [swing(n + 'UpLeg', 'hip' + s, 'knee' + s), swing(n + 'Leg', 'knee' + s, 'foot' + s), swing(n + 'Foot', 'foot' + s, 'toe' + s)],
      ]),
    ];
    this.hipsQ = new THREE.Quaternion(); this.chestQ = new THREE.Quaternion(); this.q1 = new THREE.Quaternion();
  }

  // Point a bone at its next joint, with as little twist against its parent as possible.
  // `from`: where its own joint really sits (bending the spine shifts the shoulders a
  // little off their points); moved on to the next joint.
  _swing(s, parentQ, from = null) {
    s.q.copy(parentQ).multiply(s.rest);
    _a.copy(s.dir).applyQuaternion(s.q);
    _b.subVectors(s.b.pos, from || s.a.pos).normalize();
    s.q.premultiply(_r.setFromUnitVectors(_a, _b));
    from?.addScaledVector(_b, s.len);
    s.bone.quaternion.copy(_r.copy(parentQ).invert().multiply(s.q));
    return s.q;
  }

  _pose() {
    const { bones } = this;
    this._frames();
    bones.Hips.position.copy(this.p.pelvis.pos).applyMatrix4(this.rootInv);
    this.pelvis.quaternion(this.hipsQ).multiply(this.relHips);
    bones.Hips.quaternion.copy(_r.copy(this.rootQ).invert().multiply(this.hipsQ));
    // the waist: half of the twist between pelvis and ribs goes into the middle of the spine
    const low = this._swing(this.spine, this.hipsQ);
    this.ribs.quaternion(this.chestQ).multiply(this.relChest);
    this.q1.copy(low).multiply(this.rest1);
    _q.copy(this.q1).multiply(this.rest2).invert().premultiply(this.chestQ); // what is still missing
    this.q1.premultiply(_r.slerpQuaternions(_I, _q, 0.5));
    bones.Spine1.quaternion.copy(_r.copy(low).invert().multiply(this.q1));
    bones.Spine2.quaternion.copy(_r.copy(this.q1).invert().multiply(this.chestQ));
    for (const chain of this.limbs) {
      const parent = chain[0].bone.parent;
      let q = parent === bones.Hips ? this.hipsQ : this.chestQ;
      if (parent !== bones.Hips && parent !== bones.Spine2) q = (chain.q ??= new THREE.Quaternion()).copy(this.chestQ).multiply(parent.quaternion); // collar bone
      parent.updateWorldMatrix(true, false);
      _c.copy(chain[0].bone.position).applyMatrix4(parent.matrixWorld);
      for (const s of chain) q = this._swing(s, q, _c);
    }
  }
}
