// The things of a story one can use, built from simple shapes.
import * as THREE from 'three';
import { makeStructure } from '../render/assets.js';

const mat = (color, more = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.2, ...more });
const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; return o; };
const tube = (r, h, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 16), m); o.position.set(x, y, z); o.castShadow = true; return o; };

const steel = () => mat(0x6f7a80, { metalness: 0.6 }), dark = () => mat(0x2b3034, { metalness: 0.5 }), wood = () => mat(0x7a5a38), rust = () => mat(0x8a4b2c), cloth = () => mat(0xcdbf9c, { metalness: 0 });
const light = (c) => mat(c, { emissive: c, emissiveIntensity: 1.2 });

const BUILD = {
  engine: (g) => { g.add(box(1.5, 0.8, 0.8, rust(), 0, 0.5), box(0.5, 0.5, 0.7, dark(), 0.9, 0.5), tube(0.09, 0.9, dark(), -0.5, 1.2)); },
  benchbare: (g) => { g.add(box(1.8, 0.08, 0.7, wood(), 0, 0.9), box(0.1, 0.9, 0.6, wood(), -0.8, 0.45), box(0.1, 0.9, 0.6, wood(), 0.8, 0.45)); },
  bench: (g) => { BUILD.benchbare(g); g.add(box(0.4, 0.2, 0.3, rust(), 0.3, 1.04)); },
  box: (g) => { g.add(box(0.7, 0.9, 0.35, steel(), 0, 0.95), box(0.06, 0.2, 0.06, dark(), 0.25, 0.95, 0.2)); },
  canister: (g) => { g.add(box(0.35, 0.5, 0.18, mat(0x7c2f25), 0, 0.25), tube(0.04, 0.1, dark(), 0.1, 0.54)); },
  sack: (g) => { const s = new THREE.Mesh(new THREE.SphereGeometry(0.35, 14, 10), cloth()); s.scale.set(1, 0.8, 0.75); s.position.y = 0.28; s.castShadow = true; g.add(s); },
  panel: (g) => { g.add(box(0.9, 1.3, 0.25, steel(), 0, 1.1), box(0.1, 0.1, 0.05, light(0x7ee787), -0.25, 1.45, 0.14), box(0.1, 0.1, 0.05, light(0xe0564a), 0, 1.45, 0.14), box(0.08, 0.4, 0.12, dark(), 0.25, 1, 0.16)); },
  desk: (g, display = light(0xf1c45c)) => { g.add(box(1.6, 0.08, 0.8, wood(), 0, 0.85), box(0.1, 0.85, 0.7, wood(), -0.7, 0.42), box(0.1, 0.85, 0.7, wood(), 0.7, 0.42), box(0.7, 0.35, 0.4, dark(), -0.2, 1.06), box(0.5, 0.2, 0.02, display, -0.2, 1.08, 0.21)); },
  deskoff: (g) => BUILD.desk(g, mat(0x1d1a12)),
  fan: (g) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.12, 10, 28), steel()); ring.position.y = 1.2; g.add(ring, box(1.2, 0.2, 0.5, dark(), 0, 0.1));
    const rotor = new THREE.Group(); rotor.position.y = 1.2;
    for (let i = 0; i < 4; i++) { const b = box(0.24, 0.85, 0.04, rust(), 0, 0.42); const arm = new THREE.Group(); arm.rotation.z = (i * Math.PI) / 2; arm.add(b); rotor.add(arm); }
    g.add(rotor); g.userData.rotor = rotor;
  },
  pump: (g) => { g.add(tube(0.35, 1.1, mat(0x3c5f73, { metalness: 0.4 }), -0.3, 0.55), tube(0.25, 0.8, steel(), 0.4, 0.4), box(0.9, 0.1, 0.1, steel(), 0, 0.9)); },
  lure: (g) => { g.add(box(0.22, 0.14, 0.22, dark(), 0, 0.07), box(0.06, 0.06, 0.06, light(0xf1c45c), 0, 0.17)); },
  button: (g) => { g.add(tube(0.05, 1, steel(), 0, 0.5), box(0.26, 0.36, 0.14, mat(0xd2a92c), 0, 1.1), box(0.08, 0.08, 0.04, light(0x7ee787), 0, 1.18, 0.08), box(0.08, 0.08, 0.04, light(0xe0564a), 0, 1.04, 0.08)); },
  levers: (g) => { g.add(box(1.3, 0.8, 0.45, steel(), 0, 0.4)); for (const [i, c] of [0xe0a84a, 0xe0564a, 0xe0564a].entries()) { const l = box(0.06, 0.6, 0.06, dark(), -0.4 + i * 0.4, 1.02); l.rotation.x = -0.35; g.add(l, box(0.1, 0.1, 0.1, light(c), -0.4 + i * 0.4, 1.3, -0.1)); } },
};

// The big set before it is mended: the very machine that runs afterwards, its light out. Only a
// picture, no structure, or the lamps near it would burn (shared/power.js).
function deadGenerator() {
  const g = makeStructure('generator'), lamp = g.userData.lampGlow?.material; // none on a model chosen in /debug
  if (lamp) { lamp.emissiveIntensity = 0; lamp.color.set(0x1c2a16); }
  return g;
}

export const LOOKS = [...Object.keys(BUILD), 'generator', 'mark']; // each has a size in shared/solids.js
export function makeProp(look) {
  if (look === 'generator') return deadGenerator();
  const g = new THREE.Group();
  BUILD[look]?.(g);
  return g;
}
