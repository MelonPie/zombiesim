// The country round the village of /longsim, from the last houses to the edge of the map at 250 m:
// two or three forests, a lake, meadows, a farm with its fields and barn, a lonely house and a
// hunting lodge at the edge of a forest. Tracks lead to each of them from where the small lanes
// end, so that long walks have something to follow (server/longsim/streets.js).
//
// `areas` names what lies where ({ kind, x, z, rx, rz, name }): for the log and the page, and for
// whatever is to live there later.

import { rangeOf, townBuilding, housePlan, barnPlan, lodgePlan, lonelyPlan } from './townBuildings.js';
import { TOWN, stretches, lineDist, laneGap, gapToLanes, inWater } from './town.js';
import { insidePoly, polyDist } from './poly.js';

const SECTOR = Math.PI / 4;
const compass = (x, z) => ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'][((Math.round(Math.atan2(z, x) / SECTOR) % 8) + 8) % 8];
const TREES = { all: [1150, 1450], gap: 2.7 };

// Returns { buildings, lanes, streets, waters, trees, paint, areas }, to be merged with the village.
export function drawCountry(rng, village, seed, terrain) {
  for (let k = 0; k < 200; k++) { const p = drawPlaces(rng, village); if (p) return settle(rng, village, p, seed, terrain); }
  throw new Error(`no country for seed ${seed}`);
}

// ---- where everything lies ----

