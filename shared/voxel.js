// Global cubic voxel grid. The whole world (ground + buildings) lives on ONE
// grid of V-sized cells addressed by integer (gx,gy,gz). Solidity is derived:
// terrain fills every column up to a noise height, buildings claim their
// footprint columns with a wall/floor/roof shell. Only DESTROYED voxels are
// stored (a Set of global "gx,gy,gz" keys); damaged-but-standing voxels carry
// HP in a separate map. Shared by server (collision, damage) and client
// (chunk meshing) so both always agree.

import { VOXEL, structHalf } from './constants.js';
import { terrainHeight } from './terrain.js';
import { groundMaterial, variantOf } from './blocks.js';
import { makeGlass } from './glass.js';
import { slabsOf, slabIn, slabTop } from './slabs.js';
import { makeSmooth, rawHeight, openHeight, surfaceOver, surfaceUnder, touchedAt, fieldAt } from './smooth.js';

export const V = VOXEL;

// Bedrock: a CONSTANT absolute floor below which terrain is indestructible.
// Constant (not surface-relative) so tunnels can run level underground and the
// diggable depth doesn't vary with the terrain above. Bounds the server damage
// cap and the client chunk mesher's lower bound alike.
export const BEDROCK_Y = -12; // world-Y of the bedrock top surface
export const BEDROCK_VY = Math.floor(BEDROCK_Y / VOXEL); // last indestructible cell

// Body height in cells for the 2D wall-collision test (entities block on wall
// voxels in local rows 1..BODY_K above a building's floor). CRAWL_BODY_K is the
// low profile of a crawling zombie — a 2-row (~1 m) wall hole admits a crawler
// while rows above still block anyone standing.
export const BODY_K = 3;
export const CRAWL_BODY_K = 2;

// Door opening: 3 cells (~1.5 m) wide x DOOR_HEIGHT_K cells (~2.5 m) tall,
// starting ABOVE the floor slab (the floor voxel under the door stays).
const DOOR_HALF_CELLS = 1;
const DOOR_HEIGHT_K = 5;

// Window openings (opt-in per building via b.windows). A band of WIN_WIDTH open
// cells every WIN_PITCH along each wall, skipping WIN_MARGIN cells at both ends
// so corners stay solid. The band sits at rows WIN_SILL_K..WIN_HEAD_K above its
// storey's floor slab — a 1 m sill and a 2.5 m head over the standing surface.
//
// The sill height is a SIGHTLINE, not a decoration: the wall is a whole voxel
// thick, so a defender's eye (1.7 m) can only look down through the port at
// atan(eye - sill / 0.5). At the 1.5 m sill this shipped with, that is 22° —
// the nearest ground you can see is 4.2 m out, so a zombie chewing the wall
// below you is invisible and the port shows nothing but sky (report 1rtal).
// A 1 m sill opens it to 54°, i.e. ground from 1.2 m out.
//
// Dropping it a row is not free, and one row is as far as it goes. A window
// column is a wall a body could pass if the rows below the sill were chewed
// out, and those rows are what it costs: at sill 3 that is voxels 1..2 (18 s)
// against a door's 13 s, so the doorway stays the cheapest way in — which is
// the whole tuning doors exist for. A 0.5 m sill would leave ONE voxel (9 s)
// and every window would beat the door. `windowWallColumn` keeps A* honest
// about the difference between an opening and a way through.
const WIN_SILL_K = 3;
const WIN_HEAD_K = 5;
const WIN_WIDTH = 2; // open cells per window (1 m)
const WIN_PITCH = 6; // window-to-window spacing in cells (3 m)
const WIN_MARGIN = 3; // solid cells kept at each end of a wall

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
// `mod` = optional per-map terrain modifier (see terrainHeight).
export function surfaceVyTerrain(gx, gz, seed, mod) {
  return Math.floor(terrainHeight((gx + 0.5) * V, (gz + 0.5) * V, seed, mod) / V);
}

