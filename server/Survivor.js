// Human entities: wandering survivors, recruited faction survivors, and
// player-controlled bodies. What the ones without a player do is in survivorAI.js.

import { SURVIVOR, PLAYER, WEAPONS } from '../shared/constants.js';
import { getItem } from '../shared/items.js';
import { makeRng } from '../shared/worldgen.js';
import { streetNodes } from '../shared/lanes.js';
import { bodyOpenAt } from './combat.js';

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
    mags: {}, // weapon id -> rounds loaded in that gun's magazine
    reload: null, // { weapon, t } while a reload is running
    equipped: -1,
    attackCd: 0,
    lastDamage: -999,
    target: null,
    wanderTimer: 0,
    wx: opts.x || 0,
    wz: opts.z || 0,
    homeBuilding: opts.homeBuilding || null,
    homeBase: opts.homeBase || null, // the base they belong to, to be read through homeOf (stationed.js)
    order: opts.order || null, // { type, x, z, leader? } from the wheel (survivorAI.js)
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

// Count ammo of a type the human is carrying: the belt is not a magazine, so
// rounds sitting in the private inventory feed the gun as well.
export function ammoCount(h, ammoId) {
  let n = 0;
  for (const s of h.belt) if (s && s.id === ammoId) n += s.qty;
  return n + (h.inventory?.[ammoId] || 0);
}

// Spend from the belt first, then fall back to the private inventory.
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
  const stored = h.inventory?.[ammoId] || 0;
  if (qty > 0 && stored > 0) {
    const take = Math.min(stored, qty);
    h.inventory[ammoId] = stored - take;
    if (h.inventory[ammoId] <= 0) delete h.inventory[ammoId];
    qty -= take;
  }
  return qty <= 0;
}

// ---- magazines ----
// A gun with a `mag` fires from rounds loaded into it, not straight from the
// belt: h.mags[weaponId] holds them, and reloading moves ammo from belt/
// inventory into that magazine. The magazine belongs to the person, so a gun
// dropped and picked up again is still as loaded as they left it.
export function usesMag(w) {
  return !!(w && w.type === 'ranged' && w.mag > 0);
}

// Rounds in a weapon's magazine. A magazine that has never been touched loads
// itself from the carried ammo on first use, so a gun you pick up with rounds
// on your belt is ready to fire instead of demanding a reload first.
export function magRounds(h, wId, w) {
  if (!h.mags) h.mags = {};
  if (h.mags[wId] === undefined) {
    const load = Math.min(w.mag, ammoCount(h, w.ammo));
    if (load > 0) consumeAmmo(h, w.ammo, load);
    h.mags[wId] = load;
  }
  return h.mags[wId];
}

// Start refilling a magazine. Returns the reload duration, or 0 if there is
// nothing to do (already reloading, magazine full, or no ammo carried).
export function beginReload(h, wId, w) {
  if (!usesMag(w) || h.reload) return 0;
  if (magRounds(h, wId, w) >= w.mag) return 0;
  if (ammoCount(h, w.ammo) <= 0) return 0;
  h.reload = { weapon: wId, t: w.reloadTime };
  return w.reloadTime;
}

// Advance a running reload. Returns true on the tick it completes (rounds moved).
export function tickReload(h, dt) {
  if (!h.reload) return false;
  h.reload.t -= dt;
  if (h.reload.t > 0) return false;
  const wId = h.reload.weapon;
  h.reload = null;
  const w = WEAPONS[wId];
  if (!w || !usesMag(w)) return false;
  const take = Math.min(w.mag - magRounds(h, wId, w), ammoCount(h, w.ammo));
  if (take > 0) {
    consumeAmmo(h, w.ammo, take);
    h.mags[wId] += take;
  }
  return true;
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

// Put an item into the very slot a player dropped it on. The same item is filled up,
// anything else makes room and goes into their own inventory. One stack at most: returns
// how many went in, the caller takes that many from where they came from. The index is
// the browser's, so it may be anything.
export function putInSlot(h, index, itemId, qty) {
  const def = getItem(itemId);
  if (!def || !(qty > 0) || !Number.isInteger(index) || index < 0 || index >= h.belt.length) return 0;
  const maxStack = def.stack || 1;
  const old = h.belt[index];
  if (old?.id === itemId) {
    const add = Math.max(0, Math.min(maxStack - old.qty, qty));
    old.qty += add;
    return add;
  }
  if (old) {
    h.inventory = h.inventory || {};
    h.inventory[old.id] = (h.inventory[old.id] || 0) + old.qty;
    if (index === h.equipped) h.reload = null; // the gun being loaded is out of the hand
  }
  const add = Math.min(maxStack, qty);
  h.belt[index] = { id: itemId, qty: add };
  return add;
}

// Spawn a wandering survivor near a random city if below the cap.
export function maybeSpawnWanderer(world) {
  const wanderers = [...world.humans.values()].filter((h) => h.wandering && !h.controller);
  if (wanderers.length >= SURVIVOR.MAX_WANDERING) return;
  if (Math.random() > SURVIVOR.WANDER_SPAWN_CHANCE) return;
  const city = world.cities[Math.floor(Math.random() * world.cities.length)];
  const at = placeToAppear(world, city);
  if (at) makeHuman(world, { ...at, wandering: true, faction: false });
}

// Out on one of the streets round the middle of the place, where one can stand and is dry.
function placeToAppear(world, city) {
  if (!world.layout.streets) return { x: city.center.x + (Math.random() - 0.5) * 60, z: city.center.z + (Math.random() - 0.5) * 60 };
  world._corners ||= streetNodes(world.layout.streets);
  const near = world._corners.filter(([x, z]) => Math.hypot(x - city.center.x, z - city.center.z) < 80);
  for (let t = 0; t < 20 && near.length; t++) {
    const [x, z] = near[Math.floor(Math.random() * near.length)];
    if (bodyOpenAt(world, x, z) && !world.waterAt(x, z, 0.5)) return { x, z };
  }
  return null;
}
