// Authoritative world: holds all state and advances the simulation each tick.

import {
  PLAYER,
  ZOMBIE,
  PROJECTILE,
  STRUCTURES,
  WEAPONS,
  WORLD,
} from '../shared/constants.js';
import { generateWorld, pointInBuilding } from '../shared/worldgen.js';
import {
  isBuildingSolidAt,
  carveBuilding,
  voxelsInSphere,
  voxelCellAt,
  isSolidVoxelAt,
  raycastVoxel,
  surfaceTopAt,
  spanBlocked,
  key as voxKey,
  localDims,
} from '../shared/voxel.js';
import { terrainHeight } from '../shared/terrain.js';
import { generateTrees, TREE } from '../shared/trees.js';
import { materialOf, durabilityOf } from '../shared/blocks.js';
import { V } from '../shared/voxel.js';
import { EXPLOSION } from '../shared/constants.js';
import { ITEMS, getItem, LOOT_TABLES } from '../shared/items.js';
import {
  CRAFT_RECIPES,
  BUILD_RECIPES,
  canAfford,
  payCost,
} from '../shared/recipes.js';
import { dist, dist2, applyDamage, weaponFor, meleeHit, closestTarget, tryMove } from './combat.js';
import { populateZombies, tickZombie } from './Zombie.js';
import {
  tickHuman,
  maybeSpawnWanderer,
  equippedWeaponId,
  ammoCount,
  consumeAmmo,
  addToBelt,
  makeHuman,
} from './Survivor.js';
import { updateSafety, tickMigration } from './safety.js';

let projSeq = 0;
let structSeq = 0;
let dropSeq = 0;

// Approx world-height of placed structures (for projectile/standing collision).
const STRUCT_HEIGHT = { wall: 2.2, gate: 2.4, tower: 3.0, bench: 1.0, garden: 0.3 };

export class World {
  constructor(seed = WORLD.SEED_DEFAULT) {
    const layout = generateWorld(seed);
    this.seed = layout.seed;
    this.cities = layout.cities;
    this.buildings = layout.buildings;
    this.globalInventory = {}; // materialId -> qty
    this.humans = new Map(); // id -> human (survivors + player bodies)
    this.zombies = new Map();
    this.structures = new Map();
    this.projectiles = new Map();
    this.droppedItems = new Map(); // id -> { id, itemId, qty, x, y, z }
    this.events = [];
    this.time = 0;
    this.dirty = true;

    // per-building: destroyed (broken) voxels + sparse block health for damaged ones
    for (const b of Object.values(this.buildings)) { b.destroyed = new Set(); b.health = new Map(); }

    // solid, destructible trees (deterministic) + a spatial bucket index
    this.trees = generateTrees(seed, this.buildings);
    this.destroyedTrees = new Set();
    this.digs = []; // RPG ground craters {x,z,r,depth}
    this.treeBuckets = new Map();
    for (const t of this.trees) {
      const k = `${Math.floor(t.x / 10)},${Math.floor(t.z / 10)}`;
      (this.treeBuckets.get(k) || this.treeBuckets.set(k, []).get(k)).push(t);
    }

    // Spawn zombies everywhere; one building per city kept guaranteed-safe for spawn-in.
    const safeIds = new Set(this.cities.map((c) => c.buildings[0]?.id).filter(Boolean));
    populateZombies(this, seed, safeIds);
    this.safeSpawnBuildings = [...safeIds];
  }

  // Debug: pre-place every buildable inside the first spawn building, plus
  // defensive towers just outside it. Idempotent (fixed ids), safe to re-run.
  placeDebugStructures() {
    const b = this.buildings[this.safeSpawnBuildings[0]];
    if (!b) return;
    const cx = b.pos.x;
    const cz = b.pos.z;
    const hw = b.size.w / 2;
    const hd = b.size.d / 2;
    const put = (id, type, x, z, buildingId) => {
      if (this.structures.has(id)) return;
      const def = STRUCTURES[type];
      this.structures.set(id, { id, type, x, z, rot: 0, hp: def?.health || 100, buildingId });
    };
    // The door is on the +z wall — keep that whole side clear so the player can
    // walk straight out. Interior demo items go in the back (-z) corners.
    put('dbg-bench', 'bench', cx - hw * 0.45, cz - hd * 0.4, b.id);
    put('dbg-wall', 'wall', cx + hw * 0.45, cz - hd * 0.4, b.id);
    // outside: the example garden + a gate + defensive towers (no building -> active)
    put('dbg-garden', 'garden', cx + hw + 4, cz, null);
    put('dbg-gate', 'gate', cx - hw - 4, cz, null);
    put('dbg-tower-1', 'tower', cx + hw + 4, cz - hd - 2, null);
    put('dbg-tower-2', 'tower', cx - hw - 4, cz - hd - 2, null);
    put('dbg-tower-3', 'tower', cx, cz - hd - 4, null);
    this.dirty = true;
  }

  // Debug: spawn a few recruited (faction) survivors near the first house so the
  // tower-garrison and death-indicator features are testable. Idempotent by name.
  spawnDebugSurvivors(n = 3) {
    const b = this.buildings[this.safeSpawnBuildings[0]];
    if (!b) return;
    const existing = new Set([...this.humans.values()].map((h) => h.name));
    for (let i = 1; i <= n; i++) {
      const name = `Wächter ${i}`;
      if (existing.has(name)) continue;
      makeHuman(this, {
        name,
        x: b.pos.x + (i - 2) * 2.5,
        z: b.pos.z + b.size.d / 2 + 4, // just outside the door
        faction: true,
        hp: PLAYER.MAX_HEALTH,
      });
    }
    this.dirty = true;
  }

