// Worlds for the tests of glass: one house 10 x 8 m with windows on open, level ground, every pane whole.
import { World } from '../server/World.js';
import { computeBuildingVox, buildingAtCell, V } from '../shared/voxel.js';
import { setSlot, slotsIn, INTACT, CLEARED } from '../shared/glass.js';

const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };

export function houseLayout({ glass = true, w = 10, d = 8, doors = [{ axis: 'z', side: 1 }] } = {}) {
  const b = { id: 'g-b0', cityId: 'g', name: 'House', street: '', pos: { x: 0, z: 0 }, size: { w, d }, floors: 1, height: 3.5, rot: 0,
    doors, door: { lx: 0, lz: d / 2 }, windows: true, safety: 'safe', containers: [], ...(glass ? { glass: true } : {}) };
  b.vox = computeBuildingVox(b, 7, FLAT);
  b.baseY = b.vox.baseVy * V;
  return { seed: 7, mode: 'test', terrain: FLAT, trees: false, cities: [{ id: 'g', name: 'g', center: { x: 0, z: 0 }, buildings: [b] }], buildings: { [b.id]: b } };
}
export const houseWorld = (o = {}) => {
  const w = new World(7, { layout: houseLayout(o), wanderers: false, migration: false, water: false, populate: false });
  whole(w.vctx);
  return w;
};
export const allSlots = (vctx) => slotsIn(vctx, -200, -200, 400);
// every pane that came with the houses whole again
export function whole(vctx) { for (const s of allSlots(vctx)) if (s.state !== INTACT) setSlot(vctx, s.gx, s.gy, s.gz, s.axis, INTACT); }
export const clearAll = (vctx) => { for (const s of allSlots(vctx)) setSlot(vctx, s.gx, s.gy, s.gz, s.axis, CLEARED); };
export const stateOf = (w, s) => allSlots(w.vctx).find((t) => t.gx === s.gx && t.gy === s.gy && t.gz === s.gz)?.state ?? CLEARED;
export const buildingOf = (w, s) => buildingAtCell(w.vctx, s.gx, s.gz);
// a front of free-standing panes along x (or z), n cells long and `rows` high, from the ground up
export function front(w, gx, gz, n, rows, axis = 'x') {
  const gy = Math.round(w.surfaceY(gx * V + 0.25, gz * V + 0.25) / V), out = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < rows; k++) { const s = { gx: gx + (axis === 'x' ? i : 0), gy: gy + k, gz: gz + (axis === 'x' ? 0 : i), axis }; setSlot(w.vctx, s.gx, s.gy, s.gz, axis, INTACT); out.push(s); }
  return out;
}
