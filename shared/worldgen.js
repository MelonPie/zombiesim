// Deterministic world generation from an integer seed. Pure data output so the
// server (authoritative) and client (rendering) produce identical layouts.

import { WORLD, VOXEL, STRUCTURES, LADDER } from './constants.js';
import { CONTAINER_TYPES } from './items.js';
import { HOME } from './homeplan.js';
import { computeBuildingVox, vkey, floorRows, surfaceVyTerrain } from './voxel.js';
import { parkCars, carContainer, carFits, CAR } from './cars.js';
import { generateTown } from './town.js';
import { drawCountry } from './country.js';

const snap = (v) => Math.round(v / VOXEL) * VOXEL;

// mulberry32 seeded PRNG.
export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STREET_NAMES = [
  'Hauptstraße', 'Bahnhofstraße', 'Lindenweg', 'Marktplatz', 'Schulstraße',
  'Gartenweg', 'Kirchgasse', 'Mühlenweg', 'Ringstraße', 'Bergstraße',
];
const BUILDING_NAMES = [
  'Wohnhaus', 'Apotheke', 'Bäckerei', 'Rathaus', 'Metzgerei', 'Supermarkt',
  'Schule', 'Kneipe', 'Werkstatt', 'Lagerhaus', 'Arztpraxis', 'Bank',
];
const CITY_NAMES = ['Kleindorf', 'Mittelstadt', 'Großstadt'];

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}
function range(rng, min, max) {
  return min + rng() * (max - min);
}
function rangeInt(rng, min, max) {
  return Math.floor(range(rng, min, max + 1));
}

function genContainers(rng, building, count) {
  const containers = [];
  const halfW = building.size.w / 2 - 0.8;
  const halfD = building.size.d / 2 - 0.8;
  for (let i = 0; i < count; i++) {
    containers.push({
      id: `${building.id}:c${i}`,
      type: pick(rng, CONTAINER_TYPES),
      // local position within the building footprint (building is axis-aligned)
      lx: range(rng, -halfW, halfW),
      lz: range(rng, -halfD, halfD),
      searched: false,
    });
  }
  return containers;
}

function genBuilding(rng, id, cityId, x, z, seed) {
  // snap footprint + position to the voxel grid so voxelization is exact
  const w = snap(range(rng, 8, 14));
  const d = snap(range(rng, 7, 12));
  const floors = rangeInt(rng, 1, 2);
  const px = snap(x);
  const pz = snap(z);
  const building = {
    id,
    cityId,
    name: pick(rng, BUILDING_NAMES),
    street: pick(rng, STREET_NAMES),
    pos: { x: px, z: pz },
    size: { w, d },
    floors,
    height: snap(floors * 3 + 0.5),
    rot: pick(rng, [0, Math.PI / 2]),
    door: { lx: 0, lz: d / 2 }, // door centered on +z wall (local)
    safety: 'safe', // becomes 'unsafe' when zombies are present
    containers: [],
  };
  // resolve the shell to global voxel cells once; the floor row defines baseY
  building.vox = computeBuildingVox(building, seed);
  building.baseY = building.vox.baseVy * VOXEL;
  const containerCount = rangeInt(rng, 3, 6);
  building.containers = genContainers(rng, building, containerCount);
  return building;
}

function genCity(rng, cityId, name, centerX, centerZ, buildingCount, seed) {
  const buildings = [];
  // Grid-ish placement around the city center with jitter.
  const cols = Math.ceil(Math.sqrt(buildingCount));
  const spacing = 26;
  let idx = 0;
  for (let r = 0; r < cols && idx < buildingCount; r++) {
    for (let c = 0; c < cols && idx < buildingCount; c++) {
      const x = centerX + (c - cols / 2) * spacing + range(rng, -4, 4);
      const z = centerZ + (r - cols / 2) * spacing + range(rng, -4, 4);
      buildings.push(genBuilding(rng, `${cityId}-b${idx}`, cityId, x, z, seed));
      idx++;
    }
  }
  return { id: cityId, name, center: { x: centerX, z: centerZ }, buildings };
}

// Generates the full static world layout (cities + buildings + containers).
export function generateWorld(seed = WORLD.SEED_DEFAULT) {
  const rng = makeRng(seed);
  const sizes = [
    ['city0', CITY_NAMES[0], WORLD.CITY_SIZES.small],
    ['city1', CITY_NAMES[1], WORLD.CITY_SIZES.medium],
    ['city2', CITY_NAMES[2], WORLD.CITY_SIZES.large],
  ];
  const positions = [
    { x: 0, z: 0 },
    { x: WORLD.CITY_GAP, z: WORLD.CITY_GAP * 0.4 },
    { x: WORLD.CITY_GAP * 0.5, z: WORLD.CITY_GAP * 1.3 },
  ];
  const cities = sizes.map(([id, name, count], i) =>
    genCity(rng, id, name, positions[i].x, positions[i].z, count, seed)
  );

  // Flatten building list for quick lookup.
  const buildings = {};
  for (const city of cities) {
    for (const b of city.buildings) buildings[b.id] = b;
  }
  parkCars(makeRng((seed ^ 0xca75) >>> 0), buildings, seed, undefined);

  return { seed, mode: 'survival', cities, buildings };
}

// ---- Horde arena (the /llmzombie wave-survival map) ----
// One big fortress on a central hill, open land around it, zombies spawn on a
// ring far out. Deterministic from the seed like generateWorld; the extra
// `terrain`/`trees` fields ride along in netLayout so the client's voxel
// context reproduces the same ground.

// Headroom of each fortress storey (m). computeBuildingVox splits the shell in
// half, so both storeys get this; it must stay a multiple of VOXEL and leave
// the halves even (see the height expression below).
const STOREY_HEADROOM = 3;