// Resolve a building's shell to global grid cells ONCE at generation time.
// rot ∈ {0, π/2} only swaps the footprint extents and moves the door wall —
// after this there is no rotated frame anywhere (server and client index the
// same world cells, so destruction can never mirror to the opposite wall).
export function computeBuildingVox(b, seed, terrainMod) {
  const ex = b.rot === 0 ? b.size.w / 2 : b.size.d / 2;
  const ez = b.rot === 0 ? b.size.d / 2 : b.size.w / 2;
  const gx0 = Math.round((b.pos.x - ex) / V);
  const gz0 = Math.round((b.pos.z - ez) / V);
  const nx = Math.max(1, Math.round((2 * ex) / V));
  const nz = Math.max(1, Math.round((2 * ez) / V));
  // Floor row replaces the terrain surface voxel at the footprint centre, so
  // the floor top lines up with the surrounding ground.
  // A `buried` building brings its own baseVy instead and lies under that surface.
  const surfaceVy = surfaceVyTerrain(Math.floor(b.pos.x / V), Math.floor(b.pos.z / V), seed, terrainMod);
  const baseVy = b.baseVy ?? surfaceVy;
  const ny = Math.max(2, Math.round(b.height / V));
  // Door walls: default is the single legacy door — local (0, +d/2): rot 0 →
  // world +z wall; rot π/2 → world −x wall. A building may instead declare
  // b.doors = [{axis:'x'|'z', side:±1}, ...] (world-aligned; rot must be 0).
  const doorSpecs = b.doors || [b.rot === 0 ? { axis: 'z', side: 1 } : { axis: 'x', side: -1 }];
  const doors = doorSpecs.map(({ axis, side }) => {
    const dc = axis === 'z' ? Math.floor(b.pos.x / V) : Math.floor(b.pos.z / V);
    return { axis, side, c0: dc - DOOR_HALF_CELLS, c1: dc + DOOR_HALF_CELLS };
  });
  // Optional second storey: an interior slab at row `k` with one hatch left
  // open per ladder. b.upper = { hatch | hatches: [{x0,x1,z0,z1}] in
  // building-LOCAL metres, levelK? }. The default row splits the shell in half,
  // which for the 7.5 m fortress leaves 3 m of headroom on both storeys.
  // More than one: b.levels = [{ k, hatches }], k being the row of each slab. Holes in the
  // roof (the way into a buried building) are b.roofHatches.
  const cells = (hatches) => (hatches || []).map((h) => ({
    hx0: Math.round((b.pos.x + h.x0) / V),
    hx1: Math.round((b.pos.x + h.x1) / V) - 1,
    hz0: Math.round((b.pos.z + h.z0) / V),
    hz1: Math.round((b.pos.z + h.z1) / V) - 1,
  }));
  const levels = (b.levels || (b.upper
    ? [{ k: b.upper.levelK ?? Math.floor(ny / 2), hatches: b.upper.hatches || [b.upper.hatch] }] : []))
    .map((l) => ({ k: l.k, hatches: cells(l.hatches) }))
    .sort((p, q) => p.k - q.k);
  const upper = levels.length ? { ...levels[0], ...levels[0].hatches[0] } : null; // hx0..hz1 alias the first hatch
  const roofHatches = cells(b.roofHatches);
  // Window rows: one band per storey, clamped below the roof slab.
  const windows = b.windows
    ? [[WIN_SILL_K, WIN_HEAD_K], ...levels.map(({ k }) => [k + WIN_SILL_K, k + WIN_HEAD_K])]
      .filter(([lo]) => lo < ny - 1)
      .map(([lo, hi]) => [lo, Math.min(hi, ny - 2)])
    : null;
  return {
    gx0, gz0, nx, nz, baseVy, ny,
    doors,
    door: doors[0], // legacy single-door alias
    upper,
    levels,
    roofHatches,
    surfaceVy,
    buried: !!b.buried,
    windows,
    ...(b.plan ? { plan: b.plan, stairs: stairCells(b, levels, baseVy, ny, b.buried ? surfaceVy - baseVy : ny - 1) } : {}),
  };
}

// ---- buildings drawn from a plan ----
// b.plan: one map per floor, from the bottom up, a letter per metre and a string per row of z:
//   '#' solid   '.' room   'w' solid with a window at eye level   'O' room without a floor, open
//   to the one below   'c' cave, floor and ceiling of rock   'r' solid rock
// b.stairs: [{ level, x0, x1, z0, z1, up: 'e'|'w'|'s'|'n' }] in building-local metres, from the
// floor `level` to the next one or, from the top one, out to the surface. Their length is
// divided evenly among the steps, one voxel each. Walls beside them belong into the plan.
function stairCells(b, levels, baseVy, ny, surface) {
  const rows = [0, ...levels.map((l) => l.k)];
  return (b.stairs || []).map((s) => {
    const k0 = rows[s.level], k1 = rows[s.level + 1] ?? surface, steps = k1 - k0;
    const gx0 = Math.round((b.pos.x + s.x0) / V), gx1 = Math.round((b.pos.x + s.x1) / V) - 1;
    const gz0 = Math.round((b.pos.z + s.z0) / V), gz1 = Math.round((b.pos.z + s.z1) / V) - 1;
    const along = s.up === 'e' || s.up === 'w' ? gx1 - gx0 + 1 : gz1 - gz0 + 1;
    return { gx0, gx1, gz0, gz1, up: s.up, k0, k1, run: along / steps, out: rows[s.level + 1] === undefined };
  });
}

// The plan resolved to columns, once per building: a letter per floor, and for the stairs how
// high they are filled and up to where they are kept clear. Not part of `vox`, which is sent.
const planCache = new WeakMap();
function planOf(v) {
  let p = planCache.get(v);
  if (p) return p;
  const n = v.nx * v.nz;
  p = { rows: [0, ...v.levels.map((l) => l.k)], code: v.plan.map(() => new Uint8Array(n)), from: new Int16Array(n).fill(-1), top: new Int16Array(n), clear: new Int16Array(n), hang: new Uint8Array(n) };
  v.plan.forEach((map, l) => {
    for (let j = 0; j < v.nz; j++) for (let i = 0; i < v.nx; i++) p.code[l][j * v.nx + i] = { '#': 1, w: 2, O: 3, r: 4, c: 5 }[map[j >> 1]?.[i >> 1]] ?? (map[j >> 1]?.[i >> 1] ? 0 : 1);
  });
  // No cave is smooth: up to two rows hang from its ceiling, and beside its walls (+4) single
  // voxels stand out from 3 m up. Nothing lower, so that no way gets narrower than it was drawn.
  const low = p.code[0];
  for (let j = 0; j < v.nz; j++) for (let i = 0; i < v.nx; i++) {
    if (low[j * v.nx + i] !== 5 || inHatch(v.roofHatches, v.gx0 + i, v.gz0 + j)) continue;
    let wall = false;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (low[(j + dj) * v.nx + i + di] === 4) wall = true;
    p.hang[j * v.nx + i] = variantOf(i, 7, j, 29) % 3 + (wall ? 4 : 0);
  }
  for (const s of v.stairs) {
    for (let gx = s.gx0; gx <= s.gx1; gx++) for (let gz = s.gz0; gz <= s.gz1; gz++) {
      const at = { e: gx - s.gx0, w: s.gx1 - gx, s: gz - s.gz0, n: s.gz1 - gz }[s.up];
      const i = (gz - v.gz0) * v.nx + gx - v.gx0, step = Math.floor(at / s.run) + 1;
      p.from[i] = s.k0; p.top[i] = s.k0 + step;
      // head room above each step; those that come out into the open are open to the sky
      p.clear[i] = s.out && step > 2 ? s.k1 : Math.min(s.k0 + step + 5, s.k1 + 5);
    }
  }
  planCache.set(v, p);
  return p;
}

