// Sitting down on benches, sofas, pews and at bus stops (#32): server/seats.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';
import { leaveBody } from '../server/Player.js';
import { spawnZombie } from '../server/Zombie.js';
import { walkTo } from '../server/humanNav.js';
import { bodyOpenAt } from '../server/combat.js';
import { fixture } from '../server/furnish.js';
import { take } from '../server/seats.js';
import { getItem } from '../shared/items.js';
import { SEATS, placesOf } from '../shared/seats.js';
import { generateSurvivorWorld, generateWorld, generateHordeWorld } from '../shared/worldgen.js';

const DT = 1 / 15;
const quiet = { wanderers: false, migration: false, water: false, populate: false };
const house = () => { const L = generateSurvivorWorld(7, 't', true); Object.values(L.buildings)[0].containers = []; return new World(7, { ...quiet, layout: L }); };
const seat = (w, look, x = 0, z = 0, rot = 0) => { const id = `seat${w.structures.size}`; fixture(w, 'prop', x, z, { id, look, rot }); return w.structures.get(id); };
const player = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `P${w.humans.size}`, x, z, faction: true, hp: 100 }); w.humans.set(h.id, h); w.groundEntity(h); return Object.assign(h, { controller: `c${w.humans.size}`, yaw: 0 }, more); };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); if (each?.()) return t; w.events.length = 0; } return null; };
const inside = (s, h) => Math.abs(h.x - s.x) <= 0.45 && Math.abs(h.z - s.z) <= 0.45;
const net = (w, h) => w.netState().players.find((p) => p.id === h.id);
const free = (w, h) => bodyOpenAt(w, h.x, h.z, false, h.y) && !w.solids.at(h.x, h.z, 0, h.y);

test('one sits down on every kind of seat, facing the way it does, and stays there', () => {
  for (const look of Object.keys(SEATS)) for (const rot of [0, Math.PI / 2, 2.2]) {
    const w = house(), s = seat(w, look, 0, 0, rot), h = player(w, Math.sin(rot) * 1.3, Math.cos(rot) * 1.3);
    w.handleSit(h, { structureId: s.id });
    assert.ok(h.seat, look);
    run(w, 2);
    const places = placesOf(s);
    assert.ok(h.seat && inside(s, h) && places.some((p) => Math.hypot(p.x - h.x, p.z - h.z) < 0.01), `${look}: pushed off`);
    const p = net(w, h);
    assert.deepEqual(p.sit.slice(0, 2), [s.id, h.seat.n]);
    assert.ok(Math.abs(Math.sin(p.yaw - rot)) < 0.02 && Math.cos(p.yaw - rot) > 0, 'the body faces ahead');
  }
});
test('the head goes where the player looks, the body does not', () => {
  const w = house(), s = seat(w, 'sofa'), h = player(w, 0, 1.3);
  w.handleSit(h, { structureId: s.id });
  w.handleInput(h, { move: { x: 0, z: 0 }, yaw: 0.8 + Math.PI * 4, pitch: 0.3 });
  run(w, 0.2);
  const p = net(w, h);
  assert.equal(p.yaw, 0);
  assert.deepEqual(p.sit.slice(2), [0.8, 0.3]);
});
test('two fit on a park bench, a third does not; one on a sofa', () => {
  const w = house(), s = seat(w, 'parkbench'), [a, b, c] = [-0.6, 0.6, 0].map((x) => player(w, x, 1.4));
  for (const h of [a, b, c]) w.handleSit(h, { structureId: s.id });
  assert.ok(a.seat && b.seat && !c.seat);
  assert.ok(a.x < 0 && b.x > 0, 'each on their own side');
  assert.ok(w.events.some((e) => e.kind === 'noSeat' && e.target === c.id));
  run(w, 1);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 0.7);
  w.handleSit(a, {});
  w.handleSit(c, { structureId: s.id });
  assert.ok(!a.seat && c.seat && c.x < 0, 'the free half');
  const sofa = seat(w, 'sofa', 3, 0), [d, e] = [2.6, 3.4].map((x) => player(w, x, 1.4));
  for (const h of [d, e]) w.handleSit(h, { structureId: sofa.id });
  assert.ok(d.seat && !e.seat);
});
test('not from afar, not on a table, not while dead, not where something else stands', () => {
  const w = house(), s = seat(w, 'sofa'), t = seat(w, 'table', 3, 0);
  const tries = [[player(w, 0, 4.5), s], [player(w, 3, 1.2), t], [player(w, 0.4, 1.3, { dead: true }), s]];
  for (const [h, on] of tries) { w.handleSit(h, { structureId: on.id }); assert.ok(!h.seat); }
  w.handleSit(tries[0][0], { structureId: 'nothing' });
  w.structures.set('wall', { id: 'wall', type: 'wall', x: 0.3, z: 0, rot: 0, hp: 100, maxHp: 100 });
  const h = player(w, -0.8, 1.4);
  w.handleSit(h, { structureId: s.id });
  assert.ok(!h.seat);
});

