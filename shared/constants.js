// Central balance + tuning. Both client and server import this so they agree on numbers.

export const NET = {
  TICK_HZ: 15, // server simulation/broadcast rate
  PORT: 8080,
};

export const PLAYER = {
  MAX_HEALTH: 100,
  WALK_SPEED: 2.5, // m/s normal movement — slower than a chasing zombie (3.0)
  MOVE_SPEED: 5.0, // m/s sprint (Shift held) — the only way to outrun the horde
  EYE_HEIGHT: 1.7,
  HEIGHT: 1.8, // body height for vertical collision
  STEP: 0.55, // auto step-up height (one voxel + margin)
  // Crouch (C): a low profile that fits the 2-voxel (~1 m) gaps zombies gnaw
  // and the tunnels they dig. Only the horizontal span drops — step-up stays,
  // or you could never climb back out of a tunnel ramp.
  CROUCH_HEIGHT: 1.0,
  CROUCH_EYE_HEIGHT: 0.9,
  CROUCH_SPEED: 1.3,
  SIT_EYE: 0.68, // m the eyes are above what one sits on
  LIE_EYE: 0.22, LIE_BACK: 0.7, // the eyes of whoever lies: m above the mattress, and from the middle of the bed to the pillow
  JUMP_SPEED: 3.5, // m/s: half a metre high, as people jump; higher things are climbed (server/mantle.js)
  RADIUS: 0.4,
  INTERACT_RANGE: 2.5,
  REGEN_PER_SEC: 2.0, // only while in a safe area
  REGEN_DELAY: 5.0, // seconds after taking damage before regen starts
  BELT_SLOTS: 8,
};

// Climbing onto things with the hands, on Space (server/mantle.js)
export const MANTLE = {
  REACH: 0.6, // m ahead the edge may be
  MIN: 0.4, MAX: 1.7, // m above the feet: lowest and highest top
  BOX: 1.2, // m: containers and furniture higher than that stay off limits
  TIME: [0.4, 0.9], LOW: 0.6, // s up to LOW m, and at MAX m
  UP: 0.6, // share of the time that goes up before it goes over the edge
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
  BLOCK_DAMAGE: 12, // per bite against blocks/structures when a wall blocks the chase
  CHEW_RANGE: 1.6, // how far a blocked zombie reaches to gnaw the obstacle
  // Crawling: slow, low-profile movement — fits through 2-voxel (~1 m) wall
  // holes a standing body can't pass. A* picks it whenever it beats chewing.
  CRAWL_SPEED: 1.2,
  CRAWL_HEIGHT: 1.0, // body height while crawling (m); also the shot-hitbox top
  DROP_CHANCE: 0.35, // chance a dying zombie drops materials (ZOMBIE_DROPS table)
};

// Zombies that are hit, or hear a gun or an explosion, go to where it came from (server/alarm.js)
export const ALARM = {
  HEAR: 25, // m a shot or an explosion is heard
  FOLLOW: 8, // m: those this close to one that rushes off walk after it
  LOOK: 4, // s they look around when nobody is there
  MAX: 45, // s until they give up wherever they are
};

export const SURVIVOR = {
  MAX_HEALTH: 80,
  MOVE_SPEED: 2.6, // walking: wandering/idling
  // running: commanded moves (heading to an assigned building/tower) and
  // closing in on a zombie. Above the client's 3.2 m/s run-animation threshold
  // so runners visibly run, and above zombie CHASE_SPEED so they can outrun them.
  RUN_SPEED: 3.6,
  MAX_DROP: 2, // m they jump down of their own accord
  PATROL_RADIUS: 9, // building guards stroll this far around their post (m)
  RADIUS: 0.4,
  ENGAGE_RANGE: 16, // will target zombies within this range when stationed
  // meeting a player
  GREET_RANGE: 3, // m: stops and faces a player this close
  GREET_TIME: 5, // s it waits for an order
  GREET_PAUSE: 20, // s before the same survivor stops for someone again
  ORDER_RANGE: 8, // m a player may be away when giving an order or swapping gear
  // looking after themselves and each other
  MELEE_ENGAGE: 9, // m: without a gun, only zombies this close are worth charging
  HELP_RANGE: 25, // m: how far a call for help carries (it also needs a line of sight)
  FLEE_BELOW: 0.3, // share of health below which they back off
  LEASH: 14, // m they stray from what they were told to hold while fighting
  // orders
  LOOT_RADIUS: 25,
  PATROL_AREA: 12,
  FOLLOW_GAP: 2.6, // m a follower keeps to the leader
  WANDER_SPAWN_CHANCE: 0.02, // per spawn-tick roll
  MAX_WANDERING: 6,
};