// Solid (true), kept clear (false), or nothing to do with stairs (null).
function stairAt(v, gx, gz, k) {
  if (!v.plan) return null;
  const p = planOf(v), i = (gz - v.gz0) * v.nx + gx - v.gx0;
  if (p.from[i] < 0 || k <= p.from[i] || k > p.clear[i]) return null;
  return k <= p.top[i];
}

function planned(v, gx, gz, k) {
  const step = stairAt(v, gx, gz, k);
  if (step !== null) return step ? 'concrete' : null;
  const p = planOf(v), i = (gz - v.gz0) * v.nx + gx - v.gx0;
  if (k === v.ny - 1 && inHatch(v.roofHatches, gx, gz)) return null;
  if (k === 0 || k === v.ny - 1) return p.code[0][i] >= 4 ? 'rock' : 'concrete';
  let l = p.rows.length - 1;
  while (l > 0 && k < p.rows[l]) l--;
  const c = p.code[l][i], up = k - p.rows[l];
  if (p.hang[i] && k > 6 && (c === 3 || c === 5) && (k >= v.ny - 1 - (p.hang[i] & 3) || (p.hang[i] >= 4 && variantOf(gx, k, gz, 31) < 12))) return 'rock';
  if (up === 0) return c === 3 ? null : c >= 4 ? 'rock' : 'concrete';
  if (c === 4) return 'rock';
  return c === 1 || (c === 2 && up !== 3 && up !== 4) ? 'concrete' : null;
}

const inHatch = (hatches, gx, gz) => hatches.some((h) => gx >= h.hx0 && gx <= h.hx1 && gz >= h.hz0 && gz <= h.hz1);

// Shell rows one can stand on, from the bottom up: the floor slab and every level.
export const floorRows = (b) => [0, ...b.vox.levels.map((l) => l.k)];

// Window bands: a run of open cells every WIN_PITCH, corners kept solid. The axis the wall runs along, or null.
// Corner columns belong to both walls; WIN_MARGIN keeps them out of any band.
function windowAxis(v, gx, gz, k) {
  for (const [lo, hi] of v.windows || []) {
    if (k < lo || k > hi) continue;
    const alongZ = gx === v.gx0 || gx === v.gx0 + v.nx - 1; // wall running along z
    const c = alongZ ? gz - v.gz0 : gx - v.gx0;
    const n = alongZ ? v.nz : v.nx;
    if (c < WIN_MARGIN || c >= n - WIN_MARGIN) continue;
    if ((c - WIN_MARGIN) % WIN_PITCH < WIN_WIDTH) return alongZ ? 'z' : 'x';
  }
  return null;
}

// Door gaps on their walls, above the floor slab.
function inDoor(v, gx, gz, k) {
  if (k > DOOR_HEIGHT_K) return false;
  for (const d of v.doors || [v.door]) {
    const onWall = d.axis === 'z'
      ? gz === (d.side > 0 ? v.gz0 + v.nz - 1 : v.gz0)
      : gx === (d.side > 0 ? v.gx0 + v.nx - 1 : v.gx0);
    if (!onWall) continue;
    const c = d.axis === 'z' ? gx : gz;
    if (c >= d.c0 && c <= d.c1) return true;
  }
  return false;
}

// Is this cell a window gap of the building? The axis its wall runs along ('x' | 'z'), or null.
export const windowCell = (b, gx, gy, gz) => (!b.vox.plan && perimeterColumn(b, gx, gz) ? windowAxis(b.vox, gx, gz, gy - b.vox.baseVy) : null);
// Is it in a doorway?
export const doorCell = (b, gx, gy, gz) => gy > b.vox.baseVy && !b.vox.plan && inDoor(b.vox, gx, gz, gy - b.vox.baseVy);

// Material of the building shell at a global cell: 'earth' (floor slab),
// 'wood' (walls/roof/upper-storey floor), or null (outside / hollow interior /
// door gap / window opening / ladder hatch).
export function buildingMaterialAt(b, gx, gy, gz) {
  const v = b.vox;
  if (gx < v.gx0 || gz < v.gz0 || gx >= v.gx0 + v.nx || gz >= v.gz0 + v.nz) return null;
  const k = gy - v.baseVy;
  if (k < 0 || k >= v.ny) return null;
  if (v.plan) return planned(v, gx, gz, k);
  if (k === 0) return 'earth'; // floor slab
  if (k === v.ny - 1) return inHatch(v.roofHatches, gx, gz) ? null : 'wood'; // roof slab
  const perimeter = gx === v.gx0 || gx === v.gx0 + v.nx - 1 || gz === v.gz0 || gz === v.gz0 + v.nz - 1;
  if (!perimeter) {
    // the floors of the upper levels, minus the ladder hatches
    for (const l of v.levels) if (k === l.k && !inHatch(l.hatches, gx, gz)) return 'wood';
    if (v.inner && innerWall(v, gx, gz, k)) return 'wood'; // the walls between the rooms
    return null; // hollow interior
  }
  if (windowAxis(v, gx, gz, k) || inDoor(v, gx, gz, k)) return null;
  return v.wall || 'wood';
}

