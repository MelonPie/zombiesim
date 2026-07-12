// Human entities: wandering survivors, recruited faction survivors, and
// player-controlled bodies. AI handles auto-combat when stationed.

import { SURVIVOR, PLAYER, WEAPONS } from '../shared/constants.js';
import { makeRng } from '../shared/worldgen.js';
import { dist, closestTarget, applyDamage, moveToward } from './combat.js';

let humanSeq = 0;
const FIRST_NAMES = ['Klaus', 'Greta', 'Hans', 'Ingrid', 'Lukas', 'Anna', 'Otto', 'Petra', 'Max', 'Heidi'];

export function makeHuman(world, opts = {}) {
  const id = `h${humanSeq++}`;
  const rng = makeRng((world.seed ^ humanSeq) >>> 0);
  const h = {
    id,
    kind: 'human',
    name: opts.name || FIRST_NAMES[Math.floor(rng() * FIRST_NAMES.length)],
    x: opts.x || 0,
    z: opts.z || 0,
    yaw: 0,
    pitch: 0,
    hp: opts.hp || (opts.faction ? PLAYER.MAX_HEALTH : SURVIVOR.MAX_HEALTH),
    maxHp: opts.faction ? PLAYER.MAX_HEALTH : SURVIVOR.MAX_HEALTH,
    controller: null,
    faction: !!opts.faction, // part of the player team
    wandering: !!opts.wandering, // free survivor that can be recruited
    stationedBuilding: opts.stationedBuilding || null,
    belt: opts.belt || newBelt(),
    inventory: opts.inventory || {}, // private id->qty store (only synced to the owner)
    equipped: -1,
    attackCd: 0,
    lastDamage: -999,
    target: null,
    wanderTimer: 0,
    wx: opts.x || 0,
    wz: opts.z || 0,
    homeBuilding: opts.homeBuilding || null,
  };
  world.humans.set(id, h);
  return h;
}

export function newBelt() {
  return new Array(PLAYER.BELT_SLOTS).fill(null);
}

// The weapon item id currently equipped (or null -> fists).
export function equippedWeaponId(h) {
  if (h.equipped < 0) return null;
  const slot = h.belt[h.equipped];
  if (slot && WEAPONS[slot.id]) return slot.id;
  return null;
}

// Count ammo of a type in the belt.
export function ammoCount(h, ammoId) {
  let n = 0;
  for (const s of h.belt) if (s && s.id === ammoId) n += s.qty;
  return n;
}

export function consumeAmmo(h, ammoId, qty = 1) {
  for (const s of h.belt) {
    if (s && s.id === ammoId) {
      const take = Math.min(s.qty, qty);
      s.qty -= take;
      qty -= take;
      if (s.qty <= 0) {
        const i = h.belt.indexOf(s);
        h.belt[i] = null;
      }
      if (qty <= 0) return true;
    }
  }
  return qty <= 0;
}

// Add an item to the belt (stacking where possible). Returns leftover qty that didn't fit.
export function addToBelt(h, itemId, qty, itemDef) {
  const maxStack = itemDef?.stack || 1;
  // stack into existing
  for (const s of h.belt) {
    if (s && s.id === itemId && s.qty < maxStack) {
      const add = Math.min(maxStack - s.qty, qty);
      s.qty += add;
      qty -= add;
      if (qty <= 0) return 0;
    }
  }
  // empty slots
  for (let i = 0; i < h.belt.length; i++) {
    if (!h.belt[i]) {
      const add = Math.min(maxStack, qty);
      h.belt[i] = { id: itemId, qty: add };
      qty -= add;
      if (qty <= 0) return 0;
    }
  }
  return qty;
}


// AI for non-player-controlled humans.
export function tickHuman(world, h, dt, spawnProjectile) {
  if (h.dead || h.hp <= 0 || h.controller) return; // player-controlled bodies are driven by input
  if (h.attackCd > 0) h.attackCd -= dt;

  // Faction survivors posted at a tower or building auto-engage nearby zombies.
  if (h.faction && (h.stationedStructure || h.stationedBuilding)) {
    // resolve the post anchor (tower position takes precedence over building)
    let anchor = null;
    if (h.stationedStructure) {
      const t = world.structures.get(h.stationedStructure);
      if (t) anchor = { x: t.x, z: t.z };
      else h.stationedStructure = null;
    }
    if (!anchor && h.stationedBuilding) {
      const b = world.buildings[h.stationedBuilding];
      if (b) anchor = { x: b.pos.x, z: b.pos.z };
    }
    const zombies = [...world.zombies.values()];
    const target = closestTarget(h.x, h.z, zombies, SURVIVOR.ENGAGE_RANGE, (z) => !z.dead && z.hp > 0);
    if (target) {
      h.target = target.id;
      const wId = equippedWeaponId(h);
      const w = wId ? WEAPONS[wId] : WEAPONS.fists;
      const d = dist(h.x, h.z, target.x, target.z);
      h.yaw = Math.atan2(target.x - h.x, target.z - h.z);
      if (w.type === 'ranged' && ammoCount(h, w.ammo) > 0) {
        if (h.attackCd <= 0 && d <= w.range) {
          consumeAmmo(h, w.ammo, 1);
          spawnProjectile(h, w);
          h.attackCd = w.cooldown;
        }
      } else {
        // melee: close in then swing (walls block the swing)
        if (d <= w.range) {
          const blocked = world.losBlocked(
            h.x, (h.y ?? 0) + 1.2, h.z,
            target.x, (target.y ?? 0) + 1.2, target.z
          );
          if (!blocked && h.attackCd <= 0) {
            applyDamage(target, w.damage);
            world.events.push({ kind: 'meleeHit', x: target.x, z: target.z });
            h.attackCd = w.cooldown;
          }
        } else {
          moveToward(world, h, target.x, target.z, SURVIVOR.MOVE_SPEED, dt);
        }
      }
      return;
    }
    // no target: return toward the post
    if (anchor) {
      const dx = anchor.x - h.x;
      const dz = anchor.z - h.z;
      if (dx * dx + dz * dz > 4) moveToward(world, h, anchor.x, anchor.z, SURVIVOR.MOVE_SPEED, dt);
      return;
    }
  }

  // Wandering survivors roam slowly.
  h.wanderTimer -= dt;
  if (h.wanderTimer <= 0) {
    h.wx = h.x + (Math.random() - 0.5) * 20;
    h.wz = h.z + (Math.random() - 0.5) * 20;
    h.wanderTimer = 3 + Math.random() * 4;
  }
  moveToward(world, h, h.wx, h.wz, SURVIVOR.MOVE_SPEED * 0.5, dt);
}

// Spawn a wandering survivor near a random city if below the cap.
export function maybeSpawnWanderer(world) {
  const wanderers = [...world.humans.values()].filter((h) => h.wandering && !h.controller);
  if (wanderers.length >= SURVIVOR.MAX_WANDERING) return;
  if (Math.random() > SURVIVOR.WANDER_SPAWN_CHANCE) return;
  const city = world.cities[Math.floor(Math.random() * world.cities.length)];
  makeHuman(world, {
    x: city.center.x + (Math.random() - 0.5) * 60,
    z: city.center.z + (Math.random() - 0.5) * 60,
    wandering: true,
    faction: false,
  });
}
