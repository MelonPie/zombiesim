// Player connection lifecycle: claiming a body on join, recruiting/stationing
// survivors, and rebinding to a new body on death.

import { PLAYER, MATERIALS, DEBUG } from '../shared/constants.js';
import { makeHuman, newBelt, addToBelt } from './Survivor.js';
import { getItem } from '../shared/items.js';
import { dist2 } from './combat.js';

// Pick a body for a newly connected browser:
//   1. take over an unclaimed faction survivor, else
//   2. spawn a fresh survivor in a guaranteed-safe building.
export function claimBody(world, connId) {
  for (const h of world.humans.values()) {
    if (h.faction && !h.controller && !h.dead) {
      h.controller = connId;
      return h;
    }
  }
  return spawnFreshBody(world, connId);
}

export function spawnFreshBody(world, connId) {
  // In debug, always spawn in the first house (where debug structures are placed).
  const safeId = DEBUG
    ? world.safeSpawnBuildings[0]
    : world.safeSpawnBuildings[Math.floor(Math.random() * world.safeSpawnBuildings.length)];
  const b = world.buildings[safeId];
  const x = b ? b.pos.x : 0;
  const z = b ? b.pos.z : 0;
  const h = makeHuman(world, {
    x, z,
    faction: true,
    hp: PLAYER.MAX_HEALTH,
    homeBuilding: safeId,
    belt: newBelt(),
  });
  h.controller = connId;
  return h;
}

// On death of a player's body: rebind the connection to another unclaimed body,
// or spawn a fresh one. Returns the new body.
export function rebindOnDeath(world, connId, deadHuman) {
  // free the dead body (it is removed from the world)
  world.humans.delete(deadHuman.id);
  // try an existing unclaimed faction survivor
  for (const h of world.humans.values()) {
    if (h.faction && !h.controller && !h.dead) {
      h.controller = connId;
      return h;
    }
  }
  return spawnFreshBody(world, connId);
}

// Debug: stock the shared inventory with all materials and put every weapon +
// ammo into the player's belt so everything is testable immediately.
export function grantDebugLoadout(world, h) {
  for (const m of MATERIALS) {
    world.globalInventory[m] = Math.max(world.globalInventory[m] || 0, 99);
  }
  for (const id of ['knuckles', 'bat', 'crossbow', 'rpg', 'pickaxe']) {
    if (!h.belt.some((s) => s && s.id === id)) addToBelt(h, id, 1, getItem(id));
  }
  addToBelt(h, 'arrow', 50, getItem('arrow'));
  addToBelt(h, 'rocket', 20, getItem('rocket'));
  world.dirty = true;
}

// Recruit a wandering survivor into the faction (interaction range checked).
export function recruit(world, h, survivorId) {
  const s = world.humans.get(survivorId);
  if (!s || !s.wandering || s.faction) return false;
  if (dist2(h.x, h.z, s.x, s.z) > PLAYER.INTERACT_RANGE * PLAYER.INTERACT_RANGE * 4) return false;
  s.wandering = false;
  s.faction = true;
  s.maxHp = PLAYER.MAX_HEALTH;
  world.events.push({ kind: 'recruit', survivorId, by: h.id });
  world.dirty = true;
  return true;
}

// Station a recruited survivor at a building so it auto-defends.
export function station(world, h, survivorId, buildingId) {
  const s = world.humans.get(survivorId);
  if (!s || !s.faction || s.controller) return false;
  const b = world.buildings[buildingId];
  if (!b) return false;
  s.stationedBuilding = buildingId;
  s.wx = b.pos.x;
  s.wz = b.pos.z;
  world.events.push({ kind: 'station', survivorId, buildingId });
  world.dirty = true;
  return true;
}

// Assign the first available faction survivor to a tower or garden (cap 1 each).
// "Available" = faction, not player-controlled, not already stationed at a structure.
const ASSIGNABLE = new Set(['tower', 'garden']);
export function assignStructure(world, h, structureId) {
  const st = world.structures.get(structureId);
  if (!st || !ASSIGNABLE.has(st.type) || st.garrison) return false;
  let survivor = null;
  for (const s of world.humans.values()) {
    if (s.faction && !s.controller && !s.dead && !s.stationedStructure) { survivor = s; break; }
  }
  if (!survivor) return false;
  st.garrison = survivor.id;
  survivor.stationedStructure = structureId;
  survivor.stationedBuilding = null; // a structure post overrides a building post
  survivor.wx = st.x;
  survivor.wz = st.z;
  world.events.push({ kind: 'garrison', structureId, survivorId: survivor.id, by: h.id });
  world.dirty = true;
  return true;
}

// Free a structure's assigned survivor.
export function unassignStructure(world, structureId) {
  const st = world.structures.get(structureId);
  if (!st || !st.garrison) return false;
  const s = world.humans.get(st.garrison);
  if (s) s.stationedStructure = null;
  st.garrison = null;
  world.events.push({ kind: 'ungarrison', structureId });
  world.dirty = true;
  return true;
}
