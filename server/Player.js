// Player connection lifecycle: claiming a body on join, recruiting/stationing
// survivors, and rebinding to a new body on death.

import { PLAYER, MATERIALS, DEBUG, HUNGER } from '../shared/constants.js';
import { makeHuman, newBelt, addToBelt, ammoCount } from './Survivor.js';
import { stashOf } from './stash.js';
import { getItem } from '../shared/items.js';
import { dist2, bodyOpenAt } from './combat.js';
import { inheritGear, strip } from './survivorGear.js';
import { stopFlying } from './fly.js';
import { freeCrew, forPost, adopt, ASSIGNABLE } from './stationed.js';
import { baseAt } from '../shared/bases.js';

// A player steps into a crew member's body: whatever it was told to do ends.
function takeOver(world, h, connId) {
  const post = h.stationedStructure && world.structures.get(h.stationedStructure);
  if (post) post.garrison = null;
  Object.assign(h, {
    controller: connId, order: null, stationedStructure: null, stationedBuilding: null, homeBase: null,
    talkTo: null, greetUntil: 0, helping: null, foe: null, fleeing: false, nav: null, bed: null,
  });
  delete h.by; // it is the player's body now
  world.searches.delete(h.id);
  if (world.opts.hunger) h.hunger = HUNGER.NEW_BODY;
  return h;
}

// Somebody joins the normal world: a body, bound to the belt, the inventory and the hunger of
// their account. The account's own objects, so changes persist; a crew member taken over adds
// what they carried.
export function joinWorld(world, connId, profile) {
  const newcomer = !profile.belt?.some(Boolean) && !Object.keys(profile.inventory || {}).length; // they begin in the hamlet
  const body = DEBUG ? spawnFreshBody(world, connId, newcomer) : claimBody(world, connId, newcomer);
  inheritGear({ belt: profile.belt, inventory: profile.inventory, squares: profile.squares }, body);
  if (world.opts.hunger) body.hunger = profile.hunger;
  return body;
}
// They leave: the body becomes crew that others can take over. The gear belongs to the account.
export function leaveBody(h, world) {
  if (h.fly) stopFlying(world, h, true);
  strip(h);
  h.controller = null;
  if (h.username) h.by = h.username; // whose it was: they belong together (#76)
  h.god = h.sated = h.arriving = false; // the cheats were the player's, not the body's
  h.hunger = h.air = undefined;
  h.stationedBuilding = h.stationedBuilding || h.homeBuilding || null;
}

// Pick a body for a newly connected browser:
//   1. take over an unclaimed faction survivor who belongs to no base, else
//   2. spawn a fresh survivor in a guaranteed-safe building.
export function claimBody(world, connId, newcomer = false) {
  const h = freeCrew(world);
  if (h) return takeOver(world, h, connId);
  return spawnFreshBody(world, connId, newcomer);
}

// In one of the houses kept safe; `first`: in the first of them, in the hamlet.
export function spawnFreshBody(world, connId, first = false) {
  const safeId = first
    ? world.safeSpawnBuildings[0]
    : world.safeSpawnBuildings[Math.floor(Math.random() * world.safeSpawnBuildings.length)];
  const b = world.buildings[safeId];
  // the middle of a house with rooms may be a wall
  const [x, z] = b?.spots?.find(([p, q]) => bodyOpenAt(world, p, q)) || (b ? [b.pos.x, b.pos.z] : [0, 0]);
  const h = makeHuman(world, {
    x, z,
    faction: true,
    hp: PLAYER.MAX_HEALTH,
    homeBuilding: safeId,
    belt: newBelt(),
  });
  h.controller = connId;
  if (world.opts.hunger) h.hunger = HUNGER.NEW_BODY;
  return h;
}

