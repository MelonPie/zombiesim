import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, makeRng } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { modeOf } from '../server/modes.js';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveSnapshot } from '../server/persistence.js';
import { takeSnapshot } from '../server/reset.js';
import { joinWorld, rebindOnDeath } from '../server/Player.js';
import { terrainHeight } from '../shared/terrain.js';
import { surfaceVyTerrain, groundSupportY, makeVoxContext, V, parseVkey } from '../shared/voxel.js';
import { initWater, activateAround, LEVEL_VY } from '../server/water.js';
import { WATER, SAFETY, STRUCTURES } from '../shared/constants.js';
import { planLand, landProblems } from '../shared/survivalLand.js';
import { inWater, gapToLanes, apart, laneGap, lineDist } from '../shared/lanes.js';
import { drawHamlet, drawVillage, drawTown } from '../shared/survivalPlaces.js';
import { survivalProblems, MAP_VERSION } from '../shared/survival.js';
import { furnishTown } from '../server/furnish.js';
import { lootOf } from '../shared/items.js';
import { Streets } from '../server/longsim/streets.js';
import { bodyOpenAt } from '../server/combat.js';
import { maybeSpawnWanderer, makeHuman } from '../server/Survivor.js';
import { spawnZombie, setOut } from '../server/Zombie.js';
import { setOrder } from '../server/survivorAI.js';
import { tickMigration } from '../server/safety.js';
import { pointInBuilding } from '../shared/worldgen.js';
import { findHumanPath } from '../server/path.js';
import { cellFor } from '../server/longsim/jobs.js';
import { besideOf } from '../server/solids.js';
// where one goes to search it (jobs.js, survivorAI.js): beside a container, behind a car
const placeAt = (w, c, p, from) => { const at = !c.car && besideOf(w, w.solids.get(c.id), from); return c.car ? cellFor(w, p.x, p.z) : [at.x, at.z]; };

test('the main mode is called survival, and pages from before the deploy still get in', () => {
  assert.equal(generateWorld(7).mode, 'survival');
  for (const m of ['survival', 'main', null, 'nonsense']) assert.equal(modeOf(m), 'survival', `${m}`);
  for (const m of ['horde', 'pathdebug', 'survivors', 'battle', 'longsim', 'story']) assert.equal(modeOf(m), m);
});
test('its doors stand open', () => assert.ok([...new World(7).doors.values()].every((d) => d.open)));

// ---- the ground (shared/terrain.js, `land`) ----

const LAND = {
  base: 1, amp: 3.6, bounds: { x0: -320, z0: -320, x1: 320, z1: 320 },
  ridge: { p: [[-470, 20], [-100, -10], [120, 30], [470, 0]], w: 44, h: 13, gap: [10, 5, 12] },
  hills: [{ x: 200, z: 230, rx: 70, rz: 55, h: 8 }],
  lakes: [{ x: -200, z: -120, rx: 34, rz: 26 }],
  pads: [{ x: 60, z: -180, r: 60, y: 1.25 }],
  roads: [{ p: [[60, -120], [10, -60], [10, 5], [10, 90]], w: 6, y: [1.25, 1.25, 2, 1] }],
};
const T = { sea: false, land: LAND };

test('without land the ground is what it was', () => {
  const out = [];
  for (let i = 0; i < 500; i++) out.push(terrainHeight(((i * 137) % 700) - 300 + i * 0.13, ((i * 251) % 900) - 300 + i * 0.07, 7));
  assert.equal(createHash('sha1').update(JSON.stringify(out)).digest('hex').slice(0, 10), '0410d4788b'); // from the code before
});
test('a level place is level, a lake is under water, the ridge is a ridge with a gap in it', () => {
  const h = (x, z) => terrainHeight(x, z, 7, T);
  for (let a = 0; a < 6.3; a += 0.3) for (const r of [0, 20, 45, 59]) assert.equal(h(60 + Math.cos(a) * r, -180 + Math.sin(a) * r), 1.25);
  assert.ok(h(-200, -120) < WATER.LEVEL - 2);
  assert.ok(h(-100, -10) > h(-100, 60) + 9 && h(-100, -10) > h(-100, -80) + 9);
  assert.ok(h(10, 5) < 3, `${h(10, 5)} in the gap`);
  assert.ok(h(200, 230) > 7);
  assert.ok(Math.abs(h(10, -60) - 1.25) < 0.1 && Math.abs(h(10, 48) - 1.5) < 0.1, 'the road has the height it was given');
});
test('one can walk everywhere: no step higher than a voxel, on the map and past its edge', () => {
  let worst = 0, at = null;
  for (let gx = -900; gx < 900; gx++) {
    let up = surfaceVyTerrain(gx, -901, 7, T);
    for (let gz = -900; gz < 900; gz++) {
      const here = surfaceVyTerrain(gx, gz, 7, T), d = Math.max(Math.abs(here - up), Math.abs(here - surfaceVyTerrain(gx + 1, gz, 7, T)));
      if (d > worst) { worst = d; at = [gx * V, gz * V]; }
      up = here;
    }
  }
  assert.ok(worst <= 1, `${worst} voxels at ${at}`);
});
test('the heights are worked out in under a second, once', () => {
  const land = structuredClone(LAND), t = performance.now();
  terrainHeight(0, 0, 7, { sea: false, land });
  assert.ok(performance.now() - t < 1000);
});
test('water lies in the lakes and nowhere else', () => {
  const ctx = makeVoxContext({ buildings: [], seed: 7, destroyed: new Set(), terrain: T }), water = initWater(ctx, 7, LAND.bounds), { x, z, rx, rz } = LAND.lakes[0];
  assert.ok(water.size > 5000);
  for (const k of water.keys()) { const [gx, , gz] = parseVkey(k); assert.ok(((gx * V - x) / (rx + 2)) ** 2 + ((gz * V - z) / (rz + 2)) ** 2 < 1, `water at ${gx * V},${gz * V}`); }
  assert.ok(water.has(`${x / V},${Math.floor(WATER.LEVEL / V)},${z / V}`));
});
test('the lakes are 5 m deep with a flat bed', () => {
  for (const seed of SEEDS) {
    const { terrain } = generateWorld(seed), rows = (gx, gz) => LEVEL_VY - surfaceVyTerrain(gx, gz, seed, terrain);
    terrain.land.lakes.forEach((l, i) => {
      const inside = (gx, gz) => (((gx + 0.5) * V - l.x) / l.rx) ** 2 + (((gz + 0.5) * V - l.z) / l.rz) ** 2 < 1, at = `seed ${seed}, lake ${i}`;
      let most = 0, wet = 0, deep = 0, step = 0;
      for (let gx = Math.floor((l.x - l.rx) / V); gx * V < l.x + l.rx; gx++) for (let gz = Math.floor((l.z - l.rz) / V); gz * V < l.z + l.rz; gz++) {
        if (!inside(gx, gz)) continue;
        const n = rows(gx, gz);
        most = Math.max(most, n); if (n > 0) wet++; if (n >= 4) deep++;
        if (inside(gx + 1, gz)) step = Math.max(step, Math.abs(n - rows(gx + 1, gz)));
        if (inside(gx, gz + 1)) step = Math.max(step, Math.abs(n - rows(gx, gz + 1)));
      }
      assert.equal(most, 10, at); assert.ok(deep >= wet * 0.6, `${at}: ${deep} of ${wet} columns are 2 m deep`); assert.ok(step <= 1, `${at}: a step of ${step} rows`);
    });
  }
});
// The running world is kept (#85): whoever changes this hash raises MAP_VERSION, or takes it anew after a change that is no change of the map.
test('deeper lakes move nothing else', () => assert.equal(createHash('md5').update(JSON.stringify(generateWorld(31802))).digest('hex').slice(0, 8), 'e799b9e5'));

