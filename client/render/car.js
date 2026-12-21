// A car left in the street (shared/cars.js), built from boxes like the other things of the
// world that have no model: body, cabin with its glass, wheels, lights, and a boot lid on a
// hinge that container.js swings up when somebody searches it. Origin at the middle of the
// footprint on the ground, bonnet towards +z.

import * as THREE from 'three';
import { CAR } from '@shared/cars.js';

// Faded paint: nobody has washed one in a long time.
const PAINT = [0x7a2e2a, 0x2f4a63, 0x8c8a80, 0x3d5a3c, 0xb8b2a2, 0x5a4a3a, 0x2b2b2e, 0x9a7a3a];
const mats = {};
const mat = (color, more = {}) => (mats[`${color}:${JSON.stringify(more)}`] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...more }));
const geos = {};
const shaped = (key, make) => (geos[key] ||= make());

function box(w, h, d, x, y, z, m) {
  const o = new THREE.Mesh(shaped(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d)), m);
  o.position.set(x, y, z);
  o.castShadow = true; o.receiveShadow = true;
  return o;
}

// The cabin: a box whose roof is narrower and shorter than its floor, so the screens slope.
function cabinGeometry(w, h, front, back, roofFront, roofBack, inset) {
  const g = new THREE.BoxGeometry(w, h, front - back);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) < 0) continue;
    p.setX(i, Math.sign(p.getX(i)) * (w / 2 - inset));
    p.setZ(i, p.getZ(i) > 0 ? roofFront - (front + back) / 2 : roofBack - (front + back) / 2);
  }
  g.computeVertexNormals();
  return g;
}

export function makeCar(look = 0) {
  const g = new THREE.Group();
  const L = CAR.L, W = CAR.W, paint = mat(PAINT[look % PAINT.length], { roughness: 0.55, metalness: 0.3 });
  const dark = mat(0x1c1c1e), glass = mat(0x2a3640, { roughness: 0.15, metalness: 0.5 }), chrome = mat(0x9a9ea2, { metalness: 0.7, roughness: 0.35 });
  const rust = mat(0x6a3d22, { roughness: 1 });
  const sill = 0.32, bodyH = 0.5, top = sill + bodyH;
  g.add(box(W, bodyH, L * 0.756, 0, sill + bodyH / 2, -L * 0.122, paint)); // the middle and the back
  g.add(box(W, bodyH * 0.82, L * 0.26, 0, sill + bodyH * 0.41, L * 0.37, paint)); // the bonnet is lower
  g.add(box(W + 0.04, 0.12, L + 0.04, 0, sill + 0.03, 0, dark)); // bumpers and sills
  // the cabin, glass all round, the pillars in paint
  const cabin = new THREE.Mesh(shaped('cabin', () => cabinGeometry(W - 0.08, 0.5, 0.75, -1.15, 0.2, -0.85, 0.16)), glass);
  cabin.position.set(0, top + 0.25, -0.2); cabin.castShadow = true;
  g.add(cabin);
  g.add(box(W - 0.4, 0.05, 1.05, 0, top + 0.52, -0.33, paint)); // the roof
  for (const s of [-1, 1]) g.add(box(0.06, 0.48, 0.08, s * (W / 2 - 0.2), top + 0.25, -0.43, paint)); // middle pillars
  // wheels: one is flat on some of them
  const wheel = shaped('wheel', () => new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14).rotateZ(Math.PI / 2));
  for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const w = new THREE.Mesh(wheel, dark);
    const flat = (look * 7 + x * 3 + z) % 5 === 0;
    w.position.set(x * (W / 2 - 0.1), flat ? 0.24 : 0.33, z * L * 0.32);
    if (flat) w.scale.set(1, 0.75, 1);
    w.castShadow = true;
    g.add(w);
    g.add(box(0.02, 0.14, 0.14, x * (W / 2 + 0.03), w.position.y, z * L * 0.32, chrome));
  }
  for (const s of [-1, 1]) {
    g.add(box(0.36, 0.12, 0.04, s * (W / 2 - 0.3), sill + 0.3, L / 2 + 0.01, mat(0xd9d3b8, { emissive: 0x000000 }))); // headlights
    g.add(box(0.3, 0.1, 0.04, s * (W / 2 - 0.28), sill + 0.38, -L / 2 - 0.01, mat(0x6b1a16))); // rear lights
  }
  g.add(box(0.5, 0.12, 0.03, 0, sill + 0.17, L / 2 + 0.03, chrome)); // the grille
  if (look % 3 === 1) g.add(box(0.55, 0.3, 0.5, 0.35, sill + bodyH + 0.01, L * 0.38, rust)); // rust on the bonnet
  // the boot lid, hinged at the back of the cabin; it swings up when opened
  const lid = new THREE.Group();
  lid.position.set(0, top, -1.15);
  lid.add(box(W - 0.06, 0.05, 0.98, 0, 0.03, -0.49, paint));
  lid.userData.open = { kind: 'rotate', axis: 'x', amount: 1.15 };
  g.add(lid);
  // what is inside, seen only while it stands open
  const inside = box(W - 0.3, 0.01, 0.8, 0, top + 0.006, -1.62, dark);
  inside.name = 'inside';
  g.add(inside);
  return g;
}