function drawPlaces(rng, V) {
  const int = (a, b) => Math.floor(rangeOf(rng, a, b + 1)), polar = (a, r) => [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)];
  const sectorOf = (x, z) => ((Math.round(Math.atan2(z, x) / SECTOR) % 8) + 8) % 8;
  // sectors a road or the end of a lane runs through hold no lake, farm or lonely house
  const roads = new Set();
  for (const l of V.lanes) if (l.kind !== 'line') for (const [a, b] of stretches(l.p)) for (let k = 0; k <= 8; k++) { const x = a[0] + ((b[0] - a[0]) * k) / 8, z = a[1] + ((b[1] - a[1]) * k) / 8; if (Math.hypot(x, z) > 135) roads.add(sectorOf(x, z)); }
  const mix = (l) => l.map((v) => [rng(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  const quiet = mix([0, 1, 2, 3, 4, 5, 6, 7].filter((i) => !roads.has(i)));
  if (quiet.length < 3) return null;
  const [lakeAt, farmAt, lonelyAt] = quiet, rest = mix([0, 1, 2, 3, 4, 5, 6, 7].filter((i) => ![lakeAt, farmAt, lonelyAt].includes(i)));
  const angle = (i) => (i + rangeOf(rng, -0.22, 0.22)) * SECTOR, areas = [], lots = [];
  const off = (l, gap) => gapToLanes(l, V.lanes) >= gap && Math.abs(l.x) + l.w / 2 < 244 && Math.abs(l.z) + l.d / 2 < 244;
  const lake = (() => { const rx = int(34, 44), rz = int(24, 34), [x, z] = polar(angle(lakeAt), int(176, 198)); return { x, z, rx, rz }; })();
  if (Math.abs(lake.x) + lake.rx > 244 || Math.abs(lake.z) + lake.rz > 244 || laneGap(V.lanes, lake.x, lake.z) < Math.max(lake.rx, lake.rz) + 6) return null;
  areas.push({ kind: 'lake', ...lake, name: `the lake in the ${compass(lake.x, lake.z)}` });
  // two or three forests, the first one near
  const n = rng() < 0.4 ? 3 : 2;
  rest.slice(0, n).forEach((i, k) => {
    const rx = int(48, 72), rz = int(48, 72), a = angle(i), reach = 1 / Math.hypot(Math.cos(a) / rx, Math.sin(a) / rz), [x, z] = polar(a, k ? int(182, 200) : Math.round(102 + reach + rangeOf(rng, 2, 8)));
    areas.push({ kind: 'forest', x, z, rx, rz, name: `the ${compass(x, z)} forest` });
  });
  for (const i of rest.slice(n)) { const [x, z] = polar(angle(i), int(170, 190)); areas.push({ kind: 'meadow', x, z, rx: int(36, 52), rz: int(36, 52), name: `the meadow in the ${compass(x, z)}` }); }
  // a little wood behind the gardens, for the first weeks
  { const s = V.yard.garden === 'south' ? 1 : -1; areas.push({ kind: 'copse', x: int(-12, 12), z: s * int(64, 74), rx: int(18, 24), rz: int(13, 17), name: 'the copse behind the gardens' }); }
  // a place squared to the grid, its door towards the village
  const facing = (x, z) => { const alongX = Math.abs(x) > Math.abs(z); return alongX ? { f: [-Math.sign(x), 0], l: [0, 1], door: { axis: 'x', side: -Math.sign(x) } } : { f: [0, -Math.sign(z)], l: [1, 0], door: { axis: 'z', side: -Math.sign(z) } }; };
  const lot = (name, kind, x, z, W, D, door) => ({ name, kind, x, z, W, D, w: door.axis === 'z' ? W : D, d: door.axis === 'z' ? D : W, door });
  const goals = [], front = (l) => { const n = l.door.axis === 'z' ? [0, l.door.side] : [l.door.side, 0]; return [l.x + n[0] * (l.D / 2 + 5), l.z + n[1] * (l.D / 2 + 5)]; };
  // the farm: house and barn side by side, the fields behind them
  {
    const [x, z] = polar(angle(farmAt), int(162, 178)), { f, l, door } = facing(x, z);
    const house = lot('the farm', 'farm', x - l[0] * 10, z - l[1] * 10, 12, 10, door), barn = lot('the barn', 'barn', x + l[0] * 10, z + l[1] * 10, 16, 12, door);
    const c = [x - f[0] * 26, z - f[1] * 26], field = { kind: 'field', x: c[0], z: c[1], rx: l[0] ? 26 : 15, rz: l[0] ? 15 : 26, name: 'the fields of the farm' };
    if (Math.abs(c[0]) + field.rx > 246 || Math.abs(c[1]) + field.rz > 246 || laneGap(V.lanes, ...c) < 34) return null;
    lots.push(house, barn); areas.push({ ...field, rows: l });
    goals.push([Math.round(x + f[0] * 11), Math.round(z + f[1] * 11)]);
  }
  { const [x, z] = polar(angle(lonelyAt), int(158, 205)), l = lot('the lonely house', 'lonely', x, z, 12, 10, facing(x, z).door); lots.push(l); goals.push(front(l)); areas.push({ kind: 'meadow', x, z, rx: 26, rz: 26, name: 'the clearing round the lonely house' }); }
  { // the lodge, where one of the forests looks towards the village
    const fs = areas.filter((a) => a.kind === 'forest'), a = fs[int(0, fs.length - 1)], t = Math.atan2(-a.z, -a.x) + rangeOf(rng, -0.9, 0.9), x = Math.round(a.x + Math.cos(t) * (a.rx - 4)), z = Math.round(a.z + Math.sin(t) * (a.rz - 4));
    const l = lot('the hunting lodge', 'lodge', x, z, 10, 8, facing(x, z).door);
    if (Math.hypot(x, z) < 122) return null;
    lots.push(l); goals.push(front(l));
  }
  for (const [i, l] of lots.entries()) if (!off(l, 5) || inWater(lake, l.x, l.z, 14) || lots.slice(i + 1).some((o) => Math.hypot(o.x - l.x, o.z - l.z) < 15)) return null;
  const fields = areas.filter((a) => a.kind === 'field');
  if (fields.some((q) => lots.some((l) => l.kind !== 'farm' && l.kind !== 'barn' && Math.abs(l.x - q.x) < q.rx + 10 && Math.abs(l.z - q.z) < q.rz + 10) || inWater(lake, q.x, q.z, 34))) return null;

  // ---- the tracks: round the village, never through it, the lake, a field or a house ----
  const tracks = [], houses = [...V.lots, ...lots.map((l) => ({ ...l, far: true }))];
  const good = (x, z, goal) => Math.abs(x) < 244 && Math.abs(z) < 244 && !inWater(lake, x, z, 5) && !V.waters.some((w) => inWater(w, x, z, 5)) && !fields.some((q) => Math.abs(x - q.x) < q.rx + 3 && Math.abs(z - q.z) < q.rz + 3)
    && !houses.some((l) => Math.abs(x - l.x) < l.w / 2 + 2.6 && Math.abs(z - l.z) < l.d / 2 + 2.6) && !insidePoly(V.yard.plot, x, z) && polyDist(V.yard.plot, x, z) > 8 && (Math.hypot(x, z) > 96 || goal);
  const starts = [...V.ends, ...V.lanes.filter((l) => l.name === 'road').flatMap((l) => l.p.filter(([x, z]) => Math.hypot(x, z) > 100 && Math.abs(x) < 215))];
  for (const goal of goals) {
    const r1 = Math.hypot(...goal), a1 = Math.atan2(goal[1], goal[0]), tries = [];
    for (const from of [...starts, ...tracks.flatMap((t) => t.slice(1))]) for (const way of [0, 1, -1]) {
      const r0 = Math.hypot(...from), a0 = Math.atan2(from[1], from[0]);
      let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      if (way) da = way * ((way * da + 2 * Math.PI) % (2 * Math.PI)); // once round the other way as well
      const len = Math.hypot((Math.abs(da) * (r0 + r1)) / 2, r1 - r0);
      if (len < 380) tries.push({ from, r0, a0, da, len });
    }
    let found = null;
    for (const t of tries.sort((a, b) => a.len - b.len).slice(0, 14)) {
      for (let k = 0; k < 6 && !found; k++) {
        const steps = Math.max(1, Math.round(t.len / 38)), p = [t.from];
        for (let i = 1; i < steps; i++) { const q = i / steps; p.push(polar(t.a0 + t.da * q, t.r0 + (r1 - t.r0) * q + rangeOf(rng, -9, 9))); }
        p.push(goal);
        if (stretches(p).every(([a, b]) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 0; d <= L; d += 2) if (!good(a[0] + ((b[0] - a[0]) * d) / L, a[1] + ((b[1] - a[1]) * d) / L, false)) return false; return true; })) found = p;
      }
      if (found) break;
    }
    if (!found) return null;
    tracks.push(found);
  }
  return { areas, lots, lake, tracks };
}

