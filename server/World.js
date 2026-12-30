// Authoritative world: holds all state and advances the simulation each tick.

import {
  structHalf, WALL_TORCH, RISE,
  PLAYER,
  ZOMBIE,
  PROJECTILE,
  HEADSHOT,
  STRUCTURES,
  WEAPONS,
  WORLD,
  DOOR,
  LADDER,
  CROP,
  MEDKIT,
  GRENADE,
  DAYCYCLE,
} from '../shared/constants.js';
import {
  generateWorld,
  pointInBuilding,
  courseWallStructures,
  buildingLadderStructures, containerY } from '../shared/worldgen.js';
import {
  V,
  BEDROCK_VY,
  vkey,
  parseVkey,
  cellOf,
  BODY_K,
  CRAWL_BODY_K,
  groundSupportY,
  blockGroundY,
  groundOf,
  rowsY,
  footing,
  isGround,
  solidPoint,
  makeVoxContext,
  buildingAtCell,
  buildingMaterialAt,
  voxelMaterialAt,
  columnInfo,
  columnMaterialAt,
  solidVoxel,
  buildingBlockedAt,
  surfaceY,
  supportY,
  columnBlocked,
  ceilingY,
  floorFor,
  raycastVoxel,
  raycastGround,
  forEachVoxelInSphere,
} from '../shared/voxel.js';
import { supportOf } from './floors.js';
import { generateTrees, TREE } from '../shared/trees.js';
import { CAR, carTop, carLean } from '../shared/cars.js';
import { boxTop, solidHit, containerBox, NOT_SOLID, bedFits, bedHalves, bedTurn } from '../shared/solids.js';
import { Solids, shotStopped, goalCell } from './solids.js';
import { durabilityOf } from '../shared/blocks.js';
import { EXPLOSION, WATER, POWER, ANIMAL, HUNGER } from '../shared/constants.js';
import { initWater, tickWater, activateAround } from './water.js';
import { depthAt, slowed, tickSwim, bankStops } from './swim.js';
import { canStand, riseTo, mustDuck } from './headroom.js';
import { startMantle, tickMantle, netMantle } from './mantle.js';
import { tickFly, setFree } from './fly.js';
import { ITEMS, getItem, lootOf, ZOMBIE_DROPS } from '../shared/items.js';
import { BUILD_RECIPES } from '../shared/recipes.js';
import { StructMap } from './structMap.js';
import { dist, dist2, applyDamage, pushFrom, weaponFor, meleeHit, closestTarget, tryMove, bodyOpenAt, rowsOf } from './combat.js';
import { spawnZombie, populateZombies, tickZombie } from './Zombie.js';
import {
  maybeSpawnWanderer,
  equippedWeaponId,
  ammoCount,
  consumeAmmo,
  addToBelt,
  putInSlot,
  makeHuman,
  usesMag,
  magRounds,
  beginReload,
  tickReload,
} from './Survivor.js';
import { laneGap } from '../shared/lanes.js';
import { MAP_VERSION } from '../shared/survival.js';
import { furnishTown, addBeds } from './furnish.js';
import { tickNight } from './night.js';
import { handleSit, tickSeat, getUp, netSeat } from './seats.js';
import { hitFrom, hear } from './alarm.js';
import { updateSafety, tickMigration } from './safety.js';
import { shotThrough, smash, strike, handOf, settle, blast, biteGlass, placeGlass, clearRuins } from './glass.js';
import { glassBlocks, paneStops, intactOn, saveGlass, loadGlass } from '../shared/glass.js';
import { tickHunger, isWeak, maySprint, eat, somebodyPlays } from './hunger.js';
import { tickBreath, netLungs } from './breath.js';
import { startHold, stopHold, tickHolds } from './hunting.js';
import { populateAnimals, tickAnimals, noise, netAnimals, saveAnimals, loadAnimals } from './animals.js';
import * as bench from './bench.js';
import * as yard from './yard.js';
import { stashAt, stashOf, closeStore, settleWaiting, spillChest, gridOf, plainStash, asked, EMPTY } from './stash.js';
import { baseInTheWay, TOO_CLOSE } from '../shared/bases.js';
import { homeOf, adopt } from './stationed.js';
import { newBaseName } from './bases.js';
import { Clans } from './clans.js';
import { help, BARREL } from '../shared/yard.js';
import { SLAB, slabKey, slabIn } from '../shared/slabs.js';
import { openHeight, fieldAt, touchedAt } from '../shared/smooth.js';
import { recordOf, gameFx } from '../shared/inventions.js';
import { tickHuman, savedOrder, provoke, knockDown } from './survivorAI.js';
import { sortSquare, aimSquare } from './squares.js';
import * as crew from './crew.js';
import { startSearch, takeFromContainer, tickSearches, closeContainer, leaveContainers, containerState } from './search.js';

let projSeq = 0;
const GET_UP = 1.2; // s the client needs to get a body back on its feet
const BASINS = 3; // the shape of the ponds and lakes a save was made with: raise it when their beds change (restoreWater)
let structSeq = 0;
let dropSeq = 0;

// Approx world-height of placed structures (for projectile/standing collision).
const STRUCT_HEIGHT = {
  wall: 2.2, gate: 2.4, tower: 3.0, bench: 1.0, garden: 0.46, torch: 1.2, ladder: 3.5,
  floodlight: POWER.FLOOD_HEIGHT, generator: 1.2,
};
// Structure types you can walk through (not collidable). A lamp is up on the
// ceiling: its cell is free floor.
const WALKABLE_STRUCT = new Set(['torch', 'ladder', 'lamp', ...Object.keys(STRUCTURES).filter((t) => STRUCTURES[t].walk)]);
// Does a placed structure stand in the way? An open gate does not.
const blocks = (s) => !WALKABLE_STRUCT.has(s.type) && !s.walk && !(s.type === 'gate' && s.open);
const treeCell = (x, z) => Math.floor(x / 4) * 100003 + Math.floor(z / 4);
// The settlers' walls fill their square for bodies, but they are boards: sight and shots
// only meet them in the middle, or nobody could hit what is gnawing at the piece next door.
const missesBoards = (s, x, z) => STRUCTURES[s.type]?.opaque && Math.abs((x - s.x) * Math.sin(s.rot || 0) + (z - s.z) * Math.cos(s.rot || 0)) > 0.16;
// Is (x, z) in what it fills for a player? `long` closes the slits in a row of pieces (bars, cave gates and
// fence of story mode, one a metre). Only solidSpan and the ways of people (rowAt) ask: the dead, their
// path search and shots go by the square, as with every wall.
const fills = (s, x, z) => {
  const half = structHalf(s.type), along = s.long ? s.long / 2 : half, turned = Math.abs(Math.sin(s.rot || 0)) > 0.7;
  return Math.abs(x - s.x) <= (turned ? half : along) && Math.abs(z - s.z) <= (turned ? along : half);
};
const heightOf = (s) => s.high ?? STRUCTURES[s.type]?.height ?? STRUCT_HEIGHT[s.type] ?? 2;
// Placed structures a melee swing knocks loose again: type -> item dropped.
const RECLAIMABLE_STRUCT = { torch: 'torch' };

// Looks of placed pieces that are wire netting (server/story/dressing.js).
const NETS = new Set(['chainlink', 'chaingate']);

export class World {
  // opts (all default to the classic open world):
  //   layout    — pregenerated layout (e.g. generateHordeWorld(seed))
  //   wanderers — false: no wandering-survivor spawns
  //   migration — false: zombies never migrate between buildings
  //   water     — false: dry world (no fluid sim)
  //   populate  — false: no boot-time building zombies (a wave controller spawns)
  //   animals   — { deer, rabbit }: how many live here (none without it)
  //   hunger    — true: players get hungry (hunger.js)
  //   nights    — true: all players in bed skip the night, crew go to bed (night.js, bedtime.js)
  //   clans     — true: players join in crews (clans.js)
  //   instantCraft — true: no work at the bench, the item is there at once (the horde)
  //   day       — s a carcass lies there
  constructor(seed = WORLD.SEED_DEFAULT, opts = {}) {
    this.opts = opts;
    const layout = opts.layout || generateWorld(seed);
    this.layout = layout;
    this.seed = layout.seed;
    this.born = opts.born || 0; // tells worlds of the same seed apart; 0 for one that was never started over (startOver.js)
    this.cities = layout.cities;
    this.buildings = layout.buildings;
    this.globalInventory = {}; // materialId -> qty
    this.humans = new Map(); // id -> human (survivors + player bodies)
    this.sitters = new Set(); // those of them on a bench or sofa (seats.js)
    this.zombies = new Map();
    this.animals = new Map(); // id -> deer or rabbit (animals.js documents these)
    this.day = opts.day || DAYCYCLE.LENGTH;
    this.structures = new StructMap();
    this.projectiles = new Map();
    // searching containers (search.js documents these)
    this.searches = new Map();
    this.openContainers = new Map();
    this.clans = opts.clans ? new Clans() : null; // the crews of players
    this.openStores = new Map(); // one chest by itself (stash.js)
    this.containerItems = new Map();
    this.containerUpdates = new Map();
    this.benchHands = new Map(); // who works at which bench (bench.js)
    this.holds = new Map(); // cutting up, cooking (hunting.js documents it)
    // players talking to survivors (crew.js documents these)
    this.crewViewers = new Map();
    this.crewUpdates = new Map();
    this.risers = []; // the fallen, until they get up as zombies
    this.droppedItems = new Map(); // id -> { id, itemId, qty, x, y, z }
    this.events = [];
    this.time = 0;
    this.dirty = true;

    // Epoch ms of the cycle's midnight, picked so the world opens at
    // DAYCYCLE.START (morning). Clients derive their lighting phase from it
    // (WELCOME), so a fresh run never starts at 3am; a persisted world keeps
    // its own clock (see snapshot/applySnapshot).
    this.dayOrigin = Date.now() - DAYCYCLE.START * DAYCYCLE.LENGTH * 1000;

    // global voxel state: destroyed (broken) cells + sparse HP for damaged ones.
    // vctx holds both BY REFERENCE — always mutate them in place (smooth.js listens).
    this.destroyed = new Set();
    this.voxHealth = new Map(); // vkey -> remaining hp
    this.vctx = makeVoxContext({ buildings: this.buildings, seed, destroyed: this.destroyed, health: this.voxHealth, hp: true, terrain: layout.terrain, paint: layout.paint, lanes: layout.lanes });

    // water: sparse fill-state cells + fluid sim bookkeeping. All cells start
    // active so the sim settles once at boot (also heals snapshot-made holes).
    this.water = opts.water === false ? new Map() : initWater(this.vctx, seed, layout.bounds); // vkey -> fill 1..WATER.MAX
    // a drawn landscape and ponds in basins begin level: nothing to settle, and what has changed since
    // is all that has to be saved and sent
    this.waterBase = this.water.size && (layout.terrain?.land || layout.terrain?.basins) ? new Map(this.water) : null;
    this.waterActive = new Set(this.waterBase ? [] : this.water.keys());
    this.waterChanges = new Map(); // delta buffer drained by the net layer
    this._waterTick = 0;

    // solid, destructible trees (deterministic) + a spatial bucket index
    this.trees = layout.trees === false ? [] : Array.isArray(layout.trees) ? [...layout.trees] : generateTrees(seed, this.buildings);
    this.planted = []; // trees that were not there when the world was made
    this.destroyedTrees = new Set();
    this.treeBuckets = new Map();
    for (const t of this.trees) this._indexTree(t);
    // whatever else stands in the way (shared/solids.js): the cars in the streets, the containers in the houses
    this.solids = new Solids();
    this.structures.world = this; // beds are boxes as well
    this.cars = [];
    this.carBoxes = new Map(); // car -> its box
    for (const b of Object.values(this.buildings)) for (const c of b.containers) { if (c.car) this._addCar(c); else this.solids.add(containerBox(b, c, this._containerWorld(b, c))); }
    this.platforms = null; // floors that are no voxels: lift and lids of story mode (floors.js)
    this.story = null; // the story played in this world (story/StoryRunner.js), if any
    this.sim = null; // the settlement this world belongs to (longsim/Sim.js), if any

    // Real doors in every generated doorway gap (+ standalone course doors).
    // Survival spawns them OPEN — idle/migrating AI moves without A* and
    // would be trapped behind closed doors. Horde/pathdebug start sealed:
    // breaking in is the point there.
    this.doors = new Map(); // id -> { id, buildingId, axis, side, x, y, z, open, hp, broken }
    this._spawnDoors((b) => layout.mode === 'survival' || (!!layout.fortress && b.id !== layout.fortress)); // nobody shut the abandoned houses round the hill

    // pathdebug course walls + the ladders of multi-storey buildings
    for (const s of courseWallStructures(layout.course)) this.structures.set(s.id, s);
    for (const s of buildingLadderStructures(this.buildings)) this.structures.set(s.id, s);
    if (['survival', 'horde'].includes(layout.mode)) furnishTown(this, layout); // a loaded save brings its own (applySnapshot)
    // pre-authored course holes (crawl scenario): carved into `destroyed`
    for (const k of layout.course?.holes || []) this.destroyed.add(k);

    // Spawn zombies everywhere; one building per city kept guaranteed-safe for spawn-in.
    const safeIds = new Set(this.cities.map((c) => c.buildings[0]?.id).filter(Boolean));
    if (opts.populate === false) {
      for (const id of safeIds) this.buildings[id].safety = 'safe';
    } else {
      populateZombies(this, seed, safeIds);
    }
    this.safeSpawnBuildings = [...safeIds];
    if (opts.animals) populateAnimals(this, opts.animals);
  }

  // Debug: pre-place a bench, a garden, a gate and defensive towers round the first spawn building. Idempotent (fixed ids), safe to re-run.
  placeDebugStructures() {
    const b = this.buildings[this.safeSpawnBuildings[0]];
    if (!b) return;
    const put = (id, type, x, z) => { if (!this.structures.has(id)) this.structures.set(id, { id, type, x, z, rot: 0, hp: STRUCTURES[type]?.health || 100, buildingId: null }); };
    // round the house, each where nothing else stands: off the street, the path to the door and the neighbours
    const lanes = (this.layout.lanes || []).filter((l) => l.kind !== 'line'), used = [], reach = Math.max(b.size.w, b.size.d) / 2;
    const free = (x, z, r) => laneGap(lanes, x, z) > r + 0.5 && !this.vctx.paint?.has(Math.floor(x / V) * 131071 + Math.floor(z / V)) && used.every((u) => Math.hypot(u[0] - x, u[1] - z) > r + u[2] + 1)
      && [0, 1, 2, 3, 4, 5, 6, 7].every((i) => [r, r / 2].every((q) => { const px = x + Math.sin(i * Math.PI / 4) * q * 1.4, pz = z + Math.cos(i * Math.PI / 4) * q * 1.4; return !this.isSolid(px, pz) && !this.waterAt(px, pz) && !pointInBuilding(b, px, pz); }));
    for (const [id, type, r] of [['dbg-bench', 'bench', 1], ['dbg-garden', 'garden', 1.8], ['dbg-gate', 'gate', 1.2], ['dbg-tower-1', 'tower', 1.3], ['dbg-tower-2', 'tower', 1.3], ['dbg-tower-3', 'tower', 1.3]]) {
      let at = null;
      for (let d = reach + 2; d < reach + 24 && !at; d += 1) for (let i = 0; i < 24 && !at; i++) { const x = Math.round(b.pos.x + Math.sin((i * Math.PI) / 12) * d) + V / 2, z = Math.round(b.pos.z + Math.cos((i * Math.PI) / 12) * d) + V / 2; if (free(x, z, r)) at = [x, z]; }
      if (!at) continue;
      used.push([...at, r]);
      put(id, type, ...at);
    }
    this.dirty = true;
  }

  // Where the k-th of some people can stand in front of the house b: near its door, not in a lamp or a car.
  _doorstep(b, k) {
    const d = b.vox.doors[0], along = d.axis === 'z', half = along ? b.size.d / 2 : b.size.w / 2, free = [];
    for (const out of [2, 3, 1.2, 4]) for (const aside of [0, 1.1, -1.1, 2.2, -2.2]) {
      const n = d.side * (half + out), at = along ? { x: b.pos.x + aside, z: b.pos.z + n } : { x: b.pos.x + n, z: b.pos.z + aside };
      if (bodyOpenAt(this, at.x, at.z)) free.push(at);
    }
    return free[k % free.length] || { x: b.pos.x, z: b.pos.z };
  }

  // Debug: spawn a few recruited (faction) survivors near the first house so the
  // tower-garrison and death-indicator features are testable. Idempotent by name.
  spawnDebugSurvivors(n = 3) {
    const b = this.buildings[this.safeSpawnBuildings[0]];
    if (!b) return;
    const existing = new Set([...this.humans.values()].map((h) => h.name));
    for (let i = 1; i <= n; i++) {
      const name = `Wächter ${i}`;
      if (existing.has(name)) continue;
      makeHuman(this, {
        name,
        ...this._doorstep(b, i - 1),
        faction: true,
        hp: PLAYER.MAX_HEALTH,
      });
    }
    this.dirty = true;
  }

  // Snapshot of a player's body for logging / bug reports.
  playerState(h) {
    if (!h) return null;
    const b = this.buildingAt(h.x, h.z);
    return {
      x: +h.x.toFixed(2), y: +(h.y || 0).toFixed(2), z: +h.z.toFixed(2),
      yaw: +(h.yaw || 0).toFixed(2), pitch: +(h.pitch || 0).toFixed(2),
      grounded: !!h.grounded, hp: Math.round(h.hp), ...(this.opts.hunger ? { hunger: Math.round(h.hunger ?? 0) } : {}),
      equipped: equippedWeaponId(h) || 'fists',
      mag: h.mags?.[equippedWeaponId(h)] ?? null,
      reloading: !!h.reload,
      buildingId: b ? b.id : null,
      lastAction: h.lastAction || null,
    };
  }