// ---- the landscape (shared/survivalLand.js) ----

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
const lands = new Map();
const landOf = (seed) => { if (!lands.has(seed)) lands.set(seed, planLand(seed)); return lands.get(seed); };
const everyFew = (p, step, f) => { for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / step)); for (let k = i === 1 ? 0 : 1; k <= n; k++) f(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n); } };
const steepest = (p, t, seed) => { let last = null, worst = 0; everyFew(p, 4, (x, z) => { const y = terrainHeight(x, z, seed, t); if (last) worst = Math.max(worst, Math.abs(y - last.y) / Math.hypot(x - last.x, z - last.z)); last = { x, z, y }; }); return worst; };

test('landscape: ridge, hills, lakes and places keep the rules', () => {
  for (const seed of SEEDS) {
    const P = landOf(seed), { land, places } = P, say = (s) => `seed ${seed}: ${s}`;
    assert.deepEqual(landProblems(P, seed), [], say('problems'));
    const side = ({ x, z }) => { const p = land.ridge.p, i = Math.max(1, p.findIndex((q) => q[0] > x)); return Math.sign(z - p[i][1]); };
    assert.equal(side(places.hamlet), side(places.village)); assert.equal(side(places.town), -side(places.village), say('the town behind the ridge'));
    assert.ok(land.ridge.h >= 10 && land.ridge.h <= 14); assert.ok(land.hills.length >= 2 && land.hills.length <= 3 && land.hills.every((h) => h.h >= 6 && h.h <= 9));
    assert.equal(P.lakes.length, 3);
    for (const [name, o] of Object.entries(places)) {
      const shore = Math.min(...P.lakes.map((l) => Math.min(...Array.from({ length: 48 }, (_, i) => Math.hypot(l.x + Math.cos(i / 7.6) * l.rx - o.x, l.z + Math.sin(i / 7.6) * l.rz - o.z)))));
      assert.ok(shore <= o.r + 60 && shore >= o.r + 8, say(`${name}: the nearest shore is ${shore} m from its middle`));
    }
    for (const l of P.lakes) assert.ok(2 * Math.max(l.rx, l.rz) >= 45 && 2 * Math.max(l.rx, l.rz) <= 100, say('size of a lake'));
  }
});
test('landscape: roads are gentle, tracks can be climbed, both stay out of the water', () => {
  for (const seed of SEEDS) {
    const P = landOf(seed), t = { sea: false, land: P.land };
    for (const r of P.roads) assert.ok(steepest(r, t, seed) <= 1 / 6, `seed ${seed}: a road of ${steepest(r, t, seed)}`);
    for (const r of P.tracks) assert.ok(steepest(r, t, seed) <= 1 / 2, `seed ${seed}: a track of ${steepest(r, t, seed)}`);
    for (const r of [...P.roads, ...P.tracks]) everyFew(r, 4, (x, z) => assert.ok(P.lakes.every((l) => !inWater(l, x, z, 8)), `seed ${seed}: water at a road`));
  }
});
test('landscape: no step anybody would have to jump, and it goes on past the edge', () => {
  for (const seed of [1, 2, 3, 4]) {
    const { land } = landOf(seed), t = { sea: false, land };
    let worst = 0;
    for (let gx = -840; gx < 840; gx += 1) { let up = null; for (let gz = -840; gz < 840; gz += 1) { const h = surfaceVyTerrain(gx, gz, seed, t); if (up !== null) worst = Math.max(worst, Math.abs(h - up)); up = h; } }
    for (let gz = -840; gz < 840; gz += 1) { let up = null; for (let gx = -840; gx < 840; gx += 1) { const h = surfaceVyTerrain(gx, gz, seed, t); if (up !== null) worst = Math.max(worst, Math.abs(h - up)); up = h; } }
    assert.ok(worst <= 1, `seed ${seed}: ${worst}`);
  }
});
test('landscape: every seed is another one, turned and mirrored too', () => {
  const all = SEEDS.map(landOf);
  assert.ok(all.some((P) => P.places.town.z > 0) && all.some((P) => P.places.town.z < 0), 'the town in the north and in the south');
  assert.ok(all.some((P) => P.places.hamlet.x > 0) && all.some((P) => P.places.hamlet.x < 0), 'the hamlet in the east and in the west');
  const shapes = all.map((P) => P.land.ridge.p.map(([x, z]) => `${Math.abs(x)},${Math.abs(z)}`).sort().join(' '));
  assert.equal(new Set(shapes).size, shapes.length);
});

