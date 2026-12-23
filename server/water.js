// Water: sparse fill-state voxels (vkey -> 1..MAX) + a volume-conserving
// cellular automaton. Lakes are seeded deterministically wherever terrain
// basins dip below the water table; from then on water only MOVES — breaking a
// nearby block lets it equalize into the hole (the lake level drops).

import { WATER } from '../shared/constants.js';
import { terrainHeight } from '../shared/terrain.js';
import {
  V,
  vkey,
  parseVkey,
  surfaceVyTerrain,
  buildingAtCell,
  solidVoxel,
} from '../shared/voxel.js';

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

// Wake a water cell (it will be re-simulated next water tick).
function activate(world, k) {
  if (world.water.has(k)) world.waterActive.add(k);
}

// Wake any water adjacent to (gx,gy,gz) — called when a block breaks there.
export function activateAround(world, gx, gy, gz) {
  activate(world, vkey(gx + 1, gy, gz));
  activate(world, vkey(gx - 1, gy, gz));
  activate(world, vkey(gx, gy, gz + 1));
  activate(world, vkey(gx, gy, gz - 1));
  activate(world, vkey(gx, gy + 1, gz));
  activate(world, vkey(gx, gy - 1, gz));
}

function setFill(world, k, f) {
  if (f <= 0) world.water.delete(k);
  else world.water.set(k, f);
  world.waterChanges.set(k, Math.max(0, f));
  world.waterActive.add(k);
  const [gx, gy, gz] = parseVkey(k);
  activateAround(world, gx, gy, gz);
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEI6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const POUR_SCAN = 12; // max cells to scan down a neighbor column when pouring

// Global leveling: the local CA converges to ≤1 unit between NEIGHBORS, but
// 1-unit steps can chain into long staircases ("water hills"). Once the CA
// quiesces, solve each connected water body exactly (communicating vessels):
// total volume vs. per-column bed heights → one flat level, redistributed.
export function levelWater(world) {
  const { water, vctx } = world;
  const visited = new Set();
  let changed = false;
  for (const seedKey of water.keys()) {
    if (visited.has(seedKey)) continue;
    // 1) flood-fill the 6-connected component
    visited.add(seedKey);
    const comp = [];
    const stack = [seedKey];
    while (stack.length) {
      const k = stack.pop();
      comp.push(k);
      const [gx, gy, gz] = parseVkey(k);
      for (const [dx, dy, dz] of NEI6) {
        const nk = vkey(gx + dx, gy + dy, gz + dz);
        if (!visited.has(nk) && water.has(nk)) { visited.add(nk); stack.push(nk); }
      }
    }
    if (comp.length < 2) continue;
    // 2) split into vertical runs per column (a run = contiguous water cells;
    //    its capacity extends up through air until a solid or another run)
    const byCol = new Map();
    for (const k of comp) {
      const [gx, gy, gz] = parseVkey(k);
      const ck = `${gx},${gz}`;
      let arr = byCol.get(ck);
      if (!arr) byCol.set(ck, (arr = []));
      arr.push(gy);
    }
    const runs = [];
    let total = 0;
    for (const [ck, gys] of byCol) {
      gys.sort((a, b) => a - b);
      const [gx, gz] = ck.split(',').map(Number);
      let i = 0;
      while (i < gys.length) {
        let j = i;
        while (j + 1 < gys.length && gys[j + 1] === gys[j] + 1) j++;
        let units = 0;
        for (let q = i; q <= j; q++) units += water.get(vkey(gx, gys[q], gz));
        let capTop = gys[j];
        for (let s = 0; s < 8; s++) {
          if (solidVoxel(vctx, gx, capTop + 1, gz) || water.has(vkey(gx, capTop + 1, gz))) break;
          capTop++;
        }
        runs.push({
          gx, gz, bedGy: gys[i], topGy: gys[j],
          bedU: gys[i] * WATER.MAX,
          capUnits: (capTop - gys[i] + 1) * WATER.MAX,
        });
        total += units;
        i = j + 1;
      }
    }
    // 3) find the integer level L with sum(min(max(L-bed,0),cap)) ≤ total (monotone)
    let lo = Infinity, hi = -Infinity;
    for (const r of runs) {
      lo = Math.min(lo, r.bedU);
      hi = Math.max(hi, r.bedU + r.capUnits);
    }
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      let s = 0;
      for (const r of runs) s += Math.min(Math.max(mid - r.bedU, 0), r.capUnits);
      if (s <= total) lo = mid; else hi = mid - 1;
    }
    let assigned = 0;
    for (const r of runs) {
      r.target = Math.min(Math.max(lo - r.bedU, 0), r.capUnits);
      assigned += r.target;
    }
    // distribute the sub-level remainder (< one unit per run) deterministically
    let rem = total - assigned;
    for (const r of runs) {
      if (rem <= 0) break;
      if (r.target < r.capUnits) { r.target += 1; rem -= 1; }
    }
    // 4) write back: fill each run bottom-up, clear everything above its target
    for (const r of runs) {
      let n = r.target;
      const maxGy = Math.max(r.topGy, r.bedGy + Math.ceil(r.capUnits / WATER.MAX) - 1);
      for (let gy = r.bedGy; gy <= maxGy; gy++) {
        const put = Math.max(0, Math.min(WATER.MAX, n));
        n -= put;
        const k = vkey(r.gx, gy, r.gz);
        const cur = water.get(k) || 0;
        if (cur !== put) { changed = true; setFill(world, k, put); }
        if (put === 0 && cur === 0) break;
      }
    }
  }
  return changed;
}

