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
//   { pads: [{ x0, z0, x1, z1, y }] } with a hill: level ground at y under the houses, and a slope of PAD_SLOPE m round it.
//   { land }            a described landscape instead of all that (landHeight below).
//   { basins }          a hollow under every pond (below), on top of any of these.
//   { table: false }    no water table: only the basins hold water (shared/lakes.js).
export function terrainHeight(x, z, seed = 1337, mod) {
  const h = groundHeight(x, z, seed, mod);
  return mod?.basins ? basinHeight(x, z, h, mod.basins) : h;
}

// basins = [{ x, z, rx, rz, top, depth, bank }]: `top` the voxel row of the level ground around, `depth` metres
// in the middle. One voxel lower at the shore, so that a body steps out again, and nothing changes
// outside the ellipse. Counted from the middle of row `top`, not from the ground itself: that may lie
// right on the edge between two rows, and the shore would be two voxels high. Exact per column, and like
// landHeight only + - * / and Math.sqrt (server and browser). ROW is V of voxel.js, which imports this file.
// Without `bank` the bed is a bowl. With it there is a shelf of one row at the shore, then it goes down `bank`
// metres per metre, and is flat from `depth` on. Not more than 0.9, or rounding makes steps of two rows.
const ROW = 0.5;
function basinHeight(x, z, h, basins) {
  for (const b of basins) {
    const u = (x - b.x) / b.rx, v = (z - b.z) / b.rz, q = u * u + v * v;
    if (q >= 1) continue;
    const below = b.bank ? Math.min(b.depth - ROW, b.bank * Math.max(0, (1 - Math.sqrt(q)) * Math.min(b.rx, b.rz) - ROW)) : (b.depth - ROW) * (1 - q);
    return (b.top + 0.5) * ROW - ROW - below;
  }
  return h;
}

function groundHeight(x, z, seed, mod) {
  if (mod?.land) return gridHeight(x, z, seed, mod.land);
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
  if (mod?.pads) { // as the roads in landHeight: the nearer one is, the harder it pulls
    let sum = 0, all = 0, most = 0;
    for (const p of mod.pads) {
      const dx = Math.max(0, p.x0 - x, x - p.x1), dz = Math.max(0, p.z0 - z, z - p.z1);
      if (dx >= PAD_SLOPE || dz >= PAD_SLOPE) continue;
      const d = far(dx, dz), k = ramp(1 - d / PAD_SLOPE);
      if (k <= 0) continue;
      const pull = k / ((d * d + 0.0025) * (d * d + 0.0025));
      sum += pull * p.y; all += pull;
      if (k > most) most = k;
    }
    if (all > 0) h += (sum / all - h) * most;
  }
  return h;
}

// ---- a described landscape: the map of Survival (shared/survivalLand.js draws them) ----
//   land = { base, amp, bounds: { x0, z0, x1, z1 },
//     ridge: { p: [[x, z], ...], w, h, gap: [x, z, r] },   w: from its line to its foot
//     hills: [{ x, z, rx, rz, h }], lakes: [{ x, z, rx, rz }],
//     pads: [{ x, z, r, y }],                               level ground under a place
//     roads: [{ p, w, y: [height per corner] }] }           level across, sloping along
// Metres. Server and browser work it out for themselves and have to agree to the voxel, hence only
// + - * / and Math.sqrt: Math.sin, Math.exp and even Math.hypot may differ between two of them.

const PAD_OUT = 30, ROAD_OUT = 14, VERGE = 2.5, GAP_OUT = 34; // m a pad, a road and the gap take to become the land around
const LAKE = { DEPTH: 5, BANK: 0.5 }; // m under the water table, and metres down per metre from the shore
const PAD_SLOPE = 8; // m, round the houses of the horde hill
const far = (dx, dz) => Math.sqrt(dx * dx + dz * dz);
const ramp = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : smooth(t));
// How far along the stretch a-b the point nearest to (x, z) lies, 0 to 1.
const along = (x, z, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz, t = l ? ((x - a[0]) * dx + (z - a[1]) * dz) / l : 0;
  return t < 0 ? 0 : t > 1 ? 1 : t;
};

// Every stretch of every road on its own.
const stretchesOf = (land) => land.roads.flatMap((r) => r.p.slice(1).map((b, i) => ({ a: r.p[i], b, ya: r.y[i], yb: r.y[i + 1], flat: r.w / 2 + VERGE })));

