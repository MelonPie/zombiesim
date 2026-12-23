// The village around the home of /longsim, deterministic from the seed like everything in
// worldgen.js. The home is one house in a row at the common: a green with the church and a pond,
// lanes all round it. Two roads lead from the common out of the map, two to four smaller lanes
// leave it elsewhere, one on each side of the gardens behind the home (shared/gardens.js). Houses
// stand along all of them, close together at the common and further apart outwards, four shops among
// them, the supermarket and the school at the corners of the common. Outside: shared/country.js.
//
// It is drawn with the common in the north and the gardens in the south, and turned round (z) for
// every other run. A draw that breaks one of the rules (`villageProblems`) is thrown away and
// drawn again with the next numbers of the same seed.

import { rangeOf, townBuilding, housePlan, centrePlan, shopPlan, marketPlan, marketShelves, schoolPlan, churchPlan, churchPews } from './townBuildings.js';
import { carContainer, carFits, parkCars, CAR } from './cars.js';
import { drawYard, drawGardens } from './gardens.js';
import { insidePoly, polyDist, boundsOf } from './poly.js';
import { DEG, stretches, lineDist, laneGap, gapToLanes, inWater, apart, around, wander, lotAt, kerbsOf, middleLines, doorPath, streetNodes } from './lanes.js';
export { STEP, streetNodes, stretches, lineDist, laneGap, gapToLanes, inWater } from './lanes.js';

export const TOWN = {
  SPAWN: 112, // attacks come from this far out
  END: 106, // the last houses stand about here
  EDGE: 250, // where the map ends
  LANE: 15, // from the middle of the home to the middle of the lane in front of it
};
const WALK = 2; // m of pavement on each side of a lane
const NAMES = ['Becker', 'Hoffmann', 'Schulz', 'Weber', 'Krüger', 'Lange', 'Vogel', 'Brandt', 'Seidel', 'Fuchs', 'Kühn', 'Roth', 'Peters', 'Haas', 'Busch', 'Graf'];
const SHOPS = { bakery: 'the bakery', pharmacy: 'the pharmacy', hardware: 'the hardware store', police: 'the police station' };
const TRIES = 4000; // most fall at the first look, at the lanes

const turnOf = (a, b, c) => { let t = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]); while (t > Math.PI) t -= 2 * Math.PI; while (t < -Math.PI) t += 2 * Math.PI; return t; };

// ---- the plan of the village: lanes, lots, water, the plot. No building is drawn yet ----

