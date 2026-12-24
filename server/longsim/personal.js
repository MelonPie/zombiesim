// What they do that is not work: a grave for whoever died, and the things somebody does for
// themselves or for another. Made and carried out like the jobs in jobs.js, which reads PERSONAL and
// PERSONAL_DO inside its functions only (the two files know each other). No leader can order any of
// it: the parser goes by the kinds of jobs.js.

import { topMaterialAt } from '../../shared/voxel.js';
import { SIM } from '../../shared/longsimDefs.js';
import { HOME } from '../../shared/homeplan.js';
import { dist } from '../combat.js';
import { standBy, cellFor } from './jobs.js';

const no = (why) => ({ no: why });
const HALF = 0.3, APART = 1.6; // m: half a cross, between two graves

// ---- graves ----

// Where the next grave goes: on their own ground behind the house, in earth, where nothing is
// planned and nothing is shut off, beside the ones that are there. { x, z, rot, wall }: `wall`
// for a cross at the wall of the house, when the gardens have no room.
export function graveSpot(sim) {
  const P = sim.plans, w = sim.world, g = P.yard.garden === 'north' ? -1 : 1, rot = g > 0 ? Math.PI : 0; // the mound lies on the side of the house
  const planned = [...P.slots, ...P.front, ...P.outer, ...P.Y.tower, ...P.Y.barrels], rooms = Object.values(P.annexes).map((a) => a.room), gates = P.openGates();
  const light = (x, z) => {
    if (!P.onPlot(x, z) || z * g < HOME.d / 2 + 4) return false;
    for (const d of [0, 1, 2]) { const gz = z - g * d * 0.8; if (!P.free(x, gz, HALF) || topMaterialAt(w.vctx, x, gz) !== 'earth' || w.waterAt(x, gz, 0.5) || w.treeAt(x, gz, 0.4)) return false; }
    if (P.blockersOf({ x, z }, HALF + 0.2).length || sim.bodyAt(x, z, 0.8)) return false;
    return !planned.some((s) => Math.abs(s.x - x) < 1.6 && Math.abs(s.z - z) < 1.6) && !P.Y.garden.some((s) => Math.abs(s.x - x) < 2.6 && Math.abs(s.z - z) < 2.6)
      && !rooms.some((r) => x > r.x0 - 1.2 && x < r.x1 + 1.2 && z > r.z0 - 1.2 && z < r.z1 + 1.2) && !gates.some((q) => Math.hypot(q.x - x, q.z - z) < 4)
      && !sim.graves.some((q) => q.x !== null && Math.hypot(q.x - x, q.z - z) < APART - 0.01);
  };
  const ok = (x, z) => light(x, z) && !P.cutsOff({ x, z }, HALF);
  for (const q of sim.graves) if (q.x !== null && !q.wall) for (const s of [1, -1]) if (ok(q.x + s * APART, q.z)) return { x: +(q.x + s * APART).toFixed(2), z: q.z, rot, wall: false };
  // the first one, or a new row: inside the wall if there is room, away from the doors, with room for more beside it
  const b = P.box, spots = [];
  for (let x = Math.ceil(b.x0) - 6; x <= b.x1 + 6; x++) for (let z = Math.ceil(b.z0) - 8; z <= b.z1 + 8; z++) if (light(x, z)) spots.push([x, z, (P.inside(x, z) ? 20 : 0) + 5 * [1, 2, 3].filter((k) => light(x + k * APART, z)).length + Math.min(Math.abs(x), 8) + Math.min(z * g, 16) * 0.5]);
  for (const [x, z] of spots.sort((p, q) => q[2] - p[2])) if (ok(x, z)) return { x, z, rot, wall: false };
  for (const side of [g, -g]) for (let x = -HOME.w / 2 + 0.6; x <= HOME.w / 2 - 0.6; x += 0.5) {
    const z = side * (HOME.d / 2 + 0.45);
    if (Math.abs(x) > 1.8 && P.free(x, z, HALF) && !P.cutsOff({ x, z }, HALF) && !sim.graves.some((q) => q.x !== null && Math.hypot(q.x - x, q.z - z) < 0.9)) return { x: +x.toFixed(2), z: +z.toFixed(2), rot: side > 0 ? 0 : Math.PI, wall: true };
  }
  return null;
}
// Whose it is to dig: the one who liked them most, of equals whoever has been here longest. After a day anybody's.
export function digger(sim, g) {
  if (sim.t - g.t > SIM.DAY) return null;
  return sim.crew().sort((a, b) => sim.politics.likes(b, g) - sim.politics.likes(a, g) || a.came - b.came)[0] || null;
}
export const openGrave = (sim, h) => sim.graves.find((g) => !g.id && (!digger(sim, g) || digger(sim, g) === h) && !(sim.avoid.get(`dig:${g.name}`) > sim.t)) || null;

