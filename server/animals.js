// Deer and rabbits: they graze, stand, stroll, and run from people and from shots.
//
// A kind of their own (`world.animals`), on purpose: everything that loops over zombies or
// humans (safety, waves, towers, survivors looking for enemies) knows nothing of them. What does
// know: shots and blows (World.weaponTargets), blasts, the state message, saving, and hunting.
//
// No path search. They walk straight on, turn aside where a body does not fit, and give a spot up
// after a while. `free` holds every rule about where one may go.

import { ANIMAL, WATER } from '../shared/constants.js';
import { makeRng } from '../shared/worldgen.js';
import { groundSupportY } from '../shared/voxel.js';
import { bodyOpenAt } from './combat.js';

const LOOK_EVERY = 0.4; // s between looks around, staggered
const STEP = 0.6; // m up or down in one step: a voxel and a bit
const LEAP = 1.6; // m up, for one that is stuck in a hole
const STRIDE = 0.9; // m at a time: what runs must not run through a fence (with its body around it that is 1.4 m thick)
const EDGE = 245; // m: the village of /longsim ends at 250
const TURNS = [0, 1, -1, 2, -2, 3, -3].map((n) => (n * Math.PI) / 6);
const WAYS = Array.from({ length: 12 }, (_, i) => (i * Math.PI) / 6);

// All of them with the same fields in the same order from the start: added one by one as they came
// up, every look at an animal was slow, and the loop over them was the dearest part of it all.
const animal = ({ id, type, x, y, z, yaw, hp, herd, home, dead = false, rot = 0 }) => ({
  id, kind: 'animal', type, x, y, z, yaw, hp, maxHp: ANIMAL[type].health, herd, home, dead, rot, state: dead ? 'dead' : 'graze',
  at: null, far: false, rest: 2, look: null, was: hp, leap: 0, dug: null, alarm: 0, from: null, run: 0, way: null, wait: 0, stuck: 0, t: null, to: null, houses: null, push: null, by: null,
});
export const livingAnimals = (world) => [...world.animals.values()].filter((a) => !a.dead && a.hp > 0);
// Dice of their own, so that nothing else in the world falls differently because animals are in it.
const dice = makeRng((Date.now() ^ 0xa41) >>> 0);
const between = ([lo, hi], r = dice()) => lo + (hi - lo) * r;
const far = (a, x, z) => Math.hypot(a.x - x, a.z - z);

// How far (x, z) is from the walls of a house; 0 inside.
function fromHouse(b, x, z) {
  const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0), dx = x - b.pos.x, dz = z - b.pos.z;
  return Math.hypot(Math.max(0, Math.abs(dx * c + dz * s) - b.size.w / 2), Math.max(0, Math.abs(dz * c - dx * s) - b.size.d / 2));
}
const housesNear = (world, x, z, r) => Object.values(world.buildings).filter((b) => !b.buried && fromHouse(b, x, z) < r);
const wet = (world, x, z, y) => world.waterAt(x, z, 0.4) || (world.water.size > 0 && y < WATER.LEVEL + 0.01);
const offMap = (world, x, z) => !!world.layout.areas && (world.layout.bounds ? x < world.layout.bounds.x0 + 5 || x > world.layout.bounds.x1 - 5 || z < world.layout.bounds.z0 + 5 || z > world.layout.bounds.z1 - 5 : Math.max(Math.abs(x), Math.abs(z)) > EDGE);

// ---- where they live ----

