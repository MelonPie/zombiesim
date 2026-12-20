// Generator power for placed lights. Pure geometry, shared by client and server.
//
// A lamp/floodlight is lit when ANY generator stands within POWER.RADIUS of it
// (2D distance — the grid is a cable someone ran, not a line of sight). Nothing
// about that is stored or networked: both sides already know where every
// structure is, so each works the answer out from the same list and they cannot
// disagree.

import { POWER } from './constants.js';

// Structure types that need power to shine.
export const LIGHT_STRUCTURES = new Set(['lamp', 'floodlight']);

// Is (x,z) inside the reach of a live generator? `structures` is any iterable of
// records with { type, x, z } — the server's Map values or the client's mirror.
export function isPowered(structures, x, z) {
  const r2 = POWER.RADIUS * POWER.RADIUS;
  for (const s of structures) {
    if (s.type !== 'generator') continue;
    const dx = x - s.x, dz = z - s.z;
    if (dx * dx + dz * dz <= r2) return true;
  }
  return false;
}