// A place among the others, round the campfire or in the living room, and what they look at.
function circle(sim, h) {
  const fire = [...sim.world.structures.values()].filter((s) => s.type === 'campfire' && sim.plans.inside(s.x, s.z)).sort((a, b) => dist(a.x, a.z, 0, 0) - dist(b.x, b.z, 0, 0))[0], i = Math.max(0, sim.crew().indexOf(h));
  if (fire) {
    const a = i * 2.4, r = 1.6 + Math.floor(i / 6) * 0.9, at = cellFor(sim.world, fire.x + Math.sin(a) * r, fire.z + Math.cos(a) * r);
    return { at, face: [fire.x, fire.z] };
  }
  const R = HOME.rooms.living, cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2, a = i * 2.4, r = 0.7 + (i % 3) * 0.5;
  return { at: cellFor(sim.world, cx + Math.sin(a) * r, cz + Math.cos(a) * r), face: [cx, cz] };
}

export const PERSONAL = {
  dig(sim, h) {
    const g = openGrave(sim, h);
    if (!g) return no('nobody has to be buried');
    if (sim.crew().some((o) => o !== h && o.job?.claims?.includes(`grave:${g.name}`))) return no('somebody is digging it already');
    if (!sim.safeOut()) return no('not now, they may come');
    const p = graveSpot(sim), at = p && standBy(sim, p, h, [0.95, 1.2, 1.5]);
    if (!at) { sim.avoid.set(`dig:${g.name}`, sim.t + 300); return no('there is no place for a grave'); }
    return { claims: [`grave:${g.name}`], label: `digging a grave for ${g.name}`, steps: [{ go: at, stop: 0.5 }, { work: 20, face: [p.x, p.z] }, { do: 'grave', name: g.name, spot: p }] };
  },
  // The evening after a death (talks.js _vigil hands it out): round the fire, or in the living room.
  vigil(sim, h) {
    if (!sim.vigil) return no('there is nobody to sit together for');
    const p = circle(sim, h);
    return { label: `sitting together for ${sim.vigil.names.join(' and ')}`, steps: [{ go: p.at, stop: 0.7, soft: 'vigil' }, { work: 25, face: p.face, still: true }] };
  },
};

export const PERSONAL_DO = {
  grave(sim, h, { name, spot }) {
    const g = sim.graves.find((q) => q.name === name && !q.id);
    if (!g) return true;
    if (!sim.plans.free(spot.x, spot.z, HALF) || sim.bodyAt(spot.x, spot.z, 0.7, h)) return 'something is in the way';
    const s = sim.add('grave', spot.x, spot.z, { id: `grave:${sim.ids++}`, rot: spot.rot, name, look: spot.wall ? 'wall' : 'mound' });
    sim.standing.delete(s.id); // nothing of the defences: its loss is no damage
    sim.plans.forget();
    Object.assign(g, { x: spot.x, z: spot.z, wall: spot.wall, id: s.id, by: h.name });
    sim.tally('graves');
    sim.log('life', spot.wall ? `${h.name} put up a cross for ${name} at the wall of the house.` : `${h.name} dug a grave for ${name} behind the house.`, h);
    return true;
  },
};
