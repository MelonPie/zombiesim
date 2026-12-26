// Zombie spawning + per-tick AI: wander, chase, attack, migrate.

import { goalCell } from './solids.js';
import { ZOMBIE, HORDE_LLM } from '../shared/constants.js';
import { V, CRAWL_BODY_K, solidVoxel } from '../shared/voxel.js';
import { makeRng } from '../shared/worldgen.js';
import { dist, dist2, applyDamage, pushFrom, moveToward, bodyOpenAt, rowsOf } from './combat.js';
import { chaseMove, setCrawl, followPath, findHumanPath } from './path.js';
import { smash, handOf } from './glass.js';
import { laneClear } from './humanNav.js';
import { owns } from './yard.js';
import { tickClimb } from './floors.js';
import { indoorsOf, tickAlarm, endAlarm } from './alarm.js';

// How close a chewing zombie must be to its stand-off spot to bite from it.
// Loose enough that crowd separation cannot keep bumping it out of range,
// tight enough that the bite ray runs perpendicular into the target column.
const CHEW_STANCE = 0.6;

let zombieSeq = 0;

export function spawnZombie(world, buildingId, x, z) {
  const id = `z${zombieSeq++}`;
  const zmb = {
    id,
    kind: 'zombie',
    x,
    z,
    hp: ZOMBIE.MAX_HEALTH,
    buildingId,
    state: 'idle',
    target: null,
    attackCd: 0,
    wanderTimer: 0,
    wx: x,
    wz: z,
  };
  world.zombies.set(id, zmb);
  return zmb;
}

// Populate buildings with zombies based on a seed (skips a set of guaranteed-safe ones).
export function populateZombies(world, seed, safeBuildingIds = new Set()) {
  const rng = makeRng(seed ^ 0x9e3779b9);
  for (const b of Object.values(world.buildings)) {
    if (safeBuildingIds.has(b.id)) {
      b.safety = 'safe';
      continue;
    }
    if (b.dead) { // so many, each in a place of its own in one of the rooms
      const [lo, hi] = b.dead, spots = [], n = lo + Math.floor(rng() * (hi - lo + 1));
      for (const [, s] of b.spots.map((q) => [rng(), q]).sort((p, q) => p[0] - q[0])) if (spots.length < n && spots.every((q) => dist(...q, ...s) > 0.9) && !world.solids.at(...s, 0.35, undefined, 'bed')) spots.push(s); // not into each other, nor where a bed stands now (shared/beds.js)
      for (const [x, z] of spots) spawnZombie(world, b.id, x, z);
      b.safety = spots.length ? 'unsafe' : 'safe';
      continue;
    }
    const count = Math.floor(rng() * 4); // 0-3 zombies
    // world-aligned interior extents from the voxel descriptor (rot=π/2 swaps
    // w/d, so using size.w on world-x would drop spawns into the wall ring)
    const ex = Math.max(0.5, (b.vox.nx * 0.5) / 2 - 0.8);
    const ez = Math.max(0.5, (b.vox.nz * 0.5) / 2 - 0.8);
    for (let i = 0; i < count; i++) {
      const x = b.pos.x + (rng() - 0.5) * 2 * ex;
      const z = b.pos.z + (rng() - 0.5) * 2 * ez;
      const at = goalCell(world, x, z); // not in a cupboard
      spawnZombie(world, b.id, at.x, at.z);
    }
    if (count > 0) b.safety = 'unsafe';
  }
}

