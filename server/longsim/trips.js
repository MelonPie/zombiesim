// How far away things are for somebody on foot, and whether there is time to go: the country round
// the village reaches out to 250 m, a walk of over a minute, and nobody should be on the way home
// when the dead come. Also where there is free ground near a point (a house or the lake may lie there).

import { SIM, phaseOf, isNight } from '../../shared/longsimDefs.js';
import { SEARCH } from '../../shared/constants.js';
import { bodyOpenAt } from '../combat.js';
import { pointInBuilding } from '../../shared/worldgen.js';

const PACE = 3.5, DETOUR = 1.15; // m/s outside, and what a way is longer than its line
const NEAR = 60; // m from the home: always worth the risk
const RESERVE = 30; // s

// Metres from a to b along the lanes and tracks, straight across when that is near.
export function wayLength(sim, ax, az, bx, bz) {
  const S = sim.streets, straight = Math.hypot(bx - ax, bz - az);
  if (straight < 30 || !S.nodes.length) return straight;
  const b = S.nearest(bx, bz), a = S.enter(ax, az, b), A = S.nodes[a], B = S.nodes[b];
  return Math.max(straight, Math.hypot(A.x - ax, A.z - az) + S.length(a, b) + Math.hypot(B.x - bx, B.z - bz));
}
export const wayTime = (sim, ax, az, bx, bz) => (wayLength(sim, ax, az, bx, bz) / PACE) * DETOUR; // s
// There and home again, s.
export const tripTime = (sim, h, x, z) => wayTime(sim, h.x, h.z, x, z) + wayTime(sim, x, z, 0, 0);
// How far it is from home in hours of the clock, for the leader's report.
export const hoursTo = (sim, x, z) => +((wayTime(sim, 0, 0, x, z) / SIM.DAY) * 24).toFixed(1);
export const untilDusk = (sim) => Math.max(0, (SIM.DUSK - phaseOf(sim.t)) * SIM.DAY);

// Can h do this job and be home before dark and before the next attack is due? Near the home always;
// at night the rules for going out at night decide.
export function backInTime(sim, h, job) {
  let far = null, fd = NEAR, work = 0;
  for (const s of job.steps) {
    if (s.go) { const d = Math.hypot(s.go[0], s.go[1]); if (d > fd) { fd = d; far = s.go; } }
    work += s.hunt ? 60 : s.work || (s.search ? SEARCH.TIME + 1 : 0);
  }
  if (!far || isNight(sim.t)) return true;
  return tripTime(sim, h, ...far) + work + RESERVE < Math.min(untilDusk(sim), sim.expected());
}

// The nearest point to (x, z) where a body fits, outside of houses, trees, cars and water.
export function freeGround(world, x, z, r = 14) {
  const ok = (px, pz) => bodyOpenAt(world, px, pz) && !world.treeAt(px, pz, 0.5) && !world.waterAt(px, pz, 0.5) && !world.solidAt(px, pz, 0.6) && !Object.values(world.buildings).some((b) => pointInBuilding(b, px, pz));
  if (ok(x, z)) return { x, z };
  for (let d = 0.75; d <= r; d += 0.75) for (let k = 0, n = Math.ceil(d * 5); k < n; k++) { const a = (k / n) * Math.PI * 2, px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d; if (ok(px, pz)) return { x: px, z: pz }; }
  return null;
}
