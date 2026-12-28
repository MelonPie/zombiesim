// The crew at night (#27), in Survival only (`opts.nights`): whoever has nothing to do lies down in a free bed close
// by until the morning. It costs them nothing: they look about as always (survivorAI.js) and are up at once
// for a zombie, a call for help, an order, somebody who talks to them, or a blow.

import { SURVIVOR } from '../shared/constants.js';
import { placesOf } from '../shared/seats.js';
import { walkTo, stopWalking } from './humanNav.js';
import { besideOf } from './solids.js';
import { take, taken, inBed } from './seats.js';
import { isNight } from './night.js';
import { dist } from './combat.js';
import { inReach } from './stationed.js';

const NEAR = 25; // m they go for a bed; whoever has a base looks in all of its area instead
const PATIENCE = 40; // s of walking before they give one up
const LOOK_EVERY = 1; // s between looks for a free one

// The bed somebody is on the way to: { id, x, z, y, since, at }. `at` is when they last walked: called away by a
// fight or an order they let go of it, and it is not their fault that they never got there.
const walking = (world, h) => !!h.bed && world.time - h.bed.at < 1;

// The nearest bed nobody has and nobody is on the way to.
function freeBed(world, h) {
  let best = null, bd = Infinity;
  for (const s of world.structures.values()) {
    if (s.type !== 'bed') continue;
    const d = dist(h.x, h.z, s.x, s.z);
    if (d >= bd || !inReach(world, h, s, NEAR) || h.noBed?.has(s.id) || taken(world, s.id, 0)) continue;
    if ([...world.humans.values()].some((o) => o !== h && !o.controller && !o.dead && o.bed?.id === s.id && walking(world, o))) continue;
    bd = d; best = s;
  }
  return best;
}

// True while they walk to a bed or lie down in it.
export function goToBed(world, h, dt) {
  if (!world.opts.nights || !h.faction) return false;
  if (!isNight(world)) { h.bed = h.noBed = null; return false; }
  if (!walking(world, h)) {
    h.bed = null;
    if (h.bedLook > world.time) return false;
    h.bedLook = world.time + LOOK_EVERY;
    const s = freeBed(world, h), box = s && world.solids.get(`bed:${s.id}`), at = box && besideOf(world, box, h);
    if (!s) return false;
    if (!at) { (h.noBed ||= new Set()).add(s.id); return false; }
    stopWalking(h);
    h.bed = { id: s.id, x: at.x, z: at.z, y: s.y, since: world.time };
  }
  h.mind = 'bed'; h.bed.at = world.time;
  const { id, x, z, y, since } = h.bed, s = world.structures.get(id);
  const there = !!s && walkTo(world, h, x, z, SURVIVOR.MOVE_SPEED, dt, 0.4, y);
  if (!there && s && !h.nav?.blocked && world.time - since < PATIENCE) return true;
  h.bed = null;
  if (there && take(world, h, s, 0, placesOf(s)[0])) {
    h.seat.crew = true;
    Object.assign(h, { yaw: h.seat.yaw, pitch: 1.4 }); // the face up
    return true;
  }
  (h.noBed ||= new Set()).add(id); // not again tonight
  stopWalking(h);
  return false;
}

// Does whoever lies there go on sleeping? `trouble`: they see a zombie, or have a quarrel.
export function staysInBed(world, h, trouble) {
  return !!world.opts.nights && inBed(world, h) && isNight(world) && world.structures.get(h.seat.id) === h.seat.s && h.lastDamage === h.seat.hurt
    && !trouble && !h.order && !h.helping && !h.talkTo && !h.stationedStructure && !h.stationedBuilding && !(h.downUntil > world.time);
}
