// Damage resolution shared by players, survivors and zombies.

import { WEAPONS } from '../shared/constants.js';

export function dist2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

export function dist(ax, az, bx, bz) {
  return Math.sqrt(dist2(ax, az, bx, bz));
}

// AI body collision radius. A center-point-only test let bodies embed a full
// radius into walls — zombie limbs poking through into the room ("zombies
// glitch through walls", and bites/LoS rays fired from inside the wall).
const BODY_R = 0.35;

// Is there room for a whole body (center + 4 cardinal edge points) at (x,z)?
export function bodyOpenAt(world, x, z) {
  return !world.isSolid(x, z) &&
    !world.isSolid(x + BODY_R, z) && !world.isSolid(x - BODY_R, z) &&
    !world.isSolid(x, z + BODY_R) && !world.isSolid(x, z - BODY_R);
}

// Move an entity toward (nx,nz) but slide along solid voxels: try the full move,
// then X-only, then Z-only. The whole body must fit at the destination — except
// when the CURRENT spot already violates that (e.g. entities persisted flush to
// a wall), where a plain center test lets them slide/escape instead of freezing.
export function tryMove(world, ent, nx, nz) {
  const open = bodyOpenAt(world, ent.x, ent.z)
    ? (x, z) => bodyOpenAt(world, x, z)
    : (x, z) => !world.isSolid(x, z);
  if (open(nx, nz)) { ent.x = nx; ent.z = nz; return; }
  if (open(nx, ent.z)) { ent.x = nx; return; }
  if (open(ent.x, nz)) { ent.z = nz; return; }
  // fully blocked: stay put
}

// Step an entity toward a target with collision + facing. Returns true on arrival.
export function moveToward(world, ent, tx, tz, speed, dt) {
  const dx = tx - ent.x;
  const dz = tz - ent.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) return true;
  ent.yaw = Math.atan2(dx, dz); // face travel direction
  const step = Math.min(speed * dt, d);
  tryMove(world, ent, ent.x + (dx / d) * step, ent.z + (dz / d) * step);
  return false;
}

// Resolve the weapon definition for an equipped item id (or 'fists' fallback).
export function weaponFor(itemId) {
  if (itemId && WEAPONS[itemId]) return WEAPONS[itemId];
  return WEAPONS.fists;
}

// Apply damage to a target entity that has .hp. Returns true if this hit was
// lethal. Does NOT set `dead` — the world tick's death scan owns that flag
// (humans must pass through deadHumans for corpse events + respawn/removal,
// and the scan skips anyone whose dead flag is already set).
export function applyDamage(target, amount) {
  target.hp -= amount;
  if (target.hp <= 0) {
    target.hp = 0;
    return true;
  }
  return false;
}

// Find the closest entity in `list` within `range` of (x,z) passing `filter`.
export function closestTarget(x, z, list, range, filter) {
  let best = null;
  let bestD = range * range;
  for (const e of list) {
    if (filter && !filter(e)) continue;
    const d = dist2(x, z, e.x, e.z);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

// Melee cone hit: returns the first zombie within weapon range along `dir` (normalized).
// Simple range + angle check (no obstacle occlusion to keep it light).
export function meleeHit(x, z, yaw, weapon, zombies) {
  const range = weapon.range;
  const cosHalf = Math.cos(Math.PI / 3); // 60° half-cone
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  let best = null;
  let bestD = range * range;
  for (const zmb of zombies) {
    if (zmb.dead || zmb.hp <= 0) continue;
    const dx = zmb.x - x;
    const dz = zmb.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > bestD) continue;
    const len = Math.sqrt(d2) || 1;
    const dot = (dx / len) * fx + (dz / len) * fz;
    if (dot >= cosHalf) {
      bestD = d2;
      best = zmb;
    }
  }
  return best;
}