function genFortress(rng, seed, terrain) {
  const size = 22; // footprint edge (m) — much bigger than genBuilding's max 14
  // The upper storey: a slab across the whole footprint with two 1 x 1.5 m
  // hatches, each with a ladder standing in it (report znlke). Local metres,
  // and everything lands on the 0.5 m grid so a hatch is exactly 2x3 cells.
  // The hatches sit in diagonally opposite corners — north-west and south-east
  // — so the top floor has two access points and losing one corner to the
  // horde does not cut the defenders off from it (report d7t9f).
  const hatches = [
    { x0: -size / 2 + 0.5, x1: -size / 2 + 1.5, z0: -6.5, z1: -5 },
    { x0: size / 2 - 1.5, x1: size / 2 - 0.5, z0: 5, z1: 6.5 },
  ];
  const building = {
    id: 'arena-b0',
    cityId: 'arena',
    name: 'Festung',
    street: 'Hügelplatz',
    pos: { x: 0, z: 0 },
    size: { w: size, d: size },
    floors: 2,
    // Shell height = 2 storeys x (headroom + its 0.5 m slab) + the roof slab.
    // 3 m of headroom per storey, one voxel more than the 2.5 m it shipped with
    // (report zgbd9: the ceiling felt one block too low from inside).
    height: snap(2 * (STOREY_HEADROOM + VOXEL) + VOXEL),
    rot: 0,
    // one door centered on each wall so zombies always have a way in
    doors: [
      { axis: 'z', side: 1 }, { axis: 'z', side: -1 },
      { axis: 'x', side: 1 }, { axis: 'x', side: -1 },
    ],
    door: { lx: 0, lz: size / 2 }, // legacy field (doorWorldPos)
    windows: true, // firing ports on both storeys (see WIN_* in voxel.js)
    upper: { hatches },
    // one ladder per hatch, flat against its wall; rot turns the rungs' face
    // (sin rot, cos rot) inwards, so +x off the west wall and -x off the east
    ladders: [
      { lx: -size / 2 + 0.75, lz: -5.75, rot: Math.PI / 2 },
      { lx: size / 2 - 0.75, lz: 5.75, rot: -Math.PI / 2 },
    ],
    safety: 'safe',
    containers: [],
  };
  building.vox = computeBuildingVox(building, seed, terrain);
  building.baseY = building.vox.baseVy * VOXEL;
  building.containers = genContainers(rng, building, 8);
  return building;
}

// Ladder structures for every building that declares one (`b.ladders`, or the
// legacy single `b.ladder`): a walk-through, climbable structure standing in an
// upper-storey hatch. Its height reaches TOP_MARGIN above the storey floor so a
// climber can step off onto it.
export function buildingLadderStructures(buildings) {
  const list = Array.isArray(buildings) ? buildings : Object.values(buildings || {});
  const out = [];
  for (const b of list) {
    const ladders = b.ladders || (b.ladder ? [b.ladder] : []);
    const v = b.vox;
    if (!ladders.length || (!v?.levels.length && !v?.roofHatches.length)) continue;
    const rows = floorRows(b);
    ladders.forEach((l, i) => {
      const p = localToWorld(b, l.lx, l.lz);
      // from floor `level` to the one above it; from the topmost, out through the roof
      const at = l.level || 0, from = v.baseVy + rows[at];
      // (`out`: straight out, whatever is in between)
      const to = !l.out && at + 1 < rows.length ? v.baseVy + rows[at + 1] : v.buried ? v.surfaceVy : v.baseVy + v.ny - 1;
      const rise = (to - from) * VOXEL;
      out.push({
        id: i === 0 ? `${b.id}:ladder` : `${b.id}:ladder${i}`,
        type: 'ladder', x: p.x, z: p.z, rot: l.rot || 0,
        h: rise + LADDER.TOP_MARGIN, hp: STRUCTURES.ladder.health, buildingId: b.id,
        ...(at || v.buried ? { y: (from + 1) * VOXEL } : {}), // the others stand on the ground
      });
    });
  }
  return out;
}

// Full horde-arena layout: same shape as generateWorld's output plus
// { mode, terrain, trees:false, spawnRing }.
export function generateHordeWorld(seed = WORLD.SEED_DEFAULT) {
  const rng = makeRng(seed ^ 0x51ab7e);
  // flat 16 m summit: the 22 m fortress footprint (corner radius ~15.6 m) sits
  // entirely on level ground, so its doors open flush onto the plateau; the
  // slope (16..34 m, 6 m drop) stays well under the auto-step height per cell
  const terrain = { hill: { x: 0, z: 0, r: 34, h: 6, flat: 16 }, sea: false };
  const fortress = genFortress(rng, seed, terrain);
  // wrecks on the slope, across it, between the doors: cover for whoever comes up the hill
  const crng = makeRng((seed ^ 0xca75) >>> 0);
  for (let i = 0; i < 8; i++) {
    if (crng() < 0.3) continue; // never in front of a door: they stand on the diagonals
    const a = Math.PI / 4 + Math.floor(i / 2) * (Math.PI / 2) + (i % 2 ? 0.33 : -0.33) + (crng() - 0.5) * 0.12, r = 21 + crng() * 7;
    const x = Math.sin(a) * r, z = Math.cos(a) * r, rot = a + Math.PI / 2 + (crng() - 0.5) * 0.5;
    if (!carFits(x, z, rot, { buildings: [fortress], cars: fortress.containers.filter((c) => c.car).map((c) => c.car) })) continue;
    fortress.containers.push(carContainer(fortress, i, x, z, rot, Math.floor(crng() * CAR.LOOKS), seed, terrain));
  }
  const cities = [
    { id: 'arena', name: 'Die Festung', center: { x: 0, z: 0 }, buildings: [fortress] },
  ];
  return {
    seed,
    mode: 'horde',
    terrain,
    trees: false,
    cities,
    buildings: { [fortress.id]: fortress },
    // Where waves come from. Well clear of the hill (r 34) so they walk up the
    // slope in view rather than appearing on the doorstep (report zmf1r).
    //
    // The ceiling is the pathfinder, not the terrain: findPath gives up beyond
    // MAX_DIST (70 m, server/path.js), measured from the zombie to its goal —
    // and a wave's goal is its faction's spot at the fortress wall, ~12 m out
    // from the centre. Ringing much wider than this would spawn zombies that
    // cannot path at all and just shuffle straight at the walls until they
    // come into range.
    spawnRing: { r: 72, count: 12 },
  };
}

