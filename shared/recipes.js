// Crafting (weapons/ammo/tools) and building (structures) recipes.
// cost is a map of materialId -> qty, paid from one's own things first, then from the stash (server/stash.js).
// `output` is the item id produced (for craftables) or structure type (for buildables).

// Craftables are made at a workbench. `work` is how many seconds one person works on a piece there
// (server/bench.js); a new recipe needs it, and a picture: node scripts/item-icons.mjs <item>.
export const CRAFT_RECIPES = {
  knuckles: {
    label: 'Knuckles',
    cost: { metal: 4, cloth: 2 },
    output: { item: 'knuckles', qty: 1 },
    requiresBench: true,
    work: 15,
  },
  knife: {
    label: 'Combat Knife',
    cost: { metal: 3, cloth: 1 },
    output: { item: 'knife', qty: 1 },
    requiresBench: true,
    work: 15,
  },
  bat: {
    label: 'Baseball Bat',
    cost: { wood: 5, metal: 2, nails: 4 },
    output: { item: 'bat', qty: 1 },
    requiresBench: true,
    work: 20,
  },
  crossbow: {
    label: 'Crossbow',
    cost: { wood: 6, metal: 4, electronics: 2 },
    output: { item: 'crossbow', qty: 1 },
    requiresBench: true,
    work: 40,
  },
  arrows: {
    label: 'Arrows (x5)',
    cost: { wood: 2, metal: 1 },
    output: { item: 'arrow', qty: 5 },
    requiresBench: true,
    work: 10,
  },
  pickaxe: {
    label: 'Pickaxe',
    cost: { wood: 3, metal: 4 },
    output: { item: 'pickaxe', qty: 1 },
    requiresBench: true,
    work: 20,
  },
  flashlight: {
    label: 'Flashlight',
    cost: { metal: 2, electronics: 1, plastic: 1 },
    output: { item: 'flashlight', qty: 1 },
    requiresBench: true,
    work: 20,
  },
  rpg: {
    label: 'RPG Launcher',
    cost: { metal: 12, electronics: 6, plastic: 4 },
    output: { item: 'rpg', qty: 1 },
    requiresBench: true,
    work: 120,
  },
  rockets: {
    label: 'Rockets (x3)',
    cost: { metal: 4, electronics: 2 },
    output: { item: 'rocket', qty: 3 },
    requiresBench: true,
    work: 40,
  },
  pistol: {
    label: 'Pistol',
    cost: { metal: 6, plastic: 2 },
    output: { item: 'pistol', qty: 1 },
    requiresBench: true,
    work: 40,
  },
  rifle: {
    label: 'Rifle',
    cost: { metal: 9, wood: 4, nails: 4 },
    output: { item: 'rifle', qty: 1 },
    requiresBench: true,
    work: 60,
  },
  bullets: {
    label: 'Bullets (x12)',
    cost: { metal: 2 },
    output: { item: 'bullet', qty: 12 },
    requiresBench: true,
    work: 10,
  },
  grenades: {
    label: 'Grenades (x2)',
    cost: { metal: 3, electronics: 1 },
    output: { item: 'grenade', qty: 2 },
    requiresBench: true,
    work: 25,
  },
  medkit: {
    label: 'Medkit',
    cost: { cloth: 4, plastic: 2, food: 2 },
    output: { item: 'medkit', qty: 1 },
    requiresBench: true,
    work: 20,
  },
  torch: {
    label: 'Torch (x3)',
    cost: { wood: 2, cloth: 1 },
    output: { item: 'torch', qty: 3 },
    requiresBench: true,
    work: 8,
  },
  handcart: {
    label: 'Hand Cart',
    cost: { wood: 6, nails: 4, plastic: 3 },
    output: { item: 'handcart', qty: 1 },
    requiresBench: true,
    work: 45,
    about: 'you bring home 25% more material while you own one',
  },
  vest: {
    label: 'Leather Vest',
    cost: { hide: 3, cloth: 2 },
    output: { item: 'vest', qty: 1 },
    requiresBench: true,
    work: 30,
    about: 'bites hurt 20% less while you own one',
  },
};