// A leader's order (organized horde, see HordeBrain.js): head for the faction's
// staging/breach point before hunting. Returns true if the order consumed this
// tick. It must run BEFORE the target scan below, which overwrites z.state and
// returns unconditionally whenever any human is in range.
//
// Three escape hatches guarantee an order can never strand a zombie: prey in
// biting distance always wins, arrival releases it (a 'hold' order stages
// instead, until the brain releases the faction), and it expires outright.
// `dig`: a real excavation under the wall, not a trick. The zombie gnaws a
// crawl-height corridor that dips beneath the building's floor slab and comes
// up inside — and because it is genuine carved voxels, it renders for free,
// persists, is reused by the rest of the faction and by later waves, and a
// crouched player can crawl through it too.
//
// The whole thing rests on one invariant: CARVE, THEN MOVE. groundEntity puts
// an entity on the first solid voxel below its head, so a zombie that steps
// into uncarved ground is simply pushed back up to the surface — the engine
// enforces the invariant, no bookkeeping required. (And a properly carved
// cavity is not "buried": buriedAt tests the voxel at the feet, which is the
// hole itself, so the unbury rule of report 7t495 never fires here.)
// The order is over, and why: 'arrived' and 'through' are orders carried out, anything
// else is one given up. /battle keeps score of it (obedience.js).
function endOrder(z, why) {
  z.order = null;
  z.orderDone = true;
  z.orderEnd = why;
  z.digging = false;
}

function digOrder(world, z, dt, o) {
  z.state = 'plan';
  setCrawl(world, z, true);

  const dx = o.to.x - o.from.x, dz = o.to.z - o.from.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;
  const along = Math.max(0, Math.min(len, (z.x - o.from.x) * ux + (z.z - o.from.z) * uz));
  if (along >= len - 0.4) { // out the far end, inside the fortress
    endOrder(z, 'through');
    return false;
  }

  const ahead = Math.min(len, along + 0.5); // the next column along the line
  const px = o.from.x + ux * ahead, pz = o.from.z + uz * ahead;
  // A smooth dip: zero at both mouths, deepest in the middle. Shallow enough
  // per column that walking in and out is an ordinary step, not a climb.
  // The dip closes early (by 70% of the way) so the last stretch is carved at
  // floor level INSIDE the building. Riding the curve all the way to the end
  // would surface the zombie under the floor slab, where it is inside the
  // fortress by map coordinates but still buried — and it just keeps digging.
  const f = ahead / len;
  const dip = HORDE_LLM.DIG_DEPTH * Math.sin(Math.PI * Math.min(1, f / 0.7));
  const floorY = (o.surfaceFrom + (o.surfaceTo - o.surfaceFrom) * f) - dip;

  const gx = Math.floor(px / V), gz = Math.floor(pz / V);
  const gy0 = Math.floor((floorY + 0.05) / V);
  let blocked = -1;
  for (let k = 0; k < CRAWL_BODY_K; k++) {
    if (solidVoxel(world.vctx, gx, gy0 + k, gz)) { blocked = gy0 + k; break; }
  }

  if (blocked >= 0) { // carve first
    if (z.attackCd <= 0) {
      const res = world.damageVoxel(gx, blocked, gz, ZOMBIE.BLOCK_DAMAGE);
      z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
      z.yaw = Math.atan2(px - z.x, pz - z.z);
      if (res) {
        world.events.push({ kind: 'dig', x: (gx + 0.5) * V, y: (blocked + 0.5) * V, z: (gz + 0.5) * V });
        z.orderUntil = world.time + HORDE_LLM.DIG_TIMEOUT;
      } else if ((z.orderMiss = (z.orderMiss || 0) + 1) >= 3) {
        endOrder(z, 'nothing to bite'); // bedrock or nothing to bite — do not dig forever
        return false;
      }
    }
    return true;
  }

  z.orderMiss = 0;
  // Step directly rather than through moveToward. The normal horizontal
  // collider is a 2D test against a building's own wall rows, measured from
  // the BUILDING's floor and not the entity's height — so it cannot tell a
  // tunnel running under a wall from the wall itself, and a digger could never
  // pass beneath one. Carve-then-move above is what keeps this honest: the only
  // cells we ever step into are the ones we just hollowed out.
  const step = ZOMBIE.CRAWL_SPEED * dt;
  const d = Math.hypot(px - z.x, pz - z.z) || 1;
  const k = Math.min(step, d) / d;
  z.yaw = Math.atan2(px - z.x, pz - z.z);
  z.x += (px - z.x) * k;
  z.z += (pz - z.z) * k;
  return true;
}