// ---- Pathfinding debug level (the /pathdebug page) ----
// Deterministic courses on a flat plateau where a scripted zombie solves one
// challenge per scenario. Walls are placed `wall` structures (chewable, synced
// and rendered through the normal pipeline); doors are standalone door
// entities; the funnel uses a real voxel building so the doorway geometry
// matches the horde fortress exactly.

// Courses about getting from one floor to another; each can be walked by zombies or survivors.
export const FLOOR_SCENARIOS = ['ladder', 'down', 'levels', 'twoways', 'bridge', 'queue', 'bunker'];
export const PATHDEBUG_SCENARIOS = ['maze', 'breakwall', 'door', 'funnel', 'crawl', ...FLOOR_SCENARIOS];

// The building of a floor course. Rooms are 3 m high on slabs of one voxel (7 rows a storey).
// Hatches stand against the west (w) or east (e) wall and carry a ladder each.
const STOREY_ROWS = 7;
function floorCourse(scenario) {
  const hatch = { w: { x0: -7.5, x1: -6.5, z0: -5.5, z1: -4 }, e: { x0: 6.5, x1: 7.5, z0: 4, z1: 5.5 } };
  const ladder = { w: { lx: -7.25, lz: -4.75, rot: Math.PI / 2 }, e: { lx: 7.25, lz: 4.75, rot: -Math.PI / 2 } };
  const build = (storeys, sides, extra = {}) => ({
    floors: storeys, height: (storeys * STOREY_ROWS + 1) * VOXEL, doors: [{ axis: 'z', side: 1 }],
    levels: sides.slice(0, storeys - 1).map((s, i) => ({ k: (i + 1) * STOREY_ROWS, hatches: [...s].map((c) => hatch[c]) })),
    ladders: sides.flatMap((s, level) => [...s].map((c) => ({ ...ladder[c], level }))), ...extra,
  });
  const at = (x, z, floor) => ({ x, z, floor });
  switch (scenario) {
    case 'ladder': return { b: build(2, ['w']), spawn: at(5.25, 5.25, 0), goal: at(4.25, 4.25, 1) };
    case 'down': return { b: build(2, ['w']), spawn: at(4.25, 4.25, 1), goal: at(5.25, 5.25, 0) };
    case 'levels': return { b: build(4, ['w', 'e', 'w']), spawn: at(0.25, 4.25, 0), goal: at(5.25, 0.25, 3) };
    // the near ladder stands in a cage of walls, the other one is at the far end
    case 'twoways': return { b: build(2, ['we']), spawn: at(5.25, 1.25, 0), goal: at(3.25, 4.25, 1), cage: true };
    // up in the west, over the room, down in the east into a part that is walled off below
    case 'bridge': return { b: build(2, ['we']), spawn: at(-5.25, 5.25, 0), goal: at(5.25, 0.25, 0), split: true };
    case 'queue': return { b: build(2, ['w']), spawn: at(3.25, 4.25, 0), goal: at(4.25, 4.25, 1), walkers: 6 };
    case 'bunker': return {
      b: build(2, ['w', 'e'], { buried: true, doors: [], roofHatches: [hatch.e] }),
      spawn: at(-12.25, 0.25, 'surface'), goal: at(4.25, -4.25, 0),
    };
    default: return null;
  }
}

const cellCenter = (v) => Math.floor(v / VOXEL) * VOXEL + VOXEL / 2;

// Push wall-structure coordinates along an axis-aligned line. `step` matters:
// at 0.5 m the 0.35-half-extent walls overlap so much that chewing one down
// still leaves an impassable 0.3 m slit; at 1.0 m one destroyed wall opens a
// body-sized 1.3 m gap (and frees exactly one path-grid cell) while the intact
// line still blocks bodies (0.3 m slits between neighbours).
function wallLine(walls, x0, z0, x1, z1, step = 1.0) {
  const steps = Math.round(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)) / step);
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    walls.push({ x: cellCenter(x0 + (x1 - x0) * t), z: cellCenter(z0 + (z1 - z0) * t) });
  }
}

// Push wall-structure coordinates along an arc; the caller's angular range
// leaves the gaps. The step is finer than wallLine's 0.5 m because posts snap
// to cell centres: on a curve that rounds several samples onto the same cell,
// and a coarser step would round a corner into a diagonal leak.
function wallArc(walls, cx, cz, r, a0, a1, step = 0.4) {
  const steps = Math.max(1, Math.round((Math.abs(a1 - a0) * r) / step));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    walls.push({ x: cellCenter(cx + Math.cos(a) * r), z: cellCenter(cz + Math.sin(a) * r) });
  }
}

// A full ring with one `gap` m-wide opening centred on angle `gapAt`.
function wallRing(walls, cx, cz, r, gapAt, gap) {
  const half = gap / 2 / r; // half the gap, as an angle
  wallArc(walls, cx, cz, r, gapAt + half, gapAt + 2 * Math.PI - half);
}

// The maze course — three chained sections inside ONE sealed compound, west to
// east, so a single run exercises three different pathfinding regimes:
//   1. MAZE     a recursive-backtracker maze: tight corridors, dead ends,
//               backtracking. Its east wall is the divider to
//   2. HALL     a broad hall with staggered baffles: open floor where A*
//               should cut diagonals, forced into a wide S-curve. Its east
//               wall is the divider to
//   3. ROTUNDA  a semicircular apse holding two concentric ring corridors with
//               opposed gaps: two half-circle walks around curved corridors,
//               goal at the centre.
// Everything is on a 3 m pitch: 0.7 m-thick wall lines leave 2.3 m of free
// floor — wide enough that the top-down /pathdebug camera sees the zombie
// inside the corridors instead of the wall tops (report nnstc).
const COURSE = {
  z0: -9, z1: 9, // compound depth; also the apse radius (9 m) about ringCx
  mazeX0: -27, n: 6, pitch: 3, // maze: 6x6 cells of 3 m = an 18 m square
  hallX1: 3, // the hall runs from the maze's east wall to here
  baffles: [-5, -1], // hall baffle wall lines (alternating open ends)
  ringCx: 12, // rotunda centre on z = 0; rings at 6 m and 3 m
  gap: 3, // width of every doorway and ring opening (m)
  seed: 0x5eed, loops: 5,
};

