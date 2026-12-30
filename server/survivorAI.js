// The mind of every human no player is controlling: crew, strangers and tower
// guards. Each tick the first thing that applies wins:
//
//   flee   badly hurt with zombies about: back off, defend, patch up
//   fight  a zombie worth fighting is in sight
//   help   a friend in sight is calling
//   talk   a player stopped them, or has their wheel / bag open
//   post / order   tower, guard, follow, stay, patrol, loot
//   home   on the way to the base they belong to (homeward.js)
//   mend / garden   something damaged in the area of their base, or a garden there (upkeep.js)
//   bench  an unfinished job within reach (benchwork.js)
//   bed    at night, in Survival: a free bed close by (bedtime.js)
//   idle   stroll about
//
// `h.mind` names the winner; the test tab and the speech bubbles read it. Looking
// around is the expensive part (sight lines), so it happens four times a second per
// survivor, staggered, and everything in between acts on what was last seen.

import { hitFrom } from './alarm.js';
import { tickClimb, floorsApart } from './floors.js';
import { SURVIVOR, PLAYER, ZOMBIE, WEAPONS, ANIMAL } from '../shared/constants.js';
import { dist, dist2, applyDamage, pushFrom, tryMove } from './combat.js';
import { magRounds, usesMag, ammoCount, equippedWeaponId } from './Survivor.js';
import { walkTo, stopWalking } from './humanNav.js';
import { equipBest, healSelf } from './survivorGear.js';
import { startSearch } from './search.js';
import { inStorage } from './stash.js';
import { smash, handOf } from './glass.js';
import { besideOf, shotStopped } from './solids.js';
import { getUp } from './seats.js';
import { goToBed, staysInBed } from './bedtime.js';
import { goToBench } from './benchwork.js';
import { BASE, pastEdge } from '../shared/bases.js';
import { goHome } from './homeward.js';
import { keepUp } from './upkeep.js';
import { homeOf, atHome, isThere, chooseBase } from './stationed.js';

export const ORDERS = ['follow', 'stay', 'patrol', 'loot', 'guard', 'base'];

const LOOK_EVERY = 0.25; // s between looks around
const CALL_TIME = 3; // s a call for help stands after the last reason for it
export const GUN_REACH = 22; // m: they do not waste rounds further out
const KEEP_AWAY = 3.4; // m a shooter wants between itself and the nearest zombie
const LOOT_PATIENCE = 25; // s spent on one find before giving up on it

const alive = (e) => e && !e.dead && e.hp > 0;
const say = (world, h, text) => world.events.push({ kind: 'say', id: h.id, text });

export function sees(world, a, b) {
  if (world.sim?.tooDark(a, b)) return false;
  return !world.losBlocked(a.x, (a.y ?? 0) + 1.5, a.z, b.x, (b.y ?? 0) + (b.crawl ? 0.4 : 1.2), b.z);
}

// ---- orders -------------------------------------------------------------------

// Who a follower follows, as something that survives the player's death (a new body)
// and a restart (a new id): their account name.
export const identity = (p) => p.username || p.id;
function leaderOf(world, h) {
  for (const p of world.humans.values()) if (p.controller && !p.dead && identity(p) === h.order.leader) return p;
  return null;
}

function leavePost(world, h) {
  const st = h.stationedStructure && world.structures.get(h.stationedStructure);
  if (st && st.garrison === h.id) st.garrison = null;
  h.stationedStructure = null;
  h.stationedBuilding = null;
}