// A human it could walk up to and bite right now. Distance alone is not enough: the
// defenders stand behind their walls, two steps from everyone gnawing on the outside,
// and dropping the plan for prey nobody can reach sent half the horde to the doors
// (measured on /battle: 50% obeyed). Looked up four times a second, it walks the lane.
function preyInReach(world, z, humans) {
  if (world.time < (z.preyAt ?? 0)) return z.prey && !z.prey.dead && z.prey.hp > 0 ? z.prey : null;
  z.preyAt = world.time + 0.25;
  z.prey = null;
  let bd = HORDE_LLM.ORDER_BREAK ** 2;
  for (const h of humans) {
    if (h.dead || h.hp <= 0) continue;
    const d = dist2(z.x, z.z, h.x, h.z);
    if (d >= bd) continue;
    const y = z.y ?? 0, hy = h.y ?? 0;
    // no lane leads onto a car or a crate, but standing beside it is near enough
    if (world.solidAt?.(h.x, h.z, 0, h.y) ? Math.abs(hy - y) < 2.6 && !world.losBlocked(z.x, y + 1.2, z.z, h.x, hy + 1.2, h.z)
      : Math.abs(hy - y) < 2 && laneClear(world, z, h.x, h.z, h.y)) { bd = d; z.prey = h; }
  }
  return z.prey;
}

// Bite straight ahead into whatever column is in front of THIS zombie, which is also how
// a crowd widens a breach: each eats the bit of wall it faces. Where that is gone already,
// reach over for the column the order is about.
function gnaw(world, z, o) {
  const nx = o.through.x - o.chew.x, nz = o.through.z - o.chew.z, nl = Math.hypot(nx, nz) || 1;
  return world.zombieChew(z, { x: z.x + nx / nl, y: z.y ?? 0, z: z.z + nz / nl })
    || world.zombieChew(z, { x: o.chew.x, y: z.y ?? 0, z: o.chew.z });
}

// Orders or not, it is still a zombie: seeing a human close by, window or no window, it
// may forget the plan and go for them. Its `obey` is the chance that it does not.
function tempted(world, z, humans) {
  if (z.tempt) {
    if (world.time < z.tempt) return true;
    z.tempt = null;
  }
  if (!(z.obey < 1) || world.time < (z.temptAt ?? 0)) return false;
  const eye = (z.y ?? 0) + (z.crawl ? 0.5 : 1.5);
  const seen = humans.some((h) => !h.dead && h.hp > 0 && dist2(z.x, z.z, h.x, h.z) < HORDE_LLM.TEMPT_RANGE ** 2
    && !world.losBlocked(z.x, eye, z.z, h.x, (h.y ?? 0) + 1.4, h.z));
  z.temptAt = world.time + (seen ? HORDE_LLM.TEMPT_EVERY : 0.3);
  if (!seen || Math.random() < z.obey) return false;
  z.tempt = world.time + HORDE_LLM.TEMPT_FOR;
  z.strayed = (z.strayed || 0) + 1;
  return true;
}

const indoors = (world, z) => Object.values(world.buildings).some((b) =>
  Math.abs(z.x - b.pos.x) < b.size.w / 2 - 0.6 && Math.abs(z.z - b.pos.z) < b.size.d / 2 - 0.6);

