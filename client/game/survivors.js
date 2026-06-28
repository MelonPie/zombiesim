import { PLAYER } from '@shared/constants.js';

// Nearest wandering (recruitable) survivor within range.
export function nearestRecruit(pos, entityView, localId, range = PLAYER.INTERACT_RANGE * 2) {
  return pickNearest(pos, entityView, localId, range, (e) => e.data.wandering && !e.data.faction);
}

// Nearest recruited survivor that can be stationed (faction, not player-controlled).
export function nearestStationable(pos, entityView, localId, range = PLAYER.INTERACT_RANGE * 2) {
  return pickNearest(pos, entityView, localId, range, (e) => e.data.faction && !e.data.controlled);
}

function pickNearest(pos, entityView, localId, range, filter) {
  let best = null;
  let bestD = range * range;
  for (const [id, e] of entityView.humans) {
    if (id === localId) continue;
    if (!filter(e)) continue;
    const dx = pos.x - e.group.position.x;
    const dz = pos.z - e.group.position.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}
