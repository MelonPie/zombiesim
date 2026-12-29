// Survivors who belong to a base (#69). `h.homeBase` is the id of its marker, beside `h.order` and no order itself:
// whoever has a base and nothing else to do is at home, works, sleeps and strolls there. Never read the field, ask
// `homeOf`: the marker may be gone, and a later structure may have the same id.

import { baseAt, inBase, pastEdge, mayStaff } from '../shared/bases.js';
import { dist, dist2 } from './combat.js';
import { makeHuman } from './Survivor.js';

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

// Whoever is this little outside is still there: one stands beside a bench or bed at the very edge, not in it.
const VERGE = 2; // m
export const isThere = (base, h) => pastEdge(base, h.x, h.z) <= VERGE;

// Is the bench or bed `s` for them? With a base all of its area and nothing else, as long as they are there
// themselves; without one what is nearer than `range`.
export function inReach(world, h, s, range) {
  const base = homeOf(world, h);
  return base ? inBase(base, s.x, s.z) && isThere(base, h) : dist(h.x, h.z, s.x, s.z) < range;
}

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

// ---- posts: a tower or a garden, one person each ----

export const ASSIGNABLE = new Set(['tower', 'garden']);

// Who goes to the post `st`: somebody at home in the base it stands in, else somebody without a base, else one of
// that base who follows a player.
export function forPost(world, st) {
  const base = baseAt(world.structures.values(), st.x, st.z);
  let best = null, least = 3;
  for (const h of world.humans.values()) {
    if (!h.faction || h.controller || h.dead || h.stationedStructure) continue;
    const home = homeOf(world, h);
    if (!mayStaff(base, home?.id)) continue;
    const rank = !home ? 1 : h.order ? 2 : 0;
    if (rank < least) { least = rank; best = h; }
  }
  return best;
}

// Whoever mans a post inside a base and belongs to none belongs to that one: on being put there, and when the
// marker is built round them.
export function adopt(world, base) {
  if (!base) return;
  for (const s of world.structures.values()) {
    const h = s.garrison && inBase(base, s.x, s.z) && world.humans.get(s.garrison);
    if (h && !homeOf(world, h)) h.homeBase = base.id;
  }
}

// ---- saves ----

// The survivors of a loaded world. They get new ids, so the posts are joined up again; one whose keeper is not
// found is free, in saves from before `post` as well.
export function restoreSurvivors(world) {
  for (const s of world.structures.values()) if (s.garrison) s.garrison = null;
  for (const s of world._restoreSurvivors || []) {
    const h = makeHuman(world, {
      x: s.x, z: s.z, faction: true, hp: s.hp,
      stationedBuilding: s.stationedBuilding, belt: s.belt, name: s.name,
      inventory: s.inventory, order: s.order, homeBase: s.homeBase,
    });
    h.mags = s.mags || {};
    if (s.by) h.by = s.by;
    const post = world.structures.get(s.post);
    if (!ASSIGNABLE.has(post?.type) || post.garrison) continue;
    post.garrison = h.id;
    h.stationedStructure = post.id;
  }
}