function followOrder(world, z, dt, humans) {
  const o = z.order;
  if (!o) return false;

  // Prey in reach beats any plan, but only for as long as it is in reach: whoever gets
  // away from it has not turned the whole attack around.
  if (!z.digging && (preyInReach(world, z, humans) || tempted(world, z, humans))) { z.distracted = true; return false; }
  if (z.distracted) {
    z.distracted = false;
    z.orderUntil = world.time + HORDE_LLM.ORDER_TIMEOUT;
    if (indoors(world, z)) { endOrder(z, 'through'); return false; } // in already: hunt on
  }
  // The clock only runs while nothing happens: getting closer resets it, and so does
  // standing in line at a wall that mates are chewing (theirs is dropped when their
  // bites stop hitting anything, so a line cannot wait forever).
  const left = dist(z.x, z.z, o.x, o.z);
  if (left < (z.orderBest ?? Infinity) - 1 || (o.chew && left < 5)) {
    z.orderBest = Math.min(left, z.orderBest ?? Infinity);
    z.orderUntil = world.time + HORDE_LLM.ORDER_TIMEOUT;
  }
  if (world.time > (z.orderUntil ?? 0) || world.time > (z.orderSince ?? Infinity) + HORDE_LLM.ORDER_TIMEOUT * 4) {
    endOrder(z, 'timeout');
    return false;
  }

  // Digging has its own loop: it carves a corridor rather than heading for a
  // point, and it is under the ground for most of it.
  if (o.dig) {
    // walk to the mouth first, then start excavating
    if (dist2(z.x, z.z, o.from.x, o.from.z) > 0.8 * 0.8 && !z.digging) {
      z.state = 'plan';
      chaseMove(world, z, o.from, dt);
      return true;
    }
    z.digging = true;
    return digOrder(world, z, dt, o);
  }

  // "Arrived" for a chew order means standing squarely on its stand-off spot,
  // not merely within chewing distance of the wall. zombieChew casts its bite
  // ray FROM the zombie, so biting a column from off to one side sends the ray
  // through the hole already made beside it and hits nothing. Since the brain
  // walks the stand-off spot along the wall as each column falls, this tight
  // radius is what makes the zombie follow it and widen the gap.
  const arrived = o.chew
    ? dist2(z.x, z.z, o.x, o.z) <= CHEW_STANCE * CHEW_STANCE
    : dist2(z.x, z.z, o.x, o.z) <= HORDE_LLM.ORDER_RADIUS * HORDE_LLM.ORDER_RADIUS;
  if (arrived) {
    // A breach order is only half done on arrival — the wall is still there.
    // Releasing here would hand the zombie back to the stock chase, which
    // routes to the cheapest opening (the door) and makes the plan cosmetic.
    // So it stands and eats until its own hole is open.
    if (o.chew) {
      // Is the way through actually open? Tested against the body profile this
      // order implies, not with an eye-height ray: a TUNNEL order opens only
      // rows 1-2, and an eye-height ray sits in row 3 — it could never be
      // satisfied, so the order would hang until it timed out.
      // A BODY has to fit, not just the column. A hole one 0.5 m column wide is
      // narrower than the 0.7 m body, so a lone zombie used to open its own
      // breach and then jam in the mouth of it forever. (In a real wave four or
      // five of them chew the same spot and widen it between them, which is why
      // this only showed up with a single attacker.)
      const wantCrawl = !!o.crawl;
      const open = bodyOpenAt(world, o.chew.x, o.chew.z, wantCrawl, rowsOf(world, z));
      if (!open) {
        z.state = 'plan';
        // A tunneller stays low on purpose: zombieChew stops after two rows for
        // a crawling body, which is the whole saving.
        setCrawl(world, z, wantCrawl);
        z.yaw = Math.atan2(o.chew.x - z.x, o.chew.z - z.z);
        // Stand squarely on the spot before biting. The brain walks that spot
        // along the wall as each column falls (one cleared 0.5 m column is
        // narrower than a 0.7 m body), and a bite from half a metre off to one
        // side just grazes the column corner — or flies clean through the hole
        // already made — and hits nothing.
        // In a crowd nobody ever stands squarely on it: they shove each other off. So
        // whoever is close bites as well as it can, and only a miss from the very spot
        // counts as one.
        const exact = dist2(z.x, z.z, o.x, o.z) <= 0.2 * 0.2;
        if (z.attackCd <= 0) {
          if (gnaw(world, z, o)) {
            // real progress keeps the order alive; a run of bites that hit
            // nothing ends it, so a misaligned or indestructible target can't
            // pin a zombie there forever
            z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
            z.orderMiss = 0;
            z.orderUntil = world.time + HORDE_LLM.ORDER_TIMEOUT;
            return true;
          }
          if (exact) {
            z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
            if ((z.orderMiss = (z.orderMiss || 0) + 1) >= 3) {
              endOrder(z, 'nothing to bite');
              return false;
            }
          }
        }
        if (!exact) moveToward(world, z, o.x, o.z, ZOMBIE.CHASE_SPEED, dt);
        return true;
      }
      // The gap is open — but this zombie is very likely standing in front of
      // its EDGE (it widens by working sideways along the wall), and a body
      // half a column off centre is still blocked by the intact column beside
      // it. Walk it through the middle before handing back to the normal
      // chase, or it wedges in the mouth of the hole it just made.
      if (dist2(z.x, z.z, o.through.x, o.through.z) > 0.6 * 0.6) {
        z.state = 'plan';
        setCrawl(world, z, wantCrawl);
        z.yaw = Math.atan2(o.through.x - z.x, o.through.z - z.z);
        moveToward(world, z, o.through.x, o.through.z,
          z.crawl ? ZOMBIE.CRAWL_SPEED : ZOMBIE.CHASE_SPEED, dt);
        return true;
      }
      endOrder(z, 'through'); // through it — hunt from inside like any other zombie
      return false;
    }
    // An order that names a point on the far side of the wall (a breach, or a
    // hole an earlier wave left) is not done until the zombie is actually
    // through it. Releasing at the threshold strands it: a body half a column
    // off centre is blocked by the intact column beside the gap, and the stock
    // chase has no notion of "shuffle sideways first".
    if (o.through) {
      if (dist2(z.x, z.z, o.through.x, o.through.z) > 0.6 * 0.6) {
        z.state = 'plan';
        setCrawl(world, z, !!o.crawl);
        z.yaw = Math.atan2(o.through.x - z.x, o.through.z - z.z);
        moveToward(world, z, o.through.x, o.through.z,
          z.crawl ? ZOMBIE.CRAWL_SPEED : ZOMBIE.CHASE_SPEED, dt);
        return true;
      }
      endOrder(z, 'through');
      return false;
    }
    if (!o.hold) { // arrived at the door: attack from here like any zombie
      endOrder(z, 'arrived');
      return false;
    }
    z.state = 'plan'; // staged — wait for the rest of the faction
    setCrawl(world, z, false);
    return true;
  }

  // In line behind the one standing on the spot: whoever has a piece of that same stretch
  // of wall in front of it helps, instead of watching a single mouth at work.
  if (o.chew && z.attackCd <= 0 && left < 2.2) {
    const nx = o.through.x - o.chew.x, nz = o.through.z - o.chew.z, nl = Math.hypot(nx, nz) || 1;
    if (Math.abs(((z.x - o.x) * nz - (z.z - o.z) * nx) / nl) <= 1.1) {
      setCrawl(world, z, !!o.crawl);
      if (gnaw(world, z, o)) {
        z.state = 'plan';
        z.yaw = Math.atan2(nx, nz);
        z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
        return true;
      }
    }
  }

  // chaseMove only reads target.x/target.z, so the order doubles as a target and
  // gets A*, wall-chewing and crawling for free.
  z.state = 'plan';
  z.yaw = Math.atan2(o.x - z.x, o.z - z.z);
  chaseMove(world, z, o, dt);
  return true;
}

