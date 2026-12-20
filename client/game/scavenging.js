import { PLAYER } from '@shared/constants.js';

// Finds the nearest container with something left in it within interaction range of the player.
export function nearestContainer(pos, worldView, range = PLAYER.INTERACT_RANGE) {
  let best = null;
  let bestD = range * range;
  for (const [cid, cp] of Object.entries(worldView.containerPositions)) {
    const bv = worldView.buildings[cp.buildingId];
    const cm = bv?.containers[cid];
    if (cm?.userData.empty) continue;
    const dx = pos.x - cp.x;
    const dz = pos.z - cp.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = { containerId: cid, buildingId: cp.buildingId, type: cp.type };
    }
  }
  return best;
}

// Nearest grounded arrow to retrieve.
export function nearestArrow(pos, entityView, range = 1.5) {
  let best = null;
  let bestD = range * range;
  for (const [id, m] of entityView.projectiles) {
    if (!m.userData.grounded) continue;
    const dx = pos.x - m.position.x;
    const dz = pos.z - m.position.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}
