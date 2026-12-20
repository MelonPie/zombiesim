// Deterministic tree placement, shared by server (collision/destruction) and
// client (rendering) so both agree. Trees are solid, destructible obstacles.

import { makeRng, pointInBuilding } from './worldgen.js';

export const TREE = {
  RADIUS: 0.35, // trunk collision radius (m) at scale 1 — a little more than the pine's visible trunk
  HEIGHT: 5.0, // trunk+foliage collision height (m) at scale 1
  COUNT: 600,
  HALF: 300, // half-extent of the scatter area
  CENTER: { x: 110, z: 130 },
};

// Returns [{ id, x, z, scale }]. Skips positions inside building footprints.
export function generateTrees(seed, buildings) {
  const rng = makeRng((seed ^ 0x7a11ee) >>> 0);
  const list = buildings ? Object.values(buildings) : [];
  const inside = (x, z) => list.some((b) => pointInBuilding(b, x, z));
  const trees = [];
  for (let i = 0; i < TREE.COUNT; i++) {
    const x = TREE.CENTER.x + (rng() * 2 - 1) * TREE.HALF;
    const z = TREE.CENTER.z + (rng() * 2 - 1) * TREE.HALF;
    const scale = 0.7 + rng() * 0.8;
    if (inside(x, z)) continue;
    trees.push({ id: `t${i}`, x, z, scale });
  }
  return trees;
}
