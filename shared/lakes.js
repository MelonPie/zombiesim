// Where water stands when a world is made: in every basin of the ground below the water table. The same on
// the server (which then lets it flow, server/water.js) and in the browser, so that only what has
// changed since has to be sent and saved: a map with lakes holds a hundred thousand cells of it.

import { WATER } from './constants.js';
import { terrainHeight } from './terrain.js';
import { V, vkey, surfaceVyTerrain, buildingAtCell } from './voxel.js';

export const LEVEL_VY = Math.floor(WATER.LEVEL / V); // highest water cell gy

const AREA = { x0: -250, x1: 470, z0: -250, z1: 536 };

// Deterministically fill every terrain basin below the water table within the
// playable area (terrain noise is infinite — the water table must be bounded).
// Building columns are skipped at init; water may flow in through doors later.
// A coarse pre-pass keeps this fast: the noise is smooth (SCALE 60 m), so an
// 8-cell block can only contain water if its center is within ~1 m of the table.
// `bounds`: the part of the world to fill (layout.bounds), without it that of the old towns.
export function initWater(vctx, seed, bounds = AREA) {
  const water = new Map(), { terrain } = vctx;
  const { x0, x1, z0, z1 } = bounds;
  const BLOCK = 8; // cells per coarse block (4 m)
  const margin = terrain?.land ? 3 : 1; // max height change across half a block + safety (m): the shore of a drawn lake is steep
  for (let bx = Math.floor(x0 / V / BLOCK); bx * BLOCK * V < x1; bx++) {
    for (let bz = Math.floor(z0 / V / BLOCK); bz * BLOCK * V < z1; bz++) {
      const cx = (bx * BLOCK + BLOCK / 2) * V;
      const cz = (bz * BLOCK + BLOCK / 2) * V;
      if (terrainHeight(cx, cz, seed, terrain) >= WATER.LEVEL + margin) continue;
      // refine: per-cell fill inside this block
      for (let gx = bx * BLOCK; gx < (bx + 1) * BLOCK; gx++) {
        for (let gz = bz * BLOCK; gz < (bz + 1) * BLOCK; gz++) {
          const tVy = surfaceVyTerrain(gx, gz, seed, terrain);
          if (tVy >= LEVEL_VY) continue;
          if (buildingAtCell(vctx, gx, gz)) continue;
          for (let gy = tVy + 1; gy <= LEVEL_VY; gy++) {
            water.set(vkey(gx, gy, gz), WATER.MAX);
          }
        }
      }
    }
  }
  return water;
}