function drawPlan(rng) {
  const int = (a, b) => Math.floor(rangeOf(rng, a, b + 1)), even = (a, b) => 2 * int(a / 2, b / 2), F = -TOWN.LANE;
  // the common: a level stretch in front of the home, the rest on an ellipse
  const A = rangeOf(rng, 47, 64), B = rangeOf(rng, 23, 39), cx = rangeOf(rng, -7, 7), cz = F - B, m = int(5, 8);
  const ring = [[-int(36, 44), F], [int(36, 44), F]];
  for (let i = 0; i < m; i++) {
    const t = Math.PI * (0.02 + (0.96 * i) / (m - 1)), r = rangeOf(rng, 0.9, 1.1);
    ring.push([Math.round(cx + Math.cos(t) * A * (Math.sin(t) < 0.4 ? 1 : r)), Math.round(cz - Math.sin(t) * B * r)]);
  }
  const lanes = [{ kind: 'asphalt', w: 6, walk: WALK, name: 'common', p: [...ring, ring[0]] }];
  // two roads out of the map
  const east = ring.reduce((a, b) => (b[0] > a[0] ? b : a)), west = ring.reduce((a, b) => (b[0] < a[0] ? b : a));
  for (const [from, a] of [[east, 0], [west, Math.PI]]) {
    const p = wander(rng, from, a, 420, [35, 50], 26 * DEG), cut = p.findIndex((q) => Math.abs(q[0]) >= TOWN.EDGE);
    const [q0, q1] = [p[cut - 1], p[cut]], X = Math.sign(q1[0]) * TOWN.EDGE, k = (X - q0[0]) / (q1[0] - q0[0]);
    lanes.push({ kind: 'asphalt', w: 6, walk: WALK, name: 'road', p: [...p.slice(0, cut), [X, Math.round(q0[1] + (q1[1] - q0[1]) * k)]] });
  }
  // small lanes: one down each side of the gardens, up to two to the north
  const small = (from, a, len, sway = 24 * DEG) => lanes.push({ kind: 'asphalt', w: 4, walk: WALK, name: 'lane', p: wander(rng, from, a, len, [24, 36], sway) });
  small(ring[0], 90 * DEG, rangeOf(rng, 84, 108)); small(ring[1], 90 * DEG, rangeOf(rng, 84, 108));
  const north = ring.slice(3, -1).filter((c) => c !== east && c !== west).sort((a, b) => a[1] - b[1]).slice(0, 4), n = int(0, 2);
  for (let k = 0; k < n && north.length; k++) {
    const c = north.splice(int(0, north.length - 1), 1)[0];
    small(c, -90 * DEG + Math.max(-0.5, Math.min(0.5, (c[0] - cx) / 70)), rangeOf(rng, 82, 104));
  }
  if (laneProblems(lanes).length) return null; // before anything is put beside them
  const green = ring;
  // ---- what stands: { kind, x, z, w, d (as seen from above), door, area } ----
  const lots = [{ kind: 'home', x: 0, z: 0, w: 16, d: 12 }];
  const fits = (l, gap = 2) => lots.every((o) => apart(o, l) >= gap) && gapToLanes(l, lanes) >= 2.4;
  // church and pond on the common, one at each end of it
  const side = rng() < 0.5 ? -1 : 1, up = B > 32 && rng() < 0.5;
  const church = { kind: 'church', x: Math.round(cx + side * A * 0.33), z: Math.round(cz), w: up ? 12 : 22, d: up ? 22 : 12, door: up ? { axis: 'z', side: 1 } : { axis: 'x', side: -side } };
  if (!fits(church, 0) || gapToLanes(church, lanes) < 5) return null;
  lots.push(church);
  const pond = { x: Math.round(cx - side * A * 0.4), z: Math.round(cz + rangeOf(rng, -3, 3)), rx: Math.round(rangeOf(rng, 8, 13)), rz: Math.round(rangeOf(rng, 6, Math.min(12, B - 14))) };
  // the row of the home: a neighbour on each side, their front walls nearly in line with it
  for (const e of [-1, 1]) {
    const w = even(8, 12), d = even(10, 12), gap = int(5, 7), front = -6 + int(-1, 1);
    lots.push({ kind: 'house', area: 'next', x: e * (8 + gap + w / 2), z: front + d / 2, w, d, door: { axis: 'z', side: -1 } });
  }
  // the ground behind the home is kept: nothing is built where the gardens will be
  const keep = { x: 0, z: 23, w: 43, d: 30 }, free = (l, gap) => apart(keep, l) >= 0 && !inWater(pond, l.x, l.z, Math.hypot(l.w, l.d) / 2) && !insidePoly(green, l.x, l.z) && fits(l, gap);
  // the big ones at the corners of the common, the car park beside the supermarket
  const outer = lanes.filter((l) => l.name !== 'lane').flatMap((l) => stretches(l.p).map((e) => ({ l, e, len: Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]) })));
  let park = null;
  for (const [kind, W, D] of [['supermarket', 30, 20], ['school', 34, 22]]) {
    let done = false;
    for (let k = 0; k < 120 && !done; k++) {
      const { l, e, len } = outer[int(0, outer.length - 1)], s = l.name === 'common' ? null : rng() < 0.5 ? 1 : -1, t = rangeOf(rng, 0, len);
      for (const q of s ? [s] : [1, -1]) {
        const lot = lotAt(lanes, l, e, t, q, W, D), r = lot && Math.hypot(lot.x, lot.z);
        if (!lot || r < 48 || r > 100 || !free({ ...lot, w: lot.w + 2, d: lot.d + 2 }, 3)) continue;
        if (kind === 'supermarket') { // 14 m of asphalt with bays, at one end of it
          for (const g of [1, -1]) {
            const zAxis = lot.door.axis === 'z', p = zAxis ? { x: lot.x + g * (W / 2 + 9), z: lot.z, w: 14, d: D } : { x: lot.x, z: lot.z + g * (W / 2 + 9), w: D, d: 14 };
            if (!free(p, 2)) continue;
            park = { ...p, kind: 'park', door: lot.door };
            break;
          }
          if (!park) continue;
          // and the way in from the lane, which nobody builds on either
          const n = lot.door.axis === 'z' ? [0, lot.door.side] : [lot.door.side, 0], half = D / 2;
          let len = 1;
          while (len < 14 && laneGap(lanes, park.x + n[0] * (half + len), park.z + n[1] * (half + len)) > 0) len++;
          park.drive = { x: park.x + n[0] * (half + len / 2), z: park.z + n[1] * (half + len / 2), w: n[0] ? len : 6, d: n[0] ? 6 : len, kind: 'park' };
          if (!lots.every((o) => apart(o, park.drive) >= 1)) { park = null; continue; }
          lots.push({ ...lot, kind }, park, park.drive);
        } else lots.push({ ...lot, kind });
        done = true;
        break;
      }
    }
    if (!done) return null;
  }
  // houses along every lane: shoulder to shoulder near the home, few and far between outside
  const walks = [];
  for (const l of lanes) for (const e of stretches(l.p)) for (const s of [1, -1]) walks.push({ l, e, s });
  for (const { l, e, s } of walks) {
    const len = Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]);
    for (let t = rangeOf(rng, 2, 6); t < len - 1; ) {
      const W = even(8, 12), D = even(8, 12), x = e[0][0] + ((e[1][0] - e[0][0]) * (t + W / 2)) / len, z = e[0][1] + ((e[1][1] - e[0][1]) * (t + W / 2)) / len, r = Math.hypot(x, z);
      if (r > TOWN.END) break;
      const lot = rng() < (r < 45 ? 1 : 1 - (0.5 * (r - 45)) / (TOWN.END - 45)) ? lotAt(lanes, l, e, t + W / 2, s, W, D) : null;
      if (lot && free(lot, r < 60 ? 2 : 4)) { lots.push({ ...lot, kind: 'house', area: Math.hypot(lot.x, lot.z) <= 60 ? 'centre' : 'suburb' }); t += W + (r < 45 ? 2 : int(2, 5)); } else t += r < 45 ? 2 : 3;
    }
  }
  const centre = lots.filter((l) => l.area === 'centre');
  if (centre.length < 6) return null;
  for (const k of Object.keys(SHOPS)) { let l; do l = centre[int(0, centre.length - 1)]; while (l.kind !== 'house'); l.kind = k; }
  const yard = drawYard(rng, { lots, lanes });
  return yard && { garden: 'south', lanes, lots, waters: [pond], yard, green, park };
}

