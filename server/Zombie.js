// Zombie spawning + per-tick AI: wander, chase, attack, migrate.

import { ZOMBIE } from '../shared/constants.js';
import { makeRng } from '../shared/worldgen.js';
import { dist, dist2, applyDamage, moveToward } from './combat.js';

let zombieSeq = 0;

export function spawnZombie(world, buildingId, x, z) {
  const id = `z${zombieSeq++}`;
  const zmb = {
    id,
    kind: 'zombie',
    x,
    z,
    hp: ZOMBIE.MAX_HEALTH,
    buildingId,
    state: 'idle',
    target: null,
    attackCd: 0,
    wanderTimer: 0,
    wx: x,
    wz: z,
  };
  world.zombies.set(id, zmb);
  return zmb;
}

// Populate buildings with zombies based on a seed (skips a set of guaranteed-safe ones).
export function populateZombies(world, seed, safeBuildingIds = new Set()) {
  const rng = makeRng(seed ^ 0x9e3779b9);
  for (const b of Object.values(world.buildings)) {
    if (safeBuildingIds.has(b.id)) {
      b.safety = 'safe';
      continue;
    }
    const count = Math.floor(rng() * 4); // 0-3 zombies
    // world-aligned interior extents from the voxel descriptor (rot=π/2 swaps
    // w/d, so using size.w on world-x would drop spawns into the wall ring)
    const ex = Math.max(0.5, (b.vox.nx * 0.5) / 2 - 0.8);
    const ez = Math.max(0.5, (b.vox.nz * 0.5) / 2 - 0.8);
    for (let i = 0; i < count; i++) {
      const x = b.pos.x + (rng() - 0.5) * 2 * ex;
      const z = b.pos.z + (rng() - 0.5) * 2 * ez;
      spawnZombie(world, b.id, x, z);
    }
    if (count > 0) b.safety = 'unsafe';
  }
}

// Targets = living humans (players + faction survivors).
export function tickZombie(world, z, dt, humans) {
  if (z.dead || z.hp <= 0) return;
  if (z.attackCd > 0) z.attackCd -= dt;

  // acquire / refresh target
  let target = null;
  let bestD = ZOMBIE.AGGRO_RANGE * ZOMBIE.AGGRO_RANGE;
  for (const h of humans) {
    if (h.dead || h.hp <= 0) continue;
    const d = dist2(z.x, z.z, h.x, h.z);
    if (d < bestD) {
      bestD = d;
      target = h;
    }
  }

  if (target) {
    z.state = 'chase';
    z.target = target.id;
    const d = dist(z.x, z.z, target.x, target.z);
    z.yaw = Math.atan2(target.x - z.x, target.z - z.z); // face the target while chasing/attacking
    if (d <= ZOMBIE.ATTACK_RANGE) {
      // a wall between the two blocks the bite (no more hitting through walls)
      const blocked = world.losBlocked(
        z.x, (z.y ?? 0) + 1.2, z.z,
        target.x, (target.y ?? 0) + 1.2, target.z
      );
      if (z.attackCd <= 0) {
        if (!blocked) {
          applyDamage(target, ZOMBIE.ATTACK_DAMAGE);
          target.lastDamage = world.time;
          z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
          world.events.push({ kind: 'hit', x: target.x, z: target.z, target: target.id });
        } else if (world.zombieChew(z, target)) {
          // wall in the way: gnaw through it
          z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
        }
      }
    } else {
      const px = z.x, pz = z.z;
      moveToward(world, z, target.x, target.z, ZOMBIE.CHASE_SPEED, dt);
      // pressed against an obstacle (barely moved despite chasing): chew it
      const step = ZOMBIE.CHASE_SPEED * dt;
      const moved2 = (z.x - px) * (z.x - px) + (z.z - pz) * (z.z - pz);
      if (moved2 < step * step * 0.0625 && z.attackCd <= 0 && world.zombieChew(z, target)) {
        z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
      }
    }
    return;
  }

  // migration toward another building
  if (z.state === 'migrate' && z.migrateTo) {
    const arrived = moveToward(world, z, z.migrateTo.x, z.migrateTo.z, ZOMBIE.MOVE_SPEED, dt);
    if (arrived) {
      z.state = 'idle';
      z.migrateTo = null;
      z.wx = z.x;
      z.wz = z.z;
    }
    return;
  }

  // idle wander around home building
  z.state = 'idle';
  z.target = null;
  z.wanderTimer -= dt;
  const b = world.buildings[z.buildingId];
  if (z.wanderTimer <= 0 && b) {
    z.wx = b.pos.x + (Math.random() - 0.5) * b.size.w * 0.6;
    z.wz = b.pos.z + (Math.random() - 0.5) * b.size.d * 0.6;
    z.wanderTimer = 2 + Math.random() * 3;
  }
  moveToward(world, z, z.wx, z.wz, ZOMBIE.MOVE_SPEED * 0.5, dt);
}
