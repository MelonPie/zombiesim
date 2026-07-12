// Global cubic voxel grid. The whole world (ground + buildings) lives on ONE
// grid of V-sized cells addressed by integer (gx,gy,gz). Solidity is derived:
// terrain fills every column up to a noise height, buildings claim their
// footprint columns with a wall/floor/roof shell. Only DESTROYED voxels are
// stored (a Set of global "gx,gy,gz" keys); damaged-but-standing voxels carry
// HP in a separate map. Shared by server (collision, damage) and client
// (chunk meshing) so both always agree.

import { VOXEL } from './constants.js';
import { terrainHeight } from './terrain.js';

export const V = VOXEL;

// Bedrock: a CONSTANT absolute floor below which terrain is indestructible.
// Constant (not surface-relative) so tunnels can run level underground and the
// diggable depth doesn't vary with the terrain above. Bounds the server damage
// cap and the client chunk mesher's lower bound alike.
export const BEDROCK_Y = -12; // world-Y of the bedrock top surface
export const BEDROCK_VY = Math.floor(BEDROCK_Y / VOXEL); // last indestructible cell

// Body height in cells for the 2D wall-collision test (entities block on wall
// voxels in local rows 1..BODY_K above a building's floor).
export const BODY_K = 3;

// Door opening: 3 cells (~1.5 m) wide x DOOR_HEIGHT_K cells (~2.5 m) tall,
// starting ABOVE the floor slab (the floor voxel under the door stays).
const DOOR_HALF_CELLS = 1;
const DOOR_HEIGHT_K = 5;

export function vkey(gx, gy, gz) {
  return `${gx},${gy},${gz}`;
}

export function parseVkey(k) {
  const [gx, gy, gz] = k.split(',');
  return [+gx, +gy, +gz];
}

export function cellOf(x, y, z) {
  return { gx: Math.floor(x / V), gy: Math.floor(y / V), gz: Math.floor(z / V) };
}

// Undisturbed terrain surface cell at a column: earth exists for all gy ≤ this.
export function surfaceVyTerrain(gx, gz, seed) {
  return Math.floor(terrainHeight((gx + 0.5) * V, (gz + 0.5) * V, seed) / V);
}

// Resolve a building's shell to global grid cells ONCE at generation time.
// rot ∈ {0, π/2} only swaps the footprint extents and moves the door wall —
// after this there is no rotated frame anywhere (server and client index the
// same world cells, so destruction can never mirror to the opposite wall).
export function computeBuildingVox(b, seed) {
  const ex = b.rot === 0 ? b.size.w / 2 : b.size.d / 2;
  const ez = b.rot === 0 ? b.size.d / 2 : b.size.w / 2;
  const gx0 = Math.round((b.pos.x - ex) / V);
  const gz0 = Math.round((b.pos.z - ez) / V);
  const nx = Math.max(1, Math.round((2 * ex) / V));
  const nz = Math.max(1, Math.round((2 * ez) / V));
  // Floor row replaces the terrain surface voxel at the footprint centre, so
  // the floor top lines up with the surrounding ground.
  const baseVy = surfaceVyTerrain(Math.floor(b.pos.x / V), Math.floor(b.pos.z / V), seed);
  const ny = Math.max(2, Math.round(b.height / V));
  // Local door (0, +d/2): rot 0 → world +z wall; rot π/2 → world −x wall.
  const axis = b.rot === 0 ? 'z' : 'x';
  const side = b.rot === 0 ? 1 : -1;
  const dc = axis === 'z' ? Math.floor(b.pos.x / V) : Math.floor(b.pos.z / V);
  return {
    gx0, gz0, nx, nz, baseVy, ny,
    door: { axis, side, c0: dc - DOOR_HALF_CELLS, c1: dc + DOOR_HALF_CELLS },
  };
}

// Material of the building shell at a global cell: 'earth' (floor slab),
// 'wood' (walls/roof), or null (outside / hollow interior / door gap).
export function buildingMaterialAt(b, gx, gy, gz) {
  const v = b.vox;
  if (gx < v.gx0 || gz < v.gz0 || gx >= v.gx0 + v.nx || gz >= v.gz0 + v.nz) return null;
  const k = gy - v.baseVy;
  if (k < 0 || k >= v.ny) return null;
  if (k === 0) return 'earth'; // floor slab
  if (k === v.ny - 1) return 'wood'; // roof slab
  const perimeter = gx === v.gx0 || gx === v.gx0 + v.nx - 1 || gz === v.gz0 || gz === v.gz0 + v.nz - 1;
  if (!perimeter) return null; // hollow interior
  // door gap on the door wall, above the floor slab
  if (k <= DOOR_HEIGHT_K) {
    const d = v.door;
    const onWall = d.axis === 'z'
      ? gz === (d.side > 0 ? v.gz0 + v.nz - 1 : v.gz0)
      : gx === (d.side > 0 ? v.gx0 + v.nx - 1 : v.gx0);
    if (onWall) {
      const c = d.axis === 'z' ? gx : gz;
      if (c >= d.c0 && c <= d.c1) return null;
    }
  }
  return 'wood';
}

