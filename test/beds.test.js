// Beds one lies down in (#27): a kind of seat (server/seats.js), and building one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';
import { leaveBody } from '../server/Player.js';
import { spawnZombie } from '../server/Zombie.js';
import { walkTo } from '../server/humanNav.js';
import { bodyOpenAt, applyDamage } from '../server/combat.js';
import { fixture } from '../server/furnish.js';
import { inBed } from '../server/seats.js';
import { getItem } from '../shared/items.js';
import { solidHit } from '../shared/solids.js';
import * as seatRules from '../shared/seats.js';
import { BUILD_RECIPES } from '../shared/recipes.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';

const DT = 1 / 15, Q = Math.PI / 2;
const quiet = { wanderers: false, migration: false, water: false, populate: false };
const house = () => { const L = generateSurvivorWorld(7, 't', true); Object.values(L.buildings)[0].containers = []; return new World(7, { ...quiet, layout: L }); };
const bed = (w, x = 0, z = 0, rot = 0) => { const id = `b${w.structures.size}`; fixture(w, 'bed', x, z, { id, rot }); return w.structures.get(id); };
const player = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `P${w.humans.size}`, x, z, faction: true, hp: 100 }); w.humans.set(h.id, h); w.groundEntity(h); return Object.assign(h, { controller: `c${w.humans.size}`, yaw: 0 }, more); };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); if (each?.()) return t; w.events.length = 0; } return null; };
const net = (w, h) => w.netState().players.find((p) => p.id === h.id);
const free = (w, h) => bodyOpenAt(w, h.x, h.z, false, h.y) && !w.solids.at(h.x, h.z, 0, h.y);
// how far to the side of the bed (local +x) somebody is
const across = (s, h) => (h.x - s.x) * Math.cos(s.rot) - (h.z - s.z) * Math.sin(s.rot);
const beside = (w, s, side = 1, more) => player(w, s.x + Math.cos(s.rot) * 1.1 * side, s.z - Math.sin(s.rot) * 1.1 * side, more);
const wallAt = (w, x, z) => w.structures.set(`w${x},${z}`, { id: `w${x},${z}`, type: 'wall', x, z, rot: 0, hp: 100, maxHp: 100 });

