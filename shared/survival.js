// The world of Survival (survival.html), deterministic from the seed: a hamlet, a village and a town in a
// landscape of their own. survivalLand.js draws ground, roads and far places, survivalPlaces.js the
// streets and lots; here the buildings go up (townBuildings.js, as in /longsim) and the streets
// get what stands in them. Everything is dead and dark: no lamp burns, no water runs.

import { settled } from './settle.js';
import { bedsOf } from './beds.js';
import { WORLD } from './constants.js';
import { rangeOf, townBuilding, housePlan, centrePlan, shopPlan, marketPlan, marketShelves, schoolPlan, churchPlan, churchPews, lodgePlan, lonelyPlan, barnPlan } from './townBuildings.js';
import { carContainer, carFits, parkCars, CAR } from './cars.js';
import { insidePoly } from './poly.js';
import { stretches, lineDist, laneGap, gapToLanes, inWater, apart, around, kerbsOf, middleLines, doorPath, streetNodes, planter, woodShape } from './lanes.js';
import { planLand, mixSeed, EDGE } from './survivalLand.js';
import { drawHamlet, drawVillage, drawTown } from './survivalPlaces.js';
import { surfaceVyTerrain, V } from './voxel.js';
import { basinsOf } from './lakes.js';

// How many dead a house holds when the world is made, by the place it stands in; `big`: supermarket, school, police.
export const DEAD = { hamlet: [0, 1], village: [0, 3], town: [1, 3], big: [3, 5], country: [0, 2] };
const BIG = ['supermarket', 'school', 'police'];
const TREES = [1040, 1360];
const TRIES = 60;

const TOWNS = {
  hamlet: ['Kleinrode', 'Hinterbuch', 'Moosfeld', 'Eschenhof', 'Unterlinden', 'Krähwinkel', 'Birkenau'],
  village: ['Altenried', 'Lindental', 'Wiesenbach', 'Kirchdorf', 'Obersee', 'Rosenau', 'Steinbrück'],
  town: ['Falkenstadt', 'Neuburg', 'Hohenfels', 'Marienstadt', 'Königsbrunn', 'Waldkirchen', 'Rothenfels'],
};
const STREETS = ['Hauptstraße', 'Bahnhofstraße', 'Lindenweg', 'Schulstraße', 'Gartenweg', 'Kirchgasse', 'Mühlenweg', 'Ringstraße', 'Bergstraße', 'Seestraße'];
const NAMES = { house: 'Wohnhaus', farm: 'Bauernhof', barn: 'Scheune', church: 'Kirche', supermarket: 'Supermarkt', school: 'Schule', police: 'Polizei', bakery: 'Bäckerei', pharmacy: 'Apotheke', hardware: 'Eisenwaren', lookout: 'Aussichtshütte', lodge: 'Jagdhütte', lonely: 'Einsames Haus' };

// The number of the map in a save. When this file or the two that draw for it change what an existing seed
// looks like, saved worlds no longer fit: raise it, and the old one is put aside (server/reset.js).
export const MAP_VERSION = 2;

export function generateWorld(seed = WORLD.SEED_DEFAULT) {
  const why = {};
  for (let k = 0; k < TRIES; k++) {
    const P = planLand(k ? mixSeed(seed + k * 7919) : seed, seed), rng = P.rng, q = {};
    for (const [id, draw] of [['hamlet', drawHamlet], ['village', drawVillage], ['town', drawTown]]) q[id] = draw(rng, P.places[id]);
    if (!q.hamlet || !q.village || !q.town) { why.place = (why.place || 0) + 1; continue; }
    const L = settle(rng, seed, P, q), bad = survivalProblems(L);
    if (!bad.length) { settled(L); L.beds = bedsOf(L); return L; } // the beds last: they go by where everything ended up
    why[bad[0]] = (why[bad[0]] || 0) + 1;
  }
  throw new Error(`no world for seed ${seed}: ${JSON.stringify(why)}`);
}

