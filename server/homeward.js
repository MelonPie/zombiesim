// The way home of whoever belongs to a base (#69). It may be longer than a path search reaches (70 m): then it goes
// along the roads (longsim/streets.js), and off them in stretches of STRETCH metres. Whoever gets no nearer for a while
// strolls where they are and tries again later, so nobody stands still for good.

import { SURVIVOR } from '../shared/constants.js';
import { pastEdge } from '../shared/bases.js';
import { Streets } from './longsim/streets.js';
import { bodyOpenAt, dist } from './combat.js';
import { isThere } from './stationed.js';
import { walkTo, stopWalking } from './humanNav.js';

const ROADS_FROM = 30; // m: nearer to the marker the roads do not matter
const SEARCHED = 50; // m: an aim further off is approached in stretches
const STRETCH = 40;
const TURNS = [0, Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3];
const PATIENCE = 20; // s without a metre of headway
const REST = 20; // s until the next try

// The net of roads, once per world. A layout without streets (tests, the horde) has none.
const roadsOf = (world) => (world.roads ??= world.layout?.streets?.length ? new Streets(world.layout) : false);

// A place on the way to an aim that is too far off, or null. `turn`: the first of TURNS to try.
function stretch(world, h, aim, turn) {
  const a = Math.atan2(aim.x - h.x, aim.z - h.z);
  for (let i = turn; i < TURNS.length; i++) {
    const x = h.x + Math.sin(a + TURNS[i]) * STRETCH, z = h.z + Math.cos(a + TURNS[i]) * STRETCH;
    if (bodyOpenAt(world, x, z) && !world.waterAt(x, z, 0.5) && !world.solids.tooNear(x, z, undefined, 0.45)) return { x, z, turn: i };
  }
  return null;
}

function rest(world, h) {
  stopWalking(h);
  h.wanderTimer = 0;
  h.passed = null; // the next try may take another road
  h.homeward = { rest: world.time + REST };
  return false;
}

// h.homeward: { aim, best, since, spot, at }, where they are heading, how near they have come and when; or { rest }.
// True while they walk to the marker `base`. They stop a metre inside of the edge.
export function goHome(world, h, base, dt) {
  let way = h.homeward;
  if (way?.rest > world.time) return false;
  if (!way || way.rest || world.time - way.at > 1) way = null; // called away meanwhile: begin anew
  if (way ? pastEdge(base, h.x, h.z) <= -1 : isThere(base, h)) {
    if (way) { h.homeward = h.passed = null; h.wanderTimer = 0; stopWalking(h); }
    return false;
  }
  way ||= h.homeward = { aim: null };
  way.at = world.time;

  const roads = dist(h.x, h.z, base.x, base.z) > ROADS_FROM && roadsOf(world);
  const aim = (roads && roads.via(h, base.x, base.z)) || base, d = dist(h.x, h.z, aim.x, aim.z);
  if (way.aim?.x !== aim.x || way.aim.z !== aim.z) Object.assign(way, { aim: { x: aim.x, z: aim.z }, best: d, since: world.time, spot: null });
  else if (d < way.best - 1) { way.best = d; way.since = world.time; }
  if (world.time - way.since > PATIENCE) return rest(world, h);

  h.mind = 'home';
  if (way.spot && dist(h.x, h.z, way.spot.x, way.spot.z) < 2) way.spot = null;
  else if (way.spot && h.nav?.blocked) { way.spot = stretch(world, h, aim, way.spot.turn + 1); if (!way.spot) return rest(world, h); }
  if (!way.spot && d > SEARCHED) { way.spot = stretch(world, h, aim, 0); if (!way.spot) return rest(world, h); }
  const to = way.spot || aim;
  walkTo(world, h, to.x, to.z, SURVIVOR.RUN_SPEED, dt, 1, to === base ? base.y : undefined);
  return true;
}
