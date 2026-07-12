import * as THREE from 'three';
import { loadModel } from './models.js';
import { makeGrenadePin } from './assets.js';

// First-person viewmodel: the equipped weapon rendered as a child of the
// camera (bottom-right), with a small recoil kick on attack. Weapons without
// a model (bat, crossbow, ...) simply show empty hands like before.

// per-weapon placement: position (camera space) + euler so the weapon reads as
// held at an angle (dead-straight-ahead shows only its end-on cross-section).
// anim: 'recoil' kicks back+up (guns); 'swing' chops forward-down (melee/throw).
const PLACEMENTS = {
  // gun muzzles point along local −Z (measured from the grip's vertex
  // distribution): identity is already "away", plus a tiny inward cant
  pistol: { pos: [0.3, -0.26, -0.55], rot: [0, 0.15, 0], scale: 1.0, anim: 'recoil' },
  rifle: { pos: [0.28, -0.3, -0.72], rot: [0, 0.12, 0], scale: 0.8, anim: 'recoil' },
  grenade: { pos: [0.3, -0.28, -0.5], rot: [0.3, 0.6, 0.1], scale: 1.6, anim: 'swing' },
  pickaxe: { pos: [0.34, -0.44, -0.6], rot: [0.35, Math.PI * 0.7, -0.15], scale: 0.5, anim: 'swing' },
  // torch has no GLB — built procedurally in setWeapon (see _buildTorch)
  torch: { pos: [0.32, -0.36, -0.55], rot: [0.25, 0.2, 0.1], scale: 1.0, anim: 'swing' },
};

export class ViewModel {
  constructor(scene, camera) {
    scene.add(camera); // children of the camera only render if it's in the scene
    this.root = new THREE.Group();
    camera.add(this.root);
    this.current = null; // weapon id shown
    this.kickT = 0;
    this.holder = new THREE.Group();
    this.root.add(this.holder);
    // warm the caches so switching weapons shows the model instantly
    for (const id of Object.keys(PLACEMENTS)) loadModel(id).catch(() => {});
  }

  setWeapon(id) {
    if (id === this.current) return;
    this.current = id;
    this.holder.clear();
    const p = PLACEMENTS[id];
    if (!p) return; // no model for this weapon — empty hands
    if (id === 'torch') { this._mountTorch(p); return; } // procedural, no GLB
    loadModel(id === 'pickaxe' ? 'pickaxe' : id).then((scene) => {
      if (this.current !== id) return; // switched again while loading
      const m = scene.clone(true);
      // the shipped grenade GLB has no pin — add the procedural one so the
      // treatment loop below applies the same on-top rendering to it
      if (id === 'grenade') m.add(makeGrenadePin());
      // viewmodel must not be blocked by nearby walls: render on top
      m.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
          o.renderOrder = 10;
          o.material = o.material.clone();
          o.material.depthTest = false;
        }
      });
      m.scale.setScalar(p.scale);
      m.rotation.order = 'YXZ'; // yaw first, then pitch — keeps the muzzle level
      m.rotation.set(...p.rot);
      this.holder.clear();
      this.holder.add(m);
      this.holder.position.set(...p.pos);
      this.holder.rotation.set(0, 0, 0);
    });
  }

  // Procedural first-person torch (no GLB). Drawn on top like the other
  // viewmodels so nearby walls don't clip it; kept out of shadows.
  _mountTorch(p) {
    const g = new THREE.Group();
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.04, 0.5, 6),
      new THREE.MeshStandardMaterial({ color: 0x5b3a21, roughness: 0.9 })
    );
    post.position.y = 0.25;
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.08, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: 0xff7a18, emissive: 0xff8a2a, emissiveIntensity: 2.4 })
    );
    flame.position.y = 0.58;
    g.add(post, flame);
    g.traverse((o) => {
      if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.renderOrder = 10; o.material.depthTest = false; }
    });
    g.scale.setScalar(p.scale);
    g.rotation.order = 'YXZ';
    g.rotation.set(...p.rot);
    this.holder.clear();
    this.holder.add(g);
    this.holder.position.set(...p.pos);
    this.holder.rotation.set(0, 0, 0);
  }

  // small recoil impulse when the player attacks/fires
  kick() {
    this.kickT = 1;
  }

  setVisible(v) {
    this.root.visible = v;
  }

  update(dt) {
    const p = PLACEMENTS[this.current];
    if (!p) return;
    if (this.kickT > 0) {
      const speed = p.anim === 'swing' ? 3.2 : 6; // a chop takes longer than recoil
      this.kickT = Math.max(0, this.kickT - dt * speed);
      const k = 1 - this.kickT; // 0 -> 1 over the animation
      const arc = Math.sin(k * Math.PI); // out and back
      if (p.anim === 'swing') {
        // chop: tip the head forward-down and push slightly ahead
        this.holder.rotation.x = -arc * 1.0;
        this.holder.position.z = p.pos[2] - arc * 0.18;
        this.holder.position.y = p.pos[1] - arc * 0.08;
      } else {
        // recoil: kick back toward the shoulder, muzzle up
        this.holder.rotation.x = arc * 0.15;
        this.holder.position.z = p.pos[2] + arc * 0.09;
        this.holder.position.y = p.pos[1];
      }
      if (this.kickT === 0) {
        this.holder.rotation.x = 0;
        this.holder.position.set(...p.pos);
      }
    }
  }
}
