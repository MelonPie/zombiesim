// Damage resolution shared by players, survivors and zombies.

import { WEAPONS, LADDER } from '../shared/constants.js';
import { wade } from './swim.js';
import { rowsY } from '../shared/voxel.js';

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
// `crawl` uses the low body profile (fits through crawl-height wall holes), `y` is the
// height of its feet: without one, the ground floor is meant.
export function bodyOpenAt(world, x, z, crawl = false, y = undefined) {
  return !world.isSolid(x, z, crawl, false, y) &&
    !world.isSolid(x + BODY_R, z, crawl, false, y) && !world.isSolid(x - BODY_R, z, crawl, false, y) &&
    !world.isSolid(x, z + BODY_R, crawl, false, y) && !world.isSolid(x, z - BODY_R, crawl, false, y);
}

// The height of a body's feet for whoever counts rows: isSolid, bodyOpenAt, the panes (voxel.js).
export const rowsOf = (world, ent) => (ent.y === undefined || !world.vctx ? ent.y : rowsY(world.vctx, ent.x, ent.y, ent.z));

// Move an entity toward (nx,nz) but slide along solid voxels: try the full move,
// then X-only, then Z-only. The whole body must fit at the destination — except
// when the CURRENT spot already violates that (e.g. entities persisted flush to
// a wall), where a plain center test lets them slide/escape instead of freezing.
// A crawling entity (ent.crawl) collides with its low profile.
export function tryMove(world, ent, nx, nz) {
  const crawl = !!ent.crawl, y = rowsOf(world, ent);
  const open = bodyOpenAt(world, ent.x, ent.z, crawl, y)
    ? (x, z) => bodyOpenAt(world, x, z, crawl, y)
    : world.isSolid(ent.x, ent.z, crawl, false, y) && !world.isSolid(ent.x, ent.z, crawl, false, y, true)
      ? (x, z) => !world.isSolid(x, z, crawl, false, y, true) // in the cell of a pane: always out of it
      : (x, z) => !world.isSolid(x, z, crawl, false, y);
  if (open(nx, nz)) { ent.x = nx; ent.z = nz; return; }
  if (open(nx, ent.z)) { ent.x = nx; return; }
  if (open(ent.x, nz)) { ent.z = nz; return; }
  // fully blocked: stay put
}

// Step an entity toward a target with collision + facing, slower in water. Returns true on arrival.
export function moveToward(world, ent, tx, tz, speed, dt) {
  const dx = tx - ent.x;
  const dz = tz - ent.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) return true;
  ent.yaw = Math.atan2(dx, dz); // face travel direction
  const step = Math.min(speed * wade(world, ent) * dt, d);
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
// `push` (see pushFrom) is how hard the hit shoves a body it kills.
export function applyDamage(target, amount, push = null) {
  if (target.god || target.held || target.arriving) return false; // cheat menu; caught in a story's snare; still loading
  if (target.essential && target.hp <= amount) { target.hp = 1; target.knocked = true; return false; } // a story needs them: see StoryRunner.tick
  if (target.hp > 0 && target.hp <= amount) target.push = push;
  target.hp -= amount;
  if (target.climb && target.kind === 'zombie' && amount >= LADDER.SHAKE_OFF) target.climb = null; // loses its grip
  if (target.hp <= 0) {
    target.hp = 0;
    return true;
  }
  return false;
}

// The shove behind a hit, for the ragdoll its victim turns into: velocity in m/s along
// (dx, dz), harder for heavier damage, `h` metres above the victim's feet.
export function pushFrom(dx, dz, damage, h = 1.2) {
  const d = Math.hypot(dx, dz) || 1;
  const v = Math.min(5.5, 1.2 + damage * 0.085);
  const r = (n) => Math.round(n * 100) / 100;
  return { x: r((dx / d) * v), y: 0.4, z: r((dz / d) * v), h: r(h) };
}

// Find the closest entity in `list` within `range` of (x,z) passing `filter`. The filter is asked
// last: it may be a line of sight, which costs more the further away somebody is.
export function closestTarget(x, z, list, range, filter) {
  let best = null;
  let bestD = range * range;
  for (const e of list) {
    const d = dist2(x, z, e.x, e.z);
    if (d < bestD && (!filter || filter(e))) {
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