// Weapon definitions. damage, cooldown (s), range (m), type.
// Ranged weapons consume ammo and spawn projectiles.
// `damage` = entity damage; `blockDamage` = damage dealt to blocks/ground.
// Guns carry a magazine: `mag` rounds are loaded in the weapon and fire at
// `cooldown` intervals; refilling it from the carried ammo takes `reloadTime`
// seconds (R, or automatically when the last round leaves the mag). Weapons
// without `mag` (the thrown grenade) feed straight from the belt.
export const WEAPONS = {
  fists: { name: 'Fists', type: 'melee', damage: 6, cooldown: 0.5, range: 1.3, blockDamage: 2 },
  knuckles: { name: 'Knuckles', type: 'melee', damage: 12, cooldown: 0.4, range: 1.3, blockDamage: 6 },
  bat: { name: 'Baseball Bat', type: 'melee', damage: 28, cooldown: 0.7, range: 1.9, blockDamage: 10 },
  knife: { name: 'Combat Knife', type: 'melee', damage: 20, cooldown: 0.4, range: 1.5, blockDamage: 4 },
  crossbow: {
    name: 'Crossbow',
    type: 'ranged',
    damage: 45,
    cooldown: 0.35, // shot-to-shot; the bolt reload is the real limiter
    range: 40,
    ammo: 'arrow',
    mag: 1, // one bolt on the rail — recocked after every shot
    reloadTime: 1.2,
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
  pistol: {
    name: 'Pistol',
    type: 'ranged',
    damage: 30,
    cooldown: 0.35,
    range: 50,
    ammo: 'bullet',
    mag: 12,
    reloadTime: 1.5,
    projectileSpeed: 70,
    blockDamage: 5,
  },
  rifle: {
    name: 'Rifle',
    type: 'ranged',
    damage: 60,
    cooldown: 1.0,
    range: 80,
    ammo: 'bullet',
    mag: 8,
    reloadTime: 2.2,
    projectileSpeed: 95,
    blockDamage: 8,
  },
  grenade: {
    name: 'Grenade',
    type: 'ranged',
    damage: 0, // damage comes from the explosion
    cooldown: 1.2,
    range: 25,
    ammo: 'grenade', // throwing consumes the grenade itself
    projectileSpeed: 14, // slow arc — gravity applies
    explosive: true,
    blockDamage: 0,
  },
  rpg: {
    name: 'RPG Launcher',
    type: 'ranged',
    damage: 120, // direct hit
    cooldown: 0.5,
    range: 60,
    ammo: 'rocket',
    mag: 1, // single tube — a fresh rocket has to be seated after each shot
    reloadTime: 2.5,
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

// Thrown grenades do not go off on contact — they run a fuse from the moment
// they leave the hand, bouncing off whatever they hit, and detonate wherever
// they happen to lie when it burns out. Cook it right and it goes off in the
// air over the horde; throw it at a wall and it drops at your feet.
export const GRENADE = {
  FUSE: 3.0, // seconds from throw to detonation
  BOUNCE: 0.4, // fraction of the speed kept when it rebounds off a surface
  FRICTION: 0.6, // horizontal speed kept on a floor bounce (it does not roll far)
  REST_SPEED: 1.5, // below this on the floor it stops and lies there ticking
};

export const HEADSHOT = {
  // A projectile entering a standing body above this height (metres over the
  // feet; the shot hitbox tops out at 2.0) counts as a head hit and multiplies
  // the weapon's entity damage. Crawling bodies are lying down — their head is
  // no longer at the top of the hitbox, so they take body damage everywhere.
  MIN_Y: 1.55,
  MULT: 2.5,
};

export const SAFETY = {
  // A safe building flips back to unsafe if a zombie dwells in it past this many seconds.
  UNSAFE_DWELL: 8.0,
  // How often (s) a zombie may attempt to migrate to a neighbouring building.
  MIGRATION_INTERVAL: 20.0,
  MIGRATION_CHANCE: 0.35,
};

// Real doors: auto-spawned in every generated doorway gap. Closed doors block
// movement/LoS; players toggle them with E; zombies chew them down. HP is tuned
// so breaking a door (~13 s of bites) beats breaking wall voxels (~27 s for a
// body-height hole) — A* therefore routes hordes at doors, not walls.
export const DOOR = {
  HP: 150,
  HEIGHT: 2.4, // vertical blocking span above the floor slab (m)
  HALF_ALONG: 0.75, // half-width along the wall — covers the 3-cell doorway
  HALF_ACROSS: 0.2, // half-thickness across the wall
};

export const STRUCTURES = {
  tower: { health: 200, range: 18, damage: 20, cooldown: 1.5 },
  wall: { health: 300, half: 0.35 },
  gate: { health: 250, half: 0.35 },
  garden: { half: 1.5, foodPerTick: 1, tickInterval: 8.0 }, // produces food while building is safe
  bench: { health: 150, craftRange: 4.0 },
  torch: { health: 40 }, // placed light source (walkable)
  ladder: { health: 80 }, // climbable, walk-through (see LADDER)
  // Powered lighting (see POWER): the two lamps are dark until a generator
  // stands within reach of them.
  lamp: { health: 30 }, // hangs from a ceiling (walk-through: it is overhead)
  floodlight: { health: 80 }, // mast-mounted spot, aimed by its placement rotation
  generator: { health: 120 }, // powers every lamp/floodlight within POWER.RADIUS

  // Invented by the survivors of the long time simulation and taken over into the game.
  // What the effects mean is in shared/yard.js; they reach HELP_RANGE.
  rainbarrel: { health: 90, half: 0.4, height: 1.0, grow: 25 }, // fills by itself, one can drink from it
  compostbin: { health: 90, half: 0.45, height: 0.8, grow: 25 }, // % faster gardens
  scarecrow: { health: 50, half: 0.3, height: 1.8, grow: 25 },
  medcabinet: { health: 80, half: 0.4, height: 1.5, heal: 0.2 }, // health a second
  laundry: { health: 60, half: 0.45, height: 1.6, heal: 0.15 },
  toolrack: { health: 80, half: 0.45, height: 1.4, cheaper: 12 }, // % less material for crafting
  toolshed: { health: 160, half: 0.6, height: 2.1, cheaper: 15, craftRange: 4.0 }, // and a workbench
  smokehouse: { health: 120, half: 0.45, height: 1.5, cook: 25 }, // % more out of food
  ammocrate: { health: 90, half: 0.45, height: 0.7 }, // ammunition from the shared stash, crew help themselves
  weaponrack: { health: 80, half: 0.45, height: 1.4 }, // the same with weapons
  lanterns: { health: 40, half: 0.2, height: 1.7 }, // light without a generator
  bell: { health: 70, half: 0.45, height: 1.9, alarm: 14 }, // rings when zombies come near
  mirror: { health: 50, half: 0.25, height: 2.0, alarm: 12 },
  stakedtrench: { health: 100, half: 0.49, walk: true, hurts: 4 },
  tanglewire: { health: 100, half: 0.49, walk: true, hurts: 3 },
  spikewall: { health: 140, half: 0.49, height: 0.95 },
  campfire: { health: 80, half: 0.4, height: 0.6 }, // higher than a step, or one walks through the flames
  base: { health: 200, half: 0.5, height: 1.1 }, // the marker of a base (shared/bases.js)

  // Only built by the settlers of /longsim (shared/longsimDefs.js). They stand on whole
  // metres, so neighbours close up without a slit. `opaque` blocks sight, except through
  // `slit` (metres above the ground); `walk` can be walked over.
  palisade: { health: 260, half: 0.49, height: 2.3, opaque: true },
  loophole: { health: 220, half: 0.49, height: 2.3, opaque: true, slit: [1.0, 1.95] },
  barricade: { health: 170, half: 0.49, height: 0.9 }, // low: zombies chew, people shoot over it
  spikes: { health: 100, half: 0.49, walk: true },
  chest: { health: 120, half: 0.45, height: 0.8 },
  partition: { health: 240, half: 0.49, height: 2.4, opaque: true }, // a plank wall inside, or of a room they added
  prop: { health: 120, half: 0.45, height: 0.9 }, // what stands in a room: sink, sofa, bathtub
  // what stood in the gardens before the settlers of /longsim came (shared/gardens.js). `leafy`: a body
  // has to go round it, a bullet goes through
  hedge: { health: 60, half: 0.5, height: 1.1, leafy: true }, oldshed: { health: 120, half: 1.1, height: 2.2 },
  streetlamp: { health: 400, half: 0.2, height: 4.6 }, // along the streets of the town; some still burn
  bed: { health: 80, half: 0.5, walk: true },
  grave: { health: 200, half: 0.3, height: 0.9 }, // the cross; the mound before it is only picture
  sapling: { health: 30, half: 0.3, walk: true },
  idea: { health: 100, half: 0.49, height: 1.1 }, // something they came up with themselves
};

// The fallen get up again as zombies, in their own clothes (report 4yr4u).
export const RISE = { MIN: 20, MAX: 40, UP: 1.6 }; // s until they do, and s it takes them to stand

// Half the side of the square a placed structure blocks (m).
export const structHalf = (type) => STRUCTURES[type]?.half ?? 0.7;

// A torch on a wall (report k7lt6): how it sits there, shared by server and renderer.
export const WALL_TORCH = { REACH: 2.6, OUT: 0.06, SCALE: 0.75, TILT: 0.42, MIN_UP: 0.8, GRIP: 0.35 };

// Powered lighting. A torch you plant burns on its own; a lamp or a floodlight
// is just a fixture until a GENERATOR stands close enough to it — take the
// generator down (or never build one) and every light it fed goes dark. The
// rule is pure geometry (2D distance to the nearest live generator), so the
// client works it out from the structures it already has and no power state is
// ever networked; see shared/power.js.
export const POWER = {
  RADIUS: 20,          // m a generator reaches (2D, ignores walls)
  LAMP_RANGE: 13,      // m of point-light falloff under a ceiling lamp
  LAMP_INTENSITY: 26,
  LAMP_DROP: 0.45,     // m the fixture hangs below the ceiling it is fixed to
  FLOOD_RANGE: 34,     // m of spot throw
  FLOOD_INTENSITY: 90,
  FLOOD_ANGLE: 0.5,    // rad, half-angle of the flood cone
  FLOOD_HEIGHT: 3.0,   // m, the mast head the spot sits on
  FLOOD_TILT: 0.42,    // rad below horizontal the beam points
};

// Strawberries growing on every garden plot, alongside the faction food the
// garden already produces. The crop ripens on its own (no seeds to plant yet)
// through STAGES visual stages; the last one is ripe and can be harvested by
// hand (E) for berries you eat to heal. A tended garden (assigned survivor)
// ripens twice as fast, exactly like its food output.
export const CROP = {
  GROW_TIME: 150, // s of safe growth from bare soil to ripe
  STAGES: 4, // 0 sprouts, 1 leafy, 2 flowering, 3 ripe (harvestable)
  YIELD_MIN: 2,
  YIELD_MAX: 4, // berries per harvest
  HEAL: 12, // hp restored per berry eaten
  EAT_TIME: 0.8, // s between bites
  HARVEST_RANGE: 3.4, // reach to the plot centre (the soil is 3 m wide)
  CANS: 10, // cans that wait at a plot nobody's stash takes them from (Survival)
};

// Medkit — the one consumable that works on someone ELSE. Aim at a hurt ally
// (faction survivor or another player) inside the cone and left-click to patch
// them up; with nobody in front of you it treats your own wounds instead.
export const MEDKIT = {
  HEAL: 55, // hp restored per kit
  USE_TIME: 1.8, // s to apply one (much slower than a bite of fruit)
  RANGE: 3.2, // reach to an ally
  CONE: Math.PI / 3, // half-angle of the "who am I aiming at" cone
};

// Climbable ladders. A ladder is a walk-through structure: standing within
// REACH of its column and pushing the move stick INTO its rungs climbs, pushing
// away climbs down, no input hangs and then slides down slowly. `h` on the
// structure record is the visual height; the topmost grip sits TOP_MARGIN below
// it, which is where a climber steps off onto the storey floor.
export const LADDER = {
  REACH: 0.9, // horizontal grab radius (m)
  CLIMB_SPEED: 2.2, // m/s up/down while pushing into/away from the ladder
  SLIDE_SPEED: 1.4, // m/s down while hanging without input
  GRIP_TIME: 0.6, // s of no input before hanging turns into sliding
  HUG_SPEED: 1.6, // m/s drift onto the ladder's column while climbing up
  TOP_MARGIN: 0.5, // climb ceiling below the ladder's top (m)
  ZOMBIE_SPEED: 0.9, // m/s: the dead are no climbers
  SHAKE_OFF: 25, // damage in one hit that makes a climbing zombie let go
};

export const VOXEL = 0.5; // edge length of one voxel (m)

export const WORLD = {
  SEED_DEFAULT: 1337,
  GRID: VOXEL, // build placement snaps to the voxel grid
};

// Gentle rolling terrain heightfield tuning.
export const TERRAIN = {
  AMP: 5.0, // peak-to-trough height variation (m)
  SCALE: 60, // horizontal feature size (m) — larger = smoother hills
};

// Water table + fluid cellular automaton tuning. Water cells carry an integer
// fill 0..MAX; flow conserves total volume (lakes drain into dug holes).
export const WATER = {
  LEVEL: -2.0, // world-Y water table: terrain basins below this fill with water
  MAX: 8, // fill units in a full cell
  TICK_EVERY: 2, // run the water sim every Nth world tick (~7.5 Hz)
  BUDGET: 500, // max active cells processed per water tick
  MIN_SPREAD: 2, // cells below this fill stop spreading sideways (thin puddle)
  // bodies in it (server/swim.js): the depth from which on everybody has only so much of their speed
  KNEES: 0.15, SHALLOW: 0.75,
  HIPS: 0.6, DEEP: 0.5,
  FLOAT: 1.6, // m of a swimming player under the surface: the eyes (EYE_HEIGHT) are just above it
  SWIM: 1.25, // m/s up and down
};

// Players under water (server/breath.js), all in seconds.
export const BREATH = {
  AIR: 30,    // so long one can stay down
  REFILL: 3,  // from empty to full, at the surface
  DROWN: 10,  // from full health to dead, without air
  LOW: 8,     // left when the warning begins (client/ui/breath.js)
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

// Day/night cycle. Purely visual (client lighting), but the phase ORIGIN comes
// from the server so a fresh world/run opens in the morning instead of wherever
// the wall clock happened to land — and so every client in a room agrees.
// phase: 0 = midnight, .25 = sunrise, .5 = noon, .75 = sunset.
export const DAYCYCLE = {
  LENGTH: 600, // s for one full day (~10 min)
  START: 0.28, // phase a fresh world starts at — early morning, just after sunrise
};

// It is night before TO and after FROM (phases of the day); all players in bed for SLEEP s skip it (server/night.js).
export const NIGHT = { FROM: 0.75, TO: 0.25, SLEEP: 5 };

// Deer and rabbits (server/animals.js). `cut`: s it takes to cut one up, `gives` what comes of it,
// `wide`/`high`/`aim`: what a shot has to hit, and where people aim.
export const ANIMAL = {
  deer: { health: 60, walk: 1.2, run: 7, notice: 22, high: 1.4, wide: 0.6, aim: 0.8, cut: 3, gives: { rawmeat: 6, hide: 2 } },
  rabbit: { health: 10, walk: 1.0, run: 6, notice: 9, high: 0.45, wide: 0.35, aim: 0.2, cut: 1, gives: { rawmeat: 1, hide: 1 } },
  HERD: { deer: [2, 4], rabbit: [1, 2] },
  ROAM: 25, FROM_HOUSE: 15, HEAR_SHOT: 60, FLEE: [30, 50], CALM: 20, LEASH: 90, // m, m, m, m, s, m from home
  AWAKE: 80, REST_EVERY: 10, // nobody within 80 m: only every tenth tick
  COUNT: { survival: { deer: 24, rabbit: 36 }, longsim: { deer: 10, rabbit: 14 }, story: { deer: 4, rabbit: 6 } },
};

// Hunger of the players in Survival (server/hunger.js); the bar goes from 100 to 0.
export const HUNGER = {
  EMPTY_IN: 600, WEAK: 25, FULL: 95, STARVE_IN: 300, NEW_BODY: 60, // s, points, points, s, points
  SPRINT: 4, PUFFED: 8, // s, when weak
  GARDEN: 200, GARDEN_TENDED: 100, STASH_AT_FIRST: 20, // s, s, cans
};

// Holding E at a campfire: s for up to so many pieces, and the wood for it.
export const COOK = { TIME: 4, PIECES: 3, WOOD: 1 };

// Horde (wave-survival) mode tuning — the /llmzombie arena.
export const HORDE = {
  FIRST_INTERMISSION: 90, // s before wave 1 (loot the arena, build the first walls)
  INTERMISSION: 60, // s between waves (repair/fortify with the wave payout)
  JOIN_PREP: 30, // s of countdown guaranteed to someone joining mid-intermission
  BASE: 6, // zombies in wave 1 (solo)
  PER_WAVE: 3, // extra zombies per wave
  PER_PLAYER: 0.5, // count multiplier bonus per additional player
  MAX_TOTAL: 60, // hard cap on zombies in one wave
  MAX_ALIVE: 24, // concurrent alive cap (spawner waits below this)
  SPAWN_EVERY: 0.8, // s between trickle spawns while a wave is filling
  GAMEOVER_RESET: 8, // s after a team wipe before the arena resets
  REWARD: { wood: 20, nails: 10 }, // shared stash payout per cleared wave
};

// Organized horde: three LLM-backed leaders write a plan per wave, every zombie
// picks one, and the resulting factions attack from different sides. Tunables
// for the plan/order machinery — see server/HordeBrain.js.
export const HORDE_LLM = {
  // A will of its own (report wq1k1): every zombie draws an obedience between OBEY_MIN and
  // 1, the chance that it sticks to the plan when it sees a human this close. Giving in
  // means going for them for a while; it is asked again after TEMPT_EVERY at the earliest.
  OBEY_MIN: 0.5,
  TEMPT_RANGE: 10, // m
  TEMPT_FOR: 8, // s
  TEMPT_EVERY: 14, // s
  PLANS: 3, // leaders (and therefore factions) per wave
  ORDER_RADIUS: 3, // m — an order counts as reached inside this
  ORDER_BREAK: 6, // m — a human this close cancels the order (prey beats orders)
  ORDER_TIMEOUT: 45, // s — hard cap so a plan can never strand a zombie
  RALLY_DIST: 16, // m from the fortress center where a 'swarm' faction gathers
  BREACH_OFFSET: 5, // m along the wall from the door where 'breach' chews in
  SWARM_MIN: 3, // staged members that release a 'swarm' faction early
  SWARM_WAIT: 15, // s after which a 'swarm' faction charges regardless
  CHAT_MAX: 40, // lobby chat rows kept/broadcast
  // Battle chatter: zombies react to what is happening to them (chewing a
  // door, getting inside, smelling prey). Rate-limited horde-wide, because the
  // interesting moments all land at once when a wave hits the walls.
  CHATTER_EVERY: 5, // s between chatter lines across the WHOLE horde
  CHATTER_PER_ZOMBIE: 3, // most lines one zombie may contribute per wave
  CHATTER_TOKENS: 56, // num_predict for one shout
  CHATTER_CLOSE: 8, // m from a human that counts as "prey in reach"
  CHATTER_HURT: 0.5, // hp fraction below which it notices being hurt
  HISTORY_WAVES: 4, // waves of outcomes the leaders are reminded of
  // `dig`: a real excavation under the wall. The dip only has to clear the
  // building's floor slab, and the ramp rises less than PLAYER.STEP per column
  // so both zombies and a crouched player can walk it.
  DIG_DEPTH: 1.0, // m below the surface at the deepest point
  DIG_REACH: 1.5, // m outside/inside the wall the mouth and exit sit
  DIG_TIMEOUT: 150, // s — an excavation is far slower than a bite through wood
  MAX_CONCURRENT: 3, // in-flight LLM calls
  CALL_TIMEOUT: 8000, // ms per call
  // num_predict budgets. A non-reasoning model answers either of these in ~10
  // tokens and stops, so these caps only matter for a reasoning model, whose
  // thinking trace is drawn from the same budget — too small and it returns an
  // empty answer (see the 'starved' path in llm.js).
  LEADER_TOKENS: 160, // a plan
  ZOMBIE_TOKENS: 96, // a vote
};

export const AUTOSAVE_INTERVAL = 10_000; // ms

// Debug phase: grant every player all items on spawn and pre-place every
// buildable structure around the first spawn building. Set false for release.
export const DEBUG = true;

// Searching containers (server/search.js times it, the client draws the ring).
export const SEARCH = {
  TIME: 1.5, // s of holding E before a closed container opens
};