// Recursive-backtracker maze on an n x n cell grid, then a braid pass that drops
// `loops` interior walls so a few junctions offer two genuine routes instead of
// one corridor. Returns the wall flags: `v[i][j]` is the wall west of cell (i,j)
// (i = 0..n), `h[i][j]` the wall south of it (j = 0..n). The outer ring is never
// carved, so the maze is sealed — the zombie cannot walk around it.
function carveMaze(n, rng, loops) {
  const v = Array.from({ length: n + 1 }, () => new Array(n).fill(true));
  const h = Array.from({ length: n }, () => new Array(n + 1).fill(true));
  const seen = Array.from({ length: n }, () => new Array(n).fill(false));
  const stack = [[0, 0]];
  seen[0][0] = true;
  while (stack.length) {
    const [i, j] = stack[stack.length - 1];
    const open = [];
    if (i > 0 && !seen[i - 1][j]) open.push([-1, 0]);
    if (i < n - 1 && !seen[i + 1][j]) open.push([1, 0]);
    if (j > 0 && !seen[i][j - 1]) open.push([0, -1]);
    if (j < n - 1 && !seen[i][j + 1]) open.push([0, 1]);
    if (!open.length) { stack.pop(); continue; }
    const [di, dj] = open[Math.floor(rng() * open.length)];
    if (di === -1) v[i][j] = false;
    else if (di === 1) v[i + 1][j] = false;
    else if (dj === -1) h[i][j] = false;
    else h[i][j + 1] = false;
    seen[i + di][j + dj] = true;
    stack.push([i + di, j + dj]);
  }
  for (let k = 0; k < loops; k++) {
    const cross = 1 + Math.floor(rng() * (n - 1)); // interior line index
    const along = Math.floor(rng() * n);
    if (rng() < 0.5) v[cross][along] = false;
    else h[along][cross] = false;
  }
  return { v, h };
}

// Corridor-step distance from (si,sj) to every maze cell. The exit is punched
// through the east wall of the FARTHEST east-column cell, so the maze leg is
// the longest one the carve offers instead of a near-monotone corner walk.
function mazeDistances(n, v, h, si, sj) {
  const dist = Array.from({ length: n }, () => new Array(n).fill(-1));
  dist[si][sj] = 0;
  for (let q = [[si, sj]]; q.length;) {
    const next = [];
    for (const [i, j] of q) {
      const steps = [];
      if (!v[i][j]) steps.push([i - 1, j]);
      if (!v[i + 1][j]) steps.push([i + 1, j]);
      if (!h[i][j]) steps.push([i, j - 1]);
      if (!h[i][j + 1]) steps.push([i, j + 1]);
      for (const [ni, nj] of steps) {
        if (ni < 0 || nj < 0 || ni >= n || nj >= n || dist[ni][nj] >= 0) continue;
        dist[ni][nj] = dist[i][j] + 1;
        next.push([ni, nj]);
      }
    }
    q = next;
  }
  return dist;
}

