// Deterministic terrain heightfield. Both server (entity Y, building base) and
// client (terrain mesh, camera) call terrainHeight() so they always agree.

import { TERRAIN } from './constants.js';

// Hash a 2D integer lattice point + seed to a pseudo-random value in [0,1).
function hash2(ix, iz, seed) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t); // smoothstep
}

// Value noise: bilinear-interpolated lattice with smoothstep, in [0,1].
function valueNoise(x, z, seed) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smooth(x - x0);
  const fz = smooth(z - z0);
  const v00 = hash2(x0, z0, seed);
  const v10 = hash2(x0 + 1, z0, seed);
  const v01 = hash2(x0, z0 + 1, seed);
  const v11 = hash2(x0 + 1, z0 + 1, seed);
  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fz;
}

// A guaranteed sea basin just west of the spawn city (city0 sits at the origin
// with buildings on a ±39 m grid — the basin stays clear of every footprint).
// Blended with min(): the rim rises above any possible noise value, so the bowl
// merges into the hills without a seam, and its floor sits well below the water
// table (WATER.LEVEL) so it always fills at world init.
const SEA = { x: -75, z: -39, r: 16, floor: -4.5, rim: 7.5 };

// Undisturbed ground height at world (x,z). Two octaves of value noise →
// rolling hills. The voxel layer quantizes this to cells (surfaceVyTerrain);
// destruction lives in the global destroyed-voxel set, not here.
// `mod` (optional, from a layout's `terrain` field) adjusts the field per map:
//   { hill: {x,z,r,h,flat?} } raises a smoothstep dome (arena center hill);
//     `flat` keeps the top at full height within that radius, so a building
//     footprint on the summit sits level with the ground at its walls,
//   { sea: false }      removes the sea basin. Omitted mod = base terrain.
export function terrainHeight(x, z, seed = 1337, mod) {
  const s = TERRAIN.SCALE;
  const n =
    0.65 * valueNoise(x / s, z / s, seed) +
    0.35 * valueNoise(x / (s * 0.45) + 11.7, z / (s * 0.45) - 4.3, seed ^ 0x5bd1e995);
  let h = (n - 0.5) * TERRAIN.AMP;
  if (mod?.sea !== false) {
    const dx = x - SEA.x, dz = z - SEA.z;
    const d2 = dx * dx + dz * dz;
    const r2 = SEA.r * SEA.r;
    if (d2 < r2) h = Math.min(h, SEA.floor + SEA.rim * (d2 / r2));
  }
  if (mod?.hill) {
    const hill = mod.hill;
    const d = Math.hypot(x - hill.x, z - hill.z);
    const flat = hill.flat || 0;
    const t = Math.max(0, Math.min(1, 1 - (d - flat) / (hill.r - flat)));
    h = Math.max(h, hill.h * smooth(t));
  }
  return h;
}