// Replaces whatever animals there are. Dice of its own: the rest of a world must not change
// because animals came.
export function populateAnimals(world, count) {
  world.animals.clear();
  const rng = makeRng((world.seed ^ 0xa41) >>> 0), areas = (world.layout.areas || []).filter((a) => ['forest', 'copse', 'meadow'].includes(a.kind));
  const good = (x, z, room) => {
    const y = groundSupportY(world.vctx, x, z);
    return !offMap(world, x, z) && !wet(world, x, z, y) && bodyOpenAt(world, x, z) && !housesNear(world, x, z, room).length;
  };
  const place = () => {
    const a = rng() * Math.PI * 2;
    if (world.layout.areas) {
      if (!areas.length) return null;
      const o = areas[Math.floor(rng() * areas.length)], r = o.kind === 'meadow' ? Math.sqrt(rng()) : between([0.9, 1.1], rng()); // the rim of a wood, anywhere on a meadow
      return [o.x + Math.cos(a) * o.rx * r, o.z + Math.sin(a) * o.rz * r];
    }
    if (!world.trees.length) return null;
    const t = world.trees[Math.floor(rng() * world.trees.length)], r = between([3, 8], rng());
    return [t.x + Math.cos(a) * r, t.z + Math.sin(a) * r];
  };
  const find = (at, room, tries = 60) => { for (let i = 0; i < tries; i++) { const p = at(); if (p && good(p[0], p[1], room)) return p; } return null; };
  let id = 0, herd = 0;
  for (const type of ['deer', 'rabbit']) {
    for (let left = count[type] || 0; left > 0;) {
      const n = Math.min(left, Math.round(between(ANIMAL.HERD[type], rng()))), home = find(place, ANIMAL.FROM_HOUSE + 0.5);
      left -= n;
      if (!home) continue;
      herd++;
      for (let i = 0; i < n; i++) {
        const [x, z] = (i && find(() => { const a = rng() * Math.PI * 2, r = between([1.2, 4], rng()); return [home[0] + Math.cos(a) * r, home[1] + Math.sin(a) * r]; }, ANIMAL.FROM_HOUSE)) || home;
        const def = ANIMAL[type], a = animal({ id: `a${id++}`, type, x, y: groundSupportY(world.vctx, x, z), z, yaw: rng() * Math.PI * 2, hp: def.health, herd: `h${herd}`, home: { x: home[0], z: home[1] } });
        world.animals.set(a.id, a);
      }
    }
  }
}

// ---- moving ----

// May it set its feet on (x, z)? Returns the height there, or null. What it already violates it
// may leave: a wall drawn around it, a chest put on its back.
function free(world, a, x, z) {
  const d = Math.hypot(x - a.home.x, z - a.home.z);
  if (d > ANIMAL.LEASH && d > far(a, a.home.x, a.home.z)) return null;
  if (offMap(world, x, z)) return null;
  const y = world.supportHeight(x, z, a.y + (a.leap > 0 ? LEAP : STEP));
  if (y > a.y + (a.leap > 0 ? LEAP : STEP) || y < a.y - STEP) return null;
  if (world.buriedAt(x, y, z) || wet(world, x, z, y)) return null; // buried: the slope is steeper than a step
  a.houses ||= housesNear(world, a.home.x, a.home.z, ANIMAL.LEASH + 10).map((b) => ({ b, x: b.pos.x, z: b.pos.z, r2: (Math.hypot(b.size.w, b.size.d) / 2 + 1) ** 2 }));
  for (const { b, x: bx, z: bz, r2 } of a.houses) { if ((x - bx) ** 2 + (z - bz) ** 2 > r2) continue; const o = fromHouse(b, x, z); if (o < 1 && o <= fromHouse(b, a.x, a.z)) return null; }
  const yard = world.sim?.plans;
  if (yard?.inside(x, z) && !yard.inside(a.x, a.z)) return null;
  // with nobody within 80 m its middle has to fit, not its whole body: that is a fifth of the work
  if (a.far && a.state !== 'run' ? world.isSolid(x, z, false, false, y) || world.treeAt(x, z, 0.35) : !bodyOpenAt(world, x, z, false, y) && bodyOpenAt(world, a.x, a.z, false, a.y)) return null;
  return y;
}

// `m` metres along `way`, turning aside where it has to. False when there is no way on.
function go(world, a, way, m) {
  while (m > 1e-6) {
    const s = Math.min(a.leap > 0 ? 0.5 : STRIDE, m); // out of a hole from ledge to ledge
    let moved = false;
    for (const t of TURNS) {
      const w = way + t, x = a.x + Math.sin(w) * s, z = a.z + Math.cos(w) * s, y = free(world, a, x, z);
      if (y === null) continue;
      a.x = x; a.y = y; a.z = z; a.yaw = w; moved = true;
      break;
    }
    if (!moved) return false;
    m -= s;
  }
  return true;
}

// ---- fear ----

// It runs from (x, z), and everybody of its herd with it.
function scare(world, a, x, z) {
  for (const o of world.animals.values()) if (o.herd === a.herd && !o.dead && o.hp > 0) {
    o.alarm = ANIMAL.CALM; o.from = { x, z };
    if (o.state !== 'run') { o.state = 'run'; o.run = between(ANIMAL.FLEE); o.way = null; o.wait = 0; }
  }
}
export function noise(world, x, z, r = ANIMAL.HEAR_SHOT) {
  for (const a of world.animals.values()) if (!a.dead && a.hp > 0 && far(a, x, z) <= r) scare(world, a, x, z);
}