function settle(rng, seed, P, places) {
  const terrain = { sea: false, land: P.land }, pick = (l) => l[Math.floor(rng() * l.length)], int = (a, b) => Math.floor(rangeOf(rng, a, b + 1));
  const ids = ['hamlet', 'village', 'town'], cities = ids.map((id) => ({ id, name: pick(TOWNS[id]), center: { x: P.places[id].x, z: P.places[id].z }, buildings: [] }));
  const paint = [], lamps = [], props = [], rect = (kind, x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), kind].map((v) => (typeof v === 'number' ? +v.toFixed(2) : v)));

  // ---- the three houses far out; their tracks lead up to the door ----
  const country = Object.entries(P.spots).map(([kind, s]) => {
    const [fx, fz] = s.track.at(-1), dx = fx - s.x, dz = fz - s.z, door = Math.abs(dx) > Math.abs(dz) ? { axis: 'x', side: Math.sign(dx) } : { axis: 'z', side: Math.sign(dz) };
    const [W, D] = kind === 'lodge' ? [10, 8] : [12, 10], n = door.axis === 'z' ? [0, door.side] : [door.side, 0];
    s.track.push([s.x + n[0] * (D / 2 + 3), s.z + n[1] * (D / 2 + 3)]);
    return { kind, area: 'country', x: s.x, z: s.z, W, D, w: door.axis === 'z' ? W : D, d: door.axis === 'z' ? D : W, door };
  });

  // ---- lanes ----
  const track = (p) => ({ kind: 'gravel', w: 2.5, walk: 0, name: 'track', track: true, p });
  const lanes = [...P.tracks.map(track), ...P.roads.map((p) => ({ kind: 'asphalt', w: 6, walk: 0, name: 'country', p })), ...ids.flatMap((id) => places[id].lanes.map((l) => ({ ...l, town: id })))];
  lanes.forEach((l, i) => { l.street = l.track ? 'Feldweg' : l.name === 'country' ? 'Landstraße' : l.name === 'common' ? 'Am Anger' : STREETS[(i * 3 + seed) % STREETS.length]; });
  const nearestLane = (x, z) => lanes.reduce((m, l) => (lineDist(l.p, x, z) < lineDist(m.p, x, z) ? l : m));

  // ---- buildings: the safe one of each place first ----
  const DRAW = {
    farm: (a, b) => housePlan(rng, a, b), barn: barnPlan, supermarket: marketPlan, school: schoolPlan, church: churchPlan,
    lodge: (a, b) => { const p = lodgePlan(a, b); p.more = { lodge: [['c', 'crate']], 'lodge-store': [['c', 'toolbox']] }; return p; }, // one container more than a house has, and tools
    lonely: (a, b) => { const p = lonelyPlan(a, b, rng); p.more.hall = [['c', 'locker'], ['c', 'toolbox']]; return p; },
  };
  DRAW.lookout = DRAW.lonely;
  const build = (city, lot, dead) => {
    const { kind } = lot, id = `${city.id}-b${city.buildings.length}`, n = city.buildings.length + 1, home = kind === 'house';
    const how = { back: kind === 'supermarket' || kind === 'school', height: kind === 'church' ? 6 : 3.5, wall: ['lodge', 'lookout', 'lonely', 'farm', 'barn'].includes(kind) ? 'wood' : !home || rng() < { hamlet: 0.4, village: 0.55, town: 0.75 }[lot.area] ? 'brick' : 'wood',
      draw: home ? (a, b) => (lot.area === 'hamlet' ? housePlan(rng, a, b) : centrePlan(a, b, rng)) : DRAW[kind] || shopPlan(kind), extra: kind === 'supermarket' ? marketShelves : kind === 'church' ? churchPews : undefined };
    const b = townBuilding(rng, { id, number: n, kind, name: NAMES[kind], x: lot.x, z: lot.z, W: lot.W, D: lot.D, door: lot.door, ...how }, seed, terrain);
    Object.assign(b, { cityId: city.id, area: lot.area, street: nearestLane(lot.x, lot.z).street, dead });
    if (lot.area === 'country') {
      b.place = b.name;
      if (!b.containers.some((c) => c.type === 'locker' || c.type === 'toolbox')) (b.containers.find((c) => c.type === 'crate') || b.containers[0]).type = 'toolbox'; // there was no room for it: worth the way all the same
    }
    city.buildings.push(b);
  };
  for (const c of cities) {
    const { lots, safe } = places[c.id];
    build(c, lots[safe], [0, 0]);
    lots.forEach((l, i) => { if (i !== safe) build(c, l, BIG.includes(l.kind) ? DEAD.big : DEAD[c.id]); });
  }
  for (const l of country) build(cities.reduce((m, c) => (Math.hypot(c.center.x - l.x, c.center.z - l.z) < Math.hypot(m.center.x - l.x, m.center.z - l.z) ? c : m)), l, DEAD.country);
  const buildings = cities.flatMap((c) => c.buildings);

  // ---- the ground ----
  const steps = [];
  const { market } = places.town;
  rect('paving', market.x0, market.z0, market.x1, market.z1);
  for (const b of buildings) { const w = doorPath(b, lanes); rect('paving', ...w.rect); steps.push(...w.steps); }
  const fields = places.hamlet.fields, bays = [];
  for (const f of fields) for (let v = -(f.rx > f.rz ? f.rz : f.rx) + 1; v < (f.rx > f.rz ? f.rz : f.rx) - 1; v += 2.2) { if (f.rx > f.rz) rect('soil', f.x - f.rx, f.z + v - 0.7, f.x + f.rx, f.z + v + 0.7); else rect('soil', f.x + v - 0.7, f.z - f.rz, f.x + v + 0.7, f.z + f.rz); }
  {
    const [p, q] = places.town.parks, along = p.door.axis === 'z';
    rect('asphalt', p.x - p.w / 2, p.z - p.d / 2, p.x + p.w / 2, p.z + p.d / 2); rect('asphalt', q.x - q.w / 2, q.z - q.d / 2, q.x + q.w / 2, q.z + q.d / 2);
    for (let k = 0; k < 4; k++) {
      const u = -4.5 + k * 3, v = -p.door.side * 5;
      bays.push(along ? [p.x + u, p.z + v, 0] : [p.x + v, p.z + u, Math.PI / 2]);
      if (k) { if (along) rect('line', p.x + u - 1.5, p.z + v - 2.5, p.x + u - 1, p.z + v + 2.5); else rect('line', p.x + v - 2.5, p.z + u - 1.5, p.x + v + 2.5, p.z + u - 1); }
    }
  }

  // ---- what stands along the streets ----
  const ponds = places.village.ponds, streets = lanes.flatMap((l) => stretches(l.p).map(([a, b]) => [...a, ...b])), nodes = streetNodes(streets), offNodes = (x, z, d = 5) => !nodes.some((n) => Math.hypot(n[0] - x, n[1] - z) < d);
  const parks = places.town.parks, onPark = (x, z, pad) => [...parks, ...fields].some((p) => Math.abs(x - p.x) < p.w / 2 + pad && Math.abs(z - p.z) < p.d / 2 + pad);
  const clear = (x, z, pad = 1) => !buildings.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + pad && Math.abs(z - b.pos.z) < b.size.d / 2 + pad) && !steps.some((q) => Math.hypot(q[0] - x, q[1] - z) < 1.6) && !ponds.some((w) => inWater(w, x, z, 1)) && !onPark(x, z, 0.6) && laneGap(lanes, x, z) >= 0.3;
  const taken = (x, z, gap) => lamps.some((o) => Math.hypot(o.x - x, o.z - z) < gap) || props.some((o) => Math.hypot(o.x - x, o.z - z) < gap);
  const at = (k, side, out) => ({ x: +(k.x - k.d[1] * side * (k.l.w / 2 + out)).toFixed(2), z: +(k.z + k.d[0] * side * (k.l.w / 2 + out)).toFixed(2), rot: +Math.atan2(k.d[1] * side, -k.d[0] * side).toFixed(3) });
  const kerbs = kerbsOf(lanes.filter((l) => l.town && !l.track));
  let alt = 1;
  for (const k of kerbs) {
    if (k.l.town === 'hamlet' && rng() < 0.4) continue;
    alt = -alt;
    for (const side of [alt, -alt]) { const q = at(k, side, 0.4); if (!clear(q.x, q.z) || taken(q.x, q.z, 8)) continue; lamps.push({ ...q, on: false }); break; }
  }
  const put = (look, list, out, n, gap = 3) => { for (let t = 0; t < 80 && n > 0 && list.length; t++) { const q = at(pick(list), rng() < 0.5 ? 1 : -1, out); if (!clear(q.x, q.z, 1.4) || !offNodes(q.x, q.z, 3) || taken(q.x, q.z, gap)) continue; props.push({ look, ...q }); n--; } };
  for (const [id, stops, benches, bins, hydrants] of [['hamlet', 1, 2, 2, 1], ['village', 1, 3, 4, 3], ['town', 3, 8, 10, 8]]) {
    const here = kerbs.filter((k) => k.l.town === id);
    put('busstop', here.filter((k) => k.l.w >= 6 && k.l.name !== 'common'), 1.5, stops); put('parkbench', here, 3, benches); put('bin', here, 1.6, bins); put('hydrant', here, 1.6, hydrants);
  }
  const seat = (x, z, rot) => { if (clear(x, z, 1.6) && laneGap(lanes, x, z) > 2.5 && !taken(x, z, 2.6)) props.push({ look: 'parkbench', x: +x.toFixed(2), z: +z.toFixed(2), rot: +rot.toFixed(3) }); };
  for (const w of ponds) for (const t of [0.6, 2.4, 4.3]) { const x = w.x + Math.cos(t) * (w.rx + 2), z = w.z + Math.sin(t) * (w.rz + 2); seat(x, z, Math.atan2(w.x - x, w.z - z)); }
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0]]) { const mx = (market.x0 + market.x1) / 2, x = mx + sx * ((market.x1 - market.x0) / 2 - 2), z = (market.z0 + market.z1) / 2 + sz * ((market.z1 - market.z0) / 2 - 3); seat(x, z, sx > 0 ? -Math.PI / 2 : Math.PI / 2); } // on the market place, looking at the church
  for (const b of buildings) for (const pr of b.props) props.push({ ...pr, b: b.id });

  // ---- cars: in the car park, at the kerb, left where they stood; two wrecks across each road out ----
  const lakes = P.lakes, solidAt = (x, z) => lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2.8) || props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.8) || [...ponds, ...lakes].some((w) => inWater(w, x, z, 4)) || steps.some((q) => Math.hypot(q[0] - x, q[1] - z) < 2.8) || fields.some((f) => Math.abs(x - f.x) < f.rx + 2 && Math.abs(z - f.z) < f.rz + 2);
  const nearest = (x, z) => buildings.reduce((m, b) => (Math.hypot(b.pos.x - x, b.pos.z - z) < Math.hypot(m.pos.x - x, m.pos.z - z) ? b : m)), cars = [];
  const add = (b, x, z, rot) => { if (!carFits(x, z, rot, { buildings, cars, blocked: solidAt })) return false; const c = carContainer(b, b.containers.filter((q) => q.car).length, x, z, rot, int(0, CAR.LOOKS - 1), seed, terrain); b.containers.push(c); cars.push(c.car); return true; };
  const shop = buildings.find((b) => b.kind === 'supermarket');
  for (const [x, z, rot] of bays) if (rng() < 0.7) add(shop, x, z, rot + (rng() < 0.5 ? 0 : Math.PI));
  const ends = P.roads.flatMap((p) => [p[0], p.at(-1)]).filter(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) >= EDGE);
  for (const e of ends) {
    const r = P.roads.find((p) => p[0] === e || p.at(-1) === e), from = r[0] === e ? r[1] : r.at(-2), L = Math.hypot(from[0] - e[0], from[1] - e[1]), d = [(from[0] - e[0]) / L, (from[1] - e[1]) / L];
    for (const [m, o] of [[4, -1.1], [11.2, 1.1]]) for (let t = 0; t < 20; t++) { const x = e[0] + d[0] * m - d[1] * o, z = e[1] + d[1] * m + d[0] * o; if (add(nearest(x, z), x, z, Math.atan2(d[0], d[1]) + Math.PI / 2 + rangeOf(rng, -0.35, 0.35))) break; }
  }
  const drive = (list, n, off, tilt) => { for (let k = 0, t = 0; k < n && t < 120; t++) { const c = pick(list), side = rng() < 0.5 ? 1 : -1, o = off(), x = c.x - c.d[1] * side * o, z = c.z + c.d[0] * side * o; if (offNodes(x, z) && add(nearest(x, z), x, z, Math.atan2(c.d[0], c.d[1]) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * tilt)) k++; } };
  const wide = kerbs.filter((k) => k.l.w >= 5), of = (id) => wide.filter((k) => k.l.town === id);
  drive(of('hamlet'), 2, () => 1.9, 0.05); drive(of('village'), 4, () => 1.9, 0.05); drive(of('town'), 12, () => 1.6, 0.05);
  drive([...wide, ...kerbsOf(lanes.filter((l) => l.name === 'country'))], 6, () => rangeOf(rng, 0, 1.1), 0.7);
  parkCars(rng, buildings.filter((b) => b.kind === 'house' || b.kind === 'farm'), seed, terrain, { share: 0.3, trees: false, blocked: (x, z) => solidAt(x, z) || laneGap(lanes, x, z) < 1.4 || cars.some((c) => Math.hypot(c.x - x, c.z - z) < CAR.L + 2.4) });

  // ---- what grows and what lies where ----
  const area = (kind, name) => (o) => ({ kind, x: o.x, z: o.z, rx: o.rx, rz: o.rz, name }), areas = [...P.woods.map(area('forest', 'Wald')), ...P.meadows.map(area('meadow', 'Wiese')), ...lakes.map(area('lake', 'See')), ...fields.map(area('field', 'Acker'))];
  const parked = buildings.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car)), roads = lanes, covered = paint;
  const free = (x, z) => Math.abs(x) < EDGE - 2 && Math.abs(z) < EDGE - 2 && !buildings.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2.6 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2.6)
    && roads.every((l) => lineDist(l.p, x, z) > l.w / 2 + l.walk + 1.6) && !covered.some(([x0, z0, x1, z1]) => x > x0 - 1.6 && x < x1 + 1.6 && z > z0 - 1.6 && z < z1 + 1.6)
    && ![...ponds, ...lakes].some((w) => inWater(w, x, z, 2.5)) && !parked.some((c) => Math.hypot(c.x - x, c.z - z) < 4) && !lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2) && !props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.2);
  const { trees, plant } = planter(rng, free), total = int(...TREES);
  for (const b of buildings) { if (b.area === 'country') continue; const d = b.vox.doors[0], n = d.axis === 'z' ? [0, -d.side] : [-d.side, 0], half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2, w = d.axis === 'z' ? b.size.w / 2 : b.size.d / 2; plant(2, () => { const o = half + rangeOf(rng, 3, 7), q = rangeOf(rng, -w, w); return [b.pos.x + n[0] * o + n[1] * q, b.pos.z + n[1] * o + n[0] * q]; }, 3.4, {}, 24); } // behind the houses
  { const g = places.village.greens[0], xs = g.map((p) => p[0]), zs = g.map((p) => p[1]); plant(12, () => { for (;;) { const x = rangeOf(rng, Math.min(...xs), Math.max(...xs)), z = rangeOf(rng, Math.min(...zs), Math.max(...zs)); if (insidePoly(g, x, z)) return [x, z]; } }, 5); } // on the green
  plant(230, () => [rangeOf(rng, -EDGE, EDGE), rangeOf(rng, -EDGE, EDGE)], 6, {}, 1500);
  const sum = P.woods.reduce((n, a) => n + a.rx * a.rz, 0), left = total - trees.length;
  for (const a of P.woods) plant(Math.round((left * a.rx * a.rz) / sum), woodShape(rng, a), 2.7, { wood: 1 }, 5000);

  terrain.basins = basinsOf(ponds, () => 3, seed, terrain, 0.9); // last: everything above asked for the ground as it was
  return {
    seed, mode: 'survival', bounds: P.bounds, terrain, cities, buildings: Object.fromEntries(buildings.map((b) => [b.id, b])), trees: trees.map((t, i) => ({ id: `t${i}`, ...t })),
    paint, lanes: [...lanes, ...middleLines(lanes)], streets, lamps, props, waters: ponds, areas, ends, sleepers: true,
  };
}

