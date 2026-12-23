// Which GLB each element renders with out of the box. A model picked in /debug
// (data/assetConfig.json) overrides this for the whole element.
//
// Elements with several LOOKS get one per individual, chosen from a stable key
// (entity id, player name) rather than at random, so every client draws the same
// zombie the same way without the choice being networked.

export const LOOKS = {
  zombie: [
    'zombie_civilian_m', 'zombie_civilian_f', 'zombie_office_m', 'zombie_office_f',
    'zombie_worker', 'zombie_military', 'zombie_nurse', 'zombie_waitress',
  ],
  survivor: ['survivor_male', 'survivor_female'],
  player: ['survivor_male', 'survivor_female'],
};

export const DEFAULT_MODELS = {
  crate: 'crate_supplychest', toolbox: 'toolbox_steel', fridge: 'fridge_retro',
  locker: 'locker_army', cupboard: 'cupboard_kitchen', drawer: 'drawer_dresser',
  bench: 'workbench_rustic', garden: 'garden_planter',
  pistol: 'pistol_worn', rifle: 'rifle_ar15', rpg: 'rpg_scrap',
  grenade: 'grenade_frag', knife: 'knife_combat', bat: 'bat_nailed',
  crossbow: 'crossbow_leafspring', knuckles: 'knuckles_steel', pickaxe: 'pickaxe_worn',
  torch: 'torch_stake', tower: 'tower_sentry', gate: 'gate_barricade', door: 'door_planks',
  generator: 'generator_diesel', lamp: 'lamp_enamel', floodlight: 'floodlight_mast',
  tree: 'tree_pine', strawberryplant: 'strawberryplant_wild', strawberry: 'strawberry_ripe',
  medkit: 'medkit_tin', flashlight: 'flashlight_heavy',
  item_cloth: 'item_cloth_bundle', item_electronics: 'item_electronics_salvage',
  item_nails: 'item_nails_can', item_food: 'item_food_cans',
};

// GLBs that used to be these elements' look and are now only /debug choices.
export const REPLACED_MODELS = [
  'zombie', 'survivor', 'player', 'crate', 'toolbox', 'fridge', 'locker', 'cupboard',
  'drawer', 'workbench', 'pistol', 'rifle', 'rpg', 'grenade', 'bat',
  'tree', 'pickaxe', 'item_cloth', 'item_electronics', 'item_nails',
];

function hash(text) { // FNV-1a, finished so that sequential ids spread evenly
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

// Default model for an element, or null when it has none here. Deer and rabbit have none yet: real
// models (#13) go into LOOKS as `deer: ['deer_...']`, with the clips idle, walk, run, graze, death,
// and client/render/animal.js does the rest.
export function lookFor(element, key = '') {
  const looks = LOOKS[element];
  return looks ? looks[hash(String(key)) % looks.length] : DEFAULT_MODELS[element] || null;
}