  // Entities a player's weapons may damage: zombies + NPC humans (never other
  // player-controlled bodies) + living animals. Used by melee and projectiles.
  weaponTargets() {
    const out = [];
    for (const z of this.zombies.values()) if (!z.dead && z.hp > 0) out.push(z);
    for (const h of this.humans.values()) if (!h.controller && !h.dead && h.hp > 0) out.push(h);
    for (const a of this.animals.values()) if (!a.dead && a.hp > 0) out.push(a);
    return out;
  }

  // Its dead sleep in their houses while nobody is near, and stay close to them (Zombie.js): the maps
  // with hundreds of them, /longsim and Survival.
  get sleepers() { return !!this.sim || !!this.layout.sleepers; }
  // A map with streets, and so with trees, lamp posts and cars along every way (path.js).
  get town() { return !!this.sim || !!this.layout.lanes; }

  // ---- helpers ----
  // Everyone zombies hunt: players, crew and strangers alike.
  prey() {
    const out = [];
    for (const h of this.humans.values()) {
      if (!h.dead && !h.spectator && !h.knocked && !h.fly && !h.arriving) out.push(h); // debug-page observers are invisible to zombies
    }
    return out;
  }

  addMaterial(id, qty) {
    plainStash(this.globalInventory).put(id, qty);
    // no dirty flag: the inventory has its own diff broadcast (index.js), and
    // netWorld doesn't serialize it — setting dirty here just re-sent the full
    // structural world (all buildings + destroyed voxels) on every material gain
  }

  // Add to a human's PRIVATE inventory (only synced to its owning connection).
  addPlayerMaterial(h, id, qty) {
    if (!h.inventory) h.inventory = {};
    h.inventory[id] = (h.inventory[id] || 0) + qty;
    this.pushBeltUpdate(h); // the targeted update carries belt + player inventory
  }

  // Recipe costs draw from the player's private inventory FIRST, then the
  // stash of where they stand (stash.js) — affordable whenever the combined amounts suffice.
  canAffordCombined(h, cost) {
    const stash = stashOf(this, h) || EMPTY;
    for (const [id, qty] of Object.entries(cost)) {
      if ((h.inventory?.[id] || 0) + stash.count(id) < qty) return false;
    }
    return true;
  }

  payCostCombined(h, cost) {
    const stash = stashOf(this, h) || EMPTY;
    for (const [id, qty] of Object.entries(cost)) {
      let need = qty;
      const own = h.inventory?.[id] || 0;
      if (own > 0) {
        const take = Math.min(own, need);
        h.inventory[id] -= take;
        if (h.inventory[id] <= 0) delete h.inventory[id];
        need -= take;
      }
      if (need > 0) stash.take(id, need);
    }
    this.pushBeltUpdate(h);
  }

  spawnProjectile(owner, weapon, origin, dir) {
    const id = `p${projSeq++}`;
    let ox, oy, oz, dx, dy, dz;
    if (origin && dir) {
      ox = origin.x; oy = origin.y; oz = origin.z;
      dx = dir.x; dy = dir.y; dz = dir.z;
    } else {
      // AI: aim from shooter toward its current target
      const t = this.zombies.get(owner.target);
      ox = owner.x; oy = 1.2; oz = owner.z;
      if (t) {
        dx = t.x - owner.x; dy = 0; dz = t.z - owner.z;
      } else {
        dx = Math.sin(owner.yaw); dy = 0; dz = Math.cos(owner.yaw);
      }
    }
    const len = Math.hypot(dx, dy, dz) || 1;
    const speed = weapon.projectileSpeed || 35;
    // visual kind for the client: arrow | bullet | rocket | grenade
    const kind = weapon.explosive ? (weapon.ammo === 'grenade' ? 'grenade' : 'rocket')
      : (weapon.ammo === 'arrow' ? 'arrow' : 'bullet');
    const p = {
      id,
      kind,
      x: ox, y: oy, z: oz,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      vz: (dz / len) * speed,
      damage: weapon.damage,
      blockDamage: weapon.blockDamage || 0,
      explosive: !!weapon.explosive,
      ownerId: owner.id,
      from: { x: ox, y: oy, z: oz }, // whoever fired may have moved when it lands
      life: PROJECTILE.LIFETIME,
      grounded: false,
    };
    if (kind === 'grenade') {
      // the fuse — not the impact — decides when this one goes off; keep `life`
      // clear of it so the despawn timer can never beat the detonation
      p.fuse = GRENADE.FUSE;
      p.life = GRENADE.FUSE + 1;
    }
    this.projectiles.set(id, p);
    // whoever stands right behind a window: the pane may be between their eye and the muzzle
    if (Math.hypot(ox - owner.x, oz - owner.z) < 2) shotThrough(this, handOf(owner, owner.crouch ? PLAYER.CROUCH_EYE_HEIGHT : PLAYER.EYE_HEIGHT), p);
    if (kind === 'bullet' || kind === 'rocket') { noise(this, ox, oz); hear(this, ox, oz, oy); } // a bolt and a thrown grenade are silent
    return p;
  }

  // The ladders that belong to the buildings, as they were made.
  layoutLadders() { return buildingLadderStructures(this.buildings); }

  // ---- main tick ----
  tick(dt) {
    this.time += dt;
    // NOTE: events are NOT cleared here. They accumulate from both message
    // handlers (between ticks) and the simulation, and are cleared by the
    // network layer after each STATE broadcast (see index.js).

    if (this.opts.wanderers !== false) maybeSpawnWanderer(this);

    // fresh A* budget each tick (stuck zombies compete for a few searches;
    // the rest retry next tick — natural staggering, see path.js)
    this.pathBudget = 3;
    this.humanPathBudget = 1; // survivors plan their own routes (humanNav.js)

    const targets = this.prey();

    // zombies (AI moves in 2D, then snap to the surface beneath them)
    for (const z of this.zombies.values()) {
      // a town is full of the dead in their houses: nobody near, nothing to do
      if (this.sleepers && !z.relentless && !z.order && !z.climb && !z.alarm && z.hp > 0 && (z.state === 'idle' || !z.state) && !targets.some((h) => (h.x - z.x) ** 2 + (h.z - z.z) ** 2 < 1600)) continue;
      tickZombie(this, z, dt, targets); this.groundEntity(z);
    }

    this._itemsFall();
    this._tickRisers();
    if (this.animals.size) tickAnimals(this, dt, targets);

    // humans: player-controlled bodies run the 3D controller; AI snaps to ground.
    for (const h of this.humans.values()) {
      if (h.mantle && (!h.controller || h.hp <= 0)) h.mantle = null;
      if (h.seat && (h.controller || !h.seat.crew) && tickSeat(this, h)) { /* nothing moves them */ }
      else if (h.controller) this.applyControlledInput(h, dt);
      else { tickHuman(this, h, dt); if (!h.seat) this.groundEntity(h); }
      if (h.attackCd > 0 && h.controller) h.attackCd -= dt;
      // a finished reload moved rounds belt -> magazine: resend the belt
      if (tickReload(h, dt)) this.pushBeltUpdate(h);
    }

    tickNight(this, dt); // is everybody in bed?

    // keep entities from overlapping (soft separation)
    this.separateEntities();

    // water flow (budgeted cellular automaton over the active set)
    if (++this._waterTick % WATER.TICK_EVERY === 0) tickWater(this);

    // projectiles
    this.tickProjectiles(dt);

    // containers being searched / loot windows
    this.tickSearches(dt);
    if (this.opts.bases && (this._settleT = (this._settleT || 0) + dt) >= 1) { this._settleT = 0; settleWaiting(this); }
    tickHolds(this, dt);
    crew.tickCrew(this);

    // structures (towers fire, gardens produce)
    this.tickStructures(dt);
    tickHunger(this, dt);
    tickBreath(this, dt);
    yard.tick(this, dt); // rain barrels, traps, bells, what heals nearby

    // safety + migration
    const safetyChanged = updateSafety(this, dt);
    if (this.opts.migration !== false) tickMigration(this, dt);
    if (safetyChanged.length) this.dirty = true;

    // health regen for humans standing in a safe building
    if (!this.sim) for (const h of this.humans.values()) {
      if (h.dead || h.hp <= 0 || h.hp >= h.maxHp) continue; // at 0 they die below, they do not heal
      if (this.time - h.lastDamage < PLAYER.REGEN_DELAY || isWeak(this, h)) continue;
      if (this.inSafeArea(h.x, h.z)) {
        h.hp = Math.min(h.maxHp, h.hp + PLAYER.REGEN_PER_SEC * dt);
      }
    }

    // reap dead zombies (hp check: applyDamage no longer sets the dead flag)
    for (const [id, z] of this.zombies) {
      if (z.dead || z.hp <= 0) {
        this.zombies.delete(id);
        // the id lets the client turn that zombie's own rig into the corpse, `push`
        // which way it falls (client/render/entities.js)
        this.events.push({ kind: 'zombieDie', id, x: +z.x.toFixed(2), y: +(z.y || 0).toFixed(2), z: +z.z.toFixed(2), push: z.push });
        this._dropZombieLoot(z);
        // no dirty flag: zombies live in the per-tick STATE broadcast, not in
        // netWorld — flagging here re-sent the full structural world per kill
      }
    }

    // dead humans handled by caller (needs connection rebind); flag them
    this.deadHumans = [];
    for (const h of this.humans.values()) {
      if (h.hp <= 0 && !h.dead) {
        h.dead = true;
        h.fly = null;
        if (h.seat) getUp(this, h); // or they would rise again inside the bench
        // free a tower this survivor was manning
        if (h.stationedStructure) {
          const t = this.structures.get(h.stationedStructure);
          if (t && t.garrison === h.id) t.garrison = null;
          h.stationedStructure = null;
        }
        this.events.push({ kind: 'humanDie', id: h.id, x: +h.x.toFixed(2), y: +(h.y || 0).toFixed(2), z: +h.z.toFixed(2), faction: !!h.faction, controlled: !!h.controller, push: h.push });
        this.deadHumans.push(h);
        this._willRise(h);
      }
    }
  }

  // Nobody stays dead. The test rooms are left out: their scenes count bodies.
  _willRise(h) {
    if (h.spectator || ['survivors', 'pathdebug', 'story'].includes(this.layout.mode)) return;
    const look = h.controller ? ['player', h.username || h.name] : ['survivor', h.id]; // as drawn while alive
    this.risers.push({
      at: this.time + RISE.MIN + Math.random() * (RISE.MAX - RISE.MIN),
      x: h.x, y: h.y, z: h.z, yaw: h.yaw || 0, name: h.username || h.name, from: [...look, h.id],
    });
  }

  _tickRisers() {
    if (!this.risers.length) return;
    const due = this.risers.filter((r) => r.at <= this.time);
    if (!due.length) return;
    this.risers = this.risers.filter((r) => r.at > this.time);
    for (const r of due) {
      const z = spawnZombie(this, null, r.x, r.z);
      Object.assign(z, { y: r.y, yaw: r.yaw, from: r.from, was: r.name, risingUntil: this.time + RISE.UP });
      // in the arenas everything hunts; out in the world it is after whoever comes near
      z.relentless = ['horde', 'battle', 'longsim'].includes(this.layout.mode);
      this.groundEntity(z);
    }
  }