test('one lies down and stays', () => {
  for (const rot of [0, Q, Math.PI]) {
    const w = house(), s = bed(w, 0, 0, rot), h = beside(w, s);
    addToBelt(h, 'bat', 1, getItem('bat')); h.equipped = h.belt.findIndex((b) => b?.id === 'bat');
    w.handleSit(h, { structureId: s.id });
    run(w, 2);
    assert.ok(h.seat && inBed(w, h), `rot ${rot}`);
    assert.ok(Math.hypot(h.x - s.x, h.z - s.z) < 0.01, 'pushed off');
    assert.equal(net(w, h).sit[0], s.id);
    assert.equal(net(w, h).weapon, 'fists');
  }
});
test('a second one does not fit', () => {
  const w = house(), s = bed(w), a = beside(w, s), b = beside(w, s, -1);
  w.handleSit(a, { structureId: s.id });
  w.handleSit(b, { structureId: s.id });
  assert.ok(a.seat && !b.seat);
  assert.ok(w.events.some((e) => e.kind === 'noSeat' && e.target === b.id && e.lie));
});
test('whoever sits on a sofa is not in bed', () => {
  const w = house(); fixture(w, 'prop', 0, 0, { id: 'sofa', look: 'sofa' });
  const h = player(w, 0, 1.3);
  assert.ok(!inBed(w, h));
  w.handleSit(h, { structureId: 'sofa' });
  assert.ok(h.seat && !inBed(w, h));
});
const WAYS = {
  E: (w, h) => w.handleSit(h, {}),
  moving: (w, h) => w.handleInput(h, { move: { x: 0, z: 1 } }),
  jumping: (w, h) => w.handleInput(h, { move: { x: 0, z: 0 }, jump: true }),
  'a blow': (w, h) => { applyDamage(h, 10); h.lastDamage = w.time; },
  'the bed breaking': (w, h, s) => { w.structures.delete(s.id); },
};
for (const [how, act] of Object.entries(WAYS)) test(`getting up: ${how}`, () => {
  for (const rot of [0, Q]) {
    const w = house(), s = bed(w, 0, 0, rot), h = beside(w, s);
    w.handleSit(h, { structureId: s.id });
    run(w, 0.5);
    assert.ok(h.seat);
    act(w, h, s);
    w.tick(DT);
    assert.ok(!h.seat && free(w, h), `${h.x},${h.z}`);
  }
});
test('the floor under the bed is blown away: up onto free floor', () => {
  const w = house(), s = bed(w), h = beside(w, s);
  w.handleSit(h, { structureId: s.id });
  run(w, 0.5);
  h.hp = h.maxHp = 1e4; // it is about the floor
  w.explode(0, h.y - 0.3, 0);
  run(w, 1);
  assert.ok(!w.solidSpan(h.x, h.z, h.y + 0.55, h.y + 1.8), `${h.x},${h.y},${h.z}`);
});
test('up on the side one came from, or on the other where that is shut', () => {
  for (const rot of [0, Q, Math.PI]) for (const side of [1, -1]) {
    const w = house(), s = bed(w, 0, 0, rot), h = beside(w, s, side);
    w.handleSit(h, { structureId: s.id });
    w.handleSit(h, {});
    assert.ok(across(s, h) * side > 0.5, `rot ${rot}, side ${side}: ${across(s, h)}`);
    w.handleSit(h, { structureId: s.id });
    for (const k of [-1, 0, 1]) wallAt(w, s.x + Math.cos(rot) * side + Math.sin(rot) * k, s.z - Math.sin(rot) * side + Math.cos(rot) * k);
    w.handleSit(h, {});
    assert.ok(across(s, h) * side < -0.5 && free(w, h), `rot ${rot}, wall on ${side}: ${across(s, h)}`);
  }
});
test('leaving and dying free the bed', () => {
  for (const act of [(w, h) => leaveBody(h), (w, h) => { h.hp = 0; }]) {
    const w = house(), s = bed(w), a = beside(w, s), b = beside(w, s, -1);
    w.handleSit(a, { structureId: s.id });
    act(w, a);
    w.tick(DT);
    w.handleSit(b, { structureId: s.id });
    assert.ok(!a.seat && b.seat);
  }
});
test('bitten in bed, from every side', () => {
  for (const [x, z] of [[0, 4], [0, -4], [4, 0], [-4, 0]]) {
    const w = house(), s = bed(w), h = beside(w, s);
    w.handleSit(h, { structureId: s.id });
    const d = spawnZombie(w, null, x, z); w.groundEntity(d);
    assert.ok(run(w, 12, () => h.hp < 100) !== null, `from ${x},${z}: zombie at ${d.x.toFixed(2)},${d.z.toFixed(2)}`);
    w.tick(DT);
    assert.ok(!h.seat);
    assert.equal(s.hp, s.maxHp);
  }
});
test('a friend walks up to it', () => {
  const w = house(), s = bed(w), h = beside(w, s), f = player(w, 0, -4, { controller: null });
  w.handleSit(h, { structureId: s.id });
  let there = false;
  for (let t = 0; t < 12 && !there; t += DT) { w.time += DT; w.humanPathBudget = 1; there = walkTo(w, f, h.x, h.z, 2, DT, 0.6, h.y); }
  assert.ok(there && !solidHit(w.solids.get(`bed:${s.id}`), f.x, f.z), `at ${f.x.toFixed(2)},${f.z.toFixed(2)}`);
});
test('not in the settlement', () => {
  const w = house(), s = bed(w), h = beside(w, s);
  w.sim = {};
  w.handleSit(h, { structureId: s.id });
  w.sim = null;
  assert.ok(!h.seat);
});

