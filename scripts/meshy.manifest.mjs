// What scripts/import-meshy.mjs builds from the raw Meshy downloads in
// source/meshy/. All coordinates are in the raw model's own units AFTER `yaw`
// (every Meshy model spans about 1.9 units on its longest side), with the front
// facing +Z. Sizes are metres.
//
// `open` describes the parts a search swings or slides open:
//   window: [x0, y0, x1, y1]  a door/drawer cut out of a flat front, or
//   plane: { axis, at }       everything past a plane (fridge door, chest lid);
//   face: z of the front surface, depth: how thick the cut slab is;
//   strip: [x0, x1]           everything between two x (a gate leaf; stays hollow);
//   hinge: the pivot point, kind/axis/amount: the motion (radians or raw units).

const DEG = Math.PI / 180;

export const PROPS = {
  crate_supplychest: {
    element: 'crate', title: 'Supply Chest', width: 1.0, tris: 3000,
    interior: 0x3a2a1c, edge: 0x5a4630,
    cavity: { box: [-0.84, -0.4, -0.46, 0.84, 0.385, 0.46] },
    open: [{ plane: { axis: 'y', at: 0.385 }, hinge: [0, 0.385, -0.52], kind: 'rotate', axis: 'x', amount: -105 * DEG }],
  },
  toolbox_steel: {
    element: 'toolbox', title: 'Steel Toolbox', width: 0.6, tris: 2600,
    interior: 0x2a2624, edge: 0x6b2320,
    cavity: { box: [-0.88, -0.42, -0.41, 0.88, 0.225, 0.41] },
    open: [{ plane: { axis: 'y', at: 0.225 }, hinge: [0, 0.225, -0.46], kind: 'rotate', axis: 'x', amount: -100 * DEG }],
  },
  fridge_retro: {
    element: 'fridge', title: 'Retro Fridge', height: 1.6, tris: 3000,
    interior: 0xa9aea6, edge: 0xb9bdb4,
    cavity: { box: [-0.44, -0.6, -0.3, 0.44, 0.83, 0.22], shelves: [-0.2, 0.18, 0.52] },
    open: [{ plane: { axis: 'z', at: 0.22, minY: -0.716 }, hinge: [0.53, 0, 0.22], kind: 'rotate', axis: 'y', amount: 112 * DEG }],
  },
  locker_army: {
    element: 'locker', title: 'Army Locker', height: 1.85, tris: 2600,
    interior: 0x23241d, edge: 0x3c3d30,
    cavity: { box: [-0.244, -0.8375, -0.2, 0.247, 0.9, 0.2], shelves: [0.55] },
    open: [{ window: [-0.244, -0.8375, 0.247, 0.9], face: 0.2, depth: 0.05, hinge: [0.247, 0, 0.2], kind: 'rotate', axis: 'y', amount: 112 * DEG }],
  },
  cupboard_kitchen: {
    element: 'cupboard', title: 'Kitchen Cupboard', height: 0.95, tris: 3000, yaw: -90 * DEG,
    interior: 0x3b2c1d, edge: 0x7a6248,
    cavity: { box: [-0.756, -0.716, -0.34, 0.76, 0.6625, 0.26], shelves: [-0.03] },
    open: [
      { window: [-0.756, -0.716, 0, 0.6625], face: 0.26, depth: 0.06, hinge: [-0.756, 0, 0.26], kind: 'rotate', axis: 'y', amount: -108 * DEG },
      { window: [0, -0.716, 0.76, 0.6625], face: 0.26, depth: 0.06, hinge: [0.76, 0, 0.26], kind: 'rotate', axis: 'y', amount: 96 * DEG },
    ],
  },
  drawer_dresser: {
    element: 'drawer', title: 'Chest of Drawers', height: 0.95, tris: 3000,
    interior: 0x2c2419, edge: 0x5d5440,
    cavity: { perPart: true, back: -0.42 },
    open: [
      { window: [-0.728, 0.47, 0.728, 0.79], face: 0.4, depth: 0.06, tray: 0.72, hinge: [0, 0, 0.4], kind: 'slide', axis: 'z', amount: 0.5 },
      { window: [-0.728, -0.178, 0.728, 0.147], face: 0.4, depth: 0.06, tray: 0.72, hinge: [0, 0, 0.4], kind: 'slide', axis: 'z', amount: 0.28 },
    ],
  },
  workbench_rustic: { element: 'workbench', title: 'Rustic Workbench', width: 1.9, tris: 4500 },
  // The modelled vegetables go: the game grows its own strawberries in here.
  garden_planter: {
    element: 'garden', title: 'Garden Planter', fit: [3, 0.46, 1.5], tris: 2000,
    dropInside: { x: 0.87, z: 0.5 }, soil: 0x33241a,
  },

  // Weapons: muzzle/blade along -Z, like the models they replace.
  pistol_worn: { element: 'pistol', title: 'Worn Pistol', length: 0.28, tris: 3500, yaw: -90 * DEG },
  rifle_ar15: { element: 'rifle', title: 'AR15', length: 0.98, tris: 4500, yaw: -90 * DEG },
  rpg_scrap: { element: 'rpg', title: 'Scrap Rocket Launcher', length: 1.1, tris: 3500, yaw: -90 * DEG, origin: 'center' },
  grenade_frag: { element: 'grenade', title: 'Frag Grenade', height: 0.125, tris: 2500 },
  knife_combat: { element: 'knife', title: 'Combat Knife', length: 0.32, tris: 2500, yaw: -90 * DEG, roll: 90 * DEG, origin: 'grip', grip: 0.55 },
  bat_nailed: { element: 'bat', title: 'Nailed Bat', length: 0.85, tris: 2500, yaw: -90 * DEG, origin: 'back' },

  // Second batch: Meshy smart topology (meshy-t2.5 + meshy-n1), already low-poly.
  // These span about 0.95 units.
  torch_stake: { element: 'torch', title: 'Stake Torch', lowpoly: true, height: 1.2 },
  tower_sentry: { element: 'tower', title: 'Sentry Gun Tower', lowpoly: true, texture: 1024, height: 3.5, origin: 'post', post: [0, -0.047], turret: [0, 0.268, -0.047], doubleSided: true },
  strawberryplant_wild: { element: 'strawberryplant', title: 'Strawberry Plant', lowpoly: true, width: 0.5, foliage: true, doubleSided: true },
  strawberry_ripe: { element: 'strawberry', title: 'Strawberry', lowpoly: true, height: 0.11, texture: 256, doubleSided: true },
  tree_pine: { element: 'tree', title: 'Weathered Pine', lowpoly: true, fit: [4.6, 7.8, 4.8], foliage: true, texture: 1024, doubleSided: true },
  door_planks: { element: 'door', title: 'Reinforced Door', lowpoly: true, fit: [1.5, 2.4, 0.15], yaw: Math.PI },
  gate_barricade: { element: 'gate', title: 'Barricade Gate', lowpoly: true, fit: [2.2, 1.8, 0.2], texture: 1024, doubleSided: true,
    open: [ // two leaves between the posts, swinging the same way
      { strip: [-0.412, -0.008], hinge: [-0.412, 0, 0], kind: 'rotate', axis: 'y', amount: 95 * DEG },
      { strip: [-0.008, 0.412], hinge: [0.412, 0, 0], kind: 'rotate', axis: 'y', amount: -95 * DEG },
    ] },
  generator_diesel: { element: 'generator', title: 'Diesel Generator', lowpoly: true, width: 1.15, yaw: Math.PI, texture: 1024 },
  lamp_enamel: { element: 'lamp', title: 'Enamel Ceiling Lamp', lowpoly: true, height: 0.62, origin: 'top', doubleSided: true },
  floodlight_mast: { element: 'floodlight', title: 'Floodlight Mast', lowpoly: true, height: 3.33, origin: 'post', post: [0, 0.04] },
  pickaxe_worn: { element: 'pickaxe', title: 'Worn Pickaxe', lowpoly: true, height: 0.85 },
  medkit_tin: { element: 'medkit', title: 'First Aid Tin', lowpoly: true, width: 0.26 },
  crossbow_leafspring: { element: 'crossbow', title: 'Leaf Spring Crossbow', lowpoly: true, length: 0.8, yaw: -90 * DEG, texture: 1024 },
  knuckles_steel: { element: 'knuckles', title: 'Steel Knuckles', lowpoly: true, width: 0.13, origin: 'center' },
  flashlight_heavy: { element: 'flashlight', title: 'Heavy Flashlight', lowpoly: true, length: 0.28, yaw: 90 * DEG, origin: 'center' },
  item_cloth_bundle: { element: 'item_cloth', title: 'Cloth Bundle', lowpoly: true, width: 0.36, doubleSided: true },
  item_electronics_salvage: { element: 'item_electronics', title: 'Salvaged Battery', lowpoly: true, width: 0.3 },
  item_nails_can: { element: 'item_nails', title: 'Can of Nails', lowpoly: true, height: 0.24, doubleSided: true },
  item_food_cans: { element: 'item_food', title: 'Canned Food', lowpoly: true, height: 0.28 },
};

