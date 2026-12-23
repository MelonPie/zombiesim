// Cars left standing in the streets, in every mode: solid like a tree (nobody walks or
// gnaws through one), cover below the roof line, and a boot to search. A car is a container
// of the building it stands nearest to (type 'car'), so searching, saving and the loot jobs
// of the survivors need nothing new: the record only carries its own place in the world.
//   { id, type: 'car', car: { x, z, rot, y, look }, wx, wz, wy, lx, lz, searched }
// car.rot turns the bonnet (local +z) towards (sin rot, cos rot); wx/wz/wy is where the boot
// is opened, behind it. lx/lz say the same relative to the building, for old code.

import { V, surfaceVyTerrain } from './voxel.js';
import { generateTrees } from './trees.js';

export const CAR = { L: 4.3, W: 1.85, H: 1.45, BOOT: 1, LOOKS: 8 }; // BOOT: where one stands to open it, behind the bumper (people keep 0.45 m off a car: path.js)

// Corners of the footprint, with `pad` metres around it.
export function carHit(car, x, z, pad = 0) {
  const dx = x - car.x, dz = z - car.z, s = Math.sin(car.rot), c = Math.cos(car.rot);
  const along = dx * s + dz * c, across = dx * c - dz * s;
  return Math.abs(along) <= CAR.L / 2 + pad && Math.abs(across) <= CAR.W / 2 + pad;
}

// Height of the car's skin over the ground it stands on, `along` towards the bonnet and `across`
// to the side: bonnet, middle, boot lid, and the cabin with its sloping glass. The boxes are those
// of client/render/car.js; test/cars.test.js compares the two.
export function carTop(along, across) {
  const body = along > 1.101 ? 0.73 : along < -1.15 ? 0.875 : 0.82;
  const up = Math.min((0.75 - along) / 0.55, (along + 1.15) / 0.3, (CAR.W / 2 - 0.04 - Math.abs(across)) / 0.16, 1);
  return Math.max(body, 0.82 + 0.545 * up);
}

// How a car leans on a slope, from the ground under its four sides: the height of its middle,
// and the rise per metre towards the bonnet and towards +across.
export function carLean(car, groundY) {
  const s = Math.sin(car.rot), c = Math.cos(car.rot), l = CAR.L * 0.35, w = CAR.W * 0.4;
  const h = (a, b) => groundY(car.x + s * a + c * b, car.z + c * a - s * b);
  const front = h(l, 0), back = h(-l, 0), left = h(0, w), right = h(0, -w);
  return { y: (front + back + left + right) / 4, along: (front - back) / (2 * l), across: (left - right) / (2 * w) };
}

const groundAt = (x, z, seed, terrain) => (surfaceVyTerrain(Math.floor(x / V), Math.floor(z / V), seed, terrain) + 1) * V;

// The container record for a car standing at (x, z), facing rot, that belongs to building b.
export function carContainer(b, i, x, z, rot, look, seed, terrain) {
  const back = CAR.L / 2 + CAR.BOOT, wx = +(x - Math.sin(rot) * back).toFixed(2), wz = +(z - Math.cos(rot) * back).toFixed(2);
  return {
    id: `${b.id}:car${i}`, type: 'car', searched: false,
    car: { x: +x.toFixed(2), z: +z.toFixed(2), rot: +rot.toFixed(3), y: groundAt(x, z, seed, terrain), look },
    wx, wz, wy: groundAt(wx, wz, seed, terrain), lx: +(wx - b.pos.x).toFixed(2), lz: +(wz - b.pos.z).toFixed(2),
  };
}

// Is there room for a car at (x, z, rot)? Clear of every building, the cars already placed,
// trees and whatever else `blocked` says, with a body's width around it to walk past.
export function carFits(x, z, rot, { buildings = [], cars = [], trees = [], blocked = null }) {
  const probe = { x, z, rot };
  const reach = Math.hypot(CAR.L, CAR.W) / 2 + 1.2;
  for (const b of buildings) {
    const ex = b.size.w / 2 + reach, ez = b.size.d / 2 + reach;
    if (Math.abs(x - b.pos.x) < ex && Math.abs(z - b.pos.z) < ez) {
      // corners of the car against the footprint grown by a walkway
      for (const [a, c] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) {
        const s = Math.sin(rot), co = Math.cos(rot), px = x + s * a * CAR.L / 2 + co * c * CAR.W / 2, pz = z + co * a * CAR.L / 2 - s * c * CAR.W / 2;
        if (Math.abs(px - b.pos.x) < b.size.w / 2 + 1.2 && Math.abs(pz - b.pos.z) < b.size.d / 2 + 1.2) return false;
      }
    }
  }
  if (cars.some((c) => Math.hypot(c.x - x, c.z - z) < CAR.L + 2.4)) return false; // room behind the boot to stand and open it
  if (trees.some((t) => carHit(probe, t.x, t.z, 1.1))) return false;
  return !blocked?.(x, z);
}

// A car beside every second building of the old towns of Survival, along the wall with the
// door, a few metres out, so the doorway stays free. Its own random numbers: the rest of
// the world must not change because cars came.
export function parkCars(rng, buildings, seed, terrain, { share = 0.6, trees = undefined, blocked = null } = {}) {
  const list = Object.values(buildings), cars = [];
  const standing = trees === undefined ? generateTrees(seed, buildings) : trees || [];
  for (const b of list) {
    if (rng() > share) continue;
    const v = b.vox, door = v?.doors?.[0] || { axis: b.rot === 0 ? 'z' : 'x', side: b.rot === 0 ? 1 : -1 };
    const n = door.axis === 'z' ? { x: 0, z: door.side } : { x: door.side, z: 0 };
    const half = door.axis === 'z' ? b.size.d / 2 : b.size.w / 2, wide = door.axis === 'z' ? b.size.w / 2 : b.size.d / 2;
    for (let tries = 0; tries < 6; tries++) {
      const out = half + 3.6 + rng() * 2, side = (rng() < 0.5 ? -1 : 1) * (3.4 + rng() * Math.max(0.5, wide - 1.5));
      const x = b.pos.x + n.x * out + n.z * side, z = b.pos.z + n.z * out + n.x * side;
      const rot = Math.atan2(n.z, n.x) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.25; // along the wall
      if (!carFits(x, z, rot, { buildings: list, cars: cars.map((c) => c.car), trees: standing, blocked })) continue;
      const c = carContainer(b, b.containers.filter((k) => k.type === 'car').length, x, z, rot, Math.floor(rng() * CAR.LOOKS), seed, terrain);
      b.containers.push(c); cars.push(c);
      break;
    }
  }
  return cars;
}
