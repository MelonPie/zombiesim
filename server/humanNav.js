// Walking for AI humans: straight while the way is clear, along an A* path when it
// is not, opening doors on the way and shutting them again behind.

import { dist2, moveToward, bodyOpenAt } from './combat.js';
import { findHumanPath, waypointAim, climbNext } from './path.js';
import { goalCell } from './solids.js';
import { STOREY, manyFloors, floorsApart, standAt } from './floors.js';

const CHECK_EVERY = 0.5; // s between looks at whether the straight way is clear
const SQUEEZE = 1.5; // s without headway, and s of passing through people after that
const LANE_MAX = 40; // m; further than this a path is planned regardless
const DOOR_REACH = 1.3; // m at which a door in the way gets opened

// Could a body walk straight from h to (tx,tz), and end up at height ty there?
export function laneClear(world, h, tx, tz, ty = undefined) {
  ({ x: tx, z: tz } = goalCell(world, tx, tz, ty)); // somebody on or right at a box: as far as one gets
  const dx = tx - h.x, dz = tz - h.z, d = Math.hypot(dx, dz);
  if (d > LANE_MAX) return false;
  const n = Math.ceil(d / 0.4);
  if (!manyFloors(world)) { // one floor: only the walls matter
    for (let i = 1; i < n; i++) { const x = h.x + (dx * i) / n, z = h.z + (dz * i) / n; if (!bodyOpenAt(world, x, z) || world.solids?.tooNear(x, z, undefined, 0.45)) return false; }
    return true;
  }
  if (floorsApart(world, h, { x: tx, y: ty, z: tz })) return false;
  let y = h.y ?? 0;
  for (let i = 1; i <= n; i++) {
    const x = h.x + (dx * i) / n, z = h.z + (dz * i) / n, at = standAt(world, x, z, y);
    if (at === null || y - at > 1.2) return false; // into the earth, or over an edge
    y = at;
    if (i < n && (!bodyOpenAt(world, x, z, false, y) || world.solids?.tooNear(x, z, y, 0.45))) return false;
  }
  return true;
}

// One step towards (tx,tz), at height ty (none: on the ground). True once within `stop` metres. h.nav.blocked is set
// while the goal is known to be out of reach.
export function walkTo(world, h, tx, tz, speed, dt, stop = 0.3, ty = undefined) {
  if (h.climb) return false; // busy on a ladder (floors.js)
  const corner = world.sim?.streetOnTheWay(h, tx, tz, ty); // far through the town: along the streets
  // (over the lanes only their own ground has gates; the way to a corner leads round the wall by itself)
  const gate = corner && !world.sim.plans.onPlot(h.x, h.z) ? null : world.sim?.gateOnTheWay(h, corner ? corner.x : tx, corner ? corner.z : tz); // the settlers of /longsim live behind walls
  if (gate) { step(world, h, gate.x, gate.z, speed, dt, 0.5); return false; }
  if (corner) { step(world, h, corner.x, corner.z, speed, dt, 1.2); return false; }
  return step(world, h, tx, tz, speed, dt, stop, ty);
}

function step(world, h, tx, tz, speed, dt, stop, ty = undefined) {
  ({ x: tx, z: tz } = goalCell(world, tx, tz, ty)); // nobody stands where something stands: beside it is there
  const nav = h.nav || (h.nav = { check: 0, stuck: 0 });
  shutDoor(world, h, nav);
  const apart = manyFloors(world) && floorsApart(world, h, { x: tx, y: ty, z: tz });
  if (!apart && dist2(h.x, h.z, tx, tz) <= stop * stop) { nav.path = null; nav.stuck = 0; nav.blocked = false; return true; }

  const moved = !nav.goal || dist2(nav.goal.x, nav.goal.z, tx, tz) > 1.5 * 1.5 || Math.abs((nav.goal.y ?? 0) - (ty ?? 0)) > STOREY;
  if (moved) { nav.goal = { x: tx, y: ty, z: tz }; nav.check = Math.min(nav.check, 0.1); nav.blocked = false; }
  nav.cooldown = Math.max(0, (nav.cooldown || 0) - dt);
  nav.check -= dt;
  if (nav.check <= 0) {
    nav.check = CHECK_EVERY + Math.random() * 0.2;
    // the lane is sampled every 0.4 m: a corner between two samples (a car) stops the body all
    // the same, so after being stuck it is the path search for a while
    if (!(nav.noLane > world.time) && laneClear(world, h, tx, tz, ty)) { nav.path = null; nav.blocked = false; }
    else if (!nav.cooldown && world.humanPathBudget > 0
      && (!nav.path?.length || nav.stuck > 0.6 || dist2(nav.pathGoal.x, nav.pathGoal.z, tx, tz) > 4 || Math.abs((nav.pathGoal.y ?? 0) - (ty ?? 0)) > STOREY)) {
      world.humanPathBudget--;
      const r = findHumanPath(world, h, tx, tz, ty);
      nav.path = r.path;
      nav.pathGoal = { x: tx, y: ty, z: tz };
      nav.blocked = !r.done;
      nav.cooldown = r.done ? 0.4 : 2; // an unreachable goal floods the search: don't repeat it
      nav.stuck = 0;
    }
  }

  const path = nav.path;
  const ladder = path?.length ? climbNext(world, h, path) : null;
  if (ladder === 'on' || ladder === 'wait') { nav.stuck = 0; return false; }
  if (ladder === 'gone') { nav.path = null; nav.check = 0; return false; }
  while (path?.length && ladder !== 'far') {
    const wp = waypointAim(world, path[0], h);
    if (Math.abs((h.y ?? 0) - wp.y) > STOREY) break; // still to drop down to
    if (dist2(h.x, h.z, wp.ax, wp.az) < 0.35 * 0.35
      || (path.length > 1 && !path[1].climb && dist2(h.x, h.z, path[1].x, path[1].z) < dist2(wp.x, wp.z, path[1].x, path[1].z))) path.shift();
    else break;
  }
  const aim = ladder === 'far' ? { x: world.structures.get(path[0].climb).x, z: world.structures.get(path[0].climb).z } : path?.length ? { x: path[0].ax, z: path[0].az } : { x: tx, z: tz };
  if (apart && !path?.length) return false; // below or above it, and no way known (yet)
  openDoor(world, h, nav, aim);
  if (world.sim) keepRight(world, h, aim);

  if (h.cast) squeeze(world, h, nav);
  const px = h.x, pz = h.z;
  moveToward(world, h, aim.x, aim.z, speed, dt);
  nav.stuck = Math.hypot(h.x - px, h.z - pz) < speed * dt * 0.25 ? nav.stuck + dt : 0;
  if (nav.stuck > 1.5) { // wedged against something the grid does not know about
    const a = Math.random() * Math.PI * 2;
    // (at a run one such step is longer than a placed wall is thick. Whoever stands outside of a walled base would be
    // through it in seconds, so on the way home it is four short ones; everywhere else as it always was)
    const n = h.mind === 'home' ? 4 : 1, tox = h.x + Math.sin(a), toz = h.z + Math.cos(a);
    for (let i = 0; i < n; i++) moveToward(world, h, tox, toz, speed, (dt * 4) / n);
    nav.path = null; nav.check = 0; nav.noLane = world.time + 4;
  }
  return false;
}