// ---- the three places (shared/survivalPlaces.js) ----

const drawn = new Map();
const placesOf = (seed) => { if (!drawn.has(seed)) { const P = landOf(seed), rng = makeRng(seed * 31 + 5); drawn.set(seed, { hamlet: drawHamlet(rng, P.places.hamlet), village: drawVillage(rng, P.places.village), town: drawTown(rng, P.places.town) }); } return drawn.get(seed); };
const countOf = (lots, k) => lots.filter((l) => l.kind === k).length;

test('places: the right number of buildings, apart, on level ground and on no lane', () => {
  const RANGE = { hamlet: [8, 12], village: [18, 24], town: [40, 50] };
  for (const seed of SEEDS) for (const [name, q] of Object.entries(placesOf(seed))) {
    const o = landOf(seed).places[name], say = `seed ${seed} ${name}`;
    assert.ok(q.lots.length >= RANGE[name][0] && q.lots.length <= RANGE[name][1], `${say}: ${q.lots.length}`);
    q.lots.forEach((l, i) => {
      assert.equal(l.area, name);
      assert.ok(gapToLanes(l, q.lanes) >= 2.4, `${say}: ${l.kind} at ${l.x},${l.z} on a lane`);
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) assert.ok(Math.hypot(l.x + (sx * l.w) / 2 - o.x, l.z + (sz * l.d) / 2 - o.z) <= o.r, `${say}: ${l.kind} at ${l.x},${l.z} over the edge`);
      for (const m of q.lots.slice(i + 1)) assert.ok(apart(l, m) >= 2, `${say}: ${l.kind} and ${m.kind} at ${l.x},${l.z}`);
      for (const w of q.ponds) assert.ok(!inWater(w, l.x, l.z, Math.hypot(l.w, l.d) / 2), `${say}: in the pond`);
    });
    const s = q.lots[q.safe];
    assert.equal(s.kind, 'house'); assert.ok(Math.hypot(s.x - o.x, s.z - o.z) <= 40, `${say}: the safe house is far out`);
  }
});
test('places: what has to stand there', () => {
  for (const seed of SEEDS) {
    const { hamlet, village, town } = placesOf(seed);
    for (const k of ['farm', 'barn']) assert.equal(countOf(hamlet.lots, k), 1);
    assert.equal(hamlet.fields.length, 1);
    for (const k of ['church', 'bakery', 'pharmacy', 'hardware']) assert.equal(countOf(village.lots, k), 1, `${seed} ${k}`);
    assert.equal(village.ponds.length, 1); assert.equal(village.greens.length, 1);
    for (const k of ['church', 'supermarket', 'school', 'police']) assert.equal(countOf(town.lots, k), 1, `${seed} ${k}`);
    const shops = town.lots.filter((l) => ['bakery', 'pharmacy', 'hardware'].includes(l.kind)).length;
    assert.ok(shops >= 5 && shops <= 8, `${seed}: ${shops} shops`);
    assert.equal(town.parks.length, 2); // the car park and the way into it
  }
});
test('places: every gate is on a lane, all lanes hang together', () => {
  for (const seed of SEEDS) for (const [name, q] of Object.entries(placesOf(seed))) {
    for (const g of landOf(seed).places[name].gates) assert.ok(q.lanes.some((l) => l.p.some((c) => c[0] === g[0] && c[1] === g[1])), `seed ${seed} ${name}: no lane at ${g}`);
    const seen = new Set([0]), todo = [0], key = (c) => `${c}`;
    while (todo.length) { const a = new Set(q.lanes[todo.pop()].p.map(key)); q.lanes.forEach((l, i) => { if (!seen.has(i) && l.p.some((c) => a.has(key(c)))) { seen.add(i); todo.push(i); } }); }
    assert.equal(seen.size, q.lanes.length, `seed ${seed} ${name}: a lane apart`);
  }
});
test('places: the town is no chessboard', () => {
  for (const seed of SEEDS) {
    const { lanes, blocks } = placesOf(seed).town, streets = lanes.filter((l) => l.kind === 'asphalt');
    assert.ok(streets.length >= 6 && streets.length <= 8, `${seed}: ${streets.length} streets`);
    assert.ok(streets.some((l) => l.p.slice(1).some((b, i) => { const a = l.p[i], dx = Math.abs(b[0] - a[0]), dz = Math.abs(b[1] - a[1]); return Math.min(dx, dz) > 0.25 * Math.max(dx, dz); })), `${seed}: all square`);
    assert.ok(Math.max(...blocks) >= Math.min(...blocks) * 1.33, `${seed}: blocks of ${blocks}`);
  }
});

// ---- the whole world (shared/survival.js) ----

const layouts = new Map();
const layoutOf = (seed) => { if (!layouts.has(seed)) layouts.set(seed, generateWorld(seed)); return layouts.get(seed); };
const furnished = (layout, more = {}) => {
  const w = new World(layout.seed, { layout, wanderers: false, migration: false, populate: false, ...more });
  if (!w.structures.has('town:prop:0')) furnishTown(w, layout);
  return w;
};
const cansIn = (type) => { const t = lootOf(type), sum = t.reduce((n, e) => n + e[3], 0); return 1.5 * t.filter((e) => e[0] === 'food').reduce((n, [, lo, hi, w]) => n + ((lo + hi) / 2) * (w / sum), 0); };

