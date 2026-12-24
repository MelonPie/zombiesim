// Item + material definitions. Pure data, shared by client and server.

import { MATERIALS, WEAPONS, CROP, MEDKIT } from './constants.js';

// Item categories: 'material' (stackable resource), 'weapon', 'tool', 'ammo',
// 'placeable', 'consumable' (equip it and left-click to use it on yourself —
// or, when the def is flagged `assist`, on the hurt ally you are looking at).
export const ITEMS = {
  // `feeds`: what it does for a hungry player (server/hunger.js)
  // Materials
  wood: { id: 'wood', name: 'Wood', category: 'material', stack: 99, color: 0x8b5a2b },
  metal: { id: 'metal', name: 'Metal', category: 'material', stack: 99, color: 0x9aa0a6 },
  cloth: { id: 'cloth', name: 'Cloth', category: 'material', stack: 99, color: 0xc9a0dc },
  plastic: { id: 'plastic', name: 'Plastic', category: 'material', stack: 99, color: 0x4fc3f7 },
  electronics: { id: 'electronics', name: 'Electronics', category: 'material', stack: 99, color: 0x66bb6a },
  nails: { id: 'nails', name: 'Nails', category: 'material', stack: 99, color: 0xb0bec5 },
  food: { id: 'food', name: 'Food', category: 'material', stack: 99, color: 0xff8a65, feeds: 35 },

  // Weapons / tools (non-stackable)
  knuckles: { id: 'knuckles', name: 'Knuckles', category: 'weapon', stack: 1, weapon: 'knuckles' },
  knife: { id: 'knife', name: 'Combat Knife', category: 'weapon', stack: 1, weapon: 'knife', color: 0x8d949a },
  bat: { id: 'bat', name: 'Baseball Bat', category: 'weapon', stack: 1, weapon: 'bat' },
  crossbow: { id: 'crossbow', name: 'Crossbow', category: 'weapon', stack: 1, weapon: 'crossbow' },
  rpg: { id: 'rpg', name: 'RPG Launcher', category: 'weapon', stack: 1, weapon: 'rpg' },
  pickaxe: { id: 'pickaxe', name: 'Pickaxe', category: 'tool', stack: 1, weapon: 'pickaxe' },
  // owning one anywhere (belt or global inventory) lets F toggle the light
  flashlight: { id: 'flashlight', name: 'Flashlight', category: 'tool', stack: 1, color: 0xfff59d },
  // owning one (belt or own inventory): more material out of every container
  handcart: { id: 'handcart', name: 'Hand Cart', category: 'tool', stack: 1, color: 0x8d6e4a },
  pistol: { id: 'pistol', name: 'Pistol', category: 'weapon', stack: 1, weapon: 'pistol', color: 0x37474f },
  rifle: { id: 'rifle', name: 'Rifle', category: 'weapon', stack: 1, weapon: 'rifle', color: 0x4e342e },
  // a grenade is both the weapon and its own ammo (throwing consumes one)
  grenade: { id: 'grenade', name: 'Grenade', category: 'weapon', stack: 5, weapon: 'grenade', color: 0x33691e },

  // Placeables (equipped like a tool; left-click plants one in the world)
  torch: { id: 'torch', name: 'Torch', category: 'placeable', stack: 5, color: 0xff8a3d },

  // What animals give (server/hunting.js). Not in MATERIALS: the starting gear hands those out.
  rawmeat: { id: 'rawmeat', name: 'Raw Meat', category: 'material', stack: 20, color: 0xb3423f }, // cook it first
  // For the windows (shared/glass.js), not in MATERIALS for the same reason.
  glass: { id: 'glass', name: 'Glass', category: 'material', stack: 99, color: 0xbfe3ea },
  hide: { id: 'hide', name: 'Hide', category: 'material', stack: 20, color: 0x9b7653 },
  meat: { id: 'meat', name: 'Cooked Meat', category: 'consumable', stack: 20, color: 0x7b4a2b, heal: 15, feeds: 50 },
  // owning one (belt or own inventory) is enough, like the hand cart
  vest: { id: 'vest', name: 'Leather Vest', category: 'tool', stack: 1, color: 0x7a5230, fx: { armor: 20 } },

  // Consumables (equipped like a tool; left-click eats one). Harvested off a
  // garden plot — see CROP.
  strawberry: { id: 'strawberry', name: 'Strawberry', category: 'consumable', stack: 20, color: 0xe53935, heal: CROP.HEAL, feeds: 10 },
  // The medkit is the one consumable that reaches past its owner: `assist`
  // sends the heal to an injured ally in front of you (see World.handleConsume).
  medkit: {
    id: 'medkit', name: 'Medkit', category: 'consumable', stack: 3, color: 0xf5f5f5,
    heal: MEDKIT.HEAL, useTime: MEDKIT.USE_TIME, assist: true,
  },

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
    ['medkit', 1, 1, 0.6],
    ['glass', 2, 4, 1.6],
  ],
  fridge: [
    ['food', 2, 5, 6],
    ['plastic', 1, 1, 1],
    ['glass', 2, 4, 1.2],
  ],
  drawer: [
    ['nails', 2, 6, 4],
    ['cloth', 1, 2, 2],
    ['electronics', 1, 1, 1],
    ['medkit', 1, 1, 0.5],
    ['knife', 1, 1, 0.3],
  ],
  locker: [
    ['metal', 1, 3, 4],
    ['cloth', 1, 2, 2],
    ['nails', 1, 4, 2],
    ['bullet', 3, 8, 1.5],
    ['grenade', 1, 1, 0.4],
    ['medkit', 1, 1, 0.5],
    ['pistol', 1, 1, 0.25],
    ['knife', 1, 1, 0.3],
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
  // the boot of a car left in the street (shared/cars.js)
  car: [
    ['cloth', 1, 3, 3],
    ['plastic', 1, 2, 2],
    ['metal', 1, 3, 3],
    ['food', 1, 2, 2],
    ['electronics', 1, 1, 1.2],
    ['medkit', 1, 1, 0.8],
    ['bullet', 2, 6, 0.8],
    ['flashlight', 1, 1, 0.3],
    ['glass', 2, 4, 2],
  ],
  // the big buildings of the town of /longsim: a supermarket and a school
  shelf: [
    ['food', 2, 5, 6],
    ['plastic', 1, 2, 2],
    ['cloth', 1, 2, 1.5],
    ['medkit', 1, 1, 0.5],
    ['glass', 2, 4, 1.7],
  ],
  cooler: [
    ['food', 3, 6, 6],
    ['plastic', 1, 1, 1],
    ['glass', 2, 4, 1.2],
  ],
  desk: [
    ['cloth', 1, 2, 3],
    ['plastic', 1, 2, 3],
    ['electronics', 1, 1, 1.5],
    ['nails', 1, 4, 2],
    ['medkit', 1, 1, 0.4],
  ],
};

// Furniture of the houses that has no table of its own outside /longsim gives what its like does.
const LIKE = { medcab: 'cupboard', gunlocker: 'locker', sack: 'cupboard' };
export const lootOf = (type) => LOOT_TABLES[type] || LOOT_TABLES[LIKE[type]] || LOOT_TABLES.crate;

// What may stand in an ordinary building. The rest of LOOT_TABLES only exists where it is
// put on purpose (cars in the street, the shelves of a supermarket).
export const CONTAINER_TYPES = ['cupboard', 'fridge', 'drawer', 'locker', 'crate', 'toolbox'];

// What a dying zombie may drop (same [id, min, max, weight] format as the
// container tables — deliberately NOT inside LOOT_TABLES, whose keys define
// the spawnable CONTAINER_TYPES above). Roll chance: ZOMBIE.DROP_CHANCE.
export const ZOMBIE_DROPS = [
  ['cloth', 1, 2, 4],
  ['wood', 1, 2, 3],
  ['metal', 1, 1, 2],
  ['nails', 1, 3, 2],
  ['food', 1, 1, 2],
];
