// What stands in the streets and houses of a layout when its world is made: lamps, benches, furniture
// (layout.lamps, layout.props). They become structures marked `town`: nobody takes them down for
// their material, and they are saved with the world, so what is broken stays broken.

import { STRUCTURES } from '../shared/constants.js';

export function fixture(world, type, x, z, more) {
  const hp = STRUCTURES[type]?.health || 100;
  world.structures.set(more.id, { type, x, z, rot: 0, hp, maxHp: hp, buildingId: null, town: true, ...more });
}

export function furnishTown(world, layout) {
  (layout.lamps || []).forEach((l, i) => fixture(world, 'streetlamp', l.x, l.z, { id: `town:lamp:${i}`, rot: l.rot, on: l.on }));
  if (layout.mode === 'horde') for (const f of layout.fixtures || []) fixture(world, f.type, f.x, f.z, { id: f.id, rot: f.rot }); // hedges (those of /longsim are Sim.js's: they may be cleared)
  (layout.props || []).forEach((q, i) => fixture(world, 'prop', q.x, q.z, { id: `town:prop:${i}`, look: q.look, rot: q.rot }));
}
