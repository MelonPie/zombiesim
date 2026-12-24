// The collar around the neck of the caught zombie, the poles it is led on, and its chain in the cell.
// Who holds a pole comes from the server (`lead` in StoryRunner.view, server/story/lead.js).
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0), FLAT = new THREE.Vector3(0, 0, 1);
const RING = 0.1; // radius of the collar in metres: the poles end at it, not in the neck
const WALL = { x: 38.98, y: 1.5 }; // where the chain hangs on the wall of the cell
const [_a, _b, _d] = [0, 0, 0].map(() => new THREE.Vector3());

export class Poles {
  // hooks: zombie(id) and person(id) are positions, bone(id, name) one of a rig in the world or null,
  // reach(id, point or null) lets the right arm of a person point there
  constructor(scene, hooks) {
    Object.assign(this, { scene, hooks });
    const steel = (color) => new THREE.MeshStandardMaterial({ color, metalness: 0.7, roughness: 0.5 });
    const rod = (r, color) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 8), steel(color));
    this.front = rod(0.018, 0x3c4246); this.back = rod(0.018, 0x3c4246); this.chain = rod(0.022, 0x5c6468);
    this.collar = new THREE.Mesh(new THREE.TorusGeometry(RING, 0.018, 8, 20), steel(0x3c4246));
    for (const m of [this.front, this.back, this.chain, this.collar]) m.visible = false;
    this.held = {};
  }

  _between(m, a, b) {
    const len = _d.subVectors(b, a).length() || 1e-3;
    m.visible = true;
    m.position.addVectors(a, b).multiplyScalar(0.5); m.scale.y = len; m.quaternion.setFromUnitVectors(UP, _d.divideScalar(len));
  }

  frame(view) {
    const lead = view?.lead, id = lead ? (lead.front || lead.back) && lead.zombie : view?.subject, body = id && this.hooks.zombie?.(id);
    const neck = body && (this.hooks.bone?.(id, 'Neck') || _b.set(body.x, body.y + 1.5, body.z).clone());
    if (neck && !this.there) { this.there = true; this.scene.add(this.front, this.back, this.chain, this.collar); }
    this.collar.visible = !!neck; this.chain.visible = false;
    let tilt = null;
    for (const side of ['front', 'back']) {
      const who = neck && lead?.[side], at = who && this.hooks.person?.(who), hand = who && (this.hooks.bone?.(who, 'RightHand') || (at && _a.set(at.x, at.y + 1.2, at.z)));
      this[side].visible = false;
      if (this.held[side] && this.held[side] !== who) this.hooks.reach?.(this.held[side], null);
      this.held[side] = hand ? who : null;
      if (!hand) continue;
      this.hooks.reach?.(who, neck);
      const dir = _d.subVectors(neck, hand).normalize();
      tilt ||= dir.clone();
      this._between(this[side], _a.copy(hand).addScaledVector(dir, -0.25), _b.copy(neck).addScaledVector(dir, -RING)); // a little of it behind the hand
    }
    if (!neck) return;
    if (!lead) this._between(this.chain, _a.set(WALL.x, body.y + WALL.y, body.z), _b.copy(neck).setX(neck.x + RING));
    // round the neck, and leaning a little the way it is pulled
    this.collar.position.copy(neck);
    this.collar.quaternion.setFromUnitVectors(FLAT, tilt ? _d.set(-tilt.x * 0.3, 1, -tilt.z * 0.3).normalize() : UP);
  }
}