// ---- building one ----
const builder = (w) => { const h = player(w, 3, 3); Object.assign(w.globalInventory, { wood: 4, cloth: 2 }); return h; };
const placed = (w, h, x, z, rot = 0) => { w.events.length = 0; const had = new Set(w.structures.keys()); w.handlePlace(h, { recipeId: 'bed', x, z, rot }); return [...w.structures.values()].find((s) => !had.has(s.id)); };
const C = 0.25; // the middle of a cell
test('building a bed takes 4 wood and 2 cloth, and it is solid', () => {
  assert.deepEqual(BUILD_RECIPES.bed.cost, { wood: 4, cloth: 2 });
  const w = house(), h = builder(w), s = placed(w, h, C, C, Q);
  assert.ok(s?.type === 'bed' && w.solids.get(`bed:${s.id}`));
  assert.ok(!w.globalInventory.wood && !w.globalInventory.cloth);
  Object.assign(h, { x: C, z: 1.4 });
  w.handleSit(h, { structureId: s.id });
  assert.ok(inBed(w, h));
});
test('a bed stands square to the walls, whatever the client says', () => {
  for (const [rot, want] of [[0.7, 0], [0.9, 1], [-Q, -1], [Math.PI * 1.5, 3], ['x', 0]]) {
    const w = house(), s = placed(w, builder(w), C, C, rot);
    assert.ok(Math.abs(Math.sin(s.rot) - Math.sin(want * Q)) < 1e-9 && Math.abs(Math.cos(s.rot) - Math.cos(want * Q)) < 1e-9, `${rot} -> ${s.rot}`);
  }
});
test('no bed whose end would stand in something, though its middle is free', () => {
  const things = {
    'a placed wall': (w, x, z) => wallAt(w, x, z),
    'a container': (w, x, z) => w.solids.add({ id: 'c', kind: 'container', type: 'crate', x, y: w.baseOf({ x, z }), z, rot: 0, hw: 0.3, hd: 0.3, h: 0.5, ground: true }),
    'another bed': (w, x, z) => bed(w, x, z),
    'a zombie': (w, x, z) => w.groundEntity(spawnZombie(w, null, x, z)),
    'somebody': (w, x, z) => player(w, x, z),
  };
  for (const [what, put] of Object.entries(things)) for (const rot of [0, Q]) for (const end of [-1, 1]) {
    const w = house(), h = builder(w);
    put(w, C + Math.sin(rot) * end * 0.9, C + Math.cos(rot) * end * 0.9);
    assert.ok(!placed(w, h, C, C, rot), `${what}, rot ${rot}, end ${end}`);
    assert.ok(w.events.some((e) => e.kind === 'placeBlocked' && e.target === h.id));
    assert.deepEqual([w.globalInventory.wood, w.globalInventory.cloth], [4, 2], 'nothing paid');
  }
});
test('no bed through the wall of a house', () => {
  const w = house(), b = Object.values(w.buildings)[0], h = builder(w), x = b.pos.x + b.size.w / 2;
  let near = 0;
  for (let d = 0.25; d < 3; d += 0.5) { const s = placed(w, h, x - d, b.pos.z + C, Q); if (s) { near = d; break; } }
  assert.ok(near >= 1.25 && near <= 2, `${near} m from the outside of the wall`);
});

test('whoever looks straight at a bed is offered the bed, not the drawer beside it', () => {
  const rank = (s, d, straight) => d + seatRules.standsBack(seatRules.seatOf(s), straight), b = { type: 'bed' }, sofa = { type: 'prop', look: 'sofa' };
  assert.ok(rank(b, 1.5, 1) < 1.2, 'its edge is a metre nearer than its middle');
  assert.ok(rank(b, 1.5, 0.75) > 1.5, 'only seen from the corner of the eye: behind other things');
  assert.ok(rank(sofa, 1.2, 1) > 1.5, 'a sofa as ever');
});
