// Survivors who belong to a base (#69). `h.homeBase` is the id of its marker, beside `h.order` and no order itself:
// whoever has a base and nothing else to do is at home, works, sleeps and strolls there. Never read the field, ask
// `homeOf`: the marker may be gone, and a later structure may have the same id.

import { baseAt } from '../shared/bases.js';
import { dist2 } from './combat.js';

// The marker of the base somebody belongs to, or null.
export function homeOf(world, h) {
  if (!h.homeBase) return null;
  const s = world.structures.get(h.homeBase);
  if (s?.type === 'base') return s;
  h.homeBase = null;
  return null;
}

// The same, but only while nothing calls them elsewhere: no order, no post.
export const atHome = (world, h) => (h.order || h.stationedStructure || h.stationedBuilding ? null : homeOf(world, h));

// Which one is meant by "Work at the base": the one both stand in, else their own, else the nearest.
export function chooseBase(world, player, h) {
  const here = baseAt(world.structures.values(), h.x, h.z);
  if (here && here === baseAt(world.structures.values(), player.x, player.z)) return here;
  const own = homeOf(world, h);
  if (own) return own;
  let best = null, bd = Infinity;
  for (const s of world.structures.values()) {
    const d = s.type === 'base' ? dist2(h.x, h.z, s.x, s.z) : Infinity;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// Crew without a base, whose body a player may have.
export function freeCrew(world) {
  for (const h of world.humans.values()) if (h.faction && !h.controller && !h.dead && !homeOf(world, h)) return h;
  return null;
}
