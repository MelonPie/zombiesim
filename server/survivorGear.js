// What an AI survivor carries and which of it they use. Their belt and private
// inventory are one pile as far as a player handing things over is concerned.

import { WEAPONS } from '../shared/constants.js';
import { getItem } from '../shared/items.js';
import { addToBelt, consumeAmmo, ammoCount, newBelt } from './Survivor.js';

// Best first. No explosives: an AI with a rocket launcher next to its friends is a
// bug report waiting to happen.
const PREFERENCE = ['pistol', 'rifle', 'crossbow', 'bat', 'knife', 'knuckles', 'pickaxe'];

// A melee weapon the settlers invented: better than a knife, behind every gun.
export function preferWeapon(id) { if (!PREFERENCE.includes(id)) PREFERENCE.splice(PREFERENCE.indexOf('bat'), 0, id); }

// [[itemId, qty]] over belt + inventory.
export function gearList(h) {
  const all = new Map();
  for (const s of h.belt) if (s) all.set(s.id, (all.get(s.id) || 0) + s.qty);
  for (const [id, qty] of Object.entries(h.inventory || {})) if (qty > 0) all.set(id, (all.get(id) || 0) + qty);
  return [...all];
}

const countOf = (h, id) => ammoCount(h, id); // counts any item, not only ammo

export function giveGear(h, id, qty) {
  const left = addToBelt(h, id, qty, getItem(id));
  if (left > 0) { h.inventory = h.inventory || {}; h.inventory[id] = (h.inventory[id] || 0) + left; }
}

// Take up to `qty` of an item off them; returns how many really changed hands. The
// last gun of a kind comes with the rounds still in it, as loose ammo in their pile.
export function takeGear(h, id, qty = Infinity) {
  const n = Math.min(qty, countOf(h, id));
  if (n <= 0) return 0;
  consumeAmmo(h, id, n);
  if (!countOf(h, id)) unload(h, id);
  h.reload = null;
  return n;
}

function unload(h, id) {
  const rounds = h.mags?.[id];
  if (!rounds) { if (h.mags) delete h.mags[id]; return; }
  delete h.mags[id];
  giveGear(h, WEAPONS[id].ammo, rounds);
}

// The rounds in all their guns, back among their things.
export function unloadAll(h) { for (const id of Object.keys(h.mags || {})) unload(h, id); }

const usable = (h, id) => {
  const w = WEAPONS[id];
  if (!w) return false;
  return w.type !== 'ranged' || (h.mags?.[id] || 0) > 0 || ammoCount(h, w.ammo) > 0;
};

// Put the best usable weapon in their hand. Returns its WEAPONS entry.
export function equipBest(h) {
  const id = PREFERENCE.find((w) => countOf(h, w) > 0 && usable(h, w));
  if (!id) { h.equipped = -1; return WEAPONS.fists; }
  let slot = h.belt.findIndex((s) => s?.id === id);
  if (slot < 0) { // in the bag: swap it onto the belt
    slot = h.belt.findIndex((s) => !s);
    if (slot < 0) {
      slot = h.belt.length - 1;
      const out = h.belt[slot];
      h.inventory[out.id] = (h.inventory[out.id] || 0) + out.qty;
    }
    h.belt[slot] = { id, qty: 1 };
    if (--h.inventory[id] <= 0) delete h.inventory[id];
  }
  if (h.equipped !== slot) { h.equipped = slot; h.reload = null; }
  return WEAPONS[id];
}

// Patch themselves up with a medkit or a strawberry. True if they used something.
export function healSelf(world, h) {
  const id = ['medkit', 'strawberry'].find((i) => countOf(h, i) > 0);
  if (!id) return false;
  consumeAmmo(h, id, 1);
  const def = getItem(id);
  h.hp = Math.min(h.maxHp, h.hp + def.heal);
  h.attackCd = Math.max(h.attackCd, def.useTime || 1);
  world.events.push({ kind: 'say', id: h.id, text: id === 'medkit' ? 'Patching myself up.' : 'That helps.' });
  return true;
}

// A player whose body died takes over `body`. Their own things come along, and what
// the crew member was carrying joins them: nothing handed out is ever lost.
export function inheritGear(dead, body) {
  unloadAll(body);
  const inv = dead.inventory || {};
  for (const [id, qty] of gearList(body)) inv[id] = (inv[id] || 0) + qty;
  body.belt = dead.belt; // the account's own objects: changes persist
  body.inventory = inv;
  body.squares = dead.squares; // theirs fill the gaps
  body.mags = dead.mags || {};
  body.reload = null;
  body.equipped = -1;
}

// A player left: the body stays behind as crew, but the account keeps the gear. The
// body must get objects of its own, or crew members would spend their owner's ammo.
export function strip(h) {
  h.belt = newBelt();
  h.inventory = {};
  h.squares = [];
  h.mags = {};
  h.reload = null;
  h.equipped = -1;
}
