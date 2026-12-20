// Movement doctrine for the organized horde: a faction's leader picks how its
// zombies approach, and an individual may deviate. Purely a steering layer —
// it rewrites the AIM POINT handed to moveToward and touches nothing else.
//
// Why it works at all: ranged fire in this game is not hitscan. Projectiles
// travel (see spawnProjectile/tickProjectiles in World.js) and watchtowers aim
// at the target's current position with no lead, so a zombie that changes
// heading during the flight time genuinely gets missed. Against a 1 m-wide
// hitbox that needs the weave to reverse on roughly the flight time. Measured:
// these constants give a ~0.8 m peak excursion (1.6 m peak-to-peak) and cost
// ~14% of forward speed, so weaving is a trade rather than a free win.
//
// The offset must never reach findPath: a goal that swings by metres would
// repath constantly and starve the shared per-tick pathBudget across 24
// zombies.

import { ZOMBIE } from '../shared/constants.js';
import { dist2 } from './combat.js';

export const MOVES = ['straight', 'zigzag', 'circle', 'spread'];
export const DEFAULT_MOVE = 'straight';

const ZIGZAG_AMP = 1.6; // m of lateral aim offset
const ZIGZAG_HZ = 0.8; // reverses every ~0.6 s — near a pistol's flight time at 30 m
const SPREAD_AMP = 1.6; // m — fixed per-zombie fan-out
const CIRCLE_RANGE = 9; // m from the target where circling starts
const CIRCLE_RADIUS = 4.5; // m it tries to orbit at
const CIRCLE_STEP = 0.7; // rad of arc aimed ahead each tick
const CIRCLE_MAX = 6; // s — then it closes in, or it would never bite
// A* waypoints are half-metre cells, so the aim point is almost always within
// arm's reach and perturbing it directly would just make a zombie orbit its own
// waypoint. Steer at a point projected further along the same heading instead:
// the weave then bends the route rather than the destination, and followPath's
// existing skip-ahead handles passing a waypoint slightly wide.
const LOOKAHEAD = 1.8; // m
const CLOSE_IN2 = 3 * 3; // inside this, always go straight for the kill

// Stable per-zombie phase so a faction weaves out of sync instead of marching.
function phaseOf(z) {
  if (z._movePhase === undefined) {
    let h = 0;
    for (let i = 0; i < z.id.length; i++) h = (h * 31 + z.id.charCodeAt(i)) | 0;
    z._movePhase = (Math.abs(h) % 628) / 100; // 0..2π
  }
  return z._movePhase;
}

// Would a lateral offset be unsafe or pointless right now?
function suppressed(world, z, ax, az) {
  const style = z.move;
  if (!style || style === DEFAULT_MOVE || !MOVES.includes(style)) return true;
  // A crawling body barely fits its hole, and a doorway edge is exactly where
  // bodies wedge (reports xmlu2 / 7t495) — waypointAim exists for that reason.
  if (z.crawl) return true;
  if (world._doorwayAt && world._doorwayAt(z.x, z.z)) return true;
  // Never mask being stuck: the stuck detector is what drives chewing.
  if (z.stuckTime > 0) return true;
  const wp = z.path && z.path[0];
  if (wp && (wp.chew || wp.crawl)) return true;
  return false;
}

// The point moveToward should actually steer at. `pivot` is the real target
// (z.pathTarget when following a path), used by `circle`.
export function styledAim(world, z, ax, az, pivot, time) {
  if (suppressed(world, z, ax, az)) return { x: ax, z: az };

  const style = z.move;
  const p = pivot || z.pathTarget;
  if (p && dist2(z.x, z.z, p.x, p.z) < CLOSE_IN2) return { x: ax, z: az };

  // forward unit vector, and its right-hand perpendicular
  let fx = ax - z.x, fz = az - z.z;
  const fl = Math.hypot(fx, fz) || 1;
  fx /= fl; fz /= fl;
  const rx = -fz, rz = fx;

  if (style === 'circle' && p) {
    const d2 = dist2(z.x, z.z, p.x, p.z);
    z._circleT = (z._circleT || 0) + 1 / 15;
    // orbit only in the band where it reads, and only for a while — a zombie
    // that circles forever never slows below the client's bite-animation
    // threshold and never actually attacks
    if (d2 < CIRCLE_RANGE * CIRCLE_RANGE && z._circleT < CIRCLE_MAX) {
      const dir = z._circleDir || (z._circleDir = phaseOf(z) > Math.PI ? 1 : -1);
      const a = Math.atan2(z.x - p.x, z.z - p.z) + dir * CIRCLE_STEP;
      return { x: p.x + Math.sin(a) * CIRCLE_RADIUS, z: p.z + Math.cos(a) * CIRCLE_RADIUS };
    }
    return { x: ax, z: az };
  }

  const lateral = style === 'spread'
    ? Math.sin(phaseOf(z)) * SPREAD_AMP
    : Math.sin(time * ZIGZAG_HZ * Math.PI * 2 + phaseOf(z)) * ZIGZAG_AMP;

  // Always a NEAR look-ahead: offsetting a DISTANT aim point bends the heading
  // by almost nothing (0.9 m against a 40 m target is barely one degree, and
  // the first version of this did exactly that and produced a 2 cm wobble).
  return { x: z.x + fx * LOOKAHEAD + rx * lateral, z: z.z + fz * LOOKAHEAD + rz * lateral };
}

// Speed is unchanged: the point is to change heading, not to be faster.
export function styleSpeed(z) {
  return z.crawl ? ZOMBIE.CRAWL_SPEED : ZOMBIE.CHASE_SPEED;
}