  // Snapshot of a player's body for logging / bug reports.
  playerState(h) {
    if (!h) return null;
    const b = this.buildingAt(h.x, h.z);
    return {
      x: +h.x.toFixed(2), y: +(h.y || 0).toFixed(2), z: +h.z.toFixed(2),
      yaw: +(h.yaw || 0).toFixed(2), pitch: +(h.pitch || 0).toFixed(2),
      grounded: !!h.grounded, hp: Math.round(h.hp),
      equipped: equippedWeaponId(h) || 'fists',
      buildingId: b ? b.id : null,
      lastAction: h.lastAction || null,
    };
  }

  // Entities a player's weapons may damage: zombies + NPC humans (never other
  // player-controlled bodies). Used by melee, projectiles and explosions.
  weaponTargets() {
    const out = [];
    for (const z of this.zombies.values()) if (!z.dead) out.push(z);
    for (const h of this.humans.values()) if (!h.controller && !h.dead) out.push(h);
    return out;
  }

  // ---- helpers ----
  factionAndControlled() {
    const out = [];
    for (const h of this.humans.values()) {
      if (h.dead) continue;
      if (h.controller || h.faction) out.push(h);
    }
    return out;
  }

  addMaterial(id, qty) {
    this.globalInventory[id] = (this.globalInventory[id] || 0) + qty;
    this.dirty = true;
  }

  spawnProjectile(owner, weapon, origin, dir) {
    const id = `p${projSeq++}`;
    let ox, oy, oz, dx, dy, dz;
    if (origin && dir) {
      ox = origin.x; oy = origin.y; oz = origin.z;
      dx = dir.x; dy = dir.y; dz = dir.z;
    } else {
      // AI: aim from shooter toward its current target
      const t = this.zombies.get(owner.target);
      ox = owner.x; oy = 1.2; oz = owner.z;
      if (t) {
        dx = t.x - owner.x; dy = 0; dz = t.z - owner.z;
      } else {
        dx = Math.sin(owner.yaw); dy = 0; dz = Math.cos(owner.yaw);
      }
    }
    const len = Math.hypot(dx, dy, dz) || 1;
    const speed = weapon.projectileSpeed || 35;
    this.projectiles.set(id, {
      id,
      x: ox, y: oy, z: oz,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      vz: (dz / len) * speed,
      damage: weapon.damage,
      blockDamage: weapon.blockDamage || 0,
      explosive: !!weapon.explosive,
      ownerId: owner.id,
      life: PROJECTILE.LIFETIME,
      grounded: false,
    });
  }

  // ---- main tick ----
  tick(dt) {
    this.time += dt;
    // NOTE: events are NOT cleared here. They accumulate from both message
    // handlers (between ticks) and the simulation, and are cleared by the
    // network layer after each STATE broadcast (see index.js).

    maybeSpawnWanderer(this);

    const targets = this.factionAndControlled();

    // zombies (AI moves in 2D, then snap to the surface beneath them)
    for (const z of this.zombies.values()) { tickZombie(this, z, dt, targets); this.groundEntity(z); }

    // humans: player-controlled bodies run the 3D controller; AI snaps to ground.
    const spawnProj = (owner, weapon) => this.spawnProjectile(owner, weapon);
    for (const h of this.humans.values()) {
      if (h.controller) this.applyControlledInput(h, dt);
      else { tickHuman(this, h, dt, spawnProj); this.groundEntity(h); }
      if (h.attackCd > 0 && h.controller) h.attackCd -= dt;
    }

    // keep entities from overlapping (soft separation)
    this.separateEntities();

    // projectiles
    this.tickProjectiles(dt);

    // structures (towers fire, gardens produce)
    this.tickStructures(dt);

    // safety + migration
    const safetyChanged = updateSafety(this, dt);
    tickMigration(this, dt);
    if (safetyChanged.length) this.dirty = true;

    // health regen for humans standing in a safe building
    for (const h of this.humans.values()) {
      if (h.dead || h.hp >= h.maxHp) continue;
      if (this.time - h.lastDamage < PLAYER.REGEN_DELAY) continue;
      if (this.inSafeArea(h.x, h.z)) {
        h.hp = Math.min(h.maxHp, h.hp + PLAYER.REGEN_PER_SEC * dt);
      }
    }

    // reap dead zombies
    for (const [id, z] of this.zombies) {
      if (z.dead) {
        this.zombies.delete(id);
        this.events.push({ kind: 'zombieDie', x: +z.x.toFixed(2), y: +(z.y || 0).toFixed(2), z: +z.z.toFixed(2) });
        this.dirty = true;
      }
    }

    // dead humans handled by caller (needs connection rebind); flag them
    this.deadHumans = [];
    for (const h of this.humans.values()) {
      if (h.hp <= 0 && !h.dead) {
        h.dead = true;
        // free a tower this survivor was manning
        if (h.stationedStructure) {
          const t = this.structures.get(h.stationedStructure);
          if (t && t.garrison === h.id) t.garrison = null;
          h.stationedStructure = null;
        }
        this.events.push({ kind: 'humanDie', x: +h.x.toFixed(2), y: +(h.y || 0).toFixed(2), z: +h.z.toFixed(2), faction: !!h.faction, controlled: !!h.controller });
        this.deadHumans.push(h);
      }
    }
  }