// One water simulation step over (a budgeted slice of) the active set.
// Rules per cell:
//   1) fall into the non-solid cell below (up to its capacity);
//   2) SURFACE cells equalize their absolute surface level (gy*MAX + fill,
//      i.e. communicating vessels) with each side column — pouring down
//      terraces onto the neighbor's own surface — moving half the level
//      difference per step. Transfers need a difference ≥ 2 units, so the
//      whole lake converges to within one unit (~6 cm) and then goes idle;
//   3) non-surface (submerged) cells still leak sideways into non-solid gaps
//      at their own height (lateral flow into holes dug below the surface);
//   4) a cell at fill 0 disappears. All transfers conserve total fill.
export function tickWater(world) {
  if (!world.waterActive.size) {
    // the CA has quiesced after activity: run the exact global leveling once.
    // If it changes cells they re-activate, the CA re-settles, and the next
    // quiet tick re-levels — a fixed point is reached after one extra pass.
    if (world._waterUnsettled) {
      world._waterUnsettled = false;
      levelWater(world);
    }
    return;
  }
  world._waterUnsettled = true;
  const batch = [];
  for (const k of world.waterActive) {
    batch.push(k);
    if (batch.length >= WATER.BUDGET) break;
  }
  for (const k of batch) {
    world.waterActive.delete(k);
    let f = world.water.get(k);
    if (!f) continue;
    const [gx, gy, gz] = parseVkey(k);

    // 1) fall
    if (!solidVoxel(world.vctx, gx, gy - 1, gz)) {
      const bk = vkey(gx, gy - 1, gz);
      const bf = world.water.get(bk) || 0;
      const move = Math.min(f, WATER.MAX - bf);
      if (move > 0) {
        f -= move;
        setFill(world, bk, bf + move);
        setFill(world, k, f);
        if (f === 0) continue;
      }
    }

    const surface = !world.water.get(vkey(gx, gy + 1, gz));
    if (surface) {
      // 2) equalize surface LEVEL with each neighbor column
      const before = f;
      for (const [dx, dz] of SIDES) {
        if (f === 0) break;
        const nx = gx + dx, nz = gz + dz;
        if (solidVoxel(world.vctx, nx, gy, nz)) continue;
        if (world.water.get(vkey(nx, gy + 1, nz))) continue; // their level is higher — their turn
        // find the neighbor column's receiving cell: water at my height, or
        // scan down through air to its surface (partial top cell or ground)
        let ny = gy;
        let nf = world.water.get(vkey(nx, ny, nz)) || 0;
        if (nf === 0) {
          for (let s = 0; s < POUR_SCAN; s++) {
            if (solidVoxel(world.vctx, nx, ny - 1, nz)) break;
            const bf = world.water.get(vkey(nx, ny - 1, nz)) || 0;
            if (bf > 0) { if (bf < WATER.MAX) { ny -= 1; nf = bf; } break; }
            ny -= 1;
          }
        }
        const myLevel = gy * WATER.MAX + f;
        const nLevel = ny * WATER.MAX + nf;
        const diff = myLevel - nLevel;
        if (diff >= 2) {
          const move = Math.min(f, Math.floor(diff / 2), WATER.MAX - nf);
          if (move > 0) {
            f -= move;
            setFill(world, vkey(nx, ny, nz), nf + move);
          }
        }
      }
      if (f !== before) setFill(world, k, f);
    } else {
      // 3) submerged: lateral flow into non-solid gaps at this height
      const before = f;
      for (const [dx, dz] of SIDES) {
        if (f === 0) break;
        const nx = gx + dx, nz = gz + dz;
        if (solidVoxel(world.vctx, nx, gy, nz)) continue;
        const nk = vkey(nx, gy, nz);
        const nf = world.water.get(nk) || 0;
        if (nf <= f - 2) {
          const move = Math.min(f - nf >> 1, WATER.MAX - nf);
          f -= move;
          setFill(world, nk, nf + move);
        }
      }
      if (f !== before) setFill(world, k, f);
    }
  }
}