// Inner walls (b.vox.inner): rectangles of whole columns, [gx0, gz0, gx1, gz1, top?] inclusive,
// from the floor to the ceiling or up to row `top` (a shop shelf); a doorway is where none is. Resolved to a mask once per building.
const innerCache = new WeakMap();
function innerWall(v, gx, gz, k) {
  let m = innerCache.get(v);
  if (!m) {
    m = new Uint8Array(v.nx * v.nz); // the highest row of the wall in each column, 0 for none
    for (const [x0, z0, x1, z1, top = 254] of v.inner) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) m[(z - v.gz0) * v.nx + x - v.gx0] = top;
    innerCache.set(v, m);
  }
  return k <= m[(gz - v.gz0) * v.nx + gx - v.gx0];
}

// Is (gx,gz) one of the shell's WALL columns — the ring the building's walls
// (and their door/window gaps) live in? Costed routes care: inside the ring a
// body can slide along a wall, but a wall column is the wall LINE itself, and
// there is nothing to slide along when squeezing through a gap in it.
export function perimeterColumn(b, gx, gz) {
  const v = b?.vox;
  if (!v) return false;
  if (gx < v.gx0 || gz < v.gz0 || gx >= v.gx0 + v.nx || gz >= v.gz0 + v.nz) return false;
  return gx === v.gx0 || gx === v.gx0 + v.nx - 1 || gz === v.gz0 || gz === v.gz0 + v.nz - 1;
}

// Is (gx,gz) a perimeter column of a windowed building whose opening sits ABOVE
// body height — a firing port rather than a way through? A doorway gap (clear
// at body height) and a plain wall (no opening at all) both answer false.
// The pathfinder asks this to price such a column as the full wall it really
// is: its cost model reads the span from step height up, which a window would
// otherwise make look like a half-price breach.
// `row` is the floor one stands on: the ports of an upper storey count from there.
export function windowWallColumn(b, gx, gz, row = 0) {
  const v = b?.vox;
  if (!v?.windows) return false;
  if (!perimeterColumn(b, gx, gz)) return false;
  let open = false;
  for (const [lo, hi] of v.windows) {
    if (lo < row || lo > row + WIN_HEAD_K) continue;
    for (let k = lo; k <= hi && !open; k++) open = !buildingMaterialAt(b, gx, v.baseVy + k, gz);
  }
  if (!open) return false;
  for (let k = row + 1; k <= row + BODY_K; k++) if (buildingMaterialAt(b, gx, v.baseVy + k, gz)) return true;
  return false;
}

// ---- voxel context: pure adapter so shared code stays side-free ----
// vctx = { buildings:[], seed, destroyed:Set, health:Map, terrain? } + a footprint bucket
// index. `destroyed` and `health` (damaged blocks) are held by reference — callers mutate them in place and never
// replace them: smooth.js listens to both. With `hp` the health is hit points, else the fraction that is sent.
// `paintList` and `lanes` are the lists the cover of the columns (`paint`) was made from (covers.js).
// `slabs` is the outline of the pavements on it (slabs.js), null without any.
// `terrain` is the optional per-map terrain modifier (see terrainHeight).

const BUCKET = 32; // cells per bucket side (16 m)
const bucketKey = (bx, bz) => bx * 131071 + bz; // a number: every collision test asks, and a string each time was a tenth of the tick

// What covers the ground where it is not grass (layout.paint: [x0, z0, x1, z1, kind] in metres,
// later ones over earlier ones), resolved to columns.
export function paintCells(list) {
  const m = new Map();
  for (const [x0, z0, x1, z1, kind] of list || []) {
    for (let gx = Math.floor(x0 / V); gx < Math.ceil(x1 / V); gx++) for (let gz = Math.floor(z0 / V); gz < Math.ceil(z1 / V); gz++) m.set(gx * 131071 + gz, kind);
  }
  return m;
}

