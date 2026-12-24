// What stands in the streets and houses of a layout when its world is made: lamps, benches, furniture
// (layout.lamps, layout.props). They become structures marked `town`: nobody takes them down for
// their material, and they are saved with the world, so what is broken stays broken.

import { STRUCTURES, structHalf } from '../shared/constants.js';
import { bedFits, bedHalves } from '../shared/solids.js';
import { columnBlocked, supportY } from '../shared/voxel.js';

export function fixture(world, type, x, z, more) {
  const hp = STRUCTURES[type]?.health || 100;
  world.structures.set(more.id, { type, x, z, rot: 0, hp, maxHp: hp, buildingId: null, town: true, ...more });
}

export function furnishTown(world, layout) {
  (layout.lamps || []).forEach((l, i) => fixture(world, 'streetlamp', l.x, l.z, { id: `town:lamp:${i}`, rot: l.rot, on: l.on }));
  if (layout.mode === 'horde') for (const f of layout.fixtures || []) fixture(world, f.type, f.x, f.z, { id: f.id, rot: f.rot }); // hedges (those of /longsim are Sim.js's: they may be cleared)
  (layout.props || []).forEach((q, i) => fixture(world, 'prop', q.x, q.z, { id: `town:prop:${i}`, look: q.look, rot: q.rot }));
  addBeds(world, layout);
}

// The beds of the bedrooms (layout.beds). `careful`: into a world that was saved before there were any. There a
// bed is left out where somebody built, dug or tore down the wall behind its head.
export function addBeds(world, layout, { careful = false } = {}) {
  (layout.beds || []).forEach((q, i) => { if (!careful || untouched(world, q)) fixture(world, 'bed', q.x, q.z, { id: `town:bed:${i}`, rot: q.rot, ...(q.y !== undefined ? { y: q.y } : {}) }); });
}
function untouched(world, q) {
  const { hx, hz } = bedHalves(q.rot), y = world.baseOf(q), back = (e) => [q.x - Math.sin(q.rot) * 1.2 + Math.cos(q.rot) * e, q.z - Math.cos(q.rot) * 1.2 - Math.sin(q.rot) * e];
  if (![-0.4, 0, 0.4].every((e) => columnBlocked(world.vctx, ...back(e), y + 0.1, y + 0.9))) return false;
  // whatever stands there, a torch or a trap as well
  for (const s of world.structures.values()) { const half = structHalf(s.type); if (Math.abs(s.x - q.x) < hx + half && Math.abs(s.z - q.z) < hz + half && Math.abs(world.baseOf(s) - y) < 2.5 && !(s.town && s.type === 'prop')) return false; }
  return bedFits(q.x, q.z, q.rot, (x, z) => world.isSolid(x, z, false, false, y) || Math.abs(supportY(world.vctx, x, z, y + 0.6) - y) > 0.3, (x, z, a, b) => !!world.solids.meeting(x, z, a - 0.01, b - 0.01, y));
}
