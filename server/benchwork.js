// Idle crew work at a bench (#48): whoever has no order and no post goes to an unfinished job within reach, the
// nearest first, at most as many as count there. In Survival and the test tab; the settlers of /longsim have jobs of their
// own, and in the story nobody does. Called away by a zombie, an order or a talk they let go and come back later.

import { SURVIVOR, structHalf } from '../shared/constants.js';
import { BENCH, isBench } from '../shared/bench.js';
import { inReach } from './stationed.js';
import { work, workersAt, swing } from './bench.js';
import { walkTo, stopWalking } from './humanNav.js';
import { bodyOpenAt, dist } from './combat.js';

const LOOK_EVERY = 1; // s between looks for work
const PATIENCE = 40; // s of walking before they give a bench up
const LEAVE_ALONE = 60; // s they then keep away from it

// h.bench: { id, x, z, since, at }, the bench somebody is going to or works at, and where they stand.
// `at` is when they were last on it: called away they let go of it.
const onIt = (world, h) => !!h.bench && world.time - h.bench.at < 1;
const barred = (world, h, s) => h.noBench?.get(s.id) > world.time;
const crewOf = (world, h) => [...world.humans.values()].filter((o) => o !== h && !o.controller && o.faction && !o.dead && o.hp > 0);

// The nearest one within reach with a place left for them, unless somebody closer has nothing to do either (and would come).
function findBench(world, h) {
  let best = null, bd = Infinity, others = null;
  for (const s of world.structures.values()) {
    if (!isBench(s) || !s.work?.jobs.length) continue;
    const d = dist(h.x, h.z, s.x, s.z);
    if (d >= bd || barred(world, h, s) || !inReach(world, h, s, BENCH.CREW_RANGE)) continue;
    others ||= crewOf(world, h);
    const there = new Set([...workersAt(world, s), ...others.filter((o) => o.bench?.id === s.id && onIt(world, o)).map((o) => o.id)]);
    for (const [id, q] of world.holds) if (q.what === 'bench' && q.id === s.id) there.add(id);
    const closer = others.filter((o) => (o.mind || 'idle') === 'idle' && !o.order && !o.stationedBuilding && !o.stationedStructure && !barred(world, o, s) && dist(o.x, o.z, s.x, s.z) < d && inReach(world, o, s, BENCH.CREW_RANGE));
    if (there.size + closer.length >= BENCH.HANDS) continue;
    bd = d; best = s;
  }
  return best;
}

// Where they stand at it: a bench is a square, not one of the boxes of `solids`.
function standAt(world, h, s) {
  const r = structHalf(s.type) + 0.45, y = world.baseOf(s), used = crewOf(world, h).filter((o) => o.bench?.id === s.id && onIt(world, o)).map((o) => o.bench);
  let best = null, bd = Infinity;
  for (const [i, k] of [[0, 1], [1, 0], [0, -1], [-1, 0], [0.7, 1], [-0.7, 1], [0.7, -1], [-0.7, -1], [1, 0.7], [1, -0.7], [-1, 0.7], [-1, -0.7]]) {
    const x = s.x + i * r, z = s.z + k * r, d = dist(h.x, h.z, x, z);
    if (d >= bd || used.some((u) => dist(u.x, u.z, x, z) < 0.8) || !bodyOpenAt(world, x, z, false, s.y) || world.solids.tooNear(x, z, s.y, 0.35) || world.losBlocked(s.x, y + 1.2, s.z, x, y + 1.2, z)) continue;
    bd = d; best = { x, z };
  }
  return best;
}

function giveUp(world, h, id) {
  (h.noBench ||= new Map()).set(id, world.time + LEAVE_ALONE);
  h.bench = null;
  stopWalking(h);
  return false;
}

// True while they walk to a bench or work there.
export function goToBench(world, h, dt) {
  if (!h.faction || world.sim || world.story) return false;
  if (!onIt(world, h)) {
    h.bench = null;
    if (h.benchLook > world.time) return false;
    h.benchLook = world.time + LOOK_EVERY;
    const s = findBench(world, h), at = s && standAt(world, h, s);
    if (!s) return false;
    if (!at) return giveUp(world, h, s.id);
    stopWalking(h);
    h.bench = { id: s.id, ...at, since: world.time };
  }
  const b = h.bench, s = world.structures.get(b.id);
  if (!s?.work?.jobs.length) { h.bench = null; stopWalking(h); return false; }
  h.mind = 'bench'; b.at = world.time;
  // (pushed aside a little they go on)
  if (!(b.there && dist(h.x, h.z, b.x, b.z) < 0.9) && !walkTo(world, h, b.x, b.z, SURVIVOR.MOVE_SPEED, dt, 0.35, s.y)) {
    if (b.there) { b.there = false; b.since = world.time; }
    return h.nav?.blocked || world.time - b.since > PATIENCE ? giveUp(world, h, s.id) : true;
  }
  b.there = true;
  stopWalking(h);
  h.yaw = Math.atan2(s.x - h.x, s.z - h.z);
  if (work(world, s, h, dt) === 'full') { h.bench = null; return false; } // a player has come
  swing(world, s, h);
  return true;
}
