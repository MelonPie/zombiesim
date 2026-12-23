// Camera and daylight of the long time simulation.

import * as THREE from 'three';
import { DAYNIGHT } from '../render/scene.js';

const FAR = 245; // m from the home: the edge of the country (shared/country.js)
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const c1 = new THREE.Color();
const mix = (out, a, b, t) => out.setHex(a).lerp(c1.setHex(b), t);

// Looks down at the settlement from an angle: WASD or left drag moves, the wheel zooms,
// right drag or Q/E turns. `follow` is a function returning the position to stay on.
export class SettlementCamera {
  constructor(canvas, camera) {
    this.camera = camera; this.at = new THREE.Vector3(0, 3, 1); this.dist = 45; this.turn = 0; this.tilt = 1.08; this.follow = null;
    this.keys = {};
    const typing = (e) => /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '');
    addEventListener('keydown', (e) => { if (!typing(e)) this.keys[e.code] = true; });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.dist = Math.max(8, Math.min(110, this.dist * Math.exp(e.deltaY * 0.0011))); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => { this.drag = { b: e.button, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointerup', () => { this.drag = null; });
    canvas.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
      if (d.b === 0) { const k = this.dist * 0.0017; this._move(-dx * k, -dy * k); } else { this.turn -= dx * 0.005; this.tilt = Math.max(0.35, Math.min(1.5, this.tilt + dy * 0.004)); }
    });
  }
  // How far from the point looked at the picture reaches over the ground, corners included, m: looking
  // down it is some sixty metres, towards the horizon as far as anything is drawn (`most`).
  reach(most = 140) {
    const { fov, aspect } = this.camera, half = (fov / 2) * (Math.PI / 180), top = this.tilt - half; // how far below the horizon the upper edge looks
    if (top < 0.12) return most;
    const up = Math.sin(this.tilt) * this.dist, forward = up / Math.tan(top) - Math.cos(this.tilt) * this.dist, side = (up / Math.sin(top)) * Math.tan(half) * aspect;
    return Math.min(most, Math.hypot(forward, side) + 16); // and what throws its shadow into it
  }
  _move(right, back) { this.follow = null; const s = Math.sin(this.turn), c = Math.cos(this.turn); this.at.x += right * c + back * s; this.at.z += -right * s + back * c; }
  update(dt) {
    const k = this.keys, v = this.dist * 0.75 * dt;
    if (k.KeyW || k.ArrowUp) this._move(0, -v); if (k.KeyS || k.ArrowDown) this._move(0, v);
    if (k.KeyA || k.ArrowLeft) this._move(-v, 0); if (k.KeyD || k.ArrowRight) this._move(v, 0);
    if (k.KeyQ) this.turn += dt * 1.3; if (k.KeyE) this.turn -= dt * 1.3;
    const p = this.follow?.();
    if (p) this.at.lerp(p, Math.min(1, dt * 4));
    this.at.x = Math.max(-FAR, Math.min(FAR, this.at.x)); this.at.z = Math.max(-FAR, Math.min(FAR, this.at.z));
    const h = Math.cos(this.tilt) * this.dist;
    this.camera.position.set(this.at.x + Math.sin(this.turn) * h, this.at.y + Math.sin(this.tilt) * this.dist, this.at.z + Math.cos(this.turn) * h);
    this.camera.lookAt(this.at);
  }
}

// The game's own day and night (client/main.js), a little brighter at night: this is for
// watching, not for being afraid.
const dir = new THREE.Vector3();
export function daylight({ scene, sun, hemi }, phase, focus) {
  const a = (phase - 0.25) * Math.PI * 2, elev = Math.sin(a), along = Math.cos(a), day = elev > 0;
  dir.set(day ? along : -along, Math.max(0.28, Math.abs(elev)), 0.35).normalize();
  sun.position.copy(focus).addScaledVector(dir, 120);
  sun.target.position.copy(focus); sun.target.updateMatrixWorld();
  const dayF = smooth(-0.05, 0.25, elev), dusk = clamp01(1 - Math.abs(elev) * 4);
  if (day) mix(sun.color, DAYNIGHT.sunWarm, DAYNIGHT.sunNoon, smooth(0, 0.35, elev)); else sun.color.setHex(DAYNIGHT.moon);
  sun.intensity = day ? 0.35 + elev * 1.1 : 0.35;
  hemi.intensity = 0.46 + dayF * 0.44;
  mix(scene.fog.color, DAYNIGHT.nightFog, DAYNIGHT.dayFog, dayF).lerp(c1.setHex(DAYNIGHT.duskFog), dusk * 0.6);
  if (scene.background?.isColor) scene.background.copy(scene.fog.color); else scene.background = scene.fog.color.clone();
}
