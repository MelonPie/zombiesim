import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, makeRng } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { modeOf } from '../server/modes.js';
import { createHash } from 'node:crypto';
import { terrainHeight } from '../shared/terrain.js';
import { surfaceVyTerrain, makeVoxContext, V, parseVkey } from '../shared/voxel.js';
import { initWater } from '../server/water.js';
import { WATER } from '../shared/constants.js';
import { planLand, landProblems } from '../shared/survivalLand.js';
import { inWater, gapToLanes, apart } from '../shared/lanes.js';
import { drawHamlet, drawVillage, drawTown } from '../shared/survivalPlaces.js';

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