// What is wrong with a village: empty when all rules hold. Works on the finished layout.
export function villageProblems(L) {
  const out = [], bs = Object.values(L.buildings).filter((b) => !b.place).map((b) => ({ id: b.id, kind: b.kind, area: b.area, name: b.name, x: b.pos.x, z: b.pos.z, w: b.size.w, d: b.size.d }));
  return out.concat(problems({ lots: bs, lanes: L.lanes.filter((l) => !l.track), waters: L.waters, yard: L.yard, garden: L.yard.garden }));
}
function problems({ lots, lanes, waters, yard, garden }) {
  const out = [], s = garden === 'south' ? 1 : -1, houses = lots.filter((l) => l.kind !== 'park'), count = (k) => houses.filter((l) => l.kind === k).length;
  if (houses.length < 40 || houses.length > 65) out.push(`${houses.length} buildings`);
  for (const k of ['church', 'supermarket', 'school', ...Object.keys(SHOPS)]) if (count(k) !== 1) out.push(`${count(k)} × ${k}`);
  if (houses.filter((l) => l.area === 'next').length !== 2) out.push('no neighbours');
  for (const [i, a] of houses.entries()) {
    if (gapToLanes(a, lanes) < 2.4) out.push(`${a.name || a.kind} at ${a.x},${a.z} stands on a lane`);
    for (const b of houses.slice(i + 1)) if (apart(a, b) < 1.2) out.push(`${a.kind} and ${b.kind} at ${a.x},${a.z} touch`);
    if (waters.some((w) => around(a).some(([x, z]) => inWater(w, x, z, 1)))) out.push(`${a.kind} in the water`);
    if (Object.keys(SHOPS).includes(a.kind) && Math.hypot(a.x, a.z) > 62) out.push(`${a.kind} too far out`);
  }
  out.push(...laneProblems(lanes));
  // the gardens
  const { plot } = yard, back = plot.map(([x, z]) => [x, z * s]).filter(([, z]) => z > 6), xs = back.map((p) => p[0]), wide = Math.max(...xs) - Math.min(...xs), deep = Math.max(...back.map((p) => p[1])) - 6;
  if (plot.length < 6 || plot.length > 12) out.push(`${plot.length} corners of the plot`);
  if (wide < 38 || wide > 52 || deep < 25 || deep > 34) out.push(`gardens of ${wide} by ${deep} m`);
  let area = 0;
  const b = boundsOf(plot);
  for (let x = b.x0 + 0.5; x < b.x1; x++) for (let z = b.z0 + 0.5; z < b.z1; z++) if (z * s > 6 && insidePoly(plot, x, z)) area++;
  if (area < 1000) out.push(`${area} m² of garden`);
  for (const l of houses) if (l.kind !== 'home' && l.id !== 'ls-home' && around(l).some(([x, z]) => insidePoly(plot, x, z) || polyDist(plot, x, z) < 1.95)) out.push(`${l.kind} at ${l.x},${l.z} too near the gardens`);
  if (around({ x: 0, z: 23 * s, w: 30, d: 30 }).some(([x, z]) => laneGap(lanes, x, z) < 2)) out.push('a lane through the gardens');
  const ways = out.length ? 2 : waysOut({ houses, lanes, waters, plot, s });
  if (ways < 2) out.push(`${ways} ways out of the gardens`);
  return out;
}
function laneProblems(lanes) {
  const out = [];
  // the lanes: open ones bend gently, none comes near another except where they meet
  for (const l of lanes) {
    if (l.kind === 'line') continue;
    const closed = l.name === 'common', p = closed ? [...l.p, l.p[1]] : l.p;
    for (let i = 2; i < p.length; i++) if (Math.abs(turnOf(p[i - 2], p[i - 1], p[i])) > (closed ? 68 : 50) * DEG) out.push(`${l.name} turns too sharply at ${p[i - 1]}`);
    if (closed) { const { x0, x1, z0, z1 } = boundsOf(l.p); if (x1 - x0 < 90 || x1 - x0 > 130 || z1 - z0 < 45 || z1 - z0 > 80) out.push(`the common is ${x1 - x0} by ${z1 - z0} m`); if (stretches(l.p).some(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 9)) out.push('a kink in the common'); }
    if (l.name === 'lane' && stretches(l.p).reduce((n, [a, b]) => n + Math.hypot(a[0] - b[0], a[1] - b[1]), 0) < 80) out.push('a short lane');
    if (!closed) for (const o of lanes) if (o !== l && o.kind !== 'line') for (const [a, b] of stretches(l.p).slice(1)) for (let k = 0; k <= 4; k++) if (lineDist(o.p, a[0] + ((b[0] - a[0]) * k) / 4, a[1] + ((b[1] - a[1]) * k) / 4) < 14) { out.push(`${l.name} and ${o.name} run into each other`); k = 9; }
  }
  return out;
}
// Places at least 3 m wide behind the house where one comes out of the gardens and on to a lane.
function waysOut({ houses, lanes, waters, plot, s }) {
  const R = 100, N = 2 * R, blocked = new Uint8Array(N * N), seen = new Uint8Array(N * N), q = [], key = (x, z) => (Math.floor(x) + R) * N + Math.floor(z) + R;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = i - R + 0.5, z = j - R + 0.5, k = i * N + j;
    if (houses.some((l) => Math.abs(x - l.x) < l.w / 2 + 0.9 && Math.abs(z - l.z) < l.d / 2 + 0.9) || waters.some((w) => inWater(w, x, z, 0.5)) || insidePoly(plot, x, z)) blocked[k] = 1;
  }
  for (const l of lanes) for (const [x, z] of l.p) if (Math.abs(x) < R && Math.abs(z) < R) { seen[key(x, z)] = 1; q.push([Math.floor(x), Math.floor(z)]); }
  while (q.length) { const [x, z] = q.pop(); for (const [a, b] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) { if (Math.abs(a) >= R - 1 || Math.abs(b) >= R - 1) continue; const k = key(a, b); if (!seen[k] && !blocked[k]) { seen[k] = 1; q.push([a, b]); } } }
  let ways = 0;
  for (let i = 0; i < plot.length; i++) {
    const a = plot[i], b = plot[(i + 1) % plot.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    let run = 0;
    for (let k = 0.5; k < L; k++) {
      const x = a[0] + d[0] * k, z = a[1] + d[1] * k, n = insidePoly(plot, x + d[1] * 0.5, z - d[0] * 0.5) ? [-d[1], d[0]] : [d[1], -d[0]];
      if (z * s > 8 && [1.5, 3].every((o) => seen[key(x + n[0] * o, z + n[1] * o)])) { if (++run === 3 || (run > 3 && run % 12 === 0)) ways++; } else run = 0;
    }
  }
  return ways;
}