function nearestBuilding(world, x, z, range) {
  let best = null, bd = range;
  for (const b of Object.values(world.buildings)) {
    const d = Math.max(0, dist(x, z, b.pos.x, b.pos.z) - Math.max(b.size.w, b.size.d) / 2);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

// A player picks something on the wheel. Returns false when it is not theirs to order.
export function setOrder(world, player, h, type) {
  if (!canTalk(world, player, h) || !h.faction || !ORDERS.includes(type)) return false;
  let building = null;
  if (type === 'guard') {
    building = nearestBuilding(world, h.x, h.z, 15);
    if (!building) { say(world, h, 'There is no building here to guard.'); return false; }
  }
  let base = homeOf(world, h);
  if (type === 'base') {
    if (!world.opts.bases) return false;
    base = chooseBase(world, player, h);
    if (!base) { say(world, h, 'There is no base to work at.'); return false; }
  } else if (type !== 'follow') base = null; // whoever follows still belongs to it
  leavePost(world, h);
  stopWalking(h);
  world.searches.delete(h.id);
  h.homeBase = base?.id ?? null;
  h.order = { type, x: h.x, y: h.y, z: h.z };
  if (type === 'follow') h.order.leader = identity(player);
  if (type === 'loot') h.order.skip = [];
  if (building) { h.stationedBuilding = building.id; h.order = null; h.wanderTimer = 0; }
  if (type === 'base') { h.order = null; h.wanderTimer = 0; }
  h.greetAt = world.time + SURVIVOR.GREET_PAUSE;
  endTalk(h);
  say(world, h, {
    follow: 'Right behind you.', stay: "I'll hold here.", patrol: "I'll keep an eye out.",
    loot: "I'll see what I can find.", guard: "I'll guard this place.", base: "I'll work at the base.",
  }[type]);
  world.dirty = true;
  return true;
}

export function canTalk(world, player, h) {
  return alive(player) && alive(h) && !h.controller && !h.spectator
    && !(h.angry?.until > world.time) && !(h.downUntil > world.time)
    && dist2(player.x, player.z, h.x, h.z) <= SURVIVOR.ORDER_RANGE ** 2 && world.atHand(player, h.y ?? 0);
}
export function startTalk(world, player, h) {
  if (!canTalk(world, player, h)) return false;
  h.talkTo = player.id;
  return true;
}
export function endTalk(h) { h.talkTo = null; h.greetUntil = 0; }

// ---- being hurt by people (reports f2ru8, 7jjvw) ----

const TEMPER = 2.5; // times slower they strike at a player than at a zombie: a stray shot
// into your own crew should cost you, not kill you before you can step back
const GRUDGE = 8; // s they fight back after the last time you hurt them
const GRUDGE_RANGE = 20; // m: far enough away counts as having left them alone
const DOWN = 2.4; // s on the ground after a blast, getting up included

// A player hurt this survivor: they defend themselves, and stop once left alone.
export function provoke(world, h, byId) {
  const p = byId && world.humans.get(byId);
  if (!p?.controller || h === p || h.controller || !h.belt || h.hp <= 0 || h.spectator) return;
  if (!(h.angry?.until > world.time)) say(world, h, ['What are you doing?!', 'Hey! Stop that!', 'Are you insane?!'][hash(h.id) % 3]);
  h.angry = { id: p.id, until: world.time + GRUDGE };
  endTalk(h);
}

function grudge(world, h) {
  if (!h.angry) return null;
  const p = world.humans.get(h.angry.id);
  if (h.angry.until > world.time && alive(p) && p.controller && dist(h.x, h.z, p.x, p.z) < GRUDGE_RANGE) return p;
  h.angry = null;
  return null;
}

// Blown off their feet. Tower crew hold on to the railing.
export function knockDown(world, h, push) {
  if (h.controller || h.hp <= 0 || h.stationedStructure) return;
  h.downUntil = world.time + DOWN;
  h.slide = { x: push.x, z: push.z };
  h.yaw = Math.atan2(-push.x, -push.z); // thrown onto their back
  stopWalking(h);
  world.searches.delete(h.id);
}

function lieDown(world, h, dt) {
  h.mind = 'down';
  const s = h.slide;
  if (!s) return;
  tryMove(world, h, h.x + s.x * dt, h.z + s.z * dt);
  const k = Math.max(0, 1 - dt * 3.5);
  s.x *= k; s.z *= k;
  if (Math.hypot(s.x, s.z) < 0.3) h.slide = null;
}

function fightBack(world, h, p, dt) {
  h.mind = 'angry';
  interrupt(world, h);
  if (h.hp < h.maxHp * SURVIVOR.FLEE_BELOW) { // no match: get away from them
    const a = Math.atan2(h.x - p.x, h.z - p.z);
    for (const turn of [0, 0.8, -0.8, 1.6, -1.6]) {
      const x = h.x, z = h.z, step = SURVIVOR.RUN_SPEED * dt;
      tryMove(world, h, x + Math.sin(a + turn) * step, z + Math.cos(a + turn) * step);
      if (Math.hypot(h.x - x, h.z - z) > step * 0.5) { h.yaw = a + turn; break; }
    }
    return;
  }
  const ready = h.attackCd <= 0;
  fight(world, h, p, dt);
  if (ready && h.attackCd > 0) h.attackCd *= TEMPER;
}

// ---- looking around --------------------------------------------------------------

function look(world, h) {
  h.seen = [];
  const near = [];
  for (const z of world.zombies.values()) {
    if (alive(z) && !z.held && !z.lane && !z.cave && dist2(h.x, h.z, z.x, z.z) < SURVIVOR.ENGAGE_RANGE ** 2) near.push(z);
  }
  near.sort((a, b) => dist2(h.x, h.z, a.x, a.z) - dist2(h.x, h.z, b.x, b.z));
  for (const z of near.slice(0, 8)) if (sees(world, h, z)) h.seen.push(z.id);

  const weapon = equipBest(h);
  const closest = world.zombies.get(h.seen[0]);
  const attacked = world.time - h.lastDamage < 2 || (closest && dist(h.x, h.z, closest.x, closest.z) < 5);

  // calling: only worth it with someone in sight to hear it
  if (attacked && closest && h.mind !== 'panic') {
    const heard = friends(world, h).some((f) => sees(world, h, f));
    if (heard) {
      if (!(h.callUntil > world.time)) say(world, h, 'Help!');
      h.callUntil = world.time + CALL_TIME;
    }
  }

  // answering: whoever is fighting for their own life or manning a tower stays put
  const busy = closest && dist(h.x, h.z, closest.x, closest.z) < 6;
  const before = h.helping;
  h.helping = null;
  if (!busy && !h.stationedStructure && !h.fleeing && h.mind !== 'panic') {
    let bd = Infinity;
    for (const f of friends(world, h)) {
      const inNeed = f.controller ? world.time - f.lastDamage < CALL_TIME : f.callUntil > world.time;
      const d = dist(h.x, h.z, f.x, f.z);
      // once on the way they keep going round corners
      if (inNeed && d < bd && (f.id === before || sees(world, h, f))) { bd = d; h.helping = f.id; }
    }
    if (h.helping && h.helping !== before && !(h.comingAt > world.time - 6)) {
      h.comingAt = world.time;
      say(world, h, 'Coming!');
    }
  }
  h.foe = pickFoe(world, h, weapon);
}

function friends(world, h) {
  const out = [];
  for (const f of world.humans.values()) {
    if (f !== h && alive(f) && !f.spectator && dist2(h.x, h.z, f.x, f.z) < SURVIVOR.HELP_RANGE ** 2) out.push(f);
  }
  return out;
}

// The zombie to go for: near, not already taken care of by two others, and first of
// all the one that is after me. Null when none is worth leaving things for.
function pickFoe(world, h, weapon) {
  const gun = weapon.type === 'ranged';
  const taken = new Map();
  for (const f of world.humans.values()) if (f !== h && f.foe && alive(f)) taken.set(f.foe, (taken.get(f.foe) || 0) + 1);
  const anchor = anchorOf(world, h);
  const friend = h.helping && world.humans.get(h.helping);
  let best = null, bs = Infinity;
  const weigh = (z, forFriend) => {
    if (z.spared > world.time) return; // longsim: shot at for long enough without effect
    const d = dist(h.x, h.z, z.x, z.z);
    const mine = z.target === h.id;
    if (!forFriend) {
      if (!mine && d > 4 && d > (gun ? SURVIVOR.ENGAGE_RANGE : SURVIVOR.MELEE_ENGAGE)) return;
      // a shot from the post is fine, running off after it is not
      if (!gun && !mine && anchor && (anchor.type === 'base' ? pastEdge(anchor, z.x, z.z) : dist(z.x, z.z, anchor.x, anchor.z)) > SURVIVOR.LEASH) return;
    }
    const score = d + (taken.get(z.id) || 0) * 3.5 - (mine ? 3 : 0) - (h.foe === z.id ? 1.5 : 0);
    if (score < bs) { bs = score; best = z.id; }
  };
  for (const id of h.seen) { const z = world.zombies.get(id); if (alive(z)) weigh(z, false); }
  if (friend) for (const z of world.zombies.values()) if (alive(z) && dist2(friend.x, friend.z, z.x, z.z) < 8 * 8) weigh(z, true);
  return best;
}

// What they were told to hold, which fights must not drag them away from: for whoever is at home the marker of the base,
// where the leash is measured from the edge of the area.
function anchorOf(world, h) {
  const st = h.stationedStructure && world.structures.get(h.stationedStructure);
  if (st) return { x: st.x, z: st.z };
  if (h.stationedBuilding && world.buildings[h.stationedBuilding]) return world.buildings[h.stationedBuilding].pos;
  if (h.order?.type === 'follow') return leaderOf(world, h);
  return h.order ? (h.order.type !== 'loot' ? h.order : null) : homeOf(world, h);
}

// ---- the tick -----------------------------------------------------------------------

export function tickHuman(world, h, dt) {
  if (h.dead || h.hp <= 0 || h.controller || h.frozen) return;
  homeOf(world, h); // the marker gone, they forget it at once: its id may be given again
  if (h.attackCd > 0) h.attackCd -= dt;
  if (h.seat) { // in bed they look about like everybody else
    h.lookIn = (h.lookIn ?? 0) - dt;
    if (h.lookIn <= 0) { h.lookIn = LOOK_EVERY; look(world, h); }
    if (staysInBed(world, h, nearestSeen(world, h) || grudge(world, h))) { h.mind = 'bed'; return; }
    getUp(world, h); h.pitch = 0;
  }
  if (h.downUntil > world.time) { h.climb = null; lieDown(world, h, dt); return; }
  if (h.convoy) return; // leading one of the dead: story/lead.js moves them
  if (h.climb) { tickClimb(world, h, dt); return; } // both hands busy
  if (h.asleep) { h.mind = 'sleep'; return; }
  h.lookIn = (h.lookIn ?? Math.random() * LOOK_EVERY) - dt;
  if (h.lookIn <= 0) { h.lookIn = LOOK_EVERY; look(world, h); }

  const foe = alive(world.zombies.get(h.foe)) ? world.zombies.get(h.foe) : null;
  const threat = nearestSeen(world, h);

  if (world.sim?.panic.tick(h, threat, dt)) return; // the settlers of /longsim may lose their nerve (longsim/panic.js)

  // a zombie at arm's length is the more urgent trouble, and nobody leaves a tower for it
  const enemy = grudge(world, h);
  if (enemy && !(threat && dist(h.x, h.z, threat.x, threat.z) < 4) && (!h.stationedStructure || sees(world, h, enemy))) {
    fightBack(world, h, enemy, dt);
    return;
  }

  if (h.hp < h.maxHp * SURVIVOR.FLEE_BELOW && threat) h.fleeing = true;
  else if (h.fleeing && (h.hp > h.maxHp * 0.5 || !threat)) h.fleeing = false;

  if (h.fleeing && !(threat && world.sim?.wallBetween(h, threat))) { h.mind = 'flee'; flee(world, h, threat, dt); return; }
  // In the town of /longsim a house holds several of the dead: three at arm's length is no
  // fight, it is a grave. Back off and shoot (or swing) at whoever follows first.
  if (world.sim && threat && dist(h.x, h.z, threat.x, threat.z) < 4.5 && !world.sim.wallBetween(h, threat)
    && (h.seen || []).filter((id) => { const z = world.zombies.get(id); return alive(z) && dist(h.x, h.z, z.x, z.z) < 4.5; }).length >= 3) {
    h.mind = 'flee'; interrupt(world, h); flee(world, h, threat, dt); return;
  }
  if (h.order?.type === 'post') { holdPost(world, h, threat, dt); return; }
  if (foe && !world.sim?.hasToWork(h, foe)) {
    h.mind = h.helping ? 'help' : 'fight';
    interrupt(world, h);
    fight(world, h, foe, dt);
    return;
  }
  const friend = h.helping && world.humans.get(h.helping);
  if (alive(friend)) { h.mind = 'help'; interrupt(world, h); walkTo(world, h, friend.x, friend.z, SURVIVOR.RUN_SPEED, dt, 3, friend.y); return; }
  // out of danger: nobody walks around bleeding with a medkit in the bag
  if (h.hp < h.maxHp * 0.6 && h.attackCd <= 0 && !threat && healSelf(world, h)) return;

  if (talk(world, h)) { h.mind = 'talk'; return; }
  if (h.stationedStructure || h.stationedBuilding) { if (post(world, h, dt)) return; }
  if (h.order) { h.mind = h.order.type; ACTIONS[h.order.type](world, h, dt); return; }
  const base = atHome(world, h);
  if (base && goHome(world, h, base, dt)) return;
  if (base && !threat && isThere(base, h) && keepUp(world, h, base, dt)) return;
  if (goToBench(world, h, dt)) return;
  if (goToBed(world, h, dt)) return;
  h.mind = 'idle';
  if (base && isThere(base, h)) stroll(world, h, { x: base.x, z: base.z }, BASE.SIZE / 2 - 1, 3 + Math.random() * 4, dt);
  else stroll(world, h, { x: h.x, y: h.y, z: h.z }, 10, 3 + Math.random() * 4, dt);
}

function nearestSeen(world, h) {
  let best = null, bd = Infinity;
  for (const id of h.seen || []) {
    const z = world.zombies.get(id);
    if (!alive(z)) continue;
    const d = dist(h.x, h.z, z.x, z.z);
    if (d < bd) { bd = d; best = z; }
  }
  return best;
}

// A fight breaks off a search (the container stays shut until they are back at it).
function interrupt(world, h) { world.searches.delete(h.id); h.greetUntil = 0; }

const face = (h, t) => { h.yaw = Math.atan2(t.x - h.x, t.z - h.z); };

// ---- fighting ------------------------------------------------------------------------

function fight(world, h, z, dt) {
  const id = equippedWeaponId(h);
  const w = id ? WEAPONS[id] : WEAPONS.fists;
  h.target = z.id;
  const d = dist(h.x, h.z, z.x, z.z);
  if (w.type === 'ranged') { shootAt(world, h, z, d, id, w, dt); return; }

  if (d <= w.range) {
    stopWalking(h);
    face(h, z);
    if (h.attackCd <= 0) { swing(world, h, z, w); return; }
    // out of biting range until the next swing is ready
    if (h.attackCd > 0.2 && d < ZOMBIE.ATTACK_RANGE + 0.3) backOff(world, h, dt, z);
    return;
  }
  if (h.attackCd > 0.25 && d < w.range + 0.6) { face(h, z); return; } // let it come
  // come at it from different sides: each attacker has an angle of its own
  const side = (hash(h.id) % 5 - 2) * 0.5;
  const a = Math.atan2(h.x - z.x, h.z - z.z) + (d > 3 ? side : 0);
  const near = w.range * 0.7;
  walkTo(world, h, z.x + Math.sin(a) * near, z.z + Math.cos(a) * near, SURVIVOR.RUN_SPEED, dt, 0.2, z.y);
}

const hash = (s) => { let n = 0; for (const c of String(s)) n = (n * 31 + c.charCodeAt(0)) >>> 0; return n; };

export function swing(world, h, z, w) {
  h.attackCd = w.cooldown;
  h.struckAt = world.time;
  h.shooting = false;
  if (world.reachBlocked(h, z, z.crawl ? 0.4 : 1.2) || smash(world, handOf(h), handOf(z, z.crawl ? 0.4 : 1.2))) return; // on glass a blow is spent
  applyDamage(z, w.damage * (h.edge || 1), pushFrom(z.x - h.x, z.z - h.z, w.damage));
  z.lastDamage = world.time;
  hitFrom(world, z, h);
  world.events.push({ kind: 'meleeHit', x: z.x, z: z.z });
}

// `z`: a zombie, a player, or an animal somebody hunts (longsim/hunt.js)
export function shootAt(world, h, z, d, id, w, dt) {
  const close = nearestSeen(world, h);
  if (close && dist(h.x, h.z, close.x, close.z) < KEEP_AWAY) backOff(world, h, dt, close);
  else if (d > Math.min(GUN_REACH, w.range) || !sees(world, h, z)) {
    walkTo(world, h, z.x, z.z, SURVIVOR.RUN_SPEED, dt, 2, z.y);
    return;
  } else stopWalking(h);
  face(h, z);
  if (h.reload || h.attackCd > 0) return;
  if (usesMag(w) && magRounds(h, id, w) <= 0) { if (!world.startReload(h)) h.lookIn = 0; return; } // dry: look again, take something else
  const origin = { x: h.x, y: (h.y ?? 0) + 1.4, z: h.z }, mark = (z.y ?? 0) + (z.kind === 'animal' ? ANIMAL[z.type].aim : z.crawl ? 0.35 : 1.05);
  const boxed = shotStopped(world, origin, { x: z.x, y: mark, z: z.z });
  if (!boxed) h.boxedAt = null; else h.boxedAt ??= world.time;
  if (boxed && world.time - h.boxedAt > 1.5) { // a step aside did not help: round it
    walkTo(world, h, z.x, z.z, SURVIVOR.RUN_SPEED, dt, 2, z.y);
    return;
  }
  if (boxed || friendInLine(world, h, z, d) || world.sim?.shotBlocked(h, z, d)) { // step aside until the shot is clear
    const a = h.yaw + (hash(h.id) % 2 ? Math.PI / 2 : -Math.PI / 2);
    tryMove(world, h, h.x + Math.sin(a) * SURVIVOR.MOVE_SPEED * dt, h.z + Math.cos(a) * SURVIVOR.MOVE_SPEED * dt);
    return;
  }
  const t = d / (w.projectileSpeed || 35);
  const aim = (n) => n + (Math.random() - 0.5) * 0.05 * d * (h.shaky || 1); // steady, not perfect
  const shot = world.spawnProjectile(h, w, origin, {
    x: aim(z.x) - origin.x,
    y: mark - origin.y + 4.9 * t * t, // the drop on the way
    z: aim(z.z) - origin.z,
  });
  if (z.controller && shot) shot.foe = z.id; // bullets pass players otherwise
  if (usesMag(w)) h.mags[id] -= 1;
  h.attackCd = w.cooldown + Math.random() * 0.2;
  h.struckAt = world.time;
  h.shooting = true;
  world.events.push({ kind: 'npcShot', x: h.x, z: h.z, weapon: id });
  if (usesMag(w) && h.mags[id] <= 0 && ammoCount(h, w.ammo) > 0) world.startReload(h);
}

// Would a shot at z pass through one of us?
export function friendInLine(world, h, z, d) {
  const ux = (z.x - h.x) / d, uz = (z.z - h.z) / d;
  for (const f of world.humans.values()) {
    if (f === h || f === z || !alive(f) || f.spectator) continue;
    const along = (f.x - h.x) * ux + (f.z - h.z) * uz;
    if (along < 0.2 || along > d + 2) continue;
    if (Math.abs((f.x - h.x) * uz - (f.z - h.z) * ux) < 0.75) return true;
  }
  return false;
}

// Step away from every zombie close by, sliding round whatever is behind. With `main` they
// keep facing it (the client then runs the legs backwards), without they look where they run.
function backOff(world, h, dt, main) {
  let ax = 0, az = 0;
  for (const z of world.zombies.values()) {
    if (!alive(z) || z.cave) continue;
    const dx = h.x - z.x, dz = h.z - z.z, d2 = dx * dx + dz * dz;
    if (d2 > 36) continue;
    ax += dx / (d2 + 0.1); az += dz / (d2 + 0.1);
  }
  const a = Math.atan2(ax, az), x0 = h.x, z0 = h.z;
  const step = SURVIVOR.RUN_SPEED * dt;
  for (const turn of [0, 0.7, -0.7, 1.4, -1.4]) {
    const px = h.x, pz = h.z;
    tryMove(world, h, h.x + Math.sin(a + turn) * step, h.z + Math.cos(a + turn) * step);
    if (Math.hypot(h.x - px, h.z - pz) > step * 0.5) break;
  }
  if (main) face(h, main);
  else if (Math.hypot(h.x - x0, h.z - z0) > step * 0.1) h.yaw = Math.atan2(h.x - x0, h.z - z0);
}

function flee(world, h, threat, dt) {
  interrupt(world, h);
  const d = threat ? dist(h.x, h.z, threat.x, threat.z) : Infinity;
  if (d > 7 && h.attackCd <= 0 && healSelf(world, h)) return;
  const id = equippedWeaponId(h), w = id ? WEAPONS[id] : WEAPONS.fists;
  if (threat && h.attackCd <= 0 && w.type !== 'ranged' && d <= w.range) { face(h, threat); swing(world, h, threat, w); return; }
  const shoots = w.type === 'ranged' && threat && d > 2;
  if (shoots) { shootAt(world, h, threat, d, id, w, dt); if (d > KEEP_AWAY + 2) return; }
  if (d < 6) { backOff(world, h, dt, shoots ? threat : null); return; }
  const f = friends(world, h).filter((x) => !x.fleeing).sort((a, b) => dist2(h.x, h.z, a.x, a.z) - dist2(h.x, h.z, b.x, b.z))[0];
  if (f && dist(f.x, f.z, threat.x, threat.z) > 3) walkTo(world, h, f.x, f.z, SURVIVOR.RUN_SPEED, dt, 2.5, f.y);
  else backOff(world, h, dt);
}

// ---- talking -----------------------------------------------------------------------------

function talk(world, h) {
  const partner = h.talkTo && world.humans.get(h.talkTo);
  if (partner && canTalk(world, partner, h) && partner.controller) { stopWalking(h); face(h, partner); return true; }
  h.talkTo = null;

  if (h.greetUntil > world.time) {
    const p = world.humans.get(h.greeting);
    if (alive(p) && dist2(h.x, h.z, p.x, p.z) < (SURVIVOR.GREET_RANGE + 1.5) ** 2) { stopWalking(h); face(h, p); return true; }
    h.greetUntil = 0; // they walked on, so do we
  }
  if (h.greetAt > world.time) return false;
  for (const p of world.humans.values()) {
    if (!p.controller || !alive(p) || p.spectator || p.arriving) continue;
    if (h.order?.type === 'follow' && h.order.leader === identity(p)) continue; // already at their side
    if (dist2(h.x, h.z, p.x, p.z) > SURVIVOR.GREET_RANGE ** 2 || !sees(world, h, p)) continue;
    h.greeting = p.id;
    h.greetUntil = world.time + SURVIVOR.GREET_TIME;
    h.greetAt = h.greetUntil + SURVIVOR.GREET_PAUSE;
    return true;
  }
  return false;
}

// ---- posts and orders -------------------------------------------------------------------------

// Tower crew hold the gun, building guards stroll round their building. False when
// the post no longer exists.
function post(world, h, dt) {
  const tower = h.stationedStructure && world.structures.get(h.stationedStructure);
  if (h.stationedStructure && !tower) h.stationedStructure = null;
  const b = !tower && h.stationedBuilding ? world.buildings[h.stationedBuilding] : null;
  // a bed is tended from beside it
  const at = (tower?.type === 'garden' ? { x: tower.x, z: tower.z + 2 } : tower) || b?.pos;
  if (!at) return false;
  h.mind = tower ? 'tower' : 'guard';
  const d = dist(h.x, h.z, at.x, at.z);
  if (d > SURVIVOR.PATROL_RADIUS * 1.5) walkTo(world, h, at.x, at.z, SURVIVOR.RUN_SPEED, dt, 1, at.y);
  else if (tower) { if (d > 2) walkTo(world, h, at.x, at.z, SURVIVOR.RUN_SPEED, dt, 1.2, at.y); }
  else stroll(world, h, at, SURVIVOR.PATROL_RADIUS, 3 + Math.random() * 5, dt);
  return true;
}

// Walk to random spots within `radius` of `at`, a new one every `pause` seconds.
function stroll(world, h, at, radius, pause, dt) {
  h.wanderTimer -= dt;
  if (h.wanderTimer <= 0 || dist(h.wx, h.wz, at.x, at.z) > radius * 2.5) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * radius;
    h.wx = at.x + Math.sin(a) * r;
    h.wz = at.z + Math.cos(a) * r;
    h.wanderTimer = pause;
    stopWalking(h);
  }
  if (h.nav?.blocked) { h.wanderTimer = 0; h.nav.blocked = false; return; } // a spot nobody can reach
  walkTo(world, h, h.wx, h.wz, SURVIVOR.MOVE_SPEED, dt, 0.3, at.y);
}

// A commander's order (SurvivorBrain.js): be at this spot and defend it. Unlike the
// orders of the wheel nothing but a zombie at arm's length draws them away, or the
// commander would be moving people who run off after every zombie they see.
function holdPost(world, h, threat, dt) {
  const o = h.order;
  h.mind = 'post';
  if (h.hp < h.maxHp * 0.6 && h.attackCd <= 0 && !threat && healSelf(world, h)) return;
  const id = equippedWeaponId(h), w = id ? WEAPONS[id] : WEAPONS.fists;
  const d = threat ? dist(h.x, h.z, threat.x, threat.z) : Infinity;
  const away = o.y !== undefined && floorsApart(world, h, o) ? Infinity : dist(h.x, h.z, o.x, o.z); // right below it is not there
  if (d < KEEP_AWAY && away < 5) { fight(world, h, threat, dt); return; }
  // `calm`: going about their day (story mode), not running to a post
  if (away > (o.calm ? 0.5 : 1)) { walkTo(world, h, o.x, o.z, o.calm ? 1.35 : SURVIVOR.RUN_SPEED, dt, o.calm ? 0.4 : 0.6, o.y); return; }
  stopWalking(h);
  if (threat && w.type === 'ranged' && d < GUN_REACH) { shootAt(world, h, threat, d, id, w, dt); return; }
  if (threat && d < 4.5 && dist(threat.x, threat.z, o.x, o.z) < 4.5) { fight(world, h, threat, dt); return; }
  if (o.face) face(h, o.face);
}

const ACTIONS = {
  follow(world, h, dt) {
    const p = leaderOf(world, h);
    if (!p && homeOf(world, h)) { h.order = null; return; } // they left: home
    if (!p) { h.order = { type: 'stay', x: h.x, y: h.y, z: h.z }; return; } // they left: wait here
    // fan out behind the leader instead of queueing on one spot
    const crew = [...world.humans.values()].filter((f) => alive(f) && f.order?.type === 'follow' && f.order.leader === h.order.leader);
    const slot = crew.indexOf(h) - (crew.length - 1) / 2;
    const a = p.yaw + Math.PI + slot * 0.7;
    const gap = SURVIVOR.FOLLOW_GAP;
    const d = dist(h.x, h.z, p.x, p.z);
    if (d < gap + 1.4 && d > 1.2) { stopWalking(h); face(h, { x: h.x + Math.sin(p.yaw), z: h.z + Math.cos(p.yaw) }); return; }
    const speed = d > 5 ? Math.max(SURVIVOR.RUN_SPEED, PLAYER.MOVE_SPEED * 0.97) : SURVIVOR.MOVE_SPEED; // keeps up with a sprint
    // near walls the spot behind may be outside: then simply to the leader
    const x = p.x + Math.sin(a) * gap, z = p.z + Math.cos(a) * gap;
    if (d < 8 && !world.isSolid(x, z, false, false, p.y) && sees(world, p, { x, z, y: p.y })) walkTo(world, h, x, z, speed, dt, 0.4, p.y);
    else walkTo(world, h, p.x, p.z, speed, dt, gap, p.y);
  },

  stay(world, h, dt) { walkTo(world, h, h.order.x, h.order.z, SURVIVOR.MOVE_SPEED, dt, 0.8, h.order.y); },

  patrol(world, h, dt) { stroll(world, h, h.order, SURVIVOR.PATROL_AREA, 5 + Math.random() * 4, dt); },

  guard(world, h) { h.order = null; }, // kept as stationedBuilding

  job(world, h, dt) { world.sim?.work(h, dt); }, // the settlers' work (longsim/jobs.js)

  loot(world, h, dt) {
    const o = h.order;
    const t = lootTarget(world, h);
    if (!t) {
      say(world, h, "There's nothing left here.");
      h.order = { type: 'stay', x: o.x, y: o.y, z: o.z };
      world.dirty = true;
      return;
    }
    if (o.at !== t.key) { o.at = t.key; o.since = 0; }
    o.since += dt;
    if (o.since > LOOT_PATIENCE || h.nav?.blocked) { o.skip.push(t.key); o.at = null; if (h.nav) h.nav.blocked = false; return; }
    // beside it, not at it: nobody stands where a cupboard stands
    if (!o.to || o.to.key !== t.key) { const box = t.c && !t.c.car && world.solids.get(t.c.id), p = box ? besideOf(world, box, h) : null; o.to = { key: t.key, p }; }
    if (!walkTo(world, h, o.to.p?.x ?? t.x, o.to.p?.z ?? t.z, SURVIVOR.MOVE_SPEED, dt, o.to.p ? 0.4 : 1.3, t.y)) return;
    face(h, t);
    if (t.item) world.handlePickupItem(h, { id: t.item });
    else if (!world.searches.has(h.id)) startSearch(world, h, { buildingId: t.b.id, containerId: t.c.id, quick: true });
  },
};

// The nearest thing worth picking up around where the order was given, leaving alone
// what another looter is already on.
function lootTarget(world, h) {
  const o = h.order, claimed = new Set(o.skip);
  for (const f of world.humans.values()) if (f !== h && alive(f) && f.order?.type === 'loot' && f.order.at) claimed.add(f.order.at);
  let best = null, bd = Infinity;
  const offer = (key, { x, y, z }, extra) => {
    if (claimed.has(key) || dist2(o.x, o.z, x, z) > SURVIVOR.LOOT_RADIUS ** 2) return;
    const d = dist(h.x, h.z, x, z) - (o.at === key ? 3 : 0); // finish what was started
    if (d < bd) { bd = d; best = { key, x, y, z, ...extra }; }
  };
  for (const b of Object.values(world.buildings)) {
    if (dist2(o.x, o.z, b.pos.x, b.pos.z) > (SURVIVOR.LOOT_RADIUS + 20) ** 2) continue;
    for (const c of b.containers) {
      if (world.containerState(c).empty || inStorage(world, b, c)) continue; // what a base holds is not loot
      const p = world._containerWorld(b, c);
      offer(c.id, p, { b, c });
    }
  }
  for (const it of world.droppedItems.values()) if (!it.keep) offer(it.id, it, { item: it.id });
  return best;
}

// Orders as they go into a save: only what is needed to resume them.
export function savedOrder(h) {
  if (!h.order) return null;
  const { type, x, z, leader } = h.order;
  return { type, x, z, ...(leader ? { leader } : {}), ...(type === 'loot' ? { skip: [] } : {}) };
}
