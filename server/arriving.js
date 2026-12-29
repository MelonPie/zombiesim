// Arriving (#79): the page is connected and its player's body stands in the world, but they still look at the
// loading screen (client/ui/loading.js) and have not clicked to enter. The dead do not know of such a body,
// nothing hurts, pushes or moves it, hunger and air stand still, and nobody waits for it: not the night, not a wave.
//
// `c.arriving` is on the connection and `h.arriving` a copy of it on the body. Whoever adds something that finds,
// hurts or counts players has to ask it, beside `h.spectator` and `h.fly`. There is no limit to it.

import { groundSupportY } from '../shared/voxel.js';

export const ARRIVING_MODES = new Set(['survival', 'horde', 'story']); // the pages with the screen

// A new body for that connection. It gets its height here: a room that stands still runs no tick to set it.
export function arrive(world, c, body) {
  body.arriving = !!c.arriving;
  if (!body.arriving) return;
  body.input = { x: 0, z: 0 };
  if (body.y === undefined) body.y = groundSupportY(world.vctx, body.x, body.z);
}

// The click.
export function enter(room, c, body) {
  c.arriving = false;
  if (body) body.arriving = false;
  room.waves?.onJoin();
}

// Waves and Story stand still while everybody in them is arriving, Survival never does.
export function waits(room) {
  return !!(room.waves || room.story) && room.clients.size > 0 && [...room.clients.values()].every((c) => c.arriving);
}
