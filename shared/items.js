// Item + material definitions. Pure data, shared by client and server.

import { MATERIALS, WEAPONS } from './constants.js';

// Item categories: 'material' (stackable resource), 'weapon', 'tool', 'ammo'.
export const ITEMS = {
  // Materials
  wood: { id: 'wood', name: 'Wood', category: 'material', stack: 99, color: 0x8b5a2b },
  metal: { id: 'metal', name: 'Metal', category: 'material', stack: 99, color: 0x9aa0a6 },
  cloth: { id: 'cloth', name: 'Cloth', category: 'material', stack: 99, color: 0xc9a0dc },
  plastic: { id: 'plastic', name: 'Plastic', category: 'material', stack: 99, color: 0x4fc3f7 },
  electronics: { id: 'electronics', name: 'Electronics', category: 'material', stack: 99, color: 0x66bb6a },
  nails: { id: 'nails', name: 'Nails', category: 'material', stack: 99, color: 0xb0bec5 },
  food: { id: 'food', name: 'Food', category: 'material', stack: 99, color: 0xff8a65 },

  // Weapons / tools (non-stackable)
  knuckles: { id: 'knuckles', name: 'Knuckles', category: 'weapon', stack: 1, weapon: 'knuckles' },
  bat: { id: 'bat', name: 'Baseball Bat', category: 'weapon', stack: 1, weapon: 'bat' },
  crossbow: { id: 'crossbow', name: 'Crossbow', category: 'weapon', stack: 1, weapon: 'crossbow' },
  rpg: { id: 'rpg', name: 'RPG Launcher', category: 'weapon', stack: 1, weapon: 'rpg' },
  pickaxe: { id: 'pickaxe', name: 'Pickaxe', category: 'tool', stack: 1, weapon: 'pickaxe' },
  // owning one anywhere (belt or global inventory) lets F toggle the light
  flashlight: { id: 'flashlight', name: 'Flashlight', category: 'tool', stack: 1, color: 0xfff59d },
  pistol: { id: 'pistol', name: 'Pistol', category: 'weapon', stack: 1, weapon: 'pistol', color: 0x37474f },
  rifle: { id: 'rifle', name: 'Rifle', category: 'weapon', stack: 1, weapon: 'rifle', color: 0x4e342e },
  // a grenade is both the weapon and its own ammo (throwing consumes one)
  grenade: { id: 'grenade', name: 'Grenade', category: 'weapon', stack: 5, weapon: 'grenade', color: 0x33691e },

  // Placeables (equipped like a tool; left-click plants one in the world)
  torch: { id: 'torch', name: 'Torch', category: 'placeable', stack: 5, color: 0xff8a3d },

  // Ammo
  arrow: { id: 'arrow', name: 'Arrow', category: 'ammo', stack: 50 },
  rocket: { id: 'rocket', name: 'Rocket', category: 'ammo', stack: 20 },
  bullet: { id: 'bullet', name: 'Bullets', category: 'ammo', stack: 60, color: 0xffd54f },
};

export function isMaterial(id) {
  return MATERIALS.includes(id);
}

export function getItem(id) {
  return ITEMS[id] || null;
}

export function getWeaponDef(weaponKey) {
  return WEAPONS[weaponKey] || null;
}

// Loot tables per container type: weighted entries of [itemId, minQty, maxQty, weight].
export const LOOT_TABLES = {
  cupboard: [
    ['food', 1, 3, 4],
    ['cloth', 1, 2, 3],
    ['plastic', 1, 2, 2],
  ],
  fridge: [
    ['food', 2, 5, 6],
    ['plastic', 1, 1, 1],
  ],
  drawer: [
    ['nails', 2, 6, 4],
    ['cloth', 1, 2, 2],
    ['electronics', 1, 1, 1],
  ],
  locker: [
    ['metal', 1, 3, 4],
    ['cloth', 1, 2, 2],
    ['nails', 1, 4, 2],
    ['bullet', 3, 8, 1.5],
    ['grenade', 1, 1, 0.4],
    ['pistol', 1, 1, 0.25],
  ],
  crate: [
    ['wood', 2, 5, 5],
    ['metal', 1, 2, 2],
    ['nails', 2, 5, 3],
  ],
  toolbox: [
    ['metal', 1, 3, 3],
    ['nails', 3, 8, 4],
    ['electronics', 1, 2, 2],
    ['bullet', 2, 6, 1],
  ],
};

export const CONTAINER_TYPES = Object.keys(LOOT_TABLES);