// Lanes that bend are sent as lines with a width (layout.lanes: { kind, w, walk, p: [[x, z], ...] })
// and become columns here: every column whose middle is within half the width of the line. All the
// pavements (`walk` metres on each side) first, the lanes over them; what stands in `m` already
// (layout.paint) stays on top. The picture on them is worked out in covers.js, with the same strokes.
export function paintLanes(m, lanes) {
  const under = new Map();
  const band = (l, r, kind) => {
    for (let i = 1; i < l.p.length; i++) {
      const [ax, az] = l.p[i - 1], [bx, bz] = l.p[i], dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1;
      const gx0 = Math.floor((Math.min(ax, bx) - r) / V), gx1 = Math.floor((Math.max(ax, bx) + r) / V);
      for (let gx = gx0; gx <= gx1; gx++) {
        // only the rows the stretch passes in this column: a road across the map is long
        const x = (gx + 0.5) * V;
        let z0 = Math.min(az, bz), z1 = Math.max(az, bz);
        if (Math.abs(dx) > 1e-6) { const s = (dz / dx), c = az + s * (x - ax), w = r * Math.hypot(1, s); z0 = Math.max(z0, c - w) - r; z1 = Math.min(z1, c + w) + r; if (z0 > z1) continue; } else { z0 -= r; z1 += r; }
        for (let gz = Math.floor(z0 / V); gz <= Math.floor(z1 / V); gz++) {
          const z = (gz + 0.5) * V, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len));
          if ((x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2 <= r * r) under.set(gx * 131071 + gz, kind);
        }
      }
    }
  };
  for (const l of lanes || []) if (l.walk) band(l, l.w / 2 + l.walk, 'paving');
  for (const l of lanes || []) if (l.kind !== 'line') band(l, l.w / 2, l.kind);
  for (const l of lanes || []) if (l.kind === 'line') band(l, l.w / 2, l.kind);
  for (const [k, kind] of m) under.set(k, kind);
  return under;
}

export function makeVoxContext({ buildings, seed, destroyed, health = new Map(), hp = false, terrain, paint, lanes }) {
  const list = Array.isArray(buildings) ? buildings : Object.values(buildings);
  const buckets = new Map();
  for (const b of list) {
    const v = b.vox;
    const bx0 = Math.floor(v.gx0 / BUCKET), bx1 = Math.floor((v.gx0 + v.nx - 1) / BUCKET);
    const bz0 = Math.floor(v.gz0 / BUCKET), bz1 = Math.floor((v.gz0 + v.nz - 1) / BUCKET);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let bz = bz0; bz <= bz1; bz++) {
        const bk = bucketKey(bx, bz);
        let arr = buckets.get(bk);
        if (!arr) buckets.set(bk, (arr = []));
        arr.push(b);
      }
    }
  }
  const vctx = { buildings: list, seed, destroyed, health, terrain, buckets, glass: makeGlass(), paintList: paint, lanes, slabs: slabsOf(paint, lanes), ...(paint || lanes ? { paint: lanes ? paintLanes(paintCells(paint), lanes) : paintCells(paint) } : {}) };
  makeSmooth(vctx, hp);
  return vctx;
}

// The building whose footprint claims column (gx,gz), or null.
export function buildingAtCell(vctx, gx, gz) {
  const arr = vctx.buckets.get(bucketKey(Math.floor(gx / BUCKET), Math.floor(gz / BUCKET)));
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
  const tVy = Math.floor(rawHeight(vctx, gx, gz) / V);
  const topVy = b ? Math.max(tVy, b.vox.baseVy + b.vox.ny - 1) : tVy;
  const cover = vctx.paint?.get(gx * 131071 + gz) || null; // the kind of layout.paint on it
  return { b, tVy, topVy, botVy: BEDROCK_VY, cover };
}

// Open ground: the top voxel is what covers it, earth below.
const groundAt = (ci, gy) => (gy === ci.tVy ? groundMaterial(ci.cover) : 'earth');

// Material at a cell given its (precomputed) columnInfo. Inside a footprint the
// terrain is flattened: filled up to baseVy−1, hollow above — no noise poking
// through interiors, no gaps under floors on slopes.
export function columnMaterialAt(ci, gx, gy, gz) {
  if (ci.b) {
    const m = buildingMaterialAt(ci.b, gx, gy, gz);
    if (m) return m;
    const v = ci.b.vox;
    if (gy < v.baseVy) return 'earth';
    // over a buried building the ground goes on, except for the shafts down to it
    if (v.plan && v.buried && gy >= v.baseVy + v.ny) { // stairs out to the surface
      const step = stairAt(v, gx, gz, gy - v.baseVy);
      if (step !== null) return step ? 'concrete' : null;
    }
    return v.buried && gy >= v.baseVy + v.ny && gy <= ci.tVy && !inHatch(v.roofHatches, gx, gz) ? groundAt(ci, gy) : null;
  }
  return gy <= ci.tVy ? groundAt(ci, gy) : null;
}

// May the ground be smooth here (smooth.js)? Open ground, the earth under a house and that over a buried building;
// every voxel of a building stays straight, and so does the ground round its shafts.
export function isGround(ci, gx, gy, gz) {
  if (!ci.b) return true;
  const v = ci.b.vox;
  if (gy < v.baseVy) return true;
  if (!v.buried || gy < v.baseVy + v.ny || inHatch(v.roofHatches, gx, gz)) return false;
  return !v.plan || planOf(v).from[(gz - v.gz0) * v.nx + gx - v.gx0] < 0;
}

export function voxelMaterialAt(vctx, gx, gy, gz) {
  return columnMaterialAt(columnInfo(vctx, gx, gz), gx, gy, gz);
}

// What one stands on at (x,z) under the open sky: a slab of paving, or the material of the highest voxel still
// there (a roof counts as the top too), null at the bottom of the world.
export function topMaterialAt(vctx, x, z) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V), ci = columnInfo(vctx, gx, gz);
  for (let gy = ci.topVy; gy > ci.botVy; gy--) if (columnSolid(vctx, ci, gx, gy, gz)) return gy === ci.tVy && slabIn(vctx, ci, gx, gz) ? 'paving' : columnMaterialAt(ci, gx, gy, gz);
  return null;
}

