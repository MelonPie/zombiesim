// The town around the home of /longsim, deterministic from the seed like everything in
// worldgen.js. The home and its yard are the middle of it: a ring road runs right outside
// the yard wall, and the centre faces it, house beside house and the shops (a bakery, a
// pharmacy, a hardware store, the police station). Four main streets lead out; along them
// the houses stand further apart the further out they are, the supermarket and the school
// among them. Between the main streets: a park, a wood, a farm with its fields and barn, a
// meadow, in an order of their own for every seed. Pines all round.

import { rangeOf, townBuilding, housePlan, shopPlan, marketPlan, marketShelves, schoolPlan, barnPlan } from './townBuildings.js';
import { DEFAULT_YARD } from './gardens.js';
import { carContainer, carFits, parkCars, CAR } from './cars.js';

export const TOWN = {
  ST: 3, // half the width of a street (m)
  WALK: 2, // pavement beside it
  END: 96, // where the streets stop
  SPAWN: 112, // attacks come from this far out
  Q: [50, 92], // the land between the main streets, from the middle out
};

const EDGE = 28; // where the ring road round the yard begins
export const yardOf = () => DEFAULT_YARD;

const NAMES = ['Becker', 'Hoffmann', 'Schulz', 'Weber', 'Krüger', 'Lange', 'Vogel', 'Brandt', 'Seidel', 'Fuchs', 'Kühn', 'Roth', 'Peters', 'Haas', 'Busch', 'Graf'];

// ---- the town ----

// The corners walkers go by along `streets`: the ends of every line and points on it at most
// 12 m apart. server/longsim/streets.js links them.
export const STEP = 12;
export function streetNodes(streets) {
  const out = new Map();
  for (const [x0, z0, x1, z1] of streets) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / STEP));
    for (let k = 0; k <= n; k++) { const x = +(x0 + ((x1 - x0) * k) / n).toFixed(2), z = +(z0 + ((z1 - z0) * k) / n).toFixed(2); out.set(`${x},${z}`, [x, z]); }
  }
  return [...out.values()];
}

const SHOPS = { bakery: 'the bakery', pharmacy: 'the pharmacy', hardware: 'the hardware store', police: 'the police station' };