  // Find the first impact along a projectile's path this tick. Returns
  // { x,y,z, zombie? } at the impact, or null if the path is clear.
  _projectileImpact(p, px, py, pz) {
    const sx = px - p.x, sy = py - p.y, sz = pz - p.z;
    const dist = Math.hypot(sx, sy, sz);
    const steps = Math.max(1, Math.ceil(dist / (0.5 * 0.5))); // sub-voxel marching
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const x = p.x + sx * t, y = p.y + sy * t, z = p.z + sz * t;
      // hit a zombie or NPC survivor (never the firer / other players)
      for (const e of this.weaponTargets()) {
        if (e.id === p.ownerId) continue;
        if (dist2(x, z, e.x, e.z) < 0.5 * 0.5 && y < (e.y ?? terrainHeight(e.x, e.z, this.seed, this.digs)) + 2.0) {
          return { x, y, z, victim: e };
        }
      }
      if (this.solidPointAt(x, y, z)) return { x, y, z }; // wall / structure / tree
      if (y <= terrainHeight(x, z, this.seed, this.digs) + 0.02) {
        return { x, y: terrainHeight(x, z, this.seed, this.digs), z }; // ground
      }
    }
    return null;
  }

  tickProjectiles(dt) {
    for (const [id, p] of this.projectiles) {
      if (p.grounded) {
        p.life -= dt;
        if (p.life <= 0) this.projectiles.delete(id);
        continue;
      }
      // integrate, but test the whole swept segment so fast rockets can't tunnel
      const nvy = p.vy - PROJECTILE.GRAVITY * dt;
      const nx = p.x + p.vx * dt;
      const ny = p.y + nvy * dt;
      const nz = p.z + p.vz * dt;
      p.life -= dt;

      const impact = this._projectileImpact(p, nx, ny, nz);

      if (p.explosive) {
        if (impact) {
          this.explode(impact.x, impact.y, impact.z);
          this.projectiles.delete(id);
          continue;
        }
      } else if (impact) {
        if (impact.victim) { applyDamage(impact.victim, p.damage); impact.victim.lastDamage = this.time; }
        this.events.push({ kind: 'arrowHit', x: impact.x, y: impact.y, z: impact.z });
        // stick an arrow that hit terrain/wall in place so it can be retrieved
        if (!impact.victim) {
          // chip the building block it hit (small block damage)
          if (p.blockDamage > 0) {
            const b = this.buildingAt(impact.x, impact.z);
            const cell = b && voxelCellAt(b, impact.x, impact.y, impact.z, b.destroyed);
            if (cell) this.damageBlock(b, cell.key, cell.type, p.blockDamage);
          }
          p.x = impact.x; p.y = impact.y + 0.05; p.z = impact.z;
          p.vx = p.vy = p.vz = 0;
          p.grounded = true;
          p.life = 30;
          continue;
        }
        this.projectiles.delete(id);
        continue;
      }

      // no impact: advance
      p.vy = nvy; p.x = nx; p.y = ny; p.z = nz;
      if (p.life <= 0) this.projectiles.delete(id);
    }
  }

  tickStructures(dt) {
    for (const s of this.structures.values()) {
      if (s.type === 'tower') {
        s.cooldown = (s.cooldown || 0) - dt;
        const def = STRUCTURES.tower;
        const zombies = [...this.zombies.values()];
        const target = closestTarget(s.x, s.z, zombies, def.range, (z) => !z.dead);
        if (target && s.cooldown <= 0) {
          applyDamage(target, def.damage);
          // a manned tower (garrisoned survivor) fires twice as fast
          s.cooldown = s.garrison ? def.cooldown * 0.5 : def.cooldown;
          this.events.push({ kind: 'towerFire', from: { x: s.x, z: s.z }, to: { x: target.x, z: target.z } });
        }
      } else if (s.type === 'garden') {
        s.timer = (s.timer || 0) + dt;
        const def = STRUCTURES.garden;
        const b = s.buildingId ? this.buildings[s.buildingId] : null;
        const safe = !b || b.safety === 'safe';
        // a tended garden (assigned survivor) produces twice as fast
        const interval = s.garrison ? def.tickInterval * 0.5 : def.tickInterval;
        if (safe && s.timer >= interval) {
          s.timer = 0;
          this.addMaterial('food', def.foodPerTick);
          this.events.push({ kind: 'gardenProduce', x: s.x, z: s.z });
        }
      }
    }
  }

  inSafeArea(x, z) {
    for (const b of Object.values(this.buildings)) {
      if (pointInBuilding(b, x, z)) return b.safety === 'safe';
    }
    return false; // outdoors is not "safe" for regen
  }

  buildingAt(x, z) {
    for (const b of Object.values(this.buildings)) {
      if (pointInBuilding(b, x, z)) return b;
    }
    return null;
  }

  // Nearest live tree whose trunk overlaps (x,z), or null.
  treeAt(x, z) {
    const cx = Math.floor(x / 10), cz = Math.floor(z / 10);
    const r2 = TREE.RADIUS * TREE.RADIUS;
    for (let bx = cx - 1; bx <= cx + 1; bx++) {
      for (let bz = cz - 1; bz <= cz + 1; bz++) {
        const bucket = this.treeBuckets.get(`${bx},${bz}`);
        if (!bucket) continue;
        for (const t of bucket) {
          if (this.destroyedTrees.has(t.id)) continue;
          const dx = x - t.x, dz = z - t.z;
          if (dx * dx + dz * dz <= r2) return t;
        }
      }
    }
    return null;
  }

  // Authoritative collision test: true if (x,z) is blocked by a wall voxel, a
  // solid placed structure, or a tree. Door gaps and carved holes read as open.
  isSolid(x, z) {
    const b = this.buildingAt(x, z);
    if (b && isBuildingSolidAt(b, x, z, b.destroyed)) return true;
    if (this.treeAt(x, z)) return true;
    for (const s of this.structures.values()) {
      if (s.type === 'garden') continue; // walkable
      const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - s.x) <= half && Math.abs(z - s.z) <= half) return true;
    }
    return false;
  }

  // 3D solidity test for projectiles: a building voxel at the point, or a placed
  // structure occupying that cell within its height.
  solidPointAt(x, y, z) {
    const b = this.buildingAt(x, z);
    if (b && isSolidVoxelAt(b, x, y, z, b.destroyed)) return true;
    const t = this.treeAt(x, z);
    if (t) {
      const base = terrainHeight(t.x, t.z, this.seed, this.digs);
      if (y >= base && y <= base + TREE.HEIGHT * t.scale) return true;
    }
    for (const s of this.structures.values()) {
      if (s.type === 'garden') continue;
      const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - s.x) > half || Math.abs(z - s.z) > half) continue;
      const base = terrainHeight(s.x, s.z, this.seed, this.digs);
      const h = STRUCT_HEIGHT[s.type] || 2;
      if (y >= base && y <= base + h) return true;
    }
    return false;
  }

  // Highest standable surface (terrain or building voxel top) at (x,z) that is
  // ≤ maxY. Used for landing/standing and step-up.
  supportHeight(x, z, maxY) {
    let top = terrainHeight(x, z, this.seed, this.digs);
    const b = this.buildingAt(x, z);
    if (b) {
      const bt = surfaceTopAt(b, x, z, b.destroyed, maxY);
      if (bt > top) top = bt;
    }
    return top;
  }

  // Does a solid voxel/structure occupy the vertical body span [yFeet,yHead] at (x,z)?
  solidSpan(x, z, yFeet, yHead) {
    const b = this.buildingAt(x, z);
    if (b && spanBlocked(b, x, z, b.destroyed, yFeet, yHead)) return true;
    const t = this.treeAt(x, z);
    if (t) {
      const base = terrainHeight(t.x, t.z, this.seed, this.digs);
      if (base < yHead && base + TREE.HEIGHT * t.scale > yFeet) return true;
    }
    for (const s of this.structures.values()) {
      if (s.type === 'garden') continue;
      const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - s.x) > half || Math.abs(z - s.z) > half) continue;
      const base = terrainHeight(s.x, s.z, this.seed, this.digs);
      const top = base + (STRUCT_HEIGHT[s.type] || 2);
      if (base < yHead && top > yFeet) return true;
    }
    return false;
  }

  // Push apart entities (humans + zombies) whose centers overlap, so they don't
  // merge into the same spot. One light relaxation pass per tick.
  separateEntities() {
    const ents = [];
    for (const z of this.zombies.values()) if (!z.dead) ents.push(z);
    for (const h of this.humans.values()) if (!h.dead) ents.push(h);
    const minDist = PLAYER.RADIUS * 2; // ~0.8 m
    const min2 = minDist * minDist;
    for (let i = 0; i < ents.length; i++) {
      for (let j = i + 1; j < ents.length; j++) {
        const a = ents[i], b = ents[j];
        let dx = b.x - a.x, dz = b.z - a.z;
        let d2 = dx * dx + dz * dz;
        if (d2 >= min2) continue;
        let d = Math.sqrt(d2) || 0.0001;
        if (d2 === 0) { dx = Math.random() - 0.5; dz = Math.random() - 0.5; d = Math.hypot(dx, dz) || 1; }
        const push = (minDist - d) / 2;
        const nx = dx / d, nz = dz / d;
        // don't shove anyone into a wall (skip the push for a side that would collide)
        if (!this.isSolid(a.x - nx * push, a.z - nz * push)) { a.x -= nx * push; a.z -= nz * push; }
        if (!this.isSolid(b.x + nx * push, b.z + nz * push)) { b.x += nx * push; b.z += nz * push; }
      }
    }
  }

  // Snap an AI/grounded entity onto the surface beneath it (no jumping/falling anim).
  groundEntity(e) {
    if (e.y === undefined) e.y = terrainHeight(e.x, e.z, this.seed, this.digs);
    e.y = this.supportHeight(e.x, e.z, e.y + PLAYER.STEP);
  }

  // RPG blast: damage building blocks (falloff), AoE-damage entities, dig the ground.
  explode(ex, ey, ez) {
    const { RADIUS, CARVE_RADIUS, DAMAGE, STRUCT_DAMAGE, BLOCK_DAMAGE } = EXPLOSION;
    const core = CARVE_RADIUS * 0.62; // inner radius that is punched clean through
    for (const b of Object.values(this.buildings)) {
      const reach = Math.max(b.size.w, b.size.d) / 2 + CARVE_RADIUS;
      if (dist2(ex, ez, b.pos.x, b.pos.z) > reach * reach) continue;
      voxelsInSphere(b, b.baseY, ex, ey, ez, CARVE_RADIUS, b.destroyed, ({ key: k, type, dist: d }) => {
        if (d <= core) {
          // inner core: blast clean through regardless of durability (visible hole)
          b.destroyed.add(k); b.health.delete(k); this.dirty = true;
        } else {
          // fringe: falloff damage — durable blocks may only crack
          this.damageBlock(b, k, type, BLOCK_DAMAGE * (1 - d / CARVE_RADIUS));
        }
      });
    }
    // dig a sloped crater into the ground if the blast was at/near ground level
    if (ey <= terrainHeight(ex, ez, this.seed, this.digs) + 1.2) {
      this.digGround(ex, ez, BLOCK_DAMAGE, CARVE_RADIUS);
    }
    // fell trees within the blast
    for (const t of this.trees) {
      if (this.destroyedTrees.has(t.id)) continue;
      if (dist2(ex, ez, t.x, t.z) <= RADIUS * RADIUS) { this.destroyedTrees.add(t.id); this.dirty = true; }
    }
    for (const z of this.zombies.values()) {
      if (z.dead) continue;
      const d = dist(ex, ez, z.x, z.z);
      if (d <= RADIUS) applyDamage(z, DAMAGE * (1 - d / RADIUS));
    }
    for (const h of this.humans.values()) {
      if (h.dead || h.controller) continue; // NPC survivors take blast; players don't
      const d = dist(ex, ez, h.x, h.z);
      if (d <= RADIUS) { applyDamage(h, DAMAGE * (1 - d / RADIUS)); h.lastDamage = this.time; }
    }
    for (const [id, s] of this.structures) {
      const d = dist(ex, ez, s.x, s.z);
      if (d <= RADIUS) {
        s.hp -= STRUCT_DAMAGE * (1 - d / RADIUS);
        if (s.hp <= 0) {
          if (s.garrison) { const g = this.humans.get(s.garrison); if (g) g.stationedStructure = null; }
          this.structures.delete(id);
          this.dirty = true;
        }
      }
    }
    this.events.push({ kind: 'explosion', x: ex, y: ey, z: ez, radius: RADIUS });
  }

  // ---- intent handlers (called from index.js with the controlling human) ----

  // Store the latest input; movement is integrated once per tick in applyControlledInput.
  handleInput(h, msg) {
    if (h.dead) return;
    h.input = msg.move ? { x: msg.move.x, z: msg.move.z } : { x: 0, z: 0 };
    h.sprint = !!msg.sprint;
    if (msg.jump) h.jump = true; // consumed next tick
    if (typeof msg.yaw === 'number') h.yaw = msg.yaw;
    if (typeof msg.pitch === 'number') h.pitch = msg.pitch;
  }

  // Full 3D player controller: y-aware horizontal collision with auto step-up,
  // gravity, jump, and landing/standing on terrain or voxel tops (roofs).
  applyControlledInput(h, dt) {
    // spawn on the FLOOR, not the roof: support at ~ground level, not the highest top
    if (h.y === undefined) {
      const ground = terrainHeight(h.x, h.z, this.seed, this.digs);
      h.y = this.supportHeight(h.x, h.z, ground + PLAYER.STEP);
    }
    const mv = h.input || { x: 0, z: 0 };
    const mlen = Math.hypot(mv.x, mv.z);
    if (mlen >= 0.01) {
      const speed = PLAYER.MOVE_SPEED * (h.sprint ? PLAYER.SPRINT_MULT : 1) * dt;
      const tx = h.x + (mv.x / mlen) * speed;
      const tz = h.z + (mv.z / mlen) * speed;
      this._moveHoriz(h, tx, h.z); // per-axis -> slide along walls
      this._moveHoriz(h, h.x, tz);
    }
    // jump
    if (h.jump && h.grounded) { h.vy = PLAYER.JUMP_SPEED; h.grounded = false; }
    h.jump = false;
    // gravity + vertical resolve
    h.vy = (h.vy || 0) - PROJECTILE.GRAVITY * dt;
    h.y += h.vy * dt;
    const support = this.supportHeight(h.x, h.z, h.y + PLAYER.STEP);
    if (h.y <= support) { h.y = support; h.vy = 0; h.grounded = true; } // land / step-up
    else h.grounded = false;
  }

  // Horizontal move allowed only if nothing solid blocks the body ABOVE step
  // height (low ledges are auto-stepped by the vertical resolve).
  _moveHoriz(h, tx, tz) {
    const feet = h.y + PLAYER.STEP;
    const head = h.y + PLAYER.HEIGHT;
    if (this.solidSpan(tx, tz, feet, head)) return; // wall blocks
    h.x = tx; h.z = tz;
  }

  handleAttack(h, msg) {
    if (h.dead || h.attackCd > 0) return;
    const wId = equippedWeaponId(h);
    const w = weaponFor(wId);
    if (w.type === 'ranged') {
      if (ammoCount(h, w.ammo) <= 0) {
        this.events.push({ kind: 'dryFire', target: h.id });
        h.lastAction = { kind: 'ranged', weapon: wId, result: 'dryFire' };
        return;
      }
      consumeAmmo(h, w.ammo, 1);
      this.spawnProjectile(h, w, msg.origin, msg.dir);
      h.attackCd = w.cooldown;
      h.lastAction = { kind: 'ranged', weapon: wId, result: `fired ${w.ammo}` };
      this.pushBeltUpdate(h);
    } else {
      // pickaxe (or any block-damaging tool): damage the aimed block / dig the ground
      if (w.dig && msg.origin && msg.dir) {
        const res = this._damageAimedBlock(msg.origin, msg.dir, w.digReach || 4, w.blockDamage || 0);
        h.lastAction = { kind: 'dig', weapon: wId, result: res || 'miss' };
        if (res) { h.attackCd = w.cooldown; return; }
      }
      const target = meleeHit(h.x, h.z, h.yaw, w, this.weaponTargets());
      if (target) {
        applyDamage(target, w.damage);
        target.lastDamage = this.time;
        this.events.push({ kind: 'meleeHit', x: target.x, z: target.z });
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: `hit ${target.id}` };
      } else if (w.blockDamage > 0 && msg.origin && msg.dir) {
        // no enemy in the swing: chip the building block you're aiming at (no
        // tree one-shots / no ground digging for general weapons)
        const res = this._damageAimedBlock(msg.origin, msg.dir, (w.range || 1.5) + 0.6, w.blockDamage, { tree: false, ground: false });
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: res || 'miss' };
      } else {
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: 'miss' };
      }
      this.events.push({ kind: 'swing', target: h.id });
      h.attackCd = w.cooldown;
    }
  }

  // Apply damage to a building voxel. Returns 'damaged' or 'broken'.
  damageBlock(b, k, type, dmg) {
    const max = durabilityOf(materialOf(type));
    const cur = (b.health.get(k) ?? max) - dmg;
    this.dirty = true;
    if (cur <= 0) { b.destroyed.add(k); b.health.delete(k); return 'broken'; }
    b.health.set(k, cur);
    return 'damaged';
  }

  // Erode the ground at (x,z): convert damage to depth and add a smooth dig brush
  // (merging into a nearby one so the list stays bounded). Falloff in terrainHeight
  // keeps the centre deeper than the edges → a sloped pit/crater.
  digGround(x, z, dmg, radius) {
    const dDepth = V * dmg / durabilityOf('earth');
    for (const d of this.digs) {
      if (dist2(x, z, d.x, d.z) < 0.36) {
        d.depth = Math.min(4, d.depth + dDepth);
        if (radius > d.r) d.r = radius;
        this.dirty = true;
        return 'ground';
      }
    }
    this.digs.push({ x: +x.toFixed(2), z: +z.toFixed(2), r: radius, depth: +dDepth.toFixed(3) });
    if (this.digs.length > 1500) this.digs.shift();
    this.dirty = true;
    return 'ground';
  }

  _groundRayHit(origin, dir, reach) {
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const ux = dir.x / len, uy = dir.y / len, uz = dir.z / len;
    for (let t = 0; t <= reach; t += V * 0.5) {
      const x = origin.x + ux * t, y = origin.y + uy * t, z = origin.z + uz * t;
      if (y <= terrainHeight(x, z, this.seed, this.digs) + 0.02) return { x, y, z };
    }
    return null;
  }

  _treeRayHit(origin, dir, reach) {
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const ux = dir.x / len, uy = dir.y / len, uz = dir.z / len;
    for (let t = 0; t <= reach; t += 0.25) {
      const x = origin.x + ux * t, y = origin.y + uy * t, z = origin.z + uz * t;
      const tree = this.treeAt(x, z);
      if (tree) {
        const base = terrainHeight(tree.x, tree.z, this.seed, this.digs);
        if (y >= base && y <= base + TREE.HEIGHT * tree.scale) return { id: tree.id, x: tree.x, y: base + 1, z: tree.z };
      }
    }
    return null;
  }

  // Damage the first thing along the aim ray: a building voxel (block damage), a
  // tree (felled), or the ground (earth dig). `opts` gates tree/ground so general
  // weapons only chip building blocks (the pickaxe digs everything). Returns a
  // result string or null.
  _damageAimedBlock(origin, dir, reach, blockDamage, opts = {}) {
    const { tree: allowTree = true, ground: allowGround = true } = opts;
    let bHit = null, bDist = Infinity, bBuilding = null;
    for (const b of Object.values(this.buildings)) {
      const rr = Math.max(b.size.w, b.size.d) / 2 + reach;
      if (dist2(origin.x, origin.z, b.pos.x, b.pos.z) > rr * rr) continue;
      const hit = raycastVoxel(b, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, reach, b.destroyed);
      if (hit) {
        const d = dist2(origin.x, origin.z, hit.x, hit.z);
        if (d < bDist) { bDist = d; bHit = hit; bBuilding = b; }
      }
    }
    const tree = allowTree ? this._treeRayHit(origin, dir, reach) : null;
    const tDist = tree ? dist2(origin.x, origin.z, tree.x, tree.z) : Infinity;
    const ground = allowGround ? this._groundRayHit(origin, dir, reach) : null;
    const gDist = ground ? dist2(origin.x, origin.z, ground.x, ground.z) : Infinity;

    const minD = Math.min(bDist, tDist, gDist);
    if (minD === Infinity) return null;
    if (minD === bDist) {
      const dims = localDims(bBuilding);
      const type = bHit.k === 0 ? 'floor' : bHit.k === dims.ny - 1 ? 'roof' : 'wall';
      const res = this.damageBlock(bBuilding, bHit.key, type, blockDamage);
      this.events.push({ kind: 'dig', x: bHit.x, y: bHit.y, z: bHit.z });
      return `${bBuilding.id}:${bHit.key}:${res}`;
    }
    if (minD === tDist) {
      this.destroyedTrees.add(tree.id);
      this.dirty = true;
      this.events.push({ kind: 'dig', x: tree.x, y: tree.y, z: tree.z });
      return `tree:${tree.id}`;
    }
    this.digGround(ground.x, ground.z, blockDamage, 0.7);
    this.events.push({ kind: 'dig', x: ground.x, y: ground.y, z: ground.z });
    return 'ground';
  }

  handleScavenge(h, msg) {
    if (h.dead) return;
    const b = this.buildings[msg.buildingId];
    if (!b) return;
    const c = b.containers.find((c) => c.id === msg.containerId);
    if (!c || c.looted) return;
    // range check against container world position
    const cw = this._containerWorld(b, c);
    if (dist2(h.x, h.z, cw.x, cw.z) > PLAYER.INTERACT_RANGE * PLAYER.INTERACT_RANGE * 1.5) return;
    c.looted = true;
    const loot = this._rollLoot(c.type);
    for (const [id, qty] of loot) this.addMaterial(id, qty);
    this.events.push({ kind: 'scavenge', containerId: c.id, loot, by: h.id });
    this.dirty = true;
    return { loot };
  }

  handleCraft(h, msg) {
    if (h.dead) return;
    const recipe = CRAFT_RECIPES[msg.recipeId];
    if (!recipe) return;
    if (recipe.requiresBench && !this._nearBench(h)) {
      this.events.push({ kind: 'needBench', target: h.id });
      return;
    }
    if (!canAfford(this.globalInventory, recipe.cost)) {
      this.events.push({ kind: 'cantAfford', recipe: msg.recipeId, target: h.id });
      return;
    }
    payCost(this.globalInventory, recipe.cost);
    const def = getItem(recipe.output.item);
    const leftover = addToBelt(h, recipe.output.item, recipe.output.qty, def);
    if (leftover > 0) this.addMaterial(recipe.output.item, leftover); // fallback (won't stack weapons in global but fine)
    this.events.push({ kind: 'craft', item: recipe.output.item, target: h.id });
    this.dirty = true;
    this.pushBeltUpdate(h);
  }

  handlePlace(h, msg) {
    if (h.dead) return;
    const recipe = BUILD_RECIPES[msg.recipeId];
    if (!recipe) return;
    // snap to the center of a voxel cell (matches the client ghost)
    const x = (Math.floor(msg.x / WORLD.GRID) + 0.5) * WORLD.GRID;
    const z = (Math.floor(msg.z / WORLD.GRID) + 0.5) * WORLD.GRID;
    // build anywhere on open ground; only reject cells already occupied by a wall
    // voxel or an existing structure.
    if (this.isSolid(x, z)) {
      this.events.push({ kind: 'placeBlocked', target: h.id });
      return;
    }
    const b = this.buildingAt(x, z); // may be null (outdoors)
    if (!canAfford(this.globalInventory, recipe.cost)) {
      this.events.push({ kind: 'cantAfford', recipe: msg.recipeId, target: h.id });
      return;
    }
    payCost(this.globalInventory, recipe.cost);
    const id = `s${structSeq++}`;
    const def = STRUCTURES[recipe.structure];
    this.structures.set(id, {
      id,
      type: recipe.structure,
      x,
      z,
      rot: msg.rot || 0,
      hp: def?.health || 100,
      buildingId: b ? b.id : null,
    });
    this.events.push({ kind: 'place', structure: recipe.structure, x, z });
    this.dirty = true;
  }

  handleBeltMove(h, msg) {
    if (h.dead) return;
    const { from, to } = msg;
    // zones: 'belt' (private) and 'global' (shared materials)
    if (from.zone === 'belt' && to.zone === 'belt') {
      const tmp = h.belt[from.index];
      h.belt[from.index] = h.belt[to.index];
      h.belt[to.index] = tmp;
    } else if (from.zone === 'global' && to.zone === 'belt') {
      // take a material stack from global into belt
      const id = from.id;
      const have = this.globalInventory[id] || 0;
      if (have <= 0) return;
      const def = getItem(id);
      const moveQty = Math.min(have, msg.qty || have);
      const leftover = addToBelt(h, id, moveQty, def);
      const moved = moveQty - leftover;
      this.globalInventory[id] -= moved;
      if (this.globalInventory[id] <= 0) delete this.globalInventory[id];
      this.dirty = true;
    } else if (from.zone === 'belt' && to.zone === 'global') {
      const slot = h.belt[from.index];
      if (!slot) return;
      // only materials/ammo go back to global; weapons can too (stored as count 1)
      this.addMaterial(slot.id, slot.qty);
      h.belt[from.index] = null;
      this.dirty = true;
    }
    this.pushBeltUpdate(h);
  }

  handleEquip(h, msg) {
    if (h.dead) return;
    if (msg.slot >= 0 && msg.slot < h.belt.length) {
      h.equipped = msg.slot;
    } else {
      h.equipped = -1;
    }
  }

  handlePickupArrow(h, msg) {
    const p = this.projectiles.get(msg.projectileId);
    if (!p || !p.grounded) return;
    if (dist2(h.x, h.z, p.x, p.z) > PROJECTILE.PICKUP_RANGE * PROJECTILE.PICKUP_RANGE) return;
    this.projectiles.delete(msg.projectileId);
    addToBelt(h, 'arrow', 1, getItem('arrow'));
    this.pushBeltUpdate(h);
    this.events.push({ kind: 'pickup', item: 'arrow', target: h.id });
  }

  // Drop an item from the belt or the global inventory into the world in front
  // of the player, where anyone can pick it up.
  handleDropItem(h, msg) {
    if (h.dead) return;
    const from = msg.from || {};
    let itemId = null, qty = 0;
    if (from.zone === 'belt') {
      const slot = h.belt[from.index];
      if (!slot) return;
      itemId = slot.id; qty = slot.qty;
      h.belt[from.index] = null;
      this.pushBeltUpdate(h);
    } else if (from.zone === 'global') {
      const have = this.globalInventory[from.id] || 0;
      if (have <= 0) return;
      itemId = from.id; qty = Math.min(have, from.qty || have);
      this.globalInventory[from.id] -= qty;
      if (this.globalInventory[from.id] <= 0) delete this.globalInventory[from.id];
    } else return;
    if (!getItem(itemId) || qty <= 0) return;
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const x = h.x + fx * 1.2, z = h.z + fz * 1.2;
    const y = terrainHeight(x, z, this.seed, this.digs) + 0.3;
    const id = `d${dropSeq++}`;
    this.droppedItems.set(id, { id, itemId, qty, x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2) });
    this.events.push({ kind: 'drop', item: itemId, x, z });
  }

  // Pick up a dropped world item (range-checked) into the belt (overflow → global).
  handlePickupItem(h, msg) {
    if (h.dead) return;
    const it = this.droppedItems.get(msg.id);
    if (!it) return;
    if (dist2(h.x, h.z, it.x, it.z) > (PLAYER.INTERACT_RANGE * 1.5) ** 2) return;
    const leftover = addToBelt(h, it.itemId, it.qty, getItem(it.itemId));
    if (leftover > 0) this.addMaterial(it.itemId, leftover);
    this.droppedItems.delete(msg.id);
    this.pushBeltUpdate(h);
    this.events.push({ kind: 'pickup', item: it.itemId, target: h.id });
  }

  // mark that this human's belt changed (index.js sends targeted inventory update)
  pushBeltUpdate(h) {
    if (!this._beltDirty) this._beltDirty = new Set();
    this._beltDirty.add(h.id);
  }

  // ---- private utils ----
  _containerWorld(b, c) {
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    return {
      x: b.pos.x + c.lx * cos - c.lz * sin,
      z: b.pos.z + c.lx * sin + c.lz * cos,
    };
  }

  _nearBench(h) {
    for (const s of this.structures.values()) {
      if (s.type === 'bench' && dist2(h.x, h.z, s.x, s.z) <= STRUCTURES.bench.craftRange ** 2) {
        return true;
      }
    }
    return false;
  }

  _rollLoot(type) {
    const table = LOOT_TABLES[type] || LOOT_TABLES.crate;
    const total = table.reduce((s, e) => s + e[3], 0);
    const rolls = 1 + Math.floor(Math.random() * 2);
    const out = [];
    for (let i = 0; i < rolls; i++) {
      let r = Math.random() * total;
      for (const [id, min, max, w] of table) {
        r -= w;
        if (r <= 0) {
          out.push([id, min + Math.floor(Math.random() * (max - min + 1))]);
          break;
        }
      }
    }
    return out;
  }

  // ---- serialization ----
  // Dynamic per-tick state (entities) sent to all clients.
  netState() {
    const players = [];
    for (const h of this.humans.values()) {
      players.push({
        id: h.id,
        name: h.username || h.name,
        x: +h.x.toFixed(2),
        y: +(h.y || 0).toFixed(2),
        z: +h.z.toFixed(2),
        yaw: +h.yaw.toFixed(2),
        hp: Math.round(h.hp),
        maxHp: h.maxHp,
        faction: h.faction,
        wandering: h.wandering,
        controlled: !!h.controller,
        stationed: h.stationedBuilding || null,
        tower: h.stationedStructure || null,
        weapon: equippedWeaponId(h) || 'fists',
        equipped: h.equipped, // belt slot index (for the owning client's HUD)
      });
    }
    const zombies = [];
    for (const z of this.zombies.values()) {
      zombies.push({ id: z.id, x: +z.x.toFixed(2), y: +(z.y || 0).toFixed(2), z: +z.z.toFixed(2), yaw: +(z.yaw || 0).toFixed(2), hp: Math.round(z.hp), state: z.state });
    }
    const projectiles = [];
    for (const p of this.projectiles.values()) {
      projectiles.push({
        id: p.id,
        x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
        vx: +p.vx.toFixed(2), vy: +p.vy.toFixed(2), vz: +p.vz.toFixed(2),
        grounded: p.grounded,
      });
    }
    return { players, zombies, projectiles, droppedItems: [...this.droppedItems.values()], events: this.events };
  }

  // Structural snapshot (buildings safety/looted + structures). Sent on change.
  // Per-block health as [key, fraction] (for crack rendering).
  _healthFracs(b) {
    if (!b.health.size) return [];
    const ny = localDims(b).ny;
    const out = [];
    for (const [k, hp] of b.health) {
      const kk = +k.split(',')[1];
      const type = kk === 0 ? 'floor' : kk === ny - 1 ? 'roof' : 'wall';
      out.push([k, +(hp / durabilityOf(materialOf(type))).toFixed(3)]);
    }
    return out;
  }

  netWorld() {
    const buildings = {};
    for (const b of Object.values(this.buildings)) {
      buildings[b.id] = {
        safety: b.safety,
        containers: b.containers.map((c) => ({ id: c.id, looted: c.looted })),
        destroyed: [...b.destroyed],
        health: this._healthFracs(b),
      };
    }
    const structures = [];
    for (const s of this.structures.values()) {
      structures.push({ id: s.id, type: s.type, x: s.x, z: s.z, rot: s.rot, hp: s.hp, garrison: s.garrison || null });
    }
    return { buildings, structures, destroyedTrees: [...this.destroyedTrees], digs: this.digs };
  }

  // Full layout (static) for the WELCOME message.
  netLayout() {
    return { seed: this.seed, cities: this.cities };
  }

  // ---- persistence ----
  snapshot() {
    const buildings = {};
    for (const b of Object.values(this.buildings)) {
      buildings[b.id] = {
        safety: b.safety,
        containers: b.containers.map((c) => ({ id: c.id, looted: c.looted })),
        destroyed: [...b.destroyed],
        health: [...b.health],
      };
    }
    const survivors = [];
    for (const h of this.humans.values()) {
      // persist faction survivors (not transient player controllers, not wanderers)
      if (h.faction && !h.controller) {
        survivors.push({
          id: h.id, name: h.name, x: h.x, z: h.z, hp: h.hp, maxHp: h.maxHp,
          stationedBuilding: h.stationedBuilding, belt: h.belt, faction: true,
        });
      }
    }
    return {
      seed: this.seed,
      globalInventory: this.globalInventory,
      buildings,
      structures: [...this.structures.values()],
      survivors,
      destroyedTrees: [...this.destroyedTrees],
      digs: this.digs,
    };
  }

  applySnapshot(snap) {
    if (!snap) return;
    this.globalInventory = snap.globalInventory || {};
    for (const [id, bs] of Object.entries(snap.buildings || {})) {
      const b = this.buildings[id];
      if (!b) continue;
      b.safety = bs.safety;
      for (const cs of bs.containers || []) {
        const c = b.containers.find((c) => c.id === cs.id);
        if (c) c.looted = cs.looted;
      }
      b.destroyed = new Set(bs.destroyed || []);
      b.health = new Map(bs.health || []);
    }
    this.structures = new Map();
    for (const s of snap.structures || []) {
      this.structures.set(s.id, s);
      const n = parseInt(String(s.id).slice(1), 10);
      if (!isNaN(n) && n >= structSeq) structSeq = n + 1;
    }
    this.destroyedTrees = new Set(snap.destroyedTrees || []);
    this.digs = snap.digs || [];
    // survivors restored in index.js (needs makeHuman wiring)
    this._restoreSurvivors = snap.survivors || [];
  }
}
