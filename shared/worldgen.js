// Deterministic world generation from an integer seed. Pure data output so the
// server (authoritative) and client (rendering) produce identical layouts.

import { WORLD, VOXEL } from './constants.js';
import { CONTAINER_TYPES } from './items.js';
import { computeBuildingVox } from './voxel.js';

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
      looted: false,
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

  return { seed, cities, buildings };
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
export function pointInBuilding(b, x, z) {
  const cos = Math.cos(-b.rot);
  const sin = Math.sin(-b.rot);
  const dx = x - b.pos.x;
  const dz = z - b.pos.z;
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= b.size.w / 2 && Math.abs(lz) <= b.size.d / 2;
}