// Somebody coming the other way: both a step to their own right, or they stand nose to nose for good
// (separateEntities pushes them apart along the very line they are walking on).
function keepRight(world, h, aim) {
  const ax = aim.x - h.x, az = aim.z - h.z, l = Math.hypot(ax, az);
  if (l < 0.05) return;
  const dx = ax / l, dz = az / l;
  for (const o of world.humans.values()) {
    if (o === h || o.dead || o.spectator) continue;
    const ox = o.x - h.x, oz = o.z - h.z, d = Math.hypot(ox, oz);
    if (d > 1.1 || d < 0.01 || (ox * dx + oz * dz) / d < 0.6) continue; // not right ahead
    for (const s of [1, -1]) { const x = h.x - dz * 0.55 * s, z = h.z + dx * 0.55 * s; if (!bodyOpenAt(world, x, z)) continue; aim.x = x + dx * 0.4; aim.z = z + dz * 0.4; return; }
  }
}

// The people of the story: held up in an opening, they pass through each other for a moment (World.separateEntities).
function squeeze(world, h, nav) {
  const m = nav.mark, now = world.time;
  if (!m || now - m.seen > 0.5 || Math.hypot(h.x - m.x, h.z - m.z) > 0.6) { nav.mark = { x: h.x, z: h.z, since: now, seen: now }; return; }
  m.seen = now;
  if (now - m.since > SQUEEZE) { h.squeeze = now + SQUEEZE; nav.mark = null; }
}

export function stopWalking(h) { h.waitsFor = null; if (h.nav) { h.nav.path = null; h.nav.goal = null; } }

// Doors of buildings and placed gates, as one kind of thing.
const openings = (world) => [...world.doors.values(), ...world.structures.gates];
const isGate = (d) => d.type === 'gate';

function swing(world, d) {
  if (isGate(d)) return world.toggleGate(d);
  if (d.open && world._entityInDoorway(d)) return false;
  d.open = !d.open;
  world.events.push({ kind: 'doorToggle', x: d.x, z: d.z, open: d.open });
  world.dirty = true;
  return true;
}

function openDoor(world, h, nav, aim) {
  for (const d of openings(world)) {
    if (d.open || d.broken || dist2(h.x, h.z, d.x, d.z) > DOOR_REACH * DOOR_REACH) continue;
    // only one we are walking at, not every door we pass
    const ax = aim.x - h.x, az = aim.z - h.z, len = Math.hypot(ax, az) || 1;
    if (((d.x - h.x) * ax + (d.z - h.z) * az) / len <= 0.1) continue;
    if (isGate(d) && Math.abs((d.x - h.x) * az - (d.z - h.z) * ax) / len > 0.8) continue; // beside the way, not in it
    swing(world, d);
    nav.door = d.id;
    for (const wp of nav.path || []) delete wp.ax; // these were nudged around the closed leaf
  }
}

// Close the door we opened once we are through and nobody is right behind us.
function shutDoor(world, h, nav) {
  const d = nav.door && (world.doors.get(nav.door) || world.structures.get(nav.door));
  if (!d || !d.open || d.broken) { nav.door = null; return; }
  if (dist2(h.x, h.z, d.x, d.z) < 2 * 2) return;
  for (const o of world.humans.values()) if (o !== h && !o.dead && !o.spectator && dist2(o.x, o.z, d.x, d.z) < 5 * 5) return;
  if (swing(world, d)) nav.door = null;
}