export function solidVoxel(vctx, gx, gy, gz) {
  if (voxelMaterialAt(vctx, gx, gy, gz) === null) return false;
  return !vctx.destroyed.has(vkey(gx, gy, gz));
}

function columnSolid(vctx, ci, gx, gy, gz) {
  if (columnMaterialAt(ci, gx, gy, gz) === null) return false;
  return !vctx.destroyed.has(vkey(gx, gy, gz));
}

// The same for a building with a plan, where the height is exact: its floors are level and its
// stairs are climbed step by step. One voxel with clear air above is a step, not a wall. What
// is buried does not stand in the way of anybody on the surface (no `y`).
function planBlocked(vctx, v, gx, gz, bodyK, y) {
  const feet = y === undefined ? (v.buried ? Infinity : 1) : Math.round(y / V) - v.baseVy;
  if (feet > (v.buried ? v.surfaceVy - v.baseVy : v.ny - 1)) return false;
  const ci = columnInfo(vctx, gx, gz);
  let step = false;
  for (let k = 0; k < bodyK; k++) {
    if (!columnSolid(vctx, ci, gx, v.baseVy + feet + k, gz)) continue;
    if (k) return true;
    step = true;
  }
  return step && columnSolid(vctx, ci, gx, v.baseVy + feet + bodyK, gz);
}

// 2D wall-collision test (mirror of the old per-building semantics): only a
// building's wall voxels at body height block horizontal movement — terrain
// steps are handled by support-height glue, trees/structures by the caller.
// `y` (the height of the feet) picks the storey. Without it, and anywhere within two rows
// of the building's own floor, it is the ground floor's rows that count: a body outside may
// stand a step lower or higher than the floor inside.
export function buildingBlockedAt(vctx, x, z, bodyK = BODY_K, y = undefined) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const b = buildingAtCell(vctx, gx, gz);
  if (!b) return false;
  const v = b.vox;
  if (v.plan) return planBlocked(vctx, v, gx, gz, bodyK, y);
  let from = 1;
  if (y !== undefined) {
    const feet = Math.round(y / V) - v.baseVy;
    if (feet >= v.ny) return false; // on the roof, or in the open above a buried one
    if (feet + bodyK <= 0) { // in a tunnel underneath: the earth itself is the wall
      for (let k = 0; k < bodyK; k++) if (!vctx.destroyed.has(vkey(gx, v.baseVy + feet + k, gz))) return true;
      return false;
    }
    if (feet > 2) from = feet;
  }
  const topK = Math.min(from + bodyK - 1, v.ny - 1);
  for (let k = from; k <= topK; k++) {
    const gy = v.baseVy + k;
    if (buildingMaterialAt(b, gx, gy, gz) && !vctx.destroyed.has(vkey(gx, gy, gz))) return true;
  }
  return false;
}

// The height of the ground on top of a solid block (smooth.js), without a slab. What belongs to a building
// is straight, and so is what has another block on it.
function heightOn(vctx, ci, gx, gy, gz, x, z) {
  const block = (gy + 1) * V;
  if (vctx.smooth.off || !isGround(ci, gx, gy, gz)) return block;
  const top = gy === ci.tVy;
  if (top && slabTop(vctx, ci, x, z)) return openHeight(vctx, x, z); // it carries, though the block under it is worn
  if (!touchedAt(vctx, gx, gz)) return top ? openHeight(vctx, x, z) : block;
  if (columnSolid(vctx, ci, gx, gy + 1, gz)) return block;
  // under a floor that is gone the earth ends flat, as drawn
  return surfaceOver(vctx, x, z, block, !isGround(ci, gx, gy + 1, gz) ? 0 : top ? Math.max(0.25, openHeight(vctx, x, z) - block) : 0.25);
}

// World-Y top of the highest solid voxel at column (x,z). Bedrock floor at the
// dig cap guarantees a finite result.
export function surfaceY(vctx, x, z) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const ci = columnInfo(vctx, gx, gz);
  for (let gy = ci.topVy; gy > ci.botVy; gy--) {
    if (columnSolid(vctx, ci, gx, gy, gz)) return heightOn(vctx, ci, gx, gy, gz, x, z) + (gy === ci.tVy ? slabTop(vctx, ci, x, z) : 0);
  }
  return (ci.botVy + 1) * V;
}

// Ground-LEVEL standing height: the support at undisturbed-terrain height, so
// columns inside a building resolve to the FLOOR slab, never the roof (surfaceY
// would return the roof top there). Use for spawning/grounding entities and for
// placing structures; digs below still lower it.
export function groundSupportY(vctx, x, z) {
  const top = (Math.floor(rawHeight(vctx, Math.floor(x / V), Math.floor(z / V)) / V) + 1) * V;
  return supportY(vctx, x, z, (vctx.smooth.off ? top : Math.max(top, openHeight(vctx, x, z))) + 0.6);
}
// The same as a multiple of V, for whoever counts blocks.
export const blockGroundY = (vctx, x, z) => blockSupportY(vctx, x, z, (Math.floor(rawHeight(vctx, Math.floor(x / V), Math.floor(z / V)) / V) + 1) * V + 0.6);

// Where a thing of that size stands on the ground: at the lowest of its corners, so that nothing floats on a slope.
// Its middle alone decides in a house and in a hole: one dug beside it must not pull it down.
export function standsAt(vctx, x, z, half) {
  let y = groundSupportY(vctx, x, z);
  if (vctx.smooth.off || buildingAtCell(vctx, Math.floor(x / V), Math.floor(z / V))) return y;
  for (const i of [-half, half]) for (const j of [-half, half]) {
    const gx = Math.floor((x + i) / V), gz = Math.floor((z + j) / V);
    if (!touchedAt(vctx, gx, gz) && !buildingAtCell(vctx, gx, gz)) y = Math.min(y, openHeight(vctx, x + i, z + j));
  }
  return y;
}

