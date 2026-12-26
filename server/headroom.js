// Room for the head of a player (#46): who may stand up, and where a jump ends. Earth counts here. It does not
// in World.solidSpan and columnBlocked, on purpose: walking against a step of earth has to lift the body.

import { PLAYER } from '../shared/constants.js';
import { V, solidVoxel, rowsY } from '../shared/voxel.js';

const EDGE = 0.3; // m from the middle of the body to its edge, as in World._moveHoriz
const ROUND = Array.from({ length: 8 }, (_, i) => [Math.sin((i * Math.PI) / 4) * EDGE, Math.cos((i * Math.PI) / 4) * EDGE]);

// Is there anything solid at (x, z) between those heights?
export function shut(world, x, z, from, to) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  for (let gy = Math.floor(from / V); gy * V < to - 1e-3; gy++) if (solidVoxel(world.vctx, gx, gy, gz)) return true;
  return world.solidSpan(x, z, from, to);
}

// Room to stand up, above the middle of the body and above its edge. A full wall at one's side is no lintel:
// a side only counts where somebody crouching would fit.
export function canStand(world, h) {
  const y = rowsY(world.vctx, h.x, h.y, h.z), low = y + PLAYER.CROUCH_HEIGHT, high = y + PLAYER.HEIGHT;
  if (shut(world, h.x, h.z, low, high)) return false;
  return !ROUND.some(([dx, dz]) => shut(world, h.x + dx, h.z + dz, low, high) && !shut(world, h.x + dx, h.z + dz, y + PLAYER.STEP, low));
}

// How high the feet get on the way up from `from` to `to`: the head stops below what is above it. Whoever is
// inside something already is not held.
export function riseTo(world, h, from, to) {
  const head = h.crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT, free = (y) => !shut(world, h.x, h.z, from + head, y + head);
  if (free(to)) return to;
  if (shut(world, h.x, h.z, from + PLAYER.STEP, from + head)) { // by the rows it may still fit: a low tunnel with a round bottom
    const rows = rowsY(world.vctx, h.x, from, h.z);
    return shut(world, h.x, h.z, rows + PLAYER.STEP, rows + head) ? to : from;
  }
  let lo = from, hi = to;
  for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (free(mid)) lo = mid; else hi = mid; }
  return lo;
}

// Does the head go into something at that height, where somebody crouching fits? The sill of a window, for one.
export const mustDuck = (world, h, y) => shut(world, h.x, h.z, y + PLAYER.CROUCH_HEIGHT, y + PLAYER.HEIGHT) && !shut(world, h.x, h.z, y + PLAYER.STEP, y + PLAYER.CROUCH_HEIGHT);
