// The hill above the hamlet (/llmzombie): what stands round the fortress, its rooms, and that the dead still
// get up there, in every way their leaders may order (shared/hordeHill.js, genFortress in worldgen.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateHordeWorld, pointInBuilding } from '../shared/worldgen.js';
import { HordeBrain } from '../server/HordeBrain.js';
import { WaveController } from '../server/waves.js';
import { buildRecon, wallOpenings, SIDES, sideOfDoor } from '../server/hordePlans.js';
import { spawnZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';
import { bodyOpenAt } from '../server/combat.js';
import { findPath, findHumanPath } from '../server/path.js';
import { cellFor } from '../server/longsim/jobs.js';
import { groundSupportY, V, vkey, BODY_K, buildingMaterialAt } from '../shared/voxel.js';
import { laneGap, gapToLanes, apart } from '../shared/lanes.js';
import { HORDE_LLM } from '../shared/constants.js';

const SEEDS = [7, 777, 4242];
const make = (seed, more = {}) => new World(seed, { layout: generateHordeWorld(seed), wanderers: false, migration: false, water: false, populate: false, ...more });
const housesOf = (L) => Object.values(L.buildings).filter((b) => b.id !== L.fortress);
const toHouse = (b, x, z) => Math.hypot(Math.max(0, Math.abs(x - b.pos.x) - b.size.w / 2), Math.max(0, Math.abs(z - b.pos.z) - b.size.d / 2));
const player = (w, x, z, y) => { const h = makeHuman(w, { x, z, name: 'P', faction: true, hp: 1e9 }); Object.assign(h, { controller: 'c', maxHp: 1e9, input: {}, belt: [], y: y ?? groundSupportY(w.vctx, x, z) }); return h; };

test('the hill: roads, wrecks and an open slope, abandoned houses at its foot', () => {
  for (const seed of SEEDS) {
    const L = generateHordeWorld(seed), hs = housesOf(L), say = `seed ${seed}`;
    assert.equal(JSON.stringify(generateHordeWorld(seed)), JSON.stringify(L));
    assert.equal(L.fortress, Object.keys(L.buildings)[0]); assert.equal(L.cities[0].buildings[0].id, L.fortress);
    assert.ok(hs.length >= 10 && hs.length <= 14, `${say}: ${hs.length} houses`);
    assert.equal(hs.filter((b) => ['bakery', 'pharmacy', 'hardware'].includes(b.kind)).length, 2);
    const roads = L.lanes.filter((l) => l.kind === 'asphalt'); assert.equal(roads.length, 4);
    for (const r of roads) { assert.ok(Math.abs(Math.hypot(...r.p[0]) - 12) < 0.6); assert.ok(Math.hypot(...r.p.at(-1)) >= 88); }
    for (const [i, b] of hs.entries()) {
      const r = Math.hypot(b.pos.x, b.pos.z); assert.ok(r >= 46 && r <= 66, `${say}: a house ${r} m out`);
      assert.ok(toHouse(b, 0, 0) >= 44 && gapToLanes({ x: b.pos.x, z: b.pos.z, w: b.size.w, d: b.size.d }, L.lanes) >= 2.4);
      for (const o of hs.slice(i + 1)) assert.ok(apart({ x: b.pos.x, z: b.pos.z, w: b.size.w, d: b.size.d }, { x: o.pos.x, z: o.pos.z, w: o.size.w, d: o.size.d }) >= 2);
    }
    for (const t of [...L.trees, ...L.props.filter((p) => !p.b), ...L.fixtures]) assert.ok(Math.hypot(t.x, t.z) >= 44, `${say}: something on the slope at ${t.x},${t.z}`);
    assert.ok(L.trees.length >= 35 && L.trees.length <= 60);
  }
});
test('the ring: twelve free places to start from, with a way to every door', () => {
  for (const seed of SEEDS) {
    const w = make(seed), { points } = w.layout.spawnRing; assert.equal(points.length, 12);
    for (const [x, z] of points) {
      assert.ok(Math.abs(Math.hypot(x, z) - 72) <= 6); for (const b of housesOf(w.layout)) assert.ok(toHouse(b, x, z) >= 5, `seed ${seed}: ${x},${z} at a house`);
      for (const [a, c] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) assert.ok(bodyOpenAt(w, x + a, z + c), `seed ${seed}: ${x + a},${z + c} is taken`);
      const d = [...w.doors.values()].filter((q) => q.buildingId === w.layout.fortress).sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z))[0];
      const n = d.axis === 'z' ? [0, d.side] : [d.side, 0], to = [d.x + n[0] * 1.6, d.z + n[1] * 1.6], r = findPath(w, { x, z, y: groundSupportY(w.vctx, x, z), relentless: true }, ...to), e = r?.at(-1);
      assert.ok(e && Math.hypot(e.x - to[0], e.z - to[1]) < 1.2 && !r.some((p) => p.chew), `seed ${seed}: no way from ${x},${z}`);
    }
  }
});
test('the houses stand open, the fortress is shut, and orders and reports are about the fortress only', () => {
  const w = make(7), ds = [...w.doors.values()], F = w.layout.fortress;
  assert.ok(ds.filter((d) => d.buildingId === F).length === 4 && ds.filter((d) => d.buildingId === F).every((d) => !d.open)); assert.ok(ds.filter((d) => d.buildingId !== F).every((d) => d.open));
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  for (const s of SIDES) { const d = brain._doorOn(s); assert.equal(d.buildingId, F); assert.equal(sideOfDoor(d), s); }
  assert.ok(buildRecon(w, 1).sides.every((s) => s.door === 'closed'));
  const o = housesOf(w.layout)[0], v = o.vox; for (let i = 3; i < 7; i++) for (let k = 1; k <= BODY_K; k++) w.destroyed.add(vkey(v.gx0 + i, v.baseVy + k, v.gz0));
  assert.ok(Object.values(wallOpenings(w)).every((s) => !s.points.length));
});
test('the fortress: a cross of halls, a room in each corner with two doorways, everything within reach', () => {
  const w = make(7), b = w.buildings[w.layout.fortress], solid = (x, z, k = 1) => !!buildingMaterialAt(b, Math.floor(x / V), b.vox.baseVy + k, Math.floor(z / V));
  for (let u = -10.25; u <= 10.25; u += 0.5) for (const a of [-1.75, -0.25, 1.75]) assert.ok(!solid(u, a) && !solid(a, u), `the hall is blocked at ${u}`);
  for (const sx of [1, -1]) for (const sz of [1, -1]) { // from the room into either hall
    const free = (f) => { let n = 0; for (let u = 2.75; u <= 10.25; u += 0.5) if (!f(u)) n++; return n; };
    assert.equal(free((u) => solid(sx * 2.25, sz * u)), 3, 'one doorway, a metre and a half'); assert.equal(free((u) => solid(sx * u, sz * 2.25)), 3);
  }
  assert.ok(!solid(4.75, 2.25, b.vox.upper.k + 1) && !solid(2.25, 4.75, b.vox.upper.k + 2), 'no walls upstairs');
  const boxes = b.containers.filter((c) => !c.car); assert.equal(boxes.length, 8);
  assert.deepEqual(boxes.map((c) => c.type).sort(), ['crate', 'crate', 'cupboard', 'cupboard', 'drawer', 'fridge', 'locker', 'toolbox']);
  for (const c of boxes) {
    assert.ok(Math.min(Math.abs(c.lx), Math.abs(c.lz)) > 2.5, `${c.type} in a hall`);
    // where breaches and tunnels come out
    for (const [a, o] of [[c.lx, c.lz], [c.lz, c.lx]]) assert.ok(Math.abs(o) < 9 || Math.abs(Math.abs(a) - HORDE_LLM.BREACH_OFFSET) > 1.9, `${c.type} in the way of a breach`);
  }
  for (const d of w.doors.values()) if (d.buildingId === b.id) {
    const from = { x: d.x - (d.axis === 'x' ? d.side * 1.5 : 0), z: d.z - (d.axis === 'z' ? d.side * 1.5 : 0) }; from.y = groundSupportY(w.vctx, from.x, from.z);
    const to = (x, z) => { const e = findHumanPath(w, from, x, z).path?.at(-1); return e ? Math.hypot(e.x - x, e.z - z) : 99; };
    for (const c of boxes) { const p = w._containerWorld(b, c), [x, z] = cellFor(w, p.x, p.z); assert.ok(to(x, z) < 0.8, `${c.type} from ${d.id}`); }
    for (const l of b.ladders) assert.ok(to(l.lx - Math.sign(l.lx), l.lz) < 0.8, `ladder from ${d.id}`);
  }
});
for (const seed of SEEDS) for (const side of SIDES) test(`orders: door, breach, tunnel, dig and swarm from the ${side} end inside, seed ${seed}`, () => {
  for (const tactic of ['door', 'breach', 'tunnel', 'dig', 'swarm']) for (const idx of [0, 1]) {
    const w = make(seed), b = w.buildings[w.layout.fortress], brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) }), v = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[side], say = `seed ${seed} ${side} ${tactic} ${idx}`;
    brain.plans = [0, 1].map((id) => ({ id, leader: 'L', side, tactic, move: 'straight', text: 't' })); brain.factions = [0, 1].map(() => ({ released: false, since: 0, staged: 0 }));
    player(w, 0, 0);
    const z = spawnZombie(w, null, v[0] * 40, v[1] * 40); z.relentless = true; z.faction = idx; z.obey = 1; w.groundEntity(z);
    const inside = () => Math.abs(z.x - b.pos.x) < 10.4 && Math.abs(z.z - b.pos.z) < 10.4 && !z.digging;
    let i = 0; for (; i < 15 * 260 && !inside(); i++) { brain.tick(1 / 15); w.tick(1 / 15); w.events.length = 0; }
    assert.ok(inside(), `${say}: at ${z.x.toFixed(1)},${z.z.toFixed(1)} ${z.state} ${z.orderEnd || ''}`);
    if (['breach', 'tunnel', 'dig'].includes(tactic)) for (const d of w.doors.values()) assert.equal(d.hp, 150, `${say}: ${d.id} was damaged`);
  }
});
for (const seed of [...SEEDS, 771, 790]) test(`a whole wave from all twelve points gets in, nobody stands about, seed ${seed}`, () => {
  const w = make(seed), b = w.buildings[w.layout.fortress], up = (b.vox.baseVy + b.vox.upper.k + 1) * V, zs = [];
  player(w, 5.25, 5.25, up);
  w.layout.spawnRing.points.forEach(([x, z]) => { for (const o of [-1, 1]) { const q = spawnZombie(w, null, x + o, z); q.relentless = true; w.groundEntity(q); zs.push(q); } });
  const inside = (z) => Math.abs(z.x) < 11.2 && Math.abs(z.z) < 11.2, was = new Map(zs.map((z) => [z, { at: [z.x, z.z], t: 0, bit: 0 }])), idle = [];
  let t = 0;
  for (; t < 240 && !zs.every(inside); t += 1 / 15) {
    w.tick(1 / 15); w.events.length = 0;
    for (const z of zs) { const s = was.get(z); if (z.attackCd > 0 || z.waitsFor || z.climb || inside(z)) { s.t = t; s.at = [z.x, z.z]; } if (Math.hypot(z.x - s.at[0], z.z - s.at[1]) > 1) { s.at = [z.x, z.z]; s.t = t; } if (t - s.t > 45) { idle.push(`${z.x.toFixed(1)},${z.z.toFixed(1)}`); s.t = t; } }
  }
  assert.ok(zs.every(inside), `after ${Math.round(t)} s outside: ${zs.filter((z) => !inside(z)).map((z) => `${z.x.toFixed(1)},${z.z.toFixed(1)}`).join(' ')}`);
  assert.deepEqual(idle, []);
});
test('a wave finds a player in one of the houses, and ends when its dead are dead', () => {
  const w = make(777), hs = housesOf(w.layout), h0 = hs[1], h = player(w, ...h0.spots[0]);
  const room = { clients: new Map([['c', { humanId: h.id }]]) }, c = new WaveController(w, room, {});
  c.wave = 1; c.state = 'active'; c.toSpawn = 9; c.spawnTimer = 0;
  let t = 0; for (; t < 150 && !(c.toSpawn === 0 && [...w.zombies.values()].every((z) => Math.hypot(z.x - h.x, z.z - h.z) < 9)); t += 1 / 15) { c.tick(1 / 15); w.tick(1 / 15); w.events.length = 0; }
  assert.equal(c.toSpawn, 0); const far = [...w.zombies.values()].filter((z) => Math.hypot(z.x - h.x, z.z - h.z) >= 9);
  assert.equal(far.length, 0, `not there: ${far.map((z) => `${z.x.toFixed(1)},${z.z.toFixed(1)}`)}`);
  for (const z of w.zombies.values()) z.hp = 0;
  for (let i = 0; i < 5; i++) { w.tick(1 / 15); c.tick(1 / 15); }
  assert.equal(c.state, 'intermission');
});
