// The marker of a base (#63): a planted torch with supplies round it, for as long as it has no
// model of its own. All copies share geometry and materials.

import * as THREE from 'three';
import { boards, bleached, mesh, flat } from './settlement.js';

const place = (o, x, y, z, turn = 0) => { o.position.set(x, y, z); o.rotation.y = turn; return o; };
let made = null;
function shapes() {
  if (made) return made;
  // boards round a slightly smaller body, so that it reads as a box and not as a block
  const box = boards([[0.32, 0.2, 0.24, 0, 0.12, 0], [0.35, 0.05, 0.27, 0, 0.05, 0], [0.35, 0.05, 0.27, 0, 0.2, 0], [0.34, 0.03, 0.26, 0, 0.24, 0]]);
  // a full sack: heavy below, tied at the top
  const sack = new THREE.LatheGeometry([[0, 0], [0.13, 0.01], [0.17, 0.09], [0.15, 0.22], [0.07, 0.3], [0.035, 0.32], [0.06, 0.37], [0, 0.36]].map(([x, y]) => new THREE.Vector2(x, y)), 12);
  const roll = new THREE.CylinderGeometry(0.095, 0.095, 0.5, 14).rotateZ(Math.PI / 2);
  const strap = new THREE.CylinderGeometry(0.1, 0.1, 0.03, 14).rotateZ(Math.PI / 2);
  const can = new THREE.CylinderGeometry(0.045, 0.045, 0.12, 12);
  return (made = { box, sack, roll, strap, can });
}

// `torch`: a planted torch as assets.js makes it.
export function makeBase(torch) {
  const g = new THREE.Group(), s = shapes();
  g.add(torch,
    place(mesh(s.box, bleached()), -0.27, 0, -0.27, 0.15),
    place(mesh(s.can, flat(0x9aa4a8, { metalness: 0.6, roughness: 0.4 })), -0.3, 0.315, -0.27),
    place(mesh(s.sack, flat(0xa8895a)), 0.29, 0, -0.24),
    place(mesh(s.roll, flat(0x5d6b45)), 0.05, 0.095, 0.34),
    place(mesh(s.strap, flat(0x3b2a1a)), -0.1, 0.095, 0.34),
    place(mesh(s.strap, flat(0x3b2a1a)), 0.2, 0.095, 0.34),
    place(mesh(s.can, flat(0x8c3b2e, { metalness: 0.3, roughness: 0.6 })), -0.37, 0.06, 0.1));
  g.userData.glows = true; // WorldView stands one of its lights here
  g.userData.flameAt = new THREE.Vector3(0, 1.25, 0); // as with any planted torch
  return g;
}
