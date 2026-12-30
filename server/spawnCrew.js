// A survivor out of nothing, for trying things out (Romero menu, #88): crew of whoever asked, at their side.

import { PLAYER } from '../shared/constants.js';
import { intactOn } from '../shared/glass.js';
import { makeHuman } from './Survivor.js';
import { identity } from './survivorAI.js';
import { roomAt } from './fly.js';
import { depthAt } from './swim.js';

const FAR = [1.5, 2, 2.5, 3, 3.5]; // m
const TURN = [0, 20, -20, 40, -40, 60, -60, 80, -80].map((d) => (d * Math.PI) / 180);
const APART = 0.7; // m to anybody else
const LINES = [0.6, 1.2]; // m over the feet: the lower one is for windows, which stand open or empty over their sill

const taken = (world, x, y, z) => [world.humans, world.zombies, world.animals].some((all) => [...all.values()].some((e) =>
  !e.dead && e.hp > 0 && !e.spectator && Math.hypot(e.x - x, e.z - z) < APART && Math.abs((e.y ?? y) - y) < PLAYER.HEIGHT));

const between = (world, h, x, y, z) => LINES.some((up) => world.losBlocked(h.x, h.y + up, h.z, x, y + up, z) || intactOn(world.vctx, h.x, h.y + up, h.z, x, y + up, z).length);

// The nearest free floor in front of the player, on their side of every wall, or null.
export function placeAhead(world, h) {
  for (const far of FAR) for (const turn of TURN) {
    const x = h.x + Math.sin(h.yaw + turn) * far, z = h.z + Math.cos(h.yaw + turn) * far, y = world.supportHeight(x, z, h.y + PLAYER.STEP);
    if (Math.abs(y - h.y) > 1 || world.waterAt(x, z) || depthAt(world, x, y, z) > 0) continue;
    if (roomAt(world, x, y, z) && !taken(world, x, y, z) && !between(world, h, x, y, z)) return { x, y, z };
  }
  return null;
}

export function spawnCrew(world, h) {
  const at = placeAhead(world, h);
  if (!at) return null;
  const s = makeHuman(world, { ...at, faction: true, order: { type: 'follow', ...at, leader: identity(h) } });
  s.y = at.y;
  if (h.username) s.by = h.username; // as if they had recruited them (#76)
  world.dirty = true;
  return s;
}