// The way to run: as much away as there is room for, and never into the arms of who is after it.
function wayOut(world, a) {
  const away = Math.atan2(a.x - a.from.x, a.z - a.from.z), close = far(a, a.from.x, a.from.z) < 4;
  let best = null, bs = -Infinity;
  for (const t of WAYS) {
    const w = away + t, c = Math.cos(t);
    if (close && c < -0.3) continue;
    let room = 0;
    for (const m of [0.5, 1, 1.5, 3, 5]) { if (!roomAt(world, a, w, m)) break; room = m; }
    if (room < 1.5) continue;
    const score = c + room * 0.15 + dice() * 0.2;
    if (score > bs) { bs = score; best = w; }
  }
  return best;
}
// Only a look ahead: `free` for every step is asked when it gets there.
function roomAt(world, a, w, m) {
  const x = a.x + Math.sin(w) * m, z = a.z + Math.cos(w) * m, d = Math.hypot(x - a.home.x, z - a.home.z);
  if (d > ANIMAL.LEASH && d > far(a, a.home.x, a.home.z)) return false;
  return m <= 1.5 ? free(world, a, x, z) !== null || (a.leap > 0 && bodyOpenAt(world, x, z)) : bodyOpenAt(world, x, z) && !world.waterAt(x, z, 0.4) && !offMap(world, x, z);
}

// No way on. A few times without getting anywhere, and it is in a hole: then it jumps for a while (LEAP).
function jam(a) { a.stuck = (a.stuck || 0) + 1; if (a.stuck > 2) { a.leap = 10; a.stuck = 0; } }

function run(world, a, dt) {
  if (a.wait > 0) { a.wait -= dt; return; } // cornered: it stands
  a.way ??= wayOut(world, a);
  const m = Math.min(ANIMAL[a.type].run * dt, a.run);
  if (a.way === null || !go(world, a, a.way, m)) { a.way = null; jam(a); a.wait = 0.5 + dice() * 0.5; return; }
  a.run -= m;
  if (a.run <= 0) { a.stuck = 0; a.state = 'stand'; a.way = null; }
}

// ---- a quiet day ----

function choose(world, a) {
  const r = a.leap > 0 ? 1 : dice(), lost = far(a, a.home.x, a.home.z) > ANIMAL.ROAM;
  if (!lost && r < 0.45) { a.state = 'graze'; a.t = 5 + dice() * 12; return; }
  if (!lost && r < 0.65) { a.state = 'stand'; a.t = 2 + dice() * 5; return; }
  // to a new spot near home; whoever is not the first of the herd stays near the others
  let first = a;
  for (const o of world.animals.values()) if (o.herd === a.herd && !o.dead) { first = o; break; }
  const at = !lost && first !== a && far(first, a.home.x, a.home.z) < ANIMAL.ROAM ? first : a.home, reach = at === a.home ? (lost ? 8 : ANIMAL.ROAM - 3) : 7;
  const w = dice() * Math.PI * 2, q = Math.sqrt(dice()) * reach;
  a.to = { x: at.x + Math.sin(w) * q, z: at.z + Math.cos(w) * q };
  a.state = 'walk'; a.t = (far(a, a.to.x, a.to.z) / ANIMAL[a.type].walk) * 1.5 + 4;
}
function stroll(world, a, dt) {
  a.t = (a.t ?? dice() * 8) - dt;
  if (a.state === 'walk' && a.to) {
    const d = far(a, a.to.x, a.to.z);
    if (d > 0.6 && go(world, a, Math.atan2(a.to.x - a.x, a.to.z - a.z), Math.min(d, ANIMAL[a.type].walk * dt))) { if (a.t > 0) return; } else if (d > 0.6) {
      jam(a); // a look round, then somewhere else
      a.state = 'stand'; a.to = null; a.t = 0.5 + dice() * 0.5; return;
    }
    if (d <= 0.6) a.stuck = 0;
    a.state = 'graze'; a.to = null; a.t = 4 + dice() * 10; return;
  }
  if (a.t <= 0) choose(world, a);
}

// ---- the tick ----