// The base of a structure without a `y` of its own, on both sides: standsAt, kept until somebody digs.
export function groundOf(vctx, s) {
  const S = vctx.smooth, kept = (S.stands ||= new WeakMap()), k = kept.get(s);
  if (k && k.version === S.version && k.x === s.x && k.z === s.z && k.off === S.off) return k.y;
  const y = standsAt(vctx, s.x, s.z, structHalf(s.type));
  kept.set(s, { version: S.version, x: s.x, z: s.z, off: S.off, y });
  return y;
}

// Is the point inside of a block of a building or of the smooth ground?
export function solidPoint(vctx, x, y, z) {
  const gx = Math.floor(x / V), gy = Math.floor(y / V), gz = Math.floor(z / V), ci = columnInfo(vctx, gx, gz);
  if (vctx.smooth.off || !isGround(ci, gx, gy, gz)) return columnSolid(vctx, ci, gx, gy, gz);
  return gy <= ci.botVy || (y < openHeight(vctx, x, z) && fieldAt(vctx, x, y, z) > 0);
}

// How deep a point is in the smooth ground or a slab on it, < 0 outside. What belongs to a building does not count.
export function groundValue(vctx, x, y, z) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V), ci = columnInfo(vctx, gx, gz);
  if (!isGround(ci, gx, Math.floor(y / V), gz)) return -1;
  const f = fieldAt(vctx, x, y, z), slab = slabTop(vctx, ci, x, z);
  return slab ? Math.max(f, Math.min(openHeight(vctx, x, z) + slab - y, y - openHeight(vctx, x, z) + 0.05)) : f;
}

// Where something put down at (x,z) by a body standing at `y` goes: undefined for the ground,
// as ever, or the height of the upper (or underground) floor that body is on.
export function floorFor(vctx, body, x, z) {
  if (body.y === undefined || Math.abs(body.y - groundSupportY(vctx, body.x, body.z)) < 1.5) return undefined;
  const at = supportY(vctx, x, z, body.y + 0.6);
  return Math.abs(at - body.y) < 1 ? at : undefined;
}

// World-Y of the UNDERSIDE of the first solid voxel above the floor at (x,z) —
// the ceiling a lamp is screwed to. Returns null when the column is open to the
// sky within `maxUp` metres of the floor, which is what makes "you can only
// hang this indoors" a geometry test instead of a building-footprint test (a
// dug-out cave roof or an upper-storey slab both count).
// `from`: the floor to look up from, when it is not the one at ground level.
export function ceilingY(vctx, x, z, maxUp = 8, from = undefined) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const ci = columnInfo(vctx, gx, gz);
  const floor = from === undefined ? blockGroundY(vctx, x, z) : rowsY(vctx, x, from, z);
  const gyTop = Math.min(ci.topVy, Math.floor((floor + maxUp) / V));
  for (let gy = Math.floor((floor + 0.05) / V); gy <= gyTop; gy++) {
    if (columnSolid(vctx, ci, gx, gy, gz)) return undersideOf(vctx, ci, gx, gy, gz, x, z);
  }
  return null;
}
// That of a block, or of the earth there (smooth.js).
const undersideOf = (vctx, ci, gx, gy, gz, x, z) => (vctx.smooth.off || !isGround(ci, gx, gy, gz) ? gy * V : surfaceUnder(vctx, x, z, gy * V));

// The underside of the lowest block above a body with its feet at `y`, up to `to`, or null. Only one with air below
// it: whoever walks up a slope is in the earth for a moment, and that is no ceiling.
export function roofOver(vctx, x, z, y, to) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V), ci = columnInfo(vctx, gx, gz);
  let gy = Math.floor((rowsY(vctx, x, y, z) + V) / V), below = columnSolid(vctx, ci, gx, gy - 1, gz);
  for (; gy * V < to + V / 2; gy++) {
    const solid = columnSolid(vctx, ci, gx, gy, gz);
    if (solid && !below) { const roof = undersideOf(vctx, ci, gx, gy, gz, x, z); return roof < to ? roof : null; }
    below = solid;
  }
  return null;
}

// Like surfaceY but the first solid top ≤ maxY (landing/step-up support).
export function supportY(vctx, x, z, maxY) { return footing(vctx, x, z, maxY).y; }

// The same with the top of the block it is on: { block, y }. A slab counts for feet that are lower than itself.
export function footing(vctx, x, z, maxY) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const ci = columnInfo(vctx, gx, gz);
  for (let gy = Math.min(ci.topVy, Math.floor((maxY + V + 1e-3) / V) - 1); gy > ci.botVy; gy--) {
    if (!columnSolid(vctx, ci, gx, gy, gz)) continue;
    const y = heightOn(vctx, ci, gx, gy, gz, x, z), slab = gy === ci.tVy ? slabTop(vctx, ci, x, z) : 0;
    if (y <= maxY + 1e-3) return { block: (gy + 1) * V, y: y + slab };
  }
  return { block: (ci.botVy + 1) * V, y: (ci.botVy + 1) * V };
}