// The dead in the houses of a town (World.sleepers): how far they notice somebody they see, how far
// from their house they follow, and how near somebody has to come to one that is out there all the same.
const NOTICE = 10, LEASH = 18, TOUCH = 3;

// From one house of a town to another, or home again: on foot and round everything, nothing is gnawed.
// z.migrateTo = { x, z, until, home?, from? }. Whoever does not get there in MOVING s, or is stuck again
// and again, stays where it is and belongs to no house any more.
const MOVING = 90;
export function setOut(world, z, x, zz, more = {}) { z.migrateTo = { x, z: zz, until: world.time + MOVING, ...more }; z.state = 'migrate'; z.path = null; }
function moveHouse(world, z, dt) {
  const to = z.migrateTo, end = (stray) => {
    if (stray) z.buildingId = to.from && indoorsOf(world.buildings[to.from], z) ? to.from : null;
    z.state = 'idle'; z.migrateTo = null; z.path = null; z.wx = z.x; z.wz = z.z;
  };
  if (dist2(z.x, z.z, to.x, to.z) < 0.6 * 0.6) return end(false);
  if (world.time > to.until || to.stuck > 2) return end(true);
  if (z.pathTarget !== to) z.path = null; // still the one after somebody
  if (!z.path) {
    if (world.pathBudget < 3) return undefined; // one such search a tick, and none when somebody hunts
    world.pathBudget = 0;
    const r = findHumanPath(world, z, to.x, to.z);
    if (!r.done) return end(true);
    z.path = r.path; z.pathTarget = to;
  }
  followPath(world, z, dt, ZOMBIE.MOVE_SPEED);
  if (world.time < (to.next ?? 0)) return undefined;
  if (to.at && dist2(z.x, z.z, ...to.at) < 0.4 * 0.4) { to.stuck = (to.stuck || 0) + 1; z.path = null; }
  to.at = [z.x, z.z]; to.next = world.time + 2;
  return undefined;
}
// From the middle of its house; a school is longer than the leash. On its way home it is a shorter one.
const leashOf = (world, b, z) => { if (world.sim) return LEASH; const wide = Math.hypot(b.size.w, b.size.d) / 2; return z.migrateTo ? Math.max(LEASH / 2, wide) : Math.max(LEASH, wide + 8); };

