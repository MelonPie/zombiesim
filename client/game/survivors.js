import { PLAYER, MEDKIT } from '@shared/constants.js';

// Nearest wandering (recruitable) survivor within range.
export function nearestRecruit(pos, entityView, localId, range = PLAYER.INTERACT_RANGE * 2) {
  return pickNearest(pos, entityView, localId, range, (e) => e.data.wandering && !e.data.faction);
}

// Nearest recruited survivor that can be stationed (faction, not player-controlled).
export function nearestStationable(pos, entityView, localId, range = PLAYER.INTERACT_RANGE * 2) {
  return pickNearest(pos, entityView, localId, range, (e) => e.data.faction && !e.data.controlled);
}

// The ally a medkit would be applied to: closest hurt faction survivor / player
// inside the same forward cone the server uses (World.healTarget) — this only
// drives the prompt, the server still picks the real target.
export function nearestHealable(pos, yaw, entityView, localId) {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const cosHalf = Math.cos(MEDKIT.CONE);
  let best = null;
  let bestD = MEDKIT.RANGE * MEDKIT.RANGE;
  for (const [id, e] of entityView.humans) {
    if (id === localId) continue;
    const d = e.data;
    if (!d || (!d.faction && !d.controlled)) continue;
    if (!(d.hp > 0) || d.hp >= d.maxHp) continue;
    const dx = e.group.position.x - pos.x;
    const dz = e.group.position.z - pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > bestD) continue;
    const len = Math.sqrt(d2) || 1;
    if ((dx / len) * fx + (dz / len) * fz < cosHalf) continue;
    bestD = d2;
    best = e;
  }
  return best;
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
