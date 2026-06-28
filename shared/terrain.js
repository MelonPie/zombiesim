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

// Ground height at world (x,z). Two octaves of value noise → smooth rolling hills,
// minus any RPG craters (smooth bowls) so server collision + client mesh agree.
export function terrainHeight(x, z, seed = 1337, craters = null) {
  const s = TERRAIN.SCALE;
  const n =
    0.65 * valueNoise(x / s, z / s, seed) +
    0.35 * valueNoise(x / (s * 0.45) + 11.7, z / (s * 0.45) - 4.3, seed ^ 0x5bd1e995);
  let h = (n - 0.5) * TERRAIN.AMP;
  if (craters) {
    for (const c of craters) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.r) { const f = 1 - d / c.r; h -= c.depth * f * f; } // smooth bowl
    }
  }
  return h;
}