// `people`: whom they fear (World.prey)
export function tickAnimals(world, dt, people) {
  const n = (world._animalTick = (world._animalTick || 0) + 1);
  const now = (world._animalTime = (world._animalTime || 0) + dt);
  let i = 0;
  for (const a of world.animals.values()) { // nothing is written on those whose turn it is not
    i++;
    if (a.dead) {
      if ((a.rot -= dt) <= 0) removeAnimal(world, a.id);
      continue;
    }
    if (a.hp <= 0) {
      Object.assign(a, { dead: true, hp: 0, state: 'dead', rot: world.day });
      world.events.push({ kind: 'animalDie', id: a.id, type: a.type, x: +a.x.toFixed(2), y: +a.y.toFixed(2), z: +a.z.toFixed(2), push: a.push, ...(a.by ? { by: a.by } : {}) });
      continue;
    }
    // nobody within AWAKE to see it: every tenth tick; within half of that: every other one; between: every fifth
    if ((n + i) % (a.far ? ANIMAL.REST_EVERY : a.state === 'run' ? 1 : a.rest || 2)) continue;
    const t = now - (a.at ?? now - dt); a.at = now;
    if ((a.look = (a.look ?? (i % 5) * 0.08) - t) <= 0) { a.look = LOOK_EVERY; look(world, a, people); }
    if (a.hp < (a.was ?? a.maxHp)) scare(world, a, ...hurtFrom(a, people));
    a.was = a.hp;
    if (a.leap > 0) a.leap -= t;
    if (a.dug !== world.destroyed.size) { a.dug = world.destroyed.size; a.y = Math.min(a.y, world.supportHeight(a.x, a.z, a.y + 0.1)); } // somebody dug: the ground may have gone
    if (world.solids.at(a.x, a.z, 0, a.y)) world._offSolid(a); // something was put there
    if (a.alarm > 0) { a.alarm -= t; if (a.state === 'run') { run(world, a, t); continue; } if (a.alarm > 0) continue; a.state = 'walk'; a.to = { ...a.home }; a.t = (far(a, a.home.x, a.home.z) / ANIMAL[a.type].walk) * 1.5 + 4; }
    stroll(world, a, t);
  }
}

function look(world, a, people) {
  const notice = ANIMAL[a.type].notice;
  let near = null, nd = Infinity;
  a.far = true; a.rest = 5;
  for (const p of people) {
    const d = far(a, p.x, p.z);
    if (d < ANIMAL.AWAKE) { a.far = false; if (d < ANIMAL.AWAKE / 2) a.rest = 2; }
    if (d < nd && d < notice * (p.crouch || p.sneak ? 0.5 : 1)) { nd = d; near = p; }
  }
  if (near && !world.losBlocked(near.x, (near.y ?? a.y) + 1.2, near.z, a.x, a.y + 0.6, a.z)) {
    const on = a.state === 'run';
    scare(world, a, near.x, near.z);
    if (on) a.run = Math.max(a.run, 8); // still after it
  }
}
function hurtFrom(a, people) {
  if (a.push) return [a.x - a.push.x, a.z - a.push.z];
  let at = [a.x + dice() - 0.5, a.z + dice() - 0.5], nd = 40;
  for (const p of people) { const d = far(a, p.x, p.z); if (d < nd) { nd = d; at = [p.x, p.z]; } }
  return at;
}

export function removeAnimal(world, id) { world.animals.delete(id); world._animalsAll = true; }

// ---- telling the clients, and saving ----

// Those that changed since the last call; all of them once a second, so that late joiners and
// what is gone sort themselves out.
const cm = (v) => Math.round(v * 100) / 100;
export function netAnimals(world) {
  const said = (world._animalsSaid ||= new Map()), all = world._animalsAll !== false || (world._animalNet = (world._animalNet || 0) + 1) % 15 === 0, out = [];
  if (all) { said.clear(); world._animalsAll = false; world._animalNet = 0; }
  for (const a of world.animals.values()) {
    const l = said.get(a.id); // most of them stand still: nothing is written for those
    if (l && Math.abs(l.x - a.x) < 0.005 && Math.abs(l.y - a.y) < 0.005 && Math.abs(l.z - a.z) < 0.005 && Math.abs(l.yaw - a.yaw) < 0.005 && l.s === a.state) continue;
    const s = { id: a.id, t: a.type === 'deer' ? 'd' : 'r', x: cm(a.x), y: cm(a.y), z: cm(a.z), yaw: cm(a.yaw), s: a.state, ...(a.dead ? { dead: 1 } : {}) };
    said.set(a.id, s); out.push(s);
  }
  return { animals: out, ...(all ? { animalsAll: 1 } : {}) };
}

export const saveAnimals = (world) => [...world.animals.values()].map(({ id, type, x, y, z, yaw, hp, herd, home, dead, rot }) => ({ id, type, x, y, z, yaw, hp, herd, home, ...(dead ? { dead, rot } : {}) }));
// Replaces them. A save from before there were animals has no list: then those the world was made
// with stay, and are in the next save.
export function loadAnimals(world, list) {
  if (!Array.isArray(list) || !world.opts.animals) return;
  world.animals.clear(); world._animalsAll = true;
  for (const s of list) if (ANIMAL[s?.type]) world.animals.set(s.id, animal(s));
}
