// Voxel math + deterministic building voxelization. Shared by server (collision,
// carving) and client (meshing). Buildings are NOT stored as voxel arrays — their
// solid voxels are derived from the footprint here; only DESTROYED voxels are
// tracked sparsely (a Set of local "i,k,j" keys) per building.

import { VOXEL } from './constants.js';

export const V = VOXEL;

// Door opening: ~1.5 m wide (3 cells) x ~2.5 m tall (5 cells), centered on the +z wall.
const DOOR_HALF_CELLS = 1; // door spans i ∈ [ci-1, ci+1] -> 3 cells wide
const DOOR_HEIGHT_K = 5; // voxels tall (~2.5 m)
// Body height used for horizontal collision (entity ~ up to this many voxels tall).
const BODY_K = 3;

export function key(i, k, j) {
  return `${i},${k},${j}`;
}

// Local voxel-grid dimensions of a building (cells in x, vertical, z).
export function localDims(b) {
  return {
    nx: Math.max(1, Math.round(b.size.w / V)),
    ny: Math.max(2, Math.round(b.height / V)),
    nz: Math.max(1, Math.round(b.size.d / V)),
  };
}

function doorCenterI(nx) {
  return Math.floor(nx / 2);
}

// Is local cell (i,k,j) part of the building's solid shell (before destruction)?
// Shell = floor slab (k=0), roof slab (k=ny-1), and perimeter wall columns,
// minus the door opening on the +z (j = nz-1) wall.
export function solidLocal(b, i, k, j, dims = localDims(b)) {
  const { nx, ny, nz } = dims;
  if (i < 0 || j < 0 || k < 0 || i >= nx || j >= nz || k >= ny) return false;
  const perimeter = i === 0 || i === nx - 1 || j === 0 || j === nz - 1;
  // door gap: on the +z wall, around the centre, below door height (3 cells wide)
  if (j === nz - 1 && k < DOOR_HEIGHT_K) {
    const ci = doorCenterI(nx);
    if (i >= ci - DOOR_HALF_CELLS && i <= ci + DOOR_HALF_CELLS) return false;
  }
  if (k === 0) return true; // floor slab
  if (k === ny - 1) return true; // roof slab
  return perimeter; // walls
}

// Iterate the building's CURRENT solid voxels (shell minus destroyed) for meshing.
// Yields { i, k, j, type } where type ∈ 'floor'|'roof'|'wall'.
export function* buildingVoxels(b, destroyed) {
  const dims = localDims(b);
  const { nx, ny, nz } = dims;
  for (let k = 0; k < ny; k++) {
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        if (!solidLocal(b, i, k, j, dims)) continue;
        if (destroyed && destroyed.has(key(i, k, j))) continue;
        const type = k === 0 ? 'floor' : k === ny - 1 ? 'roof' : 'wall';
        yield { i, k, j, type };
      }
    }
  }
}

// Local cell -> building-local position (the building group is translated/rotated
// to world by the caller; vertical origin is the building floor).
export function cellLocalPos(b, i, k, j, dims = localDims(b)) {
  return {
    x: -b.size.w / 2 + (i + 0.5) * V,
    y: (k + 0.5) * V,
    z: -b.size.d / 2 + (j + 0.5) * V,
  };
}

// World (x,z) -> building-local (lx,lz), inverting the building's rotation.
function worldToLocal(b, x, z) {
  const cos = Math.cos(-b.rot);
  const sin = Math.sin(-b.rot);
  const dx = x - b.pos.x;
  const dz = z - b.pos.z;
  return { lx: dx * cos - dz * sin, lz: dx * sin + dz * cos };
}

function localToCell(b, lx, lz) {
  return {
    i: Math.floor((lx + b.size.w / 2) / V),
    j: Math.floor((lz + b.size.d / 2) / V),
  };
}