for (const part of [0, 1, 2, 3]) test(`world: the rules hold, seeds ${SEEDS.filter((s) => s % 4 === part)}`, () => {
  for (const seed of SEEDS.filter((s) => s % 4 === part)) {
    const L = layoutOf(seed), say = `seed ${seed}`;
    assert.deepEqual(survivalProblems(L), [], say);
    assert.ok(JSON.stringify(L).length < 900e3, `${say}: ${JSON.stringify(L).length} bytes`);
    assert.deepEqual(L.cities.map((c) => c.id), ['hamlet', 'village', 'town']); assert.equal(L.mode, 'survival');
    for (const c of L.cities) { const b = c.buildings[0]; assert.equal(b.kind, 'house'); assert.deepEqual(b.dead, [0, 0], `${say}: the safe house of ${c.id}`); assert.ok(b.spots.length); }
    assert.ok(L.lamps.length > 30 && L.lamps.every((l) => !l.on), `${say}: ${L.lamps.length} lamps`);
    assert.ok(L.trees.length >= 1000 && L.trees.length <= 1400, `${say}: ${L.trees.length} trees`);
    for (const k of ['forest', 'meadow', 'lake']) assert.ok(L.areas.some((a) => a.kind === k), `${say}: no ${k}`);
    const country = Object.values(L.buildings).filter((b) => b.area === 'country');
    assert.equal(country.length, 3);
    for (const b of country) assert.ok(b.containers.some((c) => ['locker', 'toolbox'].includes(c.type)), `${say}: ${b.name}`);
    for (const b of Object.values(L.buildings)) { assert.ok(b.dead[0] <= b.dead[1]); assert.ok(L.cities.find((c) => c.id === b.cityId).buildings.includes(b)); }
    // two wrecks across every road at the edge
    const cars = Object.values(L.buildings).flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
    for (const e of L.ends) assert.ok(cars.filter((c) => Math.hypot(c.x - e[0], c.z - e[1]) < 18).length >= 2, `${say}: nothing across the road at ${e}`);
  }
});
test('world: the same seed gives the same one, quickly', () => {
  const took = [], draw = () => { const t = performance.now(), s = JSON.stringify(generateWorld(5)); took.push(performance.now() - t); return s; }, a = draw();
  assert.equal(draw(), a);
  assert.ok(Math.min(...took) < 5000, `${took.map(Math.round)} ms`); // 650 ms on a quiet machine; this is for one that draws again and again
});
test('world: nothing stands in water, in a house or on a road', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const L = layoutOf(seed), roads = L.lanes.filter((l) => l.kind !== 'line'), bs = Object.values(L.buildings), lakes = L.areas.filter((a) => a.kind === 'lake');
    const inHouse = (x, z, pad) => bs.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + pad && Math.abs(z - b.pos.z) < b.size.d / 2 + pad);
    for (const [what, list, off, house] of [['tree', L.trees, 1.5, 2], ['lamp', L.lamps, 0.1, 0.3], ['prop', L.props.filter((p) => !p.b), 0.2, 0.5]]) for (const q of list) {
      assert.ok(laneGap(roads, q.x, q.z) >= off, `seed ${seed}: ${what} on a road at ${q.x},${q.z}`);
      assert.ok(!inHouse(q.x, q.z, house), `seed ${seed}: ${what} in a house at ${q.x},${q.z}`);
      assert.ok(![...lakes, ...L.waters].some((w) => inWater(w, q.x, q.z)), `seed ${seed}: ${what} in water at ${q.x},${q.z}`);
    }
    for (const b of bs) assert.ok(!lakes.some((w) => inWater(w, b.pos.x, b.pos.z, 14)), `seed ${seed}: ${b.name} in a lake`);
  }
});
test('world: every place holds nine cans on average', () => {
  const sum = { hamlet: 0, village: 0, town: 0 };
  for (let seed = 1; seed <= 10; seed++) for (const c of layoutOf(seed).cities) sum[c.id] += c.buildings.flatMap((b) => b.containers).reduce((s, q) => s + cansIn(q.type), 0) / 10;
  for (const [k, n] of Object.entries(sum)) assert.ok(n >= 9, `${k}: ${n.toFixed(1)}`);
});
// a bed may stand on a place of the dead: they step off it (#27)
const underBed = (w, x, z) => !!w.solids.at(x, z, 0.35, undefined, 'bed');
for (const seed of SEEDS) test(`world: every door, container and place of the dead is reached on foot from the street, seed ${seed}`, () => {
  const w = furnished(layoutOf(seed)), streets = new Streets({ streets: w.layout.streets, yard: { plot: [], centre: [0, 0], garden: 'south' } }), Y = (x, z) => w.supportHeight(x, z, 60);
  const endsAt = (from, x, z) => { const r = findHumanPath(w, from, x, z), e = r.path?.at(-1) || from; return Math.hypot(e.x - x, e.z - z); };
  const stand = streets.nodes.filter((n) => bodyOpenAt(w, n.x, n.z)); // a wreck stands across the road on some
  for (const b of Object.values(w.buildings)) {
    const floor = b.baseY + V, d = [...w.doors.values()].find((q) => q.buildingId === b.id), n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }, x0 = d.x + n.x * 1.6, z0 = d.z + n.z * 1.6, from = { x: x0, z: z0, y: Y(x0, z0) };
    assert.ok(Math.abs(from.y - floor) < 0.3, `${b.name}: the doorstep is ${from.y - floor} m off the floor`);
    const s = streets.nodes[streets.nearest(x0, z0)];
    assert.ok(endsAt({ ...s, y: Y(s.x, s.z) }, x0, z0) < 0.9, `${b.name} at ${b.pos.x},${b.pos.z}: the door from the street`);
    for (const c of b.containers) {
      const p = w._containerWorld(b, c), at = c.car ? { ...stand.reduce((m, q) => (Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(m.x - p.x, m.z - p.z) ? q : m)) } : from; at.y = Y(at.x, at.z); if (!c.car) at.y = from.y;
      const [x, z] = placeAt(w, c, p, at);
      assert.ok(Math.hypot(x - p.x, z - p.z) < 1.8 && endsAt(at, x, z) < 0.9, `${b.name} ${c.id} ${c.type} at ${p.x},${p.z}`);
    }
    for (const [x, z] of b.spots.filter(([x, z], i) => i % 4 === 0 && !underBed(w, x, z))) assert.ok(endsAt(from, x, z) < 1.2, `${b.name}: spot ${x},${z}`);
  }
  // and the three places hang together along the streets, over the ridge as well
  const D = streets.from(0).dist;
  assert.ok(D.every((v) => v < Infinity), 'a street apart');
});