// `near`: the stretches that may reach (x, z), all of them if one does not know better.
export function landHeight(x, z, seed, land, near = stretchesOf(land)) {
  const s = TERRAIN.SCALE;
  const n = 0.65 * valueNoise(x / s, z / s, seed) + 0.35 * valueNoise(x / (s * 0.45) + 11.7, z / (s * 0.45) - 4.3, seed ^ 0x5bd1e995);
  let h = land.base + (n - 0.5) * land.amp;
  const { ridge } = land;
  if (ridge) {
    let d = Infinity;
    for (let i = 1; i < ridge.p.length; i++) {
      const a = ridge.p[i - 1], b = ridge.p[i], t = along(x, z, a, b);
      d = Math.min(d, far(x - a[0] - (b[0] - a[0]) * t, z - a[1] - (b[1] - a[1]) * t));
    }
    if (d < ridge.w) h += ridge.h * ramp(1 - d / ridge.w) * ramp((far(x - ridge.gap[0], z - ridge.gap[1]) - ridge.gap[2]) / GAP_OUT);
  }
  for (const o of land.hills) h += o.h * ramp(1 - far((x - o.x) / o.rx, (z - o.z) / o.rz));
  for (const o of land.pads) { // level a little past r: the grid below reads 2 m around
    const k = ramp(1 - (far(x - o.x, z - o.z) - o.r - 3) / PAD_OUT); if (k > 0) h = k === 1 ? o.y : h + (o.y - h) * k;
  }
  // Roads: every stretch pulls the ground to its own height, the nearer the harder. One at a time
  // there would be a step wherever another one becomes the nearest.
  let sum = 0, all = 0, most = 0;
  for (const { a, b, ya, yb, flat } of near) {
    const reach = flat + ROAD_OUT;
    if ((x < a[0] - reach && x < b[0] - reach) || (x > a[0] + reach && x > b[0] + reach) || (z < a[1] - reach && z < b[1] - reach) || (z > a[1] + reach && z > b[1] + reach)) continue;
    const t = along(x, z, a, b), d = far(x - a[0] - (b[0] - a[0]) * t, z - a[1] - (b[1] - a[1]) * t), k = ramp(1 - (d - flat) / ROAD_OUT);
    if (k <= 0) continue;
    const pull = k / ((d * d + 0.25) * (d * d + 0.25));
    sum += pull * (ya + (yb - ya) * t); all += pull;
    if (k > most) most = k;
  }
  if (all > 0) h += (sum / all - h) * most;
  for (const o of land.lakes) {
    const q = far((x - o.x) / o.rx, (z - o.z) / o.rz);
    if (q < 1) h = -2 - Math.min(LAKE.DEPTH, LAKE.BANK * (1 - q) * Math.min(o.rx, o.rz)); else if (q < 1.4) h = -2 + (h + 2) * ramp((q - 1) / 0.4);
  }
  return h;
}

// It is asked for every column over and over: worked out once on a grid of 2 m, straight lines in between.
const GRID = 2, OVER = 120; // m, m past the edge of the map
const grids = new WeakMap();
let last = null;
function gridOf(land, seed) {
  if (last && last.land === land && last.seed === seed) return last;
  let g = grids.get(land);
  if (!g || g.seed !== seed) {
    const { x0, z0, x1, z1 } = land.bounds, nx = Math.ceil((x1 - x0 + 2 * OVER) / GRID) + 1, nz = Math.ceil((z1 - z0 + 2 * OVER) / GRID) + 1;
    g = { land, seed, x0: x0 - OVER, z0: z0 - OVER, nx, nz, h: new Float32Array(nx * nz) };
    const list = stretchesOf(land), B = 16; // points to a side of a block; each only looks at the roads close to it
    for (let bj = 0; bj < nz; bj += B) for (let bi = 0; bi < nx; bi += B) {
      const ax = g.x0 + bi * GRID, az = g.z0 + bj * GRID, bx = ax + B * GRID, bz = az + B * GRID;
      const near = list.filter(({ a, b, flat }) => { const r = flat + ROAD_OUT; return Math.min(a[0], b[0]) - r < bx && Math.max(a[0], b[0]) + r > ax && Math.min(a[1], b[1]) - r < bz && Math.max(a[1], b[1]) + r > az; });
      for (let j = bj; j < Math.min(nz, bj + B); j++) for (let i = bi; i < Math.min(nx, bi + B); i++) g.h[j * nx + i] = landHeight(g.x0 + i * GRID, g.z0 + j * GRID, seed, land, near);
    }
    grids.set(land, g);
  }
  return (last = g);
}
function gridHeight(x, z, seed, land) {
  const g = gridOf(land, seed), u = (x - g.x0) / GRID, v = (z - g.z0) / GRID;
  if (!(u >= 0 && v >= 0 && u < g.nx - 1 && v < g.nz - 1)) return landHeight(x, z, seed, land);
  const i = Math.floor(u), j = Math.floor(v), k = j * g.nx + i, fx = u - i, fz = v - j, { h, nx } = g;
  const a = h[k] + (h[k + 1] - h[k]) * fx, b = h[k + nx] + (h[k + nx + 1] - h[k + nx]) * fx;
  return a + (b - a) * fz;
}