// `yard` from yardOf. Returns { buildings, paint, lamps, props, trees, streets }: `streets`
// are the lines walkers follow (server/longsim/streets.js), [x0, z0, x1, z1] that meet at
// their ends.
export function generateTown(rng, seed, terrain, yard) {
  void yard;
  const { ST, WALK, END } = TOWN, buildings = [], paint = [], lamps = [], props = [], streets = [];
  const rect = (kind) => (x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), kind]);
  const G = rect('gravel'), P = rect('paving'), A = rect('asphalt'), LINE = rect('line'), SOIL = rect('soil');
  const sides = [['north', 0, -1], ['south', 0, 1], ['east', 1, 0], ['west', -1, 0]];
  // the ring road round the yard, its pavement, the line where the centre begins
  const R0 = EDGE, R1 = R0 + 2 * ST, RC = (R0 + R1) / 2, P1 = R1 + WALK, F = P1 + 1;
  let number = 0;
  const put = (o) => { const n = ++number, b = townBuilding(rng, { ...o, number: n, id: o.id || `ls-h${n}` }, seed, terrain); if (o.area) b.area = o.area; buildings.push(b); return b; };
  // a building whose front wall stands on line `f` of a street running along `axis`, centred
  // at `c` along it, reaching `dir` away from the street
  const lot = (axis, f, dir, c, W, D, o) => put({ ...o, W, D, x: axis === 'x' ? c : f + dir * D / 2, z: axis === 'x' ? f + dir * D / 2 : c, door: axis === 'x' ? { axis: 'z', side: -dir } : { axis: 'x', side: -dir } });
  const name = () => `the ${NAMES[(number * 5 + seed) % NAMES.length]}s' house`;
  const width = (lo, hi) => 2 * Math.round(rangeOf(rng, lo / 2, hi / 2));

  // ---- the centre: house beside house along the ring road, four of them shops ----
  const frontages = [];
  for (const [, vx, vz] of sides) {
    const axis = vx ? 'z' : 'x', dir = vx || vz;
    for (const half of [-1, 1]) frontages.push({ axis, f: dir * F, dir, a0: half < 0 ? -(F - 1) : 5, a1: half < 0 ? -5 : F - 1 });
  }
  const core = [];
  for (const fr of frontages) {
    for (let a = fr.a0; ;) {
      const W = width(8, 12);
      if (a + W > fr.a1) break;
      core.push({ ...fr, c: a + W / 2, W, D: width(9, 11) });
      a += W + (rng() < 0.75 ? 1 : 3); // terraced, now and then a passage between two
    }
  }
  const shopAt = new Map();
  for (const k of Object.keys(SHOPS)) { let i; do i = Math.floor(rng() * core.length); while (shopAt.has(i)); shopAt.set(i, k); }
  core.forEach((l, i) => {
    const k = shopAt.get(i);
    lot(l.axis, l.f, l.dir, l.c, l.W, l.D, k ? { kind: k, name: SHOPS[k], wall: 'brick', draw: shopPlan(k) } : { kind: 'house', area: 'centre', name: name(), wall: rng() < 0.8 ? 'brick' : 'wood', draw: (a, b) => housePlan(rng, a, b) });
  });

  // ---- the main streets out of town, houses along them further apart the further out ----
  const big = { supermarket: { W: 30, D: 20, wall: 'brick', back: true, draw: marketPlan, extra: marketShelves, name: 'the supermarket' }, school: { W: 34, D: 22, wall: 'brick', back: true, draw: schoolPlan, name: 'the school' } };
  const out = [];
  for (const [side, vx, vz] of sides) for (const s of [-1, 1]) out.push({ side, axis: vx ? 'x' : 'z', vx, vz, s }); // a side of a main street
  const bigAt = { supermarket: out[Math.floor(rng() * out.length)] };
  do bigAt.school = out[Math.floor(rng() * out.length)]; while (bigAt.school.side === bigAt.supermarket.side);
  const near = Math.round(F + 12), parks = []; // where the centre ends
  for (const o of out) {
    // the street runs along o.axis (x for east/west): `along` is the distance from the middle
    const f = o.s * (ST + WALK + 3), r0 = Math.round(near + 2);
    let at = r0;
    const kinds = Object.entries(bigAt).filter(([, v]) => v === o).map(([k]) => k);
    for (const k of kinds) { // the big ones first, near the centre: with a car park beside the supermarket
      const B = big[k], dir = Math.sign(o.vx + o.vz), c = dir * (at + B.W / 2);
      const b = lot(o.axis, f, o.s, c, B.W, B.D, { kind: k, ...B, id: k === 'supermarket' ? 'ls-market' : 'ls-school' });
      if (k === 'supermarket') parks.push({ b, o, c, from: at, to: at + B.W });
      at += B.W + (k === 'supermarket' ? 16 : 8);
    }
    while (at < END - 12) {
      const W = width(10, 14), keep = 0.92 - 0.55 * (at - r0) / (END - r0);
      if (rng() < keep) {
        const dir = Math.sign(o.vx + o.vz), c = dir * (at + W / 2);
        lot(o.axis, f, o.s, c, W, width(9, 12), { kind: 'house', area: 'suburb', name: name(), wall: rng() < 0.45 ? 'brick' : 'wood', draw: (a, b) => housePlan(rng, a, b) });
      }
      at += W + Math.round(rangeOf(rng, 5, 14) + (at - r0) * 0.12); // whole metres: the walls stand on the voxel grid
    }
  }

  // ---- the land between them: a park, a wood, a farm, a meadow, in any order ----
  const [q0, q1] = TOWN.Q, qc = (q0 + q1) / 2, uses = ['park', 'wood', 'farm', 'meadow'].sort(() => rng() - 0.5);
  const quads = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz], i) => ({ sx, sz, use: uses[i], x0: Math.min(sx * q0, sx * q1), x1: Math.max(sx * q0, sx * q1), z0: Math.min(sz * q0, sz * q1), z1: Math.max(sz * q0, sz * q1), cx: sx * qc, cz: sz * qc }));
  const diag = (q, short = 0) => { // a track from the corner of the ring road out to the middle of it
    const a = [q.sx * RC, q.sz * RC], b = [q.cx - q.sx * short, q.cz - q.sz * short];
    streets.push([...a, ...b]);
    for (let t = 0; t <= 1; t += 0.5 / Math.hypot(b[0] - a[0], b[1] - a[1])) { const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t; G(x - 0.75, z - 0.75, x + 0.75, z + 0.75); }
  };
  let farm = null, park = null;
  for (const q of quads) {
    if (q.use !== 'meadow') diag(q, q.use === 'park' ? 6 : 0); // not into the fountain
    if (q.use === 'park') {
      park = q;
      G(q.x0 + 4, q.cz - 1, q.x1 - 4, q.cz + 1); G(q.cx - 1, q.z0 + 4, q.cx + 1, q.z1 - 4); G(q.cx - 4, q.cz - 4, q.cx + 4, q.cz + 4);
      props.push({ look: 'fountain', x: q.cx, z: q.cz, rot: 0 });
      for (const [dx, dz, rot] of [[-3.2, 2.6, Math.PI], [3.2, -2.6, 0], [-12, 2, Math.PI], [12, -2, 0], [-2, 14, Math.PI / 2], [2, -14, -Math.PI / 2]]) props.push({ look: 'parkbench', x: q.cx + dx, z: q.cz + dz, rot });
      for (const [dx, dz] of [[2.6, 3.4], [-2, -15]]) props.push({ look: 'bin', x: q.cx + dx, z: q.cz + dz, rot: 0 });
      for (const [dx, dz] of [[-5, -5], [5, 5], [-16, 2], [16, -2]]) lamps.push({ x: q.cx + dx, z: q.cz + dz, rot: 0, on: rng() < 0.7 });
    }
    if (q.use === 'farm') {
      farm = q;
      // where the track ends, the farmyard; beyond it the farmhouse and the barn, the fields to the side
      lot('x', q.cz + q.sz * 3, q.sz, q.cx - q.sx * 8, 12, 10, { kind: 'farm', name: 'the farm', wall: 'wood', draw: (a, b) => housePlan(rng, a, b) });
      lot('x', q.cz + q.sz * 3, q.sz, q.cx + q.sx * 9, 16, 12, { kind: 'barn', name: 'the barn', wall: 'wood', draw: barnPlan });
      G(q.cx - q.sx * 15, q.cz - 1, q.cx + q.sx * 18, q.cz + q.sz * 2);
      for (let k = 0; k < 7; k++) { const z = q.cz - q.sz * (5 + k * 2.2); SOIL(q.cx + q.sx * 4, z - 0.7, q.cx + q.sx * 20, z + 0.7); } // the fields, furrow by furrow
    }
  }

  // ---- the ground: tracks first, then pavements, then the streets over them ----
  for (const [side, vx, vz] of sides) {
    const a = vx || vz;
    if (vx) { P(a * R1, -ST - WALK, a * END, ST + WALK); A(a * R0, -ST, a * END, ST); } else { P(-ST - WALK, a * R1, ST + WALK, a * END); A(-ST, a * R0, ST, a * END); }
    streets.push(vx ? [a * RC, 0, a * (END - 4), 0] : [0, a * RC, 0, a * (END - 4)]);
    void side;
  }
  // the ring road: a square round the yard, the pavement outside it
  for (const s of [-1, 1]) { P(-P1, s * R1, P1, s * P1); P(s * R1, -P1, s * P1, P1); }
  for (const s of [-1, 1]) { A(-R1, s * R0, R1, s * R1); A(s * R0, -R1, s * R1, R1); }
  for (const [x0, z0, x1, z1] of [[-RC, -RC, 0, -RC], [0, -RC, RC, -RC], [RC, -RC, RC, 0], [RC, 0, RC, RC], [RC, RC, 0, RC], [0, RC, -RC, RC], [-RC, RC, -RC, 0], [-RC, 0, -RC, -RC]]) streets.push([x0, z0, x1, z1]);
  for (const b of buildings) { // a path from every front door to the pavement
    const d = b.vox.doors[0], n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }, half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2;
    const fx = b.pos.x + n.x * half, fz = b.pos.z + n.z * half;
    P(fx - 0.75 * Math.abs(n.z), fz - 0.75 * Math.abs(n.x), fx + n.x * 3 + 0.75 * Math.abs(n.z), fz + n.z * 3 + 0.75 * Math.abs(n.x));
  }
  for (const pk of parks) { // the car park beside the supermarket, with its bays
    const { o } = pk, dir = Math.sign(o.vx + o.vz), f0 = o.s * (ST + WALK), f1 = o.s * (ST + WALK + 3 + 20);
    const a0 = dir * (pk.to + 1), a1 = dir * (pk.to + 15);
    if (o.axis === 'x') A(a0, f0, a1, f1); else A(f0, a0, f1, a1);
    for (let k = 1; k < 5; k++) { const a = dir * (pk.to + 1 + k * 3); if (o.axis === 'x') LINE(a, f0 + o.s * 6, a + 0.5, f0 + o.s * 11); else LINE(f0 + o.s * 6, a, f0 + o.s * 11, a + 0.5); }
    pk.bay = (k) => { const a = dir * (pk.to + 2.5 + k * 3), b = o.s * (ST + WALK + 8.5); return o.axis === 'x' ? [a, b, 0] : [b, a, Math.PI / 2]; };
  }
  for (let t = R1 + 2; t < END - 2; t += 6) for (const [, vx, vz] of sides) { const a = vx || vz; if (vx) LINE(a * t, 0, a * (t + 3), 0.5); else LINE(0, a * t, 0.5, a * (t + 3)); } // the middle lines
  for (let t = -R1 + 3; t < R1 - 3; t += 6) for (const s of [-1, 1]) { LINE(t, s * RC, t + 3, s * RC + 0.5); LINE(s * RC, t, s * RC + 0.5, t + 3); }

  // ---- street lamps: thick in the centre, rarer out of town; some still burn ----
  const lit = () => rng() < 0.7;
  for (let t = -R1 + 4; t < R1 - 2; t += 13) for (const [, vx, vz] of sides) {
    if (Math.abs(t) < ST + 3) continue;
    const at = R1 + 0.35; // at the kerb: the pavement stays free to walk
    lamps.push(vx ? { x: vx * at, z: t, rot: vx > 0 ? -Math.PI / 2 : Math.PI / 2, on: lit() } : { x: t, z: vz * at, rot: vz > 0 ? Math.PI : 0, on: lit() });
  }
  for (const [, vx, vz] of sides) for (let t = near + 4, k = 0; t < END - 6; t += 16 + k * 2, k++) {
    if (rng() < (t - near) / 140) continue;
    const s = k % 2 ? 1 : -1, a = vx || vz, w = s * (ST + 0.35);
    lamps.push(vx ? { x: a * t, z: w, rot: s > 0 ? Math.PI : 0, on: lit() } : { x: w, z: a * t, rot: s > 0 ? -Math.PI / 2 : Math.PI / 2, on: lit() });
  }
  // the corners of the ring road: a little square each, a bench, a bin, a lamp
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const cx = sx * (P1 + 4), cz = sz * (P1 + 4);
    P(cx - 4, cz - 4, cx + 4, cz + 4);
    props.push({ look: 'parkbench', x: cx - sx * 2, z: cz + sz * 1.5, rot: sz > 0 ? Math.PI : 0 }, { look: 'bin', x: cx + sx * 2, z: cz - sz * 2, rot: 0 });
    lamps.push({ x: cx + sx * 2.5, z: cz - sz * 2.5, rot: Math.atan2(-sx, sz), on: lit() }); // beside the track out, not on it
  }
  for (const [, vx, vz] of sides) { // a bus stop where the centre ends, a hydrant or two
    const a = vx || vz, t = near + 3;
    props.push(vx ? { look: 'busstop', x: a * t, z: ST + WALK - 0.6, rot: Math.PI } : { look: 'busstop', x: -(ST + WALK - 0.6), z: a * t, rot: Math.PI / 2 });
    props.push(vx ? { look: 'hydrant', x: a * (t + 9), z: -(ST + WALK - 0.4), rot: 0 } : { look: 'hydrant', x: ST + WALK - 0.4, z: a * (t + 9), rot: 0 });
  }
  for (const b of buildings) for (const pr of b.props) props.push({ ...pr, b: b.id });

  // ---- cars: along the ring road, in the car park, left in the streets ----
  const inYard = (x, z) => Math.max(Math.abs(x), Math.abs(z)) < R0 - 0.5;
  const solidAt = (x, z) => lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2.6) || props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.6) || inYard(x, z);
  const nearest = (x, z) => buildings.reduce((best, b) => (Math.hypot(b.pos.x - x, b.pos.z - z) < Math.hypot(best.pos.x - x, best.pos.z - z) ? b : best));
  const cars = () => buildings.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
  const add = (b, x, z, rot) => { if (!carFits(x, z, rot, { buildings, cars: cars(), blocked: solidAt })) return false; b.containers.push(carContainer(b, b.containers.filter((c) => c.car).length, x, z, rot, Math.floor(rng() * CAR.LOOKS), seed, terrain)); return true; };
  for (const pk of parks) for (let k = 0; k < 4; k++) if (rng() < 0.6) { const [x, z, rot] = pk.bay(k); add(pk.b, x, z, rot + (rng() < 0.5 ? 0 : Math.PI)); }
  for (let k = 0, tries = 0; k < 10 && tries < 80; tries++) { // at the kerb of the ring road
    const t = rangeOf(rng, -R1 + 4, R1 - 4), [, vx, vz] = sides[Math.floor(rng() * 4)], kerb = R1 - 1.1;
    if (Math.abs(t) < ST + 4) continue;
    if (add(nearest(vx ? vx * kerb : t, vz ? vz * kerb : t), vx ? vx * kerb : t, vz ? vz * kerb : t, vx ? 0 : Math.PI / 2)) k++;
  }
  parkCars(rng, buildings.filter((b) => b.area === 'suburb'), seed, terrain, { share: 0.5, trees: false, blocked: solidAt });
  for (let k = 0, tries = 0; k < 6 && tries < 60; tries++) { // left in the middle of the road when it began, at an angle
    const [, vx, vz] = sides[Math.floor(rng() * 4)], t = rangeOf(rng, near + 4, END - 8), w = rangeOf(rng, -1.2, 1.2);
    const x = vx ? vx * t : w, z = vz ? vz * t : w;
    if (streetNodes(streets).some((n) => Math.hypot(n[0] - x, n[1] - z) < 5)) continue; // not where the walkers turn (streets.js)
    const rot = (vx ? Math.PI / 2 : 0) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.6;
    if (add(nearest(x, z), x, z, rot)) k++;
  }

  // ---- trees ----
  const trees = [], allCars = cars();
  const free = (x, z, gap = 2.6) => {
    if (Math.max(Math.abs(x), Math.abs(z)) < R0) return false;
    if (buildings.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2.5 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2.5)) return false;
    if (paint.some(([x0, z0, x1, z1, k]) => k !== 'soil' && x > x0 - (k === 'gravel' ? 1 : 1.6) && x < x1 + (k === 'gravel' ? 1 : 1.6) && z > z0 - 1.6 && z < z1 + 1.6)) return false;
    if (paint.some(([x0, z0, x1, z1, k]) => k === 'soil' && x > x0 - 1 && x < x1 + 1 && z > z0 - 1 && z < z1 + 1)) return false;
    if (allCars.some((c) => Math.hypot(c.x - x, c.z - z) < 3.6) || lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 1.8) || props.some((q) => Math.hypot(q.x - x, q.z - z) < 2)) return false;
    return !trees.some((t) => Math.hypot(t.x - x, t.z - z) < gap);
  };
  const plant = (x, z) => trees.push({ id: `t${trees.length}`, x: +x.toFixed(2), z: +z.toFixed(2), scale: +rangeOf(rng, 0.65, 1.15).toFixed(2) });
  const scatter = (n, at, gap, tries = n * 40) => { for (let k = 0, t = 0; k < n && t < tries; t++) { const [x, z] = at(); if (free(x, z, gap)) { plant(x, z); k++; } } };
  for (const q of quads) {
    const at = () => [rangeOf(rng, q.x0, q.x1), rangeOf(rng, q.z0, q.z1)];
    scatter({ park: 28, wood: 70, farm: 8, meadow: 14 }[q.use], at, { park: 4.2, wood: 2.7, farm: 5, meadow: 6 }[q.use]);
  }
  for (const b of buildings.filter((q) => q.kind === 'house')) { // behind the house, away from the street
    const d = b.vox.doors[0], n = d.axis === 'z' ? { x: 0, z: -d.side } : { x: -d.side, z: 0 }, half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2, wide = d.axis === 'z' ? b.size.w / 2 : b.size.d / 2;
    scatter(b.area === 'suburb' ? 2 : 1, () => { const o = half + rangeOf(rng, 3, 6), side = rangeOf(rng, -wide, wide); return [b.pos.x + n.x * o + n.z * side, b.pos.z + n.z * o + n.x * side]; }, 3.2, 20);
  }
  scatter(130, () => { const a = rng() * Math.PI * 2, r = rangeOf(rng, END - 2, END + 30); return [Math.sin(a) * r, Math.cos(a) * r]; }, 3.2, 3000);
  void farm; void park;
  return { buildings, paint, lamps, props, trees, streets };
}
