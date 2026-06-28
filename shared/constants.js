// Central balance + tuning. Both client and server import this so they agree on numbers.

export const NET = {
  TICK_HZ: 15, // server simulation/broadcast rate
  PORT: 8080,
};

export const PLAYER = {
  MAX_HEALTH: 100,
  MOVE_SPEED: 5.0, // m/s walking
  SPRINT_MULT: 1.6,
  EYE_HEIGHT: 1.7,
  HEIGHT: 1.8, // body height for vertical collision
  STEP: 0.55, // auto step-up height (one voxel + margin)
  JUMP_SPEED: 5.2, // initial jump velocity (clears ~1.4 m)
  RADIUS: 0.4,
  INTERACT_RANGE: 2.5,
  REGEN_PER_SEC: 2.0, // only while in a safe area
  REGEN_DELAY: 5.0, // seconds after taking damage before regen starts
  BELT_SLOTS: 8,
};

export const ZOMBIE = {
  MAX_HEALTH: 60,
  MOVE_SPEED: 2.2,
  CHASE_SPEED: 3.0,
  ATTACK_DAMAGE: 10,
  ATTACK_RANGE: 1.4,
  ATTACK_COOLDOWN: 1.0, // seconds
  AGGRO_RANGE: 14, // detects players/survivors within this distance
  RADIUS: 0.4,
};

export const SURVIVOR = {
  MAX_HEALTH: 80,
  MOVE_SPEED: 2.6,
  RADIUS: 0.4,
  ENGAGE_RANGE: 16, // will target zombies within this range when stationed
  WANDER_SPAWN_CHANCE: 0.02, // per spawn-tick roll
  MAX_WANDERING: 6,
};

// Weapon definitions. damage, cooldown (s), range (m), type.
// Ranged weapons consume ammo and spawn projectiles.
// `damage` = entity damage; `blockDamage` = damage dealt to blocks/ground.
export const WEAPONS = {
  fists: { name: 'Fists', type: 'melee', damage: 6, cooldown: 0.5, range: 1.3, blockDamage: 2 },
  knuckles: { name: 'Knuckles', type: 'melee', damage: 12, cooldown: 0.4, range: 1.3, blockDamage: 6 },
  bat: { name: 'Baseball Bat', type: 'melee', damage: 28, cooldown: 0.7, range: 1.9, blockDamage: 10 },
  crossbow: {
    name: 'Crossbow',
    type: 'ranged',
    damage: 45,
    cooldown: 1.2, // reload
    range: 40,
    ammo: 'arrow',
    projectileSpeed: 35,
    blockDamage: 8,
  },
  pickaxe: {
    name: 'Pickaxe',
    type: 'melee',
    damage: 10,
    cooldown: 0.5,
    range: 1.5,
    dig: true, // damages the block/ground you aim at
    digReach: 4.5,
    blockDamage: 34,
  },
  rpg: {
    name: 'RPG Launcher',
    type: 'ranged',
    damage: 120, // direct hit
    cooldown: 2.5, // reload
    range: 60,
    ammo: 'rocket',
    projectileSpeed: 28,
    explosive: true,
    blockDamage: 0, // breaks blocks via the explosion
  },
};

// Explosion tuning (RPG rockets).
export const EXPLOSION = {
  RADIUS: 4.0, // AoE damage radius (m)
  CARVE_RADIUS: 2.5, // building voxels destroyed within this radius (m)
  DAMAGE: 90, // max blast damage at the center (falls off to 0 at RADIUS)
  STRUCT_DAMAGE: 200, // damage dealt to placed structures within RADIUS
  BLOCK_DAMAGE: 160, // block damage at the center (falls off to 0 at CARVE_RADIUS)
};

export const PROJECTILE = {
  LIFETIME: 3.0, // seconds before despawn
  PICKUP_RANGE: 1.5, // retrieve grounded arrows
  GRAVITY: 9.8,
};

export const SAFETY = {
  // A safe building flips back to unsafe if a zombie dwells in it past this many seconds.
  UNSAFE_DWELL: 8.0,
  // How often (s) a zombie may attempt to migrate to a neighbouring building.
  MIGRATION_INTERVAL: 20.0,
  MIGRATION_CHANCE: 0.35,
};

export const STRUCTURES = {
  tower: { health: 200, range: 18, damage: 20, cooldown: 1.5 },
  wall: { health: 300 },
  gate: { health: 250 },
  garden: { foodPerTick: 1, tickInterval: 8.0 }, // produces food while building is safe
  bench: { health: 150, craftRange: 4.0 },
};

export const VOXEL = 0.5; // edge length of one voxel (m)

export const WORLD = {
  SEED_DEFAULT: 1337,
  GRID: VOXEL, // build placement snaps to the voxel grid
  CITY_SIZES: { small: 8, medium: 20, large: 40 },
  CITY_GAP: 220, // distance between city centers
};

// Gentle rolling terrain heightfield tuning.
export const TERRAIN = {
  AMP: 5.0, // peak-to-trough height variation (m)
  SCALE: 60, // horizontal feature size (m) — larger = smoother hills
};

// Materials usable as resources.
export const MATERIALS = [
  'wood',
  'metal',
  'cloth',
  'plastic',
  'electronics',
  'nails',
  'food',
];

export const AUTOSAVE_INTERVAL = 10_000; // ms

// Debug phase: grant every player all items on spawn and pre-place every
// buildable structure around the first spawn building. Set false for release.
export const DEBUG = true;