const WAYS = {
  E: (w, h) => w.handleSit(h, {}),
  moving: (w, h) => w.handleInput(h, { move: { x: 0, z: 1 } }),
  jumping: (w, h) => w.handleInput(h, { move: { x: 0, z: 0 }, jump: true }),
  attacking: (w, h) => w.handleAttack(h, { origin: { x: h.x, y: h.y + 1.2, z: h.z }, dir: { x: 0, y: 0, z: 1 } }),
  'planting a torch': (w, h) => w.handlePlaceTorch(h),
  'being hurt': (w, h) => { h.hp -= 10; h.lastDamage = w.time; },
  'the seat breaking': (w, h, s) => { w.structures.delete(s.id); },
  leaving: (w, h) => leaveBody(h),
  dying: (w, h) => { h.hp = 0; },
};
for (const [how, act] of Object.entries(WAYS)) test(`getting up: ${how}`, () => {
  for (const look of Object.keys(SEATS)) {
    const w = house(), s = seat(w, look), h = player(w, 0, 1.3);
    w.handleSit(h, { structureId: s.id });
    run(w, 0.5);
    assert.ok(h.seat, look);
    act(w, h, s);
    w.tick(DT);
    assert.ok(!h.seat && !net(w, h)?.sit, look);
    assert.ok((!w.structures.has(s.id) || !inside(s, h)) && free(w, h), `${look}: in the furniture at ${h.x.toFixed(2)},${h.z.toFixed(2)}`);
    assert.equal(w.sitters.size, 0);
  }
});
test('a player whose body is gone leaves no taken place behind', () => {
  const w = house(), s = seat(w, 'sofa'), a = player(w, 0, 1.3), b = player(w, 0.6, 1.3);
  w.handleSit(a, { structureId: s.id });
  w.humans.delete(a.id);
  w.handleSit(b, { structureId: s.id });
  assert.ok(b.seat);
});
test('starving is no blow: one stays seated', () => {
  const w = house(), s = seat(w, 'sofa'), h = player(w, 0, 1.3);
  w.handleSit(h, { structureId: s.id });
  run(w, 0.4, () => { h.hp -= 0.1; });
  assert.ok(h.seat);
});
test('whoever walks up to the bench and still holds the key sits all the same', () => {
  const w = house(), s = seat(w, 'parkbench'), h = player(w, 0, 1.3);
  const walk = () => w.handleInput(h, { move: { x: 0, z: -1 } });
  walk(); w.handleSit(h, { structureId: s.id });
  run(w, 0.4, () => { walk(); });
  assert.ok(h.seat);
  w.handleInput(h, { move: { x: 0, z: 0 } }); run(w, 0.1);
  walk(); run(w, 0.1);
  assert.ok(!h.seat);
});
test('with a wall right in front one gets up at the side', () => {
  const w = house(), s = seat(w, 'sofa'), h = player(w, 1.2, 0);
  for (const x of [-0.7, 0.7]) w.structures.set(`w${x}`, { id: `w${x}`, type: 'wall', x, z: 1.2, rot: 0, hp: 100, maxHp: 100 });
  w.handleSit(h, { structureId: s.id });
  assert.ok(h.seat);
  w.handleSit(h, {});
  assert.ok(!inside(s, h) && free(w, h), `${h.x},${h.z}`);
});
test('the weapon and the torch are put away', () => {
  const w = house(), s = seat(w, 'sofa'), h = player(w, 0, 1.3);
  h.belt[0] = { id: 'torch', qty: 1 }; h.equipped = 0;
  w.handleSit(h, { structureId: s.id });
  assert.ok(!net(w, h).torch);
  h.belt[0] = null; addToBelt(h, 'bat', 1, getItem('bat')); h.equipped = h.belt.findIndex((b) => b?.id === 'bat');
  assert.equal(net(w, h).weapon, 'fists');
  w.handleSit(h, {});
  assert.equal(net(w, h).weapon, 'bat');
});
test('a zombie comes and bites whoever sits there, from every side', () => {
  for (const [x, z] of [[0, 4], [0, -4], [4, 0]]) for (const look of ['sofa', 'parkbench']) {
    const w = house(), s = seat(w, look), h = player(w, 0, 1.3);
    w.handleSit(h, { structureId: s.id });
    const d = spawnZombie(w, null, x, z); w.groundEntity(d);
    assert.ok(run(w, 12, () => h.hp < 100) !== null, `${look}, from ${x},${z}: zombie at ${d.x.toFixed(2)},${d.z.toFixed(2)}`);
    w.tick(DT);
    assert.ok(!h.seat);
    assert.equal(s.hp, s.maxHp, 'the seat is not in the way');
  }
});
test('the middle of a row of pews is no hiding place', () => {
  const w = house(), row = [-2, 0, 2].flatMap((z) => [-1, 0, 1].map((x) => seat(w, 'pew', x, z))), h = player(w, 0, 1);
  w.handleSit(h, { structureId: row[4].id });
  assert.ok(h.seat);
  const d = spawnZombie(w, null, 3.5, -4); w.groundEntity(d); d.target = h.id;
  assert.ok(run(w, 40, () => h.hp < 100) !== null, `zombie at ${d.x.toFixed(2)},${d.z.toFixed(2)}`);
});
test('somebody walking to a sitting friend gets there', () => {
  const w = house(), s = seat(w, 'sofa'), h = player(w, 0, 1.3), f = player(w, 0, -4, { controller: null });
  w.handleSit(h, { structureId: s.id });
  let there = false;
  for (let t = 0; t < 12 && !there; t += DT) { w.time += DT; w.humanPathBudget = 1; there = walkTo(w, f, h.x, h.z, 2, DT, 0.6, h.y); }
  assert.ok(there, `at ${f.x.toFixed(2)},${f.z.toFixed(2)}`);
});

