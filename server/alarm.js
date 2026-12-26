// Zombies that are hit, or hear a gun or an explosion, head for the place it came from (report 5gc11).
//
//   z.alarm = { x, z, y, pace, until }   where to, how fast, and when it is over at the latest
//             way: the place its path leads to, last: nearer than the end of that path it does not get,
//             look: when it has looked around long enough
//
// To the PLACE of the shot, never to the shooter: whoever shoots and moves away has got away. Seeing a
// human beats it (tickZombie). Every new source of damage calls hitFrom, every new gun hear.

import { ALARM, ZOMBIE } from '../shared/constants.js';
import { V } from '../shared/voxel.js';
import { dist, dist2, bodyOpenAt, rowsOf } from './combat.js';
import { findHumanPath, followPath } from './path.js';

export const indoorsOf = (b, z) => !!b && Math.abs(z.x - b.pos.x) <= b.size.w / 2 && Math.abs(z.z - b.pos.z) <= b.size.d / 2;

// Those with a plan, on a ladder, in a snare or in the caves of the story have better things to do, and
// so has who is after a human already.
const listens = (z) => z?.kind === 'zombie' && !z.dead && z.hp > 0 && !z.relentless && !z.order && !z.climb && !z.held && !z.cave
  && !(z.state === 'chase' && z.target);

function alarm(world, z, place, pace) {
  const old = z.alarm, more = { x: place.x, z: place.z, y: place.y, until: world.time + ALARM.MAX };
  // it keeps walking the way it has until it is its turn to search a new one: under steady fire they
  // would stand in line for that for ever
  if (old) { Object.assign(old, more, { pace: Math.max(old.pace, pace), look: null, stuck: 0 }); return; }
  // on its way to another house, and not out of the old one yet: it still belongs there
  const from = z.migrateTo?.from;
  if (from && indoorsOf(world.buildings[from], z)) z.buildingId = from;
  z.alarm = { ...more, pace };
  z.state = 'alarm'; z.migrateTo = null; z.path = null; z.target = null;
}

// It rushes there, and those beside it come along at a walk. They draw nobody themselves, or one shot
// would empty the town.
function rush(world, z, place) {
  const starts = z.alarm?.pace !== ZOMBIE.CHASE_SPEED;
  alarm(world, z, place, ZOMBIE.CHASE_SPEED);
  if (!starts) return;
  for (const o of world.zombies.values()) {
    if (o !== z && !o.alarm && listens(o) && dist2(o.x, o.z, z.x, z.z) <= ALARM.FOLLOW ** 2 && Math.abs((o.y ?? 0) - (z.y ?? 0)) < 2) alarm(world, o, place, ZOMBIE.MOVE_SPEED);
  }
}

// The floor under a muzzle or a blast
const floorOf = (world, x, z, y) => ({ x, z, y: world.supportHeight(x, z, (y ?? 60) + 0.3) });

// `z` was hit from `place` { x, z, y? }. Anything but a zombie that listens is left alone.
export function hitFrom(world, z, place) {
  if (listens(z)) rush(world, z, floorOf(world, place.x, place.z, place.y));
}

// A gun or an explosion at (x, z)
export function hear(world, x, z, y) {
  const near = [...world.zombies.values()].filter((o) => listens(o) && dist(o.x, o.z, x, z) <= ALARM.HEAR);
  if (!near.length) return;
  const place = floorOf(world, x, z, y);
  for (const o of near) rush(world, o, place);
}

// It is over: nobody was there, or it sees somebody. Whoever is outside its house then has none any more,
// and stays where it is.
export function endAlarm(world, z) {
  z.alarm = null; z.path = null; z.state = 'idle'; z.wx = z.x; z.wz = z.z;
  if (!indoorsOf(world.buildings[z.buildingId], z)) z.buildingId = null;
}

const THERE = 1.5; // m
const REACH = 60, LEG = 55; // m: further than REACH no path search goes, so LEG of it first
const NEARER = 5; // m a leg that is cut short has to bring, or there is no way on
const MOVED = 2; // m the place may move before the way there is searched anew
const CHECK = 2, STEP = 0.4; // who gets less than STEP m further in CHECK s is stuck

// The nearest place beside it a body fits in
function roomBeside(world, z) {
  let best = null, least = Infinity;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    const x = (Math.floor(z.x / V) + i + 0.5) * V, zz = (Math.floor(z.z / V) + j + 0.5) * V, d = dist(x, zz, z.x, z.z);
    if (d < least && d > 0.3 && bodyOpenAt(world, x, zz, false, rowsOf(world, z))) { least = d; best = { x, z: zz, y: z.y ?? 0, chew: false, crawl: false }; }
  }
  return best;
}

// One tick on the way, or of looking around. Nothing is gnawed: they get as near as people would.
export function tickAlarm(world, z, dt) {
  const a = z.alarm;
  z.state = 'alarm'; z.target = null;
  if (world.time > a.until) { endAlarm(world, z); return; }
  if (a.look) {
    z.yaw = a.yaw + Math.sin((a.look - world.time) * 1.6) * 1.1;
    if (world.time > a.look) endAlarm(world, z);
    return;
  }
  const arrive = () => { a.look = world.time + ALARM.LOOK; a.yaw = z.yaw || 0; z.path = null; };
  if (dist2(z.x, z.z, a.x, a.z) < THERE ** 2 && Math.abs((z.y ?? 0) - a.y) < 2) { arrive(); return; }
  if (z.pathTarget !== a) z.path = null; // still the one after somebody
  const known = a.way && dist2(a.way.x, a.way.z, a.x, a.z) < MOVED ** 2 && Math.abs(a.way.y - a.y) < 2;
  if (!z.path && known && a.last) { arrive(); return; }
  if ((!z.path || !known) && world.pathBudget > 0 && !(world.time < a.wait)) {
    world.pathBudget = 0; // one such search a tick
    a.wait = world.time + 1; // the others first
    const d = dist(z.x, z.z, a.x, a.z), far = d > REACH, k = LEG / d;
    const r = far ? findHumanPath(world, z, z.x + (a.x - z.x) * k, z.z + (a.z - z.z) * k) : findHumanPath(world, z, a.x, a.z, a.y);
    if (!r.path?.length) { // shoved in between the furniture, where no search leads out: a step back first
      const out = (a.stuck = (a.stuck || 0) + 1) < 3 && roomBeside(world, z);
      if (!out) { arrive(); return; }
      z.path = [out]; z.pathTarget = a; a.last = false;
      return;
    }
    z.path = r.path; z.pathTarget = a;
    a.way = { x: a.x, z: a.z, y: a.y }; a.last = !far || (!r.done && dist(r.path.at(-1).x, r.path.at(-1).z, a.x, a.z) > d - NEARER);
    a.at = null;
  }
  if (!z.path) return; // until it is its turn
  followPath(world, z, dt, a.pace);
  if (!z._aimRaw) a.at = null; // on a ladder or in line at one
  if (a.at && world.time < a.next) return;
  if (a.at && dist2(z.x, z.z, a.at.x, a.at.z) < STEP ** 2) {
    if ((a.stuck = (a.stuck || 0) + 1) > 1) { arrive(); return; }
    z.path = null; a.last = false; // once more from here
  } else if (a.at) a.stuck = 0;
  a.at = { x: z.x, z: z.z }; a.next = world.time + CHECK;
}