function buildCourse(scenario) {
  const walls = [];
  const doors = [];
  switch (scenario) {
    case 'maze': {
      // A three-section obstacle course rather than a bare maze: earlier this
      // was a 14 m grid of 1.3 m corridors, which the top-down camera could
      // barely see into and which only ever tested one kind of navigation.
      // The compound is sealed — every leg has to be walked, not walked around
      // — and all wall lines use the 0.5 m post step (chewing one post still
      // leaves a 0.3 m slit), so a correct run chews nothing.
      const { n, pitch, mazeX0, z0, z1, hallX1, baffles, ringCx, gap } = COURSE;
      const segs = [];
      const apseR = (z1 - z0) / 2;
      const cx = (k) => mazeX0 + (k + 0.5) * pitch; // maze cell index -> centre
      const cz = (k) => z0 + (k + 0.5) * pitch;

      // 1. the maze, filling the compound's west square
      const { v, h } = carveMaze(n, makeRng(COURSE.seed), COURSE.loops);
      const dist = mazeDistances(n, v, h, 0, 0);
      let exitJ = 0; // east-column cell the exit doorway is punched through
      for (let j = 1; j < n; j++) if (dist[n - 1][j] > dist[n - 1][exitJ]) exitJ = j;
      v[n][exitJ] = false; // the doorway into the hall
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j < n; j++) {
          if (v[i][j]) wallLine(segs, cx(i) - pitch / 2, cz(j) - pitch / 2, cx(i) - pitch / 2, cz(j) + pitch / 2, 0.5);
        }
      }
      for (let i = 0; i < n; i++) {
        for (let j = 0; j <= n; j++) {
          if (h[i][j]) wallLine(segs, cx(i) - pitch / 2, cz(j) - pitch / 2, cx(i) + pitch / 2, cz(j) - pitch / 2, 0.5);
        }
      }

      // 2. the broad hall: baffle walls closed at alternating ends, so the
      //    open floor has to be crossed in a wide S instead of a straight line
      baffles.forEach((bx, k) => {
        const closedEnd = k % 2 === 0 ? z0 : z1; // gap at the other end
        wallLine(segs, bx, closedEnd, bx, k % 2 === 0 ? z1 - gap : z0 + gap, 0.5);
      });

      // 3. the compound shell: west/north/south walls run to the apse, whose
      //    semicircle closes the east end (its ends meet the straight walls at
      //    (ringCx, z0/z1), so the outline is one closed stadium shape)
      wallLine(segs, mazeX0, z0, mazeX0, z1, 0.5);
      wallLine(segs, mazeX0, z1, ringCx, z1, 0.5);
      wallLine(segs, mazeX0, z0, ringCx, z0, 0.5);
      wallArc(segs, ringCx, 0, apseR, -Math.PI / 2, Math.PI / 2);

      // 4. the hall/rotunda divider, then the two ring corridors. The gaps sit
      //    on opposite sides, so each ring costs a half-circle walk; the goal
      //    is the disc at the centre.
      wallLine(segs, hallX1, z0, hallX1, -gap / 2, 0.5);
      wallLine(segs, hallX1, gap / 2, hallX1, z1, 0.5);
      wallRing(segs, ringCx, 0, apseR - pitch, 0, gap); // opening on the east
      wallRing(segs, ringCx, 0, apseR - 2 * pitch, Math.PI, gap); // on the west

      const seen = new Set(); // neighbouring segments share their end cells
      for (const w of segs) {
        const key = `${w.x},${w.z}`;
        if (seen.has(key)) continue;
        seen.add(key);
        walls.push(w);
      }
      return {
        spawn: { x: cellCenter(cx(0)), z: cellCenter(cz(0)) },
        goal: { x: cellCenter(ringCx), z: cellCenter(0) },
        zombies: 1, walls, doors,
      };
    }
    case 'breakwall': {
      // one long wall; walking around (~116 m ≈ 39 s) costs more than the
      // ~25 s chew through a wall structure — the zombie must break through
      wallLine(walls, -50, 0.25, 50, 0.25);
      return { spawn: { x: 0.25, z: -7.75 }, goal: { x: 0.25, z: 7.75 }, zombies: 1, walls, doors };
    }
    case 'door': {
      // the same long wall, but with a closed DOOR in it: door (~13 s) beats
      // wall (~25 s) beats detour (~39 s) — the zombie must pick the door
      wallLine(walls, -50, 0.25, -1.25, 0.25);
      wallLine(walls, 1.75, 0.25, 50, 0.25);
      doors.push({ axis: 'z', x: 0.25, z: 0.25 });
      return { spawn: { x: 0.25, z: -7.75 }, goal: { x: 0.25, z: 7.75 }, zombies: 1, walls, doors };
    }
    case 'funnel': {
      // six zombies must squeeze through ONE fortress-style doorway (real
      // voxel building + door entity) — the doorframe-jam reproduction
      return { spawn: { x: 0.25, z: 13.75 }, goal: { x: 0.25, z: 0.25 }, zombies: 6, walls, doors };
    }
    case 'crawl': {
      // a SEALED building whose only opening is a crawl-height (2-voxel) wall
      // hole: standing bodies don't fit, chewing takes ~18-27 s — the zombie
      // must drop down and crawl through (holes carved in generatePathDebugWorld)
      return { spawn: { x: 0.25, z: 13.75 }, goal: { x: 0.25, z: 0.25 }, zombies: 1, walls, doors };
    }
    default:
      throw new Error(`unknown pathdebug scenario: ${scenario}`);
  }
}

// Course walls as placed structures, with fixed ids so the pathdebug controller
// can restore them between runs. `post: true` renders them as the 0.7 m block
// their collider actually is — the stock 2 m wall panel overhangs its own
// collider by 0.65 m on each side, which from the top-down camera roofed the
// corridors over and hid the zombie (report nnstc).
export function courseWallStructures(course) {
  return (course?.walls || []).map((wl, i) => ({
    id: `pdw${i}`, type: 'wall', x: wl.x, z: wl.z, rot: 0, post: true,
    hp: STRUCTURES.wall.health, buildingId: null,
  }));
}

export function generatePathDebugWorld(seed = WORLD.SEED_DEFAULT, scenario = PATHDEBUG_SCENARIOS[0]) {
  // flat plateau: the hill mod's full-height disc (h > noise max ±2.5) levels
  // every cell the courses touch
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false };
  const buildings = [];
  const floors = floorCourse(scenario);
  const course = floors ? { spawn: floors.spawn, goal: floors.goal, zombies: floors.walkers || 1, walls: [], doors: [] } : buildCourse(scenario);
  if (floors) {
    const b = {
      id: 'pd-b0', cityId: 'pd', name: 'Stockwerke', street: 'Testgelände', pos: { x: 0, z: 0 }, size: { w: 16, d: 16 },
      rot: 0, door: { lx: 0, lz: 8 }, safety: 'safe', containers: [], ...floors.b,
    };
    // a metre and a half of earth over the roof of the buried one
    if (b.buried) b.baseVy = surfaceVyTerrain(0, 0, seed, terrain) - 3 - Math.round(b.height / VOXEL);
    b.vox = computeBuildingVox(b, seed, terrain);
    b.baseY = b.vox.baseVy * VOXEL;
    buildings.push(b);
    const rows = floorRows(b);
    const height = (p) => ((p.floor === 'surface' ? b.vox.surfaceVy : b.vox.baseVy + rows[p.floor]) + 1) * VOXEL;
    for (const p of [course.spawn, course.goal]) p.y = height(p);
    course.floors = [...rows.map((k) => (b.vox.baseVy + k + 1) * VOXEL), ...(b.buried ? [(b.vox.surfaceVy + 1) * VOXEL] : [])];
    if (floors.cage) { // the foot of the east ladder
      for (let x = 4.75; x <= 7.25; x += 0.5) for (const z of [2.75, 6.75]) course.walls.push({ x, z });
      for (let z = 3.25; z <= 6.25; z += 0.5) course.walls.push({ x: 4.75, z });
    }
    if (floors.split) for (let z = -7.25; z <= 7.25; z += 0.5) course.walls.push({ x: 0.25, z });
  }
  if (scenario === 'funnel' || scenario === 'crawl') {
    const b = {
      id: 'pd-b0',
      cityId: 'pd',
      name: 'Engpass',
      street: 'Testgelände',
      pos: { x: 0, z: 0 },
      size: { w: 16, d: 16 },
      floors: 1,
      height: snap(3.5),
      rot: 0,
      // funnel: single +z doorway; crawl: fully sealed — the wall hole below
      // is the only way in
      doors: scenario === 'crawl' ? [] : [{ axis: 'z', side: 1 }],
      door: { lx: 0, lz: 8 },
      safety: 'safe',
      containers: [],
    };
    b.vox = computeBuildingVox(b, seed, terrain);
    b.baseY = b.vox.baseVy * VOXEL;
    buildings.push(b);
    if (scenario === 'crawl') {
      // carve a crawl-height hole in the +z wall: 3 cells wide, the bottom
      // TWO wall rows (k=1..2 ≈ 1 m). Standing bodies are still blocked by
      // row 3; a crawler slips through.
      const v = b.vox;
      const wallGz = v.gz0 + v.nz - 1;
      const dc = Math.floor(b.pos.x / VOXEL);
      course.holes = [];
      for (let gx = dc - 1; gx <= dc + 1; gx++) {
        course.holes.push(vkey(gx, v.baseVy + 1, wallGz));
        course.holes.push(vkey(gx, v.baseVy + 2, wallGz));
      }
    }
  }
  const cities = [
    { id: 'pd', name: 'Testgelände', center: { x: 0, z: 0 }, buildings },
  ];
  return {
    seed,
    mode: 'pathdebug',
    scenario,
    terrain,
    trees: false,
    cities,
    buildings: Object.fromEntries(buildings.map((b) => [b.id, b])),
    course,
  };
}