// Rigged characters (Meshy rig_model, skeleton_template "mixamo").
const ZOMBIE_CLIPS = ['Idle', 'Walk', 'Run', 'Punch', 'Crawl', 'Death'];
const HUMAN_CLIPS = ['Idle', 'Walk', 'Run', 'Punch', 'Death'];
export const CHARACTERS = {
  zombie_civilian_m: { element: 'zombie', title: 'Civilian Zombie (male)', clips: ZOMBIE_CLIPS },
  zombie_civilian_f: { element: 'zombie', title: 'Civilian Zombie (female)', clips: ZOMBIE_CLIPS },
  zombie_office_m: { element: 'zombie', title: 'Office Zombie (male)', clips: ZOMBIE_CLIPS },
  zombie_office_f: { element: 'zombie', title: 'Office Zombie (female)', clips: ZOMBIE_CLIPS },
  zombie_worker: { element: 'zombie', title: 'Worker Zombie', clips: ZOMBIE_CLIPS },
  zombie_military: { element: 'zombie', title: 'Military Zombie', clips: ZOMBIE_CLIPS },
  zombie_nurse: { element: 'zombie', title: 'Nurse Zombie', clips: ZOMBIE_CLIPS },
  zombie_waitress: { element: 'zombie', title: 'Waitress Zombie', clips: ZOMBIE_CLIPS },
  survivor_male: { element: 'survivor', title: 'Male Survivor', clips: HUMAN_CLIPS },
  survivor_female: { element: 'survivor', title: 'Female Survivor', clips: HUMAN_CLIPS },
};