// Buildables are placed in build mode on a safe area. They become world structures.
export const BUILD_RECIPES = {
  bench: {
    label: 'Crafting Bench',
    cost: { wood: 4, metal: 2 },
    structure: 'bench',
    footprint: { w: 2, d: 1 },
  },
  wall: {
    label: 'Wall',
    cost: { wood: 4, metal: 1 },
    structure: 'wall',
    footprint: { w: 2, d: 0.4 },
  },
  // No structure: a pane in the voxel grid (shared/glass.js, placeGlass in server/glass.js).
  glass: { label: 'Glass pane', cost: { glass: 1 }, structure: 'glass', footprint: { w: 0.5, d: 0.1 } },
  gate: {
    label: 'Gate',
    cost: { wood: 6, metal: 3 },
    structure: 'gate',
    footprint: { w: 2, d: 0.4 },
  },
  tower: {
    label: 'Defense Tower',
    cost: { wood: 10, metal: 8, electronics: 4 },
    structure: 'tower',
    footprint: { w: 2, d: 2 },
  },
  garden: {
    label: 'Garden',
    cost: { wood: 6, cloth: 2 },
    structure: 'garden',
    footprint: { w: 3, d: 3 },
  },
  bed: { label: 'Bed', cost: { wood: 4, cloth: 2 }, structure: 'bed', footprint: { w: 0.95, d: 1.95 } },
  // Powered lighting. The generator is the one that matters: the two lamps are
  // dark fixtures until one stands within POWER.RADIUS of them. `ceiling: true`
  // means the placement rides up to the underside of the roof over the cell you
  // clicked (and is refused where there is no roof) — see World.handlePlace.
  generator: {
    label: 'Generator',
    cost: { metal: 8, electronics: 4, plastic: 3 },
    structure: 'generator',
    footprint: { w: 1.4, d: 1.4 },
  },
  lamp: {
    label: 'Ceiling Lamp',
    cost: { metal: 2, electronics: 2, plastic: 1 },
    structure: 'lamp',
    footprint: { w: 0.6, d: 0.6 },
    ceiling: true,
  },
  floodlight: {
    label: 'Floodlight',
    cost: { metal: 6, electronics: 3, plastic: 2 },
    structure: 'floodlight',
    footprint: { w: 1, d: 1 },
  },
  campfire: { label: 'Campfire', cost: { wood: 6, metal: 2 }, structure: 'campfire', footprint: { w: 1, d: 1 }, about: 'cook raw meat on it; gives light' },
  // `bases`: only where the world has them (opts.bases), which is Survival.
  base: { label: 'Base', cost: { wood: 5, cloth: 2 }, structure: 'base', footprint: { w: 1, d: 1 }, about: 'makes the 25 m around it a base', bases: true },
  chest: { label: 'Chest', cost: { wood: 8, nails: 4 }, structure: 'chest', footprint: { w: 1, d: 1 }, about: 'holds 24 stacks; in the area of a base everybody draws on it', bases: true },
  // Thought up by the survivors of the long time simulation (shared/yard.js has the effects).
  rainbarrel: { label: 'Rain Barrel', cost: { wood: 6, metal: 4 }, structure: 'rainbarrel', footprint: { w: 1, d: 1 }, about: 'fills slowly; drink from it to heal, gardens nearby grow faster' },
  compostbin: { label: 'Compost Bin', cost: { wood: 6, nails: 2, food: 3 }, structure: 'compostbin', footprint: { w: 1, d: 1 }, about: 'gardens nearby grow 25% faster' },
  scarecrow: { label: 'Scarecrow', cost: { wood: 4, cloth: 5 }, structure: 'scarecrow', footprint: { w: 1, d: 1 }, about: 'gardens nearby grow 25% faster' },
  medcabinet: { label: 'Medicine Cabinet', cost: { wood: 6, nails: 4, cloth: 2 }, structure: 'medcabinet', footprint: { w: 1, d: 1 }, about: 'wounds nearby heal by themselves' },
  laundry: { label: 'Laundry Line', cost: { wood: 6, cloth: 3, nails: 4 }, structure: 'laundry', footprint: { w: 1, d: 1 }, about: 'wounds nearby heal by themselves' },
  toolrack: { label: 'Tool Rack', cost: { wood: 5, nails: 6 }, structure: 'toolrack', footprint: { w: 1, d: 1 }, about: 'crafting nearby takes 12% less material' },
  toolshed: { label: 'Tool Shed', cost: { wood: 8, nails: 6 }, structure: 'toolshed', footprint: { w: 1, d: 1 }, about: 'a workbench, and 15% less material' },
  smokehouse: { label: 'Smokehouse', cost: { wood: 8, nails: 4, cloth: 2, food: 2 }, structure: 'smokehouse', footprint: { w: 1, d: 1 }, about: 'food eaten nearby heals 25% more' },
  ammocrate: { label: 'Ammo Crate', cost: { wood: 6, nails: 4, plastic: 2 }, structure: 'ammocrate', footprint: { w: 1, d: 1 }, about: 'refill from the shared stash; survivors help themselves' },
  weaponrack: { label: 'Weapon Rack', cost: { wood: 6, nails: 4 }, structure: 'weaponrack', footprint: { w: 1, d: 1 }, about: 'a weapon from the shared stash; survivors help themselves' },
  lanterns: { label: 'Night Lanterns', cost: { wood: 6, cloth: 4, plastic: 3 }, structure: 'lanterns', footprint: { w: 1, d: 1 }, about: 'light without a generator' },
  bell: { label: 'Alarm Bell', cost: { metal: 6, nails: 3, wood: 4 }, structure: 'bell', footprint: { w: 1, d: 1 }, about: 'rings when zombies come near' },
  mirror: { label: 'Observation Mirror', cost: { metal: 6, wood: 4, plastic: 2 }, structure: 'mirror', footprint: { w: 1, d: 1 }, about: 'sees them coming sooner' },
  stakedtrench: { label: 'Staked Trench', cost: { wood: 6, nails: 4 }, structure: 'stakedtrench', footprint: { w: 1, d: 1 }, about: 'hurts zombies that walk over it' },
  tanglewire: { label: 'Tanglewire Trap', cost: { wood: 6, nails: 4, cloth: 5 }, structure: 'tanglewire', footprint: { w: 1, d: 1 }, about: 'hurts zombies that walk over it' },
  spikewall: { label: 'Spike Wall', cost: { wood: 8, nails: 6 }, structure: 'spikewall', footprint: { w: 1, d: 1 }, about: 'low: they chew, you shoot over it' },
};

export function getCraftRecipe(id) {
  return CRAFT_RECIPES[id] || null;
}

export function getBuildRecipe(id) {
  return BUILD_RECIPES[id] || null;
}

// Returns true if `inv` (map id->qty) can pay `cost`.
export function canAfford(inv, cost) {
  for (const [id, qty] of Object.entries(cost)) {
    if ((inv[id] || 0) < qty) return false;
  }
  return true;
}

// Mutates inv by deducting cost. Caller must canAfford first.
export function payCost(inv, cost) {
  for (const [id, qty] of Object.entries(cost)) {
    inv[id] = (inv[id] || 0) - qty;
    if (inv[id] <= 0) delete inv[id];
  }
}