// ---- voxel context: pure adapter so shared code stays side-free ----
// vctx = { buildings:[], seed, destroyed:Set } + a footprint bucket index.
// `destroyed` is held by reference — callers mutate it in place.

const BUCKET = 32; // cells per bucket side (16 m)

export function makeVoxContext({ buildings, seed, destroyed }) {
  const list = Array.isArray(buildings) ? buildings : Object.values(buildings);
  const buckets = new Map();
  for (const b of list) {
    const v = b.vox;
    const bx0 = Math.floor(v.gx0 / BUCKET), bx1 = Math.floor((v.gx0 + v.nx - 1) / BUCKET);
    const bz0 = Math.floor(v.gz0 / BUCKET), bz1 = Math.floor((v.gz0 + v.nz - 1) / BUCKET);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let bz = bz0; bz <= bz1; bz++) {
        const bk = `${bx},${bz}`;
        let arr = buckets.get(bk);
        if (!arr) buckets.set(bk, (arr = []));
        arr.push(b);
      }
    }
  }
  return { buildings: list, seed, destroyed, buckets };
}

// The building whose footprint claims column (gx,gz), or null.
export function buildingAtCell(vctx, gx, gz) {
  const arr = vctx.buckets.get(`${Math.floor(gx / BUCKET)},${Math.floor(gz / BUCKET)}`);
  if (!arr) return null;
  for (const b of arr) {
    const v = b.vox;
    if (gx >= v.gx0 && gx < v.gx0 + v.nx && gz >= v.gz0 && gz < v.gz0 + v.nz) return b;
  }
  return null;
}

// Everything about a column resolved once (building lookup + noise are the
// expensive parts — hot loops should reuse this across gy).
export function columnInfo(vctx, gx, gz) {
  const b = buildingAtCell(vctx, gx, gz);
  const tVy = surfaceVyTerrain(gx, gz, vctx.seed);
  const topVy = b ? Math.max(tVy, b.vox.baseVy + b.vox.ny - 1) : tVy;
  return { b, tVy, topVy, botVy: BEDROCK_VY };
}

// Material at a cell given its (precomputed) columnInfo. Inside a footprint the
// terrain is flattened: filled up to baseVy−1, hollow above — no noise poking
// through interiors, no gaps under floors on slopes.
export function columnMaterialAt(ci, gx, gy, gz) {
  if (ci.b) {
    const m = buildingMaterialAt(ci.b, gx, gy, gz);
    if (m) return m;
    return gy < ci.b.vox.baseVy ? 'earth' : null;
  }
  return gy <= ci.tVy ? 'earth' : null;
}

export function voxelMaterialAt(vctx, gx, gy, gz) {
  return columnMaterialAt(columnInfo(vctx, gx, gz), gx, gy, gz);
}

export function solidVoxel(vctx, gx, gy, gz) {
  if (voxelMaterialAt(vctx, gx, gy, gz) === null) return false;
  return !vctx.destroyed.has(vkey(gx, gy, gz));
}

function columnSolid(vctx, ci, gx, gy, gz) {
  if (columnMaterialAt(ci, gx, gy, gz) === null) return false;
  return !vctx.destroyed.has(vkey(gx, gy, gz));
}

// 2D wall-collision test (mirror of the old per-building semantics): only a
// building's wall voxels at body height block horizontal movement — terrain
// steps are handled by support-height glue, trees/structures by the caller.
export function buildingBlockedAt(vctx, x, z) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const b = buildingAtCell(vctx, gx, gz);
  if (!b) return false;
  const v = b.vox;
  const topK = Math.min(BODY_K, v.ny - 1);
  for (let k = 1; k <= topK; k++) {
    const gy = v.baseVy + k;
    if (buildingMaterialAt(b, gx, gy, gz) && !vctx.destroyed.has(vkey(gx, gy, gz))) return true;
  }
  return false;
}

// World-Y top of the highest solid voxel at column (x,z). Bedrock floor at the
// dig cap guarantees a finite result.
export function surfaceY(vctx, x, z) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const ci = columnInfo(vctx, gx, gz);
  for (let gy = ci.topVy; gy > ci.botVy; gy--) {
    if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V;
  }
  return (ci.botVy + 1) * V;
}

// Ground-LEVEL standing height: the support at undisturbed-terrain height, so
// columns inside a building resolve to the FLOOR slab, never the roof (surfaceY
// would return the roof top there). Use for spawning/grounding entities and for
// placing structures; digs below still lower it.
export function groundSupportY(vctx, x, z) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  return supportY(vctx, x, z, (surfaceVyTerrain(gx, gz, vctx.seed) + 1) * V + 0.6);
}