// ---- who lives in it ----

const worldOf = (seed, more = {}) => new World(seed, { layout: structuredClone(layoutOf(seed)), wanderers: false, migration: false, water: false, ...more });
const body = (w, x, z, more = {}) => { const h = makeHuman(w, { x, z, name: 'P', faction: true, hp: 1e9 }); h.controller = 'c'; h.maxHp = 1e9; h.input = {}; h.belt = []; Object.assign(h, { y: groundSupportY(w.vctx, x, z), ...more }); return h; };
const outOf = (w, b, m) => { const d = [...w.doors.values()].find((q) => q.buildingId === b.id); return d.axis === 'z' ? [d.x, d.z + d.side * m] : [d.x + d.side * m, d.z]; };

test('the dead: as many as the place says, in their rooms, none in the safe houses', () => {
  for (const seed of [3, 6]) {
    const w = worldOf(seed), n = {};
    for (const z of w.zombies.values()) { n[z.buildingId] = (n[z.buildingId] || 0) + 1; assert.ok(w.buildings[z.buildingId].spots.some(([x, y]) => x === z.x && y === z.z) && !underBed(w, z.x, z.z)); }
    for (const b of Object.values(w.buildings)) assert.ok((n[b.id] || 0) <= b.dead[1] && ((n[b.id] || 0) >= b.dead[0] || b.spots.length < 8), `${b.name}: ${n[b.id]} of ${b.dead}`);
    for (const id of w.safeSpawnBuildings) { assert.ok(!n[id]); assert.equal(w.buildings[id].safety, 'safe'); }
    assert.ok(w.zombies.size > 60, `${w.zombies.size}`);
  }
});
test('the dead sleep while nobody is near, and come for whom they see', () => {
  const w = worldOf(3), all = [...w.zombies.values()], was = all.map((z) => [z.x, z.z]), run = (n) => { for (let i = 0; i < n; i++) w.tick(1 / 15); };
  run(100);
  all.forEach((z, i) => assert.deepEqual([z.x, z.z], was[i]));
  const b = Object.values(w.buildings).find((q) => q.area === 'town' && q.kind === 'house' && q.dead[1]), [x, z] = outOf(w, b, 9);
  for (const o of all) w.zombies.delete(o.id);
  const one = spawnZombie(w, b.id, ...outOf(w, b, 1)); w.groundEntity(one); body(w, x, z);
  run(60);
  assert.ok(Math.hypot(one.x - x, one.z - z) < 3, `still ${Math.hypot(one.x - x, one.z - z)} m away`);
});
test('the dead: whoever followed somebody out goes home again, and does not follow for ever', () => {
  const w = worldOf(3); w.zombies.clear();
  const b = Object.values(w.buildings).find((q) => q.area === 'village' && q.kind === 'house' && q.dead[1]), z = spawnZombie(w, b.id, ...outOf(w, b, 1)); w.groundEntity(z);
  const h = body(w, ...outOf(w, b, 6)), [ax, az] = outOf(w, b, 1), [bx, bz] = outOf(w, b, 6), n = [(bx - ax) / 5, (bz - az) / 5];
  let far = 0, back = false;
  for (let i = 0; i < 15 * 90; i++) { if (i < 200) { h.x += n[0] * 0.25; h.z += n[1] * 0.25; } h.y = w.supportHeight(h.x, h.z, 60); w.tick(1 / 15); far = Math.max(far, Math.hypot(z.x - b.pos.x, z.z - b.pos.z)); if (i === 200) { h.x = b.pos.x - n[0] * 30; h.z = b.pos.z - n[1] * 30; } if (far > 9 && pointInBuilding(b, z.x, z.z)) back = true; }
  assert.ok(far > 9 && far < 24, `it went ${far.toFixed(1)} m from its house`);
  assert.ok(back, `it stands at ${Math.hypot(z.x - b.pos.x, z.z - b.pos.z).toFixed(1)} m, ${z.state}`);
});
test('the dead move house: they arrive or give up, and never stand pressed against anything', () => {
  let arrived = 0;
  for (let k = 0; k < 20; k++) {
    const w = worldOf([1, 2, 3, 4][k % 4]), full = Object.values(w.buildings).filter((b) => b.area !== 'country' && b.spots.length && !w.safeSpawnBuildings.includes(b.id)), b = full[(k * 13) % full.length];
    w.zombies.clear();
    const z = spawnZombie(w, b.id, ...b.spots[0]); w.groundEntity(z); body(w, b.pos.x + 70, b.pos.z + 40, { spectator: true });
    const next = full.filter((o) => o !== b).sort((p, q) => Math.hypot(p.pos.x - b.pos.x, p.pos.z - b.pos.z) - Math.hypot(q.pos.x - b.pos.x, q.pos.z - b.pos.z))[k % 3];
    z.buildingId = next.id; setOut(w, z, ...next.spots[0], { from: b.id });
    let since = 0, at = [z.x, z.z], worst = 0;
    for (let i = 0; i < 15 * 95 && z.migrateTo; i++) { w.tick(1 / 15); if (Math.hypot(z.x - at[0], z.z - at[1]) > 0.5) { at = [z.x, z.z]; since = i; } worst = Math.max(worst, (i - since) / 15); }
    assert.ok(!z.migrateTo && z.state === 'idle', `try ${k}: still on its way`); assert.ok(worst < 10, `try ${k}: stood for ${worst} s`);
    if (pointInBuilding(next, z.x, z.z)) arrived++;
  }
  assert.ok(arrived >= 17, `${arrived} of 20 arrived`);
});
test('the dead set out near a player only, and never for a safe house', () => {
  const w = worldOf(4), c = w.cities[2].center, go = () => { w._migrationTimer = SAFETY.MIGRATION_INTERVAL; tickMigration(w, 0.1); return [...w.zombies.values()].filter((z) => z.migrateTo); };
  assert.equal(go().length, 0);
  body(w, c.x, c.z);
  let out; for (let i = 0; i < 12; i++) out = go(); // twelve rounds, one every 20 s
  assert.ok(out.length > 5, `${out.length}`);
  for (const z of out) { assert.ok(Math.hypot(z.x - c.x, z.z - c.z) < 121); assert.ok(!w.safeSpawnBuildings.includes(z.buildingId)); }
});
test('wanderers appear on a street of a place', () => {
  const w = worldOf(5), roads = w.layout.lanes, dice = Math.random;
  for (let i = 0; i < 20; i++) {
    let n = 0; Math.random = () => (n++ ? dice() : 0); // the first throw is whether anybody comes at all
    try { maybeSpawnWanderer(w); } finally { Math.random = dice; }
    const [h] = [...w.humans.values()]; w.humans.clear();
    assert.ok(h, `nobody at ${i}`); assert.ok(laneGap(roads, h.x, h.z) < 0.1 && bodyOpenAt(w, h.x, h.z) && w.cities.some((c) => Math.hypot(c.center.x - h.x, c.center.z - h.z) < 80));
  }
});
test('the dead find their way from room to room', () => {
  const late = [];
  for (let k = 0; k < 24; k++) {
    const w = worldOf([1, 2, 3][k % 3]), houses = Object.values(w.buildings).filter((b) => b.spots.length > 3), b = houses[(k * 7) % houses.length], far = b.spots.map((s) => [Math.hypot(s[0] - b.spots[0][0], s[1] - b.spots[0][1]), s]).sort((p, q) => q[0] - p[0])[0][1];
    w.zombies.clear();
    const z = spawnZombie(w, b.id, ...b.spots[0]); w.groundEntity(z); z.relentless = true; body(w, ...far);
    let i = 0; while (i < 15 * 30 && Math.hypot(z.x - far[0], z.z - far[1]) > 1.6) { w.tick(1 / 15); i++; }
    if (i >= 15 * 30 || w.destroyed.size) late.push(`${k}: ${b.kind} ${b.id}, ${w.destroyed.size} gnawed, ${Math.hypot(z.x - far[0], z.z - far[1]).toFixed(1)} m left`);
  }
  assert.deepEqual(late, []);
});
for (const [seed, over] of [[1, false], [1, true], [2, false], [2, true]]) test(`a survivor follows from the ${over ? 'town over the ridge to the hamlet' : 'hamlet through the gap to the town'}, seed ${seed}`, () => {
  const w = worldOf(seed, { populate: false }), L = w.layout, [hx, tx] = [L.cities[0].center, L.cities[2].center], [gx, gz] = L.terrain.land.ridge.gap;
  const not = over ? (l) => lineDist(l.p, gx, gz) < 3 : (l) => l === L.lanes[0]; // the way that is not to be taken
  const S = new Streets({ streets: L.lanes.filter((l) => l.kind !== 'line' && !not(l)).flatMap((l) => l.p.slice(1).map((b, i) => [...l.p[i], ...b])), yard: { plot: [], centre: [0, 0], garden: 'south' } });
  const free = (c) => S.nodes.map((n, i) => [Math.hypot(n.x - c.x, n.z - c.z), i]).filter(([, i]) => bodyOpenAt(w, S.nodes[i].x, S.nodes[i].z)).sort((a, b) => a[0] - b[0])[0][1];
  const way = S.route(...(over ? [free(tx), free(hx)] : [free(hx), free(tx)])).map((i) => S.nodes[i]);
  assert.ok(way.length > 25, `${way.length} corners`);
  const h = body(w, way[0].x, way[0].z), f = makeHuman(w, { x: way[0].x + 1.5, z: way[0].z, faction: true, hp: 100, name: 'F' }); f.y = h.y; assert.ok(setOrder(w, h, f, 'follow'));
  let worst = 0;
  for (let i = 1; i < way.length; i++) { const a = way[i - 1], b = way[i], n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (2.6 / 15)); for (let k = 1; k <= n; k++) { h.x = a.x + ((b.x - a.x) * k) / n; h.z = a.z + ((b.z - a.z) * k) / n; h.y = w.supportHeight(h.x, h.z, h.y + 1.2); w.tick(1 / 15); worst = Math.max(worst, Math.hypot(f.x - h.x, f.z - h.z)); } }
  for (let i = 0; i < 60; i++) w.tick(1 / 15);
  assert.ok(Math.hypot(f.x - h.x, f.z - h.z) < 10, `${Math.hypot(f.x - h.x, f.z - h.z).toFixed(0)} m behind at the end`);
  assert.ok(worst < 25, `once ${worst.toFixed(0)} m behind`);
});
test('water: a lake that is dug into runs out, and only what has changed is sent', () => {
  const w = new World(2, { layout: structuredClone(layoutOf(2)), wanderers: false, migration: false, populate: false }), full = w.water.size, l = w.layout.areas.find((a) => a.kind === 'lake');
  const sum = (m) => { let n = 0; for (const f of m.values()) n += f; return n; }, before = sum(w.water);
  for (let i = 0; i < 30; i++) w.tick(1 / 15);
  assert.equal(w.water.size, full); assert.deepEqual(w.netWater(), { changed: [] }); assert.equal(w.waterActive.size, 0);
  // a shaft in the bed of the lake
  const gx = Math.floor(l.x / V), gz = Math.floor(l.z / V);
  for (let gy = -9; gy > -20; gy--) for (let d = 0; d < 9; d++) { const [x, z] = [gx + (d % 3), gz + Math.floor(d / 3)]; w.destroyed.add(`${x},${gy},${z}`); activateAround(w, x, gy, z); }
  for (let i = 0; i < 400; i++) w.tick(1 / 15);
  const { changed } = w.netWater(), seen = new Map(initWater(w.vctx, 2, w.layout.bounds)); // what the browser makes of it
  assert.ok(changed.length > 50 && changed.length < full);
  for (const [k, f] of changed) if (f > 0) seen.set(k, f); else seen.delete(k);
  assert.equal(seen.size, w.water.size); for (const [k, f] of w.water) assert.equal(seen.get(k), f);
  assert.equal(sum(w.water), before, 'none is lost');
});