// Collision query: does (x,z) fall in a non-destroyed wall column at body height?
// (Floor/roof don't block horizontal movement; door gap & carved holes are open.)
export function isBuildingSolidAt(b, x, z, destroyed) {
  const { lx, lz } = worldToLocal(b, x, z);
  const { i, j } = localToCell(b, lx, lz);
  const dims = localDims(b);
  const topK = Math.min(BODY_K, dims.ny - 1);
  for (let k = 1; k <= topK; k++) {
    if (!solidLocal(b, i, k, j, dims)) continue;
    if (destroyed && destroyed.has(key(i, k, j))) continue;
    return true; // a solid, non-destroyed wall voxel blocks the body here
  }
  return false;
}

// 3D point test: is world (x,y,z) inside a solid, non-destroyed building voxel?
export function isSolidVoxelAt(b, x, y, z, destroyed) {
  const { lx, lz } = worldToLocal(b, x, z);
  const dims = localDims(b);
  const i = Math.floor((lx + b.size.w / 2) / V);
  const j = Math.floor((lz + b.size.d / 2) / V);
  const k = Math.floor((y - b.baseY) / V);
  if (!solidLocal(b, i, k, j, dims)) return false;
  return !(destroyed && destroyed.has(key(i, k, j)));
}

// March a ray and return the first solid voxel hit as {i,k,j,key,x,y,z} or null.
export function raycastVoxel(b, ox, oy, oz, dx, dy, dz, maxDist, destroyed) {
  const len = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const step = V * 0.5;
  for (let t = 0; t <= maxDist; t += step) {
    const x = ox + ux * t, y = oy + uy * t, z = oz + uz * t;
    const { lx, lz } = worldToLocal(b, x, z);
    const dims = localDims(b);
    const i = Math.floor((lx + b.size.w / 2) / V);
    const j = Math.floor((lz + b.size.d / 2) / V);
    const k = Math.floor((y - b.baseY) / V);
    if (solidLocal(b, i, k, j, dims) && !(destroyed && destroyed.has(key(i, k, j)))) {
      return { i, k, j, key: key(i, k, j), x, y, z };
    }
  }
  return null;
}

// The solid voxel containing world point (x,y,z), as { i,k,j,key,type } or null.
export function voxelCellAt(b, x, y, z, destroyed) {
  const { lx, lz } = worldToLocal(b, x, z);
  const dims = localDims(b);
  const i = Math.floor((lx + b.size.w / 2) / V);
  const j = Math.floor((lz + b.size.d / 2) / V);
  const k = Math.floor((y - b.baseY) / V);
  if (!solidLocal(b, i, k, j, dims)) return null;
  if (destroyed && destroyed.has(key(i, k, j))) return null;
  const type = k === 0 ? 'floor' : k === dims.ny - 1 ? 'roof' : 'wall';
  return { i, k, j, key: key(i, k, j), type };
}

// Highest solid voxel TOP (world-Y) at column (x,z) that is ≤ maxY, else -Infinity.
// Used for standing/landing on surfaces.
export function surfaceTopAt(b, x, z, destroyed, maxY) {
  const { lx, lz } = worldToLocal(b, x, z);
  const dims = localDims(b);
  const i = Math.floor((lx + b.size.w / 2) / V);
  const j = Math.floor((lz + b.size.d / 2) / V);
  if (i < 0 || j < 0 || i >= dims.nx || j >= dims.nz) return -Infinity;
  for (let k = dims.ny - 1; k >= 0; k--) {
    if (!solidLocal(b, i, k, j, dims)) continue;
    if (destroyed && destroyed.has(key(i, k, j))) continue;
    const top = b.baseY + (k + 1) * V;
    if (top <= maxY + 1e-3) return top;
  }
  return -Infinity;
}

