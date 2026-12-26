// Holding E at a carcass, a campfire or a workbench: cutting up, cooking, working. Like searching (search.js) the
// server times it, and nothing changes hands before it is done, so whoever is first gets it all.
//
// At a bench the time counts on the bench instead (bench.js), and it goes on until the job is done.
//
//   world.holds   humanId -> { what: 'cut'|'cook'|'bench', id, t }   what somebody is at, and for how long

import { ANIMAL, COOK, PLAYER, STRUCTURES } from '../shared/constants.js';
import { getItem } from '../shared/items.js';
import { dist2 } from './combat.js';
import { addToBelt, ammoCount, consumeAmmo } from './Survivor.js';
import { removeAnimal } from './animals.js';
import { isBench } from '../shared/bench.js';
import { work, letGo, swing } from './bench.js';

// What is held on to, or null once it is out of reach or gone.
function thing(world, what, id) {
  if (what === 'cut' && world.story) return null; // no use for meat and hide in there (#64)
  if (what === 'cut') { const a = world.animals.get(id); return a?.dead ? { x: a.x, y: a.y, z: a.z, a, time: ANIMAL[a.type].cut } : null; }
  if (what === 'cook') { const s = world.structures.get(id); return s?.type === 'campfire' ? { x: s.x, y: world.baseOf(s), z: s.z, time: COOK.TIME } : null; }
  if (what === 'bench') { const s = world.structures.get(id); return isBench(s) && s.work?.jobs.length ? { x: s.x, y: world.baseOf(s), z: s.z, s, reach: STRUCTURES.bench.craftRange } : null; }
  return null;
}
const near = (world, h, o) => dist2(h.x, h.z, o.x, o.z) <= (o.reach ?? PLAYER.INTERACT_RANGE * 1.2) ** 2 && world.atHand(h, o.y);
const tell = (world, h, kind, more = {}) => world.events.push({ kind, target: h.id, ...more });
const WOOD = { wood: COOK.WOOD };

// Raw meat they have with them, and wood from their own things or the stash.
function lacks(world, h) {
  if (ammoCount(h, 'rawmeat') < 1) return 'noMeat';
  return world.canAffordCombined(h, WOOD) ? null : 'noWood';
}

export function startHold(world, h, msg) {
  if (h.dead || h.hp <= 0) return;
  const o = thing(world, msg.what, msg.id);
  if (!o || !near(world, h, o)) { if (msg.what === 'bench') tell(world, h, 'holdEnd'); return; }
  const no = msg.what === 'cook' && lacks(world, h);
  if (no) { tell(world, h, no); return; }
  world.searches.delete(h.id);
  world.holds.set(h.id, { what: msg.what, id: msg.id, t: 0 });
}
export function stopHold(world, h) { world.holds.delete(h.id); letGo(world, h); }

export function tickHolds(world, dt) {
  for (const [id, hold] of world.holds) {
    const h = world.humans.get(id), o = h && !h.dead && h.hp > 0 ? thing(world, hold.what, hold.id) : null;
    if (!o || !near(world, h, o) || (o.s && h.downUntil > world.time)) { world.holds.delete(id); if (h) letGo(world, h); if (h) tell(world, h, 'holdEnd'); continue; }
    if (o.s) { if (work(world, o.s, h, dt) === 'work') swing(world, o.s, h); continue; } // two others at it: they wait for a place
    if ((hold.t += dt) < o.time) continue;
    world.holds.delete(id);
    if (hold.what === 'cut') cutUp(world, h, o.a); else cook(world, h);
  }
}

function hand(world, h, id, n) {
  const left = addToBelt(h, id, n, getItem(id));
  if (left > 0) world.addPlayerMaterial(h, id, left);
  world.pushBeltUpdate(h);
}
function cutUp(world, h, a) {
  const got = Object.entries(ANIMAL[a.type].gives);
  removeAnimal(world, a.id);
  for (const [id, n] of got) hand(world, h, id, n);
  tell(world, h, 'cutUp', { got });
}
function cook(world, h) {
  const no = lacks(world, h); // somebody else may have taken the last wood meanwhile
  if (no) { tell(world, h, no); return; }
  const n = Math.min(COOK.PIECES, ammoCount(h, 'rawmeat'));
  world.payCostCombined(h, WOOD);
  consumeAmmo(h, 'rawmeat', n);
  hand(world, h, 'meat', n);
  tell(world, h, 'cooked', { n });
}
