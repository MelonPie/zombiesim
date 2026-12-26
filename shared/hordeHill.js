// What lies round the hill of the horde (/llmzombie): four roads from the doors of the fortress down the slope
// and away, abandoned houses in groups along them 46 to 66 m out, trees and a hedge or two behind. The
// slope itself stays open, nothing but wrecks within 44 m, so that one can shoot over it. The dead
// come from twelve places on a ring behind the houses; every one is free and has a way up.

import { rangeOf, townBuilding, housePlan, centrePlan, shopPlan } from './townBuildings.js';
import { DEG, stretches, laneGap, gapToLanes, apart, lotAt, doorPath, planter } from './lanes.js';
import { carContainer, carFits, CAR } from './cars.js';
import { V, surfaceVyTerrain } from './voxel.js';

const OPEN = 44, OUT = [46, 66], RING = 72;
const SHOPS = { bakery: 'Bäckerei', pharmacy: 'Apotheke', hardware: 'Eisenwaren' };

export function drawHill(rng, seed, terrain, fortress) {
  for (let k = 0; k < 300; k++) { const H = draw(rng, seed, terrain, fortress); if (H) return H; }
  throw new Error(`no hill for seed ${seed}`);
}

function draw(rng, seed, terrain, fortress) {
  delete terrain.pads; // of the last try
  const int = (a, b) => Math.floor(rangeOf(rng, a, b + 1)), pick = (l) => l[int(0, l.length - 1)], r1 = (v) => +v.toFixed(1);
  // ---- roads: straight out of the door, then bending by at most 20 degrees at a time ----
  const lanes = [[0, 1], [1, 0], [0, -1], [-1, 0]].map(([nx, nz]) => {
    const p = [[nx * 12, nz * 12], [nx * 24, nz * 24]], a0 = Math.atan2(nz, nx);
    let a = a0;
    while (Math.hypot(...p.at(-1)) < 88) { a = a0 + Math.max(-17 * DEG, Math.min(17 * DEG, a - a0 + rangeOf(rng, -19, 19) * DEG)); const L = rangeOf(rng, 15, 21), [x, z] = p.at(-1); p.push([r1(x + Math.cos(a) * L), r1(z + Math.sin(a) * L)]); }
    return { kind: 'asphalt', w: 5, walk: 1, name: 'road', p };
  });

  // ---- lots: a group at each road ----
  const lots = [], want = int(10, 14), box = (b) => Math.hypot(Math.max(0, Math.abs(b.x) - b.w / 2), Math.max(0, Math.abs(b.z) - b.d / 2));
  for (let t = 0; t < 400 && lots.length < want; t++) {
    const l = lanes[lots.length < 8 ? lots.length % 4 : int(0, 3)], e = pick(stretches(l.p).slice(1)), W = 2 * int(4, 6), D = 2 * int(4, 5), q = lotAt(lanes, l, e, rangeOf(rng, 0, Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1])), rng() < 0.5 ? 1 : -1, W, D);
    if (!q || Math.hypot(q.x, q.z) < OUT[0] || Math.hypot(q.x, q.z) > OUT[1] || box(q) < OPEN + 0.5 || lots.some((o) => apart(o, q) < 2.5)) continue;
    lots.push({ ...q, W, D });
  }
  if (lots.length < want) return null;
  const kinds = Object.keys(SHOPS), first = int(0, 2), shops = [int(0, 3), int(4, 7)];
  // level ground under every house, at the height of its floor and a metre wider: ground and walls meet (smooth.js)
  const row = (l) => surfaceVyTerrain(Math.floor(l.x / V), Math.floor(l.z / V), seed, terrain);
  terrain.pads = lots.map((l) => ({ x0: l.x - l.w / 2 - 1, z0: l.z - l.d / 2 - 1, x1: l.x + l.w / 2 + 1, z1: l.z + l.d / 2 + 1, y: row(l) * V + V / 2 }));
  const buildings = lots.map((l, i) => {
    const kind = shops.includes(i) ? kinds[(first + shops.indexOf(i)) % 3] : 'house', id = `arena-b${i + 1}`;
    const b = townBuilding(rng, { id, number: i + 1, kind, name: SHOPS[kind] || 'Wohnhaus', x: l.x, z: l.z, W: l.W, D: l.D, door: l.door, wall: rng() < 0.5 ? 'brick' : 'wood', draw: kind !== 'house' ? shopPlan(kind) : (a, c) => (i % 2 ? housePlan(rng, a, c) : centrePlan(a, c, rng)) }, seed, terrain);
    return Object.assign(b, { cityId: 'arena', street: 'Am Hügel' });
  });
  const paint = buildings.map((b) => [...doorPath(b, lanes).rect.map((v) => +v.toFixed(2)), 'paving']);
  const props = buildings.flatMap((b) => b.props.map((p) => ({ ...p, b: b.id })));
  const toHouse = (x, z) => Math.min(...lots.map((l) => Math.hypot(Math.max(0, Math.abs(x - l.x) - l.w / 2), Math.max(0, Math.abs(z - l.z) - l.d / 2))));

  // ---- where the dead start: on the ring, moved until there is room ----
  const points = [];
  for (let k = 0; k < 12; k++) {
    let at = null;
    for (const off of [0, 2, -2, 4, -4, 6]) for (const turn of [0, 3, -3, 6, -6, 9, -9]) {
      const a = (k * 30 + turn) * DEG, x = r1(Math.sin(a) * (RING + off * 0.95)), z = r1(Math.cos(a) * (RING + off * 0.95));
      if (!at && toHouse(x, z) >= 5.2) at = [x, z];
    }
    if (!at) return null;
    points.push(at);
  }
  const offPoints = (x, z, m) => points.every((p) => Math.hypot(p[0] - x, p[1] - z) > m);

  // ---- a wreck or two on or beside each road (those on the slope are the fortress's own) ----
  const cars = fortress.containers.filter((c) => c.car).map((c) => c.car), all = [fortress, ...buildings];
  for (const l of lanes) for (let n = int(1, 2), t = 0; n > 0 && t < 30; t++) {
    const [a, b] = pick(stretches(l.p).slice(1)), L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = rng(), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], o = rangeOf(rng, -4, 4), x = a[0] + (b[0] - a[0]) * k - d[1] * o, z = a[1] + (b[1] - a[1]) * k + d[0] * o;
    if (Math.hypot(x, z) < 27 || Math.hypot(x, z) > 84 || !offPoints(x, z, 6)) continue;
    const rot = Math.atan2(d[0], d[1]) + rangeOf(rng, -0.6, 0.6) + (rng() < 0.5 ? 0 : Math.PI);
    if (!carFits(x, z, rot, { buildings: all, cars, blocked: (p, q) => paint.some(([x0, z0, x1, z1]) => p > x0 - 3 && p < x1 + 3 && q > z0 - 3 && q < z1 + 3) })) continue;
    const by = all.reduce((m, h) => (Math.hypot(h.pos.x - x, h.pos.z - z) < Math.hypot(m.pos.x - x, m.pos.z - z) ? h : m)), c = carContainer(by, by.containers.filter((q) => q.car).length + (by === fortress ? 20 : 0), x, z, rot, int(0, CAR.LOOKS - 1), seed, terrain);
    by.containers.push(c); cars.push(c.car); n--;
  }

  // ---- behind the houses ----
  const fixtures = [];
  for (const i of [int(0, 4), int(5, 9)]) { // a hedge along the back of two gardens
    const l = lots[i], n = l.door.axis === 'z' ? [0, -l.door.side] : [-l.door.side, 0], back = l.D / 2 + 4;
    for (let k = -3; k <= 3; k++) { const x = l.x + n[0] * back + n[1] * k, z = l.z + n[1] * back + n[0] * k; if (Math.hypot(x, z) > OPEN + 1 && toHouse(x, z) > 2 && laneGap(lanes, x, z) > 2 && offPoints(x, z, 4)) fixtures.push({ id: `town:hedge:${i}:${k + 3}`, type: 'hedge', x, z, rot: n[0] ? Math.PI / 2 : 0 }); }
  }
  const free = (x, z) => Math.hypot(x, z) > OPEN + 4 && Math.hypot(x, z) < 92 && toHouse(x, z) > 2.6 && laneGap(lanes, x, z) > 2.6 && offPoints(x, z, 3.5) && !cars.some((c) => Math.hypot(c.x - x, c.z - z) < 4)
    && !paint.some(([x0, z0, x1, z1]) => x > x0 - 1.6 && x < x1 + 1.6 && z > z0 - 1.6 && z < z1 + 1.6) && !fixtures.some((f) => Math.hypot(f.x - x, f.z - z) < 2);
  const { trees, plant } = planter(rng, free);
  plant(int(44, 56), () => { const a = rng() * Math.PI * 2, r = rangeOf(rng, 48, 92); return [Math.cos(a) * r, Math.sin(a) * r]; }, 4.5, {}, 900);
  if (trees.length < 35 || lots.some((l) => gapToLanes(l, lanes) < 2.4)) return null;
  return { buildings, lanes, paint, props, fixtures, points, trees: trees.map((t, i) => ({ id: `t${i}`, ...t })) };
}