for (const [name, make] of Object.entries({ survival: generateWorld, horde: generateHordeWorld })) for (const seed of [1, 2, 3, 4]) test(`every seat can be used and left again (${name}, seed ${seed})`, () => {
  const w = new World(seed, { ...quiet, layout: make(seed) }), seen = {};
  for (const s of w.structures.values()) {
    if (s.type !== 'prop' || !SEATS[s.look]) continue;
    for (const [n, p] of placesOf(s).entries()) {
      seen[s.look] = (seen[s.look] || 0) + 1;
      const h = player(w, p.x + Math.sin(p.yaw) * 1.1, p.z + Math.cos(p.yaw) * 1.1);
      h.y = w.baseOf(s);
      assert.ok(take(w, h, s, n, p), `${s.id} ${s.look} ${n} at ${s.x},${s.z}: cannot be used`);
      w.handleSit(h, {});
      assert.ok(!inside(s, h) && free(w, h), `${s.id} ${s.look}: left inside something`);
      const at = { x: h.x, z: h.z, y: h.y };
      for (let i = 0; i < 5; i++) w.applyControlledInput(h, DT);
      assert.ok(Math.abs(h.y - at.y) < 0.6 && !w.solidSpan(h.x, h.z, h.y + 0.55, h.y + 1.8), `${s.id}: from ${at.y} to ${h.y}`);
      assert.ok([0, 1, 2, 3].some((k) => { Object.assign(h, at); for (let i = 0; i < 8; i++) { h.input = { x: Math.sin(k * Math.PI / 2), z: Math.cos(k * Math.PI / 2) }; w.applyControlledInput(h, DT); } return Math.hypot(h.x - at.x, h.z - at.z) > 0.5; }), `${s.id}: stuck`);
      w.humans.delete(h.id);
    }
  }
  assert.ok(seen.sofa > 3, JSON.stringify(seen));
  if (name === 'survival') assert.ok(seen.parkbench > 8 && seen.pew > 5 && seen.busstop > 1, JSON.stringify(seen));
});