// Horde-arena body: fresh belt with a fixed starter kit, spawned inside the
// fortress. Never bound to account belts/inventories — the arena is
// self-contained (deliberately NOT the debug loadout; waves assume this kit).
export function spawnHordeBody(world, connId) {
  const b = world.buildings[world.safeSpawnBuildings[0]];
  const x = (b ? b.pos.x : 0) + (Math.random() - 0.5) * 4;
  const z = (b ? b.pos.z : 0) + (Math.random() - 0.5) * 4;
  const h = makeHuman(world, {
    x, z,
    faction: true,
    hp: PLAYER.MAX_HEALTH,
    homeBuilding: b ? b.id : null,
    belt: newBelt(),
  });
  h.controller = connId;
  addToBelt(h, 'pistol', 1, getItem('pistol'));
  addToBelt(h, 'bullet', 48, getItem('bullet'));
  addToBelt(h, 'bat', 1, getItem('bat'));
  addToBelt(h, 'pickaxe', 1, getItem('pickaxe'));
  addToBelt(h, 'torch', 2, getItem('torch'));
  return h;
}

// On death of a player's body: rebind the connection to another unclaimed body,
// or spawn a fresh one. Returns the new body.
export function rebindOnDeath(world, connId, deadHuman) {
  // free the dead body (it is removed from the world)
  world.humans.delete(deadHuman.id);
  const h = freeCrew(world);
  if (h) return takeOver(world, h, connId);
  return spawnFreshBody(world, connId);
}

// The starting gear of the Romero menu (cheats.js): every weapon with ammunition on the belt, and 99 of each
// material. With bases (Survival) all of it goes to the player and only fills up what they carry; else the
// materials go to the stash of the world.
export function grantDebugLoadout(world, h) {
  const own = !!world.opts.bases, give = (id, most) => {
    if (own) { const n = most - ammoCount(h, id); if (n > 0) world.addPlayerMaterial(h, id, n); return; }
    const stash = stashOf(world, h), n = most - stash.count(id);
    if (n > 0) stash.put(id, n);
  };
  // belt (8 slots): the new guns READY TO FIRE (ammo must be in the belt),
  // plus pickaxe/rpg and a stack of torches; crossbow/bat/arrows wait in the grid
  const toBelt = (id, n) => {
    const some = own ? n - ammoCount(h, id) : n;
    if (!(some > 0)) return;
    const left = addToBelt(h, id, some, getItem(id));
    if (own && left > 0) world.addPlayerMaterial(h, id, left);
  };
  for (const id of ['pistol', 'rifle', 'pickaxe', 'rpg']) if (!h.belt.some((s) => s?.id === id)) toBelt(id, 1);
  if (!h.belt.some((s) => s?.id === 'torch')) toBelt('torch', 5);
  toBelt('bullet', 60); toBelt('grenade', 5); toBelt('rocket', 20);
  for (const m of MATERIALS) if (m !== 'food') give(m, 99); // one has to find something to eat
  for (const [id, n] of [['crossbow', 1], ['arrow', 50], ['knuckles', 1], ['bat', 1], ['flashlight', 1], ['medkit', 3]]) give(id, n);
  world.dirty = true;
}

// Recruit a wandering survivor into the faction (interaction range checked).
export function recruit(world, h, survivorId) {
  const s = world.humans.get(survivorId);
  if (!s || !s.wandering || s.faction) return false;
  if (dist2(h.x, h.z, s.x, s.z) > PLAYER.INTERACT_RANGE * PLAYER.INTERACT_RANGE * 4 || !world.atHand(h, s.y ?? 0)) return false;
  s.wandering = false;
  s.faction = true;
  if (h.username) s.by = h.username; // who recruited them (#76)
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
  s.order = s.homeBase = null; // a post replaces whatever they were told before
  s.stationedBuilding = buildingId;
  s.wx = b.pos.x;
  s.wz = b.pos.z;
  world.events.push({ kind: 'station', survivorId, buildingId });
  world.dirty = true;
  return true;
}

// Assign a faction survivor to a tower or garden (cap 1 each); `forPost` says whom.
export function assignStructure(world, h, structureId) {
  const st = world.structures.get(structureId);
  if (!st || !ASSIGNABLE.has(st.type) || st.garrison) return false;
  const survivor = forPost(world, st);
  if (!survivor) return false;
  st.garrison = survivor.id;
  survivor.order = null;
  survivor.stationedStructure = structureId;
  survivor.stationedBuilding = null; // a structure post overrides a building post
  survivor.wx = st.x;
  survivor.wz = st.z;
  adopt(world, baseAt(world.structures.values(), st.x, st.z));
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