// Like surfaceY but the first solid top ≤ maxY (landing/step-up support).
export function supportY(vctx, x, z, maxY) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const ci = columnInfo(vctx, gx, gz);
  let gy = Math.min(ci.topVy, Math.floor((maxY + 1e-3) / V) - 1);
  for (; gy > ci.botVy; gy--) {
    if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V;
  }
  return (ci.botVy + 1) * V;
}

// Does any solid BUILDING voxel at column (x,z) overlap the vertical span
// [yFeet,yHead]? Terrain is excluded on purpose (same as the old per-building
// spanBlocked): walking against a terrain step must not wall you — the support
// glue lifts you instead.
export function columnBlocked(vctx, x, z, yFeet, yHead) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const b = buildingAtCell(vctx, gx, gz);
  if (!b) return false;
  const v = b.vox;
  const gyLo = Math.max(v.baseVy, Math.floor(yFeet / V));
  const gyHi = Math.min(v.baseVy + v.ny - 1, Math.floor(yHead / V));
  for (let gy = gyLo; gy <= gyHi; gy++) {
    if (!buildingMaterialAt(b, gx, gy, gz)) continue;
    if (vctx.destroyed.has(vkey(gx, gy, gz))) continue;
    const vb = gy * V, vt = (gy + 1) * V;
    if (vb < yHead && vt > yFeet) return true;
  }
  return false;
}

// March a ray through the grid (Amanatides–Woo DDA) and return the first solid
// voxel as { gx,gy,gz, vkey, material, x,y,z, dist } or null. x/y/z is the
// sample point inside the hit cell.
export function raycastVoxel(vctx, ox, oy, oz, dx, dy, dz, maxDist) {
  const len = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  let gx = Math.floor(ox / V), gy = Math.floor(oy / V), gz = Math.floor(oz / V);
  const stepX = ux > 0 ? 1 : -1, stepY = uy > 0 ? 1 : -1, stepZ = uz > 0 ? 1 : -1;
  const tDeltaX = ux !== 0 ? Math.abs(V / ux) : Infinity;
  const tDeltaY = uy !== 0 ? Math.abs(V / uy) : Infinity;
  const tDeltaZ = uz !== 0 ? Math.abs(V / uz) : Infinity;
  const bound = (o, g, u, s) =>
    u !== 0 ? ((s > 0 ? (g + 1) * V - o : o - g * V) / Math.abs(u)) : Infinity;
  let tMaxX = bound(ox, gx, ux, stepX);
  let tMaxY = bound(oy, gy, uy, stepY);
  let tMaxZ = bound(oz, gz, uz, stepZ);
  let t = 0;
  // cache column info while the ray stays in the same column
  let ci = columnInfo(vctx, gx, gz);
  while (t <= maxDist) {
    if (columnSolid(vctx, ci, gx, gy, gz)) {
      const tc = Math.min(t + 1e-4, maxDist);
      return {
        gx, gy, gz,
        vkey: vkey(gx, gy, gz),
        material: columnMaterialAt(ci, gx, gy, gz),
        x: ox + ux * tc, y: oy + uy * tc, z: oz + uz * tc,
        dist: t,
      };
    }
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      gx += stepX; t = tMaxX; tMaxX += tDeltaX;
      ci = columnInfo(vctx, gx, gz);
    } else if (tMaxY <= tMaxZ) {
      gy += stepY; t = tMaxY; tMaxY += tDeltaY;
    } else {
      gz += stepZ; t = tMaxZ; tMaxZ += tDeltaZ;
      ci = columnInfo(vctx, gx, gz);
    }
  }
  return null;
}

// Visit each solid voxel within radius r of a blast centre. cb receives
// { vkey, gx, gy, gz, material, dist }. Columns resolve their info once.
export function forEachVoxelInSphere(vctx, cx, cy, cz, r, cb) {
  const gx0 = Math.floor((cx - r) / V), gx1 = Math.floor((cx + r) / V);
  const gz0 = Math.floor((cz - r) / V), gz1 = Math.floor((cz + r) / V);
  const r2 = r * r;
  for (let gx = gx0; gx <= gx1; gx++) {
    for (let gz = gz0; gz <= gz1; gz++) {
      const ci = columnInfo(vctx, gx, gz);
      const gyLo = Math.max(ci.botVy + 1, Math.floor((cy - r) / V));
      const gyHi = Math.min(ci.topVy, Math.floor((cy + r) / V));
      for (let gy = gyLo; gy <= gyHi; gy++) {
        const m = columnMaterialAt(ci, gx, gy, gz);
        if (m === null) continue;
        const k = vkey(gx, gy, gz);
        if (vctx.destroyed.has(k)) continue;
        const dx = (gx + 0.5) * V - cx, dy = (gy + 0.5) * V - cy, dz = (gz + 0.5) * V - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 <= r2) cb({ vkey: k, gx, gy, gz, material: m, dist: Math.sqrt(d2) });
      }
    }
  }
}