// The first top of a BLOCK ≤ maxY, a multiple of V: for the path search and all that counts rows.
export function blockSupportY(vctx, x, z, maxY) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  const ci = columnInfo(vctx, gx, gz);
  for (let gy = Math.min(ci.topVy, Math.floor((maxY + 1e-3) / V) - 1); gy > ci.botVy; gy--) if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V;
  return (ci.botVy + 1) * V;
}

// Rows of a body are counted from the top of the block under it, or whoever stands a little over or under it would
// reach into another row: the height of feet at `y` for whoever counts. On the ground it is exactly that top,
// in a jump as much higher as the feet are off the ground.
export function rowsY(vctx, x, y, z) {
  const f = footing(vctx, x, z, y + 0.02);
  return y - f.y > 1 ? y : y > f.y ? y - f.y + f.block : f.block;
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
  // beside the stairs out of a buried building there is earth, as hard as a wall
  const ci = v.plan && v.buried ? columnInfo(vctx, gx, gz) : null;
  const gyLo = Math.max(v.baseVy, Math.floor(yFeet / V));
  const gyHi = Math.min(ci ? v.surfaceVy : v.baseVy + v.ny - 1, Math.floor(yHead / V));
  for (let gy = gyLo; gy <= gyHi; gy++) {
    if (!(ci ? columnMaterialAt(ci, gx, gy, gz) : buildingMaterialAt(b, gx, gy, gz))) continue;
    if (vctx.destroyed.has(vkey(gx, gy, gz))) continue;
    const vb = gy * V, vt = (gy + 1) * V;
    if (vb < yHead && vt > yFeet) return true;
  }
  return false;
}

// March a ray through the grid (Amanatides–Woo DDA) and return the first solid
// voxel as { gx,gy,gz, vkey, material, x,y,z, dist } or null. x/y/z is the
// sample point inside the hit cell. `straight`: only what belongs to a building counts.
export function raycastVoxel(vctx, ox, oy, oz, dx, dy, dz, maxDist, straight = false) {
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
    if (columnSolid(vctx, ci, gx, gy, gz) && !(straight && isGround(ci, gx, gy, gz))) {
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

// Where a hand meets the world: a voxel of a building, or the smooth surface of the ground. The record of raycastVoxel
// and `ground`; there the cell is the standing block right behind the point, or the nearest to it, never an
// empty one, so that every blow takes something. Sight, bites and lights keep to the blocks (raycastVoxel).
const STRIDE = 0.1, BEHIND = 0.6, BELOW = 2.2; // m a blow reaches behind the surface for its block, and one that goes down
export function raycastGround(vctx, ox, oy, oz, dx, dy, dz, maxDist) {
  const wall = raycastVoxel(vctx, ox, oy, oz, dx, dy, dz, maxDist, true), len = Math.hypot(dx, dy, dz) || 1, ux = dx / len, uy = dy / len, uz = dz / len;
  const reach = wall ? wall.dist : maxDist;
  const inside = (t) => {
    const x = ox + ux * t, y = oy + uy * t, z = oz + uz * t;
    if (y > openHeight(vctx, x, z) + 1e-6) return false;
    const gx = Math.floor(x / V), gy = Math.floor(y / V), gz = Math.floor(z / V);
    return isGround(columnInfo(vctx, gx, gz), gx, gy, gz) && fieldAt(vctx, x, y, z) >= 0;
  };
  let lo = 0, hi = 0;
  while (!inside(hi)) { if (hi >= reach) return wall && { ...wall, ground: false }; lo = hi; hi = Math.min(reach, hi + STRIDE); }
  while (hi - lo > 0.002) { const m = (lo + hi) / 2; if (inside(m)) hi = m; else lo = m; }
  const x = ox + ux * hi, y = oy + uy * hi, z = oz + uz * hi, at = [x, y, z].map((v) => Math.floor(v / V - 0.5));
  // the block one strikes at, if it is right behind the surface: the nearest alone would lead every other blow into
  // the wall of the hole, and one got down half as fast as with blocks. Down it counts even where the round wall of a
  // narrow shaft lies over it: one sinks by the blocks under one's feet
  const ahead = raycastVoxel(vctx, ox, oy, oz, dx, dy, dz, hi + (uy < -0.7 ? BELOW : BEHIND));
  if (ahead && isGround(columnInfo(vctx, ahead.gx, ahead.gz), ahead.gx, ahead.gy, ahead.gz) && (ahead.dist > hi - V || ahead.dist === 0)) return { ...ahead, x, y, z, dist: hi, ground: true };
  let best = null, least = Infinity;
  for (let i = 0; i < 8; i++) {
    const gx = at[0] + (i & 1), gy = at[1] + ((i >> 1) & 1), gz = at[2] + (i >> 2), own = gx === Math.floor(x / V) && gz === Math.floor(z / V); // right on a corner the one below wins
    const d = ((gx + 0.5) * V - x) ** 2 + ((gy + 0.5) * V - y) ** 2 + ((gz + 0.5) * V - z) ** 2 - (own ? 1e-6 : 0);
    if (d >= least) continue;
    const ci = columnInfo(vctx, gx, gz);
    if (isGround(ci, gx, gy, gz) && columnSolid(vctx, ci, gx, gy, gz)) { least = d; best = { gx, gy, gz, vkey: vkey(gx, gy, gz), material: columnMaterialAt(ci, gx, gy, gz), x, y, z, dist: hi, ground: true }; }
  }
  return best;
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