// The survivor test tab (/survivors): the same flat plateau, with a furnished house
// for the scenes that need one.
export function generateSurvivorWorld(seed = WORLD.SEED_DEFAULT, scene = '', house = false) {
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false };
  const buildings = [];
  if (house) {
    const b = {
      id: 'sv-b0', cityId: 'sv', name: 'Haus', street: 'Testgelände',
      pos: { x: 0, z: 0 }, size: { w: 14, d: 12 }, floors: 1, height: snap(3.5), rot: 0,
      doors: [{ axis: 'z', side: 1 }], door: { lx: 0, lz: 6 }, safety: 'safe',
      containers: [['fridge', -5, -4], ['cupboard', 5, -4], ['drawer', -5, 3], ['crate', 5, 3]]
        .map(([type, lx, lz], i) => ({ id: `sv-b0:c${i}`, type, lx, lz, searched: false })),
    };
    b.vox = computeBuildingVox(b, seed, terrain);
    b.baseY = b.vox.baseVy * VOXEL;
    buildings.push(b);
  }
  return {
    seed, mode: 'survivors', scenario: scene, terrain, trees: false,
    cities: [{ id: 'sv', name: 'Testgelände', center: { x: 0, z: 0 }, buildings }],
    buildings: Object.fromEntries(buildings.map((b) => [b.id, b])),
  };
}

// ---- Battle test (/battle): zombie leaders against a survivor commander ----
// The horde fortress's ground plan and spawn ring, so orders behave exactly as they do
// there, but one storey high: the page leaves the roof off and looks in from above.
export function generateBattleWorld(seed = WORLD.SEED_DEFAULT) {
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false };
  const size = 22;
  const b = {
    id: 'bt-b0', cityId: 'bt', name: 'Haus', street: 'Testgelände',
    pos: { x: 0, z: 0 }, size: { w: size, d: size }, floors: 1, height: snap(3.5), rot: 0,
    doors: [{ axis: 'z', side: 1 }, { axis: 'z', side: -1 }, { axis: 'x', side: 1 }, { axis: 'x', side: -1 }],
    door: { lx: 0, lz: size / 2 }, windows: true, safety: 'safe', containers: [],
  };
  b.vox = computeBuildingVox(b, seed, terrain);
  b.baseY = b.vox.baseVy * VOXEL;
  return {
    seed, mode: 'battle', terrain, trees: false,
    cities: [{ id: 'bt', name: 'Testgelände', center: { x: 0, z: 0 }, buildings: [b] }],
    buildings: { [b.id]: b },
    spawnRing: { r: 72, count: 12 },
  };
}

// ---- The town of the long time simulation (/longsim) ----
// The furnished home in the middle, the village at its common round it (shared/town.js), wild
// country out to 250 m (shared/country.js). Flat like the battle test, so that walls, sight lines
// and orders behave the same everywhere.
export function generateVillageWorld(seed = WORLD.SEED_DEFAULT) {
  const terrain = { hill: { x: 0, z: 0, r: 460, h: 3, flat: 380 }, sea: false };
  const home = {
    id: 'ls-home', cityId: 'ls', name: 'Home', kind: 'home', street: 'Dorfplatz', number: 0,
    pos: { x: 0, z: 0 }, size: { w: HOME.w, d: HOME.d }, floors: 1, height: snap(3.5), rot: 0,
    doors: [{ axis: 'z', side: 1 }, { axis: 'z', side: -1 }], door: { lx: 0, lz: HOME.d / 2 }, windows: true, safety: 'safe',
    containers: HOME.containers
      .map(([type, lx, lz], i) => ({ id: `ls-home:c${i}`, type, lx, lz, searched: false })),
  };
  home.vox = computeBuildingVox(home, seed, terrain);
  home.baseY = home.vox.baseVy * VOXEL;
  // well mixed: the first draws of close seeds are alike
  const vr = makeRng(Math.imul(seed ^ 0x5bd1e995, 2654435761) >>> 0); vr(); vr();
  const V = generateTown(vr, seed, terrain), C = drawCountry(vr, { ...V, lots: V.buildings.map((b) => ({ x: b.pos.x, z: b.pos.z, w: b.size.w, d: b.size.d })) }, seed, terrain);
  const buildings = [home, ...V.buildings, ...C.buildings];
  return {
    seed, mode: 'longsim', terrain, trees: [...V.trees, ...C.trees].map((t, i) => ({ id: `t${i}`, ...t })), paint: [...V.paint, ...C.paint], lanes: [...C.lanes, ...V.lanes], waters: [...V.waters, ...C.waters],
    lamps: V.lamps, props: V.props, fixtures: V.fixtures, areas: C.areas, yard: V.yard, streets: [...V.streets, ...C.streets],
    cities: [{ id: 'ls', name: 'Dorf', center: { x: 0, z: 0 }, buildings }],
    buildings: Object.fromEntries(buildings.map((b) => [b.id, b])),
  };
}

