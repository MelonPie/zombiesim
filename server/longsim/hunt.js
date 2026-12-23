// Hunting. The job (jobs.js MAKE.hunt) walks to a forest or a meadow; from there on `runHunt`
// decides from second to second: look for an animal, walk up to it slowly, shoot, go after one that
// is hurt, cut it up. Everything it remembers is plain data on the job (`job.hunt`), so a hunt
// survives a save. It never fails: whatever goes wrong, the hunter comes home with what there is.
//
// They only know the animals somebody has seen: sim.map.animals { id: { type, x, z, t } }, written
// by Sim._look. sim.map.grounds { place: day } is where somebody hunted last.

import { ANIMAL, WEAPONS } from '../../shared/constants.js';
import { SIM, dayOf } from '../../shared/longsimDefs.js';
import { dist, dist2 } from '../combat.js';
import { walkTo, stopWalking } from '../humanNav.js';
import { ammoCount, equippedWeaponId } from '../Survivor.js';
import { equipBest } from '../survivorGear.js';
import { shootAt, GUN_REACH } from '../survivorAI.js';
import { removeAnimal } from '../animals.js';
import { sizeOfAll } from './stock.js';
import { freeGround, wayLength, wayTime, untilDusk } from './trips.js';

const NEAR = 35; // m: from here on slowly
const BOLT_REACH = 15; // m with a crossbow
const SMALL = 12; // m at most for a rabbit: from 22 m two of three shots miss it, and every round is missed at the wall
const CREEP = 1.3; // m/s
const FOLLOW = 60; // m from where it was hit
const PATIENCE = 60; // s at one place without an animal; two places at most
const MOST = 240; // s for one hunt
const STUCK = 5; // s without getting anywhere

const grounds = (sim) => (sim.world.layout.areas || []).filter((a) => ['forest', 'copse', 'meadow'].includes(a.kind));
const off = (a, x, z) => Math.hypot((x - a.x) / a.rx, (z - a.z) / a.rz); // 1 on the rim
// What they call the place (x, z) is at.
export function placeName(sim, x, z) {
  let best = null, bd = Infinity;
  for (const a of grounds(sim)) { const d = off(a, x, z); if (d < bd) { bd = d; best = a; } }
  return best?.name || 'the edge of the village';
}
export const woodsEmpty = (sim) => sim.t - (sim.map.lastAnimal || 0) > SIM.DAY * 3;
export const roundsOf = (h) => { const g = (h.belt || []).find((s) => s && WEAPONS[s.id]?.type === 'ranged')?.id; return g ? ammoCount(h, WEAPONS[g].ammo) + (h.mags?.[g] || 0) : 0; };

// -> { x, z, name } or null: where an animal was last seen, else the nearest forest or meadow
// nobody has hunted in today. `where`: words of a place, from the leader.
export function huntingPlace(sim, h, where = null, but = []) {
  const word = String(where || '').toLowerCase().replace(/^the /, ''), today = dayOf(sim.t);
  const named = (n) => !but.includes(n) && (!word || n.includes(word));
  let best = null, bd = Infinity;
  for (const a of Object.values(sim.map.animals)) {
    const name = placeName(sim, a.x, a.z), d = wayLength(sim, h.x, h.z, a.x, a.z) + (a.type === 'rabbit' ? 40 : 0);
    if (named(name) && d < bd) { bd = d; best = { x: a.x, z: a.z, name }; }
  }
  if (!best) for (const a of grounds(sim)) {
    if (!named(a.name) || sim.map.grounds[a.name] === today) continue;
    const p = rim(a, Math.atan2(-a.z, -a.x)), d = wayLength(sim, h.x, h.z, p[0], p[1]);
    if (d < bd) { bd = d; best = { x: p[0], z: p[1], name: a.name }; }
  }
  if (!best) return null;
  const p = freeGround(sim.world, best.x, best.z, 8);
  return p && { ...p, name: best.name };
}
const rim = (a, way) => [a.x + Math.cos(way) * a.rx, a.z + Math.sin(way) * a.rz];

const inSight = (sim, h, a) => !sim.tooDark(h, a) && !sim.world.losBlocked(h.x, (h.y ?? 0) + 1.5, h.z, a.x, a.y + ANIMAL[a.type].aim, a.z);

