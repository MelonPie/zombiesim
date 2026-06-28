// Building safe/unsafe state + zombie migration between buildings.

import { SAFETY } from '../shared/constants.js';
import { pointInBuilding } from '../shared/worldgen.js';

// Recompute occupancy: how many live zombies are inside each building.
// A building with >=1 zombie that dwells past UNSAFE_DWELL flips to 'unsafe'.
// A building with 0 zombies flips to 'safe'.
export function updateSafety(world, dt) {
  // reset per-building occupancy
  for (const b of Object.values(world.buildings)) {
    b._occ = 0;
  }
  for (const z of world.zombies.values()) {
    if (z.dead) continue;
    const b = world.buildings[z.buildingId];
    if (b && pointInBuilding(b, z.x, z.z)) b._occ++;
  }

  const changed = [];
  for (const b of Object.values(world.buildings)) {
    if (b._occ > 0) {
      // accumulate dwell time; flip to unsafe once threshold exceeded
      b._dwell = (b._dwell || 0) + dt;
      if (b.safety === 'safe' && b._dwell >= SAFETY.UNSAFE_DWELL) {
        b.safety = 'unsafe';
        changed.push(b.id);
      }
    } else {
      b._dwell = 0;
      if (b.safety === 'unsafe') {
        b.safety = 'safe';
        changed.push(b.id);
      }
    }
  }
  return changed;
}

// Periodically let zombies migrate toward a neighbouring building.
export function tickMigration(world, dt) {
  world._migrationTimer = (world._migrationTimer || 0) + dt;
  if (world._migrationTimer < SAFETY.MIGRATION_INTERVAL) return;
  world._migrationTimer = 0;

  const buildingList = Object.values(world.buildings);
  for (const z of world.zombies.values()) {
    if (z.dead || z.state === 'chase') continue;
    if (Math.random() > SAFETY.MIGRATION_CHANCE) continue;
    const here = world.buildings[z.buildingId];
    if (!here) continue;
    // pick a nearby building to wander toward
    let nearest = null;
    let nd = Infinity;
    for (const b of buildingList) {
      if (b.id === here.id) continue;
      const dx = b.pos.x - here.pos.x;
      const dz = b.pos.z - here.pos.z;
      const d = dx * dx + dz * dz;
      if (d < nd && d < 60 * 60) {
        nd = d;
        nearest = b;
      }
    }
    if (nearest) {
      z.buildingId = nearest.id;
      z.migrateTo = { x: nearest.pos.x, z: nearest.pos.z };
      z.state = 'migrate';
    }
  }
}