// Helper: world-space door position for a building.
export function doorWorldPos(b) {
  // door is on local +z wall, account for rotation
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const lx = b.door.lx;
  const lz = b.door.lz;
  return {
    x: b.pos.x + lx * cos - lz * sin,
    z: b.pos.z + lx * sin + lz * cos,
  };
}

// Helper: transform a building-local point to world space.
export function localToWorld(b, lx, lz) {
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  return {
    x: b.pos.x + lx * cos - lz * sin,
    z: b.pos.z + lx * sin + lz * cos,
  };
}

// Helper: is a world point inside a building footprint (axis-aligned in local space)?
// Height of the floor a container stands on; `level` counts from the building's own floor.
export const containerY = (b, c) => c.wy ?? (b.vox.baseVy + floorRows(b)[c.level || 0] + 1) * VOXEL;

export function pointInBuilding(b, x, z) {
  const cos = Math.cos(-b.rot);
  const sin = Math.sin(-b.rot);
  const dx = x - b.pos.x;
  const dz = z - b.pos.z;
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= b.size.w / 2 && Math.abs(lz) <= b.size.d / 2;
}

// ---- Story mode (/story) ----
// The world of "Quiet Hours": a bunker in a mine with two floors, a village in the east, a clinic
// in the west and wood in between.
//
// The bunker (id `silo`, as ever) is drawn room by room (metres, y goes by floor) after the map in
// docs/superpowers/specs/2026-12-23-story-bunker-map.png: the lift hall in the north with kitchen,
// dining hall and laboratory off it, a tunnel south into the cavern where the camper stands, and
// east of that, behind two gates, the caves of the dead with the old missile shaft. Lift hall,
// dining hall and all caves are open through both floors.
export const SILO = { W: 80, D: 60, ROWS: 7, LIFT: { x0: -3, x1: 3, z0: -17, z1: -11 }, SHAFT: { x0: 34, x1: 36, z0: 20, z1: 22 } };

export function siloPlan() {
  const { W, D } = SILO, X = W / 2, Z = D / 2;
  const empty = () => Array.from({ length: D }, () => Array(W).fill('#')), low = empty(), high = empty();
  const rect = (m, c, ...list) => { for (const [x0, z0, x1, z1] of list) for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) m[z + Z][x + X] = c; };
  rect(low, '.',
    [-9, -22, 9, -5], [-28, -22, -11, -8], [-11, -14, -9, -12], // lift hall, dining hall
    [-38, -22, -30, -12], [-30, -18, -28, -16], [-38, -10, -30, -3], [-35, -12, -33, -10], // kitchen, store
    [9, -12, 13, -10], [9, -7, 32, -5], // to the stairs, the hallway to the laboratory
    [24, -20, 39, -9], [30, -9, 32, -7], [18, -20, 23, -11], [23, -13, 24, -11], [34, -7, 39, -1], [32, -6, 34, -4], // laboratory, cold room, medbay
    [-26, -5, -16, 1], [-16, -3, -3, -1], [-26, 3, -16, 7], [-22, 1, -20, 3], [-14, 1, -6, 6], [-11, -1, -9, 1], // generator, pumps, workshop
    [-38, 9, -33, 17], [-33, 12, -31, 14]); // fans
  rect(low, 'c', [-3, -5, 3, 8]); // tunnel
  // a cave: an ellipse with a wavy rim, only where there is nothing yet
  const blob = (cx, cz, rx, rz, s) => {
    for (let x = -X + 1; x < X - 1; x++) for (let z = -Z + 1; z < Z - 1; z++) {
      const a = Math.atan2((z + 0.5 - cz) / rz, (x + 0.5 - cx) / rx), r = 1 + 0.09 * Math.sin(3 * a + s) + 0.06 * Math.sin(5 * a + 2 * s);
      if (low[z + Z][x + X] === '#' && Math.hypot((x + 0.5 - cx) / rx, (z + 0.5 - cz) / rz) < r) low[z + Z][x + X] = 'c';
    }
  };
  blob(-18, 18, 14.5, 8.5, 1); blob(0, 13, 6.5, 6, 2); // the cavern
  rect(low, 'c', [-6, 13, -3, 18], [6, 11, 18, 15]); // cage and chamber
  for (const b of [[24, 13, 6.5, 7, 0], [31, 8, 6, 5, 2], [32, 21, 6, 6, 1], [20, 24, 8, 4, 3], [27, 15, 8, 3, 1]]) blob(...b); // the caves of the dead
  rect(low, '#', ...[[22, 12], [26, 17], [31, 8], [21, 20], [30, 14]].map(([x, z]) => [x, z, x + 2, z + 2]), [34, 19, 36, 20]); // pillars, and the wall the ladder of the shaft hangs on
  rect(high, '.',
    [11, -23, 38, -21], [11, -21, 16, -19], [11, -26, 13, -23], [6, -26, 11, -24], [-6, -28, 6, -23], // hallway, control room
    [18, -19, 24, -10], [20, -21, 22, -19], [26, -19, 32, -10], [28, -21, 30, -19], [34, -19, 39, -10], [35, -21, 37, -19], // bunks, families, museum
    [11, -19, 13, -13], [14, -19, 16, -8]); // wells of the two stairs
  rect(high, 'w', [-5, -23, 5, -22]);
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) if (low[j][i] === 'c') high[j][i] = 'O';
  rect(high, 'O', [-9, -22, 9, -5], [-28, -22, -11, -8]);
  // what is solid is rock round the caves, concrete round the rooms and everywhere else
  const around = (m, i, j, r, c) => { for (let b = j - r; b <= j + r; b++) for (let a = i - r; a <= i + r; a++) if (m[b]?.[a] === c) return true; return false; };
  return [low, high].map((m) => m.map((row, j) => row.map((c, i) => (c === '#' && around(low, i, j, 2, 'c') && !around(m, i, j, 1, '.') ? 'r' : c)).join('')));
}