// Does any solid voxel at column (x,z) overlap the vertical body span [yFeet,yHead]?
export function spanBlocked(b, x, z, destroyed, yFeet, yHead) {
  const { lx, lz } = worldToLocal(b, x, z);
  const dims = localDims(b);
  const i = Math.floor((lx + b.size.w / 2) / V);
  const j = Math.floor((lz + b.size.d / 2) / V);
  if (i < 0 || j < 0 || i >= dims.nx || j >= dims.nz) return false;
  const kLo = Math.max(0, Math.floor((yFeet - b.baseY) / V));
  const kHi = Math.min(dims.ny - 1, Math.floor((yHead - b.baseY) / V));
  for (let k = kLo; k <= kHi; k++) {
    if (!solidLocal(b, i, k, j, dims)) continue;
    if (destroyed && destroyed.has(key(i, k, j))) continue;
    const vb = b.baseY + k * V, vt = b.baseY + (k + 1) * V;
    if (vb < yHead && vt > yFeet) return true;
  }
  return false;
}

// Visit each solid, non-destroyed voxel within radius r of a blast. Calls
// cb({ key, type, dist }) — dist is the world distance from the blast centre.
export function voxelsInSphere(b, baseY, ex, ey, ez, r, destroyed, cb) {
  const dims = localDims(b);
  const { lx, lz } = worldToLocal(b, ex, ez);
  const ci = Math.floor((lx + b.size.w / 2) / V);
  const cj = Math.floor((lz + b.size.d / 2) / V);
  const ck = Math.floor((ey - baseY) / V);
  const rc = Math.ceil(r / V) + 1;
  const cos = Math.cos(b.rot), sin = Math.sin(b.rot);
  for (let k = ck - rc; k <= ck + rc; k++) {
    for (let j = cj - rc; j <= cj + rc; j++) {
      for (let i = ci - rc; i <= ci + rc; i++) {
        if (!solidLocal(b, i, k, j, dims)) continue;
        const kk = key(i, k, j);
        if (destroyed && destroyed.has(kk)) continue;
        const px = -b.size.w / 2 + (i + 0.5) * V;
        const pz = -b.size.d / 2 + (j + 0.5) * V;
        const wx = b.pos.x + px * cos - pz * sin;
        const wz = b.pos.z + px * sin + pz * cos;
        const wy = baseY + (k + 0.5) * V;
        const dx = wx - ex, dy = wy - ey, dz = wz - ez;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d <= r) {
          const type = k === 0 ? 'floor' : k === dims.ny - 1 ? 'roof' : 'wall';
          cb({ key: kk, type, dist: d });
        }
      }
    }
  }
}

// Carve a sphere out of a building. Adds destroyed local keys; returns # carved.
// baseY is the building's floor world-Y; (ex,ey,ez) the blast centre; r the radius.
export function carveBuilding(b, baseY, ex, ey, ez, r, destroyed) {
  const dims = localDims(b);
  const { lx, lz } = worldToLocal(b, ex, ez);
  const ci = Math.floor((lx + b.size.w / 2) / V);
  const cj = Math.floor((lz + b.size.d / 2) / V);
  const ck = Math.floor((ey - baseY) / V);
  const rc = Math.ceil(r / V) + 1;
  const r2 = r * r;
  let carved = 0;
  for (let k = ck - rc; k <= ck + rc; k++) {
    for (let j = cj - rc; j <= cj + rc; j++) {
      for (let i = ci - rc; i <= ci + rc; i++) {
        if (!solidLocal(b, i, k, j, dims)) continue;
        const kk = key(i, k, j);
        if (destroyed.has(kk)) continue;
        // distance from blast centre to this voxel's centre (local x/z, world y)
        const px = -b.size.w / 2 + (i + 0.5) * V;
        const pz = -b.size.d / 2 + (j + 0.5) * V;
        // back to world for x/z distance
        const cos = Math.cos(b.rot);
        const sin = Math.sin(b.rot);
        const wx = b.pos.x + px * cos - pz * sin;
        const wz = b.pos.z + px * sin + pz * cos;
        const wy = baseY + (k + 0.5) * V;
        const dx = wx - ex, dy = wy - ey, dz = wz - ez;
        if (dx * dx + dy * dy + dz * dz <= r2) {
          destroyed.add(kk);
          carved++;
        }
      }
    }
  }
  return carved;
}