// ---- the old world put away, the new one kept (server/reset.js) ----

const folder = async (f) => { const dir = await mkdtemp(join(tmpdir(), 'zs-reset-')); try { await f(dir, join(dir, 'world.json')); } finally { await rm(dir, { recursive: true, force: true }); } };
const read = async (p) => JSON.parse(await readFile(p, 'utf8'));
test('a save of the old map is renamed, never lost', () => folder(async (dir, p) => {
  await writeFile(p, JSON.stringify({ seed: 5, globalInventory: { wood: 9 } }));
  assert.equal(await takeSnapshot(p, 2, '2026-12-24'), null);
  assert.equal((await read(join(dir, 'world.2026-12-24.json'))).globalInventory.wood, 9); assert.ok(!existsSync(p));
  await writeFile(p, JSON.stringify({ seed: 6, map: 1 })); // a second one of the same day gets a name of its own
  assert.equal(await takeSnapshot(p, 2, '2026-12-24'), null);
  assert.equal((await read(join(dir, 'world.2026-12-24-2.json'))).seed, 6); assert.equal((await read(join(dir, 'world.2026-12-24.json'))).seed, 5);
  assert.equal(await takeSnapshot(p, 2, '2026-12-24'), null); // none there
}));
test('a save of this map is loaded, and nothing is renamed', () => folder(async (dir, p) => {
  await writeFile(p, JSON.stringify({ seed: 5, map: 2 }));
  assert.deepEqual(await takeSnapshot(p, 2, '2026-12-24'), { seed: 5, map: 2 });
  assert.ok(existsSync(p) && !existsSync(join(dir, 'world.2026-12-24.json')));
}));
test('a save that cannot be read, or not be put aside, stops the server and stays where it is', () => folder(async (dir, p) => {
  await writeFile(p, '{"seed": 5, "globalInv');
  await assert.rejects(takeSnapshot(p, 2), /cannot be read/); assert.equal(await readFile(p, 'utf8'), '{"seed": 5, "globalInv');
  await writeFile(p, '{"seed":5}');
  if (process.getuid?.() === 0) return; // root may write anywhere
  await chmod(dir, 0o500);
  try { await assert.rejects(takeSnapshot(p, 2)); assert.equal(await readFile(p, 'utf8'), '{"seed":5}'); } finally { await chmod(dir, 0o700); }
}));
test('saving leaves a whole file behind, whatever happens to the server meanwhile', () => folder(async (dir, p) => {
  await writeFile(p, '{"map":2,"seed":1}');
  await saveSnapshot({ snapshot: () => ({ map: 2, seed: 9 }) }, p);
  assert.equal((await read(p)).seed, 9); assert.deepEqual(await readdir(dir), ['world.json']);
  // no way to write the new one: the old one is still whole
  await writeFile(p, '{"map":2,"seed":1}');
  const w = console.warn; console.warn = () => {};
  try { await saveSnapshot({ snapshot: () => { throw new Error('in the middle'); } }, p); } finally { console.warn = w; }
  assert.equal((await read(p)).seed, 1);
}));
test('what players did is still there after a restart', () => {
  const opts = { wanderers: false, migration: false, animals: { deer: 2, rabbit: 2 }, hunger: true }, w = new World(3, opts), L = w.layout;
  assert.equal(w.snapshot().map, MAP_VERSION);
  w.structures.delete('town:lamp:3'); w.structures.get('town:prop:2').hp = 7;
  const road = L.lanes.find((l) => l.name === 'country').p[1]; w.structures.set('s77', { id: 's77', type: 'wall', x: road[0], z: road[1], rot: 0, hp: 90 });
  w.destroyedTrees.add('t5'); const b = L.cities[1].buildings[3], c = b.containers[0]; c.searched = true;
  const lake = L.areas.find((a) => a.kind === 'lake'), gx = Math.floor(lake.x / V), gz = Math.floor(lake.z / V);
  for (let gy = -9; gy > -20; gy--) for (let d = 0; d < 9; d++) { const [x, z] = [gx + (d % 3), gz + Math.floor(d / 3)]; w.destroyed.add(`${x},${gy},${z}`); activateAround(w, x, gy, z); }
  for (let i = 0; i < 60; i++) w.tick(1 / 15); // saved while it still runs
  const v = new World(3, opts); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.ok(!v.structures.has('town:lamp:3') && v.structures.has('town:lamp:4')); assert.equal(v.structures.get('town:prop:2').hp, 7); assert.equal(v.structures.get('s77').hp, 90);
  assert.ok(v.destroyedTrees.has('t5')); assert.ok(v.buildings[b.id].containers[0].searched);
  assert.equal(v.water.size, w.water.size); for (const [k, f] of w.water) assert.equal(v.water.get(k), f);
  for (let i = 0; i < 400; i++) v.tick(1 / 15);
  const sum = (m) => { let n = 0; for (const f of m.values()) n += f; return n; };
  assert.equal(sum(v.water), sum(new World(3, opts).water), 'and it ran on without losing any');
});
test('whoever was in the old world wakes up in a safe house with their belt; who is new, in the hamlet', () => {
  const w = new World(4, { wanderers: false, migration: false, hunger: true }), belt = new Array(10).fill(null); belt[2] = { id: 'pistol', qty: 1 };
  const inHouse = (h) => w.safeSpawnBuildings.find((id) => pointInBuilding(w.buildings[id], h.x, h.z)), seen = new Set();
  for (let i = 0; i < 40; i++) { const h = joinWorld(w, `c${i}`, { belt, inventory: { wood: 3 }, hunger: 70 }); seen.add(inHouse(h)); assert.equal(h.belt[2].id, 'pistol'); assert.equal(h.inventory.wood, 3); assert.ok(bodyOpenAt(w, h.x, h.z)); }
  assert.deepEqual([...seen].sort(), ['hamlet-b0', 'town-b0', 'village-b0']);
  const h = joinWorld(w, 'new', { belt: new Array(10).fill(null), inventory: {}, hunger: 100 }); assert.equal(inHouse(h), 'hamlet-b0');
  for (const o of w.humans.values()) if (o !== h) o.faction = false;
  assert.ok(inHouse(rebindOnDeath(w, 'new', h)));
});
test('the things put up round the first house stand free', () => {
  for (const seed of SEEDS) {
    const w = furnished(layoutOf(seed)); w.placeDebugStructures(); w.spawnDebugSurvivors(3);
    const mine = [...w.structures.values()].filter((s) => s.id.startsWith('dbg-')); assert.equal(mine.length, 6, `seed ${seed}: ${mine.length}`);
    for (const s of mine) { assert.ok(laneGap(w.layout.lanes, s.x, s.z) > 1, `seed ${seed}: ${s.id} on the road`); assert.ok(!Object.values(w.buildings).some((b) => pointInBuilding(b, s.x, s.z)), `seed ${seed}: ${s.id} in a house`); }
    for (const h of w.humans.values()) assert.ok(bodyOpenAt(w, h.x, h.z), `seed ${seed}: ${h.name} stands in something`);
  }
});