// ---- the village itself ----

// Returns { buildings, paint, lanes, waters, lamps, props, trees, streets, yard, fixtures, ends }.
// `lanes` are lines with a width (voxel.js paintLanes), `streets` the same as the lines walkers
// follow ([x0, z0, x1, z1] meeting at their ends), `ends` where the small lanes stop: the
// tracks into the country begin there.
export function generateTown(rng, seed, terrain) {
  let P = null, why = [];
  for (let k = 0; k < TRIES && !P; k++) { const p = drawPlan(rng); if (!p) continue; why = problems(p); if (!why.length) P = p; }
  if (!P) throw new Error(`no village for seed ${seed}: ${why.join('; ')}`);
  if (rng() < 0.5) P = flip(P);
  const { lanes, lots, waters, yard } = P, s = P.garden === 'south' ? 1 : -1;
  const buildings = [], paint = [], lamps = [], props = [];
  const rect = (kind, x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), kind]);
  let number = 0;
  const NAME = (n) => `the ${NAMES[(n * 5 + seed) % NAMES.length]}s' house`;
  const BIG = {
    supermarket: { id: 'ls-market', wall: 'brick', back: true, draw: marketPlan, extra: marketShelves, name: 'the supermarket' }, school: { id: 'ls-school', wall: 'brick', back: true, draw: schoolPlan, name: 'the school' },
    church: { id: 'ls-church', wall: 'brick', height: 6, draw: churchPlan, extra: churchPews, name: 'the church' },
  };
  for (const l of lots) {
    if (l.kind === 'home' || l.kind === 'park') continue;
    const n = ++number, along = l.door.axis === 'z', brick = l.area === 'suburb' ? 0.45 : 0.7;
    const how = BIG[l.kind] || (SHOPS[l.kind] ? { name: SHOPS[l.kind], wall: 'brick', draw: shopPlan(l.kind) } : { name: NAME(n), wall: rng() < brick ? 'brick' : 'wood', draw: (a, b) => (l.area === 'suburb' ? housePlan(rng, a, b) : centrePlan(a, b, rng)) });
    const b = townBuilding(rng, { id: `ls-h${n}`, number: n, kind: l.kind, x: l.x, z: l.z, W: along ? l.w : l.d, D: along ? l.d : l.w, door: l.door, ...how }, seed, terrain);
    if (l.area) b.area = l.area;
    buildings.push(b);
  }
  const streets = lanes.flatMap((l) => stretches(l.p).map(([a, b]) => [...a, ...b]));
  const nodes = streetNodes(streets), offNodes = (x, z, d = 5) => !nodes.some((n) => Math.hypot(n[0] - x, n[1] - z) < d);
  const onPlot = (x, z, pad = 0.6) => insidePoly(yard.plot, x, z) || polyDist(yard.plot, x, z) < pad;

  // ---- the ground: a path from every front door to its lane, the car park ----
  const doorsteps = [];
  for (const b of [{ pos: { x: 0, z: 0 }, size: { w: 16, d: 12 }, vox: { doors: [{ axis: 'z', side: -s }] } }, ...buildings]) {
    const w = doorPath(b, lanes);
    rect('paving', ...w.rect); doorsteps.push(...w.steps);
  }
  const clear = (x, z, pad = 1) => !buildings.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + pad && Math.abs(z - b.pos.z) < b.size.d / 2 + pad) && !doorsteps.some((q) => Math.hypot(q[0] - x, q[1] - z) < 1.6) && !waters.some((w) => inWater(w, x, z, 1)) && !onPlot(x, z);
  const bays = [];
  if (P.park) {
    const { x, z, w, d, door } = P.park, along = door.axis === 'z';
    rect('asphalt', x - w / 2, z - d / 2, x + w / 2, z + d / 2);
    const q = P.park.drive; // out to the lane it faces
    rect('asphalt', q.x - q.w / 2, q.z - q.d / 2, q.x + q.w / 2, q.z + q.d / 2);
    for (let k = 0; k < 4; k++) {
      const u = -4.5 + k * 3, v = -door.side * 5;
      bays.push(along ? [x + u, z + v, 0] : [x + v, z + u, Math.PI / 2]);
      if (k) { if (along) rect('line', x + u - 1.5, z + v - 2.5, x + u - 1, z + v + 2.5); else rect('line', x + v - 2.5, z + u - 1.5, x + v + 2.5, z + u - 1); }
    }
  }

  // ---- along the lanes: lamps, benches, bins, a bus stop, hydrants ----
  const lit = () => rng() < 0.7, kerbs = kerbsOf(lanes);
  const at = (k, side, out) => ({ x: +(k.x - k.d[1] * side * (k.l.w / 2 + out)).toFixed(2), z: +(k.z + k.d[0] * side * (k.l.w / 2 + out)).toFixed(2), rot: +Math.atan2(k.d[1] * side, -k.d[0] * side).toFixed(3) });
  const taken = (x, z, gap = 2.6) => lamps.some((o) => Math.hypot(o.x - x, o.z - z) < gap) || props.some((o) => Math.hypot(o.x - x, o.z - z) < gap);
  let alt = 1;
  for (const k of kerbs) {
    if (k.r > TOWN.END || (k.r > 55 && rng() < (k.r - 45) / 80)) continue;
    alt = -alt;
    for (const side of [alt, -alt]) { const q = at(k, side, 0.35); if (!clear(q.x, q.z) || taken(q.x, q.z, 8)) continue; lamps.push({ ...q, on: lit() }); break; }
  }
  const put = (look, list, out, n, gap = 3) => { let left = n; for (let t = 0; t < 60 && left > 0 && list.length; t++) { const k = list[Math.floor(rng() * list.length)], side = rng() < 0.5 ? 1 : -1, q = at(k, side, out); if (!clear(q.x, q.z, 1.4) || !offNodes(q.x, q.z, 3) || laneGap(lanes, q.x, q.z) < 0.3 || taken(q.x, q.z, gap)) continue; props.push({ look, ...q }); left--; } };
  const nearBy = kerbs.filter((k) => k.r < 85), round = kerbs.filter((k) => k.l.name === 'common');
  put('busstop', kerbs.filter((k) => k.l.name === 'road' && k.r < 95), 1.5, 2);
  put('parkbench', round, WALK + 1, 5); put('bin', round, WALK + 0.8, 3); put('bin', nearBy, WALK - 0.4, 3); put('hydrant', nearBy, WALK - 0.4, 4);
  for (const [k, w] of waters.entries()) for (const t of [0.6, 2.4, 4.3]) { const x = +(w.x + Math.cos(t + k) * (w.rx + 2)).toFixed(2), z = +(w.z + Math.sin(t + k) * (w.rz + 2)).toFixed(2); if (clear(x, z, 1.6) && laneGap(lanes, x, z) > 2.5 && !taken(x, z)) props.push({ look: 'parkbench', x, z, rot: +Math.atan2(w.x - x, w.z - z).toFixed(3) }); }
  for (const b of buildings) for (const pr of b.props) props.push({ ...pr, b: b.id });

  // ---- cars: in the car park, at the kerb, left in the middle of the road when it began ----
  const solidAt = (x, z) => lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2.8) || props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.8) || onPlot(x, z, 3) || waters.some((w) => inWater(w, x, z, 4)) || doorsteps.some((q) => Math.hypot(q[0] - x, q[1] - z) < 2.8);
  const nearest = (x, z) => buildings.reduce((best, b) => (Math.hypot(b.pos.x - x, b.pos.z - z) < Math.hypot(best.pos.x - x, best.pos.z - z) ? b : best));
  const cars = () => buildings.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
  const add = (b, x, z, rot) => { if (!carFits(x, z, rot, { buildings, cars: cars(), blocked: solidAt })) return false; b.containers.push(carContainer(b, b.containers.filter((c) => c.car).length, x, z, rot, Math.floor(rng() * CAR.LOOKS), seed, terrain)); return true; };
  const market = buildings.find((b) => b.kind === 'supermarket');
  for (const [x, z, rot] of bays) if (rng() < 0.65) add(market, x, z, rot + (rng() < 0.5 ? 0 : Math.PI));
  const wide = kerbs.filter((k) => k.l.w >= 6 && k.r < TOWN.END);
  const drive = (n, off, tilt) => { for (let k = 0, t = 0; k < n && t < 90; t++) { const c = wide[Math.floor(rng() * wide.length)], side = rng() < 0.5 ? 1 : -1, o = off(), x = c.x - c.d[1] * side * o, z = c.z + c.d[0] * side * o; if (offNodes(x, z) && add(nearest(x, z), x, z, Math.atan2(c.d[0], c.d[1]) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * tilt)) k++; } };
  drive(9, () => 1.95, 0.05); drive(6, () => rangeOf(rng, 0, 1.2), 0.6);
  parkCars(rng, buildings.filter((b) => b.area === 'suburb'), seed, terrain, { share: 0.5, trees: false, blocked: (x, z) => solidAt(x, z) || laneGap(lanes, x, z) < 1.4 });

  // ---- the gardens behind the home ----
  const G = drawGardens(rng, yard, { buildings });
  paint.push(...G.paint);
  const ends = lanes.filter((l) => l.name === 'lane').map((l) => l.p.at(-1));
  return { buildings, paint, lanes: [...lanes, ...middleLines(lanes)], waters, lamps, props, trees: G.trees, streets, yard, fixtures: G.fixtures, ends, green: P.green };
}
// the same village with the common in the south
function flip(P) {
  const p = (l) => l.map(([x, z]) => [x, -z]);
  return { ...P, garden: 'north', lanes: P.lanes.map((l) => ({ ...l, p: p(l.p) })), waters: P.waters.map((w) => ({ ...w, z: -w.z })), green: p(P.green),
    yard: { garden: 'north', plot: p(P.yard.plot).reverse(), centre: [P.yard.centre[0], -P.yard.centre[1]] },
    lots: P.lots.map((l) => ({ ...l, z: -l.z, ...(l.door?.axis === 'z' ? { door: { axis: 'z', side: -l.door.side } } : {}) })), park: P.park && { ...P.park, z: -P.park.z, drive: { ...P.park.drive, z: -P.park.drive.z }, ...(P.park.door.axis === 'z' ? { door: { axis: 'z', side: -P.park.door.side } } : {}) } };
}