// What is wrong with a world: empty when all rules hold.
export function survivalProblems(L) {
  const out = [], bs = Object.values(L.buildings), boxes = bs.map((b) => ({ x: b.pos.x, z: b.pos.z, w: b.size.w, d: b.size.d })), lanes = L.lanes, { land } = L.terrain;
  boxes.forEach((b, i) => {
    if (gapToLanes(b, lanes) < 2 && bs[i].area !== 'country') out.push('a house on a lane');
    if (boxes.slice(i + 1).some((o) => apart(o, b) < 2)) out.push('two houses touch');
    if ([...land.lakes, ...L.waters].some((w) => around(b).some(([x, z]) => inWater(w, x, z, 1)))) out.push('a house in the water');
    // level all round, or the door opens into a slope
    const v = bs[i].vox, base = v.baseVy;
    for (const [x, z] of around({ ...b, w: b.w + 2, d: b.d + 2 }, 2)) if (surfaceVyTerrain(Math.floor(x / V), Math.floor(z / V), L.seed, L.terrain) !== base) { out.push('a house on a slope'); break; }
    if (doorPath(bs[i], lanes).steps.length < 1) out.push('a door without a way');
  });
  if (L.trees.length < 1000 || L.trees.length > 1400) out.push('too few trees');
  const cars = bs.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
  for (const e of L.ends) if (cars.filter((c) => Math.hypot(c.x - e[0], c.z - e[1]) < 18).length < 2) out.push('an open road');
  for (const c of L.cities) if (!c.buildings[0].spots.length) out.push('no room in a safe house');
  if (bs.some((b) => b.area === 'country' && !b.containers.some((c) => c.type === 'locker' || c.type === 'toolbox'))) out.push('nothing to find far out');
  return out;
}