test('an update leaves out the lamps and furniture nothing has happened to', () => {
  const w = furnished(layoutOf(4)), all = w.netWorld().structures.length, n = () => w.netWorld(true);
  assert.ok(all > 400); assert.equal(n().structures.length, 0); assert.deepEqual(n().gone, []);
  w.structures.get('town:prop:1').hp -= 30; w.structures.delete('town:lamp:0');
  w.structures.set('s9', { id: 's9', type: 'wall', x: 0, z: 0, rot: 0, hp: 90 });
  assert.deepEqual(n().structures.map((s) => s.id).sort(), ['s9', 'town:prop:1']); assert.deepEqual(n().gone, ['town:lamp:0']);
});
test('the dead of a big house are at home in its last corner too', () => {
  const w = worldOf(2), b = Object.values(w.buildings).find((q) => q.kind === 'school'), at = [...b.spots].sort((p, q) => Math.hypot(q[0] - b.pos.x, q[1] - b.pos.z) - Math.hypot(p[0] - b.pos.x, p[1] - b.pos.z)).slice(0, 4);
  assert.ok(Math.hypot(at[0][0] - b.pos.x, at[0][1] - b.pos.z) > 14);
  const corner = [b.pos.x + Math.sign(at[0][0] - b.pos.x) * (b.size.w / 2 - 1.2), b.pos.z + Math.sign(at[0][1] - b.pos.z) * (b.size.d / 2 - 1.2)];
  w.zombies.clear(); const z = spawnZombie(w, b.id, ...corner); w.groundEntity(z);
  const n = [Math.sign(b.pos.x - corner[0]), Math.sign(b.pos.z - corner[1])], h = body(w, corner[0] + n[0] * 3.4, corner[1] + n[1] * 2);
  w.tick(1 / 15); // at once, not only after strolling nearer to the middle
  assert.equal(z.target, h.id, `${Math.hypot(z.x - b.pos.x, z.z - b.pos.z).toFixed(1)} m from the middle it does not see somebody 4 m away: ${z.state}`);
});

