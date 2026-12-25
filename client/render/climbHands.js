import * as THREE from 'three';

// One's own hands on the edge while climbing, seen in first person (#47): two work gloves with a piece of sleeve,
// made in code. They take hold of the edge and stay on that spot of the world while the eyes rise past it. Others,
// and oneself in third person, are posed by climb.js.

const APART = 0.2;      // m from the middle of the edge to each hand
const COME = 0.08;      // s until they are on it
const LEAVE = 0.75, GONE = 0.92; // share of the way at which they let go and are out of sight
const GLOVE = 0x6e5234, PALM = 0x4a443c, SLEEVE = 0x5d6a52;
const WRIST = new THREE.Vector3(0, -0.035, -0.045);
const SHOULDER = [0.19, -0.3, -0.12]; // m from the eyes: out, up, ahead
const _v = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

// One hand: the rim at the origin, +z away from the climber, +x to the thumb's side (`side` -1 or 1).
function makeHand(side, mats) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, rx = 0, rz = 0, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz, 'YXZ'); m.castShadow = false; m.receiveShadow = true; g.add(m); return m; };
  const near = new THREE.CapsuleGeometry(0.0125, 0.034, 4, 10), tip = new THREE.CapsuleGeometry(0.0115, 0.03, 4, 10);
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.0265, long = [0, 0.006, 0.004, -0.007][side > 0 ? 3 - i : i], out = (i - 1.5) * 0.05;
    add(near, mats.glove, x, 0.03, 0.022 + long, Math.PI / 2 - 0.25, 0, out); // over the rim
    add(tip, mats.glove, x + out * 0.04, 0.0165, 0.062 + long, Math.PI / 2 + 0.3, 0, out); // and flat on top
  }
  add(new THREE.CapsuleGeometry(0.021, 0.066, 4, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.8), mats.glove, 0, 0.024, -0.008); // knuckles
  add(new THREE.BoxGeometry(0.1, 0.075, 0.034, 2, 2, 2), mats.glove, 0, -0.012, -0.03, 0.6); // the back of the hand
  add(new THREE.BoxGeometry(0.088, 0.066, 0.012), mats.palm, 0, -0.022, -0.012, 0.6);
  add(new THREE.CapsuleGeometry(0.0145, 0.045, 4, 10), mats.glove, side * 0.062, -0.002, -0.006, 0.9, side * 0.5); // thumb
  // the sleeve: from the wrist to the shoulder, wherever that is by now (aim)
  const arm = new THREE.Group(), part = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.receiveShadow = true; arm.add(m); return m; };
  arm.position.copy(WRIST);
  part(new THREE.CylinderGeometry(0.041, 0.037, 0.06, 14), mats.palm, 0.02); // the cuff of the glove
  part(new THREE.TorusGeometry(0.044, 0.007, 6, 16).rotateX(Math.PI / 2), mats.sleeve, 0.045);
  g.userData.sleeve = part(new THREE.CylinderGeometry(0.058, 0.046, 1, 14).translate(0, 0.5, 0), mats.sleeve, 0.045);
  g.userData.arm = arm;
  g.add(arm);
  return g;
}

export class ClimbHands {
  constructor(scene) {
    const mat = (color, roughness) => new THREE.MeshStandardMaterial({ color, roughness });
    const mats = { glove: mat(GLOVE, 0.85), palm: mat(PALM, 0.95), sleeve: mat(SLEEVE, 1) };
    this.group = new THREE.Group();
    this.hands = [-1, 1].map((side) => { const h = makeHand(side, mats); h.position.x = -side * APART; this.group.add(h); return h; });
    this.group.visible = false;
    this.t = 0;
    scene.add(this.group);
  }

  // Every frame: `climb` is { edge, yaw, k } of one's own body, or null (nobody climbs, or it is not seen from the
  // eyes), `eyes` where the camera is.
  update(climb, dt, eyes) {
    const k = climb?.k ?? 1;
    if (!climb || k >= GONE) { this.group.visible = false; if (!climb) this.t = 0; return; }
    this.t += dt;
    const come = 1 - Math.min(1, this.t / COME), go = Math.max(0, (k - LEAVE) / (GONE - LEAVE)), away = Math.max(come, go * go);
    this.group.visible = true;
    this.group.rotation.y = climb.yaw;
    this.group.position.copy(climb.edge);
    this.group.position.y -= away * 0.3;
    this.group.position.x -= Math.sin(climb.yaw) * away * 0.12; this.group.position.z -= Math.cos(climb.yaw) * away * 0.12;
    this.group.updateMatrixWorld();
    const sin = Math.sin(climb.yaw), cos = Math.cos(climb.yaw), [out, up, ahead] = SHOULDER;
    this.hands.forEach((h, i) => {
      const side = i ? -1 : 1, { arm, sleeve } = h.userData; // (the first is the left one)
      h.worldToLocal(_v.set(eyes.x + sin * ahead + cos * out * side, eyes.y + up, eyes.z + cos * ahead - sin * out * side)).sub(WRIST);
      sleeve.scale.y = Math.max(0.2, _v.length());
      arm.quaternion.setFromUnitVectors(_up, _v.normalize());
    });
  }
}