export function generateStoryWorld(seed = 4107) {
  const rng = makeRng(seed);
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false };
  const shell = (b) => { b.vox = computeBuildingVox(b, seed, terrain); b.baseY = b.vox.baseVy * VOXEL; return b; };
  const rows = 2 * SILO.ROWS + 1;
  const box = (type, lx, lz, level, i) => ({ id: `silo:c${i}`, type, lx, lz, level, searched: false });
  const silo = shell({
    id: 'silo', cityId: 'st', name: 'Silo', street: 'Museum', number: 0, pos: { x: 0, z: 0 }, size: { w: SILO.W, d: SILO.D }, rot: 0,
    floors: 2, height: rows * VOXEL, buried: true, baseVy: surfaceVyTerrain(0, 0, seed, terrain) - 3 - rows,
    doors: [], door: { lx: 0, lz: 12 }, safety: 'safe', levels: [{ k: SILO.ROWS, hatches: [] }], plan: siloPlan(),
    stairs: [{ level: 0, x0: 11, x1: 13, z0: -19, z1: -12, up: 'n' }, { level: 1, x0: 14, x1: 16, z0: -19, z1: -8, up: 's' }],
    roofHatches: [SILO.LIFT, SILO.SHAFT], ladders: [{ lx: 35.25, lz: 20.25, rot: 0, level: 0, out: true }],
    containers: [box('crate', -37, -9, 0, 0), box('locker', 19, -19, 0, 1), box('toolbox', -13, 5, 0, 2), box('fridge', -37, -21, 0, 3), box('cupboard', 38, -2, 0, 4),
      box('drawer', 19, -11, 1, 5), box('locker', 25, -19, 0, 6), box('drawer', 38, -11, 1, 7), box('cupboard', -5, -27, 1, 8)],
  });
  const house = (id, name, x, z, w, d, door, types) => {
    const b = {
      id, cityId: 'st', name, street: 'Dorfstrasse', number: 0, pos: { x, z }, size: { w, d }, floors: 1, height: snap(3.5), rot: 0,
      doors: [door], door: { lx: 0, lz: d / 2 }, safety: 'safe', containers: [],
    };
    // along the wall opposite the door
    types.forEach((type, i) => {
      const t = ((i + 0.5) / types.length - 0.5) * ((door.axis === 'x' ? d : w) - 3);
      b.containers.push({ id: `${id}:c${i}`, type, searched: false, ...(door.axis === 'x' ? { lx: -door.side * (w / 2 - 1), lz: t } : { lx: t, lz: -door.side * (d / 2 - 1) }) });
    });
    return shell(b);
  };
  const W = { axis: 'x', side: -1 }, E = { axis: 'x', side: 1 };
  const buildings = [
    silo, house('garage', 'Garage', 54, -16, 11, 9, W, ['toolbox', 'crate']), house('bakery', 'Bakery', 54, 6, 11, 9, W, ['cupboard', 'fridge']),
    house('pharmacy', 'Pharmacy', 65, -5, 10, 9, W, ['drawer', 'locker']), house('farm', 'Farmhouse', 50, 26, 12, 10, W, ['cupboard', 'drawer', 'crate']),
    house('clinic', 'Hearing clinic', -49, 11, 13, 11, E, ['locker', 'drawer']),
  ];
  const trees = [], ways = [[5, -7, 54, -5], [5, -7, 54, -15], [5, -7, 54, 5], [5, -7, 42, 22], [5, -7, -41, 12], [5, -7, 4, -48], [5, -7, -46, -6], [1, -4, 2, 46], [35, 23, -6, 52], [35, 23, -20, 38]];
  const toWay = (x, z) => Math.min(...ways.map(([ax, az, bx, bz]) => {
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
    return Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t);
  }));
  // cars beside the houses of the village, off the ways that the story walks
  const cars = parkCars(makeRng((seed ^ 0xca75) >>> 0), buildings.filter((b) => b !== silo), seed, terrain, { share: 1, trees: false, blocked: (x, z) => toWay(x, z) < 4.5 }).map((c) => c.car);
  for (let tries = 0; trees.length < 110 && tries < 5000; tries++) {
    const a = rng() * Math.PI * 2, r = 20 + Math.sqrt(rng()) * 48, x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (toWay(x, z) < 5 || trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.8)) continue;
    if (cars.some((c) => Math.hypot(c.x - x, c.z - z) < 3.6)) continue;
    if ((x > -17 && x < 21 && z > -22 && z < -2) || Math.hypot(x - 35, z - 21) < 4.5) continue; // the compound, the shaft
    if (buildings.some((b) => b !== silo && Math.abs(x - b.pos.x) < b.size.w / 2 + 3 && Math.abs(z - b.pos.z) < b.size.d / 2 + 3)) continue;
    trees.push({ id: `t${trees.length}`, x: +x.toFixed(2), z: +z.toFixed(2), scale: +range(rng, 0.7, 1.2).toFixed(2) });
  }
  return {
    seed, mode: 'story', terrain, trees, paint: [[-13, -18, -5, -10, 'asphalt']], // the landing pad
    cities: [{ id: 'st', name: 'Eifel', center: { x: 0, z: 0 }, buildings }],
    buildings: Object.fromEntries(buildings.map((b) => [b.id, b])),
  };
}

// Where a place of a story is, height included.
export function placeXYZ(layout, { x, z, floor }) {
  const v = layout.buildings.silo.vox;
  return { x, z, y: ((floor === 'surface' ? v.surfaceVy : v.baseVy + floorRows(layout.buildings.silo)[floor]) + 1) * VOXEL };
}
