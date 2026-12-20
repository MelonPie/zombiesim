// Crafting (weapons/ammo/tools) and building (structures) recipes.
// cost is a map of materialId -> qty pulled from the GLOBAL inventory.
// `output` is the item id produced (for craftables) or structure type (for buildables).

// Craftables require being near a crafting bench. They yield items into the player's
// tool belt (falling back to global inventory if the belt is full).
export const CRAFT_RECIPES = {
  knuckles: {
    label: 'Knuckles',
    cost: { metal: 4, cloth: 2 },
    output: { item: 'knuckles', qty: 1 },
    requiresBench: true,
  },
  knife: {
    label: 'Combat Knife',
    cost: { metal: 3, cloth: 1 },
    output: { item: 'knife', qty: 1 },
    requiresBench: true,
  },
  bat: {
    label: 'Baseball Bat',
    cost: { wood: 5, metal: 2, nails: 4 },
    output: { item: 'bat', qty: 1 },
    requiresBench: true,
  },
  crossbow: {
    label: 'Crossbow',
    cost: { wood: 6, metal: 4, electronics: 2 },
    output: { item: 'crossbow', qty: 1 },
    requiresBench: true,
  },
  arrows: {
    label: 'Arrows (x5)',
    cost: { wood: 2, metal: 1 },
    output: { item: 'arrow', qty: 5 },
    requiresBench: true,
  },
  pickaxe: {
    label: 'Pickaxe',
    cost: { wood: 3, metal: 4 },
    output: { item: 'pickaxe', qty: 1 },
    requiresBench: true,
  },
  flashlight: {
    label: 'Flashlight',
    cost: { metal: 2, electronics: 1, plastic: 1 },
    output: { item: 'flashlight', qty: 1 },
    requiresBench: true,
  },
  rpg: {
    label: 'RPG Launcher',
    cost: { metal: 12, electronics: 6, plastic: 4 },
    output: { item: 'rpg', qty: 1 },
    requiresBench: true,
  },
  rockets: {
    label: 'Rockets (x3)',
    cost: { metal: 4, electronics: 2 },
    output: { item: 'rocket', qty: 3 },
    requiresBench: true,
  },
  pistol: {
    label: 'Pistol',
    cost: { metal: 6, plastic: 2 },
    output: { item: 'pistol', qty: 1 },
    requiresBench: true,
  },
  rifle: {
    label: 'Rifle',
    cost: { metal: 9, wood: 4, nails: 4 },
    output: { item: 'rifle', qty: 1 },
    requiresBench: true,
  },
  bullets: {
    label: 'Bullets (x12)',
    cost: { metal: 2 },
    output: { item: 'bullet', qty: 12 },
    requiresBench: true,
  },
  grenades: {
    label: 'Grenades (x2)',
    cost: { metal: 3, electronics: 1 },
    output: { item: 'grenade', qty: 2 },
    requiresBench: true,
  },
  medkit: {
    label: 'Medkit',
    cost: { cloth: 4, plastic: 2, food: 2 },
    output: { item: 'medkit', qty: 1 },
    requiresBench: true,
  },
  torch: {
    label: 'Torch (x3)',
    cost: { wood: 2, cloth: 1 },
    output: { item: 'torch', qty: 3 },
    requiresBench: true,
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