// One bite at somebody in reach, if its teeth are ready. Whether they are in reach is up to the caller.
export function bite(world, z, target) {
  if (z.attackCd > 0) return;
  z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
  if (smash(world, handOf(z), handOf(target))) return; // glass between them: that first
  applyDamage(target, ZOMBIE.ATTACK_DAMAGE * (z.hurt || 1) * (1 - (world.sim ? world.sim.armorOf(target) : owns(target, 'armor')) / 100), pushFrom(target.x - z.x, target.z - z.z, ZOMBIE.ATTACK_DAMAGE));
  target.lastDamage = world.time;
  world.sim?.bite(target, z);
  z.bites = (z.bites || 0) + 1; // organized horde: what its faction achieved
  world.events.push({ kind: 'hit', x: target.x, z: target.z, target: target.id });
}

// Targets = living humans (players + faction survivors).
export function tickZombie(world, z, dt, humans) {
  if (z.dead || z.hp <= 0) return;
  if (z.attackCd > 0) z.attackCd -= dt;
  if (world.time < z.risingUntil) { z.state = 'rising'; return; } // a fallen human getting to its feet

  if (z.climb) { z.state = 'chase'; tickClimb(world, z, dt); return; }

  if (world.story?.tools.steer(z, dt)) return; // lures, repeller, snares

  if (followOrder(world, z, dt, humans)) return;

  // acquire / refresh target. Relentless zombies (horde waves) hunt the
  // nearest human across the whole map instead of the short aggro radius.
  let target = null;
  let bestD = z.relentless ? Infinity : ZOMBIE.AGGRO_RANGE * ZOMBIE.AGGRO_RANGE;
  // The dead in the houses of a town stay in their rooms until they see somebody, or hear
  // one close by: a whole house coming out at the first step through the door killed looters.
  // And they do not go far from it: past LEASH they lose interest and wander back in.
  const home = world.sleepers && !z.relentless && z.buildingId && world.buildings[z.buildingId];
  const leashed = home && !z.alarm && !(z.migrateTo && !z.migrateTo.home) && dist2(z.x, z.z, home.pos.x, home.pos.z) > leashOf(world, home, z) ** 2; // on its way home it is not turned round again at the end of the leash
  const blind = world.sleepers && !z.relentless && !z.target;
  for (const h of humans) {
    if (h.dead || h.hp <= 0 || (leashed && (world.sim || dist2(z.x, z.z, h.x, h.z) > TOUCH * TOUCH))) continue;
    const dy = Math.abs((h.y ?? 0) - (z.y ?? 0)); // a floor up is a long way round
    const d = dist2(z.x, z.z, h.x, h.z) + (dy > 2 ? (dy * 2) ** 2 : 0);
    if (d < bestD) {
      if (blind && d > 16 && (d > NOTICE * NOTICE || world.losBlocked(z.x, (z.y ?? 0) + 1.5, z.z, h.x, (h.y ?? 0) + 1.5, h.z))) continue;
      bestD = d;
      target = h;
    }
  }

  if (target) {
    if (z.alarm) endAlarm(world, z);
    z.state = 'chase';
    z.target = target.id;
    const d = dist(z.x, z.z, target.x, target.z);
    z.yaw = Math.atan2(target.x - z.x, target.z - z.z); // face the target while chasing/attacking
    // somebody on top of a car or a crate is in reach of whoever stands beside it: hands go for the legs
    const onTop = !!world.solidAt?.(target.x, target.z, 0, target.y);
    if (d <= ZOMBIE.ATTACK_RANGE + (onTop ? 0.5 : 0) && Math.abs((target.y ?? 0) - (z.y ?? 0)) < (onTop ? 2.6 : 2)) {
      // a wall between the two blocks the bite (no more hitting through walls)
      const blocked = world.reachBlocked(z, target);
      if (!blocked) {
        setCrawl(world, z, false); // stand up to bite (unless still in a hole)
        bite(world, z, target);
      } else {
        // close in 2D but a wall in between (target just inside a building):
        // don't blindly gnaw — let A* route around; it chews only when that
        // is genuinely faster (see path.js)
        chaseMove(world, z, target, dt);
      }
    } else {
      // A*-guided chase: straight steering while open, pathfind around (or
      // chew through, whichever is faster) when blocked — see path.js
      chaseMove(world, z, target, dt);
    }
    return;
  }

  setCrawl(world, z, false); // crawling only happens along a chase path

  if (z.alarm) { tickAlarm(world, z, dt); return; } // to where the shot came from

  // migration toward another building
  if (world.sleepers && !world.sim && z.migrateTo) { z.state = 'migrate'; z.target = null; moveHouse(world, z, dt); return; }
  if (z.state === 'migrate' && z.migrateTo) {
    const arrived = moveToward(world, z, z.migrateTo.x, z.migrateTo.z, ZOMBIE.MOVE_SPEED, dt);
    if (arrived) {
      z.state = 'idle';
      z.migrateTo = null;
      z.wx = z.x;
      z.wz = z.z;
    }
    return;
  }

  // idle wander around home building
  z.state = 'idle';
  z.target = null;
  z.wanderTimer -= dt;
  const b = world.buildings[z.buildingId];
  if (z.wanderTimer <= 0 && b) {
    z.wx = b.pos.x + (Math.random() - 0.5) * b.size.w * 0.6;
    z.wz = b.pos.z + (Math.random() - 0.5) * b.size.d * 0.6;
    z.wanderTimer = 2 + Math.random() * 3;
  }
  // out in the street (it followed somebody): in /longsim it stays there, walking straight at its
  // rooms would only press it against the outside of the wall. In Survival it finds its way back.
  if (world.sleepers && b && !indoorsOf(b, z)) {
    if (!world.sim) { const [x, y] = b.spots?.[Math.floor(Math.random() * b.spots.length)] || [b.pos.x, b.pos.z]; setOut(world, z, x, y, { home: true }); }
    return;
  }
  moveToward(world, z, z.wx, z.wz, ZOMBIE.MOVE_SPEED * 0.5, dt);
}
