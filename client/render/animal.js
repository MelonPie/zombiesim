// Deer and rabbit (server/animals.js), made of rounded shapes until there are real models (#13).
//
// The one place that picks the look is `modelFor('deer', id)`: as soon as shared/looks.js (or
// /debug) names a GLB there, that is loaded and its clips idle, walk, run, graze and death are
// played. Nothing outside this file asks which of the two it is.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLTF } from './models.js';
import { modelFor } from './assetConfig.js';

const hash = (s) => { let n = 7; for (const c of String(s)) n = Math.imul(n ^ c.charCodeAt(0), 0x01000193); n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); return (n ^ (n >>> 13)) >>> 0; };
const HIGH = { deer: 1.6, rabbit: 0.42 }; // m, what a GLB is scaled to

// Every part is one mesh with its colours in the corners, so a deer is ten small draws, and all
// animals share one material.
let fur = null;
const material = () => (fur ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
const C = { coat: 0x8a6240, back: 0x6f4c30, belly: 0xc9b393, dark: 0x2a211b, bone: 0xb7a27e, hare: 0x8d7a62, hareBack: 0x6d5c48, tail: 0xe9e2d4, ear: 0xb98f7b };
function paint(g, color) {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g.index ? g.toNonIndexed() : g;
}
// an egg: half axes, place, turned about x
const egg = (color, rx, ry, rz, x, y, z, turn = 0) => paint(new THREE.SphereGeometry(1, 12, 9).scale(rx, ry, rz).rotateX(turn).translate(x, y, z), color);
// a rod from a to b, thicker at a
function rod(color, a, b, ra, rb) {
  const p = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(p), l = d.length();
  const g = new THREE.CylinderGeometry(rb, ra, l, 7).translate(0, l / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return paint(g.translate(p.x, p.y, p.z), color);
}

// Parts and where they hang (`at`, from the parent). The body's origin is on the ground.
const PARTS = {
  deer: {
    body: () => [egg(C.coat, 0.21, 0.25, 0.5, 0, 0.98, -0.02), egg(C.back, 0.16, 0.13, 0.46, 0, 1.12, -0.03), egg(C.belly, 0.15, 0.15, 0.38, 0, 0.84, 0), egg(C.coat, 0.2, 0.26, 0.23, 0, 0.98, -0.32), egg(C.coat, 0.18, 0.25, 0.22, 0, 0.98, 0.3), egg(C.tail, 0.07, 0.1, 0.05, 0, 1.04, -0.55, 0.3)],
    neck: { at: [0, 1.06, 0.42], geo: () => [rod(C.coat, [0, -0.04, -0.04], [0, 0.32, 0.2], 0.135, 0.085)] },
    head: { on: 'neck', at: [0, 0.34, 0.2], geo: () => [egg(C.coat, 0.085, 0.095, 0.14, 0, 0.02, 0.05, 0.15), rod(C.coat, [0, 0.01, 0.12], [0, -0.04, 0.29], 0.065, 0.042), egg(C.dark, 0.035, 0.03, 0.025, 0, -0.035, 0.3), egg(C.dark, 0.016, 0.02, 0.02, 0.075, 0.045, 0.1), egg(C.dark, 0.016, 0.02, 0.02, -0.075, 0.045, 0.1), ...[1, -1].map((s) => egg(C.back, 0.035, 0.1, 0.02, 0, 0, 0).rotateZ(-s * 1.0).translate(s * 0.13, 0.11, 0))] },
    antlers: { on: 'head', at: [0, 0.09, 0], geo: () => [1, -1].flatMap((s) => [rod(C.bone, [s * 0.04, 0, 0], [s * 0.17, 0.2, -0.07], 0.017, 0.013), rod(C.bone, [s * 0.17, 0.2, -0.07], [s * 0.2, 0.42, 0.04], 0.013, 0.006), rod(C.bone, [s * 0.1, 0.1, -0.03], [s * 0.13, 0.2, 0.12], 0.011, 0.005), rod(C.bone, [s * 0.17, 0.2, -0.07], [s * 0.28, 0.33, -0.05], 0.011, 0.005)]) },
    leg: { at: [[0.12, 0.9, 0.3], [-0.12, 0.9, 0.3], [0.13, 0.92, -0.34], [-0.13, 0.92, -0.34]], geo: (back) => [rod(C.coat, [0, 0.05, 0], [0, -0.43, back ? -0.03 : 0], back ? 0.1 : 0.075, 0.042)] },
    shin: { at: (back) => [0, -0.43, back ? -0.03 : 0], geo: (back) => [rod(C.back, [0, 0.02, 0], [0, back ? -0.44 : -0.42, back ? 0.03 : 0], 0.04, 0.026), rod(C.dark, [0, back ? -0.43 : -0.41, back ? 0.03 : 0], [0, back ? -0.49 : -0.47, back ? 0.05 : 0.02], 0.032, 0.038)] },
  },
  rabbit: {
    body: () => [egg(C.hare, 0.085, 0.095, 0.15, 0, 0.14, -0.02), egg(C.hareBack, 0.065, 0.05, 0.13, 0, 0.2, -0.04), egg(C.hare, 0.095, 0.1, 0.09, 0, 0.13, -0.1), egg(C.tail, 0.035, 0.035, 0.035, 0, 0.15, -0.2), egg(C.belly, 0.06, 0.05, 0.1, 0, 0.09, 0.02)],
    neck: { at: [0, 0.18, 0.1], geo: () => [egg(C.hare, 0.05, 0.055, 0.05, 0, 0.01, 0)] },
    head: { on: 'neck', at: [0, 0.055, 0.045], geo: () => [egg(C.hare, 0.05, 0.05, 0.068, 0, 0, 0), egg(C.belly, 0.028, 0.024, 0.022, 0, -0.015, 0.055), egg(C.dark, 0.009, 0.011, 0.011, 0.045, 0.012, 0.02), egg(C.dark, 0.009, 0.011, 0.011, -0.045, 0.012, 0.02), ...[1, -1].flatMap((s) => [egg(C.hareBack, 0.018, 0.07, 0.01, 0, 0, 0).rotateX(-0.25).rotateZ(-s * 0.14).translate(s * 0.028, 0.1, -0.03), egg(C.ear, 0.011, 0.055, 0.006, 0, 0, 0.007).rotateX(-0.25).rotateZ(-s * 0.14).translate(s * 0.028, 0.1, -0.03)])] },
    leg: { at: [[0.045, 0.11, 0.08], [-0.045, 0.11, 0.08], [0.07, 0.12, -0.09], [-0.07, 0.12, -0.09]], geo: (back) => (back ? [egg(C.hare, 0.03, 0.06, 0.06, 0, -0.03, 0.01), egg(C.hareBack, 0.022, 0.016, 0.06, 0, -0.104, 0.04)] : [rod(C.hare, [0, 0.02, 0], [0, -0.1, 0.01], 0.022, 0.016), egg(C.hareBack, 0.018, 0.012, 0.028, 0, -0.098, 0.02)]) },
  },
};
const cache = {};
function part(type, name, back = false) {
  const p = PARTS[type][name], g = (cache[`${type}${name}${back}`] ||= mergeGeometries((p.geo || p)(back)));
  const m = new THREE.Mesh(g, material());
  m.name = name; m.castShadow = true; m.receiveShadow = true;
  if (Array.isArray(p.at) && !Array.isArray(p.at[0])) m.position.fromArray(p.at);
  return m;
}

export class Animal {
  constructor(type, id) {
    this.type = type;
    this.group = new THREE.Group();
    this.body = new THREE.Group(); // tips over in the end
    this.group.add(this.body);
    this.phase = (hash(id) % 100) / 16; this.down = 0; this.dead = false; this.fell = 0;
    this._build(id);
    const glb = modelFor(type, id);
    if (glb) loadGLTF(glb).then((gltf) => this._wear(gltf)).catch(() => { /* the shapes stay */ });
  }

  _build(id) {
    const deer = this.type === 'deer', P = PARTS[this.type];
    this.trunk = new THREE.Group(); // what bobs and hops, the legs with it
    this.neck = part(this.type, 'neck');
    const head = part(this.type, 'head');
    this.neck.add(head);
    if (deer && hash(id) % 2) head.add(part('deer', 'antlers'));
    this.legs = P.leg.at.map((at, i) => {
      const l = part(this.type, 'leg', i > 1); l.position.fromArray(at); l.name = `leg${i}`;
      if (deer) { const s = part('deer', 'shin', i > 1); s.position.fromArray(P.shin.at(i > 1)); l.add(s); l.userData.shin = s; }
      return l;
    });
    this.trunk.add(part(this.type, 'body'), this.neck, ...this.legs);
    this.body.add(this.trunk);
  }

  // A real model takes over from the shapes.
  _wear(gltf) {
    const m = cloneSkinned(gltf.scene), box = new THREE.Box3().setFromObject(m), k = HIGH[this.type] / (box.max.y - box.min.y || 1);
    m.scale.multiplyScalar(k); m.position.y = -box.min.y * k;
    this.body.clear(); this.body.add(m);
    this.mixer = new THREE.AnimationMixer(m);
    this.clips = Object.fromEntries(gltf.animations.map((c) => [c.name.toLowerCase(), this.mixer.clipAction(c)]));
    if (this.dead) this._playDeath();
  }
  _play(name) {
    const next = this.clips[name] || this.clips.idle;
    if (!next || next === this.playing) return;
    next.reset().fadeIn(0.25).play(); this.playing?.fadeOut(0.25); this.playing = next;
  }
  _playDeath() {
    const d = this.clips?.death;
    if (!d) return false;
    d.setLoop(THREE.LoopOnce); d.clampWhenFinished = true; this._play('death');
    return true;
  }

  // `state` as the server says it: graze, stand, walk, run
  update(dt, speed, state) {
    if (this.mixer) this.mixer.update(dt);
    if (this.dead) { if (!this.clips?.death) this._tip(dt); return; }
    if (this.clips) { this._play(speed > 3 ? 'run' : speed > 0.25 ? 'walk' : state === 'graze' ? 'graze' : 'idle'); return; }
    this.phase += dt;
    this.down += ((state === 'graze' && speed < 0.3 ? 1 : 0) - this.down) * Math.min(1, dt * 4);
    if (this.type === 'deer') this._deer(dt, speed); else this._rabbit(dt, speed);
  }

  _deer(dt, speed) {
    const run = speed > 3, go = Math.min(1, speed / (run ? 6 : 1.2)), nibble = this.down > 0.8 ? Math.sin(this.phase * 5) * 0.03 : 0;
    this.step = (this.step || 0) + dt * (run ? 13 : 3 + speed * 3.2) * (speed > 0.15 ? 1 : 0);
    const s = this.step;
    // walking, the legs go crosswise; running, the front pair and the back pair go together
    const at = run ? [0, 0.35, Math.PI * 0.9, Math.PI * 0.9 + 0.35] : [0, Math.PI, Math.PI * 1.5, Math.PI * 0.5];
    this.legs.forEach((l, i) => {
      const swing = Math.sin(s + at[i]) * (run ? 0.85 : 0.42) * go, lift = Math.max(0, Math.cos(s + at[i])) * (run ? 1.3 : 0.7) * go;
      l.rotation.x = -swing; l.userData.shin.rotation.x = i > 1 ? lift * 0.9 : lift;
    });
    this.trunk.position.y = run ? Math.abs(Math.sin(s)) * 0.16 * go : 0;
    this.trunk.rotation.x = run ? Math.sin(s + 0.6) * 0.09 * go : 0;
    this.neck.rotation.x = this.down * 1.75 + (run ? 0.3 : 0) + nibble;
    this.neck.children[0].rotation.x = this.down * 0.15 - (run ? 0.2 : 0);
    this.neck.rotation.y = this.down < 0.2 && speed < 0.2 ? Math.sin(this.phase * 0.7) * 0.4 : 0; // looks round
  }

  _rabbit(dt, speed) {
    // it does not walk, it hops: longer and flatter when it runs
    const go = speed > 0.12 ? 1 : 0, run = speed > 3;
    this.step = go ? (this.step || 0) + dt * (run ? 15 : 8) : 0;
    const up = go * Math.max(0, Math.sin(this.step)), long = go * Math.cos(this.step);
    this.trunk.position.y = up * (run ? 0.2 : 0.09);
    this.trunk.rotation.x = -long * 0.25;
    this.legs.forEach((l, i) => { l.rotation.x = i > 1 ? go * (0.15 + up * 1.1) : -go * (up * 0.9 - 0.1); });
    this.neck.rotation.x = this.down * 0.75 + (this.down > 0.8 ? Math.sin(this.phase * 9) * 0.05 : 0);
    this.neck.rotation.y = this.down < 0.2 && !go ? Math.sin(this.phase * 0.9) * 0.5 : 0;
  }

  // Tips onto its side within 0.6 s and stays.
  die(at = false) {
    if (this.dead) return;
    this.dead = true;
    if (this.clips && this._playDeath()) { if (at) this.playing.time = this.playing.getClip().duration; return; }
    if (at) this._tip(1);
  }
  _tip(dt) {
    if (this.fell >= 1) return;
    this.fell = Math.min(1, this.fell + dt / 0.6);
    const k = this.fell * this.fell, wide = this.type === 'deer' ? 0.2 : 0.085;
    this.body.rotation.z = (Math.PI / 2) * k;
    this.body.position.y = wide * k;
    if (!this.legs || this.clips) return;
    this.trunk.position.y *= 1 - k; this.trunk.rotation.x *= 1 - k;
    this.neck.rotation.set(0.5 * k, 0, 0);
    this.legs.forEach((l, i) => { l.rotation.x = (i > 1 ? 0.35 : -0.3) * k; if (l.userData.shin) l.userData.shin.rotation.x = 0.3 * k; });
  }

  setShadow(on) { if (this._shadow === on) return; this._shadow = on; this.group.traverse((o) => { if (o.isMesh) o.castShadow = on; }); }
}