  // Find the first impact along a projectile's path this tick. Returns
  // { x,y,z, zombie? } at the impact, or null if the path is clear.
  _projectileImpact(p, px, py, pz) {
    const sx = px - p.x, sy = py - p.y, sz = pz - p.z;
    const dist = Math.hypot(sx, sy, sz);
    const steps = Math.max(1, Math.ceil(dist / (0.5 * 0.5))); // sub-voxel marching
    const targets = this.weaponTargets();
    const foe = p.foe && this.humans.get(p.foe); // a player some survivor defends itself against
    if (foe && !foe.dead && foe.hp > 0) targets.push(foe);
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const x = p.x + sx * t, y = p.y + sy * t, z = p.z + sz * t;
      // hit a zombie or NPC survivor (never the firer / other players)
      for (const e of targets) {
        if (e.id === p.ownerId) continue;
        // crawling zombies have a low profile — shots passing overhead miss
        const feet = e.y ?? surfaceY(this.vctx, e.x, e.z);
        if (e.kind === 'animal') {
          const { wide, high } = ANIMAL[e.type];
          if (dist2(x, z, e.x, e.z) < wide * wide && y >= feet && y < feet + high) return { x, y, z, victim: e };
          continue;
        }
        if (dist2(x, z, e.x, e.z) < 0.5 * 0.5 && y < feet + (e.crawl ? ZOMBIE.CRAWL_HEIGHT : 2.0)) {
          return { x, y, z, victim: e, head: !e.crawl && y >= feet + HEADSHOT.MIN_Y };
        }
      }
      // wall / structure / tree / ground (terrain voxels are solid cells now)
      if (this.solidPointAt(x, y, z, !p.explosive)) return { x, y, z };
    }
    return null;
  }

  // A live grenade bounces instead of detonating. The contact normal is
  // recovered by stepping back to the last free point on this tick's path and
  // probing one grenade-width ahead on each axis of travel: the axes that come
  // back solid are the ones that flip.
  _bounceGrenade(p, impact) {
    if (impact.victim) {
      // a body is soft and it must not come to rest on one: hold the grenade
      // where it was and shove it off the shoulder so it lands beside them
      let dx = p.x - impact.victim.x, dz = p.z - impact.victim.z;
      let d = Math.hypot(dx, dz);
      // dead centre on the skull — back it the way it came, or any way at all
      if (d < 0.05) { dx = -p.vx; dz = -p.vz; d = Math.hypot(dx, dz); }
      if (d < 0.05) { dx = 1; dz = 0; d = 1; }
      p.vx = (dx / d) * 2; p.vz = (dz / d) * 2;
      p.vy = Math.abs(p.vy) * GRENADE.BOUNCE;
      return;
    }

    const speed = Math.hypot(p.vx, p.vy, p.vz) || 1;
    const ux = p.vx / speed, uy = p.vy / speed, uz = p.vz / speed;
    let fx = impact.x, fy = impact.y, fz = impact.z;
    for (let i = 0; i < 5 && this.solidPointAt(fx, fy, fz); i++) {
      fx -= ux * 0.15; fy -= uy * 0.15; fz -= uz * 0.15;
    }
    p.x = fx; p.y = fy; p.z = fz;

    const probe = 0.3;
    const hx = ux !== 0 && this.solidPointAt(fx + Math.sign(ux) * probe, fy, fz);
    const hy = uy !== 0 && this.solidPointAt(fx, fy + Math.sign(uy) * probe, fz);
    const hz = uz !== 0 && this.solidPointAt(fx, fy, fz + Math.sign(uz) * probe);
    if (!hx && !hy && !hz) {
      // hit something the axis probes cannot see (a thin corner): just rebound
      p.vx *= -GRENADE.BOUNCE; p.vy *= -GRENADE.BOUNCE; p.vz *= -GRENADE.BOUNCE;
    } else {
      if (hx) p.vx *= -GRENADE.BOUNCE;
      if (hy) p.vy *= -GRENADE.BOUNCE;
      if (hz) p.vz *= -GRENADE.BOUNCE;
      // scrub the slide when it came down on a floor — it does not roll far
      if (hy && p.vy > 0) { p.vx *= GRENADE.FRICTION; p.vz *= GRENADE.FRICTION; }
    }
    // slow and with ground under it: let it settle and lie there ticking
    if (Math.hypot(p.vx, p.vy, p.vz) < GRENADE.REST_SPEED
      && this.solidPointAt(p.x, p.y - 0.3, p.z)) {
      p.vx = p.vy = p.vz = 0;
      p.grounded = true;
    }
  }

  tickProjectiles(dt) {
    for (const [id, p] of this.projectiles) {
      if (p.fuse != null) {
        p.fuse -= dt;
        if (p.fuse <= 0) {
          this.explode(p.x, p.y, p.z, p.ownerId);
          this.projectiles.delete(id);
          continue;
        }
      }
      if (p.grounded) {
        p.life -= dt;
        if (p.life <= 0) this.projectiles.delete(id);
        continue;
      }
      // integrate, but test the whole swept segment so fast rockets can't tunnel
      const nvy = p.vy - PROJECTILE.GRAVITY * dt;
      const nx = p.x + p.vx * dt;
      const ny = p.y + nvy * dt;
      const nz = p.z + p.vz * dt;
      p.life -= dt;

      const impact = this._projectileImpact(p, nx, ny, nz), v = impact?.victim;
      // glass on the way breaks and stops nothing. A victim is hit half a metre before its middle,
      // the pane it leans on is in between
      shotThrough(this, p, v ? { x: v.x, y: impact.y, z: v.z } : impact || { x: nx, y: ny, z: nz });

      if (p.fuse != null) {
        // fused: bounce off the hit, otherwise keep arcing
        p.vy = nvy;
        if (impact) this._bounceGrenade(p, impact);
        else { p.x = nx; p.y = ny; p.z = nz; }
        continue;
      }

      if (p.explosive) {
        if (impact) {
          this.explode(impact.x, impact.y, impact.z, p.ownerId);
          this.projectiles.delete(id);
          continue;
        }
      } else if (impact) {
        if (impact.victim) {
          const v = impact.victim;
          applyDamage(v, p.damage * (impact.head ? HEADSHOT.MULT : 1),
            pushFrom(p.vx, p.vz, p.damage, impact.y - (v.y ?? 0)));
          if (v.kind === 'animal') v.by = p.ownerId;
          provoke(this, v, p.ownerId);
          hitFrom(this, v, p.from ?? p);
          impact.victim.lastDamage = this.time;
        }
        this.events.push({
          kind: 'arrowHit', x: impact.x, y: impact.y, z: impact.z,
          head: !!impact.head, by: p.ownerId,
          ...(impact.victim ? { hit: 1, ...(impact.victim.hp <= 0 ? { kill: 1 } : {}) } : {}), // marker on the crosshair
        });
        if (!impact.victim) {
          // chip the building block it hit (small block damage; terrain doesn't chip)
          if (p.blockDamage > 0) {
            const { gx, gy, gz } = cellOf(impact.x, impact.y, impact.z);
            const b = buildingAtCell(this.vctx, gx, gz);
            if (b && buildingMaterialAt(b, gx, gy, gz) && solidVoxel(this.vctx, gx, gy, gz)) {
              this.damageVoxel(gx, gy, gz, p.blockDamage);
            }
          }
          // only arrows stick in place for retrieval; bullets just stop
          if (p.kind === 'arrow') {
            p.x = impact.x; p.y = impact.y + 0.05; p.z = impact.z;
            p.vx = p.vy = p.vz = 0;
            p.grounded = true;
            p.life = 30;
          } else {
            this.projectiles.delete(id);
          }
          continue;
        }
        this.projectiles.delete(id);
        continue;
      }

      // no impact: advance
      p.vy = nvy; p.x = nx; p.y = ny; p.z = nz;
      if (p.life <= 0) this.projectiles.delete(id);
    }
  }

  tickStructures(dt) {
    let played = null;
    for (const s of this.structures.values()) {
      if (s.type === 'tower') {
        s.cooldown = (s.cooldown || 0) - dt;
        if (s.cooldown > 0) continue;
        const def = STRUCTURES.tower;
        const target = closestTarget(s.x, s.z, this.zombies.values(), def.range, (z) =>
          !z.dead && z.hp > 0 &&
          !this.losBlocked(s.x, this.baseOf(s) + 2.8, s.z, z.x, (z.y ?? 0) + 1.2, z.z));
        if (target) {
          applyDamage(target, def.damage, pushFrom(target.x - s.x, target.z - s.z, def.damage));
          // a manned tower (garrisoned survivor) fires twice as fast
          s.cooldown = s.garrison ? def.cooldown * 0.5 : def.cooldown;
          hitFrom(this, target, { x: s.x, z: s.z, y: this.baseOf(s) });
          noise(this, s.x, s.z); // the dead do not come for it, or a base with a tower had no peace
          shotThrough(this, { x: s.x, y: this.baseOf(s) + 2.8, z: s.z }, handOf(target));
          this.events.push({ kind: 'towerFire', from: { x: s.x, z: s.z }, to: { x: target.x, z: target.z } });
        }
      } else if (s.type === 'garden' && this.sim) {
        this.sim.tickGarden(s, dt);
      } else if (s.type === 'garden') {
        s.timer = (s.timer || 0) + dt;
        const def = STRUCTURES.garden;
        const b = s.buildingId ? this.buildings[s.buildingId] : null;
        const safe = !b || b.safety === 'safe';
        // a tended garden produces twice as fast: a survivor posted there, or the people of a base on their rounds
        // (upkeep.js). A countdown, because `time` begins anew after a restart
        const tended = !!s.garrison || s.care > 0;
        if (s.care > 0 && (s.care -= dt) <= 0) delete s.care;
        const hungry = this.opts.hunger; // there a can is a meal: few of them, and none for an empty world
        if (hungry && !(played ??= somebodyPlays(this))) s.timer -= dt;
        const interval = hungry ? (tended ? HUNGER.GARDEN_TENDED : HUNGER.GARDEN) : tended ? def.tickInterval * 0.5 : def.tickInterval;
        if (safe && s.timer >= interval) {
          s.timer = 0;
          if (this._yield(s, def.foodPerTick)) this.events.push({ kind: 'gardenProduce', x: s.x, z: s.z });
        }
        // strawberries ripen on the same plot; the stage is what the client
        // renders, so only a stage change is worth a structural broadcast
        if (safe && (s.crop || 0) < CROP.STAGES - 1) {
          s.growth = (s.growth || 0) + dt * (tended ? 2 : 1) * (1 + help(this.structures.values(), s.x, s.z, 'grow') / 100);
          const stage = Math.min(CROP.STAGES - 1,
            Math.floor(s.growth / (CROP.GROW_TIME / (CROP.STAGES - 1))));
          if (stage !== (s.crop || 0)) { s.crop = stage; this.dirty = true; }
        }
      }
    }
  }

  // Food from a garden goes to the stash of its place. Without one, or without room, it waits there (`s.cans`),
  // `CROP.CANS` at most. False if nothing came of it.
  _yield(s, n) {
    const had = s.cans || 0, cans = Math.min(Math.max(had, CROP.CANS), (stashAt(this, s.x, s.z) || EMPTY).put('food', had + n));
    if (cans) s.cans = cans; else delete s.cans;
    if (cans !== had) this.dirty = true;
    return cans !== had || !cans;
  }

  inSafeArea(x, z) {
    for (const b of Object.values(this.buildings)) {
      if (pointInBuilding(b, x, z)) return b.safety === 'safe';
    }
    return false; // outdoors is not "safe" for regen
  }

  buildingAt(x, z) {
    for (const b of Object.values(this.buildings)) {
      if (pointInBuilding(b, x, z)) return b;
    }
    return null;
  }

  // A tree that has grown since the world was made.
  plantTree(t) {
    this.trees.push(t);
    this.planted.push(t);
    this._indexTree(t);
    this.dirty = true;
  }

  // Felled trees that were planted here: gone for good, or the list would grow for weeks.
  forgetFelled() {
    const gone = new Set(this.planted.filter((t) => this.destroyedTrees.has(t.id)).map((t) => t.id));
    if (!gone.size) return;
    this.trees = this.trees.filter((t) => !gone.has(t.id));
    this.planted = this.planted.filter((t) => !gone.has(t.id));
    for (const id of gone) this.destroyedTrees.delete(id);
    this.treeBuckets.clear();
    for (const t of this.trees) this._indexTree(t);
  }

  // A tree is listed in every 4 m cell its trunk (and some room around it) reaches into, so a lookup is one cell.
  _indexTree(t) {
    const r = TREE.RADIUS * t.scale + 0.5, seen = new Set(); // 0.5: the widest `pad` asked for
    for (const x of [t.x - r, t.x + r]) for (const z of [t.z - r, t.z + r]) seen.add(treeCell(x, z));
    for (const k of seen) { const c = this.treeBuckets.get(k); if (c) c.push(t); else this.treeBuckets.set(k, [t]); }
  }

  // Nearest live tree whose trunk overlaps (x,z), or null. The trunk radius
  // scales with the tree so big trees feel as solid as they look.
  treeAt(x, z, pad = 0) {
    const near = this.treeBuckets.get(treeCell(x, z));
    if (near) {
      for (const t of near) {
        const r = TREE.RADIUS * t.scale + pad, dx = x - t.x, dz = z - t.z;
        if (dx * dx + dz * dz <= r * r && !this.destroyedTrees.has(t.id)) return t;
      }
    }
    return null;
  }

  // A car: a box with a skin of its own, which leans with the ground it stands on.
  _addCar({ id, car }) {
    let lean = null, at = -1; // worked out when somebody first gets near, and again once the ground under it was dug at
    const settle = () => {
      if (at === this.vctx.smooth.version) return;
      const dug = [0, -1, 1].some((k) => [0, -1, 1].some((q) => touchedAt(this.vctx, Math.floor((car.x + k * 1.5) / V), Math.floor((car.z + q * 1.5) / V))));
      if (!lean || dug) lean = carLean(car, (gx, gz) => groundSupportY(this.vctx, gx, gz));
      at = this.vctx.smooth.version;
      if (dug) box.y = lean.y;
    };
    const top = (x, z) => {
      settle();
      const dx = x - car.x, dz = z - car.z, s = Math.sin(car.rot), co = Math.cos(car.rot), along = dx * s + dz * co, across = dx * co - dz * s;
      return lean.y + along * lean.along + across * lean.across + carTop(along, across);
    };
    this.cars.push(car);
    const box = this.solids.add({ id, kind: 'car', type: 'car', car, x: car.x, y: car.y, z: car.z, rot: car.rot, hw: CAR.W / 2, hd: CAR.L / 2, h: CAR.H, ground: true, top, settle });
    this.carBoxes.set(car, box);
  }

  // The solid box (car, container...) covering (x, z), with `pad` (0.9 at most) around it, or null.
  // `y`: the height of the feet; without it the ground floor is meant.
  solidAt(x, z, pad = 0, y = undefined) { return this.solids.at(x, z, pad, y); }

  // Where something let go at (x, z) comes to lie: beside a box, not in it.
  dropSpot(x, z, y = undefined) { return this.solids.at(x, z, 0.1, y) ? goalCell(this, x, z, y) : { x, z }; }

  // Only cars: the car whose body covers (x, z), and the height of its skin there.
  carAt(x, z, pad = 0) { return this.solids.at(x, z, pad, undefined, 'car')?.car || null; }
  carTopAt(c, x, z) { return boxTop(this.carBoxes.get(c), x, z); }

  // Does a pond or lake of layout.waters cover (x, z), with `pad` around it? Only for whoever looks for a
  // place for something: nothing is built, planted or born there. It stops nobody: they lie in basins full
  // of voxel water (terrain.basins, server/water.js), and everybody wades through.
  waterAt(x, z, pad = 0) {
    const l = this.layout.waters;
    if (l) for (const w of l) if (((x - w.x) / (w.rx + pad)) ** 2 + ((z - w.z) / (w.rz + pad)) ** 2 < 1) return true;
    return false;
  }

  // ---- doors ----
  // One door entity per doorway gap: building doors from the voxel descriptor
  // (b.vox.doors carries the wall + cell span), standalone doors from a
  // pathdebug course. Positions are layout-deterministic — only open/hp/broken
  // is mutable state (and all that snapshots persist).
  _spawnDoors(open) {
    for (const b of Object.values(this.buildings)) {
      const v = b.vox;
      (v.doors || []).forEach((d, i) => {
        const wallCell = d.axis === 'z'
          ? (d.side > 0 ? v.gz0 + v.nz - 1 : v.gz0)
          : (d.side > 0 ? v.gx0 + v.nx - 1 : v.gx0);
        const along = ((d.c0 + d.c1) / 2 + 0.5) * V; // doorway center
        const across = (wallCell + 0.5) * V;
        this.doors.set(`door:${b.id}:${i}`, {
          id: `door:${b.id}:${i}`,
          buildingId: b.id,
          axis: d.axis,
          side: d.side,
          x: d.axis === 'z' ? along : across,
          z: d.axis === 'z' ? across : along,
          y: (v.baseVy + 1) * V, // gap starts above the floor slab
          open: open(b),
          hp: DOOR.HP,
          broken: false,
        });
      });
    }
    (this.layout.course?.doors || []).forEach((d, i) => {
      this.doors.set(`door:pd:${i}`, {
        id: `door:pd:${i}`,
        buildingId: null,
        axis: d.axis,
        side: 1,
        x: d.x,
        z: d.z,
        y: groundSupportY(this.vctx, d.x, d.z),
        open: false,
        hp: DOOR.HP,
        broken: false,
      });
    });
    // doorway rects (any door state — the frame geometry persists) inflated by
    // the body radius, for doorway-aware crowd separation
    this._doorways = [...this.doors.values()].map((d) => ({
      x: d.x, z: d.z, axis: d.axis,
      hx: (d.axis === 'z' ? DOOR.HALF_ALONG : DOOR.HALF_ACROSS) + 0.35,
      hz: (d.axis === 'z' ? DOOR.HALF_ACROSS : DOOR.HALF_ALONG) + 0.35,
    }));
  }

  _doorwayAt(x, z) {
    for (const dw of this._doorways) {
      if (Math.abs(x - dw.x) <= dw.hx && Math.abs(z - dw.z) <= dw.hz) return dw;
    }
    return null;
  }

  doorAABB(d) {
    return d.axis === 'z'
      ? { hx: DOOR.HALF_ALONG, hz: DOOR.HALF_ACROSS }
      : { hx: DOOR.HALF_ACROSS, hz: DOOR.HALF_ALONG };
  }

  // Closed, unbroken door overlapping (x,z), else null. Door counts are tiny
  // (a handful per map) so a linear scan matches the structure loops.
  // `y`: the feet of whoever wants through; doors on other floors are none of its business.
  doorBlockingAt(x, z, y = undefined) {
    // doors never move: a bucket of 4 m cells each, rebuilt if their number changes
    if (this._doorCellsOf !== this.doors.size) {
      this._doorCellsOf = this.doors.size; this._doorCells = new Map();
      for (const d of this.doors.values()) {
        const { hx, hz } = this.doorAABB(d);
        for (let cx = Math.floor((d.x - hx) / 4); cx <= Math.floor((d.x + hx) / 4); cx++) for (let cz = Math.floor((d.z - hz) / 4); cz <= Math.floor((d.z + hz) / 4); cz++) {
          const k = cx * 100003 + cz, l = this._doorCells.get(k);
          if (l) l.push(d); else this._doorCells.set(k, [d]);
        }
      }
    }
    for (const d of this._doorCells.get(Math.floor(x / 4) * 100003 + Math.floor(z / 4)) || []) {
      if (d.open || d.broken) continue;
      if (y !== undefined && (y > d.y + DOOR.HEIGHT - 0.1 || y + PLAYER.HEIGHT + 1 < d.y)) continue;
      const { hx, hz } = this.doorAABB(d);
      if (Math.abs(x - d.x) <= hx && Math.abs(z - d.z) <= hz) return d;
    }
    return null;
  }

  // Any live body standing in the door frame (blocks closing onto someone).
  _entityInDoorway(d) {
    const { hx, hz } = this.doorAABB(d);
    const inFrame = (e) => !e.dead && e.hp > 0 &&
      Math.abs(e.x - d.x) <= hx + PLAYER.RADIUS && Math.abs(e.z - d.z) <= hz + PLAYER.RADIUS;
    for (const z of this.zombies.values()) if (inFrame(z)) return true;
    for (const h of this.humans.values()) if (inFrame(h)) return true;
    return false;
  }

  // Swing a placed gate open or shut. False while someone stands in it.
  toggleGate(s) {
    if (s.open) {
      for (const m of [this.humans, this.zombies]) {
        for (const e of m.values()) if (!e.dead && Math.abs(e.x - s.x) < 0.7 && Math.abs(e.z - s.z) < 0.7) return false;
      }
    }
    s.open = !s.open;
    this.events.push({ kind: 'doorToggle', x: s.x, z: s.z, open: s.open });
    this.dirty = true;
    return true;
  }

  handleUseDoor(h, msg) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead) return;
    const gate = this.structures.get(msg.doorId);
    if (gate?.type === 'gate') {
      if (dist2(h.x, h.z, gate.x, gate.z) > (PLAYER.INTERACT_RANGE * 1.5) ** 2 || !this.atHand(h, this.baseOf(gate))) return;
      if (!this.toggleGate(gate)) this.events.push({ kind: 'doorBlockedBy', target: h.id });
      else h.lastAction = { kind: 'useDoor', result: gate.open ? 'opened' : 'closed' };
      return;
    }
    const d = this.doors.get(msg.doorId);
    if (!d || d.broken) return;
    if (dist2(h.x, h.z, d.x, d.z) > (PLAYER.INTERACT_RANGE * 1.5) ** 2 || !this.atHand(h, d.y)) return;
    if (d.open && this._entityInDoorway(d)) {
      this.events.push({ kind: 'doorBlockedBy', target: h.id });
      return;
    }
    d.open = !d.open;
    this.events.push({ kind: 'doorToggle', x: d.x, z: d.z, open: d.open });
    h.lastAction = { kind: 'useDoor', result: d.open ? 'opened' : 'closed' };
    this.dirty = true;
  }

  // Closed door crossing the segment a→b within the door's vertical span?
  _doorLosBlocked(ax, ay, az, bx, by, bz) {
    for (const d of this.doors.values()) {
      if (d.open || d.broken) continue;
      const { hx, hz } = this.doorAABB(d);
      // 2D slab test against the door AABB
      const dx = bx - ax, dz = bz - az;
      let t0 = 0, t1 = 1;
      for (const [o, dir, lo, hi] of [
        [ax, dx, d.x - hx, d.x + hx],
        [az, dz, d.z - hz, d.z + hz],
      ]) {
        if (Math.abs(dir) < 1e-9) {
          if (o < lo || o > hi) { t0 = 2; break; }
        } else {
          let ta = (lo - o) / dir, tb = (hi - o) / dir;
          if (ta > tb) [ta, tb] = [tb, ta];
          t0 = Math.max(t0, ta);
          t1 = Math.min(t1, tb);
          if (t0 > t1) { t0 = 2; break; }
        }
      }
      if (t0 > 1) continue;
      const yAt = ay + (by - ay) * t0;
      if (yAt >= d.y - 0.1 && yAt <= d.y + DOOR.HEIGHT) return true;
    }
    return false;
  }

  // Authoritative collision test: true if (x,z) is blocked by a wall voxel, a
  // solid placed structure, or a tree. Door gaps and carved holes read as open.
  // `crawl` lowers the wall-voxel body profile so crawlers pass low holes —
  // doors, trees and structures block either way.
  // `y` is the height of the feet; without it the ground floor is meant.
  // `noGlass`: as if there were no panes.
  isSolid(x, z, crawl = false, ignoreDoors = false, y = undefined, noGlass = false) {
    if (!ignoreDoors && this.doorBlockingAt(x, z, y)) return true;
    if (buildingBlockedAt(this.vctx, x, z, crawl ? CRAWL_BODY_K : BODY_K, y)) return true;
    if (!noGlass && glassBlocks(this.vctx, x, z, crawl, y)) return true;
    if (this.treeAt(x, z) && !this.underground(x, z, y)) return true;
    if (this.solids.at(x, z, 0, y)) return true;
    for (const s of this.structures.near(x, z)) {
      if (!blocks(s) || (ignoreDoors && s.type === 'gate')) continue; // walkable
      const half = structHalf(s.type);
      if (Math.abs(x - s.x) <= half && Math.abs(z - s.z) <= half && this.sameFloor(s, y)) return true;
    }
    return false;
  }

  // Is there a piece of such a closed row at (x, z)? Gates people open don't count.
  rowAt(x, z, y) { return this.structures.near(x, z).some((s) => s.long && s.type !== 'gate' && blocks(s) && fills(s, x, z) && this.sameFloor(s, y)); }

  // The height a placed structure stands at. Only those that are not on the ground carry one.
  baseOf(s) { return s.y ?? groundOf(this.vctx, s); }

  // Is a body with its feet at `y` on the floor this structure stands on? Generous on purpose:
  // on a slope the two differ by a step or two, storeys are three metres apart.
  sameFloor(s, y) {
    if (y === undefined) return s.y === undefined;
    const up = y - this.baseOf(s);
    return up > -2 && up < Math.max(heightOf(s), 2) - 0.1;
  }

  // Is something at height `y` on the floor this body is on? No hand reaches through a ceiling.
  atHand(h, y) { return h.y === undefined || Math.abs(h.y - y) < 2.6; }

  underground(x, z, y) { return y !== undefined && y < groundSupportY(this.vctx, x, z) - 2; }

  // 3D solidity test for projectiles: a building voxel at the point, the smooth ground, or a placed
  // structure occupying that cell within its height. `shot`: a bullet or bolt, which goes through
  // the meshes of a chain-link fence; grenades and rockets do not.
  solidPointAt(x, y, z, shot = false) {
    if (solidPoint(this.vctx, x, y, z)) return true;
    const dr = this.doorBlockingAt(x, z);
    if (dr && y >= dr.y && y <= dr.y + DOOR.HEIGHT) return true;
    const t = this.treeAt(x, z);
    if (t) {
      const base = surfaceY(this.vctx, t.x, t.z);
      if (y >= base && y <= base + TREE.HEIGHT * t.scale) return true;
    }
    const box = this.solids.within(x, z, y, y);
    if (box && y >= box.y && y <= box.y + box.h) return true; // cover, below its top
    for (const s of this.structures.near(x, z)) {
      if (!blocks(s) || STRUCTURES[s.type]?.leafy || (shot && NETS.has(s.look))) continue;
      const half = structHalf(s.type);
      if (Math.abs(x - s.x) > half || Math.abs(z - s.z) > half || missesBoards(s, x, z)) continue;
      const base = this.baseOf(s), slit = STRUCTURES[s.type]?.slit;
      if (slit && y > base + slit[0] && y < base + slit[1]) continue; // shot through the loophole
      if (y >= base && y <= base + heightOf(s)) return true;
    }
    return false;
  }

  // Highest standable voxel top (ground or roof/floor) at (x,z) that is ≤ maxY.
  // Used for landing/standing and step-up.
  supportHeight(x, z, maxY) {
    return supportOf(this, x, z, maxY);
  }

  // The raised bed covering (x,z), with the height of its rim. Lower than a step, so the
  // body tests above step height never notice it (report 7siih).
  bedAt(x, z) {
    for (const s of this.structures.near(x, z)) {
      const half = structHalf(s.type);
      if (s.type !== 'garden' || Math.abs(x - s.x) > half || Math.abs(z - s.z) > half) continue;
      return { s, top: this.baseOf(s) + STRUCT_HEIGHT.garden };
    }
    return null;
  }

  // World-Y top of the highest solid voxel at (x,z) (dig-aware ground level).
  surfaceY(x, z) {
    return surfaceY(this.vctx, x, z);
  }

  // Is the straight line between two body points blocked by a solid voxel?
  // Used so melee (zombies, players, survivors) and towers can't act through walls.
  losBlocked(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) return false;
    if (raycastVoxel(this.vctx, ax, ay, az, dx, dy, dz, d)) return true;
    // closed doors block sight/bites too (they're only 0.4 m thick — without
    // this, zombies bite players straight through the panel)
    return this._doorLosBlocked(ax, ay, az, bx, by, bz) || this._wallLosBlocked(ax, ay, az, bx, by, bz);
  }

  // Can the hands (or the bat) of a not get at b? A wall between them, or a container too high to reach
  // over. What one of them stands on is not in the way.
  reachBlocked(a, b, up = 1.2) {
    const from = { x: a.x, y: (a.y ?? 0) + 1.2, z: a.z }, to = { x: b.x, y: (b.y ?? 0) + up, z: b.z };
    return this.losBlocked(from.x, from.y, from.z, to.x, to.y, to.z) || shotStopped(this, from, to, [this.solids.at(a.x, a.z, 0, a.y), this.solids.at(b.x, b.z, 0, b.y)]);
  }

  // The settlers' walls (STRUCTURES[..].opaque) block sight, except through a loophole.
  _wallLosBlocked(ax, ay, az, bx, by, bz) {
    if (!this.structures.opaque) return false;
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.2);
    for (let i = 1; i < n; i++) {
      const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      for (const s of this.structures.near(x, z)) {
        const def = STRUCTURES[s.type];
        if (!def?.opaque || Math.abs(x - s.x) > def.half || Math.abs(z - s.z) > def.half || missesBoards(s, x, z)) continue;
        const up = ay + (by - ay) * t - this.baseOf(s);
        if (up > def.height || (def.slit && up > def.slit[0] && up < def.slit[1])) continue;
        return true;
      }
    }
    return false;
  }

  // Does a solid voxel/structure occupy the vertical body span [yFeet,yHead] at (x,z)?
  solidSpan(x, z, yFeet, yHead) {
    if (columnBlocked(this.vctx, x, z, yFeet, yHead)) return true;
    for (const p of this.platforms || []) if (p.y > yFeet && p.y - 0.25 < yHead && x >= p.x0 && x < p.x1 && z >= p.z0 && z < p.z1) return true;
    const dr = this.doorBlockingAt(x, z);
    if (dr && dr.y < yHead && dr.y + DOOR.HEIGHT > yFeet) return true;
    const t = this.treeAt(x, z);
    if (t) {
      const base = surfaceY(this.vctx, t.x, t.z);
      if (base < yHead && base + TREE.HEIGHT * t.scale > yFeet) return true;
    }
    for (const s of this.structures.near(x, z)) {
      if (!blocks(s)) continue;
      if (!fills(s, x, z)) continue;
      const base = this.baseOf(s);
      const top = base + heightOf(s);
      if (base < yHead && top > yFeet) return true;
    }
    return false;
  }

  // Push apart entities (humans + zombies) whose centers overlap, so they don't
  // merge into the same spot. One light relaxation pass per tick.
  separateEntities() {
    const ents = [];
    for (const z of this.zombies.values()) if (!z.dead && !z.climb) ents.push(z);
    for (const h of this.humans.values()) if (!h.dead && !h.climb && !h.mantle && !h.seat && !h.fly) ents.push(h);
    const minDist = PLAYER.RADIUS * 2; // ~0.8 m
    const min2 = minDist * minDist;
    ents.sort((p, q) => p.x - q.x); // then only neighbours along x can touch
    for (let i = 0; i < ents.length; i++) {
      for (let j = i + 1; j < ents.length; j++) {
        const a = ents[i], b = ents[j];
        if (b.x - a.x >= minDist) break;
        // two people lead one of the dead on poles (story/lead.js): never pushed, others make way for them
        if ((a.convoy && b.convoy) || a.ghost || b.ghost) continue;
        let dx = b.x - a.x, dz = b.z - a.z;
        let d2 = dx * dx + dz * dz;
        if (d2 >= min2) continue;
        // a floor between them: whoever walks below does not push those upstairs (report wqkvc)
        const [low, high] = (a.y ?? 0) < (b.y ?? 0) ? [a, b] : [b, a];
        if ((high.y ?? 0) - (low.y ?? 0) >= (low.crawl ? ZOMBIE.CRAWL_HEIGHT : PLAYER.HEIGHT)) continue;
        let d = Math.sqrt(d2) || 0.0001;
        if (d2 === 0) { dx = Math.random() - 0.5; dz = Math.random() - 0.5; d = Math.hypot(dx, dz) || 1; }
        if (a.kind === 'human' && b.kind === 'human' && (a.squeeze > this.time || b.squeeze > this.time)) continue; // held up too long (humanNav.js)
        const push = (minDist - d) / 2;
        const nx = dx / d, nz = dz / d;
        // don't shove anyone into a wall: the whole body must fit at the pushed
        // spot, so separation can't creep a body half-into a wall face.
        // Inside a doorway the shove is projected onto the passage axis and
        // damped — cross-shoves are what wedge queued bodies into the frame
        // (report xmlu2: "zombies still get stuck in doorframes").
        // Two PEOPLE meeting in a doorway are the exception: shoved only along the passage they
        // stood nose to nose for good, one on the way in, one on the way out. They step aside
        // instead, each to their own side, and squeeze past each other.
        const people = a.kind === 'human' && b.kind === 'human';
        const applyPush = (e, sx, sz, side) => {
          if (e.convoy || e.arriving) return;
          const dw = this._doorwayAt(e.x, e.z);
          let mag = push;
          if (dw && people) {
            if (dw.axis === 'z') sx += side * 0.6; else sz += side * 0.6;
          } else if (dw) {
            if (dw.axis === 'z') sx = 0; else sz = 0;
            mag *= 0.5;
          }
          if (bodyOpenAt(this, e.x + sx * mag, e.z + sz * mag, e.crawl, rowsOf(this, e))) {
            e.x += sx * mag;
            e.z += sz * mag;
          }
        };
        applyPush(a, -nx, -nz, 1);
        applyPush(b, nx, nz, -1);
      }
    }
  }

  // Are this body's FEET inside a solid voxel, i.e. is it embedded in the
  // ground rather than standing on it?
  buriedAt(x, y, z) {
    // the ground may be higher or lower than its block: the rows decide (voxel.js)
    const { gx, gy, gz } = cellOf(x, y + 0.05, z), ci = columnInfo(this.vctx, gx, gz);
    return solidVoxel(this.vctx, gx, isGround(ci, gx, gy, gz) ? Math.floor((rowsY(this.vctx, x, y, z) + 0.05) / V) : gy, gz);
  }

  // Nobody but a player stands on a box. Whoever is left on one (their player went) or in one (an old
  // save, something put there) is pushed off at the nearest side that is free, with no wall in between;
  // no path search leads out of it.
  _offSolid(e) {
    if (e.asleep) return; // in bed
    const y = e.y ?? groundSupportY(this.vctx, e.x, e.z), b = this.solids.within(e.x, e.z, y, y + 1);
    if (!b || (b.ground && e.y !== undefined && e.y + 1 <= groundSupportY(this.vctx, e.x, e.z))) return; // or in a tunnel under it
    const dx = e.x - b.x, dz = e.z - b.z, along = dx * b.sin + dz * b.cos, across = dx * b.cos - dz * b.sin;
    let best = null, least = Infinity;
    for (const [ax, az, at, half] of [[b.cos, -b.sin, across, b.hw], [-b.cos, b.sin, -across, b.hw], [b.sin, b.cos, along, b.hd], [-b.sin, -b.cos, -along, b.hd]]) {
      const out = half + 0.4 - at, x = e.x + ax * out, z = e.z + az * out;
      const cost = out + (this.isSolid(x, z, false, false, e.y) || this.losBlocked(e.x, b.y + 0.5, e.z, x, b.y + 0.5, z) ? 50 : 0);
      if (cost < least) { least = cost; best = [ax, az]; }
    }
    e.x += best[0] * 0.15; e.z += best[1] * 0.15;
  }

  // Snap an AI/grounded entity onto the surface beneath it (no jumping/falling anim).
  groundEntity(e) {
    if (e.climb) return; // on a ladder (floors.js)
    const bed = this.bedAt(e.x, e.z); // placed on top of them, or an old save: step off
    if (bed) {
      const dx = e.x - bed.s.x, dz = e.z - bed.s.z;
      if (Math.abs(dx) > Math.abs(dz)) e.x += Math.sign(dx) * 0.15; else e.z += (Math.sign(dz) || 1) * 0.15;
    }
    this._offSolid(e);
    // init at GROUND level (floor slab inside a building) — surfaceY would put
    // entities spawned on a footprint column onto the roof
    if (e.y === undefined) e.y = groundSupportY(this.vctx, e.x, e.z);
    // unbury: a body that dropped into a hole deeper than the auto-step (a
    // shot-out or blasted floor) ends up INSIDE the earth and can never climb
    // out again — the step-up below only reaches voxel tops within STEP, and
    // horizontal collision tests the wall rows above a building's floor slab,
    // never the entity's own height, so it just keeps walking through the
    // ground under the floor with its head poking out (report 7t495). Lift it
    // back to its column's ground level (floor slab inside a building).
    if (this.buriedAt(e.x, e.y, e.z)) {
      const g = groundSupportY(this.vctx, e.x, e.z), up = this.supportHeight(e.x, e.z, e.y + PLAYER.STEP);
      // on the stairs of a buried building that is only the next step, and "ground level" would be
      // the surface nine metres above
      if (up > e.y && up < g && buildingAtCell(this.vctx, Math.floor(e.x / V), Math.floor(e.z / V))?.vox.plan && !this.solidSpan(e.x, e.z, up + 0.05, up + (e.crawl ? ZOMBIE.CRAWL_HEIGHT : PLAYER.HEIGHT))) { e.y = up; return; }
      if (g > e.y) { e.y = g; return; }
    }
    const y = this.supportHeight(e.x, e.z, e.y + PLAYER.STEP);
    // only step UP if the body fits there — otherwise an entity overlapping a
    // wall column would ladder up the wall one voxel per tick to the roof
    // (crawlers only need clearance for their low profile, e.g. inside a hole)
    const head = e.crawl ? ZOMBIE.CRAWL_HEIGHT : PLAYER.HEIGHT;
    if (y > e.y + 0.01 && this.solidSpan(e.x, e.z, rowsY(this.vctx, e.x, y, e.z) + 0.05, y + head)) return;
    e.y = y;
  }

  // RPG blast: carve voxels (buildings + ground alike), AoE-damage entities.
  // `by`: whoever fired it. Players are safe from each other's blasts, not from
  // their own (report fx81z).
  explode(ex, ey, ez, by = null) {
    const { RADIUS, CARVE_RADIUS, DAMAGE, STRUCT_DAMAGE, BLOCK_DAMAGE } = EXPLOSION;
    blast(this, ex, ey, ez, RADIUS); // before the walls go that hold the panes
    const core = CARVE_RADIUS * 0.62; // inner radius that is punched clean through
    forEachVoxelInSphere(this.vctx, ex, ey, ez, CARVE_RADIUS, ({ gx, gy, gz, dist: d }) => {
      if (d <= core) {
        // inner core: blast clean through regardless of durability (visible
        // hole; the bedrock dig cap still applies inside damageVoxel)
        this.damageVoxel(gx, gy, gz, Infinity);
      } else {
        // fringe: falloff damage — durable blocks may only crack
        this.damageGround(gx, gy, gz, BLOCK_DAMAGE * (1 - d / CARVE_RADIUS));
      }
    });
    // Doors go before the wall they hang in (report 8uu1d). Measured to the nearest point
    // of the leaf, height included: a blast upstairs spares the front door.
    for (const d of this.doors.values()) {
      if (d.broken) continue;
      const { hx, hz } = this.doorAABB(d), off = (v, c, half) => Math.max(0, Math.abs(v - c) - half);
      const far = Math.hypot(off(ex, d.x, hx), off(ey, d.y + DOOR.HEIGHT / 2, DOOR.HEIGHT / 2), off(ez, d.z, hz));
      if (far > RADIUS) continue;
      d.hp -= far <= CARVE_RADIUS ? d.hp : STRUCT_DAMAGE * (1 - far / RADIUS);
      if (d.hp <= 0) { d.broken = true; this.events.push({ kind: 'doorBreak', x: d.x, z: d.z }); }
      this.dirty = true;
    }
    // fell trees within the blast
    for (const t of this.trees) {
      if (this.destroyedTrees.has(t.id)) continue;
      if (dist2(ex, ez, t.x, t.z) <= RADIUS * RADIUS) { this.destroyedTrees.add(t.id); this.dirty = true; }
    }
    let hits = 0, kills = 0; // zombies, for the marker of whoever fired
    // the whole body flies, up and away from the blast (no height: it hits all of it)
    const thrown = (e, d) => {
      const v = 3 + 6 * (1 - d / RADIUS), k = v / Math.max(0.5, dist(ex, ez, e.x, e.z));
      return { x: +((e.x - ex) * k).toFixed(2), y: +(v * 0.6).toFixed(2), z: +((e.z - ez) * k).toFixed(2) };
    };
    for (const z of this.zombies.values()) {
      if (z.dead) continue;
      const d = dist(ex, ez, z.x, z.z);
      if (d <= RADIUS) {
        hits++;
        if (applyDamage(z, DAMAGE * (1 - d / RADIUS), thrown(z, d))) kills++;
        hitFrom(this, z, { x: ex, z: ez, y: ey });
      }
    }
    for (const a of this.animals.values()) {
      const d = dist(ex, ez, a.x, a.z);
      if (a.dead || a.hp <= 0 || d > RADIUS) continue;
      hits++; a.by = by;
      if (applyDamage(a, DAMAGE * (1 - d / RADIUS), thrown(a, d))) kills++;
    }
    noise(this, ex, ez); hear(this, ex, ez, ey);
    for (const h of this.humans.values()) {
      if (h.dead || h.spectator || (h.controller && h.id !== by)) continue;
      // a player can be a storey above their own rocket, so for them height counts
      const d = h.controller ? Math.hypot(h.x - ex, (h.y ?? 0) + 0.9 - ey, h.z - ez) : dist(ex, ez, h.x, h.z);
      if (d > RADIUS) continue;
      const push = thrown(h, d);
      applyDamage(h, DAMAGE * (1 - d / RADIUS), push);
      h.lastDamage = this.time;
      if (d < RADIUS * 0.75) knockDown(this, h, push);
      provoke(this, h, by);
    }
    for (const [id, s] of this.structures) {
      const d = dist(ex, ez, s.x, s.z);
      if (d <= RADIUS) {
        s.hp -= STRUCT_DAMAGE * (1 - d / RADIUS);
        if (s.hp <= 0) {
          if (s.garrison) { const g = this.humans.get(s.garrison); if (g) g.stationedStructure = null; }
          this.structures.delete(id);
          this.dirty = true;
        }
      }
    }
    this.events.push({ kind: 'explosion', x: ex, y: ey, z: ez, radius: RADIUS, ...(hits ? { by, hit: 1, ...(kills ? { kill: 1 } : {}) } : {}) });
  }

  // ---- intent handlers (called from index.js with the controlling human) ----

  // Store the latest input; movement is integrated once per tick in applyControlledInput.
  handleInput(h, msg) {
    if (h.dead) return;
    h.input = msg.move ? { x: msg.move.x, z: msg.move.z } : { x: 0, z: 0 };
    // Stance is a level, not an edge (inputs are re-sent every 50 ms). Standing
    // back UP is refused while something is overhead (headroom.js) — the same gate
    // setCrawl applies to zombies, or the player pops up inside a lintel. It is asked
    // again with every input, so they stand up by themselves once there is room.
    const wantCrouch = !!msg.crouch, letGo = h.down && !wantCrouch;
    h.down = wantCrouch; h.up = !!msg.up; // both held, for swimming and flying
    if (h.swim || h.mantle || h.fly) { /* there it is a way to go and no stance: tickSwim; climbing it stays as it is */ }
    else if (!wantCrouch && h.crouch && !canStand(this, h)) {
      if (letGo) this.events.push({ kind: 'noHeadroom', target: h.id });
    } else {
      h.crouch = wantCrouch;
    }
    h.sprint = !!msg.sprint && (!h.crouch || !!h.swim);
    if (msg.jump) h.jump = true; // consumed next tick
    if (typeof msg.yaw === 'number') h.yaw = msg.yaw;
    if (typeof msg.pitch === 'number') h.pitch = msg.pitch;
  }

  // Full 3D player controller: y-aware horizontal collision with auto step-up,
  // gravity, jump, and landing/standing on terrain or voxel tops (roofs).
  applyControlledInput(h, dt) {
    // spawn on the FLOOR, not the roof: support at ~ground level, not the highest top
    if (h.y === undefined) h.y = groundSupportY(this.vctx, h.x, h.z);
    if (h.fly) { tickFly(this, h, dt); return; }
    if (h.mantle ? tickMantle(this, h, dt) : h.jump && startMantle(this, h) && tickMantle(this, h, dt)) return;
    const mv = h.input || { x: 0, z: 0 };
    const mlen = Math.hypot(mv.x, mv.z);
    if (mlen >= 0.01) {
      // normal movement is a WALK; sprinting (Shift) is what outruns zombies
      // and water slows it down, but not a second time who is crouching
      const depth = depthAt(this, h.x, h.y, h.z), low = h.crouch && !h.swim && depth <= WATER.HIPS;
      const speed = (low ? PLAYER.CROUCH_SPEED
        : (h.sprint && maySprint(this, h, dt) ? PLAYER.MOVE_SPEED : PLAYER.WALK_SPEED) * slowed(depth)) * (1 + yard.owns(h, 'boots') / 100) * dt;
      const tx = h.x + (mv.x / mlen) * speed;
      const tz = h.z + (mv.z / mlen) * speed;
      this._moveHoriz(h, tx, h.z); // per-axis -> slide along walls
      this._moveHoriz(h, h.x, tz);
    }
    // ladder: hanging on it replaces gravity entirely (jumping lets go)
    const lad = h.jump ? null : this.ladderAt(h.x, h.z, h.y);
    if (lad) { h.swim = false; this._climbLadder(h, lad, dt); return; }
    h.ladderIdle = 0; // off the rungs: the next grab starts with a fresh grip
    if (tickSwim(this, h, dt)) return;
    // jump
    if (h.jump && h.grounded) { h.vy = PLAYER.JUMP_SPEED; h.grounded = false; h.leapt = true; h.leapFrom = h.y; h.outOfWater = depthAt(this, h.x, h.y, h.z) > WATER.HIPS; }
    h.jump = false;
    // gravity + vertical resolve
    h.vy = (h.vy || 0) - PROJECTILE.GRAVITY * dt;
    const was = h.y;
    h.y += h.vy * dt;
    if (h.vy > 0) { // up to the ceiling and no further
      const y = riseTo(this, h, was, h.y);
      if (y < h.y) { h.y = y; h.vy = 0; }
    }
    // Step-up stays available while crouched: fitting through a low gap is
    // decided by the horizontal span test in _moveHoriz, and a crouched player
    // still has to climb the ramp of a dug tunnel to get out of it.
    let support = this.supportHeight(h.x, h.z, h.y + (this.buriedAt(h.x, h.y, h.z) ? PLAYER.STEP + V / 2 : this._foothold(h))); // (earth stops nobody, it lifts; its surface may be 25 cm over the block)
    if (was - h.y > V) support = Math.max(support, this.supportHeight(h.x, h.z, was + 0.05)); // so fast that a roof lies between two ticks
    const bed = this.bedAt(h.x, h.z); // jumped onto it
    if (bed && h.y >= bed.top - (h.leapt ? 0.05 : 0.35)) support = Math.max(support, bed.top);
    const box = this.solids.within(h.x, h.z, Math.min(was, h.y) - 0.05, was + PLAYER.STEP);
    if (box) { // it carries whoever came from above; one who is inside (an old save) walks out
      const top = boxTop(box, h.x, h.z);
      if (was >= top - (h.leapt || box.kind !== 'car' && box.h > 1.2 ? 0.05 : PLAYER.STEP)) support = Math.max(support, top);
    }
    if (support > was + 0.01 && !h.crouch && h.y <= support && mustDuck(this, h, rowsY(this.vctx, h.x, support, h.z))) h.crouch = true; // up into a window: handleInput has them stand up again
    if (h.y <= support) { h.y = support; h.vy = 0; h.grounded = true; h.leapt = false; if (h.dropped) { h.dropped = false; setFree(this, h); } } // land / step-up
    else h.grounded = false;
  }

  // The ladder a body at (x,z,y) is hanging on, or null. A ladder is grabbed
  // from any side within LADDER.REACH of its column, from the ground at its
  // foot up to the top grip (LADDER.TOP_MARGIN below its head, which is level
  // with the storey floor it serves).
  ladderAt(x, z, y) {
    for (const s of this.structures.values()) {
      if (s.type !== 'ladder') continue;
      if (dist2(x, z, s.x, s.z) > LADDER.REACH * LADDER.REACH) continue;
      const base = this.baseOf(s);
      const top = base + (s.h || STRUCT_HEIGHT.ladder) - LADDER.TOP_MARGIN;
      if (y < base - 0.6 || y > top + 0.4) continue;
      return { s, base, top };
    }
    return null;
  }

  // Vertical resolve while on a ladder: push the move stick INTO the rungs to
  // climb, away to descend, sideways to hold, nothing to hang and then slide
  // down. The climb stops under a ceiling (only the hatch column is open) and at
  // the top grip, where stepping off sideways puts the body on the storey floor.
  _climbLadder(h, lad, dt) {
    const mv = h.input || { x: 0, z: 0 };
    const mlen = Math.hypot(mv.x, mv.z);
    // Which way is up is judged against the ladder's FACE — its rungs look along
    // local +z, turned by the structure's rot — and NOT against the direction to
    // its column (report ysgbe). Standing beside the ladder rather than square in
    // front of it, walking at the rungs points almost sideways PAST the column,
    // which scored below the threshold: the body hung there doing nothing while
    // the player walked into the wall, and the ladder read as unclimbable.
    const nx = Math.sin(lad.s.rot || 0), nz = Math.cos(lad.s.rot || 0);
    // No input holds the rungs for GRIP_TIME before the slide starts. Sliding
    // the instant the keys go quiet dumps anyone who pauses at the top back
    // onto the ground floor, which is most of what "the ladder does not get me
    // upstairs" felt like; letting go for longer still walks you down.
    h.ladderIdle = mlen >= 0.01 ? 0 : (h.ladderIdle || 0) + dt;
    let vy = h.ladderIdle > LADDER.GRIP_TIME ? -LADDER.SLIDE_SPEED : 0;
    if (mlen >= 0.01) {
      const into = -(mv.x * nx + mv.z * nz) / mlen; // pushing at the rungs
      vy = into > 0.25 ? LADDER.CLIMB_SPEED : into < -0.25 ? -LADDER.CLIMB_SPEED : 0;
      // Near the top, walking away means "step off onto the storey floor", not
      // "climb down": hold the height while there is floor within a step ahead
      // of the body, so the horizontal move carries it out of the hatch instead
      // of sinking under the slab (which then blocks the way out entirely). The
      // band is a whole STEP rather than the top grip alone because letting go
      // for an instant up there starts the slide, and a player who then walks
      // off would otherwise ride the rungs all the way back down.
      if (vy < 0 && h.y >= lad.top - PLAYER.STEP) {
        const ax = h.x + (mv.x / mlen) * PLAYER.RADIUS * 2;
        const az = h.z + (mv.z / mlen) * PLAYER.RADIUS * 2;
        if (this.supportHeight(ax, az, h.y + PLAYER.STEP) >= h.y - 0.05) vy = 0;
      }
    }
    // Climbing UP hugs the column: the way up is the hatch the ladder stands in,
    // barely wider than the body, so a climber holding on from one side would
    // ram its head into the storey floor a step up and stall there. Only while
    // rising — hugging on the way down would drag anyone standing next to the
    // hatch into it, and at the top it would fight the step-off.
    if (vy > 0) {
      const dx = lad.s.x - h.x, dz = lad.s.z - h.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.02) {
        const f = Math.min(1, (LADDER.HUG_SPEED * dt) / d);
        this._moveHoriz(h, h.x + dx * f, h.z);
        this._moveHoriz(h, h.x, h.z + dz * f);
      }
    }
    let y = Math.min(h.y + vy * dt, lad.top);
    // a body climbing outside the hatch would push its head through the storey
    // floor — stop it just under whatever is above
    if (y > h.y && this.solidSpan(h.x, h.z, y + 0.05, y + (h.crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT))) y = h.y;
    const support = this.supportHeight(h.x, h.z, y + PLAYER.STEP);
    h.y = Math.max(y, support);
    h.vy = 0;
    h.grounded = true; // rungs count as footing: no fall animation, jump lets go
  }

  // Horizontal move allowed only if nothing solid blocks the body ABOVE step
  // height (low ledges are auto-stepped by the vertical resolve). The check is
  // done at a LEADING-EDGE point (body radius ahead in the movement direction),
  // not the center — otherwise the eye can touch a wall face and the camera's
  // near plane clips through it.
  _moveHoriz(h, tx, tz) {
    // Crouching lowers BOTH ends of the span: the head so a low gap clears it,
    // and the feet because a crouched body gets no auto step-up. Leaving feet
    // at STEP would start the span above a 2-row hole and the player would
    // still be blocked by the very gap they are trying to use.
    const y = rowsOf(this, h); // 10 cm of pavement or a slope must not make a gap too low
    const feet = y + (h.crouch && !h.swim ? 0.05 : this._foothold(h));
    const head = y + (h.crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT);
    const R = 0.3; // body radius kept clear of walls (> camera near-plane reach)
    const lx = tx + Math.sign(tx - h.x) * R;
    const lz = tz + Math.sign(tz - h.z) * R;
    if (this.solidSpan(lx, lz, feet, head)) return; // wall blocks
    if (this.water.size && bankStops(this, h, lx, lz, feet, head)) return;
    // glass from the feet up, a low pane is no step. The gap to it is in the function
    if (paneStops(this.vctx, h.x, h.z, tx, tz, y + 0.05, head)) return;
    const bed = this.bedAt(lx, lz);
    if (bed && h.y < bed.top - 0.05 && !this.bedAt(h.x, h.z)) return; // never trap someone already on it
    // looked at every 10 cm: a sprinter's step is longer than a toolbox is deep
    const dx = lx - h.x, dz = lz - h.z, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.1));
    for (let i = 1; i <= n; i++) if (this._solidStops(h, h.x + (dx * i) / n, h.z + (dz * i) / n, head)) return;
    if (this._solidStops(h, tx, tz, head)) return;
    h.x = tx; h.z = tz;
  }

  // How far above themselves the feet find a hold. In a jump only on what one could have walked onto from
  // where it began, stairs for one: it pulls nobody up, that is climbing. Out of the water it does (swim.js).
  _foothold(h) {
    return h.leapt && !h.outOfWater ? Math.max(0.05, Math.min(PLAYER.STEP, h.leapFrom + PLAYER.STEP - h.y)) : PLAYER.STEP;
  }

  // Does a box keep this player from (x, z)? One has to come from above: a jump
  // only gets onto what is lower than itself, the rest is climbed (mantle.js). On top they walk over it; whoever is in it (an old save)
  // is free to leave.
  _solidStops(h, x, z, head) {
    const b = this.solids.within(x, z, h.y, head);
    if (!b || (b.top && head <= blockGroundY(this.vctx, x, z))) return false; // or in a tunnel under it
    const top = boxTop(b, x, z), here = solidHit(b, h.x, h.z) ? boxTop(b, h.x, h.z) : null;
    const hold = h.leapt ? 0.05 : PLAYER.STEP; // (no leap from the bonnet into the windscreen either)
    if (here !== null) return h.y >= here - hold && h.y < top - hold;
    if (h.y < top - 0.05) return true;
    return h.y < top && this.solidSpan(x, z, top + 0.05, top + head - h.y); // no room up there under this ceiling
  }

  handleAttack(h, msg) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead || h.attackCd > 0) return;
    if (h.seat) { getUp(this, h); return; } // first on one's feet
    const wId = equippedWeaponId(h);
    const w = weaponFor(wId);
    if (w.type === 'ranged' && usesMag(w)) {
      if (h.reload) return; // hands busy: the round isn't seated yet
      if (magRounds(h, wId, w) <= 0) {
        // empty magazine: reload automatically if there is ammo left, else click
        if (!this.startReload(h)) {
          this.events.push({ kind: 'dryFire', target: h.id });
          h.lastAction = { kind: 'ranged', weapon: wId, result: 'dryFire' };
        }
        return;
      }
      h.mags[wId] -= 1;
      this.spawnProjectile(h, w, msg.origin, msg.dir).damage *= 1 + yard.owns(h, 'sight') / 200;
      h.attackCd = w.cooldown;
      h.lastAction = { kind: 'ranged', weapon: wId, result: `fired ${w.ammo}` };
      if (h.mags[wId] <= 0) this.startReload(h); // last round out -> chamber the next
      this.pushBeltUpdate(h);
    } else if (w.type === 'ranged') {
      // magazine-less ranged (thrown grenade): straight off the belt
      if (ammoCount(h, w.ammo) <= 0) {
        this.events.push({ kind: 'dryFire', target: h.id });
        h.lastAction = { kind: 'ranged', weapon: wId, result: 'dryFire' };
        return;
      }
      consumeAmmo(h, w.ammo, 1);
      this.spawnProjectile(h, w, msg.origin, msg.dir).damage *= 1 + yard.owns(h, 'sight') / 200;
      h.attackCd = w.cooldown;
      h.lastAction = { kind: 'ranged', weapon: wId, result: `fired ${w.ammo}` };
      this.pushBeltUpdate(h);
    } else {
      let target = meleeHit(h.x, h.z, h.yaw, w, this.weaponTargets());
      // walls block player melee too (no punching zombies through walls)
      if (target && (this.losBlocked(
        h.x, (h.y ?? 0) + 1.4, h.z,
        target.x, (target.y ?? 0) + 1.2, target.z
      ) || this.reachBlocked(h, target))) target = null;
      // glass in between: the blow is spent on it, the next one lands
      if (target && smash(this, handOf(h, 1.4), handOf(target))) {
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: 'broke glass' };
        this.events.push({ kind: 'swing', target: h.id });
        h.attackCd = w.cooldown;
        return;
      }
      // nothing to fight: a placed torch under the crosshair pops back out as a
      // dropped item — checked before digging so you reclaim it instead of
      // mining the ground behind it
      if (!target && msg.origin && msg.dir) {
        const st = this._structureRayHit(msg.origin, msg.dir, Math.max(w.digReach || 0, (w.range || 1.5) + 0.6));
        if (st) {
          this._reclaimStructure(st);
          h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: `reclaimed ${st.type}` };
          this.events.push({ kind: 'swing', target: h.id });
          h.attackCd = w.cooldown;
          return;
        }
      }
      if (!target && msg.origin && msg.dir) {
        const res = strike(this, msg.origin, msg.dir, w.dig ? w.digReach || 4 : (w.range || 1.5) + 0.6);
        if (res) {
          h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: res };
          this.events.push({ kind: 'swing', target: h.id });
          h.attackCd = w.cooldown;
          return;
        }
      }
      // pickaxe (or any block-damaging tool): damage the aimed block / dig the ground
      if (w.dig && msg.origin && msg.dir) {
        const res = this._damageAimedBlock(msg.origin, msg.dir, w.digReach || 4, (w.blockDamage || 0) * (1 + yard.owns(h, 'tool') / 100));
        h.lastAction = { kind: 'dig', weapon: wId, result: res || 'miss' };
        if (res) { h.attackCd = w.cooldown; return; }
      }
      if (target) {
        applyDamage(target, w.damage * (1 + yard.owns(h, 'edge') / 100), pushFrom(target.x - h.x, target.z - h.z, w.damage));
        target.lastDamage = this.time;
        if (target.kind === 'animal') target.by = h.id;
        provoke(this, target, h.id);
        hitFrom(this, target, h);
        this.events.push({ kind: 'meleeHit', x: target.x, z: target.z, by: h.id, ...(target.hp <= 0 ? { kill: 1 } : {}) });
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: `hit ${target.id}` };
      } else if (w.blockDamage > 0 && msg.origin && msg.dir) {
        // no enemy in the swing: chip the building block you're aiming at (no
        // tree one-shots / no ground digging for general weapons)
        const res = this._damageAimedBlock(msg.origin, msg.dir, (w.range || 1.5) + 0.6, w.blockDamage, { tree: false, ground: false });
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: res || 'miss' };
      } else {
        h.lastAction = { kind: 'melee', weapon: wId || 'fists', result: 'miss' };
      }
      this.events.push({ kind: 'swing', target: h.id });
      h.attackCd = w.cooldown;
    }
  }

  // Player pressed R.
  handleReload(h) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead) return;
    this.startReload(h);
  }

  // Kick off a reload of the equipped gun; the event carries the duration so
  // the client can run its own reload animation/HUD for exactly that long.
  // Returns false when there is nothing to reload.
  startReload(h) {
    const wId = equippedWeaponId(h);
    const w = wId ? WEAPONS[wId] : null;
    if (!w) return false;
    const t = beginReload(h, wId, w);
    if (!t) return false;
    this.events.push({ kind: 'reload', target: h.id, weapon: wId, time: t });
    return true;
  }

  // Apply damage to the voxel at a global cell. Returns 'damaged', 'broken', or
  // null (no solid voxel there / indestructible bedrock at the dig cap).
  damageVoxel(gx, gy, gz, dmg) {
    const m = voxelMaterialAt(this.vctx, gx, gy, gz);
    if (!m) return null;
    const k = vkey(gx, gy, gz);
    if (this.destroyed.has(k)) return null;
    // dig cap: cells at/below the absolute bedrock level never break, so a
    // support floor always exists and tunnels bottom out at a constant depth
    if (gy <= BEDROCK_VY) return null;
    const cur = (this.voxHealth.get(k) ?? durabilityOf(m)) - dmg;
    this.dirty = true;
    if (cur <= 0) {
      this.destroyed.add(k);
      this.voxHealth.delete(k);
      if (this.vctx.slabs) { const ci = columnInfo(this.vctx, gx, gz); if (gy === ci.tVy) this.voxHealth.delete(slabKey(ci, gx, gz)); } // its slab goes with it
      for (const s of this.structures.values()) if (s.on === k) this._reclaimStructure(s); // its torch falls
      activateAround(this, gx, gy, gz); // nearby water equalizes into the hole
      settle(this, gx, gy, gz); // and panes it held fall
      return 'broken';
    }
    this.voxHealth.set(k, cur);
    return 'damaged';
  }

  // The same for the slab of a pavement (slabs.js), which lies on the block; null where there is none.
  damageSlab(gx, gz, dmg) {
    if (!this.vctx.slabs) return null;
    const ci = columnInfo(this.vctx, gx, gz);
    if (!slabIn(this.vctx, ci, gx, gz)) return null;
    const k = slabKey(ci, gx, gz), cur = (this.voxHealth.get(k) ?? durabilityOf('paving')) - dmg;
    this.dirty = true;
    if (cur > 0) { this.voxHealth.set(k, cur); return 'damaged'; }
    this.voxHealth.delete(k);
    this.destroyed.add(k);
    return 'broken';
  }

  // Damage from outside: what lies on a block takes it first, the block what is left over.
  damageGround(gx, gy, gz, dmg) {
    if (this.vctx.slabs) {
      const ci = columnInfo(this.vctx, gx, gz);
      if (gy === ci.tVy && slabIn(this.vctx, ci, gx, gz)) {
        const hp = this.voxHealth.get(slabKey(ci, gx, gz)) ?? durabilityOf('paving');
        this.damageSlab(gx, gz, dmg);
        dmg -= hp;
      }
    }
    if (dmg > 0) this.damageVoxel(gx, gy, gz, dmg);
  }

  // A chasing zombie that can't reach its target gnaws whatever blocks the way:
  // a placed structure (wall/gate/bench/tower) or the building/terrain column
  // between it and the target. Voxel columns are eaten BOTTOM-UP through the
  // body rows — chewing only the ray-hit cell would leave knee-height voxels
  // that still block movement forever. Returns true if something was damaged
  // (the caller spends the attack cooldown on it).
  zombieChew(z, target) {
    const zy = rowsOf(this, z) ?? 0, ay = zy + 1.1; // everything here is counted in rows
    let dx = target.x - z.x, dy = ((target.y ?? 0) + 1.1) - ay, dz = target.z - z.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    dx /= d; dy /= d; dz /= d;
    // placed structures first — march the bite ray through their collision boxes. Glass goes with
    // one bite, unless a wall stands before it (in the wall itself the panes go first)
    let walled = false;
    const glass = (x, zz) => {
      if (walled) return false;
      if (biteGlass(this, z, Math.floor(x / V), Math.floor(zz / V))) return true;
      walled = buildingBlockedAt(this.vctx, x, zz, z.crawl ? CRAWL_BODY_K : BODY_K, zy);
      return false;
    };
    if (glass(z.x, z.z)) return true;
    for (let t = 0.2; t <= ZOMBIE.CHEW_RANGE; t += 0.15) {
      const x = z.x + dx * t, y = ay + dy * t, zz = z.z + dz * t;
      const dr = this.doorBlockingAt(x, zz);
      if (dr && y >= dr.y && y <= dr.y + DOOR.HEIGHT) {
        dr.hp -= ZOMBIE.BLOCK_DAMAGE * (z.jaws || 1);
        this.events.push({ kind: 'dig', x: dr.x, y: dr.y + 1, z: dr.z });
        if (dr.hp <= 0) {
          dr.broken = true;
          this.events.push({ kind: 'doorBreak', x: dr.x, z: dr.z });
        }
        this.dirty = true;
        return true;
      }
      for (const s of this.structures.near(x, zz)) {
        const id = s.id;
        if (!blocks(s)) continue;
        const half = structHalf(s.type);
        if (Math.abs(x - s.x) > half || Math.abs(zz - s.z) > half) continue;
        const base = this.baseOf(s);
        // a low thing is still something to bite
        if (y < base || y > base + Math.max(heightOf(s), STRUCTURES[s.type]?.height ? 2 : 0)) continue;
        s.hp -= ZOMBIE.BLOCK_DAMAGE * (z.jaws || 1);
        this.events.push({ kind: 'dig', x: s.x, y: base + 1, z: s.z });
        if (s.hp <= 0) {
          if (s.garrison) { const g = this.humans.get(s.garrison); if (g) g.stationedStructure = null; }
          this.structures.delete(id);
        }
        this.dirty = true;
        return true;
      }
      if (glass(x, zz)) return true;
    }
    // a pane beside the ray that a shoulder hangs on
    for (const [i, k] of [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) if (i * dx + k * dz > -0.1 && biteGlass(this, z, Math.floor((z.x + i) / V), Math.floor((z.z + k) / V))) return true;
    // The bite ray leaves the mouth at chest height, which is exactly where a
    // firing port is: aimed at the wall UNDER a window it sails through the
    // opening and finds nothing, so that column could never be chewed at all
    // and a breach order sent to it dropped itself after three "misses". Where
    // chest height is clear air, work DOWN the body span — a zombie that can
    // reach through a hole still has the wall below it to eat.
    let hit = raycastVoxel(this.vctx, z.x, ay, z.z, dx, dy, dz, ZOMBIE.CHEW_RANGE);
    for (let k = z.crawl ? CRAWL_BODY_K : BODY_K; !hit && k >= 1; k--) {
      hit = raycastVoxel(this.vctx, z.x, zy + (k - 0.5) * V, z.z, dx, dy, dz, ZOMBIE.CHEW_RANGE);
    }
    if (!hit) return false;
    // lowest intact voxel of the blocking column within the body span — a
    // CRAWLING zombie only needs a low hole, so it stops after 2 rows instead
    // of eating a full stand-height breach (and never gnaws the lintel above
    // an already-open crawl hole)
    const feetGy = Math.floor((zy + 0.05) / V);
    let gy = null;
    for (let k = feetGy; k <= feetGy + (z.crawl ? 1 : 3); k++) {
      if (solidVoxel(this.vctx, hit.gx, k, hit.gz)) { gy = k; break; }
    }
    if (gy === null) {
      if (z.crawl) return false; // crawl-sized hole already open
      gy = hit.gy;
    }
    const res = this.damageVoxel(hit.gx, gy, hit.gz, ZOMBIE.BLOCK_DAMAGE * (z.jaws || 1));
    if (!res) return false; // bedrock
    this.events.push({ kind: 'dig', x: (hit.gx + 0.5) * V, y: (gy + 0.5) * V, z: (hit.gz + 0.5) * V });
    return true;
  }

  _treeRayHit(origin, dir, reach) {
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const ux = dir.x / len, uy = dir.y / len, uz = dir.z / len;
    for (let t = 0; t <= reach; t += 0.25) {
      const x = origin.x + ux * t, y = origin.y + uy * t, z = origin.z + uz * t;
      const tree = this.treeAt(x, z);
      if (tree) {
        const base = surfaceY(this.vctx, tree.x, tree.z);
        if (y >= base && y <= base + TREE.HEIGHT * tree.scale) return { id: tree.id, x: tree.x, y: base + 1, z: tree.z };
      }
    }
    return null;
  }

  // First reclaimable placed structure (torch) along the aim ray, or null.
  _structureRayHit(origin, dir, reach) {
    const near = [];
    for (const s of this.structures.values()) {
      if (!RECLAIMABLE_STRUCT[s.type]) continue;
      if (dist2(origin.x, origin.z, s.x, s.z) <= (reach + 1) ** 2) near.push(s);
    }
    if (!near.length) return null;
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const ux = dir.x / len, uy = dir.y / len, uz = dir.z / len;
    for (let t = 0; t <= reach; t += 0.15) {
      const x = origin.x + ux * t, y = origin.y + uy * t, z = origin.z + uz * t;
      for (const s of near) {
        if (Math.abs(x - s.x) > 0.4 || Math.abs(z - s.z) > 0.4) continue;
        const base = this.baseOf(s);
        if (y < base || y > base + (STRUCT_HEIGHT[s.type] || 1)) continue;
        return s;
      }
    }
    return null;
  }

  // Where the ground went from under something that lies on it, it comes down. Asked when anything was dug at all.
  _itemsFall() {
    if (this._itemsAt === this.vctx.smooth.version) return;
    this._itemsAt = this.vctx.smooth.version;
    for (const d of this.droppedItems.values()) { const y = this.supportHeight(d.x, d.z, d.y - 0.28); if (d.y - 0.3 - y > 0.02) d.y = +(y + 0.3).toFixed(2); }
    for (const box of this.carBoxes.values()) box.settle();
    // the dead that sleep are not moved by anybody else (tick)
    if (this.sleepers) for (const z of this.zombies.values()) if (!z.climb && z.y - this.supportHeight(z.x, z.z, z.y + 0.02) > 0.02) this.groundEntity(z);
  }

  // Something that was on a structure lies on the ground there. `keep`: it is somebody's, so it is saved and crew
  // told to loot leave it alone.
  dropFrom(s, itemId, qty, { keep = false } = {}) {
    const at = this.dropSpot(s.x, s.z, s.y), y = (s.y !== undefined ? this.supportHeight(at.x, at.z, s.y) : groundSupportY(this.vctx, at.x, at.z)) + 0.3;
    const id = `d${dropSeq++}`;
    this.droppedItems.set(id, {
      id, itemId, qty, x: +at.x.toFixed(2), y: +y.toFixed(2), z: +at.z.toFixed(2), ...(keep ? { keep } : {}),
    });
  }

  // Knock a placed torch loose: the structure goes away and its item drops
  // where it stood, ready to be picked up and planted again.
  _reclaimStructure(s) {
    this.structures.delete(s.id);
    const itemId = RECLAIMABLE_STRUCT[s.type];
    this.dropFrom(s, itemId, 1);
    this.events.push({ kind: 'drop', item: itemId, x: s.x, z: s.z });
    this.dirty = true;
  }

  // Damage the first thing along the aim ray: a voxel (building block or earth)
  // or a tree (felled). `opts` gates tree felling and ground digging so general
  // weapons only chip building blocks (the pickaxe digs everything). Returns a
  // result string or null.
  _damageAimedBlock(origin, dir, reach, blockDamage, opts = {}) {
    const { tree: allowTree = true, ground: allowGround = true } = opts;
    const hit = raycastGround(this.vctx, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, reach);
    // a terrain hit counts only if this weapon may dig the ground
    const vDist = hit && (!hit.ground || allowGround) ? dist2(origin.x, origin.z, hit.x, hit.z) : Infinity;
    const tree = allowTree ? this._treeRayHit(origin, dir, reach) : null;
    const tDist = tree ? dist2(origin.x, origin.z, tree.x, tree.z) : Infinity;

    const minD = Math.min(vDist, tDist);
    if (minD === Infinity) return null;
    if (minD === tDist) {
      this.destroyedTrees.add(tree.id);
      this.dirty = true;
      this.events.push({ kind: 'dig', x: tree.x, y: tree.y, z: tree.z });
      return `tree:${tree.id}`;
    }
    // from above one meets the slab first, out of a hole beside it the earth
    if (hit.ground && dir.y < 0 && hit.y > openHeight(this.vctx, hit.x, hit.z) - 0.05) {
      const ci = columnInfo(this.vctx, hit.gx, hit.gz), slab = hit.gy === ci.tVy && this.damageSlab(hit.gx, hit.gz, blockDamage);
      if (slab) {
        this.events.push({ kind: 'dig', x: hit.x, y: hit.y + SLAB, z: hit.z });
        return `${slabKey(ci, hit.gx, hit.gz)}:${slab}`;
      }
    }
    const res = this.damageVoxel(hit.gx, hit.gy, hit.gz, blockDamage);
    if (!res) return null; // bedrock at the dig cap
    this.events.push({ kind: 'dig', x: hit.x, y: hit.y, z: hit.z });
    return `${hit.vkey}:${res}`;
  }

  // ---- searching containers (see search.js) ----
  handleSearch(h, msg) { if (!h.mantle) startSearch(this, h, msg); }
  handleSearchStop(h) { this.searches.delete(h.id); }
  handleTake(h, msg) { if (!h.mantle) takeFromContainer(this, h, msg); }
  handleCloseContainer(h) { closeContainer(this, h.id); closeStore(this, h); }
  tickSearches(dt) { tickSearches(this, dt); }
  leaveContainers(h) { leaveContainers(this, h); stopHold(this, h); }
  handleHold(h, msg) { if (!h.mantle) startHold(this, h, msg); }
  handleHoldStop(h) { stopHold(this, h); }
  containerState(c) { return containerState(this, c); }

  // ---- giving survivors orders and gear (see crew.js) ----
  handleCrewTalk(h, msg) { crew.talk(this, h, msg); }
  handleCrewOrder(h, msg) { crew.order(this, h, msg); }
  handleCrewBag(h, msg) { crew.openBag(this, h, msg); }
  leaveCrew(h) { crew.leaveCrew(this, h); }

  // ---- working at a bench (see bench.js) ----
  handleCraft(h, msg) { if (!this.story) bench.startCraft(this, h, msg); }
  handleBenchCancel(h, msg) { const s = !h.dead && !h.mantle && bench.benchAt(this, h, msg.id); if (s) bench.cancel(this, h, s); }
  handleBenchTake(h, msg) { const s = !h.dead && !h.mantle && bench.benchAt(this, h, msg.id); if (s) bench.take(this, h, s); }
  benchGone(s) { if (s.work) bench.spillBench(this, s); }
  chestGone(s) { spillChest(this, s); }

  // `free`: it costs nothing (the Romero menu, #88). Where it may stand is asked all the same.
  handlePlace(h, msg, { free = false } = {}) {
    if (this.story) return; // a story has no building (#64)
    if (h.mantle) return; // both hands are on the edge
    if (h.dead) return;
    const recipe = BUILD_RECIPES[msg.recipeId];
    if (!recipe || (recipe.bases && !this.opts.bases)) return;
    if (recipe.structure === 'glass') { placeGlass(this, h, msg, recipe.cost, free); return; }
    // snap to the center of a voxel cell (matches the client ghost)
    const x = (Math.floor(msg.x / WORLD.GRID) + 0.5) * WORLD.GRID;
    const z = (Math.floor(msg.z / WORLD.GRID) + 0.5) * WORLD.GRID;
    // build anywhere on open ground, or on the floor one stands on; only reject cells
    // already occupied by a wall voxel or an existing structure.
    const floor = floorFor(this.vctx, h, x, z);
    // (over a cupboard a lamp may hang; nothing else reaches into it)
    const lies = recipe.structure === 'bed', rot = lies ? bedTurn(msg.rot) : msg.rot || 0;
    const over = recipe.ceiling && this.solids.at(x, z, 0, floor), half = NOT_SOLID[recipe.structure] ? 0 : structHalf(recipe.structure) - 0.02;
    if (this.waterAt(x, z) || (!over && this.isSolid(x, z, false, false, floor)) || (half > 0 && this.solids.meeting(x, z, half, half, floor)) || (lies && !this.bedFits(x, z, rot, floor))) {
      this.events.push({ kind: 'placeBlocked', target: h.id });
      return;
    }
    if (recipe.structure === 'base' && baseInTheWay(this.structures.values(), x, z)) {
      this.events.push({ kind: 'placeBlocked', target: h.id, reason: TOO_CLOSE });
      return;
    }
    // A ceiling fixture rides up to the underside of whatever roofs the cell —
    // open sky means there is nothing to screw it to.
    let y = floor;
    if (recipe.ceiling) {
      const cy = ceilingY(this.vctx, x, z, 8, floor);
      if (cy === null) {
        this.events.push({ kind: 'placeBlocked', target: h.id, reason: 'Needs a ceiling above it' });
        return;
      }
      y = cy;
    }
    const b = this.buildingAt(x, z); // may be null (outdoors)
    if (!free && !this.canAffordCombined(h, recipe.cost)) {
      this.events.push({ kind: 'cantAfford', recipe: msg.recipeId, target: h.id });
      return;
    }
    if (!free) this.payCostCombined(h, recipe.cost);
    const id = `s${structSeq++}`;
    const def = STRUCTURES[recipe.structure];
    this.structures.set(id, {
      id,
      type: recipe.structure,
      x,
      z,
      rot,
      hp: def?.health || 100,
      buildingId: b ? b.id : null,
      ...(y !== undefined ? { y } : {}),
      ...(recipe.structure === 'base' ? { name: newBaseName(this), ...(h.username ? { by: h.username } : {}) } : {}),
      ...(recipe.def ? { ...recordOf(recipe.def), fx: gameFx(recipe.def) } : {}), // applied to every mode on /longsim
    });
    if (recipe.structure === 'base') adopt(this, this.structures.get(id));
    this.events.push({ kind: 'place', structure: recipe.structure, x, z });
    this.dirty = true;
  }

  // Is there room for a whole bed, with nobody standing there?
  bedFits(x, z, rot, floor) {
    const { hx, hz } = bedHalves(rot), y = floor ?? groundSupportY(this.vctx, x, z);
    const there = (e) => !e.dead && e.hp > 0 && Math.abs(e.x - x) < hx + 0.2 && Math.abs(e.z - z) < hz + 0.2 && Math.abs((e.y ?? y) - y) < 2;
    if ([this.humans, this.zombies, this.animals].some((all) => [...all.values()].some(there))) return false;
    return bedFits(x, z, rot, (px, pz) => this.isSolid(px, pz, false, false, floor) || this.waterAt(px, pz), (...r) => !!this.solids.meeting(...r, floor));
  }

  // Where a torch would hang if the player is looking at a wall within reach, or null.
  // `on` is the voxel that holds it: when that goes, the torch drops (damageVoxel).
  _torchSpot(h) {
    const eye = (h.y ?? 0) + (h.crouch ? PLAYER.CROUCH_EYE_HEIGHT : PLAYER.EYE_HEIGHT), pitch = h.pitch || 0;
    const d = { x: Math.sin(h.yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(h.yaw) * Math.cos(pitch) };
    const hit = raycastGround(this.vctx, h.x, eye, h.z, d.x, d.y, d.z, WALL_TORCH.REACH);
    if (!hit || hit.y < (h.y ?? 0) + WALL_TORCH.MIN_UP) return null; // the ground, or a ledge in it
    let nx, nz;
    if (hit.ground) { // a wall of earth is hardly ever straight
      const at = (x, y, z) => fieldAt(this.vctx, hit.x + x, hit.y + y, hit.z + z), g = [at(-0.1, 0, 0) - at(0.1, 0, 0), at(0, -0.1, 0) - at(0, 0.1, 0), at(0, 0, -0.1) - at(0, 0, 0.1)], l = Math.hypot(g[0], g[2]);
      if (l < Math.abs(g[1])) return null; // more floor or ceiling than wall
      nx = g[0] / l; nz = g[2] / l;
    } else {
      const before = cellOf(hit.x - d.x * 0.01, hit.y - d.y * 0.01, hit.z - d.z * 0.01);
      nx = before.gx - hit.gx; nz = before.gz - hit.gz;
      if (before.gy !== hit.gy || Math.abs(nx) + Math.abs(nz) !== 1) return null; // not the side of it
    }
    // nothing in between: a closed door, a placed wall, a pane
    if (intactOn(this.vctx, h.x, eye, h.z, hit.x, hit.y, hit.z).length) return null;
    for (let t = 0.2; t < hit.dist; t += 0.15) if (this.isSolid(h.x + d.x * t, h.z + d.z * t) && this.solidPointAt(h.x + d.x * t, eye + d.y * t, h.z + d.z * t)) return null;
    const x = hit.ground ? hit.x + nx * WALL_TORCH.OUT : nx ? (hit.gx + (nx > 0 ? 1 : 0)) * V + nx * WALL_TORCH.OUT : hit.x;
    const z = hit.ground ? hit.z + nz * WALL_TORCH.OUT : nz ? (hit.gz + (nz > 0 ? 1 : 0)) * V + nz * WALL_TORCH.OUT : hit.z;
    const y = hit.y - WALL_TORCH.GRIP;
    for (const s of this.structures.values()) if (s.wall && Math.hypot(s.x - x, s.y - y, s.z - z) < 0.4) return null;
    return { x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), rot: Math.atan2(nx, nz), wall: true, on: hit.vkey };
  }

  // Plant the equipped torch on the ground just in front of the player (first-
  // person placement, no build mode). Consumes one torch from the belt.
  handlePlaceTorch(h) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead || h.attackCd > 0) return;
    if (h.seat) { getUp(this, h); return; }
    const slot = h.belt[h.equipped];
    if (!slot || slot.id !== 'torch' || slot.qty <= 0) return;
    const onWall = this._torchSpot(h);
    if (onWall) {
      consumeAmmo(h, 'torch', 1);
      const id = `s${structSeq++}`;
      const b = this.buildingAt(onWall.x, onWall.z);
      this.structures.set(id, { id, type: 'torch', ...onWall, hp: STRUCTURES.torch.health, buildingId: b ? b.id : null });
      this.events.push({ kind: 'place', structure: 'torch', x: onWall.x, z: onWall.z });
      h.attackCd = 0.3;
      this.dirty = true;
      this.pushBeltUpdate(h);
      return;
    }
    // a point ~1.2 m ahead along the facing, snapped to a voxel-cell center
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const x = (Math.floor((h.x + fx * 1.2) / WORLD.GRID) + 0.5) * WORLD.GRID;
    const z = (Math.floor((h.z + fz * 1.2) / WORLD.GRID) + 0.5) * WORLD.GRID;
    const floor = floorFor(this.vctx, h, x, z);
    const low = (floor ?? h.y ?? 0) + 0.3;
    if (this.waterAt(x, z) || this.isSolid(x, z, false, false, floor) || intactOn(this.vctx, h.x, low, h.z, x, low, z).length) {
      this.events.push({ kind: 'placeBlocked', target: h.id });
      return;
    }
    consumeAmmo(h, 'torch', 1);
    const id = `s${structSeq++}`;
    const b = this.buildingAt(x, z);
    this.structures.set(id, {
      id, type: 'torch', x, z, rot: 0,
      hp: STRUCTURES.torch.health, buildingId: b ? b.id : null, ...(floor === undefined ? {} : { y: floor }),
    });
    this.events.push({ kind: 'place', structure: 'torch', x, z });
    h.attackCd = 0.3; // debounce
    this.dirty = true;
    this.pushBeltUpdate(h);
  }

  // Pick the ripe strawberries off a garden plot (E). The plot goes back to
  // bare soil and starts growing again. The cans that wait there come along.
  handleHarvest(h, msg) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead) return;
    const s = this.structures.get(msg.structureId);
    if (!s || s.type !== 'garden') return;
    const ripe = (s.crop || 0) >= CROP.STAGES - 1;
    if (!ripe && !s.cans) return;
    if (dist2(h.x, h.z, s.x, s.z) > CROP.HARVEST_RANGE * CROP.HARVEST_RANGE || !this.atHand(h, this.baseOf(s))) return;
    if (s.cans) {
      const cans = s.cans, over = addToBelt(h, 'food', cans, getItem('food'));
      if (over > 0) this.addPlayerMaterial(h, 'food', over);
      delete s.cans;
      this.dirty = true;
      this.pushBeltUpdate(h);
      this.events.push({ kind: 'harvest', item: 'food', qty: cans, target: h.id, x: s.x, z: s.z });
    }
    if (!ripe) return;
    const qty = CROP.YIELD_MIN + Math.floor(Math.random() * (CROP.YIELD_MAX - CROP.YIELD_MIN + 1));
    const leftover = addToBelt(h, 'strawberry', qty, getItem('strawberry'));
    if (leftover > 0) this.addPlayerMaterial(h, 'strawberry', leftover); // belt full -> your inventory
    s.crop = 0;
    s.growth = 0;
    this.dirty = true;
    this.pushBeltUpdate(h);
    this.events.push({ kind: 'harvest', item: 'strawberry', qty, target: h.id, x: s.x, z: s.z });
  }

  handleEat(h, msg) { if (!h.mantle) eat(this, h, msg.id, msg.zone); }
  handleUse(h, msg) { if (!h.mantle) yard.use(this, h, msg); }
  handleSit(h, msg) { if (!h.mantle && !h.fly) handleSit(this, h, msg); }
  blocks(s) { return blocks(s); }

  // Use the equipped consumable (left-click, like planting the torch). A plain
  // consumable (a berry) only ever heals its user; one flagged `assist` (the
  // medkit) is applied to the hurt ally you are looking at, and falls back to
  // your own wounds when nobody is in front of you.
  handleConsume(h) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead || h.attackCd > 0) return;
    const slot = h.belt[h.equipped];
    if (!slot || slot.qty <= 0) return;
    const def = getItem(slot.id);
    if (slot.id === 'rawmeat') { this.events.push({ kind: 'mustCook', target: h.id }); return; }
    if (this.opts.hunger && def?.feeds) { eat(this, h, slot.id); return; }
    if (!def || def.category !== 'consumable') return;
    if (isWeak(this, h) && !def.assist) { this.events.push({ kind: 'needFood', target: h.id }); return; }
    const target = (def.assist && this.healTarget(h)) || h;
    if (def.cups && !(h.cups?.[def.id] > 0)) { this.events.push({ kind: 'flaskEmpty', target: h.id }); return; }
    if (target.hp >= target.maxHp) { this.events.push({ kind: 'eatFull', target: h.id }); return; }
    if (def.cups) h.cups[def.id] -= 1; // the jar stays, the water goes
    else if (def.keep) { // a stool does not wear out, but one cannot sit down all the time
      if (this.time < (h.satAt ?? -99) + 60) { this.events.push({ kind: 'restedEnough', target: h.id }); return; }
      h.satAt = this.time;
    } else consumeAmmo(h, slot.id, 1);
    const more = def.feeds ? help(this.structures.values(), h.x, h.z, 'cook') : 0; // smoked
    const healed = Math.min((def.heal || 0) * (1 + more / 100), target.maxHp - target.hp);
    target.hp += healed;
    h.attackCd = def.useTime || CROP.EAT_TIME;
    this.pushBeltUpdate(h);
    // `by` is the medic: the healed player sees "+X HP", the medic sees whom
    // they patched up (the two are the same human for a berry).
    this.events.push({
      kind: 'eat', item: def.id, heal: Math.round(healed),
      target: target.id, by: h.id, name: target.name,
    });
  }

  // The ally an `assist` consumable would be applied to: the closest hurt
  // faction survivor / player inside a forward cone (MEDKIT.RANGE / .CONE),
  // never yourself and never a wandering stranger. Null when there is none.
  healTarget(h) {
    const fx = Math.sin(h.yaw);
    const fz = Math.cos(h.yaw);
    const cosHalf = Math.cos(MEDKIT.CONE);
    let best = null;
    let bestD = MEDKIT.RANGE * MEDKIT.RANGE;
    for (const other of this.humans.values()) {
      if (other === h || other.dead || other.spectator) continue;
      if (!other.faction && !other.controller) continue;
      if (other.hp <= 0 || other.hp >= other.maxHp) continue;
      const dx = other.x - h.x;
      const dz = other.z - h.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > bestD || !this.atHand(h, other.y ?? 0)) continue;
      const len = Math.sqrt(d2) || 1;
      if ((dx / len) * fx + (dz / len) * fz < cosHalf) continue; // behind / off to the side
      bestD = d2;
      best = other;
    }
    return best;
  }

  handleBeltMove(h, msg) {
    if (h.dead) return;
    const { from, to } = msg, qty = asked(msg.qty);
    if (!from || !to) return;
    if (from.zone === 'crew' || to.zone === 'crew') { crew.moveGear(this, h, msg); return; }
    // zones: 'belt' (equip slots), 'player' (private map), 'global' (the stash of where they stand).
    // The stash needs no dirty flag — index.js compares it every tick; belt + player ride the
    // targeted update below. What does not fit into the stash stays where it was.
    const gridFor = (zone) => (zone === 'global' ? gridOf(this, h)
      : zone === 'player' ? plainStash(h.inventory = h.inventory || {}) : null);
    const slotOk = (i) => Number.isInteger(i) && i >= 0 && i < h.belt.length;
    const fromGrid = gridFor(from.zone);
    const toGrid = gridFor(to.zone);
    if ((from.zone === 'belt' && !slotOk(from.index)) || (to.zone === 'belt' && !slotOk(to.index))) return;
    if (from.zone === 'belt' && to.zone === 'belt') {
      const tmp = h.belt[from.index];
      h.belt[from.index] = h.belt[to.index];
      h.belt[to.index] = tmp;
    } else if (from.zone === 'player' && to.zone === 'player') {
      sortSquare(h, from.id, to.index);
    } else if (fromGrid && to.zone === 'belt') {
      // take a stack from a grid into the slot it was dropped on
      const moved = putInSlot(h, to.index, from.id, Math.min(fromGrid.count(from.id), qty));
      if (!moved) return;
      fromGrid.take(from.id, moved);
    } else if (from.zone === 'belt' && toGrid) {
      const slot = h.belt[from.index];
      if (!slot) return;
      if (to.zone === 'player') aimSquare(h, slot.id, to.index);
      const left = toGrid.put(slot.id, slot.qty);
      if (left) { slot.qty = left; this.noRoom(h); } else h.belt[from.index] = null;
    } else if (fromGrid && toGrid && from.zone !== to.zone) {
      // player <-> stash (donate / take back)
      const n = Math.min(fromGrid.count(from.id), qty);
      if (!(n > 0)) return;
      if (to.zone === 'player') aimSquare(h, from.id, to.index);
      const left = toGrid.put(from.id, n);
      if (left) this.noRoom(h);
      fromGrid.take(from.id, n - left);
    }
    this.pushBeltUpdate(h);
  }

  // The stash took only a part of it, or nothing.
  noRoom(h) { this.events.push({ kind: 'noRoom', target: h.id }); }

  handleEquip(h, msg) {
    if (h.dead) return;
    h.reload = null; // switching weapons interrupts the reload
    if (msg.slot >= 0 && msg.slot < h.belt.length) {
      h.equipped = msg.slot;
    } else {
      h.equipped = -1;
    }
  }

  handlePickupArrow(h, msg) {
    if (h.mantle) return; // both hands are on the edge
    const p = this.projectiles.get(msg.projectileId);
    if (!p || !p.grounded || p.kind !== 'arrow') return; // a resting grenade is not loot
    if (dist2(h.x, h.z, p.x, p.z) > PROJECTILE.PICKUP_RANGE * PROJECTILE.PICKUP_RANGE || !this.atHand(h, p.y)) return;
    this.projectiles.delete(msg.projectileId);
    addToBelt(h, 'arrow', 1, getItem('arrow'));
    this.pushBeltUpdate(h);
    this.events.push({ kind: 'pickup', item: 'arrow', target: h.id });
  }

  // Drop an item from the belt, the own inventory or the stash into the world in front
  // of the player, where anyone can pick it up.
  handleDropItem(h, msg) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead) return;
    const from = msg.from || {}, n = asked(from.qty);
    let itemId = null, qty = 0;
    if (from.zone === 'belt') {
      const slot = Number.isInteger(from.index) ? h.belt[from.index] : null;
      if (!slot) return;
      itemId = slot.id; qty = slot.qty;
      h.belt[from.index] = null;
      this.pushBeltUpdate(h);
    } else if (from.zone === 'global') {
      itemId = from.id; qty = gridOf(this, h).take(from.id, n);
    } else if (from.zone === 'player') {
      itemId = from.id; qty = plainStash(h.inventory || {}).take(from.id, n);
      this.pushBeltUpdate(h);
    } else return;
    if (!getItem(itemId) || qty <= 0) return;
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const { x, z } = this.dropSpot(h.x + fx * 1.2, h.z + fz * 1.2, h.y);
    // support at the player's height so an indoor drop lands on the floor, not the roof
    const y = supportY(this.vctx, x, z, (h.y ?? 0) + PLAYER.STEP) + 0.3;
    const id = `d${dropSeq++}`;
    this.droppedItems.set(id, { id, itemId, qty, x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2) });
    this.events.push({ kind: 'drop', item: itemId, x, z });
  }

  // Pick up a dropped world item (range-checked) into the belt (overflow → global).
  handlePickupItem(h, msg) {
    if (h.mantle) return; // both hands are on the edge
    if (h.dead) return;
    const it = this.droppedItems.get(msg.id);
    if (!it) return;
    if (dist2(h.x, h.z, it.x, it.z) > (PLAYER.INTERACT_RANGE * 1.5) ** 2 || !this.atHand(h, it.y)) return;
    const leftover = addToBelt(h, it.itemId, it.qty, getItem(it.itemId));
    if (leftover > 0) this.addPlayerMaterial(h, it.itemId, leftover); // belt full -> your inventory
    this.droppedItems.delete(msg.id);
    this.pushBeltUpdate(h);
    this.events.push({ kind: 'pickup', item: it.itemId, target: h.id });
  }

  // mark that this human's belt changed (index.js sends targeted inventory update)
  pushBeltUpdate(h) {
    if (!this._beltDirty) this._beltDirty = new Set();
    this._beltDirty.add(h.id);
  }

  // ---- private utils ----
  _containerWorld(b, c) {
    if (c.wx !== undefined) return { x: c.wx, y: c.wy, z: c.wz }; // the boot of a car
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    return {
      y: containerY(b, c),
      x: b.pos.x + c.lx * cos - c.lz * sin,
      z: b.pos.z + c.lx * sin + c.lz * cos,
    };
  }

  // Sometimes drop materials where a zombie died (pickup via E, same world-item
  // flow as player drops). Capped so mass deaths can't flood the state broadcast.
  _dropZombieLoot(z) {
    if (this.story) return; // nothing but materials on the list
    if (this.sim) { this.sim.drops(z); return; }
    if (Math.random() >= ZOMBIE.DROP_CHANCE) return;
    if (this.droppedItems.size > 150) return;
    const at = this.dropSpot(z.x, z.z, z.y), y = supportY(this.vctx, at.x, at.z, (z.y ?? 0) + PLAYER.STEP) + 0.3;
    for (const [itemId, qty] of this._rollLootTable(ZOMBIE_DROPS, 1)) {
      const id = `d${dropSeq++}`;
      this.droppedItems.set(id, {
        id, itemId, qty,
        x: +at.x.toFixed(2), y: +y.toFixed(2), z: +at.z.toFixed(2),
      });
    }
  }

  _rollLoot(type, rng = Math.random) {
    if (this.sim) return this.sim.loot(type);
    return this._rollLootTable(lootOf(type), undefined, rng);
  }

  _rollLootTable(table, fixedRolls, rng = Math.random) {
    const total = table.reduce((s, e) => s + e[3], 0);
    const rolls = fixedRolls ?? 1 + Math.floor(rng() * 2);
    const out = [];
    for (let i = 0; i < rolls; i++) {
      let r = rng() * total;
      for (const [id, min, max, w] of table) {
        r -= w;
        if (r <= 0) {
          out.push([id, min + Math.floor(rng() * (max - min + 1))]);
          break;
        }
      }
    }
    return out;
  }

  // ---- serialization ----
  // Dynamic per-tick state (entities) sent to all clients.
  netState() {
    const players = [];
    for (const h of this.humans.values()) {
      players.push({
        id: h.id,
        name: h.username || h.name,
        x: +h.x.toFixed(2),
        y: +((h.y || 0) + (h.asleep ? h.bedTop || 0 : 0)).toFixed(2),
        z: +h.z.toFixed(2),
        yaw: +(h.seat ? h.seat.yaw : h.mantle ? h.mantle.yaw : h.yaw).toFixed(2),
        ...(h.seat ? { sit: netSeat(h) } : h.mantle ? { mantle: netMantle(h) } : h.controller && !h.grounded ? { air: 1 } : {}),
        hp: Math.round(h.hp),
        maxHp: h.maxHp,
        faction: h.faction,
        wandering: h.wandering,
        controlled: !!h.controller,
        stationed: h.stationedBuilding || null,
        tower: h.stationedStructure || null,
        ...(h.look ? { look: h.look } : {}), // story mode: people with a face of their own
        weapon: h.seat || h.mantle ? 'fists' : WEAPONS[equippedWeaponId(h)]?.look || equippedWeaponId(h) || 'fists',
        equipped: h.equipped, // belt slot index (for the owning client's HUD)
        ...(this.opts.hunger && h.controller && h.hunger !== undefined ? { hunger: Math.ceil(h.hunger) } : {}),
        ...netLungs(h),
        ...(h.swim ? { swim: 1 } : {}),
        ...(h.arriving ? { arriving: 1 } : {}), // still at the loading screen (arriving.js)
        ...(h.fly ? { fly: 1 } : {}), // the cheat (fly.js)
        ...(h.crouch && !h.seat ? { crouch: 1 } : {}), // drives the client's crawl pose
        ...(h.belt[h.equipped]?.id === 'torch' && !h.seat ? { torch: 1 } : {}), // no weapon, so `weapon` says nothing of it
        // AI humans: what they are doing (wheel), calling for help, mid-swing
        ...(h.controller ? {} : {
          mind: h.mind || 'idle',
          ...(h.order ? { order: h.order.type } : {}),
          ...(homeOf(this, h) ? { base: h.homeBase } : {}),
          ...(h.callUntil > this.time ? { call: 1 } : {}),
          ...(h.downUntil - GET_UP > this.time || h.asleep ? { down: 1 } : {}), // knocked over, or in bed
          ...(this.time - (h.struckAt ?? -9) < 0.45 && !h.shooting ? { hit: 1 } : {}),
          ...(this.time - (h.struckAt ?? -9) < 1.6 && h.shooting ? { aim: 1 } : {}),
        }),
      });
    }
    const zombies = [];
    for (const z of this.zombies.values()) {
      const zn = { id: z.id, x: +z.x.toFixed(2), y: +(z.y || 0).toFixed(2), z: +z.z.toFixed(2), yaw: +(z.yaw || 0).toFixed(2), hp: Math.round(z.hp), state: z.state };
      if (z.crawl) zn.crawl = 1; // drives the client's crawl animation
      if (z.from) zn.from = z.from; // [element, look key, whose body]: a fallen human
      if (z.maxHp) zn.maxHp = z.maxHp; // longsim: tougher ones
      if (z.type) zn.type = z.type;
      if (z.faction != null) zn.f = z.faction; // organized horde: which leader's plan it follows
      zombies.push(zn);
    }
    const projectiles = [];
    for (const p of this.projectiles.values()) {
      const pn = {
        id: p.id,
        kind: p.kind || 'arrow',
        x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
        vx: +p.vx.toFixed(2), vy: +p.vy.toFixed(2), vz: +p.vz.toFixed(2),
        grounded: p.grounded,
      };
      if (p.fuse != null) pn.fuse = +p.fuse.toFixed(2); // drives the blinking fuse light
      projectiles.push(pn);
    }
    const state = { players, zombies, projectiles, droppedItems: [...this.droppedItems.values()], events: this.events };
    if (this.opts.animals) Object.assign(state, netAnimals(this));
    const benches = bench.netBenches(this);
    if (benches.length) state.benches = benches;
    if (this.waveInfo) state.wave = this.waveInfo; // horde mode only
    return state;
  }

  // Structural snapshot (buildings safety/looted + structures + global voxels).
  // Sent on change. Damaged-voxel health as [vkey, fraction] (crack rendering).
  _voxHealthFracs() {
    const out = [];
    for (const [k, hp] of this.voxHealth) {
      const [gx, gy, gz] = parseVkey(k);
      const ci = columnInfo(this.vctx, gx, gz), m = gy === ci.tVy + 1 && slabIn(this.vctx, ci, gx, gz) ? 'paving' : columnMaterialAt(ci, gx, gy, gz) || 'wood';
      out.push([k, +(hp / durabilityOf(m)).toFixed(3)]);
    }
    return out;
  }

  // `update`: for those who have it all already (WELCOME). Then the hundreds of lamps and sofas of
  // Survival stay out while nothing has happened to them, and `gone` names those that fell.
  netWorld(update = false) {
    const buildings = {};
    for (const b of Object.values(this.buildings)) {
      buildings[b.id] = {
        safety: b.safety,
        containers: b.containers.map((c) => this.containerState(c)),
      };
    }
    const structures = [], brief = update && !!this.layout.sleepers;
    for (const s of this.structures.values()) {
      if (brief && s.town && s.hp === s.maxHp) continue;
      // `post`/`h` are look-only flags the client mesh builder needs (pathdebug
      // wall posts, ladder height) — they never change after placement.
      structures.push({
        id: s.id, type: s.type, x: s.x, z: s.z, rot: s.rot, hp: s.hp,
        garrison: s.garrison || null,
        ...(s.town ? { town: true } : {}), // stood there from the start: not on the map as something people built
        ...(s.crop ? { crop: s.crop } : {}), // garden: strawberry growth stage
        ...(s.cans ? { cans: s.cans } : {}), // garden: food that waits there
        ...(s.open ? { open: true } : {}), // gate
        ...(s.water !== undefined ? { fill: Math.floor(s.water / BARREL.CUP) } : {}), // rain barrel: cups in it
        ...(s.post ? { post: true } : {}),
        ...(s.on ? { on: true } : {}), // a street lamp that still burns
        ...(s.corner ? { corner: true } : {}), // the corner of a wall of /longsim: boards both ways
        ...(s.wall ? { wall: 1 } : {}), // torch
        ...(s.h ? { h: s.h } : {}),
        ...(s.y !== undefined ? { y: s.y } : {}), // ceiling fixtures carry their own height
        ...(s.cord ? { cord: s.cord } : {}), ...(s.at ? { at: s.at } : {}), ...(s.high ? { high: s.high } : {}), // story mode: lamps on a cord, furniture
        ...(s.name ? { name: s.name } : {}), ...(s.fx ? { fx: s.fx } : {}),
        ...(s.look || s.slim || s.tier || s.stage ? { look: s.look, slim: s.slim, tier: s.tier, stage: s.stage } : {}), // longsim
      });
    }
    const doors = [];
    for (const d of this.doors.values()) {
      doors.push({
        id: d.id, x: d.x, y: d.y, z: d.z, axis: d.axis, side: d.side,
        open: d.open, broken: d.broken, hp: d.hp,
      });
    }
    return {
      buildings,
      structures,
      ...(brief ? { gone: this._fixturesGone() } : {}),
      doors,
      destroyedTrees: [...this.destroyedTrees],
      ...(this.planted.length ? { planted: this.planted } : {}),
      vox: { destroyed: [...this.destroyed], health: this._voxHealthFracs(), glass: saveGlass(this.vctx) },
    };
  }

  _fixturesGone() {
    const out = [];
    for (const [kind, list] of [['lamp', this.layout.lamps], ['prop', this.layout.props], ['bed', this.layout.beds]]) for (let i = 0; i < (list?.length || 0); i++) if (!this.structures.has(`town:${kind}:${i}`)) out.push(`town:${kind}:${i}`);
    return out;
  }

  // Full layout (static) for the WELCOME message. The optional horde-arena
  // fields (terrain mod, trees off) are undefined for the classic world.
  netLayout() {
    return {
      seed: this.seed,
      ...(this.born ? { born: this.born } : {}),
      cities: this.cities,
      terrain: this.layout.terrain,
      trees: this.layout.trees,
      mode: this.layout.mode,
      bounds: this.layout.bounds,
      ...(this.layout.paint ? { paint: this.layout.paint, yard: this.layout.yard, lanes: this.layout.lanes, waters: this.layout.waters, areas: this.layout.areas } : {}), // roads and paving, the yard of the run (the town of /longsim)
    };
  }

  // Full water state ([[vkey, fill]]) — WELCOME only; runtime sync is deltas.
  // With a drawn landscape or basins { changed }: only what is no longer as shared/lakes.js fills it.
  netWater() {
    return this.waterBase ? { changed: this._waterChanged() } : [...this.water];
  }
  _waterChanged() {
    const out = [];
    for (const [k, f] of this.water) if (this.waterBase.get(k) !== f) out.push([k, f]);
    for (const k of this.waterBase.keys()) if (!this.water.has(k)) out.push([k, 0]);
    return out;
  }
  // The same for a save, with what still flows (the main game and /longsim).
  waterSnapshot() { return this.waterBase ? { changed: this._waterChanged(), active: [...this.waterActive], ...(this.layout.terrain.basins ? { basins: BASINS } : {}) } : [...this.water]; }
  // Older saves know nothing of water: then it stays as it was made. Ask after `destroyed` is filled.
  restoreWater(snap) {
    if (snap?.changed) {
      for (const [k, f] of snap.changed) if (f > 0) this.water.set(k, f); else this.water.delete(k);
      this.waterActive = new Set(snap.active);
    } else if (Array.isArray(snap)) {
      this.water = new Map(snap);
      this.waterActive = new Set(this.water.keys());
    }
    // saved before the ponds were water, or as deep as now: where somebody had dug beside or under one, it runs out
    if (this.waterBase && snap?.basins !== BASINS) for (const k of this.destroyed) activateAround(this, ...parseVkey(k));
    this._waterUnsettled = this.waterActive.size > 0;
  }

  // Saved before the ground was smooth (#49) or pavements were slabs (#45): what stood or lay right on a block with a
  // height of its own is a little in the ground now, or over it. Upstairs, in a tunnel and on a wall nothing
  // changes. Ask once `destroyed` and `voxHealth` are filled; a second time changes nothing.
  settleOnGround() {
    for (const m of [this.structures, this.humans, this.zombies, this.animals]) for (const e of m.values()) {
      if (typeof e.y !== 'number' || e.on) continue; // it follows the ground, or hangs on a wall
      const f = footing(this.vctx, e.x, e.z, e.y + V);
      if (Math.abs(e.y - f.block) < SLAB - 0.01 && e.y !== f.y) e.y = +f.y.toFixed(3);
    }
    for (const d of this.droppedItems.values()) { // they float a little, see handleDropItem
      const y = supportY(this.vctx, d.x, d.z, d.y - 0.3 + V);
      if (Math.abs(d.y - 0.3 - y) <= 0.8 && !this.buriedAt(d.x, y, d.z)) d.y = +(y + 0.3).toFixed(2);
    }
    for (const [k, hp] of this.voxHealth) { // the block was paving with 150 hp
      const [gx, gy, gz] = parseVkey(k), ci = columnInfo(this.vctx, gx, gz);
      if (gy === ci.tVy && ci.cover === 'paving' && !ci.b && hp >= durabilityOf('earth')) this.voxHealth.delete(k);
    }
  }

  // ---- persistence ----
  // Current time of day as a 0..1 phase (0 midnight, .25 sunrise, .5 noon).
  // Sent on WELCOME rather than the raw origin so a client whose wall clock is
  // off by minutes still lights the world the way everyone else sees it.
  dayPhase() {
    const p = ((Date.now() - this.dayOrigin) / 1000 / DAYCYCLE.LENGTH) % 1;
    return p < 0 ? p + 1 : p;
  }

  snapshot() {
    const buildings = {};
    for (const b of Object.values(this.buildings)) {
      buildings[b.id] = {
        safety: b.safety,
        containers: b.containers.map((c) => ({
          id: c.id, searched: !!c.searched, ...(c.stored ? { stored: true } : {}),
          ...(this.containerItems.get(c.id)?.length ? { items: this.containerItems.get(c.id) } : {}),
        })),
      };
    }
    const survivors = [];
    for (const h of this.humans.values()) {
      // persist faction survivors (not transient player controllers, not wanderers)
      if (h.faction && !h.controller) {
        const at = h.seat?.out || h; // beside the bed, not in it
        survivors.push({
          id: h.id, name: h.name, x: at.x, z: at.z, hp: h.hp, maxHp: h.maxHp,
          stationedBuilding: h.stationedBuilding, belt: h.belt, faction: true,
          inventory: h.inventory, mags: h.mags, order: savedOrder(h), ...(h.by ? { by: h.by } : {}),
          ...(homeOf(this, h) ? { homeBase: h.homeBase } : {}), ...(h.stationedStructure ? { post: h.stationedStructure } : {}),
        });
      }
    }
    return {
      map: MAP_VERSION, // reset.js
      seed: this.seed,
      ...(this.born ? { born: this.born } : {}),
      dayOrigin: this.dayOrigin,
      ...(this.opts.hunger ? { hunger: 1 } : {}), // the cans were counted, see applySnapshot
      globalInventory: this.globalInventory,
      buildings,
      structures: [...this.structures.values()],
      ...(this.layout.beds ? { beds: 1 } : {}), // the bedrooms have got theirs, see applySnapshot
      survivors,
      ...(this.opts.animals ? { animals: saveAnimals(this) } : {}),
      destroyedTrees: [...this.destroyedTrees],
      voxDestroyed: [...this.destroyed],
      voxHealth: [...this.voxHealth],
      glass: saveGlass(this.vctx),
      water: this.waterSnapshot(),
      doors: [...this.doors.values()].map((d) => ({ id: d.id, open: d.open, hp: d.hp, broken: d.broken })),
      ...(this.clans ? { clans: this.clans.save() } : {}),
      ...(this.opts.bases ? { dropped: [...this.droppedItems.values()].filter((d) => d.keep) } : {}),
    };
  }

  applySnapshot(snap) {
    if (!snap) return;
    this.born = snap.born || 0;
    if (this.clans) this.clans = new Clans(snap.clans);
    if (snap.dayOrigin) this.dayOrigin = snap.dayOrigin;
    this.globalInventory = snap.globalInventory || {};
    // Before players got hungry the gardens filled the stash day and night: with 1.8 million cans
    // nobody would ever go hungry. Cut once, when such a world is first loaded.
    if (this.opts.hunger && !snap.hunger && this.globalInventory.food > HUNGER.STASH_AT_FIRST) {
      console.log(`[world] the stash held ${this.globalInventory.food} cans from before hunger, now ${HUNGER.STASH_AT_FIRST}`);
      this.globalInventory.food = HUNGER.STASH_AT_FIRST;
    }
    for (const [id, bs] of Object.entries(snap.buildings || {})) {
      const b = this.buildings[id];
      if (!b) continue;
      b.safety = bs.safety;
      for (const cs of bs.containers || []) {
        const c = b.containers.find((c) => c.id === cs.id);
        if (!c) continue;
        c.searched = !!(cs.searched ?? cs.looted); // `looted`: saves from before loot windows
        if (cs.stored) c.stored = true;
        if (Array.isArray(cs.items)) this.containerItems.set(c.id, cs.items);
      }
    }
    // vctx references this.destroyed — refill in place, never replace the Set
    this.destroyed.clear();
    for (const k of snap.voxDestroyed || []) this.destroyed.add(k);
    this.voxHealth.clear();
    for (const [k, hp] of snap.voxHealth || []) this.voxHealth.set(k, hp);
    loadGlass(this.vctx, snap.glass || []);
    if (!snap.glass) clearRuins(this); // saved before there was any
    this.restoreWater(snap.water);
    this.structures.clear(); // the same map: it knows this world, and takes the boxes of the beds away
    for (const s of snap.structures || []) {
      this.structures.set(s.id, s);
      const n = parseInt(String(s.id).slice(1), 10);
      if (!isNaN(n) && n >= structSeq) structSeq = n + 1;
    }
    this.destroyedTrees = new Set(snap.destroyedTrees || []);
    if (!snap.beds) addBeds(this, this.layout, { careful: true }); // saved before there were any: once
    // door positions are layout-deterministic — only patch the mutable state
    for (const ds of snap.doors || []) {
      const d = this.doors.get(ds.id);
      if (d) { d.open = ds.open; d.hp = ds.hp; d.broken = ds.broken; }
    }
    loadAnimals(this, snap.animals);
    for (const d of snap.dropped || []) {
      this.droppedItems.set(d.id, d);
      const n = parseInt(String(d.id).slice(1), 10);
      if (n >= dropSeq) dropSeq = n + 1;
    }
    this.settleOnGround();
    // made into people by restoreSurvivors (stationed.js)
    this._restoreSurvivors = snap.survivors || [];
  }
}
