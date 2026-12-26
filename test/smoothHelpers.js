// Worlds for the tests of the smooth ground (#49), each made once per file.
import * as G from '../shared/worldgen.js';
import { makeVoxContext } from '../shared/voxel.js';
import { World } from '../server/World.js';

export const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };
const MAKE = {
  'survival 31802': () => G.generateWorld(31802), 'survival 7': () => G.generateWorld(7), 'village 5': () => G.generateVillageWorld(5), 'battle 1': () => G.generateBattleWorld(1),
  story: () => G.generateStoryWorld(), 'horde 7331': () => G.generateHordeWorld(7331), 'horde 1': () => G.generateHordeWorld(1), 'horde 4': () => G.generateHordeWorld(4),
};
export const WORLDS = Object.keys(MAKE);
const layouts = new Map();
export const layoutOf = (name) => { if (!layouts.has(name)) layouts.set(name, MAKE[name]()); return layouts.get(name); };
export const ctxOf = (L, o = {}) => makeVoxContext({ buildings: L.buildings, seed: L.seed, destroyed: new Set(), terrain: L.terrain, paint: L.paint, lanes: L.lanes, ...o });
export const flatCtx = (o = {}) => makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain: FLAT, ...o });
// a slope of `rise` metres per metre along x, over many metres around the origin
export const slopeCtx = (rise, o = {}) => flatCtx({ terrain: slope(rise), ...o });
export const slope = (rise) => ({ sea: false, land: { base: 0, amp: 0, bounds: { x0: -40, z0: -40, x1: 40, z1: 40 }, ridge: null, hills: [], pads: [], lakes: [], roads: [{ p: [[-200, 0], [200, 0]], w: 200, y: [20 - 200 * rise, 20 + 200 * rise] }] } });
export const bareWorld = (terrain = FLAT, o = {}) => new World(1, { layout: { seed: 1, mode: 'battle', terrain, trees: false, cities: [], buildings: {}, ...o }, wanderers: false, migration: false, water: false, populate: false });
export const worldOf = (name, o = {}) => new World(layoutOf(name).seed, { layout: structuredClone(layoutOf(name)), wanderers: false, migration: false, populate: false, ...o });

export const rng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// Random places round the buildings of a layout, `out` metres beyond them.
export function places(L, n, seed = 1, out = 15) {
  const r = rng(seed), bs = Object.values(L.buildings);
  const x0 = Math.min(...bs.map((b) => b.pos.x)) - out, x1 = Math.max(...bs.map((b) => b.pos.x)) + out, z0 = Math.min(...bs.map((b) => b.pos.z)) - out, z1 = Math.max(...bs.map((b) => b.pos.z)) + out;
  return Array.from({ length: n }, () => [x0 + r() * (x1 - x0), z0 + r() * (z1 - z0)]);
}
