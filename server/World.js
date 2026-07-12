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
  V,
  BEDROCK_VY,
  vkey,
  parseVkey,
  cellOf,
  groundSupportY,
  makeVoxContext,
  buildingAtCell,
  buildingMaterialAt,
  voxelMaterialAt,
  solidVoxel,
  buildingBlockedAt,
  surfaceY,
  supportY,
  columnBlocked,
  raycastVoxel,
  forEachVoxelInSphere,
} from '../shared/voxel.js';
import { generateTrees, TREE } from '../shared/trees.js';
import { durabilityOf } from '../shared/blocks.js';
import { EXPLOSION, WATER } from '../shared/constants.js';
import { initWater, tickWater, activateAround } from './water.js';
import { ITEMS, getItem, LOOT_TABLES } from '../shared/items.js';
import { CRAFT_RECIPES, BUILD_RECIPES } from '../shared/recipes.js';
import { dist, dist2, applyDamage, weaponFor, meleeHit, closestTarget, tryMove, bodyOpenAt } from './combat.js';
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
const STRUCT_HEIGHT = { wall: 2.2, gate: 2.4, tower: 3.0, bench: 1.0, garden: 0.3, torch: 1.2 };
// Structure types you can walk through (not collidable).
const WALKABLE_STRUCT = new Set(['garden', 'torch']);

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

    // global voxel state: destroyed (broken) cells + sparse HP for damaged ones.
    // vctx holds `destroyed` BY REFERENCE — always mutate the Set in place.
    this.destroyed = new Set();
    this.voxHealth = new Map(); // vkey -> remaining hp
    this.vctx = makeVoxContext({ buildings: this.buildings, seed, destroyed: this.destroyed });

    // water: sparse fill-state cells + fluid sim bookkeeping. All cells start
    // active so the sim settles once at boot (also heals snapshot-made holes).
    this.water = initWater(this.vctx, seed); // vkey -> fill 1..WATER.MAX
    this.waterActive = new Set(this.water.keys());
    this.waterChanges = new Map(); // delta buffer drained by the net layer
    this._waterTick = 0;

    // solid, destructible trees (deterministic) + a spatial bucket index
    this.trees = generateTrees(seed, this.buildings);
    this.destroyedTrees = new Set();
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
    for (const z of this.zombies.values()) if (!z.dead && z.hp > 0) out.push(z);
    for (const h of this.humans.values()) if (!h.controller && !h.dead && h.hp > 0) out.push(h);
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
    // no dirty flag: the inventory has its own diff broadcast (index.js), and
    // netWorld doesn't serialize it — setting dirty here just re-sent the full
    // structural world (all buildings + destroyed voxels) on every material gain
  }

  // Add to a human's PRIVATE inventory (only synced to its owning connection).
  addPlayerMaterial(h, id, qty) {
    if (!h.inventory) h.inventory = {};
    h.inventory[id] = (h.inventory[id] || 0) + qty;
    this.pushBeltUpdate(h); // the targeted update carries belt + player inventory
  }

  // Recipe costs draw from the player's private inventory FIRST, then the
  // shared global stash — affordable whenever the combined amounts suffice.
  canAffordCombined(h, cost) {
    for (const [id, qty] of Object.entries(cost)) {
      if (((h.inventory?.[id] || 0) + (this.globalInventory[id] || 0)) < qty) return false;
    }
    return true;
  }

  payCostCombined(h, cost) {
    for (const [id, qty] of Object.entries(cost)) {
      let need = qty;
      const own = h.inventory?.[id] || 0;
      if (own > 0) {
        const take = Math.min(own, need);
        h.inventory[id] -= take;
        if (h.inventory[id] <= 0) delete h.inventory[id];
        need -= take;
      }
      if (need > 0) {
        this.globalInventory[id] = (this.globalInventory[id] || 0) - need;
        if (this.globalInventory[id] <= 0) delete this.globalInventory[id];
      }
    }
    this.pushBeltUpdate(h);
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
    // visual kind for the client: arrow | bullet | rocket | grenade
    const kind = weapon.explosive ? (weapon.ammo === 'grenade' ? 'grenade' : 'rocket')
      : (weapon.ammo === 'arrow' ? 'arrow' : 'bullet');
    this.projectiles.set(id, {
      id,
      kind,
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

    // water flow (budgeted cellular automaton over the active set)
    if (++this._waterTick % WATER.TICK_EVERY === 0) tickWater(this);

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

    // reap dead zombies (hp check: applyDamage no longer sets the dead flag)
    for (const [id, z] of this.zombies) {
      if (z.dead || z.hp <= 0) {
        this.zombies.delete(id);
        this.events.push({ kind: 'zombieDie', x: +z.x.toFixed(2), y: +(z.y || 0).toFixed(2), z: +z.z.toFixed(2) });
        // no dirty flag: zombies live in the per-tick STATE broadcast, not in
        // netWorld — flagging here re-sent the full structural world per kill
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
        if (dist2(x, z, e.x, e.z) < 0.5 * 0.5 && y < (e.y ?? surfaceY(this.vctx, e.x, e.z)) + 2.0) {
          return { x, y, z, victim: e };
        }
      }
      // wall / structure / tree / ground (terrain voxels are solid cells now)
      if (this.solidPointAt(x, y, z)) return { x, y, z };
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
        if (!impact.victim) {
          // chip the building block it hit (small block damage; terrain doesn't chip)
          if (p.blockDamage > 0) {
            const { gx, gy, gz } = cellOf(impact.x, impact.y, impact.z);
            const b = buildingAtCell(this.vctx, gx, gz);
            if (b && buildingMaterialAt(b, gx, gy, gz) && solidVoxel(this.vctx, gx, gy, gz)) {
              this.damageVoxel(gx, gy, gz, p.blockDamage);
            }
          }
          // only arrows stick in place for retrieval; bullets just stop
          if (p.kind === 'arrow') {
            p.x = impact.x; p.y = impact.y + 0.05; p.z = impact.z;
            p.vx = p.vy = p.vz = 0;
            p.grounded = true;
            p.life = 30;
          } else {
            this.projectiles.delete(id);
          }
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
        const target = closestTarget(s.x, s.z, zombies, def.range, (z) =>
          !z.dead && z.hp > 0 &&
          !this.losBlocked(s.x, groundSupportY(this.vctx, s.x, s.z) + 2.8, s.z, z.x, (z.y ?? 0) + 1.2, z.z));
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

  // Nearest live tree whose trunk overlaps (x,z), or null. The trunk radius
  // scales with the tree so big trees feel as solid as they look.
  treeAt(x, z) {
    const cx = Math.floor(x / 10), cz = Math.floor(z / 10);
    for (let bx = cx - 1; bx <= cx + 1; bx++) {
      for (let bz = cz - 1; bz <= cz + 1; bz++) {
        const bucket = this.treeBuckets.get(`${bx},${bz}`);
        if (!bucket) continue;
        for (const t of bucket) {
          if (this.destroyedTrees.has(t.id)) continue;
          const r = TREE.RADIUS * t.scale;
          const dx = x - t.x, dz = z - t.z;
          if (dx * dx + dz * dz <= r * r) return t;
        }
      }
    }
    return null;
  }

  // Authoritative collision test: true if (x,z) is blocked by a wall voxel, a
  // solid placed structure, or a tree. Door gaps and carved holes read as open.
  isSolid(x, z) {
    if (buildingBlockedAt(this.vctx, x, z)) return true;
    if (this.treeAt(x, z)) return true;
    for (const s of this.structures.values()) {
      if (WALKABLE_STRUCT.has(s.type)) continue; // walkable
      const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - s.x) <= half && Math.abs(z - s.z) <= half) return true;
    }
    return false;
  }

  // 3D solidity test for projectiles: a building voxel at the point, or a placed
  // structure occupying that cell within its height.
  solidPointAt(x, y, z) {
    const { gx, gy, gz } = cellOf(x, y, z);
    if (solidVoxel(this.vctx, gx, gy, gz)) return true;
    const t = this.treeAt(x, z);
    if (t) {
      const base = surfaceY(this.vctx, t.x, t.z);
      if (y >= base && y <= base + TREE.HEIGHT * t.scale) return true;
    }
    for (const s of this.structures.values()) {
      if (WALKABLE_STRUCT.has(s.type)) continue;
      const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - s.x) > half || Math.abs(z - s.z) > half) continue;
      const base = groundSupportY(this.vctx, s.x, s.z);
      const h = STRUCT_HEIGHT[s.type] || 2;
      if (y >= base && y <= base + h) return true;
    }
    return false;
  }

  // Highest standable voxel top (ground or roof/floor) at (x,z) that is ≤ maxY.
  // Used for landing/standing and step-up.
  supportHeight(x, z, maxY) {
    return supportY(this.vctx, x, z, maxY);
  }

  // World-Y top of the highest solid voxel at (x,z) (dig-aware ground level).
  surfaceY(x, z) {
    return surfaceY(this.vctx, x, z);
  }

  // Is the straight line between two body points blocked by a solid voxel?
  // Used so melee (zombies, players, survivors) and towers can't act through walls.
  losBlocked(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) return false;
    return !!raycastVoxel(this.vctx, ax, ay, az, dx, dy, dz, d);
  }

  // Does a solid voxel/structure occupy the vertical body span [yFeet,yHead] at (x,z)?
  solidSpan(x, z, yFeet, yHead) {
    if (columnBlocked(this.vctx, x, z, yFeet, yHead)) return true;
    const t = this.treeAt(x, z);
    if (t) {
      const base = surfaceY(this.vctx, t.x, t.z);
      if (base < yHead && base + TREE.HEIGHT * t.scale > yFeet) return true;
    }
    for (const s of this.structures.values()) {
      if (WALKABLE_STRUCT.has(s.type)) continue;
      const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - s.x) > half || Math.abs(z - s.z) > half) continue;
      const base = groundSupportY(this.vctx, s.x, s.z);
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
        // don't shove anyone into a wall: the whole body must fit at the pushed
        // spot, so separation can't creep a body half-into a wall face
        if (bodyOpenAt(this, a.x - nx * push, a.z - nz * push)) { a.x -= nx * push; a.z -= nz * push; }
        if (bodyOpenAt(this, b.x + nx * push, b.z + nz * push)) { b.x += nx * push; b.z += nz * push; }
      }
    }
  }

  // Snap an AI/grounded entity onto the surface beneath it (no jumping/falling anim).
  groundEntity(e) {
    // init at GROUND level (floor slab inside a building) — surfaceY would put
    // entities spawned on a footprint column onto the roof
    if (e.y === undefined) e.y = groundSupportY(this.vctx, e.x, e.z);
    const y = this.supportHeight(e.x, e.z, e.y + PLAYER.STEP);
    // only step UP if the body fits there — otherwise an entity overlapping a
    // wall column would ladder up the wall one voxel per tick to the roof
    if (y > e.y + 0.01 && this.solidSpan(e.x, e.z, y + 0.05, y + PLAYER.HEIGHT)) return;
    e.y = y;
  }

  // RPG blast: carve voxels (buildings + ground alike), AoE-damage entities.
  explode(ex, ey, ez) {
    const { RADIUS, CARVE_RADIUS, DAMAGE, STRUCT_DAMAGE, BLOCK_DAMAGE } = EXPLOSION;
    const core = CARVE_RADIUS * 0.62; // inner radius that is punched clean through
    forEachVoxelInSphere(this.vctx, ex, ey, ez, CARVE_RADIUS, ({ gx, gy, gz, dist: d }) => {
      if (d <= core) {
        // inner core: blast clean through regardless of durability (visible
        // hole; the bedrock dig cap still applies inside damageVoxel)
        this.damageVoxel(gx, gy, gz, Infinity);
      } else {
        // fringe: falloff damage — durable blocks may only crack
        this.damageVoxel(gx, gy, gz, BLOCK_DAMAGE * (1 - d / CARVE_RADIUS));
      }
    });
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
    if (h.y === undefined) h.y = groundSupportY(this.vctx, h.x, h.z);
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
  // height (low ledges are auto-stepped by the vertical resolve). The check is
  // done at a LEADING-EDGE point (body radius ahead in the movement direction),
  // not the center — otherwise the eye can touch a wall face and the camera's
  // near plane clips through it.
  _moveHoriz(h, tx, tz) {
    const feet = h.y + PLAYER.STEP;
    const head = h.y + PLAYER.HEIGHT;
    const R = 0.3; // body radius kept clear of walls (> camera near-plane reach)
    const lx = tx + Math.sign(tx - h.x) * R;
    const lz = tz + Math.sign(tz - h.z) * R;
    if (this.solidSpan(lx, lz, feet, head)) return; // wall blocks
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
      let target = meleeHit(h.x, h.z, h.yaw, w, this.weaponTargets());
      // walls block player melee too (no punching zombies through walls)
      if (target && this.losBlocked(
        h.x, (h.y ?? 0) + 1.4, h.z,
        target.x, (target.y ?? 0) + 1.2, target.z
      )) target = null;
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

  // Apply damage to the voxel at a global cell. Returns 'damaged', 'broken', or
  // null (no solid voxel there / indestructible bedrock at the dig cap).
  damageVoxel(gx, gy, gz, dmg) {
    const m = voxelMaterialAt(this.vctx, gx, gy, gz);
    if (!m) return null;
    const k = vkey(gx, gy, gz);
    if (this.destroyed.has(k)) return null;
    // dig cap: cells at/below the absolute bedrock level never break, so a
    // support floor always exists and tunnels bottom out at a constant depth
    if (gy <= BEDROCK_VY) return null;
    const cur = (this.voxHealth.get(k) ?? durabilityOf(m)) - dmg;
    this.dirty = true;
    if (cur <= 0) {
      this.destroyed.add(k);
      this.voxHealth.delete(k);
      activateAround(this, gx, gy, gz); // nearby water equalizes into the hole
      return 'broken';
    }
    this.voxHealth.set(k, cur);
    return 'damaged';
  }

  // A chasing zombie that can't reach its target gnaws whatever blocks the way:
  // a placed structure (wall/gate/bench/tower) or the building/terrain column
  // between it and the target. Voxel columns are eaten BOTTOM-UP through the
  // body rows — chewing only the ray-hit cell would leave knee-height voxels
  // that still block movement forever. Returns true if something was damaged
  // (the caller spends the attack cooldown on it).
  zombieChew(z, target) {
    const ay = (z.y ?? 0) + 1.1;
    let dx = target.x - z.x, dy = ((target.y ?? 0) + 1.1) - ay, dz = target.z - z.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    dx /= d; dy /= d; dz /= d;
    // placed structures first — march the bite ray through their collision boxes
    for (let t = 0.2; t <= ZOMBIE.CHEW_RANGE; t += 0.15) {
      const x = z.x + dx * t, y = ay + dy * t, zz = z.z + dz * t;
      for (const [id, s] of this.structures) {
        if (WALKABLE_STRUCT.has(s.type)) continue;
        const half = (s.type === 'wall' || s.type === 'gate') ? 0.35 : 0.7;
        if (Math.abs(x - s.x) > half || Math.abs(zz - s.z) > half) continue;
        const base = groundSupportY(this.vctx, s.x, s.z);
        if (y < base || y > base + (STRUCT_HEIGHT[s.type] || 2)) continue;
        s.hp -= ZOMBIE.BLOCK_DAMAGE;
        this.events.push({ kind: 'dig', x: s.x, y: base + 1, z: s.z });
        if (s.hp <= 0) {
          if (s.garrison) { const g = this.humans.get(s.garrison); if (g) g.stationedStructure = null; }
          this.structures.delete(id);
        }
        this.dirty = true;
        return true;
      }
    }
    const hit = raycastVoxel(this.vctx, z.x, ay, z.z, dx, dy, dz, ZOMBIE.CHEW_RANGE);
    if (!hit) return false;
    // lowest intact voxel of the blocking column within the body span
    const feetGy = Math.floor(((z.y ?? 0) + 0.05) / V);
    let gy = hit.gy;
    for (let k = feetGy; k <= feetGy + 3; k++) {
      if (solidVoxel(this.vctx, hit.gx, k, hit.gz)) { gy = k; break; }
    }
    const res = this.damageVoxel(hit.gx, gy, hit.gz, ZOMBIE.BLOCK_DAMAGE);
    if (!res) return false; // bedrock
    this.events.push({ kind: 'dig', x: (hit.gx + 0.5) * V, y: (gy + 0.5) * V, z: (hit.gz + 0.5) * V });
    return true;
  }

  _treeRayHit(origin, dir, reach) {
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const ux = dir.x / len, uy = dir.y / len, uz = dir.z / len;
    for (let t = 0; t <= reach; t += 0.25) {
      const x = origin.x + ux * t, y = origin.y + uy * t, z = origin.z + uz * t;
      const tree = this.treeAt(x, z);
      if (tree) {
        const base = surfaceY(this.vctx, tree.x, tree.z);
        if (y >= base && y <= base + TREE.HEIGHT * tree.scale) return { id: tree.id, x: tree.x, y: base + 1, z: tree.z };
      }
    }
    return null;
  }

  // Damage the first thing along the aim ray: a voxel (building block or earth)
  // or a tree (felled). `opts` gates tree felling and ground digging so general
  // weapons only chip building blocks (the pickaxe digs everything). Returns a
  // result string or null.
  _damageAimedBlock(origin, dir, reach, blockDamage, opts = {}) {
    const { tree: allowTree = true, ground: allowGround = true } = opts;
    const hit = raycastVoxel(this.vctx, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, reach);
    let buildingCell = false;
    if (hit) {
      const b = buildingAtCell(this.vctx, hit.gx, hit.gz);
      buildingCell = !!(b && buildingMaterialAt(b, hit.gx, hit.gy, hit.gz));
    }
    // a terrain hit counts only if this weapon may dig the ground
    const vDist = hit && (buildingCell || allowGround) ? dist2(origin.x, origin.z, hit.x, hit.z) : Infinity;
    const tree = allowTree ? this._treeRayHit(origin, dir, reach) : null;
    const tDist = tree ? dist2(origin.x, origin.z, tree.x, tree.z) : Infinity;

    const minD = Math.min(vDist, tDist);
    if (minD === Infinity) return null;
    if (minD === tDist) {
      this.destroyedTrees.add(tree.id);
      this.dirty = true;
      this.events.push({ kind: 'dig', x: tree.x, y: tree.y, z: tree.z });
      return `tree:${tree.id}`;
    }
    const res = this.damageVoxel(hit.gx, hit.gy, hit.gz, blockDamage);
    if (!res) return null; // bedrock at the dig cap
    this.events.push({ kind: 'dig', x: hit.x, y: hit.y, z: hit.z });
    return `${hit.vkey}:${res}`;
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
    // what you loot is YOURS — donate to the shared stash by dragging it over
    for (const [id, qty] of loot) this.addPlayerMaterial(h, id, qty);
    this.events.push({ kind: 'scavenge', containerId: c.id, loot, by: h.id });
    this.dirty = true; // container looted state lives in netWorld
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
    if (!this.canAffordCombined(h, recipe.cost)) {
      this.events.push({ kind: 'cantAfford', recipe: msg.recipeId, target: h.id });
      return;
    }
    this.payCostCombined(h, recipe.cost);
    const def = getItem(recipe.output.item);
    const leftover = addToBelt(h, recipe.output.item, recipe.output.qty, def);
    if (leftover > 0) this.addPlayerMaterial(h, recipe.output.item, leftover); // belt full -> your inventory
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
    if (!this.canAffordCombined(h, recipe.cost)) {
      this.events.push({ kind: 'cantAfford', recipe: msg.recipeId, target: h.id });
      return;
    }
    this.payCostCombined(h, recipe.cost);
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

  // Plant the equipped torch on the ground just in front of the player (first-
  // person placement, no build mode). Consumes one torch from the belt.
  handlePlaceTorch(h) {
    if (h.dead || h.attackCd > 0) return;
    const slot = h.belt[h.equipped];
    if (!slot || slot.id !== 'torch' || slot.qty <= 0) return;
    // a point ~1.2 m ahead along the facing, snapped to a voxel-cell center
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const x = (Math.floor((h.x + fx * 1.2) / WORLD.GRID) + 0.5) * WORLD.GRID;
    const z = (Math.floor((h.z + fz * 1.2) / WORLD.GRID) + 0.5) * WORLD.GRID;
    if (this.isSolid(x, z)) {
      this.events.push({ kind: 'placeBlocked', target: h.id });
      return;
    }
    consumeAmmo(h, 'torch', 1);
    const id = `s${structSeq++}`;
    const b = this.buildingAt(x, z);
    this.structures.set(id, {
      id, type: 'torch', x, z, rot: 0,
      hp: STRUCTURES.torch.health, buildingId: b ? b.id : null,
    });
    this.events.push({ kind: 'place', structure: 'torch', x, z });
    h.attackCd = 0.3; // debounce
    this.dirty = true;
    this.pushBeltUpdate(h);
  }

  handleBeltMove(h, msg) {
    if (h.dead) return;
    const { from, to } = msg;
    // zones: 'belt' (equip slots), 'player' (private map), 'global' (shared map).
    // Global changes need no dirty flag — index.js diff-broadcasts the global
    // inventory every tick; belt + player ride the targeted update below.
    const mapFor = (zone) => (zone === 'global' ? this.globalInventory
      : zone === 'player' ? (h.inventory = h.inventory || {}) : null);
    const fromMap = mapFor(from.zone);
    const toMap = mapFor(to.zone);
    if (from.zone === 'belt' && to.zone === 'belt') {
      const tmp = h.belt[from.index];
      h.belt[from.index] = h.belt[to.index];
      h.belt[to.index] = tmp;
    } else if (fromMap && to.zone === 'belt') {
      // take a stack from a map zone into the belt
      const id = from.id;
      const have = fromMap[id] || 0;
      if (have <= 0) return;
      const def = getItem(id);
      const moveQty = Math.min(have, msg.qty || have);
      const leftover = addToBelt(h, id, moveQty, def);
      const moved = moveQty - leftover;
      fromMap[id] -= moved;
      if (fromMap[id] <= 0) delete fromMap[id];
    } else if (from.zone === 'belt' && toMap) {
      const slot = h.belt[from.index];
      if (!slot) return;
      toMap[slot.id] = (toMap[slot.id] || 0) + slot.qty;
      h.belt[from.index] = null;
    } else if (fromMap && toMap && fromMap !== toMap) {
      // player <-> global transfer (donate / take back)
      const id = from.id;
      const have = fromMap[id] || 0;
      if (have <= 0) return;
      const moveQty = Math.min(have, msg.qty || have);
      fromMap[id] -= moveQty;
      if (fromMap[id] <= 0) delete fromMap[id];
      toMap[id] = (toMap[id] || 0) + moveQty;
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
    } else if (from.zone === 'player') {
      const have = h.inventory?.[from.id] || 0;
      if (have <= 0) return;
      itemId = from.id; qty = Math.min(have, from.qty || have);
      h.inventory[from.id] -= qty;
      if (h.inventory[from.id] <= 0) delete h.inventory[from.id];
      this.pushBeltUpdate(h);
    } else return;
    if (!getItem(itemId) || qty <= 0) return;
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const x = h.x + fx * 1.2, z = h.z + fz * 1.2;
    // support at the player's height so an indoor drop lands on the floor, not the roof
    const y = supportY(this.vctx, x, z, (h.y ?? 0) + PLAYER.STEP) + 0.3;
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
    if (leftover > 0) this.addPlayerMaterial(h, it.itemId, leftover); // belt full -> your inventory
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
        kind: p.kind || 'arrow',
        x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
        vx: +p.vx.toFixed(2), vy: +p.vy.toFixed(2), vz: +p.vz.toFixed(2),
        grounded: p.grounded,
      });
    }
    return { players, zombies, projectiles, droppedItems: [...this.droppedItems.values()], events: this.events };
  }

  // Structural snapshot (buildings safety/looted + structures + global voxels).
  // Sent on change. Damaged-voxel health as [vkey, fraction] (crack rendering).
  _voxHealthFracs() {
    const out = [];
    for (const [k, hp] of this.voxHealth) {
      const [gx, gy, gz] = parseVkey(k);
      const m = voxelMaterialAt(this.vctx, gx, gy, gz) || 'wood';
      out.push([k, +(hp / durabilityOf(m)).toFixed(3)]);
    }
    return out;
  }

  netWorld() {
    const buildings = {};
    for (const b of Object.values(this.buildings)) {
      buildings[b.id] = {
        safety: b.safety,
        containers: b.containers.map((c) => ({ id: c.id, looted: c.looted })),
      };
    }
    const structures = [];
    for (const s of this.structures.values()) {
      structures.push({ id: s.id, type: s.type, x: s.x, z: s.z, rot: s.rot, hp: s.hp, garrison: s.garrison || null });
    }
    return {
      buildings,
      structures,
      destroyedTrees: [...this.destroyedTrees],
      vox: { destroyed: [...this.destroyed], health: this._voxHealthFracs() },
    };
  }

  // Full layout (static) for the WELCOME message.
  netLayout() {
    return { seed: this.seed, cities: this.cities };
  }

  // Full water state ([[vkey, fill]]) — WELCOME only; runtime sync is deltas.
  netWater() {
    return [...this.water];
  }

  // ---- persistence ----
  snapshot() {
    const buildings = {};
    for (const b of Object.values(this.buildings)) {
      buildings[b.id] = {
        safety: b.safety,
        containers: b.containers.map((c) => ({ id: c.id, looted: c.looted })),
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
      voxDestroyed: [...this.destroyed],
      voxHealth: [...this.voxHealth],
      water: [...this.water],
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
    }
    // vctx references this.destroyed — refill in place, never replace the Set
    this.destroyed.clear();
    for (const k of snap.voxDestroyed || []) this.destroyed.add(k);
    this.voxHealth = new Map(snap.voxHealth || []);
    // older snapshots have no water field — keep the fresh deterministic init
    if (snap.water) {
      this.water = new Map(snap.water);
      this.waterActive = new Set(this.water.keys());
    }
    this.structures = new Map();
    for (const s of snap.structures || []) {
      this.structures.set(s.id, s);
      const n = parseInt(String(s.id).slice(1), 10);
      if (!isNaN(n) && n >= structSeq) structSeq = n + 1;
    }
    this.destroyedTrees = new Set(snap.destroyedTrees || []);
    // survivors restored in index.js (needs makeHuman wiring)
    this._restoreSurvivors = snap.survivors || [];
  }
}