// ---- building it ----

function settle(rng, V, { areas, lots, lake, tracks }, seed, terrain) {
  const buildings = [], paint = [], trees = [];
  let number = V.buildings.length;
  const DRAW = { farm: (a, b) => housePlan(rng, a, b), barn: barnPlan, lonely: (a, b) => lonelyPlan(a, b, rng), lodge: lodgePlan };
  for (const l of lots) { const n = ++number, b = townBuilding(rng, { id: `ls-h${n}`, number: n, kind: l.kind, name: l.name, x: l.x, z: l.z, W: l.W, D: l.D, door: l.door, wall: 'wood', draw: DRAW[l.kind] }, seed, terrain); b.place = l.name; buildings.push(b); }
  const lanes = tracks.map((p) => ({ kind: 'gravel', w: 2.5, walk: 0, name: 'track', track: true, p }));
  const field = areas.find((a) => a.kind === 'field'), across = field.rows[0] ? [field.rx, field.rz] : [field.rz, field.rx];
  delete field.rows;
  for (let v = -across[1] + 1; v < across[1] - 1; v += 2.2) paint.push(field.rx > field.rz ? [field.x - field.rx, field.z + v - 0.7, field.x + field.rx, field.z + v + 0.7, 'soil'] : [field.x + v - 0.7, field.z - field.rz, field.x + v + 0.7, field.z + field.rz, 'soil']);
  const yard = lots.find((l) => l.kind === 'farm'), barn = lots.find((l) => l.kind === 'barn'), [cx, cz] = tracks[0].at(-1);
  paint.push(yard.door.axis === 'z' ? [Math.min(yard.x, barn.x) - 4, cz - 2, Math.max(yard.x, barn.x) + 4, cz + 2, 'gravel'] : [cx - 2, Math.min(yard.z, barn.z) - 4, cx + 2, Math.max(yard.z, barn.z) + 4, 'gravel']);

  // ---- trees: thick in the forests, a few everywhere else ----
  const all = [...V.buildings, ...buildings], roads = [...V.lanes, ...lanes].filter((l) => l.kind !== 'line'), cars = V.buildings.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
  const near = new Map(), cell = (x, z) => `${Math.floor(x / 6)},${Math.floor(z / 6)}`;
  const close = (x, z, gap) => { for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const t of near.get(cell(x + i * 6, z + k * 6)) || []) if (Math.hypot(t.x - x, t.z - z) < gap) return true; return false; };
  const note = (t) => { const k = cell(t.x, t.z); if (near.has(k)) near.get(k).push(t); else near.set(k, [t]); };
  for (const t of V.trees) note(t);
  const covered = [...V.paint, ...paint];
  const free = (x, z, gap) => Math.abs(x) < 248 && Math.abs(z) < 248 && !close(x, z, gap) && !insidePoly(V.yard.plot, x, z) && polyDist(V.yard.plot, x, z) > 2.5
    && !all.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2.6 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2.6)
    && roads.every((l) => lineDist(l.p, x, z) > l.w / 2 + l.walk + 1.6) && !covered.some(([x0, z0, x1, z1]) => x > x0 - 1.6 && x < x1 + 1.6 && z > z0 - 1.6 && z < z1 + 1.6)
    && !inWater(lake, x, z, 2) && !V.waters.some((w) => inWater(w, x, z, 2)) && !cars.some((c) => Math.hypot(c.x - x, c.z - z) < 4) && !V.lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2) && !V.props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.2);
  const plant = (n, at, gap, more = {}, tries = n * 14) => { for (let k = 0, t = 0; k < n && t < tries; t++) { const [x, z] = at(); if (!free(x, z, gap)) continue; const tree = { x: +x.toFixed(2), z: +z.toFixed(2), scale: +rangeOf(rng, 0.65, 1.15).toFixed(2), ...more }; trees.push(tree); note(tree); k++; } };
  const ring = (r0, r1) => () => { const a = rng() * Math.PI * 2, r = rangeOf(rng, r0, r1); return [Math.cos(a) * r, Math.sin(a) * r]; };
  // a forest has no smooth edge: bays and tongues, and it thins out towards the outside
  const wood = (o) => { const [p, q] = [rng() * 6.3, rng() * 6.3]; return () => { const a = rng() * Math.PI * 2, r = rng() ** 0.62 * (0.86 + 0.16 * Math.sin(2 * a + p) + 0.12 * Math.sin(5 * a + q)); return [o.x + Math.cos(a) * r * o.rx, o.z + Math.sin(a) * r * o.rz]; }; };
  const houses = V.buildings.filter((b) => b.area && b.area !== 'next');
  for (const b of houses) { const d = b.vox.doors[0], n = d.axis === 'z' ? [0, -d.side] : [-d.side, 0], half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2, wide = d.axis === 'z' ? b.size.w / 2 : b.size.d / 2; plant(3, () => { const o = half + rangeOf(rng, 3, 7), q = rangeOf(rng, -wide, wide); return [b.pos.x + n[0] * o + n[1] * q, b.pos.z + n[1] * o + n[0] * q]; }, 3.2, {}, 40); } // behind the houses
  { const xs = V.green.map((p) => p[0]), zs = V.green.map((p) => p[1]); plant(18, () => { for (;;) { const x = rangeOf(rng, Math.min(...xs), Math.max(...xs)), z = rangeOf(rng, Math.min(...zs), Math.max(...zs)); if (insidePoly(V.green, x, z)) return [x, z]; } }, 5); } // on the common
  const copse = areas.find((a) => a.kind === 'copse');
  plant(46, wood(copse), 3.1);
  plant(70, ring(TOWN.END - 6, 175), 7); plant(150, () => [rangeOf(rng, -248, 248), rangeOf(rng, -248, 248)], 5, {}, 900);
  const forests = areas.filter((a) => a.kind === 'forest'), total = Math.floor(rangeOf(rng, ...TREES.all)), sum = forests.reduce((n, a) => n + a.rx * a.rz, 0), left = total - trees.length - V.trees.length;
  for (const a of forests) plant(Math.round((left * a.rx * a.rz) / sum), wood(a), TREES.gap, { wood: 1 });
  return { buildings, lanes, streets: tracks.flatMap((p) => stretches(p).map(([a, b]) => [...a, ...b])), waters: [lake], trees, paint, areas };
}
