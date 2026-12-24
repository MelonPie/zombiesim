// Small helpers shared by the long time simulation tests.
import { squarePlan } from '../server/longsim/defence.js';
import { POLITICS } from '../server/longsim/politics.js';
import { PEOPLE, SIM } from '../shared/longsimDefs.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { DEFAULT_YARD } from '../shared/gardens.js';
import { LongSim } from '../server/longsim/Sim.js';

// the home alone on open ground, streets as a square at 31 m with four arms: for tests of walls,
// gates and posts, which need no village
export function bareLayout(seed = 7, yard = DEFAULT_YARD) {
  const L = generateVillageWorld(seed), home = L.buildings['ls-home'], R = 31, E = 92;
  const streets = [[-R, -R, 0, -R], [0, -R, R, -R], [R, -R, R, 0], [R, 0, R, R], [R, R, 0, R], [0, R, -R, R], [-R, R, -R, 0], [-R, 0, -R, -R], [R, 0, E, 0], [-R, 0, -E, 0], [0, R, 0, E], [0, -R, 0, -E]];
  return { seed: L.seed, mode: L.mode, terrain: { ...L.terrain, basins: undefined }, trees: [], paint: [], lamps: [], props: [], lanes: [], waters: [], fixtures: [], areas: [], yard, streets, cities: [{ ...L.cities[0], buildings: [home] }], buildings: { 'ls-home': home } };
}
export const bareSim = (seed = 7, more = {}) => new LongSim({ seed, layout: bareLayout(seed), ...more });

// the raw plan squarePlan checks, to add to
export const squareRaw = (r = 15, gates = [[0, -r], [0, r]]) => ({ wall: { corners: [[-r, -r], [r, -r], [r, r], [-r, r]], gates, loopholes: 3 }, traps: { sides: ['all'], rows: 2 }, outer: { distance: 4, sides: ['all'] }, order: ['wall', 'gates', 'traps', 'outer'] });
// none of the dead of the town, no attack coming
export function clearTown(sim) { sim.world.zombies.clear(); sim.next.t = Infinity; }
// every planned piece of wall built
export function closeRing(sim) { for (const s of sim.plans.slots) { for (const b of sim.plans.blockersOf(s)) if (b.scale) sim.world.destroyedTrees.add(b.id); else sim.remove(b.id); sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot, ...(s.corner ? { corner: true } : {}), ...(s.kind === 'gate' ? { slim: true } : {}) }); } }
// the old square, as a test that needs it sets it
export function square(sim, r = 15, gates) { sim.setPlan(squarePlan(r, gates), 'test', 'voted'); }
// a camp of `people` with crew()[0] as leader, the first half day of leading over
export function leaderCamp(sim, people = 4) {
  clearTown(sim);
  for (let i = sim.crew().length; i < people; i++) { const [name, role, trait] = PEOPLE[i]; sim.newPerson({ name, role, trait, x: (i % 3) - 1, z: -2 + i * 0.6 }); }
  sim.politics.crown(sim.crew()[0], new Map([[sim.crew()[0], sim.crew().map((h) => ({ voter: h.name, vote: sim.crew()[0].name, why: 'test' }))]]));
  sim.politics.leaderSince = sim.t - (POLITICS.HONEYMOON || 0) - 1;
  sim.politics.wantPlan = false;
  return sim;
}
// the food in the stores is enough for `days`
export function stockFood(sim, days) {
  for (const c of sim.stock.chests()) { delete c.items.food; delete c.items.strawberry; }
  sim.stock.put(sim.stock.chests()[0], 'food', Math.ceil((days * sim.crew().length * 67) / 35));
}
export const run = (sim, days, each = null) => { const end = sim.t + days * SIM.DAY; while (!sim.over && sim.t < end) { sim.step(1 / 15); each?.(); sim.world.events.length = 0; } };
// a manager as the page talks to, with a store in memory and a fresh run started
export async function pageManager(cfg = { enabled: false }) {
  const { SimManager } = await import('../server/longsim/manager.js');
  const m = new SimManager({ readCfg: async () => cfg, store: { readRun: async () => null, writeRun: async () => {}, readIdeas: async () => [], writeIdeas: async () => {}, readPast: async () => [], writePast: async () => {}, appendLog: async () => {} } });
  await m.boot(); m.start(7);
  return m;
}