// One tick of the step { hunt: name }. 'going' or 'done'.
export function runHunt(sim, h, s, dt) {
  const j = h.job, H = (j.hunt ||= { t: 0, idle: 0, names: [s.hunt], leg: 0, skip: [], cut: 0 }), w = sim.world;
  sim.map.grounds[H.names.at(-1)] = dayOf(sim.t);
  H.t += dt;
  equipBest(h);
  const id = equippedWeaponId(h), gun = WEAPONS[id]?.type === 'ranged' ? WEAPONS[id] : null;
  const end = () => { h.sneak = false; stopWalking(h); if (!H.got) sim.log('hunt', `${h.name} found nothing to bring home at ${H.names.join(' and ')}`, h); return 'done'; };
  // where it goes and whether it gets anywhere: `false` once it is stuck
  const walk = (x, z, stop, speed = 3.5) => {
    h.order.x = x; h.order.z = z;
    if (walkTo(w, h, x, z, speed, dt, stop)) { stopWalking(h); H.still = 0; return true; }
    if (!H.from || dist(h.x, h.z, H.from[0], H.from[1]) > 1) { H.from = [h.x, h.z]; H.still = 0; } else H.still = (H.still || 0) + dt;
    if (H.still > STUCK) { H.still = 0; H.from = null; if (h.nav) h.nav.blocked = false; return false; }
    return null;
  };

  // ---- one that lies there: cut it up ----
  const mine = (a) => !H.skip.includes(a.id) && !sim.crew().some((o) => o !== h && o.job?.hunt?.carcass === a.id);
  let body = H.carcass && w.animals.get(H.carcass);
  if (!body?.dead) { H.cut = 0; body = [...w.animals.values()].filter((a) => a.dead && mine(a) && (a.id === H.prey || (dist(a.x, a.z, h.x, h.z) < NEAR && inSight(sim, h, a)))).sort((a, b) => dist2(a.x, a.z, h.x, h.z) - dist2(b.x, b.z, h.x, h.z))[0]; }
  H.carcass = body?.id || null;
  if (body) {
    h.sneak = false;
    if (dist(h.x, h.z, body.x, body.z) > 1.6) { if (walk(body.x, body.z, 1.4) === false) { H.skip.push(body.id); H.carcass = null; } return 'going'; }
    stopWalking(h);
    h.yaw = Math.atan2(body.x - h.x, body.z - h.z);
    if ((H.cut += dt) < ANIMAL[body.type].cut) return 'going';
    for (const [k, n] of Object.entries(ANIMAL[body.type].gives)) h.cargo[k] = (h.cargo[k] || 0) + n;
    removeAnimal(w, body.id); delete sim.map.animals[body.id];
    H.got = (H.got || 0) + 1; H.carcass = H.prey = null; H.cut = 0; H.idle = 0;
    return 'going';
  }

  // home: hands full, hardly a round left, too long out, or it is getting late
  if (!gun || roundsOf(h) < 3 || sizeOfAll(h.cargo) >= sim.carryOf(h) - 6 || H.t > MOST || H.t > 30 && wayTime(sim, h.x, h.z, 0, 0) + 40 > Math.min(untilDusk(sim), sim.expected()) || sim.danger()) return end();

  // ---- one that lives ----
  if ((H.look = (H.look || 0) - dt) <= 0) {
    H.look = 0.4;
    const seen = [...w.animals.values()].filter((a) => !a.dead && a.hp > 0 && !H.skip.includes(a.id) && inSight(sim, h, a)).sort((a, b) => (a.id === H.prey ? -1 : b.id === H.prey ? 1 : 0) || dist2(a.x, a.z, h.x, h.z) - dist2(b.x, b.z, h.x, h.z))[0];
    if (seen) { if (H.prey !== seen.id) { H.prey = seen.id; H.hit = null; } H.last = [seen.x, seen.z]; H.sees = true; } else H.sees = false;
  }
  const a = H.prey && w.animals.get(H.prey), hurt = a && a.hp < a.maxHp;
  if (a && hurt) H.hit ||= [a.x, a.z];
  if (a && H.sees) {
    const d = dist(h.x, h.z, a.x, a.z), reach = Math.min(id === 'crossbow' ? BOLT_REACH : GUN_REACH, a.type === 'rabbit' ? SMALL : Infinity, gun.range);
    H.idle += dt * 0.25; // even in sight, not for ever
    if (H.idle > PATIENCE) { H.skip.push(a.id); H.prey = null; H.idle = 0; return 'going'; }
    h.yaw = Math.atan2(a.x - h.x, a.z - h.z);
    if (d <= reach) { h.sneak = true; shootAt(w, h, a, d, id, gun, dt); return 'going'; }
    // it takes notice of somebody who walks at 22 m, of somebody who creeps at 11
    h.sneak = d < NEAR && a.state !== 'run';
    if (walk(a.x, a.z, reach - 1, h.sneak ? CREEP : 3.5) === false) { H.skip.push(a.id); H.prey = null; }
    return 'going';
  }
  h.sneak = false;
  H.idle += dt;
  // out of sight: after one that is hurt, as far as the blood leads; else to where it was last seen
  if (a && hurt && dist(a.x, a.z, ...H.hit) < FOLLOW && H.idle < PATIENCE) { if (walk(a.x, a.z, 6) === false) { H.skip.push(a.id); H.prey = null; } return 'going'; }
  if (H.last && H.idle < PATIENCE / 2) { if (walk(H.last[0], H.last[1], 2) !== null) { H.last = null; H.prey = null; } return 'going'; }
  H.prey = null; H.last = null;

  // ---- nothing here: along the edge of the wood, half way round it, then to one other place ----
  const area = grounds(sim).find((g) => g.name === H.names.at(-1));
  if (H.goal && walk(H.goal[0], H.goal[1], 2) === null && H.idle < PATIENCE) return 'going';
  if (H.goal) { H.goal = null; H.leg++; }
  if (area && H.leg < 5 && H.idle < PATIENCE) {
    const way = Math.atan2(h.z - area.z, h.x - area.x) + (H.turn ||= Math.random() < 0.5 ? -0.6 : 0.6), [x, z] = rim(area, way), p = freeGround(w, x, z, 8);
    if (p) { H.goal = [p.x, p.z]; H.from = null; return 'going'; }
    H.leg++; return 'going';
  }
  const next = H.names.length < 2 && huntingPlace(sim, h, null, H.names);
  if (!next || wayTime(sim, h.x, h.z, next.x, next.z) + wayTime(sim, next.x, next.z, 0, 0) + 60 > Math.min(untilDusk(sim), sim.expected()) || dist(h.x, h.z, next.x, next.z) > 200) return end();
  H.names.push(next.name); H.goal = [next.x, next.z]; H.leg = -1; H.turn = 0; H.idle = -wayTime(sim, h.x, h.z, next.x, next.z); H.from = null;
  return 'going';
}