test('a tower only looks along lines it could shoot: in range, and with a round ready', () => {
  const w = new World(7);
  w.placeDebugStructures();
  const towers = [...w.structures.values()].filter((s) => s.type === 'tower');
  assert.ok(towers.length && w.zombies.size > 50);
  const far = [];
  let looks = 0;
  const los = w.losBlocked.bind(w);
  w.losBlocked = (...a) => { looks++; const d = Math.hypot(a[3] - a[0], a[5] - a[2]); if (d > STRUCTURES.tower.range) far.push(d); return los(...a); };
  w.tickStructures(1 / 15);
  assert.equal(far.length, 0, `${far.length} rays beyond its range`);
  // one that stands in front of it is still shot, and nobody is looked for while it reloads
  const s = towers[0], z = [...w.zombies.values()][0];
  Object.assign(z, { x: s.x + 3, z: s.z, y: w.baseOf(s), hp: 100 });
  w.losBlocked = () => { looks++; return false; };
  for (const t of towers) if (t !== s) w.structures.delete(t.id);
  s.cooldown = 0;
  w.tickStructures(1 / 15);
  assert.ok(z.hp < 100, 'the near one is hit');
  looks = 0;
  w.tickStructures(1 / 15);
  assert.equal(looks, 0, 'reloading');
});
