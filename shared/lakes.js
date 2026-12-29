// Where water stands when a world is made: in every hollow of the ground below the water table, and in
// the basins of the ponds (terrain.basins), each with a level of its own. The same on
// the server (which then lets it flow, server/water.js) and in the browser, so that only what has
// changed since has to be sent and saved: a map with lakes holds a hundred thousand cells of it.

import { WATER } from './constants.js';
import { terrainHeight } from './terrain.js';
import { V, vkey, surfaceVyTerrain, buildingAtCell } from './voxel.js';

export const LEVEL_VY = Math.floor(WATER.LEVEL / V); // highest water cell gy

// The basins for a layout's `waters`, `depthOf(w)` metres deep, with a `bank` a flat bed instead of a bowl
// (basinHeight in terrain.js). The ground there has to be level, and `terrain` must not have its basins yet.
export const basinsOf = (waters, depthOf, seed, terrain, bank) => waters.map((w) => ({ x: w.x, z: w.z, rx: w.rx, rz: w.rz, top: surfaceVyTerrain(Math.floor(w.x / V), Math.floor(w.z / V), seed, terrain), depth: depthOf(w), ...(bank ? { bank } : {}) }));

// Height of the surface over (x, y, z), or null where that is not in water. Asks the cells themselves, so
// it is right for a pit that filled up and a lake that ran out. `water` as in World and WorldView.
export function waterTop(water, x, y, z) {
  if (!water.size) return null;
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  let gy = Math.floor(y / V), fill = water.get(vkey(gx, gy, gz));
  if (!fill) return null;
  for (let up; (up = water.get(vkey(gx, gy + 1, gz))); gy++) fill = up;
  const top = (gy + fill / WATER.MAX) * V;
  return top > y ? top : null;
}

const AREA = { x0: -250, x1: 470, z0: -250, z1: 536 };

// Deterministically fill every terrain basin below the water table within the
// playable area (terrain noise is infinite — the water table must be bounded).
// Building columns are skipped at init; water may flow in through doors later.
// A coarse pre-pass keeps this fast: the noise is smooth (SCALE 60 m), so an
// 8-cell block can only contain water if its center is within ~1 m of the table.
// `bounds`: the part of the world to fill (layout.bounds), without it that of the old towns.
export function initWater(vctx, seed, bounds = AREA) {
  const water = new Map();
  if (vctx.terrain?.table !== false) fillTable(water, vctx, seed, bounds);
  for (const b of vctx.terrain?.basins || []) fillBasin(water, vctx, seed, b);
  return water;
}

// Full up to the row of the ground around, and that one to 12 cm below the grass: at rest from the start.
function fillBasin(water, vctx, seed, b) {
  for (let gx = Math.floor((b.x - b.rx) / V); gx * V < b.x + b.rx; gx++) {
    for (let gz = Math.floor((b.z - b.rz) / V); gz * V < b.z + b.rz; gz++) {
      const u = ((gx + 0.5) * V - b.x) / b.rx, v = ((gz + 0.5) * V - b.z) / b.rz;
      if (u * u + v * v >= 1 || buildingAtCell(vctx, gx, gz)) continue;
      for (let gy = surfaceVyTerrain(gx, gz, seed, vctx.terrain) + 1; gy <= b.top; gy++) water.set(vkey(gx, gy, gz), gy === b.top ? WATER.MAX - 2 : WATER.MAX);
    }
  }
}

function fillTable(water, vctx, seed, bounds) {
  const { terrain } = vctx;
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
}

