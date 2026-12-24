// Zombies that are hit, or hear a gun or an explosion, head for the place it came from (report 5gc11).
//
//   z.alarm = { x, z, y, pace, until }   where to, how fast, and when it is over at the latest
//
// To the PLACE of the shot, never to the shooter: whoever shoots and moves away has got away. Seeing a
// human beats it (tickZombie). Every new source of damage calls hitFrom, every new gun hear.

import { ALARM, ZOMBIE } from '../shared/constants.js';
import { dist, dist2 } from './combat.js';

export const indoorsOf = (b, z) => !!b && Math.abs(z.x - b.pos.x) <= b.size.w / 2 && Math.abs(z.z - b.pos.z) <= b.size.d / 2;

// Those with a plan, on a ladder, in a snare or in the caves of the story have better things to do, and
// so has who is after a human already.
const listens = (z) => z?.kind === 'zombie' && !z.dead && z.hp > 0 && !z.relentless && !z.order && !z.climb && !z.held && !z.cave
  && !(z.state === 'chase' && z.target);

function alarm(world, z, place, pace) {
  const old = z.alarm, more = { x: place.x, z: place.z, y: place.y, until: world.time + ALARM.MAX };
  if (old) { Object.assign(old, more, { pace: Math.max(old.pace, pace) }); return; }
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
